# Plan — TV en direct & enregistrement (IPTV)

Plan d'implémentation de **toutes** les fonctions liées à l'IPTV. Une bonne
partie de la Phase 1 a déjà été prototypée (présente dans l'historique Git,
retirée de la version stable) ; on la réintègre puis on ajoute l'enregistrement.

Convention : `[ ]` à faire · `[~]` prototypé (à réintégrer/finir) · `[x]` fait.
Chaque point a un identifiant stable (TV1, REC2…) pour s'y référer à l'oral.

---

## Principes directeurs (à garder en tête)

- **Aucun module natif fragile dans l'app.** Leçon d'expo-document-picker : un
  module natif incompatible avec la signature par identifiant Apple gratuit fait
  planter l'app au lancement. Tout passe donc par : URL (`fetch`), partage de
  fichier iOS (`CFBundleDocumentTypes` + `Linking`), et l'API du NAS.
- **L'enregistrement se fait sur le NAS, jamais sur l'iPhone** (toujours allumé,
  a ffmpeg, ne dort pas). L'app ne fait que déclencher et lire le résultat.
- **Conserver toutes les pistes audio** à l'enregistrement (`-map 0:a`) : l'AD
  n'apparaît dans le flux IPTV **que pendant** un film audiodécrit — la garder
  dynamiquement est le seul moyen de l'avoir quand elle existe.
- **Copie de flux privilégiée** (`-c copy`) → MP4 instantané, sans transcodage,
  car le DS923+ n'a pas d'accélération matérielle. Transcodage seulement si
  codec incompatible.

---

## PHASE 1 — Réintégrer la TV en direct (base)

- [~] **TV1. Onglet « TV en direct »** dédié (6ᵉ onglet), accessible VoiceOver.
- [~] **TV2. Import M3U par URL** (`fetch` → parsing), sans module natif.
- [~] **TV3. Import M3U par fichier** via partage iOS (« Ouvrir dans JellyAccess »
  depuis Fichiers) : `CFBundleDocumentTypes` + réception via `Linking` +
  lecture avec `expo-file-system`. Aucun sélecteur natif.
- [~] **TV4. Analyseur M3U / M3U8** : `#EXTINF`, `group-title`, `tvg-logo`,
  `tvg-id` (nécessaire pour lier à l'EPG). Les deux extensions gérées.
- [~] **TV5. Affichage par groupe** : chaînes en sections (`SectionList`) selon
  `group-title`, avec filtre par nom/groupe et compteurs annoncés.
- [~] **TV6. Lecteur direct accessible** : lecture/pause, chaîne précédente /
  suivante, magic tap, AirPlay, audio écran verrouillé, annonces VoiceOver.
- [ ] **TV7. Gestion des flux à en-tête** : certains flux exigent un
  `User-Agent`/référent (présents dans le M3U) — les transmettre au lecteur.
- [ ] **TV8. Logos de chaînes** (`tvg-logo`), avec placeholder et
  `accessibilityIgnoresInvertColors`.

## PHASE 2 — Guide des programmes (EPG)

- [~] **EPG1. Import d'un guide XMLTV** par URL, filtré sur les chaînes de la
  playlist (via `tvg-id`) pour rester léger.
- [~] **EPG2. Programme en cours + suivant** sous chaque chaîne, annoncés.
- [ ] **EPG3. Vue « grille / guide »** : par chaîne, la liste des programmes de
  la journée (horaires + titres), navigable au doigt et au rotor.
- [ ] **EPG4. Rafraîchissement** de l'EPG (manuel + auto quotidien).
- [ ] **EPG5. Recherche dans le guide** (trouver une émission par titre).
- [ ] **EPG6. Association chaîne↔EPG assistée** quand les `tvg-id` ne
  correspondent pas (appariement par nom).

## PHASE 3 — Infrastructure d'enregistrement (NAS)

- [ ] **REC1. Service d'enregistrement** sur le NAS : reçoit une demande
  `{url, nom, début, durée, en-têtes}`, la met en file, lance ffmpeg à l'heure
  dite. Implémentation légère (script + worker `at`/cron, ou petit serveur HTTP).
- [ ] **REC2. Exposition réseau** : entrée de proxy inversé DSM (comme Jellyfin
  sur 13920) pour que l'app joigne le service, protégée par un **jeton**.
- [ ] **REC3. Commande ffmpeg** : `-map 0:v:0 -map 0:a` (toutes pistes, dont
  l'AD), `-c copy` si compatible → MP4, transcodage sinon. `-movflags +faststart`.
- [ ] **REC4. Dossier de sortie** `/volume1/Films/Enregistrements` — **dans la
  bibliothèque Films existante** (déjà scannée par Jellyfin, montée
  `/media/films`), donc les enregistrements apparaissent **automatiquement** dans
  JellyAccess, sans nouvelle bibliothèque à créer.
- [ ] **REC5. Nommage** propre (chaîne + titre EPG + date) pour un rangement
  lisible et un bon appariement métadonnées Jellyfin.
- [ ] **REC6. Détection de la piste AD** : `ffprobe` du flux au lancement ; si
  plusieurs pistes audio, journaliser laquelle est l'AD (langue/titre).
- [ ] **REC7. Déclenchement du scan Jellyfin** après enregistrement (API) pour
  publication immédiate dans la bibliothèque.

## PHASE 4 — Enregistrement côté app

- [ ] **APP1. « Enregistrer maintenant »** sur une chaîne : durée au choix, ou
  jusqu'à la fin du programme en cours (via EPG).
- [ ] **APP2. « Programmer une émission »** depuis le guide : du début à la fin
  du programme choisi.
- [ ] **APP3. Écran « Enregistrements »** : programmés, en cours, terminés, avec
  statut annoncé.
- [ ] **APP4. Annuler / modifier** une programmation.
- [ ] **APP5. Marge avant/après** configurable (commencer 1 min avant, finir
  2 min après) pour les débordements d'horaire.

## PHASE 5 — Avancé & confort

- [ ] **ADV1. Enregistrement récurrent** (toute une série / même créneau).
- [ ] **ADV2. Reprise sur coupure** : si le flux IPTV tombe, ffmpeg se
  reconnecte et poursuit le même fichier.
- [ ] **ADV3. Gestion de l'espace** : quota, suppression auto des plus anciens.
- [ ] **ADV4. Notifications** de fin d'enregistrement (via serveur/push).
- [ ] **ADV5. Choix piste audio à la lecture** déjà présent dans le lecteur —
  vérifier qu'il expose bien la piste AD des enregistrements.

## PHASE 6 — Sécurité & robustesse

- [ ] **SEC1. Jeton d'authentification** du service NAS (aucune URL arbitraire
  exécutable sans jeton) — éviter que le service devienne un vecteur d'attaque.
- [ ] **SEC2. Validation des entrées** côté service (URL, durée bornée, chemins).
- [ ] **SEC3. HTTPS** via le proxy inversé (certificat Let's Encrypt existant).
- [ ] **SEC4. Limites** : nombre d'enregistrements simultanés (charge NAS),
  durée maximale.

---

## Décisions déjà prises

- **Service ffmpeg maison** plutôt que Jellyfin DVR natif : notre TV en direct
  est côté client (playlist M3U dans l'app), pas un tuner Jellyfin. Un service
  maison colle mieux et donne le contrôle total (piste AD, format MP4).
- **Sortie MP4**, copie de flux quand possible.
- **Emplacement** : `/volume1/Films/Enregistrements` — dans la bibliothèque Films
  existante (apparition automatique dans l'app, pas de nouvelle bibliothèque).

## Décisions à trancher

- Source EPG par défaut (ex. XMLTV d'iptv-org) ou saisie manuelle uniquement.
- Techno du service NAS (script shell + `at`, ou petit serveur Python/Node).

---

## Ce qu'il faut savoir (limites réelles)

- **Les flux IPTV publics ne portent l'AD que pendant un film AD** : la piste
  apparaît/disparaît. `-map 0:a` la capte quand elle est là. Sur beaucoup de
  re-flux, elle n'est jamais présente (le ré-streameur ne garde qu'un mix).
- **Flux instables** : les serveurs IPTV publics tombent souvent → prévoir la
  reprise (ADV2) et un message clair.
- **Codecs** : la plupart des chaînes FR testées sont H.264 + AAC/E-AC3 →
  compatibles iOS → copie MP4 directe, sans effort pour le NAS.
