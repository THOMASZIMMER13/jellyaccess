import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useEvent } from 'expo';
import SeekBar from '../SeekBar';
import AirPlayRow from '../AirPlayRow';
import { tapFeedback } from '../../utils/haptics';
import { colors, spacing } from '../../theme';

// Zone tactile élargie : même si le bouton est visuellement petit, le toucher
// reste confortable (≥ 48 dp garanti, cf. contrainte d'accessibilité).
const HIT = { top: 10, bottom: 10, left: 10, right: 10 };
const RIPPLE = { color: 'rgba(255,255,255,0.22)', borderless: true, radius: 44 };
const RIPPLE_DARK = { color: 'rgba(0,0,0,0.20)', borderless: true, radius: 44 };

// Barre de progression abonnée SEULE au temps de lecture (1 fois par seconde) :
// ni PlayerControls ni PlayerScreen ne se re-rendent à chaque seconde.
function TimedSeekBar({ player, ...rest }) {
  const { currentTime } = useEvent(player, 'timeUpdate', {
    currentTime: player?.currentTime || 0,
    currentLiveTimestamp: 0,
    currentOffsetFromLive: 0,
    bufferedPosition: 0,
  });
  return <SeekBar position={currentTime || 0} duration={player?.duration || 0} {...rest} />;
}

/**
 * Contrôles de transport du lecteur — design « premium » (cercle/pilule, ombres,
 * ripple Android, haptique) mais logique inchangée (tout vient de PlayerScreen).
 * La position et la durée sont lues sur le lecteur par TimedSeekBar.
 */
export default function PlayerControls({
  player,
  trickplay,
  seekStep,
  onSeek,
  onAdjust,
  isPlaying,
  onTogglePlay,
  skipBackwardSeconds,
  skipForwardSeconds,
  onSkip,
  onRestart,
  activeSegment,
  segmentLabel,
  onSkipSegment,
  nextEpisode,
  onNextEpisode,
  hasChapters,
  onChapterPrev,
  onChapterNext,
  playRef, // focus TalkBack posé sur Lire / Pause à l'affichage des commandes
}) {
  const withTap = (fn) => () => {
    tapFeedback();
    fn();
  };

  return (
    <>
      <AirPlayRow player={player} />

      <TimedSeekBar
        player={player}
        onSeek={onSeek}
        onAdjust={onAdjust}
        step={seekStep}
        trickplay={trickplay}
      />

      {activeSegment ? (
        <Pressable
          style={({ pressed }) => [styles.pill, styles.pillPrimary, pressed && styles.pressed]}
          onPress={withTap(onSkipSegment)}
          android_ripple={RIPPLE_DARK}
          hitSlop={HIT}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={segmentLabel}
        >
          <Text style={styles.pillPrimaryText} accessible={false}>
            {segmentLabel}
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.transport}>
        <Pressable
          style={({ pressed }) => [styles.round, pressed && styles.pressed]}
          onPress={withTap(() => onSkip(-skipBackwardSeconds))}
          android_ripple={RIPPLE}
          hitSlop={HIT}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Reculer de ${skipBackwardSeconds} secondes`}
        >
          <Text style={styles.roundIcon} accessible={false}>⏪</Text>
          <Text style={styles.roundText} accessible={false}>{skipBackwardSeconds}s</Text>
        </Pressable>

        <Pressable
          ref={playRef}
          style={({ pressed }) => [styles.playCircle, pressed && styles.pressed]}
          onPress={withTap(onTogglePlay)}
          android_ripple={RIPPLE_DARK}
          hitSlop={HIT}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? 'Mettre en pause' : 'Lire la vidéo'}
          accessibilityHint={
            isPlaying ? 'La vidéo est en cours de lecture' : 'La vidéo est en pause'
          }
        >
          <Text style={styles.playText} accessible={false}>{isPlaying ? 'Pause' : 'Lire'}</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.round, pressed && styles.pressed]}
          onPress={withTap(() => onSkip(skipForwardSeconds))}
          android_ripple={RIPPLE}
          hitSlop={HIT}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Avancer de ${skipForwardSeconds} secondes`}
        >
          <Text style={styles.roundIcon} accessible={false}>⏩</Text>
          <Text style={styles.roundText} accessible={false}>{skipForwardSeconds}s</Text>
        </Pressable>
      </View>

      <Pressable
        style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
        onPress={withTap(onRestart)}
        android_ripple={RIPPLE}
        hitSlop={HIT}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="Revenir au début"
      >
        <Text style={styles.pillText} accessible={false}>⏮  Revenir au début</Text>
      </Pressable>

      {nextEpisode ? (
        <Pressable
          style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
          onPress={withTap(onNextEpisode)}
          android_ripple={RIPPLE}
          hitSlop={HIT}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Épisode suivant : ${nextEpisode.Name}`}
        >
          <Text style={styles.pillText} accessible={false}>⏭  Épisode suivant</Text>
        </Pressable>
      ) : null}

      {hasChapters ? (
        <View style={styles.pillRow}>
          <Pressable
            style={({ pressed }) => [styles.pill, styles.pillHalf, pressed && styles.pressed]}
            onPress={withTap(onChapterPrev)}
            android_ripple={RIPPLE}
            hitSlop={HIT}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Chapitre précédent"
          >
            <Text style={styles.pillText} accessible={false}>Chapitre précédent</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.pill, styles.pillHalf, pressed && styles.pressed]}
            onPress={withTap(onChapterNext)}
            android_ripple={RIPPLE}
            hitSlop={HIT}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Chapitre suivant"
          >
            <Text style={styles.pillText} accessible={false}>Chapitre suivant</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

// Ombre commune : les boutons se détachent du fond du film quelle que soit sa couleur.
const shadow = {
  elevation: 6,
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.45,
  shadowRadius: 5,
};

const GLASS = 'rgba(18,20,28,0.72)'; // fond sombre semi-opaque
const GLASS_BORDER = 'rgba(255,255,255,0.18)';

const styles = StyleSheet.create({
  pressed: { opacity: 0.75, transform: [{ scale: 0.96 }] },

  transport: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.lg,
    gap: spacing.xl,
  },

  // Reculer / Avancer : arrondi (squircle), fond verre + ombre.
  round: {
    minWidth: 60,
    minHeight: 60,
    borderRadius: 22,
    paddingHorizontal: spacing.sm,
    backgroundColor: GLASS,
    borderWidth: 1,
    borderColor: GLASS_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    ...shadow,
  },
  roundIcon: { color: colors.text, fontSize: 18 },
  roundText: { color: colors.text, fontSize: 14, fontWeight: '700', marginTop: 1 },

  // Lecture / Pause : grand cercle accent.
  playCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    ...shadow,
    elevation: 10,
    shadowOpacity: 0.55,
  },
  playText: { color: colors.onAccent, fontSize: 20, fontWeight: '800' },

  // Boutons secondaires : pilule.
  pill: {
    backgroundColor: GLASS,
    borderRadius: 26,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.md,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: GLASS_BORDER,
    overflow: 'hidden',
    ...shadow,
  },
  pillText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  pillRow: { flexDirection: 'row', gap: spacing.md },
  pillHalf: { flex: 1 },

  // Passer l'intro / générique : pilule accent (action primaire).
  pillPrimary: { backgroundColor: colors.accent, borderColor: colors.accent },
  pillPrimaryText: { color: colors.onAccent, fontSize: 17, fontWeight: '700' },
});
