/**
 * Retour du réseau : un seul écouteur pour toute l'app (expo-network), qui
 * prévient les abonnés quand le téléphone passe de « hors ligne » à « en
 * ligne ». Repris de Lissen (PendingProgressSyncer, onAvailable) : les
 * positions gardées hors ligne partent dès que le réseau revient, et les
 * écrans affichés se remettent à jour sans attendre une action.
 */
import * as Network from 'expo-network';

const listeners = new Set();
let subscription = null;
let online = null; // inconnu au départ : le premier état ne compte pas comme un retour
let lastType = null; // Wi-Fi, données mobiles… (changement de réseau)
const changeListeners = new Set();

// En ligne : connecté, et Internet joignable (ou pas encore déterminé).
function isOnline(state) {
  return !!state?.isConnected && state?.isInternetReachable !== false;
}

function start() {
  if (subscription) return;
  try {
    subscription = Network.addNetworkStateListener((state) => {
      const now = isOnline(state);
      const wasOffline = online === false;
      online = now;
      // Changement de réseau (Wi-Fi ↔ données mobiles) ou retour du réseau.
      const typeChanged = lastType !== null && state?.type !== lastType;
      lastType = state?.type ?? lastType;
      if (now && (typeChanged || wasOffline)) {
        changeListeners.forEach((cb) => {
          try {
            cb();
          } catch (e) {
            console.warn('[connectivity] abonné en erreur', e?.message);
          }
        });
      }
      if (now && wasOffline) {
        listeners.forEach((cb) => {
          try {
            cb();
          } catch (e) {
            console.warn('[connectivity] abonné en erreur', e?.message);
          }
        });
      }
    });
  } catch (e) {
    console.warn('[connectivity] écoute du réseau impossible', e?.message);
  }
  // État de départ (sans prévenir personne).
  Network.getNetworkStateAsync()
    .then((s) => {
      if (online === null) online = isOnline(s);
      if (lastType === null) lastType = s?.type ?? null;
    })
    .catch(() => {});
}

/**
 * Appelle `callback` à chaque retour du réseau. Renvoie la fonction de
 * désabonnement (forme attendue par useEffect / useFocusEffect).
 * Réservé à l'envoi des positions en attente (App.js) ; les ÉCRANS utilisent
 * `onBackOnline`, prévenu APRÈS cet envoi.
 */
export function onReconnect(callback) {
  start();
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/**
 * Appelle `callback` quand le téléphone change de réseau (Wi-Fi ↔ données
 * mobiles) ou retrouve le réseau. Sert à choisir l'adresse du serveur
 * (principale ou secours). Renvoie la fonction de désabonnement.
 */
export function onNetworkChange(callback) {
  start();
  changeListeners.add(callback);
  return () => changeListeners.delete(callback);
}

// Écrans à rafraîchir après le retour du réseau.
const screenListeners = new Set();

/**
 * Écrans : appelé après un retour du réseau, une fois les positions en
 * attente envoyées (les données relues sont donc à jour). Renvoie la fonction
 * de désabonnement.
 */
export function onBackOnline(callback) {
  screenListeners.add(callback);
  return () => screenListeners.delete(callback);
}

/** Prévient les écrans (appelé par App.js après l'envoi des positions). */
export function notifyBackOnline() {
  screenListeners.forEach((cb) => {
    try {
      cb();
    } catch (e) {
      console.warn('[connectivity] rafraîchissement d\'écran en erreur', e?.message);
    }
  });
}
