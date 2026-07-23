import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, AccessibilityInfo } from 'react-native';
import { VideoView, useVideoPlayer, VideoAirPlayButton } from 'expo-video';
import { useEvent } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import { useLiveTV } from '../context/LiveTVContext';
import { useA11yFocus } from '../hooks/useA11yFocus';
import { colors, spacing } from '../theme';

export default function LivePlayerScreen({ route, navigation }) {
  const { channels } = useLiveTV();
  useKeepAwake();
  const [index, setIndex] = useState(route.params?.index || 0);
  const channel = channels[index];
  const [loadError, setLoadError] = useState(null);
  const titleRef = useA11yFocus();
  const configuredRef = useRef(false);

  const source = channel
    ? { uri: channel.url, metadata: { title: channel.name, artist: channel.group || 'TV en direct' } }
    : null;
  const player = useVideoPlayer(source);

  useEffect(() => {
    if (!player || !source) return;
    configuredRef.current = false;
  }, [index]);

  useEffect(() => {
    if (!player || !source || configuredRef.current) return;
    configuredRef.current = true;
    try {
      player.staysActiveInBackground = true;
      player.allowsExternalPlayback = true;
      player.showNowPlayingNotification = true;
      player.play();
    } catch (e) {}
  }, [player, source, index]);

  const { status } = useEvent(player, 'statusChange', { status: player?.status });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });

  useEffect(() => {
    if (status === 'error') {
      setLoadError('Cette chaîne est injoignable ou dans un format non lu par l’iPhone.');
      AccessibilityInfo.announceForAccessibility('Chaîne injoignable');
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

  function goTo(next) {
    if (!channels.length) return;
    const i = (next + channels.length) % channels.length;
    setIndex(i);
    setLoadError(null);
    AccessibilityInfo.announceForAccessibility(channels[i].name);
  }

  if (!channel) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>Chaîne introuvable.</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen} onAccessibilityMagicTap={togglePlay}>
      <VideoView
        style={styles.video}
        player={player}
        allowsFullscreen
        allowsPictureInPicture
        nativeControls={false}
        accessible={true}
        accessibilityLabel={`Vidéo en direct : ${channel.name}`}
        onAccessibilityMagicTap={togglePlay}
      />

      <Text ref={titleRef} style={styles.title} accessibilityRole="header">
        {channel.name}
      </Text>
      <Text style={styles.sub}>{channel.group || 'TV en direct'} · En direct</Text>

      {loadError ? (
        <Text style={styles.errorText} accessibilityLiveRegion="assertive">
          {loadError}
        </Text>
      ) : status !== 'readyToPlay' ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingText}>Connexion à la chaîne…</Text>
        </View>
      ) : null}

      <View style={styles.controls}>
        <Pressable
          style={styles.ctrl}
          onPress={() => goTo(index - 1)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Chaîne précédente"
        >
          <Text style={styles.ctrlText} accessible={false}>Précédente</Text>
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
          onPress={() => goTo(index + 1)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Chaîne suivante"
        >
          <Text style={styles.ctrlText} accessible={false}>Suivante</Text>
        </Pressable>
      </View>

      <View
        style={styles.airplayRow}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel="AirPlay, diffuser vers un autre appareil"
      >
        <Text style={styles.airplayLabel}>Diffuser (AirPlay)</Text>
        <VideoAirPlayButton player={player} tint={colors.text} activeTint={colors.accent} style={styles.airplayBtn} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  video: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', borderRadius: 12 },
  title: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: spacing.lg },
  sub: { color: colors.textDim, fontSize: 15, marginTop: 2 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  loadingText: { color: colors.textDim, fontSize: 15 },
  errorText: { color: colors.danger, fontSize: 16, marginTop: spacing.md, lineHeight: 22 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: spacing.lg, gap: spacing.md },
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
  ctrlText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  ctrlMain: { backgroundColor: colors.accent, borderColor: colors.accent, minWidth: 90, alignItems: 'center' },
  ctrlMainText: { color: colors.onAccent, fontSize: 18, fontWeight: '800' },
  airplayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
  },
  airplayLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
  airplayBtn: { width: 44, height: 44 },
});
