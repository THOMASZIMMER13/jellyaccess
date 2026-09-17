import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, AccessibilityInfo, ScrollView, Platform } from 'react-native';
import { VideoView, useVideoPlayer, VideoAirPlayButton } from 'expo-video';
import { useEvent } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import { useA11yFocus } from '../hooks/useA11yFocus';
import SeekBar from '../components/SeekBar';
import { colors, spacing } from '../theme';

function fmt(sec) {
  if (!sec || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// Lecteur d'un enregistrement (fichier MP4 servi par le service NAS).
export default function RecordingPlayerScreen({ route }) {
  const { url, name } = route.params;
  useKeepAwake();
  const titleRef = useA11yFocus();
  const [loadError, setLoadError] = useState(null);
  const configuredRef = useRef(false);

  const source = url ? { uri: url, metadata: { title: name || 'Enregistrement' } } : null;
  const player = useVideoPlayer(source);

  useEffect(() => {
    if (!player || !source || configuredRef.current) return;
    configuredRef.current = true;
    try {
      player.staysActiveInBackground = true;
      player.allowsExternalPlayback = true;
      player.showNowPlayingNotification = true;
      player.timeUpdateEventInterval = 1;
      player.play();
    } catch (e) {}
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
    } catch (e) {}
  }

  const duration = player?.duration || 0;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} onAccessibilityMagicTap={true} onMagicTap={togglePlay}>
      <VideoView
        style={styles.video}
        player={player}
        allowsFullscreen
        allowsPictureInPicture
        startsPictureInPictureAutomatically
        nativeControls={false}
        accessible={true}
        accessibilityLabel={`Enregistrement : ${name || ''}`}
        onAccessibilityMagicTap={true}
        onMagicTap={togglePlay}
      />
      <Text ref={titleRef} style={styles.title} accessibilityRole="header">{name || 'Enregistrement'}</Text>

      {loadError ? (
        <Text style={styles.errorText} accessibilityLiveRegion="assertive">{loadError}</Text>
      ) : status !== 'readyToPlay' ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingText} accessibilityLiveRegion="polite">Chargement…</Text>
        </View>
      ) : null}

      <SeekBar position={currentTime || 0} duration={duration} onSeek={seekTo} step={15} />

      <View style={styles.controls}>
        <Pressable
          style={styles.ctrl}
          onPress={() => skip(-15)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Reculer de 15 secondes"
        >
          <Text style={styles.ctrlText} accessible={false}>⏪ 15s</Text>
        </Pressable>
        <Pressable
          style={[styles.ctrl, styles.ctrlMain]}
          onPress={togglePlay}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? 'Pause' : 'Lecture'}
        >
          <Text style={styles.ctrlMainText} accessible={false}>{isPlaying ? 'Pause' : 'Lire'}</Text>
        </Pressable>
        <Pressable
          style={styles.ctrl}
          onPress={() => skip(30)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Avancer de 30 secondes"
        >
          <Text style={styles.ctrlText} accessible={false}>30s ⏩</Text>
        </Pressable>
      </View>

      {Platform.OS === 'ios' ? (
        <View
          style={styles.airplayRow}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="AirPlay, diffuser vers un autre appareil"
        >
          <Text style={styles.airplayLabel}>Diffuser (AirPlay)</Text>
          <VideoAirPlayButton player={player} tint={colors.text} activeTint={colors.accent} style={styles.airplayBtn} />
        </View>
      ) : null}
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
  airplayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
  },
  airplayLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
  airplayBtn: { width: 44, height: 44 },
});
