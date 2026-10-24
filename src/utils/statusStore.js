/**
 * Statuts « favori » et « vu » changés À LA MAIN, partagés par tous les écrans.
 *
 * Repris de Lissen (favoritesFlow, StateFlow des viewmodels) : un seul état,
 * auquel les écrans s'abonnent. Un favori retiré depuis la Recherche disparaît
 * aussitôt de la section « Favoris » de l'accueil ; un épisode marqué vu quitte
 * « Reprendre la lecture » ; la fiche, les cartes et les actions disent la
 * même chose partout, sans attendre un rechargement.
 *
 * Chaque changement est retiré dès qu'une relecture du serveur montre le même
 * état (`reconcileFromServer`), ou au bout de TTL_MS (le serveur fait alors foi).
 */
import { effectiveStatus, peekLocalProgress } from './localProgress';

const TTL_MS = 10 * 60 * 1000;

// itemId -> { IsFavorite?: boolean, Played?: boolean, at: ms }
const overrides = new Map();
const listeners = new Set();
let version = 0;

function notify() {
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.warn('[statusStore] abonné en erreur', e?.message);
    }
  });
}

export function subscribeStatus(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getStatusVersion() {
  return version;
}

// Changement encore valable pour un élément (null si aucun ou expiré).
function liveOverride(itemId) {
  const o = itemId ? overrides.get(itemId) : null;
  if (!o) return null;
  if (Date.now() - o.at > TTL_MS) {
    overrides.delete(itemId);
    return null;
  }
  return o;
}

/** Enregistre un changement fait à la main (favori et/ou vu). */
export function setStatusOverride(itemId, patch) {
  if (!itemId) return;
  const prev = overrides.get(itemId) || {};
  overrides.set(itemId, { ...prev, ...patch, at: Date.now() });
  notify();
}

/** Annule le changement d'un élément (refus du serveur : retour à l'état d'avant). */
export function clearStatusOverride(itemId, field) {
  const o = overrides.get(itemId);
  if (!o) return;
  if (field) {
    const next = { ...o };
    delete next[field];
    if ('IsFavorite' in next || 'Played' in next) overrides.set(itemId, next);
    else overrides.delete(itemId);
  } else {
    overrides.delete(itemId);
  }
  notify();
}

/**
 * Données fraîches du serveur : chaque changement que le serveur montre
 * désormais lui-même n'a plus de raison d'être et disparaît.
 * @param items éléments Jellyfin (avec UserData)
 */
export function reconcileFromServer(items) {
  let changed = false;
  for (const it of items || []) {
    const o = it?.Id ? overrides.get(it.Id) : null;
    if (!o || !it.UserData) continue;
    const next = { ...o };
    if ('IsFavorite' in next && !!it.UserData.IsFavorite === next.IsFavorite) delete next.IsFavorite;
    if ('Played' in next && !!it.UserData.Played === next.Played) delete next.Played;
    if (!('IsFavorite' in next) && !('Played' in next)) overrides.delete(it.Id);
    else if (Object.keys(next).length !== Object.keys(o).length) overrides.set(it.Id, next);
    else continue;
    changed = true;
  }
  if (changed) notify();
}

/**
 * Statut EFFECTIF d'un élément, partout le même :
 *  - favori : changement fait à la main, sinon serveur ;
 *  - vu / pourcentage : changement fait à la main, sinon serveur fusionné avec
 *    la position gardée sur le téléphone (effectiveStatus).
 * @returns {{ favorite: boolean, played: boolean, percent: number }}
 */
export function statusOf(item, local = peekLocalProgress(item?.Id)) {
  const base = effectiveStatus(item?.UserData, item?.RunTimeTicks, local);
  const o = liveOverride(item?.Id);
  const favorite = o && 'IsFavorite' in o ? o.IsFavorite : !!item?.UserData?.IsFavorite;
  // Vu ou non vu choisi à la main : la progression repart de zéro dans les deux
  // cas (Jellyfin efface la position quand on marque un élément non vu).
  if (o && 'Played' in o) return { favorite, played: o.Played, percent: 0 };
  return { favorite, played: base.played, percent: base.percent };
}
