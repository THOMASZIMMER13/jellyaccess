import { useCallback, useSyncExternalStore } from 'react';
import {
  subscribeLocalProgress,
  peekLocalProgress,
  effectiveStatus,
  getLocalProgressVersion,
} from '../utils/localProgress';

/**
 * Re-rend l'appelant à chaque changement des positions locales (renvoie un
 * numéro de version). Pour un écran qui calcule le statut de PLUSIEURS
 * éléments hors d'un composant (actions de la liste d'épisodes).
 */
export function useLocalProgressVersion() {
  return useSyncExternalStore(subscribeLocalProgress, getLocalProgressVersion);
}

/**
 * Position gardée SUR LE TÉLÉPHONE pour un élément (null si aucune), suivie en
 * direct : la carte ou la fiche se met à jour dès qu'une lecture l'enregistre,
 * même hors ligne. Seul le composant appelant se re-rend.
 */
export function useLocalProgress(itemId) {
  const getSnapshot = useCallback(() => peekLocalProgress(itemId), [itemId]);
  return useSyncExternalStore(subscribeLocalProgress, getSnapshot);
}

/**
 * Statut effectif d'un élément ({ played, percent }) : serveur et téléphone
 * fusionnés (voir effectiveStatus). À utiliser partout où « vu » ou
 * « commencé » est affiché ou annoncé, pour que tous les onglets disent la
 * même chose.
 */
export function useEffectiveStatus(item) {
  const local = useLocalProgress(item?.Id);
  return effectiveStatus(item?.UserData, item?.RunTimeTicks, local);
}
