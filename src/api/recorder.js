/**
 * Client du service d'enregistrement tournant sur le NAS (voir PLAN_IPTV.md et
 * ~/jellyaccess-recorder/recorder.py). Toutes les requêtes portent le jeton.
 *
 * `recorderUrl` et `recorderToken` viennent des réglages. Le service enregistre
 * la chaîne sur le NAS (ffmpeg, toutes pistes audio conservées) au format MP4,
 * dans la bibliothèque Films — l'enregistrement apparaît ensuite dans l'app.
 */
function base(url) {
  return (url || '').replace(/\/$/, '');
}

async function req(url, token, path, { method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${base(url)}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Token': token || '' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (res.status === 401) throw new Error('Jeton du service invalide.');
    if (!res.ok) throw new Error(`Service enregistrement : erreur ${res.status}.`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Service d’enregistrement injoignable (délai dépassé).');
    throw new Error(e.message || 'Service d’enregistrement injoignable.');
  } finally {
    clearTimeout(timer);
  }
}

export function health(url) {
  return req(url, '', '/health');
}

// Lance un enregistrement. `start` (epoch secondes) optionnel = programmer ;
// absent = maintenant. `duration` en secondes.
export function record(url, token, { channelUrl, name, durationSec, startEpoch, userAgent }) {
  return req(url, token, '/record', {
    method: 'POST',
    body: {
      url: channelUrl,
      name,
      duration: durationSec,
      start: startEpoch || 0,
      user_agent: userAgent || '',
    },
  });
}

export function listRecordings(url, token) {
  return req(url, token, '/recordings');
}

export function cancelRecording(url, token, id) {
  return req(url, token, '/cancel', { method: 'POST', body: { id } });
}
