/**
 * Positions de lecture enregistrées SUR LE TÉLÉPHONE.
 *
 * Pourquoi : hors ligne, les rapports de progression envoyés à Jellyfin
 * échouent ; sans copie locale, la reprise de lecture serait perdue. Chaque
 * position est donc toujours gardée ici, et marquée « à envoyer » quand le
 * serveur ne l'a pas reçue. Dès que le serveur répond à nouveau,
 * `flushPendingProgress` lui renvoie tout ce qui est en attente.
 *
 * Format (une seule clé AsyncStorage, petite) :
 *   { [itemId]: { ticks, savedAt, played, pending, server, userId } }
 *   - ticks   : position en ticks Jellyfin (1 s = 10 000 000)
 *   - savedAt : date d'enregistrement (ms, horloge du téléphone)
 *   - played  : épisode terminé (à marquer « vu » sur le serveur)
 *   - pending : le serveur n'est pas à jour
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as api from '../api/jellyfin';

const KEY = 'jellyaccess.progress';
// Au-delà, on oublie les plus anciennes positions déjà envoyées au serveur.
const MAX_ENTRIES = 500;

let cache = null;
let loading = null;
let writeChain = Promise.resolve();
let flushing = false;

// Abonnés (cartes, fiche) : prévenus à chaque changement, pour que le statut
// « vu / commencé » affiché suive la position gardée sur le téléphone.
const listeners = new Set();
// Numéro de version, augmenté à chaque changement : permet à un écran qui
// affiche PLUSIEURS éléments (liste d'épisodes) de se re-rendre d'un coup.
let version = 0;
export function getLocalProgressVersion() {
  return version;
}
function notify() {
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.warn('[localProgress] abonné en erreur', e?.message);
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
      .catch((e) => {
        console.warn('[localProgress] lecture impossible', e?.message);
        cache = {};
      })
      .finally(notify); // les cartes affichées avant le chargement se mettent à jour
  }
  await loading;
  return cache;
}

/** Abonnement aux changements (forme attendue par useSyncExternalStore). */
export function subscribeLocalProgress(listener) {
  listeners.add(listener);
  if (!cache) load(); // premier abonné : charge le cache
  return () => listeners.delete(listener);
}

/** Lecture synchrone : l'entrée d'un élément, ou null (cache pas encore chargé). */
export function peekLocalProgress(itemId) {
  return (cache && itemId && cache[itemId]) || null;
}

/**
 * Statut EFFECTIF d'un élément (« vu », pourcentage commencé), en fusionnant le
 * serveur et le téléphone selon la même règle que pickResumeTicks : la position
 * locale l'emporte si elle n'a pas encore été envoyée, ou si elle est plus
 * récente que la dernière lecture connue du serveur.
 * @returns {{ played: boolean, percent: number }} percent entre 0 et 100
 */
export function effectiveStatus(userData, runTimeTicks, local) {
  const serverPlayed = !!userData?.Played;
  const serverPct = typeof userData?.PlayedPercentage === 'number' ? userData.PlayedPercentage : 0;
  if (!local) return { played: serverPlayed, percent: serverPlayed ? 0 : serverPct };
  const serverAt = userData?.LastPlayedDate ? Date.parse(userData.LastPlayedDate) || 0 : 0;
  if (!local.pending && local.savedAt <= serverAt) {
    return { played: serverPlayed, percent: serverPlayed ? 0 : serverPct };
  }
  if (local.played) return { played: true, percent: 0 };
  if (local.unplayed) return { played: false, percent: 0 };
  const pct = runTimeTicks > 0 ? Math.min(100, (local.ticks / runTimeTicks) * 100) : 0;
  return { played: false, percent: pct };
}

/**
 * Oublie la position locale d'un élément : après un « vu » / « non vu » choisi
 * À LA MAIN et accepté par le serveur, une ancienne position ne doit pas le
 * contredire.
 */
export async function forgetLocalProgress(itemId) {
  if (!itemId) return;
  const c = await load();
  if (!c[itemId]) return;
  delete c[itemId];
  notify();
  await persist();
}

// Écritures en série : la dernière écrite est toujours la plus récente.
function persist() {
  const snapshot = JSON.stringify(cache);
  writeChain = writeChain
    .then(() => AsyncStorage.setItem(KEY, snapshot))
    .catch((e) => console.warn('[localProgress] écriture impossible', e?.message));
  return writeChain;
}

function prune() {
  const ids = Object.keys(cache);
  if (ids.length <= MAX_ENTRIES) return;
  ids
    .filter((id) => !cache[id].pending)
    .sort((a, b) => cache[a].savedAt - cache[b].savedAt)
    .slice(0, ids.length - MAX_ENTRIES)
    .forEach((id) => delete cache[id]);
}

export async function getLocalProgress(itemId) {
  const c = await load();
  return c[itemId] || null;
}

/**
 * Enregistre une position.
 * @param opts.pending  vrai si le serveur ne l'a pas reçue
 * @param opts.played   vrai si l'épisode vient de se terminer (ou marqué vu)
 * @param opts.unplayed vrai si marqué « non vu » à la main (hors ligne) :
 *                      sera transmis au serveur au retour du réseau
 * @param opts.auth     compte actif (pour renvoyer au bon serveur plus tard)
 */
export async function saveLocalProgress(
  itemId,
  ticks,
  { pending = false, played = false, unplayed = false, auth } = {}
) {
  if (!itemId) return;
  const c = await load();
  const prev = c[itemId];
  // Un « vu » pas encore transmis ne doit pas être effacé par une position
  // enregistrée ensuite (relecture de la fin, par exemple) — sauf par un
  // « non vu » choisi explicitement.
  const keepPlayed = !unplayed && !!(prev && prev.pending && prev.played);
  c[itemId] = {
    ticks: Math.max(0, Math.floor(ticks || 0)),
    savedAt: Date.now(),
    played: !unplayed && (played || keepPlayed),
    unplayed: !!unplayed,
    pending: pending || keepPlayed,
    server: auth?.server || prev?.server || null,
    userId: auth?.userId || prev?.userId || null,
  };
  prune();
  notify();
  await persist();
}

/**
 * Position de reprise (en ticks) : la plus RÉCENTE entre celle du serveur et
 * celle du téléphone. `serverUserData` absent = hors ligne.
 */
export function pickResumeTicks(serverUserData, local) {
  const serverTicks = serverUserData?.PlaybackPositionTicks || 0;
  if (!local) return serverTicks;
  const serverAt = serverUserData?.LastPlayedDate ? Date.parse(serverUserData.LastPlayedDate) || 0 : 0;
  if (!serverUserData || local.savedAt > serverAt) {
    // Terminé (même si une position proche de la fin a été notée juste après) :
    // la prochaine lecture repart du début.
    return local.played ? 0 : local.ticks;
  }
  return serverTicks;
}

/**
 * Renvoie au serveur les positions et les « vu » en attente du compte actif.
 * S'arrête au premier échec (serveur encore injoignable) ; on réessaiera plus
 * tard. Renvoie le nombre d'éléments transmis.
 */
export async function flushPendingProgress(auth) {
  if (!auth || flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    const c = await load();
    for (const [id, e] of Object.entries(c)) {
      if (!e.pending) continue;
      if (e.server && (e.server !== auth.server || e.userId !== auth.userId)) continue;
      try {
        if (e.played) {
          await api.setPlayed(auth.server, auth.token, auth.userId, id, true);
        } else if (e.unplayed) {
          await api.setPlayed(auth.server, auth.token, auth.userId, id, false);
        } else {
          await api.setPlaybackPosition(auth.server, auth.token, auth.userId, id, e.ticks, e.savedAt);
        }
      } catch (err) {
        console.warn('[localProgress] envoi différé impossible', id, err?.message);
        break;
      }
      // Ne lever « pending » que si rien de plus récent n'a été enregistré entre-temps.
      if (c[id] && c[id].savedAt === e.savedAt) c[id] = { ...c[id], pending: false };
      sent++;
    }
    if (sent) {
      notify();
      await persist();
    }
  } finally {
    flushing = false;
  }
  return sent;
}
