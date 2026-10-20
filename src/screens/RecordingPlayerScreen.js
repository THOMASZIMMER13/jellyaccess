import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, AccessibilityInfo, ScrollView } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { useA11yFocus } from '../hooks/useA11yFocus';
import { usePictureInPictureLifecycle } from '../hooks/usePictureInPictureLifecycle';
import SeekBar from '../components/SeekBar';
import AirPlayRow from '../components/AirPlayRow';
import { shortTime as fmt, configureBackgroundPlayback } from '../utils/mediaUtils';
import { tapFeedback } from '../utils/haptics';
import { useSettings } from '../context/SettingsContext';
import * as recorder from '../api/recorder';
import { colors, spacing, ui } from '../theme';

// Lecteur d'un enregistrement (fichier MP4 servi par le service NAS).
export default function RecordingPlayerScreen({ route }) {
  const { url, name } = route.params;
  // Pas de useKeepAwake : expo-video garde l'écran allumé PENDANT la lecture
  // (keepScreenOnWhilePlaying, vrai par défaut) ; en pause, l'écran peut s'éteindre.
  const titleRef = useA11yFocus();
  const [loadError, setLoadError] = useState(null);
  const configuredRef = useRef(false);

  const { settings } = useSettings();
  const recorderToken = settings.recorderToken;

  // Source stable (useMemo) : un nouvel objet à chaque rendu relancerait l'effet.
  // Jeton envoyé en en-tête X-Token (lu dans les réglages, pas dans la navigation).
  const source = useMemo(
    () =>
      url
        ? {
            uri: url,
            headers: recorder.recordingFileHeaders({ recorderToken }),
            metadata: { title: name || 'Enregistrement' },
          }
        : null,
    [url, name, recorderToken]
  );
  const player = useVideoPlayer(source);
  // PiP automatique coupé en quittant le lecteur ; fenêtre PiP fermée = pause.
  const pip = usePictureInPictureLifecycle(player);

  useEffect(() => {
    if (!player || !source || configuredRef.current) return;
    configuredRef.current = true;
    configureBackgroundPlayback(player);
    try {
      player.timeUpdateEventInterval = 1;
      player.play();
    } catch {}
  }, [player, source]);

  const { status } = useEvent(player, 'statusChange', { status: player?.status });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });
  const { currentTime } = useEvent(player, 'timeUpdate', { currentTime: 0 });

  useEffect(() => {
    if (status === 'error') {
      setLoadError('Lecture impossible : le service d’enregistrement est-il joignable ?');
      AccessibilityInfo.announceForAccessibility('Lecture impossible');
    } else if (status === 'readyToPlay') {
      setLoadError(null);
    }
  }, [status]);

  function togglePlay() {
    if (player.playing) {
      player.pause();
      AccessibilityInfo.announceForAccessibility('Pause');
    } else {
      player.play();
      AccessibilityInfo.announceForAccessibility('Lecture');
    }
  }

  function skip(seconds) {
    const target = Math.max(0, (player.currentTime || 0) + seconds);
    player.currentTime = target;
    AccessibilityInfo.announceForAccessibility(`${seconds > 0 ? 'Avance' : 'Recul'} à ${fmt(target)}`);
  }

  function seekTo(sec) {
    try {
      player.currentTime = sec;
    } catch {}
  }

  const duration = player?.duration || 0;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <VideoView
        style={styles.video}
        player={player}
        allowsFullscreen
        allowsPictureInPicture
        startsPictureInPictureAutomatically={pip.autoEnter}
        onPictureInPictureStop={pip.onPictureInPictureStop}
        nativeControls={false}
        accessible={true}
        accessibilityLabel={`Enregistrement : ${name || ''}`}
      />
      <Text ref={titleRef} style={styles.title} accessibilityRole="header">{name || 'Enregistrement'}</Text>

      {loadError ? (
        // Erreur annoncée quand elle survient : pas de liveRegion (doublon).
        <Text style={styles.errorText}>{loadError}</Text>
      ) : status !== 'readyToPlay' ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingText} accessibilityLiveRegion="polite">Chargement…</Text>
        </View>
      ) : null}

      <SeekBar position={currentTime || 0} duration={duration} onSeek={seekTo} onAdjust={skip} step={15} />

      <View style={styles.controls}>
        <Pressable
          style={({ pressed }) => [styles.ctrl, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            skip(-15);
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Reculer de 15 secondes"
        >
          <Text style={styles.ctrlText} accessible={false}>⏪ 15s</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.ctrl, styles.ctrlMain, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            togglePlay();
          }}
          android_ripple={ui.rippleDark}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? 'Mettre en pause' : 'Lecture'}
          accessibilityHint={isPlaying ? 'La vidéo est en cours de lecture' : 'La vidéo est en pause'}
        >
          <Text style={styles.ctrlMainText} accessible={false}>{isPlaying ? 'Pause' : 'Lire'}</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.ctrl, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            skip(30);
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Avancer de 30 secondes"
        >
          <Text style={styles.ctrlText} accessible={false}>30s ⏩</Text>
        </Pressable>
      </View>

      <AirPlayRow player={player} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  video: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', borderRadius: 12 },
  title: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: spacing.lg },
  errorText: { color: colors.danger, fontSize: 16, marginTop: spacing.md, lineHeight: 22 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  loadingText: { color: colors.textDim, fontSize: 15 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: spacing.md, gap: spacing.md },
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
  ctrlMainText: { color: colors.onAccent, fontSize: 20, fontWeight: '800' },
});
