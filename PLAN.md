# Plan de travail JellyAccess

Issu de l'audit du 22 juillet 2026. Rien n'est omis : tout ce qui a été
identifié figure ici, y compris les points mineurs et les régressions.

Convention : `[ ]` à faire · `[x]` fait · chaque point porte un identifiant
stable (S1, T2, A3…) pour qu'on puisse s'y référer facilement à l'oral.

---

## LOT 1 — Sécurité et pièges (priorité haute)

Ce lot répare des choses qui sont soit dangereuses, soit qui te piègent au
quotidien. À faire en premier.

- [ ] **S1. Retirer la désactivation d'ATS** — `NSAllowsArbitraryLoads: true`
  avait été ajouté en cherchant le bug réseau, dont la vraie cause était
  LocalDevVPN. Ce réglage autorise aujourd'hui du HTTP non chiffré vers
  n'importe quel serveur. *Régression introduite par l'assistant, à annuler.*

- [ ] **S2. Jeton dans le trousseau iOS** — le token Jellyfin est actuellement
  en clair dans `AsyncStorage`. Le déplacer vers `expo-secure-store`
  (Keychain), avec migration automatique de l'existant pour ne pas te
  déconnecter.

- [ ] **T1. Minuteur de sommeil non persistant** — il est enregistré dans les
  réglages : une fois réglé sur 30 min, *toutes* les lectures suivantes se
  coupent à 30 min. Le rendre valable pour la session de lecture en cours
  uniquement, et l'annoncer clairement.

- [ ] **T2. Erreurs réseau visibles et annoncées** — aujourd'hui `catch(() => {})`
  sur l'accueil, la bibliothèque, la recherche et le détail : serveur
  injoignable = écran vide et muet. Ajouter un message lisible, annoncé par
  VoiceOver, avec un bouton « Réessayer ».

- [ ] **T3. Gestion du jeton expiré** — un 401 doit déconnecter proprement et
  ramener à l'écran de connexion avec un message, au lieu d'échouer en silence.

---

## LOT 2 — Confort d'usage quotidien

- [ ] **A1. Statut « vu » et « favori » dans les listes** — `MediaCard` doit
  annoncer « vu » / « favori » et afficher un repère visuel. Sans ça, impossible
  de savoir en parcourant une saison ce qui a déjà été regardé.

- [ ] **A2. Vu / favori sur chaque épisode** — aujourd'hui disponible seulement
  sur les films et les séries entières.

- [ ] **F1. Liste des favoris** — on peut marquer un favori mais nulle part où
  les retrouver. Ajouter une section sur l'accueil (et/ou un filtre dédié).
  *Fonction actuellement inachevée.*

- [ ] **A3. Progression de téléchargement annoncée** — région dynamique
  (`accessibilityLiveRegion`) pour entendre l'avancement sans y retourner.

- [ ] **T4. Téléchargements échoués signalés** — `downloadMany` avale les
  erreurs : un épisode manquant dans une saison n'est jamais signalé. Faire un
  compte-rendu final annoncé (« 9 sur 10 téléchargés, 1 échec »).

- [ ] **F11. Retirer un élément de « Épisode suivant »** — équivalent de ce qui
  existe désormais pour « Reprendre la lecture ».

---

## LOT 3 — Robustesse

- [ ] **T5. Téléchargements reprenables** — sauvegarder l'état de reprise pour
  qu'une fermeture de l'app ne perde pas un téléchargement en cours.

- [ ] **T6. File de téléchargement** — garde anti-double-lancement, et
  possibilité d'annuler / mettre en pause un téléchargement.

- [ ] **F2. Mode hors-ligne intelligent** — si le serveur est injoignable,
  basculer automatiquement sur les téléchargements locaux et l'annoncer,
  au lieu d'afficher des écrans vides.

- [ ] **F8. Gestion du stockage** — suppression automatique après visionnage
  (optionnelle) et alerte de limite de stockage.

---

## LOT 4 — Fonctions de lecture avancées

- [ ] **F3. Choix manuel de piste audio** pendant la lecture — aujourd'hui
  seule la sélection automatique de l'audiodescription existe.

- [ ] **F4. Navigation par chapitres** — avec annonce du titre de chapitre.

- [ ] **F5. Sous-titres** — activation et choix de piste.

- [ ] **F6. Tri et filtres avancés** — par date d'ajout, non vus, genre, durée
  (actuellement : filtre par nom uniquement).

---

## LOT 5 — Accessibilité fine

- [ ] **A4. Dynamic Type** — les tailles de police sont figées ; l'app ignore
  le réglage de taille de texte d'iOS. À rendre proportionnel.

- [ ] **A5. Écrans de chargement annoncés** — les roues de chargement sont
  actuellement muettes.

- [ ] **A6. Focus VoiceOver à l'ouverture d'un écran** — positionner
  explicitement le focus sur le titre.

- [ ] **A7. Annonce « recherche en cours »** dans l'onglet Recherche.

---

## LOT 6 — Apparence et finitions

Les contrastes sont déjà bons (17,6:1 texte principal, 7,7:1 texte secondaire,
7,8:1 accent — très au-dessus du minimum de 4,5:1), et les zones tactiles font
toutes 44 px minimum. Restent :

- [ ] **V1. Icône d'app personnalisée** — c'est l'icône Expo par défaut
  aujourd'hui, l'app n'a pas d'identité visuelle.

- [ ] **V2. Mode clair / suivi du thème système** — thème sombre imposé
  actuellement.

- [ ] **V3. Placeholder pendant le chargement des images**.

- [ ] **V4. Barre de progression** — garantir une portion remplie visible même
  à 0 %.

- [ ] **V5. Optimisation en mode paysage**.

---

## LOT 7 — Fonctions optionnelles (à décider)

Utiles mais pas indispensables à ton usage ; à trancher ensemble.

- [ ] **F9. Collections et playlists**
- [ ] **F10. Multi-utilisateur / changement de profil**

---

## Dette technique à surveiller

- **Correctifs `patch-package`** : deux correctifs maison sont appliqués
  automatiquement à la compilation (`patches/`) :
  - `react-native+0.81.5.patch` — bug de nom de propriété qui empêchait le
    geste VoiceOver « double tap à deux doigts » (`onMagicTap` côté JS vs
    `onAccessibilityMagicTap` côté C++).
  - `expo-video+3.0.16.patch` — `togglePlayPauseCommand` non enregistrée,
    d'où le geste inopérant depuis l'écran verrouillé et les AirPods.

  **À revérifier à chaque mise à jour** de React Native ou d'expo-video : si le
  bug est corrigé en amont, retirer le correctif ; sinon le régénérer.

- **Expo SDK 54 imposé** — ne pas monter de version sans raison ; les API de
  `expo-file-system` et `expo-video` diffèrent aux versions suivantes.

- **Signature SideStore** — l'app doit être re-signée tous les ~7 jours
  (compte Apple gratuit) : LocalDevVPN connecté → rafraîchir dans SideStore →
  VPN déconnecté.
