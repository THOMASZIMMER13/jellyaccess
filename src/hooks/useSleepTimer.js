import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Minuteur de sommeil du lecteur (sorti de PlayerScreen sans changement).
 * Le minuteur ne vaut que pour cette lecture : s'il était enregistré dans les
 * réglages, il couperait toutes les lectures suivantes sans prévenir.
 * `wantsPlayRef` : intention de lecture de l'écran, mise à faux à l'arrêt.
 */
export function useSleepTimer(player, ready, wantsPlayRef) {
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const sleepTimerRef = useRef(null);

  useEffect(() => {
    if (sleepMinutes > 0 && ready) {
      const deadline = Date.now() + sleepMinutes * 60000;
      let fired = false;
      const stop = () => {
        if (fired) return;
        fired = true;
        // Pause VOULUE : aucun « prêt » ultérieur (re-buffering) ne la relance.
        wantsPlayRef.current = false;
        try {
          player.pause();
        } catch {}
        AccessibilityInfo.announceForAccessibility('Minuteur de sommeil : lecture en pause');
      };
      sleepTimerRef.current = setTimeout(stop, sleepMinutes * 60000);
      // Écran verrouillé, les minuteries JavaScript sont en pause : l'heure est
      // aussi vérifiée à chaque seconde de lecture (événement natif).
      const sub = player?.addListener('timeUpdate', () => {
        if (Date.now() >= deadline) stop();
      });
      return () => {
        clearTimeout(sleepTimerRef.current);
        sub?.remove();
      };
    }
  }, [sleepMinutes, ready, player, wantsPlayRef]);

  function startSleepTimer(minutes) {
    setSleepMinutes(minutes);
    AccessibilityInfo.announceForAccessibility(
      minutes > 0
        ? `Minuteur réglé sur ${minutes} minutes, pour cette lecture uniquement`
        : 'Minuteur désactivé'
    );
  }

  return { sleepMinutes, startSleepTimer };
}
