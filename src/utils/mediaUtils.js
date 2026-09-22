/**
 * Utilitaires partagés par les lecteurs vidéo (contenu, direct, enregistrement).
 * Centralise ce qui était dupliqué dans les 3 écrans.
 */

// Temps « parlé » pour le lecteur d'écran : « 2 minutes 5 secondes ».
export function spokenTime(sec) {
  if (!sec || sec < 0) return '0 minute 0 seconde';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const parts = [];
  if (h > 0) parts.push(`${h} heure${h > 1 ? 's' : ''}`);
  if (m > 0) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
  parts.push(`${ss} seconde${ss > 1 ? 's' : ''}`);
  return parts.join(' ');
}

// Temps « court » affiché : « 2:05 » ou « 1:02:05 ».
export function shortTime(sec) {
  if (!sec || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

// Extrait le numéro d'une saison (« Season 1 », « Saison 12 ») pour l'ordonner.
export function seasonNumber(name) {
  const m = String(name || '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 999;
}

// Réglages communs aux 3 lecteurs : audio en arrière-plan (écran verrouillé),
// diffusion externe (AirPlay iOS) et contrôles système / magic tap VoiceOver.
// À appeler une fois le lecteur créé.
export function configureBackgroundPlayback(player) {
  if (!player) return;
  try {
    player.staysActiveInBackground = true;
    player.allowsExternalPlayback = true;
    player.showNowPlayingNotification = true;
  } catch (e) {}
}
