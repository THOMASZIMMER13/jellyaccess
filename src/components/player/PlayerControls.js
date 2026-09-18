import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import SeekBar from '../SeekBar';
import AirPlayRow from '../AirPlayRow';
import { colors, spacing } from '../../theme';

/**
 * Contrôles de transport du lecteur (présentation pure — la logique reste dans
 * PlayerScreen) : AirPlay, barre de progression, passer l'intro/générique,
 * reculer / lecture-pause / avancer, épisode suivant, navigation par chapitre.
 */
export default function PlayerControls({
  player,
  position,
  duration,
  trickplay,
  seekStep,
  onSeek,
  onAdjust,
  isPlaying,
  onTogglePlay,
  skipBackwardSeconds,
  skipForwardSeconds,
  onSkip,
  activeSegment,
  segmentLabel,
  onSkipSegment,
  nextEpisode,
  onNextEpisode,
  hasChapters,
  onChapterPrev,
  onChapterNext,
}) {
  return (
    <>
      <AirPlayRow player={player} />

      <SeekBar
        position={position}
        duration={duration}
        onSeek={onSeek}
        onAdjust={onAdjust}
        step={seekStep}
        trickplay={trickplay}
      />

      {activeSegment ? (
        <Pressable
          style={styles.skipSegmentBtn}
          onPress={onSkipSegment}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={segmentLabel}
        >
          <Text style={styles.skipSegmentText} accessible={false}>
            {segmentLabel}
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.controls}>
        <Pressable
          style={styles.ctrl}
          onPress={() => onSkip(-skipBackwardSeconds)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Reculer de ${skipBackwardSeconds} secondes`}
        >
          <Text style={styles.ctrlText} accessible={false}>⏪ {skipBackwardSeconds}s</Text>
        </Pressable>

        <Pressable
          style={[styles.ctrl, styles.ctrlMain]}
          onPress={onTogglePlay}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? 'Pause' : 'Lecture'}
        >
          <Text style={styles.ctrlMainText} accessible={false}>{isPlaying ? 'Pause' : 'Lire'}</Text>
        </Pressable>

        <Pressable
          style={styles.ctrl}
          onPress={() => onSkip(skipForwardSeconds)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Avancer de ${skipForwardSeconds} secondes`}
        >
          <Text style={styles.ctrlText} accessible={false}>{skipForwardSeconds}s ⏩</Text>
        </Pressable>
      </View>

      {nextEpisode ? (
        <Pressable
          style={styles.secondaryBtn}
          onPress={onNextEpisode}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Épisode suivant : ${nextEpisode.Name}`}
        >
          <Text style={styles.secondaryBtnText} accessible={false}>⏭  Épisode suivant</Text>
        </Pressable>
      ) : null}

      {hasChapters ? (
        <View style={styles.controls}>
          <Pressable
            style={styles.secondaryBtn}
            onPress={onChapterPrev}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Chapitre précédent"
          >
            <Text style={styles.secondaryBtnText} accessible={false}>Chapitre précédent</Text>
          </Pressable>
          <Pressable
            style={styles.secondaryBtn}
            onPress={onChapterNext}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Chapitre suivant"
          >
            <Text style={styles.secondaryBtnText} accessible={false}>Chapitre suivant</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  controls: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.md,
    gap: spacing.md,
  },
  ctrl: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 56,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  ctrlText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  ctrlMain: { backgroundColor: colors.accent, borderColor: colors.accent, minWidth: 80, alignItems: 'center' },
  ctrlMainText: { color: colors.bg, fontSize: 20, fontWeight: '800' },
  skipSegmentBtn: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
    minHeight: 52,
    justifyContent: 'center',
  },
  skipSegmentText: { color: colors.bg, fontSize: 17, fontWeight: '700' },
  secondaryBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    alignItems: 'center',
    marginTop: spacing.md,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryBtnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
});
