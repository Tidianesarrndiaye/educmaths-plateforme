# Modèles IA locaux : Ollama et LM Studio

Ce guide rassemble les étapes pour essayer des modèles sur son propre ordinateur, sans payer l’inférence cloud. Les poids du modèle sont téléchargés sur le PC, puis le calcul s’effectue localement. Un modèle local ne s’entraîne pas automatiquement sur les conversations : pour lui fournir les cours, on peut joindre des documents ou utiliser une fonction de recherche dans les documents (RAG).

> **EducMaths :** le moteur RAG local (`outils/rag_index.py`) sait désormais utiliser **Ollama local** (`nomic-embed-text`, ~274 Mo) pour calculer les embeddings de tes cours hors-ligne et sans quota. Pour la génération de réponses (chat, résumés, QCM), les fournisseurs configurés dans Réglages restent utilisés.

## Embeddings RAG locaux avec Ollama (`nomic-embed-text`)

EducMaths se connecte automatiquement à `http://127.0.0.1:11434/api/embed` si Ollama est lancé et que le modèle `nomic-embed-text` est présent.

### Installer et activer
```powershell
winget install --id Ollama.Ollama -e --accept-package-agreements --accept-source-agreements
ollama pull nomic-embed-text
```

### Vérifier
```powershell
ollama --version
ollama list
Invoke-RestMethod http://127.0.0.1:11434/api/tags
```

### Supprimer le modèle ou désinstaller Ollama
```powershell
# Retirer uniquement le modèle d'embedding (libère ~274 Mo) :
ollama rm nomic-embed-text

# Désinstaller complètement Ollama :
winget uninstall --id Ollama.Ollama -e
```

### Réactiver / restaurer
```powershell
winget install --id Ollama.Ollama -e --accept-package-agreements --accept-source-agreements
ollama pull nomic-embed-text
```

### Automatisation PowerShell (`$PROFILE`) et `EducMaths.bat`
Les fonctions `ollama-start` (avec option `-EnsureModel`) et `ollama-stop` dans `$PROFILE` (`Documents\PowerShell\Microsoft.PowerShell_profile.ps1`) démarrent Ollama automatiquement avec `server` / `edumathserver` / `edumathsdevserver`, et `EducMaths.bat` (Bureau) démarre puis arrête EducMaths et Ollama ensemble :
- **Vérifier** :
  ```powershell
  Get-Command ollama-start, ollama-stop
  ollama-start -EnsureModel
  Get-NetTCPConnection -LocalPort 11434 -State Listen
  ```
- **Désactiver temporairement** : exécuter `ollama-stop`, ou retirer la ligne `ollama-start | Out-Null` dans `function server` de `$PROFILE` et les lignes `ollama-start`/`ollama-stop` dans `Desktop\EducMaths.bat`.
- **Réactiver** : remettre `ollama-start | Out-Null` dans `function server` et `ollama-start -EnsureModel` / `ollama-stop` dans `Desktop\EducMaths.bat`.

### Linux / Téléphone (Termux + PRoot-Distro Fedora)

Sous PRoot-Distro (sans `systemd`), Ollama se gère via `dnf` et un processus `ollama serve` en arrière-plan, et le script [outils/educmaths-tel.sh](../outils/educmaths-tel.sh) (exposé via la commande globale `educmaths`) permet d’allumer/éteindre ensemble Ollama et la plateforme puis d’ouvrir l’application.

#### Installer Ollama et activer `nomic-embed-text`
```bash
dnf install -y ollama
nohup ollama serve >/var/log/ollama.log 2>&1 </dev/null &
ollama pull nomic-embed-text
```

#### Installer la commande globale `educmaths` (dans PRoot Fedora)
```bash
chmod +x /root/projets/educmaths-plateforme/outils/educmaths-tel.sh
ln -sf /root/projets/educmaths-plateforme/outils/educmaths-tel.sh /usr/local/bin/educmaths
```

#### Installer le lanceur persistant dans Termux (hors PRoot / raccourci bureau)
Un simple `alias educmaths='proot-distro login fedora -- educmaths'` ne persiste pas car PRoot se referme à la fin de la commande. Le script [outils/educmaths-termux.sh](../outils/educmaths-termux.sh) lance PRoot en arrière-plan avec `--keep-alive` pour garder Ollama et EducMaths actifs jusqu'à l'arrêt explicite :

```bash
# Depuis PRoot Fedora (installe directement dans Termux et Termux:Widget) :
cp /root/projets/educmaths-plateforme/outils/educmaths-termux.sh /data/data/com.termux/files/usr/bin/educmaths
chmod +x /data/data/com.termux/files/usr/bin/educmaths

# Raccourci sur l'écran d'accueil via Termux:Widget :
mkdir -p /data/data/com.termux/files/home/.shortcuts
cp /root/projets/educmaths-plateforme/outils/educmaths-termux.sh /data/data/com.termux/files/home/.shortcuts/EducMaths
chmod +x /data/data/com.termux/files/home/.shortcuts/EducMaths
```

> Si tu avais ajouté un `alias educmaths=...` dans `~/.bashrc` de Termux, retire-le (`sed -i '/alias educmaths=/d' ~/.bashrc && unalias educmaths 2>/dev/null || true`) pour que `$PREFIX/bin/educmaths` soit utilisé.

#### Utilisation de la commande `educmaths`
Par défaut sur téléphone, la commande démarre en **mode léger sans Ollama** (la recherche RAG **BM25 SQLite FTS5** reste 100 % locale et instantanée), et la vectorisation Ollama automatique est désactivée pour éviter de saturer le CPU et la RAM.

- `educmaths` *(ou `educmaths toggle`)* :
  - si **EducMaths est éteint** → démarre uniquement EducMaths (`http://127.0.0.1:8743/index.html`) et ouvre la plateforme ;
  - ajoute `--with-ollama` pour démarrer **aussi Ollama** (avec `OLLAMA_KEEP_ALIVE=90s`, `OLLAMA_CONTEXT_LENGTH=2048`, `GIN_MODE=release` et `EDUCMATHS_OLLAMA_THREADS=2` par défaut) ;
  - si **EducMaths est allumé** → éteint EducMaths (et Ollama s'il tourne) ;
  - en **cas de conflit** (un seul des deux est allumé avec `--with-ollama`, ou Ollama seul) → affiche l’état des deux services et demande le comportement voulu : `[1]` allumer le service manquant + ouvrir, `[2]` tout éteindre, `[3]` tout redémarrer + ouvrir, `[4]` annuler.
- `educmaths start` / `educmaths stop` / `educmaths restart` / `educmaths status` / `educmaths open`
- Options : `--port <PORT>` (défaut `8743`), `--with-ollama`, `--threads <N>` (défaut `2`), `--no-open`, `--model <nom>`, `--help`.
- Variables d'environnement utiles :
  - `EDUCMATHS_AUTO_EMBED=1` : réactive la vectorisation automatique Ollama au démarrage et lors des sauvegardes de notes/résumés (désactivée par défaut).
  - `EDUCMATHS_OLLAMA_THREADS=<N>` : limite le nombre de threads CPU envoyés à Ollama (`num_thread`, défaut `2` via `educmaths-tel.sh`).
  - `EDUCMATHS_OLLAMA_KEEP_ALIVE=<durée>` : durée de maintien du modèle en RAM (défaut `90s`).
  - `EDUCMATHS_OLLAMA_NUM_CTX=<N>` : contexte Ollama pour l'embedding (défaut `2048`, adapté à `nomic-embed-text`).
  - `EDUCMATHS_KEEP_ALIVE_INTERVAL=<sec>` : intervalle de vérification PID dans `--keep-alive` (défaut `15` s, sans requêtes HTTP `curl`).

#### Mettre à jour le lanceur Termux après une modification du dépôt
```bash
cp /root/projets/educmaths-plateforme/outils/educmaths-termux.sh /data/data/com.termux/files/usr/bin/educmaths
chmod +x /data/data/com.termux/files/usr/bin/educmaths
```

#### Vérifier
```bash
which educmaths
educmaths status
curl -s http://127.0.0.1:11434/api/tags
ollama list
ollama ps
```

#### Arrêter / désactiver / supprimer
```bash
# Éteindre les deux serveurs (EducMaths + Ollama) :
educmaths stop

# Retirer la commande globale 'educmaths' (PRoot et Termux) :
rm -f /usr/local/bin/educmaths
# (Depuis Termux hors PRoot : rm -f "$PREFIX/bin/educmaths" ~/.shortcuts/EducMaths)

# Supprimer uniquement le modèle d'embedding (libère ~274 Mo) :
ollama rm nomic-embed-text

# Désinstaller complètement Ollama :
dnf remove -y ollama
```

#### Réactiver / restaurer
```bash
# Réactiver Ollama temporairement au lancement (mode léger conservé par défaut) :
educmaths start --with-ollama

# Ou réactiver la vectorisation automatique ponctuellement :
EDUCMATHS_AUTO_EMBED=1 educmaths start --with-ollama

# Réinstaller si supprimé :
dnf install -y ollama
ln -sf /root/projets/educmaths-plateforme/outils/educmaths-tel.sh /usr/local/bin/educmaths
educmaths start
```

## Choisir un modèle pour commencer

Les tailles ci-dessous sont celles des variantes publiées par Ollama et indiquent surtout l’espace de téléchargement. La mémoire nécessaire pendant l’exécution est supérieure : le contexte, le système et le cache du modèle en utilisent aussi. Les variantes et tailles peuvent changer.

| Modèle Ollama | Téléchargement annoncé | Usage |
|---|---:|---|
| `gemma4:e2b` | 4,6–7,5 Go | Petit modèle multimodal, pour commencer sur une machine limitée. |
| `gemma4:e4b` | 6,6–9,5 Go | Bon premier essai pour les études; comprend aussi les images. |
| `qwen3:8b` | 5,2 Go | Texte, raisonnement et mathématiques; la fiche Ollama le liste sans entrée image. |
| `qwen3:14b` | 9,3 Go | Modèle plus grand; nécessite davantage de mémoire. |
| `gemma4:12b` | 7,7–8,0 Go | Plus capable, multimodal, mais plus exigeant pendant l’exécution. |

Voir les fiches officielles [Gemma 4](https://ollama.com/library/gemma4) et [Qwen 3](https://ollama.com/library/qwen3).

### Repères matériels

- Ollama peut faire tourner un modèle sur le processeur; une carte graphique dédiée n’est pas obligatoire, mais le calcul peut être lent.
- Pour LM Studio sous Windows, la documentation recommande au moins **16 Go de RAM** et recommande **4 Go de VRAM dédiée**. Ce sont des repères pour l’application, pas la promesse qu’un modèle de 10 Go tiendra dans 4 Go de VRAM.
- En pratique, commencer par une petite variante 2B/4B est plus prudent avec 16 Go de RAM. Pour les variantes 8B–14B, 32 Go de RAM ou une carte graphique avec plus de VRAM donnent davantage de marge. Ce sont des estimations; la quantification et la longueur du contexte changent les besoins.
- Ollama utilise par défaut un contexte de 4K quand la VRAM disponible est inférieure à 24 Gio. Augmenter le contexte consomme plus de mémoire. Vérifier la répartition CPU/GPU avec `ollama ps`.
- Garder de l’espace libre au-delà de la taille indiquée du modèle. Par défaut, Ollama stocke ses modèles sous `%USERPROFILE%\.ollama\models`.

Sources : [exigences Windows de LM Studio](https://lmstudio.ai/docs/app/system-requirements), [FAQ matérielle Ollama](https://docs.ollama.com/faq), [prise en charge des GPU Ollama](https://docs.ollama.com/gpu) et [longueur du contexte](https://docs.ollama.com/context-length).

## Option 1 — Ollama

1. Télécharger et installer Ollama pour Windows depuis [ollama.com/download](https://ollama.com/download).
2. Ouvrir PowerShell et vérifier l’installation :

   ```powershell
   ollama --version
   ```

3. Télécharger et lancer une première version légère, par exemple :

   ```powershell
   ollama run gemma4:e2b
   ```

   Pour essayer le modèle multimodal un peu plus grand, remplacer par `gemma4:e4b`; pour du texte et des mathématiques, essayer `qwen3:8b`. La première exécution télécharge les fichiers.

4. Poser une question dans le terminal. La commande démarre une conversation locale; quitter avec `/bye`.
5. Voir les modèles déjà téléchargés avec `ollama list` et les modèles actuellement chargés avec `ollama ps`.

Le téléchargement et l’inférence locale ne sont pas facturés par token. À distinguer d’**Ollama Cloud** : son offre « Pay as you go » n’a pas d’abonnement, mais les appels cloud sont facturés selon les tokens. Voir les [tarifs officiels](https://ollama.com/pricing).

Documentation officielle : [démarrage rapide](https://docs.ollama.com/quickstart), [FAQ locale](https://docs.ollama.com/faq), [bibliothèque de modèles](https://ollama.com/library) et [documentation des API](https://docs.ollama.com/api/introduction).

## Option 2 — LM Studio

1. Télécharger LM Studio depuis [lmstudio.ai/download](https://lmstudio.ai/download), puis installer l’application.
2. Ouvrir l’onglet **Discover** et rechercher `Gemma 4` ou `Qwen3`.
3. Choisir une variante adaptée à la mémoire disponible. Dans les options de téléchargement, choisir une quantification **4-bit** (par exemple Q4) si la machine est limitée; les variantes plus compressées prennent moins de place, avec une possible perte de qualité.
4. Télécharger le modèle, ouvrir **My Models** ou le chargeur de modèle, puis charger la variante téléchargée.
5. Dans **Chat**, commencer par une question courte en français ou un exercice simple. Si le PC manque de mémoire ou répond trop lentement, décharger le modèle et essayer une variante plus petite ou réduire le contexte.
6. Pour utiliser le modèle depuis un autre programme, ouvrir **Developer** et activer **Start server**. L’API compatible OpenAI est disponible par défaut sur `http://localhost:1234/v1`; le modèle doit être chargé dans LM Studio.

LM Studio peut aussi interroger des documents locaux via son outil de chat avec documents (RAG). Cela fournit du contexte au modèle, mais ne modifie pas ses poids.

Documentation officielle : [démarrage](https://lmstudio.ai/docs/app/basics), [télécharger un modèle](https://lmstudio.ai/docs/app/basics/download-model), [configuration système](https://lmstudio.ai/docs/app/system-requirements), [chat avec des documents](https://lmstudio.ai/docs/app/basics/rag), [fonctionnement hors ligne](https://lmstudio.ai/docs/app/offline), [serveur local](https://lmstudio.ai/docs/developer/core/server) et [API compatible OpenAI](https://lmstudio.ai/docs/developer/openai-compat).

## À propos de l’entraînement

Faire tourner un modèle localement signifie généralement **l’utiliser pour générer des réponses**, pas le réentraîner. Il ne mémorise pas ses conversations en modifiant automatiquement ses poids. Pour travailler avec ses propres cours, commencer par joindre les documents ou utiliser la recherche/RAG; l’entraînement ou le fine-tuning est une opération séparée, plus complexe et plus exigeante en matériel.

## Utiliser un modèle local, TTS et Speech-to-Speech dans EducMaths (`EV-07` / `EV-17`)

EducMaths intègre désormais un fournisseur **`local`** (compatible OpenAI, strictement restreint à `localhost`, `127.0.0.1` et `::1` côté serveur dans `outils/ai_proxy.py`), ainsi que des moteurs **Text-to-Speech (TTS)** et **Speech-to-Speech (S2S)** configurables dans **Réglages**.

### 1. Fournisseur IA local (Ollama / LM Studio)
1. Lance Ollama (`http://127.0.0.1:11434/v1`) ou LM Studio (`http://127.0.0.1:1234/v1` → *Developer → Start server*).
2. Ouvre **Réglages → Fournisseur IA → Local (Ollama / LM Studio)**.
3. Clique sur **Ollama** ou **LM Studio**, puis sur **↻ Détecter** pour choisir un modèle installé (ex. `qwen3:8b`, `gemma4:e4b`).
4. Optionnel : coche **Autoriser le modèle local en secours automatique** pour que la chaîne de secours bascule en local si les API cloud sont indisponibles.

### 2. Text-to-Speech (TTS) — local et API
Dans **Réglages → Modèles vocaux**, choisis :
- **Navigateur (`SpeechSynthesis`)** : gratuit, aucune installation requise, fonctionne hors ligne.
- **Local serveur (`POST /api/tts/local`)** : détecte automatiquement dans cet ordre :
  1. **Piper** (ex. binaire `piper` sur le `PATH` + chemin d’un modèle `.onnx` renseigné dans *Modèle Piper local*).
  2. **Windows SAPI (`System.Speech.Synthesis`)** : disponible nativement sous Windows, aucune installation supplémentaire.
  3. **espeak-ng / espeak** (si installé sur le `PATH`).
- **HTTP local compatible OpenAI — Mimvox / Kokoro (`local-openai`)** :
  - Relaie `POST /api/tts/local` (`engine: "openai-http"`) vers `<URL>/audio/speech` — **strictement limité à `127.0.0.1`, `localhost` et `::1`** (protection anti-SSRF dans `outils/ai_proxy.py`).
  - Configuration par défaut compatible **Mimvox** : URL `http://127.0.0.1:8765/v1`, modèle `mimvox`, voix optionnelle (ex. nom de ta voix clonée), et token API optionnel (transmis en `Authorization: Bearer …` si activé dans Mimvox → **Settings → API**).
  - **Vérifier** :
    ```powershell
    Test-Path "$env:LOCALAPPDATA\Programs\Mimvox\mimvox.exe"
    Invoke-RestMethod http://127.0.0.1:8765/v1/models
    ```
  - **Désactiver** : repasser *Synthèse vocale (TTS)* sur `Navigateur` (ou couper l’API dans **Mimvox → Settings → API**).
  - **Désinstaller Mimvox (si besoin)** :
    ```powershell
    & "$env:LOCALAPPDATA\Programs\Mimvox\unins000.exe"
    ```
  - **Réactiver / réinstaller** : réinstaller `mimvox_<version>_x64-setup.exe` depuis les releases GitHub `tarpetos/mimvox`, réactiver l’API dans Mimvox et sélectionner `HTTP local OpenAI — Mimvox / Kokoro (127.0.0.1)` dans **Réglages**.
- **Gemini TTS** (`gemini-2.5-flash-preview-tts`) : utilise ta clé API Gemini existante (retour PCM 24 kHz converti automatiquement en WAV).
- **Groq TTS** (`canopylabs/orpheus-v1-english` via `POST /api/groq/tts`) : utilise ta clé API Groq existante.

### 3. ASR local (Whisper / faster-whisper, optionnel)
Pour activer la transcription vocale locale hors ligne dans l’interrogation orale (`POST /api/asr/local`) :
```powershell
uv pip install faster-whisper
```
Vérifier / retirer :
```powershell
uv pip show faster-whisper
uv pip uninstall faster-whisper
```
Sans `faster-whisper` ni `whisper`, EducMaths répond proprement (`HTTP 501`) et reste utilisable avec le micro du navigateur ou les moteurs IA cloud.

### 4. Speech-to-Speech (S2S)
Dans **Cours → onglet 🎙 Oral → Mode Dialogue Speech-to-Speech** :
- **Pipeline universel** : enchaîne `ASR → LLM (local Ollama/LM Studio ou cloud) → TTS (navigateur / local / Gemini / Groq)` — peut fonctionner **100 % hors ligne**.
- **Gemini Live Speech-to-Speech** : dialogue audio bidirectionnel en streaming WebSocket (`gemini-2.5-flash-native-audio-preview-12-2025`, configurable dans Réglages).

