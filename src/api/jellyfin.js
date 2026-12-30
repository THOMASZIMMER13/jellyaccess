// Client API Jellyfin — toutes les requêtes réseau passent par ici.
import { Platform } from 'react-native';
import { sameLanguage, frenchSeasonName } from '../utils/mediaUtils';
import { hostOf, isPrivateHost } from '../utils/network';
import appConfig from '../../app.json';

const CLIENT = 'JellyAccess';
// Nom d'appareil affiché dans le tableau de bord Jellyfin (purement cosmétique).
const DEVICE = Platform.OS === 'ios' ? 'iPhone' : 'Android';
// Identifiant d'appareil envoyé à Jellyfin, PROPRE à l'app Android : le serveur
// distingue les appareils (sessions, reprise, transcodages) par cet identifiant.
// L'ancien « jellyaccess-ios » faisait passer l'Android pour l'iPhone.
// Propre à chaque installation : voir utils/deviceId, qui le fixe au démarrage.
let deviceId = 'jellyaccess-android';
export function setDeviceId(id) {
  if (id) deviceId = id;
}
// Version déclarée au serveur (tableau de bord Jellyfin) : celle de l'app,
// lue dans app.json — une seule source, plus de valeur recopiée à la main.
const VERSION = appConfig?.expo?.version || '0.0.0';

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
  let h = `MediaBrowser Client="${CLIENT}", Device="${DEVICE}", DeviceId="${deviceId}", Version="${VERSION}"`;
  if (token) h += `, Token="${token}"`;
  return h;
}

// En-têtes des flux média (lecture, téléchargement) : le jeton voyage dans
// l'en-tête d'autorisation, pas dans l'adresse — il n'apparaît donc ni dans
// les journaux du serveur ou du proxy inversé, ni dans l'historique réseau.
// expo-video les applique à TOUTES les requêtes d'une source (playlists et
// segments HLS compris), la lib de téléchargement aussi (reprises incluses).
export function mediaHeaders(token) {
  return { Authorization: authHeader(token) };
}

// Retire le jeton qu'ajoute le serveur aux adresses de flux converti
// (`ApiKey=` ou `api_key=` selon la version de Jellyfin) : l'en-tête suffit.
function stripApiKey(url) {
  const [path, query] = String(url).split('?');
  if (!query) return url;
  const kept = query.split('&').filter((p) => !/^(api_key|apikey)=/i.test(p));
  return kept.length ? `${path}?${kept.join('&')}` : path;
}

// `noAuthHook` : ne pas prévenir le gestionnaire de session sur un 401 (sert à
// la vérification de session elle-même, pour éviter une boucle).
// `signal` (facultatif) : annulation demandée par l'écran (démontage, nouvelle
// recherche…). Une requête ainsi annulée lève une erreur `aborted: true`, que
// les écrans ignorent (aucun message d'erreur affiché).
async function requestAt(
  base,
  path,
  { method = 'GET', token, body, timeoutMs = 20000, noAuthHook = false, signal } = {}
) {
  const url = `${base}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    // En-tête standard des clients Jellyfin modernes (schéma MediaBrowser).
    Authorization: authHeader(token),
  };
  // Timeout manuel : sans ça, une adresse injoignable fait tourner l'app indéfiniment.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Annulation venant de l'écran, combinée avec le délai maximal.
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort);
  }
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      // Même délai compté par le système (correctif whatwg-fetch) : les
      // minuteries JavaScript sont en pause écran verrouillé.
      timeoutMs,
    });
  } catch (e) {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (signal?.aborted) {
      const err = new Error('Requête annulée.');
      err.aborted = true;
      throw err;
    }
    // `offline` : le serveur n'a pas été joint (délai ou réseau). L'appelant
    // peut alors garder l'action sur le téléphone et la renvoyer plus tard.
    if (e.name === 'AbortError' || /timed out/i.test(e.message || '')) {
      const err = new Error(
        `Délai dépassé (${Math.round(timeoutMs / 1000)} s). Le serveur met trop de temps à répondre.`
      );
      err.offline = true;
      err.timeout = true;
      throw err;
    }
    const err = new Error(
      'Connexion réseau impossible. Vérifie l’adresse du serveur et ta connexion internet.'
    );
    err.offline = true;
    throw err;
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
  let text;
  try {
    text = await res.text();
  } catch (e) {
    if (signal?.aborted) {
      const err = new Error('Requête annulée.');
      err.aborted = true;
      throw err;
    }
    throw e;
  } finally {
    signal?.removeEventListener('abort', onExternalAbort);
  }
  return text ? JSON.parse(text) : null;
}

// ---------------------------------------------------------------------------
// Adresses du serveur. L'adresse PRINCIPALE est l'identité du compte (clé des
// téléchargements, positions, caches) et ne change jamais. Une adresse de
// SECOURS facultative (souvent l'adresse locale) peut s'y ajouter. Les
// requêtes partent vers l'adresse « choisie » ; si le réseau ne joint pas le
// serveur, l'autre adresse est essayée aussitôt (après avoir vérifié que c'est
// bien le même serveur Jellyfin) et devient la choisie.
// ---------------------------------------------------------------------------
const addressBook = {}; // principale → { list: [principale, secours?], serverId }
const chosenAddress = {}; // principale → adresse utilisée
const addressListeners = new Set();

export function normalizeServer(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function notifyAddress() {
  addressListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // un abonné en erreur ne bloque pas les autres
    }
  });
}

/** Prévenu quand l'adresse utilisée change. Renvoie le désabonnement. */
export function subscribeServerAddress(cb) {
  addressListeners.add(cb);
  return () => addressListeners.delete(cb);
}

/** Enregistre les adresses d'un compte (appelé par AuthContext). */
export function setServerAddresses(server, altServer, serverId) {
  const main = normalizeServer(server);
  if (!main) return;
  const alt = normalizeServer(altServer);
  const list = alt && alt !== main ? [main, alt] : [main];
  addressBook[main] = { list, serverId: serverId || addressBook[main]?.serverId || null };
  if (!list.includes(chosenAddress[main])) {
    chosenAddress[main] = main;
    notifyAddress();
  }
}

export function serverAddresses(server) {
  const main = normalizeServer(server);
  return addressBook[main]?.list || [main];
}

/** Adresse à utiliser pour joindre ce serveur (principale ou secours). */
export function baseFor(server) {
  const main = normalizeServer(server);
  return chosenAddress[main] || main;
}

function chooseAddress(main, url) {
  if (chosenAddress[main] === url) return;
  chosenAddress[main] = url;
  console.log(`[serveur] adresse utilisée : ${url === main ? 'principale' : 'secours'}`);
  notifyAddress();
}

/** Infos publiques d'un serveur (sans jeton) : { Id, ServerName, LocalAddress… }. */
export async function fetchPublicInfo(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${normalizeServer(url)}/System/Info/Public`, {
      signal: controller.signal,
      timeoutMs, // délai natif : valable écran verrouillé
    });
    if (!res.ok) throw new Error(`Serveur a répondu ${res.status}.`);
    const info = await res.json();
    if (!info?.Id) throw new Error('Ce n’est pas un serveur Jellyfin.');
    return info;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Vérifie qu'une adresse de secours mène au MÊME serveur Jellyfin que
 * l'adresse principale (le jeton n'est jamais envoyé à un autre serveur).
 * @returns {{ ok: true, serverId } | { ok: false, reason }}
 */
export async function checkSameServer(main, alt) {
  const [a, b] = await Promise.allSettled([fetchPublicInfo(main), fetchPublicInfo(alt)]);
  if (b.status !== 'fulfilled') {
    return { ok: false, reason: 'L’adresse de secours ne répond pas (ou ce n’est pas un serveur Jellyfin).' };
  }
  if (a.status !== 'fulfilled') {
    return {
      ok: false,
      reason: 'L’adresse principale ne répond pas : impossible de vérifier que c’est le même serveur.',
    };
  }
  if (a.value.Id !== b.value.Id) {
    return { ok: false, reason: 'Cette adresse mène à un autre serveur Jellyfin.' };
  }
  return { ok: true, serverId: a.value.Id };
}

/** Adresse locale annoncée par le serveur, si elle diffère de la principale. */
export async function suggestLocalAddress(server) {
  try {
    const info = await fetchPublicInfo(baseFor(server), 5000);
    const local = normalizeServer(info?.LocalAddress);
    return local && local !== normalizeServer(server) ? local : null;
  } catch {
    return null;
  }
}

// Une adresse qui répond ET qui est le bon serveur (même identifiant).
async function answers(main, url, timeoutMs) {
  try {
    const info = await fetchPublicInfo(url, timeoutMs);
    const id = addressBook[main]?.serverId;
    return !id || info.Id === id;
  } catch {
    return false;
  }
}

/**
 * Teste toutes les adresses en même temps (lancement, retour dans l'app,
 * changement de réseau) et choisit : l'adresse locale si elle répond, sinon
 * la première qui répond. Rien ne change si aucune ne répond.
 */
export async function probeServer(server) {
  const main = normalizeServer(server);
  const list = serverAddresses(main);
  if (list.length < 2) return baseFor(main);
  const ok = await Promise.all(list.map((u) => answers(main, u, 4000)));
  const alive = list.filter((_, i) => ok[i]);
  if (alive.length) chooseAddress(main, alive.find((u) => isPrivateHost(hostOf(u))) || alive[0]);
  return baseFor(main);
}

async function request(server, path, opts = {}) {
  const main = normalizeServer(server);
  const base = baseFor(main);
  try {
    return await requestAt(base, path, opts);
  } catch (e) {
    // Bascule seulement si le serveur n'a PAS été joint (réseau, délai).
    if (!e.offline || e.aborted || serverAddresses(main).length < 2) throw e;
    // Délai dépassé sur un envoi (POST…) : il a pu arriver, on ne le rejoue pas.
    const method = String(opts.method || 'GET').toUpperCase();
    if (e.timeout && method !== 'GET') throw e;
    for (const other of serverAddresses(main)) {
      if (other === base) continue;
      if (await answers(main, other, 5000)) {
        chooseAddress(main, other);
        return requestAt(other, path, opts);
      }
    }
    throw e;
  }
}

export async function authenticate(server, username, password) {
  const base = server.replace(/\/$/, '');
  const data = await request(base, '/Users/AuthenticateByName', {
    method: 'POST',
    body: { Username: username, Pw: password },
  });
  return { token: data.AccessToken, userId: data.User.Id, userName: data.User.Name };
}

// --- Connexion par code (Quick Connect de Jellyfin) ---

/** Demande un code à six chiffres. Renvoie { code, secret }. */
export async function startQuickConnect(server) {
  try {
    const r = await request(server, '/QuickConnect/Initiate', { method: 'POST', timeoutMs: 10000 });
    if (r?.Code && r.Secret) return { code: r.Code, secret: r.Secret };
  } catch (e) {
    if (e.offline) throw e;
  }
  throw new Error("Ce serveur n'accepte pas la connexion par code. Utilise ton mot de passe.");
}

/** Le code a-t-il été validé ? Lève une erreur s'il a expiré. */
export async function quickConnectAuthorized(server, secret) {
  const q = new URLSearchParams({ secret }).toString();
  const r = await request(server, `/QuickConnect/Connect?${q}`, { timeoutMs: 10000 });
  return !!r?.Authenticated;
}

/** Ouvre la session une fois le code validé (même résultat que `authenticate`). */
export async function authenticateWithCode(server, secret) {
  const data = await request(normalizeServer(server), '/Users/AuthenticateWithQuickConnect', {
    method: 'POST',
    body: { Secret: secret },
  });
  return { token: data.AccessToken, userId: data.User.Id, userName: data.User.Name };
}

/** Valide le code affiché par un AUTRE appareil : il se connecte à ce compte. */
export async function authorizeQuickConnect(server, token, code) {
  // Demandé d'abord : code désactivé et session expirée donnent la même erreur.
  if ((await request(server, '/QuickConnect/Enabled', { timeoutMs: 10000 })) !== true) {
    throw new Error("Ton serveur n'accepte pas la connexion par code.");
  }
  try {
    const ok = await request(server, `/QuickConnect/Authorize?code=${encodeURIComponent(code)}`, {
      method: 'POST',
      token,
    });
    if (ok === true) return;
  } catch (e) {
    if (e.offline || e.sessionExpired) throw e;
  }
  throw new Error("Code inconnu ou expiré. Vérifie-le sur l'autre appareil.");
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

// `opts.signal` (facultatif) sur les appels de l'accueil et de la recherche :
// annulation quand l'écran est quitté ou qu'une recherche plus récente part.
export function getViews(server, token, userId, { signal } = {}) {
  return request(server, `/Users/${userId}/Views`, { token, signal }).then((r) => r.Items || []);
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

export function getResume(server, token, userId, { signal } = {}) {
  const q = new URLSearchParams({
    Limit: 20,
    MediaTypes: 'Video',
    Fields: 'PrimaryImageAspectRatio',
  }).toString();
  return request(server, `/Users/${userId}/Items/Resume?${q}`, { token, signal }).then(
    (r) => r.Items || []
  );
}

// « À suivre » (Next Up de Jellyfin) : pour chaque série en cours, le
// prochain épisode à regarder une fois le précédent terminé. Les épisodes
// commencés sont exclus (EnableResumable=false) : ils sont déjà dans
// « Reprendre la lecture ».
export function getNextUp(server, token, userId, { signal } = {}) {
  const q = new URLSearchParams({
    UserId: userId,
    Limit: 20,
    Fields: 'PrimaryImageAspectRatio',
    EnableUserData: 'true',
    EnableResumable: 'false',
  }).toString();
  return request(server, `/Shows/NextUp?${q}`, { token, signal }).then((r) => r.Items || []);
}

// Ajouts récents d'une bibliothèque (comme l'accueil web de Jellyfin). Pour
// les séries, le serveur regroupe : il renvoie la série, ou la saison quand
// plusieurs épisodes d'une même saison viennent d'arriver.
export function getLatest(server, token, userId, parentId, { signal } = {}) {
  const q = new URLSearchParams({
    ParentId: parentId,
    Limit: 16,
    Fields: 'PrimaryImageAspectRatio',
    EnableUserData: 'true',
  }).toString();
  return request(server, `/Users/${userId}/Items/Latest?${q}`, { token, signal }).then((r) =>
    Array.isArray(r) ? r : []
  );
}

// Titres similaires à un film ou une série (proposés par le serveur).
export function getSimilar(server, token, userId, itemId, { signal } = {}) {
  const q = new URLSearchParams({
    userId,
    limit: 12,
    Fields: 'PrimaryImageAspectRatio',
  }).toString();
  return request(server, `/Items/${itemId}/Similar?${q}`, { token, signal }).then((r) => r.Items || []);
}

// Genres présents dans un dossier (bibliothèque), triés par nom.
export function getGenres(server, token, userId, parentId, { signal } = {}) {
  const q = new URLSearchParams({
    userId,
    parentId,
    SortBy: 'SortName',
    SortOrder: 'Ascending',
  }).toString();
  return request(server, `/Genres?${q}`, { token, signal }).then((r) => r.Items || []);
}

// Playlists de l'utilisateur (dossiers navigables).
export function getPlaylists(server, token, userId, { signal } = {}) {
  return getItems(
    server,
    token,
    userId,
    {
      IncludeItemTypes: 'Playlist',
      Recursive: 'true',
      SortBy: 'SortName',
      SortOrder: 'Ascending',
      Fields: 'PrimaryImageAspectRatio',
      Limit: 100,
    },
    { signal }
  );
}

// Collections (BoxSet) — regroupements de films/séries.
export function getCollections(server, token, userId, { signal } = {}) {
  return getItems(
    server,
    token,
    userId,
    {
      IncludeItemTypes: 'BoxSet',
      Recursive: 'true',
      SortBy: 'SortName',
      SortOrder: 'Ascending',
      Fields: 'PrimaryImageAspectRatio',
      Limit: 100,
    },
    { signal }
  );
}

// Éléments marqués comme favoris.
export function getFavorites(server, token, userId, { signal } = {}) {
  return getItems(
    server,
    token,
    userId,
    {
      Filters: 'IsFavorite',
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Series,Episode',
      SortBy: 'SortName',
      SortOrder: 'Ascending',
      Fields: 'PrimaryImageAspectRatio',
      Limit: 100,
    },
    { signal }
  );
}

export function getSeasons(server, token, userId, seriesId) {
  const q = new URLSearchParams({ UserId: userId }).toString();
  // Noms de saisons en français (« Season 5 » → « Saison 5 »).
  return request(server, `/Shows/${seriesId}/Seasons?${q}`, { token }).then((r) =>
    (r.Items || []).map((s) => ({ ...s, Name: frenchSeasonName(s.Name) }))
  );
}

// Épisodes qui ont un fichier. Le serveur peut aussi lister des épisodes
// annoncés ou manquants (Jellyfin 12, extension TMDb) : rien à lire ni à
// télécharger, ils n'ont leur place que dans « Prochains épisodes ».
const withFile = (list) => (list || []).filter((e) => e.LocationType !== 'Virtual');

export function getEpisodes(server, token, userId, seriesId, seasonId) {
  const q = new URLSearchParams({ UserId: userId, SeasonId: seasonId, Fields: 'Overview,MediaSources' }).toString();
  return request(server, `/Shows/${seriesId}/Episodes?${q}`, { token }).then((r) =>
    withFile(r.Items).map((e) => (e.SeasonName ? { ...e, SeasonName: frenchSeasonName(e.SeasonName) } : e))
  );
}

/** Épisodes à venir des séries du serveur, du plus proche au plus lointain. */
export function getUpcoming(server, token, userId, { signal } = {}) {
  const q = new URLSearchParams({
    userId,
    limit: '200',
    enableImages: 'false',
    enableUserData: 'false',
  }).toString();
  return request(server, `/Shows/Upcoming?${q}`, { token, signal }).then((r) =>
    (r?.Items || []).filter((e) => e.SeriesId)
  );
}

// `opts.timeoutMs` : délai maximal (ex. 3 s quand un fichier local peut servir de repli).
export function getItem(server, token, userId, itemId, opts = {}) {
  // Chapters : chapitres ; Trickplay : vignettes d'aperçu de la barre.
  const q = new URLSearchParams({ Fields: 'Chapters,MediaStreams,Overview,Trickplay' }).toString();
  // Nom de saison en français, comme dans les listes et les téléchargements :
  // « Season 9 » ici et « Saison 9 » là faisaient croire à deux saisons
  // différentes, et l'enchaînement sautait à la saison suivante.
  return request(server, `/Users/${userId}/Items/${itemId}?${q}`, { token, ...opts }).then((it) =>
    it?.SeasonName ? { ...it, SeasonName: frenchSeasonName(it.SeasonName) } : it
  );
}

// Prépare le calcul des vignettes d'aperçu (trickplay) pour un élément.
// Renvoie null si le serveur n'en fournit pas. Sinon une fonction qui, pour une
// position en secondes, donne l'image et le décalage de la planche à découper.
export function makeTrickplay(server, token, item) {
  const base = baseFor(server);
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
        uri: `${base}/Videos/${item.Id}/Trickplay/${width}/${sheet}.jpg?ApiKey=${token}`, // « api_key » : refusé par Jellyfin 12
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

export function search(server, token, userId, term, { signal } = {}) {
  return getItems(
    server,
    token,
    userId,
    {
      searchTerm: term,
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Series,Episode',
      Limit: 50,
      Fields: 'Overview',
    },
    { signal }
  );
}

// Image demandée À LA TAILLE DE LA VIGNETTE (64 × 90 points, soit 192 × 270
// pixels sur un écran dense), et non en taille d'origine : une affiche pèse
// alors une dizaine de Ko au lieu de plusieurs centaines. Le serveur fabrique
// la vignette une fois, puis la ressert depuis son cache.
export function imageUrl(server, itemId, tag, type = 'Primary', { width = 192, height = 270 } = {}) {
  const base = `${baseFor(server)}/Items/${itemId}/Images/${type}`;
  const size = `fillWidth=${width}&fillHeight=${height}&quality=80`;
  return tag ? `${base}?tag=${tag}&${size}` : `${base}?${size}`;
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
//
// Son Dolby (AC3 / E-AC3), DTS et TrueHD : l'app embarque le décodeur audio
// FFmpeg de Jellyfin (plugins/withFfmpegAudioDecoder.js), utilisé quand le
// téléphone n'a pas de décodeur matériel. Avec le réglage « Décoder le son sur
// le téléphone » (option `dolby`, activé par défaut), ces formats sont donc lus
// tels quels : le NAS n'a plus à convertir le son. Le flux HLS (conversion) ne
// recopie que l'AC3 / E-AC3. Réglage désactivé : ces pistes sont retirées des
// DEUX profils et le serveur convertit le son en AAC, comme avant.
//
// `fallback` : repli après une erreur du lecteur natif.
//  - 1 = audio : plus de lecture directe, vidéo copiée, audio converti (léger) ;
//  - 2 = vidéo : plus de lecture directe, vidéo ré-encodée en H.264 (lourd pour
//        le NAS, mais lisible par tous les téléphones).
const MAX_STREAMING_BITRATE = 120000000;
function buildDeviceProfile({ dolby = false, fallback = 0 } = {}) {
  const dolbyCodecs = dolby ? ',ac3,eac3' : '';
  // Lecture directe : en plus, DTS et TrueHD (décodeur FFmpeg).
  const directCodecs = dolby ? ',ac3,eac3,dts,truehd' : '';
  return {
    MaxStreamingBitrate: MAX_STREAMING_BITRATE,
    DirectPlayProfiles:
      fallback > 0
        ? []
        : [
            {
              Container: 'mp4,m4v,mov,mkv,webm',
              Type: 'Video',
              VideoCodec: 'h264,hevc,vp9',
              AudioCodec: `aac,mp3${directCodecs},flac,alac,opus,vorbis`,
            },
          ],
    TranscodingProfiles: [
      {
        // Segments HLS en MPEG-TS, pas en MP4 fragmenté : en copie de flux HEVC,
        // Jellyfin 12.4 applique « hevc_mp4toannexb » (format TS) même pour des
        // segments fMP4, qui sortent alors illisibles (ExoPlayer : « Top bit not
        // zero »). En TS, ce traitement est le bon.
        Container: 'ts',
        Type: 'Video',
        VideoCodec: fallback >= 2 ? 'h264' : 'hevc,h264',
        AudioCodec: fallback > 0 ? 'aac,mp3' : `aac,mp3${dolbyCodecs}`,
        Protocol: 'hls',
        Context: 'Streaming',
        MinSegments: 1,
        BreakOnNonKeyFrames: true,
      },
    ],
    CodecProfiles: [],
    // Sous-titres TEXTE uniquement (les sous-titres image PGS / VobSub ne sont
    // pas déclarés : les incruster forcerait un ré-encodage lourd sur le NAS).
    //  - Embed : lecture directe, ExoPlayer lit les sous-titres intégrés au MKV / MP4 ;
    //  - Hls   : flux converti, le serveur les fournit en WebVTT dans le flux HLS.
    // Pas de méthode « External » : expo-video ne sait pas charger un fichier de
    // sous-titres séparé (VideoSource n'a pas de champ pour cela).
    SubtitleProfiles: [
      { Format: 'srt', Method: 'Embed' },
      { Format: 'subrip', Method: 'Embed' },
      { Format: 'ass', Method: 'Embed' },
      { Format: 'ssa', Method: 'Embed' },
      { Format: 'vtt', Method: 'Embed' },
      { Format: 'webvtt', Method: 'Embed' },
      { Format: 'vtt', Method: 'Hls' },
    ],
  };
}

// --- Choix des pistes (langues préférées, audiodescription) ---

// Seuils de reprise RÉGLÉS sur le serveur (Tableau de bord → Lecture →
// Reprendre) : pourcentage minimal / maximal, durée minimale d'une vidéo.
// Lisible par un compte administrateur seulement : null sinon (l'app garde
// alors les valeurs par défaut de Jellyfin).
export function getServerResumeRules(server, token) {
  return request(server, '/System/Configuration', { token, timeoutMs: 8000 }).then((c) =>
    c && typeof c.MinResumePct === 'number'
      ? {
          minPct: c.MinResumePct / 100,
          maxPct: (typeof c.MaxResumePct === 'number' ? c.MaxResumePct : 90) / 100,
          minTicks:
            (typeof c.MinResumeDurationSeconds === 'number' ? c.MinResumeDurationSeconds : 300) *
            TICKS_PER_SECOND,
        }
      : null
  );
}

// ---------------------------------------------------------------------------
// Nouveaux épisodes (accueil, annonce, notifications, téléchargement auto).

/**
 * Derniers épisodes ajoutés au serveur, du plus récent au plus ancien, avec
 * leur date d'ajout (DateCreated). Le serveur n'a pas de filtre « ajouté
 * depuis » : l'app trie par date d'ajout et garde ce qui est plus récent que
 * sa dernière vérification (utils/newEpisodes).
 */
export function getRecentEpisodes(server, token, userId, { limit = 100, signal } = {}) {
  const q = new URLSearchParams({
    IncludeItemTypes: 'Episode',
    Recursive: 'true',
    SortBy: 'DateCreated',
    SortOrder: 'Descending',
    Limit: String(limit),
    Fields: 'DateCreated,PrimaryImageAspectRatio',
    EnableUserData: 'true',
  }).toString();
  return request(server, `/Users/${userId}/Items?${q}`, { token, signal, timeoutMs: 15000 }).then(
    (r) => withFile(r?.Items)
  );
}

/** Tous les épisodes d'une série, dans l'ordre (téléchargements intelligents). */
export function getSeriesEpisodes(server, token, userId, seriesId) {
  const q = new URLSearchParams({ UserId: userId, Fields: 'MediaSources', EnableUserData: 'true' }).toString();
  return request(server, `/Shows/${seriesId}/Episodes?${q}`, { token, timeoutMs: 20000 }).then(
    (r) => withFile(r?.Items)
  );
}

/** Identifiants des séries mises en favori par le compte. */
export function getFavoriteSeriesIds(server, token, userId) {
  const q = new URLSearchParams({
    IncludeItemTypes: 'Series',
    Recursive: 'true',
    Filters: 'IsFavorite',
    Fields: 'PrimaryImageAspectRatio',
  }).toString();
  return request(server, `/Users/${userId}/Items?${q}`, { token, timeoutMs: 15000 }).then((r) =>
    (r?.Items || []).map((s) => s.Id).filter(Boolean)
  );
}

// ---------------------------------------------------------------------------
// Médiathèques du serveur (Réglages, comptes administrateurs uniquement).
// L'app demande seulement à Jellyfin de relire les dossiers ; aucun réglage du
// serveur n'est modifié. Un compte non administrateur reçoit un refus (403).

/** Vrai si le compte connecté est administrateur du serveur. */
export function getIsAdministrator(server, token) {
  return request(server, '/Users/Me', { token, timeoutMs: 8000 }).then(
    (u) => !!u?.Policy?.IsAdministrator
  );
}

/**
 * Médiathèques du serveur, avec l'état de leur actualisation :
 * `active` (RefreshStatus « Active ») et `progress` (0-100, absent au repos).
 */
export function getLibraryFolders(server, token) {
  return request(server, '/Library/VirtualFolders', { token, timeoutMs: 10000 }).then((list) =>
    (list || [])
      .filter((f) => f?.ItemId)
      .map((f) => ({
        id: f.ItemId,
        name: f.Name || 'Médiathèque',
        active: f.RefreshStatus === 'Active',
        progress: typeof f.RefreshProgress === 'number' ? f.RefreshProgress : null,
      }))
  );
}

/** Actualise toutes les médiathèques (tâche « Analyser la médiathèque »). */
export function refreshAllLibraries(server, token) {
  return request(server, '/Library/Refresh', { method: 'POST', token });
}

// Modes d'actualisation d'un élément (mêmes choix que le site Jellyfin) :
//  - scan    : nouveaux fichiers et fichiers modifiés ;
//  - missing : compléter les métadonnées et images manquantes ;
//  - replace : remplacer toutes les métadonnées et images.
const REFRESH_MODES = {
  scan: { MetadataRefreshMode: 'Default', ImageRefreshMode: 'Default', ReplaceAllMetadata: 'false', ReplaceAllImages: 'false' },
  missing: { MetadataRefreshMode: 'FullRefresh', ImageRefreshMode: 'FullRefresh', ReplaceAllMetadata: 'false', ReplaceAllImages: 'false' },
  replace: { MetadataRefreshMode: 'FullRefresh', ImageRefreshMode: 'FullRefresh', ReplaceAllMetadata: 'true', ReplaceAllImages: 'true' },
};

/** Actualise un élément (film, série, médiathèque) et son contenu. */
export function refreshItem(server, token, itemId, mode = 'scan') {
  const q = new URLSearchParams({ Recursive: 'true', ...(REFRESH_MODES[mode] || REFRESH_MODES.scan) });
  return request(server, `/Items/${encodeURIComponent(itemId)}/Refresh?${q.toString()}`, {
    method: 'POST',
    token,
  });
}

/** Actualise une seule médiathèque, comme « Analyser la bibliothèque » du site Jellyfin. */
export function refreshLibrary(server, token, libraryId) {
  return refreshItem(server, token, libraryId, 'scan');
}

/**
 * « Identifier » : correspondances proposées par les sources de métadonnées
 * du serveur (TheMovieDb, TheTVDB…) pour un film ou une série mal reconnu.
 */
export function searchRemoteMatches(server, token, item, { name, year } = {}) {
  const type = item.Type === 'Series' ? 'Series' : 'Movie';
  const y = Number(year);
  return request(server, `/Items/RemoteSearch/${type}`, {
    method: 'POST',
    token,
    timeoutMs: 30000,
    body: {
      ItemId: item.Id,
      IncludeDisabledProviders: false,
      SearchInfo: { Name: name || item.Name, ...(y > 1800 ? { Year: y } : {}) },
    },
  }).then((r) => (Array.isArray(r) ? r : []));
}

/** Applique la correspondance choisie (métadonnées et images remplacées). */
export function applyRemoteMatch(server, token, itemId, result) {
  return request(server, `/Items/RemoteSearch/Apply/${encodeURIComponent(itemId)}?ReplaceAllImages=true`, {
    method: 'POST',
    token,
    timeoutMs: 30000,
    body: result,
  });
}

/** État de la tâche « Analyser la médiathèque » (clé RefreshLibrary). */
export async function getLibraryScanTask(server, token) {
  const tasks = await request(server, '/ScheduledTasks?isHidden=false', {
    token,
    timeoutMs: 10000,
  });
  const t = (tasks || []).find((x) => x?.Key === 'RefreshLibrary');
  return {
    running: !!t && t.State !== 'Idle',
    progress: typeof t?.CurrentProgressPercentage === 'number' ? t.CurrentProgressPercentage : null,
  };
}

// Préférences de lecture du compte Jellyfin (langues audio / sous-titres, mode
// des sous-titres). Une seule requête par jeton ; null si le serveur ne répond pas.
const userConfigCache = new Map(); // token -> Promise<Configuration | null>
export function getUserConfiguration(server, token) {
  if (!userConfigCache.has(token)) {
    userConfigCache.set(
      token,
      request(server, '/Users/Me', { token, timeoutMs: 8000 })
        .then((u) => u?.Configuration || null)
        .catch(() => {
          userConfigCache.delete(token); // réessai à la prochaine lecture
          return null;
        })
    );
  }
  return userConfigCache.get(token);
}

// Piste audiodescription, d'après les métadonnées du SERVEUR (titre du flux) :
// une seule règle pour toute l'app. « AD » doit être un mot entier.
const AUDIO_DESCRIPTION_RE = /audio[\s-]?description|audiodescription|malvoyant|descriptive|\bAD\b/i;
export function findAudioDescriptionStream(streams) {
  return (
    (streams || []).find(
      (s) =>
        s.Type === 'Audio' && AUDIO_DESCRIPTION_RE.test(`${s.DisplayTitle || ''} ${s.Title || ''}`)
    ) || null
  );
}

/** Ce nom de piste désigne-t-il une audiodescription ? */
export function isAudioDescription(name) {
  return AUDIO_DESCRIPTION_RE.test(name || '');
}

/**
 * Pistes à demander au serveur, d'après les flux de l'élément, les préférences
 * du compte et les réglages de l'app. Renvoie { audio, subtitle } :
 *  - audio : Index du flux, ou null (piste par défaut du serveur) ;
 *  - subtitle : Index du flux, -1 (aucun sous-titre) ou null (choix du serveur).
 */
export function pickStreams(streams, config, { preferAudioDescription } = {}) {
  const all = streams || [];
  const audios = all.filter((s) => s.Type === 'Audio');
  // Sous-titres texte seulement (voir SubtitleProfiles).
  const subs = all.filter((s) => s.Type === 'Subtitle' && s.IsTextSubtitleStream !== false);

  let audio = null;
  const ad = preferAudioDescription ? findAudioDescriptionStream(all) : null;
  if (ad) audio = ad.Index;
  else if (config?.AudioLanguagePreference) {
    const pref = audios.find((s) => sameLanguage(s.Language, config.AudioLanguagePreference));
    if (pref) audio = pref.Index;
  }

  if (!config) return { audio, subtitle: null };
  const subPref = config.SubtitleLanguagePreference;
  const inPrefLang = (s) => !subPref || sameLanguage(s.Language, subPref);
  const forced = subs.find((s) => s.IsForced && inPrefLang(s)) || subs.find((s) => s.IsForced);
  let subtitle = null;
  switch (config.SubtitleMode) {
    case 'None':
      subtitle = -1;
      break;
    case 'Always': {
      const s = subs.find(inPrefLang) || subs.find((x) => x.IsDefault);
      subtitle = s ? s.Index : -1;
      break;
    }
    case 'OnlyForced':
      subtitle = forced ? forced.Index : -1;
      break;
    case 'Smart': {
      // Sous-titres seulement si l'audio retenu n'est pas dans la langue des sous-titres.
      const chosen =
        audios.find((s) => s.Index === audio) || audios.find((s) => s.IsDefault) || audios[0];
      if (subPref && chosen && !sameLanguage(chosen.Language, subPref)) {
        const s = subs.find(inPrefLang);
        subtitle = s ? s.Index : forced ? forced.Index : -1;
      } else {
        subtitle = forced ? forced.Index : -1;
      }
      break;
    }
    default: {
      // « Default » : pistes marquées par défaut ou forcées dans le fichier.
      const s = subs.find((x) => x.IsDefault) || forced;
      subtitle = s ? s.Index : -1;
    }
  }
  return { audio, subtitle };
}

// Raisons de conversion (TranscodeReasons) qui imposent de RÉ-ENCODER la
// vidéo. Les autres (conteneur, audio, sous-titres) ne font que ré-emballer la
// vidéo telle quelle : c'est un DirectStream pour Jellyfin.
const VIDEO_TRANSCODE_REASON =
  /^(Video\w*|RefFramesNotSupported|AnamorphicVideoNotSupported|InterlacedVideoNotSupported|ContainerBitrateExceedsLimit)$/;

function transcodeReasons(ms) {
  if (Array.isArray(ms?.TranscodeReasons) && ms.TranscodeReasons.length) return ms.TranscodeReasons;
  const url = ms?.TranscodingUrl || '';
  const q = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  const raw = new URLSearchParams(q).get('TranscodeReasons') || '';
  return raw.split(',').map((r) => r.trim()).filter(Boolean);
}

// Méthode réelle d'un flux converti par le serveur, d'après ses raisons :
// vidéo ré-encodée → 'Transcode' ; vidéo copiée → 'DirectStream'.
function convertedPlayMethod(ms, fallback = 0) {
  if (fallback >= 2) return 'Transcode'; // vidéo ré-encodée en H.264 imposée
  const reasons = transcodeReasons(ms);
  if (!reasons.length) return ms?.SupportsDirectStream ? 'DirectStream' : 'Transcode';
  return reasons.some((r) => VIDEO_TRANSCODE_REASON.test(r)) ? 'Transcode' : 'DirectStream';
}

// Négocie avec le serveur la meilleure façon de lire un élément.
// Renvoie { uri, mediaSource, playSessionId, playMethod }, où playMethod est la
// méthode réellement utilisée, à déclarer à Jellyfin :
//  - 'DirectPlay'   : fichier d'origine lu tel quel ;
//  - 'DirectStream' : flux du serveur où la vidéo est COPIÉE (ré-emballage,
//                     audio ou sous-titres éventuellement convertis) ;
//  - 'Transcode'    : flux où la vidéo est ré-encodée (codec, plafond de débit…).
// La distinction se fait d'après les TranscodeReasons (convertedPlayMethod).
// Options : `dolby` (le téléphone décode AC3 / E-AC3), `fallback` (1 ou 2 :
// repli après une erreur de lecture, voir buildDeviceProfile).
export async function resolvePlayback(
  server,
  token,
  userId,
  itemId,
  { audioStreamIndex, subtitleStreamIndex, maxBitrate, dolby = false, fallback = 0 } = {}
) {
  const base = baseFor(server);
  const bitrate = maxBitrate > 0 ? maxBitrate : MAX_STREAMING_BITRATE;
  const profile = { ...buildDeviceProfile({ dolby, fallback }), MaxStreamingBitrate: bitrate };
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
  // -1 = aucun sous-titre ; null = choix du serveur.
  if (subtitleStreamIndex != null) body.SubtitleStreamIndex = subtitleStreamIndex;
  const info = await request(base, `/Items/${itemId}/PlaybackInfo?UserId=${userId}`, {
    method: 'POST',
    token,
    body,
  });
  const ms = info?.MediaSources?.[0];
  if (!ms) throw new Error('Aucune source de lecture renvoyée par le serveur.');
  let uri;
  let playMethod;
  if ((maxBitrate > 0 || fallback > 0) && ms.TranscodingUrl) {
    // Plafond de débit, ou repli après une erreur : flux converti imposé.
    uri = `${base}${stripApiKey(ms.TranscodingUrl)}`;
    playMethod = convertedPlayMethod(ms, fallback);
  } else if (fallback > 0) {
    // Repli demandé mais le serveur ne propose aucun flux converti : rien de
    // plus à tenter, l'appelant affiche l'erreur.
    throw new Error('le serveur ne propose pas de version convertie');
  } else if (ms.SupportsDirectPlay && isDirectPlayContainer(ms.Container)) {
    // Fichier d'origine (MP4, MKV, WebM…) lu directement par ExoPlayer.
    uri = `${base}/Videos/${itemId}/stream?static=true&mediaSourceId=${ms.Id}`;
    playMethod = 'DirectPlay';
  } else if (ms.TranscodingUrl) {
    // Flux HLS préparé par le serveur : ré-emballage ou conversion.
    uri = `${base}${stripApiKey(ms.TranscodingUrl)}`;
    playMethod = convertedPlayMethod(ms, fallback);
  } else {
    uri = `${base}/Videos/${itemId}/stream?static=true`;
    playMethod = 'DirectPlay';
  }
  // `headers` : à mettre dans la source expo-video (jeton hors de l'URL).
  return {
    uri,
    headers: mediaHeaders(token),
    mediaSource: ms,
    playSessionId: info.PlaySessionId,
    playMethod,
  };
}

// Le fichier d'origine peut-il être gardé TEL QUEL au téléchargement ?
// Oui si son conteneur (MKV, WebM…), sa vidéo et TOUTES ses pistes audio sont
// lisibles par le téléphone (AC3 / E-AC3, DTS, TrueHD seulement avec le
// réglage « Décoder le son sur le téléphone »). Le fichier garde alors son index de
// navigation, toutes ses pistes audio (audiodescription comprise) et ses
// sous-titres. Flux inconnus : non (conversion, sans risque).
const DOWNLOAD_VIDEO_CODECS = /^(h264|hevc|h265|vp9)$/i;
export function canKeepOriginalForDownload(item, { dolby = false } = {}) {
  const ms = item?.MediaSources?.[0];
  const container = ms?.Container || item?.Container;
  if (!isDirectPlayContainer(container)) return false;
  const streams = ms?.MediaStreams || item?.MediaStreams || [];
  const videos = streams.filter((s) => s.Type === 'Video');
  const audios = streams.filter((s) => s.Type === 'Audio');
  if (!videos.length) return false;
  const audioOk = new RegExp(
    `^(aac|mp3|flac|alac|opus|vorbis${dolby ? '|ac3|eac3|dts|truehd' : ''})$`,
    'i'
  );
  return (
    videos.every((s) => DOWNLOAD_VIDEO_CODECS.test(s.Codec || '')) &&
    audios.every((s) => audioOk.test(s.Codec || ''))
  );
}

/**
 * Piste audio à garder quand le serveur CONVERTIT un téléchargement : la
 * conversion n'en garde qu'une, celle marquée « par défaut » si on ne précise
 * rien (souvent l'anglais). Même choix qu'en lecture (pickStreams : piste
 * audiodescription si le réglage est actif, sinon langue audio préférée du
 * compte Jellyfin), puis, à défaut, une piste française (langue de l'app).
 * @returns Index du flux, ou null (piste par défaut du serveur)
 */
export function pickDownloadAudio(streams, config, { preferAudioDescription } = {}) {
  const { audio } = pickStreams(streams, config, { preferAudioDescription });
  if (audio != null) return audio;
  const fr = (streams || []).find((s) => s.Type === 'Audio' && sameLanguage(s.Language, 'fre'));
  return fr ? fr.Index : null;
}

// ---------------------------------------------------------------------------
// Mode « son seul » : le serveur n'envoie que la piste audio d'une vidéo
// (AAC stéréo 128 kb/s), sans image. Beaucoup moins de données en 4G, et des
// téléchargements dix à trente fois plus légers. Points d'accès audio de
// Jellyfin (/Audio/{id}/…), qui acceptent aussi une vidéo : ffmpeg n'en
// garde que le son.
const AUDIO_ONLY_BITRATE = 128000;

/** Flux HLS « son seul » (lecture en ligne, avec avance et recul). */
export function audioOnlyStreamUrl(server, itemId, { mediaSourceId, playSessionId, audioStreamIndex } = {}) {
  const p = new URLSearchParams({
    DeviceId: deviceId,
    MediaSourceId: mediaSourceId || itemId,
    AudioCodec: 'aac',
    AudioBitRate: String(AUDIO_ONLY_BITRATE),
    MaxAudioChannels: '2',
    TranscodingMaxAudioChannels: '2',
    SegmentContainer: 'ts',
  });
  if (playSessionId) p.set('PlaySessionId', playSessionId);
  if (audioStreamIndex != null) p.set('AudioStreamIndex', String(audioStreamIndex));
  return `${baseFor(server)}/Audio/${itemId}/master.m3u8?${p.toString()}`;
}

/**
 * Lecture « son seul » : session de lecture et source obtenues comme pour la
 * vidéo (PlaybackInfo), puis flux audio seul. Même forme que resolvePlayback.
 */
export async function resolveAudioOnlyPlayback(server, token, userId, itemId, { audioStreamIndex } = {}) {
  const base = baseFor(server);
  const body = { UserId: userId, DeviceProfile: buildDeviceProfile({}) };
  if (audioStreamIndex != null) body.AudioStreamIndex = audioStreamIndex;
  const info = await request(base, `/Items/${itemId}/PlaybackInfo?UserId=${userId}`, {
    method: 'POST',
    token,
    body,
  });
  const ms = info?.MediaSources?.[0];
  if (!ms) throw new Error('Aucune source de lecture renvoyée par le serveur.');
  return {
    uri: audioOnlyStreamUrl(server, itemId, {
      mediaSourceId: ms.Id,
      playSessionId: info.PlaySessionId,
      audioStreamIndex,
    }),
    headers: mediaHeaders(token),
    mediaSource: ms,
    playSessionId: info.PlaySessionId,
    playMethod: 'Transcode',
    audioOnly: true,
  };
}

/** Téléchargement « son seul » : MP3 stéréo 128 kb/s (avance et recul fiables). */
export function audioOnlyDownloadUrl(server, itemId, { audioStreamIndex = null } = {}) {
  const p = new URLSearchParams({
    DeviceId: deviceId,
    AudioCodec: 'mp3',
    AudioBitRate: String(AUDIO_ONLY_BITRATE),
    MaxAudioChannels: '2',
    static: 'false',
  });
  if (audioStreamIndex != null) p.set('AudioStreamIndex', String(audioStreamIndex));
  return `${baseFor(server)}/Audio/${itemId}/stream.mp3?${p.toString()}`;
}

/** Taille estimée d'un téléchargement « son seul » (octets), d'après la durée. */
export function audioOnlySizeEstimate(item) {
  const seconds = (item?.RunTimeTicks || 0) / TICKS_PER_SECOND;
  return Math.ceil((seconds * AUDIO_ONLY_BITRATE) / 8);
}

// URL de téléchargement : fichier d'origine s'il est déjà en MP4/MOV, ou si
// `keepOriginal` (voir canKeepOriginalForDownload). Sinon conversion par le
// serveur (vidéo copiée, audio converti en AAC si besoin) en MPEG-TS : un MP4
// produit à la volée est « fragmenté » SANS index, et le lecteur Android ne
// pouvait ni avancer ni reprendre à une position dans ces fichiers. Un TS
// complet se parcourt sans index (recherche dans le fichier).
// `audioStreamIndex` : piste audio gardée par la conversion (pickDownloadAudio).
// Sans jeton : la tâche de téléchargement envoie `mediaHeaders(token)`.
export function downloadUrl(
  server,
  itemId,
  container,
  { keepOriginal = false, audioStreamIndex = null } = {}
) {
  const base = baseFor(server);
  if (keepOriginal || DOWNLOAD_AS_IS_CONTAINERS.test(container || '')) {
    return `${base}/Videos/${itemId}/stream?static=true`;
  }
  const params = new URLSearchParams({
    DeviceId: deviceId,
    VideoCodec: 'hevc,h264',
    AudioCodec: 'aac,mp3',
    AllowVideoStreamCopy: 'true',
    AllowAudioStreamCopy: 'true',
    static: 'false',
  });
  if (audioStreamIndex != null) params.set('AudioStreamIndex', String(audioStreamIndex));
  return `${base}/Videos/${itemId}/stream.ts?${params.toString()}`;
}

// Suivi de la progression côté serveur (reprendre plus tard, sur tous les appareils).
// PlaySessionId permet aussi au serveur d'arrêter son ffmpeg à la fin d'un remux.
// playMethod : méthode réelle ('DirectPlay' | 'DirectStream' | 'Transcode').
// `streams` (facultatif) : { mediaSourceId, audioStreamIndex, subtitleStreamIndex }
// — source et pistes réellement lues, pour un tableau de bord Jellyfin exact.
function playbackDetails(streams = {}) {
  const d = { CanSeek: true };
  if (streams.mediaSourceId) d.MediaSourceId = streams.mediaSourceId;
  if (streams.audioStreamIndex != null) d.AudioStreamIndex = streams.audioStreamIndex;
  if (streams.subtitleStreamIndex != null) d.SubtitleStreamIndex = streams.subtitleStreamIndex;
  return d;
}

export function reportStart(server, token, itemId, playSessionId, playMethod = 'DirectPlay', streams) {
  return request(server, '/Sessions/Playing', {
    method: 'POST',
    token,
    body: {
      ItemId: itemId,
      PlayMethod: playMethod,
      PlaySessionId: playSessionId,
      ...playbackDetails(streams),
    },
  }).catch(() => {});
}

export function reportProgress(
  server,
  token,
  itemId,
  positionTicks,
  isPaused,
  playSessionId,
  playMethod = 'DirectPlay',
  streams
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
      ...playbackDetails(streams),
    },
  })
    .then(() => true)
    .catch(() => false); // false = non reçu (hors ligne) : la position est gardée en local
}

// Filet de sécurité : demande au serveur d'arrêter l'encodage (ffmpeg) d'une
// session, au cas où le signal « Stopped » se serait perdu. Sans attente ni
// erreur remontée ; à n'appeler que pour un flux converti (DirectStream /
// Transcode) — en lecture directe, il n'y a aucun ffmpeg à arrêter.
export function stopActiveEncoding(server, token, playSessionId) {
  if (!playSessionId) return Promise.resolve(false);
  const q = new URLSearchParams({ deviceId, playSessionId }).toString();
  return request(server, `/Videos/ActiveEncodings?${q}`, { method: 'DELETE', token })
    .then(() => true)
    .catch(() => false);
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
  'notifyNewEpisodes', // notifications : permission propre au téléphone
  'autoDownloadNewEpisodes', // téléchargement auto : espace du téléphone
  'maxBitrate',
  'syncSettings',
  'deviceDecodesDolby', // dépend du téléphone, pas du compte
  'localAudioDecoding', // idem (décodeur FFmpeg du téléphone)
  'audioOnlyMode', // son seul : dépend du forfait et de l'usage du téléphone
  'audioOnlyDownloads',
  'smartDownloads', // téléchargements intelligents : espace du téléphone
  'smartDownloadsCount',
  'smartDownloadsScope',
  'autoCheckUpdates', // mise à jour de l'app : propre à ce téléphone
  'maxParallelDownloads', // dépend du réseau de ce téléphone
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
