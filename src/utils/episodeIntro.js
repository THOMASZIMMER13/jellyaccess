// Présentation parlée d'un épisode ou d'un film au démarrage de la lecture
// (réglage « Présenter au démarrage ») : ce qui démarre, et d'où.

/** Position lisible : « 4 min 37 », « 1 h 02 min », « 45 secondes ». */
export function spokenPosition(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return r ? `${m} min ${String(r).padStart(2, '0')}` : `${m} min`;
  return `${r} seconde${r > 1 ? 's' : ''}`;
}

/** Titre parlé : « The Big Bang Theory, saison 5, épisode 15, La Contrat de l'amitié ». */
export function spokenTitle(item) {
  if (!item) return '';
  if (item.Type === 'Episode') {
    const parts = [];
    if (item.SeriesName) parts.push(item.SeriesName);
    if (item.ParentIndexNumber != null) parts.push(`saison ${item.ParentIndexNumber}`);
    if (item.IndexNumber != null) parts.push(`épisode ${item.IndexNumber}`);
    if (item.Name) parts.push(item.Name);
    return parts.join(', ');
  }
  return item.Name || '';
}

/**
 * Phrase complète. `mode` : 'title' (titre + reprise) ou 'full' (+ résumé).
 * La reprise n'est dite qu'au-delà de 30 secondes.
 */
export function describeStart(item, startSeconds, mode = 'title') {
  const title = spokenTitle(item);
  if (!title) return '';
  let text = title;
  if (startSeconds > 30) text += `. Reprise à ${spokenPosition(startSeconds)}`;
  else text += '. Lecture depuis le début';
  if (mode === 'full' && item.Overview) text += `. ${item.Overview}`;
  return text;
}
