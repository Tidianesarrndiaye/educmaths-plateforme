# Registre des améliorations et fonctionnalités

Ce registre recense les fonctionnalités ajoutées, les améliorations d’ergonomie et les correctifs majeurs apportés à **EducMaths**, avec leur date, leur référence de version ou de commit, le contexte d’origine et la solution technique retenue.

- Pour les prochaines pistes et chantiers à venir : voir [Évolutions futures](evolution.md).
- Pour la politique de versionnement et les tags officiels : voir [Versionnement](../VERSIONING.md).

---

## Tableau récapitulatif

| Date | Version / Cycle | Évolution | Type | Fichiers clés |
|---|---|---|---|---|
| 2026-12-22 | `developpement` | Conservation des figures/tableaux importants dans les résumés et mises en forme, graphiques Mermaid 13 (`xychart-beta`, `pie`, `quadrantChart`, `usecase`…), découpage sûr des tableaux LaTeX, images avec parenthèses et pièces jointes disque dans l’assistant (`EV-24`) | Amélioration | `js/common.js`, `js/diagram-renderer.js`, `js/app-cours.js`, `js/app-assistant.js`, `js/context-chat.js`, `js/editor-enhanced.js`, `tests/core.test.js` |
| 2026-12-22 | `developpement` | Diagrammes UML (`mermaid@13.0.0` local, lazy-load, saisie `◇ UML ▾`, illustration IA en mise en forme & retours, modale `⤢`, export SVG/PDF) (`EV-24`) | Fonctionnalité | `vendor/mermaid/`, `js/diagram-renderer.js`, `js/common.js`, `js/editor-enhanced.js`, `js/export-doc.js`, `js/app-cours.js`, `js/app-assistant.js`, `js/context-chat.js`, `css/markdown.css`, `css/pages.css`, `tests/core.test.js` |
| 2026-12-18 | `3.9.0` | Architecture multi-semestres & cycles (`EV-09`) et plateforme modulaire multi-niveaux / multi-établissements avec profils, packs JSON et import EDT `.xlsx`/`.csv`/`.ics` (`EV-10`) | Fonctionnalité | `js/workspace-config.js`, `outils/workspace_config.py`, `js/db.js`, `js/common.js`, `js/edt-import.js`, `js/app-*.js`, `outils/serveur.py`, `outils/importer_cours.py`, `outils/search_index.py`, `outils/rag_index.py`, `tests/test_workspace_multi_semester.py`, `tests/critical.test.js` |
| 2026-12-17 | `3.8.0` | Plan de révision ciblé avant examens (`EV-03`) ; détection des examens/rattrapages de toutes les matières (ACSP...) ; échéances enrichies | Fonctionnalité | `js/stats.js`, `js/app-dashboard.js`, `js/edt-import.js`, `index.html` |
| 2026-12-17 | `3.7.1` | Fiabilisation mise en forme IA : plafond des exemples de style (2 500 / 5 000 car.), timeout Gemini 90 s (`408` → bascule auto) et traces console `[EducMaths IA]` | Correctif | `js/app-cours.js`, `js/ai-gemini.js`, `js/ai-providers.js`, `tests/critical.test.js` |
| 2026-12-17 | `3.7.0` | Export imprimable / PDF (mode clair + formules KaTeX) et export Markdown `.md` autonome des notes et résumés (`EV-04`) | Fonctionnalité | `js/export-doc.js`, `js/app-cours.js`, `cours.html`, `css/style.css`, `tests/critical.test.js` |
| 2026-12-16 | `3.6.0` | Indicateur d’état du serveur local (connexion / hors ligne + resynchro) et lisibilité fenêtre étroite (`EV-05`) | Amélioration | `js/db.js`, `js/common.js`, `js/global-search.js`, `css/style.css`, `tests/critical.test.js` |
| 2026-12-16 | `3.6.0` | Recherche globale transversale (`Ctrl+K` / `/api/search`) sur matières, cours, notes, résumés et supports (`EV-02`) | Fonctionnalité | `outils/serveur.py`, `outils/search_index.py`, `js/global-search.js`, `js/common.js`, `js/app-cours.js`, `css/style.css`, pages HTML, `tests/test_global_search.py`, `tests/critical.test.js` |
| 2026-12-15 | `3.3.2` | Fiabilisation dictée (capture micro sans coupure AEC/NS, bloc global Gemini Live, VAD 600 ms et `onResult` monotone) | Correctif | `js/ai-gemini.js`, `js/app-cours.js`, `js/dictation-transcript.js`, `tests/critical.test.js` |
| 2026-12-15 | `3.3.0` | Dictée temps réel Gemini Live (`WebSocket`), bouton Arrêter / Nouvelle dictée et rétrogradation Live (`EV-12`) | Fonctionnalité | `cours.html`, `assistant.html`, `js/ai-gemini.js`, `js/dictation-transcript.js`, `js/app-cours.js`, `js/app-assistant.js`, `tests/critical.test.js` |
| 2026-12-15 | `3.2.0` | Persistance des résumés sur disque (`resumes/`) & garde anti-réponse vide Gemini | Fonctionnalité | `outils/serveur.py`, `js/db.js`, `js/app-cours.js`, `js/ai-gemini.js`, `tests/critical.test.js`, `tests/test_serveur_logging.py` |
| 2026-12-14 | `3.2.0` | Correctif superposition topbar / défilement (`view-transition-name`) | Correctif | `css/style.css` |
| 2026-12-14 | `3.2.0` | Transcription audio IA multi-fournisseurs (Gemini Audio & NVIDIA Riva gRPC) (`EV-06`) | Fonctionnalité | `cours.html`, `assistant.html`, `js/dictation-transcript.js`, `js/ai-gemini.js`, `js/ai-nvidia.js`, `js/app-cours.js`, `js/app-assistant.js`, `outils/serveur.py`, `pyproject.toml`, `requirements.txt`, `tests/critical.test.js`, `tests/test_serveur_logging.py` |
| 2026-12-14 | `3.2.0` | Navigation fluide inter-pages sans rechargement (`EV-01`) | Fonctionnalité | `js/router.js`, `js/common.js`, `js/app-*.js`, `js/context-chat.js`, `js/editor-enhanced.js`, `css/style.css`, pages HTML, `tests/critical.test.js` |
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

### Lot en cours sur `developpement` (`2026-12-22`)

#### Diagrammes UML / Mermaid dans le lecteur, les notes et les retours IA (`EV-24` — lot 1)
- **Date & référence** : `2026-12-22` · `developpement` (étude dans [diagrammes-uml-graphiques.md](diagrammes-uml-graphiques.md))
- **Contexte** : Faciliter la compréhension de certaines notions par des diagrammes UML (`classDiagram`, `sequenceDiagram`, `stateDiagram-v2`, `flowchart`, `erDiagram`), permettre à l’IA d’illustrer ses réponses et mises en forme (notes/dictée) avec des schémas fidèles à la source, et permettre à l’étudiant de taper ses propres diagrammes en prise de notes.
- **Solution mise en place** :
  - **Vendorisation locale autonome** : `vendor/mermaid/mermaid.min.js` (`mermaid@13.0.0`, licence MIT, ~2,54 Mo, zéro `import()` dynamique ni chunk externe) + `vendor/mermaid/BUILD.md`.
  - **Module `js/diagram-renderer.js` (`window.EM_DIAGRAMS`)** : chargement paresseux uniquement si un bloc ```` ```mermaid ```` est présent, `securityLevel: "strict"`, `htmlLabels: false`, rejet des directives `%%{init:...}%%`, repli lisible avec source échappée sur erreur de syntaxe, suppression des SVG résiduels, pliage/dépliage (`▾`/`▸` ou clic sur le badge → barre 36 px), barre d’actions (`Code` affiché juste sous l’en-tête avec état actif `.is-active`, `Copier`, `⤢` modale plein écran fermable par `Échap`, export `SVG` autonome avec dimensions numériques depuis `viewBox`, marge 16 px et fond opaque adapté au thème tout en conservant les variables `--_*` de Mermaid 13), et re-rendu automatique sur événement `em:themechange` (`light` / `dark`).
  - **Rendu, styles et PDF** : intégration dans `EM_COMMON.renderMarkdown()` / `renderAiText()`, styles thème clair/sombre et `@media print` dans `css/markdown.css`, attente asynchrone + thème clair temporaire dans `js/export-doc.js` (tout en gardant l’appel synchrone lorsqu’il n’y a aucun diagramme).
  - **Saisie manuelle et IA** : menu `◇ UML ▾` dans la barre d’outils CodeMirror (`js/editor-enhanced.js`, `css/pages.css`), consignes `EM_COMMON.DIAGRAM_INSTRUCTION` / `DIAGRAM_FORMAT_INSTRUCTION`, case **Schémas UML** (activée par défaut, mémorisée en `localStorage`) dans le lecteur de dictée (`cours.html`, `js/app-cours.js`), garde `findSafeSplitBoundary` pour ne pas couper un bloc ```` ```mermaid ```` lors du découpage IA, et injection dans l’assistant, le chat contextuel, les résumés et les corrections TD.
  - **Correctif persistance dictée (`js/app-cours.js`)** : `persistTranscriptSession(sessionStore, { removeIfEmpty = false })` ne supprime plus le brouillon `localStorage` lors d’un `pagehide`/`visibilitychange`/`onBeforeCourseLeave` quand `sessionStore` est vide en mémoire (seule la suppression explicite d’un passage passe `{ removeIfEmpty: true }`).
  - **Blocs pliables pour images et tableaux Markdown (`js/common.js`, `css/markdown.css`, `js/export-doc.js`)** : les images autonomes (`![alt](url)`) et tableaux GFM sont encapsulés dans `<details class="md-collapsible" open>` avec le même style visuel que `.em-diagram` (`▾` / `▸`, `IMAGE · <légende>`, `TABLEAU · <C> col. × <L> lignes`), automatiquement dépliés lors de l’impression PDF puis restaurés après impression.
- **Vérification / Garde-fous** : Tests unitaires ajoutés dans `tests/core.test.js` (`node tests/critical.test.js` OK), `node --check` sur tous les fichiers JS modifiés, vérification HTTP sur `127.0.0.1:8744` (`Cache-Control: public, max-age=604800, immutable` sur `/vendor/mermaid/mermaid.min.js`) et vérification Chromium headless via Playwright (lazy-load, rendu des 4 types UML, erreur syntaxique, bascule `Code`, modale `⤢`, changement de thème clair/sombre, menu `◇ UML ▾`, zéro requête externe).

#### Fiabilisation RAG, bascules Gemini, autosave 15 s & hygiène console/logs
- **Date & référence** : `2026-12-22` · `developpement` (suite à l’analyse de `requetes.txt` et `serveur.log` de `main`)
- **Contexte** : Quatre anomalies relevées : `FOREIGN KEY constraint failed` pendant la vectorisation Ollama lors d’autosaves concurrents (`4×`), retries `503` répétés sur `gemini-3.6-flash` et timeouts `90 s` sur `gemini-3.1-flash-lite`, `404` bénins DevTools (`/.well-known/appspecific/com.chrome.devtools.json`), avertissements Chromium `[DOM] Password field is not contained in a form` sur `reglages.html`, et autosaves trop fréquents (`900 ms` / `800 ms` → `69` écritures disque sur une matinée).
- **Solution mise en place** :
  - `outils/rag_index.py` : insertion d’embeddings via `INSERT OR REPLACE ... SELECT id, content_hash, ... FROM chunks WHERE id = ? AND content_hash = ?` (ignore proprement les chunks recréés pendant le calcul Ollama sans interrompre le job) et comptage réel `cur.rowcount`.
  - `js/ai-gemini.js` : disjoncteur temporaire `3 min` après double `503` (`isModelInCooldown` / `markModelCooldown` / `clearModelCooldowns`) et timeout adaptatif `resolveTimeoutMs()` (`30 s` pour les appels légers interactifs, `90 s` pour `heavy`/reasoning).
  - `js/app-cours.js` : passage de l’autosave des notes (`NOTE_AUTOSAVE_DELAY_MS`) et du résumé (`RESUME_AUTOSAVE_DELAY_MS`) à `15 000 ms` (le flush à la navigation/fermeture/formatage reste actif).
  - `outils/serveur.py` : réponse `204` pour `/.well-known/appspecific/com.chrome.devtools.json` (comme `/favicon.ico`).
  - `reglages.html` : regroupement des 5 champs `type="password"` dans `<form id="settings-form" autocomplete="off" novalidate onsubmit="return false;">` avec `autocomplete="new-password"` et `type="button"` sur `#save-settings-btn`.
- **Vérification / Garde-fous** : Tests ajoutés dans `tests/test_rag_index.py` (`12/12` OK), `tests/ai-providers.test.js` et `tests/core.test.js` (`node tests/critical.test.js` OK).

### Version 3.9.0 (`2026-12-18`)

#### 1. Architecture multi-semestres et gestion des cycles / années (`EV-09`) & Plateforme modulaire multi-niveaux / multi-établissements (`EV-10`)
- **Date & référence** : `2026-12-18` · `3.9.0`
- **Contexte** : Le dossier `S7-2026-2027/`, les libellés d'interface, le filtrage des groupes/électifs d'emploi du temps, les matières de départ et les prompts IA étaient liés au Semestre 7 de l'École Centrale Casablanca.
- **Solution mise en place** :
  - **Moteur multi-semestres & profils (`js/workspace-config.js`, `outils/workspace_config.py`)** : gestion des semestres/cycles (`semesters`, `activeSemesterId`), migration transparente sans perte de l'existant S7, création/bascule/archivage/suppression de semestres, 5 modèles d'établissements intégrés (`ecc-ingenieur`, `universite-licence-master`, `cpge-prepa`, `lycee-general`, `generique`), assistant de configuration initiale et export/import de packs JSON expurgés de toute donnée personnelle ou clé API.
  - **Isolation des données (`js/db.js`, `js/date-utils.js`)** : séparation des matières (`semesterId`, slugs uniques inter-semestres), des emplois du temps (`current` vs `semester::<id>`), des plans hebdomadaires et des exclusions sans incrémenter `DB_VERSION`, tout en gardant la compatibilité complète sans `EM_WORKSPACE`.
  - **Backend dynamique (`outils/serveur.py`, `outils/importer_cours.py`, `outils/search_index.py`, `outils/rag_index.py`, `outils/regenerer_donnees.py`)** : résolution dynamique du dossier racine par semestre, endpoints `GET /api/library` et `POST /api/semesters/init-dir`, recherche globale et index RAG SQLite isolés par semestre (avec `semester=all` optionnel).
  - **Import EDT modulaire (`js/edt-import.js`) & interface (`js/common.js`, `assistant.html`, `planning.html`, contrôleurs `app-*.js`)** : parseurs `.csv`, `.ics` (RFC 5545) et `.xlsx` tabulaire/grille, filtres de groupes configurables par regex, sélecteur de semestre et bandeau d'archive dans la barre supérieure, et prompts IA générés dynamiquement depuis le profil et le semestre actifs.
- **Vérification / Garde-fous** : Tests unitaires et HTTP dédiés dans `tests/test_workspace_multi_semester.py` et `tests/critical.test.js` (aucune modification de `data/` ou `S7-2026-2027/`).

---

### Version 3.7.0 (`2026-12-17`)

#### 1. Export imprimable / PDF et Markdown autonome des notes et résumés (`EV-04`)
- **Date & référence** : `2026-12-17` · `3.7.0`
- **Contexte** : Pouvoir imprimer ou enregistrer en PDF propre une fiche de résumé ou une note rédigée avec ses équations KaTeX rendues, sans la barre latérale ni l’interface d’édition, et pouvoir exporter un fichier `.md` autonome réutilisable hors plateforme.
- **Solution mise en place** :
  - **Module dédié `js/export-doc.js` (`window.EM_EXPORT`)** : génération de noms de fichiers assainis (`buildExportFilename`), assemblage de fichiers Markdown autonomes avec en-tête de métadonnées (`buildStandaloneMarkdown` + `downloadMarkdown`), rendu de l’en-tête d’impression échappé (`buildPrintHeaderHtml`) et orchestration d’impression (`preparePrintSession` / `triggerPrint`) avec titre de document temporaire pour le nom de PDF par défaut et restauration complète sur `afterprint`.
  - **Interface et intégration (`cours.html`, `js/app-cours.js`)** : ajout des boutons **`🖨 PDF` / `🖨 Imprimer / PDF`** et **`⬇ .md` / `⬇ Exporter .md`** sur les notes de cours et les résumés, bascule automatique depuis le mode édition vers l’aperçu KaTeX avant impression (avec retour automatique après impression), et prise en charge du raccourci natif `Ctrl+P` (`beforeprint` / `afterprint`, nettoyés dans `unmount()`).
  - **Feuille de style `@media print` (`css/style.css`)** : forçage du mode clair (même si le thème sombre est actif), masquage de toute la navigation/chrome/modales/assistant flottant, libération du défilement interne (`.scrollable-reader`) pour l’impression multi-pages et préservation des formules KaTeX (`.katex-display`), tableaux (`thead` répété), citations et blocs de code.
- **Vérification / Garde-fous** : Tests unitaires ajoutés dans `tests/critical.test.js` (`buildExportFilename`, `buildStandaloneMarkdown`, `buildPrintHeaderHtml`, `downloadMarkdown`, `triggerPrint` + restauration `afterprint`, intégration HTML/CSS).

---

### Version 3.6.0 (`2026-12-16`)

#### 2. Indicateur d’état du serveur local et lisibilité sur fenêtre étroite (`EV-05`)
- **Date & référence** : `2026-12-16` · `3.6.0`
- **Contexte** : Si le terminal du serveur local (`127.0.0.1`) est fermé en cours de session, les échecs de synchronisation `/api/state` ou d’accès aux notes disque restaient peu visibles ; sur fenêtre étroite, certains en-têtes, onglets et tableaux pouvaient aussi déborder.
- **Solution mise en place** :
  - **Suivi d’état dans `js/db.js`** : suivi de `online` / `offline` / `checking` et d’un drapeau `pendingSync` sur `pullFromServer`, `scheduleServerPush` et les appels `/api/notes*` / `/api/resumes*`, avec émission de `em:serverstatus` et fonction `checkServerConnection({ syncIfPending: true })` qui repousse automatiquement l’état IndexedDB vers `data/state.json` dès la reconnexion, sans jamais bloquer le mode hors ligne.
  - **Pastille discrète dans la barre supérieure (`js/common.js`, `css/style.css`)** : indicateur `#server-status-pill` (discret en vert lorsque connecté, visible en ambre « Hors ligne » / « Hors ligne · en attente » en cas de perte), clic pour retester la connexion, reconnexion automatique au retour sur l’onglet (`focus`/`visibilitychange`) et nettoyage propre dans `cleanupNavigation`.
  - **Lisibilité fenêtre étroite (`css/style.css`)** : adaptation responsive `<= 760px` / `<= 540px` (en-têtes repliables, barre d’onglets `.section-tabs` défilable horizontalement, `min-width: 0` sur les grilles/cartes et défilement horizontal sur les tableaux Markdown).
- **Vérification / Garde-fous** : Tests de non-régression ajoutés dans `tests/critical.test.js` (démarrage hors ligne, écriture IndexedDB avec `pendingSync`, reconnexion et flush `POST /api/state`, nettoyage des écouteurs).

#### 1. Recherche globale transversale (`EV-02`)
- **Date & référence** : `2026-12-16` · `3.6.0`
- **Contexte** : Le champ de recherche du menu latéral ne filtrait que les noms de matières et la recherche de dictée restait locale à un cours ; retrouver un théorème dans une note Markdown, un résumé ou un support imposait d’ouvrir plusieurs cours.
- **Solution mise en place** :
  - **Endpoint backend `GET /api/search` (`outils/serveur.py`)** : recherche insensible aux accents et multi-mots dans les matières, titres de cours, contenus de notes `.md` sur disque, résumés (disque + repli `state.json`) et supports de bibliothèque (`Cours`, `TD/TP`, `Corrections`, `Compléments`), avec extraction d’extraits contextualisés, compteurs par type et respect strict des exclusions (`deletedSubjectSlugs`, `excludedLibraryIds`, `excludedTdFiles`, `excludedCorrectionFiles`, `excludedComplementFiles`).
  - **Modale de recherche globale (`js/global-search.js`, `js/common.js`, `css/style.css`, pages HTML)** : raccourci clavier `Ctrl+K` / `Cmd+K` et bouton dédié dans la barre supérieure, filtres par type (`Tout`, `Matières`, `Cours`, `Notes`, `Résumés`, `Supports`), option de portée « Matière actuelle », résultats groupés par matière et par type avec surlignage insensible aux accents, navigation clavier (`↑`/`↓`/`↵`/`Échap`) et repli transparent sur la recherche locale IndexedDB hors ligne.
  - **Navigation directe vers une note (`js/app-cours.js`)** : prise en charge du paramètre `?note=<fichier>` lors du chargement initial et de la navigation SPA afin d’ouvrir directement la note correspondante.
- **Vérification / Garde-fous** : Tests unitaires et HTTP Python ajoutés dans `tests/test_global_search.py` et tests JS de non-régression dans `tests/critical.test.js`.

---

### Version 3.3.2 (`2026-12-15`)

#### 1. Fiabilisation de la dictée temps réel et navigateur (anti-coupures & bloc global auto-corrigé)
- **Date & référence** : `2026-12-15` · `3.3.2` (`c0de0d8`, `39a9471`)
- **Contexte** : Des coupures audio (~10 s) et des disparitions de segments déjà dictés pouvaient survenir lorsque le navigateur réinitialisait `e.results` sans passer par `onstart`, lorsque l’annulation d’écho/bruit (`echoCancellation`/`noiseSuppression`) coupait une voix de cours ou pendant les reconnexions WebSocket Gemini Live ; par ailleurs, le découpage forcé de Gemini Live pouvait laisser échapper des répétitions sur les retouches du mode `smart`.
- **Solution mise en place** :
  - **Dictée navigateur monotone (`js/dictation-transcript.js`)** : suivi des emplacements finalisés (`finalizedSlots`) dans `onResult` afin de ne jamais effacer un passage déjà acquis même si `e.results` se compacte ou rebascule un slot en provisoire ; relance micro étendue à 10 essais (`150 ms`) dans `js/app-cours.js`.
  - **Capture audio IA continue (`js/app-cours.js`)** : désactivation de `echoCancellation` et `noiseSuppression` (`autoGainControl: true`) pour Gemini Live et Gemini Audio / NVIDIA NIM, suppression de l’envoi prématuré de `audioStreamEnd` sur silence, et tampon circulaire client `liveAudioBacklog` (180 trames ≈ 15 s) rejoué dès `onSetupComplete`.
  - **Gemini Live en bloc global unique (`js/ai-gemini.js`, `js/dictation-transcript.js`, `js/app-cours.js`)** : configuration VAD officielle (`START_SENSITIVITY_HIGH`, `END_SENSITIVITY_HIGH`, `prefixPaddingMs: 300`, `silenceDurationMs: 600` avec repli auto sur code `1007`), file sérialisée `ws.onmessage` pour l’ordre des `Blob`, suppression des doublons `modelTurn` après `inputTranscription`, et fusion temps réel (`mergeLiveTranscriptText` + `upsertLiveSegment`) préservant les auto-corrections sur place (même plus courtes ou sur phrase brève).
- **Vérification / Garde-fous** : Tests unitaires ajoutés dans `tests/critical.test.js` (`onResult` monotone, `mergeLiveTranscriptText` / `upsertLiveSegment`, tampon 30 paquets, file ordonnée `Blob`, VAD setup message, `echoCancellation: false` / `noiseSuppression: false`) et suite Python complète (`21` tests OK).

---

### Version 3.3.0 (`2026-12-15`)

#### 1. Dictée vocale en streaming temps réel via Gemini Live API (`EV-12`)
- **Date & référence** : `2026-12-15` · `3.3.0`
- **Contexte** : `EV-06` découpait l’audio en tranches WAV de 15–30 s soumises aux quotas journaliers RPD de `:generateContent`. Les modèles Gemini Live (`gemini-transcribe-live-1`, `gemini-3.5-transcribe-live`) disposent d’un RPM/RPD illimité et transcrivent en flux continu sans coupure entre tranches.
- **Solution mise en place** :
  - Ajout de l’encodage PCM 16 kHz mono base64 (`float32ToPcm16Base64`), de l’état intermédiaire (`setInterim`, `commitLiveFinal`) et du dédupliqueur de flux cumulatif (`extractLiveDelta`) dans `js/dictation-transcript.js` afin d’éviter toute répétition d’un segment à l’autre.
  - Ajout du client WebSocket `openLiveTranscribeSession()` (`v1beta` `BidiGenerateContent`) dans `js/ai-gemini.js`, gérant le tampon avant `setupComplete`, les messages `string`/`Blob`/`ArrayBuffer`, les événements `interimInputTranscription`/`inputTranscription`/`goAway`, et la rétrogradation automatique `classifyLiveCloseReason()` + `pickNextLiveFallbackModel()` (bascule immédiate sur `429`/indisponibilité, 1 retry avant bascule sur `503`, reconnexion sur `goAway`).
  - Ajout du moteur **`⚡ Gemini Live (streaming)`** dans `cours.html` / `js/app-cours.js` avec capture `AudioContext` + Hybrid VAD (`audioStreamEnd` sur silence) et réglages `gemini_live_model` / `gemini_live_mode` (`smart` ou `verbatim`) dans `assistant.html` / `js/app-assistant.js`.

#### 2. Clôture explicite de session dictée (`⏹ Arrêter` / `🎙 Nouvelle dictée`)
- **Date & référence** : `2026-12-15` · `3.3.0`
- **Contexte** : Mettre en pause conservait indéfiniment la session en cours ; passer à une nouvelle prise de notes nécessitait de supprimer manuellement la transcription.
- **Solution mise en place** :
  - Ajout de l’état persistant `ended` (`isEnded()`, `markEnded()`) dans `js/dictation-transcript.js`, du bouton **`⏹ Arrêter`** dans `cours.html`, et du basculement vers **`🎙 Nouvelle dictée`** dans `js/app-cours.js` (les passages terminés restent consultables/insérables avant de démarrer la session suivante, avec confirmation s’il reste du texte non inséré).
- **Vérification / Garde-fous** : Couvert par `tests/critical.test.js` (`float32ToPcm16Base64`, `extractLiveDelta`, `isEnded`/`markEnded`, protocole `BidiGenerateContent`, simulation WebSocket avec `Blob`, `classifyLiveCloseReason` et `pickNextLiveFallbackModel`) et `python -m unittest discover -s tests -p "test_*.py"`.

---

### Version 3.2.0 (`2026-12-15`)

#### 1. Navigation fluide inter-pages sans rechargement (`EV-01`)
- **Date & référence** : `2026-12-14` · `developpement`
- **Contexte** : La navigation intra-page sans rechargement existait déjà pour les sections/matières sur `matiere.html` et les chapitres sur `cours.html`, mais passer entre les vues principales (`index.html` ↔ `matiere.html` ↔ `cours.html` ↔ `planning.html` ↔ `assistant.html` ↔ `matiere-nouvelle.html`) déclenchait encore un rechargement complet, réinitialisant la barre latérale et l’assistant flottant.
- **Solution mise en place** :
  - Ajout du routeur client léger `js/router.js` (`window.EM_ROUTER`) : interception déléguée des clics primaires simples sur les liens internes (hors `Ctrl`/molette, `_blank`, `download`, `data-no-spa`, `lecteur.html`, liens externes et protocole `file://`), récupération et mise en cache des gabarits HTML (`<main>` et modales `[data-page-modal]`), chargement paresseux unique des scripts manquants, gestion centralisée de l’historique (`pushState` / `replaceState` / `popstate`), transition visuelle via `document.startViewTransition()` (et `@view-transition` CSS en repli) dans le respect de `prefers-reduced-motion`, et routage du focus vers `<main>` pour l’accessibilité.
  - Persistance de la barre latérale via `EM_COMMON.ensureSidebar()` et `setRoute()` dans `js/common.js` : le DOM de `#sidebar-mount`, le champ de recherche de matières et les positions de défilement sont conservés entre pages, avec bascule propre du panneau matière et réinitialisation du favicon dynamique (`EM_COMMON.resetFavicon()`).
  - Refactorisation des contrôleurs de pages (`app-dashboard.js`, `app-matiere.js`, `app-cours.js`, `app-planning.js`, `app-assistant.js`, extraction de `app-matiere-nouvelle.js`) en IIFE avec cycle de vie `mount` / `unmount` / `beforeLeave` / `onSamePageNavigate`, nettoyage complet des écouteurs (`beforeunload`), minuteurs et éditeur CodeMirror (`EnhancedMathEditor.destroy()`).
  - Synchronisation de l’assistant flottant (`js/context-chat.js`) sur l’événement `em:pagechange` : masquage automatique sur `assistant.html`, conservation de l’état et rafraîchissement du contexte/observateur `#week-range` sur les autres vues.
- **Vérification / Garde-fous** : Tests unitaires ajoutés dans `tests/critical.test.js` (`EM_COMMON.ensureSidebar`, `EM_ROUTER.canInterceptLink`, cycle de vie `beforeLeave`/`unmount`/`mount`/`onSamePageNavigate`, `popstate`, clics modifiés, protocole `file://`) et exécution complète de `node tests/critical.test.js` et `python -m unittest`.

#### 2. Transcription audio IA multi-fournisseurs (`EV-06`)
- **Date & référence** : `2026-12-14` · `developpement`
- **Contexte** : La reconnaissance vocale native du navigateur (`Web Speech API`) varie selon le moteur (Chrome vs Edge, absente sous Firefox) et déforme souvent les expressions mathématiques dictées à voix haute. Par ailleurs, l’édition inline pendant l’enregistrement et la réinsertion après reprise nécessitaient d’éviter les écrasements et doublons, et le bandeau live devait rester sous la liste sans perturber le défilement.
- **Solution mise en place** :
  - Ajout d’un sélecteur de moteur dans `cours.html` (`#record-engine-select` : *Navigateur*, *Gemini Audio*, *NVIDIA NIM*), mémorisé en `localStorage`.
  - Capture micro par tranches `MediaRecorder` autonomes avec détection de silence (`AnalyserNode`, coupe entre phrases de 15 à 30 s) et saut automatique des tranches silencieuses (`computePcmRms` / `prepareAudioChunk`) dans `js/app-cours.js` et `js/dictation-transcript.js` (`downsampleTo16k`, `encodeWavFromPcm16`, `blobToWavBlob`, `blobToBase64`, `addCommittedSegment`).
  - Ajout de `EM_GEMINI.transcribeAudio` dans `js/ai-gemini.js` (via `inlineData` audio base64), spécialisation des modèles Gemini par tâche (`gemini_model`, `gemini_audio_model`, `gemini_heavy_model` pour résumés/QCM/TD), bascule automatique sur `503`/`429` (`FALLBACK_CHAIN`), bouton rapide `⚡ Modèle conseillé` dans le chat (`js/app-assistant.js`) et ajout de `EM_NVIDIA.transcribeAudio` dans `js/ai-nvidia.js` (relais JSON vers `POST /api/nvidia/audio` dans `outils/serveur.py`, qui appelle **NVIDIA Riva gRPC** sur `grpc.nvcf.nvidia.com:443` via `nvidia-riva-client`), avec réglage du modèle ASR ou `function-id` NVCF (`openai/whisper-large-v3`, `nvidia/canary-1b-asr`, `nvidia/parakeet-ctc-1.1b-asr`) dans `assistant.html` / `js/app-assistant.js`.
  - Placement du bandeau live sous la liste, conservation de la position de scroll quand l’utilisateur remonte dans l’historique, préservation des corrections inline en cours de dictée et suivi incrémental (`inserted`) évitant les doublons lors des insertions successives.
- **Vérification / Garde-fous** : Tests unitaires ajoutés dans `tests/critical.test.js` (`encodeWavFromPcm16`, `computePcmRms`, `addCommittedSegment`, `EM_GEMINI.transcribeAudio`, routage/bascule `503`/`429`, `EM_NVIDIA.transcribeAudio`, préservation d’édition et `onlyUninserted`) et dans `tests/test_serveur_logging.py` (`resolve_nvidia_asr_function_id` et `_handle_nvidia_audio_proxy` avec `riva.client` mocké).

#### 3. Correctif d’empilement de la barre supérieure au défilement (`css/style.css`)
- **Date & référence** : `2026-12-14` · `developpement`
- **Contexte** : L’attribution de `view-transition-name: app-sidebar` directement sur `#sidebar-mount` créait un contexte d’empilement sur le conteneur parent de `.app-topbar`, rendant son `z-index: 80` inopérant face à `.main` lors du défilement vertical.
- **Solution mise en place** : Déplacement de `view-transition-name: app-sidebar` sur `.navigation-panels` et ajout de `position: relative; z-index: 1;` sur `.main`.

#### 4. Persistance des résumés sur disque (`resumes/`) et protection contre les réponses vides Gemini
- **Date & référence** : `2026-12-15` · `3.2.0`
- **Contexte** : Les notes de cours étaient déjà enregistrées en `.md` dans `S7-2026-2027/<Matière>/notes/`, alors que les résumés n’existaient que dans IndexedDB / `data/state.json`. De plus, un modèle de raisonnement Gemini (`gemini-4-hydrogen`) pouvait consommer le budget de tokens dans sa réflexion interne (`thought: true`) et renvoyer un texte utile vide sans lever d’erreur.
- **Solution mise en place** :
  - Ajout de `resolve_course_resume_location()`, `sync_resumes_to_disk()`, `GET /api/resumes/read` et `POST /api/resumes/save` dans `outils/serveur.py` : chaque résumé non vide est persisté dans `S7-2026-2027/<Matière>/resumes/<Titre du cours>.md`, et les résumés déjà présents dans `data/state.json` sont matérialisés au démarrage sans écraser les fichiers existants.
  - Exposition de `EM_DB.readCourseResume` / `EM_DB.saveCourseResume` (`js/db.js`) et synchronisation bidirectionnelle dans `initResumeTab()` (`js/app-cours.js`), avec passage à `maxTokens: 4096` lors de la génération IA et refus d’écrasement si la réponse est vide.
  - Filtrage des parts `thought: true` et rejet explicite des réponses textuelles vides dans `requestGeminiOnce()` (`js/ai-gemini.js`).
- **Vérification / Garde-fous** : Tests unitaires `test_resume_disk_endpoints_and_backfill` dans `tests/test_serveur_logging.py` et test Gemini `thought`/`MAX_TOKENS` dans `tests/critical.test.js`.

---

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
