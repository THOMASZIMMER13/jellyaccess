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
      });
  }
  await loading;
  return cache;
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
 * @param opts.pending vrai si le serveur ne l'a pas reçue
 * @param opts.played  vrai si l'épisode vient de se terminer
 * @param opts.auth    compte actif (pour renvoyer au bon serveur plus tard)
 */
export async function saveLocalProgress(itemId, ticks, { pending = false, played = false, auth } = {}) {
  if (!itemId) return;
  const c = await load();
  const prev = c[itemId];
  // Un « vu » pas encore transmis ne doit pas être effacé par une position
  // enregistrée ensuite (relecture de la fin, par exemple).
  const keepPlayed = !!(prev && prev.pending && prev.played);
  c[itemId] = {
    ticks: Math.max(0, Math.floor(ticks || 0)),
    savedAt: Date.now(),
    played: played || keepPlayed,
    pending: pending || keepPlayed,
    server: auth?.server || prev?.server || null,
    userId: auth?.userId || prev?.userId || null,
  };
  prune();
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
    if (sent) await persist();
  } finally {
    flushing = false;
  }
  return sent;
}
