import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const SettingsContext = createContext(null);
const KEY = 'jellyaccess.settings';

const DEFAULTS = {
  playbackSpeed: 1.0,
  autoPlayNext: true, // enchaîner l'épisode suivant automatiquement
  preferAudioDescription: true, // choisir une piste « audiodescription » si présente
  sleepTimerMinutes: 0, // 0 = désactivé
  skipForwardSeconds: 30,
  skipBackwardSeconds: 15,
};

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
