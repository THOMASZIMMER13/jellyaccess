# JellyAccess

**Client iOS pour serveur [Jellyfin](https://jellyfin.org/), conçu d'abord pour l'accessibilité VoiceOver.**

JellyAccess permet de parcourir sa bibliothèque personnelle Jellyfin (films, séries),
de lire les vidéos, de les télécharger pour un usage hors-ligne, de regarder la
**TV en direct (IPTV)** et d'**enregistrer** des émissions sur le NAS, le tout piloté
au lecteur d'écran. L'audiodescription est mise en avant et sélectionnée
automatiquement quand elle existe.

> Projet personnel développé **sous Windows, sans Mac**, compilé dans le cloud et
> installé sur iPhone via sideloading — voir [Compilation](#compilation) et
> [Installation](#installation).

---

## Fonctionnalités

**Navigation & lecture**
- 6 onglets : Accueil (Reprendre la lecture, Favoris, Collections, Playlists,
  Bibliothèques), Bibliothèque, Recherche, Téléchargements, **TV en direct**,
  Réglages.
- Lecteur vidéo natif : lecture/pause, avance/recul, **barre de progression
  réglable au rotor VoiceOver**, vitesse (0,75× à 2×), chapitres, choix de piste
  audio et de sous-titres, passage de l'intro/générique (Media Segments).
- **Lecture en arrière-plan / écran verrouillé**, contrôles sur l'écran de
  verrouillage, **magic tap** (double appui à deux doigts) et boutons AirPods,
  **AirPlay** et Picture-in-Picture.
- Reprise de lecture synchronisée avec le serveur, enchaînement automatique de
  l'épisode suivant, minuteur de sommeil.
- **Lecture des MKV et codecs non gérés par iOS** grâce à la négociation
  `PlaybackInfo` : lecture directe des MP4, remux/transcodage à la volée côté
  serveur pour le reste.

**Téléchargements hors-ligne**
- Par épisode, saison ou série entière ; conversion MKV → MP4 par le serveur.
- Pause / reprise (persistante après fermeture de l'app), annulation,
  compte-rendu, suppression automatique après visionnage (option),
  pré-téléchargement du prochain épisode en Wi-Fi (option).

**TV en direct / IPTV**
- Import d'une **playlist M3U/M3U8** par URL ou par le **partage iOS** (ouvrir un
  fichier `.m3u` → « JellyAccess »).
- Chaînes **groupées** (par `group-title`), filtre par nom/groupe.
- **Guide des programmes (EPG)** au format XMLTV : « en ce moment / ensuite »,
  relié aux chaînes par `tvg-id`.
- Lecteur direct : chaîne précédente/suivante, pause, AirPlay.

**Enregistrement TV (sur le NAS)**
- Enregistrement d'une chaîne **maintenant**, **programmé** (via l'EPG) ou
  **récurrent** (quotidien / hebdomadaire), piloté depuis le rotor VoiceOver.
- L'enregistrement se fait **côté NAS** (ffmpeg, **toutes les pistes audio
  conservées** — dont l'audiodescription) et sort en MP4 dans la bibliothèque
  Films. Écran « Mes enregistrements » (statuts, annulation).
- Voir [Service d'enregistrement (NAS)](#service-denregistrement-nas).

**Comptes & réglages**
- **Multi-utilisateur** : plusieurs comptes mémorisés (jeton dans le trousseau
  iOS), bascule instantanée.
- **Synchronisation des réglages** entre appareils via le serveur Jellyfin.

**Accessibilité (critère n°1)**
- Libellés, rôles et indices VoiceOver sur chaque élément ; annonces dynamiques.
- **Actions secondaires dans le rotor** (marquer vu, favori, télécharger, ouvrir
  la série) au lieu de multiplier les boutons.
- **Audiodescription** repérée et sélectionnée automatiquement ; filtre « avec
  audiodescription » dans les bibliothèques.
- Dynamic Type (taille de texte système), gestion de l'inversion des couleurs
  (Smart Invert), focus placé sur le titre à l'ouverture des écrans.

---

## Pile technique

| Couche | Technologie |
|---|---|
| Langage | JavaScript (React) |
| Framework | React Native via **Expo SDK 54** |
| Navigation | React Navigation (onglets + piles) |
| Lecteur vidéo | `expo-video` (AVPlayer natif), `expo-keep-awake` |
| Stockage | AsyncStorage (données) + `expo-secure-store` (jetons, chiffré) |
| Fichiers / réseau | `expo-file-system`, `expo-network` |
| TV en direct | Parsing M3U + EPG XMLTV maison (`LiveTVContext`) |
| Enregistrement | Service HTTP Python + ffmpeg sur le NAS (voir plus bas) |
| Compilation iOS | GitHub Actions (runner macOS) → `.ipa` non signé |

> **Expo SDK 54 est imposé** : c'est la seule version supportée par l'Expo Go
> public, et la base de nos builds. Ne pas monter de version sans vérifier les
> API de `expo-file-system` / `expo-video` (voir `AGENTS.md`).

---

## Structure du projet

```
App.js                     Point d'entrée : contextes + navigation
index.js                   Enregistrement de l'app (synchrone)
app.json                   Config Expo (bundle id, langue fr, arrière-plan audio…)
.github/workflows/         Pipeline de compilation .ipa non signé
patches/                   Correctifs patch-package (voir plus bas)
src/
  api/
    jellyfin.js            Client de l'API Jellyfin (toutes les requêtes réseau)
    recorder.js            Client du service d'enregistrement du NAS (local+distant)
  theme.js                 Palette (sombre/clair), formatage durée/octets
  context/
    AuthContext.js         Multi-comptes, session, trousseau
    SettingsContext.js     Réglages locaux + synchronisation serveur
    DownloadContext.js     Téléchargements (pause/reprise/annulation)
    LiveTVContext.js       Chaînes IPTV, parsing M3U + EPG (XMLTV)
  hooks/
    useItemActions.js      Actions rotor communes (vu, favori, télécharger…)
    useA11yFocus.js        Focus VoiceOver à l'ouverture d'un écran
  components/
    MediaCard.js           Ligne média accessible (statuts annoncés)
    SeekBar.js             Barre de progression réglable au rotor + trickplay
    ErrorView.js           Erreur réseau lisible et annoncée
  screens/                 Login, Home, Library, LibraryItems, Detail, Search,
                           Downloads, Settings, Player,
                           LiveTV, LivePlayer, Recordings
```

---

## Compilation

L'app est compilée **sans Mac**, par GitHub Actions sur un runner macOS. Le
workflow (`.github/workflows/build-ios.yml`) fait : `expo prebuild` →
`pod install` → `xcodebuild archive` **sans signature** → empaquetage en `.ipa`.

- Déclenché à chaque `push` sur `ios` (ou manuellement).
- L'`.ipa` non signé est publié comme **artefact** téléchargeable de l'exécution.

> Pourquoi non signé ? EAS Build exige un compte Apple payant pour un build
> « device ». Un `.ipa` non signé est ensuite **re-signé** par l'outil
> d'installation (voir ci-dessous), ce qui évite ce coût.

### Correctifs `patch-package`

Deux bugs de bibliothèques sont corrigés automatiquement à l'installation des
dépendances (`patches/`) — **à revérifier à chaque montée de version** :

- `react-native+0.81.5.patch` — le geste VoiceOver « double appui à deux doigts »
  était ignoré : le C++ lit `onAccessibilityMagicTap`, le JS n'envoyait que
  `onMagicTap`.
- `expo-video+3.0.16.patch` — `togglePlayPauseCommand` n'était pas enregistrée,
  d'où un magic tap inopérant depuis l'écran verrouillé et les AirPods.

---

## Installation

L'`.ipa` étant non signé, il faut le **signer avec un identifiant Apple** et
l'installer via **[SideStore](https://sidestore.io/)** (gratuit, identifiant
Apple normal, renouvellement automatique en Wi-Fi tous les 7 jours) :

1. Installer SideStore une fois (via l'outil desktop *iloader* + l'app
   *LocalDevVPN*), puis activer le **Mode développeur** sur l'iPhone.
2. Récupérer le `.ipa` (artefact du build GitHub Actions).
3. Le transférer sur l'iPhone (iCloud Drive, ou l'ouvrir dans SideStore).
4. **LocalDevVPN connecté** → SideStore → *My Apps* → **+** → choisir le `.ipa`.
5. **Déconnecter LocalDevVPN** pour utiliser l'app (le VPN bloque le réseau des
   apps sideloadées).

> Contrainte du compte Apple gratuit : la signature dure **7 jours**. SideStore
> la renouvelle tout seul en Wi-Fi (garder l'app installée).

---

## Serveur Jellyfin

L'app se connecte à un serveur Jellyfin existant (adresse, identifiant, mot de
passe). Elle déclare à Jellyfin ce que l'iPhone sait lire (H.264/HEVC + AAC/AC3/
E-AC3/FLAC/ALAC) : les fichiers compatibles sont lus en direct, les autres sont
remuxés ou transcodés par le serveur. Un DS923+ (sans transcodage matériel)
gère le remux (copie de flux, quasi gratuit) ; seuls les codecs vraiment
incompatibles (AV1, VP9, DivX/Xvid, DTS/TrueHD…) déclenchent un vrai transcodage.

---

## Service d'enregistrement (NAS)

L'enregistrement TV s'appuie sur un petit service HTTP tournant sur le NAS
(`~/jellyaccess-recorder/recorder.py`, port **8097**, auth par en-tête `X-Token`) :

- Endpoints : `GET /health`, `POST /record` (`url`, `name`, `duration`, `start`,
  `user_agent`, `repeat`), `GET /recordings`, `POST /cancel`.
- Capture par **ffmpeg en copie de flux** (`-map 0:v:0 -map 0:a -c copy`), donc
  **toutes les pistes audio sont conservées** (audiodescription incluse quand le
  flux la transporte). Sortie MP4 dans `/volume1/Films/Enregistrements`.
- Utilise un **ffmpeg complet (build BtbN)** qui gère DNS + HTTPS (le ffmpeg
  Synology n'a pas HTTPS, et certains builds statiques plantent sur la résolution
  DNS).
- Relancé au démarrage du NAS par une **tâche DSM** (Planificateur de tâches →
  tâche déclenchée au boot → `bash …/jellyaccess-recorder/start.sh`).
- Côté app : renseigner l'**adresse** et le **jeton** dans *Réglages →
  Enregistrement TV*. Une **adresse distante** (proxy inversé) peut être ajoutée
  pour enregistrer hors du domicile (repli local → distant automatique).

---

## Feuille de route

- **Accès distant à l'enregistrement** : reverse proxy pour joindre le service
  depuis l'extérieur (champ « adresse distante » déjà prévu côté app).
- Réintégration éventuelle des enregistrements comme éléments natifs de la
  bibliothèque Jellyfin (déjà possible si le dossier est une bibliothèque).

---

## Licence & crédits

Code publié sous licence **MIT** (voir [`LICENSE`](LICENSE)).

Projet personnel, non affilié à Jellyfin. Utilise des logiciels libres
(React Native, Expo, Jellyfin API). La version Android se trouve dans la
branche `android`.
