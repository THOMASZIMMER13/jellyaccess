import { useSyncExternalStore } from 'react';
import { subscribeStatus, getStatusVersion, statusOf } from '../utils/statusStore';
import { useLocalProgress, useLocalProgressVersion } from './useLocalProgress';

/**
 * Re-rend l'appelant à chaque changement de statut fait à la main (favori,
 * vu), où qu'il ait été fait. Pour un écran qui calcule des statuts hors d'un
 * composant (sections de l'accueil, libellés d'actions).
 */
export function useStatusVersion() {
  // Positions locales comprises : « vu » dépend aussi d'elles.
  useLocalProgressVersion();
  return useSyncExternalStore(subscribeStatus, getStatusVersion);
}

/**
 * Statut effectif d'un élément ({ favorite, played, percent }), suivi en
 * direct : changement fait à la main ailleurs, position gardée sur le
 * téléphone, ou serveur. Seul le composant appelant se re-rend.
 */
export function useItemStatus(item) {
  const local = useLocalProgress(item?.Id);
  useSyncExternalStore(subscribeStatus, getStatusVersion);
  return statusOf(item, local);
}
