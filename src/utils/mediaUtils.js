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

// Nom de saison en français : « Season 5 » (nom anglais fourni par certaines
// sources de métadonnées) devient « Saison 5 ». Un vrai titre (« Spéciaux »,
// « Saison 1 : les débuts ») reste tel quel.
export function frenchSeasonName(name) {
  const m = String(name ?? '').trim().match(/^season\s+(\d+)$/i);
  return m ? `Saison ${parseInt(m[1], 10)}` : name;
}

// Extrait le numéro d'une saison (« Season 1 », « Saison 12 ») pour l'ordonner.
export function seasonNumber(name) {
  const m = String(name || '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 999;
}

// Réglages communs aux 3 lecteurs : audio en arrière-plan (écran verrouillé),
// diffusion externe et contrôles système (notification de lecture et écran
// verrouillé, utilisables avec TalkBack). À appeler une fois le lecteur créé.
export function configureBackgroundPlayback(player) {
  if (!player) return;
  try {
    player.staysActiveInBackground = true;
    player.allowsExternalPlayback = true;
    player.showNowPlayingNotification = true;
  } catch {
    // Propriété absente sur cette version du lecteur : la lecture reste possible.
  }
}

// Langues des pistes audio / sous-titres : codes ISO 639 (2 ou 3 lettres) →
// nom lu par TalkBack. Table volontairement courte ; un code inconnu est lu tel quel.
const LANGUAGE_NAMES = {
  fre: 'français',
  fra: 'français',
  fr: 'français',
  eng: 'anglais',
  en: 'anglais',
  ger: 'allemand',
  deu: 'allemand',
  de: 'allemand',
  spa: 'espagnol',
  es: 'espagnol',
  ita: 'italien',
  it: 'italien',
  por: 'portugais',
  pt: 'portugais',
  jpn: 'japonais',
  ja: 'japonais',
  dut: 'néerlandais',
  nld: 'néerlandais',
  nl: 'néerlandais',
};

// Clé de comparaison d'une langue : « fre », « fra » et « fr » donnent la même.
function languageKey(code) {
  const c = String(code || '').trim().toLowerCase();
  if (!c) return '';
  return LANGUAGE_NAMES[c] || c;
}

// Vrai si deux codes de langue (ISO 639-1 ou 639-2) désignent la même langue.
// Faux si l'un des deux est inconnu.
export function sameLanguage(a, b) {
  const ka = languageKey(a);
  return !!ka && ka === languageKey(b);
}

/**
 * Nom d'une piste (audio ou sous-titres) pour l'affichage et TalkBack :
 * son libellé (piste du lecteur `label`, ou flux du serveur `DisplayTitle`),
 * sinon sa langue traduite, sinon le code brut, sinon « Piste N »
 * (`index` à partir de 0). Jamais « undefined ».
 */
export function trackName(track, index) {
  if (track?.label) return track.label;
  if (track?.DisplayTitle) return track.DisplayTitle;
  const raw = track?.language || track?.Language; // lecteur : language ; serveur : Language
  const code = raw ? String(raw).trim() : '';
  if (code) return LANGUAGE_NAMES[code.toLowerCase()] || code;
  return `Piste ${(index ?? 0) + 1}`;
}
