import React from 'react';
import { View, Text, SectionList, Pressable, StyleSheet, Alert } from 'react-native';
import { useDownloads } from '../context/DownloadContext';
import MediaCard from '../components/MediaCard';
import { colors, spacing, formatBytes, ui } from '../theme';

// Extrait le numéro d'une saison (« Season 1 », « Saison 12 ») pour l'ordonner.
function seasonNum(name) {
  const m = String(name || '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 999;
}

export default function DownloadsScreen({ navigation }) {
  const { downloads, active, paused, pauseDownload, resumeDownload, cancelDownload, removeDownload, totalBytes } =
    useDownloads();
  const done = Object.values(downloads).filter((d) => d.status === 'done');
  const activeIds = Object.keys(active || {});
  const pausedList = Object.values(paused || {});

  // Regroupe comme dans la bibliothèque : films à part, épisodes par
  // Série › Saison, triés par numéro d'épisode.
  const movies = done.filter((d) => d.item.Type !== 'Episode');
  const groups = {};
  done
    .filter((d) => d.item.Type === 'Episode')
    .forEach((d) => {
      const series = d.item.SeriesName || 'Série';
      const season = d.item.SeasonName || 'Saison';
      const key = `${series}||${season}`;
      if (!groups[key]) groups[key] = { series, season, sNum: seasonNum(season), items: [] };
      groups[key].items.push(d);
    });

  const sections = [];
  if (movies.length) {
    movies.sort((a, b) => (a.item.Name || '').localeCompare(b.item.Name || ''));
    sections.push({ title: 'Films', kind: 'movies', data: movies });
  }
  Object.values(groups)
    .sort((a, b) => a.series.localeCompare(b.series) || a.sNum - b.sNum)
    .forEach((g) => {
      g.items.sort((a, b) => (a.item.IndexNumber || 0) - (b.item.IndexNumber || 0));
      sections.push({ title: `${g.series} · ${g.season}`, kind: 'episodes', data: g.items });
    });

  function confirmRemove(entry) {
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${entry.item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => removeDownload(entry.item.Id) },
    ]);
  }

  return (
    <SectionList
      style={styles.screen}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(d) => d.item.Id}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        <View>
          <Text
            style={styles.storage}
            accessibilityLabel={`Stockage utilisé : ${formatBytes(totalBytes)}, ${done.length} éléments`}
          >
            {formatBytes(totalBytes)} · {done.length} élément{done.length > 1 ? 's' : ''}
          </Text>
          {activeIds.length > 0 ? (
            <View style={styles.activeBox} accessibilityLiveRegion="polite">
              <Text style={styles.activeTitle} accessibilityRole="header">
                Téléchargements en cours ({activeIds.length})
              </Text>
              {activeIds.map((id) => {
                const p = active[id];
                const label = p >= 0 ? `${Math.round(p * 100)} %` : 'en cours…';
                return (
                  <View key={id} style={styles.rowBtns}>
                    <Pressable
                      style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                      android_ripple={ui.ripple}
                      hitSlop={ui.hitSlop}
                      onPress={() => pauseDownload(id)}
                      accessible={true}
                      accessibilityRole="button"
                      accessibilityLabel={`Téléchargement à ${label}. Mettre en pause`}
                    >
                      <Text style={styles.smallBtnText} accessible={false}>
                        Pause ({label})
                      </Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                      android_ripple={ui.ripple}
                      hitSlop={ui.hitSlop}
                      onPress={() => cancelDownload(id)}
                      accessible={true}
                      accessibilityRole="button"
                      accessibilityLabel="Annuler ce téléchargement"
                    >
                      <Text style={styles.cancelText} accessible={false}>
                        Annuler
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : null}
          {pausedList.length > 0 ? (
            <View style={styles.activeBox}>
              <Text style={styles.activeTitle} accessibilityRole="header">
                En pause ({pausedList.length})
              </Text>
              {pausedList.map((p) => (
                <View key={p.item.Id} style={styles.rowBtns}>
                  <Text style={styles.pausedName} numberOfLines={1}>
                    {p.item.Name}
                  </Text>
                  <Pressable
                    style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                    android_ripple={ui.ripple}
                    hitSlop={ui.hitSlop}
                    onPress={() => resumeDownload(p.item.Id)}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={`Reprendre le téléchargement de ${p.item.Name}`}
                  >
                    <Text style={styles.smallBtnText} accessible={false}>
                      Reprendre
                    </Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                    android_ripple={ui.ripple}
                    hitSlop={ui.hitSlop}
                    onPress={() => cancelDownload(p.item.Id)}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={`Annuler le téléchargement de ${p.item.Name}`}
                  >
                    <Text style={styles.cancelText} accessible={false}>
                      Annuler
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      }
      renderSectionHeader={({ section }) =>
        section.data.length ? (
          <Text style={styles.sectionHeader} accessibilityRole="header">
            {section.title}
          </Text>
        ) : null
      }
      ListEmptyComponent={
        <Text style={styles.empty}>Aucun téléchargement. Ouvre un film ou une série pour télécharger.</Text>
      }
      renderItem={({ item: entry, section }) => (
        <MediaCard
          item={entry.item}
          subtitleOverride={
            section.kind === 'episodes'
              ? `Épisode ${entry.item.IndexNumber ?? '?'} · ${formatBytes(entry.sizeBytes)}`
              : formatBytes(entry.sizeBytes)
          }
          onPress={() => navigation.navigate('Player', { itemId: entry.item.Id })}
          actions={[{ name: 'Supprimer le téléchargement', onPress: () => confirmRemove(entry) }]}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  header: { color: colors.text, fontSize: 28, fontWeight: '800' },
  storage: { color: colors.textDim, fontSize: 15, marginTop: spacing.xs, marginBottom: spacing.lg },
  sectionHeader: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16, lineHeight: 24 },
  activeBox: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  activeTitle: { color: colors.text, fontSize: 15, fontWeight: '700', marginBottom: spacing.sm },
  cancelText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
  rowBtns: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap', marginTop: spacing.xs },
  smallBtn: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, minHeight: 48, justifyContent: 'center' },
  smallBtnText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  pausedName: { color: colors.text, fontSize: 15, flexShrink: 1 },
});
