# Évolutions futures d’EducMaths

Ce document regroupe les idées, chantiers à venir et pistes d’évolution technique ou fonctionnelle avant leur implémentation.

- Une fois une évolution réalisée et vérifiée, consigne son historique (contexte, solution, tests) dans le [Registre des améliorations](registre-ameliorations.md) et mets à jour son statut ici (ou archive-la).

## Légende

| Statut | Signification |
|---|---|
| `À l'étude` | Idée identifiée, périmètre ou approche technique à préciser |
| `Planifié` | Périmètre validé, prêt à être développé |
| `En cours` | Implémentation démarrée sur `developpement` |
| `Livré` | Terminé et consigné dans `docs/registre-ameliorations.md` |

| Priorité | Signification |
|---|---|
| `P1` | Prioritaire (impact fort sur le quotidien ou suite logique immédiate) |
| `P2` | Utile (confort, révision ou productivité) |
| `P3` | Exploration (confort avancé ou amélioration progressive) |

---

## Vue d’ensemble (pistes initiales à prioriser)

> Les éléments ci-dessous constituent une base de départ cohérente avec l’architecture actuelle ; ils peuvent être ajustés, réordonnés ou remplacés librement selon les besoins.

| ID | Évolution | Statut | Priorité | Zone principale |
|---|---|---|---|---|
| `EV-01` | Navigation fluide entre toutes les pages de la plateforme | `Livré` | `P1` | `js/router.js`, `js/common.js`, contrôleurs `app-*.js`, pages HTML |
| `EV-02` | Recherche globale transversale (matières, cours, notes, supports) | `Livré` | `P1` | `js/global-search.js`, `js/common.js`, `js/app-cours.js`, `outils/serveur.py`, `css/style.css` |
| `EV-03` | Plan de révision ciblé et rappels avant examens | `Livré` | `P2` | `js/stats.js`, `js/app-dashboard.js`, `js/app-planning.js` |
| `EV-04` | Export imprimable / PDF des notes et résumés avec formules KaTeX | `Livré` | `P2` | `js/export-doc.js`, `js/app-cours.js`, `cours.html`, `css/style.css` |
| `EV-05` | Indicateur d’état du serveur local (connexion / hors ligne) | `Livré` | `P3` | `js/common.js`, `js/db.js`, `css/style.css` |
| `EV-06` | Transcription audio IA multi-fournisseurs (Gemini Audio & NVIDIA NIM ASR) | `Livré` | `P1` | `cours.html`, `assistant.html`, `js/dictation-transcript.js`, `js/ai-gemini.js`, `js/ai-nvidia.js`, `js/app-cours.js`, `outils/serveur.py` |
| `EV-07` | Support des modèles IA locaux (Ollama / LM Studio) | `À l'étude` | `P2` | `js/ai-providers.js`, `assistant.html`, `docs/modeles-locaux.md` |
| `EV-08` | Transcription vocale hors ligne en local (Whisper / faster-whisper) | `À l'étude` | `P3` | `outils/serveur.py`, `js/app-cours.js` |
| `EV-09` | Architecture multi-semestres et gestion des cycles / années (S7 → S8…) | `Livré` | `P1` | `js/workspace-config.js`, `js/db.js`, `js/common.js`, `outils/workspace_config.py`, `outils/serveur.py`, `outils/importer_cours.py` |
| `EV-10` | Plateforme modulaire multi-niveaux et multi-établissements (profils configurables) | `Livré` | `P1` | `js/workspace-config.js`, `js/common.js`, `js/edt-import.js`, `assistant.html`, `planning.html`, `outils/regenerer_donnees.py` |
| `EV-11` | Version hébergeable avec base de données et authentification (multi-utilisateurs / HTTPS) | `À l'étude` | `P2` | `js/db.js`, backend API / BDD, authentification, déploiement HTTPS |
| `EV-12` | Dictée vocale en streaming temps réel via Gemini Live API (`WebSocket`) | `Livré` | `P1` | `js/ai-gemini.js`, `js/dictation-transcript.js`, `js/app-cours.js`, `cours.html`, `assistant.html`, `js/app-assistant.js` |
| `EV-13` | RAG hybride local (SQLite FTS5 BM25 + embeddings Ollama / Gemini) | `Livré` | `P1` | `outils/rag_index.py`, `outils/serveur.py`, `js/rag-client.js`, `js/context-chat.js`, `js/app-assistant.js`, `assistant.html` |
| `EV-14` | Routeur IA local & modèles spécialisés par tâche (Ollama → LLM experts) | `À l'étude` | `P2` | `outils/serveur.py`, `js/ai-providers.js`, `js/context-chat.js`, `js/app-assistant.js`, `assistant.html` |

---

## Fiches détaillées

### `EV-01` — Navigation fluide entre toutes les pages de la plateforme
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : La navigation intra-page sans rechargement est désormais en place pour les sections et matières sur `matiere.html` ainsi que pour les chapitres sur `cours.html`. En revanche, passer d’une page à une autre (`index.html` ↔ `matiere.html` ↔ `cours.html` ↔ `planning.html` ↔ `assistant.html`) déclenche encore un rechargement complet.
- **Objectif** : Réduire le clignotement et préserver l’état de la barre latérale ou de l’assistant flottant lors des transitions entre vues principales.
- **Pistes techniques** :
  - Évaluer une transition CSS View Transitions (`@view-transition`) pour un premier palier sans complexité JS, ou un routeur léger qui remplace `<main>` et charge dynamiquement le contrôleur de page tout en gardant le modèle statique sans bundler.
- **Critères de validation** : Conservation de l’historique navigateur (`popstate`), absence de fuite d’écouteurs d’événements et maintien des clics modifiés (`Ctrl`/molette).

### `EV-02` — Recherche globale transversale
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : Le champ de recherche actuel du menu latéral filtre uniquement les noms de matières, et la recherche de la dictée reste locale à un cours. Retrouver un théorème précis dans une note ou un support demande d’ouvrir plusieurs cours.
- **Objectif** : Permettre de rechercher en un seul point dans les titres de cours, le contenu des notes Markdown, les résumés et les noms de supports (`Cours`, `TD/TP`, `Corrections`, `Compléments`).
- **Pistes techniques** :
  - Endpoint léger côté `outils/serveur.py` (ou indexation en mémoire côté client des résumés + interrogation des notes `.md` sur disque) accessible via une modale ou raccourci clavier (`Ctrl+K`).
- **Critères de validation** : Résultats groupés par matière et type, navigation directe vers la note ou le document correspondant, respect des exclusions de bibliothèque.

### `EV-03` — Plan de révision ciblé et suivi avant examens
- **Statut** : `Livré` · **Priorité** : `P2`
- **Contexte / besoin** : Les scores des QCM, l’avancement des chapitres et les dates d’examens existent déjà séparément dans `stats.js` et `planning.html`.
- **Objectif** : Mettre en avant automatiquement les chapitres à revoir en priorité selon la proximité de l’examen et les résultats de maîtrise.
- **Pistes techniques** :
  - Calcul d’un score de priorité dans `js/stats.js` et affichage d’une carte d’actions recommandées sur l’accueil (`index.html`) ou l’emploi du temps (`planning.html`).
- **Critères de validation** : Cohérence avec les dates locales (`EM_DATE`), absence d’impact sur les données existantes et tests unitaires dans `tests/critical.test.js`.

### `EV-04` — Export imprimable des notes et résumés
- **Statut** : `Livré` · **Priorité** : `P2`
- **Contexte / besoin** : Pouvoir imprimer ou enregistrer en PDF propre une fiche de résumé ou une note rédigée avec ses équations KaTeX rendues.
- **Objectif** : Offrir un bouton d’export/impression propre qui masque la navigation latérale et conserve la mise en page des formules, tableaux et blocs de code.
- **Pistes techniques** :
  - Feuille de style `@media print` dans `css/style.css` ciblant le conteneur de prévisualisation actif (`.markdown-body`) et option d’export `.md` autonome depuis `js/app-cours.js`.
- **Critères de validation** : Rendu lisible en mode clair à l’impression avec formules KaTeX intactes.

### `EV-05` — Indicateur d’état du serveur local (connexion / hors ligne)
- **Statut** : `Livré` · **Priorité** : `P3`
- **Contexte / besoin** : Le serveur local écoute strictement sur `127.0.0.1`, mais si le terminal du serveur est fermé en cours de session, les échecs de synchronisation ou la perte de connexion restent peu visibles dans l’interface.
- **Objectif** : Afficher un indicateur discret lorsque le serveur local (`127.0.0.1`) ne répond plus et améliorer la lisibilité de l’interface sur fenêtre étroite.
- **Pistes techniques** :
  - Retour visuel sur les appels `EM_DB` en échec dans `js/common.js` / `js/db.js` et ajustements CSS ciblés dans `css/style.css`.
- **Critères de validation** : Aucun blocage en utilisation locale hors ligne (mode lecture IndexedDB préservé).

### `EV-06` — Transcription audio IA multi-fournisseurs (Gemini Audio & NVIDIA NIM ASR)
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : La Web Speech API dépend entièrement du navigateur (Google sous Chrome, Microsoft sous Edge, absente sous Firefox) et déforme souvent les termes mathématiques ou techniques.
- **Objectif** : Permettre à l’étudiant de choisir un moteur IA fiable (Gemini Audio via `inlineData` ou NVIDIA Riva gRPC `grpc.nvcf.nvidia.com:443` avec `openai/whisper-large-v3`, `nvidia/canary-1b-asr`, `nvidia/parakeet-ctc-1.1b-asr`) directement depuis le lecteur dictée, tout en gardant la dictée navigateur en option rapide.
- **Pistes techniques** :
  - Capture micro `MediaRecorder` par tranches autonomes de 15 s encodées en WAV 16 kHz mono dans `js/dictation-transcript.js`, appel `EM_GEMINI.transcribeAudio` / `EM_NVIDIA.transcribeAudio`, passerelle Riva gRPC `/api/nvidia/audio` (`nvidia-riva-client`) dans `outils/serveur.py` et réglage du modèle ASR dans `assistant.html`.
- **Critères de validation** : Tests unitaires JS (`encodeWavFromPcm16`, `addCommittedSegment`, `EM_GEMINI.transcribeAudio`, `EM_NVIDIA.transcribeAudio`) et Python (`/api/nvidia/audio`).

### `EV-07` — Support des modèles IA locaux (Ollama / LM Studio)
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : Pouvoir exécuter le chat, les résumés, les QCM et la mise en forme de notes entièrement en local, sans quota ni coût API, en complément des guides déjà rédigés dans [Modèles locaux : Ollama et LM Studio](modeles-locaux.md).
- **Objectif** : Intégrer un fournisseur `local` compatible OpenAI (`http://127.0.0.1:11434/v1` ou `:1234/v1`) dans `js/ai-providers.js` et les Réglages de `assistant.html`.
- **Pistes techniques** :
  - Client JS léger (ou relais via `outils/serveur.py` si CORS bloqué), sélection d’URL locale et du nom de modèle, et tests de non-régression dans `tests/critical.test.js`.
- **Critères de validation** : Appels chat/résumé/mise en forme fonctionnels hors ligne avec Ollama ou LM Studio.

### `EV-08` — Transcription vocale hors ligne en local (Whisper / faster-whisper)
- **Statut** : `À l'étude` · **Priorité** : `P3`
- **Contexte / besoin** : Offrir une dictée 100 % gratuite, illimitée et hors ligne pour les postes disposant d’un GPU (ou d’un CPU suffisamment rapide avec des modèles légers quantifiés).
- **Objectif** : Ajouter une option « Whisper local » dans le sélecteur de moteur du lecteur dictée, s’appuyant sur le même flux WAV 16 kHz par tranches déjà en place.
- **Pistes techniques** :
  - Endpoint local optionnel dans `outils/serveur.py` délégant à `faster-whisper` (ou `whisper.cpp`), avec détection gracieuse si la dépendance n’est pas installée.
- **Critères de validation** : Transcription locale fonctionnelle sans accès Internet et dégradation propre si le moteur n’est pas installé.

### `EV-09` — Architecture multi-semestres et gestion des cycles / années (S7 → S8…)
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : Le dossier `S7-2026-2027/`, les dates de rentrée (`js/app-dashboard.js`), les matières initiales (`js/data-subjects.js`), l’emploi du temps (`js/data-schedule.js`) et les prompts IA (`js/app-assistant.js`, `js/app-cours.js`, `js/app-planning.js`) sont aujourd’hui codés en dur pour le Semestre 7. Passer au S8 ou à une nouvelle année impose sinon de tout dupliquer ou réécrire manuellement.
- **Objectif** : Permettre de créer, basculer et archiver plusieurs semestres ou cycles (S7, S8, années suivantes) directement depuis l’interface, avec adaptation automatique de l’en-tête, des dates, des dossiers de supports, de l’emploi du temps et du contexte IA, sans perdre les données des périodes précédentes.
- **Pistes techniques** :
  - Modèle `semesters` + `activeSemesterId` dans `data/state.json` et `js/db.js`, avec migration automatique et sans perte des données S7 existantes.
  - Dossier de bibliothèque dynamique par période dans `outils/serveur.py` et `outils/importer_cours.py` (en remplacement de la constante `LIBRARY_DIR_NAME = "S7-2026-2027"`).
  - Sélecteur de période dans `js/common.js`, assistant de création de nouveau semestre/cycle (dates, matières, import EDT) et injection dynamique de la période active dans les prompts IA.
- **Critères de validation** : Migration transparente du S7 actuel, création d’un S8 opérationnel en quelques clics, consultation fluide des archives S7 et couverture par tests JS/Python.

### `EV-10` — Plateforme modulaire multi-niveaux et multi-établissements (profils configurables)
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : Les libellés d’interface (`js/common.js`, `js/app-dashboard.js`), le filtrage de groupes/électifs (`js/edt-import.js`, `outils/regenerer_donnees.py`), les matières initiales et le contexte pédagogique IA sont actuellement spécifiques au S7 de l’École Centrale Casablanca.
- **Objectif** : Rendre la plateforme entièrement modulaire pour passer facilement d’une classe ou d’une année à une autre — d’abord pour tous les niveaux et filières de l’école, puis pour **n’importe quelle école, université ou classe** — sans avoir à modifier le code source.
- **Pistes techniques** :
  - Profil d’espace de travail configurable (`workspaceProfile` : établissement, niveau/cycle, filière, structure des groupes, matières, persona IA) et packs/modèles JSON partageables (strictement sans données personnelles ni clés API).
  - Import d’emploi du temps modulaire reposant sur un parseur générique (CSV, Excel, ICS) complété par des adaptateurs optionnels par établissement.
  - Assistant de configuration initiale permettant d’adapter la plateforme à son niveau et à son programme en quelques minutes.
- **Critères de validation** : Aucune référence d’école ou de niveau codée en dur dans le cœur applicatif, instanciation autonome d’une nouvelle classe ou d’un autre établissement par configuration uniquement, et rétrocompatibilité complète avec le profil ECC existant.

### `EV-11` — Version hébergeable avec base de données et authentification (multi-utilisateurs / HTTPS)
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : Le serveur actuel (`outils/serveur.py`) est volontairement verrouillé sur `127.0.0.1` avec un fichier plat `data/state.json` sans authentification — sûr pour un usage individuel sur un seul ordinateur, mais inadapté à l’hébergement en ligne, à l’accès multi-appareils sécurisé (téléphone/tablette) ou au déploiement à l’échelle d’une promotion ou d’une école.
- **Objectif** : Proposer une architecture hébergeable en HTTPS dotée d’une base de connexion (comptes utilisateurs, authentification, rôles), d’une base de données persistante et d’un stockage de documents isolé par utilisateur ou espace de travail, tout en conservant la compatibilité avec le mode local autonome.
- **Pistes techniques** :
  - Abstraction de la couche de persistance (`js/db.js`) afin de communiquer indifféremment avec le serveur local ou une API backend hébergée.
  - Backend dédié (ex. FastAPI + PostgreSQL/SQLite) avec authentification sécurisée (mots de passe hachés Argon2/bcrypt ou SSO établissement, sessions `HttpOnly`, protection CSRF, isolation stricte par compte/classe), stockage cloisonné des notes et PDF, et conteneurisation (Docker + reverse proxy HTTPS type Caddy ou Nginx).
  - Outil d’import/migration d’un profil local (`data/state.json` + bibliothèque de cours) vers un compte hébergé.
- **Critères de validation** : Accès HTTPS sécurisé depuis ordinateur et mobile, isolation vérifiée des données et clés API entre utilisateurs, migration sans perte d’un profil local vers le serveur hébergé, et tests automatisés d’authentification et d’autorisation.

> [!NOTE]
> Ces trois chantiers forment une progression naturelle : **`EV-09`** (multi-semestres et cycles) → **`EV-10`** (modularité multi-niveaux et multi-établissements) → **`EV-11`** (hébergement, base de données et authentification).

### `EV-12` — Dictée vocale en streaming temps réel via Gemini Live API (`WebSocket`)
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : `EV-06` découpe l’audio en tranches WAV de 15–30 s envoyées à `:generateContent` (plafonné par le quota RPD), alors que les modèles Live (`gemini-transcribe-live-1` / `gemini-3.5-transcribe-live`) offrent un RPM/RPD illimité et une transcription en direct sans coupure entre tranches.
- **Objectif** : Proposer un moteur **⚡ Gemini Live (streaming)** en temps réel via WebSocket `v1beta` (`BidiGenerateContent`) avec affichage progressif des hypothèses intermédiaires (`interimInputTranscription`), validation par phrase horodatée (`inputTranscription`), Hybrid VAD (`audioStreamEnd` sur silence) et renouvellement automatique de session.
- **Pistes techniques** :
  - Encodage PCM 16 kHz mono continu (`float32ToPcm16Base64`) + `setInterim` / `commitLiveFinal` dans `js/dictation-transcript.js`.
  - Connecteur WebSocket `openLiveTranscribeSession` dans `js/ai-gemini.js` avec bascule vers `gemini-3.5-transcribe-live` si nécessaire et décodage `string` / `Blob` / `ArrayBuffer`.
  - Intégration dans `cours.html` / `js/app-cours.js` et réglages (`gemini_live_model`, `gemini_live_mode`) dans `assistant.html` / `js/app-assistant.js`.
- **Critères de validation** : Tests unitaires dans `tests/critical.test.js` (`float32ToPcm16Base64`, `setInterim`/`commitLiveFinal`, construction/parsing des messages `BidiGenerateContent`, et simulation `WebSocket` avec `Blob`) + essai micro en direct sur un cours.

### `EV-13` — RAG hybride local (SQLite FTS5 BM25 + embeddings Ollama / Gemini)
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : L’envoi direct d’un PDF entier ne couvre qu’un seul chapitre à la fois, consomme beaucoup de tokens et ne permet pas de rechercher transversalement dans l’ensemble d’une matière ou du semestre (cours, TD, corrections, notes `.md`, résumés `.md`).
- **Objectif** : Indexer localement et incrémentalement `S7-2026-2027/` dans `data/rag_index.sqlite`, combiner recherche lexicale BM25 (FTS5 sans accents) et embeddings locaux Ollama (`nomic-embed-text`) ou Gemini (`gemini-embedding-001`) via Reciprocal Rank Fusion (RRF), et afficher les sources cliquables dans l’assistant flottant et dans `assistant.html`.
- **Pistes techniques** :
  - Moteur autonome `outils/rag_index.py` (extraction PDF `pymupdf`/`pypdf`, découpage Markdown par titres, garde de couverture ≥ 50 %, plafond de diversité par document, reprise incrémentale).
  - Endpoints `/api/rag/status`, `/api/rag/search`, `/api/rag/reindex` dans `outils/serveur.py` + client `js/rag-client.js` et sélecteur de portée (`Cours actuel` / `Cette matière` / `Tout le S7`).
- **Critères de validation** : Tests unitaires Python (`tests/test_rag_index.py`) et JS (`tests/critical.test.js`), et vectorisation complète vérifiée en local sur `main` via Ollama `nomic-embed-text`.

### `EV-14` — Routeur IA local & modèles spécialisés par tâche (Ollama → LLM experts)
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : Toutes les requêtes (définition rapide, reformulation, démonstration mathématique complexe, correction de TD, synthèse multi-chapitres) passent aujourd’hui par le même modèle principal ou nécessitent un choix manuel dans les réglages, ce qui consomme inutilement les quotas des grands modèles pour des tâches simples.
- **Objectif** : Intercaler une couche légère de **routage intelligent en local** (via un petit modèle Ollama) capable d’analyser la demande avant d’appeler les grands LLM cloud, afin de choisir automatiquement le bon niveau de modèle (*rapide* vs *expert*), décider s’il faut interroger le RAG (et reformuler la requête de recherche), et déléguer certaines sous-tâches à de petits modèles locaux spécialisés (ex. lecture vocale / TTS locale, classification, reformulation rapide).
- **Pistes techniques** :
  - Endpoint local optionnel (ex. `/api/router/classify` dans `outils/serveur.py` appelant un petit modèle Ollama en sortie JSON structurée, avec timeout court et repli transparent si Ollama est arrêté).
  - Règles de routage configurables dans `js/ai-providers.js` et `assistant.html` : mappage `simple` → modèle rapide (`flash-lite` / Groq), `expert` (démonstration, TD, synthèse) → modèle lourd (`gemini_heavy_model` / Claude / GPT-OSS 120B), + option de réécriture de requête RAG avant `/api/rag/search`.
  - Architecture extensible par « couches » pour brancher ultérieurement d’autres spécialistes locaux (TTS/lecteur vocal, réviseur de flashcards) sans alourdir le cœur applicatif.
- **Critères de validation** : Temps de décision local < 500 ms (ou bypass immédiat si Ollama indisponible), transparence dans l’interface (badge discret indiquant le modèle/mode choisi), zéro blocage hors-ligne et tests unitaires Python/JS dédiés.

---

## Corrections & refactorisations techniques

> Ces chantiers internes améliorent les performances, la fiabilité et la maintenabilité sans changer le périmètre fonctionnel (et ne font donc pas évoluer la version majeure/mineure à eux seuls).

| ID | Chantier technique | Statut | Zone principale |
|---|---|---|---|
| `TECH-01` | Stockage local SQLite (`data/educmaths.sqlite`) + externalisation des pièces jointes base64 sur disque (`data/attachments/`) | `Livré` | `outils/state_store.py`, `outils/serveur.py`, `js/db.js`, `js/app-cours.js` |
| `TECH-02` | Modularisation de `outils/serveur.py` en modules dédiés par responsabilité | `Livré` | `outils/serveur.py`, `outils/search_index.py`, `outils/ai_proxy.py`, `outils/log_utils.py` |

### `TECH-01` — Persistance locale SQLite & externalisation des pièces jointes base64
- **Contexte** : `data/state.json` atteignait > 10 Mo sur une seule ligne (dont ~96 % de pièces jointes TD encodées en base64), obligeant à réécrire tout le fichier à chaque micro-modification et ralentissant le chargement du corpus de recherche.
- **Objectif** : Sortir les fichiers binaires (TD et pièces jointes) vers `data/attachments/` sur disque, basculer la persistance d’état vers une base SQLite locale WAL (`data/educmaths.sqlite`) avec migration automatique sans perte depuis `data/state.json` (sauvegarde `.migrated.bak`), et exposer des mises à jour granulaires (`/api/state/item`, `/api/state/delete`, `/api/state/batch`) tout en conservant la compatibilité complète avec `/api/state`.

### `TECH-02` — Modularisation de `outils/serveur.py`
- **Contexte** : `outils/serveur.py` approche 2 000 lignes en combinant serveur HTTP, logs, état, notes/résumés, proxies IA/audio, recherche globale et RAG.
- **Objectif** : Découper les responsabilités dans des modules dédiés sous `outils/` tout en gardant `python outils/serveur.py` et la suite de tests 100 % rétrocompatibles.

---

## Ajouter une nouvelle proposition

Copie ce modèle pour noter une idée avant de lancer son implémentation :

```markdown
### `EV-XX` — Titre de l’évolution
- **Statut** : `À l'étude` · **Priorité** : `P1` / `P2` / `P3`
- **Contexte / besoin** : Pourquoi cette évolution est utile ?
- **Objectif** : Quel comportement attendu pour l’utilisateur ?
- **Pistes techniques** : Modules concernés, contraintes éventuelles (offline, sans CDN, compatibilité statique).
- **Critères de validation** : Comment vérifier que c’est terminé et sans régression ?
```
