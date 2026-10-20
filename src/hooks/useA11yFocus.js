import { useCallback, useRef } from 'react';
import { AccessibilityInfo, findNodeHandle } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

// Place le focus du lecteur d'écran sur un élément ; faux s'il n'est pas monté.
export function focusElement(target) {
  const node = target && findNodeHandle(target);
  if (node) AccessibilityInfo.setAccessibilityFocus(node);
  return !!node;
}

/**
 * Focus TalkBack d'un écran, en deux temps :
 *  - à l'OUVERTURE (première arrivée, changement d'onglet) : focus sur le titre
 *    ou le premier en-tête (`titleRef`) ;
 *  - au RETOUR depuis un écran ouvert à partir d'une carte : focus sur CETTE
 *    carte (celle marquée par `markOpened(id)` juste avant de naviguer), pour
 *    reprendre là où on en était. Si la carte n'est plus montée (liste
 *    défilée très loin), on retombe sur le titre.
 *
 * Usage :
 *   const { titleRef, refFor, markOpened, focusTitle } = useScreenFocus();
 *   <Text ref={titleRef} accessibilityRole="header">…</Text>
 *   <MediaCard ref={refFor(item.Id)} onPress={() => { markOpened(item.Id); navigate(…); }} />
 *
 * Le lecteur d'écran ignore (ou écrase) un focus demandé avant la fin de la
 * transition, et TalkBack termine plus tard qu'iOS : une tentative après la
 * transition, puis une relance de sécurité.
 */
export function useScreenFocus() {
  const titleRef = useRef(null);
  const cardsRef = useRef(new Map()); // id -> instance montée
  const callbacksRef = useRef(new Map()); // id -> ref callback stable
  const openedRef = useRef(null);

  const refFor = useCallback((id) => {
    let cb = callbacksRef.current.get(id);
    if (!cb) {
      cb = (instance) => {
        if (instance) cardsRef.current.set(id, instance);
        else cardsRef.current.delete(id);
      };
      callbacksRef.current.set(id, cb);
    }
    return cb;
  }, []);

  const markOpened = useCallback((id) => {
    openedRef.current = id;
  }, []);

  const timersRef = useRef([]);
  const clearTimers = useCallback(() => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  }, []);

  // Après un PREMIER chargement (spinner plein écran), le titre n'existait pas
  // encore quand l'écran a pris le focus : l'écran rappelle ceci une fois la
  // liste affichée, pour que TalkBack ne reste pas sur un spinner disparu.
  const focusTitle = useCallback(() => {
    clearTimers();
    timersRef.current = [
      setTimeout(() => focusElement(titleRef.current), 150),
      setTimeout(() => focusElement(titleRef.current), 600),
    ];
  }, [clearTimers]);

  // Focus sur une carte précise (ex. l'élément suivant après une suppression),
  // ou sur le titre si elle n'est pas (ou plus) montée. Deux essais : la liste
  // doit d'abord s'être re-rendue sans l'élément supprimé.
  const focusCard = useCallback(
    (id) => {
      clearTimers();
      const apply = () => {
        const card = id != null ? cardsRef.current.get(id) : null;
        if (card && focusElement(card)) return;
        focusElement(titleRef.current);
      };
      timersRef.current = [setTimeout(apply, 150), setTimeout(apply, 500)];
    },
    [clearTimers]
  );

  useFocusEffect(
    useCallback(() => {
      const returningTo = openedRef.current;
      openedRef.current = null;
      function apply() {
        const card = returningTo != null ? cardsRef.current.get(returningTo) : null;
        if (card && focusElement(card)) return;
        focusElement(titleRef.current);
      }
      clearTimers();
      timersRef.current = [setTimeout(apply, 450), setTimeout(apply, 900)];
      return clearTimers;
    }, [clearTimers])
  );

  return { titleRef, refFor, markOpened, focusTitle, focusCard };
}

/**
 * Forme simple (inchangée) : focus sur le titre à l'ouverture de l'écran.
 * Usage : `const titleRef = useA11yFocus(); <Text ref={titleRef} …>`
 */
export function useA11yFocus() {
  return useScreenFocus().titleRef;
}
