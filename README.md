# EducMaths — plateforme de suivi S7 (ECC Casablanca)

Plateforme 100% locale (aucun serveur externe requis) pour préparer et suivre
tes cours du Semestre 7 de l'École Centrale Casablanca :
- **Instabilité et bifurcation de structures minces** (Bifurcation)
- **Équations aux dérivées partielles** (EDP)
- **Optimisation Stochastique**
- **Data Analysis**
- **Recherche opérationnelle et optimisation combinatoire** (RO)
- **Modélisation et simulation des systèmes dynamiques** (Modé. & Sim. SD)
- … et toute autre matière que tu ajoutes ensuite.

---

## Démarrage rapide

**Option recommandée (persistance sur disque et appels API fluides) :** lance le serveur
local fourni dans le dossier du projet, puis ouvre l'adresse indiquée dans ton navigateur.

```bash
# Avec Python 3 standard :
python3 outils/serveur.py

# Ou avec uv (si installé) :
uv run python outils/serveur.py

# Puis ouvre dans ton navigateur :
# http://localhost:8743/index.html
```

> **Pourquoi le port 8743 ?** Ce port a été choisi pour éviter tout conflit avec d'autres
> services de développement courants (8000, 3000, 8080, etc.).

### Comment fonctionne `outils/serveur.py` ?
- Il sert tous les fichiers statiques du site (HTML, CSS, JS, KaTeX local, supports de cours).
- Il fournit l'API `/api/state` qui sauvegarde l'état complet du site (matières, cours, résumés,
  TDs, tests, réglages) dans le fichier **`data/state.json`**, à la racine du projet, en plus
  d'IndexedDB. Résultat : tes données ne dépendent plus d'un navigateur ou d'un profil précis, et
  survivent à un nettoyage de cache ("Effacer les données de navigation"). `data/` est exclu de Git.
- Il fournit l'API `/api/notes` qui gère un véritable **système de notes Markdown multi-fichiers**
  stockées directement sur disque sous `S7-2026-2027/<dossier matière>/notes/` (voir détails plus bas).
- Il **importe automatiquement les nouveaux fichiers** de `S7-2026-2027/` (cours, TD/TP, corrections) à
  chaque démarrage, et à la demande via l'API `/api/importer` (bouton **📥 Importer les fichiers** de la
  barre latérale — voir « Lancer la synchronisation » plus bas).
- Il intègre un système de **double journalisation (console + fichier conservé)** : les requêtes
  et événements s'affichent en temps réel dans ton terminal tout en étant enregistrés et conservés dans
  **`data/serveur.log`** (rotation automatique par tranches de 5 Mo pour préserver l'espace disque).
- Pour analyser l'activité du serveur (appareils connectés, pages les plus vues, erreurs éventuelles) :
  ```bash
  python3 outils/analyser_logs.py
  # ou directement :
  python3 outils/serveur.py --analyser
  ```
- Si le serveur n'est pas lancé (ex. double-clic direct sur `index.html`), le site fonctionne quand
  même avec IndexedDB seul dans le navigateur.

### Accès depuis un téléphone ou une tablette (même réseau Wi-Fi / point d'accès) :
Le serveur écoute automatiquement sur toutes les interfaces (`0.0.0.0:8743`).

1. Sur le PC, relève ton adresse IP locale : `ipconfig` (Windows) → adresse IPv4 de la carte Wi-Fi
   ou du point d'accès mobile partagé (ex. `192.168.1.50` ou `192.168.137.1`).
2. Lance `python3 outils/serveur.py`.
3. Sur ton téléphone (connecté au même réseau Wi-Fi ou au point d'accès du PC), ouvre :
   `http://<IP-du-PC>:8743/index.html`.

> [!NOTE]
> Le navigateur mobile affichera "Non sécurisé" car la connexion locale est en HTTP. C'est tout à fait
> normal et sans risque : la liaison reste cantonnée à ton réseau personnel local, et les requêtes
> vers les API d'IA (Claude, Gemini, Mistral) partent toujours en HTTPS direct depuis le navigateur.

---

## Ce que tu dois faire au premier lancement

### 1. Configurer ta clé API IA (Deux options au choix)

#### Option A : Fichier de configuration locale (Recommandée — pérenne)
Pour ne pas avoir à ressaisir tes clés à chaque changement de navigateur ou d'appareil sur cette machine :
1. Copie le fichier exemple :
   ```bash
   cp js/config.local.example.js js/config.local.js
   ```
2. Édite `js/config.local.js` et renseigne tes clés API :
   ```javascript
   window.EM_DEFAULT_KEYS = {
     claude: "sk-ant-...",
     gemini: "AIza...",
     mistral: "...",
   };
   ```
3. Ce fichier est ignoré par Git (`.gitignore`) : ta clé reste strictement confidentielle sur ta machine.
   Au premier chargement, la plateforme injecte automatiquement ces clés dans tes réglages.

#### Option B : Directement depuis l'interface
1. Ouvre la page **Assistant IA**, puis clique sur **⚙️ Réglages** en haut à droite.
2. Choisis ton **fournisseur IA** (Claude, Gemini ou Mistral) et colle ta clé API :
   - [console.anthropic.com](https://console.anthropic.com) pour **Claude** (Anthropic)
   - [aistudio.google.com/apikey](https://aistudio.google.com/apikey) pour **Gemini** (Google AI Studio)
   - [console.mistral.ai](https://console.mistral.ai) pour **Mistral** (La Plateforme)
3. Clique sur **Enregistrer les réglages**.

### 2. Modèles disponibles et recommandations
- **Claude (Anthropic) :**
  - `claude-sonnet-5` (Recommandé — équilibre parfait capacités / vitesse)
  - `claude-opus-5` (Raisonnement maximal pour démonstrations complexes)
  - `claude-haiku-4-5` (Ultra-rapide et économique)
  - `claude-fable-5` (Capacités avancées)
  - *Prompt caching éphémère activé automatiquement* : le support de cours n'est facturé qu'une fois dans une conversation.
- **Gemini (Google AI Studio) :**
  - `gemini-flash-lite-latest` (Recommandé — réponse en < 2s, évite les saturations *503 High Demand*)
  - `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-flash-latest`, `gemini-3.7-flash`
  - *Prompt caching natif et gratuit sur Gemini*.
- **Mistral :**
  - `mistral-large-latest` (Excellent pour le texte et le raisonnement — et **nativement multimodal**, donc utilisable aussi pour lire tes photos de copies ou PDFs de TD)
  - `mistral-small-latest` (Économique — également multimodal)
  - ⚠️ `pixtral-large-latest` est déprécié : Mistral a remplacé Pixtral par des modèles Large/Small/Ministral nativement multimodaux, plus besoin d'un modèle "vision" à part.
  - *Prompt caching activé automatiquement*.
  - Mistral ne publie plus de liste fixe de modèles inclus dans l'offre gratuite ("Experiment") : ça dépend de ton compte. Vérifie ce qui t'est accessible sur [console.mistral.ai](https://console.mistral.ai) → **Admin Console → Limits**.

### 3. Date de rentrée et paramètres pédagogiques
- Ajuste la **date de rentrée S7** (par défaut : `2026-09-02`) pour recalculer l'ensemble de l'emploi du temps.
- Ajuste le **nombre de TD par défaut par cours** (3 par défaut, personnalisable par la suite).

---

## Prise de notes et gestion des cours

Pour chaque cours (`Matière → Cours`), l'interface te propose 4 onglets :

### 1. Onglet Cours : Notes multiples & Pièces jointes
- **Système de notes multiples Markdown & LaTeX :**
  - Crée autant de notes que nécessaire par cours via **＋ Nouvelle note**.
  - Chaque note possède son propre titre, sa date de dernière modification et un bouton de suppression **🗑**.
  - Bascule en un clic entre **✏️ Modifier** et **👁 Aperçu** : le texte Markdown est formaté proprement et toutes les formules mathématiques LaTeX (`$...$` en ligne ou `$$...$$` en bloc) sont rendues localement via KaTeX.
  - **Sauvegarde automatique intégrée** : un mécanisme d'autosave (avec indicateur d'état) enregistre tes modifications au fil de la frappe.
  - **Notes stockées sous forme de vrais fichiers `.md` :** lorsque `outils/serveur.py` tourne, tes notes sont écrites sur disque dans `S7-2026-2027/<dossier matière>/notes/<Titre du cours> — <Titre de la note>.md`. Tu peux ainsi les consulter ou les éditer avec un éditeur tiers (Obsidian, VS Code, Typora...) : tout fichier `.md` déposé dans ce dossier apparaît automatiquement sur la plateforme !
- **Pièces jointes personnelles :**
  - Dépose tes polycopiés, photos de tableau ou diapos (PDF, images, `.txt`).
  - Chaque fichier dispose d'un bouton **👁 Lire** ouvrant le lecteur haute visibilité intégré (ou `lecteur.html` en plein écran dans un nouvel onglet).
- **Support officiel du cours :**
  - Lorsqu'un support officiel est connecté depuis `S7-2026-2027/`, un bandeau dédié propose le bouton **▶ Lire** et intègre automatiquement ce document au contexte de travail.

### 2. Onglet Résumé
- Clique sur **🤖 Générer / régénérer avec l'IA** : l'IA synthétise automatiquement le cours en s'appuyant à la fois sur tes notes saisies et sur le PDF officiel connecté.
- Rendu KaTeX interactif avec bascule **👁 Aperçu / ✏️ Modifier**.

### 3. Onglet TDs
- Emplacements de TD numérotés par cours.
- Énoncé officiel pré-rempli automatiquement s'il a été détecté dans `S7-2026-2027/`, ou déposable à la main.
- Dépose ta feuille de réponse (photo, scan PDF ou document texte), puis clique sur **Corriger avec l'IA** pour obtenir une correction pas-à-pas détaillée, avec points d'amélioration et note indicative sur 20.

### 4. Onglet Test de maîtrise
- Clique sur **🤖 Générer un nouveau test** : l'IA élabore un QCM d'évaluation ciblé sur les concepts fondamentaux du cours.
- Valide tes réponses : le score est immédiatement calculé, commenté et consigné dans l'historique pour mettre à jour tes statistiques de maîtrise globale.

---

## Synchronisation des cours avec le dossier `S7-2026-2027/`

Le dossier `S7-2026-2027/` situé à la racine du projet contient tes documents officiels de cours. Il est structuré par matière :

```text
S7-2026-2027/
  bifurcation/                     # Instabilité et bifurcation
    Chap1_Intro_modèles_simples.pdf
    Chap2_Elasticité_non_linéaire.pdf
    notes/                         # Notes Markdown générées par le site
      Cours 1 — Méthodes de perturbation.md
  edp/                             # Équations aux dérivées partielles
    EDP_Ch1.pdf
    notes/
  optim-stochastique/              # Optimisation Stochastique
    Cours-Opti-stochastique.pdf
    TD1-Gradient.pdf
    notes/
  Data-Analysis/                   # Data Analysis
    Cours Data Analysis.pdf
    TPs/
      TP1.pdf
  RO/                              # Recherche Opérationnelle
    01_Intro_ROOC.pdf
    TD/
      TD1_FMS.pdf
  Modelisation et simulation des SD/ # Modélisation & Simulation des SD
    1. Introduction à la simulation.pdf
    TD1_Generation de nombre.pdf
```

### Lancer la synchronisation

Quand `outils/serveur.py` tourne, il n'y a **rien à lancer à la main** : la bibliothèque est synchronisée
à chaque démarrage du serveur, et le bouton **📥 Importer les fichiers** (en bas de la barre latérale,
sur toutes les pages) rescanne `S7-2026-2027/` à la demande — il affiche les fichiers nouvellement
connectés (ex : `TP2 (Data Analysis)`) puis recharge la page. La synchronisation est appliquée
même lorsqu'aucun fichier nouveau n'est détecté : les matières et leurs rattachements sont
ainsi remis à jour.

Les **TD et TP partagent la section TD/TP**, y compris les documents sans numéro. Plusieurs
formats de document sont acceptés à l'import automatique (PDF, Markdown et texte). Les images
et les ressources des sous-dossiers techniques (`sources`, `code`, `img`, `assets`, etc.)
sont ignorées dans les listes TD/TP et Corrections ; les fichiers restent sur disque.
Plusieurs
dossiers reconnus comme la même matière sont réunis dans une seule bibliothèque ; leurs cours,
TD/TP, corrections et compléments sont conservés. Une matière créée sur la plateforme génère
son dossier lors de sa sauvegarde par le serveur. Inversement, un nouveau dossier matière est
reconnu à l'import, même s'il est encore vide.

La navigation reste visible : **Assistant IA** et **Emploi du temps** se trouvent dans la bande
supérieure. Le menu latéral contient l'accueil et la recherche de matières. Sélectionner une
matière ouvre un second volet avec **Cours, TD/TP, Corrections et Compléments**. Le bouton
hamburger réduit ou agrandit la liste des matières, et ouvre le menu sur mobile. Dans une matière,
la colonne de gauche est automatiquement réduite à un rail de 64 px ; ses sections restent visibles.

Pour lancer un serveur sur un autre port : `python outils/serveur.py --port 8744`.
Changer le port ne sépare pas les données : pour tester sans modifier tes cours ou ton état,
utilise une copie du projet avec ses propres dossiers `data/` et `S7-2026-2027/`.

Pour synchroniser à la main (sans serveur) la bibliothèque du site avec les fichiers présents dans ce dossier :

```bash
# Analyse l'ensemble du dossier S7-2026-2027/ :
python3 outils/importer_cours.py

# Ou avec uv :
uv run python outils/importer_cours.py

# Pour une seule matière :
python3 outils/importer_cours.py S7-2026-2027/bifurcation

# Pour déclarer une nouvelle matière non encore reconnue :
python3 outils/importer_cours.py S7-2026-2027/NouvelleMatiere \
  --slug nouvelle-matiere --name "Nom Complet" --prof "Prénom Nom" --color "#2e9c5c"
```

### Ce que fait ce script :
1. **Détection intelligente des chapitres :** Il repère les fichiers de cours (PDF, images, `.txt`, `.md`) en ignorant les corrections et rendus administratifs.
2. **Détection des TDs/TPs :** Il associe les énoncés de TD ou TP numérotés (`TD1`, `TP1`...) aux cours correspondants.
3. **Mise à jour sans écrasement :** Il régénère `js/data-library.js` sans jamais toucher à tes notes, TDs ou résultats de tests existants.
4. **Matières reconnues automatiquement dans `KNOWN_SUBJECTS` :**
   - `Bifurcation`
   - `EDP`
   - `Optimisation Stochastique`
   - `Data Analysis`
   - `RO` (Recherche opérationnelle)
   - `Modélisation et simulation des SD`

> **Mauvaise détection ?** Si un document annexe est pris pour un chapitre, utilise le bouton **🗑** sur la page du cours pour choisir entre **Retirer maintenant** ou **Exclure définitivement**.

---

## Assistant IA & Chat interactif

Accessible depuis la page **Assistant IA** (`assistant.html`) :
- **Panneau de contexte configurable et repliable :**
  - Coche *Mon emploi du temps de la semaine* pour planifier tes révisions.
  - Coche *Mes statistiques de progression* pour cibler tes points faibles.
  - Sélectionne un *Cours de référence* : l'assistant charge alors en contexte **l'intégralité du support officiel de cours (PDF/document)** ainsi que **toutes tes notes de cours**, tout en activant le prompt caching pour minimiser les coûts d'appel.
- **Rendu scientifique soigné :** Les formules mathématiques sont rendues avec KaTeX et chaque réponse comporte un bouton pour copier rapidement le contenu Markdown.

---

## Emploi du temps & Planning

Accessible depuis la page **Emploi du temps** (`planning.html`) :
- Grille hebdomadaire synchronisée avec la date de rentrée réglée.
- Bouton **Générer / mettre à jour le planning** : l'IA analyse tes échéances et ton emploi du temps pour construire une feuille de route hebdomadaire équilibrée.

### Mise à jour de l'EDT officiel :
1. **Depuis le site (Recommandé) :** clique sur **Importer un nouvel EDT**, choisis le nouveau fichier `.xlsx`. L'analyseur embarqué `js/xlsx-lite.js` lit le classeur directement dans ton navigateur et actualise la grille sans aucune transmission réseau.
2. **En ligne de commande (Secours) :**
   ```bash
   python3 outils/regenerer_donnees.py chemin/vers/EDT.xlsx
   # ou :
   uv run python outils/regenerer_donnees.py chemin/vers/EDT.xlsx
   ```

---

## Structure du projet

```text
index.html              Page d'accueil (statistiques, matières, aujourd'hui, échéances)
planning.html           Emploi du temps complet + planning de travail proposé par l'IA
matiere.html            Vue détaillée d'une matière (?slug=...) avec cours et TDs
matiere-nouvelle.html   Formulaire d'ajout d'une matière personnalisée
cours.html              Détail d'un cours (notes multiples .md, pièces jointes, résumé, TDs, test)
assistant.html          Chat IA, panneau de contexte, réglages API & modèles, sauvegarde
lecteur.html            Lecteur de pièces jointes plein écran (nouvel onglet)

css/
  style.css             Design system responsive complet, thèmes clair/sombre, scrollbars fines

js/
  ai-providers.js       Sélecteur et interface unifiée d'appel IA (EM_AI.callAI)
  claude-api.js         Client API Claude (Anthropic) avec prompt caching
  ai-gemini.js          Client API Gemini (Google AI Studio) avec support modèles Flash-Lite
  ai-mistral.js         Client API Mistral avec support vision (Pixtral) et prompt caching
  config.local.example.js Modèle de configuration pour clés API par défaut
  config.local.js       Tes clés API locales (non versionné, ignoré par Git)
  db.js                 Couche de stockage IndexedDB + synchronisation API serveur
  date-utils.js         Calculs calendaires et décalages relatifs à la rentrée
  stats.js              Calcul des pourcentages de maîtrise et indicateurs
  common.js             Sidebar responsive, utilitaires Markdown/LaTeX, toast notifications
  data-schedule.js      Structure de référence de l'EDT
  data-subjects.js      Données d'initialisation des matières et cours
  data-library.js       Bibliothèque générée reliant les fichiers de S7-2026-2027/
  xlsx-lite.js          Décompresseur et parseur .xlsx natif en JavaScript
  edt-import.js         Logique de reconstruction de la grille EDT et des séances
  app-*.js              Contrôleurs JavaScript propres à chaque vue

vendor/
  katex/                KaTeX 100% local (fichiers JS, CSS et polices) pour rendu mathématique hors-ligne

outils/
  serveur.py            Serveur local (port 8743), persistance data/state.json, API notes et logs
  analyser_logs.py      Outil CLI d'analyse et de statistiques du journal de logs
  importer_cours.py     Scanner et synchroniseur du dossier local S7-2026-2027/
  regenerer_donnees.py  Script de secours pour reparser un fichier Excel EDT
  migrer_notes_vers_dossiers_matieres.py  Migration des notes vers S7-2026-2027/<matière>/notes/
  migrer_notes_existantes.py              Migration initiale des anciennes notes textuelles

data/
  state.json            État complet du site persisté sur disque (ignoré par Git)
  serveur.log           Journal d'activité et requêtes HTTP conservé (ignoré par Git)

S7-2026-2027/           Dossier des cours, TDs et notes Markdown par matière (ignoré par Git)

tests/
  critical.test.js      Tests automatisés des fonctions critiques JavaScript (Node.js)
  test_serveur_logging.py Tests automatisés de la journalisation et de l'analyseur (Python)

pyproject.toml          Configuration du projet Python (géré avec uv, Python >= 3.12)
uv.lock                 Verrouillage reproductible des dépendances Python
requirements.txt        Spécification standard des dépendances (openpyxl)
```

---

## Sauvegarde et persistance des données

La plateforme met en œuvre une architecture de persistance robuste à deux niveaux :

1. **Sur disque via `outils/serveur.py` :**
   - L'état applicatif (matières, avancement, réglages, historiques) est synchronisé de manière atomique dans `data/state.json`.
   - Les notes de cours sont écrites sous forme de fichiers Markdown autonomes dans `S7-2026-2027/<matière>/notes/`.
   - Les données survivent au changement de navigateur, aux sessions privées et aux vidages de cache.
2. **Dans le navigateur via IndexedDB :**
   - Sert de cache local ultra-rapide et garantit le fonctionnement hors-ligne même si le serveur Python n'est pas lancé.
3. **Exports / Imports manuels :**
   - Rends-toi dans **Assistant IA → ⚙️ Réglages → Sauvegarde de mes données** pour exporter ou importer une archive `.json` complète de ton profil à tout moment.

---

## Tests de non-régression

Pour vérifier le bon fonctionnement des briques critiques (sécurité des slugs, échappement HTML, calcul des dates, connecteurs IA, sélecteur de fournisseur, persistance) :

```bash
node tests/critical.test.js
```

---

## Spécifications techniques & Sécurité

- **Zéro dépendance CDN externe :** tout le code, les polices et les librairies (KaTeX, etc.) sont hébergés localement (vendorisés dans `vendor/`) pour un fonctionnement hors-ligne garanti. Cette contrainte ne veut pas dire "que du HTML/CSS/JS écrit à la main" : on privilégie des librairies éprouvées (rendu Markdown, éditeur de texte riche, etc.) dès qu'elles apportent plus de robustesse qu'une implémentation maison, tant qu'elles peuvent être vendorisées localement et fonctionner hors-ligne.
- **Confidentialité des clés API :** Les clés restent strictement sur ta machine (`js/config.local.js` ou IndexedDB). Elles ne transitent jamais vers un serveur tiers et sont envoyées directement et uniquement aux endpoints officiels sécurisés (Anthropic, Google ou Mistral).
- **Gestion des gros documents :** Le prompt caching (Claude, Gemini, Mistral) évite de recharger ou de refacturer inutilement les gros polycopiés de cours lors des échanges successifs avec l'assistant.
- **Support multimodal :** Les corrections de TD et analyses de documents acceptent les PDF textuels, les scans et les photos de copies manuscrites.
