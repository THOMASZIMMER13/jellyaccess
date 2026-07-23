import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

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
};

// Plafonds de débit proposés, en bits par seconde.
export const BITRATE_OPTIONS = [
  { value: 0, label: 'Origine', a11y: "Qualité d'origine, lecture directe" },
  { value: 8000000, label: '8 Mb/s', a11y: '8 mégabits par seconde, haute qualité' },
  { value: 4000000, label: '4 Mb/s', a11y: '4 mégabits par seconde, qualité moyenne' },
  { value: 2000000, label: '2 Mb/s', a11y: '2 mégabits par seconde, économie de données' },
];

export function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(DEFAULTS);

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((raw) => {
      if (raw) setSettings({ ...DEFAULTS, ...JSON.parse(raw) });
    });
  }, []);

  function update(patch) {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      AsyncStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }

  return (
    <SettingsContext.Provider value={{ settings, update }}>
      {children}
    </SettingsContext.Provider>
  );
}

export const useSettings = () => useContext(SettingsContext);
