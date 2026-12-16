/**
 * Téléchargements intelligents : pour chaque série suivie, les N prochains
 * épisodes non vus restent sur le téléphone ; ceux que CETTE fonction a
 * téléchargés sont effacés une fois vus. Les téléchargements faits à la main
 * ne sont JAMAIS effacés ici (liste des épisodes « gérés », par compte).
 *
 * Séries suivies : « en cours » (À suivre de Jellyfin) ou séries favorites.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as api from '../api/jellyfin';

const PREFIX = 'jellyaccess.smartDownloads.';
export const MAX_SERIES = 12; // séries examinées par passage (requêtes bornées)
export const MIN_INTERVAL_MS = 30 * 60 * 1000;

const keyOf = (a) => (a ? `${PREFIX}${a.server}|${a.userId}` : '');

// --- Logique pure (testée) -----------------------------------------------------

/**
 * Prochains épisodes à garder d'une série, dans l'ordre : ceux qui suivent le
 * dernier épisode vu et ne sont pas vus. Série jamais commencée : le début.
 */
export function nextEpisodesToKeep(episodes, count) {
  const list = episodes || [];
  let lastPlayed = -1;
  list.forEach((e, i) => {
    if (e?.UserData?.Played) lastPlayed = i;
  });
  return list.slice(lastPlayed + 1).filter((e) => !e?.UserData?.Played).slice(0, Math.max(0, count));
}

/**
 * Plan d'un passage. `seriesEpisodes` : listes d'épisodes par série ;
 * `isDownloaded(id)` / `isActive(id)` : état des téléchargements ;
 * `managed` : identifiants téléchargés par cette fonction ;
 * `played(id)` : statut vu le plus récent (serveur ou téléphone).
 * Renvoie { toDownload: épisodes, toDelete: ids, keep: ids }.
 */
export function planSmartDownloads({ seriesEpisodes, count, isDownloaded, isActive, managed, played }) {
  const keep = new Set();
  const toDownload = [];
  for (const episodes of seriesEpisodes || []) {
    for (const e of nextEpisodesToKeep(episodes, count)) {
      keep.add(e.Id);
      if (!isDownloaded(e.Id) && !isActive(e.Id)) toDownload.push(e);
    }
  }
  const toDelete = (managed || []).filter((id) => !keep.has(id) && isDownloaded(id) && played(id));
  return { toDownload, toDelete, keep: [...keep] };
}

// --- Épisodes gérés (par compte) ----------------------------------------------

export async function readManaged(auth) {
  try {
    const raw = await AsyncStorage.getItem(keyOf(auth));
    const v = raw ? JSON.parse(raw) : null;
    return { ids: v?.ids || [], lastRun: v?.lastRun || 0 };
  } catch {
    return { ids: [], lastRun: 0 };
  }
}

export async function writeManaged(auth, state) {
  try {
    await AsyncStorage.setItem(keyOf(auth), JSON.stringify(state));
  } catch (e) {
    console.warn('[téléchargements intelligents] écriture impossible', e?.message);
  }
}

/** Séries suivies selon le réglage ('inprogress' ou 'favorites'). */
export async function followedSeriesIds(auth, scope) {
  if (scope === 'favorites') {
    return (await api.getFavoriteSeriesIds(auth.server, auth.token, auth.userId)).slice(0, MAX_SERIES);
  }
  const nextUp = await api.getNextUp(auth.server, auth.token, auth.userId);
  return [...new Set(nextUp.map((e) => e.SeriesId).filter(Boolean))].slice(0, MAX_SERIES);
}

// Demande de passage immédiat (fin d'une lecture).
const runListeners = new Set();
export function requestSmartDownloadsRun() {
  runListeners.forEach((l) => {
    try {
      l();
    } catch {}
  });
}
export function onSmartDownloadsRunRequested(listener) {
  runListeners.add(listener);
  return () => runListeners.delete(listener);
}
