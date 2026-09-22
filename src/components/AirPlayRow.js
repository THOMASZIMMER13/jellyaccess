import React from 'react';
import { Platform, View, Text, StyleSheet } from 'react-native';
import { VideoAirPlayButton } from 'expo-video';
import { colors, spacing } from '../theme';

/**
 * Rangée « Diffuser (AirPlay) » — iOS uniquement (Android n'a pas AirPlay).
 * Partagée par les trois lecteurs pour éviter la duplication.
 */
export default function AirPlayRow({ player }) {
  if (Platform.OS !== 'ios') return null;
  return (
    <View
      style={styles.row}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel="AirPlay, diffuser vers un autre appareil"
    >
      <Text style={styles.label}>Diffuser (AirPlay)</Text>
      <VideoAirPlayButton
        player={player}
        tint={colors.text}
        activeTint={colors.accent}
        style={styles.btn}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
  },
  label: { color: colors.text, fontSize: 16, fontWeight: '600' },
  btn: { width: 44, height: 44 },
});
