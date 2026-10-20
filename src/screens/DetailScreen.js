import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads, useItemProgress } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import { useScreenFocus } from '../hooks/useA11yFocus';
import { useItemActions } from '../hooks/useItemActions';
import { useLocalProgressVersion } from '../hooks/useLocalProgress';
import { effectiveStatus, peekLocalProgress, forgetLocalProgress } from '../utils/localProgress';
import { tapFeedback, selectionFeedback } from '../utils/haptics';
import { colors, spacing, formatDuration, ui } from '../theme';

function DownloadButton({ label, a11y, onPress, small }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.dlBtn, small && styles.dlBtnSmall, pressed && ui.pressed]}
      onPress={() => {
        tapFeedback();
        onPress();
      }}
      android_ripple={ui.ripple}
      hitSlop={ui.hitSlop}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y || label}
    >
      <Text style={[styles.dlBtnText, small && styles.dlBtnTextSmall]} accessible={false}>{label}</Text>
    </Pressable>
  );
}

// Bouton de téléchargement du FILM : seul ce bouton s'abonne à la progression,
// la fiche ne se re-rend pas à chaque avancée du téléchargement.
function MovieDownloadButton({ itemId, downloaded, onDownload }) {
  const p = useItemProgress(itemId);
  let label = 'Télécharger ce film';
  let a11y;
  if (downloaded) label = 'Déjà téléchargé';
  else if (p !== undefined) {
    label = p >= 0 ? `Téléchargement ${Math.round(p * 100)} %` : 'Téléchargement en cours…';
    // Lu par paliers de 10 % : le bouton focalisé n'est pas relu à chaque point.
    a11y = p >= 0 ? `Téléchargement ${Math.floor(p * 10) * 10} pour cent` : 'Téléchargement en cours';
  }
  return (
    <DownloadButton
      label={label}
      a11y={a11y}
      onPress={() => {
        if (!downloaded && p === undefined) onDownload();
      }}
    />
  );
}

// Boutons « Marquer vu » / « Favori ». Composant du MODULE (et non défini dans
// DetailScreen) : React le met à jour sans le démonter, le focus TalkBack posé
// sur l'un des boutons ne saute plus à chaque re-rendu de la fiche.
function StatusButtons({ played, favorite, onToggleWatched, onToggleFavorite }) {
  return (
    <View style={styles.statusRow}>
      <Pressable
        style={({ pressed }) => [styles.statusBtn, played && styles.statusBtnActive, pressed && ui.pressed]}
        onPress={() => {
          selectionFeedback();
          onToggleWatched();
        }}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={played ? 'Marquer comme non vu' : 'Marquer comme vu'}
        accessibilityState={{ selected: played }}
      >
        <Text style={[styles.statusText, played && styles.statusTextActive]} accessible={false}>
          {played ? 'Vu' : 'Marquer vu'}
        </Text>
      </Pressable>
      <Pressable
        style={({ pressed }) => [styles.statusBtn, favorite && styles.statusBtnActive, pressed && ui.pressed]}
        onPress={() => {
          selectionFeedback();
          onToggleFavorite();
        }}
        android_ripple={ui.ripple}
        hitSlop={ui.hitSlop}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        accessibilityState={{ selected: favorite }}
      >
        <Text style={[styles.statusText, favorite && styles.statusTextActive]} accessible={false}>
          {favorite ? 'Favori' : 'Ajouter aux favoris'}
        </Text>
      </Pressable>
    </View>
  );
}

export default function DetailScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { downloadMany, isDownloaded } = useDownloads();
  // Téléchargement unitaire (film, épisode) par le code partagé : annonce
  // « Téléchargement de … lancé » et annonce vocale en cas d'échec ; action à
  // 3 états des épisodes (télécharger / annuler / supprimer).
  const { startDownload, downloadActionFor } = useItemActions();
  // Positions gardées sur le téléphone : la fiche se re-rend quand l'une change,
  // pour que « vu » (boutons, actions des épisodes) dise la même chose que les cartes.
  useLocalProgressVersion();
  const playedNow = (it) =>
    effectiveStatus(it?.UserData, it?.RunTimeTicks, peekLocalProgress(it?.Id)).played;
  const { itemId, title } = route.params;
  const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
  const loadedRef = useRef(false); // la fiche a déjà été affichée une fois

  const [item, setItem] = useState(null);
  const [seasons, setSeasons] = useState([]);
  // Saisons en ACCORDÉON : chaque saison se déplie sur place (comme l'onglet
  // Téléchargements). Épisodes chargés à la première ouverture.
  const [openSeasons, setOpenSeasons] = useState({}); // { [seasonId]: true }
  const [episodesBySeason, setEpisodesBySeason] = useState({}); // { [seasonId]: Episode[] }
  const episodesRef = useRef(episodesBySeason);
  episodesRef.current = episodesBySeason;
  const [loadingSeasons, setLoadingSeasons] = useState({}); // { [seasonId]: true }
  const [loading, setLoading] = useState(true);
  // Erreur de chargement (serveur injoignable…) : affichée avec « Réessayer »
  // au lieu d'un spinner qui tournerait indéfiniment.
  const [error, setError] = useState(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: title || 'Détail' });
  }, [navigation, title]);

  // Chargement de la fiche. Renvoie la fonction d'annulation (utilisée par
  // useFocusEffect).
  //  - complet (ouverture, « Réessayer ») : spinner, saisons repliées ;
  //  - `silent` (retour depuis le lecteur…) : la fiche reste affichée, les
  //    saisons ouvertes le restent, et les épisodes des saisons déjà chargées
  //    sont rechargés en arrière-plan (statut « vu », progression). Un échec
  //    garde simplement l'affichage.
  const load = useCallback(
    ({ silent = false } = {}) => {
      let alive = true;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      (async () => {
        const it = await api.getItem(auth.server, auth.token, auth.userId, itemId);
        if (!alive) return;
        setItem(it);
        setError(null);
        // Un dossier ou une collection n'a pas de saisons : on renvoie vers
        // l'écran de liste, qui prend son nom comme en-tête.
        if (it.IsFolder && it.Type !== 'Series') {
          navigation.replace('LibraryItems', { parentId: it.Id, title: it.Name });
          return;
        }
        if (it.Type === 'Series') {
          const s = await api.getSeasons(auth.server, auth.token, auth.userId, itemId);
          if (!alive) return;
          setSeasons(s);
          if (!silent) {
            // Les saisons démarrent repliées ; épisodes chargés à l'ouverture.
            setOpenSeasons({});
            setEpisodesBySeason({});
          } else {
            await Promise.all(
              Object.keys(episodesRef.current).map(async (seasonId) => {
                try {
                  const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, it.Id, seasonId);
                  if (alive) setEpisodesBySeason((m) => ({ ...m, [seasonId]: eps }));
                } catch {
                  // Échec silencieux : on garde les épisodes déjà affichés.
                }
              })
            );
          }
        }
        loadedRef.current = true;
      })()
        .catch((e) => {
          if (alive && !silent) setError(e?.message || 'Chargement de la fiche impossible.');
        })
        .finally(() => {
          if (alive && !silent) {
            setLoading(false);
            focusTitle();
          }
        });
      return () => {
        alive = false;
      };
    },
    [auth, itemId, navigation, focusTitle]
  );

  useFocusEffect(useCallback(() => load({ silent: loadedRef.current }), [load]));

  // Marquer vu / non vu et favori — l'état est mis à jour localement tout de suite
  // pour que TalkBack annonce le résultat sans attendre le serveur.
  async function toggleWatched() {
    const next = !playedNow(item);
    setItem((prev) => ({ ...prev, UserData: { ...prev.UserData, Played: next } }));
    AccessibilityInfo.announceForAccessibility(next ? 'Marqué comme vu' : 'Marqué comme non vu');
    try {
      await api.setPlayed(auth.server, auth.token, auth.userId, item.Id, next);
      // Choix explicite accepté par le serveur : une ancienne position locale
      // ne doit plus le contredire.
      forgetLocalProgress(item.Id);
    } catch {
      setItem((prev) => ({ ...prev, UserData: { ...prev.UserData, Played: !next } }));
      AccessibilityInfo.announceForAccessibility('Échec de la mise à jour');
    }
  }

  async function toggleFavorite() {
    const next = !item.UserData?.IsFavorite;
    setItem((prev) => ({ ...prev, UserData: { ...prev.UserData, IsFavorite: next } }));
    AccessibilityInfo.announceForAccessibility(next ? 'Ajouté aux favoris' : 'Retiré des favoris');
    try {
      await api.setFavorite(auth.server, auth.token, auth.userId, item.Id, next);
    } catch {
      setItem((prev) => ({ ...prev, UserData: { ...prev.UserData, IsFavorite: !next } }));
      AccessibilityInfo.announceForAccessibility('Échec de la mise à jour');
    }
  }

  // Bascule vu/favori pour un épisode de la liste (mise à jour immédiate à
  // l'écran, annulée si le serveur refuse).
  async function toggleEpisode(ep, field) {
    const isPlayed = field === 'Played';
    const next = !(isPlayed ? playedNow(ep) : ep.UserData?.IsFavorite);
    const patch = (v) =>
      setEpisodesBySeason((prev) => {
        const copy = {};
        for (const k of Object.keys(prev)) {
          copy[k] = prev[k].map((e) =>
            e.Id === ep.Id
              ? { ...e, UserData: { ...e.UserData, [isPlayed ? 'Played' : 'IsFavorite']: v } }
              : e
          );
        }
        return copy;
      });
    patch(next);
    AccessibilityInfo.announceForAccessibility(
      isPlayed
        ? next
          ? `${ep.Name} marqué vu`
          : `${ep.Name} marqué non vu`
        : next
          ? `${ep.Name} ajouté aux favoris`
          : `${ep.Name} retiré des favoris`
    );
    try {
      if (isPlayed) {
        await api.setPlayed(auth.server, auth.token, auth.userId, ep.Id, next);
        forgetLocalProgress(ep.Id); // le choix explicite l'emporte sur la position locale
      } else {
        await api.setFavorite(auth.server, auth.token, auth.userId, ep.Id, next);
      }
    } catch {
      patch(!next);
      AccessibilityInfo.announceForAccessibility('Échec de la mise à jour');
    }
  }

  // Déplie / replie une saison ; charge ses épisodes à la première ouverture.
  async function toggleSeason(season) {
    selectionFeedback();
    const willOpen = !openSeasons[season.Id];
    setOpenSeasons((o) => ({ ...o, [season.Id]: willOpen }));
    if (!willOpen) {
      AccessibilityInfo.announceForAccessibility(`${season.Name} replié`);
      return;
    }
    if (episodesBySeason[season.Id]) {
      AccessibilityInfo.announceForAccessibility(
        `${season.Name} déplié, ${episodesBySeason[season.Id].length} épisodes`
      );
      return;
    }
    setLoadingSeasons((l) => ({ ...l, [season.Id]: true }));
    try {
      const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, season.Id);
      setEpisodesBySeason((m) => ({ ...m, [season.Id]: eps }));
      AccessibilityInfo.announceForAccessibility(`${season.Name} déplié, ${eps.length} épisodes`);
    } catch {
      AccessibilityInfo.announceForAccessibility('Échec du chargement des épisodes');
    } finally {
      setLoadingSeasons((l) => ({ ...l, [season.Id]: false }));
    }
  }

  // Les transferts se poursuivent en arrière-plan (file sérielle) : on annonce
  // combien d'épisodes ont RÉELLEMENT été ajoutés à la file (les épisodes déjà
  // téléchargés ou en cours ne sont pas comptés). La progression de chacun est
  // visible dans l'onglet Téléchargements.
  function announceQueued(label, { started, skipped, failed, nospace }) {
    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    let msg;
    if (started === 0 && failed === 0) {
      msg = `${label} : tous les épisodes sont déjà téléchargés ou en cours`;
    } else {
      msg = `${label} : ${plural(started, 'épisode')} ajouté${started > 1 ? 's' : ''} à la file`;
      if (skipped > 0) msg += `, ${skipped} déjà téléchargé${skipped > 1 ? 's' : ''} ou en cours`;
    }
    if (nospace) {
      // Arrêt sur manque de place : les épisodes restants ne sont pas lancés.
      msg += `. Espace de stockage insuffisant : ${plural(failed, 'épisode')} non lancé${failed > 1 ? 's' : ''}`;
    } else if (failed > 0) {
      msg += `, ${plural(failed, 'échec')}`;
    }
    AccessibilityInfo.announceForAccessibility(msg);
  }

  async function downloadSeason(season) {
    AccessibilityInfo.announceForAccessibility(`Préparation du téléchargement de ${season.Name}…`);
    let eps = episodesBySeason[season.Id];
    if (!eps) {
      try {
        eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, season.Id);
        setEpisodesBySeason((m) => ({ ...m, [season.Id]: eps }));
      } catch {
        AccessibilityInfo.announceForAccessibility('Échec du chargement de la saison');
        return;
      }
    }
    const r = await downloadMany(eps);
    announceQueued(season.Name, r);
  }

  async function downloadSeries() {
    AccessibilityInfo.announceForAccessibility('Préparation du téléchargement de la série entière…');
    const sum = { started: 0, skipped: 0, failed: 0, nospace: false };
    for (const s of seasons) {
      if (sum.nospace) break; // plus de place : saisons suivantes non lancées
      try {
        const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, s.Id);
        const r = await downloadMany(eps);
        sum.started += r.started;
        sum.skipped += r.skipped;
        sum.failed += r.failed;
        sum.nospace = sum.nospace || !!r.nospace;
      } catch {
        AccessibilityInfo.announceForAccessibility(`${s.Name} n'a pas pu être lue`);
      }
    }
    announceQueued('Série entière', sum);
  }

  // Une carte d'épisode (badge de téléchargement en direct géré par la carte
  // elle-même via `trackDownload` + actions TalkBack).
  function renderEpisode(ep) {
    const epActions = [
      {
        name: playedNow(ep) ? 'Marquer comme non vu' : 'Marquer comme vu',
        onPress: () => toggleEpisode(ep, 'Played'),
      },
      {
        name: ep.UserData?.IsFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris',
        onPress: () => toggleEpisode(ep, 'Favorite'),
      },
    ];
    // Téléchargement à 3 états, mêmes règles que l'accueil : Télécharger,
    // Annuler le téléchargement, ou Supprimer l'épisode téléchargé.
    const dlAction = downloadActionFor(ep);
    if (dlAction) epActions.push(dlAction);
    return (
      <MediaCard
        key={ep.Id}
        ref={refFor(ep.Id)}
        item={ep}
        subtitleOverride={`Épisode ${ep.IndexNumber ?? '?'}`}
        trackDownload
        onPress={() => {
          markOpened(ep.Id);
          navigation.navigate('Player', { itemId: ep.Id });
        }}
        actions={epActions}
      />
    );
  }

  // Erreur : message annoncé (ErrorView) + « Réessayer », jamais de spinner infini.
  if (error && !loading) {
    return <ErrorView message={error} onRetry={() => load()} />;
  }

  if (loading || !item) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Chargement de la fiche…
        </Text>
      </View>
    );
  }

  // Film : bouton lecture + téléchargement directs.
  if (item.Type === 'Movie') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text ref={titleRef} accessible={true} style={styles.title} accessibilityRole="header">{item.Name}</Text>
        <Text style={styles.meta}>{formatDuration(item.RunTimeTicks)}</Text>
        {item.Overview ? <Text style={styles.overview}>{item.Overview}</Text> : null}
        <Pressable
          style={({ pressed }) => [styles.playBtn, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            navigation.navigate('Player', { itemId: item.Id });
          }}
          android_ripple={ui.rippleDark}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Lire ${item.Name}`}
        >
          <Text style={styles.playBtnText} accessible={false}>▶  Lire</Text>
        </Pressable>
        <MovieDownloadButton
          itemId={item.Id}
          downloaded={isDownloaded(item.Id)}
          onDownload={() => startDownload(item)}
        />
        <StatusButtons
          played={playedNow(item)}
          favorite={!!item.UserData?.IsFavorite}
          onToggleWatched={toggleWatched}
          onToggleFavorite={toggleFavorite}
        />
      </ScrollView>
    );
  }

  // Série : sélecteur de saison + liste d'épisodes + téléchargements groupés.
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text ref={titleRef} accessible={true} style={styles.title} accessibilityRole="header">{item.Name}</Text>
      {item.Overview ? <Text style={styles.overview}>{item.Overview}</Text> : null}

      <DownloadButton label="Télécharger la série entière" onPress={downloadSeries} />
      <StatusButtons
        played={!!item.UserData?.Played}
        favorite={!!item.UserData?.IsFavorite}
        onToggleWatched={toggleWatched}
        onToggleFavorite={toggleFavorite}
      />

      <Text style={styles.subHeader} accessibilityRole="header">Saisons</Text>
      {seasons.map((s) => {
        const expanded = !!openSeasons[s.Id];
        const eps = episodesBySeason[s.Id] || [];
        const loadingEps = !!loadingSeasons[s.Id];
        return (
          <View key={s.Id}>
            <Pressable
              style={({ pressed }) => [styles.season, expanded && styles.seasonOpen, pressed && ui.pressed]}
              onPress={() => toggleSeason(s)}
              android_ripple={ui.ripple}
              hitSlop={ui.hitSlop}
              accessible={true}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={s.Name}
              accessibilityHint={expanded ? 'Toucher pour replier' : 'Toucher pour afficher les épisodes'}
            >
              <Text style={styles.seasonText} accessible={false}>{s.Name}</Text>
              <Text style={styles.chevron} accessible={false}>{expanded ? '▾' : '▸'}</Text>
            </Pressable>
            {expanded ? (
              <View style={styles.seasonBody}>
                <DownloadButton label="Télécharger la saison" onPress={() => downloadSeason(s)} small />
                {loadingEps ? (
                  <View style={styles.epsLoading}>
                    <ActivityIndicator color={colors.accent} />
                    <Text style={styles.loadingText} accessibilityLiveRegion="polite">
                      Chargement des épisodes…
                    </Text>
                  </View>
                ) : (
                  eps.map(renderEpisode)
                )}
              </View>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.sm, fontSize: 15 },
  epsLoading: { alignItems: 'center', marginVertical: spacing.md },
  title: { color: colors.text, fontSize: 28, fontWeight: '800', marginBottom: spacing.xs },
  meta: { color: colors.textDim, fontSize: 15, marginBottom: spacing.md },
  overview: { color: colors.textDim, fontSize: 15, lineHeight: 22, marginBottom: spacing.lg },
  subHeader: { color: colors.text, fontSize: 20, fontWeight: '700', marginTop: spacing.lg, marginBottom: spacing.sm },
  playBtn: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
    minHeight: 52,
    justifyContent: 'center',
  },
  playBtnText: { color: colors.bg, fontSize: 18, fontWeight: '700' },
  dlBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  dlBtnSmall: { padding: spacing.sm, minHeight: 48, marginTop: 2, justifyContent: 'center' },
  dlBtnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  dlBtnTextSmall: { fontSize: 14 },
  // Accordéon de saison (même logique que l'onglet Téléchargements).
  season: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.md,
    marginTop: spacing.sm,
    minHeight: 56,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...ui.shadow,
  },
  seasonOpen: { borderColor: colors.accent },
  seasonText: { color: colors.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  chevron: { color: colors.accent, fontSize: 20, fontWeight: '700', marginLeft: spacing.sm },
  seasonBody: { paddingLeft: spacing.sm, marginTop: spacing.xs, marginBottom: spacing.sm },
  statusRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  statusBtn: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statusBtnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  statusText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  statusTextActive: { color: colors.bg },
});
