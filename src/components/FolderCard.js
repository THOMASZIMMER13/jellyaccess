import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { colors, spacing, ui, actionsHint } from '../theme';
import { useActionMenu } from '../context/ActionMenuContext';

/**
 * Carte « dossier » (série ou saison) — grande zone tactile, libellé lecteur
 * d'écran clair, mène à un niveau plus bas au toucher.
 *
 * `actions` : actions secondaires proposées dans le rotor VoiceOver ET par appui
 * long (`[{ name, onPress }]`), par ex. « Supprimer toute la série ». Voir
 * MediaCard pour le détail du contournement du bug VoiceOver (name vs label).
 */
export default function FolderCard({ title, subtitle, onPress, actions }) {
  const showActionMenu = useActionMenu();
  return (
    <Pressable
      style={({ pressed }) => [styles.folder, pressed && ui.pressed]}
      onPress={onPress}
      onLongPress={actions?.length ? () => showActionMenu(title, actions) : undefined}
      android_ripple={{ color: 'rgba(255,255,255,0.08)' }}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={`${title}, dossier. ${subtitle}`}
      accessibilityHint={
        'Toucher deux fois pour ouvrir' +
        (actions?.length ? `. Autres actions ${actionsHint}` : '')
      }
      accessibilityActions={actions?.map((a) => ({ name: a.name, label: a.name }))}
      onAccessibilityAction={(e) => {
        const found = actions?.find((a) => a.name === e.nativeEvent.actionName);
        if (found) found.onPress();
      }}
    >
      <Text style={styles.icon} accessible={false}>📁</Text>
      <View style={styles.body}>
        <Text style={styles.title} accessible={false}>{title}</Text>
        <Text style={styles.sub} accessible={false}>{subtitle}</Text>
      </View>
      <Text style={styles.chevron} accessible={false}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  folder: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 64,
    overflow: 'hidden',
    ...ui.shadow,
  },
  icon: { fontSize: 26, marginRight: spacing.md },
  body: { flex: 1 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  sub: { color: colors.textDim, fontSize: 14, marginTop: 2 },
  chevron: { color: colors.textDim, fontSize: 26, marginLeft: spacing.sm },
});
