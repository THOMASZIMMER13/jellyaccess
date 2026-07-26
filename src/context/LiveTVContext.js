import React, { createContext, useContext, useEffect, useState } from 'react';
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

// Analyse un guide XMLTV. On ne garde que les chaînes présentes dans la playlist
// (keepIds) pour rester léger.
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
      // tvg-id : sert à relier la chaîne à son programme dans le guide EPG.
      const tvgId = (line.match(/tvg-id="([^"]*)"/i) || [])[1] || '';
      cur = { name: name || tvgName || 'Chaîne', group: group || 'Autres', logo, tvgId };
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
  const [epg, setEpg] = useState({}); // { [tvgId]: [{start, stop, title}] }
  const [epgSource, setEpgSource] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(EPG_KEY)])
      .then(([raw, epgRaw]) => {
        if (raw) {
          const data = JSON.parse(raw);
          setChannels(data.channels || []);
          setSource(data.source || null);
        }
        if (epgRaw) {
          const e = JSON.parse(epgRaw);
          setEpg(e.epg || {});
          setEpgSource(e.source || null);
        }
      })
      .finally(() => setReady(true));
  }, []);

  // Importe un guide XMLTV depuis une URL, filtré sur les chaînes de la playlist.
  async function importEpg(url) {
    const resp = await fetch(url.trim());
    const xml = await resp.text();
    const keepIds = new Set(channels.map((c) => c.tvgId).filter(Boolean));
    const map = parseXMLTV(xml, keepIds);
    const count = Object.keys(map).length;
    if (!count) throw new Error('Aucun programme correspondant à tes chaînes dans ce guide.');
    const src = { count, updatedAt: Date.now() };
    setEpg(map);
    setEpgSource(src);
    AsyncStorage.setItem(EPG_KEY, JSON.stringify({ epg: map, source: src }));
    return count;
  }

  // Programme en cours (et suivant) d'une chaîne, d'après son tvg-id.
  function programsFor(tvgId) {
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
  }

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
    setEpg({});
    setEpgSource(null);
    AsyncStorage.removeItem(EPG_KEY);
  }

  return (
    <LiveTVContext.Provider
      value={{
        channels,
        source,
        epgSource,
        ready,
        importText,
        importFromUri,
        importEpg,
        programsFor,
        clear,
      }}
    >
      {children}
    </LiveTVContext.Provider>
  );
}

export const useLiveTV = () => useContext(LiveTVContext);
