# Expo — version du projet : SDK 54

Le projet est verrouillé en **Expo SDK 54** (seule version supportée par l'Expo Go public,
et base de nos builds GitHub Actions). Consulter la doc versionnée
https://docs.expo.dev/versions/v54.0.0/ avant d'écrire du code.

Points spécifiques SDK 54 :
- `expo-file-system` v19 : `File.downloadFileAsync` n'a pas de `onProgress` →
  utiliser `expo-file-system/legacy` + `createDownloadResumable`.
- `expo-video` v3 : `useVideoPlayer`, `useEvent` (from 'expo'), `staysActiveInBackground`,
  `showNowPlayingNotification`, `availableAudioTracks` disponibles.

# Version de l'app

- La version vient d'**`app.json`** (`expo.version`).
  `src/api/jellyfin.js` la lit directement (version déclarée au serveur Jellyfin) : ne pas
  la recopier ailleurs. `package.json` garde la même valeur, à changer en même temps.
- Le numéro de build Android (`android.versionCode`) est fixé par **`app.config.js`** :
  numéro d'exécution GitHub Actions (`GITHUB_RUN_NUMBER`) en CI, valeur d'`app.json`
  (1) en local. Ne pas le figer à la main dans `app.json`.

# Patchs `patch-package` (dossier `patches/`)

Appliqués à chaque `npm install` / `npm ci` (script `postinstall`), sur les DEUX branches :
- `expo-video+3.0.16.patch` : ne modifie que `ios/NowPlayingManager.swift`.
- `react-native+0.81.5.patch` : ne modifie que `Libraries/NativeComponent/BaseViewConfig.ios.js`.

Les deux ne concernent **que iOS** (branche `main`) : aucun effet sur l'app Android.
Le nom de chaque patch contient la version exacte du paquet. À chaque montée de version
d'`expo-video` ou de `react-native` : vérifier si le correctif est toujours nécessaire,
puis régénérer le patch (`npx patch-package <paquet>`) ou le supprimer. Un patch qui ne
s'applique plus fait échouer `npm ci`, donc le build GitHub Actions — branche `android`
comprise.

# Accessibilité (critère n°1 du projet)

- Chaque `Pressable`/touchable : `accessible={true}` + `accessibilityLabel` + `accessibilityRole`.
- `accessible={false}` sur les `Text`/emoji internes aux boutons.
- Chaque bouton doit avoir un TEXTE VISIBLE (pas d'icône seule) — l'utilisateur
  peut activer la Reconnaissance d'écran VoiceOver qui lit les pixels.
- Annonces dynamiques via `AccessibilityInfo.announceForAccessibility`, en français.
