/**
 * Copie du dernier Accueil chargé, gardée SUR LE TÉLÉPHONE (une par compte).
 *
 * Au lancement, l'Accueil l'affiche tout de suite, sans écran de chargement,
 * puis demande la version à jour au serveur et la remplace en silence. Si le
 * serveur est injoignable, c'est l'Accueil hors ligne (construit depuis les
 * téléchargements) qui prend la place : on ne reste pas sur des titres
 * impossibles à lire.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'jellyaccess.homeCache:';
const VERSION = 1;
const keyFor = (auth) => `${PREFIX}${auth.server}|${auth.userId}`;

/** Sections du dernier Accueil de ce compte, ou null. */
export async function readHomeCache(auth) {
  if (!auth) return null;
  try {
    const raw = await AsyncStorage.getItem(keyFor(auth));
    const c = raw ? JSON.parse(raw) : null;
    return c?.v === VERSION && Array.isArray(c.sections) && c.sections.length ? c.sections : null;
  } catch (e) {
    console.warn('[homeCache] lecture impossible', e?.message);
    return null;
  }
}

/** Enregistre l'Accueil complet (sans attendre : ne bloque jamais l'écran). */
export function saveHomeCache(auth, sections) {
  if (!auth) return;
  AsyncStorage.setItem(keyFor(auth), JSON.stringify({ v: VERSION, savedAt: Date.now(), sections })).catch(
    (e) => console.warn('[homeCache] écriture impossible', e?.message)
  );
}
