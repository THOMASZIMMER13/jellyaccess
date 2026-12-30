/**
 * Prochains épisodes : dates en français et regroupement par jour (sans
 * dépendre d'Intl). Les épisodes viennent du serveur (api.getUpcoming).
 */
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
const DAY_MS = 24 * 3600 * 1000;

/**
 * Jour de sortie, à minuit heure locale ; null si inconnu. Le serveur ne garde
 * que le jour : à minuit UTC, c'est ce jour-là, quel que soit le fuseau du
 * téléphone (sinon il glisserait d'un jour).
 */
export function airDay(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const dateOnly = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
  return dateOnly
    ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Nombre de jours entre aujourd'hui et `day` (0 = aujourd'hui). */
function daysFrom(day, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((day - today) / DAY_MS); // arrondi : changement d'heure
}

/** « Aujourd'hui », « Demain », « Vendredi 2 janvier », avec l'année si elle change. */
export function dayTitle(day, now = new Date()) {
  const n = daysFrom(day, now);
  if (n === 0) return "Aujourd'hui";
  if (n === 1) return 'Demain';
  const num = day.getDate() === 1 ? '1er' : day.getDate();
  const year = day.getFullYear() !== now.getFullYear() ? ` ${day.getFullYear()}` : '';
  const name = `${DAYS[day.getDay()]} ${num} ${MONTHS[day.getMonth()]}${year}`;
  return name[0].toUpperCase() + name.slice(1);
}

/** Épisodes à venir groupés par jour : [{ title, data }], du plus proche au plus lointain. */
export function groupByDay(episodes, now = new Date()) {
  const days = new Map();
  for (const e of episodes || []) {
    const day = airDay(e.PremiereDate);
    if (!day || daysFrom(day, now) < 0) continue;
    const key = day.getTime();
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(e);
  }
  return [...days.entries()]
    .sort(([a], [b]) => a - b)
    .map(([key, data]) => ({ title: dayTitle(new Date(key), now), data }));
}

/** « saison 2, épisode 5, Le Retour » */
export function episodeLine(e) {
  return [
    e.ParentIndexNumber != null ? `saison ${e.ParentIndexNumber}` : null,
    e.IndexNumber != null ? `épisode ${e.IndexNumber}` : null,
    e.Name,
  ]
    .filter(Boolean)
    .join(', ');
}
