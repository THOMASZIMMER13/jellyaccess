# Liste de tests — version du 22 juillet 2026

Contient : magic tap écran verrouillé + lots 1, 2 et 6 de l'audit + actions
du rotor VoiceOver.

Ordre volontaire : d'abord ce qui pourrait avoir cassé, ensuite les nouveautés.

---

## A. Régressions possibles (à vérifier en premier)

Ces points touchent des mécanismes existants : s'ils échouent, c'est bloquant.

- [ ] **A1. Tu n'as PAS été déconnecté.** Le jeton a été déplacé dans le
  trousseau iOS avec migration automatique. Au lancement, tu dois arriver
  directement sur l'accueil, sans ressaisir ton mot de passe.
  *Si tu es sur l'écran de connexion : la migration a échoué.*

- [ ] **A2. La connexion au serveur fonctionne toujours.** J'ai retiré la
  désactivation d'ATS (elle n'était pas nécessaire, la vraie cause était
  LocalDevVPN). L'accueil doit se charger normalement.
  *Rappel : LocalDevVPN doit être déconnecté pour utiliser l'app.*

- [ ] **A3. Lecture d'un fichier MKV** — toujours fonctionnelle (streaming).

- [ ] **A4. Lecture d'un téléchargement** hors ligne — toujours fonctionnelle.

- [ ] **A5. Magic tap DANS l'app** (double tap 2 doigts) — n'a pas régressé.

---

## B. Le correctif attendu

- [ ] **B1. Magic tap sur ÉCRAN VERROUILLÉ.** Lance un épisode, verrouille
  l'iPhone, puis double tap à deux doigts → pause / reprise.

- [ ] **B2. AirPods / écouteurs.** Un clic sur les AirPods doit aussi basculer
  lecture/pause (même commande système que B1).

---

## C. Actions du rotor (nouvelle façon de faire)

Le principe : **une carte = un seul élément à balayer**. Les actions se
choisissent en balayant vers le haut/bas sur la carte, puis double tap.

- [ ] **C1. Plus de chevauchement** dans « Reprendre la lecture ».

- [ ] **C2. Accueil → Reprendre la lecture** : sur une carte, rotor → action
  « Retirer de la liste » → confirmation → l'épisode disparaît.

- [ ] **C3. Accueil → Épisode suivant** : action « Marquer comme vu ».

- [ ] **C4. Téléchargements** : action « Supprimer le téléchargement ».

- [ ] **C5. Liste d'épisodes d'une saison** : actions « Marquer comme vu »,
  « Ajouter aux favoris », « Télécharger cet épisode ».
  *C'est ici que le gain est le plus net : 4 éléments → 1 par épisode.*

- [ ] **C6. Navigation allégée** : parcourir une saison de 12 épisodes doit
  demander beaucoup moins de balayages qu'avant.

---

## D. Statuts annoncés

- [ ] **D1.** En parcourant une liste, VoiceOver annonce **« vu »** sur les
  épisodes déjà regardés.

- [ ] **D2.** Il annonce **« commencé, 45 pour cent »** sur un épisode en cours.

- [ ] **D3.** Il annonce **« favori »** sur les éléments mis en favori.

---

## E. Nouvelles fonctions

- [ ] **E1. Section Favoris** sur l'accueil. Mets un film en favori, reviens à
  l'accueil (tire vers le bas pour rafraîchir) → il doit apparaître.

- [ ] **E2. Minuteur de sommeil non permanent.** Règle-le sur 15 min pendant une
  lecture, VoiceOver doit préciser « pour cette lecture uniquement ». Puis
  quitte, relance un autre épisode → le minuteur doit être **désactivé**.

- [ ] **E3. Erreur réseau lisible.** Coupe le Wi-Fi et les données, ouvre
  l'accueil → tu dois entendre un message d'erreur clair, avec un bouton
  **Réessayer**, et un rappel que tes téléchargements restent accessibles.
  *(Avant : écran vide et muet.)*

- [ ] **E4. Compte-rendu de téléchargement.** Télécharge une saison entière →
  à la fin, annonce du type « 9 sur 10 téléchargés » (et alerte si échec).

- [ ] **E5. Vu / Favori sur un épisode** (via le rotor, cf. C5) — l'annonce
  confirme l'action immédiatement.

---

## F. Apparence

- [ ] **F1. Nouvelle icône** sur l'écran d'accueil : disque bleu avec un
  triangle « lecture ». *(Avant : icône Expo par défaut.)*

- [ ] **F2. Thème clair.** Si tu passes iOS en mode clair puis **relances
  l'app**, elle doit s'afficher en clair. (Le changement ne s'applique qu'au
  redémarrage de l'app — limitation assumée.)

- [ ] **F3. Barre de progression** visible même en début de lecture.

---

## G. Optionnel — si tu veux pousser

- [ ] **G1. Session expirée.** Difficile à provoquer volontairement : si un jour
  tu es renvoyé à l'écran de connexion, tu dois entendre « Ta session a
  expiré », et non un échec silencieux.

- [ ] **G2. Double appui sur Télécharger** → ne doit pas lancer deux fois le
  même transfert.

- [ ] **G3. Rotation en paysage** pendant la lecture.

---

## Comment me faire le retour

Le plus utile : le **numéro du point** + ce qui se passe.
Exemple : « B1 non », « C5 oui », « E3 : rien n'est annoncé ».

Inutile de tout faire d'un coup — les sections **A** et **B** sont les
prioritaires ; le reste peut attendre.
