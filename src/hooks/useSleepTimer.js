import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

const OFF = { mode: 'off', minutes: 0, deadline: 0 };

/** Minutes restantes (arrondies au-dessus) d'un minuteur en cours, sinon 0. */
export function sleepMinutesLeft(sleep, now = Date.now()) {
  if (sleep?.mode !== 'time') return 0;
  return Math.max(0, Math.ceil((sleep.deadline - now) / 60000));
}

/** Texte lu sur le bouton du minuteur. */
export function sleepLabel(sleep, now = Date.now()) {
  if (sleep?.mode === 'end') return "Minuteur de sommeil, arrêt à la fin de l'épisode";
  if (sleep?.mode === 'time') {
    const left = sleepMinutesLeft(sleep, now);
    return left > 1
      ? `Minuteur de sommeil, encore ${left} minutes`
      : 'Minuteur de sommeil, encore moins d’une minute';
  }
  return 'Minuteur de sommeil, désactivé';
}

/**
 * Minuteur de sommeil du lecteur : après un nombre de minutes, ou à la fin de
 * l'épisode en cours (dans ce cas, c'est le lecteur qui appelle `stopNow`).
 * Le minuteur ne vaut que pour cette lecture : s'il était enregistré dans les
 * réglages, il couperait toutes les lectures suivantes sans prévenir.
 * L'heure d'arrêt est fixée au départ : un changement d'épisode ne la repousse pas.
 * `wantsPlayRef` : intention de lecture de l'écran, mise à faux à l'arrêt.
 */
export function useSleepTimer(player, wantsPlayRef) {
  const [sleep, setSleep] = useState(OFF);
  const sleepRef = useRef(OFF);

  const apply = useCallback((s) => {
    sleepRef.current = s;
    setSleep(s);
  }, []);

  const stopNow = useCallback(
    (message = 'Minuteur de sommeil : lecture en pause') => {
      apply(OFF);
      // Pause VOULUE : aucun « prêt » ultérieur (re-buffering) ne la relance.
      wantsPlayRef.current = false;
      try {
        player.pause();
      } catch {}
      AccessibilityInfo.announceForAccessibility(message);
    },
    [apply, player, wantsPlayRef]
  );

  useEffect(() => {
    if (sleep.mode !== 'time') return undefined;
    const check = () => {
      if (sleepRef.current === sleep && Date.now() >= sleep.deadline) stopNow();
    };
    const timer = setTimeout(check, Math.max(0, sleep.deadline - Date.now()) + 50);
    // Écran verrouillé, les minuteries JavaScript sont en pause : l'heure est
    // aussi vérifiée à chaque seconde de lecture (événement natif).
    const sub = player?.addListener('timeUpdate', check);
    return () => {
      clearTimeout(timer);
      sub?.remove();
    };
  }, [sleep, player, stopNow]);

  /** `value` : 0 (désactivé), un nombre de minutes, ou 'end' (fin de l'épisode). */
  const startSleepTimer = useCallback(
    (value) => {
      if (value === 'end') {
        apply({ mode: 'end', minutes: 0, deadline: 0 });
        AccessibilityInfo.announceForAccessibility("La lecture s'arrêtera à la fin de l'épisode");
      } else if (value > 0) {
        apply({ mode: 'time', minutes: value, deadline: Date.now() + value * 60000 });
        AccessibilityInfo.announceForAccessibility(
          `Minuteur réglé sur ${value} minutes, pour cette lecture uniquement`
        );
      } else {
        apply(OFF);
        AccessibilityInfo.announceForAccessibility('Minuteur désactivé');
      }
    },
    [apply]
  );

  return { sleep, sleepRef, startSleepTimer, stopNow };
}
