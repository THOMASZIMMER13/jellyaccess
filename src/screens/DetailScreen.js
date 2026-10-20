import React, { useCallback, useLayoutEffect, useState } from 'react';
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
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import ErrorView from '../components/ErrorView';
import { useA11yFocus } from '../hooks/useA11yFocus';
import { tapFeedback, selectionFeedback } from '../utils/haptics';
import { colors, spacing, formatDuration, ui } from '../theme';

function DownloadButton({ label, onPress, small }) {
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
      accessibilityLabel={label}
    >
      <Text style={[styles.dlBtnText, small && styles.dlBtnTextSmall]} accessible={false}>{label}</Text>
    </Pressable>
  );
}

export default function DetailScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { downloadItem, downloadMany, isDownloaded, active } = useDownloads();
  const { itemId, title } = route.params;
  const titleRef = useA11yFocus();

  const [item, setItem] = useState(null);
  const [seasons, setSeasons] = useState([]);
  // Saisons en ACCORDÉON : chaque saison se déplie sur place (comme l'onglet
  // Téléchargements). Épisodes chargés à la première ouverture.
  const [openSeasons, setOpenSeasons] = useState({}); // { [seasonId]: true }
  const [episodesBySeason, setEpisodesBySeason] = useState({}); // { [seasonId]: Episode[] }
  const [loadingSeasons, setLoadingSeasons] = useState({}); // { [seasonId]: true }
  const [loading, setLoading] = useState(true);
  // Erreur de chargement (serveur injoignable…) : affichée avec « Réessayer »
  // au lieu d'un spinner qui tournerait indéfiniment.
  const [error, setError] = useState(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: title || 'Détail' });
  }, [navigation, title]);

  // Chargement de la fiche. Renvoie la fonction d'annulation (utilisée par
  // useFocusEffect) ; rappelée telle quelle par le bouton « Réessayer ».
  const load = useCallback(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    (async () => {
      const it = await api.getItem(auth.server, auth.token, auth.userId, itemId);
      if (!alive) return;
      setItem(it);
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
        // Les saisons démarrent repliées ; on charge les épisodes à l'ouverture.
        setOpenSeasons({});
        setEpisodesBySeason({});
      }
    })()
      .catch((e) => {
        if (alive) setError(e?.message || 'Chargement de la fiche impossible.');
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [auth, itemId, navigation]);

  useFocusEffect(load);

  // Marquer vu / non vu et favori — l'état est mis à jour localement tout de suite
  // pour que VoiceOver annonce le résultat sans attendre le serveur.
  async function toggleWatched() {
    const next = !item.UserData?.Played;
    setItem((prev) => ({ ...prev, UserData: { ...prev.UserData, Played: next } }));
    AccessibilityInfo.announceForAccessibility(next ? 'Marqué comme vu' : 'Marqué comme non vu');
    try {
      await api.setPlayed(auth.server, auth.token, auth.userId, item.Id, next);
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

  function StatusButtons() {
    const played = !!item.UserData?.Played;
    const fav = !!item.UserData?.IsFavorite;
    return (
      <View style={styles.statusRow}>
        <Pressable
          style={({ pressed }) => [styles.statusBtn, played && styles.statusBtnActive, pressed && ui.pressed]}
          onPress={() => {
            selectionFeedback();
            toggleWatched();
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
          style={({ pressed }) => [styles.statusBtn, fav && styles.statusBtnActive, pressed && ui.pressed]}
          onPress={() => {
            selectionFeedback();
            toggleFavorite();
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          accessibilityState={{ selected: fav }}
        >
          <Text style={[styles.statusText, fav && styles.statusTextActive]} accessible={false}>
            {fav ? 'Favori' : 'Ajouter aux favoris'}
          </Text>
        </Pressable>
      </View>
    );
  }

  // Bascule vu/favori pour un épisode de la liste (mise à jour immédiate à
  // l'écran, annulée si le serveur refuse).
  async function toggleEpisode(ep, field) {
    const isPlayed = field === 'Played';
    const next = !(isPlayed ? ep.UserData?.Played : ep.UserData?.IsFavorite);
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
  // combien d'épisodes ont été ajoutés à la file. La progression de chacun est
  // visible dans l'onglet Téléchargements.
  function announceQueued(label, n) {
    AccessibilityInfo.announceForAccessibility(
      `${label} : ${n} épisode${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} à la file de téléchargement`
    );
  }

  // Libellé de bouton de téléchargement qui reflète l'état en direct : déjà
  // téléchargé, pourcentage en cours, ou action à lancer.
  function downloadLabel(base, id) {
    if (isDownloaded(id)) return 'Déjà téléchargé';
    const p = active[id];
    if (p !== undefined) return p >= 0 ? `Téléchargement ${Math.round(p * 100)} %` : 'Téléchargement en cours…';
    return base;
  }

  async function downloadSeason(season) {
    AccessibilityInfo.announceForAccessibility(`Téléchargement de ${season.Name} lancé`);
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
    announceQueued(season.Name, r.total);
  }

  async function downloadSeries() {
    AccessibilityInfo.announceForAccessibility('Téléchargement de la série entière lancé');
    let total = 0;
    for (const s of seasons) {
      try {
        const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, s.Id);
        const r = await downloadMany(eps);
        total += r.total;
      } catch {
        AccessibilityInfo.announceForAccessibility(`${s.Name} n'a pas pu être lue`);
      }
    }
    announceQueued('Série entière', total);
  }

  // Une carte d'épisode (badge de téléchargement en direct + actions TalkBack).
  function renderEpisode(ep) {
    const dl = isDownloaded(ep.Id);
    const prog = active[ep.Id];
    let badge = dl ? '⤓ Téléchargé' : undefined;
    if (prog !== undefined) {
      badge = prog >= 0 ? `Téléchargement ${Math.round(prog * 100)} %` : 'Téléchargement en cours…';
    }
    const epActions = [
      {
        name: ep.UserData?.Played ? 'Marquer comme non vu' : 'Marquer comme vu',
        onPress: () => toggleEpisode(ep, 'Played'),
      },
      {
        name: ep.UserData?.IsFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris',
        onPress: () => toggleEpisode(ep, 'Favorite'),
      },
    ];
    if (!dl && prog === undefined) {
      epActions.push({ name: 'Télécharger cet épisode', onPress: () => downloadItem(ep) });
    }
    return (
      <MediaCard
        key={ep.Id}
        item={ep}
        subtitleOverride={`Épisode ${ep.IndexNumber ?? '?'}`}
        badge={badge}
        onPress={() => navigation.navigate('Player', { itemId: ep.Id })}
        actions={epActions}
      />
    );
  }

  // Erreur : message annoncé (ErrorView) + « Réessayer », jamais de spinner infini.
  if (error && !loading) {
    return <ErrorView message={error} onRetry={load} />;
  }

  if (loading || !item) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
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
        <DownloadButton
          label={downloadLabel('Télécharger ce film', item.Id)}
          onPress={() => {
            if (!isDownloaded(item.Id) && active[item.Id] === undefined) downloadItem(item);
          }}
        />
        <StatusButtons />
      </ScrollView>
    );
  }

  // Série : sélecteur de saison + liste d'épisodes + téléchargements groupés.
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text ref={titleRef} accessible={true} style={styles.title} accessibilityRole="header">{item.Name}</Text>
      {item.Overview ? <Text style={styles.overview}>{item.Overview}</Text> : null}

      <DownloadButton label="Télécharger la série entière" onPress={downloadSeries} />
      <StatusButtons />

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
                  <ActivityIndicator color={colors.accent} style={{ marginVertical: spacing.md }} />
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
