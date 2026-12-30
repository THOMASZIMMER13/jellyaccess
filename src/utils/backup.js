/**
 * Sauvegarde des réglages dans un fichier (Réglages, Sauvegarde) — Android.
 *
 * Le fichier contient les réglages du téléphone, les adresses de secours et, si
 * l'utilisateur le demande, ses playlists TV. JAMAIS de mot de passe ni de
 * jeton : seuls les réglages décrits dans FIELDS sortent de l'app.
 *
 * À l'import, tout est vérifié : le fichier peut venir d'ailleurs, d'une autre
 * version, ou avoir été modifié. Une valeur inconnue ou anormale est ignorée,
 * et rien ne change avant que l'utilisateur ait vu la liste des changements.
 */
import * as IntentLauncher from 'expo-intent-launcher';
import { normalizeServer } from '../api/jellyfin';
import { nativeApps } from './apkCheck';

const APP = 'JellyAccess';
const FORMAT = 1;
const MAX_BYTES = 30 * 1024 * 1024; // une grosse playlist tient largement
const STREAM_URL_RE = /^(https?|rtmp|rtsp|rtp|udp|mms):\/\//i;
const WEB_URL_RE = /^https?:\/\/[^\s/]+/i;

// --- Réglages sauvegardés -------------------------------------------------------

const toggle = (label) => ({
  label,
  ok: (v) => typeof v === 'boolean',
  show: (v) => (v ? 'activé' : 'désactivé'),
});
const choice = (label, names) => ({
  label,
  ok: (v) => typeof v === 'string' && Object.hasOwn(names, v),
  show: (v) => names[v] ?? String(v),
});
const number = (label, values, show = String) => ({ label, ok: (v) => values.includes(v), show });
const address = (label) => ({
  label,
  ok: (v) => v === '' || isAddress(v),
  show: (v) => v || 'aucune',
});

const seconds = (v) => `${v} secondes`;

/** Adresse web SANS identifiant dedans (« https://nom:motdepasse@… » est refusée). */
function isAddress(v) {
  return typeof v === 'string' && v.length < 500 && WEB_URL_RE.test(v) && !/^\w+:\/\/[^/]*@/.test(v);
}

/** Tous les réglages exportés, avec leur nom à l'écran. Le jeton n'y est PAS. */
export const FIELDS = {
  playbackSpeed: number('Vitesse de lecture', [0.75, 1, 1.25, 1.5, 2], (v) => `${v} fois`.replace('.', ',')),
  preferAudioDescription: toggle('Audiodescription automatique'),
  localAudioDecoding: toggle('Décoder le son sur le téléphone'),
  autoPlayNext: toggle('Épisode suivant automatique'),
  autoDeleteWatched: toggle('Supprimer après visionnage'),
  autoDownloadNext: toggle('Télécharger le prochain épisode'),
  introduceEpisode: choice('Présenter au démarrage', { off: 'non', title: 'titre', full: 'titre et résumé' }),
  maxParallelDownloads: number('Téléchargements simultanés', [1, 2, 3, 4]),
  skipBackwardSeconds: number('Reculer de', [10, 15, 30], seconds),
  skipForwardSeconds: number('Avancer de', [15, 30, 60], seconds),
  audioOnlyMode: choice('Son seul en lecture', { off: 'jamais', mobile: 'hors Wi-Fi', always: 'toujours' }),
  audioOnlyDownloads: toggle('Télécharger le son seul'),
  smartDownloads: toggle('Téléchargements intelligents'),
  smartDownloadsCount: number('Épisodes gardés par série', [1, 2, 3, 4, 5]),
  smartDownloadsScope: choice('Séries des téléchargements intelligents', {
    inprogress: 'en cours',
    favorites: 'mes favoris',
  }),
  announceNewEpisodes: toggle('Annoncer les nouveaux épisodes'),
  newEpisodesScope: choice('Séries des nouveaux épisodes', { all: 'toutes', favorites: 'mes favoris' }),
  notifyNewEpisodes: toggle('Notification des nouveaux épisodes'),
  autoDownloadNewEpisodes: toggle('Télécharger les nouveaux épisodes'),
  maxBitrate: number('Qualité de lecture', [0, 8000000, 4000000, 2000000], (v) =>
    v ? `${v / 1000000} mégabits par seconde` : "qualité d'origine"
  ),
  syncSettings: toggle('Synchroniser mes réglages'),
  autoCheckUpdates: toggle('Vérifier les mises à jour au lancement'),
  recorderUrl: address("Adresse du service d'enregistrement"),
  recorderUrlRemote: address("Adresse distante du service d'enregistrement"),
};

// --- Contenu du fichier (fonctions pures, testées) --------------------------------

const CHANNEL_KEYS = ['name', 'group', 'logo', 'tvgId', 'userAgent', 'url'];

function cleanChannel(c) {
  if (!c || typeof c.url !== 'string' || !STREAM_URL_RE.test(c.url)) return null;
  const out = {};
  for (const k of CHANNEL_KEYS) if (typeof c[k] === 'string') out[k] = c[k].slice(0, 4000);
  return { ...out, name: out.name || 'Chaîne', group: out.group || 'Autres', logo: out.logo || '' };
}

function cleanPlaylists(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((p) => ({
      name: (typeof p?.name === 'string' && p.name.trim().slice(0, 200)) || 'Playlist',
      channels: (Array.isArray(p?.channels) ? p.channels : []).map(cleanChannel).filter(Boolean),
    }))
    .filter((p) => p.channels.length);
}

/** Texte du fichier de sauvegarde. `playlists` : vide si l'utilisateur n'en veut pas. */
export function buildBackup({ settings, accounts = [], playlists = [], version, now = new Date() }) {
  const kept = {};
  for (const [k, f] of Object.entries(FIELDS)) if (f.ok(settings[k])) kept[k] = settings[k];
  const servers = {};
  for (const a of accounts) {
    if (a.altServer && a.serverId && isAddress(a.server) && isAddress(a.altServer)) {
      servers[normalizeServer(a.server)] = {
        server: normalizeServer(a.server),
        altServer: normalizeServer(a.altServer),
        serverId: a.serverId,
      };
    }
  }
  return JSON.stringify(
    {
      app: APP,
      format: FORMAT,
      version,
      date: now.toISOString(),
      settings: kept,
      servers: Object.values(servers),
      playlists: cleanPlaylists(playlists),
    },
    null,
    1
  );
}

/** Lit le texte d'une sauvegarde. Lève une erreur au message lisible. */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    data = null;
  }
  if (data?.app !== APP || typeof data.settings !== 'object' || !data.settings) {
    throw new Error("Ce fichier n'est pas une sauvegarde de JellyAccess.");
  }
  if (!(data.format <= FORMAT)) {
    throw new Error("Cette sauvegarde vient d'une version plus récente : mets d'abord l'app à jour.");
  }
  const settings = {};
  for (const [k, f] of Object.entries(FIELDS)) {
    if (Object.hasOwn(data.settings, k) && f.ok(data.settings[k])) settings[k] = data.settings[k];
  }
  const servers = (Array.isArray(data.servers) ? data.servers : []).filter(
    (s) => s && isAddress(s.server) && isAddress(s.altServer) && s.serverId && typeof s.serverId === 'string'
  );
  return { settings, servers, playlists: cleanPlaylists(data.playlists) };
}

const channelUrls = (p) => p.channels.map((c) => c.url).join('\n');

/**
 * Ce que l'import changerait. `lines` est lu à l'utilisateur AVANT d'appliquer ;
 * `notes` : ce qui ne peut pas être repris.
 */
export function planImport(backup, { settings, accounts = [], playlists = [] }) {
  const lines = [];
  const notes = [];
  const patch = {};
  for (const [k, value] of Object.entries(backup.settings)) {
    if (value === settings[k]) continue;
    patch[k] = value;
    const f = FIELDS[k];
    lines.push(`${f.label} : ${f.show(value)}. Avant : ${f.show(settings[k])}`);
  }
  const addresses = [];
  for (const s of backup.servers) {
    const server = normalizeServer(s.server);
    const altServer = normalizeServer(s.altServer);
    const mine = accounts.filter((a) => normalizeServer(a.server) === server);
    if (!mine.length) {
      notes.push(`Adresse de secours de ${server} non reprise : aucun compte sur ce serveur.`);
      continue;
    }
    // Un autre identifiant connu = un autre serveur : le jeton n'ira pas là-bas.
    const todo = mine.filter((a) => a.altServer !== altServer && (!a.serverId || a.serverId === s.serverId));
    if (!todo.length) continue;
    addresses.push(...todo.map((a) => ({ userId: a.userId, altServer, serverId: s.serverId })));
    lines.push(`Adresse de secours de ${server} : ${altServer}. Avant : ${todo[0].altServer || 'aucune'}`);
  }
  const known = new Set(playlists.map(channelUrls));
  const added = backup.playlists.filter((p) => !known.has(channelUrls(p)));
  for (const p of added) {
    lines.push(`Playlist TV ajoutée : ${p.name}, ${p.channels.length} chaîne${p.channels.length > 1 ? 's' : ''}`);
  }
  return { lines, notes, patch, addresses, playlists: added };
}

/** « JellyAccess-reglages-2026-12-30.json » */
export function backupFileName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `JellyAccess-reglages-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
}

// --- Fichier choisi dans la fenêtre d'Android ---------------------------------------

async function pick(action, params) {
  const r = await IntentLauncher.startActivityAsync(action, {
    category: 'android.intent.category.OPENABLE',
    ...params,
  });
  return r?.resultCode === -1 && r.data ? r.data : null; // -1 : RESULT_OK
}

/** Demande où ranger le fichier et l'écrit. Faux si l'utilisateur renonce. */
export async function saveBackupFile(text) {
  const uri = await pick('android.intent.action.CREATE_DOCUMENT', {
    type: 'application/json',
    extra: { 'android.intent.extra.TITLE': backupFileName() },
  });
  if (!uri) return false;
  await nativeApps().writeText(uri, text);
  return true;
}

/** Demande un fichier et renvoie son texte ; null si l'utilisateur renonce. */
export async function openBackupFile() {
  // Tous types : selon l'app de stockage, un .json n'est pas annoncé comme tel.
  const uri = await pick('android.intent.action.OPEN_DOCUMENT', { type: '*/*' });
  if (!uri) return null;
  return nativeApps().readText(uri, MAX_BYTES);
}
