import { useCallback, useRef } from 'react';
import { AccessibilityInfo, findNodeHandle } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

/**
 * Place le focus VoiceOver sur un élément (en général le titre) à l'ouverture
 * de l'écran, pour que l'utilisateur sache immédiatement où il se trouve au
 * lieu d'atterrir sur un élément quelconque.
 *
 * Usage : `const titleRef = useA11yFocus(); <Text ref={titleRef} …>`
 */
export function useA11yFocus() {
  const ref = useRef(null);
  useFocusEffect(
    useCallback(() => {
      // Petit délai : VoiceOver ignore un focus demandé avant la fin de la
      // transition d'écran.
      const t = setTimeout(() => {
        const node = ref.current && findNodeHandle(ref.current);
        if (node) AccessibilityInfo.setAccessibilityFocus(node);
      }, 400);
      return () => clearTimeout(t);
    }, [])
  );
  return ref;
}
