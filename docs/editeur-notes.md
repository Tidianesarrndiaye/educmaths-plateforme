# Éditeur de notes de cours

Documentation de l'éditeur utilisé dans l'onglet **Cours** de chaque cours (carte
« Notes »), implémenté par [`js/editor-enhanced.js`](../js/editor-enhanced.js)
(mise en forme) et [`js/app-cours.js`](../js/app-cours.js) (liste des notes,
sauvegarde, dictée vocale).

L'éditeur affiche et enregistre du **Markdown brut** (pas de rendu visuel en
direct) : les `**gras**`, `# Titre`, `$formule$`, etc. restent visibles tels
quels pendant la frappe. Pour voir le rendu final (gras, titres, formules
LaTeX), utiliser le bouton **👁 Aperçu**.

![Vue d'ensemble de l'éditeur de note](images/editor_full.png)

## 1. Barre du haut de la note

| Élément | Fonction |
|---|---|
| Champ titre | Titre de la note (sert aussi de nom de fichier `.md` sur le disque). |
| **👁 Aperçu** / **✏️ Modifier** | Bascule entre le texte brut (édition) et son rendu Markdown + LaTeX (lecture). |
| **🗑** | Supprime définitivement la note ouverte (avec son fichier `.md`). |

## 2. Panneau de dictée vocale

![Panneau de dictée](images/editor_transcribe.png)

| Bouton | Fonction |
|---|---|
| **🎙 Démarrer la dictée** / **⏹ Arrêter la dictée** | Lance/arrête la reconnaissance vocale du navigateur (Web Speech API, en français). Le texte reconnu s'affiche en direct dans la zone de brouillon en dessous, et la dictée se relance automatiquement si le navigateur la coupe (silence, réseau) tant qu'on n'a pas cliqué sur « Arrêter ». Nécessite Chrome ou Edge. |
| **➕ Insérer tel quel** | Ajoute le texte brut dicté à la fin de la note, sans passer par l'IA. |
| **✨ Mettre en forme et ajouter à la note** | Envoie le texte brut à l'IA (fournisseur choisi dans Réglages), avec en exemples 2-3 notes déjà existantes dans la matière pour reproduire ton style de mise en forme, puis ajoute le résultat à la fin de la note. |

Le brouillon (texte dicté pas encore inséré dans la note) est sauvegardé au
fil de la dictée dans le navigateur (`localStorage`, par matière/cours), et
restauré automatiquement si la page est rechargée avant d'avoir cliqué
« Insérer » ou « Mettre en forme ». Un avertissement de confirmation apparaît
aussi si on quitte/recharge la page pendant une dictée en cours ou avec un
brouillon non inséré.

## 3. Barre d'outils de mise en forme

![Barre d'outils](images/editor_toolbar.png)

| Bouton | Raccourci | Action |
|---|---|---|
| Gras | `Ctrl+B` | Entoure la sélection de `**...**`. |
| Italique | `Ctrl+I` | Entoure la sélection de `*...*`. |
| H1 / H2 / H3 | `Ctrl+1` / `Ctrl+2` / `Ctrl+3` | Insère `# ` / `## ` / `### ` en début de ligne suivante. |
| **• List** | — | Insère `- ` (élément de liste à puces). |
| **1. List** | — | Insère `1. ` (élément de liste numérotée). |
| 🔗 Lien | — | Demande une URL (et un texte si rien n'est sélectionné), insère `[texte](url)`. |
| 📷 Image | — | Demande une URL et un texte alternatif, insère `![alt](url)`. |
| `$...$` | `Ctrl+M` | Entoure la sélection d'une formule LaTeX en ligne. |
| `$$...$$` | `Ctrl+Shift+M` | Insère un bloc de formule LaTeX isolé, curseur placé au milieu. |
| Matrix | — | Demande un nombre de lignes/colonnes puis insère un squelette `\begin{bmatrix}...\end{bmatrix}` à remplir, enveloppé dans `$$...$$` (rendu en mode display, pas en ligne). |
| 🎯 Focus | `Ctrl+Shift+F` | Voir section dédiée ci-dessous. |
| 📑 TOC | — | Affiche/masque une table des matières générée à partir des lignes `#`/`##`/`###` de la note ; cliquer un titre y déplace le curseur. |

### Mode focus (🎯)

![Mode focus activé](images/editor_focus_mode.png)

Aide à se concentrer sur la ligne en cours de rédaction :
- Tout le texte passe en gris atténué.
- Seule la ligne où se trouve le curseur reste en couleur normale, avec un
  léger fond surligné, et se met à jour à chaque déplacement du curseur (clic
  ou flèches).
- On peut écrire normalement en mode focus (c'est prévu) : un bug faisait
  auparavant revenir le curseur au tout début de la ligne à chaque caractère
  tapé (le texte ressortait à l'envers) — corrigé en réécrivant
  `updateFocusLine()` pour ne plus déplacer le nœud texte du curseur quand la
  ligne active n'a pas changé, et pour restaurer explicitement la position du
  curseur sinon.

## 4. Raccourcis sans bouton dédié

- **Tab** après un mot-clé (`frac`, `sqrt`, `sum`, `int`, `matrix`, `pmatrix`,
  `cases`, `align`, `vec`, `hat`, `bar`, `dot`, `ddot`, `tilde`, `textbf`,
  `textit`, `mathbf`…) : développe un squelette LaTeX, avec `Tab` pour sauter
  d'un `{}` à remplir au suivant.
- **Auto-formatage** : taper un mot-clé suivi d'un espace (`pi`, `alpha`,
  `sum`, `RR`, `->`, `<=`, `!=`…) le convertit automatiquement en commande
  LaTeX (`\pi `, `\alpha `, `\sum `, `\mathbb{R}`, `\rightarrow `…).
- **Entrée** : continue automatiquement les listes à puces/numérotées (et en
  sort si la ligne est vide), ferme automatiquement un bloc `$$` ouvert.
- **Ctrl+Shift+D** : duplique la ligne courante.
- **Ctrl+Shift+K** : supprime la ligne courante.
- **Alt+↑ / Alt+↓** : déplace la ligne courante vers le haut/bas.
- **Coller une URL** : propose de l'insérer comme lien Markdown.
- **Coller une image** (presse-papiers) : l'insère en base64 (`![nom](data:...)`).

## 5. Bas de la note

- Indicateur d'auto-sauvegarde (« Frappe en cours… » puis « Sauvegardé à HH:MM:SS »,
  ~900 ms après la dernière frappe).
- Bouton **Enregistrer** : sauvegarde immédiate.

## Limites connues

- Pas de rendu WYSIWYG en direct : le Markdown reste visible tel quel pendant
  l'édition (utiliser « Aperçu » pour le rendu final).
- Les icônes Gras/Italique de la barre d'outils peuvent s'afficher comme des
  glyphes génériques selon les polices installées sur la machine — purement
  cosmétique, sans impact sur la fonction du bouton (le tooltip au survol
  reste correct).
- La dictée vocale nécessite un navigateur basé sur Chromium (Chrome, Edge) ;
  Firefox ne supporte pas la Web Speech API.
