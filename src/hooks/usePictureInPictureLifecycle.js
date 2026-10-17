import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';

/**
 * Cycle de vie du Picture-in-Picture (PiP) automatique d'un lecteur expo-video.
 *
 * Problèmes corrigés (Android, expo-video 3.0.16) :
 *
 * 1. Le PiP automatique est un réglage de TOUTE l'activité Android
 *    (setAutoEnterEnabled). expo-video le désactive au démontage du VideoView,
 *    mais saute cette étape si son fragment interne n'est pas retrouvé
 *    (VideoView.onDetachedFromWindow : `?: return` avant applyPiPParams(false)).
 *    Le réglage reste alors actif : quitter l'app depuis N'IMPORTE QUEL écran
 *    ouvre une fenêtre PiP fantôme. On le coupe donc nous-mêmes, via la prop
 *    `startsPictureInPictureAutomatically`, AVANT que le lecteur ne disparaisse
 *    (perte du focus, retour arrière).
 *
 * 2. Fermer la fenêtre PiP (croix) n'arrête pas la lecture : le lecteur reste
 *    actif en arrière-plan (staysActiveInBackground) et le son continue sans
 *    fenêtre. On met en pause quand le PiP se ferme sans que l'app revienne au
 *    premier plan.
 *
 * Usage :
 *   const pip = usePictureInPictureLifecycle(player, onDismissed);
 *   <VideoView startsPictureInPictureAutomatically={pip.autoEnter}
 *              onPictureInPictureStop={pip.onPictureInPictureStop} … />
 *
 * @param player       lecteur expo-video
 * @param onDismissed  rappel optionnel après la mise en pause (fenêtre fermée)
 */
export function usePictureInPictureLifecycle(player, onDismissed) {
  const navigation = useNavigation();
  const [autoEnter, setAutoEnter] = useState(true);
  const autoEnterRef = useRef(true);
  const onDismissedRef = useRef(onDismissed);
  onDismissedRef.current = onDismissed;

  const applyAutoEnter = useCallback((value) => {
    autoEnterRef.current = value;
    setAutoEnter(value);
  }, []);

  // PiP automatique seulement tant que l'écran du lecteur a le focus.
  useFocusEffect(
    useCallback(() => {
      applyAutoEnter(true);
      return () => applyAutoEnter(false);
    }, [applyAutoEnter])
  );

  // Retour arrière : on désactive le PiP automatique PUIS on laisse partir
  // l'écran, pour que le réglage natif soit appliqué tant que le VideoView est
  // encore attaché (sinon il peut rester actif sur l'activité).
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e) => {
      if (!autoEnterRef.current) return;
      e.preventDefault();
      applyAutoEnter(false);
      setTimeout(() => navigation.dispatch(e.data.action), 50);
    });
    return unsubscribe;
  }, [navigation, applyAutoEnter]);

  // Fin du PiP : soit la fenêtre est agrandie (l'app redevient active), soit
  // elle est fermée (l'app reste en arrière-plan). On laisse à Android le temps
  // de changer d'état avant de trancher.
  const onPictureInPictureStop = useCallback(() => {
    setTimeout(() => {
      if (AppState.currentState === 'active') return;
      try {
        player?.pause();
      } catch {}
      onDismissedRef.current?.();
    }, 700);
  }, [player]);

  return { autoEnter, onPictureInPictureStop };
}
