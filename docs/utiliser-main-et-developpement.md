# Utiliser `main` et développer en parallèle

Utilise deux worktrees Git pour garder la version stable et la version de travail ouvertes en même temps. Le dossier actuel reste sur `developpement`; le second dossier contient `main`.

## Créer le worktree `main`

Depuis la racine du dépôt, une seule fois :

```powershell
git worktree add ..\educmathsplateforme-main main
```

Le worktree `main` est indépendant pour les fichiers, mais partage les références Git avec le dépôt. Ouvre les deux dossiers séparément dans ton éditeur :

| Usage | Dossier | Branche | Port | Adresse |
|---|---|---|---:|---|
| Plateforme quotidienne | `..\educmathsplateforme-main` | `main` | 8743 | `http://localhost:8743/index.html` |
| Développement et essais | dossier actuel | `developpement` | 8744 | `http://localhost:8744/index.html` |

## Transférer les données locales vers `main`

Les dossiers `data/`, `S7-2026-2027/` et le fichier facultatif `js/config.local.js` sont ignorés par Git. Ils ne sont donc pas présents automatiquement dans le nouveau worktree. Le serveur stocke l’état dans `data/state.json` et les notes Markdown dans `S7-2026-2027/`.

Pour une première migration, attends que les notes soient enregistrées, arrête le serveur avec **Ctrl+C**, puis sauvegarde les données. Depuis le dossier actuel, copie les dossiers vers le worktree `main` seulement si leurs destinations n’existent pas déjà :

```powershell
Copy-Item -Path .\data -Destination ..\educmathsplateforme-main -Recurse
Copy-Item -Path .\S7-2026-2027 -Destination ..\educmathsplateforme-main -Recurse
```

Si `js/config.local.js` existe et est nécessaire à ton installation, copie-le aussi; ce fichier contient potentiellement des clés privées :

```powershell
Copy-Item -LiteralPath .\js\config.local.js -Destination ..\educmathsplateforme-main\js\config.local.js
```

Conserve l’ancienne copie comme sauvegarde jusqu’à avoir vérifié depuis `main` que ton profil, tes notes et tes supports sont présents. Ensuite, utilise uniquement le worktree `main` pour les données réelles. Prépare des données de test distinctes avant de lancer `developpement`; n’utilise pas les deux serveurs pour modifier chacun une copie du même profil.

## Démarrer les serveurs

Ouvre deux terminaux. Dans le terminal de la version quotidienne :

```powershell
Set-Location ..\educmathsplateforme-main
py -3 outils\serveur.py --port 8743
```

Dans le terminal de développement, depuis le dossier actuel :

```powershell
py -3 outils\serveur.py --port 8744
```

Chaque serveur sert les fichiers du worktree où il a été démarré. Les dossiers de données restent séparés et les ports différents isolent aussi le stockage IndexedDB du navigateur. Ne partage pas `data/` ou `S7-2026-2027/` entre les worktrees.

Après publication d’une nouvelle version sur `main`, actualise le worktree quotidien avec :

```powershell
git -C ..\educmathsplateforme-main pull --ff-only
```

Continue à développer sur `developpement` et à suivre le [cycle de publication](../VERSIONING.md) pour intégrer les changements à `main`.
