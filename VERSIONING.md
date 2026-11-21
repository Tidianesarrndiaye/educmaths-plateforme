# Versionnement

Schéma : **MAJEUR.MINEUR.CORRECTIF** (SemVer). Le versionnement démarre à **3.0.1**.

| Branche | Rôle | Version |
|---|---|---|
| `main` | version **officielle** (stable) | `X.Y.Z`, taguée `vX.Y.Z` |
| `developpement` | **pré-release** en cours | `X.Y.Z.devN` (ex. `3.0.2.dev1`) |

## Cycle
1. On développe sur `developpement` ; `pyproject.toml` porte la pré-release (`3.0.2.dev1`, `.dev2`…).
2. Quand c'est stable : on retire le suffixe `.devN` (`3.0.2`), puis une PR `developpement` → `main` sort la version officielle.
3. Après la fusion, le workflow **Version stable** relance les tests sur `main` et crée le tag de la version (par exemple `v3.0.2`) sur le commit validé. On repasse ensuite `developpement` à la pré-release suivante.

La version est déclarée dans `pyproject.toml` (et `uv.lock`).

## Historique
- **3.0.1** — première version référencée.
- **3.0.2** — logo de la plateforme, favicon par matière/cours dans le lecteur, correction du rendu des formules `\[ \]` de l'IA.
- **3.1.0** — nettoyage du projet, nouvelle organisation des fichiers temporaires et préparation des données sensibles locales.
- **3.1.2** — suggestions IA contextuelles, génération affinée selon l’historique récent et emploi du temps complet daté pour les assistants.
- **3.1.3** — tests JavaScript et Python sur les pull requests et sur `developpement`, vérification des versions et création automatique du tag sur `main`.
