# Versionnement

Schéma : **MAJEUR.MINEUR.CORRECTIF** (SemVer). Le versionnement démarre à **3.0.1**.

| Branche | Rôle | Version |
|---|---|---|
| `main` | version **officielle** (stable) | `X.Y.Z`, taguée `vX.Y.Z` |
| `developpement` | **pré-release** en cours | `X.Y.Z.devN` (ex. `3.0.2.dev1`) |

## Cycle de publication

1. Travaille directement sur `developpement` pour toutes les modifications, y compris le code, la documentation et les workflows. Garde la préversion en cours (par exemple `3.1.4.dev1`), exécute les contrôles pertinents et pousse les changements sur `developpement` dès qu’ils sont stables.
2. Une fois le numéro de version confirmé par le responsable du projet, prépare la publication sur `developpement`. Renseigne la version stable dans `pyproject.toml` et dans l’entrée `educmathsplateforme` de `uv.lock`, vérifie le verrou avec `uv lock --check` et complète l’historique. Pousse ce commit, puis ouvre une pull request de `developpement` vers `main`.
3. Le workflow **Tests** contrôle la concordance des versions, le format attendu par la branche cible et les suites JavaScript et Python. Il s’exécute sur les PR vers les deux branches et sur les pushs vers `developpement`. Une PR vers `main` doit porter une version stable. [Workflow Tests](.github/workflows/tests.yml)
4. Après la fusion, **Version stable** relance les contrôles sur le commit de `main`. Si le tag est nouveau, le workflow crée `vX.Y.Z` sur ce commit. Si le tag existe, il vérifie qu’il appartient à l’historique du commit testé et le conserve. Consulte les résultats dans l’onglet **Actions** du dépôt. [Workflow Version stable](.github/workflows/version.yml)
5. Aligne `developpement` sur la fusion, puis ouvre le prochain cycle en mettant les deux fichiers à la préversion suivante.

## Historique

- **3.0.1** — première version référencée.
- **3.0.2** — logo de la plateforme, favicon par matière/cours dans le lecteur, correction du rendu des formules `\[ \]` de l'IA.
- **3.1.0** — nettoyage du projet, nouvelle organisation des fichiers temporaires et préparation des données sensibles locales.
- **3.1.2** — suggestions IA contextuelles, génération affinée selon l’historique récent et emploi du temps complet daté pour les assistants.
- **3.1.3** — tests JavaScript et Python sur les pull requests et sur `developpement`, vérification des versions et création automatique du tag sur `main`.
- **3.1.4** — amélioration de l’assistant contextuel (emploi du temps, suggestions, interface et copie), accès depuis le réseau local, bibliothèque de cours enrichie et formulaires d’ajout de cours et de matières améliorés.
- **3.1.5** — extraction améliorée des créneaux d’emploi du temps (modules DI-3) et consolidation du workflow de publication.
- **3.1.6** — nouveau lecteur dictée horodaté inspiré de YouTube (recherche en direct, édition par segment et envoi flexible vers les notes), déplacement de la liste des notes sous les pièces jointes, défilement interne des lecteurs de notes et de résumé, et documentation des modèles locaux (Ollama / LM Studio).
- **3.1.7** — verrouillage du serveur local sur `127.0.0.1` uniquement (suppression de l’exposition réseau), navigation latérale sans rechargement sur Matière et Cours, retrait du suivi Git de `js/data-library.js`, et ajout du registre des améliorations et de la feuille de route.
- **3.2.0** — dictée audio multi-moteurs (Navigateur, Gemini Audio, NVIDIA Riva gRPC) avec découpage intelligent sur silence et filtrage RMS, routage Gemini par tâche (`gemini_model`, `gemini_audio_model`, `gemini_heavy_model`) + bascule automatique sur `429`/`503` et garde contre les réponses vides, persistance des résumés en `.md` dans `S7-2026-2027/<Matière>/resumes/`, routeur SPA fluide sur toutes les pages, et corrections d’interface (contraste `<select>` en mode sombre, superposition topbar, bouton Pause et défilement dictée).
- **3.3.0** — dictée vocale en streaming temps réel via **Gemini Live API** (`WebSocket` `BidiGenerateContent`, PCM 16 kHz continu, mode `smart`/`verbatim`, déduplication du flux cumulatif, et rétrogradation automatique `gemini-transcribe-live-1` ↔ `gemini-3.5-transcribe-live`), et bouton **`⏹ Arrêter` / `🎙 Nouvelle dictée`** pour clôturer proprement une session avant d’en démarrer une autre.
- **3.3.1** — regroupement en lot de la sauvegarde des réglages (`EM_DB.setSettings`), de l’import et de l’effacement du chat en un seul `POST /api/state` (enregistrement quasi instantané au lieu de ~30 s), et fiabilisation de la persistance de `data/state.json` sous Windows (verrou réentrant lecture/écriture et remplacement atomique avec reprises sur `WinError 5`/`32`).
- **3.3.2** — fiabilisation de la dictée temps réel et navigateur : détection `SpeechRecognition` strictement monotone sans effacement des segments acquis, désactivation de `echoCancellation`/`noiseSuppression` sur la capture audio IA pour éviter les coupures pendant les cours, réglage VAD Gemini Live officiel (`prefixPaddingMs: 300`, `silenceDurationMs: 600`), tampon circulaire audio 15 s sur reconnexion, file ordonnée des trames WebSocket, et affichage Gemini Live en bloc global unique avec auto-correction sur place.
- **3.3.3** — mise en forme IA (`✨ Mettre en forme IA`) directement disponible sur n'importe quelle note active avec conservation automatique des repères `[M:SS]`, annulation en un clic (`↩ Annuler la mise en forme`) et sauvegarde protégée contre les conflits d'édition/navigation, plus reprise automatique (1,2 s) et bascule vers `nvidia/canary-1b-asr` en cas d'erreur transitoire `5xx`/`429` sur NVIDIA ASR.
- **3.3.4** — ajout du fournisseur IA **Groq** (`js/ai-groq.js`, proxy local `/api/groq` dans `outils/serveur.py`, réglages et rechargement de clé depuis `js/config.local.js`, sélection des modèles Llama 4 / Llama 3 / GPT-OSS / Qwen) et ajout des modèles Meta Llama 4 Maverick/Scout et Llama 3.1 405B dans NVIDIA NIM.
- **3.4.0** — ajout de la transcription audio **Groq Whisper** (`whisper-large-v3-turbo` → `whisper-large-v3`, proxy `/api/groq/audio` dans `outils/serveur.py`), recalage des modèles Groq sur le catalogue gratuit réel (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-20b`, `allam-2-7b`) avec régression intra-Groq, mise en place d’une **chaîne complète de bascule automatique inter-IA** (`ai_auto_fallback`) pour le texte, les PDF et la dictée audio (y compris depuis Gemini Live), correction du double montage / chargement léger du chat contextuel, et ajout d’un **moteur RAG hybride local** (`outils/rag_index.py`, SQLite FTS5 BM25 + embeddings locaux Ollama `nomic-embed-text` ou Gemini `gemini-embedding-001` fusionnés par RRF, sélecteur de portée Cours / Matière / Tout le S7 et citations cliquables dans les deux assistants).
