import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Alert,
  AccessibilityInfo,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import { useItemActions } from '../hooks/useItemActions';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { colors, spacing } from '../theme';

export default function HomeScreen({ navigation }) {
  const { auth } = useAuth();
  const { downloads } = useDownloads();
  const [sections, setSections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
  const loadedRef = useRef(false); // l'accueil a déjà été affiché une fois

  // Chargement en cours : un nouveau chargement ou la sortie de l'écran
  // l'annule, pour qu'une réponse dépassée n'écrase pas la plus récente.
  const abortRef = useRef(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  // `silent` : rafraîchissement en arrière-plan (retour sur l'écran, après un
  // favori…). La liste reste montée, avec son défilement et le focus TalkBack ;
  // un échec laisse simplement les données déjà affichées.
  // Renvoie false si le chargement a été annulé (rien n'a été affiché).
  const load = useCallback(async ({ silent = false } = {}) => {
    if (!auth) return true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    // Une seule requête sert de sonde : si elle échoue, le serveur est
    // injoignable et on le dit, au lieu d'afficher un écran vide.
    let views;
    try {
      views = await api.getViews(auth.server, auth.token, auth.userId, { signal });
    } catch (e) {
      if (signal.aborted) return false;
      if (silent) return true;
      setError(e.message || 'Serveur injoignable.');
      setSections([]);
      return true;
    }
    if (signal.aborted) return false;
    setError(null);
    const [resume, favorites, collections, playlists] = await Promise.all([
      api.getResume(auth.server, auth.token, auth.userId, { signal }).catch(() => []),
      api.getFavorites(auth.server, auth.token, auth.userId, { signal }).catch(() => []),
      api.getCollections(auth.server, auth.token, auth.userId, { signal }).catch(() => []),
      api.getPlaylists(auth.server, auth.token, auth.userId, { signal }).catch(() => []),
    ]);
    if (signal.aborted) return false;
    // `key` stable par section : SectionList préfixe la clé de chaque carte par
    // celle de sa section (son index sinon, qui se décale quand une section
    // apparaît ou disparaît).
    const secs = [];
    if (resume.length) secs.push({ key: 'resume', title: 'Reprendre la lecture', data: resume, kind: 'resume' });
    if (favorites.length) secs.push({ key: 'favorites', title: 'Favoris', data: favorites, kind: 'favorites' });
    if (collections.length) secs.push({ key: 'collections', title: 'Collections', data: collections, kind: 'folder' });
    if (playlists.length) secs.push({ key: 'playlists', title: 'Playlists', data: playlists, kind: 'folder' });
    secs.push({ key: 'library', title: 'Bibliothèques', data: api.orderViews(views), kind: 'library' });
    setSections(secs);
    return true;
  }, [auth]);

  // Après un favori ou un « vu », on recharge l'accueil pour que les statuts
  // annoncés restent justes. L'état de téléchargement, lui, est local et suivi
  // en direct (badge + actions), sans rechargement.
  const reloadSilently = useCallback(() => load({ silent: true }), [load]);
  const { actionsFor, hintFor } = useItemActions(reloadSilently);

  // Spinner plein écran au premier affichage seulement ; ensuite, chaque retour
  // sur l'accueil rafraîchit en silence, sans démonter la liste.
  useFocusEffect(
    useCallback(() => {
      if (loadedRef.current) {
        reloadSilently();
        return;
      }
      setLoading(true);
      load().then((done) => {
        // Annulé (écran quitté, ou relancé entre-temps) : le chargement
        // suivant se chargera de l'affichage.
        if (!done) return;
        loadedRef.current = true;
        setLoading(false);
        focusTitle();
      });
    }, [load, reloadSilently, focusTitle])
  );

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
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
            AccessibilityInfo.announceForAccessibility(`${item.Name} retiré de la liste`);
            try {
              await api.removeFromResume(auth.server, auth.token, auth.userId, item.Id);
            } catch {
              AccessibilityInfo.announceForAccessibility('Le serveur a refusé, la liste est rétablie');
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
        onRetry={onRefresh}
        hasLocalContent={hasLocal}
        onViewDownloads={() => navigation.navigate('Téléchargements')}
      />
    );
  }

  return (
    <SectionList
      style={styles.list}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(item) => item.Id}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
      }
      renderSectionHeader={({ section }) => (
        <Text
          ref={section === sections[0] ? titleRef : undefined}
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
      stickySectionHeadersEnabled={false}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.md, fontSize: 15 },
  sectionHeader: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
});
