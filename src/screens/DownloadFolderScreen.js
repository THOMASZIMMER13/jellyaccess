import React, { useLayoutEffect, useState } from 'react';
import { View, Text, Pressable, SectionList, StyleSheet, Alert } from 'react-native';
import { useDownloads } from '../context/DownloadContext';
import MediaCard from '../components/MediaCard';
import { seasonNumber } from '../utils/mediaUtils';
import { selectionFeedback } from '../utils/haptics';
import { colors, spacing, formatBytes, ui } from '../theme';

/**
 * Contenu d'un dossier de SÉRIE téléchargée : ses saisons sous forme de menus
 * déroulants (accordéons) — toucher une saison la déplie sur place pour montrer
 * ses épisodes téléchargés. Entièrement accessible : l'état déplié/replié est
 * annoncé (accessibilityState). Un dossier/saison vide disparaît tout seul.
 */
export default function DownloadFolderScreen({ route, navigation }) {
  const { downloads, removeDownload } = useDownloads();
  const { series } = route.params;
  const [open, setOpen] = useState({}); // { [seasonName]: true }

  useLayoutEffect(() => {
    navigation.setOptions({ title: series });
  }, [navigation, series]);

  const episodes = Object.values(downloads).filter(
    (d) =>
      d.status === 'done' &&
      d.item.Type === 'Episode' &&
      (d.item.SeriesName || 'Série') === series
  );

  // Regroupe par saison, triées par numéro, épisodes triés par index.
  const map = {};
  episodes.forEach((d) => {
    const s = d.item.SeasonName || 'Saison';
    if (!map[s]) map[s] = { name: s, num: seasonNumber(s), items: [] };
    map[s].items.push(d);
  });
  const seasons = Object.values(map).sort((a, b) => a.num - b.num);
  seasons.forEach((s) => s.items.sort((a, b) => (a.item.IndexNumber || 0) - (b.item.IndexNumber || 0)));

  // Chaque saison est une section ; ses données ne sont visibles que dépliée.
  const sections = seasons.map((s) => ({
    name: s.name,
    count: s.items.length,
    data: open[s.name] ? s.items : [],
  }));

  function toggle(name) {
    selectionFeedback();
    setOpen((o) => ({ ...o, [name]: !o[name] }));
  }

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
      ListEmptyComponent={<Text style={styles.empty}>Aucune saison téléchargée.</Text>}
      renderSectionHeader={({ section }) => {
        const expanded = !!open[section.name];
        return (
          <Pressable
            style={({ pressed }) => [styles.season, expanded && styles.seasonOpen, pressed && ui.pressed]}
            onPress={() => toggle(section.name)}
            android_ripple={ui.ripple}
            hitSlop={ui.hitSlop}
            accessible={true}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel={`${section.name}, ${section.count} épisode${section.count > 1 ? 's' : ''} téléchargé${section.count > 1 ? 's' : ''}`}
            accessibilityHint={expanded ? 'Toucher pour replier' : 'Toucher pour afficher les épisodes'}
          >
            <Text style={styles.seasonText} accessible={false}>
              {section.name} · {section.count} épisode{section.count > 1 ? 's' : ''}
            </Text>
            <Text style={styles.chevron} accessible={false}>{expanded ? '▾' : '▸'}</Text>
          </Pressable>
        );
      }}
      renderItem={({ item: entry }) => (
        <View style={styles.episodeWrap}>
          <MediaCard
            item={entry.item}
            subtitleOverride={`Épisode ${entry.item.IndexNumber ?? '?'} · ${formatBytes(entry.sizeBytes)}`}
            onPress={() => navigation.navigate('Player', { itemId: entry.item.Id })}
            actions={[{ name: 'Supprimer le téléchargement', onPress: () => confirmRemove(entry) }]}
          />
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl, fontSize: 16 },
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
  seasonText: { color: colors.text, fontSize: 17, fontWeight: '700' },
  chevron: { color: colors.accent, fontSize: 20, fontWeight: '700' },
  // Léger retrait des épisodes sous la saison dépliée.
  episodeWrap: { paddingLeft: spacing.sm, marginTop: spacing.xs },
});
