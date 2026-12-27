import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useEvent } from 'expo';
import SeekBar from '../SeekBar';
import AirPlayRow from '../AirPlayRow';
import { tapFeedback } from '../../utils/haptics';
import { colors, spacing } from '../../theme';

// Zone tactile élargie : même si le bouton est visuellement petit, le toucher
// reste confortable (≥ 48 dp garanti, cf. contrainte d'accessibilité).
const HIT = { top: 8, bottom: 8, left: 8, right: 8 };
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

// Épisode précédent / suivant. Sans épisode, la place reste VIDE (et ignorée du
// lecteur d'écran) : les autres boutons ne bougent jamais.
function EpisodeButton({ episode, label, text, icon, onPress }) {
  if (!episode) return <View style={styles.side} />;
  return (
    <Pressable
      style={({ pressed }) => [styles.side, styles.sideBtn, pressed && styles.pressed]}
      onPress={onPress}
      android_ripple={RIPPLE}
      hitSlop={HIT}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={`${label} : ${episode.Name}`}
    >
      <Text style={styles.roundIcon} accessible={false}>{icon}</Text>
      <Text style={styles.roundText} accessible={false} numberOfLines={1}>{text}</Text>
    </Pressable>
  );
}

function SkipButton({ seconds, forward, onPress }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.round, pressed && styles.pressed]}
      onPress={onPress}
      android_ripple={RIPPLE}
      hitSlop={HIT}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={`${forward ? 'Avancer' : 'Reculer'} de ${seconds} secondes`}
    >
      <Text style={styles.roundIcon} accessible={false}>{forward ? '⏩' : '⏪'}</Text>
      <Text style={styles.roundText} accessible={false}>{seconds}s</Text>
    </Pressable>
  );
}

/**
 * Partie centrale du lecteur : position, « Passer l'intro » quand il y a lieu,
 * puis Épisode précédent, Reculer, Lire / Pause, Avancer, Épisode suivant.
 * Chaque bouton garde toujours la même place. Toute la logique vient de
 * PlayerScreen ; la position est lue sur le lecteur par TimedSeekBar.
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
  activeSegment,
  segmentLabel,
  onSkipSegment,
  previousEpisode,
  onPreviousEpisode,
  nextEpisode,
  onNextEpisode,
  playRef, // focus du lecteur d'écran posé sur Lire / Pause à l'affichage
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

      {/* Place toujours réservée : l'apparition du bouton ne décale rien. */}
      <View style={styles.segmentSlot}>
        {activeSegment ? (
          <Pressable
            style={({ pressed }) => [styles.segmentBtn, pressed && styles.pressed]}
            onPress={withTap(onSkipSegment)}
            android_ripple={RIPPLE_DARK}
            hitSlop={HIT}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={segmentLabel}
          >
            <Text style={styles.segmentText} accessible={false}>{segmentLabel}</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.transport}>
        <EpisodeButton
          episode={previousEpisode}
          label="Épisode précédent"
          text="Précédent"
          icon="⏮"
          onPress={withTap(onPreviousEpisode)}
        />
        <SkipButton
          seconds={skipBackwardSeconds}
          onPress={withTap(() => onSkip(-skipBackwardSeconds))}
        />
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
        <SkipButton
          forward
          seconds={skipForwardSeconds}
          onPress={withTap(() => onSkip(skipForwardSeconds))}
        />
        <EpisodeButton
          episode={nextEpisode}
          label="Épisode suivant"
          text="Suivant"
          icon="⏭"
          onPress={withTap(onNextEpisode)}
        />
      </View>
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
// Le fond du lecteur est toujours sombre, même en thème clair : texte clair fixe.
const ON_DARK = '#f5f6fa';

const styles = StyleSheet.create({
  pressed: { opacity: 0.75, transform: [{ scale: 0.96 }] },

  segmentSlot: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  // Passer l'intro / générique : pilule accent (action primaire).
  segmentBtn: {
    minHeight: 48,
    borderRadius: 24,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    overflow: 'hidden',
    ...shadow,
  },
  segmentText: { color: colors.onAccent, fontSize: 17, fontWeight: '700' },

  transport: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.sm,
    gap: spacing.xl,
  },

  // Épisode précédent / suivant : même largeur, présents ou non.
  side: { width: 112, minHeight: 60 },
  sideBtn: {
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

  // Reculer / Avancer : arrondi (squircle), fond verre + ombre.
  round: {
    minWidth: 64,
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
  roundIcon: { color: ON_DARK, fontSize: 18 },
  roundText: { color: ON_DARK, fontSize: 14, fontWeight: '700', marginTop: 1 },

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
});
