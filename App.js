/**
 * JellyAccess — point d'entrée de l'application.
 *
 * Rôle de ce fichier :
 *  - Fournit les contextes globaux (authentification, réglages, téléchargements).
 *  - Définit la navigation : 6 onglets en bas (Réglages compris), les autres
 *    étant des piles qui mènent vers les écrans Détail et Lecteur.
 *  - Bascule entre l'écran de connexion et l'application selon l'état de session.
 *
 * L'accessibilité TalkBack est le critère n°1 du projet : chaque onglet a un
 * libellé explicite, et tous les écrans sont pensés pour un lecteur d'écran.
 */
import React, { useEffect, useRef } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, Linking, AppState } from 'react-native';
import { NavigationContainer, DefaultTheme, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { SettingsProvider, useSettings } from './src/context/SettingsContext';
import { DownloadProvider } from './src/context/DownloadContext';
import { LiveTVProvider, useLiveTV } from './src/context/LiveTVContext';
import { PromptProvider } from './src/context/PromptContext';
import { ActionMenuProvider } from './src/context/ActionMenuContext';

import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import LibraryScreen from './src/screens/LibraryScreen';
import LibraryItemsScreen from './src/screens/LibraryItemsScreen';
import DetailScreen from './src/screens/DetailScreen';
import UpcomingScreen from './src/screens/UpcomingScreen';
import SearchScreen from './src/screens/SearchScreen';
import DownloadsScreen from './src/screens/DownloadsScreen';
import DownloadFolderScreen from './src/screens/DownloadFolderScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import PlayerScreen from './src/screens/PlayerScreen';
import LiveTVScreen from './src/screens/LiveTVScreen';
import LivePlayerScreen from './src/screens/LivePlayerScreen';
import RecordingsScreen from './src/screens/RecordingsScreen';
import RecordingPlayerScreen from './src/screens/RecordingPlayerScreen';
import * as api from './src/api/jellyfin';
import { flushPendingProgress } from './src/utils/localProgress';
import { onReconnect, notifyBackOnline, onNetworkChange } from './src/utils/connectivity';
import { colors, isLight } from './src/theme';
import { announce } from './src/utils/announce';
import { autoCheckDue, checkForUpdate } from './src/utils/updater';
import NewEpisodesWatcher from './src/components/NewEpisodesWatcher';
import SmartDownloadsWatcher from './src/components/SmartDownloadsWatcher';
import QuickActionsManager from './src/components/QuickActionsManager';

const Tab = createBottomTabNavigator();

// Icônes des onglets (pleines quand l'onglet est actif). Purement visuelles :
// TalkBack lit le nom de l'onglet, pas l'icône.
const TAB_ICONS = {
  Accueil: 'home',
  Bibliothèque: 'library',
  Recherche: 'search',
  Téléchargements: 'download',
  'TV en direct': 'tv',
  Réglages: 'settings',
};

function TabIcon({ routeName, focused, color, size }) {
  const base = TAB_ICONS[routeName] || 'ellipse';
  return (
    <Ionicons
      name={focused ? base : `${base}-outline`}
      size={size}
      color={color}
      accessible={false}
      importantForAccessibility="no"
    />
  );
}
const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

// Reçoit un fichier .m3u ouvert avec JellyAccess depuis une autre app (gestionnaire
// de fichiers…) et l'importe. Android transmet le plus souvent une adresse
// content:// (fournisseur de contenu), parfois file:// ; les deux se lisent.
function FileOpenHandler() {
  const { importFromUri } = useLiveTV();
  useEffect(() => {
    async function handle(url) {
      if (!url || !/^(file|content):\/\//.test(url)) return;
      try {
        // Nom : fin de l'adresse décodée, après le dernier « / » ou « : »
        // (un document content:// ressemble à « primary:Download/liste.m3u »).
        let name = 'Playlist';
        try {
          name = decodeURIComponent(url).split(/[/:]/).filter(Boolean).pop() || name;
        } catch {
          name = url.split('/').pop() || name;
        }
        const n = await importFromUri(url, name);
        announce(`${n} chaînes importées`);
        if (navigationRef.isReady()) navigationRef.navigate('TV en direct');
      } catch (e) {
        announce(
          `Import impossible : ${e?.message || 'fichier illisible'}`
        );
      }
    }
    Linking.getInitialURL()
      .then(handle)
      .catch((e) => console.warn('[App] adresse de lancement illisible', e?.message));
    const sub = Linking.addEventListener('url', (e) => handle(e.url));
    return () => sub.remove();
    // importFromUri est stable (useCallback sans dépendance variable) : l'effet
    // ne s'exécute qu'une fois, le fichier initial n'est pas réimporté.
  }, [importFromUri]);
  return null;
}

// Thème de navigation aligné sur notre palette (voir src/theme.js).
const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.surface,
    text: colors.text,
    border: colors.border,
    notification: colors.accent,
  },
};

const screenOptions = {
  headerStyle: { backgroundColor: colors.surface },
  headerTintColor: colors.text,
  contentStyle: { backgroundColor: colors.bg },
  // Sans ça, iOS affiche « Back » (en anglais) sur le bouton de retour.
  headerBackTitle: 'Retour',
  headerBackButtonDisplayMode: 'generic',
};

// Chaque onglet est une pile de navigation, pour pouvoir aller vers Détail /
// Lecteur tout en gardant le bouton de retour.
function HomeStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="HomeMain" component={HomeScreen} options={{ title: 'Accueil' }} />
      <Stack.Screen name="Upcoming" component={UpcomingScreen} options={{ title: 'Prochains épisodes' }} />
      <Stack.Screen name="LibraryItems" component={LibraryItemsScreen} />
      <Stack.Screen name="Detail" component={DetailScreen} />
      {/* Fiche hors ligne d'une série : ses épisodes téléchargés. */}
      <Stack.Screen name="DownloadFolder" component={DownloadFolderScreen} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ headerShown: false }} />
    </Stack.Navigator>
  );
}

function LibraryStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="LibraryMain" component={LibraryScreen} options={{ title: 'Bibliothèque' }} />
      <Stack.Screen name="LibraryItems" component={LibraryItemsScreen} />
      <Stack.Screen name="Detail" component={DetailScreen} />
      {/* Fiche hors ligne d'une série : ses épisodes téléchargés. */}
      <Stack.Screen name="DownloadFolder" component={DownloadFolderScreen} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ headerShown: false }} />
    </Stack.Navigator>
  );
}

function SearchStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="SearchMain" component={SearchScreen} options={{ title: 'Recherche' }} />
      <Stack.Screen name="Detail" component={DetailScreen} />
      {/* Fiche hors ligne d'une série : ses épisodes téléchargés. */}
      <Stack.Screen name="DownloadFolder" component={DownloadFolderScreen} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ headerShown: false }} />
    </Stack.Navigator>
  );
}

function DownloadsStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="DownloadsMain" component={DownloadsScreen} options={{ title: 'Téléchargements' }} />
      <Stack.Screen name="DownloadFolder" component={DownloadFolderScreen} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ headerShown: false }} />
    </Stack.Navigator>
  );
}

function LiveTVStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="LiveTVMain" component={LiveTVScreen} options={{ title: 'TV en direct' }} />
      <Stack.Screen name="LivePlayer" component={LivePlayerScreen} options={{ title: 'Direct' }} />
      <Stack.Screen name="Recordings" component={RecordingsScreen} options={{ title: 'Enregistrements' }} />
      <Stack.Screen name="RecordingPlayer" component={RecordingPlayerScreen} options={{ title: 'Lecture' }} />
    </Stack.Navigator>
  );
}

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textDim,
        tabBarIcon: ({ focused, color, size }) => (
          <TabIcon routeName={route.name} focused={focused} color={color} size={size} />
        ),
      })}
    >
      {/* Libellés sans « , onglet » : sur Android, le rôle natif `tab` des
          onglets le fait déjà dire à TalkBack. */}
      <Tab.Screen name="Accueil" component={HomeStack} options={{ tabBarAccessibilityLabel: 'Accueil' }} />
      <Tab.Screen
        name="Bibliothèque"
        component={LibraryStack}
        options={{ tabBarAccessibilityLabel: 'Bibliothèque' }}
      />
      <Tab.Screen
        name="Recherche"
        component={SearchStack}
        options={{ tabBarAccessibilityLabel: 'Recherche' }}
      />
      <Tab.Screen
        name="Téléchargements"
        component={DownloadsStack}
        options={{ tabBarAccessibilityLabel: 'Téléchargements' }}
      />
      <Tab.Screen
        name="TV en direct"
        component={LiveTVStack}
        options={{ tabBarAccessibilityLabel: 'TV en direct' }}
      />
      <Tab.Screen
        name="Réglages"
        component={SettingsScreen}
        options={{ tabBarAccessibilityLabel: 'Réglages' }}
      />
    </Tab.Navigator>
  );
}

// Aiguille entre l'écran de connexion et l'application, selon l'état de session.
function Root() {
  const { auth, showLogin, loading, handleExpiredSession } = useAuth();
  const { settings } = useSettings();
  const autoUpdateRef = useRef(settings.autoCheckUpdates);
  autoUpdateRef.current = settings.autoCheckUpdates;

  // Nouvelle version de l'app : cherchée peu après le lancement (réglages
  // chargés), une fois par jour au plus (dépôt public : sans jeton).
  // Annoncée ; l'installation se fait depuis Réglages.
  useEffect(() => {
    const t = setTimeout(async () => {
      if (!autoUpdateRef.current) return;
      try {
        if (!(await autoCheckDue())) return;
        const r = await checkForUpdate();
        if (r.available) {
          announce('Nouvelle version de JellyAccess disponible : Réglages, section Mise à jour');
        }
      } catch (e) {
        console.warn('[mise à jour] vérification au lancement impossible', e?.message);
      }
    }, 8000);
    return () => clearTimeout(t);
  }, []);

  // Un 401 sur une requête authentifiée : AuthContext vérifie le jeton, puis
  // marque le compte « expiré » si besoin (écran de connexion pré-rempli).
  useEffect(() => {
    api.setUnauthorizedHandler((token) => handleExpiredSession(token));
    return () => api.setUnauthorizedHandler(null);
  }, [handleExpiredSession]);

  // Changement de compte pendant que les onglets sont affichés : chaque pile
  // repart de son écran racine (aucune fiche, liste ou recherche de l'ancien
  // compte ne reste ouverte, ni n'agit avec le nouveau jeton). Les écrans sont
  // remontés avec les données du nouveau compte ; on reste sur l'onglet en
  // cours (Réglages, en général, où le changement vient d'être annoncé).
  const accountKey = auth ? `${auth.server}|${auth.userId}` : null;
  const prevAccountRef = useRef(accountKey);
  useEffect(() => {
    const prev = prevAccountRef.current;
    prevAccountRef.current = accountKey;
    if (!prev || !accountKey || prev === accountKey || showLogin) return;
    if (!navigationRef.isReady()) return;
    const state = navigationRef.getRootState();
    if (!state?.routeNames?.length) return;
    navigationRef.reset({
      index: state.index ?? 0,
      routes: state.routeNames.map((name) => ({ name })),
    });
  }, [accountKey, showLogin]);

  // Adresse du serveur (principale ou secours) : choisie au lancement, au
  // retour dans l'app et à chaque changement de réseau (Wi-Fi ↔ mobile).
  // Sans adresse de secours, probeServer ne fait rien.
  useEffect(() => {
    if (!auth) return undefined;
    const probe = () => {
      api.probeServer(auth.server).catch(() => {});
    };
    probe();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') probe();
    });
    const offChange = onNetworkChange(probe);
    return () => {
      sub.remove();
      offChange();
    };
  }, [auth]);

  // Positions de lecture prises hors ligne : renvoyées au serveur au démarrage
  // et à chaque retour de l'app au premier plan (si le serveur répond).
  // Et, comme dans Lissen, dès que le RÉSEAU REVIENT, sans attendre une
  // relance de l'app : la position part, et c'est annoncé s'il y en avait.
  useEffect(() => {
    if (!auth) return;
    flushPendingProgress(auth);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') flushPendingProgress(auth);
    });
    const offReconnect = onReconnect(() => {
      flushPendingProgress(auth)
        .then(({ sent }) => {
          if (sent > 0) {
            announce(
              `Connexion rétablie, ${sent} position${sent > 1 ? 's' : ''} de lecture envoyée${
                sent > 1 ? 's' : ''
              } au serveur`
            );
          }
        })
        .catch((e) => console.warn('[App] envoi des positions impossible', e?.message))
        // Ensuite seulement, les écrans affichés relisent le serveur.
        .finally(notifyBackOnline);
    });
    return () => {
      sub.remove();
      offReconnect();
    };
  }, [auth]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
        {/* Sans ce texte, TalkBack ne trouve rien à lire au démarrage. */}
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          Démarrage de JellyAccess…
        </Text>
      </View>
    );
  }
  if (showLogin) return <LoginScreen />;
  return (
    <>
      {/* Nouveaux épisodes : annonce, téléchargement auto, tâche de fond. */}
      <NewEpisodesWatcher />
      {/* Téléchargements intelligents et raccourcis de l'icône. */}
      <SmartDownloadsWatcher />
      <QuickActionsManager navigationRef={navigationRef} />
      <Tabs />
    </>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <SettingsProvider>
          <DownloadProvider>
            <LiveTVProvider>
              <NavigationContainer theme={navTheme} ref={navigationRef}>
                <StatusBar style={isLight ? 'dark' : 'light'} />
                <FileOpenHandler />
                <PromptProvider>
                  <ActionMenuProvider>
                    <Root />
                  </ActionMenuProvider>
                </PromptProvider>
              </NavigationContainer>
            </LiveTVProvider>
          </DownloadProvider>
        </SettingsProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
  loadingText: { color: colors.textDim, marginTop: 12, fontSize: 15 },
});
