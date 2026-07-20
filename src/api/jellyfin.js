// Client API Jellyfin — toutes les requêtes réseau passent par ici.

const CLIENT = 'JellyAccess';
const DEVICE = 'iPhone';
const VERSION = '1.0.0';

function authHeader(token) {
  // Jellyfin attend un en-tête d'autorisation formaté, avec le token si connecté.
  let h = `MediaBrowser Client="${CLIENT}", Device="${DEVICE}", DeviceId="jellyaccess-ios", Version="${VERSION}"`;
  if (token) h += `, Token="${token}"`;
  return h;
}

async function request(server, path, { method = 'GET', token, body } = {}) {
  const url = `${server.replace(/\/$/, '')}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    // En-tête standard des clients Jellyfin modernes (schéma MediaBrowser).
    Authorization: authHeader(token),
  };
  // Timeout manuel : sans ça, une adresse injoignable fait tourner l'app indéfiniment.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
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
      throw new Error(`Délai dépassé (20 s) en joignant ${url}. Serveur injoignable depuis ce réseau.`);
    }
    throw new Error(`Réseau : impossible de joindre ${url} (${e.message}).`);
  }
  clearTimeout(timer);
  if (!res.ok) {
    if (res.status === 401) throw new Error('Identifiant ou mot de passe incorrect (401).');
    throw new Error(`Serveur a répondu ${res.status} ${res.statusText || ''}.`.trim());
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function authenticate(server, username, password) {
  const base = server.replace(/\/$/, '');
  // DIAG A : l'app a-t-elle un accès réseau TOUT COURT ? (site public archi-fiable)
  try {
    await fetch('https://www.apple.com/library/test/success.html');
  } catch (e) {
    throw new Error(
      `DIAG A : l'app n'a AUCUN accès réseau — même apple.com échoue (${e.message}). Le problème est l'app elle-même (permissions/build), pas ton serveur.`
    );
  }
  // DIAG B : l'app joint-elle TON serveur ? (GET nu, comme Safari)
  try {
    const probe = await fetch(`${base}/System/Info/Public`);
    if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
  } catch (e) {
    throw new Error(
      `DIAG B : accès internet OK (apple.com joint) mais TON serveur injoignable depuis l'app (${e.message}). Spécifique à la façon dont l'app joint ce serveur.`
    );
  }
  // AUTH réelle.
  const data = await request(base, '/Users/AuthenticateByName', {
    method: 'POST',
    body: { Username: username, Pw: password },
  });
  return { token: data.AccessToken, userId: data.User.Id, userName: data.User.Name };
}

export function getViews(server, token, userId) {
  return request(server, `/Users/${userId}/Views`, { token }).then((r) => r.Items || []);
}

export function getItems(server, token, userId, params = {}) {
  const q = new URLSearchParams({ UserId: userId, ...params }).toString();
  return request(server, `/Users/${userId}/Items?${q}`, { token }).then((r) => r.Items || []);
}

export function getResume(server, token, userId) {
  const q = new URLSearchParams({
    Limit: 20,
    MediaTypes: 'Video',
    Fields: 'PrimaryImageAspectRatio',
  }).toString();
  return request(server, `/Users/${userId}/Items/Resume?${q}`, { token }).then((r) => r.Items || []);
}

export function getNextUp(server, token, userId) {
  const q = new URLSearchParams({ UserId: userId, Limit: 20 }).toString();
  return request(server, `/Shows/NextUp?${q}`, { token }).then((r) => r.Items || []);
}

export function getSeasons(server, token, userId, seriesId) {
  const q = new URLSearchParams({ UserId: userId }).toString();
  return request(server, `/Shows/${seriesId}/Seasons?${q}`, { token }).then((r) => r.Items || []);
}

export function getEpisodes(server, token, userId, seriesId, seasonId) {
  const q = new URLSearchParams({ UserId: userId, SeasonId: seasonId, Fields: 'Overview,MediaSources' }).toString();
  return request(server, `/Shows/${seriesId}/Episodes?${q}`, { token }).then((r) => r.Items || []);
}

export function getItem(server, token, userId, itemId) {
  return request(server, `/Users/${userId}/Items/${itemId}`, { token });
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

export function streamUrl(server, token, itemId) {
  // Lecture directe du fichier d'origine (pas de transcodage — le NAS n'en fait pas).
  return `${server.replace(/\/$/, '')}/Videos/${itemId}/stream?static=true&api_key=${token}`;
}

// Suivi de la progression côté serveur (reprendre plus tard, sur tous les appareils).
export function reportStart(server, token, itemId) {
  return request(server, '/Sessions/Playing', {
    method: 'POST',
    token,
    body: { ItemId: itemId, PlayMethod: 'DirectPlay' },
  }).catch(() => {});
}

export function reportProgress(server, token, itemId, positionTicks, isPaused) {
  return request(server, '/Sessions/Playing/Progress', {
    method: 'POST',
    token,
    body: { ItemId: itemId, PositionTicks: positionTicks, IsPaused: !!isPaused, PlayMethod: 'DirectPlay' },
  }).catch(() => {});
}

export function reportStopped(server, token, itemId, positionTicks) {
  return request(server, '/Sessions/Playing/Stopped', {
    method: 'POST',
    token,
    body: { ItemId: itemId, PositionTicks: positionTicks },
  }).catch(() => {});
}

// 1 seconde = 10 000 000 ticks côté Jellyfin.
export const TICKS_PER_SECOND = 10000000;
