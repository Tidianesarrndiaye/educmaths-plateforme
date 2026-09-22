# Page Matière

Documentation de la page **Matière** ([`matiere.html`](../matiere.html) /
[`js/app-matiere.js`](../js/app-matiere.js)) : la liste des cours d'une matière,
avec ses statistiques et sa gestion (ajout/édition/suppression).

## 1. En-tête

![En-tête de la matière](images/matiere_header.png)

| Bouton | Fonction |
|---|---|
| **✏️ Modifier** | Ouvre la modale d'édition de la matière (voir plus bas). |
| **＋ Ajouter un cours** | Ouvre la modale d'ajout de cours (voir plus bas). |

En dessous : trois tuiles de statistiques (niveau global, nombre de cours
terminés, moyenne aux tests de maîtrise), puis une carte d'échéances si un
examen ou un rattrapage est renseigné pour la matière (compte à rebours en
jours).

## 2. Liste des cours

![Liste des cours](images/matiere_courses.png)

Chaque ligne mène à la page du cours ([`cours.html`](../cours.html)) et
affiche sa date, un badge de dernier score de test s'il existe, et un badge
« ✓ Terminé » / « En cours ».

| Bouton | Fonction |
|---|---|
| **🗑** | Supprime le cours. Si le cours est connecté à un fichier du dossier local (`S7-2026-2027/...`), propose plutôt de le **retirer ponctuellement** (peut réapparaître si le dossier est resynchronisé) ou de l'**exclure définitivement**. |

Si des énoncés/corrigés de TD sont détectés automatiquement dans le dossier
local de la matière, deux sections supplémentaires apparaissent en dessous
(« TDs » et « Corrections des TDs ») avec un bouton **▶ Lire** par fichier.

## 3. Modale « Nouveau cours »

![Modale d'ajout de cours](images/matiere_modal_ajout.png)

Titre du cours (obligatoire) et date optionnelle (`AAAA-MM-JJ`) ; **Ajouter**
crée le cours et l'affiche immédiatement dans la liste.

## 4. Modale « Modifier la matière »

![Modale d'édition de la matière](images/matiere_modal_edition.png)

| Champ | Rôle |
|---|---|
| Nom complet / Nom court | Nom affiché en entier, et sa version courte (sidebar, badges...). |
| Enseignant | Affiché sous le titre de la matière. |
| Couleur | Code hexadécimal (`#4f6df5`) utilisé pour le point de couleur de la matière dans la navigation. |
| **Supprimer la matière** | Supprime définitivement la matière **et tous ses cours** (confirmation demandée) — action irréversible. |
