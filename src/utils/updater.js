/**
 * Mise à jour de l'app depuis la release GitHub `android-latest`.
 *
 * Le dépôt est PUBLIC : la release se lit et l'APK se télécharge sans jeton.
 * Un jeton GitHub en lecture seule reste possible (facultatif, saisi dans les
 * Réglages, gardé chiffré dans SecureStore) : il relève la limite de requêtes
 * de l'API GitHub et sert si le dépôt redevient privé.
 *
 * Version installée : commit et date du build, inscrits dans l'APK par
 * app.config.js (GITHUB_SHA fourni par Actions). Une mise à jour est
 * disponible quand le commit de la release est différent.
 *
 * Android ne laisse jamais une app s'installer seule : l'APK est téléchargé,
 * vérifié (taille, paquet, signature : voir apkCheck.js), puis l'installateur d'Android s'ouvre et il reste à toucher « Installer ».
 */
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { nativeApps, verifyApk } from './apkCheck';

const REPO = 'THOMASZIMMER13/jellyaccess';
const TAG = 'android-latest';
const ASSET_NAME = 'app-release.apk';
const TOKEN_KEY = 'jellyaccess.githubToken';
const LAST_CHECK_KEY = 'jellyaccess.updateCheckedAt';
const AUTO_CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const APK_PATH = FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}jellyaccess-update.apk` : null;

// --- Version installée ---

/** { commit, shortCommit, builtAt, versionCode } du build installé. */
export function installedBuild() {
  const cfg = Constants.expoConfig || {};
  const commit = cfg.extra?.buildCommit || null;
  return {
    commit,
    shortCommit: commit ? commit.slice(0, 7) : null,
    builtAt: cfg.extra?.buildDate || null,
    versionCode: cfg.android?.versionCode ?? null,
  };
}

/**
 * Comparaison (exportée pour les tests) : vrai si la release est d'un autre
 * commit que le build installé. Build local (commit inconnu) : la release est
 * proposée.
 */
export function isUpdateAvailable(installedCommit, releaseCommit) {
  if (!releaseCommit) return false;
  if (!installedCommit) return true;
  return String(releaseCommit).toLowerCase() !== String(installedCommit).toLowerCase();
}

// --- Jeton GitHub ---

export async function getGithubToken() {
  try {
    return (await SecureStore.getItemAsync(TOKEN_KEY)) || '';
  } catch {
    return '';
  }
}

export async function setGithubToken(token) {
  const t = String(token || '').trim();
  if (t) await SecureStore.setItemAsync(TOKEN_KEY, t);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

// --- Recherche ---

function githubHeaders(token, accept = 'application/vnd.github+json') {
  const h = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

/** Message en français pour une réponse d'erreur de l'API GitHub. */
export function githubErrorMessage(status) {
  if (status === 401) return 'Jeton GitHub refusé (invalide ou expiré).';
  if (status === 403 || status === 429) return 'GitHub limite les requêtes pour l’instant : réessaie plus tard.';
  if (status === 404) return 'Release introuvable sur GitHub.';
  return `GitHub a répondu ${status}.`;
}

/**
 * Lit la release `android-latest`.
 * @returns {{ available, commit, shortCommit, publishedAt, asset: { id, size } }}
 * @throws Error au message lisible (pas de jeton, réseau, refus de GitHub)
 */
export async function checkForUpdate() {
  const token = await getGithubToken(); // facultatif (dépôt public)
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`, {
      headers: githubHeaders(token),
    });
  } catch {
    throw new Error('GitHub injoignable : vérifie la connexion.');
  }
  if (!res.ok) throw new Error(githubErrorMessage(res.status));
  const rel = await res.json();
  const asset = (rel.assets || []).find((a) => a.name === ASSET_NAME);
  if (!asset) throw new Error('La release ne contient pas encore d’APK (build en cours ?).');
  const commit = rel.target_commitish || null;
  AsyncStorage.setItem(LAST_CHECK_KEY, String(Date.now())).catch(() => {});
  return {
    available: isUpdateAvailable(installedBuild().commit, commit),
    commit,
    shortCommit: commit ? commit.slice(0, 7) : null,
    publishedAt: rel.published_at || asset.updated_at || null,
    asset: { id: asset.id, size: asset.size || 0, url: asset.browser_download_url || null },
  };
}

/** Vrai si la dernière recherche date de plus d'un jour (vérification au lancement). */
export async function autoCheckDue(now = Date.now()) {
  try {
    const last = Number(await AsyncStorage.getItem(LAST_CHECK_KEY)) || 0;
    return now - last >= AUTO_CHECK_EVERY_MS;
  } catch {
    return true;
  }
}

// --- Téléchargement et installation (aussi pour « Mes autres applications ») ---

/**
 * Télécharge un APK. GitHub répond par une redirection vers son stockage,
 * suivie automatiquement (le jeton n'y est pas renvoyé).
 * @param size       taille annoncée, si le serveur ne la redit pas
 * @param onTask     (tâche) : `cancelAsync()` l'arrête
 * @param onProgress (fraction 0..1)
 * @returns chemin local de l'APK, PAS encore vérifié (voir apkCheck.js)
 */
export async function downloadApk({ url, path, size, headers = {}, onTask, onProgress }) {
  await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
  const task = FileSystem.createDownloadResumable(
    url,
    path,
    { headers },
    ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
      const total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : size;
      if (total > 0) onProgress?.(Math.min(1, totalBytesWritten / total));
    }
  );
  onTask?.(task);
  let result;
  try {
    result = await task.downloadAsync();
  } catch {
    throw new Error('Téléchargement interrompu : vérifie la connexion.');
  }
  if (!result) throw new Error('Téléchargement annulé.');
  if (result.status !== 200) throw new Error(githubErrorMessage(result.status));
  return result.uri;
}

/**
 * Télécharge la mise à jour et la VÉRIFIE : taille, paquet, et même signature
 * que l'app installée. Un fichier refusé est effacé.
 * @returns chemin local de l'APK, prêt à installer
 */
export async function downloadUpdate(asset, onProgress) {
  if (!APK_PATH) throw new Error('Stockage du téléphone indisponible.');
  const token = await getGithubToken();
  // Avec jeton : fichier lu par l'API (marche aussi pour un dépôt privé).
  // Sans jeton : lien public de la release.
  const url =
    token || !asset.url ? `https://api.github.com/repos/${REPO}/releases/assets/${asset.id}` : asset.url;
  const uri = await downloadApk({
    url,
    path: APK_PATH,
    size: asset.size,
    headers: githubHeaders(token, 'application/octet-stream'),
    onProgress,
  });
  try {
    const own = nativeApps()?.ownApp();
    await verifyApk(uri, asset.size, {
      packageName: own?.packageName,
      signer: own?.signers?.[0],
      minVersionCode: own?.versionCode,
    });
  } catch (e) {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    throw e;
  }
  return uri;
}

const APK_TYPE = 'application/vnd.android.package-archive';
const GRANT_READ = 1; // FLAG_GRANT_READ_URI_PERMISSION

/**
 * Ouvre l'installateur d'Android sur un APK VÉRIFIÉ et attend sa réponse.
 * @returns 'installed' | 'cancelled' | 'refused' | 'unknown' (pas de réponse)
 */
export async function openInstaller(uri) {
  const data = await FileSystem.getContentUriAsync(uri);
  const params = { data, type: APK_TYPE, flags: GRANT_READ };
  let result;
  try {
    // INSTALL_PACKAGE sait dire comment l'installation s'est terminée.
    result = await IntentLauncher.startActivityAsync('android.intent.action.INSTALL_PACKAGE', {
      ...params,
      extra: { 'android.intent.extra.RETURN_RESULT': true },
    });
  } catch (e) {
    console.warn('[installation] INSTALL_PACKAGE indisponible', e?.message);
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', params);
    return 'unknown';
  }
  if (result?.resultCode === -1) return 'installed'; // RESULT_OK
  return result?.resultCode === 0 ? 'cancelled' : 'refused';
}
