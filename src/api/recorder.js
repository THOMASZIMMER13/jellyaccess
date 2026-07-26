/**
 * Client du service d'enregistrement tournant sur le NAS (voir PLAN_IPTV.md et
 * ~/jellyaccess-recorder/recorder.py). Toutes les requêtes portent le jeton.
 *
 * Deux adresses possibles : locale (chez soi, ex. http://192.168.1.120:8097) et
 * distante (via proxy inversé, pour enregistrer en déplacement). On essaie la
 * locale d'abord (rapide), puis la distante en repli.
 *
 * Le service enregistre la chaîne sur le NAS (ffmpeg, toutes pistes audio
 * conservées) au format MP4 dans la bibliothèque Films — l'enregistrement
 * apparaît ensuite dans l'app. `repeat` (daily/weekly) = enregistrement récurrent.
 */
function endpoints(settings) {
  return [settings.recorderUrl, settings.recorderUrlRemote]
    .map((u) => (u || '').trim().replace(/\/$/, ''))
    .filter(Boolean);
}

async function callOne(base, token, path, { method = 'GET', body, timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Token': token || '' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (res.status === 401) throw new Error('Jeton du service invalide.');
    if (!res.ok) throw new Error(`Service enregistrement : erreur ${res.status}.`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(timer);
  }
}

// Essaie chaque adresse (locale puis distante) jusqu'à ce qu'une réponde.
async function call(settings, path, opts) {
  const bases = endpoints(settings);
  if (!bases.length) throw new Error("Adresse du service d'enregistrement non configurée.");
  let lastErr;
  for (const base of bases) {
    try {
      // Locale : délai court (pour basculer vite en distant si absente).
      return await callOne(base, settings.recorderToken, path, {
        ...opts,
        timeoutMs: bases.length > 1 && base === bases[0] ? 4000 : 10000,
      });
    } catch (e) {
      lastErr = e;
      if (e.message && e.message.includes('jeton')) throw e; // inutile de réessayer
    }
  }
  throw new Error(lastErr?.message || "Service d'enregistrement injoignable.");
}

export function health(settings) {
  return call(settings, '/health');
}

// Lance un enregistrement. `startEpoch` (secondes) optionnel = programmer ;
// absent = maintenant. `repeat` ('daily'|'weekly') optionnel = récurrent.
export function record(settings, { channelUrl, name, durationSec, startEpoch, userAgent, repeat }) {
  return call(settings, '/record', {
    method: 'POST',
    body: {
      url: channelUrl,
      name,
      duration: durationSec,
      start: startEpoch || 0,
      user_agent: userAgent || '',
      repeat: repeat || null,
    },
  });
}

export function listRecordings(settings) {
  return call(settings, '/recordings');
}

export function cancelRecording(settings, id) {
  return call(settings, '/cancel', { method: 'POST', body: { id } });
}
