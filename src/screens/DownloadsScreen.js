import React from 'react';
import { View, Text, FlatList, Pressable, StyleSheet, Alert } from 'react-native';
import { useDownloads } from '../context/DownloadContext';
import { useAuth } from '../context/AuthContext';
import MediaCard from '../components/MediaCard';
import { colors, spacing, formatBytes } from '../theme';

export default function DownloadsScreen({ navigation }) {
  const { downloads, removeDownload, totalBytes } = useDownloads();
  const list = Object.values(downloads).filter((d) => d.status === 'done');

  function confirmRemove(entry) {
    Alert.alert('Supprimer le téléchargement', `Supprimer « ${entry.item.Name} » du stockage local ?`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => removeDownload(entry.item.Id) },
    ]);
  }

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={list}
      keyExtractor={(d) => d.item.Id}
      ListHeaderComponent={
        <View>
          <Text style={styles.header} accessibilityRole="header">
            Téléchargements
          </Text>
          <Text
            style={styles.storage}
            accessibilityLabel={`Stockage utilisé : ${formatBytes(totalBytes)}, ${list.length} éléments`}
          >
            {formatBytes(totalBytes)} · {list.length} élément{list.length > 1 ? 's' : ''}
          </Text>
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>Aucun téléchargement. Ouvre un film ou une série pour télécharger.</Text>
      }
      renderItem={({ item: entry }) => (
        <View>
          <MediaCard
            item={entry.item}
            subtitleOverride={
              entry.item.Type === 'Episode' && entry.item.SeriesName
                ? `${entry.item.SeriesName} · ${formatBytes(entry.sizeBytes)}`
                : formatBytes(entry.sizeBytes)
            }
            onPress={() => navigation.navigate('Player', { itemId: entry.item.Id })}
          />
          <Pressable
            style={styles.removeBtn}
            onPress={() => confirmRemove(entry)}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Supprimer ${entry.item.Name} du stockage local`}
          >
            <Text style={styles.removeText} accessible={false}>Supprimer</Text>
          </Pressable>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  header: { color: colors.text, fontSize: 28, fontWeight: '800' },
  storage: { color: colors.textDim, fontSize: 15, marginTop: spacing.xs, marginBottom: spacing.lg },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16, lineHeight: 24 },
  removeBtn: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginTop: 2,
    marginBottom: spacing.md,
  },
  removeText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
});
