/**
 * Fenêtre de fraîcheur (repris de Lissen : HOME_FRESHNESS_MS / shouldRefresh).
 * Revenir sur un écran rechargé avec succès il y a moins de FRESHNESS_MS ne
 * relance pas de requête : le magasin partagé des statuts (statusStore) et la
 * position locale gardent déjà l'affichage juste. Une action, le retour du
 * réseau ou « tirer pour actualiser » rechargent toujours.
 */
export const FRESHNESS_MS = 60 * 1000;

/**
 * Faut-il recharger en revenant sur l'écran ?
 * @param lastOkAt date (ms) du dernier chargement réussi, 0 si aucun
 * @param lastFailed le dernier chargement a échoué
 */
export function shouldRefresh(lastOkAt, lastFailed, now = Date.now()) {
  if (lastFailed || !lastOkAt) return true;
  return now - lastOkAt >= FRESHNESS_MS;
}
