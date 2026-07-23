import { registerRootComponent } from 'expo';
import { Appearance } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { THEME_KEY } from './src/constants';

// Thème manuel : on lit le choix AVANT de charger l'app. Comme les styles
// (StyleSheet.create) figent les couleurs à l'import, appliquer le thème ici
// puis importer App ensuite suffit à forcer sombre/clair sans refondre tous les
// écrans. Un changement dans les réglages prend donc effet au prochain
// lancement — ce qui est annoncé à l'utilisateur.

async function boot() {
  try {
    const pref = await AsyncStorage.getItem(THEME_KEY);
    if (pref === 'dark' || pref === 'light') {
      Appearance.setColorScheme(pref);
    } else {
      Appearance.setColorScheme(null); // suivre le système
    }
  } catch (e) {}
  const App = require('./App').default;
  registerRootComponent(App);
}

boot();
