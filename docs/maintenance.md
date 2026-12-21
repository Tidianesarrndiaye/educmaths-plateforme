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

Le serveur écoute **uniquement en local sur cet ordinateur** (`127.0.0.1`, port `8743` par défaut). Même lorsque le Wi-Fi est actif, aucun autre appareil du réseau ne peut accéder au site, à `data/state.json` ni aux notes. Garde le terminal du serveur ouvert pendant l’utilisation (`http://localhost:8743/index.html`). Pour tester dans un environnement indépendant, utilise une **copie du projet** et un port distinct.

### Sécurité réseau et pare-feu Windows

#### Vérifier que le serveur est verrouillé en local (`127.0.0.1`)

Dans un terminal PowerShell, vérifie l’interface d’écoute du port `8743` :

```powershell
Get-NetTCPConnection -LocalPort 8743
```

La ligne dont l’état (`State`) est **`Listen`** doit afficher `LocalAddress = 127.0.0.1` (et **non** `0.0.0.0`).

#### Gérer la règle pare-feu Windows (port `8743`)

| Action | Commande PowerShell |
|---|---|
| Vérifier si la règle existe | `Get-NetFirewallRule -DisplayName "EducMaths local server (8743)" -ErrorAction SilentlyContinue \| Format-Table DisplayName, Enabled, Action, Profile` |
| Désactiver temporairement (sans supprimer) | `Disable-NetFirewallRule -DisplayName "EducMaths local server (8743)"` |
| Réactiver une règle désactivée | `Enable-NetFirewallRule -DisplayName "EducMaths local server (8743)"` |
| Supprimer définitivement la règle | `Remove-NetFirewallRule -DisplayName "EducMaths local server (8743)"` |
| Recréer la règle (réseau privé uniquement) | `New-NetFirewallRule -DisplayName "EducMaths local server (8743)" -Direction Inbound -Protocol TCP -LocalPort 8743 -Action Allow -Profile Private` |

> [!NOTE]
> La modification du pare-feu Windows exige un PowerShell ouvert **en tant qu’administrateur** (sinon Windows renvoie *Accès refusé*). Tu peux aussi exécuter une commande isolée avec élévation depuis ton terminal habituel :
>
> ```powershell
> Start-Process powershell -Verb RunAs -ArgumentList '-Command', '<commande>'
> ```

#### Réactiver ou reverrouiller l’accès réseau dans `outils/serveur.py`

La constante `HOST` définie en haut de `outils/serveur.py` (juste au-dessus de `PORT = 8743`) contrôle l’interface réseau d’écoute :

- **`HOST = "127.0.0.1"`** *(recommandé, par défaut)* : accès limité à cet ordinateur uniquement.
- **`HOST = "0.0.0.0"`** : réactive l’écoute sur le réseau local. **À n’utiliser que sur un Wi-Fi privé de confiance** (jamais sur un Wi-Fi public ou d’école, car EducMaths ne possède pas d’authentification). Pour l’utiliser ponctuellement :
  1. Passe `HOST = "0.0.0.0"` dans `outils/serveur.py` puis redémarre le serveur (`Ctrl+C`, puis relance).
  2. Active ou recrée la règle pare-feu ci-dessus en profil **`Private`** uniquement.
  3. Repère l’IPv4 de l’interface Wi-Fi avec `ipconfig`, puis ouvre `http://<IPv4>:8743/index.html` sur l’autre appareil.
  4. Une fois terminé, remets `HOST = "127.0.0.1"`, redémarre le serveur, et désactive ou supprime la règle pare-feu.

Pour utiliser simultanément `main` et `developpement`, crée deux worktrees et garde leurs données locales séparées. La procédure de migration et les commandes de démarrage sont dans le [guide des worktrees](utiliser-main-et-developpement.md).

## Index de bibliothèque et données initiales

Le serveur synchronise la bibliothèque au démarrage. Le bouton **Importer les fichiers** relance l’analyse après ajout de documents. Pour régénérer l’index depuis le terminal, utilise `python outils/importer_cours.py`. Un import ciblé accepte un dossier matière et des métadonnées. Exemple pour un dossier déjà créé sur disque :

```sh
python outils/importer_cours.py S7-2026-2027/Forum --slug forum --name Forum
```

L’index généré est `js/data-library.js` (fichier local généré au démarrage ou lors de l’import, ignoré par Git via `.gitignore`). Pour les catégories et le rangement, consulte [Matières et bibliothèque](matiere.md).

L’import Excel de la page **Emploi du temps** met à jour le profil courant. L’utilitaire `outils/regenerer_donnees.py` réécrit, lui, les **fichiers de données initiales** `js/data-schedule.js` et `js/data-subjects.js` à partir du classeur fourni. Pour régénérer ces fichiers versionnés, utilise `uv run python outils/regenerer_donnees.py chemin/vers/EDT.xlsx`, ou installe d’abord les dépendances avec `python -m pip install -r requirements.txt`.

Deux scripts concernent les anciennes installations. `outils/migrer_notes_existantes.py` extrait les anciennes notes textuelles vers `data/notes/`. `outils/migrer_notes_vers_dossiers_matieres.py` déplace les anciens fichiers vers les dossiers des matières. Fais une copie de l’état et des dossiers avant une migration.

### Restaurer un cours ou un fichier exclu par erreur

Lorsqu’un support est retiré définitivement depuis l’interface, son identifiant ou son chemin est ajouté à l’une des quatre listes d’exclusions de la matière dans `data/educmaths.sqlite` (table `store_items`, `store = 'subjects'`, `item_key = '<slug-matiere>'`). Chaque worktree (`educmathsplateforme`, `educmathsplateforme-main`, etc.) possède sa propre base `data/educmaths.sqlite`.

| Liste JSON | Éléments concernés |
|---|---|
| `excludedLibraryIds` | Chapitres de cours (identifiant `id`, ex. `doc-seance-6-instab-bifurc-s7`) |
| `excludedTdFiles` | Fichiers TD / TP |
| `excludedCorrectionFiles` | Fichiers de corrigés |
| `excludedComplementFiles` | Fichiers compléments |

**Où regarder dans le code :**
- Enregistrement des exclusions : `js/db.js` (`removeLibraryCourse`, `excludeLibraryFile`).
- Filtrage lors de la synchronisation : `js/db.js` (`syncLibrary` / `ensureLibrarySynced`).
- Boutons dans l’interface : `js/app-matiere.js` et `js/app-cours.js`.

**Lister les exclusions d’une matière** (remplace `bifurcation` par le slug voulu) :

```powershell
python -c "import sqlite3, json; c=sqlite3.connect('data/educmaths.sqlite'); s=json.loads(c.execute(\"SELECT payload FROM store_items WHERE store='subjects' AND item_key='bifurcation'\").fetchone()[0]); print({k:s.get(k,[]) for k in ['excludedLibraryIds','excludedTdFiles','excludedCorrectionFiles','excludedComplementFiles']})"
```

**Retirer une exclusion** (remplace `slug`, `field` et `target`, puis rafraîchis la page avec **F5** ; le cours réapparaît automatiquement s’il est toujours présent dans `js/data-library.js`) :

```powershell
python -c "import sqlite3, json, datetime; c=sqlite3.connect('data/educmaths.sqlite'); slug, field, target = 'bifurcation', 'excludedLibraryIds', 'doc-seance-6-instab-bifurc-s7'; s=json.loads(c.execute('SELECT payload FROM store_items WHERE store=? AND item_key=?', ('subjects', slug)).fetchone()[0]); s[field]=[x for x in s.get(field,[]) if x!=target]; now=datetime.datetime.now(datetime.timezone.utc).isoformat(); c.execute('UPDATE store_items SET payload=?, updated_at=? WHERE store=? AND item_key=?', (json.dumps(s, ensure_ascii=False), now, 'subjects', slug)); c.execute('UPDATE meta SET value=? WHERE key=?', (now, 'updated_at')); c.commit()"
```

**Ré-exclure** : utilise directement le bouton d’exclusion dans l’interface de la matière ou du cours.

## Outil browse pour les agents OpenCode

`browse` donne aux agents le contrôle du navigateur réel (onglets, clics, formulaires, sessions connectées). Il a été installé dans `~/.local/bin/browse.exe`, ajouté comme serveur MCP dans `~/.config/opencode/opencode.jsonc`, et l’extension a été jumelée via `http://127.0.0.1:19988`. **Redémarre OpenCode** pour que les outils `browse` apparaissent dans la session.

| Action | Commande PowerShell |
|---|---|
| Vérifier l’installation et le navigateur connecté | `browse status` (le champ `browsers` liste les navigateurs ; `connected: true` et `pairingState: connected` indiquent un jumelage actif) |
| Voir les navigateurs jumelés | `browse pair --list` |
| Choisir le navigateur utilisé par défaut pour les nouveaux onglets | `browse set browser "<id ou nom>"` (par exemple `browse set browser "Chrome on this computer"`) |
| Ne plus imposer de navigateur (premier connecté) | `browse set browser none` |
| Déjumeler un navigateur | `browse pair --revoke "<id, nom ou profil>"` |
| Désactiver browse dans OpenCode sans supprimer les fichiers | Retirer la clé `"browse"` de `mcp.servers` dans `~/.config/opencode/opencode.jsonc`, puis redémarrer OpenCode |
| Réactiver browse dans OpenCode | `browse install --agent opencode`, puis redémarrer OpenCode |
| Tout supprimer (agents, relais, fichiers, jumelages) | `browse uninstall` |
| Réinstaller complètement | `irm https://opencode.ai/browse/install.ps1 \| iex`, puis redémarrer OpenCode |

L’installateur ouvre la page de l’extension dans le **navigateur par défaut** (ici Edge). Pour utiliser Chrome à la place : ouvre `https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg` **dans Chrome**, clique sur **Ajouter à Chrome**, puis lance `browse pair` : la commande affiche un code à saisir dans **Extensions → browse → Options → Pair with a code → Connect**. Enfin, choisis Chrome avec `browse set browser chrome-this-computer` et vérifie avec `browse status` (champ `preferredBrowser`). Pour vérifier rapidement que les outils fonctionnent, ouvre un onglet de test puis ferme-le ; `browse status` doit indiquer `connected: true`.

> [!WARNING]
> L’extension browse peut lire et piloter les onglets connectés du navigateur. Ne la jumelle qu’avec un profil dont tu acceptes que l’agent voie les sessions ouvertes. Après une suppression (`browse uninstall`), vérifie aussi que l’extension a été retirée du navigateur (`chrome://extensions` ou `edge://extensions`) et que `browse status` ne renvoie plus de navigateur connecté.

## Sécurité GitHub (rulesets, CODEOWNERS et PR externes)

Le dépôt `Tidianesarrndiaye/educmaths-plateforme` est public mais configuré pour n’accepter aucun changement non approuvé :

| Protection | Identifiant / emplacement | Règle appliquée |
|---|---|---|
| Actions sur PR de forks | `fork-pr-contributor-approval` | `all_external_contributors` (approbation manuelle requise avant chaque exécution CI d’une PR externe). |
| Ruleset `Main protection` | `30004002` (`~DEFAULT_BRANCH`) | Suppression/force-push/création/update directs bloqués, historique linéaire, check `tests`, PR requise (1 approbation, `dismiss_stale_reviews_on_push`, `require_code_owner_review`, `require_last_push_approval`, résolution des fils). Bypass admin limité à `pull_request`. |
| Ruleset `Developpement protection` | `30024925` (`refs/heads/developpement`) | Suppression et force-push bloqués, PR requise avec les mêmes règles d’approbation. Bypass admin `always` pour le travail solo direct. |
| Ruleset `Working branches protection` | `30162879` (`telephone`, `feat/**`, `fix/**`) | Suppression et force-push bloqués, PR requise avec les mêmes règles d’approbation. Bypass admin `always`. |
| Propriété du code | `.github/CODEOWNERS` | `@Tidianesarrndiaye` requis sur tout le dépôt (et explicitement sur `/outils/`, `/.github/` et `/AGENTS.md`). |

**Vérifier l’état actuel** (nécessite `gh` authentifié) :

```powershell
gh api repos/Tidianesarrndiaye/educmaths-plateforme/actions/permissions/fork-pr-contributor-approval
gh api repos/Tidianesarrndiaye/educmaths-plateforme/rulesets --jq '.[] | {id, name, enforcement}'
gh api repos/Tidianesarrndiaye/educmaths-plateforme/collaborators --jq '.[].login'
```

**Désactiver temporairement ou retirer une protection** :

```powershell
# Revenir à l’approbation uniquement pour les nouveaux contributeurs
'{"approval_policy":"first_time_contributors"}' | gh api --method PUT repos/Tidianesarrndiaye/educmaths-plateforme/actions/permissions/fork-pr-contributor-approval --input -

# Supprimer le ruleset des branches de travail (telephone, feat/**, fix/**)
gh api --method DELETE repos/Tidianesarrndiaye/educmaths-plateforme/rulesets/30162879
```

**Réactiver / restaurer** :

```powershell
# Réactiver l’approbation systématique de toutes les PR externes
'{"approval_policy":"all_external_contributors"}' | gh api --method PUT repos/Tidianesarrndiaye/educmaths-plateforme/actions/permissions/fork-pr-contributor-approval --input -

# Recréer ou ajuster un ruleset depuis l’interface GitHub :
# Settings → Rules → Rulesets (ou via gh api --method PUT/POST)
```

> [!NOTE]
> Tant que tu es seul collaborateur, GitHub t’empêche d’approuver ta propre PR : le bypass admin (`pull_request` sur `main`, `always` sur `developpement` et les branches de travail) te permet de continuer à travailler normalement sans déverrouiller l’accès aux autres comptes.

## Dépannage

| Symptôme | Vérification |
|---|---|
| Le site s’ouvre mais l’éditeur ne peut pas charger ou enregistrer une note | Vérifie que l’adresse commence par `http://localhost:` sur le PC et que le serveur tourne depuis le bon dossier. Un double-clic sur un fichier HTML ne fournit pas l’API des notes. |
| Une note existe sur disque mais manque dans le cours | Vérifie le dossier `notes/` de la matière et le préfixe exact du nom du cours. Voir le [format des noms](editeur-notes.md). |
| Un nouveau support ou dossier manque dans la matière | Lance **Importer les fichiers**. Vérifie la catégorie et l’extension du document, puis les éventuelles exclusions (voir [Restaurer un cours ou un fichier exclu par erreur](#restaurer-un-cours-ou-un-fichier-exclu-par-erreur)). |
| L’IA fonctionne en texte mais échoue sur une copie | Vérifie les formats acceptés par le connecteur et le modèle. Pour NVIDIA, le serveur local doit tourner et les images exigent un modèle de vision. |
| Le port est déjà utilisé | Choisis un autre port au démarrage et ouvre l’adresse correspondante. Les fichiers persistés restent ceux de ce dossier. |
