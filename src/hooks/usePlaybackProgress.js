import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as api from '../api/jellyfin';
import { saveLocalProgress, verifyServerProgress } from '../utils/localProgress';

/**
 * Position de lecture (sortie de PlayerScreen sans changement de comportement) :
 *  - copie sur le téléphone à la pause, en arrière-plan, puis toutes les 5 s ;
 *  - rapports au serveur (Start, Progress toutes les ~15 s, Stopped).
 * Les refs viennent de l'écran, qui les partage avec le chargement et
 * l'enchaînement des épisodes (advanceTo signale lui-même l'arrêt de
 * l'épisode quitté : `stopReportedRef`, `stopPromiseRef`, `progressReportRef`).
 */
export function usePlaybackProgress({
  player,
  item,
  ready,
  isPlaying,
  sessionTag,
  readPositionSec,
  refs,
}) {
  const {
    authRef,
    loadedItemIdRef,
    playSessionRef,
    playMethodRef,
    mediaSourceIdRef,
    streamChoiceRef,
    stopPromiseRef,
    stopReportedRef,
    progressReportRef,
  } = refs;

  // Copie de la position sur le téléphone, tout de suite, à la PAUSE et quand
  // l'app passe en ARRIÈRE-PLAN : si Android ferme l'app ensuite, la position
  // n'est pas perdue. Marquée « à envoyer » : le serveur la reçoit au prochain
  // rapport, à l'arrêt, ou au retour du réseau.
  // « À envoyer » seulement si le DERNIER rapport au serveur a échoué (hors
  // ligne) : en ligne, le serveur reçoit déjà la position (rapports, arrêt),
  // et une copie marquée « à envoyer » à tort serait ensuite écrite de force
  // sur le serveur (épisodes vus qui revenaient avec quelques secondes).
  const lastReportOkRef = useRef(null); // null : aucun rapport encore
  const saveNowLocally = useCallback(() => {
    const id = loadedItemIdRef.current;
    if (!id) return;
    const ticks = Math.floor(readPositionSec(id) * api.TICKS_PER_SECOND);
    if (ticks > 0) {
      saveLocalProgress(id, ticks, { pending: lastReportOkRef.current !== true, auth: authRef.current });
    }
  }, [readPositionSec, loadedItemIdRef, authRef]);
  useEffect(() => {
    if (!isPlaying && ready) saveNowLocally();
  }, [isPlaying, ready, saveNowLocally]);
  // Copie sur le téléphone dès la PREMIÈRE seconde de lecture, puis toutes les
  // 5 s (le serveur, lui, reçoit un rapport toutes les 15 s).
  useEffect(() => {
    if (!ready || !isPlaying) return undefined;
    const first = setTimeout(saveNowLocally, 1000);
    const every = setInterval(saveNowLocally, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [ready, isPlaying, saveNowLocally]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') saveNowLocally();
    });
    return () => sub.remove();
  }, [saveNowLocally]);

  // Rapport de progression au serveur toutes les ~15 s, pour UNE session de
  // lecture (session et méthode figées pour la durée de l'effet). Un changement
  // de session (`sessionTag` : bascule vers le fichier local, repli après une
  // erreur) clôt l'ancienne — Stopped, qui arrête aussi le ffmpeg du NAS — puis
  // ouvre la nouvelle : le Start attend que le Stopped précédent soit parti.
  useEffect(() => {
    if (!ready || !item) return;
    const a = authRef.current;
    const itemId = item.Id;
    const session = playSessionRef.current;
    const method = playMethodRef.current;
    const mediaSourceId = mediaSourceIdRef.current;
    // Pistes réellement lues, relues à chaque rapport (un changement de piste en
    // lecture directe ne change pas de session).
    const streamsNow = () => {
      const c = streamChoiceRef.current;
      const mine = c.itemId === itemId;
      return {
        mediaSourceId,
        audioStreamIndex: mine ? (c.audio ?? c.defaultAudio) : null,
        subtitleStreamIndex: mine ? (c.subtitle ?? c.defaultSubtitle) : null,
      };
    };
    Promise.resolve(stopPromiseRef.current).then(() =>
      api.reportStart(a.server, a.token, itemId, session, method, streamsNow())
    );
    progressReportRef.current = setInterval(() => {
      // Le lecteur joue déjà un autre épisode : ne pas mélanger les positions.
      if (loadedItemIdRef.current !== itemId) return;
      const ticks = Math.floor(readPositionSec(itemId) * api.TICKS_PER_SECOND);
      if (ticks <= 0) return;
      let paused = false;
      try {
        paused = !player.playing;
      } catch {}
      // Copie locale D'ABORD (« à envoyer »), sans attendre le réseau : hors
      // ligne, la requête peut mettre du temps à échouer. Confirmée ensuite si
      // le serveur l'a reçue.
      saveLocalProgress(itemId, ticks, { pending: true, auth: a });
      api
        .reportProgress(a.server, a.token, itemId, ticks, paused, session, method, streamsNow())
        .then((ok) => {
          lastReportOkRef.current = !!ok;
          if (ok) saveLocalProgress(itemId, ticks, { pending: false, auth: a });
        });
    }, 15000);
    return () => {
      clearInterval(progressReportRef.current);
      // Déjà signalé par advanceTo avec la bonne position (avant le changement de média).
      // Lu VOLONTAIREMENT au moment du nettoyage : advanceTo le renseigne juste avant.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (stopReportedRef.current === itemId) return;
      const ticks = Math.floor(readPositionSec(itemId) * api.TICKS_PER_SECOND);
      const runTimeTicks = item.RunTimeTicks;
      stopPromiseRef.current = api
        .reportStopped(a.server, a.token, itemId, ticks, session)
        .then(async (ok) => {
          lastReportOkRef.current = !!ok;
          if (ticks <= 0) return;
          await saveLocalProgress(itemId, ticks, { pending: !ok, auth: a });
          // Filet de sécurité : le serveur a-t-il vraiment gardé la position ?
          if (ok) verifyServerProgress(a, itemId, ticks, runTimeTicks).catch(() => {});
        });
    };
    // sessionTag n'est pas lu : c'est le DÉCLENCHEUR du changement de session.
  }, [
    ready,
    item,
    player,
    readPositionSec,
    sessionTag,
    authRef,
    loadedItemIdRef,
    playSessionRef,
    playMethodRef,
    mediaSourceIdRef,
    streamChoiceRef,
    stopPromiseRef,
    stopReportedRef,
    progressReportRef,
  ]);
}
