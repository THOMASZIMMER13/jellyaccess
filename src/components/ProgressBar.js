import React from 'react';
import { View, StyleSheet } from 'react-native';
import { colors } from '../theme';

/**
 * Barre de progression. `progress` : fraction 0..1, ou < 0 / null = indéterminé
 * (barre atténuée pleine largeur). Purement visuelle (le pourcentage chiffré est
 * annoncé à côté par le lecteur d'écran), donc retirée de l'arbre d'accessibilité.
 */
export default function ProgressBar({ progress }) {
  const pct = typeof progress === 'number' && progress >= 0 ? Math.max(0, Math.min(1, progress)) : null;
  return (
    <View style={styles.track} accessible={false} importantForAccessibility="no-hide-descendants">
      <View
        style={[
          styles.fill,
          { width: pct != null ? `${Math.round(pct * 100)}%` : '100%' },
          pct == null && styles.indeterminate,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.surfaceAlt,
    overflow: 'hidden',
    marginTop: 8,
  },
  fill: { height: '100%', backgroundColor: colors.accent, borderRadius: 5 },
  indeterminate: { opacity: 0.4 },
});
