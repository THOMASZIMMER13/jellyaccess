/**
 * Identifiant de CE téléphone pour le serveur Jellyfin. Il doit être unique :
 * à chaque connexion, le serveur ferme la session du même compte qui porte le
 * même identifiant. Deux téléphones avec l'ancien identifiant commun
 * (« jellyaccess-android ») se déconnectaient donc l'un l'autre.
 *
 * Une installation déjà connectée garde l'ancien (sa session y est liée) ; il
 * est remplacé dès qu'aucun compte n'a plus de session.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setDeviceId } from '../api/jellyfin';

const KEY = 'jellyaccess.deviceId';
const LEGACY = 'jellyaccess-android';

const random = () => Math.random().toString(36).slice(2, 10); // unique, pas secret

/** À appeler avant toute requête au serveur, avec les comptes enregistrés. */
export async function initDeviceId(accounts) {
  const connected = (accounts || []).some((a) => a.token);
  let id = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!id || (id === LEGACY && !connected)) {
    id = connected ? LEGACY : `${LEGACY}-${random()}${random()}`;
    await AsyncStorage.setItem(KEY, id).catch((e) =>
      console.warn('[appareil] identifiant non enregistré', e?.message)
    );
  }
  setDeviceId(id);
  return id;
}
