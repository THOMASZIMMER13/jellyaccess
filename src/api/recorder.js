/**
 * Client du service d'enregistrement (script fourni avec le projet, à installer
 * sur le NAS ou le serveur). Toutes les requêtes portent le jeton (en-tête X-Token).
 *
 * Deux adresses possibles : locale (réseau domestique) et distante (via proxy
 * inversé, pour enregistrer en déplacement). On essaie d'abord celle qui a
 * répondu la dernière fois (au premier appel : la locale), puis l'autre.
 *
 * Le service enregistre la chaîne (ffmpeg, toutes les pistes audio conservées)
 * au format MP4 — l'enregistrement apparaît ensuite dans l'app. `repeat`
 * (daily/weekly) = enregistrement récurrent.
 */
function endpoints(settings) {
  return [settings.recorderUrl, settings.recorderUrlRemote]
    .map((u) => (u || '').trim().replace(/\/$/, ''))
    .filter(Boolean);
}

// Dernière adresse (locale OU distante) qui a répondu avec succès. Sert à la
// lecture des enregistrements (le lecteur ne peut pas « essayer » plusieurs
// adresses) et à essayer d'abord la bonne adresse : en déplacement, on ne perd
// plus le délai de l'adresse locale à chaque appel.
let lastGoodBase = null;

// Adresses dans l'ordre d'essai : la dernière qui a fonctionné d'abord (si elle
// est toujours configurée), puis les autres dans l'ordre locale → distante.
function orderedEndpoints(settings) {
  const bases = endpoints(settings);
  if (!lastGoodBase || !bases.includes(lastGoodBase)) return bases;
  return [lastGoodBase, ...bases.filter((b) => b !== lastGoodBase)];
}

/**
 * Le service d'enregistrement est-il utilisable ? Au moins une adresse
 * (locale ou distante) ET le jeton. Vérification commune à tous les écrans.
 */
export function isRecorderConfigured(settings) {
  return endpoints(settings || {}).length > 0 && !!(settings?.recorderToken || '').trim();
}

// Message unique quand le service n'est pas configuré.
export const RECORDER_NOT_CONFIGURED_MESSAGE =
  'Renseigne une adresse et le jeton du service dans Réglages → Enregistrement TV.';

async function callOne(base, token, path, { method = 'GET', body, timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res;
    try {
      res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Token': token || '' },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (e) {
      // Erreurs brutes de fetch (« Aborted », « Network request failed ») :
      // traduites, elles sont affichées et lues telles quelles.
      if (e?.name === 'AbortError') {
        throw new Error(
          `Délai dépassé (${Math.round(timeoutMs / 1000)} s) : le service d'enregistrement ne répond pas.`
        );
      }
      throw new Error("Service d'enregistrement injoignable : vérifie l'adresse et ta connexion.");
    }
    if (res.status === 401) throw new Error('Jeton du service invalide.');
    if (!res.ok) throw new Error(`Service enregistrement : erreur ${res.status}.`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(timer);
  }
}

// Essaie chaque adresse (la dernière qui a fonctionné d'abord, sinon locale
// puis distante) jusqu'à ce qu'une réponde ; retient celle qui a répondu.
async function call(settings, path, opts) {
  const bases = orderedEndpoints(settings);
  if (!bases.length) throw new Error("Adresse du service d'enregistrement non configurée.");
  let lastErr;
  for (const base of bases) {
    try {
      // Premier essai : délai court (pour basculer vite sur l'autre adresse).
      const result = await callOne(base, settings.recorderToken, path, {
        ...opts,
        timeoutMs: bases.length > 1 && base === bases[0] ? 4000 : 10000,
      });
      lastGoodBase = base;
      return result;
    } catch (e) {
      lastErr = e;
      // Jeton refusé : inutile d'essayer l'autre adresse (« Jeton… » : la
      // comparaison ignore la casse, sinon ce test ne se déclenchait jamais).
      if (/jeton/i.test(e?.message || '')) throw e;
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

// Supprime définitivement un enregistrement (fichier + entrée).
export function deleteRecording(settings, id) {
  return call(settings, '/delete', { method: 'POST', body: { id } });
}

// Modifie la durée d'un enregistrement programmé ou en cours (delta en secondes,
// positif pour prolonger, négatif pour réduire).
export function extendRecording(settings, id, deltaSec) {
  return call(settings, '/extend', { method: 'POST', body: { id, delta: deltaSec } });
}

// En-têtes de lecture d'un enregistrement : le lecteur (expo-video) envoie le
// jeton en en-tête X-Token, comme les autres appels du service.
export function recordingFileHeaders(settings) {
  return { 'X-Token': settings?.recorderToken || '' };
}

// URL de lecture d'un enregistrement. On utilise l'adresse qui a répondu au
// dernier appel (la liste des enregistrements est chargée juste avant) : la
// lecture fonctionne donc aussi hors du domicile, via l'adresse distante.
// Le jeton reste AUSSI en paramètre `token=` : on ne sait pas encore si la
// route /file du service lit l'en-tête X-Token. À retirer une fois vérifié.
export function recordingFileUrl(settings, id) {
  const base = orderedEndpoints(settings)[0];
  if (!base) return null;
  return `${base}/file?id=${encodeURIComponent(id)}&token=${encodeURIComponent(settings.recorderToken || '')}`;
}
