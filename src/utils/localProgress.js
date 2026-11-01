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

// Écart toléré entre l'horloge du téléphone et celle du serveur (voir flush).
const CLOCK_MARGIN_MS = 2 * 60 * 1000;

// Date de la dernière lecture connue du serveur (ms), 0 si inconnue.
function serverPlayedAt(userData) {
  return userData?.LastPlayedDate ? Date.parse(userData.LastPlayedDate) || 0 : 0;
}

/**
 * La position du téléphone doit-elle l'emporter sur celle du serveur ?
 * Règle reprise de Lissen (chooseProgress), avec un filet de sécurité :
 *  - position EN ATTENTE d'envoi (hors ligne, serveur injoignable, ou serveur
 *    qui n'a pas gardé la position reçue) : elle gagne si elle est au moins
 *    aussi récente que la dernière lecture connue du serveur (marge de 2 min :
 *    le propre rapport de fin de l'app ne compte pas comme une lecture
 *    ailleurs) ;
 *  - position déjà REÇUE par le serveur : elle ne gagne que si le serveur n'a
 *    rien enregistré depuis (sa dernière lecture est nettement plus ANCIENNE
 *    que la copie du téléphone). C'est le cas d'un serveur qui a répondu
 *    « OK » sans garder la position. Si un autre appareil a lu après, le
 *    serveur l'emporte.
 * Sans données du serveur (hors ligne), la position locale reste.
 */
function localWins(serverUserData, local) {
  if (!local) return false;
  if (!serverUserData) return true;
  const serverAt = serverPlayedAt(serverUserData);
  if (local.pending) return serverAt <= local.savedAt + CLOCK_MARGIN_MS;
  // Une copie déjà reçue ne contredit jamais un « vu » du serveur.
  if (serverUserData.Played) return false;
  return serverAt + CLOCK_MARGIN_MS < local.savedAt;
}

/**
 * Statut EFFECTIF d'un élément (« vu », pourcentage commencé) : serveur et
 * téléphone fusionnés selon `localWins` (même règle que pickResumeTicks).
 * @returns {{ played: boolean, percent: number }} percent entre 0 et 100
 */
export function effectiveStatus(userData, runTimeTicks, local) {
  const serverPlayed = !!userData?.Played;
  const serverPct = typeof userData?.PlayedPercentage === 'number' ? userData.PlayedPercentage : 0;
  // `userData` absent ici = statut serveur inconnu (élément sans UserData) :
  // la position locale ne gagne que si elle est en attente.
  if (!local || (userData ? !localWins(userData, local) : !local.pending)) {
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
 * Position de reprise (en ticks), choisie par `localWins` : celle du serveur,
 * sauf position du téléphone encore en attente et plus récente.
 * `serverUserData` absent = hors ligne : position du téléphone.
 */
export function pickResumeTicks(serverUserData, local) {
  const serverTicks = serverUserData?.PlaybackPositionTicks || 0;
  if (!localWins(serverUserData, local)) return serverTicks;
  // Terminé (même si une position proche de la fin a été notée juste après) :
  // la prochaine lecture repart du début.
  return local.played ? 0 : local.ticks;
}

// Filet de sécurité après l'arrêt d'une lecture : délai avant de relire le
// serveur, écart toléré entre la position envoyée et celle qu'il a gardée.
const VERIFY_DELAY_MS = 3000;
const VERIFY_TOLERANCE_TICKS = 30 * api.TICKS_PER_SECOND;
// Seuils de reprise du serveur : sous `minPct` lus, ou pour une vidéo de moins
// de `minTicks`, il remet volontairement la position à zéro ; au-delà de
// `maxPct`, il marque l'élément vu. On ne le contredit pas. Lus sur le serveur
// (réglage « Reprendre » du tableau de bord, compte administrateur), sinon
// valeurs par défaut de Jellyfin (5 %, 90 %, 5 min).
let resumeRules = { minPct: 0.05, maxPct: 0.9, minTicks: 300 * api.TICKS_PER_SECOND };
const rulesByServer = new Map(); // serveur -> Promise (une lecture par serveur et par lancement)
function loadResumeRules(auth) {
  if (!auth?.server) return Promise.resolve();
  if (!rulesByServer.has(auth.server)) {
    rulesByServer.set(
      auth.server,
      api
        .getServerResumeRules(auth.server, auth.token)
        .then((r) => {
          if (r) resumeRules = r;
        })
        .catch(() => {
          rulesByServer.delete(auth.server); // réessai au prochain envoi
        })
    );
  }
  return rulesByServer.get(auth.server);
}

// Ce que Jellyfin ferait lui-même d'une position (seuils par défaut) :
// 'none' (sous 5 %, ou vidéo de moins de 5 min : remise à zéro), 'played'
// (au-delà de 90 % : marqué vu) ou 'resume'. Durée inconnue : 'resume'.
function serverRuleFor(ticks, runTimeTicks) {
  if (!(runTimeTicks > 0)) return 'resume';
  if (runTimeTicks < resumeRules.minTicks) return 'none';
  if (ticks < runTimeTicks * resumeRules.minPct) return 'none';
  if (ticks >= runTimeTicks * resumeRules.maxPct) return 'played';
  return 'resume';
}

/**
 * Vérifie, quelques secondes après l'arrêt d'une lecture, que le serveur a
 * VRAIMENT gardé la position qu'il a acceptée. Sinon (écart de plus de 30 s,
 * élément pas marqué vu), la copie du téléphone est marquée « à envoyer » et
 * envoyée tout de suite par l'écriture directe de la position (comme une
 * position prise hors ligne) : la reprise n'est plus perdue et l'élément
 * apparaît dans « Reprendre la lecture » partout.
 * Hors ligne au moment de vérifier : rien ; la copie locale reste.
 */
export async function verifyServerProgress(auth, itemId, ticks, runTimeTicks) {
  if (!auth || !itemId || !(ticks > 0)) return;
  await loadResumeRules(auth);
  if (runTimeTicks > 0) {
    if (runTimeTicks < resumeRules.minTicks) return;
    if (ticks < runTimeTicks * resumeRules.minPct) return;
  }
  await new Promise((resolve) => setTimeout(resolve, VERIFY_DELAY_MS));
  let sd;
  try {
    const items = await api.getItems(auth.server, auth.token, auth.userId, { Ids: itemId });
    sd = items?.[0]?.UserData;
  } catch {
    return;
  }
  if (!sd || sd.Played) return; // terminé côté serveur : rien à reprendre
  if (Math.abs((sd.PlaybackPositionTicks || 0) - ticks) <= VERIFY_TOLERANCE_TICKS) return;
  const c = await load();
  const e = c[itemId];
  // Une position plus récente a été notée entre-temps (relecture) : elle
  // suivra son propre chemin.
  if (!e || e.ticks !== Math.floor(ticks)) return;
  console.warn('[localProgress] position non gardée par le serveur, renvoi', itemId);
  if (!e.pending) {
    c[itemId] = { ...e, pending: true };
    notify();
    await persist();
  }
  await flushPendingProgress(auth);
}

/**
 * Renvoie au serveur les positions et les « vu » en attente du compte actif.
 *
 * Avant d'envoyer, le statut du serveur est relu (une requête par lot de 50) :
 * si le serveur a enregistré une lecture PLUS RÉCENTE que la position en
 * attente (un autre appareil a regardé entre-temps), c'est celle du serveur
 * qui est gardée — la position locale est oubliée au lieu de l'écraser (règle
 * pendingPushAction de Lissen).
 *
 * S'arrête au premier échec (serveur encore injoignable) ; on réessaiera au
 * prochain retour du réseau. Renvoie { sent, kept } : positions envoyées, et
 * positions abandonnées au profit du serveur.
 */
export async function flushPendingProgress(auth) {
  if (!auth || flushing) return { sent: 0, kept: 0 };
  flushing = true;
  let sent = 0;
  let kept = 0;
  try {
    await loadResumeRules(auth);
    const c = await load();
    const pending = Object.entries(c).filter(
      ([, e]) =>
        e.pending && !(e.server && (e.server !== auth.server || e.userId !== auth.userId))
    );
    if (!pending.length) return { sent, kept };

    // Statut actuel du serveur pour tous les éléments en attente.
    const serverData = {};
    const runTimes = {};
    try {
      const ids = pending.map(([id]) => id);
      for (let i = 0; i < ids.length; i += 50) {
        const items = await api.getItems(auth.server, auth.token, auth.userId, {
          Ids: ids.slice(i, i + 50).join(','),
        });
        for (const it of items) {
          if (!it?.Id) continue;
          serverData[it.Id] = it.UserData || null;
          runTimes[it.Id] = it.RunTimeTicks || 0;
        }
      }
    } catch (err) {
      console.warn('[localProgress] statut serveur illisible, envoi reporté', err?.message);
      return { sent, kept };
    }

    for (const [id, e] of pending) {
      const sd = serverData[id];
      // « Vu » / « non vu » déjà dans l'état voulu sur le serveur : rien à envoyer.
      const alreadyThere = (e.played && sd?.Played === true) || (e.unplayed && sd?.Played === false);
      // Un autre appareil a lu plus récemment : le serveur l'emporte. Marge de
      // 2 min : les propres rapports de l'app (fin de lecture envoyée juste
      // après le « vu » gardé ici) et un léger décalage d'horloge ne comptent
      // pas comme une lecture ailleurs.
      const serverNewer = serverPlayedAt(sd) > e.savedAt + CLOCK_MARGIN_MS;
      // Position : mêmes seuils que Jellyfin. Sous 5 % (ou vidéo courte) il
      // l'aurait remise à zéro : on ne la force pas (c'est ce qui faisait
      // revenir des épisodes vus avec quelques secondes). Au-delà de 90 % : vu.
      const rule = e.played || e.unplayed ? null : serverRuleFor(e.ticks, runTimes[id]);
      if (alreadyThere || serverNewer || rule === 'none') {
        if (c[id] && c[id].savedAt === e.savedAt) delete c[id];
        kept++;
        continue;
      }
      try {
        if (e.played || rule === 'played') {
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
    if (sent || kept) {
      notify();
      await persist();
    }
  } finally {
    flushing = false;
  }
  return { sent, kept };
}
