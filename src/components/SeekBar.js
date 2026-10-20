import React, { useRef, useState } from 'react';
import { View, Text, Image, StyleSheet, AccessibilityInfo } from 'react-native';
import { colors, spacing } from '../theme';
import { spokenTime, shortTime } from '../utils/mediaUtils';
import { tapFeedback } from '../utils/haptics';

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
 * Barre de progression pilotable au doigt ET avec TalkBack.
 * TalkBack l'annonce comme curseur réglable : balayer vers le haut / bas
 * (ou les touches de volume en mode réglage) déplace la lecture par pas de
 * `step` secondes, via les actions standard increment / decrement.
 */
export default function SeekBar({ position, duration, onSeek, onAdjust, step = 10, trickplay }) {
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
    AccessibilityInfo.announceForAccessibility(spokenTime(clamped));
  }

  function onAccessibilityAction(e) {
    const action = e.nativeEvent.actionName;
    const dir = action === 'increment' ? 1 : action === 'decrement' ? -1 : 0;
    if (!dir) return;
    tapFeedback();
    // Saut RELATIF en direct quand l'écran fournit onAdjust (il lit la position
    // réelle du lecteur) : fiable même si `position` remonte lentement. Sinon,
    // repli sur un saut absolu depuis la position affichée.
    if (onAdjust) onAdjust(dir * step);
    else seekTo(pos + dir * step);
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
    tapFeedback();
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
          text: `${spokenTime(pos)} sur ${spokenTime(duration)}`,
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
    height: 12,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 6,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  fill: { height: '100%', backgroundColor: colors.accent, borderRadius: 6 },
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
