import { AccessibilityInfo } from 'react-native';

// File d'attente des annonces TalkBack (repris de Lissen : AnnouncementBus).
// Les résultats d'actions qui prennent du temps (téléchargements, vu/favori,
// actualisations, retour du réseau) arrivent souvent presque ensemble et se
// coupaient. Ici ils sont lus l'un après l'autre : chaque annonce laisse un
// délai proportionnel à sa longueur avant la suivante. Sur Android, React
// Native n'offre pas de file d'attente (l'option `queue` est réservée à iOS).
//
// Les retours immédiats (lecteur : lecture/pause, avance…) restent directs :
// là, qu'une nouvelle annonce coupe l'ancienne est le bon comportement.

const MAX_QUEUED = 8; // au-delà, les plus anciennes sont abandonnées
const MIN_MS = 1200;
const MAX_MS = 6000;
const MS_PER_CHAR = 60; // ≈ débit de lecture par défaut de TalkBack

let queue = [];
let busyUntil = 0;
let timer = null;

function durationOf(message) {
  return Math.min(MAX_MS, Math.max(MIN_MS, message.length * MS_PER_CHAR));
}

function pump() {
  timer = null;
  const wait = busyUntil - Date.now();
  if (wait > 0) {
    timer = setTimeout(pump, wait);
    return;
  }
  const message = queue.shift();
  if (!message) return;
  AccessibilityInfo.announceForAccessibility(message);
  busyUntil = Date.now() + durationOf(message);
  if (queue.length) timer = setTimeout(pump, durationOf(message));
}

/** Annonce `message` à TalkBack, après celles déjà en attente. */
export function announce(message) {
  const m = String(message ?? '').trim();
  if (!m) return;
  if (queue.includes(m)) return; // déjà en attente : pas de doublon
  queue.push(m);
  if (queue.length > MAX_QUEUED) queue = queue.slice(-MAX_QUEUED);
  if (!timer) pump();
}
