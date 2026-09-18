/**
 * Contexte d'authentification.
 *
 * Gère plusieurs comptes Jellyfin (multi-utilisateur) : chaque compte, jeton
 * compris, est stocké chiffré dans le trousseau iOS (expo-secure-store). On peut
 * basculer d'un compte à l'autre sans ressaisir le mot de passe, en ajouter ou
 * en retirer. Un jeton expiré (401) déconnecte proprement le compte actif.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as api from '../api/jellyfin';

const AuthContext = createContext(null);
const LEGACY_KEY = 'jellyaccess.auth'; // ancien format mono-compte
const ACCOUNTS_KEY = 'jellyaccess.accounts';
const ACTIVE_KEY = 'jellyaccess.activeUser';

// Les comptes (jeton inclus) vivent dans le trousseau iOS, chiffré.
async function loadAccounts() {
  try {
    const raw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
    if (raw) {
      const accounts = JSON.parse(raw);
      const active = await SecureStore.getItemAsync(ACTIVE_KEY);
      return { accounts, activeId: active };
    }
  } catch (e) {}
  // Migration depuis l'ancien format mono-compte (clair ou trousseau).
  try {
    let legacy = await SecureStore.getItemAsync(LEGACY_KEY);
    if (!legacy) legacy = await AsyncStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const acc = JSON.parse(legacy);
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify([acc]));
      await SecureStore.setItemAsync(ACTIVE_KEY, acc.userId);
      await AsyncStorage.removeItem(LEGACY_KEY).catch(() => {});
      await SecureStore.deleteItemAsync(LEGACY_KEY).catch(() => {});
      return { accounts: [acc], activeId: acc.userId };
    }
  } catch (e) {}
  return { accounts: [], activeId: null };
}

function accountKey(a) {
  return `${a.server}|${a.userId}`;
}

export function AuthProvider({ children }) {
  const [accounts, setAccounts] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [addingAccount, setAddingAccount] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    loadAccounts()
      .then(({ accounts, activeId }) => {
        setAccounts(accounts);
        setActiveId(activeId || accounts[0]?.userId || null);
      })
      .finally(() => setLoading(false));
  }, []);

  const auth = useMemo(
    () => accounts.find((a) => a.userId === activeId) || accounts[0] || null,
    [accounts, activeId]
  );

  const persist = useCallback(async (nextAccounts, nextActive) => {
    setAccounts(nextAccounts);
    setActiveId(nextActive);
    await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(nextAccounts));
    if (nextActive) await SecureStore.setItemAsync(ACTIVE_KEY, nextActive);
  }, []);

  const login = useCallback(
    async (server, username, password) => {
      const result = await api.authenticate(server, username, password);
      const next = { server: server.replace(/\/$/, ''), ...result };
      // Remplace un compte existant identique (même serveur + utilisateur).
      const others = accounts.filter((a) => accountKey(a) !== accountKey(next));
      await persist([...others, next], next.userId);
      setAddingAccount(false);
      setSessionExpired(false);
      return next;
    },
    [accounts, persist]
  );

  const switchAccount = useCallback(
    async (userId) => {
      if (accounts.some((a) => a.userId === userId)) {
        setActiveId(userId);
        await SecureStore.setItemAsync(ACTIVE_KEY, userId);
        setSessionExpired(false);
      }
    },
    [accounts]
  );

  const beginAddAccount = useCallback(() => setAddingAccount(true), []);
  const cancelAddAccount = useCallback(() => setAddingAccount(false), []);

  // Retire un compte précis (par défaut le compte actif).
  const removeAccount = useCallback(
    async (userId = activeId) => {
      const remaining = accounts.filter((a) => a.userId !== userId);
      const nextActive = userId === activeId ? remaining[0]?.userId || null : activeId;
      await persist(remaining, nextActive);
    },
    [accounts, activeId, persist]
  );

  // « Se déconnecter » = retirer le compte actif.
  const logout = useCallback(() => removeAccount(activeId), [removeAccount, activeId]);

  const handleExpiredSession = useCallback(async () => {
    setSessionExpired(true);
    await removeAccount(activeId);
  }, [removeAccount, activeId]);

  const value = useMemo(
    () => ({
      auth,
      accounts,
      loading,
      showLogin: !auth || addingAccount,
      addingAccount,
      sessionExpired,
      login,
      logout,
      switchAccount,
      beginAddAccount,
      cancelAddAccount,
      removeAccount,
      handleExpiredSession,
      setSessionExpired,
    }),
    [
      auth,
      accounts,
      loading,
      addingAccount,
      sessionExpired,
      login,
      logout,
      switchAccount,
      beginAddAccount,
      cancelAddAccount,
      removeAccount,
      handleExpiredSession,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
