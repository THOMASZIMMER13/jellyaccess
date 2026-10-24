// Accueil hors ligne : quand le serveur ne répond pas (lancement sans
// connexion), les sections « Reprendre la lecture » et « À suivre » sont
// construites depuis les TÉLÉCHARGEMENTS du compte actif et les positions
// gardées sur le téléphone. Tout ce qui y figure peut être lu sans réseau.
import { peekLocalProgress, pickResumeTicks } from './localProgress';
import { statusOf } from './statusStore';

function lastActivity(item, local) {
  const server = item.UserData?.LastPlayedDate ? Date.parse(item.UserData.LastPlayedDate) || 0 : 0;
  return Math.max(server, local?.savedAt || 0);
}

/**
 * @param downloads téléchargements du compte actif (`useDownloads().downloads`)
 * @returns null s'il n'y a aucun téléchargement terminé ; sinon les sections
 *   (éventuellement vide : rien en cours de lecture)
 */
export function buildOfflineSections(downloads) {
  const items = Object.values(downloads || {})
    .filter((d) => d?.status === 'done' && d.item?.Id)
    .map((d) => d.item);
  if (!items.length) return null;

  const info = items.map((item) => {
    const local = peekLocalProgress(item.Id);
    // Statut et position : copie du téléphone si elle est plus récente que le
    // statut du serveur gardé avec le téléchargement (même règle qu'en ligne).
    const { played } = statusOf(item, local);
    const ticks = played ? 0 : pickResumeTicks(item.UserData || {}, local);
    return { item, played, ticks, at: lastActivity(item, local) };
  });

  // Reprendre : commencés, pas finis, du plus récent au plus ancien.
  const resume = info
    .filter((x) => !x.played && x.ticks > 0)
    .sort((a, b) => b.at - a.at)
    .map((x) => x.item);
  const inResume = new Set(resume.map((i) => i.Id));

  // À suivre : pour chaque série dont au moins un épisode téléchargé est vu,
  // le prochain épisode téléchargé non vu (ordre saison puis épisode).
  const bySeries = new Map();
  for (const x of info) {
    if (x.item.Type !== 'Episode') continue;
    const key = x.item.SeriesId || x.item.SeriesName;
    if (!key) continue;
    if (!bySeries.has(key)) bySeries.set(key, []);
    bySeries.get(key).push(x);
  }
  const next = [];
  for (const eps of bySeries.values()) {
    eps.sort(
      (a, b) =>
        (a.item.ParentIndexNumber ?? 0) - (b.item.ParentIndexNumber ?? 0) ||
        (a.item.IndexNumber ?? 0) - (b.item.IndexNumber ?? 0)
    );
    let lastPlayed = -1;
    eps.forEach((x, i) => {
      if (x.played) lastPlayed = i;
    });
    if (lastPlayed < 0) continue;
    const candidate = eps.slice(lastPlayed + 1).find((x) => !x.played && !inResume.has(x.item.Id));
    if (candidate) next.push({ item: candidate.item, at: eps[lastPlayed].at });
  }
  next.sort((a, b) => b.at - a.at);

  const secs = [];
  if (resume.length) {
    secs.push({ key: 'offline-resume', title: 'Reprendre la lecture', data: resume, kind: 'offlineResume' });
  }
  if (next.length) {
    secs.push({ key: 'offline-next', title: 'À suivre', data: next.map((n) => n.item), kind: 'offlineNext' });
  }
  return secs;
}
