import { useCallback, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { onBackOnline } from '../utils/connectivity';

/**
 * Rappelle `refresh` au retour du réseau (après l'envoi des positions en
 * attente), SEULEMENT pendant que l'écran est affiché : un écran caché se
 * remet de toute façon à jour à son retour. Le rappel le plus récent est
 * toujours utilisé.
 */
export function useBackOnline(refresh) {
  const ref = useRef(refresh);
  ref.current = refresh;
  useFocusEffect(useCallback(() => onBackOnline(() => ref.current?.()), []));
}
