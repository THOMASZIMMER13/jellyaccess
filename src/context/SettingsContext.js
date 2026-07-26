/**
 * Contexte des réglages (vitesse, audiodescription auto, sauts, débit…).
 *
 * Chargés d'abord en local (AsyncStorage) pour un démarrage rapide et hors
 * ligne, puis synchronisés avec le serveur Jellyfin (DisplayPreferences) afin de
 * suivre l'utilisateur sur tous ses appareils. La synchronisation est optionnelle.
 */
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as api from '../api/jellyfin';
import { useAuth } from './AuthContext';

const SettingsContext = createContext(null);
const KEY = 'jellyaccess.settings';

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
  recorderUrl: 'http://192.168.1.120:8097', // service d'enregistrement du NAS (local)
  recorderUrlRemote: '', // adresse distante du service (proxy inversé), optionnelle
  recorderToken: '', // jeton du service (copié depuis le NAS)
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

  // Étape 1 : chargement local immédiat, rapide et hors ligne.
  useEffect(() => {
    AsyncStorage.getItem(KEY).then((raw) => {
      if (raw) setSettings((prev) => ({ ...prev, ...JSON.parse(raw) }));
      loadedRef.current = true;
    });
  }, []);

  // Étape 2 : quand un compte est actif, on récupère les réglages du serveur.
  // S'ils existent, ils font foi — c'est le principe même de la synchronisation.
  useEffect(() => {
    if (!auth) return;
    let alive = true;
    api
      .getSyncedSettings(auth.server, auth.token, auth.userId)
      .then((remote) => {
        if (alive && remote && settings.syncSettings !== false) {
          setSettings((prev) => ({ ...prev, ...remote }));
          AsyncStorage.setItem(KEY, JSON.stringify({ ...settings, ...remote }));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [auth?.userId]);

  function update(patch) {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      AsyncStorage.setItem(KEY, JSON.stringify(next));
      // Pousse vers le serveur, avec un léger délai pour regrouper les changements.
      if (auth && next.syncSettings !== false) {
        clearTimeout(pushTimer.current);
        pushTimer.current = setTimeout(() => {
          api.saveSyncedSettings(auth.server, auth.token, auth.userId, next).catch(() => {});
        }, 800);
      }
      return next;
    });
  }

  return (
    <SettingsContext.Provider value={{ settings, update }}>{children}</SettingsContext.Provider>
  );
}

export const useSettings = () => useContext(SettingsContext);
