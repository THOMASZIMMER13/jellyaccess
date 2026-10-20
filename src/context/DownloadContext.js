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
import { AccessibilityInfo } from 'react-native';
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

const DownloadContext = createContext(null);
const DownloadProgressContext = createContext(null);
const KEY = 'jellyaccess.downloads';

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
  let values = {};
  const listeners = new Set();
  const notify = () => listeners.forEach((l) => l());
  return {
    get: (id) => values[id],
    getAll: () => values,
    set(id, v) {
      if (values[id] === v) return;
      values = { ...values, [id]: v };
      notify();
    },
    remove(id) {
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

function slimItem(item) {
  return {
    Id: item.Id,
    Name: item.Name,
    Type: item.Type,
    SeriesName: item.SeriesName,
    SeasonName: item.SeasonName,
    IndexNumber: item.IndexNumber,
    RunTimeTicks: item.RunTimeTicks,
    ImageTags: item.ImageTags,
  };
}

// Élément associé à une tâche native (métadonnées enregistrées à sa création).
function itemFromTask(task) {
  return task.metadata?.item || task.metadata || { Id: task.id, Name: 'Téléchargement' };
}

export function DownloadProvider({ children }) {
  const { auth } = useAuth();
  // downloads : { [itemId]: { item, localUri, sizeBytes, status } }
  const [downloads, setDownloads] = useState({});
  // Identifiants en cours de téléchargement (change au début / à la fin seulement).
  const [activeIds, setActiveIds] = useState([]);
  // Élément (réduit) de chaque tâche en cours : sert à NOMMER la tâche dans
  // l'onglet Téléchargements. Même rythme que activeIds (début / fin).
  const [activeItems, setActiveItems] = useState({}); // { [itemId]: item }
  const [paused, setPaused] = useState({}); // { [itemId]: item } (en mémoire)
  const activeRef = useRef(new Set()); // garde synchrone contre les doublons
  const tasksRef = useRef(new Map()); // itemId -> task (pause / reprise / annulation)
  const storeRef = useRef(null);
  if (!storeRef.current) storeRef.current = createProgressStore();
  const store = storeRef.current;
  const lastPubRef = useRef(new Map()); // itemId -> { v, at } (bridage)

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
      tasksRef.current.delete(itemId);
      unmarkActive(itemId);
    },
    [unmarkActive]
  );

  // Enregistre un élément terminé.
  const finalizeDone = useCallback(
    async (itemId, item, location) => {
      const localUri = toFileUri(location || destForId(itemId));
      let size = 0;
      try {
        const info = await FileSystem.getInfoAsync(localUri);
        size = info.size || 0;
      } catch (e) {
        logWarn('taille du fichier inconnue', e);
      }
      updateDownloads((prev) => ({
        ...prev,
        [itemId]: { item: slimItem(item), localUri, sizeBytes: size, status: 'done' },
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
          finalizeDone(id, item, location);
          clearActive(id);
          AccessibilityInfo.announceForAccessibility(`${item.Name || 'Téléchargement'} terminé`);
          try {
            completeHandler(id);
          } catch (e) {
            logWarn('fin de tâche non signalée au système', e);
          }
        })
        .error(() => {
          clearActive(id);
          AccessibilityInfo.announceForAccessibility(`Échec du téléchargement de ${item.Name || ''}`.trim());
        });
    },
    [finalizeDone, clearActive, store]
  );

  useEffect(() => {
    // Réglages globaux : file d'attente sérielle (un transcodage ffmpeg à la fois
    // sur le NAS) + notification système Android pour garder le service vivant.
    try {
      setConfig({
        maxParallelDownloads: 1,
        showNotificationsEnabled: true,
        showCompletionNotification: false,
      });
    } catch (e) {
      logWarn('configuration du téléchargeur impossible', e);
    }

    // Liste des téléchargements terminés (protégée : une liste abîmée ne doit
    // pas planter l'app, on repart d'une liste vide).
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        if (raw) setDownloads(JSON.parse(raw));
      })
      .catch((e) => logWarn('lecture de la liste impossible', e));

    // Ré-attache les téléchargements lancés avant la fermeture de l'app.
    (async () => {
      try {
        const existing = await getExistingDownloadTasks();
        existing.forEach((task) => {
          // L'élément vient des métadonnées enregistrées avec la tâche.
          const item = itemFromTask(task);
          markActive(task.id, 0, item);
          wireTask(task, item);
        });
      } catch (e) {
        logWarn('ré-attachement des tâches impossible', e);
        AccessibilityInfo.announceForAccessibility('Impossible de retrouver les téléchargements en cours');
      }
    })();
  }, [wireTask, markActive]);

  const downloadItem = useCallback(
    async (item) => {
      if (!auth) throw new Error('Non connecté');
      if (downloads[item.Id]?.status === 'done') return;
      if (activeRef.current.has(item.Id)) return; // garde anti-double-lancement
      activeRef.current.add(item.Id);

      // Conteneur d'origine (sert au serveur à décider remux / transcodage).
      let container = item.MediaSources?.[0]?.Container || item.Container || null;
      if (!container) {
        try {
          const full = await api.getItem(auth.server, auth.token, auth.userId, item.Id);
          container = full?.MediaSources?.[0]?.Container || full?.Container || null;
        } catch (e) {
          // Sans conteneur connu, le serveur convertit en MP4 : sans risque.
          logWarn('conteneur inconnu', e);
        }
      }
      const url = api.downloadUrl(auth.server, auth.token, item.Id, container);

      const slim = slimItem(item);
      markActive(item.Id, 0, slim);
      const task = createDownloadTask({
        id: item.Id,
        url,
        destination: destForId(item.Id),
        metadata: { item: slim },
      });
      wireTask(task, slim);
      task.start();
    },
    [auth, downloads, wireTask, markActive]
  );

  const pauseDownload = useCallback(
    async (itemId) => {
      const task = tasksRef.current.get(itemId);
      if (!task) return;
      const item = task.metadata?.item || { Id: itemId, Name: '' };
      try {
        await task.pause();
      } catch (e) {
        // Échec : la tâche continue ; on ne prétend pas l'avoir mise en pause.
        logWarn('mise en pause impossible', e);
        AccessibilityInfo.announceForAccessibility(
          `Impossible de mettre en pause ${item.Name || 'ce téléchargement'}`
        );
        return;
      }
      setPaused((p) => ({ ...p, [itemId]: item }));
      unmarkActive(itemId);
      AccessibilityInfo.announceForAccessibility(`${item.Name || 'Téléchargement'} mis en pause`);
    },
    [unmarkActive]
  );

  const resumeDownload = useCallback(
    async (itemId) => {
      const item = paused[itemId];
      setPaused((p) => {
        const np = { ...p };
        delete np[itemId];
        return np;
      });
      const task = tasksRef.current.get(itemId);
      if (task) {
        markActive(itemId, -1, item || itemFromTask(task));
        try {
          await task.resume();
        } catch (e) {
          // Échec : la tâche revient dans « En pause », et on le dit.
          logWarn('reprise impossible', e);
          unmarkActive(itemId);
          if (item) setPaused((p) => ({ ...p, [itemId]: item }));
          AccessibilityInfo.announceForAccessibility(
            `Impossible de reprendre ${item?.Name || 'ce téléchargement'}`
          );
          return;
        }
        AccessibilityInfo.announceForAccessibility(`Reprise du téléchargement de ${item?.Name || ''}`.trim());
      } else if (item) {
        // Tâche perdue (app fermée) : on relance depuis le début.
        activeRef.current.delete(itemId);
        downloadItem(item);
      }
    },
    [paused, downloadItem, markActive, unmarkActive]
  );

  const cancelDownload = useCallback(
    async (itemId) => {
      const task = tasksRef.current.get(itemId);
      if (task) {
        try {
          await task.stop();
        } catch (e) {
          logWarn('arrêt de la tâche impossible', e);
        }
      }
      try {
        await FileSystem.deleteAsync(toFileUri(destForId(itemId)), { idempotent: true });
      } catch (e) {
        logWarn('suppression du fichier partiel impossible', e);
      }
      clearActive(itemId);
      setPaused((p) => {
        if (!p[itemId]) return p;
        const np = { ...p };
        delete np[itemId];
        return np;
      });
    },
    [clearActive]
  );

  // Démarre tout un lot ; la lib les enchaîne en arrière-plan (file sérielle).
  const downloadMany = useCallback(
    async (items) => {
      let started = 0;
      for (const it of items) {
        try {
          await downloadItem(it);
          started++;
        } catch (e) {
          logWarn(`lancement impossible pour ${it?.Name || it?.Id}`, e);
        }
      }
      return { total: items.length, started };
    },
    [downloadItem]
  );

  const removeDownload = useCallback(
    async (itemId) => {
      const entry = downloads[itemId];
      if (entry) {
        try {
          await FileSystem.deleteAsync(entry.localUri, { idempotent: true });
        } catch (e) {
          // L'entrée disparaît quand même de la liste ; le fichier restant sera
          // repris par le nettoyage des fichiers orphelins.
          logWarn('suppression du fichier impossible', e);
          AccessibilityInfo.announceForAccessibility(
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

  const isDownloaded = useCallback((itemId) => downloads[itemId]?.status === 'done', [downloads]);

  const isActive = useCallback((itemId) => activeIds.includes(itemId), [activeIds]);

  const localUriFor = useCallback((itemId) => downloads[itemId]?.localUri || null, [downloads]);

  const totalBytes = useMemo(
    () => Object.values(downloads).reduce((s, d) => s + (d.sizeBytes || 0), 0),
    [downloads]
  );

  const value = useMemo(
    () => ({
      downloads,
      activeIds,
      activeItems,
      paused,
      downloadItem,
      downloadMany,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      removeDownload,
      isDownloaded,
      isActive,
      localUriFor,
      totalBytes,
    }),
    [
      downloads,
      activeIds,
      activeItems,
      paused,
      downloadItem,
      downloadMany,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      removeDownload,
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

/** Toutes les progressions en cours ({ [itemId]: valeur }) — onglet Téléchargements. */
export function useAllDownloadProgress() {
  const store = useContext(DownloadProgressContext);
  return useSyncExternalStore(store.subscribe, store.getAll);
}
