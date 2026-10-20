/**
 * Thème et utilitaires de formatage.
 *
 * Deux palettes (sombre / clair) au contraste vérifié (≥ 4,5:1). Le thème suit
 * le réglage système d'Android, résolu une fois à l'import — les styles étant figés
 * par StyleSheet.create, le changement s'applique au prochain lancement.
 */
import { Appearance } from 'react-native';

// Deux palettes. Le choix se fait une fois au démarrage, d'après le réglage
// d'Android : les styles sont créés à l'import des modules, donc un changement de
// thème en cours d'utilisation ne s'applique qu'au prochain lancement.
const dark = {
  bg: '#0d0f14',
  surface: '#1a1d26',
  surfaceAlt: '#232734',
  // Contours des champs, cartes, boutons secondaires et fond d'interrupteur
  // éteint : 3,6:1 sur le fond, 3,1:1 sur les cartes (WCAG 1.4.11 : 3:1 pour
  // un composant). L'ancien #2c3040 (1,3:1) était quasi invisible.
  border: '#636a80',
  text: '#f5f6fa',
  textDim: '#a0a6b8',
  accent: '#6ea8fe',
  accentDim: '#3d5a8a',
  danger: '#ff6b6b',
  success: '#51cf66',
  onAccent: '#0d0f14',
  // En thème sombre, `danger` est un rouge clair : le texte doit être SOMBRE
  // pour rester lisible (le blanc dessus tombe à ~2,3:1, sous le seuil WCAG).
  onDanger: '#0d0f14',
};

// Contrastes vérifiés : texte 15,8:1 · texte secondaire 5,3:1 · accent 5,1:1
// (minimum exigé : 4,5:1).
const light = {
  bg: '#ffffff',
  surface: '#f2f4f8',
  surfaceAlt: '#e4e8f0',
  // Contours : 3,6:1 sur le fond, 3,2:1 sur les cartes (WCAG 1.4.11).
  // L'ancien #c9cfdb (1,6:1) était quasi invisible.
  border: '#80889a',
  text: '#12151c',
  textDim: '#555d6e',
  accent: '#1f5fd0',
  accentDim: '#9db8e8',
  danger: '#c02626',
  success: '#1e7a35',
  onAccent: '#ffffff',
  // En thème clair, `danger` est un rouge foncé : texte blanc (≈ 5,9:1).
  onDanger: '#ffffff',
};

export const isLight = Appearance.getColorScheme() === 'light';
export const colors = isLight ? light : dark;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

// Tokens du style « premium » partagés (ombres, fond verre, ripple Android,
// zone tactile élargie) — utilisés par les boutons du lecteur et, à terme, tout
// le reste de l'UI, pour un rendu cohérent.
export const ui = {
  glass: 'rgba(18,20,28,0.72)', // fond sombre semi-opaque : lisible sur tout fond
  glassBorder: 'rgba(255,255,255,0.18)',
  shadow: {
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 5,
  },
  // Zone tactile élargie : garantit ≥ 48 dp même sur un bouton visuellement petit.
  hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
  ripple: { color: 'rgba(255,255,255,0.22)', borderless: true, radius: 44 },
  rippleDark: { color: 'rgba(0,0,0,0.20)', borderless: true, radius: 44 },
  pressed: { opacity: 0.75, transform: [{ scale: 0.97 }] },
};

// App Android : les actions secondaires d'un élément s'ouvrent par un APPUI
// LONG, que TalkBack déclenche par « toucher deux fois et maintenir ». Les
// actions personnalisées du menu TalkBack ne sont pas utilisées : elles
// répondent « Action incompatible » (bug React Native #47268).
export const moreActionsHint = "Toucher deux fois et maintenir pour plus d'actions";

export function formatDuration(ticks) {
  if (!ticks) return '';
  const totalSec = Math.floor(ticks / 10000000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

export function formatBytes(bytes) {
  if (!bytes) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}
