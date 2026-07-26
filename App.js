/**
 * JellyAccess — point d'entrée de l'application.
 *
 * Rôle de ce fichier :
 *  - Fournit les contextes globaux (authentification, réglages, téléchargements).
 *  - Définit la navigation : 5 onglets en bas, chacun étant une pile qui mène
 *    vers les écrans Détail et Lecteur.
 *  - Bascule entre l'écran de connexion et l'application selon l'état de session.
 *
 * L'accessibilité VoiceOver est le critère n°1 du projet : chaque onglet a un
 * libellé explicite, et tous les écrans sont pensés pour un lecteur d'écran.
 */
import React, { useEffect } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { SettingsProvider } from './src/context/SettingsContext';
import { DownloadProvider } from './src/context/DownloadContext';

import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import LibraryScreen from './src/screens/LibraryScreen';
import LibraryItemsScreen from './src/screens/LibraryItemsScreen';
import DetailScreen from './src/screens/DetailScreen';
import SearchScreen from './src/screens/SearchScreen';
import DownloadsScreen from './src/screens/DownloadsScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import PlayerScreen from './src/screens/PlayerScreen';
import * as api from './src/api/jellyfin';
import { colors, isLight } from './src/theme';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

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
      <Stack.Screen name="LibraryItems" component={LibraryItemsScreen} />
      <Stack.Screen name="Detail" component={DetailScreen} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ title: 'Lecture' }} />
    </Stack.Navigator>
  );
}

function LibraryStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="LibraryMain" component={LibraryScreen} options={{ title: 'Bibliothèque' }} />
      <Stack.Screen name="LibraryItems" component={LibraryItemsScreen} />
      <Stack.Screen name="Detail" component={DetailScreen} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ title: 'Lecture' }} />
    </Stack.Navigator>
  );
}

function SearchStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="SearchMain" component={SearchScreen} options={{ title: 'Recherche' }} />
      <Stack.Screen name="Detail" component={DetailScreen} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ title: 'Lecture' }} />
    </Stack.Navigator>
  );
}

function DownloadsStack() {
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="DownloadsMain" component={DownloadsScreen} options={{ title: 'Téléchargements' }} />
      <Stack.Screen name="Player" component={PlayerScreen} options={{ title: 'Lecture' }} />
    </Stack.Navigator>
  );
}

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textDim,
      }}
    >
      <Tab.Screen name="Accueil" component={HomeStack} options={{ tabBarAccessibilityLabel: 'Accueil, onglet' }} />
      <Tab.Screen
        name="Bibliothèque"
        component={LibraryStack}
        options={{ tabBarAccessibilityLabel: 'Bibliothèque, onglet' }}
      />
      <Tab.Screen
        name="Recherche"
        component={SearchStack}
        options={{ tabBarAccessibilityLabel: 'Recherche, onglet' }}
      />
      <Tab.Screen
        name="Téléchargements"
        component={DownloadsStack}
        options={{ tabBarAccessibilityLabel: 'Téléchargements, onglet' }}
      />
      <Tab.Screen
        name="Réglages"
        component={SettingsScreen}
        options={{ tabBarAccessibilityLabel: 'Réglages, onglet' }}
      />
    </Tab.Navigator>
  );
}

// Aiguille entre l'écran de connexion et l'application, selon l'état de session.
function Root() {
  const { showLogin, loading, handleExpiredSession } = useAuth();

  // Un 401 sur une requête authentifiée signifie que le jeton n'est plus
  // valable : on déconnecte proprement au lieu d'échouer en silence.
  useEffect(() => {
    api.setUnauthorizedHandler(() => handleExpiredSession());
    return () => api.setUnauthorizedHandler(null);
  }, [handleExpiredSession]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
      </View>
    );
  }
  return showLogin ? <LoginScreen /> : <Tabs />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <SettingsProvider>
          <DownloadProvider>
            <NavigationContainer theme={navTheme}>
              <StatusBar style={isLight ? 'dark' : 'light'} />
              <Root />
            </NavigationContainer>
          </DownloadProvider>
        </SettingsProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg },
});
