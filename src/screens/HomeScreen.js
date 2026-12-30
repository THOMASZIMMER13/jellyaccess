import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  View,
  Text,
  SectionList,
  Pressable,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import StaleBanner from '../components/StaleBanner';
import { useItemActions } from '../hooks/useItemActions';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { useBackOnline } from '../hooks/useBackOnline';
import { useStatusVersion } from '../hooks/useItemStatus';
import { statusOf, reconcileFromServer } from '../utils/statusStore';
import { forgetLocalProgress } from '../utils/localProgress';
import { shouldRefresh } from '../utils/freshness';
import { colors, spacing, ui } from '../theme';
import { buildOfflineSections } from '../utils/offlineHome';
import {
  subscribeHiddenNextUp,
  getHiddenNextUpVersion,
  isSeriesHiddenFromNextUp,
  hideSeriesFromNextUp,
} from '../utils/hiddenNextUp';
import { announce } from '../utils/announce';
import { readHomeCache, saveHomeCache } from '../utils/homeCache';
import {
  subscribeNewEpisodes,
  getNewEpisodesVersion,
  getUnseenEpisodes,
  removeUnseen,
  clearUnseen,
} from '../utils/newEpisodes';

// Sections de l'accueil, dans l'ordre d'affichage. `key` stable par section :
// SectionList préfixe la clé de chaque carte par celle de sa section (son
// index sinon, qui se décale quand une section apparaît ou disparaît).
function buildHomeSections({ views, libs, resume, nextUp, favorites, latestLists, collections, playlists }) {
  const secs = [];
  if (resume.length) secs.push({ key: 'resume', title: 'Reprendre la lecture', data: resume, kind: 'resume' });
  if (nextUp.length) secs.push({ key: 'nextup', title: 'À suivre', data: nextUp, kind: 'nextup' });
  if (favorites.length) secs.push({ key: 'favorites', title: 'Favoris', data: favorites, kind: 'favorites' });
  libs.forEach((v, i) => {
    if (latestLists[i]?.length) {
      secs.push({ key: `latest:${v.Id}`, title: `${v.Name}, ajouts récents`, data: latestLists[i], kind: 'latest' });
    }
  });
  if (collections.length) secs.push({ key: 'collections', title: 'Collections', data: collections, kind: 'folder' });
  if (playlists.length) secs.push({ key: 'playlists', title: 'Playlists', data: playlists, kind: 'folder' });
  secs.push({ key: 'library', title: 'Bibliothèques', data: api.orderViews(views), kind: 'library' });
  return secs;
}

export default function HomeScreen({ navigation }) {
  const { auth } = useAuth();
  const { downloads } = useDownloads();
  const downloadsRef = useRef(downloads);
  downloadsRef.current = downloads;
  // Accueil hors ligne (serveur injoignable) : sections construites depuis
  // les téléchargements ; remplacé par l'accueil du serveur dès qu'il répond.
  const [offline, setOffline] = useState(false);
  const offlineRef = useRef(false);
  offlineRef.current = offline;
  const offlineErrorRef = useRef(false); // dernière erreur : serveur injoignable
  // Ce qui est affiché est la COPIE du dernier accueil (lancement) : remplacée
  // par la version du serveur, ou par l'accueil hors ligne s'il est injoignable.
  const showingCacheRef = useRef(false);
  const [sections, setSections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  // Dernière actualisation silencieuse en échec (« Hors ligne : contenu non
  // actualisé ») et heure du dernier chargement réussi (fenêtre de fraîcheur).
  const [stale, setStale] = useState(false);
  const staleRef = useRef(false);
  staleRef.current = stale;
  const lastOkRef = useRef(0);

  const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
  const loadedRef = useRef(false); // l'accueil a déjà été affiché une fois

  // Chargement en cours : un nouveau chargement ou la sortie de l'écran
  // l'annule, pour qu'une réponse dépassée n'écrase pas la plus récente.
  const abortRef = useRef(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  // `silent` : rafraîchissement en arrière-plan (retour sur l'écran, après un
  // favori…). La liste reste montée, avec son défilement et le focus TalkBack ;
  // un échec laisse les données déjà affichées et le signale (StaleBanner).
  // Chargement en DEUX TEMPS, pour afficher vite : d'abord bibliothèques,
  // « Reprendre la lecture », « À suivre » et favoris (`onPartial` est appelé
  // dès qu'ils sont à l'écran), puis ajouts récents, collections et playlists,
  // qui s'ajoutent en dessous.
  // Renvoie 'ok', 'failed' ou 'aborted' (annulé).
  const load = useCallback(async ({ silent = false, onPartial } = {}) => {
    if (!auth) return 'ok';
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    const A = [auth.server, auth.token, auth.userId];
    // Tout ce qui ne dépend pas de la liste des bibliothèques part EN MÊME
    // TEMPS qu'elle (avant : 9 requêtes attendaient sa réponse).
    const pResume = api.getResume(...A, { signal }).catch(() => []);
    const pNextUp = api.getNextUp(...A, { signal }).catch(() => []);
    const pFavorites = api.getFavorites(...A, { signal }).catch(() => []);
    const pCollections = api.getCollections(...A, { signal }).catch(() => []);
    const pPlaylists = api.getPlaylists(...A, { signal }).catch(() => []);
    // La liste des bibliothèques sert de sonde : si elle échoue, le serveur est
    // injoignable et on le dit, au lieu d'afficher un écran vide.
    let views;
    try {
      views = await api.getViews(...A, { signal });
    } catch (e) {
      if (signal.aborted) return 'aborted';
      // Serveur injoignable au lancement (copie affichée, ou rien encore) ou
      // déjà en mode hors ligne : l'accueil se construit depuis les
      // téléchargements.
      if (e?.offline && (!silent || offlineRef.current || showingCacheRef.current)) {
        const offlineSecs = buildOfflineSections(downloadsRef.current);
        if (offlineSecs) {
          showingCacheRef.current = false;
          setSections(offlineSecs);
          setOffline(true);
          setStale(true);
          setError(null);
          return 'failed';
        }
        // Liste des téléchargements pas encore lue : l'effet plus bas prendra
        // le relais dès qu'elle arrive.
        if (showingCacheRef.current) offlineErrorRef.current = true;
      }
      if (silent) {
        setStale(true);
        return 'failed';
      }
      offlineErrorRef.current = !!e?.offline;
      setError(e.message || 'Serveur injoignable.');
      setSections([]);
      return 'failed';
    }
    if (signal.aborted) return 'aborted';
    setError(null);
    // Bibliothèques de films et de séries : une rangée « ajouts récents » par
    // bibliothèque, comme l'accueil web de Jellyfin.
    const libs = api
      .orderViews(views)
      .filter((v) => v.CollectionType === 'movies' || v.CollectionType === 'tvshows');
    const pLatest = Promise.all(libs.map((v) => api.getLatest(...A, v.Id, { signal }).catch(() => [])));

    // --- 1er temps : l'essentiel, affiché dès qu'il est là.
    const [resume, nextUpAll, favorites] = await Promise.all([pResume, pNextUp, pFavorites]);
    if (signal.aborted) return 'aborted';
    // « À suivre » sans les épisodes déjà dans « Reprendre la lecture ».
    const resumeIds = new Set(resume.map((i) => i.Id));
    const nextUp = nextUpAll.filter((i) => !resumeIds.has(i.Id));
    // Le serveur confirme (ou contredit) les statuts changés à la main.
    reconcileFromServer([...resume, ...nextUp, ...favorites]);
    const first = buildHomeSections({
      views,
      libs,
      resume,
      nextUp,
      favorites,
      latestLists: [],
      collections: [],
      playlists: [],
    });
    setSections((prev) => {
      // Les sections du 2e temps déjà affichées (copie, actualisation) restent
      // en place jusqu'à leur mise à jour : rien ne disparaît sous le focus.
      const kept = prev.filter((x) => x.kind === 'latest' || x.kind === 'folder');
      if (!kept.length) return first;
      return [...first.slice(0, -1), ...kept, first[first.length - 1]];
    });
    showingCacheRef.current = false;
    offlineErrorRef.current = false;
    setOffline(false);
    onPartial?.();

    // --- 2e temps : ajouts récents, collections, playlists.
    const [latestLists, collections, playlists] = await Promise.all([pLatest, pCollections, pPlaylists]);
    if (signal.aborted) return 'aborted';
    reconcileFromServer(latestLists.flat());
    const secs = buildHomeSections({ views, libs, resume, nextUp, favorites, latestLists, collections, playlists });
    setSections(secs);
    saveHomeCache(auth, secs); // affiché tout de suite au prochain lancement
    lastOkRef.current = Date.now();
    setStale(false);
    return 'ok';
  }, [auth]);

  // Statuts partagés (vu, favori) appliqués tout de suite aux sections : un
  // favori retiré quitte « Favoris », un titre marqué vu quitte « Reprendre la
  // lecture » et « À suivre », sans attendre la réponse du serveur.
  const statusVersion = useStatusVersion();
  // Séries retirées de « À suivre » sur ce téléphone.
  const hiddenVersion = useSyncExternalStore(subscribeHiddenNextUp, getHiddenNextUpVersion);
  const newEpisodesVersion = useSyncExternalStore(subscribeNewEpisodes, getNewEpisodesVersion);
  const shownSections = useMemo(
    () => {
      // « Nouveaux épisodes » (arrivés depuis la dernière visite) en tête,
      // seulement avec le serveur ; un épisode vu en sort.
      const fresh = offline ? [] : getUnseenEpisodes(auth).filter((i) => !statusOf(i).played);
      const head = fresh.length
        ? [{ key: 'newepisodes', title: 'Nouveaux épisodes', data: fresh, kind: 'newepisodes' }]
        : [];
      return head.concat(
      sections
        .map((s) => {
          if (s.kind === 'favorites') return { ...s, data: s.data.filter((i) => statusOf(i).favorite) };
          if (s.kind === 'nextup' || s.kind === 'offlineNext') {
            return {
              ...s,
              data: s.data.filter((i) => !statusOf(i).played && !isSeriesHiddenFromNextUp(auth, i.SeriesId)),
            };
          }
          if (s.kind === 'resume' || s.kind === 'offlineResume') {
            return { ...s, data: s.data.filter((i) => !statusOf(i).played) };
          }
          return s;
        })
        .filter((s) => s.kind === 'library' || s.data.length > 0)
      );
    },
    // statusVersion : recalcul à chaque changement de statut partagé.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, statusVersion, hiddenVersion, newEpisodesVersion, offline, auth]
  );

  // Hors ligne : l'accueil suit les téléchargements et les positions du
  // téléphone (retour du lecteur, suppression). Au lancement, la liste des
  // téléchargements peut arriver APRÈS l'échec du serveur : l'écran d'erreur
  // laisse alors la place à l'accueil hors ligne.
  useEffect(() => {
    if (!offlineRef.current && !(offlineErrorRef.current && (error || showingCacheRef.current))) return;
    const offlineSecs = buildOfflineSections(downloads);
    if (!offlineSecs) return;
    showingCacheRef.current = false;
    setSections(offlineSecs);
    setOffline(true);
    setStale(true);
    setError(null);
  }, [downloads, error, statusVersion]);

  // Après un favori ou un « vu », on recharge l'accueil pour que les statuts
  // annoncés restent justes. L'état de téléchargement, lui, est local et suivi
  // en direct (badge + actions), sans rechargement.
  const reloadSilently = useCallback(() => load({ silent: true }), [load]);
  // Retour du réseau : l'accueil affiché se remet à jour en silence.
  useBackOnline(reloadSilently);
  const { actionsFor, hintFor } = useItemActions(reloadSilently);

  // Premier affichage : la COPIE du dernier accueil s'affiche tout de suite
  // (sans écran de chargement), puis le serveur la met à jour en silence. Sans
  // copie (tout premier lancement), l'écran de chargement ne dure que le 1er
  // temps du chargement. Ensuite, chaque retour sur l'accueil rafraîchit en
  // silence, sans démonter la liste.
  useFocusEffect(
    useCallback(() => {
      if (loadedRef.current) {
        // Fenêtre de fraîcheur : pas de rechargement si le dernier a réussi
        // il y a moins d'une minute.
        if (shouldRefresh(lastOkRef.current, staleRef.current)) reloadSilently();
        return;
      }
      setLoading(true);
      let cancelled = false;
      const shown = () => {
        if (loadedRef.current) return;
        loadedRef.current = true;
        setLoading(false);
        focusTitle();
      };
      (async () => {
        const cached = await readHomeCache(auth);
        if (cancelled) return;
        if (cached) {
          showingCacheRef.current = true;
          setSections(cached);
          shown();
          load({ silent: true });
          return;
        }
        const result = await load({ onPartial: shown });
        // Annulé (écran quitté, ou relancé entre-temps) : le chargement
        // suivant se chargera de l'affichage.
        if (result !== 'aborted') shown();
      })();
      return () => {
        cancelled = true;
      };
    }, [auth, load, reloadSilently, focusTitle])
  );

  // « Tirer pour actualiser » : la liste reste affichée pendant la requête,
  // puis le résultat est annoncé.
  async function onRefresh() {
    setRefreshing(true);
    const result = await load({ silent: true });
    setRefreshing(false);
    if (result === 'ok') announce('Accueil actualisé');
    else if (result === 'failed') announce('Actualisation impossible');
  }

  // « Réessayer » depuis l'écran d'erreur : chargement complet.
  async function onRetry() {
    setLoading(true);
    let done = false;
    const show = () => {
      if (done) return;
      done = true;
      setLoading(false);
      focusTitle();
    };
    const result = await load({ onPartial: show });
    if (result !== 'aborted') show();
  }

  function dropFromSection(kind, itemId) {
    setSections((prev) =>
      prev
        .map((s) => (s.kind === kind ? { ...s, data: s.data.filter((d) => d.Id !== itemId) } : s))
        .filter((s) => s.kind === 'library' || s.data.length > 0)
    );
  }

  // Retire un épisode/film de « Reprendre la lecture » (progression effacée).
  function confirmRemoveResume(item) {
    const name = item.SeriesName ? `${item.SeriesName} — ${item.Name}` : item.Name;
    Alert.alert(
      'Retirer de la liste ?',
      `« ${name} » sera retiré de « Reprendre la lecture ». La progression sera effacée, mais le titre reste dans ta bibliothèque.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Retirer',
          style: 'destructive',
          onPress: async () => {
            dropFromSection('resume', item.Id);
            announce(`${item.Name} retiré de la liste`);
            try {
              await api.removeFromResume(auth.server, auth.token, auth.userId, item.Id);
              // La copie du téléphone ne doit pas faire revenir la position retirée.
              forgetLocalProgress(item.Id);
            } catch {
              announce('Le serveur a refusé, la liste est rétablie');
              reloadSilently();
            }
          },
        },
      ]
    );
  }

  // Les actions communes viennent du code partagé ; on n'ajoute ici que
  // celles propres à chaque section de l'accueil.
  function sectionActions(item, kind) {
    // Pas d'actions média sur les bibliothèques, collections et playlists.
    if (kind === 'library' || kind === 'folder') return undefined;
    const extra = [];
    if (kind === 'resume') {
      extra.push({ name: 'Retirer de la liste', onPress: () => confirmRemoveResume(item) });
    }
    if (kind === 'newepisodes') {
      extra.push({
        name: 'Retirer des nouveaux épisodes',
        onPress: () => {
          removeUnseen(auth, item.Id);
          announce(`${item.Name} retiré des nouveaux épisodes`);
        },
      });
    }
    // Jellyfin ne sait pas retirer une série de « À suivre » : masquée sur ce
    // téléphone, elle revient dès qu'un de ses épisodes est relancé.
    if ((kind === 'nextup' || kind === 'offlineNext') && item.SeriesId) {
      extra.push({
        name: 'Retirer de À suivre',
        onPress: () => {
          hideSeriesFromNextUp(auth, item.SeriesId);
          announce(`${item.SeriesName || item.Name} retiré de À suivre`);
        },
      });
    }
    return actionsFor(item, extra);
  }

  // Un même titre peut figurer dans deux sections (Reprendre et Favoris) :
  // la clé de focus inclut la section.
  const cardKey = (item, kind) => `${kind}:${item.Id}`;

  function openItem(item, kind) {
    markOpened(cardKey(item, kind));
    if (kind === 'library' || kind === 'folder') {
      // Bibliothèque, collection ou playlist : on parcourt son contenu.
      navigation.navigate('LibraryItems', { parentId: item.Id, title: item.Name });
    } else if (item.Type === 'Episode' || item.Type === 'Movie') {
      navigation.navigate('Player', { itemId: item.Id });
    } else if (item.Type === 'Season' && item.SeriesId) {
      // Saison ajoutée récemment : on ouvre la fiche de sa série.
      navigation.navigate('Detail', { itemId: item.SeriesId, title: item.SeriesName });
    } else {
      navigation.navigate('Detail', { itemId: item.Id, title: item.Name });
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Chargement de l'accueil…
        </Text>
      </View>
    );
  }

  if (error) {
    const hasLocal = Object.keys(downloads || {}).length > 0;
    return (
      <ErrorView
        message={error}
        onRetry={onRetry}
        hasLocalContent={hasLocal}
        onViewDownloads={() => navigation.navigate('Téléchargements')}
      />
    );
  }

  // « Prochains épisodes » : bouton sous « À suivre », sinon sous la première
  // section du serveur. Pas hors ligne : la liste vient du serveur.
  const upcomingAfter = offline
    ? null
    : (
        shownSections.find((s) => s.kind === 'nextup') ||
        shownSections.find((s) => s.kind !== 'newepisodes')
      )?.key;

  return (
    <SectionList
      style={styles.list}
      contentContainerStyle={styles.content}
      sections={shownSections}
      keyExtractor={(item) => item.Id}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
      }
      ListHeaderComponent={<StaleBanner visible={stale} />}
      ListEmptyComponent={
        offline ? <Text style={styles.offlineEmpty}>Rien en cours de lecture dans tes téléchargements.</Text> : null
      }
      ListFooterComponent={
        offline ? (
          <Pressable
            style={({ pressed }) => [styles.offlineBtn, pressed && ui.pressed]}
            onPress={() => navigation.navigate('Téléchargements')}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Voir tous les téléchargements"
          >
            <Text style={styles.offlineBtnText} accessible={false}>
              Voir tous les téléchargements
            </Text>
          </Pressable>
        ) : null
      }
      renderSectionHeader={({ section }) => (
        <Text
          ref={section === shownSections[0] ? titleRef : undefined}
          style={styles.sectionHeader}
          accessibilityRole="header"
        >
          {section.title}
        </Text>
      )}
      renderItem={({ item, section }) => (
        <MediaCard
          ref={refFor(cardKey(item, section.kind))}
          item={item}
          onPress={() => openItem(item, section.kind)}
          hint={hintFor(item)}
          trackDownload={section.kind !== 'library' && section.kind !== 'folder'}
          actions={sectionActions(item, section.kind)}
        />
      )}
      renderSectionFooter={({ section }) =>
        section.kind === 'newepisodes' ? (
          <Pressable
            style={({ pressed }) => [styles.offlineBtn, pressed && ui.pressed]}
            onPress={() => {
              clearUnseen(auth);
              announce('Liste des nouveaux épisodes vidée');
            }}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Vider la liste des nouveaux épisodes"
          >
            <Text style={styles.offlineBtnText} accessible={false}>
              Vider la liste des nouveaux épisodes
            </Text>
          </Pressable>
        ) : section.key === upcomingAfter ? (
          <Pressable
            style={({ pressed }) => [styles.offlineBtn, pressed && ui.pressed]}
            onPress={() => navigation.navigate('Upcoming')}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Prochains épisodes"
            accessibilityHint="Dates de sortie des épisodes à venir de tes séries"
          >
            <Text style={styles.offlineBtnText} accessible={false}>Prochains épisodes</Text>
          </Pressable>
        ) : null
      }
      stickySectionHeadersEnabled={false}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.md, fontSize: 15 },
  offlineEmpty: { color: colors.textDim, fontSize: 16, marginTop: spacing.lg },
  offlineBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginTop: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  offlineBtnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  sectionHeader: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
});
