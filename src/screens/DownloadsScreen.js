import React from 'react';
import { View, Text, FlatList, Pressable, StyleSheet, Alert } from 'react-native';
import { useDownloads } from '../context/DownloadContext';
import MediaCard from '../components/MediaCard';
import { colors, spacing, formatBytes, ui } from '../theme';

export default function DownloadsScreen({ navigation }) {
  const { downloads, active, paused, pauseDownload, resumeDownload, cancelDownload, removeDownload, totalBytes } =
    useDownloads();
  const list = Object.values(downloads).filter((d) => d.status === 'done');
  const activeIds = Object.keys(active || {});
  const pausedList = Object.values(paused || {});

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
  cancelText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
  rowBtns: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap', marginTop: spacing.xs },
  smallBtn: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, minHeight: 48, justifyContent: 'center' },
  smallBtnText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  pausedName: { color: colors.text, fontSize: 15, flexShrink: 1 },
});
