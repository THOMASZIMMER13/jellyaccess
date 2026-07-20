import React from 'react';
import { View, Text, Pressable, Image, StyleSheet } from 'react-native';
import { colors, spacing, formatDuration } from '../theme';
import { imageUrl } from '../api/jellyfin';
import { useAuth } from '../context/AuthContext';

// Une ligne d'élément (film, série, épisode) — grande zone tactile, label VoiceOver riche.
export default function MediaCard({ item, onPress, subtitleOverride, badge }) {
  const { auth } = useAuth();
  const tag = item.ImageTags?.Primary;
  const uri = auth ? imageUrl(auth.server, item.Id, tag) : null;

  const typeLabel =
    item.Type === 'Series' ? 'Série' :
    item.Type === 'Movie' ? 'Film' :
    item.Type === 'Episode' ? 'Épisode' :
    item.Type === 'Season' ? 'Saison' : '';

  const parts = [];
  if (typeLabel) parts.push(typeLabel);
  parts.push(item.Name);
  if (item.Type === 'Episode' && item.SeriesName) parts.push(`de ${item.SeriesName}`);
  if (subtitleOverride) parts.push(subtitleOverride);
  const duration = formatDuration(item.RunTimeTicks);
  if (duration) parts.push(duration);
  if (badge) parts.push(badge);
  const a11yLabel = parts.join(', ');

  const visualSubtitle =
    subtitleOverride ||
    (item.Type === 'Episode' && item.SeriesName ? item.SeriesName : typeLabel);

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={onPress}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityHint="Toucher deux fois pour ouvrir"
    >
      {uri ? (
        <Image source={{ uri }} style={styles.thumb} accessible={false} />
      ) : (
        <View style={[styles.thumb, styles.thumbEmpty]} accessible={false}>
          <Text style={styles.thumbEmptyText}>{item.Name?.[0] || '?'}</Text>
        </View>
      )}
      <View style={styles.body}>
        <Text style={styles.name} numberOfLines={2}>
          {item.Name}
        </Text>
        {visualSubtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {visualSubtitle}
          </Text>
        ) : null}
        {badge ? <Text style={styles.badge}>{badge}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: spacing.sm,
    marginBottom: spacing.sm,
    alignItems: 'center',
  },
  pressed: { backgroundColor: colors.surfaceAlt },
  thumb: { width: 64, height: 90, borderRadius: 8, backgroundColor: colors.surfaceAlt },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  thumbEmptyText: { color: colors.textDim, fontSize: 28, fontWeight: '700' },
  body: { flex: 1, marginLeft: spacing.md },
  name: { color: colors.text, fontSize: 17, fontWeight: '600' },
  subtitle: { color: colors.textDim, fontSize: 14, marginTop: 2 },
  badge: { color: colors.success, fontSize: 13, marginTop: 4, fontWeight: '600' },
});
