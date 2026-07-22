import React, { useCallback, useLayoutEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import * as api from '../api/jellyfin';
import MediaCard from '../components/MediaCard';
import { colors, spacing, formatDuration } from '../theme';

function DownloadButton({ label, onPress, small }) {
  return (
    <Pressable
      style={[styles.dlBtn, small && styles.dlBtnSmall]}
      onPress={onPress}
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

  const [item, setItem] = useState(null);
  const [seasons, setSeasons] = useState([]);
  const [selectedSeason, setSelectedSeason] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [loading, setLoading] = useState(true);

  useLayoutEffect(() => {
    navigation.setOptions({ title: title || 'Détail' });
  }, [navigation, title]);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setLoading(true);
      (async () => {
        const it = await api.getItem(auth.server, auth.token, auth.userId, itemId);
        if (!alive) return;
        setItem(it);
        if (it.Type === 'Series') {
          const s = await api.getSeasons(auth.server, auth.token, auth.userId, itemId);
          if (!alive) return;
          setSeasons(s);
          if (s.length) {
            setSelectedSeason(s[0]);
            const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, itemId, s[0].Id);
            if (alive) setEpisodes(eps);
          }
        }
      })()
        .catch(() => {})
        .finally(() => alive && setLoading(false));
      return () => {
        alive = false;
      };
    }, [auth, itemId])
  );

  // Marquer vu / non vu et favori — l'état est mis à jour localement tout de suite
  // pour que VoiceOver annonce le résultat sans attendre le serveur.
  async function toggleWatched() {
    const next = !item.UserData?.Played;
    setItem((prev) => ({ ...prev, UserData: { ...prev.UserData, Played: next } }));
    AccessibilityInfo.announceForAccessibility(next ? 'Marqué comme vu' : 'Marqué comme non vu');
    try {
      await api.setPlayed(auth.server, auth.token, auth.userId, item.Id, next);
    } catch (e) {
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
    } catch (e) {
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
          style={[styles.statusBtn, played && styles.statusBtnActive]}
          onPress={toggleWatched}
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
          style={[styles.statusBtn, fav && styles.statusBtnActive]}
          onPress={toggleFavorite}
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
      setEpisodes((prev) =>
        prev.map((e) =>
          e.Id === ep.Id
            ? { ...e, UserData: { ...e.UserData, [isPlayed ? 'Played' : 'IsFavorite']: v } }
            : e
        )
      );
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
    } catch (e) {
      patch(!next);
      AccessibilityInfo.announceForAccessibility('Échec de la mise à jour');
    }
  }

  async function pickSeason(season) {
    setSelectedSeason(season);
    setEpisodes([]);
    const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, season.Id);
    setEpisodes(eps);
    AccessibilityInfo.announceForAccessibility(`${season.Name}, ${eps.length} épisodes`);
  }

  // Un compte-rendu est annoncé à la fin : sans lui, un épisode manquant
  // passerait totalement inaperçu.
  function announceReport(label, total, ok, failed) {
    if (failed === 0) {
      AccessibilityInfo.announceForAccessibility(`${label} : ${ok} sur ${total} téléchargés`);
    } else {
      AccessibilityInfo.announceForAccessibility(
        `${label} : ${ok} sur ${total} téléchargés, ${failed} échec${failed > 1 ? 's' : ''}`
      );
      Alert.alert(
        'Téléchargement incomplet',
        `${ok} élément${ok > 1 ? 's' : ''} sur ${total} téléchargé${ok > 1 ? 's' : ''}. ${failed} échec${failed > 1 ? 's' : ''}. Tu peux relancer le téléchargement des éléments manquants.`
      );
    }
  }

  async function downloadSeason() {
    AccessibilityInfo.announceForAccessibility(`Téléchargement de ${selectedSeason.Name} lancé`);
    const r = await downloadMany(episodes);
    announceReport(selectedSeason.Name, r.total, r.ok, r.failed.length);
  }

  async function downloadSeries() {
    AccessibilityInfo.announceForAccessibility('Téléchargement de la série entière lancé');
    let total = 0;
    let ok = 0;
    let failed = 0;
    for (const s of seasons) {
      try {
        const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, item.Id, s.Id);
        const r = await downloadMany(eps);
        total += r.total;
        ok += r.ok;
        failed += r.failed.length;
      } catch (e) {
        AccessibilityInfo.announceForAccessibility(`${s.Name} n'a pas pu être lue`);
      }
    }
    announceReport('Série entière', total, ok, failed);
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
        <Text style={styles.title} accessibilityRole="header">{item.Name}</Text>
        <Text style={styles.meta}>{formatDuration(item.RunTimeTicks)}</Text>
        {item.Overview ? <Text style={styles.overview}>{item.Overview}</Text> : null}
        <Pressable
          style={styles.playBtn}
          onPress={() => navigation.navigate('Player', { itemId: item.Id })}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Lire ${item.Name}`}
        >
          <Text style={styles.playBtnText} accessible={false}>▶  Lire</Text>
        </Pressable>
        <DownloadButton
          label={isDownloaded(item.Id) ? 'Déjà téléchargé' : 'Télécharger ce film'}
          onPress={() => !isDownloaded(item.Id) && downloadItem(item)}
        />
        <StatusButtons />
      </ScrollView>
    );
  }

  // Série : sélecteur de saison + liste d'épisodes + téléchargements groupés.
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title} accessibilityRole="header">{item.Name}</Text>
      {item.Overview ? <Text style={styles.overview}>{item.Overview}</Text> : null}

      <DownloadButton label="Télécharger la série entière" onPress={downloadSeries} />
      <StatusButtons />

      <Text style={styles.subHeader} accessibilityRole="header">Saisons</Text>
      <View style={styles.seasonRow}>
        {seasons.map((s) => {
          const selected = selectedSeason?.Id === s.Id;
          return (
            <Pressable
              key={s.Id}
              style={[styles.seasonChip, selected && styles.seasonChipActive]}
              onPress={() => pickSeason(s)}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={s.Name}
              accessibilityState={{ selected }}
            >
              <Text
                style={[styles.seasonChipText, selected && styles.seasonChipTextActive]}
                accessible={false}
              >
                {s.Name}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {selectedSeason ? (
        <>
          <View style={styles.seasonHeaderRow}>
            <Text style={styles.subHeader} accessibilityRole="header">
              {selectedSeason.Name}
            </Text>
            <DownloadButton label="Télécharger la saison" onPress={downloadSeason} small />
          </View>
          {episodes.map((ep) => {
            const dl = isDownloaded(ep.Id);
            const prog = active[ep.Id];
            let badge = dl ? '⤓ Téléchargé' : undefined;
            if (prog !== undefined) {
              badge = prog >= 0 ? `Téléchargement ${Math.round(prog * 100)}%` : 'Téléchargement en cours…';
            }
            return (
              <View key={ep.Id}>
                <MediaCard
                  item={ep}
                  subtitleOverride={`Épisode ${ep.IndexNumber ?? '?'}`}
                  badge={badge}
                  onPress={() => navigation.navigate('Player', { itemId: ep.Id })}
                />
                <View style={styles.epActions}>
                  <Pressable
                    style={styles.epAction}
                    onPress={() => toggleEpisode(ep, 'Played')}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={
                      ep.UserData?.Played
                        ? `Marquer l'épisode ${ep.IndexNumber ?? ''} comme non vu`
                        : `Marquer l'épisode ${ep.IndexNumber ?? ''} comme vu`
                    }
                    accessibilityState={{ selected: !!ep.UserData?.Played }}
                  >
                    <Text style={styles.epActionText} accessible={false}>
                      {ep.UserData?.Played ? 'Vu' : 'Marquer vu'}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.epAction}
                    onPress={() => toggleEpisode(ep, 'Favorite')}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={
                      ep.UserData?.IsFavorite
                        ? `Retirer l'épisode ${ep.IndexNumber ?? ''} des favoris`
                        : `Ajouter l'épisode ${ep.IndexNumber ?? ''} aux favoris`
                    }
                    accessibilityState={{ selected: !!ep.UserData?.IsFavorite }}
                  >
                    <Text style={styles.epActionText} accessible={false}>
                      {ep.UserData?.IsFavorite ? 'Favori' : 'Favori ?'}
                    </Text>
                  </Pressable>
                  {!dl && prog === undefined ? (
                    <Pressable
                      style={styles.epAction}
                      onPress={() => downloadItem(ep)}
                      accessible={true}
                      accessibilityRole="button"
                      accessibilityLabel={`Télécharger l'épisode ${ep.IndexNumber ?? ''}`}
                    >
                      <Text style={styles.epActionText} accessible={false}>
                        Télécharger
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })}
        </>
      ) : null}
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
  dlBtnSmall: { padding: spacing.sm, minHeight: 40, marginTop: 2 },
  dlBtnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  dlBtnTextSmall: { fontSize: 14 },
  seasonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  seasonChip: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  seasonChipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  seasonChipText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  seasonChipTextActive: { color: colors.bg },
  seasonHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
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
  epActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  epAction: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    minHeight: 44,
    justifyContent: 'center',
  },
  epActionText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
});
