# EducMaths — plateforme d'étude multi-profils

EducMaths permet d’organiser ses matières, de prendre des notes en Markdown et de travailler à partir de ses propres supports, quel que soit l’établissement ou le niveau. Le serveur Python enregistre les notes sur l’ordinateur. Une connexion Internet et une clé personnelle donnent accès aux fonctions d’IA.

## Démarrage rapide

1. Décompresse le projet si tu as reçu un ZIP.
2. Sur Windows, double-clique sur `lancer.bat`. Sur macOS ou Linux, lance `./lancer.sh` depuis le dossier du projet.
3. Le lanceur utilise `uv` s’il est installé (et synchronise `.venv` depuis `uv.lock`); sinon, il crée `.venv` avec Python 3.12 ou plus récent et installe `requirements.txt`. Il ouvre ensuite le site dans le navigateur. Garde la fenêtre du serveur ouverte; **Ctrl+C** l’arrête. Le projet n’a actuellement pas de dépendances npm; si un `package.json` est ajouté, le lanceur installera ses dépendances avec npm.
4. Tu peux aussi démarrer le serveur manuellement avec les commandes ci-dessous.

   | Environnement | Commande |
   |---|---|
   | Windows | `py -3 outils/serveur.py` |
   | macOS ou Linux | `python3 outils/serveur.py` |
   | Avec uv | `uv run python outils/serveur.py` |

5. Si tu as lancé le serveur manuellement, garde le terminal ouvert et ouvre l’[accueil local](http://localhost:8743/index.html). Au premier lancement, l’assistant te demande ton établissement, ton niveau et ta première période avant de charger une bibliothèque de cours.

### Créer ta première note

1. Dans le menu latéral, clique sur le **＋** à côté de **Matières**. Renseigne **Nom complet**, par exemple « Forum », puis clique sur **Créer la matière**.
2. Clique sur **＋ Ajouter un cours**, saisis « Conférences » et valide avec **Ajouter**. Ouvre ce cours dans la liste.
3. Dans l’onglet **Cours**, clique sur **＋ Nouvelle note**, donne-lui le titre « Ouverture » et écris quelques lignes. Attends **Sauvegardé à…** après ta dernière frappe, puis recharge la page et rouvre la note pour vérifier ton installation.
4. Ton fichier se trouve dans le dossier de bibliothèque choisi lors de la configuration, sous `Forum/notes/Conférences — Ouverture.md`. Tu peux continuer à écrire au clavier tant que le serveur local tourne.

## Configurer l’IA pour les notes

Une seule clé suffit. Depuis la barre du haut, ouvre **Assistant IA → Réglages**.

1. **Gemini en premier.** Crée une clé personnelle dans un projet Google AI Studio au palier gratuit. Choisis **Gemini (Google)**, colle la clé dans **Clé API Gemini**, puis clique sur **Enregistrer les réglages**. Si le modèle affiché est indisponible, renseigne l’identifiant d’un modèle texte accessible à ton projet. [Créer une clé Gemini](https://aistudio.google.com/apikey) · [Modèles et tarifs](https://ai.google.dev/gemini-api/docs/pricing)
2. **NVIDIA NIM en dépannage.** Le programme développeur propose un accès gratuit de prototypage dans les limites du compte. Connecte-toi au catalogue, ouvre un modèle texte et génère une clé. Choisis **NVIDIA NIM**, colle la clé, renseigne l’identifiant du modèle et enregistre. Le serveur Python doit rester ouvert. [Catalogue NVIDIA](https://build.nvidia.com/) · [Accès développeur](https://developer.nvidia.com/nim)
3. Envoie deux lignes d’essai dans l’assistant et demande de les présenter en liste. Pour des notes tapées, copie la réponse dans une nouvelle note. Pour une dictée, utilise dans l’éditeur **Mettre en pause**, puis **✨ Mettre en forme IA** (ou **➕ Insérer tel quel** pour conserver le texte brut quand l’IA est indisponible).

Les réglages proposent également Claude et Mistral. Les fonctions d’IA transmettent au fournisseur le texte et le contexte utilisés. Pour choisir ce contexte ou reprendre une session, consulte le [guide de l’assistant](docs/assistant-ia.md).

## Utiliser la plateforme

| Depuis… | Tu peux… |
|---|---|
| Accueil et menu latéral | Retrouver une matière, voir les cours du jour, les échéances et les indicateurs de maîtrise. [Accueil et indicateurs](docs/README.md#lire-laccueil) |
| Matière | Ajouter des cours, organiser les TD/TP, corrections et compléments. Après avoir déposé des supports dans `S7-2026-2027/`, clique sur **Importer les fichiers**. [Matières et bibliothèque](docs/matiere.md) |
| Cours | Écrire ou dicter plusieurs notes, joindre des documents et marquer le cours comme terminé. [Éditeur de notes](docs/editeur-notes.md) |
| Résumé, TD/TP et Test de maîtrise | Générer ou modifier une fiche, faire corriger une copie et revoir les tentatives d’un QCM. [Guide de révision](docs/cours-resume-tds-test.md) |
| Lecteur | Lire un PDF, une image ou un fichier texte dans son propre onglet. [Utiliser le lecteur](docs/README.md#ouvrir-un-document-dans-le-lecteur) |
| Emploi du temps | Importer le classeur Excel de l’école, filtrer les groupes et proposer un planning de révision hebdomadaire avec l’IA. [Guide du planning](docs/planning-edt.md) |

## Sauvegarder ou partager

Pour sauvegarder l’installation, conserve **`data/state.json` et le dossier de bibliothèque choisi dans le profil**. Le premier contient l’état du profil, le second les notes Markdown et les supports. Le JSON exporté dans les réglages sauvegarde les données de la base du navigateur. Les fichiers Markdown et les supports de bibliothèque se copient séparément.

Pour donner le code à quelqu’un, partage une archive du dépôt. Garde privés les dossiers de données, les exports JSON, les journaux et `js/config.local.js`. Le serveur écoute strictement sur cet ordinateur (`localhost`). [Sauvegarde, maintenance et dépannage](docs/maintenance.md)

Pour utiliser la version stable `main` pendant que tu développes sur `developpement`, suis le [guide des worktrees et des données séparées](docs/utiliser-main-et-developpement.md).

## Développer et tester

Le frontend est servi directement depuis les pages HTML à la racine. Modifie le JavaScript dans `js/` ou les styles modulaires dans `css/` (`style.css` importe `base.css`, `layout.css`, `components.css`, `markdown.css`, `context-chat.css` et `pages.css`), puis recharge la page. Les contrôleurs `js/app-*.js` gèrent les pages. `js/db.js` gère IndexedDB et la synchronisation serveur, `js/ai-providers.js` sélectionne le connecteur IA et `js/context-chat.js` gère le panneau flottant. KaTeX et CodeMirror sont fournis dans `vendor/`. Le serveur, l’importeur et les outils de maintenance sont dans `outils/`.

Depuis la racine du dépôt, avec Node.js et Python disponibles :

```sh
node tests/critical.test.js            # lance toutes les suites JS
node tests/core.test.js                # ou une suite ciblée (core, ai-providers, dictation, navigation-ui, assistant-rag, workspace-data)
python -m unittest discover -s tests -p "test_*.py"
```

GitHub Actions exécute ces suites sur les pull requests vers `main` et `developpement`, ainsi que sur les pushs vers `developpement`. Sur `main`, le workflow de version relance les contrôles avant de taguer le commit. [Cycle de publication](VERSIONING.md) · [Tests GitHub Actions](.github/workflows/tests.yml) · [Workflow de version](.github/workflows/version.yml)

Pour suivre ce qui a été réalisé et les prochains chantiers : [Registre des améliorations](docs/registre-ameliorations.md) · [Évolutions futures](docs/evolution.md).

Pour les commandes de réindexation, de régénération Excel et de migration des anciennes notes, consulte le [guide de maintenance](docs/maintenance.md).
