import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

const LiveTVContext = createContext(null);
const KEY = 'jellyaccess.livetv';
const EPG_KEY = 'jellyaccess.epg';

// Convertit une date XMLTV « 20260726203000 +0200 » en millisecondes.
function xmltvTime(s) {
  if (!s) return 0;
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?/);
  if (!m) return 0;
  let ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) {
    const sign = m[7][0] === '-' ? 1 : -1;
    ms += sign * (+m[7].slice(1, 3) * 60 + +m[7].slice(3, 5)) * 60000;
  }
  return ms;
}

function decodeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// Analyse un guide XMLTV. On ne garde que les chaînes présentes dans keepIds.
export function parseXMLTV(xml, keepIds) {
  const keep = keepIds && keepIds.size ? keepIds : null;
  const map = {};
  const re = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const channel = (m[1].match(/channel="([^"]*)"/i) || [])[1];
    if (!channel || (keep && !keep.has(channel))) continue;
    const start = xmltvTime((m[1].match(/start="([^"]*)"/i) || [])[1]);
    if (!start) continue;
    const stop = xmltvTime((m[1].match(/stop="([^"]*)"/i) || [])[1]);
    const title = decodeXml((m[2].match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]).trim();
    (map[channel] = map[channel] || []).push({ start, stop, title });
  }
  for (const k in map) map[k].sort((a, b) => a.start - b.start);
  return map;
}

// Analyse une playlist M3U/M3U8. Capture aussi le User-Agent éventuel, réutilisé
// à la lecture et à l'enregistrement.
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
      const tvgId = (line.match(/tvg-id="([^"]*)"/i) || [])[1] || '';
      const ua = (line.match(/http-user-agent="([^"]*)"/i) || [])[1] || '';
      cur = { name: name || tvgName || 'Chaîne', group: group || 'Autres', logo, tvgId, userAgent: ua };
    } else if (line.startsWith('#EXTVLCOPT') && cur) {
      const m = line.match(/http-user-agent=(.*)/i);
      if (m) cur.userAgent = m[1].trim();
    } else if (!line.startsWith('#')) {
      if (cur) {
        cur.url = line;
        channels.push(cur);
        cur = null;
      } else {
        channels.push({ name: 'Chaîne', group: 'Autres', logo: '', url: line });
      }
    }
  }
  return channels;
}

let idSeq = 0;
function newId() {
  return `pl_${Date.now()}_${idSeq++}`;
}

export function LiveTVProvider({ children }) {
  // Plusieurs playlists : [{ id, name, channels }]. `activeId` = celle affichée.
  const [playlists, setPlaylists] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [epg, setEpg] = useState({}); // { [tvgId]: [{start, stop, title}] }
  const [epgSource, setEpgSource] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(EPG_KEY)])
      .then(([raw, epgRaw]) => {
        if (raw) {
          const data = JSON.parse(raw);
          if (Array.isArray(data.playlists)) {
            setPlaylists(data.playlists);
            setActiveId(data.activeId || data.playlists[0]?.id || null);
          } else if (data.channels) {
            // Migration depuis l'ancien format mono-playlist.
            const id = newId();
            const pl = { id, name: data.source?.name || 'Playlist', channels: data.channels };
            setPlaylists([pl]);
            setActiveId(id);
          }
        }
        if (epgRaw) {
          const e = JSON.parse(epgRaw);
          setEpg(e.epg || {});
          setEpgSource(e.source || null);
        }
      })
      .finally(() => setReady(true));
  }, []);

  const active = useMemo(
    () => playlists.find((p) => p.id === activeId) || playlists[0] || null,
    [playlists, activeId]
  );
  const channels = useMemo(() => active?.channels || [], [active]);

  const persist = useCallback((nextPlaylists, nextActive) => {
    setPlaylists(nextPlaylists);
    setActiveId(nextActive);
    AsyncStorage.setItem(KEY, JSON.stringify({ playlists: nextPlaylists, activeId: nextActive }));
  }, []);

  // Importe un M3U → AJOUTE une nouvelle playlist et la rend active.
  // Mise à jour FONCTIONNELLE obligatoire : l'import depuis le partage iOS
  // (App.js FileOpenHandler, effet à dépendances figées) capture un état figé ;
  // sans ça, la nouvelle playlist écraserait les précédentes au lieu de s'ajouter.
  const importText = useCallback((text, name) => {
    const chans = parseM3U(text);
    if (!chans.length) throw new Error('Aucune chaîne trouvée dans ce fichier M3U.');
    const id = newId();
    setPlaylists((prev) => {
      const pl = { id, name: name || `Playlist ${prev.length + 1}`, channels: chans };
      const next = [...prev, pl];
      AsyncStorage.setItem(KEY, JSON.stringify({ playlists: next, activeId: id }));
      return next;
    });
    setActiveId(id);
    return chans.length;
  }, []);

  const importFromUri = useCallback(
    async (uri, name) => {
      const text = await FileSystem.readAsStringAsync(uri);
      return importText(text, name || 'Fichier M3U');
    },
    [importText]
  );

  const switchPlaylist = useCallback(
    (id) => {
      if (playlists.some((p) => p.id === id)) {
        setActiveId(id);
        AsyncStorage.setItem(KEY, JSON.stringify({ playlists, activeId: id }));
      }
    },
    [playlists]
  );

  const removePlaylist = useCallback(
    (id) => {
      const rest = playlists.filter((p) => p.id !== id);
      const nextActive = id === activeId ? rest[0]?.id || null : activeId;
      persist(rest, nextActive);
    },
    [playlists, activeId, persist]
  );

  // Importe un guide XMLTV, filtré sur les chaînes de TOUTES les playlists.
  const importEpg = useCallback(
    async (url) => {
      const resp = await fetch(url.trim());
      const xml = await resp.text();
      const keepIds = new Set(
        playlists.flatMap((p) => p.channels.map((c) => c.tvgId)).filter(Boolean)
      );
      const map = parseXMLTV(xml, keepIds);
      const count = Object.keys(map).length;
      if (!count) throw new Error('Aucun programme correspondant à tes chaînes dans ce guide.');
      const src = { count, updatedAt: Date.now() };
      setEpg(map);
      setEpgSource(src);
      AsyncStorage.setItem(EPG_KEY, JSON.stringify({ epg: map, source: src }));
      return count;
    },
    [playlists]
  );

  // Programme en cours (et suivant), d'après le tvg-id d'une chaîne.
  const programsFor = useCallback((tvgId) => {
    const list = tvgId && epg[tvgId];
    if (!list || !list.length) return { now: null, next: null };
    const t = Date.now();
    let now = null;
    let next = null;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.start <= t && (!p.stop || t < p.stop)) {
        now = p;
        next = list[i + 1] || null;
        break;
      }
      if (p.start > t) {
        next = p;
        break;
      }
    }
    return { now, next };
  }, [epg]);

  // Prochains programmes d'une chaîne (pour « Programmer un enregistrement »).
  const upcomingFor = useCallback(
    (tvgId, limit = 6) => {
      const list = tvgId && epg[tvgId];
      if (!list) return [];
      const t = Date.now();
      return list.filter((p) => (p.stop || p.start) > t).slice(0, limit);
    },
    [epg]
  );

  const clear = useCallback(() => {
    persist([], null);
    setEpg({});
    setEpgSource(null);
    AsyncStorage.removeItem(EPG_KEY);
  }, [persist]);

  // Groupes de la playlist active (triés).
  const groups = useMemo(() => {
    const set = new Set(channels.map((c) => c.group || 'Autres'));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [channels]);

  const value = useMemo(
    () => ({
      playlists,
      activeId,
      active,
      channels,
      groups,
      epgSource,
      ready,
      importText,
      importFromUri,
      switchPlaylist,
      removePlaylist,
      importEpg,
      programsFor,
      upcomingFor,
      clear,
    }),
    [
      playlists,
      activeId,
      active,
      channels,
      groups,
      epgSource,
      ready,
      importText,
      importFromUri,
      switchPlaylist,
      removePlaylist,
      importEpg,
      programsFor,
      upcomingFor,
      clear,
    ]
  );

  return <LiveTVContext.Provider value={value}>{children}</LiveTVContext.Provider>;
}

export const useLiveTV = () => useContext(LiveTVContext);
