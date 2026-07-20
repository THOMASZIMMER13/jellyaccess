import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as api from '../api/jellyfin';

const AuthContext = createContext(null);
const KEY = 'jellyaccess.auth';

export function AuthProvider({ children }) {
  const [auth, setAuth] = useState(null); // { server, token, userId, userName }
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        if (raw) setAuth(JSON.parse(raw));
      })
      .finally(() => setLoading(false));
  }, []);

  async function login(server, username, password) {
    const result = await api.authenticate(server, username, password);
    const next = { server: server.replace(/\/$/, ''), ...result };
    setAuth(next);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  }

  async function logout() {
    setAuth(null);
    await AsyncStorage.removeItem(KEY);
  }

  return (
    <AuthContext.Provider value={{ auth, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
