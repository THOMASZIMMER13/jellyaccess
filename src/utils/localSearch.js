// Recherche hors ligne dans les téléchargements (repris de Lissen :
// SearchIndexRepository). Quand le serveur ne répond pas, la Recherche cherche
// le terme dans le nom de l'élément et le nom de sa série, sans tenir compte
// des majuscules ni des accents.

function normalize(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * @param downloads téléchargements du compte actif (`useDownloads().downloads`)
 * @param term terme recherché
 * @returns les éléments téléchargés (terminés) qui correspondent, triés par
 *   série puis par nom
 */
export function searchDownloads(downloads, term) {
  const q = normalize(term);
  if (!q) return [];
  return Object.values(downloads || {})
    .filter((d) => d?.status === 'done' && d.item?.Id)
    .map((d) => d.item)
    .filter((it) => normalize(it.Name).includes(q) || normalize(it.SeriesName).includes(q))
    .sort((a, b) => {
      const ka = `${a.SeriesName || a.Name || ''}`;
      const kb = `${b.SeriesName || b.Name || ''}`;
      const bySeries = ka.localeCompare(kb, 'fr', { sensitivity: 'base' });
      if (bySeries) return bySeries;
      const bySeason = (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0);
      if (bySeason) return bySeason;
      return (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0);
    });
}
