/**
 * « Mes autres applications » (Réglages, À propos) — Android seulement.
 *
 * La liste est écrite dans l'app (src/data/otherApps.json) : rien n'est demandé
 * au réseau avant un appui sur « Installer ». Jamais l'API de GitHub (limitée à
 * 60 demandes par heure) : seulement les liens publics des releases.
 *
 * Étapes : appui → taille demandée → question à l'utilisateur → téléchargement
 * → vérification (apkCheck.js) → installateur d'Android.
 *
 * L'état est gardé ici, hors de l'écran : replier la section ou changer
 * d'onglet n'arrête pas un téléchargement et ne perd pas sa progression.
 */
import { AppState, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import APPS from '../data/otherApps.json';
import { announce } from './announce';
import { nativeApps, verifyApk } from './apkCheck';
import { downloadApk, openInstaller } from './updater';

export const OTHER_APPS = APPS;

const LOOK_TIMEOUT_MS = 20000;
const NETWORK = 'GitHub injoignable : vérifie la connexion.';

// --- Fonctions pures (testées) ------------------------------------------------

/** Version dans l'adresse d'une release (« …/releases/tag/v1.1.0 » → « 1.1.0 »), sinon null. */
export function versionInTag(page, address) {
  const start = `${page}/releases/tag/v`;
  if (!String(address || '').startsWith(start)) return null;
  const version = address.slice(start.length).split(/[?#]/)[0];
  return /^\d+\.\d+\.\d+$/.test(version) ? version : null;
}

/** APK d'XFiles pour ce téléphone : nommé d'après la version et le processeur. */
export function xfilesApk(page, version, abis) {
  const suffixes = { 'arm64-v8a': '-arm64', 'armeabi-v7a': '-armv7', x86_64: '-x86_64' };
  const abi = (abis || []).find((a) => suffixes[a]);
  if (!abi) return null;
  return `${page}/releases/download/v${version}/xfiles-${version}${suffixes[abi]}.apk`;
}

/** Taille lisible : « 37 Mo ». */
export function sizeText(bytes) {
  return `${Math.max(1, Math.round(bytes / 1e6))} Mo`;
}

/** Ce que l'écran affiche et fait lire de l'état d'une app ('' : rien à dire). */
export function statusText(app, state) {
  switch (state.status) {
    case 'installed':
      return 'Installée.';
    case 'unsupported':
      return `Demande Android ${app.minAndroid} ou plus récent : ce téléphone est trop ancien.`;
    case 'looking':
      return 'Recherche de la dernière version…';
    case 'downloading':
      return `Téléchargement : ${state.percent} %.`;
    case 'installing':
      return "À confirmer dans la fenêtre d'Android.";
    case 'failed':
      return `Échec : ${state.problem}`;
    default:
      return '';
  }
}

export const isBusy = (status) => ['looking', 'downloading', 'installing'].includes(status);

// --- État (abonnement pour useSyncExternalStore) -------------------------------

/** Présence d'une app sur le téléphone, sans réseau. */
function presenceOf(app) {
  if (nativeApps()?.isInstalled(app.packageName)) return { status: 'installed' };
  if (Platform.Version < app.minSdk) return { status: 'unsupported' };
  return { status: 'absent' };
}

let states = null; // { [id]: { status, … } }, lu au premier affichage
const listeners = new Set();
let work = null; // travail en cours : { app, cancelled, controller, task }

export function getOtherAppsState() {
  if (!states) states = Object.fromEntries(APPS.map((a) => [a.id, presenceOf(a)]));
  return states;
}

function setState(app, state) {
  states = { ...getOtherAppsState(), [app.id]: state };
  listeners.forEach((l) => l());
}

/** Une app a pu être installée ou retirée entre-temps. */
export function refreshOtherApps() {
  const before = getOtherAppsState();
  const next = { ...before };
  let changed = false;
  for (const app of APPS) {
    if (isBusy(before[app.id].status) || before[app.id].status === 'found') continue;
    const now = presenceOf(app);
    // Un échec reste affiché tant que l'app n'est pas installée.
    if (before[app.id].status === 'failed' && now.status !== 'installed') continue;
    if (now.status !== before[app.id].status) {
      next[app.id] = now;
      changed = true;
    }
  }
  if (!changed) return;
  states = next;
  listeners.forEach((l) => l());
}

export function subscribeOtherApps(listener) {
  listeners.add(listener);
  const sub = AppState.addEventListener('change', (s) => s === 'active' && refreshOtherApps());
  return () => {
    listeners.delete(listener);
    sub.remove();
  };
}

// --- Recherche, téléchargement, installation -----------------------------------

function failed(app, message) {
  console.warn(`[autres applications] ${app.name} : ${message}`);
  setState(app, { status: 'failed', problem: message });
  announce(`${app.name}, échec. ${message}`);
}

async function head(url, signal) {
  let res;
  try {
    res = await fetch(url, {
      method: 'HEAD',
      signal,
      timeoutMs: LOOK_TIMEOUT_MS,
      headers: { 'Accept-Encoding': 'identity' }, // taille réelle du fichier
    });
  } catch {
    throw new Error(NETWORK);
  }
  if (!res.ok) {
    throw new Error(
      res.status === 404 ? 'Aucune version publiée pour ce téléphone.' : `GitHub a répondu ${res.status}.`
    );
  }
  return res;
}

async function findApk(app, signal) {
  let url = app.apk;
  if (!url) {
    const latest = await head(`${app.page}/releases/latest`, signal);
    const version = versionInTag(app.page, latest.url);
    if (!version) throw new Error('Aucune version publiée.');
    url = xfilesApk(app.page, version, nativeApps()?.supportedAbis());
    if (!url) throw new Error('Pas de version pour le processeur de ce téléphone.');
  }
  const res = await head(url, signal);
  const size = Number(res.headers.get('content-length')) || 0;
  if (!size) throw new Error("La taille du fichier n'est pas connue.");
  return { url, size };
}

/**
 * Appui sur « Installer » : cherche l'APK et sa taille, pour la dire AVANT de
 * télécharger. Renvoie { url, size }, ou null (échec déjà annoncé, ou annulé).
 */
export async function lookForApp(app) {
  if (work) return null;
  const job = { app, cancelled: false, controller: new AbortController() };
  work = job;
  setState(app, { status: 'looking' });
  try {
    const found = await findApk(app, job.controller.signal);
    if (job.cancelled) return null;
    setState(app, { status: 'found', ...found });
    return found;
  } catch (e) {
    if (!job.cancelled) failed(app, e.message);
    return null;
  } finally {
    if (work === job) work = null;
  }
}

/** Réponse « Annuler » à la question. */
export function giveUpApp(app) {
  if (getOtherAppsState()[app.id].status === 'found') setState(app, presenceOf(app));
}

/** Réponse « Installer » à la question : télécharge, vérifie, ouvre l'installateur. */
export async function installApp(app) {
  const found = getOtherAppsState()[app.id];
  if (work || found.status !== 'found') return;
  const job = { app, cancelled: false, task: null };
  work = job;
  const path = `${FileSystem.cacheDirectory}autre-app-${app.id}.apk`;
  setState(app, { status: 'downloading', percent: 0 });
  announce(`Téléchargement de ${app.name}`);
  let quarter = 0;
  let keepFile = false;
  try {
    const free = await FileSystem.getFreeDiskStorageAsync().catch(() => Infinity);
    // L'APK, puis l'app installée : il faut environ deux fois sa taille.
    if (free < found.size * 2) throw new Error('Pas assez de place sur le téléphone.');
    if (job.cancelled) return;
    const uri = await downloadApk({
      url: found.url,
      path,
      size: found.size,
      onTask: (task) => {
        job.task = task;
      },
      onProgress: (f) => {
        if (job.cancelled) return;
        const percent = Math.floor(f * 100);
        if (percent !== getOtherAppsState()[app.id].percent) setState(app, { status: 'downloading', percent });
        const q = Math.floor(f * 4);
        if (q > quarter && q < 4) {
          quarter = q;
          announce(`${app.name} : ${q * 25} %`);
        }
      },
    });
    if (job.cancelled) return;
    await verifyApk(uri, found.size, { packageName: app.packageName, signer: app.signer });
    if (job.cancelled) return;
    setState(app, { status: 'installing' });
    announce(`${app.name} : 100 %. À confirmer dans la fenêtre d'Android`);
    const outcome = await openInstaller(uri);
    const now = presenceOf(app);
    // Sans réponse de l'installateur, il lit peut-être encore le fichier.
    keepFile = outcome === 'unknown';
    if (now.status === 'installed' || outcome === 'installed') {
      setState(app, { status: 'installed' });
      announce(`${app.name} est installée`);
    } else if (outcome === 'refused') {
      failed(app, "Android a refusé l'installation.");
    } else {
      setState(app, now);
      if (outcome === 'cancelled') announce('Installation annulée');
    }
  } catch (e) {
    if (!job.cancelled) failed(app, e.message || 'Installation impossible.');
  } finally {
    if (work === job) work = null;
    if (!keepFile) FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
  }
}

/** Bouton « Annuler », pendant la recherche ou le téléchargement. */
export function cancelApp() {
  const job = work;
  if (!job || !['looking', 'downloading'].includes(getOtherAppsState()[job.app.id].status)) return;
  job.cancelled = true;
  job.controller?.abort();
  job.task?.cancelAsync().catch(() => {});
  work = null;
  setState(job.app, presenceOf(job.app));
  announce('Téléchargement annulé');
}

/** Ouvre l'app installée ; faux si elle a disparu entre-temps. */
export function openOtherApp(app) {
  let opened = false;
  try {
    opened = !!nativeApps()?.openApp(app.packageName);
  } catch (e) {
    console.warn(`[autres applications] ouverture de ${app.name}`, e?.message);
  }
  if (!opened) {
    refreshOtherApps();
    announce(`${app.name} ne peut pas s'ouvrir`);
  }
  return opened;
}
