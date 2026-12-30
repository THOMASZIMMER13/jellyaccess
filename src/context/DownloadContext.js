/**
 * Contexte des téléchargements hors-ligne.
 *
 * Moteur : @kesha-antonov/react-native-background-downloader. Les transferts se
 * font dans un service système (Android DownloadManager / iOS NSURLSession) :
 * ils CONTINUENT quand l'app passe en arrière-plan ou est fermée, et sont
 * ré-attachés au redémarrage (getExistingDownloadTasks). La liste des éléments
 * terminés est persistée dans AsyncStorage.
 *
 * DEUX canaux, pour que la progression ne fasse pas re-rendre toute l'app :
 *  - `useDownloads()` : contexte principal STABLE (liste, pauses, actions,
 *    `activeIds` et `activeItems` — l'élément de chaque tâche en cours, pour la
 *    nommer). Il ne change qu'au début / à la fin d'une tâche.
 *  - `DownloadProgressContext` : un petit magasin à abonnement pour la
 *    progression en temps réel, bridée (≥ 1 % et au plus 1 fois par seconde
 *    par tâche). On s'y abonne avec `useItemProgress(id)` (un seul élément :
 *    seul le composant qui l'affiche se re-rend) ou `useAllDownloadProgress()`
 *    (onglet Téléchargements).
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import {
  createDownloadTask,
  getExistingDownloadTasks,
  completeHandler,
  setConfig,
  directories,
} from '@kesha-antonov/react-native-background-downloader';
import * as api from '../api/jellyfin';
import { useAuth } from './AuthContext';
import { useSettings } from './SettingsContext';
import { reconcileFromServer } from '../utils/statusStore';
import { shouldRefresh } from '../utils/freshness';
import { announce } from '../utils/announce';
import { createEta } from '../utils/downloadEta';
import { applyRemembered, rememberedTracks } from '../utils/seriesTracks';
import { frenchSeasonName } from '../utils/mediaUtils';
import {
  pickNext,
  isRetryable,
  rebase,
  clampParallel,
  DEFAULT_MAX_PARALLEL,
  RETRY_DELAY_MS,
  MAX_RETRIES,
  QUEUED,
  isStaleActive,
} from '../utils/downloadQueue';

const DownloadContext = createContext(null);
const DownloadProgressContext = createContext(null);
const KEY = 'jellyaccess.downloads';
// File d'attente des téléchargements pas encore démarrés (sans jeton).
const QUEUE_KEY = 'jellyaccess.downloadQueue';

// Bridage de la progression publiée vers l'interface.
const MIN_STEP = 0.01; // 1 %
const MIN_INTERVAL_MS = 1000; // au plus une fois par seconde par tâche

function logWarn(what, e) {
  console.warn(`[downloads] ${what}`, e?.message);
}

// Magasin de progression : { [itemId]: 0..1, ou -1 si la taille est inconnue }.
// Mises à jour immuables (nouvel objet à chaque changement) pour que
// useSyncExternalStore détecte les changements par simple comparaison.
function createProgressStore() {
  const eta = createEta(); // vitesses, pour le temps restant
  let values = {};
  const listeners = new Set();
  const notify = () => listeners.forEach((l) => l());
  return {
    get: (id) => values[id],
    getAll: () => values,
    sample: eta.update, // chaque mesure, sans le bridage de l'affichage
    rate: eta.rate,
    set(id, v) {
      if (!(v >= 0)) eta.remove(id); // en attente, ou taille inconnue
      if (values[id] === v) return;
      values = { ...values, [id]: v };
      notify();
    },
    remove(id) {
      eta.remove(id);
      if (!(id in values)) return;
      const next = { ...values };
      delete next[id];
      values = next;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// Dossier système où la lib écrit les fichiers (chemin « nu », sans file://).
// Repli sur le dossier documents d'expo si la constante native n'est pas prête.
const BASE =
  (directories && directories.documents) ||
  (FileSystem.documentDirectory || '').replace(/^file:\/\//, '').replace(/\/$/, '');

// Chemin de destination (nu) passé à la lib, et URI file:// pour expo-file-system
// (lecture / taille / suppression) et pour la lecture vidéo.
function destForId(id) {
  return `${BASE}/${id}.mp4`;
}
function toFileUri(p) {
  if (!p) return p;
  return p.startsWith('file://') ? p : `file://${p}`;
}

// --- Propriétaire d'un téléchargement (compte + serveur) ---
// Chaque entrée enregistrée porte `owners` : les comptes { server, userId }
// auxquels elle appartient. Un même élément du MÊME serveur téléchargé par deux
// comptes partage un seul fichier (même contenu, même chemin), d'où une liste.
function normalizeServer(s) {
  return String(s || '').trim().toLowerCase().replace(/\/+$/, '');
}
function ownerOf(auth) {
  return auth?.server && auth?.userId
    ? { server: normalizeServer(auth.server), userId: auth.userId }
    : null;
}
function sameOwner(a, b) {
  return !!a && !!b && a.server === b.server && a.userId === b.userId;
}
function belongsTo(entry, owner) {
  return !!owner && (entry?.owners || []).some((o) => sameOwner(o, owner));
}
function withOwner(owners, owner) {
  const list = owners || [];
  if (!owner || list.some((o) => sameOwner(o, owner))) return list;
  return [...list, owner];
}

// Pendant le transfert, la lib écrit dans « <destination>.tmp » (TempFileUtils
// côté Android) et ne le renomme en .mp4 qu'à la fin : les deux sont effacés.
async function deletePartialFiles(id) {
  const base = toFileUri(destForId(id));
  for (const uri of [base, `${base}.tmp`]) {
    try {
      await FileSystem.deleteAsync(uri, { idempotent: true });
    } catch (e) {
      logWarn(`suppression du fichier partiel impossible (${id})`, e);
    }
  }
}

// Nettoyage des fichiers orphelins au démarrage (voir purgeOrphans).
// Seuls NOS fichiers sont candidats : identifiant Jellyfin (32 caractères
// hexadécimaux) + .mp4, ou .mp4.tmp pour un transfert interrompu.
const OWN_FILE_RE = /^([0-9a-f]{32})\.mp4(\.tmp)?$/i;
const ORPHAN_DELAY_MS = 15000; // délai de grâce après le démarrage
const RECENT_FILE_MS = 10 * 60 * 1000; // fichier modifié récemment : jamais touché

// Statut de visionnage gardé avec un téléchargement (vu, position, favori) :
// de quoi dire « vu » ou « commencé » dans l'onglet Téléchargements, même
// hors ligne.
function slimUserData(ud) {
  if (!ud) return undefined;
  return {
    Played: !!ud.Played,
    PlayedPercentage: ud.PlayedPercentage,
    PlaybackPositionTicks: ud.PlaybackPositionTicks || 0,
    IsFavorite: !!ud.IsFavorite,
    LastPlayedDate: ud.LastPlayedDate || null,
  };
}

// Taille lisible pour une annonce : « 2,4 Go », « 850 Mo ».
function gigas(bytes) {
  const go = bytes / 1024 ** 3;
  if (go >= 1) return `${go.toFixed(1).replace('.', ',')} Go`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} Mo`;
}

// Résumé gardé avec le téléchargement (fiche hors ligne), borné pour ne pas
// alourdir la liste enregistrée.
const OVERVIEW_MAX = 1000;
function slimOverview(text) {
  if (typeof text !== 'string') return '';
  return text.length > OVERVIEW_MAX ? `${text.slice(0, OVERVIEW_MAX - 1)}…` : text;
}

function slimItem(item) {
  return {
    Id: item.Id,
    Name: item.Name,
    Type: item.Type,
    SeriesId: item.SeriesId,
    SeriesName: item.SeriesName,
    // Même nom de saison partout (« Season 2 » → « Saison 2 ») ; tiré du numéro
    // si le nom manque, pour le rangement par saison.
    SeasonName:
      frenchSeasonName(item.SeasonName) ||
      (item.ParentIndexNumber > 0 ? `Saison ${item.ParentIndexNumber}` : undefined),
    ParentIndexNumber: item.ParentIndexNumber,
    IndexNumber: item.IndexNumber,
    RunTimeTicks: item.RunTimeTicks,
    ImageTags: item.ImageTags,
    Overview: slimOverview(item.Overview),
    UserData: slimUserData(item.UserData),
  };
}

// Le statut de visionnage dépend du COMPTE (un fichier peut être partagé par
// deux comptes d'un même serveur) : il est rangé par compte dans l'entrée
// (`userData[clé du compte]`), jamais dans l'élément commun.
function ownerKey(owner) {
  return owner ? `${owner.server}|${owner.userId}` : '';
}

// Textes de la notification Android du téléchargeur (anglais par défaut).
const NOTIFICATION_TEXTS = {
  downloadTitle: 'Téléchargement',
  downloadStarting: 'Démarrage du téléchargement…',
  downloadProgress: 'Téléchargement… {progress} %',
  downloadPaused: 'En pause',
  downloadFinished: 'Téléchargement terminé',
  downloadCancel: 'Annuler',
  groupTitle: 'Téléchargements',
  groupText: '{count} téléchargement(s) en cours',
};

// Titre affiché dans la notification système pour un élément :
// « Série — S01E03 — Titre » (ou « Série — Épisode 3 — Titre » sans numéro de
// saison), le titre seul pour un film. Calculé sur l'élément COMPLET (le résumé
// enregistré n'a pas ParentIndexNumber).
const pad2 = (n) => String(n).padStart(2, '0');
function notificationTitleFor(item) {
  const name = item?.Name || 'Téléchargement';
  if (item?.Type !== 'Episode' || !item.SeriesName) return name;
  let ep = '';
  if (item.ParentIndexNumber != null && item.IndexNumber != null) {
    ep = `S${pad2(item.ParentIndexNumber)}E${pad2(item.IndexNumber)}`;
  } else if (item.IndexNumber != null) {
    ep = `Épisode ${item.IndexNumber}`;
  }
  return [item.SeriesName, ep, name].filter(Boolean).join(' — ');
}

// Élément associé à une tâche native (métadonnées enregistrées à sa création).
function itemFromTask(task) {
  return task.metadata?.item || task.metadata || { Id: task.id, Name: 'Téléchargement' };
}

export function DownloadProvider({ children }) {
  const { auth } = useAuth();
  // Réglage « Décoder le son sur le téléphone » (Dolby, DTS, TrueHD) : décide
  // si un MKV peut être téléchargé tel quel (voir api.canKeepOriginalForDownload).
  const { settings } = useSettings();
  const dolbyRef = useRef(settings?.localAudioDecoding !== false);
  dolbyRef.current = settings?.localAudioDecoding !== false;
  // Réglage « audiodescription » : piste gardée quand le serveur convertit.
  const adRef = useRef(!!settings?.preferAudioDescription);
  adRef.current = !!settings?.preferAudioDescription;
  // Réglage « Télécharger le son seul » : MP3 léger au lieu de la vidéo.
  const audioOnlyRef = useRef(!!settings?.audioOnlyDownloads);
  audioOnlyRef.current = !!settings?.audioOnlyDownloads;
  // downloads : liste COMPLÈTE, tous comptes confondus —
  // { [itemId]: { item, localUri, sizeBytes, status, owners: [{ server, userId }] } }.
  // Seules les entrées du compte actif sont exposées à l'app (voir `visible`).
  const [downloads, setDownloads] = useState({});
  // Liste à jour, lue par le nettoyage des orphelins (tâche asynchrone différée).
  const downloadsRef = useRef(downloads);
  downloadsRef.current = downloads;
  // Vrai une fois la liste enregistrée lue avec succès (rattachement des anciens
  // téléchargements au compte actif).
  const [listLoaded, setListLoaded] = useState(false);
  // Compte actif, normalisé : propriétaire des nouveaux téléchargements.
  const owner = useMemo(() => ownerOf(auth), [auth]);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  // Identifiants en cours de téléchargement (change au début / à la fin seulement).
  const [activeIds, setActiveIds] = useState([]);
  // Élément (réduit) de chaque tâche en cours : sert à NOMMER la tâche dans
  // l'onglet Téléchargements. Même rythme que activeIds (début / fin).
  const [activeItems, setActiveItems] = useState({}); // { [itemId]: item }
  const [paused, setPaused] = useState({}); // { [itemId]: item } (en mémoire)
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const activeRef = useRef(new Set()); // garde synchrone contre les doublons
  // Taille estimée (octets) des téléchargements lancés et pas encore finis :
  // réservée lors de la vérification d'espace des suivants.
  const estimatesRef = useRef(new Map());
  const tasksRef = useRef(new Map()); // itemId -> task (pause / reprise / annulation)
  const storeRef = useRef(null);
  if (!storeRef.current) storeRef.current = createProgressStore();
  const store = storeRef.current;
  const lastPubRef = useRef(new Map()); // itemId -> { v, at } (bridage)

  // ---- File d'attente gérée par l'app (voir utils/downloadQueue.js) ----
  // Travaux en attente (pas encore confiés au système), dans l'ordre.
  const queueRef = useRef([]);
  // Travail de chaque téléchargement lancé par l'app (file, en cours, en
  // pause) : sert au nouvel essai automatique et à la reprise.
  const jobsRef = useRef(new Map()); // itemId -> job
  // Tâches natives en cours de transfert (hors pause).
  const runningRef = useRef(new Set());
  const lastStartRef = useRef(0);
  const pumpTimerRef = useRef(null);
  const authRef = useRef(auth);
  authRef.current = auth;
  const limitRef = useRef(DEFAULT_MAX_PARALLEL);
  limitRef.current = clampParallel(settings?.maxParallelDownloads ?? DEFAULT_MAX_PARALLEL);
  const pumpRef = useRef(() => {});

  // File enregistrée SANS jeton (il est relu sur le compte au démarrage).
  const persistQueue = useCallback(() => {
    AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queueRef.current)).catch((e) =>
      logWarn('enregistrement de la file impossible', e)
    );
  }, []);

  // Mise à jour FONCTIONNELLE obligatoire : pendant un téléchargement de saison,
  // les finalisations s'enchaînent ; fusionner à partir d'une copie figée
  // écraserait les épisodes déjà enregistrés. On part toujours de l'état récent.
  const updateDownloads = useCallback((updater) => {
    setDownloads((prev) => {
      const next = updater(prev);
      AsyncStorage.setItem(KEY, JSON.stringify(next)).catch((e) =>
        logWarn('enregistrement de la liste impossible', e)
      );
      return next;
    });
  }, []);

  // Affiche une tâche comme « en cours » (progression initiale publiée tout de suite).
  const markActive = useCallback(
    (itemId, initial, item) => {
      setActiveIds((ids) => (ids.includes(itemId) ? ids : [...ids, itemId]));
      if (item) setActiveItems((m) => (m[itemId] === item ? m : { ...m, [itemId]: item }));
      lastPubRef.current.set(itemId, { v: initial, at: Date.now() });
      store.set(itemId, initial);
    },
    [store]
  );

  // Retire une tâche de l'affichage « en cours » (pause : la tâche existe encore).
  const unmarkActive = useCallback(
    (itemId) => {
      setActiveIds((ids) => (ids.includes(itemId) ? ids.filter((i) => i !== itemId) : ids));
      setActiveItems((m) => {
        if (!(itemId in m)) return m;
        const next = { ...m };
        delete next[itemId];
        return next;
      });
      lastPubRef.current.delete(itemId);
      store.remove(itemId);
    },
    [store]
  );

  // Tâche terminée, échouée ou annulée : plus rien à suivre.
  const clearActive = useCallback(
    (itemId) => {
      activeRef.current.delete(itemId);
      estimatesRef.current.delete(itemId);
      tasksRef.current.delete(itemId);
      unmarkActive(itemId);
    },
    [unmarkActive]
  );

  // Enregistre un élément terminé, au nom du compte qui l'a LANCÉ (`taskOwner`,
  // lu dans les métadonnées de la tâche) ; à défaut, le compte actif.
  const finalizeDone = useCallback(
    async (itemId, item, location, taskOwner) => {
      const localUri = toFileUri(location || destForId(itemId));
      let size = 0;
      try {
        const info = await FileSystem.getInfoAsync(localUri);
        size = info.size || 0;
      } catch (e) {
        logWarn('taille du fichier inconnue', e);
      }
      const own = taskOwner || ownerRef.current;
      // Le statut de visionnage connu au lancement est rangé au nom du compte.
      const { UserData, ...common } = slimItem(item);
      updateDownloads((prev) => ({
        ...prev,
        [itemId]: {
          item: common,
          localUri,
          sizeBytes: size,
          status: 'done',
          owners: withOwner(prev[itemId]?.owners, own),
          userData: UserData
            ? { ...(prev[itemId]?.userData || {}), [ownerKey(own)]: UserData }
            : prev[itemId]?.userData,
        },
      }));
    },
    [updateDownloads]
  );

  // Branche les callbacks d'une tâche (création OU ré-attachement au démarrage).
  const wireTask = useCallback(
    (task, fallbackItem) => {
      const id = task.id;
      const item = fallbackItem || itemFromTask(task);
      tasksRef.current.set(id, task);
      activeRef.current.add(id);
      task
        .progress(({ bytesDownloaded, bytesTotal }) => {
          // Bridage : on ne publie qu'un changement d'au moins 1 %, au plus une
          // fois par seconde ; « taille inconnue » n'est publié qu'une fois.
          const v = bytesTotal > 0 ? bytesDownloaded / bytesTotal : -1;
          const last = lastPubRef.current.get(id);
          const now = Date.now();
          store.sample(id, v, now);
          if (last) {
            if (v < 0 && last.v < 0) return;
            if (v >= 0 && last.v >= 0 && (Math.abs(v - last.v) < MIN_STEP || now - last.at < MIN_INTERVAL_MS)) {
              return;
            }
          }
          lastPubRef.current.set(id, { v, at: now });
          store.set(id, v);
        })
        .done(({ location }) => {
          finalizeDone(id, item, location, task.metadata?.owner || null);
          runningRef.current.delete(id);
          jobsRef.current.delete(id);
          clearActive(id);
          pumpRef.current();
          announce(`${item.Name || 'Téléchargement'} terminé`);
          try {
            completeHandler(id);
          } catch (e) {
            logWarn('fin de tâche non signalée au système', e);
          }
        })
        .error(({ error, errorCode } = {}) => {
          runningRef.current.delete(id);
          // Fichier partiel inutile : effacé tout de suite (.mp4 et .mp4.tmp).
          deletePartialFiles(id);
          logWarn(`téléchargement en échec (${id}, code ${errorCode})`, { message: error });
          // Échec passager (serveur, réseau) : un nouvel essai dans 30 s, sans
          // annoncer d'échec. Le téléchargement reste affiché « en attente ».
          const job = jobsRef.current.get(id);
          if (job && (job.attempts || 0) < MAX_RETRIES && isRetryable(errorCode, error)) {
            job.attempts = (job.attempts || 0) + 1;
            job.notBefore = Date.now() + RETRY_DELAY_MS;
            tasksRef.current.delete(id);
            queueRef.current.unshift(job);
            persistQueue();
            store.set(id, QUEUED);
            console.log(`[downloads] nouvel essai dans 30 s (${id})`);
            pumpRef.current();
            return;
          }
          jobsRef.current.delete(id);
          clearActive(id);
          pumpRef.current();
          // Disque plein : 1006 = DownloadManager.ERROR_INSUFFICIENT_SPACE ;
          // téléchargeur interne : message ENOSPC / « No space left on device ».
          const noSpace =
            errorCode === 1006 || /INSUFFICIENT_SPACE|ENOSPC|No space left/i.test(String(error || ''));
          announce(
            noSpace
              ? `Espace de stockage insuffisant : ${item.Name || 'le téléchargement'} n'a pas pu être téléchargé`
              : `Échec du téléchargement de ${item.Name || ''}`.trim()
          );
        });
    },
    [finalizeDone, clearActive, store, persistQueue]
  );

  // Un travail ne démarre qu'avec le jeton de SON compte (compte actif).
  const canStartJob = useCallback((job) => {
    const a = authRef.current;
    if (!a?.token) return false;
    return !job.owner || sameOwner(ownerOf(a), job.owner);
  }, []);

  // Confie un travail de la file au système (tâche native) et le démarre.
  const startJob = useCallback(
    (job) => {
      const a = authRef.current;
      const url = rebase(job.url, job.base, api.baseFor(job.server || a.server));
      const task = createDownloadTask({
        id: job.id,
        url,
        // Jeton en en-tête (gardé par la lib pour les reprises après pause).
        headers: api.mediaHeaders(a.token),
        destination: job.destination,
        // notificationTitle : lu par la lib Android pour titrer la notification.
        // owner : compte qui LANCE le téléchargement (reste le propriétaire même
        // si l'on change de compte avant la fin, ou après un redémarrage).
        metadata: { item: job.item, notificationTitle: job.notificationTitle, owner: job.owner },
      });
      wireTask(task, job.item);
      runningRef.current.add(job.id);
      store.set(job.id, -1);
      task.start();
    },
    [wireTask, store]
  );

  // Démarre ce qui peut l'être (places libres, 3 s entre deux démarrages).
  pumpRef.current = () => {
    clearTimeout(pumpTimerRef.current);
    pumpTimerRef.current = null;
    for (;;) {
      const r = pickNext(queueRef.current, {
        running: runningRef.current.size,
        limit: limitRef.current,
        now: Date.now(),
        lastStart: lastStartRef.current,
        canStart: canStartJob,
      });
      if (r.wait != null) {
        pumpTimerRef.current = setTimeout(() => pumpRef.current(), r.wait + 50);
        return;
      }
      if (r.index == null) return;
      const [job] = queueRef.current.splice(r.index, 1);
      persistQueue();
      lastStartRef.current = Date.now();
      try {
        startJob(job);
      } catch (e) {
        logWarn(`démarrage du téléchargement impossible (${job.id})`, e);
        jobsRef.current.delete(job.id);
        runningRef.current.delete(job.id);
        clearActive(job.id);
        announce(`Échec du téléchargement de ${job.item?.Name || ''}`.trim());
      }
    }
  };

  // Compte changé, nombre simultané modifié : la file repart.
  const maxParallel = limitRef.current;
  useEffect(() => {
    pumpRef.current();
  }, [auth, maxParallel]);

  useEffect(() => () => clearTimeout(pumpTimerRef.current), []);

  useEffect(() => {
    // Réglages globaux : file d'attente sérielle (un transcodage ffmpeg à la fois
    // sur le NAS) + notification système Android pour garder le service vivant.
    try {
      setConfig({
        // La file de l'app décide ; la lib n'est qu'un garde-fou.
        maxParallelDownloads: 4,
        showNotificationsEnabled: true,
        showCompletionNotification: false,
        // Textes de la notification système en français (la lib les passe par
        // la config de regroupement, même regroupement désactivé).
        notificationsGrouping: { enabled: false, texts: NOTIFICATION_TEXTS },
      });
    } catch (e) {
      logWarn('configuration du téléchargeur impossible', e);
    }

    let cancelled = false;
    let purgeTimer = null;

    // Liste des téléchargements terminés (protégée : une liste abîmée ne doit
    // pas planter l'app, on repart d'une liste vide). Renvoie la liste LUE, ou
    // null si elle est illisible (aucun nettoyage alors).
    async function readSaved() {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        const saved = raw ? JSON.parse(raw) : {};
        if (raw && !cancelled) setDownloads(saved);
        if (!cancelled) setListLoaded(true);
        return saved;
      } catch (e) {
        logWarn('lecture de la liste impossible', e);
        return null;
      }
    }

    // Ré-attache les tâches natives lancées avant la fermeture de l'app, selon
    // leur état. Renvoie les tâches, ou null en cas d'échec (aucun nettoyage).
    async function reattachTasks() {
      try {
        const existing = await getExistingDownloadTasks();
        existing.forEach((task) => {
          // L'élément vient des métadonnées enregistrées avec la tâche.
          const item = itemFromTask(task);
          if (task.state === 'PAUSED') {
            // En pause : rangée dans « En pause » (pas « en cours » à 0 %), et
            // branchée pour que « Reprendre » utilise la vraie tâche native.
            wireTask(task, item);
            setPaused((p) => ({ ...p, [task.id]: item }));
          } else if (task.state === 'FAILED' || task.state === 'STOPPED') {
            // Terminée sans fichier exploitable : rien à suivre, partiel effacé.
            deletePartialFiles(task.id);
          } else {
            markActive(task.id, 0, item);
            wireTask(task, item);
            runningRef.current.add(task.id);
          }
        });
        return existing;
      } catch (e) {
        logWarn('ré-attachement des tâches impossible', e);
        announce('Impossible de retrouver les téléchargements en cours');
        return null;
      }
    }

    (async () => {
      const [saved, existing] = await Promise.all([readSaved(), reattachTasks()]);
      // File d'attente d'avant la fermeture : reprise (sauf ce qui est déjà
      // terminé ou déjà confié au système).
      try {
        const raw = await AsyncStorage.getItem(QUEUE_KEY);
        const jobs = raw ? JSON.parse(raw) : [];
        const native = new Set((existing || []).map((t) => t.id));
        for (const job of Array.isArray(jobs) ? jobs : []) {
          if (cancelled || !job?.id || native.has(job.id) || saved?.[job.id]?.status === 'done') continue;
          if (jobsRef.current.has(job.id)) continue;
          jobsRef.current.set(job.id, job);
          activeRef.current.add(job.id);
          queueRef.current.push(job);
          markActive(job.id, QUEUED, job.item);
        }
        persistQueue();
        pumpRef.current();
      } catch (e) {
        logWarn('lecture de la file impossible', e);
      }
      // Nettoyage des orphelins SEULEMENT si les deux sources ont été lues avec
      // succès, et après un délai de grâce.
      if (cancelled || !saved || !existing) return;
      purgeTimer = setTimeout(() => purgeOrphans(saved, existing), ORPHAN_DELAY_MS);
    })();

    // Supprime les fichiers de téléchargement (.mp4, .mp4.tmp) qui ne
    // correspondent à RIEN de connu. Garde-fous :
    //  - liste des fichiers à garder construite à partir des données LUES
    //    (liste enregistrée + tâches natives, tous états), pas de l'état React ;
    //  - seuls nos fichiers (OWN_FILE_RE) sont candidats ;
    //  - revérification juste avant chaque suppression (téléchargement lancé
    //    entre-temps, liste à jour) ;
    //  - un fichier modifié il y a moins de RECENT_FILE_MS n'est jamais touché.
    async function purgeOrphans(saved, existing) {
      const keep = new Set();
      for (const [id, entry] of Object.entries(saved)) {
        keep.add(id);
        const m = String(entry?.localUri || '').split('/').pop().match(OWN_FILE_RE);
        if (m) keep.add(m[1].toLowerCase());
      }
      existing.forEach((t) => keep.add(String(t.id).toLowerCase()));
      const isKnown = (id) =>
        keep.has(id) ||
        activeRef.current.has(id) ||
        tasksRef.current.has(id) ||
        !!downloadsRef.current[id];

      const dirUri = toFileUri(BASE);
      let names;
      try {
        names = await FileSystem.readDirectoryAsync(dirUri);
      } catch (e) {
        logWarn('lecture du dossier de téléchargement impossible', e);
        return;
      }
      for (const name of names) {
        if (cancelled) return;
        const m = name.match(OWN_FILE_RE);
        if (!m) continue;
        const id = m[1].toLowerCase();
        if (isKnown(id) || isKnown(m[1])) continue;
        const uri = `${dirUri}/${name}`;
        try {
          const info = await FileSystem.getInfoAsync(uri);
          if (!info.exists || !info.modificationTime) continue; // date inconnue : on garde
          // modificationTime : secondes depuis l'époque Unix.
          if (Date.now() - info.modificationTime * 1000 < RECENT_FILE_MS) continue;
          if (isKnown(id) || isKnown(m[1])) continue; // dernière vérification
          await FileSystem.deleteAsync(uri, { idempotent: true });
          logWarn(`orphelin supprimé : ${name}`);
        } catch (e) {
          logWarn(`suppression de l'orphelin ${name} impossible`, e);
        }
      }
    }

    return () => {
      cancelled = true;
      clearTimeout(purgeTimer);
    };
  }, [wireTask, markActive, persistQueue]);

  // Lance le téléchargement d'un élément. Renvoie 'started' (tâche créée),
  // 'skipped' (déjà téléchargé, ou déjà en cours / en pause) ou 'nospace'
  // (espace de stockage insuffisant, annoncé sauf si `quiet`) ; lève une
  // erreur si le lancement échoue.
  // `audioOnly` : son seul (par défaut : réglage « Télécharger le son seul »).
  const downloadItem = useCallback(
    async (item, { quiet = false, audioOnly = audioOnlyRef.current } = {}) => {
      if (!auth) throw new Error('Non connecté');
      const me = ownerRef.current;
      const existing = downloads[item.Id];
      if (existing?.status === 'done') {
        if (belongsTo(existing, me)) {
          console.log(`[downloads] ${item.Id} déjà téléchargé : non relancé`);
          return 'skipped';
        }
        // Déjà téléchargé par un AUTRE compte du même serveur : même fichier, on
        // le partage avec ce compte au lieu de le télécharger une seconde fois.
        if (me && (existing.owners || []).some((o) => o.server === me.server)) {
          updateDownloads((prev) => ({
            ...prev,
            [item.Id]: { ...prev[item.Id], owners: withOwner(prev[item.Id]?.owners, me) },
          }));
        } else {
          logWarn(`fichier ${item.Id} déjà présent pour un autre serveur : non retéléchargé`);
        }
        return 'skipped';
      }
      // Garde anti-double-lancement. Une marque PÉRIMÉE (ni tâche, ni file, ni
      // pause) est effacée et le téléchargement est relancé.
      if (activeRef.current.has(item.Id)) {
        const stale = isStaleActive({
          marked: true,
          hasTask: tasksRef.current.has(item.Id),
          inQueue: queueRef.current.some((j) => j.id === item.Id),
          isPaused: !!pausedRef.current[item.Id],
        });
        if (!stale) {
          console.log(`[downloads] ${item.Id} déjà en cours, en attente ou en pause : non relancé`);
          return 'skipped';
        }
        console.warn(`[downloads] ${item.Id} marqué en cours sans tâche : marque périmée effacée, relance`);
        activeRef.current.delete(item.Id);
        jobsRef.current.delete(item.Id);
        estimatesRef.current.delete(item.Id);
        store.remove(item.Id);
      }
      activeRef.current.add(item.Id);

      // Conteneur d'origine (sert au serveur à décider remux / transcodage) et
      // taille du fichier (vérification de l'espace libre ci-dessous).
      let container = item.MediaSources?.[0]?.Container || item.Container || null;
      let size = item.MediaSources?.[0]?.Size || 0;
      // Pistes de l'élément : nécessaires pour garder le fichier d'origine.
      let source = item;
      const hasStreams = !!(item.MediaSources?.[0]?.MediaStreams || item.MediaStreams);
      if (!container || !size || !hasStreams) {
        try {
          const full = await api.getItem(auth.server, auth.token, auth.userId, item.Id);
          container = container || full?.MediaSources?.[0]?.Container || full?.Container || null;
          size = size || full?.MediaSources?.[0]?.Size || 0;
          if (!hasStreams && full) source = full;
        } catch (e) {
          // Sans conteneur connu, le serveur convertit en MP4 : sans risque.
          logWarn('conteneur inconnu', e);
        }
      }
      // Son seul : la taille dépend de la durée, pas du fichier d'origine.
      if (audioOnly) {
        if (!source.RunTimeTicks && !item.RunTimeTicks) {
          try {
            source = (await api.getItem(auth.server, auth.token, auth.userId, item.Id)) || source;
          } catch (e) {
            logWarn('durée inconnue', e);
          }
        }
        size = api.audioOnlySizeEstimate(source.RunTimeTicks ? source : item);
      }

      // Espace libre : le fichier (taille d'origine + 5 % de marge, une
      // conversion en MP4 en copie de flux ayant une taille voisine) ET ceux
      // déjà en file doivent tenir. Taille inconnue : pas de blocage.
      if (size > 0) {
        try {
          const free = await FileSystem.getFreeDiskStorageAsync();
          let reserved = 0;
          for (const [id, bytes] of estimatesRef.current) {
            if (id !== item.Id && activeRef.current.has(id)) reserved += bytes;
          }
          const needed = Math.ceil(size * 1.05);
          if (free > 0 && free - reserved < needed) {
            activeRef.current.delete(item.Id);
            if (!quiet) {
              announce(
                `Espace insuffisant pour ${item.Name || 'ce téléchargement'} : ${gigas(needed)} nécessaires, ${gigas(
                  Math.max(0, free - reserved)
                )} disponibles`
              );
            }
            return 'nospace';
          }
        } catch (e) {
          logWarn('espace libre inconnu', e);
        }
      }
      // Création et démarrage de la tâche : en cas d'échec immédiat, la garde
      // anti-doublon est LIBÉRÉE (sinon l'élément resterait bloqué jusqu'au
      // redémarrage de l'app), puis l'erreur remonte à l'appelant qui l'annonce.
      try {
        const keepOriginal =
          !audioOnly && api.canKeepOriginalForDownload(source, { dolby: dolbyRef.current });
        // Conversion : une seule piste audio gardée, choisie comme en lecture
        // (sinon le serveur prend la piste par défaut, souvent l'anglais).
        let audioStreamIndex = null;
        if (!keepOriginal) {
          const config = await api.getUserConfiguration(auth.server, auth.token);
          const streams = source.MediaSources?.[0]?.MediaStreams || source.MediaStreams || [];
          const auto = api.pickDownloadAudio(streams, config, {
            preferAudioDescription: adRef.current,
          });
          // Piste choisie à la main pour cette série : prioritaire.
          const remembered = await rememberedTracks(auth, item.SeriesId);
          audioStreamIndex = applyRemembered(streams, { audio: auto, subtitle: null }, remembered).audio;
          console.log('[téléchargement] conversion, piste audio', item.Id, audioStreamIndex);
        }
        const url = audioOnly
          ? api.audioOnlyDownloadUrl(auth.server, item.Id, { audioStreamIndex })
          : api.downloadUrl(auth.server, item.Id, container, { keepOriginal, audioStreamIndex });
        if (audioOnly) console.log('[téléchargement] son seul', item.Id);
        const slim = slimItem(item);
        // Marque gardée avec le téléchargement (affichage « son seul »).
        if (audioOnly) slim.JellyAccessAudioOnly = true;
        // Mis en FILE : la file de l'app le démarre quand une place se libère.
        const job = {
          id: item.Id,
          item: slim,
          url,
          base: api.baseFor(auth.server),
          server: auth.server,
          owner: me,
          destination: destForId(item.Id),
          notificationTitle: notificationTitleFor(item),
          attempts: 0,
          notBefore: 0,
        };
        jobsRef.current.set(item.Id, job);
        queueRef.current.push(job);
        persistQueue();
        markActive(item.Id, QUEUED, slim);
        if (size > 0) estimatesRef.current.set(item.Id, Math.ceil(size * 1.05));
        pumpRef.current();
        return 'started';
      } catch (e) {
        logWarn(`création du téléchargement impossible (${item.Id})`, e);
        clearActive(item.Id);
        throw e;
      }
    },
    [auth, downloads, markActive, clearActive, updateDownloads, persistQueue, store]
  );

  // `quiet` : pas d'annonce (actions groupées, annoncées une seule fois).
  // Renvoie vrai si la tâche est bien en pause.
  const pauseDownload = useCallback(
    async (itemId, { quiet = false } = {}) => {
      // Encore dans la file (pas démarré) : retiré de la file, gardé en pause.
      const qi = queueRef.current.findIndex((j) => j.id === itemId);
      if (qi >= 0) {
        const [job] = queueRef.current.splice(qi, 1);
        persistQueue();
        setPaused((p) => ({ ...p, [itemId]: job.item }));
        unmarkActive(itemId);
        if (!quiet) announce(`${job.item?.Name || 'Téléchargement'} mis en pause`);
        return true;
      }
      const task = tasksRef.current.get(itemId);
      if (!task) return false;
      const item = task.metadata?.item || { Id: itemId, Name: '' };
      try {
        await task.pause();
      } catch (e) {
        // Échec : la tâche continue ; on ne prétend pas l'avoir mise en pause.
        logWarn('mise en pause impossible', e);
        announce(
          `Impossible de mettre en pause ${item.Name || 'ce téléchargement'}`
        );
        return false;
      }
      setPaused((p) => ({ ...p, [itemId]: item }));
      unmarkActive(itemId);
      // Place libérée : le suivant de la file peut démarrer.
      runningRef.current.delete(itemId);
      pumpRef.current();
      if (!quiet) announce(`${item.Name || 'Téléchargement'} mis en pause`);
      return true;
    },
    [unmarkActive, persistQueue]
  );

  const resumeDownload = useCallback(
    async (itemId, { quiet = false } = {}) => {
      const item = paused[itemId];
      setPaused((p) => {
        const np = { ...p };
        delete np[itemId];
        return np;
      });
      const task = tasksRef.current.get(itemId);
      const job = jobsRef.current.get(itemId);
      if (!task && job) {
        // Mis en pause avant de démarrer : il retourne dans la file.
        job.notBefore = 0;
        queueRef.current.push(job);
        persistQueue();
        markActive(itemId, QUEUED, item || job.item);
        pumpRef.current();
        if (!quiet) announce(`${item?.Name || 'Téléchargement'} remis en file`);
        return;
      }
      if (task) {
        markActive(itemId, -1, item || itemFromTask(task));
        runningRef.current.add(itemId);
        try {
          await task.resume();
        } catch (e) {
          // Échec : la tâche revient dans « En pause », et on le dit.
          logWarn('reprise impossible', e);
          runningRef.current.delete(itemId);
          unmarkActive(itemId);
          if (item) setPaused((p) => ({ ...p, [itemId]: item }));
          announce(
            `Impossible de reprendre ${item?.Name || 'ce téléchargement'}`
          );
          return;
        }
        if (!quiet) announce(`Reprise du téléchargement de ${item?.Name || ''}`.trim());
      } else if (item) {
        // Tâche perdue (app fermée) : on relance depuis le début.
        activeRef.current.delete(itemId);
        downloadItem(item);
      }
    },
    [paused, downloadItem, markActive, unmarkActive, persistQueue]
  );

  const cancelDownload = useCallback(
    async (itemId) => {
      const qi = queueRef.current.findIndex((j) => j.id === itemId);
      if (qi >= 0) {
        queueRef.current.splice(qi, 1);
        persistQueue();
      }
      jobsRef.current.delete(itemId);
      const task = tasksRef.current.get(itemId);
      if (task) {
        try {
          await task.stop();
        } catch (e) {
          logWarn('arrêt de la tâche impossible', e);
        }
      }
      // Fichier partiel : .mp4 ET .mp4.tmp (écrit par la lib pendant le transfert).
      await deletePartialFiles(itemId);
      runningRef.current.delete(itemId);
      clearActive(itemId);
      setPaused((p) => {
        if (!p[itemId]) return p;
        const np = { ...p };
        delete np[itemId];
        return np;
      });
      pumpRef.current();
    },
    [clearActive, persistQueue]
  );

  // Actions sur un GROUPE (une série, ou tout) : une seule annonce à la fin,
  // au lieu d'une par épisode. `label` : ce qui est concerné (« Young Sheldon »).
  const plural = (n) => `${n} téléchargement${n > 1 ? 's' : ''}`;
  const pauseMany = useCallback(
    async (ids, label) => {
      let n = 0;
      for (const id of ids) if (await pauseDownload(id, { quiet: true })) n++;
      announce(`${label ? `${label} : ` : ''}${plural(n)} mis en pause`);
    },
    [pauseDownload]
  );
  const resumeMany = useCallback(
    async (ids, label) => {
      for (const id of ids) await resumeDownload(id, { quiet: true });
      announce(`${label ? `${label} : ` : ''}reprise de ${plural(ids.length)}`);
    },
    [resumeDownload]
  );
  const cancelMany = useCallback(
    async (ids, label) => {
      for (const id of ids) await cancelDownload(id);
      announce(`${label ? `${label} : ` : ''}${plural(ids.length)} annulé${ids.length > 1 ? 's' : ''}`);
    },
    [cancelDownload]
  );

  // Démarre tout un lot ; la lib les enchaîne en arrière-plan (file sérielle).
  // Comptes EXACTS : started (ajoutés à la file), skipped (déjà téléchargés ou
  // en cours), failed (lancement impossible).
  const downloadMany = useCallback(
    async (items) => {
      let started = 0;
      let skipped = 0;
      let failed = 0;
      let nospace = false;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        try {
          const r = await downloadItem(it, { quiet: true });
          if (r === 'nospace') {
            // Plus de place : inutile d'essayer les suivants (une seule
            // annonce, faite par l'appelant à partir de `nospace`).
            nospace = true;
            failed += items.length - i;
            break;
          }
          if (r === 'started') started++;
          else skipped++;
        } catch (e) {
          failed++;
          logWarn(`lancement impossible pour ${it?.Name || it?.Id}`, e);
        }
      }
      return { total: items.length, started, skipped, failed, nospace };
    },
    [downloadItem]
  );

  const removeDownload = useCallback(
    async (itemId) => {
      const entry = downloads[itemId];
      // Fichier partagé avec un autre compte : on retire seulement le compte
      // actif de ses propriétaires, le fichier reste pour l'autre compte.
      const remaining = (entry?.owners || []).filter((o) => !sameOwner(o, ownerRef.current));
      if (entry && remaining.length > 0) {
        updateDownloads((prev) =>
          prev[itemId] ? { ...prev, [itemId]: { ...prev[itemId], owners: remaining } } : prev
        );
        return;
      }
      if (entry) {
        try {
          await FileSystem.deleteAsync(entry.localUri, { idempotent: true });
        } catch (e) {
          // L'entrée disparaît quand même de la liste ; le fichier restant sera
          // repris par le nettoyage des fichiers orphelins.
          logWarn('suppression du fichier impossible', e);
          announce(
            `Le fichier de ${entry.item?.Name || 'ce téléchargement'} n'a pas pu être effacé`
          );
        }
      }
      updateDownloads((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
    },
    [downloads, updateDownloads]
  );

  // Anciens téléchargements sans propriétaire (versions précédentes) : rattachés
  // au compte actif, une fois la liste lue, puis la liste est réenregistrée.
  useEffect(() => {
    if (!listLoaded || !owner) return;
    const missing = Object.values(downloadsRef.current).some((e) => !e?.owners?.length);
    if (!missing) return;
    updateDownloads((prev) => {
      const next = { ...prev };
      for (const [id, e] of Object.entries(prev)) {
        if (!e?.owners?.length) next[id] = { ...e, owners: [owner] };
      }
      return next;
    });
  }, [listLoaded, owner, updateDownloads]);

  // Ce que l'app voit : UNIQUEMENT les téléchargements du compte actif. Un
  // fichier d'un autre compte n'est donc jamais lu avec le mauvais jeton ni
  // signalé au mauvais serveur. La liste complète reste enregistrée (et sert
  // au nettoyage des orphelins) : changer de compte n'efface rien.
  // Chaque élément visible porte le statut de visionnage DU COMPTE ACTIF.
  const visible = useMemo(() => {
    const out = {};
    const key = ownerKey(owner);
    for (const [id, e] of Object.entries(downloads)) {
      if (!belongsTo(e, owner)) continue;
      const ud = e.userData?.[key];
      out[id] = ud ? { ...e, item: { ...e.item, UserData: ud } } : e;
    }
    return out;
  }, [downloads, owner]);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  // Met à jour, depuis le serveur, le statut de visionnage des téléchargements
  // du compte actif (vu, position, favori — changés ailleurs : autre appareil,
  // site web). Par lots de 50 identifiants ; hors ligne, rien n'est changé et
  // rien n'est annoncé.
  // `ifStale` (retour sur l'onglet) : rien si la dernière mise à jour réussie
  // pour ce compte date de moins d'une minute (fenêtre de fraîcheur). Sans
  // argument (après une action, retour du réseau) : toujours faite.
  const userDataOkRef = useRef({ key: null, at: 0 });
  const refreshDownloadedUserData = useCallback(async ({ ifStale = false } = {}) => {
    const a = auth;
    const own = ownerOf(a);
    if (!own) return;
    const key = ownerKey(own);
    const last = userDataOkRef.current;
    if (ifStale && last.key === key && !shouldRefresh(last.at, false)) return;
    const ids = Object.keys(visibleRef.current).filter(
      (id) => visibleRef.current[id]?.status === 'done'
    );
    const fresh = {};
    // Téléchargements d'avant le lot 11, sans résumé : il est récupéré au passage.
    const overviews = {};
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const batch = ids.slice(i, i + 50);
        const items = await api.getItems(a.server, a.token, a.userId, {
          Ids: batch.join(','),
          Fields: 'Overview',
        });
        reconcileFromServer(items);
        for (const it of items) {
          if (it?.Id && it.UserData) fresh[it.Id] = slimUserData(it.UserData);
          const stored = visibleRef.current[it?.Id]?.item;
          if (stored && !('Overview' in stored)) overviews[it.Id] = slimOverview(it.Overview);
        }
      }
    } catch (e) {
      if (!e?.offline) logWarn('statut des téléchargements non mis à jour', e);
      return;
    }
    userDataOkRef.current = { key, at: Date.now() };
    const changed = Object.keys(fresh).filter(
      (id) => JSON.stringify(visibleRef.current[id]?.item?.UserData) !== JSON.stringify(fresh[id])
    );
    if (!changed.length && !Object.keys(overviews).length) return;
    updateDownloads((prev) => {
      const next = { ...prev };
      for (const id of changed) {
        if (!next[id]) continue;
        next[id] = { ...next[id], userData: { ...(next[id].userData || {}), [key]: fresh[id] } };
      }
      for (const id of Object.keys(overviews)) {
        if (!next[id]?.item) continue;
        next[id] = { ...next[id], item: { ...next[id].item, Overview: overviews[id] } };
      }
      return next;
    });
  }, [auth, updateDownloads]);

  const isDownloaded = useCallback((itemId) => visible[itemId]?.status === 'done', [visible]);

  const isActive = useCallback((itemId) => activeIds.includes(itemId), [activeIds]);

  const localUriFor = useCallback((itemId) => visible[itemId]?.localUri || null, [visible]);

  const totalBytes = useMemo(
    () => Object.values(visible).reduce((s, d) => s + (d.sizeBytes || 0), 0),
    [visible]
  );

  // Espace occupé par les téléchargements des AUTRES comptes (affiché à part).
  const otherAccountsBytes = useMemo(
    () =>
      Object.values(downloads)
        .filter((e) => !belongsTo(e, owner))
        .reduce((s, d) => s + (d.sizeBytes || 0), 0),
    [downloads, owner]
  );

  const value = useMemo(
    () => ({
      downloads: visible,
      otherAccountsBytes,
      activeIds,
      activeItems,
      paused,
      downloadItem,
      downloadMany,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      removeDownload,
      pauseMany,
      resumeMany,
      cancelMany,
      refreshDownloadedUserData,
      isDownloaded,
      isActive,
      localUriFor,
      totalBytes,
    }),
    [
      refreshDownloadedUserData,
      visible,
      otherAccountsBytes,
      activeIds,
      activeItems,
      paused,
      downloadItem,
      downloadMany,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      removeDownload,
      pauseMany,
      resumeMany,
      cancelMany,
      isDownloaded,
      isActive,
      localUriFor,
      totalBytes,
    ]
  );

  return (
    <DownloadContext.Provider value={value}>
      <DownloadProgressContext.Provider value={store}>{children}</DownloadProgressContext.Provider>
    </DownloadContext.Provider>
  );
}

export const useDownloads = () => useContext(DownloadContext);

/**
 * Progression d'UN élément (0..1, -1 si taille inconnue, undefined s'il n'est
 * pas en cours). Seul le composant appelant se re-rend, et seulement quand la
 * valeur de CET élément change. `itemId` nul = aucun abonnement utile.
 */
export function useItemProgress(itemId) {
  const store = useContext(DownloadProgressContext);
  const getSnapshot = useCallback(() => (itemId ? store.get(itemId) : undefined), [store, itemId]);
  return useSyncExternalStore(store.subscribe, getSnapshot);
}

/** Vitesse d'un téléchargement (id) → part du fichier par seconde, 0 si inconnue. */
export function useDownloadRate() {
  return useContext(DownloadProgressContext).rate;
}

/** Toutes les progressions en cours ({ [itemId]: valeur }) — onglet Téléchargements. */
export function useAllDownloadProgress() {
  const store = useContext(DownloadProgressContext);
  return useSyncExternalStore(store.subscribe, store.getAll);
}
