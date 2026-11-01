/**
 * Séries retirées de « À suivre » SUR CE TÉLÉPHONE (par compte).
 *
 * Jellyfin ne sait pas retirer une série de « À suivre » (Next Up) : c'est
 * donc l'app qui la masque, sans rien changer sur le serveur (statuts « vu »
 * intacts, web Jellyfin inchangé). La série revient d'elle-même dès qu'un de
 * ses épisodes est relancé (unhideSeriesFromNextUp, appelé par le lecteur).
 *
 * Format (une clé AsyncStorage) : { ["serveur|userId"]: { [seriesId]: masquéLe } }
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'jellyaccess.hiddenNextUp';
let cache = null;
let loading = null;
let version = 0;
const listeners = new Set();

function notify() {
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.warn('[hiddenNextUp] abonné en erreur', e?.message);
    }
  });
}

async function load() {
  if (cache) return cache;
  if (!loading) {
    loading = AsyncStorage.getItem(KEY)
      .then((raw) => {
        cache = raw ? JSON.parse(raw) : {};
      })
      .catch(() => {
        cache = {};
      })
      .finally(notify);
  }
  await loading;
  return cache;
}

function persist() {
  AsyncStorage.setItem(KEY, JSON.stringify(cache)).catch((e) =>
    console.warn('[hiddenNextUp] écriture impossible', e?.message)
  );
}

const keyFor = (auth) => (auth ? `${auth.server}|${auth.userId}` : '');

/** Abonnement (forme attendue par useSyncExternalStore). */
export function subscribeHiddenNextUp(listener) {
  listeners.add(listener);
  if (!cache) load();
  return () => listeners.delete(listener);
}

export function getHiddenNextUpVersion() {
  return version;
}

export function isSeriesHiddenFromNextUp(auth, seriesId) {
  return !!(cache && seriesId && cache[keyFor(auth)]?.[seriesId]);
}

export async function hideSeriesFromNextUp(auth, seriesId) {
  if (!auth || !seriesId) return;
  const c = await load();
  const k = keyFor(auth);
  c[k] = { ...(c[k] || {}), [seriesId]: Date.now() };
  notify();
  persist();
}

export async function unhideSeriesFromNextUp(auth, seriesId) {
  if (!auth || !seriesId) return;
  const c = await load();
  const k = keyFor(auth);
  if (!c[k]?.[seriesId]) return;
  const next = { ...c[k] };
  delete next[seriesId];
  c[k] = next;
  notify();
  persist();
}
