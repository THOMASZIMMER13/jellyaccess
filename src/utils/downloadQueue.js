/**
 * File d'attente des téléchargements, gérée par l'app (et non par la
 * bibliothèque native, qui sur Android lançait toutes les tâches d'un coup :
 * 23 conversions simultanées sur le serveur, dont certaines échouaient).
 *
 * Fonctions pures (testées) : quel travail démarrer, quand réessayer.
 */

export const MAX_PARALLEL_CHOICES = [1, 2, 3, 4];
export const DEFAULT_MAX_PARALLEL = 2;
/** Écart entre deux démarrages : le serveur ne supporte pas bien plusieurs
 *  conversions lancées à la même seconde (fichier verrou partagé). */
export const START_SPACING_MS = 3000;
/** Délai avant le nouvel essai d'un téléchargement en échec passager. */
export const RETRY_DELAY_MS = 30000;
/** Nombre de nouveaux essais automatiques. */
export const MAX_RETRIES = 1;
/** Valeur de progression d'un téléchargement en attente (pas encore démarré). */
export const QUEUED = -2;

export function clampParallel(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return DEFAULT_MAX_PARALLEL;
  return Math.min(4, Math.max(1, v));
}

/**
 * Prochain travail à démarrer.
 * @param queue    travaux en attente, dans l'ordre ({ notBefore? })
 * @param opts     { running, limit, now, lastStart, canStart(job) }
 * @returns {{ index }} à démarrer maintenant, {{ wait }} (ms) à réessayer
 *          plus tard, ou {} : rien à faire (place prise, file vide…).
 */
export function pickNext(queue, { running, limit, now, lastStart = 0, canStart = () => true }) {
  if (!queue.length || running >= limit) return {};
  const ready = queue.findIndex((j) => (j.notBefore || 0) <= now && canStart(j));
  if (ready < 0) {
    // Rien de prêt : attendre le plus proche « pas avant » (nouvel essai).
    const future = queue
      .filter((j) => (j.notBefore || 0) > now && canStart(j))
      .map((j) => j.notBefore - now);
    return future.length ? { wait: Math.min(...future) } : {};
  }
  const since = now - lastStart;
  if (since < START_SPACING_MS) return { wait: START_SPACING_MS - since };
  return { index: ready };
}

/**
 * Échec passager, qui mérite un nouvel essai : erreur du serveur (5xx),
 * délai dépassé (408), trop de requêtes (429) ou coupure réseau (-1 ou
 * message réseau). Disque plein, 401/403/404 : non.
 */
export function isRetryable(errorCode, message = '') {
  const msg = String(message || '');
  if (/INSUFFICIENT_SPACE|ENOSPC|No space left/i.test(msg) || errorCode === 1006) return false;
  if (errorCode >= 500 && errorCode < 600) return true;
  if (errorCode === 408 || errorCode === 429) return true;
  if (errorCode === -1 || errorCode == null) {
    return /timeout|timed out|reset|refused|unreachable|network|socket|connect|host/i.test(msg);
  }
  return false;
}

/**
 * Marque « en cours » périmée : l'élément est noté comme lancé, mais il n'a
 * ni tâche native, ni place dans la file, ni pause. Elle bloquait le
 * téléchargement (« déjà téléchargé ou en cours ») sans que rien n'avance.
 */
export function isStaleActive({ marked, hasTask, inQueue, isPaused }) {
  return !!marked && !hasTask && !inQueue && !isPaused;
}

/** Adresse de téléchargement recalculée sur l'adresse du serveur en cours
 *  (principale ou secours) au moment du démarrage. */
export function rebase(url, oldBase, newBase) {
  if (!oldBase || !newBase || oldBase === newBase) return url;
  return url.startsWith(oldBase) ? newBase + url.slice(oldBase.length) : url;
}
