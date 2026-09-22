import React, { useLayoutEffect } from 'react';
import { Text, FlatList, StyleSheet, Alert } from 'react-native';
import { useDownloads } from '../context/DownloadContext';
import MediaCard from '../components/MediaCard';
import FolderCard from '../components/FolderCard';
import { seasonNumber } from '../utils/mediaUtils';
import { colors, spacing, formatBytes } from '../theme';

/**
 * Contenu d'un dossier de téléchargements :
 *  - sans `season` → liste les SAISONS téléchargées de la série ;
 *  - avec `season` → liste les ÉPISODES téléchargés de cette saison.
 * Tout est piloté par l'état des téléchargements : un dossier vide disparaît.
 */
export default function DownloadFolderScreen({ route, navigation }) {
  const { downloads, removeDownload } = useDownloads();
  const { series, season } = route.params;

  useLayoutEffect(() => {
    navigation.setOptions({ title: season ? `${series} · ${season}` : series });
  }, [navigation, series, season]);

  const episodes = Object.values(downloads).filter(
    (d) =>
      d.status === 'done' &&
      d.item.Type === 'Episode' &&
      (d.item.SeriesName || 'Série') === series
  );

  function confirmRemove(entry) {
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${entry.item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => removeDownload(entry.item.Id) },
    ]);
  }

  // Niveau ÉPISODES.
  if (season) {
    const list = episodes
      .filter((d) => (d.item.SeasonName || 'Saison') === season)
      .sort((a, b) => (a.item.IndexNumber || 0) - (b.item.IndexNumber || 0));
    return (
      <FlatList
        style={styles.screen}
        contentContainerStyle={styles.content}
        data={list}
        keyExtractor={(d) => d.item.Id}
        ListEmptyComponent={<Text style={styles.empty}>Aucun épisode téléchargé ici.</Text>}
        renderItem={({ item: entry }) => (
          <MediaCard
            item={entry.item}
            subtitleOverride={`Épisode ${entry.item.IndexNumber ?? '?'} · ${formatBytes(entry.sizeBytes)}`}
            onPress={() => navigation.navigate('Player', { itemId: entry.item.Id })}
            actions={[{ name: 'Supprimer le téléchargement', onPress: () => confirmRemove(entry) }]}
          />
        )}
      />
    );
  }

  // Niveau SAISONS.
  const map = {};
  episodes.forEach((d) => {
    const s = d.item.SeasonName || 'Saison';
    if (!map[s]) map[s] = { name: s, count: 0, num: seasonNumber(s) };
    map[s].count++;
  });
  const seasons = Object.values(map).sort((a, b) => a.num - b.num);

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={seasons}
      keyExtractor={(s) => s.name}
      ListEmptyComponent={<Text style={styles.empty}>Aucune saison téléchargée.</Text>}
      renderItem={({ item: s }) => (
        <FolderCard
          title={s.name}
          subtitle={`${s.count} épisode${s.count > 1 ? 's' : ''} téléchargé${s.count > 1 ? 's' : ''}`}
          onPress={() => navigation.navigate('DownloadFolder', { series, season: s.name })}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16 },
});
