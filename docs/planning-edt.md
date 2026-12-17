# Emploi du temps et planning de travail

Ouvre **Emploi du temps** dans la barre du haut. La grille affiche les cours prévus. Le planning de travail, sous la grille, propose des révisions sur les créneaux libres.

## Afficher la bonne semaine

![Barre d’outils de l’emploi du temps](images/planning_toolbar.png)

- Choisis ton groupe **TD/TP** (1 à 6) et ton groupe **Langues** (1 à 12). **Tous** inclut tous les groupes du filtre concerné. Les créneaux communs restent affichés. Les choix sont mémorisés et servent aussi sur l’accueil.
- Les flèches et le sélecteur changent de semaine. La grille couvre le lundi au vendredi, écarte les pauses et signale le jour courant.
- Si les dates sont décalées, vérifie **Assistant IA → Réglages → Date de rentrée S7**. La première colonne de la première semaine correspond au lundi de la semaine contenant la rentrée.

![Grille de la semaine](images/planning_table.png)

## Importer le classeur de l’école

Clique sur **Choisir un fichier .xlsx**. Le navigateur lit le classeur et reconstruit la grille. Le nom du dernier fichier importé et sa date s’affichent sur la page. Avant le premier import, l’application utilise sa trame d’exemple.

Utilise la disposition du classeur de l’école. Chaque feuille hebdomadaire doit comporter une ligne avec au moins trois noms de jours reconnaissables et des créneaux horaires en dessous. Les feuilles dont le nom commence par « Feuil » sont ignorées. Si le message « Aucune semaine reconnue » apparaît, vérifie les noms de feuilles et les en-têtes. Les cours électifs `CR`, `DR` et les modules `DI` non suivis sont écartés automatiquement à l’import afin de ne retenir que le module `DI-3` suivi (*Nouvelles technologies pour la mobilité terrestre*).

L’import met à jour les semaines du profil. Pour les matières reconnues déjà présentes, il recale les séances de CM numérotées déjà datées (semaine, jour, heure et salle), complète l’enseignant si le champ est vide et actualise les examens et rattrapages détectés. Les matières que tu as créées toi-même (ACSP, etc.) sont reconnues d’après leur nom long ou court, même quand l’EDT l’abrège (« Analyse et conception »). Au premier chargement de l’accueil après la mise à jour, les examens sont aussi recalculés depuis l’EDT déjà enregistré. Les cours ajoutés à la main, les notes, les TD et les tests sont conservés. Pour ajouter un chapitre, utilise **Ajouter un cours** sur sa matière ou importe son support.

## Générer un planning personnel

![Planning proposé par l’IA](images/planning_ia.png)

Choisis ta semaine et tes groupes, puis clique sur **Générer / mettre à jour le planning**. Le fournisseur sélectionné reçoit les créneaux filtrés de cette semaine et les indicateurs de progression des matières. Le résultat est une proposition de travail personnel, affichée sous l’EDT.

Le plan et sa date sont enregistrés par numéro de semaine. Si tu changes de groupe ou importes une nouvelle grille, relance la génération pour adapter le plan déjà enregistré. Une erreur de génération propose de réessayer. Pour interroger le semestre entier avec les filtres affichés, ouvre l’[assistant flottant](assistant-ia.md).
