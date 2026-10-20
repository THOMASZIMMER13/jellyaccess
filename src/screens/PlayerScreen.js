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
import { usePictureInPictureLifecycle } from '../hooks/usePictureInPictureLifecycle';
import { focusElement } from '../hooks/useA11yFocus';
import { shortTime as formatTime, configureBackgroundPlayback, trackName } from '../utils/mediaUtils';
import {
  getLocalProgress,
  saveLocalProgress,
  pickResumeTicks,
  flushPendingProgress,
} from '../utils/localProgress';
import { tapFeedback } from '../utils/haptics';
import { colors, spacing, ui } from '../theme';

// Libellés des segments Media Segments (constants : hors du composant).
// LABELS = texte du bouton ; NAMES = nom du segment, avec l'accord du participe
// pour l'annonce après le saut (« Introduction passée », « Générique passé »).
const SEGMENT_LABELS = {
  Intro: "Passer l'introduction",
  Outro: 'Passer le générique',
  Recap: 'Passer le résumé',
  Preview: "Passer l'aperçu",
};
const SEGMENT_NAMES = {
  Intro: { name: 'Introduction', skipped: 'Introduction passée' },
  Outro: { name: 'Générique', skipped: 'Générique passé' },
  Recap: { name: 'Résumé', skipped: 'Résumé passé' },
  Preview: { name: 'Aperçu', skipped: 'Aperçu passé' },
};
const SEGMENT_FALLBACK = { name: 'Segment', skipped: 'Segment passé' };

// La piste audiodescription peut être choisie deux fois pour le même épisode :
// par le serveur au chargement, puis retrouvée par le téléphone quand le média
// est prêt. On ne l'annonce qu'UNE fois par épisode (`ref` = dernier épisode annoncé).
function announceAudioDescriptionOnce(ref, itemId) {
  if (ref.current === itemId) return;
  ref.current = itemId;
  AccessibilityInfo.announceForAccessibility('Piste audiodescription sélectionnée');
}

// Métadonnées affichées et annoncées sur l'écran verrouillé / la notification.
function buildMetadata(it) {
  return {
    title: it.Name,
    artist:
      it.Type === 'Episode'
        ? `${it.SeriesName || ''}${it.IndexNumber ? ` — épisode ${it.IndexNumber}` : ''}`.trim()
        : 'JellyAccess',
  };
}

// Hors ligne : épisode TÉLÉCHARGÉ qui suit `current` dans la même saison
// (même série, même saison, numéro immédiatement supérieur parmi les fichiers
// présents). Repli quand le serveur ne peut pas donner la liste des épisodes.
function findNextDownloaded(downloads, current) {
  if (!current || current.Type !== 'Episode' || current.IndexNumber == null) return null;
  let best = null;
  for (const d of Object.values(downloads || {})) {
    const it = d?.item;
    if (d?.status !== 'done' || !it || it.Type !== 'Episode' || it.Id === current.Id) continue;
    if (it.SeriesName !== current.SeriesName || it.SeasonName !== current.SeasonName) continue;
    if (it.IndexNumber == null || it.IndexNumber <= current.IndexNumber) continue;
    if (!best || it.IndexNumber < best.IndexNumber) best = it;
  }
  return best;
}

export default function PlayerScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { downloads, localUriFor, isDownloaded, removeDownload, downloadItem } = useDownloads();
  const { settings, update } = useSettings();
  useKeepAwake();

  // Refs « toujours à jour » : lues par les callbacks natifs et les tâches
  // asynchrones, sans relancer les effets à chaque changement de valeur.
  const authRef = useRef(auth);
  authRef.current = auth;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const dlRef = useRef(null);
  dlRef.current = { downloads, isDownloaded, localUriFor, removeDownload, downloadItem };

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
  // lecture écran verrouillé. route.params ne fournit que l'épisode initial.
  const [currentItemId, setCurrentItemId] = useState(route.params.itemId);
  const currentItemIdRef = useRef(currentItemId);
  currentItemIdRef.current = currentItemId;
  const [item, setItem] = useState(null);
  const [source, setSource] = useState(null);
  const [startSeconds, setStartSeconds] = useState(0);
  const startSecondsRef = useRef(0);
  startSecondsRef.current = startSeconds;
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
  const videoLayerRef = useRef(null); // couche plein écran « Vidéo : … »
  const playBtnRef = useRef(null); // bouton Lire / Pause du panneau
  // Le minuteur ne vaut que pour cette lecture : s'il était enregistré dans les
  // réglages, il couperait toutes les lectures suivantes sans prévenir.
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const sleepTimerRef = useRef(null);
  const progressReportRef = useRef(null);
  const playSessionRef = useRef(null);
  // Méthode de lecture réelle déclarée à Jellyfin (DirectPlay / DirectStream / Transcode).
  const playMethodRef = useRef('DirectPlay');
  const announcedSegmentRef = useRef(null);
  const adAnnouncedRef = useRef(null); // épisode dont l'audiodescription a été annoncée
  // Garde : une seule bascule vers le fichier local par épisode.
  const switchedToLocalRef = useRef(false);
  const itemRef = useRef(null);
  itemRef.current = item;
  const nextEpisodeRef = useRef(null);
  nextEpisodeRef.current = nextEpisode;

  // --- Enchaînement des épisodes ---
  // Épisode dont la fin a déjà été traitée : un second signal de fin pour le
  // MÊME épisode est ignoré (Android émet playToEnd plusieurs fois).
  const endedItemIdRef = useRef(null);
  // Vrai entre le passage à l'épisode suivant et le moment où le nouveau média
  // est prêt : aucun signal de fin n'est pris en compte pendant ce temps.
  const advancingRef = useRef(false);
  // Épisode réellement chargé dans le lecteur natif, et dernière source donnée
  // à replaceAsync (évite de recharger une source déjà en place).
  const loadedItemIdRef = useRef(null);
  const loadedSourceRef = useRef(null);
  // Épisode suivant préparé pendant la lecture (source négociée à l'avance).
  const prefetchRef = useRef(null);
  // Épisode déjà chargé nativement par advanceTo : l'effet de chargement le
  // reprend tel quel, sans requête réseau.
  const preloadedRef = useRef(null);
  // Épisode dont l'arrêt a déjà été signalé au serveur par advanceTo.
  const stopReportedRef = useRef(null);
  // Intention de lecture : vraie au chargement d'un média, remise à faux
  // seulement quand l'utilisateur met volontairement en pause.
  const wantsPlayRef = useRef(true);

  // UN SEUL lecteur pour toute la durée de l'écran : source constante (null) →
  // il n'est jamais recréé. Chaque épisode est chargé via replaceAsync, ce qui
  // garde vivante la session de lecture et permet l'enchaînement écran verrouillé.
  const player = useVideoPlayer(null);

  // PiP automatique coupé en quittant le lecteur ; fenêtre PiP fermée (croix)
  // = pause, et pas de relance automatique au prochain « prêt ».
  const pip = usePictureInPictureLifecycle(player, () => {
    wantsPlayRef.current = false;
  });

  const statusEvent = useEvent(player, 'statusChange', { status: player?.status });
  const status = statusEvent.status;
  const nativeErrorMessage = statusEvent?.error?.message;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });
  const { currentTime } = useEvent(player, 'timeUpdate', {
    currentTime: 0,
    currentLiveTimestamp: 0,
    currentOffsetFromLive: 0,
    bufferedPosition: 0,
  });

  // Dernière position connue de l'élément chargé : sert de repli quand le
  // lecteur natif n'est plus interrogeable (écran en cours de fermeture).
  const lastPosRef = useRef({ itemId: null, sec: 0 });
  if (currentTime > 0) lastPosRef.current = { itemId: loadedItemIdRef.current, sec: currentTime };
  const readPositionSec = useCallback(
    (itemId) => {
      try {
        const t = player.currentTime;
        if (typeof t === 'number' && t > 0 && loadedItemIdRef.current === itemId) return t;
      } catch {}
      return lastPosRef.current.itemId === itemId ? lastPosRef.current.sec : 0;
    },
    [player]
  );

  // Applique les réglages au média chargé puis lance la lecture.
  const startPlayback = useCallback(
    (startSec) => {
      // Arrière-plan + contrôles système (commun aux 3 lecteurs).
      configureBackgroundPlayback(player);
      player.playbackRate = settingsRef.current.playbackSpeed;
      player.timeUpdateEventInterval = 1;
      if (startSec > 0) player.currentTime = startSec;
      player.play();
    },
    [player]
  );

  // Prépare la source d'un élément : fichier local si téléchargé, sinon
  // négociation avec le serveur (lecture directe ou remux/transcodage HLS).
  const prepareSource = useCallback(async (it) => {
    const d = dlRef.current;
    const s = settingsRef.current;
    const a = authRef.current;
    const metadata = buildMetadata(it);
    const startSec = (it.UserData?.PlaybackPositionTicks || 0) / api.TICKS_PER_SECOND;
    if (d.isDownloaded(it.Id)) {
      return {
        source: { uri: d.localUriFor(it.Id), metadata },
        playSessionId: null,
        playMethod: 'DirectPlay',
        startSeconds: startSec,
        adIndex: null,
      };
    }
    // Piste audiodescription choisie côté serveur si l'option est active.
    const adIndex = s.preferAudioDescription ? api.findAudioDescriptionIndex(it) : null;
    const pb = await api.resolvePlayback(a.server, a.token, a.userId, it.Id, {
      audioStreamIndex: adIndex,
      maxBitrate: s.maxBitrate,
    });
    return {
      source: { uri: pb.uri, metadata },
      playSessionId: pb.playSessionId,
      playMethod: pb.playMethod || 'DirectPlay',
      startSeconds: startSec,
      adIndex,
    };
  }, []);

  // Chargement de l'épisode courant (initial ET épisodes enchaînés en place).
  useEffect(() => {
    let alive = true;
    const pre =
      preloadedRef.current && preloadedRef.current.itemId === currentItemId
        ? preloadedRef.current
        : null;
    preloadedRef.current = null;
    prefetchRef.current = null;
    announcedSegmentRef.current = null;
    setNextEpisode(null);
    setSegments([]);
    setLoadError(null);

    if (pre) {
      // Déjà chargé et lancé dans le lecteur par advanceTo : on synchronise
      // simplement l'interface, sans aucune requête bloquante.
      playSessionRef.current = pre.playSessionId;
      playMethodRef.current = pre.playMethod || 'DirectPlay';
      setItem(pre.item);
      setChapters(pre.item.Chapters || []);
      setTrickplay(api.makeTrickplay(auth.server, auth.token, pre.item));
      setStartSeconds(pre.startSeconds);
      setSource(pre.source);
      if (pre.adIndex != null) announceAudioDescriptionOnce(adAnnouncedRef, currentItemId);
      // Le média a pu devenir prêt avant ce rendu : fin du changement d'épisode.
      if (player.status === 'readyToPlay') advancingRef.current = false;
    } else {
      setReady(false);
      setItem(null);
      setSource(null);
      setChapters([]);
      setStartSeconds(0);
      playSessionRef.current = null;
      playMethodRef.current = 'DirectPlay';
    }

    (async () => {
      let it = pre ? pre.item : null;
      // Hors ligne = le serveur n'a pas répondu ; on lit le fichier téléchargé
      // avec le résumé enregistré à son téléchargement.
      let offline = false;
      if (!it) {
        const d = dlRef.current;
        if (d.isDownloaded(currentItemId)) {
          // Fichier présent : le serveur n'a que 3 s pour répondre (position la
          // plus récente, chapitres) ; sinon on démarre sans lui.
          try {
            it = await api.getItem(auth.server, auth.token, auth.userId, currentItemId, {
              timeoutMs: 3000,
            });
          } catch {
            offline = true;
            it = d.downloads[currentItemId]?.item || { Id: currentItemId, Name: 'Téléchargement' };
          }
        } else {
          // Pas de fichier local : sans serveur, rien à lire. Une erreur ici
          // remonte au .catch final (message + annonce, jamais de spinner infini).
          it = await api.getItem(auth.server, auth.token, auth.userId, currentItemId);
        }
        if (!alive) return;
        setItem(it);
        setChapters(it.Chapters || []);
        setTrickplay(offline ? null : api.makeTrickplay(auth.server, auth.token, it));
        let prepared;
        try {
          prepared = await prepareSource(it);
        } catch (e) {
          if (!alive) return;
          advancingRef.current = false;
          setLoadError(e.message || 'Lecture impossible.');
          AccessibilityInfo.announceForAccessibility('Erreur : ' + (e.message || 'lecture impossible'));
          return;
        }
        // Reprise : la position la plus récente entre le serveur et le téléphone.
        const local = await getLocalProgress(currentItemId);
        if (!alive) return;
        const resumeTicks = pickResumeTicks(offline ? null : it.UserData, local);
        playSessionRef.current = prepared.playSessionId;
        playMethodRef.current = prepared.playMethod;
        setStartSeconds(resumeTicks / api.TICKS_PER_SECOND);
        setSource(prepared.source);
        if (offline) {
          AccessibilityInfo.announceForAccessibility('Lecture hors ligne');
        } else {
          // Le serveur répond : on lui renvoie les positions prises hors ligne.
          flushPendingProgress(authRef.current);
          if (prepared.adIndex != null) announceAudioDescriptionOnce(adAnnouncedRef, currentItemId);
        }
      }
      if (!offline) {
        // Marqueurs intro / générique (si le serveur les fournit).
        api.getMediaSegments(auth.server, auth.token, currentItemId).then((segs) => {
          if (alive) setSegments(segs);
        });
      }
      // Épisode suivant pour l'enchaînement automatique : liste du serveur si
      // possible, sinon l'épisode téléchargé suivant de la même saison.
      if (it.Type === 'Episode') {
        let next = null;
        if (!offline && it.SeriesId && it.SeasonId) {
          try {
            const eps = await api.getEpisodes(auth.server, auth.token, auth.userId, it.SeriesId, it.SeasonId);
            const idx = eps.findIndex((e) => e.Id === it.Id);
            next = idx >= 0 && idx < eps.length - 1 ? eps[idx + 1] : null;
          } catch {
            next = findNextDownloaded(dlRef.current.downloads, it);
          }
        } else {
          next = findNextDownloaded(dlRef.current.downloads, it);
        }
        if (alive && next) setNextEpisode(next);
      }
    })().catch((e) => {
      // Échec du chargement (élément non téléchargé et serveur injoignable…) :
      // on le dit, on ne laisse plus « Préparation de la lecture » tourner à vide.
      if (!alive) return;
      advancingRef.current = false;
      const msg = e?.message || 'élément introuvable';
      setLoadError(`Impossible de charger cet épisode : ${msg}`);
      AccessibilityInfo.announceForAccessibility(`Erreur de chargement : ${msg}`);
    });
    return () => {
      alive = false;
    };
  }, [currentItemId, auth, player, prepareSource]);

  // Charge la source dans le lecteur UNIQUE via replaceAsync puis démarre.
  // Ignoré si cette source y est déjà (épisode enchaîné nativement par advanceTo).
  useEffect(() => {
    if (!player || !source) return;
    if (loadedSourceRef.current === source) return;
    loadedSourceRef.current = source;
    loadedItemIdRef.current = currentItemIdRef.current;
    let cancelled = false;
    wantsPlayRef.current = true;
    (async () => {
      try {
        await player.replaceAsync(source);
        if (cancelled) return;
        startPlayback(startSecondsRef.current);
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [player, source, startPlayback]);

  // Média prêt : fin d'un éventuel changement d'épisode, sélection de la piste
  // audiodescription si l'option est active, et liste des pistes disponibles.
  useEffect(() => {
    if (status !== 'readyToPlay' || !player) return;
    if (loadedItemIdRef.current === currentItemIdRef.current) advancingRef.current = false;
    setReady(true);
    // Filet de sécurité : le player.play() du chargement peut être émis juste
    // avant que la source soit prête, puis perdu. On (re)lance ici, sauf si
    // l'utilisateur a mis en pause.
    if (wantsPlayRef.current) {
      try {
        player.play();
      } catch {}
    }
    try {
      const aTracks = player.availableAudioTracks || [];
      const sTracks = player.availableSubtitleTracks || [];
      setAudioTracks(aTracks);
      setSubtitleTracks(sTracks);
      setCurrentAudioId(player.audioTrack?.id ?? null);
      setCurrentSubId(player.subtitleTrack?.id ?? null);
      if (settingsRef.current.preferAudioDescription) {
        const ad = aTracks.find((t) =>
          /audiodescription|audio.?description|description|ad\b|malvoyant/i.test(
            `${t.label || ''} ${t.language || ''}`
          )
        );
        if (ad) {
          player.audioTrack = ad;
          setCurrentAudioId(ad.id);
          announceAudioDescriptionOnce(adAnnouncedRef, currentItemIdRef.current);
        }
      }
    } catch {}
  }, [status, player]);

  // Prépare l'épisode suivant PENDANT la lecture : à la fin, il suffit de le
  // charger dans le lecteur, sans attendre le réseau (indispensable écran
  // verrouillé, où le lecteur est à l'arrêt entre deux épisodes).
  useEffect(() => {
    if (!nextEpisode) return;
    let alive = true;
    const a = authRef.current;
    (async () => {
      try {
        const it = await api.getItem(a.server, a.token, a.userId, nextEpisode.Id);
        const prepared = await prepareSource(it);
        // Même règle de reprise que le chargement normal (serveur ou téléphone).
        const local = await getLocalProgress(it.Id);
        prepared.startSeconds = pickResumeTicks(it.UserData, local) / api.TICKS_PER_SECOND;
        if (alive) prefetchRef.current = { itemId: it.Id, item: it, ...prepared };
      } catch {}
    })();
    return () => {
      alive = false;
    };
  }, [nextEpisode, prepareSource]);

  // Remise à zéro de la garde de bascule à chaque nouvel épisode (déclarée
  // AVANT l'effet de bascule pour s'exécuter en premier).
  useEffect(() => {
    switchedToLocalRef.current = false;
  }, [currentItemId]);

  // Bascule automatique vers le FICHIER LOCAL si le téléchargement se termine
  // pendant qu'on regarde en streaming : on reprend à la même seconde, sur le
  // même lecteur (replaceAsync), sans quitter l'écran.
  useEffect(() => {
    if (!player || !ready || !item || switchedToLocalRef.current) return;
    // Seulement quand le lecteur joue bien l'épisode affiché.
    if (advancingRef.current || item.Id !== currentItemId) return;
    if (loadedItemIdRef.current !== currentItemId) return;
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
        playMethodRef.current = 'DirectPlay'; // fichier local lu tel quel
        player.playbackRate = settingsRef.current.playbackSpeed;
        if (pos > 0) player.currentTime = pos;
        player.play();
        AccessibilityInfo.announceForAccessibility('Lecture depuis le fichier téléchargé');
      } catch {}
    })();
  }, [ready, player, item, currentItemId, source, isDownloaded, localUriFor]);

  // Erreur de lecture native (format refusé, réseau…) : on l'affiche et on
  // l'annonce au lieu de laisser un écran de commandes figé et muet à 0:00.
  useEffect(() => {
    if (status !== 'error') return;
    advancingRef.current = false;
    const msg = nativeErrorMessage || 'format non pris en charge par ce téléphone';
    setLoadError('Lecture impossible : ' + msg);
    AccessibilityInfo.announceForAccessibility('Erreur de lecture : ' + msg);
  }, [status, nativeErrorMessage]);

  // Filet anti-blocage : si rien n'est prêt après un long moment (le serveur
  // prépare peut-être un transcodage), on prévient l'utilisateur.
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
      AccessibilityInfo.announceForAccessibility(
        `Piste audio : ${trackName(track, audioTracks.indexOf(track))}`
      );
    } catch {}
  }

  function pickSubtitle(track) {
    try {
      player.subtitleTrack = track; // null = désactiver
      setCurrentSubId(track?.id ?? null);
      setPanel(null);
      AccessibilityInfo.announceForAccessibility(
        track
          ? `Sous-titres : ${trackName(track, subtitleTracks.indexOf(track))}`
          : 'Sous-titres désactivés'
      );
    } catch {}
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
    const a = authRef.current;
    const itemId = item.Id;
    const session = playSessionRef.current;
    api.reportStart(a.server, a.token, itemId, session, playMethodRef.current);
    progressReportRef.current = setInterval(() => {
      // Le lecteur joue déjà un autre épisode : ne pas mélanger les positions.
      if (loadedItemIdRef.current !== itemId) return;
      const ticks = Math.floor(readPositionSec(itemId) * api.TICKS_PER_SECOND);
      if (ticks <= 0) return;
      let paused = false;
      try {
        paused = !player.playing;
      } catch {}
      api
        .reportProgress(a.server, a.token, itemId, ticks, paused, session, playMethodRef.current)
        // Toujours une copie locale ; « à envoyer » si le serveur ne l'a pas reçue.
        .then((ok) => saveLocalProgress(itemId, ticks, { pending: !ok, auth: a }));
    }, 15000);
    return () => {
      clearInterval(progressReportRef.current);
      // Déjà signalé par advanceTo avec la bonne position (avant le changement de média).
      if (stopReportedRef.current === itemId) return;
      const ticks = Math.floor(readPositionSec(itemId) * api.TICKS_PER_SECOND);
      api.reportStopped(a.server, a.token, itemId, ticks, session).then((ok) => {
        if (ticks > 0) saveLocalProgress(itemId, ticks, { pending: !ok, auth: a });
      });
    };
  }, [ready, item, player, readPositionSec]);

  // Timer de sommeil.
  useEffect(() => {
    if (sleepMinutes > 0 && ready) {
      sleepTimerRef.current = setTimeout(() => {
        try {
          player.pause();
        } catch {}
        AccessibilityInfo.announceForAccessibility('Minuteur de sommeil : lecture en pause');
      }, sleepMinutes * 60000);
      return () => clearTimeout(sleepTimerRef.current);
    }
  }, [sleepMinutes, ready, player]);

  // Pré-téléchargement de l'épisode suivant, uniquement en Wi-Fi pour ne pas
  // consommer de données mobiles.
  useEffect(() => {
    if (!settings.autoDownloadNext || !nextEpisode) return;
    const d = dlRef.current;
    if (d.isDownloaded(nextEpisode.Id)) return;
    let alive = true;
    Network.getNetworkStateAsync()
      .then((state) => {
        if (alive && state.type === Network.NetworkStateType.WIFI) {
          d.downloadItem(nextEpisode).catch(() => {});
          AccessibilityInfo.announceForAccessibility('Téléchargement du prochain épisode lancé');
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [nextEpisode, settings.autoDownloadNext]);

  // Passe à l'épisode suivant EN PLACE (même lecteur, pas de navigation).
  // Si l'épisode a été préparé à l'avance, il est chargé et lancé directement
  // côté natif, sans attendre le réseau ni un rendu React : c'est ce qui permet
  // l'enchaînement écran verrouillé. Sinon, chargement classique.
  const advanceTo = useCallback(
    async (nextEp) => {
      if (!nextEp || advancingRef.current) return;
      advancingRef.current = true;
      // L'épisode quitté est clos : un signal de fin tardif ne doit plus le relancer.
      endedItemIdRef.current = currentItemIdRef.current;
      clearInterval(progressReportRef.current);
      const leaving = itemRef.current;
      if (leaving) {
        // Arrêt signalé MAINTENANT, tant que le lecteur contient encore cet épisode.
        const a = authRef.current;
        const leavingId = leaving.Id;
        const ticks = Math.floor(readPositionSec(leavingId) * api.TICKS_PER_SECOND);
        api.reportStopped(a.server, a.token, leavingId, ticks, playSessionRef.current).then((ok) => {
          if (ticks > 0) saveLocalProgress(leavingId, ticks, { pending: !ok, auth: a });
        });
        stopReportedRef.current = leavingId;
      }

      let pre =
        prefetchRef.current && prefetchRef.current.itemId === nextEp.Id ? prefetchRef.current : null;
      if (pre) {
        // Téléchargé entre-temps : on préfère le fichier local.
        const d = dlRef.current;
        if (d.isDownloaded(nextEp.Id)) {
          const localUri = d.localUriFor(nextEp.Id);
          if (localUri && pre.source.uri !== localUri) {
            pre = {
              ...pre,
              source: { uri: localUri, metadata: pre.source.metadata },
              playSessionId: null,
              playMethod: 'DirectPlay',
            };
          }
        }
        try {
          wantsPlayRef.current = true;
          loadedSourceRef.current = pre.source;
          loadedItemIdRef.current = nextEp.Id;
          await player.replaceAsync(pre.source);
          startPlayback(pre.startSeconds);
          preloadedRef.current = pre;
        } catch {
          // Échec : l'effet de chargement reprendra la voie classique.
          loadedSourceRef.current = null;
          preloadedRef.current = null;
        }
      }
      setCurrentItemId(nextEp.Id);
    },
    [player, startPlayback, readPositionSec]
  );

  // Fin d'un épisode : suppression auto éventuelle puis enchaînement. Traitée
  // UNE seule fois par épisode, et seulement si le lecteur joue bien l'épisode
  // courant (pas pendant un changement d'épisode).
  const handleEnd = useCallback(() => {
    const curId = currentItemIdRef.current;
    if (advancingRef.current) return;
    if (loadedItemIdRef.current !== curId) return;
    if (endedItemIdRef.current === curId) return;
    endedItemIdRef.current = curId;
    // Terminé : « vu » noté sur le téléphone, transmis au serveur dès qu'il
    // répond (indispensable hors ligne ; sans effet nuisible en ligne).
    saveLocalProgress(curId, 0, { played: true, pending: true, auth: authRef.current });
    const s = settingsRef.current;
    const d = dlRef.current;
    if (s.autoDeleteWatched && d.isDownloaded(curId)) {
      d.removeDownload(curId);
      AccessibilityInfo.announceForAccessibility('Téléchargement supprimé automatiquement');
    }
    if (s.autoPlayNext && nextEpisodeRef.current) {
      AccessibilityInfo.announceForAccessibility('Épisode suivant');
      advanceTo(nextEpisodeRef.current);
    }
  }, [advanceTo]);

  // Événement natif de fin : fiable même écran verrouillé.
  useEffect(() => {
    if (!player) return;
    const sub = player.addListener('playToEnd', handleEnd);
    return () => sub.remove();
  }, [player, handleEnd]);

  // Filet complémentaire au premier plan : déclenche juste avant la toute fin.
  // Lit la position et la durée RÉELLES du lecteur (pas un état React qui
  // pourrait encore porter la position de l'épisode précédent).
  useEffect(() => {
    if (!ready || !player || status !== 'readyToPlay') return;
    const dur = player.duration || 0;
    const t = player.currentTime || 0;
    if (dur <= 0 || t <= 0) return;
    // Durée encore partielle (flux HLS en cours de préparation par le serveur) :
    // la « fin » apparente n'est pas la fin de l'épisode.
    const runtime = (itemRef.current?.RunTimeTicks || 0) / api.TICKS_PER_SECOND;
    if (runtime > 0 && dur < runtime - 5) return;
    const remaining = dur - t;
    if (remaining >= 0 && remaining < 1.5) handleEnd();
  }, [currentTime, ready, player, status, handleEnd]);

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

  // Plus d'annonce « Commandes affichées / masquées » : c'est le déplacement du
  // focus (effet plus bas) qui signale le changement, en lisant l'élément atteint.
  function toggleControls() {
    setControlsVisible((v) => !v);
  }

  function hideControls() {
    setControlsVisible(false);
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
    } catch {}
  }

  // Segment (intro / générique) en cours à la position actuelle.
  const activeSegment = segments.find((s) => {
    const start = (s.StartTicks || 0) / api.TICKS_PER_SECOND;
    const end = (s.EndTicks || 0) / api.TICKS_PER_SECOND;
    return currentTime >= start && currentTime < end - 0.5;
  });

  function skipSegment() {
    if (!activeSegment) return;
    const end = (activeSegment.EndTicks || 0) / api.TICKS_PER_SECOND;
    seekTo(end);
    AccessibilityInfo.announceForAccessibility(
      (SEGMENT_NAMES[activeSegment.Type] || SEGMENT_FALLBACK).skipped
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
      const seg = SEGMENT_NAMES[activeSegment.Type] || SEGMENT_FALLBACK;
      const label = SEGMENT_LABELS[activeSegment.Type] || 'Passer ce segment';
      AccessibilityInfo.announceForAccessibility(`${seg.name} en cours, bouton ${label} disponible`);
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

  // Pendant un chargement, le VideoView reste MONTÉ (le lecteur garde sa
  // surface) : l'indicateur de chargement s'affiche par-dessus.
  const loading = !source || !item;

  // Focus TalkBack du lecteur :
  //  - fin du chargement, ou commandes masquées → couche vidéo (« Vidéo : titre ») ;
  //  - commandes affichées → bouton Lire / Pause.
  // Deux tentatives : la couche vidéo ne redevient accessible qu'après le
  // rendu qui retire le panneau, et TalkBack applique le focus en différé.
  // (Hook placé AVANT le retour anticipé de l'écran d'erreur.)
  useEffect(() => {
    if (loading || loadError) return undefined;
    const target = () => (controlsVisible ? playBtnRef.current : videoLayerRef.current);
    const t1 = setTimeout(() => focusElement(target()), 150);
    const t2 = setTimeout(() => focusElement(target()), 500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [loading, loadError, controlsVisible]);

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
        startsPictureInPictureAutomatically={pip.autoEnter}
        onPictureInPictureStop={pip.onPictureInPictureStop}
        nativeControls={false}
        accessible={false}
      />

      {loading ? (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={styles.loadingText} accessibilityLiveRegion="polite">
            Préparation de la lecture…
          </Text>
        </View>
      ) : (
        <>
          {/* Couche de toucher plein écran : affiche / masque les commandes. Retirée
              du lecteur d'écran quand les commandes sont visibles, pour ne pas gêner
              la navigation TalkBack dans le panneau. */}
          <Pressable
            ref={videoLayerRef}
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
                  playRef={playBtnRef}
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
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Plein écran noir : la vidéo occupe tout l'espace.
  screen: { flex: 1, backgroundColor: '#000' },
  content: { padding: spacing.lg, paddingBottom: spacing.xl },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  // Indicateur de chargement posé PAR-DESSUS la vidéo (qui reste montée).
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.bg,
  },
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
