# Éditeur de notes de cours

Dans **Matière → Cours → Nouvelle note**, donne un titre à ta note et écris dans la zone d’édition. Tu peux créer plusieurs notes pour un même cours. L’éditeur CodeMirror colore le Markdown pendant la frappe. **Aperçu** affiche le rendu des titres, des listes et des formules LaTeX. **Modifier** ramène au texte source.

![Vue d’ensemble de l’éditeur](images/editor_full.png)

## Enregistrer et retrouver une note

Laisse le serveur Python ouvert. Quand tu écris, l’indicateur passe de **Frappe en cours…** à **Sauvegardé à…**. Attends cette confirmation après ta dernière modification. **Enregistrer** permet aussi de valider un changement de titre. Le bouton corbeille supprime le fichier de la note ouverte.

Les notes sont des fichiers Markdown dans `S7-2026-2027/<dossier matière>/notes/`. La liste d’un cours reconnaît le préfixe exact **`Titre du cours — `** (espaces autour du tiret) et l’extension `.md`. Par exemple, pour ajouter une note au cours « Conférences » de « Forum », dépose `Conférences — Questions.md` dans `S7-2026-2027/Forum/notes/`, puis recharge le cours. Si tu renommes le cours, les fichiers déjà écrits gardent leur ancien préfixe sur disque.

## Joindre un support

Dans **Pièces jointes**, ajoute une copie de ton document, puis utilise **Lire**, **Télécharger** ou **Suppr.** sur la ligne correspondante. Le fichier ajouté par ce formulaire est inclus dans les données du cours et dans l’export du profil. Un support officiel affiché au-dessus des notes provient du dossier de bibliothèque. [Ouvrir le lecteur](README.md#ouvrir-un-document-dans-le-lecteur)

## Dicter et mettre en forme

![Panneau de dictée](images/editor_transcribe.png)

1. Dans une note ouverte, sélectionne **français**, **anglais** ou **arabe**. Utilise un navigateur proposant la reconnaissance vocale, comme Chrome ou Edge, puis clique sur **Démarrer la dictée** et autorise le microphone.
2. Clique sur **Arrêter la dictée** et relis la transcription. Tu peux corriger un nom, un chiffre ou une formule avant l’insertion.
3. **Insérer tel quel** ajoute le texte brut à la fin de la note. **Mettre en forme et ajouter à la note** demande au fournisseur choisi de structurer le texte et ajoute le résultat au même endroit. La requête peut inclure jusqu’à trois autres notes récentes de la matière comme exemples de style.
4. Si la mise en forme échoue ou que la réponse est tronquée, le brouillon reste disponible. Tu peux réessayer avec un passage plus court ou insérer le brut et reprendre au clavier.

Le brouillon de dictée est mémorisé par matière et par cours dans le navigateur. Si la page est rechargée, reviens au même cours dans le même navigateur pour le retrouver. Pour mettre en forme un passage **déjà tapé**, enregistre-le, colle-le dans l’assistant et copie sa réponse dans une nouvelle note. [Configuration de l’IA](assistant-ia.md)

## Barre d’outils et raccourcis

![Barre d’outils de l’éditeur](images/editor_toolbar.png)

Dans le tableau, utilise **Ctrl** sous Windows/Linux et **Cmd** sur macOS pour les raccourcis de mise en forme.

| Outil | Raccourci | Action |
|---|---|---|
| Gras / Italique | Ctrl+B / Ctrl+I | Entoure la sélection de marqueurs Markdown. |
| H1 / H2 / H3 | Ctrl+1 / 2 / 3 | Applique le niveau aux lignes sélectionnées. Appuyer de nouveau sur le même niveau retire le titre. |
| Listes | Boutons **• List** et **1. List** | Ajoute une puce ou numérote les lignes sélectionnées. Entrée continue la liste. Entrée sur un élément vide en sort. |
| Lien / Image | Boutons de la barre | Insère un lien avec son libellé ou une image avec son texte alternatif. Coller une URL sur une sélection transforme celle-ci en lien. Une image collée est incorporée dans le Markdown. |
| Formule en ligne / bloc | Ctrl+M / Ctrl+Maj+M | Insère les délimiteurs LaTeX. Taper trois signes dollar successifs ouvre aussi un bloc. |
| Matrix | Bouton **Matrix** | Demande les dimensions et crée une matrice. Tab passe à la cellule suivante, Maj+Tab revient à la précédente. |
| Focus | Ctrl+Maj+F | Met la ligne active en évidence et atténue les autres. |
| TOC | Bouton **TOC** | Affiche les titres de la note et permet de rejoindre une section. |

![Mode focus](images/editor_focus_mode.png)

Tape `frac`, puis **Tab** pour obtenir une fraction à compléter. D’autres modèles couvrent notamment les racines, les intégrales, les sommes et les matrices. Certains mots suivis d’une espace, comme `alpha` ou `pi`, deviennent des commandes LaTeX. **Ctrl+Maj+D** duplique la ligne. **Alt+↑/↓** la déplace sous Windows/Linux.
