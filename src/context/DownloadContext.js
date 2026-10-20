/**
 * Contexte des téléchargements hors-ligne.
 *
 * Moteur : @kesha-antonov/react-native-background-downloader. Les transferts se
 * font dans un service système (Android DownloadManager / iOS NSURLSession) :
 * ils CONTINUENT quand l'app passe en arrière-plan ou est fermée, et sont
 * ré-attachés au redémarrage (getExistingDownloadTasks). La progression remonte
 * en direct dans l'état `active` (consommé par l'UI). La liste des éléments
 * terminés est persistée dans AsyncStorage.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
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
const KEY = 'jellyaccess.downloads';

function logWarn(what, e) {
  console.warn(`[downloads] ${what}`, e?.message);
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

export function DownloadProvider({ children }) {
  const { auth } = useAuth();
  // downloads : { [itemId]: { item, localUri, sizeBytes, status } }
  const [downloads, setDownloads] = useState({});
  const [active, setActive] = useState({}); // { [itemId]: progress 0..1, -1 = indéterminé }
  const [paused, setPaused] = useState({}); // { [itemId]: item } (en mémoire)
  const activeRef = useRef(new Set()); // garde synchrone contre les doublons
  const tasksRef = useRef(new Map()); // itemId -> task (pause / reprise / annulation)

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

  const clearActive = useCallback((itemId) => {
    activeRef.current.delete(itemId);
    tasksRef.current.delete(itemId);
    setActive((a) => {
      const c = { ...a };
      delete c[itemId];
      return c;
    });
  }, []);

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
      const item = fallbackItem || task.metadata?.item || task.metadata || { Id: id, Name: 'Téléchargement' };
      tasksRef.current.set(id, task);
      activeRef.current.add(id);
      task
        .progress(({ bytesDownloaded, bytesTotal }) => {
          setActive((a) => ({ ...a, [id]: bytesTotal > 0 ? bytesDownloaded / bytesTotal : -1 }));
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
    [finalizeDone, clearActive]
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
          setActive((a) => ({ ...a, [task.id]: 0 }));
          wireTask(task);
        });
      } catch (e) {
        logWarn('ré-attachement des tâches impossible', e);
        AccessibilityInfo.announceForAccessibility('Impossible de retrouver les téléchargements en cours');
      }
    })();
  }, [wireTask]);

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

      setActive((a) => ({ ...a, [item.Id]: 0 }));
      const task = createDownloadTask({
        id: item.Id,
        url,
        destination: destForId(item.Id),
        metadata: { item: slimItem(item) },
      });
      wireTask(task, slimItem(item));
      task.start();
    },
    [auth, downloads, wireTask]
  );

  const pauseDownload = useCallback(async (itemId) => {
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
    setActive((a) => {
      const c = { ...a };
      delete c[itemId];
      return c;
    });
    AccessibilityInfo.announceForAccessibility(`${item.Name || 'Téléchargement'} mis en pause`);
  }, []);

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
        setActive((a) => ({ ...a, [itemId]: -1 }));
        try {
          await task.resume();
        } catch (e) {
          // Échec : la tâche revient dans « En pause », et on le dit.
          logWarn('reprise impossible', e);
          setActive((a) => {
            const c = { ...a };
            delete c[itemId];
            return c;
          });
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
    [paused, downloadItem]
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

  const localUriFor = useCallback((itemId) => downloads[itemId]?.localUri || null, [downloads]);

  const totalBytes = useMemo(
    () => Object.values(downloads).reduce((s, d) => s + (d.sizeBytes || 0), 0),
    [downloads]
  );

  const value = useMemo(
    () => ({
      downloads,
      active,
      paused,
      downloadItem,
      downloadMany,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      removeDownload,
      isDownloaded,
      localUriFor,
      totalBytes,
    }),
    [
      downloads,
      active,
      paused,
      downloadItem,
      downloadMany,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      removeDownload,
      isDownloaded,
      localUriFor,
      totalBytes,
    ]
  );

  return <DownloadContext.Provider value={value}>{children}</DownloadContext.Provider>;
}

export const useDownloads = () => useContext(DownloadContext);
