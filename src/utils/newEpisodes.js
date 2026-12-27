/**
 * Nouveaux épisodes arrivés sur le serveur depuis la dernière vérification.
 *
 * Utilisé au premier plan (annonce, section de l'accueil, téléchargement
 * automatique) ET par la tâche de fond (notification) : l'état est gardé
 * dans AsyncStorage, par compte, et relu à chaque vérification (la tâche de
 * fond peut tourner dans un autre processus que l'app).
 *
 * État d'un compte : {
 *   lastCheck : date d'ajout (serveur) du plus récent épisode déjà vu, ou null ;
 *   lastRun   : heure (téléphone) de la dernière vérification ;
 *   unseen    : épisodes à montrer sur l'accueil (« Nouveaux épisodes ») ;
 *   pending   : épisodes à télécharger automatiquement (identifiants).
 * }
 * La date de référence vient du SERVEUR (DateCreated), jamais de l'horloge du
 * téléphone : un décalage d'horloge ne fait ni manquer ni répéter d'épisode.
 * Première vérification : la date est seulement notée, rien n'est annoncé.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as api from '../api/jellyfin';

const PREFIX = 'jellyaccess.newEpisodes.';
export const MAX_UNSEEN = 100;
export const MAX_PENDING = 200;
export const FOREGROUND_MIN_MS = 30 * 60 * 1000; // au plus une vérification / 30 min au retour dans l'app

const EMPTY = { lastCheck: null, lastRun: 0, unseen: [], pending: [] };

export const accountKeyOf = (a) => (a ? `${a.server}|${a.userId}` : '');

// --- Fonctions pures (testées) ------------------------------------------------

/** Date ISO → millisecondes. Le serveur donne 7 décimales : on en garde 3. */
export function toMs(iso) {
  if (!iso || typeof iso !== 'string') return NaN;
  const clean = iso.replace(/(\.\d{3})\d+/, '$1');
  return Date.parse(clean);
}

/** Épisodes ajoutés STRICTEMENT après `sinceIso`. */
export function episodesSince(items, sinceIso) {
  const since = toMs(sinceIso);
  if (!Number.isFinite(since)) return [];
  return (items || []).filter((e) => toMs(e?.DateCreated) > since);
}

/** Date d'ajout la plus récente d'une liste (chaîne ISO du serveur), ou null. */
export function newestDate(items) {
  let best = null;
  let bestMs = -Infinity;
  for (const e of items || []) {
    const ms = toMs(e?.DateCreated);
    if (ms > bestMs) {
      bestMs = ms;
      best = e.DateCreated;
    }
  }
  return best;
}

/** Copie allégée d'un épisode (ce que l'accueil affiche). */
export function slimEpisode(e) {
  return {
    Id: e.Id,
    Name: e.Name,
    Type: 'Episode',
    SeriesId: e.SeriesId,
    SeriesName: e.SeriesName,
    SeasonId: e.SeasonId,
    SeasonName: e.SeasonName, // rangement par saison dans les téléchargements
    ParentIndexNumber: e.ParentIndexNumber,
    IndexNumber: e.IndexNumber,
    DateCreated: e.DateCreated,
    RunTimeTicks: e.RunTimeTicks,
    ImageTags: e.ImageTags,
    SeriesPrimaryImageTag: e.SeriesPrimaryImageTag,
    PrimaryImageAspectRatio: e.PrimaryImageAspectRatio,
    UserData: e.UserData,
  };
}

/** Nouveaux en tête, sans doublon, liste bornée. */
export function mergeUnseen(unseen, fresh, max = MAX_UNSEEN) {
  const seen = new Set();
  const out = [];
  for (const e of [...(fresh || []), ...(unseen || [])]) {
    if (!e?.Id || seen.has(e.Id)) continue;
    seen.add(e.Id);
    out.push(e);
  }
  return out.slice(0, max);
}

/** Regroupe par série puis saison, dans l'ordre d'arrivée. */
export function groupBySeason(episodes) {
  const groups = [];
  const byKey = new Map();
  for (const e of episodes || []) {
    const series = e.SeriesName || 'Série inconnue';
    const season = e.ParentIndexNumber;
    const k = `${e.SeriesId || series}|${season ?? ''}`;
    let g = byKey.get(k);
    if (!g) {
      g = { series, season, count: 0 };
      byKey.set(k, g);
      groups.push(g);
    }
    g.count += 1;
  }
  return groups;
}

const seasonText = (g) => (g.season != null ? `${g.series} saison ${g.season}` : g.series);

/**
 * Phrase d'annonce (et de notification), par exemple :
 *  « Nouvel épisode : Friends saison 2, épisode 5 »
 *  « 3 nouveaux épisodes : The Big Bang Theory saison 7, Friends saison 2 »
 *  « 12 nouveaux épisodes dans 5 séries »
 */
export function summarize(episodes) {
  const list = episodes || [];
  if (!list.length) return '';
  if (list.length === 1) {
    const e = list[0];
    const ep = e.IndexNumber != null ? `, épisode ${e.IndexNumber}` : '';
    return `Nouvel épisode : ${seasonText({ series: e.SeriesName || e.Name, season: e.ParentIndexNumber })}${ep}`;
  }
  const groups = groupBySeason(list);
  if (groups.length <= 3) {
    return `${list.length} nouveaux épisodes : ${groups.map(seasonText).join(', ')}`;
  }
  const series = new Set(list.map((e) => e.SeriesId || e.SeriesName)).size;
  return `${list.length} nouveaux épisodes dans ${series} séries`;
}

/** Vrai si une vérification au premier plan est due (limite de fréquence). */
export function foregroundCheckDue(lastRun, now = Date.now(), minMs = FOREGROUND_MIN_MS) {
  return !lastRun || now - lastRun >= minMs;
}

// --- État par compte (AsyncStorage + cache pour l'accueil) --------------------

const cache = new Map(); // clé de compte → état
let version = 0;
const listeners = new Set();
const checkListeners = new Set();
let running = null; // une seule vérification à la fois (même processus)

function notify() {
  version += 1;
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.warn('[nouveaux épisodes] abonné en erreur', e?.message);
    }
  });
}

async function readState(key) {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    const st = raw ? { ...EMPTY, ...JSON.parse(raw) } : { ...EMPTY };
    cache.set(key, st);
    return st;
  } catch (e) {
    console.warn('[nouveaux épisodes] lecture impossible', e?.message);
    return cache.get(key) || { ...EMPTY };
  }
}

async function writeState(key, st) {
  cache.set(key, st);
  notify();
  try {
    await AsyncStorage.setItem(PREFIX + key, JSON.stringify(st));
  } catch (e) {
    console.warn('[nouveaux épisodes] écriture impossible', e?.message);
  }
}

/** Abonnement (forme attendue par useSyncExternalStore). */
export function subscribeNewEpisodes(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getNewEpisodesVersion() {
  return version;
}

/** Épisodes « nouveaux » à montrer pour ce compte (cache ; chargé à la demande). */
export function getUnseenEpisodes(auth) {
  const key = accountKeyOf(auth);
  if (!key) return [];
  const st = cache.get(key);
  if (!st) {
    readState(key).then(notify);
    return [];
  }
  return st.unseen;
}

export async function removeUnseen(auth, itemId) {
  const key = accountKeyOf(auth);
  if (!key) return;
  const st = await readState(key);
  await writeState(key, { ...st, unseen: st.unseen.filter((e) => e.Id !== itemId) });
}

export async function clearUnseen(auth) {
  const key = accountKeyOf(auth);
  if (!key) return;
  const st = await readState(key);
  await writeState(key, { ...st, unseen: [] });
}

export async function getPendingDownloads(auth) {
  const key = accountKeyOf(auth);
  if (!key) return [];
  return (await readState(key)).pending;
}

export async function removePendingDownloads(auth, ids) {
  const key = accountKeyOf(auth);
  if (!key || !ids?.length) return;
  const drop = new Set(ids);
  const st = await readState(key);
  await writeState(key, { ...st, pending: st.pending.filter((id) => !drop.has(id)) });
}

export async function lastRunOf(auth) {
  const key = accountKeyOf(auth);
  return key ? (await readState(key)).lastRun : 0;
}

/** Demande une vérification immédiate (ex. : fin d'une actualisation des médiathèques). */
export function requestNewEpisodesCheck() {
  checkListeners.forEach((l) => {
    try {
      l();
    } catch {}
  });
}

export function onNewEpisodesCheckRequested(listener) {
  checkListeners.add(listener);
  return () => checkListeners.delete(listener);
}

/**
 * Vérifie les nouveaux épisodes d'un compte. Renvoie { first, fresh } :
 * `fresh` = épisodes nouveaux à annoncer (portée réglée : toutes les séries ou
 * favoris). Met aussi à jour la liste de l'accueil et, si le téléchargement
 * automatique est activé, la liste des épisodes à télécharger (séries
 * favorites uniquement). Lève une erreur si le serveur ne répond pas.
 */
export function runNewEpisodesCheck({ account, settings }) {
  if (running) return running;
  running = (async () => {
    const key = accountKeyOf(account);
    if (!key || !account.token) return { first: false, fresh: [] };
    const { server, token, userId } = account;
    const items = await api.getRecentEpisodes(server, token, userId);
    const st = await readState(key);
    const next = { ...st, lastRun: Date.now() };

    if (!st.lastCheck) {
      next.lastCheck = newestDate(items) || new Date().toISOString();
      await writeState(key, next);
      console.log('[nouveaux épisodes] première vérification : date de référence notée');
      return { first: true, fresh: [] };
    }

    const added = episodesSince(items, st.lastCheck);
    if (added.length) next.lastCheck = newestDate(added);

    const onlyFavorites = settings?.newEpisodesScope === 'favorites';
    const autoDownload = !!settings?.autoDownloadNewEpisodes;
    let favorites = null;
    if (added.length && (onlyFavorites || autoDownload)) {
      favorites = new Set(await api.getFavoriteSeriesIds(server, token, userId));
    }
    const scoped = onlyFavorites ? added.filter((e) => favorites.has(e.SeriesId)) : added;
    const known = new Set(st.unseen.map((e) => e.Id));
    const fresh = scoped.filter((e) => !known.has(e.Id)).map(slimEpisode);
    next.unseen = mergeUnseen(st.unseen, fresh);
    if (autoDownload && favorites) {
      const ids = added.filter((e) => favorites.has(e.SeriesId)).map((e) => e.Id);
      next.pending = [...new Set([...st.pending, ...ids])].slice(-MAX_PENDING);
    }
    await writeState(key, next);
    console.log(
      `[nouveaux épisodes] ${added.length} ajouté(s), ${fresh.length} à annoncer, ${next.pending.length} à télécharger`
    );
    return { first: false, fresh };
  })().finally(() => {
    running = null;
  });
  return running;
}
