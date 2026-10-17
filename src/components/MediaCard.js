import React, { useRef, useState } from 'react';
import { View, Text, Pressable, Image, StyleSheet } from 'react-native';
import { colors, spacing, formatDuration, actionsHint, ui } from '../theme';
import { imageUrl } from '../api/jellyfin';
import { useAuth } from '../context/AuthContext';
import { useActionMenu } from '../context/ActionMenuContext';

// Une ligne d'élément (film, série, épisode) — grande zone tactile, label VoiceOver riche.
/**
 * `actions` : actions secondaires proposées dans le rotor VoiceOver
 * (`[{ name, onPress }]`). Elles évitent d'ajouter des boutons visibles
 * après chaque carte, ce qui alourdirait la navigation au balayage.
 *
 * ⚠️ Le `name` doit être rédigé EN FRANÇAIS : sur la nouvelle architecture
 * iOS, VoiceOver annonce le `name` et ignore le `label`
 * (bug React Native facebook/react-native#53496). On renseigne les deux à
 * l'identique pour rester correct le jour où le bug sera corrigé.
 */
export default function MediaCard({ item, onPress, subtitleOverride, badge, actions, hint }) {
  const { auth } = useAuth();
  const showActionMenu = useActionMenu();
  const [imgFailed, setImgFailed] = useState(false);
  // Actions les plus récentes : le menu d'appui long les relit en direct, donc
  // un menu ouvert suit l'état (ex. téléchargement qui se termine).
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const tag = item.ImageTags?.Primary;
  const uri = auth && tag && !imgFailed ? imageUrl(auth.server, item.Id, tag) : null;

  const typeLabel =
    item.Type === 'Series' ? 'Série' :
    item.Type === 'Movie' ? 'Film' :
    item.Type === 'Episode' ? 'Épisode' :
    item.Type === 'Season' ? 'Saison' : '';

  const played = !!item.UserData?.Played;
  const favorite = !!item.UserData?.IsFavorite;
  // Progression en cours : utile à entendre pour savoir où on en est.
  const pct = item.UserData?.PlayedPercentage;
  const inProgress = !played && typeof pct === 'number' && pct > 0;

  // Pour un épisode : saison + numéro — surtout utile dans « Reprendre la
  // lecture » pour savoir OÙ on en est (ex. « saison 1, épisode 3 »).
  const seasonNum = item.ParentIndexNumber;
  const epNum = item.IndexNumber;
  const episodeBits = [];
  if (item.Type === 'Episode') {
    if (seasonNum != null) episodeBits.push(`saison ${seasonNum}`);
    if (epNum != null) episodeBits.push(`épisode ${epNum}`);
  }

  const parts = [];
  if (typeLabel) parts.push(typeLabel);
  parts.push(item.Name);
  if (item.Type === 'Episode' && item.SeriesName) parts.push(`de ${item.SeriesName}`);
  // Saison/épisode annoncés seulement si aucun sous-titre explicite (la fiche
  // série passe déjà « Épisode N » via subtitleOverride).
  if (!subtitleOverride && episodeBits.length) parts.push(...episodeBits);
  if (subtitleOverride) parts.push(subtitleOverride);
  const duration = formatDuration(item.RunTimeTicks);
  if (duration) parts.push(duration);
  // Statuts annoncés : sans eux, impossible de savoir ce qu'on a déjà regardé.
  if (played) parts.push('vu');
  else if (inProgress) parts.push(`commencé, ${Math.round(pct)} pour cent`);
  if (favorite) parts.push('favori');
  if (badge) parts.push(badge);
  const a11yLabel = parts.join(', ');

  const visualSubtitle =
    subtitleOverride ||
    (item.Type === 'Episode'
      ? [item.SeriesName, episodeBits.join(', ')].filter(Boolean).join(' — ')
      : typeLabel);

  const marks = [played ? 'Vu' : inProgress ? `${Math.round(pct)} %` : null, favorite ? 'Favori' : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={onPress}
      onLongPress={
        actions?.length ? () => showActionMenu(item.Name, () => actionsRef.current) : undefined
      }
      android_ripple={{ color: 'rgba(255,255,255,0.08)' }}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityHint={
        (hint || 'Toucher deux fois pour ouvrir') +
        (actions?.length ? `. Autres actions ${actionsHint}` : '')
      }
      accessibilityState={{ selected: favorite }}
      accessibilityActions={actions?.map((a) => ({ name: a.name, label: a.name }))}
      onAccessibilityAction={(e) => {
        const found = actions?.find((a) => a.name === e.nativeEvent.actionName);
        if (found) found.onPress();
      }}
    >
      <View style={styles.thumbWrap} accessible={false}>
        {/* Le placeholder reste dessous : il tient lieu d'image le temps du
            chargement, et définitivement si celui-ci échoue. */}
        <View style={[styles.thumb, styles.thumbEmpty]}>
          <Text style={styles.thumbEmptyText}>{item.Name?.[0]?.toUpperCase() || '?'}</Text>
        </View>
        {uri ? (
          <Image
            source={{ uri }}
            style={[styles.thumb, styles.thumbOverlay]}
            accessible={false}
            // Ne pas inverser les affiches quand l'inversion des couleurs iOS
            // (Smart Invert) est active : seule l'interface s'inverse.
            accessibilityIgnoresInvertColors={true}
            onError={() => setImgFailed(true)}
          />
        ) : null}
      </View>
      <View style={styles.body}>
        {/* numberOfLines élevé : laisse la place au texte agrandi (Dynamic Type). */}
        <Text style={styles.name} numberOfLines={4}>
          {item.Name}
        </Text>
        {visualSubtitle ? (
          <Text style={styles.subtitle} numberOfLines={2}>
            {visualSubtitle}
          </Text>
        ) : null}
        {marks ? <Text style={styles.marks}>{marks}</Text> : null}
        {badge ? <Text style={styles.badge}>{badge}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: spacing.sm,
    marginBottom: spacing.sm,
    alignItems: 'center',
    overflow: 'hidden',
    ...ui.shadow,
  },
  pressed: { backgroundColor: colors.surfaceAlt },
  thumbWrap: { width: 64, height: 90 },
  thumb: { width: 64, height: 90, borderRadius: 8, backgroundColor: colors.surfaceAlt },
  thumbOverlay: { position: 'absolute', top: 0, left: 0 },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  thumbEmptyText: { color: colors.textDim, fontSize: 28, fontWeight: '700' },
  body: { flex: 1, marginLeft: spacing.md },
  name: { color: colors.text, fontSize: 17, fontWeight: '600' },
  subtitle: { color: colors.textDim, fontSize: 14, marginTop: 2 },
  marks: { color: colors.accent, fontSize: 13, marginTop: 3, fontWeight: '600' },
  badge: { color: colors.success, fontSize: 13, marginTop: 4, fontWeight: '600' },
});
