# Éditeur de notes de cours

Dans **Matière → Cours → Nouvelle note**, donne un titre à ta note et écris dans la zone d’édition. Tu peux créer plusieurs notes pour un même cours. L’éditeur CodeMirror colore le Markdown pendant la frappe. **Aperçu** affiche le rendu des titres, des listes et des formules LaTeX. **Modifier** ramène au texte source.

![Vue d’ensemble de l’éditeur](images/editor_full.png)

## Enregistrer et retrouver une note

Laisse le serveur Python ouvert. Quand tu écris, l’indicateur passe de **Frappe en cours…** à **Sauvegardé à…**. Attends cette confirmation après ta dernière modification. **Enregistrer** permet aussi de valider un changement de titre. Le bouton corbeille supprime le fichier de la note ouverte.

Les notes sont des fichiers Markdown dans `S7-2026-2027/<dossier matière>/notes/`. La liste des notes (affichée sous **Pièces jointes** avec défilement interne) reconnaît le préfixe exact **`Titre du cours — `** (espaces autour du tiret) et l’extension `.md`. Par exemple, pour ajouter une note au cours « Conférences » de « Forum », dépose `Conférences — Questions.md` dans `S7-2026-2027/Forum/notes/`, puis recharge le cours. Si tu renommes le cours, les fichiers déjà écrits gardent leur ancien préfixe sur disque.

Passer d’un chapitre à un autre via **CHAPITRES** dans la barre latérale bascule la page sur place sans rechargement complet : les sauvegardes automatiques en attente sont validées et une éventuelle dictée en cours est mise en pause et mémorisée avant de charger le nouveau chapitre.

## Joindre un support

Dans **Pièces jointes**, ajoute une copie de ton document, puis utilise **Lire**, **Télécharger** ou **Suppr.** sur la ligne correspondante. Le fichier ajouté par ce formulaire est inclus dans les données du cours et dans l’export du profil. Un support officiel affiché au-dessus des notes provient du dossier de bibliothèque. [Ouvrir le lecteur](README.md#ouvrir-un-document-dans-le-lecteur)

## Dicter et mettre en forme

![Panneau de dictée](images/editor_transcribe.png)

1. Dans l’onglet **Cours**, déplie le lecteur **🎙 Transcription** au-dessus de la note, sélectionne **français**, **anglais** ou **arabe** dans un navigateur compatible (Chrome ou Edge), puis clique sur **🎙 Démarrer la dictée** et autorise le microphone.
2. Chaque phrase reconnue est horodatée façon YouTube dans la liste des passages. Tu peux **mettre en pause / reprendre**, rechercher un mot en direct, double-cliquer (ou cliquer sur **✏️**) pour corriger un passage, ou cocher uniquement certains passages.
3. Choisis la destination (**Note active** ou **＋ Nouvelle note**) et si tu souhaites conserver les **Horodatages**, puis clique sur **➕ Insérer tel quel** (texte brut) ou **✨ Mettre en forme IA** (structuration Markdown/LaTeX via le modèle *Résumés, QCM, TD & Mise en forme*, inspirée d’au plus trois notes récentes de la matière).
4. Si la mise en forme échoue ou que la réponse est tronquée, la transcription reste conservée ci-dessous pour réessayer sur une sélection plus courte ou insérer le texte brut.

La session de dictée horodatée est mémorisée par matière et par cours dans le navigateur (`localStorage`). Si la page est rechargée, reviens au même cours dans le même navigateur pour la retrouver. Pour mettre en forme un passage **déjà tapé**, enregistre-le, colle-le dans l’assistant et copie sa réponse dans une nouvelle note. [Configuration de l’IA](assistant-ia.md)

## Barre d’outils et raccourcis

![Barre d’outils de l’éditeur](images/editor_toolbar.png)

Dans le tableau, utilise **Ctrl** sous Windows/Linux et **Cmd** sur macOS pour les raccourcis de mise en forme.

| Outil | Raccourci | Action |
|---|---|---|
| Gras / Italique | Ctrl+B / Ctrl+I | Entoure la sélection de marqueurs Markdown. |
| H1 / H2 / H3 | Ctrl+1 / 2 / 3 | Applique le niveau aux lignes sélectionnées. Appuyer de nouveau sur le même niveau retire le titre. |
| Listes | Boutons **• List** et **1. List** | Ajoute une puce ou numérote les lignes sélectionnées. Entrée continue la liste. Entrée sur un élément vide en sort. |
| Lien / Image | Boutons **🔗** et **📷** | Insère un lien ou enregistre une image locale (sélection de fichier ou `Ctrl+V`) dans `notes/assets/` de la matière. Dans l’aperçu, un clic sur l’image ou sur un lien local `S7-2026-2027/…` l’ouvre dans un nouvel onglet via `lecteur.html`. |
| Tableau | Bouton **▦ Tableau** | Demande le nombre de lignes et de colonnes et insère un tableau Markdown navigable cellule par cellule avec `Tab` / `Maj+Tab`. |
| Diagramme UML | Bouton **◇ UML ▾** | Insère un modèle ```` ```mermaid ```` (classes, séquence, états, organigramme/flux ou ER/MCD), rendu automatiquement dans **Aperçu**. |
| Formule en ligne / bloc | Ctrl+M / Ctrl+Maj+M | Insère les délimiteurs LaTeX. Taper trois signes dollar successifs ouvre aussi un bloc. |
| Matrix | Bouton **Matrix** | Demande les dimensions et crée une matrice. Tab passe à la cellule suivante, Maj+Tab revient à la précédente. |
| Focus | Ctrl+Maj+F | Met la ligne active en évidence et atténue les autres. |
| TOC | Bouton **TOC** | Affiche les titres de la note et permet de rejoindre une section. |

![Mode focus](images/editor_focus_mode.png)

Tape `frac`, puis **Tab** pour obtenir une fraction à compléter. D’autres modèles couvrent notamment les racines, les intégrales, les sommes et les matrices. Certains mots suivis d’une espace, comme `alpha` ou `pi`, deviennent des commandes LaTeX. **Ctrl+Maj+D** duplique la ligne. **Alt+↑/↓** la déplace sous Windows/Linux.
