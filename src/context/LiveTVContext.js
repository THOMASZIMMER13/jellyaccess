import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

const LiveTVContext = createContext(null);
const KEY = 'jellyaccess.livetv';

// Analyse une playlist M3U/M3U8 (format IPTV classique).
// #EXTINF:-1 tvg-name="" tvg-logo="" group-title="Groupe",Nom de la chaîne
// http://.../flux.m3u8
export function parseM3U(text) {
  const lines = String(text || '').split(/\r?\n/);
  const channels = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const name = line.includes(',') ? line.slice(line.indexOf(',') + 1).trim() : '';
      const group = (line.match(/group-title="([^"]*)"/i) || [])[1] || '';
      const logo = (line.match(/tvg-logo="([^"]*)"/i) || [])[1] || '';
      const tvgName = (line.match(/tvg-name="([^"]*)"/i) || [])[1] || '';
      cur = { name: name || tvgName || 'Chaîne', group: group || 'Autres', logo };
    } else if (!line.startsWith('#')) {
      // Ligne d'URL : clôt la chaîne en cours.
      if (cur) {
        cur.url = line;
        channels.push(cur);
        cur = null;
      } else {
        // URL sans #EXTINF : on l'ajoute quand même.
        channels.push({ name: 'Chaîne', group: 'Autres', logo: '', url: line });
      }
    }
  }
  return channels;
}

export function LiveTVProvider({ children }) {
  const [channels, setChannels] = useState([]);
  const [source, setSource] = useState(null); // { name, count, updatedAt }
  const [ready, setReady] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        if (raw) {
          const data = JSON.parse(raw);
          setChannels(data.channels || []);
          setSource(data.source || null);
        }
      })
      .finally(() => setReady(true));
  }, []);

  function persist(chans, src) {
    setChannels(chans);
    setSource(src);
    AsyncStorage.setItem(KEY, JSON.stringify({ channels: chans, source: src }));
  }

  // Importe depuis le texte brut d'un M3U. Renvoie le nombre de chaînes.
  function importText(text, name) {
    const chans = parseM3U(text);
    if (!chans.length) throw new Error('Aucune chaîne trouvée dans ce fichier M3U.');
    const src = { name: name || 'Playlist', count: chans.length, updatedAt: Date.now() };
    persist(chans, src);
    return chans.length;
  }

  // Importe un fichier .m3u reçu via « Ouvrir dans JellyAccess » (partage iOS).
  async function importFromUri(uri, name) {
    const text = await FileSystem.readAsStringAsync(uri);
    return importText(text, name || 'Fichier M3U');
  }

  function clear() {
    persist([], null);
  }

  return (
    <LiveTVContext.Provider value={{ channels, source, ready, importText, importFromUri, clear }}>
      {children}
    </LiveTVContext.Provider>
  );
}

export const useLiveTV = () => useContext(LiveTVContext);
