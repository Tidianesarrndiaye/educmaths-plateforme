# Étude — Diagrammes UML et graphiques dans le lecteur et les retours IA (`EV-24`)

> **Statut** : `Lot 1 (UML / Mermaid) livré sur developpement` (Chart.js / tracés analytiques conservés en phase suivante)
> **Date** : 2026-12-22
> **Branche cible** : `developpement`

Ce document présente les options possibles pour permettre à **EducMaths** d’afficher des **diagrammes UML / schémas conceptuels**, des **graphiques quantitatifs** et des **représentations issues de la transcription vocale**, ainsi que leur impact technique, leurs besoins et un découpage par phases avant validation.

---

## 1. Clarification du périmètre : les trois « lecteurs » concernés

Dans le dépôt, la notion de lecture et de retour IA recouvre trois surfaces complémentaires :

| Surface | Fichiers actuels | Rôle vis-à-vis des diagrammes |
|---|---|---|
| **1. Lecteur Markdown & retours IA** | `js/common.js` (`renderMarkdown`, `renderAiText`), `css/markdown.css`, `#note-render`, `#resume-render`, `#td-slots`, `assistant.html`, `js/context-chat.js`, `js/app-planning.js` | Point d’entrée unique : afficher directement les blocs de diagrammes et graphiques dans les notes, résumés, corrections de TD, chat contextuel et planning IA. |
| **2. Lecteur de transcription / dictée** | `cours.html` (`#note-transcribe-panel`), `js/dictation-transcript.js`, `js/app-cours.js` (`formatTranscriptWithAI`) | Repérer des explications orales de schémas/diagrammes et proposer de les reconstruire en blocs visuels dans la note générée (avec repère temporel `[M:SS]` et mention de vérification). |
| **3. Lecteur dédié plein écran** | `lecteur.html`, `js/app-lecteur.js`, `js/db.js` (`viewer_transfer`) | Permettre d’ouvrir un diagramme en grand (zoom/pan, export SVG/PNG), et éventuellement de prévisualiser les fichiers `.md` (avec KaTeX et diagrammes) au lieu de texte brut `<pre>`. |

---

## 2. État actuel du dépôt (points d’ancrage)

- **Pipeline de rendu centralisé** : tous les rendus riches passent déjà par `EM_COMMON.renderAiText(el, raw)` (`js/common.js`). `renderMarkdown()` reconnaît déjà les blocs clôturés ```` ```lang ... ``` ```` (actuellement rendus en `<pre><code>` échappé).
- **Modèle 100 % local, sans CDN ni étape de build** : les bibliothèques tierces sont figées dans `vendor/` :
  - `vendor/katex/` : **~1,35 Mo**
  - `vendor/codemirror/` : **~594 Ko** (bundle IIFE unique généré hors dépôt avec `esbuild`, voir `vendor/codemirror/BUILD.md`)
- **Cache HTTP déjà prêt** : `outils/serveur.py` sert déjà tout ce qui est sous `/vendor/` avec `Cache-Control: public, max-age=604800, immutable`.
- **Impression / PDF existante (`EV-04`)** : `js/export-doc.js` et `css/markdown.css` (`@media print`) préservent déjà KaTeX, images et tableaux, mais `triggerPrint()` appelle `window.print()` **de façon synchrone** — un point important à adapter pour le rendu asynchrone de diagrammes.
- **Consignes IA centralisées** : `EM_COMMON.LATEX_INSTRUCTION` (`js/common.js`) est déjà injectée dans les prompts (`app-cours.js`, `app-assistant.js`, `context-chat.js`).
- **Contrainte actuelle de `formatTranscriptWithAI`** (`js/app-cours.js`) : le prompt indique explicitement *« N'invente et n'ajoute AUCUN contenu, résultat ou explication qui n'est pas dans le texte source »*. L’ajout de schémas reconstruits devra être encadré explicitement pour rester cohérent avec cette règle.
- **`lecteur.html` minimal** : aujourd’hui, `js/app-lecteur.js` ne gère que `pdf`, `image`, `text` (via `<pre>`) et `other`, sans KaTeX ni `renderMarkdown`.

---

## 3. Ce qu’on peut faire (catalogue des capacités)

### A. Diagrammes UML et schémas structurels (```` ```mermaid ````)

Idéal pour l’informatique, le génie logiciel, l’architecture, la modélisation, l’algorithmique et les synthèses de cours :

- Diagramme de **classes UML** (`classDiagram`)
- Diagramme de **séquence UML** (`sequenceDiagram`)
- Diagramme d’**états / automates** (`stateDiagram-v2`)
- **Organigrammes / logigrammes / arbres de décision** (`flowchart TD` / `LR`)
- Diagramme **Entité-Association / MCD** (`erDiagram`)
- **Chronologie / planning / Gantt** (`gantt`, `timeline`)
- **Cartes mentales** (`mindmap`) et graphes de dépendances

> **Limite à connaître** : Mermaid ne couvre pas nativement le **diagramme de cas d’utilisation UML** standard (acteurs bonhommes / ellipses) — il peut l’approximer via `flowchart`, mais moins proprement que PlantUML.

### B. Graphiques de données et statistiques (```` ```chart ````)

Idéal pour les probabilités/statistiques, la physique, l’économie, la comparaison de résultats de TD ou l’analyse de séries :

- Courbes (une ou plusieurs séries)
- Histogrammes / barres verticales ou horizontales
- Nuages de points (`scatter`)
- Secteurs / anneaux (`pie`, `doughnut`)
- Aires / radars (`radar`)

Représentation recommandée : **bloc JSON déclaratif strict** (aucune fonction JS ni `eval`), lisible et facilement générable par l’IA :

````markdown
```chart
{
  "type": "line",
  "title": "Convergence de la suite (u_n)",
  "labels": ["0", "1", "2", "3", "4"],
  "datasets": [{ "label": "u_n", "data": [2, 1.5, 1.417, 1.414, 1.414] }],
  "xLabel": "n",
  "yLabel": "u_n"
}
```
````

*(Mermaid propose aussi `xychart-beta` pour des barres/lignes très simples, mais ses capacités d’axes, légendes, nuages de points et courbes multi-séries restent nettement inférieures à Chart.js.)*

### C. Tracés de fonctions mathématiques et schémas géométriques (```` ```plot ````)

Spécifique aux cours de maths/physique (tracé de $f(x)$, tangentes, aires, asymptotes, vecteurs, repères orthonormés) :

- **Approche pragmatique (sans moteur lourd)** : l’IA peut fournir des points échantillonnés dans un `chart` (`line`/`scatter`) — simple, sûr, immédiatement disponible en Phase 2.
- **Approche dédiée (Phase 2 ou 3 si souhaitée)** : un petit moteur déclaratif SVG local (`js/plot-renderer.js`, ~150–300 lignes sans CDN) capable de tracer des expressions évaluées via un **parseur arithmétique sûr** (sans `eval` ni `new Function`), ou une bibliothèque dédiée vendorisée (ex. `function-plot` / `JSXGraph`).

### D. Détection et reproduction depuis la transcription audio

Pendant une dictée de cours, un enseignant décrit souvent un schéma au tableau :

- *« On trace un axe des abscisses avec le temps, en ordonnée la tension qui charge exponentiellement vers $E$ »*
- *« La classe Compte a deux sous-classes CompteCourant et CompteEpargne, et possède un client »*
- *« L’état En attente passe à Payé sur l’événement valider, sinon Annulé »*

**Ce qui est réaliste** :
1. L’IA repère ces descriptions dans la transcription brute lors de **✨ Mettre en forme IA** (`formatTranscriptWithAI`).
2. Elle génère un bloc ` ```mermaid ` ou ` ```chart ` placé juste après le paragraphe correspondant, en conservant le repère temporel `[M:SS]` s’il est activé.
3. Elle ajoute systématiquement un avertissement court et visible :
   `> ⚠️ Schéma reconstruit à partir de la description orale — vérifier les labels, sens des flèches et valeurs par rapport au tableau.`

**Ce qui ne doit PAS être fait automatiquement** :
- Inventer des valeurs numériques ou des relations absentes de l’oral pour « remplir » un diagramme.
- Transformer silencieusement un long texte abstrait en schéma sans consentement : il vaut mieux une **case à cocher dédiée** dans le lecteur de dictée (ex. `☑ Schémas IA (UML / graphiques)`) et/ou un réglage global.

### E. Expérience interactive dans le lecteur et dans `lecteur.html`

Pour chaque bloc rendu (`.em-diagram`) :
- **Barre d’actions discrète** au survol / en en-tête : `Code` (basculer rendu ↔ source), `Copier`, `SVG` / `PNG` (télécharger), `↗ Agrandir` (ouvrir dans `lecteur.html` en plein écran avec zoom/pan).
- **Repli propre en cas d’erreur IA** : si le LLM génère une syntaxe Mermaid invalide (parenthèse manquante, label non quoté, etc.), afficher un encadré discret *« Diagramme invalide (erreur de syntaxe) »* + le code source intact + (optionnel en Phase 4) un bouton **Corriger avec l’IA**.
- **Éditeur de notes (`js/editor-enhanced.js`)** : ajout optionnel de boutons de modèle (`UML` / `Graphique`) dans la barre d’outils CodeMirror, sans changer le modèle d’édition texte.
- **Évolution de `lecteur.html`** :
  - Nouveau `kind=diagram` (transmis via `EM_DB.putViewerTransfer`, aucun changement serveur) avec zoom/pan + export SVG/PNG.
  - Amélioration optionnelle de `kind=text` pour `.md` : proposer un basculement `Rendu` (Markdown + KaTeX + diagrammes) ↔ `Brut` (`<pre>`).

---

## 4. Comparaison des options techniques (100 % local, sans CDN)

| Option | Cas couverts | Poids local estimé (`vendor/`) | Rendu | Hors ligne | Risque sécurité / XSS | Recommandation |
|---|---|---|---|---|---|---|
| **Mermaid.js (vendorisé)** | UML (classes, séquence, états, ER), flowcharts, Gantt, mindmap, `xychart-beta` | ~2,5–3,5 Mo brut (~0,8–1 Mo gzip) — **chargé à la demande** | SVG net (vectoriel) | ✅ Total | Faible avec `securityLevel: "strict"` | **Oui — cœur Phase 1** |
| **Chart.js (vendorisé)** | Courbes, barres, scatter, secteurs, radars | ~200 Ko brut (~65 Ko gzip) | Canvas (export PNG / SVG print) | ✅ Total | Très faible (JSON strict, zéro `eval`) | **Oui — cœur Phase 2** |
| **PlantUML** | UML très complet (dont cas d’utilisation stricts) | Nécessite JVM + serveur ou JAR (~20+ Mo) ou API externe | SVG / PNG | ❌ Lourd / externe | Moyen | **Non** (contraire à la légèreté locale) |
| **Graphviz WASM (`@viz-js/viz`)** | Graphes orientés complexes (DOT) | ~1,2–2 Mo WASM | SVG | ✅ Total | Faible | Optionnel plus tard (redondant pour UML courant) |
| **SVG brut généré directement par l’IA** | Schémas libres / géométrie | 0 Ko | SVG | ✅ Total | **Élevé** (XSS, `<script>`, `onload`, géométrie souvent cassée) | **Déconseillé** par défaut (ou uniquement en `<iframe sandbox="">` sans script) |
| **Petit moteur SVG maison (`plot`)** | Courbes $f(x)$, axes orthonormés, tangentes simples | ~10–15 Ko JS | SVG | ✅ Total | Très faible si parseur math sûr (sans `eval`) | **À étudier** pour Phase 2/3 si tracés analytiques fréquents |

> **Pourquoi le format Markdown clôturé (` ```mermaid `, ` ```chart `) est supérieur au HTML/SVG stocké** :
> - Les fichiers `.md` restent **100 % texte, légers, versionnables et portables** (compatibles nativement avec GitHub, VS Code, Obsidian et l’export `.md` `EV-04`).
> - Aucun nouveau stockage binaire dans `data/attachments/` ni de modification du schéma SQLite `data/educmaths.sqlite`.
> - Si le rendu échoue ou est désactivé, l’utilisateur conserve un code lisible et éditable.

---

## 5. Architecture cible proposée

Principe : **aucun impact sur les pages sans diagramme** grâce au chargement paresseux (lazy-load).

```mermaid
flowchart LR
    A["Note / Résumé / Réponse IA / TD (Markdown)"] --> B["EM_COMMON.renderMarkdown()"]
    B --> C["Bloc standard (<pre><code>)"]
    B --> D["Bloc mermaid / chart -> <figure class='em-diagram'> (source échappée)"]
    D --> E["EM_COMMON.renderAiText()"]
    E --> F["EM_DIAGRAMS.enhance(el)"]
    F --> G{"Bloc présent ?"}
    G -- "Non" --> H["Aucun script vendor chargé"]
    G -- "Oui (mermaid)" --> I["Lazy-load vendor/mermaid -> SVG strict"]
    G -- "Oui (chart)" --> J["Lazy-load vendor/chartjs -> Canvas"]
    I --> K["Actions : Code / Copier / SVG / PNG / lect. plein écran"]
    J --> K
    I -. "Erreur syntaxe" .-> L["Message d'erreur + code source intact"]
    J -. "JSON invalide" .-> L
```

### Fichiers nouveaux ou modifiés (prévisionnel)

| Fichier | Type de changement | Rôle |
|---|---|---|
| `vendor/mermaid/` | Nouveau (statique, MIT) | Bundle IIFE local + `BUILD.md` (même modèle que `vendor/codemirror/BUILD.md`). |
| `vendor/chartjs/` *(Phase 2)* | Nouveau (statique, MIT) | Bundle UMD/IIFE local Chart.js + notice de licence. |
| `js/diagram-renderer.js` | Nouveau | Module `window.EM_DIAGRAMS` : détection, lazy-load unique, file d’attente sérialisée, thème clair/sombre, sanitisation JSON, export SVG/PNG, ouverture dans `lecteur.html`. |
| `js/common.js` | Modification ciblée | Reconnaissance des blocs `mermaid` / `chart` dans `renderMarkdown()`, appel `EM_DIAGRAMS.enhance(el)` depuis `renderAiText()`, ajout de `DIAGRAM_INSTRUCTION`. |
| `css/markdown.css` | Modification ciblée | Styles `.em-diagram`, barre d’actions, états d’erreur, adaptation thème sombre/clair et `@media print`. |
| `js/export-doc.js` | Modification ciblée | Attendre le rendu complet des diagrammes (et convertir les `<canvas>` Chart.js en `<img>` temporaire) avant `window.print()`. |
| `js/app-assistant.js`, `js/context-chat.js`, `js/app-cours.js` | Modification ciblée | Injection de `DIAGRAM_INSTRUCTION` dans les prompts concernés ; case optionnelle dans la dictée (`formatTranscriptWithAI`) en Phase 3. |
| `lecteur.html`, `js/app-lecteur.js` *(Phase 3)* | Modification ciblée | Mode `kind=diagram` plein écran (zoom/pan + export) et mode aperçu `.md` riche. |
| `js/editor-enhanced.js` *(Phase 3)* | Modification ciblée | Boutons d’insertion de modèles `UML` et `Graphique` dans la barre d’outils CodeMirror. |
| Pages HTML | Modification minime | Chargement de `js/diagram-renderer.js` (léger, ~5–8 Ko) — les gros bundles `vendor/` ne sont **jamais** chargés au boot. |
| `outils/serveur.py` | **Aucun changement requis** | `/vendor/` est déjà servi avec cache `immutable`. |

---

## 6. Analyse des impacts

### Performance & taille du dépôt
- **Impact sur le poids Git** : ajout d’environ **2,5–3,5 Mo** pour `vendor/mermaid/` (+ **~200 Ko** pour `vendor/chartjs/` en Phase 2).
- **Impact sur le temps de chargement des pages** : **quasi nul** si les gros bundles sont chargés à la demande uniquement lorsqu’un bloc diagramme est détecté. Le petit adaptateur `js/diagram-renderer.js` reste négligeable (~5–8 Ko).
- **Navigation fluide (`js/router.js`)** : les scripts vendor chargés dynamiquement restent en cache mémoire navigateur et HTTP (`immutable`).

### Sécurité & fiabilité
- **Mermaid** : configurer impérativement `securityLevel: "strict"` (empêche les scripts inline et les gestionnaires de clic arbitraires). Désactiver les liens `javascript:` et vérifier le comportement avec des labels contenant des caractères spéciaux (parenthèses, `<`, `>`, guillemets).
- **Chart.js** : valider le JSON via `JSON.parse()` + liste blanche stricte des champs (`type`, `title`, `labels`, `datasets`, `xLabel`, `yLabel`, `options` minimal), plafonner le nombre de points/séries pour éviter un gel navigateur sur une réponse IA aberrante, **aucun `eval` ni callback JS**.
- **SVG libre produit par l’IA** : non retenu par défaut pour éviter les risques XSS et les rendus cassés.
- **Erreurs fréquentes des LLM** : les modèles (surtout petits ou locaux type Ollama) oublient parfois des guillemets autour de labels contenant `(` ou `:` en Mermaid, ou cassent le JSON. Le repli doit **toujours** préserver le code source et ne jamais casser le rendu du reste du message.

### Coûts, quotas et qualité des prompts IA
- **Surcoût en tokens** : `DIAGRAM_INSTRUCTION` doit rester compacte (~80–120 tokens) et inviter l’IA à ne produire un diagramme **que lorsque cela aide réellement à comprendre** (ou sur demande explicite), pour éviter de gonfler les réponses et consommer les quotas.
- **Découpage de `formatTranscriptWithAI`** : les longs cours découpés en chunks doivent éviter qu’un bloc ` ```mermaid ` soit coupé au milieu — vérifier l’usage de `splitTranscriptForFormatting` (ne pas scinder à l’intérieur d’une description de schéma, et en Phase 3 garder un `maxTokens` confortable).
- **Cohérence pédagogique** : distinction claire entre contenu *dicté* et schéma *reconstruit à partir de la description orale* (mention `⚠️ à vérifier`).

### Export imprimable / PDF (`EV-04`) et Markdown autonome
- **Export `.md`** : aucun effort, les blocs ` ```mermaid ` et ` ```chart ` sont nativement conservés.
- **Impression / PDF** :
  - `preparePrintSession()` doit attendre que tous les `.em-diagram` soient finis (`Promise`) avant d’appeler `window.print()`.
  - Les diagrammes Mermaid (SVG) s’impriment très bien en vectoriel, mais il faut **forcer la palette claire** lors de l’impression même si l’interface est en thème sombre (re-rendu ou styles CSS `@media print`).
  - Les `<canvas>` Chart.js sont parfois mal rendus à l’impression selon le navigateur → conversion temporaire en `<img>` PNG haute densité (`devicePixelRatio >= 2`) juste avant `window.print()`.

### RAG (`EV-13`) & Recherche globale (`EV-02`)
- **Compatibilité immédiate** : les blocs restent du texte indexable dans `notes/*.md` et `resumes/*.md`.
- **Effet secondaire mineur** : de très gros blocs JSON `chart` (des centaines de nombres) peuvent diluer légèrement la pertinence BM25 ; si constaté à l’usage, `outils/rag_index.py` pourra ultérieurement ignorer les tableaux numériques bruts tout en conservant `title`, `xLabel`, `yLabel` et `label`.

### Thème clair / sombre & tests
- **Thème** : Mermaid génère des couleurs SVG figées à l’instant du rendu — il faudra écouter le changement de thème (`EM_COMMON.toggleTheme`) et re-rendre les diagrammes visibles depuis leur attribut source `data-diagram-code`.
- **Tests à prévoir** :
  - Non-régression `tests/core.test.js` (`renderMarkdown` continue d’échapper les liens dangereux et les blocs inconnus).
  - Tests unitaires JS pour l’extraction des blocs `mermaid` / `chart`, la validation JSON stricte (rejet des fonctions/clés interdites, plafond de taille), le fallback en cas d’erreur, et l’export `export-doc.js` asynchrone.
  - Vérification visuelle dans un onglet navigateur séparé sur le port dédié de `developpement` (`8744`) en thèmes clair, sombre et aperçu d’impression.

---

## 7. Besoins & prérequis

| Catégorie | Besoin | Obligatoire ? |
|---|---|---|
| **Runtime utilisateur (navigateur)** | Navigateur moderne récent (déjà requis pour ES modules/KaTeX/CodeMirror). Aucune installation. | Oui |
| **Serveur Python (`outils/serveur.py`)** | Aucune nouvelle dépendance Python (ni Java, ni Graphviz, ni headless Chrome). | Non (inchangé) |
| **Outil de build ponctuel (développeur)** | Node/npm avec `esbuild` **une seule fois** pour générer `vendor/mermaid/` (exactement comme `vendor/codemirror/BUILD.md`). Non requis au quotidien. | Oui (Phase 1) |
| **Licences** | Mermaid (`MIT`), Chart.js (`MIT`) — compatibles avec le dépôt. | Oui |
| **Espace disque dépôt** | ~2,5–3,5 Mo (`mermaid`) + ~0,2 Mo (`chart.js`) = **~3 à 3,7 Mo** dans `vendor/`. | Oui |
| **Base de données / migration** | Aucune migration `data/educmaths.sqlite` ni `data/state.json`. | Non |

---

## 8. Plan de mise en œuvre proposé (par phases)

### Phase 1 — MVP UML & schémas (`mermaid`)
- Vendoriser Mermaid (`vendor/mermaid/` + `BUILD.md`) avec chargement paresseux.
- Créer `js/diagram-renderer.js` (`securityLevel: "strict"`, re-rendu sur changement de thème, bascule Code/Rendu, Copier, Export SVG, fallback d’erreur propre).
- Brancher dans `EM_COMMON.renderMarkdown()` / `renderAiText()` et `css/markdown.css`.
- Adapter `js/export-doc.js` pour attendre le rendu (et forcer le thème clair à l’impression).
- Ajouter `EM_COMMON.DIAGRAM_INSTRUCTION` dans l’assistant, le chat contextuel, les résumés et les corrections TD.
- Ajouter les tests de non-régression JS (`tests/core.test.js` et suite dédiée si pertinent) + vérification navigateur sur `:8744`.

### Phase 2 — Graphiques quantitatifs (`chart`) & option tracés maths (`plot`)
- Vendoriser Chart.js (`vendor/chartjs/`) avec chargement paresseux.
- Ajouter le rendu JSON déclaratif validé dans `js/diagram-renderer.js` + export PNG + conversion `canvas → img` pour l’impression PDF.
- Étendre `DIAGRAM_INSTRUCTION` avec un exemple minimal `chart`.
- *(Option selon validation)* Ajouter un petit traceur SVG analytique `plot` (sans `eval`) pour les fonctions $f(x)$.

### Phase 3 — Dictée / transcription & `lecteur.html` enrichi
- Ajouter une option explicite dans le lecteur de dictée (ex. `☑ Reconstruire les diagrammes décrits`) intégrée à `formatTranscriptWithAI` (`js/app-cours.js`), avec repère `[M:SS]` et avertissement `⚠️ à vérifier`.
- Enrichir `lecteur.html` / `js/app-lecteur.js` : vue plein écran `kind=diagram` (zoom/pan, export SVG/PNG) et option de rendu Markdown + KaTeX + diagrammes pour les fichiers `.md`.
- Ajouter des modèles d’insertion rapide (`UML`, `Graphique`) dans la barre d’outils de `js/editor-enhanced.js`.

### Phase 4 — Confort avancé *(optionnel)*
- Bouton **✨ Corriger la syntaxe avec l’IA** sur les diagrammes en erreur.
- Réglages dédiés dans `reglages.html` (activer/désactiver les suggestions automatiques de diagrammes, préférence dictée par défaut).
- Aperçu en temps réel à côté de l’éditeur CodeMirror.
- Exclusion éventuelle des gros tableaux numériques JSON de l’indexation BM25 (`outils/rag_index.py`) si la qualité de recherche baisse.

---

## 9. Périmètre validé & points restants

### Décisions retenues (2026-12-22)

1. **Lot actif = UML uniquement (`mermaid`)** : démarrage sur les diagrammes UML / schémas conceptuels via `mermaid` vendorisé en local (chargé à la demande, `securityLevel: "strict"`). **Chart.js** et les tracés mathématiques dédiés (`plot`) sont conservés dans cette étude pour une phase ultérieure.
2. **Illustration IA lors de la mise en forme** : dans `formatTranscriptWithAI` (dictée et mise en forme d’une note), l’IA peut **illustrer les notions ou relations** par un diagramme UML (` ```mermaid `) lorsque cela clarifie le contenu ou qu’un schéma est décrit à l’oral — sans inventer de faits absents de la source, et avec une mention courte `⚠️ Schéma généré par l’IA — à vérifier`. *(Même approche à retenir pour les graphes quand la Phase 2 sera activée.)*
3. **Saisie manuelle en prise de notes** : l’utilisateur peut taper librement des blocs ```` ```mermaid ```` dans ses notes Markdown (`js/editor-enhanced.js`), avec un **bouton d’insertion de modèle UML** dans la barre d’outils CodeMirror et rendu dans l’aperçu **👁 Aperçu**.
4. **Hors lot immédiat (conservé pour plus tard)** : Chart.js (` ```chart `), traceur SVG de fonctions (` ```plot `), prévisualisation riche `.md` dans `lecteur.html` et bouton « Corriger avec l’IA » sur erreur de syntaxe Mermaid.

### Points mineurs ajustables pendant l’implémentation

- **Bouton / case dictée** : case à cocher *« Illustrer avec des diagrammes (UML) »* (activée par défaut si l’on veut le comportement spontané, tout en restant désactivable en un clic).
- **`lecteur.html`** : conserver au minimum le bouton *« Agrandir »* plein écran (`kind=diagram`, zoom/pan + export SVG) si souhaité, ou l’ajouter juste après le MVP.
