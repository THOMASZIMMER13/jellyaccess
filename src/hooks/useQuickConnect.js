import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api/jellyfin';

const POLL_MS = 3000;
const MAX_MS = 10 * 60 * 1000; // durée de vie d'un code sur le serveur

/** « 1 2 3 4 5 6 » : lu chiffre par chiffre par le lecteur d'écran. */
export const spokenCode = (code) => String(code || '').split('').join(' ');

/**
 * Connexion par code (Quick Connect de Jellyfin) : le serveur donne un code à
 * six chiffres, l'utilisateur le valide sur un appareil déjà connecté, et l'app
 * se connecte sans mot de passe.
 * @param onAuthorized (server, secret) : le code vient d'être validé
 * @param onError      (message)
 */
export function useQuickConnect({ onAuthorized, onError }) {
  const [code, setCode] = useState(null);
  const jobRef = useRef(null); // demande en cours ; remplacée = abandonnée
  const callbacks = useRef(null);
  callbacks.current = { onAuthorized, onError };

  const cancel = useCallback(() => {
    clearTimeout(jobRef.current?.timer);
    jobRef.current = null;
    setCode(null);
  }, []);
  useEffect(() => cancel, [cancel]);

  /** Demande un code. Renvoie le code, ou null (erreur déjà signalée). */
  const start = useCallback(
    async (server) => {
      cancel();
      const job = { timer: null };
      jobRef.current = job;
      const fail = (message) => {
        if (jobRef.current !== job) return;
        cancel();
        callbacks.current.onError(message);
      };
      let request;
      try {
        request = await api.startQuickConnect(server);
      } catch (e) {
        fail(e.message);
        return null;
      }
      if (jobRef.current !== job) return null;
      setCode(request.code);
      const endsAt = Date.now() + MAX_MS;
      const poll = async () => {
        let ok = false;
        try {
          ok = await api.quickConnectAuthorized(server, request.secret);
        } catch (e) {
          // Coupure passagère : on continue. Code inconnu : il a expiré.
          if (!e.offline) {
            fail('Le code a expiré. Demandes-en un nouveau.');
            return;
          }
        }
        if (jobRef.current !== job) return;
        if (ok) {
          cancel();
          callbacks.current.onAuthorized(server, request.secret);
        } else if (Date.now() > endsAt) {
          fail('Le code a expiré. Demandes-en un nouveau.');
        } else {
          job.timer = setTimeout(poll, POLL_MS);
        }
      };
      job.timer = setTimeout(poll, POLL_MS);
      return request.code;
    },
    [cancel]
  );

  return { code, start, cancel };
}
