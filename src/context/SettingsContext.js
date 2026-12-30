/**
 * Contexte des réglages (vitesse, audiodescription auto, sauts, débit…).
 *
 * Chargés d'abord en local (AsyncStorage) pour un démarrage rapide et hors
 * ligne, PUIS — une fois le chargement local terminé, jamais en parallèle —
 * synchronisés avec le serveur Jellyfin (DisplayPreferences) afin de suivre
 * l'utilisateur sur tous ses appareils. La synchronisation est optionnelle et
 * se décide appareil par appareil ; les réglages propres au téléphone (voir
 * NON_SYNCED_KEYS dans api/jellyfin.js) ne quittent jamais l'appareil.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as api from '../api/jellyfin';
import { useAuth } from './AuthContext';

const SettingsContext = createContext(null);
const KEY = 'jellyaccess.settings';
// Le jeton de l'enregistreur est un secret : il vit dans le stockage chiffré (SecureStore)
// (SecureStore), jamais dans le blob AsyncStorage en clair ni sur le serveur.
const RECORDER_TOKEN_KEY = 'jellyaccess.recorderToken';

export const DEFAULTS = {
  playbackSpeed: 1.0,
  autoPlayNext: true, // enchaîner l'épisode suivant automatiquement
  stillWatchingAfter: 0, // « Tu regardes toujours ? » après N épisodes sans geste (0 = jamais)
  preferAudioDescription: true, // choisir une piste « audiodescription » si présente
  skipForwardSeconds: 30,
  skipBackwardSeconds: 15,
  maxBitrate: 0, // 0 = qualité d'origine (lecture directe, aucun transcodage)
  deviceDecodesDolby: false, // ancien réglage, remplacé par localAudioDecoding
  localAudioDecoding: true, // Dolby, DTS, TrueHD décodés par l'app (FFmpeg) ; sinon le serveur convertit
  autoDeleteWatched: false, // supprimer un téléchargement une fois l'épisode terminé
  autoDownloadNext: false, // pré-télécharger l'épisode suivant en Wi-Fi
  maxParallelDownloads: 2, // téléchargements simultanés (1 à 4), démarrages espacés de 3 s
  syncSettings: true, // synchroniser les réglages entre appareils via le serveur
  recorderUrl: '', // adresse locale du service d'enregistrement (à renseigner)
  recorderUrlRemote: '', // adresse distante du service (proxy inversé), optionnelle
  recorderToken: '', // jeton du service d'enregistrement
  autoCheckUpdates: true, // chercher une nouvelle version au lancement (une fois par jour)
  announceNewEpisodes: true, // annoncer les nouveaux épisodes arrivés sur le serveur
  newEpisodesScope: 'all', // 'all' = toutes les séries, 'favorites' = séries favorites
  notifyNewEpisodes: false, // notification Android, même app fermée (tâche de fond)
  autoDownloadNewEpisodes: false, // télécharger les nouveaux épisodes des séries favorites, en Wi-Fi
  introduceEpisode: 'title', // présentation au démarrage : 'off' | 'title' | 'full' (avec résumé)
  audioOnlyMode: 'off', // son seul, sans image : 'off' | 'mobile' (hors Wi-Fi) | 'always'
  audioOnlyDownloads: false, // télécharger le son seul (MP3 léger) au lieu de la vidéo
  smartDownloads: false, // garder les prochains épisodes des séries suivies, en Wi-Fi
  smartDownloadsCount: 2, // nombre d'épisodes gardés par série (1 à 5)
  smartDownloadsScope: 'inprogress', // 'inprogress' (séries en cours) | 'favorites'
};

/**
 * Réglages enregistrés sur le téléphone, lus HORS de l'écran (tâche de fond).
 * Sans le jeton de l'enregistreur, inutile ici.
 */
export async function readStoredSettings() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
  } catch (e) {
    console.warn('[settings] lecture hors écran impossible', e?.message);
    return { ...DEFAULTS };
  }
}

// Plafonds de débit proposés, en bits par seconde.
export const BITRATE_OPTIONS = [
  { value: 0, label: 'Origine', a11y: "Qualité d'origine, lecture directe" },
  { value: 8000000, label: '8 Mb/s', a11y: '8 mégabits par seconde, haute qualité' },
  { value: 4000000, label: '4 Mb/s', a11y: '4 mégabits par seconde, qualité moyenne' },
  { value: 2000000, label: '2 Mb/s', a11y: '2 mégabits par seconde, économie de données' },
];

function logWarn(what, e) {
  console.warn(`[settings] ${what}`, e?.message);
}

export function SettingsProvider({ children }) {
  const { auth } = useAuth();
  const [settings, setSettings] = useState(DEFAULTS);
  // Vrai une fois les réglages du téléphone chargés : la synchro serveur et les
  // envois attendent ce moment (sinon course entre les deux chargements).
  const [localReady, setLocalReady] = useState(false);
  const localReadyRef = useRef(false);
  // Valeurs à jour pour les callbacks (évite de lire un `settings` figé).
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const authRef = useRef(auth);
  authRef.current = auth;
  const pushTimer = useRef(null);

  // Écrit les réglages en local SANS le jeton (qui va dans SecureStore).
  const persistLocal = useCallback((obj) => {
    const { recorderToken, ...rest } = obj;
    AsyncStorage.setItem(KEY, JSON.stringify(rest)).catch((e) => logWarn('enregistrement local impossible', e));
  }, []);

  // Étape 1 : chargement local, rapide et hors ligne. Le jeton vient du
  // stockage chiffré (SecureStore) ; s'il n'y est pas encore mais qu'un ancien blob en clair
  // le contient, on le migre puis on réécrit le blob purgé.
  useEffect(() => {
    (async () => {
      let base = {};
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (raw) base = JSON.parse(raw);
      } catch (e) {
        logWarn('lecture des réglages impossible', e);
        base = {};
        AccessibilityInfo.announceForAccessibility('Réglages illisibles, valeurs par défaut utilisées');
      }
      let token = '';
      try {
        token = (await SecureStore.getItemAsync(RECORDER_TOKEN_KEY)) || '';
      } catch (e) {
        logWarn('lecture du jeton du service d\'enregistrement impossible', e);
        AccessibilityInfo.announceForAccessibility(
          "Jeton du service d'enregistrement illisible, à ressaisir dans Réglages"
        );
      }
      if (!token && base.recorderToken) {
        token = base.recorderToken;
        SecureStore.setItemAsync(RECORDER_TOKEN_KEY, token).catch((e) => logWarn('migration du jeton impossible', e));
      }
      if (base.recorderToken) {
        // Retire la copie en clair de l'ancien blob.
        delete base.recorderToken;
        persistLocal(base);
      }
      setSettings((prev) => ({ ...prev, ...base, recorderToken: token }));
      localReadyRef.current = true;
      setLocalReady(true);
    })();
  }, [persistLocal]);

  // Étape 2 : APRÈS le chargement local, et seulement si la synchro est activée
  // SUR CE TÉLÉPHONE, on applique les réglages du serveur (ils font foi pour les
  // clés partagées ; getSyncedSettings a déjà retiré les clés propres à l'appareil).
  // Relancé au changement de compte.
  const userId = auth?.userId;
  const server = auth?.server;
  useEffect(() => {
    const a = authRef.current;
    if (!localReady || !a) return;
    if (settingsRef.current.syncSettings === false) return;
    let alive = true;
    api
      .getSyncedSettings(a.server, a.token, a.userId)
      .then((remote) => {
        if (!alive || !remote || settingsRef.current.syncSettings === false) return;
        setSettings((prev) => {
          const merged = { ...prev, ...remote };
          persistLocal(merged);
          return merged;
        });
      })
      .catch((e) => logWarn('lecture des réglages du serveur impossible', e));
    return () => {
      alive = false;
    };
  }, [localReady, userId, server, persistLocal]);

  const update = useCallback(
    (patch) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        persistLocal(next); // blob local sans le jeton
        // Le jeton, s'il change, va dans le stockage chiffré (SecureStore) uniquement.
        if ('recorderToken' in patch) {
          SecureStore.setItemAsync(RECORDER_TOKEN_KEY, patch.recorderToken || '').catch((e) =>
            logWarn('enregistrement du jeton impossible', e)
          );
        }
        // Pousse vers le serveur (léger délai pour regrouper les changements),
        // jamais avant la fin du chargement local : on y enverrait les valeurs
        // par défaut.
        const a = authRef.current;
        if (a && localReadyRef.current && next.syncSettings !== false) {
          clearTimeout(pushTimer.current);
          pushTimer.current = setTimeout(() => {
            api
              .saveSyncedSettings(a.server, a.token, a.userId, next)
              .catch((e) => logWarn('envoi des réglages au serveur impossible', e));
          }, 800);
        }
        return next;
      });
    },
    [persistLocal]
  );

  // `ready` : réglages du téléphone chargés (avant, ce sont les valeurs par défaut).
  const value = useMemo(() => ({ settings, update, ready: localReady }), [settings, update, localReady]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);
