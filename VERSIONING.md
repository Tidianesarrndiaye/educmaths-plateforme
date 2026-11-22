# Versionnement

Schéma : **MAJEUR.MINEUR.CORRECTIF** (SemVer). Le versionnement démarre à **3.0.1**.

| Branche | Rôle | Version |
|---|---|---|
| `main` | version **officielle** (stable) | `X.Y.Z`, taguée `vX.Y.Z` |
| `developpement` | **pré-release** en cours | `X.Y.Z.devN` (ex. `3.0.2.dev1`) |

## Cycle de publication

1. Développe sur `developpement` avec une préversion, par exemple `3.1.4.dev1`. Mets à jour la version du projet dans `pyproject.toml` et l’entrée `educmathsplateforme` dans `uv.lock`. La commande `uv lock --check` vérifie le verrou.
2. Pour publier, passe les deux fichiers à la version stable, ajoute une entrée à l’historique et ouvre une pull request de `developpement` vers `main`.
3. Le workflow **Tests** contrôle la concordance des versions, le format attendu par la branche cible et les suites JavaScript et Python. Il s’exécute sur les PR vers les deux branches et sur les pushs vers `developpement`. Une PR vers `main` doit porter une version stable. [Workflow Tests](.github/workflows/tests.yml)
4. Après la fusion, **Version stable** relance les contrôles sur le commit de `main`. Si le tag est nouveau, le workflow crée `vX.Y.Z` sur ce commit. Si le tag existe, il vérifie qu’il appartient à l’historique du commit testé et le conserve. Consulte les résultats dans l’onglet **Actions** du dépôt. [Workflow Version stable](.github/workflows/version.yml)
5. Aligne `developpement` sur la fusion, puis ouvre le prochain cycle en mettant les deux fichiers à la préversion suivante.

## Historique

- **3.0.1** — première version référencée.
- **3.0.2** — logo de la plateforme, favicon par matière/cours dans le lecteur, correction du rendu des formules `\[ \]` de l'IA.
- **3.1.0** — nettoyage du projet, nouvelle organisation des fichiers temporaires et préparation des données sensibles locales.
- **3.1.2** — suggestions IA contextuelles, génération affinée selon l’historique récent et emploi du temps complet daté pour les assistants.
- **3.1.3** — tests JavaScript et Python sur les pull requests et sur `developpement`, vérification des versions et création automatique du tag sur `main`.
