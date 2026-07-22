import React, { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, AccessibilityInfo } from 'react-native';
import { colors, spacing } from '../theme';

/**
 * Affiche une erreur réseau au lieu d'un écran vide et muet.
 * Le message est annoncé à VoiceOver dès son apparition.
 */
export default function ErrorView({ message, onRetry, hasLocalContent }) {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(`Erreur : ${message}`);
  }, [message]);

  return (
    <View style={styles.wrap}>
      <Text style={styles.title} accessibilityRole="header">
        Connexion au serveur impossible
      </Text>
      <Text style={styles.msg} accessibilityLiveRegion="polite">
        {message}
      </Text>
      {hasLocalContent ? (
        <Text style={styles.hint}>
          Tes téléchargements restent disponibles dans l'onglet Téléchargements.
        </Text>
      ) : null}
      {onRetry ? (
        <Pressable
          style={styles.btn}
          onPress={onRetry}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Réessayer la connexion"
        >
          <Text style={styles.btnText} accessible={false}>
            Réessayer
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
  btnText: { color: colors.bg, fontSize: 17, fontWeight: '700' },
});
