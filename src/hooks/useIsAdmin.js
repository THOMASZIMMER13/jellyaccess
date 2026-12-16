import { useEffect, useState } from 'react';
import * as api from '../api/jellyfin';

// Droits administrateur du compte, demandés une fois par jeton (cache du module).
const cache = new Map(); // jeton → Promise<boolean>

function isAdminFor(auth) {
  if (!cache.has(auth.token)) {
    cache.set(
      auth.token,
      api.getIsAdministrator(auth.server, auth.token).catch((e) => {
        cache.delete(auth.token); // réessai au prochain affichage
        console.warn('[admin] droits indisponibles', e?.message);
        return false;
      })
    );
  }
  return cache.get(auth.token);
}

/** Vrai quand le serveur confirme que le compte est administrateur. */
export function useIsAdmin(auth) {
  const [admin, setAdmin] = useState(false);
  const server = auth?.server;
  const token = auth?.token;
  useEffect(() => {
    setAdmin(false);
    if (!server || !token) return undefined;
    let alive = true;
    isAdminFor({ server, token }).then((v) => alive && setAdmin(v));
    return () => {
      alive = false;
    };
  }, [server, token]);
  return admin;
}
