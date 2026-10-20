// Client API Jellyfin — toutes les requêtes réseau passent par ici.
import { Platform } from 'react-native';

const CLIENT = 'JellyAccess';
// Nom d'appareil affiché dans le tableau de bord Jellyfin (purement cosmétique).
const DEVICE = Platform.OS === 'ios' ? 'iPhone' : 'Android';
// Identifiant d'appareil envoyé à Jellyfin, PROPRE à l'app Android : le serveur
// distingue les appareils (sessions, reprise, transcodages) par cet identifiant.
// L'ancien « jellyaccess-ios » faisait passer l'Android pour l'iPhone.
const DEVICE_ID = 'jellyaccess-android';
const VERSION = '1.0.0';

// L'API prévient l'app quand le serveur rejette le jeton (401), pour qu'elle
// puisse ramener l'utilisateur à l'écran de connexion.
let unauthorizedHandler = null;
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}
// Le gestionnaire reçoit le jeton de la requête refusée : une requête partie
// avec un ancien jeton (après un changement de compte) peut ainsi être ignorée.
function notifyUnauthorized(token) {
  if (unauthorizedHandler) {
    try {
      unauthorizedHandler(token);
    } catch (e) {
      console.warn('[jellyfin] gestionnaire de session en erreur', e?.message);
    }
  }
}

function authHeader(token) {
  // Jellyfin attend un en-tête d'autorisation formaté, avec le token si connecté.
  let h = `MediaBrowser Client="${CLIENT}", Device="${DEVICE}", DeviceId="${DEVICE_ID}", Version="${VERSION}"`;
  if (token) h += `, Token="${token}"`;
  return h;
}

// `noAuthHook` : ne pas prévenir le gestionnaire de session sur un 401 (sert à
// la vérification de session elle-même, pour éviter une boucle).
async function request(
  server,
  path,
  { method = 'GET', token, body, timeoutMs = 20000, noAuthHook = false } = {}
) {
  const url = `${server.replace(/\/$/, '')}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    // En-tête standard des clients Jellyfin modernes (schéma MediaBrowser).
    Authorization: authHeader(token),
  };
  // Timeout manuel : sans ça, une adresse injoignable fait tourner l'app indéfiniment.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') {
      throw new Error(
        `Délai dépassé (${Math.round(timeoutMs / 1000)} s). Le serveur met trop de temps à répondre.`
      );
    }
    throw new Error(
      'Connexion réseau impossible. Vérifie l’adresse du serveur et ta connexion internet.'
    );
  }
  clearTimeout(timer);
  if (!res.ok) {
    if (res.status === 401) {
      // Sur une requête authentifiée, un 401 signifie que la session a expiré.
      // Sur la connexion elle-même, ce sont les identifiants qui sont faux.
      if (token) {
        const err = new Error('Session expirée : reconnecte-toi.');
        err.sessionExpired = true;
        if (!noAuthHook) notifyUnauthorized(token);
        throw err;
      }
      throw new Error('Identifiant ou mot de passe incorrect (401).');
    }
    throw new Error(`Serveur a répondu ${res.status} ${res.statusText || ''}.`.trim());
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function authenticate(server, username, password) {
  const base = server.replace(/\/$/, '');
  const data = await request(base, '/Users/AuthenticateByName', {
    method: 'POST',
    body: { Username: username, Pw: password },
  });
  return { token: data.AccessToken, userId: data.User.Id, userName: data.User.Name };
}

// Vérifie qu'un jeton est toujours accepté (avant de déclarer une session
// expirée sur la foi d'un seul 401). Renvoie :
//  - 'valid'       : le jeton fonctionne (401 ponctuel, on ne fait rien) ;
//  - 'expired'     : 401 confirmé, le jeton est révoqué ;
//  - 'unreachable' : serveur injoignable ou autre erreur — dans le doute, on
//                    ne déconnecte pas.
export async function verifySession(server, token) {
  try {
    await request(server, '/Users/Me', { token, timeoutMs: 8000, noAuthHook: true });
    return 'valid';
  } catch (e) {
    return e.sessionExpired ? 'expired' : 'unreachable';
  }
}

export function getViews(server, token, userId) {
  return request(server, `/Users/${userId}/Views`, { token }).then((r) => r.Items || []);
}

// Met la bibliothèque « Audiodescriptions » en tête : c'est la priorité n°1 du
// projet pour l'utilisateur aveugle. Utilisé par l'accueil et la bibliothèque.
export function orderViews(views) {
  return [...views].sort((a, b) => {
    const aAD = /audiodescription/i.test(a.Name) ? 0 : 1;
    const bAD = /audiodescription/i.test(b.Name) ? 0 : 1;
    return aAD - bAD;
  });
}

// `opts.timeoutMs` : les requêtes qui demandent les pistes audio (MediaStreams)
// obligent le serveur à analyser chaque fichier — il leur faut plus de temps.
// Renvoie { items, total } pour permettre la pagination.
export function getItemsPage(server, token, userId, params = {}, opts = {}) {
  const q = new URLSearchParams({ UserId: userId, ...params }).toString();
  return request(server, `/Users/${userId}/Items?${q}`, { token, ...opts }).then((r) => ({
    items: r.Items || [],
    total: r.TotalRecordCount ?? (r.Items || []).length,
  }));
}

export function getItems(server, token, userId, params = {}, opts = {}) {
  return getItemsPage(server, token, userId, params, opts).then((r) => r.items);
}

export function getResume(server, token, userId) {
  const q = new URLSearchParams({
    Limit: 20,
    MediaTypes: 'Video',
    Fields: 'PrimaryImageAspectRatio',
  }).toString();
  return request(server, `/Users/${userId}/Items/Resume?${q}`, { token }).then((r) => r.Items || []);
}

// Playlists de l'utilisateur (dossiers navigables).
export function getPlaylists(server, token, userId) {
  return getItems(server, token, userId, {
    IncludeItemTypes: 'Playlist',
    Recursive: 'true',
    SortBy: 'SortName',
    SortOrder: 'Ascending',
    Fields: 'PrimaryImageAspectRatio',
    Limit: 100,
  });
}

// Collections (BoxSet) — regroupements de films/séries.
export function getCollections(server, token, userId) {
  return getItems(server, token, userId, {
    IncludeItemTypes: 'BoxSet',
    Recursive: 'true',
    SortBy: 'SortName',
    SortOrder: 'Ascending',
    Fields: 'PrimaryImageAspectRatio',
    Limit: 100,
  });
}

// Éléments marqués comme favoris.
export function getFavorites(server, token, userId) {
  return getItems(server, token, userId, {
    Filters: 'IsFavorite',
    Recursive: 'true',
    IncludeItemTypes: 'Movie,Series,Episode',
    SortBy: 'SortName',
    SortOrder: 'Ascending',
    Fields: 'PrimaryImageAspectRatio',
    Limit: 100,
  });
}

export function getSeasons(server, token, userId, seriesId) {
  const q = new URLSearchParams({ UserId: userId }).toString();
  return request(server, `/Shows/${seriesId}/Seasons?${q}`, { token }).then((r) => r.Items || []);
}

export function getEpisodes(server, token, userId, seriesId, seasonId) {
  const q = new URLSearchParams({ UserId: userId, SeasonId: seasonId, Fields: 'Overview,MediaSources' }).toString();
  return request(server, `/Shows/${seriesId}/Episodes?${q}`, { token }).then((r) => r.Items || []);
}

// `opts.timeoutMs` : délai maximal (ex. 3 s quand un fichier local peut servir de repli).
export function getItem(server, token, userId, itemId, opts = {}) {
  // Chapters : chapitres ; Trickplay : vignettes d'aperçu de la barre.
  const q = new URLSearchParams({ Fields: 'Chapters,MediaStreams,Overview,Trickplay' }).toString();
  return request(server, `/Users/${userId}/Items/${itemId}?${q}`, { token, ...opts });
}

// Prépare le calcul des vignettes d'aperçu (trickplay) pour un élément.
// Renvoie null si le serveur n'en fournit pas. Sinon une fonction qui, pour une
// position en secondes, donne l'image et le décalage de la planche à découper.
export function makeTrickplay(server, token, item) {
  const base = server.replace(/\/$/, '');
  const perSource = item?.Trickplay && Object.values(item.Trickplay)[0];
  if (!perSource) return null;
  // On prend la plus grande résolution disponible.
  const widths = Object.keys(perSource).map(Number).sort((a, b) => b - a);
  const width = widths[0];
  const info = perSource[width];
  if (!info || !info.Interval) return null;
  const cols = info.TileWidth;
  const rows = info.TileHeight;
  const perSheet = cols * rows;
  return {
    thumbW: info.Width,
    thumbH: info.Height,
    cols,
    rows,
    tileFor(posSec) {
      const idx = Math.floor((posSec * 1000) / info.Interval);
      const sheet = Math.floor(idx / perSheet);
      const cell = idx % perSheet;
      return {
        uri: `${base}/Videos/${item.Id}/Trickplay/${width}/${sheet}.jpg?api_key=${token}`,
        col: cell % cols,
        row: Math.floor(cell / cols),
      };
    },
  };
}

// Marqueurs intro / générique de fin (plugin Media Segments de Jellyfin).
// Renvoie [] si le serveur ou le plugin ne les fournit pas — jamais d'erreur bloquante.
export function getMediaSegments(server, token, itemId) {
  const q = new URLSearchParams({ includeSegmentTypes: 'Intro,Outro,Recap,Preview' }).toString();
  return request(server, `/MediaSegments/${itemId}?${q}`, { token })
    .then((r) => r?.Items || [])
    .catch(() => []);
}

// Marquer vu / non vu.
export function setPlayed(server, token, userId, itemId, played) {
  return request(server, `/Users/${userId}/PlayedItems/${itemId}`, {
    token,
    method: played ? 'POST' : 'DELETE',
  });
}

// Ajouter / retirer des favoris.
export function setFavorite(server, token, userId, itemId, favorite) {
  return request(server, `/Users/${userId}/FavoriteItems/${itemId}`, {
    token,
    method: favorite ? 'POST' : 'DELETE',
  });
}

// Retire un élément de « Reprendre la lecture » en remettant la progression à
// zéro — sans le marquer comme vu. Deux routes selon la version de Jellyfin.
export async function removeFromResume(server, token, userId, itemId) {
  const body = { PlaybackPositionTicks: 0, PlayedPercentage: 0, Played: false };
  try {
    await request(server, `/UserItems/${itemId}/UserData?userId=${userId}`, {
      token,
      method: 'POST',
      body,
    });
    return;
  } catch {}
  await request(server, `/Users/${userId}/Items/${itemId}/UserData`, {
    token,
    method: 'POST',
    body,
  });
}

// Enregistre une position de reprise sans lecture en cours (envoi différé des
// positions prises hors ligne). Ne touche pas à l'état « vu ». Deux routes selon
// la version de Jellyfin, comme removeFromResume.
export async function setPlaybackPosition(server, token, userId, itemId, positionTicks, lastPlayedMs) {
  const body = { PlaybackPositionTicks: Math.max(0, Math.floor(positionTicks || 0)) };
  if (lastPlayedMs) body.LastPlayedDate = new Date(lastPlayedMs).toISOString();
  try {
    await request(server, `/UserItems/${itemId}/UserData?userId=${userId}`, {
      token,
      method: 'POST',
      body,
    });
    return;
  } catch (e) {
    if (e.sessionExpired) throw e;
  }
  await request(server, `/Users/${userId}/Items/${itemId}/UserData`, {
    token,
    method: 'POST',
    body,
  });
}

export function search(server, token, userId, term) {
  return getItems(server, token, userId, {
    searchTerm: term,
    Recursive: 'true',
    IncludeItemTypes: 'Movie,Series,Episode',
    Limit: 50,
    Fields: 'Overview',
  });
}

export function imageUrl(server, itemId, tag, type = 'Primary') {
  const base = `${server.replace(/\/$/, '')}/Items/${itemId}/Images/${type}`;
  return tag ? `${base}?tag=${tag}&quality=90` : base;
}

// Conteneurs qu'ExoPlayer (lecteur Android) ouvre directement : MKV et WebM
// compris — inutile de faire remuxer le serveur pour eux.
const DIRECT_PLAY_CONTAINERS = /^(mp4|m4v|mov|mkv|webm)$/i;
// Conteneurs gardés tels quels au TÉLÉCHARGEMENT (le fichier local est enregistré
// en .mp4) : inchangé, les autres restent convertis en MP4 par le serveur.
const DOWNLOAD_AS_IS_CONTAINERS = /^(mp4|m4v|mov)$/i;

// Jellyfin peut décrire un conteneur par une liste (« matroska,webm »).
function isDirectPlayContainer(container) {
  return String(container || '')
    .split(',')
    .some((c) => DIRECT_PLAY_CONTAINERS.test(c.trim()));
}

// Profil d'appareil déclaré à Jellyfin : ce que le téléphone Android lit
// nativement (ExoPlayer), et comment ré-emballer le reste (HLS en copie de flux
// → quasi zéro CPU sur le NAS, qui n'a pas de transcodage matériel).
// Les pistes audio hors de cette liste (DTS, TrueHD…) déclenchent toujours une
// conversion côté serveur, même dans un MKV.
const DEVICE_PROFILE = {
  MaxStreamingBitrate: 120000000,
  DirectPlayProfiles: [
    {
      Container: 'mp4,m4v,mov,mkv,webm',
      Type: 'Video',
      VideoCodec: 'h264,hevc,vp9',
      AudioCodec: 'aac,mp3,ac3,eac3,flac,alac,opus,vorbis',
    },
  ],
  TranscodingProfiles: [
    {
      Container: 'mp4',
      Type: 'Video',
      VideoCodec: 'hevc,h264',
      AudioCodec: 'aac,mp3,ac3,eac3',
      Protocol: 'hls',
      Context: 'Streaming',
      MinSegments: 1,
      BreakOnNonKeyFrames: true,
    },
  ],
  CodecProfiles: [],
  SubtitleProfiles: [],
};

// Négocie avec le serveur la meilleure façon de lire un élément.
// Renvoie { uri, mediaSource, playSessionId, playMethod }, où playMethod est la
// méthode réellement utilisée, à déclarer à Jellyfin :
//  - 'DirectPlay'   : fichier d'origine lu tel quel ;
//  - 'DirectStream' : flux du serveur que Jellyfin annonce comme simple
//                     ré-emballage (SupportsDirectStream, copie des pistes) ;
//  - 'Transcode'    : flux converti par le serveur (codec, plafond de débit…).
export async function resolvePlayback(
  server,
  token,
  userId,
  itemId,
  { audioStreamIndex, maxBitrate } = {}
) {
  const base = server.replace(/\/$/, '');
  const bitrate = maxBitrate > 0 ? maxBitrate : DEVICE_PROFILE.MaxStreamingBitrate;
  const profile = { ...DEVICE_PROFILE, MaxStreamingBitrate: bitrate };
  // Un plafond de débit impose un vrai transcodage : on retire la lecture
  // directe pour que le serveur respecte la limite.
  if (maxBitrate > 0) profile.DirectPlayProfiles = [];
  const body = {
    UserId: userId,
    DeviceProfile: profile,
    AutoOpenLiveStream: true,
    MaxStreamingBitrate: bitrate,
  };
  if (audioStreamIndex != null) body.AudioStreamIndex = audioStreamIndex;
  const info = await request(base, `/Items/${itemId}/PlaybackInfo?UserId=${userId}`, {
    method: 'POST',
    token,
    body,
  });
  const ms = info?.MediaSources?.[0];
  if (!ms) throw new Error('Aucune source de lecture renvoyée par le serveur.');
  let uri;
  let playMethod;
  if (maxBitrate > 0 && ms.TranscodingUrl) {
    // Plafond de débit : vrai transcodage imposé.
    uri = `${base}${ms.TranscodingUrl}`;
    playMethod = 'Transcode';
  } else if (ms.SupportsDirectPlay && isDirectPlayContainer(ms.Container)) {
    // Fichier d'origine (MP4, MKV, WebM…) lu directement par ExoPlayer.
    uri = `${base}/Videos/${itemId}/stream?static=true&mediaSourceId=${ms.Id}&api_key=${token}`;
    playMethod = 'DirectPlay';
  } else if (ms.TranscodingUrl) {
    // Flux HLS préparé par le serveur : ré-emballage ou conversion.
    uri = `${base}${ms.TranscodingUrl}`;
    playMethod = ms.SupportsDirectStream ? 'DirectStream' : 'Transcode';
  } else {
    uri = `${base}/Videos/${itemId}/stream?static=true&api_key=${token}`;
    playMethod = 'DirectPlay';
  }
  return { uri, mediaSource: ms, playSessionId: info.PlaySessionId, playMethod };
}

// Repère la piste audiodescription dans les MediaStreams d'un élément.
export function findAudioDescriptionIndex(item) {
  const streams = item?.MediaStreams || [];
  const ad = streams.find(
    (s) =>
      s.Type === 'Audio' &&
      /audiodescription|audio.?description|malvoyant|\bad\b/i.test(
        `${s.DisplayTitle || ''} ${s.Title || ''}`
      )
  );
  return ad ? ad.Index : null;
}

// URL de téléchargement : fichier d'origine s'il est déjà en MP4/MOV, sinon
// conversion en MP4 par le serveur (copie des flux compatibles → CPU léger).
export function downloadUrl(server, token, itemId, container) {
  const base = server.replace(/\/$/, '');
  if (DOWNLOAD_AS_IS_CONTAINERS.test(container || '')) {
    return `${base}/Videos/${itemId}/stream?static=true&api_key=${token}`;
  }
  const params = new URLSearchParams({
    api_key: token,
    DeviceId: DEVICE_ID,
    VideoCodec: 'hevc,h264',
    AudioCodec: 'aac,mp3',
    AllowVideoStreamCopy: 'true',
    AllowAudioStreamCopy: 'true',
    static: 'false',
  });
  return `${base}/Videos/${itemId}/stream.mp4?${params.toString()}`;
}

// Suivi de la progression côté serveur (reprendre plus tard, sur tous les appareils).
// PlaySessionId permet aussi au serveur d'arrêter son ffmpeg à la fin d'un remux.
// playMethod : méthode réelle ('DirectPlay' | 'DirectStream' | 'Transcode').
export function reportStart(server, token, itemId, playSessionId, playMethod = 'DirectPlay') {
  return request(server, '/Sessions/Playing', {
    method: 'POST',
    token,
    body: { ItemId: itemId, PlayMethod: playMethod, PlaySessionId: playSessionId },
  }).catch(() => {});
}

export function reportProgress(
  server,
  token,
  itemId,
  positionTicks,
  isPaused,
  playSessionId,
  playMethod = 'DirectPlay'
) {
  return request(server, '/Sessions/Playing/Progress', {
    method: 'POST',
    token,
    body: {
      ItemId: itemId,
      PositionTicks: positionTicks,
      IsPaused: !!isPaused,
      PlayMethod: playMethod,
      PlaySessionId: playSessionId,
    },
  })
    .then(() => true)
    .catch(() => false); // false = non reçu (hors ligne) : la position est gardée en local
}

export function reportStopped(server, token, itemId, positionTicks, playSessionId) {
  return request(server, '/Sessions/Playing/Stopped', {
    method: 'POST',
    token,
    body: { ItemId: itemId, PositionTicks: positionTicks, PlaySessionId: playSessionId },
  })
    .then(() => true)
    .catch(() => false);
}

// --- Synchronisation des réglages entre appareils ---
// Jellyfin offre un espace de stockage par utilisateur (DisplayPreferences) avec
// un dictionnaire libre « CustomPrefs ». On y range nos réglages en JSON, ce qui
// les rend identiques sur tous les appareils du même compte.
const PREFS_ID = 'jellyaccess';

// Réglages sensibles ou propres à l'appareil/réseau : ne JAMAIS les envoyer au
// serveur Jellyfin (le jeton de l'enregistreur y serait stocké en clair, et les
// adresses locales n'ont aucun sens sur un autre appareil).
// S'y ajoutent les réglages propres à CE téléphone (stockage, réseau) et le
// choix même de synchroniser, qui se fait appareil par appareil.
const NON_SYNCED_KEYS = [
  'recorderToken',
  'recorderUrl',
  'recorderUrlRemote',
  'autoDeleteWatched',
  'autoDownloadNext',
  'maxBitrate',
  'syncSettings',
];

function stripNonSynced(obj) {
  if (!obj) return obj;
  const clean = { ...obj };
  for (const k of NON_SYNCED_KEYS) delete clean[k];
  return clean;
}

export async function getSyncedSettings(server, token, userId) {
  const q = new URLSearchParams({ userId, client: 'JellyAccess' }).toString();
  const dp = await request(server, `/DisplayPreferences/${PREFS_ID}?${q}`, { token }).catch(() => null);
  const raw = dp?.CustomPrefs?.settings;
  if (!raw) return null;
  try {
    // On retire aussi les champs sensibles d'un éventuel enregistrement ancien,
    // pour qu'une valeur périmée du serveur n'écrase pas la config locale.
    return stripNonSynced(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function saveSyncedSettings(server, token, userId, settingsObj) {
  const q = new URLSearchParams({ userId, client: 'JellyAccess' }).toString();
  // On récupère l'objet existant pour ne pas écraser les autres champs.
  const dp =
    (await request(server, `/DisplayPreferences/${PREFS_ID}?${q}`, { token }).catch(() => null)) || {};
  const body = {
    Id: PREFS_ID,
    Client: 'JellyAccess',
    ViewType: dp.ViewType || '',
    SortBy: dp.SortBy || 'SortName',
    SortOrder: dp.SortOrder || 'Ascending',
    RememberIndexing: dp.RememberIndexing || false,
    RememberSorting: dp.RememberSorting || false,
    PrimaryImageHeight: dp.PrimaryImageHeight || 250,
    PrimaryImageWidth: dp.PrimaryImageWidth || 250,
    ScrollDirection: dp.ScrollDirection || 'Horizontal',
    ShowBackdrop: dp.ShowBackdrop ?? true,
    ShowSidebar: dp.ShowSidebar ?? false,
    IndexBy: dp.IndexBy || null,
    // Le jeton et les adresses de l'enregistreur ne quittent jamais l'appareil.
    CustomPrefs: { ...(dp.CustomPrefs || {}), settings: JSON.stringify(stripNonSynced(settingsObj)) },
  };
  return request(server, `/DisplayPreferences/${PREFS_ID}?${q}`, { method: 'POST', token, body }).catch(
    () => {}
  );
}

// 1 seconde = 10 000 000 ticks côté Jellyfin.
export const TICKS_PER_SECOND = 10000000;
