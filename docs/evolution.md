# Évolutions futures d’EducMaths

Ce document regroupe les idées, chantiers à venir et pistes d’évolution technique ou fonctionnelle avant leur implémentation.

- Une fois une évolution réalisée et vérifiée, consigne son historique (contexte, solution, tests) dans le [Registre des améliorations](registre-ameliorations.md) et mets à jour son statut ici (ou archive-la).

## Légende

| Statut | Signification |
|---|---|
| `À l'étude` | Idée identifiée, périmètre ou approche technique à préciser |
| `Planifié` | Périmètre validé, prêt à être développé |
| `En cours` | Implémentation démarrée sur `developpement` |
| `Livré` | Terminé et consigné dans `docs/registre-ameliorations.md` |

| Priorité | Signification |
|---|---|
| `P1` | Prioritaire (impact fort sur le quotidien ou suite logique immédiate) |
| `P2` | Utile (confort, révision ou productivité) |
| `P3` | Exploration (confort avancé ou amélioration progressive) |

---

## Vue d’ensemble (pistes initiales à prioriser)

> Les éléments ci-dessous constituent une base de départ cohérente avec l’architecture actuelle ; ils peuvent être ajustés, réordonnés ou remplacés librement selon les besoins.

| ID | Évolution | Statut | Priorité | Zone principale |
|---|---|---|---|---|
| `EV-01` | Navigation fluide entre toutes les pages de la plateforme | `À l'étude` | `P1` | `js/common.js`, pages HTML |
| `EV-02` | Recherche globale transversale (matières, cours, notes, supports) | `À l'étude` | `P1` | `js/common.js`, `outils/serveur.py` |
| `EV-03` | Plan de révision ciblé et rappels avant examens | `À l'étude` | `P2` | `js/stats.js`, `js/app-dashboard.js`, `js/app-planning.js` |
| `EV-04` | Export imprimable / PDF des notes et résumés avec formules KaTeX | `À l'étude` | `P2` | `js/app-cours.js`, `css/style.css` |
| `EV-05` | Expérience mobile / Wi-Fi local renforcée et indicateur serveur | `À l'étude` | `P3` | `css/style.css`, `js/common.js`, `js/db.js` |

---

## Fiches détaillées

### `EV-01` — Navigation fluide entre toutes les pages de la plateforme
- **Statut** : `À l'étude` · **Priorité** : `P1`
- **Contexte / besoin** : La navigation intra-page sans rechargement est désormais en place pour les sections et matières sur `matiere.html` ainsi que pour les chapitres sur `cours.html`. En revanche, passer d’une page à une autre (`index.html` ↔ `matiere.html` ↔ `cours.html` ↔ `planning.html` ↔ `assistant.html`) déclenche encore un rechargement complet.
- **Objectif** : Réduire le clignotement et préserver l’état de la barre latérale ou de l’assistant flottant lors des transitions entre vues principales.
- **Pistes techniques** :
  - Évaluer une transition CSS View Transitions (`@view-transition`) pour un premier palier sans complexité JS, ou un routeur léger qui remplace `<main>` et charge dynamiquement le contrôleur de page tout en gardant le modèle statique sans bundler.
- **Critères de validation** : Conservation de l’historique navigateur (`popstate`), absence de fuite d’écouteurs d’événements et maintien des clics modifiés (`Ctrl`/molette).

### `EV-02` — Recherche globale transversale
- **Statut** : `À l'étude` · **Priorité** : `P1`
- **Contexte / besoin** : Le champ de recherche actuel du menu latéral filtre uniquement les noms de matières, et la recherche de la dictée reste locale à un cours. Retrouver un théorème précis dans une note ou un support demande d’ouvrir plusieurs cours.
- **Objectif** : Permettre de rechercher en un seul point dans les titres de cours, le contenu des notes Markdown, les résumés et les noms de supports (`Cours`, `TD/TP`, `Corrections`, `Compléments`).
- **Pistes techniques** :
  - Endpoint léger côté `outils/serveur.py` (ou indexation en mémoire côté client des résumés + interrogation des notes `.md` sur disque) accessible via une modale ou raccourci clavier (`Ctrl+K`).
- **Critères de validation** : Résultats groupés par matière et type, navigation directe vers la note ou le document correspondant, respect des exclusions de bibliothèque.

### `EV-03` — Plan de révision ciblé et suivi avant examens
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : Les scores des QCM, l’avancement des chapitres et les dates d’examens existent déjà séparément dans `stats.js` et `planning.html`.
- **Objectif** : Mettre en avant automatiquement les chapitres à revoir en priorité selon la proximité de l’examen et les résultats de maîtrise.
- **Pistes techniques** :
  - Calcul d’un score de priorité dans `js/stats.js` et affichage d’une carte d’actions recommandées sur l’accueil (`index.html`) ou l’emploi du temps (`planning.html`).
- **Critères de validation** : Cohérence avec les dates locales (`EM_DATE`), absence d’impact sur les données existantes et tests unitaires dans `tests/critical.test.js`.

### `EV-04` — Export imprimable des notes et résumés
- **Statut** : `À l'étude` · **Priorité** : `P2`
- **Contexte / besoin** : Pouvoir imprimer ou enregistrer en PDF propre une fiche de résumé ou une note rédigée avec ses équations KaTeX rendues.
- **Objectif** : Offrir un bouton d’export/impression propre qui masque la navigation latérale et conserve la mise en page des formules, tableaux et blocs de code.
- **Pistes techniques** :
  - Feuille de style `@media print` dans `css/style.css` ciblant le conteneur de prévisualisation actif (`.markdown-body`) et option d’export `.md` autonome depuis `js/app-cours.js`.
- **Critères de validation** : Rendu lisible en mode clair à l’impression avec formules KaTeX intactes.

### `EV-05` — Expérience mobile / Wi-Fi local renforcée
- **Statut** : `À l'étude` · **Priorité** : `P3`
- **Contexte / besoin** : L’accès depuis un téléphone sur le réseau Wi-Fi local est facilité par l’affichage de l’IPv4 au démarrage du serveur, mais la consultation rapide ou la perte de connexion au serveur restent peu visibles dans l’interface.
- **Objectif** : Améliorer le confort tactile (lecture de notes/PDF et dictée sur écran étroit) et afficher un indicateur discret lorsque le serveur local n’est plus joignable.
- **Pistes techniques** :
  - Retour visuel sur les appels `EM_DB` en échec dans `js/common.js` et ajustements responsives ciblés dans `css/style.css`.
- **Critères de validation** : Aucun blocage en utilisation locale hors ligne (mode lecture IndexedDB préservé).

---

## Ajouter une nouvelle proposition

Copie ce modèle pour noter une idée avant de lancer son implémentation :

```markdown
### `EV-XX` — Titre de l’évolution
- **Statut** : `À l'étude` · **Priorité** : `P1` / `P2` / `P3`
- **Contexte / besoin** : Pourquoi cette évolution est utile ?
- **Objectif** : Quel comportement attendu pour l’utilisateur ?
- **Pistes techniques** : Modules concernés, contraintes éventuelles (offline, sans CDN, compatibilité statique).
- **Critères de validation** : Comment vérifier que c’est terminé et sans régression ?
```
