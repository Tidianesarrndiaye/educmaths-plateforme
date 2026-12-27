# Hébergement Cloud — EV-11 (Vercel + Supabase + Cloudflare R2)

Ce guide décrit le déploiement de la branche `main` en conservant la version locale (`127.0.0.1` + SQLite) 100 % intacte.

## Architecture

| Couche | Service | Rôle | Limite gratuite |
|---|---|---|---|
| **Frontend + API légère** | **Vercel** | Pages statiques (`index.html`, `js/`, `css/`, `vendor/`) + `api/public-config.js` + `api/r2-presign.js` | HTTPS auto, hobby |
| **Auth + Base de données** | **Supabase** | Authentification privée (`allowed_users`) + 10 stores (`app_records`) + index fichiers (`library_files`) | 500 Mo Postgres |
| **Stockage de cours** | **Cloudflare R2** | PDF, Markdown, images (aucun `.pptx`, `.csv`, `.xlsx`, `.zip`, `.pbix`) | **10 Go + egress 0 \$** |

> Le mode cloud est **automatiquement inactif** sur `localhost` / `127.0.0.1`.
>
> Pour la réindexation complète et la vectorisation multi-modèles (`public.rag_embeddings`, limites Gemini `100/min` & `1 000/jour`, futur backend Render Free), voir [Backend RAG Cloud](backend-rag-cloud.md).

---

## 1. Configurer Supabase

1. Créer un projet Supabase dédié (ex. `educmaths-cloud`, région `eu-west-1`).
2. Désactiver les inscriptions publiques :
   - **Authentication → Sign In / Providers → Enable Sign Ups = OFF**.
3. Ouvrir **SQL Editor** et exécuter le script :
   `supabase/migrations/0001_ev11_cloud_schema.sql`
4. Créer ton compte dans **Authentication → Users** (noter l’UUID `user_id`).
5. Ajouter ton email dans la liste blanche :
   ```sql
   insert into public.allowed_users (email, role, note)
   values ('ton.email@exemple.com', 'owner', 'Compte propriétaire');
   ```

## 2. Configurer Cloudflare R2

1. Activer R2 et créer un bucket privé (ex. `educmaths-library`).
2. Créer un **API Token R2** limité à ce bucket (droits `Object Read & Write`).
3. Noter :
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME`
4. Configurer une règle CORS sur le bucket pour autoriser l’origine Vercel (ex. `https://ton-app.vercel.app`) en `GET`, `PUT`, `HEAD`.

## 3. Configurer Vercel

Variables d’environnement à ajouter dans **Vercel → Project Settings → Environment Variables** :

| Variable | Sensible ? | Exemple / Description |
|---|---|---|
| `EDUC_MATHS_CLOUD_MODE` | Non | `true` |
| `SUPABASE_URL` | Non | `https://<ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Non | Clé `anon` / publishable Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | **Oui** | Vérification serveur de `allowed_users` |
| `ALLOWED_EMAILS` | Non | `ton.email@exemple.com` (double sécurité) |
| `R2_ACCOUNT_ID` | **Oui** | ID de compte Cloudflare |
| `R2_ACCESS_KEY_ID` | **Oui** | Clé d’accès R2 |
| `R2_SECRET_ACCESS_KEY` | **Oui** | Clé secrète R2 |
| `R2_BUCKET_NAME` | Non | `educmaths-library` |

## 4. Migrer les données depuis `main` (sans rien supprimer)

1. **Simulation (dry-run, défaut)** :
   ```powershell
   python outils/migrer_vers_cloud.py --source-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main
   ```
   Vérifie la liste des fichiers **inclus** (`.pdf`, `.md`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.svg`) et **exclus** (`.pptx`, `.csv`, `.xlsx`, `.pbix`, `.zip`, `.sqlite`, `.fsm`, `.odb`, `.docx`).

2. **Migration réelle** (avec `boto3` installé et les variables d’environnement définies) :
   ```powershell
   python outils/migrer_vers_cloud.py --source-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --apply
   ```

---

## 5. Importer du Cloud vers le Local (fin de mois / fin de semestre)

Le script `outils/importer_depuis_cloud.py` permet de travailler exclusivement sur le cloud, puis de rapatrier en local :
- les 10 stores SQLite (`subjects`, `progress`, `tds`, `tests`, `attempts`, `chat`, `settings`, `schedule`, `viewer_transfer`, `flashcards`) avec leurs associations matière ↔ cours ↔ fichiers ;
- les résumés (`resumes/<Cours>.md`) et notes cloud (`notes/<Cours> — <Titre>.md`) ;
- les images de notes (`notes/assets/…`, avec réécriture automatique des liens `r2://…` vers les fichiers locaux) ;
- les fichiers de cours depuis une **archive `.zip`** (exportée dans l’appli via *Réglages → Semestres → « 📦 .zip »* ou téléchargée depuis R2) ou **directement depuis Cloudflare R2** ;
- la sauvegarde `data/chat_backups/context_sessions.json`.

> Aucun script local → cloud n’est déclenché. Par défaut, le script tourne en **simulation (`--dry-run`)** et crée une sauvegarde automatique `data/backups/avant-import-cloud-*.sqlite` avant toute écriture avec `--apply`.

### Préparer la configuration locale (optionnel si tu utilises `--zip` hors-ligne)
```powershell
Copy-Item .env.cloud.local.example .env.cloud.local
```
Renseigne `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` (et `R2_*` uniquement si tu veux télécharger directement sans `.zip`). Le fichier `.env.cloud.local` est ignoré par Git.

### Vérifier (simulation, sans rien modifier)
```powershell
# Avec Supabase + archive .zip exportée depuis l'appli (recommandé)
python outils/importer_depuis_cloud.py --target-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --zip C:\chemin\vers\educmaths-archive-s7-2026-2027.zip --semester-id s7-2026-2027

# Hors-ligne depuis l'archive .zip seule (archive-manifest.json)
python outils/importer_depuis_cloud.py --target-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --zip C:\chemin\vers\educmaths-archive-s7-2026-2027.zip
```

### Appliquer l’import en local
```powershell
# Fusion (cloud-wins : le cloud met à jour, les entrées uniquement locales sont conservées)
python outils/importer_depuis_cloud.py --target-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --zip C:\chemin\vers\educmaths-archive-s7-2026-2027.zip --semester-id s7-2026-2027 --apply

# Option : téléchargement direct depuis R2 (sans --zip, nécessite boto3 et R2_* dans .env.cloud.local)
python outils/importer_depuis_cloud.py --target-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --semester-id s7-2026-2027 --apply

# Option : nouveau semestre vierge (ex. S8) en miroir exact du cloud + réindexation RAG locale
python outils/importer_depuis_cloud.py --target-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --zip C:\chemin\vers\educmaths-archive-s8.zip --semester-id s8-2027-2028 --mode replace --reindex-rag --apply
```

### Restaurer / annuler le dernier import ou désactiver la config cloud
```powershell
# Restaurer la sauvegarde SQLite automatique (remplacer <horodatage> par le fichier créé)
Copy-Item C:\Users\tidia\Desktop\2A\educmathsplateforme-main\data\backups\avant-import-cloud-<horodatage>.sqlite C:\Users\tidia\Desktop\2A\educmathsplateforme-main\data\educmaths.sqlite -Force

# Supprimer les identifiants locaux cloud
Remove-Item .env.cloud.local -ErrorAction SilentlyContinue
```

---

## 6. Vérifier, désactiver ou réactiver le mode cloud

### Vérifier

```powershell
# 1. Local → Cloud (simulation : résumé des fichiers à migrer)
python outils/migrer_vers_cloud.py --source-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main

# 2. Cloud → Local (simulation : voir aussi la section 5 pour les options --apply / --mode replace)
python outils/importer_depuis_cloud.py --target-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --zip C:\chemin\vers\educmaths-archive-s7-2026-2027.zip --semester-id s7-2026-2027
# Variante hors-ligne (archive .zip seule) :
python outils/importer_depuis_cloud.py --target-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --zip C:\chemin\vers\educmaths-archive-s7-2026-2027.zip

# 3. État réel du déploiement Vercel (doit renvoyer enabled: true ou false)
Invoke-RestMethod "https://<ton-domaine-production>.vercel.app/api/public-config" | ConvertTo-Json

# 4. Tests automatisés cloud (JS + Python)
node tests/cloud-adapter.test.js
python -m unittest tests/test_migrer_vers_cloud.py tests/test_importer_depuis_cloud.py
```

### Désactiver temporairement l’accès cloud

Trois niveaux possibles selon le comportement souhaité :

1. **Désactiver le mode cloud côté Vercel (`EDUC_MATHS_CLOUD_MODE=false`)** :
   - Passer `EDUC_MATHS_CLOUD_MODE=false` (accepte aussi `0`, `off` ou `no`) dans **Vercel → Project Settings → Environment Variables**, puis **redéployer** (un changement de variable ne s’applique jamais rétroactivement à un déploiement déjà créé, et une ancienne URL de preview conserve ses anciennes variables).
   - **Comportement attendu** : `/api/public-config` renvoie `enabled: false` et `r2Enabled: false` (même si `SUPABASE_*` et `R2_*` sont encore définies), et `/api/r2-presign` renvoie HTTP `503`. Le site Vercel reste accessible comme frontend statique **sans connexion cloud** (plus d’écran de connexion Supabase, plus d’accès aux fichiers R2, aucune synchro vers Supabase) et se replie uniquement sur **IndexedDB local du navigateur** (il ne se connecte jamais au serveur Python `127.0.0.1` de ton PC).
2. **Couper l’accès aux données immédiatement, sans redéployer (côté Supabase)** — *recommandé pour un blocage instantané et réversible* :
   ```sql
   update public.allowed_users
   set is_active = false
   where lower(email) = 'ton.email@exemple.com';
   ```
   (Pour supprimer définitivement la ligne : `delete from public.allowed_users where lower(email) = 'ton.email@exemple.com';`.)
   Attention : la session JWT existante peut rester en cache côté client jusqu’à expiration/revalidation, mais les appels RLS (`app_records`, `library_files`) et `/api/r2-presign` sont immédiatement refusés.
3. **Empêcher totalement l’affichage du site Vercel** :
   - Activer **Vercel Authentication / Deployment Protection** ou mettre le projet en **Pause** dans **Vercel → Project Settings**.

> [!NOTE]
> La version locale (`http://127.0.0.1:8743` / `8744` + SQLite) n’est jamais affectée par ces réglages : le mode cloud y est automatiquement inactif.

### Réactiver

- **Vercel** : remettre `EDUC_MATHS_CLOUD_MODE=true` dans **Environment Variables** puis **redéployer** (et lever la pause / protection éventuelle).
- **Supabase** : réactiver le compte :
  ```sql
  update public.allowed_users
  set is_active = true
  where lower(email) = 'ton.email@exemple.com';
  ```
  (Ou le réinsérer s’il avait été supprimé :)
  ```sql
  insert into public.allowed_users (email, role, note, is_active)
  values ('ton.email@exemple.com', 'owner', 'Compte propriétaire', true);
  ```
- **Vérifier après réactivation** :
  ```powershell
  Invoke-RestMethod "https://<ton-domaine-production>.vercel.app/api/public-config" | ConvertTo-Json
  ```
