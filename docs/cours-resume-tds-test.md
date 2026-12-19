# Réviser un cours avec le résumé, les TD/TP et le test de maîtrise

Suite de [`editeur-notes.md`](editeur-notes.md) (onglet **Cours**), voici les
trois autres onglets de la page d'un cours
([`cours.html`](../cours.html) / [`js/app-cours.js`](../js/app-cours.js)).

Le résumé et le QCM utilisent le support officiel disponible, les notes Markdown accessibles au serveur et les pièces jointes du cours. La correction d’un TD utilise la copie déposée et son énoncé éventuel. Les appels passent par le fournisseur choisi dans les [réglages de l’assistant](assistant-ia.md).

## 1. Résumé

![Onglet Résumé](images/cours_resume.png)

| Élément | Fonction |
|---|---|
| **🤖 Générer / régénérer avec l'IA** | Demande à l'IA un résumé de révision structuré (définitions clés, théorèmes, méthodes, pièges classiques) à partir du contexte de cours. Écrase le résumé existant. |
| Zone de texte / Aperçu | Le résumé est modifiable à la main à tout moment (Markdown + LaTeX) dans une zone à défilement interne. Sauvegarde automatique ~800 ms après la dernière frappe (validée aussi avant un changement de chapitre via **CHAPITRES**). |
| **👁 Aperçu** / **✏️ Modifier** | Bascule entre le texte brut et son rendu (titres, gras, LaTeX). |
| **Enregistrer le résumé** | Sauvegarde immédiate. |

Pour générer une fiche, ajoute d’abord une note, un support ou une pièce jointe. Tu peux aussi rédiger le résumé toi-même et l’enregistrer. Le résumé appartient à l’état du cours et figure dans l’export JSON. Les notes Markdown se sauvegardent sur disque.

En cas d'échec de génération (clé API manquante, erreur réseau...), une
bannière d'erreur apparaît avec un bouton **🔄 Réessayer la génération**.

## 2. TD/TP

![Onglet TDs](images/cours_tds.png)

Chaque cours propose des emplacements de TD. **Assistant IA → Réglages** définit leur nombre initial. Clique sur **＋ Ajouter un TD** pour en créer un de plus dans ce cours.

| Élément | Fonction |
|---|---|
| Énoncé (optionnel) | Fichier de l'énoncé du TD — soit uploadé, soit déjà lié automatiquement depuis le dossier de cours local (bouton **▶ Lire** pour l'ouvrir, **🗑** pour le détacher définitivement si ce n'est pas le bon). |
| Ma réponse | Ta copie (photo, PDF, texte...) à faire corriger. Le bouton de correction ne s'active qu'une fois un fichier choisi ici. |
| **🤖 Corriger avec l'IA** | Envoie l'énoncé (si fourni) et ta réponse à l'IA, qui corrige comme un professeur : ce qui est juste/faux/incomplet, la méthode correcte si besoin, une note indicative sur 20 et 2-3 conseils concrets. |
| **Effacer** | Vide l’emplacement (énoncé, réponse, correction). Si l’énoncé est lié à la bibliothèque, l’application l’exclut aussi du rattachement automatique. Le fichier source reste sur disque. |

## 3. Test de maîtrise

![Onglet Test de maîtrise](images/cours_test.png)

| Élément | Fonction |
|---|---|
| **🤖 Générer un nouveau test** | Génère un QCM de 6 questions (4 options chacune) à partir du contexte de cours — ou, si aucun contenu n'est disponible, à partir des connaissances générales de l'IA sur le sujet. Remplace le test affiché. |
| Options de réponse | Une sélection possible par question. |
| **Valider mes réponses** | Corrige immédiatement : bonnes réponses en vert, ta réponse fausse en rouge, avec une courte explication sous chaque question. |
| **Recommencer ce test** | Après validation, permet de refaire le même questionnaire. La nouvelle tentative est enregistrée séparément. |
| Historique des tentatives | Ouvre une tentative datée pour revoir toutes ses questions et options, tes réponses, les bonnes réponses et les explications. Les questions laissées sans réponse sont signalées. Le score compte dans les statistiques globales de progression de la matière. |

Un questionnaire déjà fourni ou enregistré peut être passé et corrigé localement. La génération d’un nouveau QCM utilise l’IA. Dans les indicateurs de maîtrise, seule la dernière tentative de chaque cours testé compte pour la moyenne.

Chaque nouvelle tentative conserve sa propre copie du questionnaire et du corrigé,
même après un rechargement, la génération d'un autre test ou la mise à jour d'un test
fourni avec la plateforme. Ces détails suivent la sauvegarde locale habituelle
(IndexedDB et `data/state.json` lorsque le serveur est lancé), ainsi que l'export des données.

Les anciennes tentatives conservent leur score. Si les questions n'avaient pas été
archivées avec les réponses, la mention **Questions non archivées** l'indique : on ne
leur associe pas le test actuel, qui peut être différent de celui réellement passé.

Le générateur vérifie les questions et les bonnes réponses avant d'enregistrer le
test. Il corrige localement les erreurs de format courantes (LaTeX mal échappé,
virgules finales, texte autour du JSON). Si nécessaire, une seule demande de
correction est envoyée à l'IA, avec l'indication **Correction du format…**.
Si la génération échoue, le test affiché et tes réponses cochées restent disponibles.

## 4. Cartes mémoire

La carte **🃏 Cartes mémoire** de l'onglet **Résumé** permet de générer six fiches
question/réponse à partir du résumé du cours, ou des notes et du support si le résumé
est vide. La génération utilise le fournisseur IA configuré et les mêmes garde-fous de
format que le QCM.

Le bouton **▶ Réviser** ouvre une session : la question s'affiche d'abord, puis la
réponse après **Afficher la réponse**. Les boutons **✗ À revoir**, **~ Difficile**,
**✓ Correct** et **★ Facile** enregistrent la note et recalculent l'échéance selon
l'algorithme SM-2. Une réponse oubliée revient le lendemain ; une bonne réponse
allonge progressivement l'intervalle. Les cartes dues sont comptées sur l'accueil
dans **🃏 Cartes mémoire**, avec un bouton **🃏 Réviser mes cartes** qui ouvre le
premier cours concerné.

Les cartes sont sauvegardées avec le reste de l'état local (IndexedDB et base
SQLite du serveur lorsqu'il est lancé) et suivent les sauvegardes/exportations
habituelles. Supprimer un cours ou une matière supprime aussi ses cartes.
