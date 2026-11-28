/**
 * Journal de l'app, consultable SANS ordinateur (Réglages, Diagnostic).
 *
 * Importé EN PREMIER par index.js : il recopie chaque console.log / info /
 * warn / error dans un tampon tournant de MAX_LINES lignes, gardé dans un
 * fichier (relu au lancement suivant : ce qui précède un plantement reste
 * lisible). Les erreurs JavaScript fatales sont aussi notées (ErrorUtils).
 * Les jetons et clés d'accès sont masqués avant d'entrer dans le journal.
 *
 * Limite : un plantement NATIF Android (hors JavaScript) n'arrive jamais
 * jusqu'ici ; il faut alors `adb logcat`.
 */
import * as FileSystem from 'expo-file-system/legacy';

export const MAX_LINES = 500;
const FILE = FileSystem.documentDirectory ? `${FileSystem.documentDirectory}jellyaccess-log.txt` : null;
const WRITE_DELAY_MS = 2000;

let lines = [];
let timer = null;
let installed = false;

/** Masque jetons et clés (en-tête MediaBrowser, api_key=, JSON…). */
export function maskSecrets(text) {
  return String(text)
    .replace(/((?:api_?key|access_?token|token|password|pw)"?\s*[=:]\s*"?)[^"&\s,}]+/gi, '$1***')
    .replace(/\b(Bearer\s+)\S+/gi, '$1***')
    .replace(/\b(?:github_pat|gh[pousr])_[A-Za-z0-9_]+/g, '***');
}

function stringify(arg) {
  if (arg instanceof Error) return `${arg.name}: ${arg.message}${arg.stack ? `\n${arg.stack}` : ''}`;
  if (typeof arg === 'string') return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function stamp(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(
    d.getSeconds()
  )}.${p(d.getMilliseconds(), 3)}`;
}

/** Ajoute une ligne (exporté pour les tests). */
export function addLine(level, args) {
  const text = maskSecrets(args.map(stringify).join(' '));
  lines.push(`${stamp()} ${level} ${text}`);
  if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES);
  scheduleWrite();
}

function writeNow() {
  timer = null;
  if (!FILE) return Promise.resolve();
  return FileSystem.writeAsStringAsync(FILE, lines.join('\n')).catch(() => {});
}

function scheduleWrite() {
  if (!timer) timer = setTimeout(writeNow, WRITE_DELAY_MS);
}

/** Texte complet du journal (le plus récent en dernier). */
export function getLogText() {
  return lines.join('\n');
}

export function getLogLineCount() {
  return lines.length;
}

/** Vide le journal (tampon et fichier). */
export async function clearLog() {
  lines = [];
  if (timer) clearTimeout(timer);
  await writeNow();
}

function install() {
  if (installed) return;
  installed = true;
  for (const level of ['log', 'info', 'warn', 'error']) {
    const original = console[level];
    if (typeof original !== 'function') continue;
    const tag = { log: 'D', info: 'I', warn: 'W', error: 'E' }[level];
    console[level] = (...args) => {
      try {
        addLine(tag, args);
      } catch {
        // le journal ne doit jamais casser l'app
      }
      original.apply(console, args);
    };
  }
  // Erreurs JavaScript fatales : notées et écrites AUSSITÔT, puis le
  // gestionnaire d'origine reprend la main (écran rouge, fermeture).
  const EU = globalThis.ErrorUtils;
  if (EU?.getGlobalHandler && EU?.setGlobalHandler) {
    const previous = EU.getGlobalHandler();
    EU.setGlobalHandler((error, isFatal) => {
      try {
        addLine(isFatal ? 'FATAL' : 'E', [error]);
        writeNow();
      } catch {
        // rien
      }
      previous?.(error, isFatal);
    });
  }
  // Journal du lancement précédent, remis devant les nouvelles lignes.
  if (FILE) {
    FileSystem.readAsStringAsync(FILE)
      .then((old) => {
        const prev = old ? old.split('\n') : [];
        if (prev.length) prev.push(`${stamp()} I ---- nouveau lancement ----`);
        lines = [...prev, ...lines].slice(-MAX_LINES);
      })
      .catch(() => {});
  }
}

install();
