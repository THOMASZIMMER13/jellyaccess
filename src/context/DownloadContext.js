import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as api from '../api/jellyfin';
import { useAuth } from './AuthContext';

const DownloadContext = createContext(null);
const KEY = 'jellyaccess.downloads';

// Dossier local où sont stockées les vidéos téléchargées.
const DL_DIR = FileSystem.documentDirectory + 'downloads/';

async function ensureDir() {
  try {
    const info = await FileSystem.getInfoAsync(DL_DIR);
    if (!info.exists) await FileSystem.makeDirectoryAsync(DL_DIR, { intermediates: true });
  } catch (e) {}
}

export function DownloadProvider({ children }) {
  const { auth } = useAuth();
  // downloads : { [itemId]: { item, localUri, sizeBytes, status } }
  const [downloads, setDownloads] = useState({});
  const [active, setActive] = useState({}); // { [itemId]: progress 0..1, -1 = indéterminé }
  const activeRef = useRef(new Set()); // garde synchrone contre les doublons
  const resumableRef = useRef(new Map()); // téléchargements en cours, pour l'annulation

  useEffect(() => {
    ensureDir();
    AsyncStorage.getItem(KEY).then((raw) => {
      if (raw) setDownloads(JSON.parse(raw));
    });
  }, []);

  function persist(next) {
    setDownloads(next);
    AsyncStorage.setItem(KEY, JSON.stringify(next));
  }

  async function downloadItem(item) {
    if (!auth) throw new Error('Non connecté');
    if (downloads[item.Id]?.status === 'done') return;
    // Garde anti-double-lancement : un second appui ne relance pas le transfert.
    if (activeRef.current.has(item.Id)) return;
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

    setActive((a) => ({ ...a, [item.Id]: 0 }));

    const resumable = FileSystem.createDownloadResumable(url, fileUri, {}, (p) => {
      if (p.totalBytesExpectedToWrite > 0) {
        setActive((a) => ({ ...a, [item.Id]: p.totalBytesWritten / p.totalBytesExpectedToWrite }));
      } else {
        // Taille finale inconnue (conversion serveur en cours) : progression indéterminée.
        setActive((a) => ({ ...a, [item.Id]: -1 }));
      }
    });
    resumableRef.current.set(item.Id, resumable);

    try {
      const result = await resumable.downloadAsync();
      if (!result) return; // annulé
      const info = await FileSystem.getInfoAsync(result.uri);
      const next = {
        ...downloads,
        [item.Id]: {
          item: {
            Id: item.Id,
            Name: item.Name,
            Type: item.Type,
            SeriesName: item.SeriesName,
            SeasonName: item.SeasonName,
            IndexNumber: item.IndexNumber,
            RunTimeTicks: item.RunTimeTicks,
            ImageTags: item.ImageTags,
          },
          localUri: result.uri,
          sizeBytes: info.size || 0,
          status: 'done',
        },
      };
      persist(next);
    } finally {
      activeRef.current.delete(item.Id);
      resumableRef.current.delete(item.Id);
      setActive((a) => {
        const c = { ...a };
        delete c[item.Id];
        return c;
      });
    }
  }

  // Annule un téléchargement en cours et efface le fichier partiel.
  async function cancelDownload(itemId) {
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
    setActive((a) => {
      const c = { ...a };
      delete c[itemId];
      return c;
    });
  }

  // Télécharger une liste (saison ou série entière), en série pour ne pas saturer
  // le réseau. Renvoie un compte-rendu : un échec silencieux serait invisible.
  async function downloadMany(items) {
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
  }

  async function removeDownload(itemId) {
    const entry = downloads[itemId];
    if (entry) {
      try {
        await FileSystem.deleteAsync(entry.localUri, { idempotent: true });
      } catch (e) {}
    }
    const next = { ...downloads };
    delete next[itemId];
    persist(next);
  }

  function isDownloaded(itemId) {
    return downloads[itemId]?.status === 'done';
  }

  function localUriFor(itemId) {
    return downloads[itemId]?.localUri || null;
  }

  const totalBytes = Object.values(downloads).reduce((s, d) => s + (d.sizeBytes || 0), 0);

  return (
    <DownloadContext.Provider
      value={{
        downloads,
        active,
        downloadItem,
        downloadMany,
        cancelDownload,
        removeDownload,
        isDownloaded,
        localUriFor,
        totalBytes,
      }}
    >
      {children}
    </DownloadContext.Provider>
  );
}

export const useDownloads = () => useContext(DownloadContext);
