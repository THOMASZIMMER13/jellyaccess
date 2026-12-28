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

Appliqués à chaque `npm install` / `npm ci` (script `postinstall`). Sur la branche
`android`, il y en a trois :

- `expo-video+3.0.16.patch` — **Android et iOS**.
  - Android (dans `android/src/main/`) : `VideoModule.kt`, `ExpoVideoPlaybackService.kt`,
    `VideoMediaSessionCallback.kt`, `PlayerEvent.kt`, `VideoPlayer.kt`,
    `VideoEventPayloads.kt` et trois icônes `res/drawable/ja_*.xml`.
    - Notification et écran verrouillé : libellés en français, sauts de 10 secondes,
      Revenir au début, Passer l'intro, Épisode suivant.
    - Décodeur FFmpeg activé (Dolby, DTS, TrueHD), avec `plugins/withFfmpegAudioDecoder.js`.
    - Téléphone gardé éveillé pendant la lecture et entre deux épisodes.
    - Numéros fixes pour les actions du rotor (`src/utils/rotorActions.js`).
  - iOS : `ios/NowPlayingManager.swift`. Lecture/pause par le geste VoiceOver « double tap
    à deux doigts » sur l'écran verrouillé, et par les écouteurs.
  - Sans lui, sur Android : les trois boutons ajoutés disparaissent et ceux des sauts
    reprennent leurs noms anglais, inversés ; le son Dolby/DTS/TrueHD peut manquer si le
    téléphone n'a pas de décodeur ; l'enchaînement écran verrouillé n'est plus fiable ;
    les actions du rotor peuvent échouer (« Action incompatible »).
    Sur iOS : le geste reste sans effet.
  - La partie Kotlin n'a d'effet que si `expo-video` est compilé depuis ses sources :
    garder `expo.autolinking.android.buildFromSource` dans `package.json`.
- `react-native+0.81.5.patch` — **iOS seulement** (aucun effet sur l'app Android).
  - Fichier : `Libraries/NativeComponent/BaseViewConfig.ios.js`. Transmet
    `onAccessibilityMagicTap` au code natif.
  - Sans lui : le geste VoiceOver « double tap à deux doigts » est ignoré dans l'app.
- `whatwg-fetch+3.6.20.patch` — **JavaScript commun** : agit sur toute plateforme où il est
  appliqué. Présent sur la branche `android` seulement.
  - Fichiers : `fetch.js` et `dist/fetch.umd.js`. C'est le `fetch` de React Native.
  - Les réponses arrivent sans minuterie JavaScript (React Native met les minuteries en
    pause écran verrouillé), et l'option `timeoutMs` fixe un délai compté par le système.
  - Sans lui : écran verrouillé, les réponses du serveur restent en attente et
    l'enchaînement des épisodes n'est plus fiable ; le délai natif `timeoutMs` est ignoré.

**Le contenu de `patches/` diffère entre les branches `android` et `ios`**, même quand le nom
du fichier est identique : sur `ios`, `expo-video+3.0.16.patch` ne contient que
`NowPlayingManager.swift`, et `whatwg-fetch` est absent (vérifié en décembre 2026). Ne pas
copier un correctif d'une branche à l'autre sans comparer, par exemple :
`git show origin/ios:patches/expo-video+3.0.16.patch`.

Le nom de chaque patch contient la version exacte du paquet. À chaque montée de version
d'`expo-video`, de `react-native` ou de `whatwg-fetch` : vérifier si le correctif est
toujours nécessaire, puis régénérer le patch (`npx patch-package <paquet>`) ou le supprimer. Un patch qui ne
s'applique plus fait échouer `npm ci`, donc le build GitHub Actions — branche `android`
comprise.

# Accessibilité (critère n°1 du projet)

- Chaque `Pressable`/touchable : `accessible={true}` + `accessibilityLabel` + `accessibilityRole`.
- `accessible={false}` sur les `Text`/emoji internes aux boutons.
- Chaque bouton doit avoir un TEXTE VISIBLE (pas d'icône seule) — l'utilisateur
  peut activer la Reconnaissance d'écran VoiceOver qui lit les pixels.
- Annonces dynamiques via `AccessibilityInfo.announceForAccessibility`, en français.
