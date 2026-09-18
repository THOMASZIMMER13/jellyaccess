/**
 * Contexte des téléchargements hors-ligne.
 *
 * Télécharge films et épisodes en local (dossier documents), avec suivi de la
 * progression, pause / reprise (persistante entre deux lancements), annulation
 * et compte-rendu. Les fichiers non lisibles par iOS (ex. MKV) sont convertis en
 * MP4 par le serveur pendant le téléchargement. La liste est stockée dans
 * AsyncStorage — les écritures sont FONCTIONNELLES pour survivre aux
 * téléchargements groupés concurrents (voir updateDownloads).
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as api from '../api/jellyfin';
import { useAuth } from './AuthContext';

const DownloadContext = createContext(null);
const KEY = 'jellyaccess.downloads';
const PAUSED_KEY = 'jellyaccess.downloads.paused';

// Dossier local où sont stockées les vidéos téléchargées.
const DL_DIR = FileSystem.documentDirectory + 'downloads/';

async function ensureDir() {
  try {
    const info = await FileSystem.getInfoAsync(DL_DIR);
    if (!info.exists) await FileSystem.makeDirectoryAsync(DL_DIR, { intermediates: true });
  } catch (e) {}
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
  // paused : téléchargements interrompus, repris même après fermeture de l'app.
  const [paused, setPaused] = useState({}); // { [itemId]: { item, url, fileUri, savable } }
  const activeRef = useRef(new Set()); // garde synchrone contre les doublons
  const resumableRef = useRef(new Map()); // téléchargements en cours (annulation / pause)
  const metaRef = useRef(new Map()); // { itemId: { item, url, fileUri } } pour reprendre

  useEffect(() => {
    ensureDir();
    AsyncStorage.getItem(KEY).then((raw) => {
      if (raw) setDownloads(JSON.parse(raw));
    });
    AsyncStorage.getItem(PAUSED_KEY).then((raw) => {
      if (raw) setPaused(JSON.parse(raw));
    });
  }, []);

  // Mise à jour FONCTIONNELLE obligatoire : pendant un téléchargement de saison,
  // les finalisations s'enchaînent ; fusionner à partir d'une copie figée
  // (closure) écraserait les épisodes déjà enregistrés — seul le dernier
  // survivrait. On part donc toujours de l'état le plus récent.
  const updateDownloads = useCallback((updater) => {
    setDownloads((prev) => {
      const next = updater(prev);
      AsyncStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const updatePaused = useCallback((updater) => {
    setPaused((prev) => {
      const next = updater(prev);
      AsyncStorage.setItem(PAUSED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const progressCallback = useCallback((itemId) => {
    return (p) => {
      if (p.totalBytesExpectedToWrite > 0) {
        setActive((a) => ({ ...a, [itemId]: p.totalBytesWritten / p.totalBytesExpectedToWrite }));
      } else {
        setActive((a) => ({ ...a, [itemId]: -1 }));
      }
    };
  }, []);

  // Attend la fin d'un téléchargement (départ ou reprise) et enregistre le résultat.
  const finalize = useCallback(
    async (itemId, item, resumable, runner) => {
      resumableRef.current.set(itemId, resumable);
      try {
        const result = await runner();
        if (!result) return; // annulé ou mis en pause
        const info = await FileSystem.getInfoAsync(result.uri);
        updateDownloads((prev) => ({
          ...prev,
          [itemId]: { item: slimItem(item), localUri: result.uri, sizeBytes: info.size || 0, status: 'done' },
        }));
      } finally {
        activeRef.current.delete(itemId);
        resumableRef.current.delete(itemId);
        metaRef.current.delete(itemId);
        setActive((a) => {
          const c = { ...a };
          delete c[itemId];
          return c;
        });
      }
    },
    [updateDownloads]
  );

  const downloadItem = useCallback(async (item) => {
    if (!auth) throw new Error('Non connecté');
    if (downloads[item.Id]?.status === 'done') return;
    if (activeRef.current.has(item.Id)) return; // garde anti-double-lancement
    activeRef.current.add(item.Id);
    await ensureDir();

    // Conteneur du fichier d'origine : s'il n'est pas lisible par iOS (ex. MKV),
    // le serveur convertit en MP4 pendant le téléchargement.
    let container = item.MediaSources?.[0]?.Container || item.Container || null;
    if (!container) {
      try {
        const full = await api.getItem(auth.server, auth.token, auth.userId, item.Id);
        container = full?.MediaSources?.[0]?.Container || full?.Container || null;
      } catch (e) {}
    }
    const url = api.downloadUrl(auth.server, auth.token, item.Id, container);
    const fileUri = `${DL_DIR}${item.Id}.mp4`;
    metaRef.current.set(item.Id, { item, url, fileUri });

    setActive((a) => ({ ...a, [item.Id]: 0 }));
    const resumable = FileSystem.createDownloadResumable(url, fileUri, {}, progressCallback(item.Id));
    await finalize(item.Id, item, resumable, () => resumable.downloadAsync());
  }, [auth, downloads, progressCallback, finalize]);

  // Met en pause un téléchargement en cours ; l'état est persistant.
  const pauseDownload = useCallback(async (itemId) => {
    const r = resumableRef.current.get(itemId);
    const meta = metaRef.current.get(itemId);
    if (!r || !meta) return;
    try {
      const savable = await r.pauseAsync();
      updatePaused((prev) => ({
        ...prev,
        [itemId]: { item: slimItem(meta.item), url: meta.url, fileUri: meta.fileUri, savable },
      }));
      activeRef.current.delete(itemId);
      resumableRef.current.delete(itemId);
      setActive((a) => {
        const c = { ...a };
        delete c[itemId];
        return c;
      });
      AccessibilityInfo.announceForAccessibility(`${meta.item.Name} mis en pause`);
    } catch (e) {}
  }, [updatePaused]);

  // Reprend un téléchargement mis en pause (y compris après un redémarrage).
  const resumeDownload = useCallback(async (itemId) => {
    const p = paused[itemId];
    if (!p || activeRef.current.has(itemId)) return;
    activeRef.current.add(itemId);
    updatePaused((prev) => {
      const np = { ...prev };
      delete np[itemId];
      return np;
    });
    metaRef.current.set(itemId, { item: p.item, url: p.url, fileUri: p.fileUri });
    setActive((a) => ({ ...a, [itemId]: -1 }));
    AccessibilityInfo.announceForAccessibility(`Reprise du téléchargement de ${p.item.Name}`);
    const resumable = FileSystem.createDownloadResumable(
      p.url,
      p.fileUri,
      {},
      progressCallback(itemId),
      p.savable?.resumeData
    );
    await finalize(itemId, p.item, resumable, () => resumable.resumeAsync());
  }, [paused, updatePaused, progressCallback, finalize]);

  const cancelDownload = useCallback(async (itemId) => {
    const r = resumableRef.current.get(itemId);
    if (r) {
      try {
        await r.cancelAsync();
      } catch (e) {}
    }
    try {
      await FileSystem.deleteAsync(`${DL_DIR}${itemId}.mp4`, { idempotent: true });
    } catch (e) {}
    activeRef.current.delete(itemId);
    resumableRef.current.delete(itemId);
    metaRef.current.delete(itemId);
    updatePaused((prev) => {
      if (!prev[itemId]) return prev;
      const np = { ...prev };
      delete np[itemId];
      return np;
    });
    setActive((a) => {
      const c = { ...a };
      delete c[itemId];
      return c;
    });
  }, [updatePaused]);

  const downloadMany = useCallback(
    async (items) => {
      let ok = 0;
      const failed = [];
      for (const it of items) {
        try {
          await downloadItem(it);
          ok++;
        } catch (e) {
          failed.push(it.Name || 'un épisode');
        }
      }
      return { total: items.length, ok, failed };
    },
    [downloadItem]
  );

  const removeDownload = useCallback(
    async (itemId) => {
      const entry = downloads[itemId];
      if (entry) {
        try {
          await FileSystem.deleteAsync(entry.localUri, { idempotent: true });
        } catch (e) {}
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
