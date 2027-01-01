# JellyAccess

**Client Android pour serveur [Jellyfin](https://jellyfin.org/), conçu d'abord pour l'accessibilité avec un lecteur d'écran (TalkBack et compatibles).**

JellyAccess permet de parcourir sa bibliothèque Jellyfin (films, séries), de lire
les vidéos, de les télécharger pour les regarder hors ligne, de regarder la
**TV en direct (IPTV)** et d'**enregistrer** des émissions sur un NAS, le tout au
lecteur d'écran. L'audiodescription est repérée et choisie automatiquement quand
elle existe.

> Branche **`android`** (cette page). Le portage iOS (VoiceOver) vit dans la
> branche **`ios`** ; les deux branches évoluent séparément.

Projet personnel, non affilié à Jellyfin.

---

## Installation

Android 9 ou plus récent.

1. Télécharger le fichier `app-release.apk` de la
   [dernière release](https://github.com/THOMASZIMMER13/jellyaccess/releases).
2. L'ouvrir sur le téléphone et autoriser l'installation d'applications depuis
   cette source quand Android le demande.
3. Ouvrir JellyAccess, saisir l'adresse du serveur Jellyfin, l'identifiant et le
   mot de passe.

**Mises à jour** : *Réglages → Mise à jour → Rechercher une mise à jour*, puis
*Télécharger et installer* (la progression est annoncée). L'app peut aussi
vérifier toute seule au lancement, une fois par jour au plus. Android affiche
toujours sa fenêtre de confirmation : il reste à toucher **Installer**. Les
téléchargements et réglages sont conservés. Avant d'ouvrir cette fenêtre, l'app
vérifie la taille, le paquet et la signature du fichier reçu.

> L'APK est signé avec la clé privée de JellyAccess. Empreinte SHA-256 :
> `0c66f241989af1c936214db698ec874d883020ad430ab1c1b206e67346166453`
> ([`signing/empreinte-sha256.txt`](signing/empreinte-sha256.txt)). Il s'installe
> par-dessus les anciens builds (jusqu'au 72, signés avec une clé de debug
> publique) en gardant les données ; ensuite, Android refuse tout APK signé avec
> l'ancienne clé.

---

## Fonctionnalités

**Navigation et lecture**
- 6 onglets : Accueil, Bibliothèque, Recherche, Téléchargements, TV en direct,
  Réglages.
- Accueil : Reprendre la lecture, À suivre (une série peut en être retirée),
  derniers ajouts, favoris, collections, playlists ; s'affiche aussitôt depuis
  une copie locale, puis se met à jour.
- Fiche série en accordéon (une saison dépliée à la fois), noms de saison en
  français.
- Lecteur : pistes audio et sous-titres (langues préférées du compte Jellyfin),
  **audiodescription automatique** (réglable), passage de l'introduction et du
  générique (segments Jellyfin, ex. Intro Skipper), retour au début, minuteur de sommeil,
  enchaînement de l'épisode suivant (y compris écran verrouillé), lecture en
  arrière-plan avec notification, Picture-in-Picture.
- Lecture directe des fichiers que le téléphone sait lire ; sinon le serveur
  copie la vidéo et ne convertit que ce qui est nécessaire (le plus souvent le
  son). Le son **Dolby (AC3, E-AC3), DTS et TrueHD** est décodé par l'app
  elle-même (décodeur FFmpeg) quand le téléphone n'a pas de décodeur : le
  serveur n'a plus à le convertir (réglage « Décoder le son sur le téléphone »).
- Fiche d'un film ou d'une série, pour un administrateur : **Gérer sur le
  serveur** (rechercher les nouveaux fichiers, compléter ou remplacer les
  métadonnées, **Identifier** quand le serveur s'est trompé de titre).
- Positions de lecture gardées sur le téléphone et renvoyées au serveur dès que
  possible (hors ligne compris).
- **Son seul, sans image** : en lecture (toujours, ou hors Wi-Fi) et en
  téléchargement (MP3 d'environ 20 Mo par épisode de 20 minutes).
- **Piste gardée par série** : l'audio ou les sous-titres choisis à la main sont
  repris aux épisodes suivants.
- **Tu regardes toujours ?** (réglable, désactivé au départ) : pause après
  plusieurs épisodes enchaînés sans aucun geste.
- **Présentation au démarrage** : titre, reprise (« reprise à 4 min 37 ») et,
  au choix, résumé, annoncés quand la lecture commence.
- **Notification et écran verrouillé** : Passer l'intro, Épisode suivant,
  Revenir au début, en plus des sauts de 10 secondes (libellés en français).
- **Raccourcis de l'icône** (appui long) : Reprendre le dernier épisode,
  Nouveaux épisodes, Recherche vocale, Téléchargements ; **recherche vocale**
  dans l'onglet Recherche.

**Téléchargements intelligents**
- Pour les séries en cours (ou favorites), les 1 à 5 prochains épisodes non vus
  restent sur le téléphone, en Wi-Fi ; ceux téléchargés ainsi sont effacés une
  fois vus. Les téléchargements faits à la main ne sont jamais effacés.

**Nouveaux épisodes**
- Résumé annoncé des épisodes arrivés sur le serveur (« 3 nouveaux épisodes :
  … saison 7 ») au lancement, au retour dans l'app et après une actualisation
  des médiathèques ; toutes les séries ou seulement les favorites.
- Section « Nouveaux épisodes » en tête de l'accueil, jusqu'à ce qu'ils soient
  vus ou la liste vidée.
- Notification Android même app fermée (tâche de fond, environ toutes les
  heures selon Android) et téléchargement automatique des nouveaux épisodes des
  séries favorites, en Wi-Fi.

**Prochains épisodes**
- Dates de sortie des épisodes à venir, jour par jour (bouton sous « À suivre »),
  si le serveur les connaît. Avec Jellyfin 12 : extension TMDb, option « Create
  unaired (upcoming) episodes ».

**Téléchargements hors ligne**
- Par épisode, saison ou série entière, avec progression (bouton, carte,
  onglet Téléchargements, « 3 sur 15 épisodes téléchargés ») et temps restant.
- File d'attente gérée par l'app : de 1 à 4 téléchargements simultanés
  (réglage), démarrages espacés pour ménager le serveur, nouvel essai
  automatique après une erreur passagère, file conservée après fermeture.
- Pause, reprise et annulation, un par un ou pour toute une série.
- Fichier d'origine gardé quand le téléphone le lit, sinon conversion par le
  serveur en gardant la piste audio choisie (audiodescription, langue préférée,
  sinon français).
- Résumés conservés pour la fiche hors ligne ; accueil, bibliothèques et
  recherche utilisables hors ligne.
- Options : suppression après visionnage, pré-téléchargement de l'épisode
  suivant en Wi-Fi.

**TV en direct et enregistrement**
- Import d'une playlist **M3U/M3U8** (adresse ou fichier `.m3u` ouvert avec
  JellyAccess), chaînes groupées, guide des programmes **XMLTV**.
- Enregistrement sur le NAS : maintenant, programmé ou récurrent (voir
  [Service d'enregistrement](#service-denregistrement-nas)).

**Comptes, réseau et réglages**
- Plusieurs comptes mémorisés (jetons chiffrés), bascule instantanée.
- **Chercher mon serveur** : trouve le serveur Jellyfin du réseau local et remplit
  son adresse, même s'il tourne dans Docker.
- **Connexion par code** (Quick Connect), sans mot de passe ; et validation du code
  d'un autre appareil depuis les Réglages.
- **Adresse de secours** du serveur (par exemple l'adresse locale) : l'app
  choisit seule celle qui répond, en préférant l'adresse locale, et vérifie que
  c'est bien le même serveur Jellyfin.
- Synchronisation des réglages entre appareils via le serveur.
- **Sauvegarde** : réglages, adresses de secours et, au choix, playlists TV exportés
  dans un fichier, puis importés après lecture des changements. Jamais de mot de
  passe ni de jeton dans ce fichier.
- **Actualisation des médiathèques** du serveur depuis les Réglages (compte
  administrateur) : toutes ou une seule, avec progression annoncée.
- **Diagnostic** : journal de l'app consultable, partageable et effaçable depuis
  les Réglages (jetons masqués), y compris après une fermeture inattendue.
- **À propos** : version, licence, lien vers le code, et installation des autres
  applications du même auteur (IndexNotes, XFiles, Lisio). Rien n'est demandé au
  réseau avant l'appui sur *Installer*.

**Accessibilité (critère n°1)**
- Libellés, rôles et indices sur chaque élément ; annonces des changements
  (progression par paliers, pas à chaque point).
- Chaque bouton a un texte visible ; les icônes sont décoratives.
- Actions secondaires regroupées dans un menu (marquer vu, favori, télécharger,
  ouvrir la série) au lieu de multiplier les boutons.
- Focus placé sur le titre à l'ouverture des écrans.

---

## Pile technique

| Couche | Technologie |
|---|---|
| Langage | JavaScript (React) |
| Framework | React Native 0.81 via **Expo SDK 54** |
| Navigation | React Navigation (onglets + piles) |
| Lecteur vidéo | `expo-video` (ExoPlayer / Media3) |
| Téléchargements | `@kesha-antonov/react-native-background-downloader` + file d'attente maison |
| Stockage | AsyncStorage + `expo-secure-store` (jetons, chiffré) |
| Mise à jour | Release GitHub `android-latest` + `expo-intent-launcher` |
| Tests | Jest (`jest-expo`) |
| Compilation | GitHub Actions → APK release |

---

## Compilation

Le workflow `.github/workflows/build-android.yml` compile l'APK à chaque `push`
sur `android` (ou manuellement) : `npx expo prebuild --platform android`, puis
`./gradlew assembleRelease` (bundle JavaScript embarqué), puis
`tools/ci/signer-apk.sh`, qui signe avec la clé des secrets GitHub `RELEASE_*`.
Sans ces secrets, le build s'arrête. L'APK est publié dans
la release **`android-latest`**, que l'app consulte pour ses mises à jour.

En local :

```bash
npm ci
npm run lint   # ESLint (0 erreur, 0 avertissement)
npm test       # tests Jest
npx expo export --platform android   # vérifie que le bundle se construit
```

Le numéro de version vient d'`app.json` ; le numéro de build Android est le
numéro d'exécution GitHub Actions (`app.config.js`).

Les correctifs `patch-package` du dossier `patches/` ne concernent que iOS
(magic tap VoiceOver) et n'ont aucun effet sur Android.

---

## Serveur Jellyfin

L'app se connecte à un serveur Jellyfin existant. Elle déclare à Jellyfin ce
que le téléphone lit nativement : les fichiers compatibles sont lus
directement, les autres sont remuxés par le serveur en HLS (segments MPEG-TS),
vidéo copiée, ce qui reste léger même pour un NAS sans transcodage matériel.
Seuls les codecs vidéo vraiment incompatibles déclenchent un ré-encodage.

---

## Service d'enregistrement (NAS)

L'enregistrement TV s'appuie sur un petit service HTTP (non inclus dans ce
dépôt) qui tourne sur le NAS (port **8097**, authentification par en-tête
`X-Token`) :

- Endpoints : `GET /health`, `POST /record` (`url`, `name`, `duration`, `start`,
  `user_agent`, `repeat`), `GET /recordings`, `POST /cancel`.
- Capture par **ffmpeg en copie de flux** : toutes les pistes audio sont
  conservées (audiodescription comprise quand le flux la transporte).
- Côté app : renseigner l'adresse et le jeton dans *Réglages → Enregistrement
  TV*. Une adresse distante (proxy inversé) peut être ajoutée pour enregistrer
  hors du domicile.

---

## Licence et crédits

Code publié sous licence **MIT** (voir [`LICENSE`](LICENSE)).

- Une partie de la logique de gestion des données dynamiques est reprise de **[Lissen](https://github.com/GrakovNe/lissen-android)**
  (client Android Audiobookshelf, licence MIT).
- Utilise React Native, Expo et l'API Jellyfin. JellyAccess n'est pas affilié
  au projet Jellyfin.
- L'APK Android embarque le décodeur audio FFmpeg de Jellyfin
  ([jellyfin-androidx-media](https://github.com/jellyfin/jellyfin-androidx-media),
  licence GPL-3.0, basé sur FFmpeg et AndroidX Media). L'APK distribué est donc
  soumis à la GPL-3.0 ; le code de JellyAccess lui-même reste sous licence MIT,
  et tout son code source est publié ici.
