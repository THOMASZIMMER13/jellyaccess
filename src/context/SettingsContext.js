/**
 * Contexte des réglages (vitesse, audiodescription auto, sauts, débit…).
 *
 * Chargés d'abord en local (AsyncStorage) pour un démarrage rapide et hors
 * ligne, puis synchronisés avec le serveur Jellyfin (DisplayPreferences) afin de
 * suivre l'utilisateur sur tous ses appareils. La synchronisation est optionnelle.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as api from '../api/jellyfin';
import { useAuth } from './AuthContext';

const SettingsContext = createContext(null);
const KEY = 'jellyaccess.settings';
// Le jeton de l'enregistreur est un secret : il vit dans le trousseau chiffré
// (SecureStore), jamais dans le blob AsyncStorage en clair ni sur le serveur.
const RECORDER_TOKEN_KEY = 'jellyaccess.recorderToken';

const DEFAULTS = {
  playbackSpeed: 1.0,
  autoPlayNext: true, // enchaîner l'épisode suivant automatiquement
  preferAudioDescription: true, // choisir une piste « audiodescription » si présente
  skipForwardSeconds: 30,
  skipBackwardSeconds: 15,
  maxBitrate: 0, // 0 = qualité d'origine (lecture directe, aucun transcodage)
  autoDeleteWatched: false, // supprimer un téléchargement une fois l'épisode terminé
  autoDownloadNext: false, // pré-télécharger l'épisode suivant en Wi-Fi
  syncSettings: true, // synchroniser les réglages entre appareils via le serveur
  recorderUrl: '', // adresse locale du service d'enregistrement (à renseigner)
  recorderUrlRemote: '', // adresse distante du service (proxy inversé), optionnelle
  recorderToken: '', // jeton du service d'enregistrement
};

// Plafonds de débit proposés, en bits par seconde.
export const BITRATE_OPTIONS = [
  { value: 0, label: 'Origine', a11y: "Qualité d'origine, lecture directe" },
  { value: 8000000, label: '8 Mb/s', a11y: '8 mégabits par seconde, haute qualité' },
  { value: 4000000, label: '4 Mb/s', a11y: '4 mégabits par seconde, qualité moyenne' },
  { value: 2000000, label: '2 Mb/s', a11y: '2 mégabits par seconde, économie de données' },
];

export function SettingsProvider({ children }) {
  const { auth } = useAuth();
  const [settings, setSettings] = useState(DEFAULTS);
  const loadedRef = useRef(false);
  const pushTimer = useRef(null);

  // Écrit les réglages en local SANS le jeton (qui va dans SecureStore).
  const persistLocal = useCallback((obj) => {
    const { recorderToken, ...rest } = obj;
    AsyncStorage.setItem(KEY, JSON.stringify(rest)).catch(() => {});
  }, []);

  // Étape 1 : chargement local immédiat, rapide et hors ligne. Le jeton vient du
  // trousseau chiffré ; s'il n'y est pas encore mais qu'un ancien blob en clair
  // le contient, on le migre puis on réécrit le blob purgé.
  useEffect(() => {
    (async () => {
      let base = {};
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (raw) base = JSON.parse(raw);
      } catch (e) {}
      let token = '';
      try {
        token = (await SecureStore.getItemAsync(RECORDER_TOKEN_KEY)) || '';
      } catch (e) {}
      if (!token && base.recorderToken) {
        token = base.recorderToken;
        SecureStore.setItemAsync(RECORDER_TOKEN_KEY, token).catch(() => {});
      }
      if (base.recorderToken) {
        // Retire la copie en clair de l'ancien blob.
        delete base.recorderToken;
        persistLocal(base);
      }
      setSettings((prev) => ({ ...prev, ...base, recorderToken: token }));
      loadedRef.current = true;
    })();
  }, [persistLocal]);

  // Étape 2 : quand un compte est actif, on récupère les réglages du serveur.
  // S'ils existent, ils font foi — c'est le principe même de la synchronisation.
  useEffect(() => {
    if (!auth) return;
    let alive = true;
    api
      .getSyncedSettings(auth.server, auth.token, auth.userId)
      .then((remote) => {
        if (alive && remote && settings.syncSettings !== false) {
          // Mise à jour fonctionnelle : ne pas repartir d'un `settings` figé.
          // getSyncedSettings a déjà retiré les champs sensibles côté serveur.
          setSettings((prev) => {
            const merged = { ...prev, ...remote };
            persistLocal(merged);
            return merged;
          });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [auth?.userId]);

  const update = useCallback(
    (patch) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        persistLocal(next); // blob local sans le jeton
        // Le jeton, s'il change, va dans le trousseau chiffré uniquement.
        if ('recorderToken' in patch) {
          SecureStore.setItemAsync(RECORDER_TOKEN_KEY, patch.recorderToken || '').catch(() => {});
        }
        // Pousse vers le serveur, avec un léger délai pour regrouper les changements.
        if (auth && next.syncSettings !== false) {
          clearTimeout(pushTimer.current);
          pushTimer.current = setTimeout(() => {
            api.saveSyncedSettings(auth.server, auth.token, auth.userId, next).catch(() => {});
          }, 800);
        }
        return next;
      });
    },
    [auth, persistLocal]
  );

  const value = useMemo(() => ({ settings, update }), [settings, update]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);
