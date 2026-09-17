import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  ScrollView,
  Platform,
} from 'react-native';
import { VideoView, useVideoPlayer, VideoAirPlayButton } from 'expo-video';
import { useEvent } from 'expo';
import { useFocusEffect } from '@react-navigation/native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useKeepAwake } from 'expo-keep-awake';
import * as Network from 'expo-network';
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
  const { localUriFor, isDownloaded, removeDownload, downloadItem } = useDownloads();
  const { settings, update } = useSettings();
  useKeepAwake();

  // Lecture immersive : paysage forcé (même si le verrou de rotation iOS est
  // actif) et masquage de la barre d'onglets. Tout est restauré en quittant.
  useFocusEffect(
    useCallback(() => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
      const tabNav = navigation.getParent();
      tabNav?.setOptions({ tabBarStyle: { display: 'none' } });
      return () => {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        tabNav?.setOptions({
          tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        });
      };
    }, [navigation])
  );

  const { itemId } = route.params;
  const [item, setItem] = useState(null);
  const [source, setSource] = useState(null);
  const [startSeconds, setStartSeconds] = useState(0);
  const [ready, setReady] = useState(false);
  const [nextEpisode, setNextEpisode] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [segments, setSegments] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [trickplay, setTrickplay] = useState(null);
  const [audioTracks, setAudioTracks] = useState([]);
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [currentAudioId, setCurrentAudioId] = useState(null);
  const [currentSubId, setCurrentSubId] = useState(null);
  const [panel, setPanel] = useState(null); // section dépliée : 'speed' | 'audio' | 'subs' | 'chapters' | 'sleep'
  // Lecture immersive : la vidéo occupe tout l'écran et les commandes sont
  // masquées ; un toucher sur l'écran les affiche (puis les masque).
  const [controlsVisible, setControlsVisible] = useState(false);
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
      setChapters(it.Chapters || []);
      setTrickplay(api.makeTrickplay(auth.server, auth.token, it));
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
  // Intention de lecture : vraie au chargement d'un média, remise à faux
  // seulement quand l'utilisateur met volontairement en pause. Sert de filet
  // de sécurité pour l'enchaînement automatique (voir l'effet readyToPlay).
  const wantsPlayRef = useRef(true);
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

  // Nouvelle source (épisode suivant) → reconfigurer et relancer la lecture.
  useEffect(() => {
    configuredRef.current = false;
    wantsPlayRef.current = true;
  }, [itemId]);

  const { status } = useEvent(player, 'statusChange', { status: player?.status });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });

  // Sélectionne la piste audiodescription si l'option est active, et expose
  // les pistes audio / sous-titres disponibles pour le choix manuel.
  useEffect(() => {
    if (status !== 'readyToPlay' || !player) return;
    setReady(true);
    // Filet de sécurité pour l'enchaînement : à chaque nouvel épisode le lecteur
    // natif est recréé, et le player.play() de l'effet de configuration peut être
    // émis avant que la source soit prête, puis perdu. Ici la source est
    // réellement prête → on (re)lance, sauf si l'utilisateur a mis en pause.
    if (wantsPlayRef.current) {
      try {
        player.play();
      } catch (e) {}
    }
    try {
      const aTracks = player.availableAudioTracks || [];
      const sTracks = player.availableSubtitleTracks || [];
      setAudioTracks(aTracks);
      setSubtitleTracks(sTracks);
      setCurrentAudioId(player.audioTrack?.id ?? null);
      setCurrentSubId(player.subtitleTrack?.id ?? null);
      if (settings.preferAudioDescription) {
        const ad = aTracks.find((t) =>
          /audiodescription|audio.?description|description|ad\b|malvoyant/i.test(
            `${t.label || ''} ${t.language || ''}`
          )
        );
        if (ad) {
          player.audioTrack = ad;
          setCurrentAudioId(ad.id);
          AccessibilityInfo.announceForAccessibility('Piste audiodescription sélectionnée');
        }
      }
    } catch (e) {}
  }, [status, player]);

  function pickAudio(track) {
    try {
      player.audioTrack = track;
      setCurrentAudioId(track.id);
      setPanel(null);
      AccessibilityInfo.announceForAccessibility(`Piste audio : ${track.label || track.language}`);
    } catch (e) {}
  }

  function pickSubtitle(track) {
    try {
      player.subtitleTrack = track; // null = désactiver
      setCurrentSubId(track?.id ?? null);
      setPanel(null);
      AccessibilityInfo.announceForAccessibility(
        track ? `Sous-titres : ${track.label || track.language}` : 'Sous-titres désactivés'
      );
    } catch (e) {}
  }

  function jumpToChapter(ch) {
    const sec = (ch.StartPositionTicks || 0) / api.TICKS_PER_SECOND;
    seekTo(sec);
    setPanel(null);
    AccessibilityInfo.announceForAccessibility(`Chapitre : ${ch.Name || formatTime(sec)}`);
  }

  // Chapitre précédent / suivant relativement à la position actuelle.
  function chapterStep(dir) {
    if (!chapters.length) return;
    const now = currentTime || 0;
    const starts = chapters.map((c) => (c.StartPositionTicks || 0) / api.TICKS_PER_SECOND);
    let target;
    if (dir > 0) {
      target = chapters.find((c, i) => starts[i] > now + 1);
    } else {
      // Le chapitre courant si on y est depuis >3 s, sinon le précédent.
      for (let i = starts.length - 1; i >= 0; i--) {
        if (starts[i] < now - 3) {
          target = chapters[i];
          break;
        }
      }
    }
    if (target) jumpToChapter(target);
    else AccessibilityInfo.announceForAccessibility(dir > 0 ? 'Dernier chapitre' : 'Premier chapitre');
  }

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
  // Pré-téléchargement de l'épisode suivant, uniquement en Wi-Fi pour ne pas
  // consommer de données mobiles.
  useEffect(() => {
    if (!settings.autoDownloadNext || !nextEpisode) return;
    if (isDownloaded(nextEpisode.Id)) return;
    let alive = true;
    Network.getNetworkStateAsync()
      .then((state) => {
        if (alive && state.type === Network.NetworkStateType.WIFI) {
          downloadItem(nextEpisode).catch(() => {});
          AccessibilityInfo.announceForAccessibility('Téléchargement du prochain épisode lancé');
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [nextEpisode, settings.autoDownloadNext]);

  const endHandledRef = useRef(false);
  useEffect(() => {
    if (!ready || !player?.duration) return;
    if (currentTime > 0 && player.duration - currentTime < 1.5 && !endHandledRef.current) {
      endHandledRef.current = true;
      // Suppression auto du téléchargement une fois l'épisode terminé.
      if (settings.autoDeleteWatched && item && isDownloaded(item.Id)) {
        removeDownload(item.Id);
        AccessibilityInfo.announceForAccessibility('Téléchargement supprimé automatiquement');
      }
      if (settings.autoPlayNext && nextEpisode) {
        AccessibilityInfo.announceForAccessibility('Épisode suivant');
        navigation.replace('Player', { itemId: nextEpisode.Id });
      }
    }
  }, [currentTime]);

  function togglePlay() {
    if (player.playing) {
      player.pause();
      wantsPlayRef.current = false;
      AccessibilityInfo.announceForAccessibility('Pause');
    } else {
      wantsPlayRef.current = true;
      player.play();
      AccessibilityInfo.announceForAccessibility('Lecture');
    }
  }

  function toggleControls() {
    setControlsVisible((v) => {
      const next = !v;
      AccessibilityInfo.announceForAccessibility(next ? 'Commandes affichées' : 'Commandes masquées');
      return next;
    });
  }

  function hideControls() {
    setControlsVisible(false);
    AccessibilityInfo.announceForAccessibility('Commandes masquées');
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
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Préparation de la lecture…
        </Text>
      </View>
    );
  }

  const duration = player?.duration || 0;
  const pos = currentTime || 0;

  return (
    // Lecture immersive : la vidéo occupe tout l'écran ; un toucher affiche les
    // commandes (Pressable ci-dessous). Magic tap VoiceOver = lecture/pause.
    <View style={styles.screen} onAccessibilityMagicTap={true} onMagicTap={togglePlay}>
      <VideoView
        style={StyleSheet.absoluteFill}
        player={player}
        allowsFullscreen
        allowsPictureInPicture
        startsPictureInPictureAutomatically
        nativeControls={false}
        accessible={false}
      />

      {/* Couche de toucher plein écran : affiche / masque les commandes. Retirée
          du lecteur d'écran quand les commandes sont visibles, pour ne pas gêner
          la navigation VoiceOver dans le panneau. */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={toggleControls}
        accessible={!controlsVisible}
        accessibilityElementsHidden={controlsVisible}
        importantForAccessibility={controlsVisible ? 'no-hide-descendants' : 'auto'}
        accessibilityRole="button"
        accessibilityLabel={`Vidéo : ${item.Name}. Toucher pour afficher les commandes`}
        onAccessibilityMagicTap={true}
        onMagicTap={togglePlay}
      />

      {controlsVisible ? (
        <View style={styles.overlay} pointerEvents="box-none">
          <ScrollView style={styles.overlayScroll} contentContainerStyle={styles.content}>
            <View style={styles.topRow}>
              <Pressable
                style={styles.backBtn}
                onPress={() => navigation.goBack()}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Retour à l'application"
              >
                <Text style={styles.backBtnText} accessible={false}>‹ Retour</Text>
              </Pressable>
              <Pressable
                style={styles.backBtn}
                onPress={hideControls}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Masquer les commandes"
              >
                <Text style={styles.backBtnText} accessible={false}>Masquer</Text>
              </Pressable>
            </View>

            <Text style={styles.title} accessibilityRole="header">
              {item.Name}
            </Text>
            {item.SeriesName ? <Text style={styles.sub}>{item.SeriesName}</Text> : null}

      {/* Bouton AirPlay : iOS uniquement (Android n'a pas AirPlay). */}
      {Platform.OS === 'ios' ? (
        <View
          style={styles.airplayRow}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="AirPlay, diffuser vers un autre appareil"
        >
          <Text style={styles.airplayLabel}>Diffuser (AirPlay)</Text>
          <VideoAirPlayButton
            player={player}
            tint={colors.text}
            activeTint={colors.accent}
            style={styles.airplayBtn}
          />
        </View>
      ) : null}

      <SeekBar
        position={pos}
        duration={duration}
        onSeek={seekTo}
        step={settings.skipForwardSeconds}
        trickplay={trickplay}
      />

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

      {/* Chapitres : boutons précédent/suivant s'il y en a. */}
      {chapters.length > 1 ? (
        <View style={styles.controls}>
          <Pressable
            style={styles.secondaryBtn}
            onPress={() => chapterStep(-1)}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Chapitre précédent"
          >
            <Text style={styles.secondaryBtnText} accessible={false}>Chapitre précédent</Text>
          </Pressable>
          <Pressable
            style={styles.secondaryBtn}
            onPress={() => chapterStep(1)}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Chapitre suivant"
          >
            <Text style={styles.secondaryBtnText} accessible={false}>Chapitre suivant</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Panneau d'options : un seul déplié à la fois. */}
      <OptionButton
        label={`Vitesse : ${settings.playbackSpeed}×`}
        a11y={`Vitesse de lecture, actuellement ${settings.playbackSpeed} fois`}
        open={panel === 'speed'}
        onToggle={() => setPanel((p) => (p === 'speed' ? null : 'speed'))}
      />
      {panel === 'speed' ? (
        <View style={styles.speedRow}>
          {SPEEDS.map((r) => (
            <Chip
              key={r}
              label={`${r}×`}
              a11y={`Vitesse ${r} fois`}
              selected={settings.playbackSpeed === r}
              onPress={() => {
                setSpeed(r);
                setPanel(null);
              }}
            />
          ))}
        </View>
      ) : null}

      {audioTracks.length > 1 ? (
        <>
          <OptionButton
            label="Piste audio"
            a11y="Choisir la piste audio"
            open={panel === 'audio'}
            onToggle={() => setPanel((p) => (p === 'audio' ? null : 'audio'))}
          />
          {panel === 'audio' ? (
            <View style={styles.speedRow}>
              {audioTracks.map((t) => (
                <Chip
                  key={t.id}
                  label={t.label || t.language || 'Piste'}
                  a11y={`Piste audio ${t.label || t.language}`}
                  selected={currentAudioId === t.id}
                  onPress={() => pickAudio(t)}
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}

      {subtitleTracks.length > 0 ? (
        <>
          <OptionButton
            label="Sous-titres"
            a11y="Choisir les sous-titres"
            open={panel === 'subs'}
            onToggle={() => setPanel((p) => (p === 'subs' ? null : 'subs'))}
          />
          {panel === 'subs' ? (
            <View style={styles.speedRow}>
              <Chip
                label="Aucun"
                a11y="Désactiver les sous-titres"
                selected={currentSubId == null}
                onPress={() => pickSubtitle(null)}
              />
              {subtitleTracks.map((t) => (
                <Chip
                  key={t.id}
                  label={t.label || t.language || 'Sous-titre'}
                  a11y={`Sous-titres ${t.label || t.language}`}
                  selected={currentSubId === t.id}
                  onPress={() => pickSubtitle(t)}
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}

      {chapters.length > 1 ? (
        <>
          <OptionButton
            label="Aller à un chapitre"
            a11y={`Aller à un chapitre, ${chapters.length} chapitres`}
            open={panel === 'chapters'}
            onToggle={() => setPanel((p) => (p === 'chapters' ? null : 'chapters'))}
          />
          {panel === 'chapters'
            ? chapters.map((ch, idx) => (
                <Pressable
                  key={idx}
                  style={styles.chapterRow}
                  onPress={() => jumpToChapter(ch)}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`${ch.Name || `Chapitre ${idx + 1}`}, à ${formatTime(
                    (ch.StartPositionTicks || 0) / api.TICKS_PER_SECOND
                  )}`}
                >
                  <Text style={styles.chapterText} accessible={false}>
                    {ch.Name || `Chapitre ${idx + 1}`} — {formatTime(
                      (ch.StartPositionTicks || 0) / api.TICKS_PER_SECOND
                    )}
                  </Text>
                </Pressable>
              ))
            : null}
        </>
      ) : null}

      <OptionButton
        label="Minuteur de sommeil"
        a11y={sleepMinutes > 0 ? `Minuteur, ${sleepMinutes} minutes` : 'Minuteur de sommeil, désactivé'}
        open={panel === 'sleep'}
        onToggle={() => setPanel((p) => (p === 'sleep' ? null : 'sleep'))}
      />
      {panel === 'sleep' ? (
        <View style={styles.speedRow}>
          {[0, 15, 30, 45, 60].map((m) => (
            <Chip
              key={m}
              label={m === 0 ? 'Off' : `${m}min`}
              a11y={m === 0 ? 'Minuteur désactivé' : `Minuteur ${m} minutes`}
              selected={sleepMinutes === m}
              onPress={() => startSleepTimer(m)}
            />
          ))}
        </View>
      ) : null}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

// Bouton d'ouverture d'une section d'options.
function OptionButton({ label, a11y, open, onToggle }) {
  return (
    <Pressable
      style={styles.secondaryBtn}
      onPress={onToggle}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ expanded: open }}
    >
      <Text style={styles.secondaryBtnText} accessible={false}>
        {label}
      </Text>
    </Pressable>
  );
}

// Puce sélectionnable (vitesse, piste, minuteur…).
function Chip({ label, a11y, selected, onPress }) {
  return (
    <Pressable
      style={[styles.speedChip, selected && styles.speedChipActive]}
      onPress={onPress}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ selected }}
    >
      <Text style={styles.speedChipText} accessible={false}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Plein écran noir : la vidéo occupe tout l'espace.
  screen: { flex: 1, backgroundColor: '#000' },
  content: { padding: spacing.lg, paddingBottom: spacing.xl },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.md },
  errorText: { color: colors.danger, fontSize: 16, textAlign: 'center', padding: spacing.xl },
  // Panneau de commandes superposé à la vidéo (fond assombri pour la lisibilité).
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  overlayScroll: { flex: 1 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  backBtn: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  backBtnText: { color: colors.text, fontSize: 16, fontWeight: '700' },
  title: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: spacing.lg },
  sub: { color: colors.textDim, fontSize: 15, marginTop: 2 },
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
    minHeight: 48,
    justifyContent: 'center',
  },
  speedChipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  speedChipText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  chapterRow: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    padding: spacing.md,
    marginTop: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 48,
    justifyContent: 'center',
  },
  chapterText: { color: colors.text, fontSize: 15 },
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
