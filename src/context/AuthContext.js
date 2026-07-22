import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as api from '../api/jellyfin';

const AuthContext = createContext(null);
const KEY = 'jellyaccess.auth';

// Le jeton d'accès est un secret : il vit dans le trousseau iOS (chiffré par le
// système), pas dans AsyncStorage qui est un simple fichier lisible.
async function readStored() {
  try {
    const secure = await SecureStore.getItemAsync(KEY);
    if (secure) return JSON.parse(secure);
  } catch (e) {}
  // Migration : ancienne session stockée en clair → on la déplace puis on efface.
  try {
    const legacy = await AsyncStorage.getItem(KEY);
    if (legacy) {
      await SecureStore.setItemAsync(KEY, legacy);
      await AsyncStorage.removeItem(KEY);
      return JSON.parse(legacy);
    }
  } catch (e) {}
  return null;
}

export function AuthProvider({ children }) {
  const [auth, setAuth] = useState(null); // { server, token, userId, userName }
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    readStored()
      .then((stored) => stored && setAuth(stored))
      .finally(() => setLoading(false));
  }, []);

  async function login(server, username, password) {
    const result = await api.authenticate(server, username, password);
    const next = { server: server.replace(/\/$/, ''), ...result };
    setAuth(next);
    setSessionExpired(false);
    await SecureStore.setItemAsync(KEY, JSON.stringify(next));
    return next;
  }

  async function logout() {
    setAuth(null);
    try {
      await SecureStore.deleteItemAsync(KEY);
    } catch (e) {}
    await AsyncStorage.removeItem(KEY).catch(() => {});
  }

  // Appelé quand le serveur répond 401 : le jeton n'est plus valable.
  async function handleExpiredSession() {
    setSessionExpired(true);
    await logout();
  }

  return (
    <AuthContext.Provider
      value={{ auth, loading, login, logout, sessionExpired, handleExpiredSession, setSessionExpired }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
