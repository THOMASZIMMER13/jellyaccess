import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { useFocusEffect } from '@react-navigation/native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useKeepAwake } from 'expo-keep-awake';
import * as Network from 'expo-network';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import { useSettings } from '../context/SettingsContext';
import * as api from '../api/jellyfin';
import PlayerControls from '../components/player/PlayerControls';
import PlayerOptionsPanel from '../components/player/PlayerOptionsPanel';
import { shortTime as formatTime, configureBackgroundPlayback } from '../utils/mediaUtils';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

export default function PlayerScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { downloads, localUriFor, isDownloaded, removeDownload, downloadItem } = useDownloads();
  const { settings, update } = useSettings();
  useKeepAwake();

  // Lecture immersive : paysage forcé LE TEMPS DE LA LECTURE uniquement, et
  // masquage de la barre d'onglets. En quittant, on RELÂCHE l'orientation
  // (unlockAsync) : l'app suit de nouveau le réglage de rotation du téléphone,
  // sans lui imposer le portrait ni toucher à aucun réglage système.
  useFocusEffect(
    useCallback(() => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
      const tabNav = navigation.getParent();
      tabNav?.setOptions({ tabBarStyle: { display: 'none' } });
      return () => {
        ScreenOrientation.unlockAsync().catch(() => {});
        tabNav?.setOptions({
          tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        });
      };
    }, [navigation])
  );

  // itemId est un ÉTAT : l'enchaînement (épisode suivant) change l'épisode EN
  // PLACE sur le même lecteur, sans re-naviguer — seul moyen de continuer la
  // lecture écran verrouillé (iOS refuse de démarrer un nouveau lecteur en
  // arrière-plan). route.params ne fournit que l'épisode initial.
  const [currentItemId, setCurrentItemId] = useState(route.params.itemId);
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
  const endHandledRef = useRef(false);
  // Garde : une seule bascule vers le fichier local par épisode.
  const switchedToLocalRef = useRef(false);

  // Prépare la source : fichier local si téléchargé, sinon négociation avec le
  // serveur (lecture directe pour MP4, remux HLS pour MKV et autres).
  useEffect(() => {
    let alive = true;
    // Remise à zéro par épisode (initial ET épisodes enchaînés en place).
    setReady(false);
    setItem(null);
    setSource(null);
    setNextEpisode(null);
    setChapters([]);
    setSegments([]);
    setStartSeconds(0);
    setLoadError(null);
    endHandledRef.current = false;
    announcedSegmentRef.current = null;
    playSessionRef.current = null;
    (async () => {
      const it = await api.getItem(auth.server, auth.token, auth.userId, currentItemId);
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
      if (isDownloaded(currentItemId)) {
        setSource({ uri: localUriFor(currentItemId), metadata });
      } else {
        try {
          // Piste audiodescription choisie côté serveur si l'option est active.
          const adIndex = settings.preferAudioDescription
            ? api.findAudioDescriptionIndex(it)
            : null;
          const pb = await api.resolvePlayback(auth.server, auth.token, auth.userId, currentItemId, {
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
      api.getMediaSegments(auth.server, auth.token, currentItemId).then((segs) => {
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
  }, [currentItemId, auth]);

  // UN SEUL lecteur pour toute la durée de l'écran : source constante (null) →
  // il n'est jamais recréé (useVideoPlayer recrée le lecteur quand la source
  // change). On charge chaque épisode via replaceAsync ci-dessous, ce qui garde
  // vivante la session audio et permet l'enchaînement écran verrouillé.
  const player = useVideoPlayer(null);

  // Intention de lecture : vraie au chargement d'un média, remise à faux
  // seulement quand l'utilisateur met volontairement en pause. Sert de filet
  // de sécurité pour l'enchaînement automatique (voir l'effet readyToPlay).
  const wantsPlayRef = useRef(true);
  // Charge la source dans le lecteur UNIQUE via replaceAsync (ne le recrée pas,
  // n'interrompt pas la session audio) puis applique les réglages et démarre.
  // Rejoué à CHAQUE épisode → l'enchaînement fonctionne même écran verrouillé.
  useEffect(() => {
    if (!player || !source) return;
    let cancelled = false;
    wantsPlayRef.current = true;
    (async () => {
      try {
        await player.replaceAsync(source);
        if (cancelled) return;
        // Arrière-plan + AirPlay + contrôles système / magic tap (commun aux 3 lecteurs).
        configureBackgroundPlayback(player);
        player.playbackRate = settings.playbackSpeed;
        player.timeUpdateEventInterval = 1;
        if (startSeconds > 0) player.currentTime = startSeconds;
        player.play();
      } catch (e) {}
    })();
    return () => {
      cancelled = true;
    };
  }, [player, source, startSeconds]);

  const statusEvent = useEvent(player, 'statusChange', { status: player?.status });
  const status = statusEvent.status;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });

  // Sélectionne la piste audiodescription si l'option est active, et expose
  // les pistes audio / sous-titres disponibles pour le choix manuel.
  useEffect(() => {
    if (status !== 'readyToPlay' || !player) return;
    setReady(true);
    // Filet de sécurité : le player.play() de l'effet de chargement peut être
    // émis juste avant que la source soit prête, puis perdu. Ici la source est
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

  // Bascule automatique vers le FICHIER LOCAL si le téléchargement se termine
  // pendant qu'on regarde en streaming : on reprend à la même seconde, sur le
  // même lecteur (replaceAsync), sans quitter l'écran. Économise la bande
  // passante et rend la lecture robuste hors-ligne.
  useEffect(() => {
    if (!player || !ready || switchedToLocalRef.current) return;
    if (!isDownloaded(currentItemId)) return;
    const localUri = localUriFor(currentItemId);
    if (!localUri || source?.uri === localUri) {
      switchedToLocalRef.current = true; // déjà en local, rien à faire
      return;
    }
    const dur = player.duration || 0;
    const pos = player.currentTime || 0;
    switchedToLocalRef.current = true;
    if (dur > 0 && dur - pos < 10) return; // trop près de la fin : inutile
    (async () => {
      try {
        await player.replaceAsync({ uri: localUri, metadata: source?.metadata });
        player.playbackRate = settings.playbackSpeed;
        if (pos > 0) player.currentTime = pos;
        player.play();
        AccessibilityInfo.announceForAccessibility('Lecture depuis le fichier téléchargé');
      } catch (e) {}
    })();
  }, [downloads, ready, player, currentItemId]);

  // Remise à zéro de la garde de bascule à chaque nouvel épisode.
  useEffect(() => {
    switchedToLocalRef.current = false;
  }, [currentItemId]);

  // Erreur de lecture native (format refusé par iOS, réseau…) : on l'affiche et
  // on l'annonce au lieu de laisser un écran de commandes figé et muet à 0:00.
  useEffect(() => {
    if (status !== 'error') return;
    const msg = statusEvent?.error?.message || 'format non pris en charge par ce téléphone';
    setLoadError('Lecture impossible : ' + msg);
    AccessibilityInfo.announceForAccessibility('Erreur de lecture : ' + msg);
  }, [status]);

  // Filet anti-blocage : si rien n'est prêt après un long moment (le serveur
  // prépare peut-être un transcodage), on prévient au lieu de laisser l'utilisateur
  // devant un écran muet sans aucun retour.
  useEffect(() => {
    if (!source || ready) return;
    const t = setTimeout(() => {
      AccessibilityInfo.announceForAccessibility(
        'La lecture tarde à démarrer. Le serveur prépare peut-être la vidéo, patientez.'
      );
    }, 25000);
    return () => clearTimeout(t);
  }, [source, ready]);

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

  // Refs à jour pour le callback natif playToEnd (abonné une seule fois).
  const itemRef = useRef(null);
  itemRef.current = item;
  const nextEpisodeRef = useRef(null);
  nextEpisodeRef.current = nextEpisode;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Passe à l'épisode suivant EN PLACE (même lecteur, pas de navigation) : c'est
  // ce qui permet l'enchaînement quand l'écran est verrouillé.
  const advanceTo = useCallback((nextEp) => {
    if (!nextEp) return;
    endHandledRef.current = false;
    setCurrentItemId(nextEp.Id);
  }, []);

  // Fin d'un épisode : suppression auto éventuelle puis enchaînement.
  const handleEnd = useCallback(() => {
    if (endHandledRef.current) return;
    endHandledRef.current = true;
    const s = settingsRef.current;
    const cur = itemRef.current;
    if (s.autoDeleteWatched && cur && isDownloaded(cur.Id)) {
      removeDownload(cur.Id);
      AccessibilityInfo.announceForAccessibility('Téléchargement supprimé automatiquement');
    }
    if (s.autoPlayNext && nextEpisodeRef.current) {
      AccessibilityInfo.announceForAccessibility('Épisode suivant');
      advanceTo(nextEpisodeRef.current);
    }
  }, [isDownloaded, removeDownload, advanceTo]);

  // Événement natif de fin : fiable même écran verrouillé (le seuil basé sur
  // timeUpdate, lui, est ralenti en arrière-plan).
  useEffect(() => {
    if (!player) return;
    const sub = player.addListener('playToEnd', handleEnd);
    return () => sub.remove();
  }, [player, handleEnd]);

  // Filet complémentaire au premier plan : déclenche juste avant la toute fin.
  useEffect(() => {
    if (!ready || !player?.duration) return;
    if (currentTime > 0 && player.duration - currentTime < 1.5) handleEnd();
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

  // Saut RELATIF depuis la position réelle du lecteur (fiable même si l'événement
  // de position remonte lentement) : utilisé par les boutons ET par le balayage
  // de la barre de progression.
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
        <Pressable
          style={({ pressed }) => [styles.errorBtn, pressed && ui.pressed]}
          onPress={() => {
            tapFeedback();
            navigation.goBack();
          }}
          android_ripple={ui.ripple}
          hitSlop={ui.hitSlop}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Fermer et revenir à l'écran précédent"
        >
          <Text style={styles.errorBtnText} accessible={false}>Fermer</Text>
        </Pressable>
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
    // commandes (Pressable ci-dessous).
    <View style={styles.screen}>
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
          la navigation TalkBack dans le panneau. */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={toggleControls}
        accessible={!controlsVisible}
        accessibilityElementsHidden={controlsVisible}
        importantForAccessibility={controlsVisible ? 'no-hide-descendants' : 'auto'}
        accessibilityRole="button"
        accessibilityLabel={`Vidéo : ${item.Name}. Toucher pour afficher les commandes`}
      />

      {controlsVisible ? (
        <View style={styles.overlay} pointerEvents="box-none">
          <ScrollView style={styles.overlayScroll} contentContainerStyle={styles.content}>
            <View style={styles.topRow}>
              <Pressable
                style={({ pressed }) => [styles.backBtn, pressed && ui.pressed]}
                onPress={() => {
                  tapFeedback();
                  navigation.goBack();
                }}
                android_ripple={ui.ripple}
                hitSlop={ui.hitSlop}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Retour à l'application"
              >
                <Text style={styles.backBtnText} accessible={false}>‹ Retour</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.backBtn, pressed && ui.pressed]}
                onPress={() => {
                  tapFeedback();
                  hideControls();
                }}
                android_ripple={ui.ripple}
                hitSlop={ui.hitSlop}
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

            <PlayerControls
              player={player}
              position={pos}
              duration={duration}
              trickplay={trickplay}
              seekStep={settings.skipForwardSeconds}
              onSeek={seekTo}
              onAdjust={skip}
              isPlaying={isPlaying}
              onTogglePlay={togglePlay}
              skipBackwardSeconds={settings.skipBackwardSeconds}
              skipForwardSeconds={settings.skipForwardSeconds}
              onSkip={skip}
              activeSegment={activeSegment}
              segmentLabel={(activeSegment && SEGMENT_LABELS[activeSegment.Type]) || 'Passer ce segment'}
              onSkipSegment={skipSegment}
              nextEpisode={nextEpisode}
              onNextEpisode={() => advanceTo(nextEpisode)}
              hasChapters={chapters.length > 1}
              onChapterPrev={() => chapterStep(-1)}
              onChapterNext={() => chapterStep(1)}
            />

            <PlayerOptionsPanel
              panel={panel}
              setPanel={setPanel}
              playbackSpeed={settings.playbackSpeed}
              onSetSpeed={setSpeed}
              audioTracks={audioTracks}
              currentAudioId={currentAudioId}
              onPickAudio={pickAudio}
              subtitleTracks={subtitleTracks}
              currentSubId={currentSubId}
              onPickSubtitle={pickSubtitle}
              chapters={chapters}
              onJumpToChapter={jumpToChapter}
              sleepMinutes={sleepMinutes}
              onStartSleep={startSleepTimer}
            />
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Plein écran noir : la vidéo occupe tout l'espace.
  screen: { flex: 1, backgroundColor: '#000' },
  content: { padding: spacing.lg, paddingBottom: spacing.xl },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: spacing.md },
  errorText: { color: colors.danger, fontSize: 16, textAlign: 'center', padding: spacing.xl },
  errorBtn: {
    backgroundColor: colors.accent,
    borderRadius: 22,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    minHeight: 48,
    justifyContent: 'center',
    overflow: 'hidden',
    ...ui.shadow,
  },
  errorBtnText: { color: colors.bg, fontSize: 17, fontWeight: '800' },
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
    backgroundColor: ui.glass,
    borderRadius: 22,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ui.glassBorder,
    overflow: 'hidden',
    ...ui.shadow,
  },
  backBtnText: { color: colors.text, fontSize: 16, fontWeight: '700' },
  title: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: spacing.lg },
  sub: { color: colors.textDim, fontSize: 15, marginTop: 2 },
});
