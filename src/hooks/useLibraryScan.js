import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api/jellyfin';
import { announce } from '../utils/announce';
import { nextAnnouncement, watchScan } from '../utils/libraryScan';
import { requestNewEpisodesCheck } from '../utils/newEpisodes';

// Actualisation des médiathèques du serveur depuis les Réglages.
// `isAdmin` est faux tant que le serveur n'a pas confirmé les droits : la
// section n'apparaît que pour un compte administrateur. Une seule
// actualisation suivie à la fois ; chaque étape est notée au journal.
export function useLibraryScan(auth) {
  const server = auth?.server;
  const token = auth?.token;
  const [isAdmin, setIsAdmin] = useState(false);
  const [libraries, setLibraries] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const watchRef = useRef(null);
  const busyRef = useRef(false);

  const finish = useCallback(() => {
    watchRef.current = null;
    busyRef.current = false;
    setBusy(false);
  }, []);

  // Compte changé : suivi en cours abandonné, droits et liste relus.
  useEffect(() => {
    watchRef.current?.stop();
    finish();
    setIsAdmin(false);
    setLibraries([]);
    setMessage('');
    setError(false);
    if (!server || !token) return undefined;
    let alive = true;
    (async () => {
      try {
        const admin = await api.getIsAdministrator(server, token);
        if (!alive) return;
        setIsAdmin(admin);
        if (!admin) return;
        const libs = await api.getLibraryFolders(server, token);
        if (alive) setLibraries(libs);
      } catch (e) {
        console.warn('[médiathèques] droits ou liste indisponibles', e?.message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [server, token, finish]);

  // Écran fermé : on arrête de suivre (l'actualisation continue sur le serveur).
  useEffect(() => () => watchRef.current?.stop(), []);

  // `lib` absent = toutes les médiathèques.
  const start = useCallback(
    async (lib) => {
      if (!server || !token) return;
      if (busyRef.current) {
        announce('Une actualisation est déjà en cours');
        return;
      }
      busyRef.current = true;
      setBusy(true);
      const label = lib ? lib.name : 'toutes les médiathèques';
      setError(false);
      setMessage(`Actualisation de ${label} : lancement…`);
      try {
        if (lib) await api.refreshLibrary(server, token, lib.id);
        else await api.refreshAllLibraries(server, token);
      } catch (e) {
        console.warn('[médiathèques] lancement refusé :', label, e?.message);
        const msg = /\b403\b/.test(e?.message || '')
          ? "Ce compte n'a pas les droits d'administrateur sur le serveur."
          : `Actualisation impossible : ${e?.message || 'erreur inconnue'}`;
        finish();
        setError(true);
        setMessage(msg);
        announce(msg);
        return;
      }
      console.log('[médiathèques] actualisation lancée :', label);
      announce(`Actualisation de ${label} lancée`);

      let lastStep = 0;
      const poll = lib
        ? async () => {
            const libs = await api.getLibraryFolders(server, token);
            const f = libs.find((x) => x.id === lib.id);
            return { running: !!f?.active, progress: f?.progress ?? null };
          }
        : () => api.getLibraryScanTask(server, token);

      watchRef.current = watchScan({
        poll,
        onProgress: (pct) => {
          setMessage(`Actualisation de ${label} : ${Math.round(pct)} %`);
          const step = nextAnnouncement(pct, lastStep);
          if (step) {
            lastStep = step;
            announce(`Actualisation : ${step} %`);
          }
        },
        onDone: (reason) => {
          finish();
          let msg;
          if (reason === 'finished') {
            msg = `Actualisation de ${label} terminée`;
          } else if (reason === 'timeout') {
            msg = `Suivi arrêté : l'actualisation de ${label} continue sur le serveur.`;
          } else {
            msg = `Suivi interrompu, serveur injoignable. L'actualisation continue sur le serveur.`;
            setError(true);
          }
          console.log('[médiathèques]', label, ':', reason);
          setMessage(msg);
          announce(msg);
          // Les épisodes trouvés par l'actualisation sont annoncés juste après.
          if (reason === 'finished') requestNewEpisodesCheck();
        },
      });
    },
    [server, token, finish]
  );

  const refreshAll = useCallback(() => start(null), [start]);
  const refreshOne = useCallback((lib) => start(lib), [start]);

  return { isAdmin, libraries, busy, message, error, refreshAll, refreshOne };
}
