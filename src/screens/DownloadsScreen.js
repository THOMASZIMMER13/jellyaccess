import React from 'react';
import { View, Text, SectionList, Pressable, StyleSheet, Alert } from 'react-native';
import { useDownloads } from '../context/DownloadContext';
import MediaCard from '../components/MediaCard';
import FolderCard from '../components/FolderCard';
import ProgressBar from '../components/ProgressBar';
import { colors, spacing, formatBytes, ui } from '../theme';

export default function DownloadsScreen({ navigation }) {
  const { downloads, active, paused, pauseDownload, resumeDownload, cancelDownload, removeDownload, totalBytes } =
    useDownloads();
  const done = Object.values(downloads).filter((d) => d.status === 'done');
  const activeIds = Object.keys(active || {});
  const pausedList = Object.values(paused || {});

  // Films à part ; séries regroupées en DOSSIERS (une entrée par série ayant au
  // moins un épisode téléchargé). On descend ensuite Saison → épisodes.
  const movies = done.filter((d) => d.item.Type !== 'Episode');
  const seriesMap = {};
  done
    .filter((d) => d.item.Type === 'Episode')
    .forEach((d) => {
      const name = d.item.SeriesName || 'Série';
      if (!seriesMap[name]) seriesMap[name] = { name, count: 0, seasons: new Set() };
      seriesMap[name].count++;
      seriesMap[name].seasons.add(d.item.SeasonName || 'Saison');
    });
  const seriesList = Object.values(seriesMap).sort((a, b) => a.name.localeCompare(b.name));

  const sections = [];
  if (seriesList.length) sections.push({ title: 'Séries', kind: 'series', data: seriesList });
  if (movies.length) {
    movies.sort((a, b) => (a.item.Name || '').localeCompare(b.item.Name || ''));
    sections.push({ title: 'Films', kind: 'movies', data: movies });
  }

  function confirmRemove(entry) {
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${entry.item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => removeDownload(entry.item.Id) },
    ]);
  }

  // Supprime d'un coup tous les épisodes téléchargés d'une série.
  function confirmRemoveSeries(seriesName) {
    const eps = done.filter(
      (d) => d.item.Type === 'Episode' && (d.item.SeriesName || 'Série') === seriesName
    );
    Alert.alert(
      'Supprimer toute la série',
      `Supprimer les ${eps.length} épisode${eps.length > 1 ? 's' : ''} téléchargé${
        eps.length > 1 ? 's' : ''
      } de « ${seriesName} » ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: () => eps.forEach((d) => removeDownload(d.item.Id)),
        },
      ]
    );
  }

  return (
    <SectionList
      style={styles.screen}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(item, index) => (item.item ? item.item.Id : `serie-${item.name}-${index}`)}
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
            <View style={styles.activeBox}>
              <Text style={styles.activeTitle} accessibilityRole="header">
                Téléchargements en cours ({activeIds.length})
              </Text>
              {activeIds.map((id) => {
                const p = active[id];
                const pctText = p >= 0 ? `${Math.round(p * 100)} %` : 'En cours…';
                return (
                  <View key={id} style={styles.activeItem}>
                    <Text
                      style={styles.activePct}
                      accessibilityLabel={`Téléchargement : ${
                        p >= 0 ? `${Math.round(p * 100)} pour cent` : 'en cours'
                      }`}
                    >
                      {pctText}
                    </Text>
                    <ProgressBar progress={p} />
                    <View style={styles.rowBtns}>
                      <Pressable
                        style={({ pressed }) => [styles.smallBtn, pressed && ui.pressed]}
                        android_ripple={ui.ripple}
                        hitSlop={ui.hitSlop}
                        onPress={() => pauseDownload(id)}
                        accessible={true}
                        accessibilityRole="button"
                        accessibilityLabel="Mettre en pause ce téléchargement"
                      >
                        <Text style={styles.smallBtnText} accessible={false}>
                          Pause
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
      renderItem={({ item, section }) =>
        section.kind === 'series' ? (
          <FolderCard
            title={item.name}
            subtitle={`${item.count} épisode${item.count > 1 ? 's' : ''}${
              item.seasons.size > 1 ? `, ${item.seasons.size} saisons` : ''
            }`}
            onPress={() => navigation.navigate('DownloadFolder', { series: item.name })}
            actions={[{ name: 'Supprimer toute la série', onPress: () => confirmRemoveSeries(item.name) }]}
          />
        ) : (
          <MediaCard
            item={item.item}
            subtitleOverride={formatBytes(item.sizeBytes)}
            onPress={() => navigation.navigate('Player', { itemId: item.item.Id })}
            actions={[{ name: 'Supprimer le téléchargement', onPress: () => confirmRemove(item) }]}
          />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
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
  activeItem: { marginBottom: spacing.md },
  activePct: { color: colors.accent, fontSize: 16, fontWeight: '700' },
  cancelText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
  rowBtns: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap', marginTop: spacing.xs },
  smallBtn: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, minHeight: 48, justifyContent: 'center' },
  smallBtnText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  pausedName: { color: colors.text, fontSize: 15, flexShrink: 1 },
});
