/**
 * Actions du ROTOR (menu d'actions du lecteur d'écran, balayage haut / bas).
 *
 * React Native 0.81 donne un nouveau numéro à chaque action personnalisée dès
 * que le lecteur d'écran relit l'élément : à la validation, le numéro n'existe
 * plus et l'on entend « Action incompatible » (bug RN #47268, corrigé dans une
 * version ultérieure). Contournement : des noms techniques fixes `ja_0`,
 * `ja_1`…, dont les numéros sont réservés au démarrage côté natif (correctif
 * expo-video, VideoModule.kt). Le lecteur d'écran, lui, lit `label`.
 */
export const MAX_ROTOR_ACTIONS = 20; // même nombre que dans VideoModule.kt
const PREFIX = 'ja_';

/** `[{ name, onPress }]` → prop `accessibilityActions` (undefined si vide). */
export function rotorActions(actions) {
  if (!actions?.length) return undefined;
  return actions
    .slice(0, MAX_ROTOR_ACTIONS)
    .map((a, i) => ({ name: `${PREFIX}${i}`, label: a.name }));
}

/** Exécute l'action choisie dans le rotor. Renvoie vrai si elle existe. */
export function runRotorAction(event, actions) {
  const name = event?.nativeEvent?.actionName || '';
  if (!name.startsWith(PREFIX)) return false;
  const action = actions?.[Number(name.slice(PREFIX.length))];
  if (!action) return false;
  action.onPress();
  return true;
}
