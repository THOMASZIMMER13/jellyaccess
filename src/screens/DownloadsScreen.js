import React from 'react';
import { View, Text, FlatList, Pressable, StyleSheet, Alert } from 'react-native';
import { useDownloads } from '../context/DownloadContext';
import { useAuth } from '../context/AuthContext';
import MediaCard from '../components/MediaCard';
import { colors, spacing, formatBytes } from '../theme';

export default function DownloadsScreen({ navigation }) {
  const { downloads, active, cancelDownload, removeDownload, totalBytes } = useDownloads();
  const list = Object.values(downloads).filter((d) => d.status === 'done');
  const activeIds = Object.keys(active || {});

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
          {activeIds.length > 0 ? (
            <View style={styles.activeBox} accessibilityLiveRegion="polite">
              <Text style={styles.activeTitle} accessibilityRole="header">
                Téléchargements en cours ({activeIds.length})
              </Text>
              {activeIds.map((id) => {
                const p = active[id];
                const label = p >= 0 ? `${Math.round(p * 100)} %` : 'en cours…';
                return (
                  <Pressable
                    key={id}
                    style={styles.cancelBtn}
                    onPress={() => cancelDownload(id)}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={`Téléchargement ${label}. Toucher deux fois pour annuler`}
                  >
                    <Text style={styles.cancelText} accessible={false}>
                      Annuler le téléchargement ({label})
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>Aucun téléchargement. Ouvre un film ou une série pour télécharger.</Text>
      }
      renderItem={({ item: entry }) => (
        <MediaCard
          item={entry.item}
          subtitleOverride={
            entry.item.Type === 'Episode' && entry.item.SeriesName
              ? `${entry.item.SeriesName} · ${formatBytes(entry.sizeBytes)}`
              : formatBytes(entry.sizeBytes)
          }
          onPress={() => navigation.navigate('Player', { itemId: entry.item.Id })}
          actions={[
            { name: 'Supprimer le téléchargement', onPress: () => confirmRemove(entry) },
          ]}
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
  cancelBtn: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  cancelText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
});
