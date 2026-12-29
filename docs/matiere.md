# Matières et bibliothèque

## Créer une matière et un cours

Dans le menu latéral, clique sur le **＋** à côté de **Matières**. Le **Nom complet** suffit. Le nom court reprend ce nom si tu laisses le champ vide. Tu peux préciser l’enseignant et la couleur. **Créer la matière** ouvre sa page et le serveur crée le dossier associé dans `S7-2026-2027/`.

![En-tête d’une matière](images/matiere_header.png)

Clique sur **＋ Ajouter un cours** (ou sur le **＋** à côté de **Chapitres** dans la barre latérale de la matière, accessible même depuis un cours déjà ouvert), renseigne le titre et éventuellement la date au format `AAAA-MM-JJ`, puis clique sur **Ajouter**. Ouvre le cours dans la liste pour prendre des notes. Un support PDF et une date sont facultatifs.

![Formulaire d’ajout de cours](images/matiere_modal_ajout.png)

La page présente le niveau global, les cours terminés, la moyenne aux tests et les échéances connues. Dans le menu de la matière, les quatre sections affichent leurs compteurs. Les sections vides indiquent où déposer les documents. Passer d’une section à l’autre (*Cours*, *TD / TP*, *Corrections*, *Compléments*) ou changer de matière depuis la barre latérale met à jour la vue sur place sans rechargement complet de la page (un **Ctrl+clic** ou clic molette continue d’ouvrir dans un nouvel onglet, et les boutons Précédent/Suivant du navigateur restent synchronisés).

## Ranger les supports sur disque

Exemple pour la matière **Forum** :

```text
S7-2026-2027/<Matière>/
├── Cours/
│   └── <slug-du-cours>/          # un dossier par cours (regroupe .pdf, .pptx, etc.)
├── TDs/
│   └── <slug-du-td-ou-tp>/
│       ├── enonces/              # énoncé(s) et consignes de ce TD/TP
│       └── corriges/             # corrigé(s) rattachés uniquement à ce TD/TP
├── Examens/
│   └── <slug-de-l-examen>/
│       ├── sujets/
│       └── corriges/
├── Compléments/
│   └── <slug-du-complement>/     # un dossier par ressource complémentaire
├── notes/                        # inchangé
├── resumes/                      # inchangé
└── donnees-facultatives/         # LOCAL UNIQUEMENT (ignoré par importeur, RAG & Cloud)
```

| Section | Fichiers reconnus |
|---|---|
| Cours | PDF, images PNG/JPEG/GIF/WebP, texte et Markdown. L’importeur cherche directement dans les sous-dossiers de cours reconnus (par exemple `Cours/`, `Slides/`, `Chapitres/`). À défaut, il lit les fichiers à la racine de la matière. |
| TD/TP | Énoncés PDF, texte ou Markdown reconnus par leur nom ou leur emplacement, y compris les ateliers sans numéro dans un dossier de TD ou de TP. Les images et les ressources des sous-dossiers techniques sont écartées. |
| Corrections | Corrigés d’exercices reconnus par leur nom ou par leur dossier. Un corrigé peut couvrir plusieurs TD. |
| Compléments | Documents annexes dans les dossiers reconnus comme `Annexes/`, `Compléments/` ou `Ressources/`. Les fichiers bureautiques peuvent être téléchargés. Les archives ZIP sont ignorées. |
| Données facultatives (ignorées) | Tout dossier nommé `donnees-facultatives/` (ainsi que `data-tp/`, `rapport/`, `rapports/`, `archives/`, `backups/`, `brouillons/`, `divers/`, `projets/`) est **complètement ignoré** par l’importeur et par l’index RAG — tu peux y stocker librement des PDF de travail, Excel de TP, brouillons Markdown ou exports sans qu’ils apparaissent dans la plateforme. |

Après avoir déposé les fichiers, clique sur **Importer les fichiers** dans le menu latéral. Le serveur analyse aussi la bibliothèque au démarrage. Un dossier de matière encore vide peut être reconnu. Plusieurs dossiers identifiés comme la même matière peuvent alimenter une seule page. Les notes existantes gardent leur emplacement associé.

![Liste des cours d’une matière](images/matiere_courses.png)

## Modifier, retirer ou supprimer

**Modifier** permet de changer le nom complet, le nom court, l’enseignant et la couleur. Depuis un cours, **Renommer** modifie son titre. Les fichiers de notes sont recherchés par titre de cours. Après un renommage, adapte leur préfixe sur disque si nécessaire. [Noms des fichiers de notes](editeur-notes.md)

![Formulaire de modification de la matière](images/matiere_modal_edition.png)

| Action | Effet |
|---|---|
| Retirer un cours relié à un support | Le cours et sa progression sont retirés de l’application. Il peut réapparaître lors d’une synchronisation. |
| Exclure un cours ou un document de bibliothèque | L’application mémorise l’exclusion de ce fichier pour les imports suivants. Le support reste sur disque. |
| Supprimer un cours ajouté à la main | Une confirmation précède la suppression du cours et de ses données de progression. |
| Supprimer la matière | Après confirmation, la matière et ses données sont supprimées. Le serveur supprime aussi les dossiers locaux associés qui ne sont utilisés par aucune matière restante, **y compris leurs notes et supports**, puis resynchronise la bibliothèque. Copie les fichiers à conserver avant de confirmer. |
