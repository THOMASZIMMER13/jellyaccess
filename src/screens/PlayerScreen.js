import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
  BackHandler,
  ScrollView,
} from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { useFocusEffect } from '@react-navigation/native';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as Network from 'expo-network';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import { useSettings } from '../context/SettingsContext';
import { unhideSeriesFromNextUp } from '../utils/hiddenNextUp';
import * as api from '../api/jellyfin';
import PlayerControls from '../components/player/PlayerControls';
import { PlayerOptionsBar, PlayerOptionsMenu } from '../components/player/PlayerOptionsPanel';
import {
  announceAudioDescriptionOnce,
  embeddedStreams,
  matchPlayerTrack,
  buildMetadata,
  traceNext,
  findNextDownloaded,
  findNextServerEpisode,
  findPreviousDownloaded,
  findPreviousServerEpisode,
  episodeContext,
} from '../components/player/playerUtils';
import { usePictureInPictureLifecycle } from '../hooks/usePictureInPictureLifecycle';
import { useMediaSegments } from '../hooks/useMediaSegments';
import { usePlaybackProgress } from '../hooks/usePlaybackProgress';
import { useSleepTimer } from '../hooks/useSleepTimer';
import { useStillWatching } from '../hooks/useStillWatching';
import { focusElement } from '../hooks/useA11yFocus';
import {
  shortTime as formatTime,
  configureBackgroundPlayback,
  trackName,
} from '../utils/mediaUtils';
import {
  getLocalProgress,
  saveLocalProgress,
  verifyServerProgress,
  pickResumeTicks,
  flushPendingProgress,
} from '../utils/localProgress';
import { applyRemembered, rememberTrack, rememberedTracks } from '../utils/seriesTracks';
import { tapFeedback } from '../utils/haptics';
import { onNetworkChange } from '../utils/connectivity';
import { announce } from '../utils/announce';
import { describeStart } from '../utils/episodeIntro';
import { requestSmartDownloadsRun } from '../utils/smartDownloads';
import { colors, spacing, ui } from '../theme';

const NO_CHOICE = { itemId: null, audio: null, subtitle: null, defaultAudio: null, defaultSubtitle: null };

// Le serveur répond-il ? (adresse de secours comprise, 3 s au plus.)
async function serverReachable(a) {
  if (!a) return false;
  try {
    const base = await api.probeServer(a.server);
    await api.fetchPublicInfo(base, 3000);
    return true;
  } catch {
    return false;
  }
}

export default function PlayerScreen({ route, navigation }) {
  const { auth } = useAuth();
  const { downloads, localUriFor, isDownloaded, removeDownload, downloadItem } = useDownloads();
  const { settings, update } = useSettings();
  // Pas de useKeepAwake : expo-video garde l'écran allumé PENDANT la lecture
  // (keepScreenOnWhilePlaying, vrai par défaut) ; en pause, l'écran peut s'éteindre.

  // Refs « toujours à jour » : lues par les callbacks natifs et les tâches
  // asynchrones, sans relancer les effets à chaque changement de valeur.
  const authRef = useRef(auth);
  authRef.current = auth;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const dlRef = useRef(null);
  dlRef.current = { downloads, isDownloaded, localUriFor, removeDownload, downloadItem };

  // Lecture immersive : paysage forcé LE TEMPS DE LA LECTURE uniquement, et
  // masquage de la barre d'onglets. En quittant, retour au PORTRAIT (le reste
  // de l'app est en portrait ; relâcher l'orientation la laissait parfois en
  // paysage). Aucun réglage système n'est touché.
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
  const [previousEpisode, setPreviousEpisode] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [segments, setSegments] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [trickplay, setTrickplay] = useState(null);
  const [audioTracks, setAudioTracks] = useState([]);
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [currentAudioId, setCurrentAudioId] = useState(null);
  const [currentSubId, setCurrentSubId] = useState(null);
  const [panel, setPanel] = useState(null); // menu ouvert : 'speed' | 'audio' | 'subs' | 'chapters' | 'sleep'
  const optionRefs = useRef({}); // boutons de la rangée du bas, par menu
  const menuTitleRef = useRef(null);
  // Lecture immersive : la vidéo occupe tout l'écran et les commandes sont
  // masquées ; un toucher sur l'écran les affiche (puis les masque).
  const [controlsVisible, setControlsVisible] = useState(false);
  const videoLayerRef = useRef(null); // couche plein écran « Vidéo : … »
  const playBtnRef = useRef(null); // bouton Lire / Pause du panneau
  const progressReportRef = useRef(null);
  const playSessionRef = useRef(null);
  // Méthode de lecture réelle déclarée à Jellyfin (DirectPlay / DirectStream / Transcode).
  const playMethodRef = useRef('DirectPlay');
  // Source serveur lue (MediaSourceId), déclarée dans les rapports ; null en local.
  const mediaSourceIdRef = useRef(null);
  const adAnnouncedRef = useRef(null); // épisode dont l'audiodescription a été annoncée
  // Garde : une seule tentative de bascule vers le fichier local par épisode.
  const switchedToLocalRef = useRef(false);
  // Dernière version de `renegotiate`, pour les effets déclarés avant lui.
  const renegotiateRef = useRef(null);
  // Vrai après une bascule réussie vers le fichier local (même épisode).
  const playingLocalRef = useRef(false);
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
  const advancingSinceRef = useRef(0); // début du changement d'épisode en cours
  // Épisode terminé alors que le suivant n'était pas encore connu : { itemId, at }.
  const endWithoutNextRef = useRef(null);
  // Serveur injoignable constaté pendant cette lecture : les épisodes
  // téléchargés sont alors préparés et enchaînés SANS appel réseau (sinon
  // chaque appel attend jusqu'à 20 s, et l'enchaînement écran verrouillé
  // échoue). Remis à faux dès que le serveur répond.
  const offlineRef = useRef(false);
  // Connexion perdue pendant une lecture depuis le serveur : { itemId, pos,
  // resume } tant qu'on attend le retour du réseau (voir plus bas).
  const networkWaitRef = useRef(null);
  const [networkWait, setNetworkWait] = useState(0);
  // Serveur joignable après une erreur : relance du repli habituel.
  const [netErrorChecked, setNetErrorChecked] = useState(0);
  const netCheckedKeyRef = useRef(null); // erreur déjà vérifiée (pas de boucle)
  // Même état, pour l'effet qui guette le retour du serveur (voir plus bas).
  const [serverOffline, setServerOffline] = useState(false);
  const markOffline = useCallback((v) => {
    offlineRef.current = v;
    setServerOffline(v);
  }, []);
  // Épisode déjà chargé nativement par advanceTo : l'effet de chargement le
  // reprend tel quel, sans requête réseau.
  const preloadedRef = useRef(null);
  // Épisode dont l'arrêt a déjà été signalé au serveur par advanceTo.
  const stopReportedRef = useRef(null);
  // Épisode vu à effacer (« Supprimer après visionnage »), en attente.
  const pendingDeleteRef = useRef(null);
  // Intention de lecture : vraie au chargement d'un média ; fausse dès que la
  // lecture est mise en pause, que ce soit dans l'app, par la notification, le
  // casque Bluetooth ou le minuteur de sommeil.
  const wantsPlayRef = useRef(true);
  // Relance automatique au « prêt » : UNE seule fois par source chargée. Une
  // remise en mémoire tampon (re-buffering) ne relance donc jamais une pause.
  const autoPlayPendingRef = useRef(false);
  // Repli après une erreur du lecteur natif : palier déjà tenté pour l'épisode
  // (1 = audio converti, 2 = vidéo ré-encodée).
  const fallbackRef = useRef({ itemId: null, stage: 0, busy: false });
  // Session de lecture déclarée au serveur : changer `sessionTag` termine
  // l'ancienne (Stopped) puis ouvre la nouvelle (Start), dans cet ordre.
  const [sessionTag, setSessionTag] = useState(0);
  const stopPromiseRef = useRef(null); // dernier « Stopped » envoyé, attendu avant « Start »
  // Pistes demandées pour l'épisode (Index des flux serveur) : audio, sous-titres
  // (-1 = aucun), et pistes par défaut annoncées par le serveur.
  const [streamChoice, setStreamChoice] = useState(NO_CHOICE);
  const streamChoiceRef = useRef(NO_CHOICE);
  const applyChoice = useCallback((c) => {
    streamChoiceRef.current = c;
    setStreamChoice(c);
  }, []);
  // Source pour laquelle le choix a déjà été appliqué aux pistes du lecteur :
  // un re-buffering (nouveau « prêt ») ne réimpose pas le choix.
  const choiceAppliedRef = useRef(null);
  // Change quand une piste est choisie à la main : l'épisode suivant, déjà
  // préparé avec l'ancien choix, est préparé de nouveau.
  const [tracksVersion, setTracksVersion] = useState(0);
  // « Tu regardes toujours ? » : épisodes enchaînés sans aucun geste.
  const still = useStillWatching();
  // Intention de lecture à conserver au prochain chargement (changement de
  // piste pendant une pause) ; null = lecture.
  const nextWantsPlayRef = useRef(null);

  // UN SEUL lecteur pour toute la durée de l'écran : source constante (null) →
  // il n'est jamais recréé. Chaque épisode est chargé via replaceAsync, ce qui
  // garde vivante la session de lecture et permet l'enchaînement écran verrouillé.
  const player = useVideoPlayer(null);

  // Réserve du lecteur : jusqu'à 3 minutes d'avance (150 Mo au plus) quand on
  // lit depuis le serveur, pour qu'une coupure courte du réseau (tunnel,
  // Wi-Fi qui décroche) passe sans interruption.
  useEffect(() => {
    if (!player) return;
    try {
      player.bufferOptions = {
        preferredForwardBufferDuration: 180,
        maxBufferBytes: 150 * 1024 * 1024,
        prioritizeTimeOverSizeThreshold: true,
        minBufferForPlayback: 2,
      };
    } catch (e) {
      console.warn('[lecteur] réserve non réglée', e?.message);
    }
  }, [player]);

  // PiP automatique coupé en quittant le lecteur ; fenêtre PiP fermée (croix)
  // = pause, et pas de relance automatique au prochain « prêt ».
  const pip = usePictureInPictureLifecycle(player, () => {
    wantsPlayRef.current = false;
  });

  const statusEvent = useEvent(player, 'statusChange', { status: player?.status });
  const status = statusEvent.status;
  const nativeErrorMessage = statusEvent?.error?.message;
  const statusRef = useRef(status);
  statusRef.current = status;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player?.playing });

  // Pause ou reprise venues de L'EXTÉRIEUR de l'app (notification, casque
  // Bluetooth) : l'intention de lecture suit. Une lecture qui s'arrête pendant
  // un chargement ou un re-buffering (statut ≠ « prêt ») n'est PAS une pause.
  useEffect(() => {
    if (isPlaying) {
      wantsPlayRef.current = true;
      return;
    }
    // Arrêt à la TOUTE FIN d'un épisode : ce n'est pas une pause voulue.
    // Android signale l'arrêt AVANT la fin de l'épisode ; le prendre pour une
    // pause empêchait l'épisode suivant de démarrer (surtout écran verrouillé).
    let atEnd = false;
    try {
      const pl = player;
      const d = (pl && pl.duration) || 0;
      atEnd = d > 0 && d - ((pl && pl.currentTime) || 0) < 2;
    } catch {}
    if (statusRef.current === 'readyToPlay' && !advancingRef.current && !atEnd) {
      wantsPlayRef.current = false;
      still.touch(); // une pause est un geste
    }
  }, [isPlaying, player, still]);
  // Dernière position connue de l'élément chargé : sert de repli quand le
  // lecteur natif n'est plus interrogeable (écran en cours de fermeture).
  const lastPosRef = useRef({ itemId: null, sec: 0 });

  // Temps de lecture (1 fois par seconde) écouté SANS état React : l'écran
  // entier ne se re-rend plus à chaque seconde. Seule la barre de progression
  // (TimedSeekBar) s'abonne au temps. Ici, à chaque tick :
  //  - dernière position connue ;
  //  - segment en cours (intro / générique) : état modifié seulement à
  //    l'entrée ou à la sortie d'un segment ;
  //  - filet de fin d'épisode (voir onTimeTickRef plus bas).
  const { activeSegment, segmentLabel, updateSegmentAt, skipSegment, announcedSegmentRef } =
    useMediaSegments(player, segments);
  const onTimeTickRef = useRef(null); // filet de fin, défini après handleEnd
  useEffect(() => {
    if (!player) return undefined;
    const sub = player.addListener('timeUpdate', ({ currentTime: t }) => {
      // Pas pendant un changement d'épisode : ce temps peut être celui de la fin
      // de l'épisode quitté, à ne pas attribuer au suivant.
      if (t > 0 && !advancingRef.current) {
        lastPosRef.current = { itemId: loadedItemIdRef.current, sec: t };
        still.tick(loadedItemIdRef.current, t, settingsRef.current.playbackSpeed);
      }
      updateSegmentAt(t);
      onTimeTickRef.current?.(t);
    });
    return () => sub.remove();
  }, [player, updateSegmentAt, still]);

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

  // Applique les réglages au média chargé puis lance la lecture (sauf `play`
  // faux : changement de piste pendant une pause).
  const startPlayback = useCallback(
    (startSec, play = true) => {
      // Arrière-plan + contrôles système (commun aux 3 lecteurs).
      configureBackgroundPlayback(player);
      player.playbackRate = settingsRef.current.playbackSpeed;
      player.timeUpdateEventInterval = 1;
      if (startSec > 0) player.currentTime = startSec;
      if (play) player.play();
    },
    [player]
  );

  // Mode audio seul (réglage « Son seul, sans image ») : 'always', ou 'mobile'
  // = hors Wi-Fi seulement. Le serveur n'envoie alors que la piste audio.
  const audioOnlyRef = useRef(false); // vrai si la source en cours est « son seul »
  const wantsAudioOnly = useCallback(async () => {
    const mode = settingsRef.current.audioOnlyMode || 'off';
    if (mode === 'always') return true;
    if (mode !== 'mobile') return false;
    const net = await Network.getNetworkStateAsync().catch(() => null);
    return !!net && net.type !== Network.NetworkStateType.WIFI;
  }, []);

  // Prépare la source d'un élément : fichier local si téléchargé, sinon
  // négociation avec le serveur (lecture directe ou remux/transcodage HLS,
  // ou son seul).
  const prepareSource = useCallback(async (it) => {
    const d = dlRef.current;
    const s = settingsRef.current;
    const a = authRef.current;
    const metadata = buildMetadata(it);
    const startSec = (it.UserData?.PlaybackPositionTicks || 0) / api.TICKS_PER_SECOND;
    const adStream = api.findAudioDescriptionStream(it.MediaStreams);
    // Pistes choisies à la main pour cette série : prioritaires.
    const remembered = await rememberedTracks(a, it.SeriesId);
    if (d.isDownloaded(it.Id)) {
      // Fichier local : pas d'appel réseau bloquant (hors ligne possible). Seule
      // l'audiodescription est retenue ; elle sera appliquée aux pistes du
      // lecteur si le fichier contient bien les mêmes pistes que le serveur.
      const choice = applyRemembered(
        it.MediaStreams,
        api.pickStreams(it.MediaStreams, null, { preferAudioDescription: s.preferAudioDescription }),
        remembered
      );
      return {
        source: { uri: d.localUriFor(it.Id), metadata },
        playSessionId: null,
        playMethod: 'DirectPlay',
        mediaSourceId: null,
        startSeconds: startSec,
        adIndex: null,
        choice: { ...NO_CHOICE, itemId: it.Id, audio: choice.audio, subtitle: choice.subtitle },
      };
    }
    // Pistes choisies d'après les flux de l'élément, les langues préférées du
    // compte Jellyfin et le réglage d'audiodescription.
    const config = await api.getUserConfiguration(a.server, a.token);
    const choice = applyRemembered(
      it.MediaStreams,
      api.pickStreams(it.MediaStreams, config, { preferAudioDescription: s.preferAudioDescription }),
      remembered
    );
    if (await wantsAudioOnly()) {
      // Son seul : piste choisie (audiodescription comprise), sans vidéo.
      const pa = await api.resolveAudioOnlyPlayback(a.server, a.token, a.userId, it.Id, {
        audioStreamIndex: choice.audio,
      });
      console.log('[lecteur] son seul', it.Id, 'piste', choice.audio);
      return {
        source: { uri: pa.uri, headers: pa.headers, metadata },
        playSessionId: pa.playSessionId,
        playMethod: pa.playMethod,
        mediaSourceId: pa.mediaSource?.Id || null,
        startSeconds: startSec,
        adIndex: adStream && choice.audio === adStream.Index ? adStream.Index : null,
        audioOnly: true,
        choice: {
          itemId: it.Id,
          audio: choice.audio,
          subtitle: -1,
          defaultAudio: pa.mediaSource?.DefaultAudioStreamIndex ?? null,
          defaultSubtitle: null,
        },
      };
    }
    const pb = await api.resolvePlayback(a.server, a.token, a.userId, it.Id, {
      audioStreamIndex: choice.audio,
      subtitleStreamIndex: choice.subtitle,
      maxBitrate: s.maxBitrate,
      dolby: s.localAudioDecoding !== false,
    });
    return {
      // `headers` : jeton en en-tête (lecture directe ET flux HLS).
      source: { uri: pb.uri, headers: pb.headers, metadata },
      playSessionId: pb.playSessionId,
      playMethod: pb.playMethod || 'DirectPlay',
      mediaSourceId: pb.mediaSource?.Id || null,
      startSeconds: startSec,
      // Annoncée tout de suite seulement pour un flux du serveur (la piste y est
      // imposée) ; en lecture directe, l'annonce suit l'application réelle de la
      // piste au lecteur (effet « prêt »).
      adIndex:
        adStream && choice.audio === adStream.Index && pb.playMethod !== 'DirectPlay'
          ? adStream.Index
          : null,
      choice: {
        itemId: it.Id,
        audio: choice.audio,
        subtitle: choice.subtitle,
        defaultAudio: pb.mediaSource?.DefaultAudioStreamIndex ?? null,
        defaultSubtitle: pb.mediaSource?.DefaultSubtitleStreamIndex ?? null,
      },
    };
  }, [wantsAudioOnly]);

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
    setPreviousEpisode(null);
    setSegments([]);
    setLoadError(null);

    if (pre) {
      // Déjà chargé et lancé dans le lecteur par advanceTo : on synchronise
      // simplement l'interface, sans aucune requête bloquante.
      playSessionRef.current = pre.playSessionId;
      playMethodRef.current = pre.playMethod || 'DirectPlay';
      audioOnlyRef.current = !!pre.audioOnly;
      mediaSourceIdRef.current = pre.mediaSourceId || null;
      setItem(pre.item);
      setChapters(pre.item.Chapters || []);
      setTrickplay(api.makeTrickplay(auth.server, auth.token, pre.item));
      setStartSeconds(pre.startSeconds);
      applyChoice(pre.choice || { ...NO_CHOICE, itemId: currentItemId });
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
      applyChoice(NO_CHOICE);
      playSessionRef.current = null;
      playMethodRef.current = 'DirectPlay';
      audioOnlyRef.current = false;
      mediaSourceIdRef.current = null;
    }

    (async () => {
      let it = pre ? pre.item : null;
      // Hors ligne = le serveur n'a pas répondu ; on lit le fichier téléchargé
      // avec le résumé enregistré à son téléchargement. Un épisode préparé hors
      // ligne garde cet état (pas de recherche sur le serveur ensuite).
      let offline = !!pre?.offline;
      if (pre) markOffline(offline);
      if (!it) {
        const d = dlRef.current;
        if (d.isDownloaded(currentItemId)) {
          // Fichier présent : le serveur n'a que 3 s pour répondre (position la
          // plus récente, chapitres) ; sinon on démarre sans lui. Déjà constaté
          // injoignable : on n'attend même pas.
          const localItem = d.downloads[currentItemId]?.item || {
            Id: currentItemId,
            Name: 'Téléchargement',
          };
          if (offlineRef.current) {
            offline = true;
            it = localItem;
          } else {
            try {
              it = await api.getItem(auth.server, auth.token, auth.userId, currentItemId, {
                timeoutMs: 3000,
              });
            } catch {
              offline = true;
              it = localItem;
            }
          }
        } else {
          // Pas de fichier local : sans serveur, rien à lire. Une erreur ici
          // remonte au .catch final (message + annonce, jamais de spinner infini).
          it = await api.getItem(auth.server, auth.token, auth.userId, currentItemId);
        }
        if (!alive) return;
        markOffline(offline);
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
        audioOnlyRef.current = !!prepared.audioOnly;
        mediaSourceIdRef.current = prepared.mediaSourceId || null;
        setStartSeconds(resumeTicks / api.TICKS_PER_SECOND);
        applyChoice(prepared.choice || { ...NO_CHOICE, itemId: currentItemId });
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
      // Épisode suivant pour l'enchaînement automatique (y compris d'une saison
      // à la suivante) : serveur si possible, sinon parmi les téléchargements.
      if (it.Type === 'Episode') {
        let next = null;
        if (!offline && it.SeriesId && it.SeasonId) {
          try {
            next = await findNextServerEpisode(auth, it);
          } catch {
            next = findNextDownloaded(dlRef.current.downloads, it);
          }
        } else {
          next = findNextDownloaded(dlRef.current.downloads, it);
        }
        traceNext(next ? `épisode suivant connu : ${next.Id}` : 'aucun épisode suivant trouvé');
        if (alive && next) setNextEpisode(next);
        // Précédent cherché APRÈS le suivant : il ne retarde pas l'enchaînement.
        if (!alive) return;
        let prev = null;
        if (!offline && it.SeriesId && it.SeasonId) {
          prev = await findPreviousServerEpisode(auth, it).catch(() =>
            findPreviousDownloaded(dlRef.current.downloads, it)
          );
        } else {
          prev = findPreviousDownloaded(dlRef.current.downloads, it);
        }
        if (alive && prev) setPreviousEpisode(prev);
      }
    })().catch((e) => {
      // Échec du chargement (élément non téléchargé et serveur injoignable…) :
      // on le dit, on ne laisse plus « Préparation de la lecture » tourner à vide.
      if (!alive) return;
      advancingRef.current = false;
      const msg = e?.message || 'élément introuvable';
      traceNext(`chargement de l'épisode impossible : ${msg}`);
      setLoadError(`Impossible de charger cet épisode : ${msg}`);
      AccessibilityInfo.announceForAccessibility(`Erreur de chargement : ${msg}`);
    });
    return () => {
      alive = false;
    };
  }, [currentItemId, auth, player, prepareSource, applyChoice, announcedSegmentRef, markOffline]);

  // Charge la source dans le lecteur UNIQUE via replaceAsync puis démarre.
  // Ignoré si cette source y est déjà (épisode enchaîné nativement par advanceTo).
  useEffect(() => {
    if (!player || !source) return;
    if (loadedSourceRef.current === source) return;
    loadedSourceRef.current = source;
    loadedItemIdRef.current = currentItemIdRef.current;
    // Position connue dès maintenant : le point de reprise. Quitter avant la
    // première seconde lue enverrait sinon 0 au serveur, et l'effacerait.
    lastPosRef.current = { itemId: currentItemIdRef.current, sec: startSecondsRef.current };
    let cancelled = false;
    // Nouvelle source = lecture, sauf changement de piste demandé pendant une pause.
    wantsPlayRef.current = nextWantsPlayRef.current ?? true;
    nextWantsPlayRef.current = null;
    autoPlayPendingRef.current = true;
    let failTimer = null;
    (async () => {
      try {
        await player.replaceAsync(source);
        if (cancelled) return;
        startPlayback(startSecondsRef.current, wantsPlayRef.current);
      } catch (e) {
        if (cancelled) return;
        console.warn('[lecteur] chargement de la source impossible', e?.message);
        // Si le lecteur ne signale lui-même aucune erreur (repli géré par
        // l'effet d'erreur) ni ne devient prêt, on ne laisse pas l'écran sur
        // « Préparation de la lecture… » : message + annonce.
        failTimer = setTimeout(() => {
          if (cancelled || loadedSourceRef.current !== source) return;
          let st = null;
          try {
            st = player.status;
          } catch {
            st = null;
          }
          if (st === 'error' || st === 'readyToPlay') return;
          setLoadError("Lecture impossible : la vidéo n'a pas pu être chargée.");
          AccessibilityInfo.announceForAccessibility(
            "Erreur de lecture : la vidéo n'a pas pu être chargée"
          );
        }, 1500);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(failTimer);
    };
  }, [player, source, startPlayback]);

  // Média prêt : fin d'un éventuel changement d'épisode, sélection de la piste
  // audiodescription si l'option est active, et liste des pistes disponibles.
  useEffect(() => {
    if (status !== 'readyToPlay' || !player) return;
    if (loadedItemIdRef.current === currentItemIdRef.current) advancingRef.current = false;
    setReady(true);
    // Filet de sécurité : le player.play() du chargement peut être émis juste
    // avant que la source soit prête, puis perdu. On (re)lance ici, mais
    // SEULEMENT au premier « prêt » d'une nouvelle source : après un
    // re-buffering, une pause (app, notification, casque, minuteur) est respectée.
    if (autoPlayPendingRef.current) {
      autoPlayPendingRef.current = false;
      traceNext(`épisode prêt (${currentItemIdRef.current}), lecture voulue ${wantsPlayRef.current}`);
      if (wantsPlayRef.current) {
        try {
          player.play();
        } catch {}
      }
    }
    try {
      const aTracks = player.availableAudioTracks || [];
      const sTracks = player.availableSubtitleTracks || [];
      setAudioTracks(aTracks);
      setSubtitleTracks(sTracks);
      setCurrentAudioId(player.audioTrack?.id ?? null);
      setCurrentSubId(player.subtitleTrack?.id ?? null);
    } catch {}
  }, [status, player]);

  // Lecture DIRECTE (fichier du serveur ou fichier local) : ExoPlayer choisit
  // seul ses pistes ; on lui applique le choix (langues préférées,
  // audiodescription) en retrouvant chaque flux du serveur parmi ses pistes.
  // UNE fois par source, quand l'épisode affiché, le choix et le média chargé
  // concordent et que le média est prêt. En flux HLS, le serveur l'a déjà imposé.
  useEffect(() => {
    if (!ready || !player || !item || status !== 'readyToPlay') return;
    const c = streamChoice;
    if (c.itemId !== item.Id || loadedItemIdRef.current !== item.Id) return;
    if (playMethodRef.current !== 'DirectPlay') return;
    const current = loadedSourceRef.current;
    if (choiceAppliedRef.current === current) return;
    choiceAppliedRef.current = current;
    try {
      const aMatch = matchPlayerTrack(
        player.availableAudioTracks || [],
        embeddedStreams(item, 'Audio'),
        c.audio
      );
      if (aMatch) {
        player.audioTrack = aMatch;
        setCurrentAudioId(aMatch.id);
        if (api.findAudioDescriptionStream(item.MediaStreams)?.Index === c.audio) {
          announceAudioDescriptionOnce(adAnnouncedRef, item.Id);
        }
      }
      if (c.subtitle === -1) {
        player.subtitleTrack = null;
        setCurrentSubId(null);
      } else {
        const sMatch = matchPlayerTrack(
          player.availableSubtitleTracks || [],
          embeddedStreams(item, 'Subtitle'),
          c.subtitle
        );
        if (sMatch) {
          player.subtitleTrack = sMatch;
          setCurrentSubId(sMatch.id);
        }
      }
    } catch {}
  }, [ready, player, item, status, streamChoice]);

  // Prépare l'épisode suivant PENDANT la lecture : à la fin, il suffit de le
  // charger dans le lecteur, sans attendre le réseau (indispensable écran
  // verrouillé, où le lecteur est à l'arrêt entre deux épisodes).
  useEffect(() => {
    if (!nextEpisode) return;
    let alive = true;
    const a = authRef.current;
    (async () => {
      try {
        const d = dlRef.current;
        const downloaded = d.isDownloaded(nextEpisode.Id);
        let it = null;
        let offline = false;
        if (downloaded) {
          // Épisode téléchargé : préparé depuis le téléphone si le serveur est
          // injoignable (ou ne répond pas en 3 s), comme le chargement normal.
          const localItem = d.downloads[nextEpisode.Id]?.item || nextEpisode;
          if (offlineRef.current) {
            offline = true;
            it = localItem;
          } else {
            try {
              it = await api.getItem(a.server, a.token, a.userId, nextEpisode.Id, {
                timeoutMs: 3000,
              });
            } catch {
              offline = true;
              it = localItem;
            }
          }
        } else {
          it = await api.getItem(a.server, a.token, a.userId, nextEpisode.Id);
        }
        const prepared = await prepareSource(it);
        // Même règle de reprise que le chargement normal (serveur ou téléphone).
        const local = await getLocalProgress(it.Id);
        prepared.startSeconds =
          pickResumeTicks(offline ? null : it.UserData, local) / api.TICKS_PER_SECOND;
        if (!offline) markOffline(false); // le serveur a répondu
        if (alive) prefetchRef.current = { itemId: it.Id, item: it, offline, ...prepared };
        traceNext(
          `épisode suivant préparé : ${it.Id} (${prepared.playMethod}${offline ? ', hors ligne' : ''})`
        );
      } catch (e) {
        traceNext(`préparation de l'épisode suivant impossible : ${e?.message}`);
      }
    })();
    return () => {
      alive = false;
    };
  }, [nextEpisode, prepareSource, markOffline, tracksVersion]);

  // Serveur injoignable pendant la lecture : on vérifie s'il revient, toutes
  // les 45 s et à chaque changement de réseau (Wi-Fi, données mobiles), sans
  // interrompre la lecture. Dès qu'il répond : positions prises hors ligne
  // envoyées, et l'enchaînement repasse par le serveur (épisode suivant,
  // intro / générique).
  useEffect(() => {
    if (!serverOffline) return undefined;
    let alive = true;
    let busy = false;
    async function check() {
      const a = authRef.current;
      if (!a || busy) return;
      busy = true;
      try {
        const base = await api.probeServer(a.server);
        await api.fetchPublicInfo(base, 4000);
        if (!alive) return;
        traceNext('serveur de nouveau joignable');
        markOffline(false);
        flushPendingProgress(a);
      } catch {
        // Toujours injoignable : nouvel essai au prochain passage.
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(check, 45000);
    const offNet = onNetworkChange(check);
    return () => {
      alive = false;
      clearInterval(timer);
      offNet();
    };
  }, [serverOffline, markOffline]);

  // Remise à zéro de la garde de bascule à chaque nouvel épisode (déclarée
  // AVANT l'effet de bascule pour s'exécuter en premier).
  useEffect(() => {
    switchedToLocalRef.current = false;
    playingLocalRef.current = false;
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
    // Pause en cours (app, notification, casque) : la bascule ne relance pas.
    const resume = wantsPlayRef.current;
    (async () => {
      try {
        await player.replaceAsync({ uri: localUri, metadata: source?.metadata });
        player.playbackRate = settingsRef.current.playbackSpeed;
        if (pos > 0) player.currentTime = pos;
        if (resume) player.play();
        AccessibilityInfo.announceForAccessibility('Lecture depuis le fichier téléchargé');
        // Le flux réseau n'est plus lu : on clôt sa session côté serveur AVANT
        // d'ouvrir celle du fichier local (sessionTag → Stopped puis Start), ce
        // qui arrête le ffmpeg du NAS. Fait APRÈS le replaceAsync réussi, pour ne
        // pas couper le flux si le changement avait échoué.
        const oldSession = playSessionRef.current;
        const oldMethod = playMethodRef.current;
        playingLocalRef.current = true; // pistes = celles du fichier local
        mediaSourceIdRef.current = null;
        playSessionRef.current = null; // fichier local : aucune session serveur
        playMethodRef.current = 'DirectPlay'; // fichier local lu tel quel
        audioOnlyRef.current = false;
        setSessionTag((t) => t + 1);
        if (oldMethod !== 'DirectPlay') {
          const a = authRef.current;
          api.stopActiveEncoding(a.server, a.token, oldSession);
        }
      } catch (e) {
        // Le fichier local n'a pas pu être chargé : le lecteur n'a peut-être
        // plus de source. On le dit et on reprend le flux du serveur à la même
        // seconde. La garde reste levée : pas de nouvel essai pour cet épisode
        // (un fichier illisible ferait sinon boucler la bascule).
        console.warn('[lecteur] bascule vers le fichier local impossible', e?.message);
        AccessibilityInfo.announceForAccessibility(
          'Passage au fichier téléchargé impossible, la lecture continue en streaming'
        );
        const c = streamChoiceRef.current;
        // `renegotiate` est déclaré plus bas : appelé par sa référence.
        Promise.resolve(
          renegotiateRef.current?.({
            stage: fallbackRef.current.itemId === currentItemId ? fallbackRef.current.stage : 0,
            audio: c.audio,
            subtitle: c.subtitle,
            position: pos,
            keepPause: true, // pause en cours : elle le reste
          })
        ).catch(() => {
          setLoadError('Lecture impossible : le flux du serveur ne répond pas.');
          AccessibilityInfo.announceForAccessibility(
            'Erreur de lecture : le flux du serveur ne répond pas'
          );
        });
      }
    })();
  }, [ready, player, item, currentItemId, source, isDownloaded, localUriFor]);

  // Nouvelle négociation avec le serveur pour l'épisode EN COURS, à la même
  // position : repli après une erreur (`stage`), ou changement de piste audio /
  // sous-titres (`audio`, `subtitle` : Index des flux serveur, -1 = aucun
  // sous-titre). L'ancienne session est close (Stopped, puis filet
  // ActiveEncodings si un ffmpeg tournait) avant que la nouvelle ne s'ouvre.
  // `keepPause` : une lecture en pause le reste après le changement.
  // Renvoie false si l'épisode a changé entre-temps ; lève une erreur si le
  // serveur ne répond pas.
  const renegotiate = useCallback(
    async ({ stage = 0, audio = null, subtitle = null, position, keepPause = true }) => {
      const itemId = currentItemIdRef.current;
      const it = itemRef.current;
      const current = loadedSourceRef.current;
      if (!it || it.Id !== itemId || !current) throw new Error('aucun épisode en cours');
      const pos = position ?? (readPositionSec(itemId) || startSecondsRef.current || 0);
      const a = authRef.current;
      const s = settingsRef.current;
      // Son seul : un changement de piste reste en son seul ; une ERREUR
      // (`stage`) repasse au flux vidéo habituel, plus sûr.
      const pb =
        audioOnlyRef.current && stage === 0
          ? await api.resolveAudioOnlyPlayback(a.server, a.token, a.userId, itemId, {
              audioStreamIndex: audio,
            })
          : await api.resolvePlayback(a.server, a.token, a.userId, itemId, {
              audioStreamIndex: audio,
              subtitleStreamIndex: subtitle,
              maxBitrate: s.maxBitrate,
              dolby: s.localAudioDecoding !== false,
              fallback: stage,
            });
      if (currentItemIdRef.current !== itemId) return false; // épisode quitté entre-temps
      const oldSession = playSessionRef.current;
      const oldMethod = playMethodRef.current;
      // Ancienne session close (ready → false : Stopped) avant la nouvelle.
      setReady(false);
      if (oldMethod !== 'DirectPlay') api.stopActiveEncoding(a.server, a.token, oldSession);
      playSessionRef.current = pb.playSessionId;
      playMethodRef.current = pb.playMethod;
      audioOnlyRef.current = !!pb.audioOnly;
      mediaSourceIdRef.current = pb.mediaSource?.Id || null;
      applyChoice({
        itemId,
        audio,
        subtitle,
        defaultAudio: pb.mediaSource?.DefaultAudioStreamIndex ?? null,
        defaultSubtitle: pb.mediaSource?.DefaultSubtitleStreamIndex ?? null,
      });
      if (keepPause) nextWantsPlayRef.current = wantsPlayRef.current;
      setSessionTag((t) => t + 1);
      setStartSeconds(pos);
      setSource({ uri: pb.uri, headers: pb.headers, metadata: current.metadata });
      return true;
    },
    [readPositionSec, applyChoice]
  );
  renegotiateRef.current = renegotiate;

  // Erreur de lecture native (format refusé, décodage trop lourd, réseau…).
  // Flux du SERVEUR : repli automatique, à la même position, par paliers —
  //   1. audio converti, vidéo copiée (léger pour le NAS) ;
  //   2. vidéo ré-encodée en H.264 (lourd, mais lisible partout).
  // Le message d'ExoPlayer ne dit pas de façon fiable si l'audio ou la vidéo
  // est en cause : on tente d'abord le palier le moins coûteux.
  // Fichier LOCAL, ou paliers épuisés : message + annonce, comme avant.
  useEffect(() => {
    if (status !== 'error') return;
    advancingRef.current = false;
    const msg = nativeErrorMessage || 'format non pris en charge par ce téléphone';
    // Flux du serveur en erreur : d'abord, le serveur répond-il encore ? Sinon
    // c'est une coupure du réseau (ou du serveur), pas un problème de format :
    // pause, puis reprise automatique à la même seconde dès son retour (voir
    // l'effet « attente du réseau »), sans demander de conversion.
    {
      const cur = loadedSourceRef.current;
      const itemId = currentItemIdRef.current;
      const fromServerNow = !!cur?.uri && !String(cur.uri).startsWith('file:');
      const key = `${itemId}|${nativeErrorMessage || ''}`;
      if (
        fromServerNow &&
        !networkWaitRef.current &&
        !fallbackRef.current.busy &&
        netCheckedKeyRef.current !== key
      ) {
        const pos = readPositionSec(itemId) || startSecondsRef.current || 0;
        const prev =
          fallbackRef.current.itemId === itemId ? fallbackRef.current : { itemId, stage: 0 };
        fallbackRef.current = { ...prev, busy: true };
        serverReachable(authRef.current).then((ok) => {
          if (currentItemIdRef.current !== itemId) return;
          fallbackRef.current.busy = false;
          netCheckedKeyRef.current = key;
          if (!ok) {
            console.warn('[lecteur] connexion perdue, reprise au retour du réseau', nativeErrorMessage);
            networkWaitRef.current = { itemId, pos, resume: wantsPlayRef.current };
            setReady(false);
            setSource(null);
            markOffline(true);
            setNetworkWait(Date.now());
            AccessibilityInfo.announceForAccessibility(
              'Connexion perdue. La lecture reprendra dès le retour du réseau'
            );
          } else {
            setNetErrorChecked((n) => n + 1); // serveur joignable : repli habituel
          }
        });
        return;
      }
      if (networkWaitRef.current) return;
    }

    const showError = () => {
      setLoadError('Lecture impossible : ' + msg);
      AccessibilityInfo.announceForAccessibility('Erreur de lecture : ' + msg);
    };

    const itemId = currentItemIdRef.current;
    const it = itemRef.current;
    const current = loadedSourceRef.current;
    const fromServer = !!current?.uri && !String(current.uri).startsWith('file:');
    const same = fallbackRef.current.itemId === itemId;
    // Repli déjà en cours (second message d'erreur du même échec) : on attend.
    if (same && fallbackRef.current.busy) return;
    const tried = same ? fallbackRef.current.stage : 0;
    const timeoutRetried = same && !!fallbackRef.current.timeoutRetried;
    // Message natif journalisé : sert à ajuster la détection ci-dessous.
    console.warn('[lecteur] erreur native', nativeErrorMessage);

    // Serveur lent à démarrer le flux (réveil des disques du NAS, démarrage de
    // ffmpeg ; le lecteur abandonne après 10 s) : UN nouvel essai à l'identique
    // par épisode, AVANT de demander une conversion plus lourde au serveur.
    const isTimeout = /timeout|timed out|SocketTimeout|IO_NETWORK_CONNECTION_TIMEOUT/i.test(
      nativeErrorMessage || ''
    );
    if (fromServer && it && it.Id === itemId && isTimeout && !timeoutRetried) {
      fallbackRef.current = { itemId, stage: tried, busy: true, timeoutRetried: true };
      AccessibilityInfo.announceForAccessibility('Le serveur tarde, nouvel essai');
      const pos = readPositionSec(itemId) || startSecondsRef.current || 0;
      setReady(false);
      setSource(null);
      const c = streamChoiceRef.current;
      renegotiate({ stage: tried, audio: c.audio, subtitle: c.subtitle, position: pos, keepPause: false })
        .catch(() => {
          if (currentItemIdRef.current === itemId) showError();
        })
        .finally(() => {
          if (fallbackRef.current.itemId === itemId) fallbackRef.current.busy = false;
        });
      return;
    }

    if (!fromServer || !it || it.Id !== itemId || tried >= 2) {
      showError();
      return;
    }

    const stage = tried + 1;
    fallbackRef.current = { itemId, stage, busy: true, timeoutRetried };
    AccessibilityInfo.announceForAccessibility(
      stage === 1
        ? 'Format non lu par ce téléphone, conversion par le serveur…'
        : 'Conversion complète de la vidéo, le démarrage peut prendre du temps'
    );
    // Position lue AVANT de vider la source ; session en échec close côté
    // serveur (ready → false : Stopped) ; indicateur « Préparation de la
    // lecture… » pendant la négociation.
    const pos = readPositionSec(itemId) || startSecondsRef.current || 0;
    setReady(false);
    setSource(null);
    const c = streamChoiceRef.current;
    renegotiate({ stage, audio: c.audio, subtitle: c.subtitle, position: pos, keepPause: false })
      .catch(() => {
        if (currentItemIdRef.current === itemId) showError();
      })
      .finally(() => {
        if (fallbackRef.current.itemId === itemId) fallbackRef.current.busy = false;
      });
  }, [status, nativeErrorMessage, readPositionSec, renegotiate, netErrorChecked, markOffline]);

  // Attente du réseau (connexion perdue pendant une lecture depuis le
  // serveur) : vérification toutes les 3 s et à chaque changement de réseau.
  //  - l'épisode est téléchargé entre-temps → reprise depuis le fichier ;
  //  - le serveur répond de nouveau → reprise du flux à la même seconde.
  useEffect(() => {
    if (!networkWait) return undefined;
    let alive = true;
    let busy = false;
    async function check() {
      const w = networkWaitRef.current;
      if (!w || busy || !alive) return;
      if (currentItemIdRef.current !== w.itemId) {
        networkWaitRef.current = null;
        setNetworkWait(0);
        return;
      }
      busy = true;
      try {
        const d = dlRef.current;
        if (d.isDownloaded(w.itemId) && d.localUriFor(w.itemId)) {
          networkWaitRef.current = null;
          setNetworkWait(0);
          playingLocalRef.current = true;
          switchedToLocalRef.current = true;
          playSessionRef.current = null;
          playMethodRef.current = 'DirectPlay';
          audioOnlyRef.current = false;
          mediaSourceIdRef.current = null;
          wantsPlayRef.current = w.resume;
          setLoadError(null);
          setStartSeconds(w.pos);
          setSource({ uri: d.localUriFor(w.itemId), metadata: buildMetadata(itemRef.current || {}) });
          traceNext('connexion perdue : reprise depuis le fichier téléchargé');
          AccessibilityInfo.announceForAccessibility('Reprise depuis le fichier téléchargé');
          return;
        }
        if (await serverReachable(authRef.current)) {
          if (!alive || networkWaitRef.current !== w) return;
          networkWaitRef.current = null;
          setNetworkWait(0);
          markOffline(false);
          flushPendingProgress(authRef.current);
          traceNext('connexion rétablie : reprise du flux');
          AccessibilityInfo.announceForAccessibility('Connexion rétablie, reprise de la lecture');
          const c = streamChoiceRef.current;
          const stage = fallbackRef.current.itemId === w.itemId ? fallbackRef.current.stage : 0;
          await renegotiateRef.current?.({
            stage,
            audio: c.audio,
            subtitle: c.subtitle,
            position: w.pos,
            keepPause: !w.resume,
          });
        }
      } catch (e) {
        console.warn('[lecteur] reprise après coupure impossible', e?.message);
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(check, 3000);
    const offNet = onNetworkChange(check);
    return () => {
      alive = false;
      clearInterval(timer);
      offNet();
    };
  }, [networkWait, markOffline]);

  // Lecture repartie : une prochaine erreur sera de nouveau vérifiée.
  useEffect(() => {
    if (status === 'readyToPlay') netCheckedKeyRef.current = null;
  }, [status]);

  // Téléchargement terminé pendant l'attente du réseau : reprise immédiate.
  useEffect(() => {
    const w = networkWaitRef.current;
    if (w && isDownloaded(w.itemId)) setNetworkWait(Date.now());
  }, [isDownloaded]);

  // Filet anti-blocage : si rien n'est prêt après un long moment (le serveur
  // prépare peut-être un transcodage), on prévient l'utilisateur.
  useEffect(() => {
    if (!source || ready) return;
    const t = setTimeout(() => {
      AccessibilityInfo.announceForAccessibility(
        'La lecture tarde à démarrer. Le serveur prépare peut-être la vidéo, patiente.'
      );
    }, 25000);
    return () => clearTimeout(t);
  }, [source, ready]);

  // Pistes proposées dans le panneau.
  //  - Flux du SERVEUR : les flux de l'élément (MediaStreams), car un flux HLS
  //    ne contient que la piste choisie ; en lecture directe, seulement les flux
  //    intégrés au fichier ; en HLS, les sous-titres texte (convertis en WebVTT).
  //  - Fichier LOCAL : les pistes réellement présentes dans le fichier (lecteur).
  const serverSource =
    !!source?.uri && !String(source.uri).startsWith('file:') && !playingLocalRef.current;
  const isDirect = playMethodRef.current === 'DirectPlay';
  const itemStreams = serverSource ? item?.MediaStreams || [] : [];
  const serverAudio = itemStreams.filter((s) => s.Type === 'Audio' && (!isDirect || !s.IsExternal));
  const serverSubs = itemStreams.filter(
    (s) => s.Type === 'Subtitle' && (isDirect ? !s.IsExternal : s.IsTextSubtitleStream !== false)
  );
  const useServerTracks = serverAudio.length > 0;
  const toOption = (s) => ({
    id: `srv-${s.Index}`,
    index: s.Index,
    server: true,
    DisplayTitle: s.DisplayTitle,
    Language: s.Language,
  });
  const audioOptions = useServerTracks ? serverAudio.map(toOption) : audioTracks;
  const subtitleOptions = useServerTracks ? serverSubs.map(toOption) : subtitleTracks;
  const choiceForItem = streamChoice.itemId === item?.Id ? streamChoice : NO_CHOICE;
  const shownAudio =
    choiceForItem.audio ??
    choiceForItem.defaultAudio ??
    (serverAudio.find((s) => s.IsDefault) || serverAudio[0])?.Index;
  const shownSub = choiceForItem.subtitle ?? choiceForItem.defaultSubtitle ?? -1;
  const selectedAudioId = useServerTracks ? `srv-${shownAudio}` : currentAudioId;
  const selectedSubId = useServerTracks ? (shownSub >= 0 ? `srv-${shownSub}` : null) : currentSubId;

  // Palier de repli en cours pour l'épisode (0 si aucun) : un changement de
  // piste le conserve, pour ne pas retomber sur un format refusé.
  function currentFallbackStage() {
    return fallbackRef.current.itemId === currentItemIdRef.current ? fallbackRef.current.stage : 0;
  }

  // Change de piste via le serveur (flux HLS, ou piste introuvable en lecture
  // directe) : nouvelle négociation à la position exacte.
  async function switchViaServer({ audio, subtitle, label }) {
    AccessibilityInfo.announceForAccessibility(`${label}, changement en cours…`);
    // En lecture directe, le fichier d'origine resterait identique : on passe
    // au flux du serveur (vidéo copiée), seul moyen d'imposer la piste.
    const stage = Math.max(currentFallbackStage(), playMethodRef.current === 'DirectPlay' ? 1 : 0);
    try {
      return await renegotiate({ stage, audio, subtitle });
    } catch {
      AccessibilityInfo.announceForAccessibility('Changement de piste impossible, le serveur ne répond pas');
      return false;
    }
  }

  // Piste choisie à la main : gardée pour les autres épisodes de la série.
  function keepForSeries(kind, track) {
    const seriesId = itemRef.current?.SeriesId;
    if (!seriesId) return;
    rememberTrack(authRef.current, seriesId, kind, track).then(() => setTracksVersion((n) => n + 1));
  }

  // Piste audio choisie dans le panneau. Flux du serveur (`server`) : en
  // lecture directe, on règle la piste correspondante du lecteur ; sinon le
  // serveur prépare un flux avec cette piste. Fichier local : piste du lecteur.
  function pickAudio(track) {
    setPanel(null);
    still.touch();
    const name = trackName(track, audioOptions.findIndex((o) => o.id === track.id));
    if (track.server) {
      const it = itemRef.current;
      const c = streamChoiceRef.current;
      if (playMethodRef.current === 'DirectPlay') {
        const t = matchPlayerTrack(player.availableAudioTracks || [], embeddedStreams(it, 'Audio'), track.index);
        if (t) {
          // Annoncé et retenu SEULEMENT si le lecteur a accepté la piste.
          try {
            player.audioTrack = t;
            setCurrentAudioId(t.id);
          } catch (e) {
            trackChangeFailed(e);
            return;
          }
          applyChoice({ ...c, itemId: it.Id, audio: track.index });
          keepForSeries('audio', track);
          AccessibilityInfo.announceForAccessibility(`Piste audio : ${name}`);
          return;
        }
      }
      switchViaServer({ audio: track.index, subtitle: c.subtitle, label: `Piste audio : ${name}` }).then(
        (ok) => ok && keepForSeries('audio', track)
      );
      return;
    }
    try {
      player.audioTrack = track;
      setCurrentAudioId(track.id);
    } catch (e) {
      trackChangeFailed(e);
      return;
    }
    keepForSeries('audio', track);
    AccessibilityInfo.announceForAccessibility(`Piste audio : ${name}`);
  }

  // Le lecteur a refusé la piste demandée : on le dit (au lieu d'annoncer un
  // changement qui n'a pas eu lieu).
  function trackChangeFailed(e) {
    console.warn('[lecteur] changement de piste refusé', e?.message);
    AccessibilityInfo.announceForAccessibility('Changement de piste impossible');
  }

  // Sous-titres choisis dans le panneau (null = aucun) : même logique que l'audio.
  function pickSubtitle(track) {
    setPanel(null);
    still.touch();
    const name = track
      ? trackName(track, subtitleOptions.findIndex((o) => o.id === track.id))
      : null;
    const label = track ? `Sous-titres : ${name}` : 'Sous-titres désactivés';
    const serverMode = track ? !!track.server : subtitleOptions.some((o) => o.server);
    if (serverMode) {
      const it = itemRef.current;
      const c = streamChoiceRef.current;
      const index = track ? track.index : -1;
      if (playMethodRef.current === 'DirectPlay') {
        const t = track
          ? matchPlayerTrack(player.availableSubtitleTracks || [], embeddedStreams(it, 'Subtitle'), index)
          : null;
        if (!track || t) {
          try {
            player.subtitleTrack = t; // null = désactiver
            setCurrentSubId(t?.id ?? null);
          } catch (e) {
            trackChangeFailed(e);
            return;
          }
          applyChoice({ ...c, itemId: it.Id, subtitle: index });
          keepForSeries('subtitle', track);
          AccessibilityInfo.announceForAccessibility(label);
          return;
        }
      }
      switchViaServer({ audio: c.audio, subtitle: index, label }).then(
        (ok) => ok && keepForSeries('subtitle', track)
      );
      return;
    }
    try {
      player.subtitleTrack = track; // null = désactiver
      setCurrentSubId(track?.id ?? null);
    } catch (e) {
      trackChangeFailed(e);
      return;
    }
    keepForSeries('subtitle', track);
    AccessibilityInfo.announceForAccessibility(label);
  }

  function jumpToChapter(ch) {
    const sec = (ch.StartPositionTicks || 0) / api.TICKS_PER_SECOND;
    seekTo(sec);
    AccessibilityInfo.announceForAccessibility(`Chapitre : ${ch.Name || formatTime(sec)}`);
  }

  // Chapitre précédent / suivant relativement à la position actuelle.
  function chapterStep(dir) {
    if (!chapters.length) return;
    let now = 0;
    try {
      now = player.currentTime || 0; // position réelle (plus d'état « currentTime »)
    } catch {}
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

  usePlaybackProgress({
    player,
    item,
    ready,
    isPlaying,
    sessionTag,
    readPositionSec,
    refs: {
      authRef,
      advancingRef,
      loadedItemIdRef,
      playSessionRef,
      playMethodRef,
      mediaSourceIdRef,
      streamChoiceRef,
      stopPromiseRef,
      stopReportedRef,
      progressReportRef,
    },
  });

  // Un épisode d'une série retirée de « À suivre » est relancé : elle y revient.
  useEffect(() => {
    if (ready && item?.SeriesId) unhideSeriesFromNextUp(authRef.current, item.SeriesId);
  }, [ready, item]);

  const { sleep, sleepRef, startSleepTimer, stopNow } = useSleepTimer(player, wantsPlayRef);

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
          // Annoncé seulement s'il est vraiment lancé (le manque de place est
          // annoncé par le contexte des téléchargements).
          d.downloadItem(nextEpisode)
            .then((r) => {
              if (r === 'started') {
                AccessibilityInfo.announceForAccessibility('Téléchargement du prochain épisode lancé');
              }
            })
            .catch(() => {});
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
      advancingSinceRef.current = Date.now();
      // Enchaînement : l'épisode suivant doit DÉMARRER, quelle que soit la
      // voie de chargement (préparé ou non).
      wantsPlayRef.current = true;
      traceNext(
        `passage à ${nextEp.Id} (${
          prefetchRef.current?.itemId === nextEp.Id ? 'préparé' : 'chargement classique'
        })`
      );
      // L'épisode quitté est clos : un signal de fin tardif ne doit plus le relancer.
      endedItemIdRef.current = currentItemIdRef.current;
      clearInterval(progressReportRef.current);
      const leaving = itemRef.current;
      if (leaving) {
        // Arrêt signalé MAINTENANT, tant que le lecteur contient encore cet épisode.
        const a = authRef.current;
        const leavingId = leaving.Id;
        const ticks = Math.floor(readPositionSec(leavingId) * api.TICKS_PER_SECOND);
        // Le Start de l'épisode suivant attend ce Stopped (même ordre qu'ailleurs).
        const leavingRunTime = leaving.RunTimeTicks;
        stopPromiseRef.current = api
          .reportStopped(a.server, a.token, leavingId, ticks, playSessionRef.current)
          .then(async (ok) => {
            if (ticks <= 0) return;
            await saveLocalProgress(leavingId, ticks, { pending: !ok, auth: a });
            // Filet de sécurité : le serveur a-t-il vraiment gardé la position ?
            if (ok) verifyServerProgress(a, leavingId, ticks, leavingRunTime).catch(() => {});
          });
        stopReportedRef.current = leavingId;
      }

      let pre =
        prefetchRef.current && prefetchRef.current.itemId === nextEp.Id ? prefetchRef.current : null;
      // Pas préparé à temps, mais téléchargé : préparé ici depuis le téléphone,
      // sans aucun appel au serveur (rien à attendre, même écran verrouillé).
      if (!pre && dlRef.current.isDownloaded(nextEp.Id)) {
        try {
          const it = {
            ...(dlRef.current.downloads[nextEp.Id]?.item || {}),
            ...nextEp,
            // Pistes (audiodescription) : la liste du serveur les range ici.
            MediaStreams: nextEp.MediaStreams || nextEp.MediaSources?.[0]?.MediaStreams,
          };
          const prepared = await prepareSource(it);
          const local = await getLocalProgress(it.Id);
          prepared.startSeconds =
            pickResumeTicks(nextEp.SeasonId ? nextEp.UserData : null, local) / api.TICKS_PER_SECOND;
          pre = { itemId: it.Id, item: it, offline: offlineRef.current, ...prepared };
          traceNext(`épisode suivant préparé sur le moment : ${it.Id}`);
        } catch (e) {
          traceNext(`préparation locale impossible : ${e?.message}`);
        }
      }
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
          autoPlayPendingRef.current = true;
          // Choix de pistes de l'épisode suivant posé AVANT son chargement.
          applyChoice(pre.choice || { ...NO_CHOICE, itemId: nextEp.Id });
          loadedSourceRef.current = pre.source;
          loadedItemIdRef.current = nextEp.Id;
          lastPosRef.current = { itemId: nextEp.Id, sec: pre.startSeconds || 0 };
          await player.replaceAsync(pre.source);
          startPlayback(pre.startSeconds);
          preloadedRef.current = pre;
        } catch (e) {
          // Échec : l'effet de chargement reprendra la voie classique.
          traceNext(`épisode préparé non chargé : ${e?.message}, voie classique`);
          loadedSourceRef.current = null;
          preloadedRef.current = null;
        }
      }
      setCurrentItemId(nextEp.Id);
    },
    [player, startPlayback, readPositionSec, applyChoice, prepareSource]
  );

  // Fin d'un épisode : suppression auto éventuelle puis enchaînement. Traitée
  // UNE seule fois par épisode, et seulement si le lecteur joue bien l'épisode
  // courant (pas pendant un changement d'épisode).
  const handleEnd = useCallback(() => {
    const curId = currentItemIdRef.current;
    traceNext(
      `fin détectée (${curId}) : changement en cours ${advancingRef.current}, chargé ${
        loadedItemIdRef.current === curId
      }, déjà traité ${endedItemIdRef.current === curId}, suivant ${
        nextEpisodeRef.current?.Id || 'aucun'
      }, auto ${!!settingsRef.current.autoPlayNext}`
    );
    // Garde de changement d'épisode restée levée (le passage « chargement →
    // prêt » du nouvel épisode a pu être trop rapide pour être vu) : si
    // l'épisode courant est bien chargé et le changement date de plus de 15 s,
    // elle est périmée et ne doit pas bloquer l'enchaînement.
    if (
      advancingRef.current &&
      loadedItemIdRef.current === curId &&
      Date.now() - advancingSinceRef.current > 15000
    ) {
      traceNext('garde de changement d’épisode périmée, levée');
      advancingRef.current = false;
    }
    if (advancingRef.current) return;
    if (loadedItemIdRef.current !== curId) return;
    if (endedItemIdRef.current === curId) return;
    endedItemIdRef.current = curId;
    // Terminé : « vu » noté sur le téléphone, transmis au serveur dès qu'il
    // répond (indispensable hors ligne ; sans effet nuisible en ligne).
    saveLocalProgress(curId, 0, { played: true, pending: true, auth: authRef.current });
    const s = settingsRef.current;
    const d = dlRef.current;
    // « Supprimer après visionnage » : PAS tout de suite — le fichier est encore
    // chargé dans le lecteur (retour en arrière possible, enchaînement en cours).
    // Il est effacé une fois l'épisode suivant prêt, ou à la fermeture du lecteur.
    if (s.autoDeleteWatched && d.isDownloaded(curId)) pendingDeleteRef.current = curId;
    // Minuteur « à la fin de l'épisode » : on s'arrête ici, sans enchaîner.
    // L'épisode n'est plus compté comme terminé : si on relance la lecture, ses
    // dernières secondes passent et le suivant s'enchaîne normalement.
    if (sleepRef.current.mode === 'end') {
      endedItemIdRef.current = null;
      stopNow("Minuteur de sommeil : fin de l'épisode, lecture en pause");
      return;
    }
    // Épisode suivant pas encore trouvé (recherche sur le serveur en cours ou
    // échouée) : on le cherche tout de suite parmi les téléchargements.
    let next = nextEpisodeRef.current;
    if (!next && itemRef.current?.Type === 'Episode') {
      next = findNextDownloaded(d.downloads, itemRef.current);
      if (next) traceNext(`épisode suivant trouvé à la fin parmi les téléchargements : ${next.Id}`);
    }
    if (s.autoPlayNext && next && still.episodeEnded(s.stillWatchingAfter)) {
      // Retour 3 secondes avant la fin : « Lecture » (app, notification, casque)
      // passe ces secondes, puis l'épisode suivant s'enchaîne normalement.
      traceNext(`pause après ${s.stillWatchingAfter} épisodes sans geste`);
      endedItemIdRef.current = null;
      try {
        player.currentTime = Math.max(0, (player.duration || 0) - 3);
      } catch {}
      stopNow(
        `Tu regardes toujours ? Lecture en pause après ${s.stillWatchingAfter} épisodes. Appuie sur Lecture pour continuer`
      );
      return;
    }
    if (s.autoPlayNext && next) {
      AccessibilityInfo.announceForAccessibility('Épisode suivant');
      advanceTo(next);
    } else if (s.autoPlayNext && itemRef.current?.Type === 'Episode') {
      // Recherche encore en cours : on enchaînera dès que le suivant est connu.
      endWithoutNextRef.current = { itemId: curId, at: Date.now() };
      traceNext('fin sans épisode suivant connu, en attente');
    }
  }, [advanceTo, sleepRef, stopNow, still, player]);

  // Suivant trouvé APRÈS la fin de l'épisode : enchaînement tout de suite, s'il
  // arrive dans les 2 minutes et que la lecture n'a pas été reprise entre-temps.
  useEffect(() => {
    const w = endWithoutNextRef.current;
    if (!w || !nextEpisode) return;
    endWithoutNextRef.current = null;
    if (w.itemId !== currentItemId || Date.now() - w.at > 120000) return;
    if (!settingsRef.current.autoPlayNext) return;
    const left = (player.duration || 0) - (player.currentTime || 0);
    if (left > 3) return;
    traceNext(`suivant connu après la fin : ${nextEpisode.Id}`);
    advanceTo(nextEpisode);
  }, [nextEpisode, currentItemId, advanceTo, player]);

  // Suppression différée d'un épisode vu (voir handleEnd) : seulement quand le
  // lecteur ne contient plus ce fichier, sauf `force` (fermeture du lecteur).
  const flushPendingDelete = useCallback((force = false) => {
    const id = pendingDeleteRef.current;
    if (!id) return;
    if (!force && loadedItemIdRef.current === id) return;
    pendingDeleteRef.current = null;
    dlRef.current.removeDownload(id);
    AccessibilityInfo.announceForAccessibility('Téléchargement supprimé automatiquement');
  }, []);

  // L'épisode suivant est prêt (le fichier vu n'est plus chargé) : on l'efface.
  useEffect(() => {
    if (ready && item) flushPendingDelete();
  }, [ready, item, flushPendingDelete]);

  // Fermeture du lecteur : effacement de l'épisode vu encore en attente.
  useEffect(() => () => flushPendingDelete(true), [flushPendingDelete]);

  // « Épisode suivant » touché pendant un changement d'épisode déjà en cours :
  // on le dit, au lieu d'ignorer le geste sans rien annoncer.
  function requestEpisode(ep) {
    still.touch();
    if (advancingRef.current) {
      AccessibilityInfo.announceForAccessibility("Changement d'épisode en cours");
      return;
    }
    advanceTo(ep);
  }
  const requestNextEpisode = () => requestEpisode(nextEpisode);

  // Événement natif de fin : fiable même écran verrouillé.
  useEffect(() => {
    if (!player) return;
    const sub = player.addListener('playToEnd', handleEnd);
    return () => sub.remove();
  }, [player, handleEnd]);

  // Filet complémentaire au premier plan : déclenche juste avant la toute fin.
  // Appelé à chaque tick de temps par l'écouteur (sans re-rendu). Lit la
  // position et la durée RÉELLES du lecteur (pas un état React qui pourrait
  // encore porter la position de l'épisode précédent). Mêmes conditions qu'avant.
  onTimeTickRef.current = () => {
    // La lecture du nouvel épisode avance : le changement d'épisode est fini
    // (même si l'état « prêt » n'a pas été vu), la garde est levée.
    if (
      advancingRef.current &&
      player?.playing &&
      loadedItemIdRef.current === currentItemIdRef.current &&
      (player.currentTime || 0) > 1 &&
      Date.now() - advancingSinceRef.current > 3000
    ) {
      advancingRef.current = false;
      traceNext(`lecture en cours (${currentItemIdRef.current}) : changement d’épisode terminé`);
    }
    if (!ready || !player || statusRef.current !== 'readyToPlay') return;
    // En pause près de la fin (à la main, ou par le minuteur) : pas d'enchaînement.
    if (!player.playing) return;
    const dur = player.duration || 0;
    const t = player.currentTime || 0;
    if (dur <= 0 || t <= 0) return;
    // Durée encore partielle (flux HLS en cours de préparation par le serveur) :
    // la « fin » apparente n'est pas la fin de l'épisode.
    const runtime = (itemRef.current?.RunTimeTicks || 0) / api.TICKS_PER_SECOND;
    if (runtime > 0 && dur < runtime - 5) return;
    const remaining = dur - t;
    if (remaining >= 0 && remaining < 1.5) handleEnd();
  };

  function togglePlay() {
    still.touch();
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
    still.touch();
    setPanel(null);
    setControlsVisible((v) => !v);
  }

  function hideControls() {
    setPanel(null);
    setControlsVisible(false);
  }

  // Geste ou bouton retour d'Android : masque d'abord les commandes affichées ;
  // un second retour quitte la lecture.
  useFocusEffect(
    useCallback(() => {
      if (!controlsVisible || loadError) return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setPanel(null);
        setControlsVisible(false);
        return true;
      });
      return () => sub.remove();
    }, [controlsVisible, loadError])
  );

  // Menu ouvert : focus du lecteur d'écran sur son titre ; refermé : retour sur
  // le bouton qui l'avait ouvert.
  const lastPanelRef = useRef(null);
  useEffect(() => {
    const previous = lastPanelRef.current;
    lastPanelRef.current = panel;
    if (!controlsVisible || panel === previous) return undefined;
    const target = () => (panel ? menuTitleRef.current : optionRefs.current[previous]);
    const t1 = setTimeout(() => focusElement(target()), 150);
    const t2 = setTimeout(() => focusElement(target()), 500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [panel, controlsVisible]);

  // Saut RELATIF depuis la position réelle du lecteur (fiable même si l'événement
  // de position remonte lentement) : utilisé par les boutons ET par le balayage
  // de la barre de progression.
  function skip(seconds) {
    still.touch();
    const target = Math.max(0, (player.currentTime || 0) + seconds);
    player.currentTime = target;
    AccessibilityInfo.announceForAccessibility(
      `${seconds > 0 ? 'Avance' : 'Recul'} à ${formatTime(target)}`
    );
  }

  function seekTo(seconds) {
    still.touch();
    try {
      player.currentTime = seconds;
    } catch {}
  }

  // Retour à 0:00 sans changer l'état de lecture (une vidéo qui jouait continue).
  function restart() {
    seekTo(0);
    AccessibilityInfo.announceForAccessibility('Retour au début');
  }

  // Présentation au démarrage (réglage « Présenter au démarrage ») : titre,
  // reprise, et résumé en mode complet. Une fois par épisode, quand il est
  // prêt (y compris en enchaînement, écran verrouillé).
  // Sortie du lecteur : les téléchargements intelligents remplacent l'épisode vu.
  useEffect(() => () => requestSmartDownloadsRun(), []);

  const introducedRef = useRef(null);
  useEffect(() => {
    if (status !== 'readyToPlay' || !item || introducedRef.current === item.Id) return;
    introducedRef.current = item.Id;
    const mode = settingsRef.current.introduceEpisode || 'title';
    if (mode === 'off') return;
    const text = describeStart(item, startSecondsRef.current, mode);
    if (text) announce(audioOnlyRef.current ? `${text}. Son seul, sans image` : text);
  }, [status, item]);

  // Boutons de la notification de lecture et de l'écran verrouillé (patch
  // expo-video, événement « remoteCommand ») : passer l'intro, épisode suivant.
  // « Revenir au début » et les sauts de 10 s sont traités côté natif.
  const remoteRef = useRef(null);
  remoteRef.current = { skipSegment, requestNextEpisode, hasNext: !!nextEpisode };
  useEffect(() => {
    if (!player) return undefined;
    const sub = player.addListener('remoteCommand', (e) => {
      const r = remoteRef.current;
      still.touch();
      console.log('[lecteur] bouton de la notification :', e?.command);
      if (e?.command === 'skipSegment') r.skipSegment();
      else if (e?.command === 'nextEpisode' && r.hasNext) r.requestNextEpisode();
    });
    return () => sub.remove();
  }, [player, still]);

  function setSpeed(rate) {
    still.touch();
    player.playbackRate = rate;
    update({ playbackSpeed: rate });
    AccessibilityInfo.announceForAccessibility(`Vitesse ${rate}×`);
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
        {/* Erreur déjà annoncée là où elle est posée : pas de liveRegion (doublon). */}
        <Text style={styles.errorText}>{loadError}</Text>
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
                {/* Titre, série, saison et épisode : lus d'un seul balayage. */}
                <View
                  style={styles.titleBox}
                  accessible={true}
                  accessibilityRole="header"
                  accessibilityLabel={[item.Name, episodeContext(item)].filter(Boolean).join(', ')}
                >
                  <Text style={styles.title} numberOfLines={1}>{item.Name}</Text>
                  {episodeContext(item) ? (
                    <Text style={styles.sub} numberOfLines={1}>{episodeContext(item)}</Text>
                  ) : null}
                </View>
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

              {/* Partie centrale : commandes, ou menu ouvert depuis la rangée du
                  bas. Elle ne défile que si le contenu dépasse (longue liste de
                  chapitres, très grand texte). */}
              <ScrollView style={styles.middle} contentContainerStyle={styles.middleContent}>
                {panel ? (
                  <PlayerOptionsMenu
                    panel={panel}
                    onClose={() => setPanel(null)}
                    titleRef={menuTitleRef}
                    isEpisode={item.Type === 'Episode'}
                    sleep={sleep}
                    onStartSleep={startSleepTimer}
                    playbackSpeed={settings.playbackSpeed}
                    onSetSpeed={setSpeed}
                    audioTracks={audioOptions}
                    currentAudioId={selectedAudioId}
                    onPickAudio={pickAudio}
                    subtitleTracks={subtitleOptions}
                    currentSubId={selectedSubId}
                    onPickSubtitle={pickSubtitle}
                    chapters={chapters}
                    onJumpToChapter={jumpToChapter}
                    onChapterPrev={() => chapterStep(-1)}
                    onChapterNext={() => chapterStep(1)}
                  />
                ) : (
                  <PlayerControls
                    player={player}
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
                    segmentLabel={segmentLabel}
                    onSkipSegment={skipSegment}
                    previousEpisode={previousEpisode}
                    onPreviousEpisode={() => requestEpisode(previousEpisode)}
                    nextEpisode={nextEpisode}
                    onNextEpisode={requestNextEpisode}
                    playRef={playBtnRef}
                  />
                )}
              </ScrollView>

              <PlayerOptionsBar
                panel={panel}
                setPanel={setPanel}
                buttonRefs={optionRefs}
                sleep={sleep}
                onRestart={restart}
                hasAudioChoice={audioOptions.length > 1}
                hasSubtitles={subtitleOptions.length > 0}
                playbackSpeed={settings.playbackSpeed}
                chapterCount={chapters.length}
              />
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
    padding: spacing.lg,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  titleBox: { flex: 1, minHeight: 48, justifyContent: 'center' },
  middle: { flex: 1 },
  middleContent: { flexGrow: 1, justifyContent: 'center' },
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
  // Fond du lecteur toujours sombre, même en thème clair : texte clair fixe.
  backBtnText: { color: '#f5f6fa', fontSize: 16, fontWeight: '700' },
  title: { color: '#f5f6fa', fontSize: 19, fontWeight: '800', textAlign: 'center' },
  sub: { color: '#c3c8d6', fontSize: 14, textAlign: 'center' },
});
