# Données, sauvegardes et maintenance

## Que faut-il copier pour changer d’ordinateur ?

| Emplacement | Contenu |
|---|---|
| `data/state.json` | État synchronisé du profil, notamment matières, cours, avancement, pièces jointes ajoutées dans l’interface, résumés, tests, EDT, historiques et réglages. Les réglages peuvent contenir des clés API. |
| `S7-2026-2027/` | Supports de cours, énoncés, corrections et notes Markdown. Conserve l’arborescence et les noms des fichiers. |
| `js/config.local.js` | Fichier facultatif de clés fourni par le propriétaire de l’installation. Le modèle partageable est `js/config.local.example.js`. |
| Stockage du navigateur | IndexedDB contient les données applicatives. Le brouillon de dictée non inséré est dans le stockage local du navigateur. Insère-le dans la note puis enregistre avant de changer de machine. |

**Pour transférer toute l’installation**, attends la confirmation de sauvegarde des notes et ferme les onglets. Arrête le serveur avec **Ctrl+C**. Copie `data/state.json` et `S7-2026-2027/` dans une copie du projet sur l’autre machine, puis démarre le serveur depuis cette copie. Ouvre une matière et vérifie une note et un support. Si tu transfères le code à une autre personne, elle peut démarrer avec le code seul et ses propres clés.

**Pour exporter le profil**, ouvre **Assistant IA → Réglages → Sauvegarde de mes données → Exporter une sauvegarde**. L’export JSON contient les données de la base du navigateur. Les supports de bibliothèque et les notes Markdown se sauvegardent en copiant aussi `S7-2026-2027/`. **Importer une sauvegarde** demande confirmation, vide les données actuelles du navigateur, charge le JSON et recharge la page. Conserve une copie de l’état courant avant cette opération.

## Serveur et journaux

Lance les commandes depuis le dossier du projet avec Python 3.12 ou plus récent. Sous Windows, tu peux utiliser `py -3` à la place de `python`.

| Besoin | Commande |
|---|---|
| Démarrer le serveur sur le port 8743 | `python outils/serveur.py` |
| Choisir un port libre | `python outils/serveur.py --port 8744` |
| Voir les requêtes de synchronisation dans le terminal | `python outils/serveur.py --verbose` |
| Choisir le fichier journal au démarrage | `python outils/serveur.py --log-file chemin/serveur.log` |
| Lire le bilan du journal | `python outils/serveur.py --analyser` ou `python outils/analyser_logs.py` |

Le fichier par défaut est `data/serveur.log`. Sa rotation intervient à 5 Mio, avec cinq archives. Les journaux peuvent contenir adresses locales, noms et chemins de fichiers.

Le serveur écoute sur toutes les interfaces réseau. Au démarrage, il affiche l’adresse `localhost` pour l’ordinateur et les adresses IPv4 détectées pour les autres appareils. Sur le téléphone connecté au même Wi-Fi, ouvre l’une des adresses affichées, par exemple `http://192.168.1.25:8743/index.html`. Garde le terminal du serveur ouvert. Il s’agit de l’adresse locale du PC, pas de son adresse IP publique. Les appareils qui peuvent joindre le serveur ont accès aux fichiers servis et aux opérations sur l’état partagé ; utilise cette fonction sur un réseau privé de confiance. Pour tester dans un environnement indépendant, utilise une **copie du projet** et un port distinct.

Pour utiliser simultanément `main` et `developpement`, crée deux worktrees et garde leurs données locales séparées. La procédure de migration et les commandes de démarrage sont dans le [guide des worktrees](utiliser-main-et-developpement.md).

## Index de bibliothèque et données initiales

Le serveur synchronise la bibliothèque au démarrage. Le bouton **Importer les fichiers** relance l’analyse après ajout de documents. Pour régénérer l’index depuis le terminal, utilise `python outils/importer_cours.py`. Un import ciblé accepte un dossier matière et des métadonnées. Exemple pour un dossier déjà créé sur disque :

```sh
python outils/importer_cours.py S7-2026-2027/Forum --slug forum --name Forum
```

L’index généré est `js/data-library.js` (fichier local généré au démarrage ou lors de l’import, ignoré par Git via `.gitignore`). Pour les catégories et le rangement, consulte [Matières et bibliothèque](matiere.md).

L’import Excel de la page **Emploi du temps** met à jour le profil courant. L’utilitaire `outils/regenerer_donnees.py` réécrit, lui, les **fichiers de données initiales** `js/data-schedule.js` et `js/data-subjects.js` à partir du classeur fourni. Pour régénérer ces fichiers versionnés, utilise `uv run python outils/regenerer_donnees.py chemin/vers/EDT.xlsx`, ou installe d’abord les dépendances avec `python -m pip install -r requirements.txt`.

Deux scripts concernent les anciennes installations. `outils/migrer_notes_existantes.py` extrait les anciennes notes textuelles vers `data/notes/`. `outils/migrer_notes_vers_dossiers_matieres.py` déplace les anciens fichiers vers les dossiers des matières. Fais une copie de l’état et des dossiers avant une migration.

## Dépannage

| Symptôme | Vérification |
|---|---|
| Le téléphone n’arrive pas à ouvrir l’adresse affichée | Vérifie l’IPv4 de l’interface Wi-Fi du PC avec `ipconfig` et utilise cette adresse avec le port affiché (par défaut `8743`). Autorise Python ou le port TCP concerné dans le pare-feu Windows pour les réseaux privés. Vérifie que le téléphone n’est pas sur un réseau invité et que le routeur n’isole pas les appareils Wi-Fi entre eux. Désactive temporairement le VPN du PC si nécessaire. |
| Le site s’ouvre mais l’éditeur ne peut pas charger ou enregistrer une note | Vérifie que l’adresse commence par `http://localhost:` sur le PC et que le serveur tourne depuis le bon dossier. Un double-clic sur un fichier HTML ne fournit pas l’API des notes. |
| Une note existe sur disque mais manque dans le cours | Vérifie le dossier `notes/` de la matière et le préfixe exact du nom du cours. Voir le [format des noms](editeur-notes.md). |
| Un nouveau support ou dossier manque dans la matière | Lance **Importer les fichiers**. Vérifie la catégorie et l’extension du document, puis les éventuelles exclusions. |
| L’IA fonctionne en texte mais échoue sur une copie | Vérifie les formats acceptés par le connecteur et le modèle. Pour NVIDIA, le serveur local doit tourner et les images exigent un modèle de vision. |
| Le port est déjà utilisé | Choisis un autre port au démarrage et ouvre l’adresse correspondante. Les fichiers persistés restent ceux de ce dossier. |
