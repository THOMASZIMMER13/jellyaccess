/**
 * Retours haptiques légers pour confirmer une action — précieux pour les
 * personnes malvoyantes (on « sent » que l'appui a été pris en compte).
 * Tout est protégé : sur un appareil sans vibreur, ça ne fait rien (jamais d'erreur).
 */
import * as Haptics from 'expo-haptics';

// Appui sur une commande (lecture/pause, avance/recul…).
export function tapFeedback() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

// Sélection dans une liste (piste, vitesse, chapitre, réglage…).
export function selectionFeedback() {
  Haptics.selectionAsync().catch(() => {});
}
