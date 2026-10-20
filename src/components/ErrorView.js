import React, { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, AccessibilityInfo } from 'react-native';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

/**
 * Affiche une erreur réseau au lieu d'un écran vide et muet.
 * Le message est annoncé à TalkBack dès son apparition (et à chaque changement),
 * UNE seule fois : pas de liveRegion en plus, qui le ferait lire deux fois.
 */
export default function ErrorView({
  message,
  onRetry,
  hasLocalContent,
  onViewDownloads,
  // Titre selon le service en cause (serveur Jellyfin par défaut).
  title = 'Connexion au serveur impossible',
}) {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(`Erreur : ${message}`);
  }, [message]);

  return (
    <View style={styles.wrap}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.msg}>{message}</Text>
      {hasLocalContent ? (
        <Text style={styles.hint}>
          Tes téléchargements restent disponibles hors ligne.
        </Text>
      ) : null}
      {onRetry ? (
        <Pressable
          style={({ pressed }) => [styles.btn, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            onRetry();
          }}
          android_ripple={ui.rippleDark}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Réessayer la connexion"
        >
          <Text style={styles.btnText} accessible={false}>
            Réessayer
          </Text>
        </Pressable>
      ) : null}
      {hasLocalContent && onViewDownloads ? (
        <Pressable
          style={({ pressed }) => [styles.btnAlt, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            onViewDownloads();
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Voir mes téléchargements"
        >
          <Text style={styles.btnAltText} accessible={false}>
            Voir mes téléchargements
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: spacing.xl, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  title: { color: colors.text, fontSize: 20, fontWeight: '700', textAlign: 'center' },
  msg: {
    color: colors.danger,
    fontSize: 16,
    textAlign: 'center',
    marginTop: spacing.md,
    lineHeight: 22,
  },
  hint: {
    color: colors.textDim,
    fontSize: 15,
    textAlign: 'center',
    marginTop: spacing.md,
    lineHeight: 21,
  },
  btn: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    marginTop: spacing.xl,
    minHeight: 48,
    justifyContent: 'center',
  },
  btnText: { color: colors.onAccent, fontSize: 17, fontWeight: '700' },
  btnAlt: {
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    marginTop: spacing.md,
    minHeight: 48,
    justifyContent: 'center',
  },
  btnAltText: { color: colors.accent, fontSize: 17, fontWeight: '700' },
});
