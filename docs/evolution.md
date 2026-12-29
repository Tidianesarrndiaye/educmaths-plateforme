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
| `Personnalisation` | Idées à forte valeur ajoutée / spécifiques à un déploiement établissement ou commercial (activables selon l’installation, non prioritaires pour le cœur produit) |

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
| `EV-07` | Support des modèles IA locaux (Ollama / LM Studio) | `Livré` | `P2` | `js/ai-local.js`, `js/ai-providers.js`, `outils/ai_proxy.py`, `reglages.html`, `docs/modeles-locaux.md` |
| `EV-08` | Transcription vocale hors ligne en local (Whisper / faster-whisper) | `À l'étude` | `P3` | `outils/serveur.py`, `js/app-cours.js` |
| `EV-09` | Architecture multi-semestres et gestion des cycles / années (S7 → S8…) | `Livré` | `P1` | `js/workspace-config.js`, `js/db.js`, `js/common.js`, `outils/workspace_config.py`, `outils/serveur.py`, `outils/importer_cours.py` |
| `EV-10` | Plateforme modulaire multi-niveaux et multi-établissements (profils configurables) | `Livré` | `P1` | `js/workspace-config.js`, `js/common.js`, `js/edt-import.js`, `assistant.html`, `planning.html`, `outils/regenerer_donnees.py` |
| `EV-11` | Version hébergeable avec base de données et authentification (Vercel + Supabase + Cloudflare R2) | `Livré` | `P2` | `js/cloud-adapter.js`, `js/cloud-files.js`, `api/`, `supabase/`, `docs/hebergement-cloud.md` |
| `EV-12` | Dictée vocale en streaming temps réel via Gemini Live API (`WebSocket`) | `Livré` | `P1` | `js/ai-gemini.js`, `js/dictation-transcript.js`, `js/app-cours.js`, `cours.html`, `assistant.html`, `js/app-assistant.js` |
| `EV-13` | RAG hybride local (SQLite FTS5 BM25 + embeddings Ollama / Gemini) | `Livré` | `P1` | `outils/rag_index.py`, `outils/serveur.py`, `js/rag-client.js`, `js/context-chat.js`, `js/app-assistant.js`, `assistant.html` |
| `EV-14` | Routeur IA local & modèles spécialisés par tâche (Ollama → LLM experts) | `À l'étude` | `P2` | `outils/serveur.py`, `js/ai-providers.js`, `js/context-chat.js`, `js/app-assistant.js`, `assistant.html` |
| `EV-15` | Cartes mémoire avec répétition espacée (SM-2 / FSRS) | `Livré` | `P1` | `js/flashcards.js`, `js/db.js`, `js/stats.js`, `js/app-cours.js`, `index.html` |
| `EV-16` | Diagnostic des erreurs de QCM et micro-leçons ciblées | `Livré` | `P1` | `js/stats.js`, `js/quiz-diagnostic.js`, `js/app-cours.js`, `js/app-dashboard.js`, `cours.html`, `index.html` |
| `EV-17` | Interrogation orale (modèles locaux, TTS, Speech-to-Speech + évaluation IA) | `Livré` | `P2` | `js/ai-local.js`, `js/voice-engines.js`, `js/cours-oral.js`, `js/quiz-history.js`, `outils/ai_proxy.py`, `cours.html`, `reglages.html` |
| `EV-18` | Graphe de connaissances et prérequis à partir du RAG | `Livré` | `P2` | `outils/rag_index.py`, `outils/serveur.py`, `js/rag-client.js`, `js/knowledge-graph.js`, `js/app-dashboard.js`, `index.html` |
| `EV-19` | Simulateur d'examen chronométré et score prédictif | `À l'étude` | `P2` | `js/quiz-history.js`, `js/stats.js`, `cours.html` |
| `EV-20` | Mode tuteur socratique dans l'assistant | `À l'étude` | `P2` | `js/context-chat.js`, `js/app-assistant.js`, `js/ai-providers.js` |
| `EV-21` | PWA installable et synthèse vocale locale | `À l'étude` | `P3` | `index.html`, `js/common.js`, `js/ai-providers.js`, `docs/modeles-locaux.md` |
| `EV-22` | Tester la validité des clés API et afficher l’état des fournisseurs IA | `À l'étude` | `P2` | `assistant.html`, `js/app-assistant.js`, `js/ai-*.js` |
| `EV-23` | Indicateurs visuels de sauvegarde et synchronisation des autres réglages locaux | `À l'étude` | `P3` | `assistant.html`, `js/app-assistant.js`, `js/common.js`, `outils/serveur.py` |
| `EV-24` | Diagrammes UML (`mermaid`) dans le lecteur, les notes et les retours/mises en forme IA ([étude détaillée](diagrammes-uml-graphiques.md)) | `Livré` | `P2` | `js/diagram-renderer.js`, `js/common.js`, `js/editor-enhanced.js`, `css/markdown.css`, `css/pages.css`, `js/export-doc.js`, `js/app-cours.js`, `vendor/mermaid/` |
| `EV-25` | Mode dossier local dans le navigateur (sans compte, `showDirectoryPicker`) & mode hybride Cloud + Local | `À l'étude` | `P3` | `js/db.js`, `js/cloud-adapter.js`, `js/cloud-files.js` |
| `EV-26` | Application bureau installable (Tauri) autour du frontend HTML/JS/CSS existant | `À l'étude` | `P3` | Packaging desktop (`src-tauri/`), accès disque natif, multi-OS |
| `EV-27` | RAG v2 : dédoublonnage/fusion des extraits, diversité MMR, chunking parent-enfant et reranking | `À l'étude` | `P1` | `outils/rag_index.py`, `js/rag-client.js`, `js/app-assistant.js`, `js/context-chat.js` |
| `EV-28` | Optimisation stockage Cloud (`halfvec`, images notes R2), purge RAG des semestres archivés & archive `.zip` de semestre réimportable | `Livré` | `P2` | `supabase/migrations/`, `js/db.js`, `js/cloud-files.js`, `js/semester-archive.js`, `js/app-reglages.js` |
| `EV-29` | Déploiement école : bibliothèque commune de promo (admin + RAG partagé) & connecteurs de stockage établissement (ex. OneDrive / Microsoft 365) | `À l'étude` | `Personnalisation` | `supabase/migrations/`, `js/cloud-adapter.js`, `js/cloud-files.js`, `api/` |
| `EV-31` | Remplacement atomique des sources & surlignage PDF intégré (`lecteur.html`, mobile-first) | `Livré` | `P2` | `lecteur.html`, `js/pdf-annotator.js`, `js/app-lecteur.js`, `js/app-cours.js`, `js/app-item.js`, `js/app-matiere.js`, `js/db.js`, `js/cloud-files.js`, `api/r2-presign.js`, `outils/serveur.py`, `outils/rag_index.py`, `vendor/pdfjs/`, `vendor/pdf-lib/` |

> [!NOTE]
> `EV-15` à `EV-20` forment une **boucle d'apprentissage actif** complémentaire de `EV-03` (priorisation) et `EV-13` (RAG) : mesurer (`EV-19`), diagnostiquer (`EV-16`), ancrer (`EV-15`), réciter (`EV-17`) et guider (`EV-20`). `EV-21` prolonge les pistes locales `EV-07` et `EV-14`.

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
- **Statut** : `Livré` · **Priorité** : `P2`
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

### `EV-15` — Cartes mémoire avec répétition espacée (SM-2 / FSRS)
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : Les QCM mesurent la maîtrise et le plan `EV-03` indique quoi réviser, mais rien n’aide à **ancrer** durablement une notion. Les notes, résumés et définitions restent passifs : la plateforme ne propose aucune répétition espacée.
- **Objectif** : Générer des cartes question/réponse depuis un résumé, des notes ou un extrait du RAG, puis proposer une session courte quotidienne qui sélectionne les cartes selon leur échéance et leur difficulté, avec un retour dans les indicateurs de maîtrise.
- **Pistes techniques** :
  - Nouveau module `js/flashcards.js` (`window.EM_FLASHCARDS`) avec un modèle `{ id, slug, courseId, front, back, source, ease, interval, dueAt, reviews }` et un scheduling SM-2 (ou FSRS allégé) déterministe, testable sans navigateur.
  - Stockage IndexedDB via `js/db.js` et persistance serveur dans `data/educmaths.sqlite` sur le même principe que les `attempts`, en conservant l’export JSON existant.
  - Génération par `EM_AI.callAI` avec un prompt JSON structuré, en réutilisant le parseur tolérant de `js/quiz-generator.js` (`normalizeJson`, `jsonBlocks`, validation) et le routage par tâche déjà en place.
  - Intégration : bouton « 🃏 Générer des cartes » sur l’onglet Résumé dans `cours.html`, paquet de révision sur `index.html` à côté de « À réviser en priorité », et prise en compte dans `revisionPriority` / `computeRevisionPlan`.
- **Critères de validation** : Une carte créée depuis un cours réapparaît à son échéance après rechargement et redémarrage du serveur ; le mode hors ligne fonctionne avec IndexedDB seul ; tests JS du scheduling (échéance après réussite et après échec) dans `tests/critical.test.js` ; aucune clé ni donnée personnelle dans le code versionné.

### `EV-16` — Diagnostic des erreurs de QCM et micro-leçons ciblées
- **Statut** : `Livré` · **Priorité** : `P1`
- **Contexte / besoin** : Chaque tentative dans `EM_DB.DB.getAll("attempts")` conserve les bonnes réponses et les explications, mais l’application ne regarde que le score global dans `js/stats.js`. Les mêmes confusions se répètent d’une tentative à l’autre sans déclencher de travail correctif.
- **Objectif** : Repérer les notions réellement fautives (par exemple `ℓ_e` vs `L_φ`, `h/e` vs `h/2e`), les regrouper en « confusions récurrentes » et proposer une micro-leçon courte avec quelques cartes mémoire (`EV-15`) ciblées.
- **Pistes techniques** :
  - Fonctions pures dans `js/stats.js` : `collectMistakes(attempts)` (normalisation des libellés, comptage par question/option) et `findRecurringConfusions(...)` (seuil de 2 tentatives ou plus).
  - Envoi à `EM_AI.callAI` (tâche `heavy`) d’un extrait limité des erreurs et du corrigé, avec les mêmes garde-fous de format que `js/quiz-generator.js` ; résultat enregistré comme fiche complémentaire ou lot de cartes, **sans écraser** le résumé principal.
  - Affichage discret sur l’accueil (« À corriger en priorité ») et dans l’onglet Test de maîtrise (`js/app-cours.js`), avec lien vers la carte mémoire correspondante.
- **Critères de validation** : Aucun écrasement du QCM ou du résumé existant ; fonctionnement hors ligne sur l’historique local (l’IA reste optionnelle) ; tests unitaires JS sur le comptage des erreurs et le classement des confusions ; le score de maîtrise n’est pas modifié sans nouvelle tentative.

### `EV-17` — Interrogation orale (synthèse vocale + micro + évaluation IA)
- **Statut** : `Livré` · **Priorité** : `P2`
- **Contexte / besoin** : La dictée (`EV-06`, `EV-12`) et le RAG (`EV-13`) sont déjà en place, mais l’application ne sait pas encore **poser** la question : les récitations à voix haute et les examens oraux restent hors champ.
- **Objectif** : L’application énonce une question à voix haute, l’étudiant répond au micro, puis l’IA compare la réponse à une référence issue du RAG ou du corrigé et renvoie un retour court avec une note indicative.
- **Pistes techniques** :
  - Synthèse vocale native `window.speechSynthesis` (`fr-FR`, `en-US`, `ar-SA`, alignée sur le sélecteur de langue de la dictée) : aucune bibliothèque ni CDN ajouté.
  - Réutilisation du flux audio de `js/dictation-transcript.js` (`MediaRecorder`, PCM 16 kHz) et de `EM_AI.callAI` pour l’évaluation, avec un prompt incluant la réponse de référence issue de `EM_RAG.search`.
  - Enregistrement de la question, de la réponse transcrite et du feedback dans l’historique des tentatives avec un type `oral`, distinct des QCM.
- **Critères de validation** : Voix et micro désactivables, avec repli « question écrite + réponse tapée » si `speechSynthesis` est absente ; tests JS sur le format question/réponse/évaluation et sur l’enregistrement de la tentative ; aucun appel réseau hors fournisseur configuré.

### `EV-18` — Graphe de connaissances et prérequis à partir du RAG
- **Statut** : `Livré` · **Priorité** : `P2`
- **Contexte / besoin** : Le RAG retrouve des extraits pertinents mais ne dit pas comment les notions s’enchaînent ; le plan de révision traite les chapitres comme indépendants les uns des autres.
- **Objectif** : Construire une carte des notions avec des liens « prérequis » / « s’applique à », surligner les nœuds faibles et proposer un chemin de révision ordonné plutôt qu’une simple liste de chapitres.
- **Pistes techniques** :
  - Extraction des nœuds à partir des titres Markdown et des définitions dans `outils/rag_index.py` (découpage par titres déjà en place).
  - Liens candidats calculés par similarité entre les embeddings déjà mis en cache, exposés via un endpoint `/api/rag/graph` et recalculés incrémentalement.
  - Visualisation SVG locale dans `index.html`, sans dépendance externe, avec conservation des citations cliquables vers les sources.
- **Critères de validation** : Graphe consultable hors ligne depuis le cache BM25/embeddings ; chaque lien justifiable par une source citée ; tests Python sur l’extraction des nœuds et la construction des arcs ; aucune dépendance CDN.

### `EV-19` — Simulateur d’examen chronométré et score prédictif
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : Les QCM sont générés cours par cours et les tentatives sont archivées, mais il n’existe ni entraînement en conditions réelles ni projection du résultat attendu à l’examen.
- **Objectif** : Composer un examen blanc à partir de plusieurs cours (questions fournies et questions générées), avec une durée choisie, une correction différée et une estimation prudente de la note à venir à partir de la tendance des tentatives et de la proximité de l’échéance (`EV-03`).
- **Pistes techniques** :
  - Assemblage des questions archivées via `js/quiz-history.js`, timer dans `cours.html` ou `index.html`, avec enregistrement de la tentative même si la session est interrompue.
  - Fonction pure `predictExamScore(attempts, daysToExam)` dans `js/stats.js`, affichée comme une fourchette et non comme une note garantie.
  - Compatibilité avec l’export JSON et avec l’historique des tentatives existant.
- **Critères de validation** : Une tentative interrompue est enregistrée sans corruption ; la prédiction porte un avertissement explicite et ne remplace jamais le score réel ; tests JS du timer et de la prédiction dans `tests/critical.test.js`.

### `EV-20` — Mode tuteur socratique dans l’assistant
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : L’assistant fournit directement la réponse, ce qui peut court-circuiter l’effort de rappel ; l’objectif pédagogique serait plutôt de faire progresser l’étudiant par indices et questions.
- **Objectif** : Ajouter un interrupteur « 🎓 Mode tuteur » dans l’assistant flottant et dans `assistant.html`, qui impose des questions, des indices gradués et une vérification de la réponse de l’étudiant avant de donner le corrigé complet.
- **Pistes techniques** :
  - Prompt système dédié dans `js/ai-providers.js`, état persistant dans les réglages (`tutorMode`) et badge discret dans `js/context-chat.js`.
  - Réutilisation du RAG pour des indices ancrés dans les notes de l’étudiant ; aucun changement de backend nécessaire.
- **Critères de validation** : Le corrigé complet n’apparaît qu’après une tentative de l’étudiant ou une demande explicite ; la bascule est désactivable sans perte de l’historique ; tests JS sur le prompt et l’affichage du badge.

### `EV-21` — PWA installable et synthèse vocale locale
- **Statut** : `À l'étude` · **Priorité** : `P3`
- **Contexte / besoin** : Le serveur est volontairement limité à `127.0.0.1` et l’application reste un site de bureau : les révisions en déplacement et la lecture audio sans quota ne sont pas couvertes, alors que `docs/modeles-locaux.md` prépare déjà les modèles locaux.
- **Objectif** : Rendre la plateforme installable (écran d’accueil, ouverture hors ligne avec IndexedDB) et proposer une lecture vocale des fiches sans dépendance cloud, en complément de `EV-07` et `EV-14`.
- **Pistes techniques** :
  - `manifest.webmanifest` et service worker local : stratégie « cache d’abord » pour les pages, CSS, KaTeX et CodeMirror, « réseau d’abord » pour `/api/*` avec repli IndexedDB.
  - Relais TTS local optionnel dans `outils/serveur.py` (Piper ou équivalent), avec détection gracieuse si le moteur est absent, et configuration documentée dans `docs/modeles-locaux.md`.
  - Aucune donnée personnelle ni clé API dans le cache du service worker.
- **Critères de validation** : Installation et ouverture hors ligne après une première visite avec le serveur lancé ; désactivation du service worker documentée dans `docs/maintenance.md` avec des commandes exactes pour vérifier, retirer et réactiver ; tests JS sur la stratégie de cache.

### `EV-22` — Tester la validité des clés API et afficher l’état des fournisseurs IA
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : Dans `assistant.html?tab=reglages`, les cinq fournisseurs IA (Claude, Gemini, Mistral, NVIDIA NIM, Groq) sont masqués ou affichés un par un, sans indicateur global permettant de savoir d’un coup d’œil quelles clés sont renseignées, expirées ou fonctionnelles (notamment pour la bascule automatique `ai_auto_fallback`).
- **Objectif** : Ajouter un bouton « Tester » par fournisseur (requête légère ou vérification de la liste des modèles) et une pastille d’état synthétique (`Configuré`, `Invalide`, `Non configuré`, `Quota atteint`) à côté du sélecteur de fournisseur.
- **Pistes techniques** :
  - Appel de test léger côté `js/ai-*.js` (ou via le proxy local existant pour NVIDIA/Groq) sans jamais journaliser la clé.
  - Résumé visuel des fournisseurs actifs dans la chaîne de bascule automatique (`s-ai-auto-fallback`).
- **Critères de validation** : Aucun blocage hors ligne, messages d’erreur clairs en cas de clé invalide (`401`/`403`) ou de quota (`429`), et tests unitaires JS mockés.

### `EV-23` — Indicateurs visuels de sauvegarde et synchronisation des autres réglages locaux
- **Statut** : `À l'étude` · **Priorité** : `P3`
- **Contexte / besoin** : Les clés API sont désormais synchronisées dans les deux sens entre IndexedDB et `js/config.local.js`, avec bandeau d’alerte en cas d’écart. D’autres réglages de `assistant.html?tab=reglages` (modèles par tâche, fournisseur actif, `ai_auto_fallback`, date de rentrée S7, nombre de TD par défaut) n’ont pas de rappel de modifications non enregistrées ni de vue synthétique d’état d’indexation/sauvegarde (ex. dernière sauvegarde JSON, dernière réindexation RAG, dernier import EDT).
- **Objectif** : Signaler les champs modifiés mais non encore enregistrés dans Réglages, proposer un bouton de réinitialisation par section vers les valeurs par défaut, et afficher une synthèse horodatée (dernière sauvegarde, dernière synchro EDT/bibliothèque/RAG).
- **Pistes techniques** :
  - Suivi léger `dirty` sur le formulaire des réglages dans `js/app-assistant.js` (désactivation/surlignage du bouton Enregistrer).
  - Enregistrement de métadonnées d’horodatage dans `settings` (`last_export_at`, `last_rag_reindex_at`, `last_library_import_at`).
- **Critères de validation** : Absence de perte silencieuse lors du changement d’onglet, tests JS sur la détection de modifications non enregistrées.

### `EV-24` — Diagrammes UML (`mermaid`) dans le lecteur, les notes et les retours IA
- **Statut** : `Livré` (lot 1 UML) · **Priorité** : `P2`
- **Étude complète** : [Diagrammes UML et graphiques dans le lecteur et les retours IA](diagrammes-uml-graphiques.md)
- **Contexte / besoin** : Certaines notions de cours et d’explications IA sont mieux comprises via des diagrammes UML. Lors de la mise en forme (dictée ou note), l’IA doit pouvoir illustrer le contenu avec des diagrammes (UML aujourd’hui, graphes en phase ultérieure), et l’utilisateur doit aussi pouvoir taper ses propres diagrammes en prise de notes.
- **Périmètre validé (lot 1 — UML uniquement)** :
  - Rendu local (sans CDN) des blocs ` ```mermaid ` dans tous les retours Markdown/IA via `js/diagram-renderer.js` (`window.EM_DIAGRAMS`) avec chargement paresseux de `vendor/mermaid/` (`securityLevel: "strict"`).
  - Saisie directe dans les notes Markdown (`js/editor-enhanced.js`) + bouton d’insertion de modèle UML dans la barre d’outils CodeMirror.
  - Illustration UML par l’IA lors de la mise en forme (`formatTranscriptWithAI` dans `js/app-cours.js`) et dans les retours IA (`assistant.html`, `js/context-chat.js`, résumés, TD), avec mention `⚠️ à vérifier`.
  - Adaptation de l’impression PDF (`js/export-doc.js`), du thème clair/sombre et du repli lisible en cas d’erreur syntaxique.
- **Phase ultérieure (en attente)** : Graphiques quantitatifs Chart.js (` ```chart `), traceur mathématique (` ```plot `), rendu `.md` dans `lecteur.html` et correction IA sur erreur de syntaxe.
- **Critères de validation** : Fonctionnement 100 % hors ligne sans CDN, saisie manuelle + aperçu fonctionnels, repli lisible sur erreur Mermaid, impression PDF/mode clair/sombre validés, aucune régression sécurité XSS ni sur les pages sans diagramme.

### `EV-27` — RAG v2 : dédoublonnage/fusion des extraits, diversité MMR, chunking parent-enfant et reranking
- **Statut** : `À l'étude` · **Priorité** : `P1`
- **Contexte / besoin** : Dans le moteur RAG actuel (`EV-13`, `outils/rag_index.py` et `js/rag-client.js`), plusieurs sources identiques peuvent apparaître dans une même réponse (ex. deux badges `[1]` et `[5]` pointant tous deux vers `TD3_Elements de correction (p. 1)`). Cela provient de trois limites :
  1. `extract_pdf_chunks` découpe chaque page PDF en chunks de `1000` caractères (`CHUNK_OVERLAP_CHARS = 150`) partageant le même `page` et le même `sourceLabel` (`Matière — Titre (p. N)`).
  2. `search_rag` applique un plafond par document (`max_per_doc = 4` en mono-matière) sans dédoublonnage par `(rel_path, page)`, sans fusion des chunks adjacents et sans pénalité de redondance entre extraits similaires.
  3. `renderSourcesElement` affiche un badge par chunk récupéré sans regroupement par source ni filtrage des passages faiblement pertinents en fin de `top_k`.
- **Objectif** : Éliminer les sources répétées, augmenter la diversité et la précision des passages transmis au LLM (équilibrer cours, TD et corrections), et éviter de couper les énoncés ou démonstrations en deux.
- **Pistes techniques** :
  - **Lot 1 — Dédoublonnage, fusion & diversité (prioritaire, 100 % local)** :
    - Fusionner les chunks d’une même `(rel_path, page)` ou les `chunk_index` adjacents (en retirant le chevauchement de 150 caractères) avant la sélection `top_k` dans `outils/rag_index.py`.
    - Sélectionner les passages via **MMR** (*Maximal Marginal Relevance*) en réutilisant les vecteurs normalisés déjà en cache SQLite (`embeddings`), avec repli lexical en mode BM25 pur.
    - Introduire un **seuil de pertinence relatif** au meilleur score pour ne pas forcer le remplissage de `top_k = 8` avec des passages hors sujet.
    - Nettoyer `_FR_STOPWORDS` (retirer les termes métier scientifiques comme `formule`, `definition`, `valeur`, `force`) et pondérer `doc_kind` selon l’intention (`cours`/`resume` pour les notions, `td`/`correction` pour les exercices).
    - Côté UI (`js/rag-client.js`), garantir une correspondance 1-to-1 propre entre `[Source N]` dans le prompt et les badges affichés (ou regrouper par document/pages).
  - **Lot 2 — Chunking *Small-to-Big* (Parent-Child) & titres PDF** :
    - Indexer des chunks plus fins (~400–600 car.) pour la précision de recherche tout en renvoyant au LLM la section/page parente (ou fenêtre `chunk_index ± 1`) dédoublonnée.
    - Extraire les titres de sections et numéros d’exercices des PDF au lieu du libellé générique `Page N`.
  - **Lot 3 — Réécriture multi-tours & Reranking** :
    - Reformuler automatiquement la requête RAG à partir des derniers échanges dans `js/app-assistant.js` et `js/context-chat.js` pour les questions de suivi (*« et pour la question 3 ? »*).
    - Ajouter un **reranker** optionnel (cross-encoder local via Ollama/ONNX, ex. `bge-reranker-v2-m3`) sur les 20–25 meilleurs candidats hybrides pour retenir le top 5 final.
- **Critères de validation** :
  - Aucun doublon `(rel_path, page)` dans `search_rag` ni dans les badges `renderSourcesElement`.
  - Tests unitaires Python (`tests/test_rag_index.py`) couvrant la fusion de chunks d’une même page, la diversité MMR, le seuil adaptatif et le nettoyage des stopwords.
  - Tests JS (`tests/assistant-rag.test.js`) sur l’alignement `[Source N]` / badges UI, et petit jeu d’évaluation local (15–20 questions réelles de cours) mesurant Recall@K et taux de doublons avant/après.

---

### `EV-25` — Mode dossier local dans le navigateur (sans compte) & mode hybride Cloud + Local
- **Statut** : `À l'étude` · **Priorité** : `P3`
- **Contexte / besoin** : Le mode Cloud (`EV-11`) apporte le multi-appareils (PC + téléphone) et l’accès instantané sur tous les navigateurs, mais reste plafonné en stockage (500 Mo par compte testeur). Sur ordinateur (Chrome/Edge), un utilisateur souhaitant garder tous ses fichiers uniquement sur son disque (sans compte ni quota) devrait pouvoir pointer son propre dossier de cours directement depuis le site en ligne.
- **Objectif** : Permettre dès l’écran d’accueil de choisir entre **Mode Cloud** (multi-appareils, 500 Mo) et **Mode Dossier local** (stockage illimité sur disque via `window.showDirectoryPicker()`), avec bascule possible entre les deux sans perte de données, puis éventuellement un **mode hybride** combinant Cloud et dossier local partageant la même arborescence.
- **Pistes techniques** :
  - Adaptateur `File System Access API` (`DirectoryHandle` mémorisé dans IndexedDB) respectant la même interface de persistance que `js/cloud-adapter.js` et `js/cloud-files.js`.
  - État sauvegardé dans un fichier JSON local (`educmaths-state.json`) à la racine du dossier choisi (compatible synchronisation OneDrive / Google Drive / iCloud Drive par l’utilisateur).
  - Limites connues à afficher clairement : non supporté sur Safari, Firefox et mobile Android ; permission à re-valider après fermeture complète du navigateur.
- **Critères de validation** : Sélection d’un dossier vierge ou existant sur Chrome/Edge, lecture/écriture/suppression de fichiers et bascule Cloud ↔ Local sans perte de données.

### `EV-26` — Application bureau installable (Tauri)
- **Statut** : `À l'étude` · **Priorité** : `P3`
- **Contexte / besoin** : Pour un usage 100 % hors ligne sur ordinateur (Windows, macOS, Linux) sans installer Python ni dépendre d’un navigateur spécifique ou des limites de `showDirectoryPicker()`, une application installable offre la meilleure intégration système.
- **Objectif** : Empaqueter le frontend HTML/JS/CSS existant (sans recodage dans un autre langage) en application bureau légère (`.exe`, `.dmg`, `.AppImage`) avec accès natif aux dossiers de cours et possibilité de basculer vers le compte Cloud existant.
- **Pistes techniques** :
  - Intégration **Tauri** (~5–10 Mo) autour des pages statiques actuelles, en remplaçant progressivement les appels à `outils/serveur.py` par des commandes natives Rust pour la lecture/écriture de fichiers.
  - Option future : embarquer un moteur de recherche local (SQLite FTS5) et garder la compatibilité avec le format de sauvegarde JSON / Cloud `EV-11`.
- **Critères de validation** : Installation autonome sans Python sur Windows/macOS/Linux, ouverture native des dossiers locaux et synchronisation optionnelle avec un compte Cloud.

### `EV-28` — Optimisation stockage Cloud (`halfvec`, images notes R2), purge RAG & archive `.zip` de semestre
- **Statut** : `Livré` · **Priorité** : `P2`
- **Contexte / besoin** : Sur le plan gratuit Supabase (500 Mo Postgres partagés entre tous les utilisateurs), les notes/résumés JSON pèsent très peu (~1–2 Mo/étudiant/semestre), tandis que les deux vrais facteurs de saturation sont les vecteurs `rag_chunks` (`vector(768)` + index HNSW) et les images intégrées en base64 dans `progress.cloudNotes`.
- **Objectif** : Tenir confortablement une vingtaine d’utilisateurs (et plus) sur le socle cloud gratuit, et faciliter le passage d’un semestre à l’autre (ou le partage vers la promotion suivante) via une archive `.zip` organisée et réimportable.
- **Pistes techniques** :
  - **Images de notes vers R2** : remplacer l’encodage `data:` base64 de `EM_DB.uploadCourseNoteImage` en mode cloud par un upload direct vers Cloudflare R2 (`courses/<slug>/<course_id>/assets/...`).
  - **Compression RAG `halfvec(768)`** : migrer `rag_chunks.embedding` de `vector(768)` (FP32) vers `halfvec(768)` (FP16, `pgvector >= 0.7`), divisant par ~2 la taille des vecteurs et de l’index HNSW sans perte perceptible de qualité de recherche.
  - **Purge RAG des semestres archivés** : à l’archivage d’un semestre, proposer de supprimer ses lignes `rag_chunks` dans Postgres tout en conservant les fichiers dans R2 et l’export `.zip`.
  - **Archive `.zip` de semestre organisée & réimportable** : exporter `<Semestre>/<Matière>/{cours/<Cours>/, td-tp/<TD>/, examens/<Examen>/, complements/<Complément>/}` (supports R2/locaux + notes `.md` + résumés `.md` + métadonnées JSON) et permettre son réimport direct dans le cloud pour les promotions suivantes.
- **Critères de validation** : Aucune image base64 dans `app_records` en mode cloud, division par ~2 de la taille de `rag_chunks` vérifiée en SQL, et export/réimport `.zip` sans perte.

### `EV-29` — Déploiement école : bibliothèque commune de promo (admin + RAG partagé) & stockage établissement (OneDrive / Microsoft 365)
- **Statut** : `À l'étude` · **Priorité** : `Personnalisation`
- **Contexte / besoin** : Pour un déploiement multi-utilisateurs au sein d’une école ou en offre commerciale (à la manière d’une plateforme pédagogique type Edunao), tous les étudiants d’une même promotion suivent en grande partie les mêmes cours officiels. Dupliquer ces mêmes supports et leur index RAG dans un cloud commun n’a pas de sens, et de nombreuses écoles fournissent déjà des espaces de stockage importants à leurs élèves (ex. Microsoft 365 / OneDrive ~100 Go par étudiant).
- **Objectif** : Rendre configurable, selon l’installation, la séparation entre un **socle commun de promo** (publié par un administrateur) et l’**espace personnel** de chaque étudiant, avec possibilité d’utiliser le stockage déjà fourni par l’établissement.
- **Pistes techniques** :
  - **Bibliothèque commune de promo (option configurable)** : espace administrateur permettant de publier les matières, supports officiels et leurs `rag_chunks` partagés (lecture seule pour tous les inscrits de la promo), chaque étudiant conservant la liberté d’ajouter, masquer ou personnaliser ses propres cours, notes et fichiers par-dessus.
  - **Connecteurs de stockage établissement** : étudier l’intégration OAuth/API **OneDrive / Microsoft Graph** (ou Google Drive) en alternative à Cloudflare R2 pour déléguer les fichiers personnels et supports lourds au quota déjà payé par l’école.
  - **Configuration par déploiement** : piloter l’activation (solo vs promo partagée, R2 vs OneDrive) via configuration d’instance sans alourdir la version personnelle de base.
- **Critères de validation** : Isolation stricte entre données communes (lecture seule étudiant) et données personnelles (RLS), zéro duplication inutile de supports/vecteurs communs en mode promo, et compatibilité totale avec le mode individuel existant.

### `EV-31` — Remplacement atomique des sources & surlignage PDF intégré (`lecteur.html`)
- **Statut** : `Livré` (Phases 1 & 2) · **Priorité** : `P2`
- **Contexte / besoin** : Lors de la lecture d’un PDF dans le navigateur (Edge/Chrome), l’utilisateur surligne des passages dans la visionneuse native puis veut enregistrer le document modifié directement à la place du fichier source sans créer de doublon dans `Téléchargements/` ni désynchroniser le RAG ou la recherche globale.
- **Contrainte technique** : Le lecteur PDF natif de Chrome/Edge tourne dans un processus sandboxé (`chrome-extension://…`). Le JavaScript de `lecteur.html` ne peut pas intercepter ses surlignages ni court-circuiter son dialogue *Enregistrer sous…*.
- **Phase 1 — Livrée** :
  - **Local** : endpoint `POST /api/files/replace-source` dans `outils/serveur.py` (validation stricte du chemin, extension et en-tête `%PDF-`, écriture atomique sans `.bak`, invalidation du cache de recherche, réindexation RAG incrémentale avec préservation des embeddings inchangés et relance Ollama si nouveaux extraits).
  - **Cloud** : `EM_CLOUD_FILES.replaceSourceFile()` + `EM_CLOUD.updateLibraryFileMetadata()` (`PATCH` sur `size_bytes`/`mime_type` sans écraser `subject_slug`/`course_id`/`category`), réindexation RAG Supabase et correction du calcul de quota dans `api/r2-presign.js` (soustraction de l’ancienne taille de la clé `r2_key`).
  - **UI** : ouverture des PDF dans `lecteur.html` par défaut (`js/common.js`, `js/rag-client.js`, `outils/search_index.py`), bouton **« 🔄 Remplacer la source »**, glisser-déposer, modale de confirmation avec comparaison des tailles, rechargement instantané via blob mémoire, et remplacement sur place depuis `js/app-cours.js`.
- **Phase 2 — Livrée (surlignage intégré & mobile-first)** :
  - `pdf.js` (`pdfjs-dist@3.11.174`) et `pdf-lib` (`1.17.1`) vendorisés localement sous `vendor/pdfjs/` et `vendor/pdf-lib/` (**zéro CDN**).
  - Nouveau module `js/pdf-annotator.js` : rendu canvas HiDPI (DPR plafonné à 2) + couche texte sélectionnable, rendu paresseux (`IntersectionObserver`), fit-width auto mobile/desktop, 4 couleurs (jaune, vert, bleu, rose), surlignage texte ET **outil Zone** (souris/tactile pour PDF scannés et équations), gomme (y compris annotations existantes) et annulation (`Ctrl+Z`).
  - Bouton **« 💾 Enregistrer »** (avec compteur d’annotations non sauvegardées) et raccourci **`Ctrl+S`** écrivant de vraies annotations PDF `/Highlight` (avec flux d’apparence `/AP` compatible Chrome/Edge/Acrobat/iOS Preview) directement dans la source (local **et** Cloud R2) via `EM_DB.replaceSourceFile()` + réindexation automatique.
  - Bascule **`Annoter` / `Natif`** dans `lecteur.html`, barre tactile défilable horizontalement et barre de surlignage ancrée en bas sur mobile (`<= 640 px`, `env(safe-area-inset-bottom)`).
  - Bouton **« 🔄 » Remplacer** dupliqué sur chaque ligne de fichier de la plateforme (`js/cloud-files.js` `renderCourseFilesPanel`, `js/app-item.js`, `js/app-matiere.js`) via l’helper partagé `EM_CLOUD_FILES.promptReplaceSourceFile()`.
- **Option complémentaire (non requise)** : surveillance disque côté `outils/serveur.py` (`mtime`/`size`) si l’utilisateur préfère parfois annoter dans une application PDF externe.
- **Critères de validation (Phase 2)** : Surlignage + `Ctrl+S` sans boîte de dialogue ni fichier `.bak`, annotations relisibles dans Chrome/Edge/Acrobat, réindexation RAG + recherche confirmée, zéro dépendance CDN, et fonctionnement validé en local et en cloud R2.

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
