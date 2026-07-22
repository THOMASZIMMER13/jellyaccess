import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, AccessibilityInfo } from 'react-native';
import { colors, spacing } from '../theme';

function formatTime(sec) {
  if (!sec || sec < 0) return '0 minute 0 seconde';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const parts = [];
  if (h > 0) parts.push(`${h} heure${h > 1 ? 's' : ''}`);
  if (m > 0) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
  parts.push(`${ss} seconde${ss > 1 ? 's' : ''}`);
  return parts.join(' ');
}

function shortTime(sec) {
  if (!sec || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

/**
 * Barre de progression pilotable au doigt ET au rotor VoiceOver.
 * VoiceOver l'annonce comme « réglable » : balayer vers le haut / bas
 * déplace la lecture par pas de `step` secondes.
 */
export default function SeekBar({ position, duration, onSeek, step = 10 }) {
  const [width, setWidth] = useState(0);
  const barRef = useRef(null);
  const pos = Math.max(0, Math.min(position || 0, duration || 0));
  const ratio = duration > 0 ? pos / duration : 0;

  function seekTo(target) {
    const clamped = Math.max(0, Math.min(target, duration || 0));
    onSeek(clamped);
    AccessibilityInfo.announceForAccessibility(formatTime(clamped));
  }

  function onAccessibilityAction(e) {
    const action = e.nativeEvent.actionName;
    if (action === 'increment') seekTo(pos + step);
    else if (action === 'decrement') seekTo(pos - step);
  }

  // Toucher direct sur la barre (utile en vision, sans gêner VoiceOver).
  function onTouch(e) {
    if (!width || !duration) return;
    const x = e.nativeEvent.locationX;
    seekTo((x / width) * duration);
  }

  return (
    <View
      ref={barRef}
      style={styles.wrap}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onResponderRelease={onTouch}
      accessible={true}
      accessibilityRole="adjustable"
      accessibilityLabel="Position de lecture"
      accessibilityHint={`Balayer vers le haut ou le bas pour se déplacer de ${step} secondes`}
      accessibilityValue={{
        min: 0,
        max: Math.floor(duration || 0),
        now: Math.floor(pos),
        text: `${formatTime(pos)} sur ${formatTime(duration)}`,
      }}
      accessibilityActions={[
        { name: 'increment', label: 'Avancer' },
        { name: 'decrement', label: 'Reculer' },
      ]}
      onAccessibilityAction={onAccessibilityAction}
    >
      <View style={styles.track}>
        {/* Minimum 2 % : à zéro, la barre resterait invisible. */}
        <View style={[styles.fill, { width: `${Math.max(2, Math.round(ratio * 100))}%` }]} />
      </View>
      <Text style={styles.time} accessible={false}>
        {shortTime(pos)} / {shortTime(duration)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.md, paddingVertical: spacing.sm, minHeight: 56, justifyContent: 'center' },
  track: {
    height: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 5,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  fill: { height: '100%', backgroundColor: colors.accent },
  time: { color: colors.textDim, fontSize: 15, textAlign: 'center', marginTop: spacing.xs },
});
