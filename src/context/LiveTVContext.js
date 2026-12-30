import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { nativeApps } from '../utils/apkCheck';

const LiveTVContext = createContext(null);
// Anciennes clés AsyncStorage : lues UNE fois pour la migration vers les fichiers.
const KEY = 'jellyaccess.livetv';
const EPG_KEY = 'jellyaccess.epg';

function logWarn(what, e) {
  console.warn(`[livetv] ${what}`, e?.message);
}

// --- Stockage en FICHIERS (et non AsyncStorage) ---
// Sur Android, AsyncStorage (SQLite) échoue au-delà d'environ 2 Mo par valeur
// (« Row too big to fit into CursorWindow ») : un guide EPG ou une grosse
// playlist n'y tiennent pas. On écrit donc des fichiers JSON.
const DIR = `${FileSystem.documentDirectory}livetv/`;
const PLAYLISTS_FILE = `${DIR}playlists.json`;
const EPG_FILE = `${DIR}epg.json`;

// Délais maximaux d'import (téléchargement ET lecture du contenu).
const PLAYLIST_TIMEOUT_MS = 20000;
const EPG_TIMEOUT_MS = 40000; // un guide XMLTV pèse souvent des dizaines de Mo
const MAX_PLAYLIST_BYTES = 50 * 1024 * 1024; // fichier ouvert avec JellyAccess

// Fenêtre utile du guide : programmes finissant après « maintenant − 2 h » et
// commençant avant « maintenant + 48 h ». Le reste n'est jamais affiché.
const EPG_PAST_MS = 2 * 3600 * 1000;
const EPG_FUTURE_MS = 48 * 3600 * 1000;

async function ensureDir() {
  const info = await FileSystem.getInfoAsync(DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
}

// Écriture sûre : d'abord un .tmp, puis remplacement du fichier final. Une
// interruption laisse au pire le .tmp, repris à la lecture.
async function writeJsonFile(path, data) {
  await ensureDir();
  const tmp = `${path}.tmp`;
  await FileSystem.writeAsStringAsync(tmp, JSON.stringify(data));
  await FileSystem.deleteAsync(path, { idempotent: true });
  await FileSystem.moveAsync({ from: tmp, to: path });
}

// Lit le fichier, sinon son .tmp ; undefined si aucun des deux n'est lisible.
async function readJsonFile(path) {
  for (const p of [path, `${path}.tmp`]) {
    try {
      const info = await FileSystem.getInfoAsync(p);
      if (!info.exists) continue;
      return JSON.parse(await FileSystem.readAsStringAsync(p));
    } catch (e) {
      logWarn(`lecture de ${p.split('/').pop()} impossible`, e);
    }
  }
  return undefined;
}

// Chargement avec MIGRATION transparente depuis l'ancienne clé AsyncStorage :
// fichier présent → utilisé ; sinon ancienne clé → écrite dans le fichier
// (attendu), et SEULEMENT ensuite supprimée d'AsyncStorage. Une ancienne clé
// illisible (trop grosse) est supprimée : il suffira de réimporter.
async function loadStored(path, legacyKey) {
  const fromFile = await readJsonFile(path);
  if (fromFile !== undefined) return fromFile;
  let raw;
  try {
    raw = await AsyncStorage.getItem(legacyKey);
  } catch (e) {
    logWarn(`ancienne donnée ${legacyKey} illisible, supprimée`, e);
    await AsyncStorage.removeItem(legacyKey).catch(() => {});
    return null;
  }
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    logWarn(`ancienne donnée ${legacyKey} abîmée, supprimée`, e);
    await AsyncStorage.removeItem(legacyKey).catch(() => {});
    return null;
  }
  try {
    await writeJsonFile(path, data);
    await AsyncStorage.removeItem(legacyKey);
  } catch (e) {
    // Fichier non écrit : l'ancienne clé est GARDÉE, nouvel essai au prochain démarrage.
    logWarn(`migration de ${legacyKey} reportée`, e);
  }
  return data;
}

// Ne garde que la fenêtre utile du guide (voir EPG_PAST_MS / EPG_FUTURE_MS).
function trimEpg(map, now = Date.now()) {
  const out = {};
  for (const k of Object.keys(map || {})) {
    const list = (map[k] || []).filter(
      (p) => (p.stop || p.start) > now - EPG_PAST_MS && p.start < now + EPG_FUTURE_MS
    );
    if (list.length) out[k] = list;
  }
  return out;
}

// Téléchargement texte avec délai maximal et vérification du code HTTP : une
// page d'erreur (404, 500…) n'est jamais analysée comme une playlist.
// `signal` (facultatif) : annulation par l'appelant (écran quitté) ; l'erreur
// levée porte alors `aborted = true`, à ignorer sans rien annoncer.
export async function fetchText(url, timeoutMs, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort);
  }
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`Le serveur a répondu ${resp.status}${resp.statusText ? ` ${resp.statusText}` : ''}.`);
    }
    return await resp.text();
  } catch (e) {
    if (signal?.aborted) {
      const err = new Error('Requête annulée.');
      err.aborted = true;
      throw err;
    }
    if (e?.name === 'AbortError') {
      throw new Error(`Délai dépassé (${Math.round(timeoutMs / 1000)} s).`);
    }
    if (e instanceof TypeError) {
      throw new Error('Adresse injoignable : vérifie l’URL et ta connexion.');
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// Adresses de flux acceptées dans une playlist (toute autre ligne est ignorée).
const STREAM_URL_RE = /^(https?|rtmp|rtsp|rtp|udp|mms):\/\//i;

// Une vraie playlist M3U commence par #EXTM3U (trimStart retire aussi un
// éventuel BOM U+FEFF, considéré comme un espace en JavaScript).
function assertM3U(text) {
  const t = String(text || '').trimStart();
  if (!t.startsWith('#EXTM3U')) throw new Error('Ce fichier n’est pas une playlist M3U.');
}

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
      // Seules les vraies adresses de flux deviennent des chaînes (une page
      // HTML d'erreur ne produit donc aucune fausse chaîne).
      if (!STREAM_URL_RE.test(line)) continue;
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
  // Liste la plus récente, lisible hors rendu (voir importText).
  const playlistsRef = useRef(playlists);
  playlistsRef.current = playlists;
  const [activeId, setActiveId] = useState(null);
  const [epg, setEpg] = useState({}); // { [tvgId]: [{start, stop, title}] }
  const [epgSource, setEpgSource] = useState(null);
  const [ready, setReady] = useState(false);

  // File d'écriture : les enregistrements s'exécutent l'un après l'autre, dans
  // l'ordre (deux écritures rapprochées ne peuvent pas se croiser).
  const writeQueueRef = useRef(Promise.resolve());
  const enqueueWrite = useCallback((fn) => {
    const p = writeQueueRef.current.then(fn, fn);
    writeQueueRef.current = p.catch(() => {});
    return p;
  }, []);

  const savePlaylists = useCallback(
    (nextPlaylists, nextActive) =>
      enqueueWrite(() =>
        writeJsonFile(PLAYLISTS_FILE, { playlists: nextPlaylists, activeId: nextActive })
      ).catch((e) => {
        logWarn('enregistrement des playlists impossible', e);
        AccessibilityInfo.announceForAccessibility("Les playlists n'ont pas pu être enregistrées");
      }),
    [enqueueWrite]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Fichiers, ou migration depuis les anciennes clés AsyncStorage.
      const [data, epgData] = await Promise.all([
        loadStored(PLAYLISTS_FILE, KEY),
        loadStored(EPG_FILE, EPG_KEY),
      ]);
      if (cancelled) return;
      if (data) {
        if (Array.isArray(data.playlists)) {
          setPlaylists(data.playlists);
          setActiveId(data.activeId || data.playlists[0]?.id || null);
        } else if (data.channels) {
          // Migration depuis l'ancien format mono-playlist (enregistrée aussitôt
          // au nouveau format, pour ne pas recréer un identifiant à chaque démarrage).
          const id = newId();
          const pl = { id, name: data.source?.name || 'Playlist', channels: data.channels };
          setPlaylists([pl]);
          setActiveId(id);
          savePlaylists([pl], id);
        }
      }
      if (epgData) {
        // Programmes passés retirés à chaque démarrage (fenêtre utile).
        setEpg(trimEpg(epgData.epg || {}));
        setEpgSource(epgData.source || null);
      }
    })()
      .catch((e) => logWarn('chargement de la TV en direct impossible', e))
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [savePlaylists]);

  const active = useMemo(
    () => playlists.find((p) => p.id === activeId) || playlists[0] || null,
    [playlists, activeId]
  );
  const channels = useMemo(() => active?.channels || [], [active]);

  const persist = useCallback(
    (nextPlaylists, nextActive) => {
      setPlaylists(nextPlaylists);
      setActiveId(nextActive);
      savePlaylists(nextPlaylists, nextActive);
    },
    [savePlaylists]
  );

  // Importe un M3U → AJOUTE une nouvelle playlist et la rend active.
  // L'import depuis un fichier (App.js FileOpenHandler, effet à dépendances
  // figées) ne doit pas partir d'un état figé : on part de `playlistsRef`, la
  // liste la plus récente, mise à jour TOUT DE SUITE (deux imports rapprochés
  // s'ajoutent l'un après l'autre). L'écriture du fichier se fait hors de la
  // mise à jour d'état (pas d'effet de bord dans un `setState`).
  const importText = useCallback(
    (text, name) => {
      assertM3U(text);
      const chans = parseM3U(text);
      if (!chans.length) throw new Error('Aucune chaîne valide dans cette playlist.');
      const id = newId();
      const prev = playlistsRef.current;
      const pl = { id, name: name || `Playlist ${prev.length + 1}`, channels: chans };
      const next = [...prev, pl];
      playlistsRef.current = next;
      setPlaylists(next);
      setActiveId(id);
      savePlaylists(next, id);
      return chans.length;
    },
    [savePlaylists]
  );

  // Fichier local : file:// ou content:// (fichier ouvert depuis une autre app
  // Android). expo-file-system ne lit que les content:// du stockage du
  // téléphone, pas ceux de Drive, d'un mail… : module natif pour ceux-là.
  const importFromUri = useCallback(
    async (uri, name) => {
      const native = uri.startsWith('content://') ? nativeApps() : null;
      const text = native
        ? await native.readText(uri, MAX_PLAYLIST_BYTES)
        : await FileSystem.readAsStringAsync(uri);
      return importText(text, name || 'Fichier M3U');
    },
    [importText]
  );

  // Adresse internet : délai maximal, code HTTP vérifié, puis format M3U.
  const importFromUrl = useCallback(
    async (url, name, { signal } = {}) => {
      const text = await fetchText(String(url).trim(), PLAYLIST_TIMEOUT_MS, signal);
      return importText(text, name);
    },
    [importText]
  );

  // Playlists d'une sauvegarde ([{ name, channels }], déjà vérifiées par
  // utils/backup) : ajoutées, sans changer celle qui est affichée.
  const addPlaylists = useCallback(
    (list) => {
      const added = list.map((p) => ({ id: newId(), name: p.name, channels: p.channels }));
      const next = [...playlistsRef.current, ...added];
      playlistsRef.current = next;
      persist(next, activeId || next[0]?.id || null);
    },
    [activeId, persist]
  );

  const switchPlaylist = useCallback(
    (id) => {
      if (playlists.some((p) => p.id === id)) {
        setActiveId(id);
        savePlaylists(playlists, id);
      }
    },
    [playlists, savePlaylists]
  );

  const removePlaylist = useCallback(
    (id) => {
      const rest = playlists.filter((p) => p.id !== id);
      const nextActive = id === activeId ? rest[0]?.id || null : activeId;
      persist(rest, nextActive);
    },
    [playlists, activeId, persist]
  );

  // Importe un guide XMLTV, filtré sur les chaînes de TOUTES les playlists et
  // réduit à la fenêtre utile (48 h). Le succès n'est renvoyé qu'APRÈS
  // l'enregistrement du fichier.
  const importEpg = useCallback(
    async (url, { signal } = {}) => {
      const xml = await fetchText(String(url).trim(), EPG_TIMEOUT_MS, signal);
      // Écran quitté pendant le téléchargement : on n'importe rien.
      if (signal?.aborted) {
        const err = new Error('Requête annulée.');
        err.aborted = true;
        throw err;
      }
      if (!/<tv[\s>]/i.test(xml)) throw new Error('Ce fichier n’est pas un guide XMLTV.');
      const keepIds = new Set(
        playlists.flatMap((p) => p.channels.map((c) => c.tvgId)).filter(Boolean)
      );
      const map = trimEpg(parseXMLTV(xml, keepIds));
      const count = Object.keys(map).length;
      if (!count) throw new Error('Aucun programme correspondant à tes chaînes dans ce guide.');
      const src = { count, updatedAt: Date.now() };
      // Le guide sert tout de suite, même si l'enregistrement échoue…
      setEpg(map);
      setEpgSource(src);
      try {
        await enqueueWrite(() => writeJsonFile(EPG_FILE, { epg: map, source: src }));
      } catch (e) {
        logWarn('enregistrement du guide impossible', e);
        // … mais on le dit : il faudra le réimporter au prochain démarrage.
        throw new Error(
          'Le guide est chargé mais n’a pas pu être enregistré : il faudra le réimporter au prochain démarrage.'
        );
      }
      return count;
    },
    [playlists, enqueueWrite]
  );

  // Programme en cours (et suivant), d'après le tvg-id d'une chaîne.
  // Les programmes sont triés par début (parseXMLTV) : recherche dichotomique
  // du dernier programme commencé, au lieu de parcourir toute la liste pour
  // chaque chaîne affichée.
  const programsFor = useCallback((tvgId) => {
    const list = tvgId && epg[tvgId];
    if (!list || !list.length) return { now: null, next: null };
    const t = Date.now();
    let lo = 0;
    let hi = list.length - 1;
    let last = -1; // index du dernier programme dont le début est passé
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].start <= t) {
        last = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const p = last >= 0 ? list[last] : null;
    const now = p && (!p.stop || t < p.stop) ? p : null;
    return { now, next: list[last + 1] || null };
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
    enqueueWrite(async () => {
      await FileSystem.deleteAsync(EPG_FILE, { idempotent: true });
      await FileSystem.deleteAsync(`${EPG_FILE}.tmp`, { idempotent: true });
    }).catch((e) => logWarn('suppression du guide impossible', e));
    AsyncStorage.removeItem(EPG_KEY).catch(() => {}); // ancienne clé, au cas où
  }, [persist, enqueueWrite]);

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
      importFromUrl,
      addPlaylists,
      switchPlaylist,
      removePlaylist,
      importEpg,
      programsFor,
      upcomingFor,
      clear,
    }),
    [
      importFromUrl,
      playlists,
      activeId,
      active,
      channels,
      groups,
      epgSource,
      ready,
      importText,
      importFromUri,
      addPlaylists,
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
