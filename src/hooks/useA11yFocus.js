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
      // Le lecteur d'écran ignore (ou écrase) un focus demandé avant la fin de la
      // transition. Sur Android/TalkBack, la transition + la prise de focus par
      // l'en-tête se terminent plus tard qu'iOS : on tente une fois après la
      // transition, puis une relance de sécurité un peu après.
      function focusTitle() {
        const node = ref.current && findNodeHandle(ref.current);
        if (node) AccessibilityInfo.setAccessibilityFocus(node);
      }
      const t1 = setTimeout(focusTitle, 450);
      const t2 = setTimeout(focusTitle, 900);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }, [])
  );
  return ref;
}
