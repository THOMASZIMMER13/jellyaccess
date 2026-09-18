import React, { useRef, useState } from 'react';
import { View, Text, Image, StyleSheet, AccessibilityInfo } from 'react-native';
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

// Aperçu (trickplay) affiché pendant qu'on fait glisser la barre — utile en
// vision. Découpe la bonne vignette dans la planche d'images du serveur.
function TrickPreview({ trickplay, posSec }) {
  if (!trickplay) return null;
  const tile = trickplay.tileFor(posSec);
  const scale = Math.min(1, 200 / trickplay.thumbW);
  const w = trickplay.thumbW * scale;
  const h = trickplay.thumbH * scale;
  return (
    <View style={[styles.preview, { width: w, height: h }]} accessible={false}>
      <Image
        source={{ uri: tile.uri }}
        style={{
          width: trickplay.cols * trickplay.thumbW * scale,
          height: trickplay.rows * trickplay.thumbH * scale,
          marginLeft: -tile.col * w,
          marginTop: -tile.row * h,
        }}
        accessibilityIgnoresInvertColors={true}
      />
    </View>
  );
}

/**
 * Barre de progression pilotable au doigt ET au rotor VoiceOver.
 * VoiceOver l'annonce comme « réglable » : balayer vers le haut / bas
 * déplace la lecture par pas de `step` secondes.
 */
export default function SeekBar({ position, duration, onSeek, step = 10, trickplay }) {
  const [width, setWidth] = useState(0);
  const [scrub, setScrub] = useState(null); // position visée pendant le glissement
  const barRef = useRef(null);
  const pos = Math.max(0, Math.min(position || 0, duration || 0));
  const ratio = duration > 0 ? pos / duration : 0;

  function seekTo(target) {
    // Ne borner par le haut QUE si la durée est réellement connue (> 0). Sinon
    // (durée pas encore remontée par le lecteur), on garde la valeur demandée au
    // lieu de tout ramener à 0 — c'est ce qui empêchait la barre de déplacer la
    // lecture sur Android alors que les boutons avance/recul fonctionnaient.
    const clamped = duration > 0 ? Math.max(0, Math.min(target, duration)) : Math.max(0, target);
    onSeek(clamped);
    AccessibilityInfo.announceForAccessibility(formatTime(clamped));
  }

  function onAccessibilityAction(e) {
    const action = e.nativeEvent.actionName;
    if (action === 'increment') seekTo(pos + step);
    else if (action === 'decrement') seekTo(pos - step);
  }

  function posFromX(x) {
    if (!width || !duration) return 0;
    return Math.max(0, Math.min((x / width) * duration, duration));
  }

  function onMove(e) {
    setScrub(posFromX(e.nativeEvent.locationX));
  }

  function onRelease(e) {
    const target = posFromX(e.nativeEvent.locationX);
    setScrub(null);
    seekTo(target);
  }

  return (
    <View style={styles.wrap}>
      {scrub != null ? <TrickPreview trickplay={trickplay} posSec={scrub} /> : null}
      <View
        ref={barRef}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderMove={onMove}
        onResponderRelease={onRelease}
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
          {shortTime(scrub != null ? scrub : pos)} / {shortTime(duration)}
        </Text>
      </View>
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
  preview: {
    alignSelf: 'center',
    marginBottom: spacing.sm,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
});
