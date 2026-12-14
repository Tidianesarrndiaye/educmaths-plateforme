# Registre des améliorations et fonctionnalités

Ce registre recense les fonctionnalités ajoutées, les améliorations d’ergonomie et les correctifs majeurs apportés à **EducMaths**, avec leur date, leur référence de version ou de commit, le contexte d’origine et la solution technique retenue.

- Pour les prochaines pistes et chantiers à venir : voir [Évolutions futures](evolution.md).
- Pour la politique de versionnement et les tags officiels : voir [Versionnement](../VERSIONING.md).

---

## Tableau récapitulatif

| Date | Version / Cycle | Évolution | Type | Fichiers clés |
|---|---|---|---|---|
| 2026-12-14 | `3.1.7` (`086aa47`) | Verrouillage du serveur local sur `127.0.0.1` uniquement (suppression de l’exposition réseau) | Sécurité | `outils/serveur.py`, `tests/test_serveur_logging.py`, `docs/maintenance.md`, `README.md`, `docs/evolution.md` |
| 2026-12-14 | `3.1.7` (`b61ed91`) | Navigation latérale sans rechargement sur Matière et Cours | Fonctionnalité | `js/common.js`, `js/app-matiere.js`, `js/app-cours.js`, `js/context-chat.js`, `tests/critical.test.js` |
| 2026-12-14 | `3.1.7` (`27b0f94`) | Retrait du suivi Git de `js/data-library.js` | Maintenance | `.gitignore` |
| 2026-12-14 | `3.1.6` (`c0d7c60`) | Lecteur dictée horodaté façon YouTube et défilement interne des notes/résumé | Fonctionnalité | `js/dictation-transcript.js`, `js/app-cours.js`, `cours.html`, `css/style.css`, `tests/critical.test.js` |
| 2026-12-13 | `3.1.6` (`ea9dee0`) | Documentation et configuration des modèles IA locaux (Ollama, LM Studio) | Documentation | `docs/modeles-locaux.md`, `docs/README.md`, `.gitignore` |
| 2026-12-10 | `3.1.5` (`7b1ded3`) | Filtrage ciblé des modules électifs DI-3 à l’import d’emploi du temps | Correctif | `js/edt-import.js`, `outils/regenerer_donnees.py`, `tests/critical.test.js`, `tests/test_regenerer_donnees.py` |
| 2026-12-10 | `3.1.5` (`4d4f59c`) | Guide d’utilisation parallèle de `main` et `developpement` via worktrees | Documentation | `docs/utiliser-main-et-developpement.md`, `README.md`, `docs/maintenance.md` |
| 2026-12-10 | `3.1.4` (`8f2dc3a`) | Dates locales par défaut et suggestion de couleur libre pour les matières | Amélioration | `js/date-utils.js`, `js/common.js`, `js/app-matiere.js`, `matiere-nouvelle.html`, `tests/critical.test.js` |
| 2026-12-08 | `3.1.4` (`d98b213`) | Détection et affichage automatiques des adresses IPv4 locales (LAN/Wi-Fi) | Amélioration | `outils/serveur.py`, `docs/maintenance.md` |
| 2026-12-02 → 2026-12-04 | `3.1.4` (`8916593`, `dd76324`) | Copie rapide des réponses contextuelles et agrandissement de l’assistant | Amélioration | `js/context-chat.js`, `assistant.html`, `js/app-assistant.js`, `css/style.css` |
| 2026-11-22 | `3.1.4` (`51ce6ee`, `9b6bf27`) | Refonte de la documentation utilisateur et précision du flux `developpement` | Documentation | `README.md`, `docs/*.md`, `AGENTS.md`, `VERSIONING.md` |
| 2026-11-21 | `3.1.3` (`f2efe0d`) | CI GitHub Actions et création automatique des tags de version | Infrastructure | `.github/workflows/tests.yml`, `.github/workflows/version.yml` |
| 2026-11-18 → 2026-11-21 | `3.1.2` (`84408c9`, `6b2ca5b`, `4bf3a06`) | Suggestions IA contextuelles, sessions paresseuses et emploi du temps daté | Fonctionnalité | `js/context-chat.js`, `js/date-utils.js`, `css/style.css` |
| 2026-10-19 → 2026-11-18 | `3.1.0` (`32838a2`, `7fb5f6a`, `cc3e509`) | Synchronisation serveur asynchrone, gestion d’erreurs et mise en forme IA | Fonctionnalité | `js/db.js`, `js/app-cours.js`, `outils/serveur.py` |
| 2026-10-06 → 2026-10-08 | `3.0.1` → `3.0.2` (`33f8bd8`, `e690e64`) | Identité visuelle, lecteur dédié avec favicon dynamique, langues de dictée et rendu `\[ \]` | Fonctionnalité | `img/logo.svg`, `lecteur.html`, `js/common.js`, `outils/serveur.py` |

---

## Journal détaillé

### Version 3.1.7 (`2026-12-14`, tag `v3.1.7`)

#### 1. Verrouillage du serveur local sur `127.0.0.1` uniquement
- **Date & référence** : `2026-12-14` · commit `086aa47` (`developpement`, et appliqué sur le worktree `main`)
- **Contexte** : L’écoute sur `0.0.0.0` (et l’affichage des adresses IPv4 LAN ajouté avec `d98b213`) exposait le serveur HTTP, `data/state.json`, les notes et l’API sur les réseaux Wi-Fi partagés (comme le réseau de l’école) sans authentification.
- **Solution mise en place** :
  - Limitation stricte de `ThreadingHTTPServer` dans `outils/serveur.py` à `HOST = "127.0.0.1"`, suppression de `get_lan_ipv4_addresses()` et des imports `ipaddress`/`socket`, et mise à jour de la bannière console.
  - Mise à jour de `docs/maintenance.md`, `README.md` et recentrage de `EV-05` dans `docs/evolution.md` sur l’indicateur de connexion au serveur local.
- **Vérification / Garde-fous** : Tests unitaires dans `tests/test_serveur_logging.py` vérifiant `HOST == "127.0.0.1"`, l’absence de `get_lan_ipv4_addresses`, la liaison effective de `ThreadingHTTPServer` sur `127.0.0.1` et les arguments passés dans `main()`.

#### 2. Navigation latérale sans rechargement sur Matière et Cours
- **Date & référence** : `2026-12-14` · commit `b61ed91` (`developpement`)
- **Contexte** : Sur `matiere.html` et `cours.html`, cliquer sur une section (*Cours*, *TD / TP*, *Corrections*, *Compléments*), sur une autre matière dans le menu principal ou sur un chapitre dans **CHAPITRES** rechargeait intégralement la page HTML, alors que la barre d’onglets horizontale (`.section-tabs`) basculait instantanément sur place.
- **Solution mise en place** :
  - Extraction de `EM_COMMON.activateTab(tabName, { updateUrl })` dans `js/common.js` et évolution de `EM_COMMON.renderSidebar(activeId, options)` avec délégation des clics primaires simples (`isPlainPrimaryClick`) via des callbacks opt-in (`onSectionSelect`, `onSubjectSelect`, `onCourseSelect`).
  - Ajout des méthodes de synchronisation sur place (`syncSubject`, `updateCourse`, `syncCourse`) préservant le champ de recherche, l’état replié et les positions de défilement. Les clics modifiés (`Ctrl`/`Cmd`/molette) et les liens inter-pages restent gérés nativement par le navigateur.
  - Implémentation de `navigateToSubject()` dans `js/app-matiere.js` et de `navigateToCourse()` dans `js/app-cours.js` avec mise à jour de l’historique (`history.pushState` / `replaceState` et écoute `popstate`), garde contre les réponses asynchrones périmées (`NAVIGATION_SEQ`), validation immédiate des sauvegardes automatiques en attente (notes et résumé) et pause/sauvegarde propre d’une dictée vocale active avant changement de chapitre.
  - Synchronisation du brouillon et du contexte de l’assistant flottant dans `js/context-chat.js` via les événements `em:subjectchange` et `em:coursechange`.
- **Vérification / Garde-fous** : Couvert dans `tests/critical.test.js` (activation d’onglets, interception des clics simples sur sections/matières/chapitres, maintien des clics modifiés, absence d’interception sur `cours.html` pour les sections et sur `matiere.html` pour les chapitres, mise à jour DOM sur place par `updateCourse`).

#### 3. Retrait du suivi Git du fichier généré `js/data-library.js`
- **Date & référence** : `2026-12-14` · commit `27b0f94`
- **Contexte** : `js/data-library.js` est régénéré localement à partir des supports personnels déposés dans `S7-2026-2027/` ; son suivi dans Git alourdissait les commits et créait des divergences locales.
- **Solution mise en place** : Ajout de `js/data-library.js` dans `.gitignore` et retrait de l’index Git. Le fichier reste généré localement par `outils/serveur.py` et `outils/importer_cours.py`.

---

### Version 3.1.6 (`2026-12-14`, tag `v3.1.6`)

#### 1. Lecteur de dictée horodaté façon YouTube et défilement interne des notes
- **Date & référence** : `2026-12-14` · commits `c0d7c60`, `b3f32c2`
- **Contexte** : Le champ brut de dictée vocale ne permettait ni de repérer un moment précis dans un long cours, ni de rechercher/éditer segment par segment, ni de cibler facilement la note de destination. Par ailleurs, les notes et résumés longs étiraient excessivement la hauteur de la page.
- **Solution mise en place** :
  - Création de `js/dictation-transcript.js` : modèle de session versionné v2 (avec migration automatique des brouillons v1), réconciliation des résultats `SpeechRecognition`, chronomètre et horodatage des segments, recherche insensible aux accents avec surlignage protégé contre les injections XSS, édition en ligne, sélection multiple et export avec ou sans horodatages.
  - Refonte de l’interface dans `cours.html`, `css/style.css` et `js/app-cours.js` : lecteur de transcription pliable façon YouTube, sélecteur de destination (*Note active* ou *Nouvelle note*), déplacement de la liste des notes sous **Pièces jointes** et conteneurs à défilement interne pour les lecteurs de notes et de résumé.
- **Vérification / Garde-fous** : Tests unitaires dans `tests/critical.test.js` (`formatDuration`, `migrateDraftPayload`, `createSessionStore`, `highlightMatchHtml`, `buildExportText`).

#### 2. Documentation des modèles IA locaux (Ollama et LM Studio)
- **Date & référence** : `2026-12-13` · commit `ea9dee0`
- **Contexte** : Permettre l’exécution locale et gratuite des fonctions IA sans dépendance exclusive aux API distantes.
- **Solution mise en place** : Rédaction de [Modèles locaux : Ollama et LM Studio](modeles-locaux.md), ajout au sommaire de `docs/README.md` et exclusion de `.env` dans `.gitignore`.

---

### Version 3.1.5 (`2026-12-10`, tag `v3.1.5`)

#### 1. Filtrage ciblé des modules électifs DI-3 à l’import d’emploi du temps
- **Date & référence** : `2026-12-10` · commits `7b1ded3`, `ff5e90e`
- **Contexte** : L’emploi du temps Excel contenait plusieurs électifs `CR`, `DR` et `DI` non suivis, qui apparaissaient à tort dans la grille hebdomadaire et le contexte envoyé à l’IA.
- **Solution mise en place** : Ajout du filtre `isRelevantElective` / `is_relevant_elective` dans `js/edt-import.js` et `outils/regenerer_donnees.py` pour écarter les électifs non suivis et ne conserver que le module DI-3 pertinent (« Nouvelles technologies pour la mobilité terrestre »).
- **Vérification / Garde-fous** : Tests dédiés dans `tests/critical.test.js` et `tests/test_regenerer_donnees.py`.

#### 2. Guide d’usage parallèle de `main` et `developpement`
- **Date & référence** : `2026-12-10` · commit `4d4f59c`
- **Contexte** : Pouvoir travailler sur les cours avec la version stable `main` tout en développant et testant sur `developpement` sans mélanger les états locaux.
- **Solution mise en place** : Création de [Utiliser `main` et `developpement`](utiliser-main-et-developpement.md) avec configuration de worktrees et ports séparés, référencé dans `README.md` et `docs/maintenance.md`.

---

### Version 3.1.4 (`2026-11-22` → `2026-12-10`, tag `v3.1.4`)

#### 1. Dates locales par défaut et suggestion de couleur libre
- **Date & référence** : `2026-12-10` · commits `8f2dc3a`, `11ae961`
- **Contexte** : La date par défaut à l’ajout d’un cours pouvait subir un décalage lié à UTC, et chaque nouvelle matière proposait la même couleur par défaut.
- **Solution mise en place** : Ajout de `EM_DATE.todayLocalIso()` dans `js/date-utils.js` et de `EM_COMMON.firstUnusedColor()` dans `js/common.js`, utilisés dans `js/app-matiere.js` et `matiere-nouvelle.html`, avec tests de non-régression dans `tests/critical.test.js`.

#### 2. Détection automatique des adresses IPv4 locales (LAN / Wi-Fi)
- **Date & référence** : `2026-12-08` · commit `d98b213`
- **Contexte** : Accéder à la plateforme depuis un téléphone sur le même Wi-Fi obligeait à retrouver manuellement l’adresse IP du PC via `ipconfig`.
- **Solution mise en place** : Ajout de `get_lan_ipv4_addresses()` dans `outils/serveur.py` (sonde UDP vers une route sortante sans transmission de paquet, avec repli `socket.getaddrinfo`) affichant directement les URLs locales exploitables au démarrage du serveur, et mise à jour de `docs/maintenance.md`.

#### 3. Confort de lecture et copie rapide dans l’assistant IA
- **Date & référence** : `2026-12-02` & `2026-12-04` · commits `8916593`, `dd76324`
- **Contexte** : L’espace de discussion sur la page Assistant manquait de hauteur et les réponses de l’assistant contextuel devaient pouvoir être copiées en un clic vers une note.
- **Solution mise en place** : Ajout d’un bouton de copie des réponses dans `js/context-chat.js` et ajustement de la mise en page de la conversation dans `assistant.html`, `css/style.css` et `js/app-assistant.js`.

#### 4. Refonte de la documentation utilisateur et du flux de contribution
- **Date & référence** : `2026-11-22` · commits `51ce6ee`, `9b6bf27`
- **Contexte** : Aligner tous les guides sur l’interface courante et clarifier la branche de travail `developpement`.
- **Solution mise en place** : Réécriture structurée de `README.md`, `docs/README.md` et des guides thématiques (`matiere.md`, `editeur-notes.md`, `cours-resume-tds-test.md`, `assistant-ia.md`, `planning-edt.md`, `maintenance.md`), et clarification de `AGENTS.md` / `VERSIONING.md`.

---

### Versions 3.1.0 → 3.1.3 (`2026-10-19` → `2026-11-21`, tag `v3.1.3`)

#### 1. Intégration continue GitHub Actions et tags automatiques
- **Date & référence** : `2026-11-21` · commit `f2efe0d`
- **Contexte** : Sécuriser les fusions vers `developpement` et `main` par une vérification systématique des tests et des numéros de version.
- **Solution mise en place** : Création des workflows `.github/workflows/tests.yml` (contrôle SemVer et exécution des suites JS/Python) et `.github/workflows/version.yml` (validation finale sur `main` et création automatique du tag `vX.Y.Z`).

#### 2. Assistant contextuel flottant, sessions paresseuses et suggestions datées
- **Date & référence** : `2026-11-18` → `2026-11-21` · commits `84408c9`, `6b2ca5b`, `4bf3a06`
- **Contexte** : Fournir un assistant toujours accessible par matière/cours/planning avec des suggestions pertinentes, sans générer de sessions vides inutiles au simple chargement de page.
- **Solution mise en place** : Génération de suggestions contextuelles et emploi du temps complet daté dans `js/context-chat.js`, création de session différée à l’ouverture du panneau et ajustements visuels du tiroir flottant.

#### 3. Synchronisation serveur asynchrone et mise en forme IA de la dictée
- **Date & référence** : `2026-10-19` → `2026-11-18` · commits `32838a2`, `7fb5f6a`, `cc3e509`
- **Contexte** : Fiabiliser les échanges entre IndexedDB et `data/state.json`, structurer automatiquement les longues dictées en notes Markdown/LaTeX et assainir le dépôt pour la version `3.1.0`.
- **Solution mise en place** : Gestion d’erreurs et synchronisation asynchrone dans `js/db.js`, découpage et reformulation IA des transcriptions dans `js/app-cours.js` et nettoyage de l’arborescence pour la sortie `v3.1.0`.

---

### Versions 3.0.1 → 3.0.2 (`2026-10-06` → `2026-10-08`, tags `v3.0.1`, `v3.0.2`)

#### Identité visuelle, lecteur dédié avec favicon dynamique et rendu `\[ \]`
- **Date & référence** : `2026-10-06` → `2026-10-08` · commits `33f8bd8`, `8e4c04d`, `e690e64`
- **Contexte** : Les PDF ouverts directement affichaient leur métadonnée interne `Title` au lieu du nom du cours, la dictée devait supporter plusieurs langues et les blocs `\[ … \]` générés par l’IA n’étaient pas toujours rendus par KaTeX.
- **Solution mise en place** :
  - Création du logo `img/logo.svg` et passage des documents locaux par `lecteur.html` avec titre explicite et favicon SVG dynamique aux couleurs de la matière/cours (`EM_COMMON.setFavicon`).
  - Sélecteur de langue mémorisé (`fr-FR`, `en-US`, `ar-SA`) pour la dictée vocale.
  - Prise en charge des blocs mathématiques `\[ … \]` multi-lignes dans `renderMarkdown` (`js/common.js`) et en-têtes `Cache-Control: no-cache` pour les assets statiques dans `outils/serveur.py`.

---

## Modèle pour une nouvelle entrée

Copie ce bloc en haut de la section **En cours** lors de chaque nouvelle évolution livrée :

```markdown
#### Titre court de l’évolution
- **Date & référence** : `AAAA-MM-JJ` · commit `<hash>` (ou version `X.Y.Z`)
- **Contexte** : Quel problème utilisateur, limitation ou besoin a déclenché l’évolution ?
- **Solution mise en place** : Quels fichiers/fonctions ont été modifiés et comment le comportement fonctionne ?
- **Vérification / Garde-fous** : Quels tests (`tests/critical.test.js`, `tests/test_*.py`) ou vérifications couvrent ce changement ?
```
