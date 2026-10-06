# Emploi du temps (Planning)

Documentation de la page **Emploi du temps** ([`planning.html`](../planning.html)
/ [`js/app-planning.js`](../js/app-planning.js), import via
[`js/edt-import.js`](../js/edt-import.js)).

## 1. Barre d'outils

![Barre d'outils de l'EDT](images/planning_toolbar.png)

| Élément | Fonction |
|---|---|
| **TD/TP** | Ton groupe (1 à 6, ou « Tous »). Filtre les lignes `GRPTD<n>` de l'EDT pour n'afficher que les créneaux de TD/TP qui te concernent (les CM/examens, sans préfixe de groupe, restent toujours visibles). |
| **Langues** | Ton groupe de langue (1 à 12, ou « Tous »), filtré séparément (système de numérotation indépendant des groupes TD/TP, lignes `G<n> ANG`/`G<n> FR`). |
| **←** / sélecteur de semaine / **→** | Navigue entre les semaines du semestre. La colonne du jour courant est surlignée automatiquement. |

Les deux réglages de groupe sont mémorisés (utilisés aussi pour filtrer le
contexte envoyé à l'Assistant IA et pour générer le planning ci-dessous).

## 2. Importer un nouvel EDT

Bouton **Choisir un fichier .xlsx** : importe un nouveau fichier d'emploi du
temps (même format que le prototype de l'école). Tout se reconstruit dans le
navigateur, sans envoi sur internet ; les notes/résumés/TDs/tests déjà faits ne
sont pas affectés. Un message indique si l'import a aussi mis à jour
automatiquement des matières existantes (nouveaux CM détectés, ajoutés comme
cours).

## 3. Tableau de la semaine

![Tableau de l'emploi du temps](images/planning_table.png)

Grille horaire × jours (Lun-Ven) de la semaine sélectionnée, avec les
créneaux déjà filtrés selon tes groupes. Les pauses ne sont jamais affichées.

## 4. Planning de travail proposé par l'IA

![Planning généré par l'IA](images/planning_ia.png)

| Élément | Fonction |
|---|---|
| **Générer / mettre à jour le planning** | Demande à l'IA un planning de travail personnel pour la semaine affichée : elle tient compte des créneaux déjà occupés (EDT filtré) et priorise les matières où le niveau est le plus faible ou dont l'examen approche (d'après tes statistiques de progression). |

Le planning généré est **sauvegardé par semaine** (un planning différent par
numéro de semaine) et reste affiché tel quel jusqu'à la prochaine
régénération. En cas d'échec, une bannière d'erreur propose de réessayer
directement.
