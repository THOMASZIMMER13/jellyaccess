/**
 * Contexte d'authentification.
 *
 * Gère plusieurs comptes Jellyfin (multi-utilisateur) : chaque compte, jeton
 * compris, est stocké chiffré par expo-secure-store (Keystore Android). On peut
 * basculer d'un compte à l'autre sans ressaisir le mot de passe, en ajouter ou
 * en retirer.
 *
 * Session expirée : un 401 n'efface JAMAIS le compte et ne fait JAMAIS basculer
 * l'app sur un autre compte en silence. Le jeton est d'abord vérifié
 * (`/Users/Me`) ; si le serveur le refuse vraiment, le compte est seulement
 * marqué « expiré » (serveur et identifiant conservés, jeton révoqué effacé) et
 * l'écran de connexion s'ouvre pré-rempli. C'est l'utilisateur qui choisit
 * ensuite : se reconnecter ou passer sur un autre compte.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as api from '../api/jellyfin';
import { initDeviceId } from '../utils/deviceId';

const AuthContext = createContext(null);
const LEGACY_KEY = 'jellyaccess.auth'; // ancien format mono-compte
const ACCOUNTS_KEY = 'jellyaccess.accounts';
const ACTIVE_KEY = 'jellyaccess.activeUser';

// Lit les comptes enregistrés. `storageError` signale un stockage chiffré (SecureStore) illisible
// (l'utilisateur doit alors se reconnecter, et on le lui dit).
async function loadAccounts() {
  const loaded = await readAccounts();
  await initDeviceId(loaded.accounts); // avant toute requête au serveur
  return loaded;
}

async function readAccounts() {
  let storageError = false;
  try {
    const raw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
    if (raw) {
      const accounts = JSON.parse(raw);
      const active = await SecureStore.getItemAsync(ACTIVE_KEY);
      return { accounts, activeId: active, storageError };
    }
  } catch (e) {
    console.warn('[auth] lecture des comptes impossible', e?.message);
    storageError = true;
  }
  // Migration depuis l'ancien format mono-compte (clair ou stockage chiffré).
  try {
    let legacy = await SecureStore.getItemAsync(LEGACY_KEY);
    if (!legacy) legacy = await AsyncStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const acc = JSON.parse(legacy);
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify([acc]));
      await SecureStore.setItemAsync(ACTIVE_KEY, acc.userId);
      await AsyncStorage.removeItem(LEGACY_KEY).catch(() => {});
      await SecureStore.deleteItemAsync(LEGACY_KEY).catch(() => {});
      return { accounts: [acc], activeId: acc.userId, storageError: false };
    }
  } catch (e) {
    console.warn('[auth] migration de l\'ancien compte impossible', e?.message);
    storageError = true;
  }
  return { accounts: [], activeId: null, storageError };
}

function accountKey(a) {
  return `${a.server}|${a.userId}`;
}

/**
 * Compte actif utilisable, lu directement dans le stockage chiffré, HORS de
 * l'écran (tâche de fond : l'app peut être fermée). null s'il n'y en a pas ou
 * si sa session a expiré. Les adresses du serveur (secours) sont renseignées.
 */
export async function readActiveAccount() {
  const { accounts, activeId } = await loadAccounts();
  const a = accounts.find((x) => x.userId === activeId) || accounts[0] || null;
  if (!a || a.expired || !a.token) return null;
  api.setServerAddresses(a.server, a.altServer, a.serverId);
  await api.probeServer(a.server).catch(() => {});
  return a;
}

export function AuthProvider({ children }) {
  const [accounts, setAccounts] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [addingAccount, setAddingAccount] = useState(false);
  const [storageError, setStorageError] = useState(false);

  // Valeurs à jour pour les callbacks asynchrones (vérification de session).
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  // Verrou : une seule vérification de session à la fois (401 en rafale).
  const checkingRef = useRef(false);

  useEffect(() => {
    loadAccounts()
      .then(({ accounts, activeId, storageError }) => {
        setAccounts(accounts);
        setActiveId(activeId || accounts[0]?.userId || null);
        setStorageError(storageError);
      })
      .finally(() => setLoading(false));
  }, []);

  // Compte sélectionné, et session utilisable seulement s'il n'est pas expiré.
  const activeAccount = useMemo(
    () => accounts.find((a) => a.userId === activeId) || null,
    [accounts, activeId]
  );
  const auth = activeAccount && !activeAccount.expired && activeAccount.token ? activeAccount : null;

  // Adresses de chaque compte (principale + secours) connues de l'API AVANT
  // le premier rendu des écrans (useMemo : pendant le rendu, pas après).
  useMemo(() => {
    for (const a of accounts) api.setServerAddresses(a.server, a.altServer, a.serverId);
  }, [accounts]);
  const expiredAccount = activeAccount && (activeAccount.expired || !activeAccount.token) ? activeAccount : null;
  const authRef = useRef(auth);
  authRef.current = auth;

  const persist = useCallback(async (nextAccounts, nextActive) => {
    setAccounts(nextAccounts);
    setActiveId(nextActive);
    await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(nextAccounts));
    if (nextActive) await SecureStore.setItemAsync(ACTIVE_KEY, nextActive);
  }, []);

  // `result` : { token, userId, userName } donné par le serveur.
  const openSession = useCallback(
    async (server, result, { altServer, serverId } = {}) => {
      // Nouveau compte, ou reconnexion d'un compte expiré (la marque disparaît).
      const next = { server: server.replace(/\/$/, ''), ...result };
      // Adresse de secours : la nouvelle, sinon celle déjà connue du compte.
      const previous = accountsRef.current.find((a) => accountKey(a) === accountKey(next));
      const alt = altServer || previous?.altServer;
      if (alt) {
        next.altServer = alt;
        next.serverId = serverId || previous?.serverId || null;
      }
      const others = accountsRef.current.filter((a) => accountKey(a) !== accountKey(next));
      await persist([...others, next], next.userId);
      setAddingAccount(false);
      setStorageError(false);
      return next;
    },
    [persist]
  );

  const login = useCallback(
    async (server, username, password, opts) =>
      openSession(server, await api.authenticate(server, username, password), opts),
    [openSession]
  );

  // Connexion par code (Quick Connect), une fois le code validé ailleurs.
  const loginWithCode = useCallback(
    async (server, secret, opts) =>
      openSession(server, await api.authenticateWithCode(server, secret), opts),
    [openSession]
  );

  const switchAccount = useCallback(
    async (userId) => {
      if (accounts.some((a) => a.userId === userId)) {
        setActiveId(userId);
        setAddingAccount(false);
        await SecureStore.setItemAsync(ACTIVE_KEY, userId);
      }
    },
    [accounts]
  );

  const beginAddAccount = useCallback(() => setAddingAccount(true), []);
  const cancelAddAccount = useCallback(() => setAddingAccount(false), []);

  // Retire un compte précis (par défaut le compte actif). Action EXPLICITE de
  // l'utilisateur uniquement (Réglages) — jamais déclenchée par un 401.
  const removeAccount = useCallback(
    async (userId = activeId) => {
      const remaining = accounts.filter((a) => a.userId !== userId);
      const nextActive = userId === activeId ? remaining[0]?.userId || null : activeId;
      await persist(remaining, nextActive);
    },
    [accounts, activeId, persist]
  );

  // Adresses de secours de plusieurs comptes, en UNE écriture (import d'une
  // sauvegarde) : [{ userId, altServer, serverId }].
  const setAltServers = useCallback(
    async (entries) => {
      const next = accountsRef.current.map((a) => {
        const e = entries.find((x) => x.userId === a.userId);
        if (!e) return a;
        const rest = { ...a };
        delete rest.altServer;
        delete rest.serverId;
        return e.altServer
          ? { ...rest, altServer: e.altServer, serverId: e.serverId || a.serverId || null }
          : rest;
      });
      await persist(next, activeIdRef.current);
    },
    [persist]
  );

  // Adresse de secours d'un compte (vide = retirée). `serverId` : identifiant
  // du serveur vérifié (checkSameServer).
  const setAltServer = useCallback(
    (userId, altServer, serverId) => setAltServers([{ userId, altServer, serverId }]),
    [setAltServers]
  );

  // « Se déconnecter » = retirer le compte actif.
  const logout = useCallback(() => removeAccount(activeId), [removeAccount, activeId]);

  // Appelé par l'API sur un 401. `token` = jeton de la requête refusée.
  const handleExpiredSession = useCallback(
    async (token) => {
      const cur = authRef.current;
      if (!cur || checkingRef.current) return;
      // Requête partie avec un autre jeton (ancien compte) : sans objet.
      if (token && token !== cur.token) return;
      checkingRef.current = true;
      try {
        const verdict = await api.verifySession(cur.server, cur.token);
        // 401 ponctuel, ou serveur injoignable : dans le doute, on ne fait rien.
        if (verdict !== 'expired') return;
        const next = accountsRef.current.map((a) =>
          accountKey(a) === accountKey(cur) ? { ...a, token: null, expired: true } : a
        );
        // Le compte reste sélectionné (pas de bascule) : l'écran de connexion
        // s'ouvre, pré-rempli avec son serveur et son identifiant.
        await persist(next, activeIdRef.current);
      } catch (e) {
        console.warn('[auth] traitement de la session expirée impossible', e?.message);
      } finally {
        checkingRef.current = false;
      }
    },
    [persist]
  );

  const value = useMemo(
    () => ({
      auth,
      accounts,
      loading,
      showLogin: !auth || addingAccount,
      addingAccount,
      sessionExpired: !!expiredAccount,
      expiredAccount,
      storageError,
      login,
      loginWithCode,
      logout,
      switchAccount,
      beginAddAccount,
      cancelAddAccount,
      removeAccount,
      setAltServer,
      setAltServers,
      handleExpiredSession,
    }),
    [
      auth,
      accounts,
      loading,
      addingAccount,
      expiredAccount,
      storageError,
      login,
      loginWithCode,
      logout,
      switchAccount,
      beginAddAccount,
      cancelAddAccount,
      removeAccount,
      setAltServer,
      setAltServers,
      handleExpiredSession,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
