import React, { useEffect, useRef } from 'react';
import { Text, StyleSheet } from 'react-native';
import { colors, spacing } from '../theme';
import { announce } from '../utils/announce';

/**
 * Ligne « Hors ligne : contenu non actualisé », affichée quand la dernière
 * actualisation silencieuse a échoué (repris de Lissen : `loadFailed`). Sans
 * elle, on lisait des données périmées sans le savoir. Annoncée UNE fois à son
 * apparition ; disparaît à la prochaine actualisation réussie.
 */
export default function StaleBanner({ visible }) {
  const announcedRef = useRef(false);
  useEffect(() => {
    if (visible && !announcedRef.current) {
      announcedRef.current = true;
      announce('Hors ligne : contenu non actualisé');
    }
    if (!visible) announcedRef.current = false;
  }, [visible]);

  if (!visible) return null;
  return <Text style={styles.text}>Hors ligne : contenu non actualisé</Text>;
}

const styles = StyleSheet.create({
  text: {
    color: colors.danger,
    fontSize: 15,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
});
