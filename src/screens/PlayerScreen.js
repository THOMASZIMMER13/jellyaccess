import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  ScrollView,
} from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import { useSettings } from '../context/SettingsContext';
import * as api from '../api/jellyfin';
import SeekBar from '../components/SeekBar';
import { colors, spacing } from '../theme';

const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];

function formatTime(sec) {
  if (!sec || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

export default function PlayerScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { localUriFor, isDownloaded } = useDownloads();
  const { settings, update } = useSettings();
  useKeepAwake();

  const { itemId } = route.params;
  const [item, setItem] = useState(null);
  const [source, setSource] = useState(null);
  const [startSeconds, setStartSeconds] = useState(0);
  const [ready, setReady] = useState(false);
  const [nextEpisode, setNextEpisode] = useState(null);
  const [showSpeeds, setShowSpeeds] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [segments, setSegments] = useState([]);
  // Le minuteur ne vaut que pour cette lecture : s'il était enregistré dans les
  // réglages, il couperait toutes les lectures suivantes sans prévenir.
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const sleepTimerRef = useRef(null);
  const progressReportRef = useRef(null);
  const playSessionRef = useRef(null);
  const announcedSegmentRef = useRef(null);

  // Prépare la source : fichier local si téléchargé, sinon négociation avec le
  // serveur (lecture directe pour MP4, remux HLS pour MKV et autres).
  useEffect(() => {
    let alive = true;
    (async () => {
      const it = await api.getItem(auth.server, auth.token, auth.userId, itemId);
      if (!alive) return;
      setItem(it);
      const resumeTicks = it.UserData?.PlaybackPositionTicks || 0;
      setStartSeconds(resumeTicks / api.TICKS_PER_SECOND);
      // Métadonnées affichées et annoncées sur l'écran verrouillé / les AirPods.
      const metadata = {
        title: it.Name,
        artist:
          it.Type === 'Episode'
            ? `${it.SeriesName || ''}${it.IndexNumber ? ` — épisode ${it.IndexNumber}` : ''}`.trim()
            : 'JellyAccess',
      };
      if (isDownloaded(itemId)) {
        setSource({ uri: localUriFor(itemId), metadata });
      } else {
        try {
          // Piste audiodescription choisie côté serveur si l'option est active.
          const adIndex = settings.preferAudioDescription
            ? api.findAudioDescriptionIndex(it)
            : null;
          const pb = await api.resolvePlayback(auth.server, auth.token, auth.userId, itemId, {
            audioStreamIndex: adIndex,
            maxBitrate: settings.maxBitrate,
          });
          if (!alive) return;
          playSessionRef.current = pb.playSessionId;
          setSource({ uri: pb.uri, metadata });
          if (adIndex != null) {
            AccessibilityInfo.announceForAccessibility('Piste audiodescription sélectionnée');
          }
        } catch (e) {
          if (!alive) return;
          setLoadError(e.message || 'Lecture impossible.');
          AccessibilityInfo.announceForAccessibility('Erreur : ' + (e.message || 'lecture impossible'));
          return;
        }
      }
      // Marqueurs intro / générique (si le serveur les fournit).
      api.getMediaSegments(auth.server, auth.token, itemId).then((segs) => {
        if (alive) setSegments(segs);
      });
      // Cherche l'épisode suivant pour l'enchaînement automatique.
      if (it.Type === 'Episode' && it.SeriesId && it.SeasonId) {
        try {
          const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, it.SeriesId, it.SeasonId);
          const idx = eps.findIndex((e) => e.Id === it.Id);
          if (idx >= 0 && idx < eps.length - 1) setNextEpisode(eps[idx + 1]);
        } catch (e) {}
      }
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [itemId, auth]);

  const player = useVideoPlayer(source);

  // La configuration DOIT être appliquée ici et non dans le callback de
  // useVideoPlayer : au premier rendu `source` est null, et ce callback ne
  // rejoue pas quand la source arrive — les réglages étaient donc perdus.
  // C'est showNowPlayingNotification qui enregistre l'app comme « En cours de
  // lecture » : sans lui, ni écran verrouillé ni magic tap VoiceOver.
  const configuredRef = useRef(false);
  useEffect(() => {
    if (!player || !source || configuredRef.current) return;
    configuredRef.current = true;
    try {
      player.staysActiveInBackground = true; // audio continue écran verrouillé
      player.allowsExternalPlayback = true; // AirPlay
      player.showNowPlayingNotification = true; // contrôles + magic tap
      player.playbackRate = settings.playbackSpeed;
      player.timeUpdateEventInterval = 5;
      if (startSeconds > 0) player.currentTime = startSeconds;
      player.play();
    } catch (e) {}
  }, [player, source, startSeconds]);

  // Nouvelle source (épisode suivant) → reconfigurer.
  useEffect(() => {
    configuredRef.current = false;
  }, [itemId]);

  const { status } = useEvent(player, 'statusChange', { status: player?.status });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });

  // Sélectionne la piste audiodescription si l'option est active.
  useEffect(() => {
    if (status !== 'readyToPlay' || !player) return;
    setReady(true);
    if (settings.preferAudioDescription) {
      try {
        const tracks = player.availableAudioTracks || [];
        const ad = tracks.find((t) =>
          /audiodescription|audio.?description|description|ad\b|malvoyant/i.test(
            `${t.label || ''} ${t.language || ''}`
          )
        );
        if (ad) {
          player.audioTrack = ad;
          AccessibilityInfo.announceForAccessibility('Piste audiodescription sélectionnée');
        }
      } catch (e) {}
    }
  }, [status, player]);

  // Rapport de progression au serveur toutes les ~15 s.
  useEffect(() => {
    if (!ready || !item) return;
    api.reportStart(auth.server, auth.token, item.Id, playSessionRef.current);
    progressReportRef.current = setInterval(() => {
      try {
        const ticks = Math.floor((player.currentTime || 0) * api.TICKS_PER_SECOND);
        api.reportProgress(auth.server, auth.token, item.Id, ticks, !player.playing, playSessionRef.current);
      } catch (e) {}
    }, 15000);
    return () => {
      clearInterval(progressReportRef.current);
      try {
        const ticks = Math.floor((player.currentTime || 0) * api.TICKS_PER_SECOND);
        api.reportStopped(auth.server, auth.token, item.Id, ticks, playSessionRef.current);
      } catch (e) {}
    };
  }, [ready, item]);

  // Timer de sommeil.
  useEffect(() => {
    if (sleepMinutes > 0 && ready) {
      sleepTimerRef.current = setTimeout(() => {
        try {
          player.pause();
        } catch (e) {}
        AccessibilityInfo.announceForAccessibility('Minuteur de sommeil : lecture en pause');
      }, sleepMinutes * 60000);
      return () => clearTimeout(sleepTimerRef.current);
    }
  }, [sleepMinutes, ready]);

  // Fin de lecture → épisode suivant automatique.
  const { currentTime } = useEvent(player, 'timeUpdate', { currentTime: 0, currentLiveTimestamp: 0, currentOffsetFromLive: 0, bufferedPosition: 0 });
  useEffect(() => {
    if (!ready || !player?.duration) return;
    if (settings.autoPlayNext && nextEpisode && currentTime > 0 && player.duration - currentTime < 1.5) {
      AccessibilityInfo.announceForAccessibility('Épisode suivant');
      navigation.replace('Player', { itemId: nextEpisode.Id });
    }
  }, [currentTime]);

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
    AccessibilityInfo.announceForAccessibility(
      `${seconds > 0 ? 'Avance' : 'Recul'} à ${formatTime(target)}`
    );
  }

  function seekTo(seconds) {
    try {
      player.currentTime = seconds;
    } catch (e) {}
  }

  // Segment (intro / générique) en cours à la position actuelle.
  const activeSegment = segments.find((s) => {
    const start = (s.StartTicks || 0) / api.TICKS_PER_SECOND;
    const end = (s.EndTicks || 0) / api.TICKS_PER_SECOND;
    return currentTime >= start && currentTime < end - 0.5;
  });

  const SEGMENT_LABELS = {
    Intro: "Passer l'introduction",
    Outro: 'Passer le générique',
    Recap: 'Passer le résumé',
    Preview: "Passer l'aperçu",
  };

  function skipSegment() {
    if (!activeSegment) return;
    const end = (activeSegment.EndTicks || 0) / api.TICKS_PER_SECOND;
    seekTo(end);
    AccessibilityInfo.announceForAccessibility(
      `${SEGMENT_LABELS[activeSegment.Type] || 'Segment'} passé`
    );
  }

  // Annonce le segment dès qu'on y entre, pour que le bouton soit repéré sans le chercher.
  useEffect(() => {
    if (!activeSegment) {
      announcedSegmentRef.current = null;
      return;
    }
    const key = `${activeSegment.Type}-${activeSegment.StartTicks}`;
    if (announcedSegmentRef.current !== key) {
      announcedSegmentRef.current = key;
      AccessibilityInfo.announceForAccessibility(
        `${SEGMENT_LABELS[activeSegment.Type] || 'Segment'} disponible`
      );
    }
  }, [activeSegment]);

  function setSpeed(rate) {
    player.playbackRate = rate;
    update({ playbackSpeed: rate });
    setShowSpeeds(false);
    AccessibilityInfo.announceForAccessibility(`Vitesse ${rate}×`);
  }

  function startSleepTimer(minutes) {
    setSleepMinutes(minutes);
    AccessibilityInfo.announceForAccessibility(
      minutes > 0
        ? `Minuteur réglé sur ${minutes} minutes, pour cette lecture uniquement`
        : 'Minuteur désactivé'
    );
  }

  if (loadError) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText} accessibilityLiveRegion="assertive">
          {loadError}
        </Text>
      </View>
    );
  }

  if (!source || !item) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.loadingText}>Préparation de la lecture…</Text>
      </View>
    );
  }

  const duration = player?.duration || 0;
  const pos = currentTime || 0;

  return (
    // onMagicTap : geste VoiceOver « double tap à deux doigts » → lecture/pause.
    // onAccessibilityMagicTap active le drapeau natif (voir patches/react-native),
    // onMagicTap reçoit l'événement émis en retour.
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      onAccessibilityMagicTap={true}
      onMagicTap={togglePlay}
    >
      <VideoView
        style={styles.video}
        player={player}
        allowsFullscreen
        allowsPictureInPicture
        startsPictureInPictureAutomatically
        nativeControls={false}
        accessible={true}
        accessibilityLabel={`Vidéo : ${item.Name}`}
        onAccessibilityMagicTap={true}
        onMagicTap={togglePlay}
      />

      <Text style={styles.title} accessibilityRole="header">
        {item.Name}
      </Text>
      {item.SeriesName ? <Text style={styles.sub}>{item.SeriesName}</Text> : null}

      <SeekBar position={pos} duration={duration} onSeek={seekTo} step={settings.skipForwardSeconds} />

      {activeSegment ? (
        <Pressable
          style={styles.skipSegmentBtn}
          onPress={skipSegment}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={SEGMENT_LABELS[activeSegment.Type] || 'Passer ce segment'}
        >
          <Text style={styles.skipSegmentText} accessible={false}>
            {SEGMENT_LABELS[activeSegment.Type] || 'Passer ce segment'}
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.controls}>
        <Pressable
          style={styles.ctrl}
          onPress={() => skip(-settings.skipBackwardSeconds)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Reculer de ${settings.skipBackwardSeconds} secondes`}
        >
          <Text style={styles.ctrlText} accessible={false}>⏪ {settings.skipBackwardSeconds}s</Text>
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
          onPress={() => skip(settings.skipForwardSeconds)}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Avancer de ${settings.skipForwardSeconds} secondes`}
        >
          <Text style={styles.ctrlText} accessible={false}>{settings.skipForwardSeconds}s ⏩</Text>
        </Pressable>
      </View>

      {nextEpisode ? (
        <Pressable
          style={styles.secondaryBtn}
          onPress={() => navigation.replace('Player', { itemId: nextEpisode.Id })}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={`Épisode suivant : ${nextEpisode.Name}`}
        >
          <Text style={styles.secondaryBtnText} accessible={false}>⏭  Épisode suivant</Text>
        </Pressable>
      ) : null}

      <Pressable
        style={styles.secondaryBtn}
        onPress={() => setShowSpeeds((v) => !v)}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={`Vitesse de lecture, actuellement ${settings.playbackSpeed} fois`}
        accessibilityState={{ expanded: showSpeeds }}
      >
        <Text style={styles.secondaryBtnText} accessible={false}>Vitesse : {settings.playbackSpeed}×</Text>
      </Pressable>
      {showSpeeds ? (
        <View style={styles.speedRow}>
          {SPEEDS.map((r) => (
            <Pressable
              key={r}
              style={[styles.speedChip, settings.playbackSpeed === r && styles.speedChipActive]}
              onPress={() => setSpeed(r)}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Vitesse ${r} fois`}
              accessibilityState={{ selected: settings.playbackSpeed === r }}
            >
              <Text style={styles.speedChipText} accessible={false}>{r}×</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <Text style={styles.sectionLabel} accessibilityRole="header">Minuteur de sommeil</Text>
      <View style={styles.speedRow}>
        {[0, 15, 30, 45, 60].map((m) => (
          <Pressable
            key={m}
            style={[styles.speedChip, sleepMinutes === m && styles.speedChipActive]}
            onPress={() => startSleepTimer(m)}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={m === 0 ? 'Minuteur désactivé' : `Minuteur ${m} minutes`}
            accessibilityState={{ selected: sleepMinutes === m }}
          >
            <Text style={styles.speedChipText} accessible={false}>{m === 0 ? 'Off' : `${m}min`}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.md },
  errorText: { color: colors.danger, fontSize: 16, textAlign: 'center', padding: spacing.xl },
  video: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', borderRadius: 12 },
  title: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: spacing.lg },
  sub: { color: colors.textDim, fontSize: 15, marginTop: 2 },
  time: { color: colors.textDim, fontSize: 16, marginTop: spacing.md, textAlign: 'center' },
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
  speedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  speedChip: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 44,
    justifyContent: 'center',
  },
  speedChipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  speedChipText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  sectionLabel: { color: colors.text, fontSize: 18, fontWeight: '700', marginTop: spacing.lg },
});
