/**
 * Vérification d'un APK téléchargé, AVANT d'ouvrir l'installateur d'Android :
 * taille, paquet, signature. Sert aux mises à jour de JellyAccess (updater.js)
 * et à « Mes autres applications » (otherApps.js).
 *
 * La lecture de l'APK vient du module natif modules/jellyaccess-apps. Sans lui,
 * tout est REFUSÉ : une vérification impossible n'est pas une réussite.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as FileSystem from 'expo-file-system/legacy';

/** Module natif, ou null (iOS, tests). */
export function nativeApps() {
  return Platform.OS === 'android' ? requireOptionalNativeModule('JellyAccessApps') : null;
}

const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Raison de refuser cet APK, en français ; null s'il est bon.
 * @param apk      ce que dit le module natif { packageName, versionCode, minSdk, signers }
 * @param expected { packageName, signer, minVersionCode? }
 */
export function apkRefusal(apk, expected, sdk = Platform.Version) {
  if (!apk) return "Le fichier reçu n'est pas une application valide.";
  if (apk.packageName !== expected.packageName) {
    return "Le fichier reçu est une autre application que celle attendue.";
  }
  // UN signataire, et le bon. Plusieurs signataires : refusé aussi.
  if (apk.signers?.length !== 1 || !same(apk.signers[0], expected.signer)) {
    return "Le fichier reçu n'est pas signé par l'auteur : il a peut-être été modifié.";
  }
  if (apk.minSdk > sdk) return 'Cette version demande un Android plus récent.';
  if (expected.minVersionCode && apk.versionCode < expected.minVersionCode) {
    return 'Le fichier reçu est plus ancien que la version installée.';
  }
  return null;
}

/**
 * Vérifie le fichier `uri`. Lève une erreur au message lisible s'il est refusé.
 * @param size taille annoncée par le serveur (0 : inconnue, refusée)
 */
export async function verifyApk(uri, size, expected) {
  const native = nativeApps();
  if (!native) throw new Error('Vérification du fichier impossible sur ce téléphone.');
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || !(size > 0) || info.size !== size) {
    throw new Error('Le fichier reçu est incomplet.');
  }
  let apk = null;
  try {
    apk = await native.readApk(uri);
  } catch (e) {
    console.warn('[apk] lecture impossible', e?.message);
  }
  const refusal = apkRefusal(apk, expected);
  if (refusal) {
    // Empreintes et paquet ne sont pas des secrets : utiles dans le journal.
    console.warn('[apk] refusé', expected.packageName, apk?.packageName, (apk?.signers || []).join(' '));
    throw new Error(refusal);
  }
  return apk;
}
