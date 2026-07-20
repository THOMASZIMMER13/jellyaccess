# Expo — version du projet : SDK 54

Le projet est verrouillé en **Expo SDK 54** (seule version supportée par l'Expo Go public,
et base de nos builds GitHub Actions). Consulter la doc versionnée
https://docs.expo.dev/versions/v54.0.0/ avant d'écrire du code.

Points spécifiques SDK 54 :
- `expo-file-system` v19 : `File.downloadFileAsync` n'a pas de `onProgress` →
  utiliser `expo-file-system/legacy` + `createDownloadResumable`.
- `expo-video` v3 : `useVideoPlayer`, `useEvent` (from 'expo'), `staysActiveInBackground`,
  `showNowPlayingNotification`, `availableAudioTracks` disponibles.

# Accessibilité (critère n°1 du projet)

- Chaque `Pressable`/touchable : `accessible={true}` + `accessibilityLabel` + `accessibilityRole`.
- `accessible={false}` sur les `Text`/emoji internes aux boutons.
- Chaque bouton doit avoir un TEXTE VISIBLE (pas d'icône seule) — l'utilisateur
  peut activer la Reconnaissance d'écran VoiceOver qui lit les pixels.
- Annonces dynamiques via `AccessibilityInfo.announceForAccessibility`, en français.
