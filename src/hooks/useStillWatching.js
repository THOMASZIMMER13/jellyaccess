import { useMemo } from 'react';

/** Choix proposés dans les Réglages : nombre d'épisodes, 0 = jamais. */
export const STILL_WATCHING_OPTIONS = [0, 2, 3, 4, 6];

// Écart, en secondes, à partir duquel la position a été déplacée par
// l'utilisateur (saut de 10 s depuis la notification, le casque…).
const JUMP_SEC = 5;

/**
 * « Tu regardes toujours ? » : compte les épisodes enchaînés sans aucun geste.
 * Le moindre geste (pause, saut, bouton de l'app ou de la notification) remet le
 * compte à zéro. Fonction pure du temps qu'on lui donne : testable sans lecteur.
 */
export function createStillWatching() {
  let finished = 0; // épisodes terminés depuis le dernier geste
  let last = null; // { itemId, sec, at } : dernière position vue
  return {
    /** Un geste de l'utilisateur. */
    touch() {
      finished = 0;
    },
    /** Position lue : un saut dans le même épisode est un geste. */
    tick(itemId, sec, rate = 1, now = Date.now()) {
      if (last && last.itemId === itemId) {
        const expected = last.sec + ((now - last.at) / 1000) * rate;
        // En retard sur le temps écoulé = pause ou coupure, pas un saut.
        if (sec > expected + JUMP_SEC || sec < last.sec - JUMP_SEC) finished = 0;
      }
      last = { itemId, sec, at: now };
    },
    /** Fin d'un épisode. Vrai s'il faut s'arrêter au lieu d'enchaîner. */
    episodeEnded(limit) {
      finished += 1;
      if (!limit || finished < limit) return false;
      finished = 0;
      return true;
    },
  };
}

export function useStillWatching() {
  return useMemo(() => createStillWatching(), []);
}
