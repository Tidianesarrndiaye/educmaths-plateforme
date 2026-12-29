# Backend RAG Cloud (Render free tier — réindexation & vectorisation)

Guide d’architecture et contrat d’intégration pour brancher un **service backend Python léger** (par exemple sur **Render Free**) chargé de la réindexation complète des documents cloud (PDF lourds, `pymupdf`/OCR, notes, résumés) et de la vectorisation par lots dans Supabase `public.rag_embeddings`.

> **État actuel** : la plateforme fonctionne **déjà sans backend dédié**.
> - Les fichiers `.md`, `.txt`, `.pdf` uploadés, les **notes cloud** (`progress.cloudNotes`) et les **résumés cloud** (`progress.resume.text`) sont indexés automatiquement depuis le navigateur dans `public.rag_chunks`.
> - La vectorisation **Gemini** (`gemini-embedding-001`, `768d`) tourne côté navigateur avec limiteur intégré (**100/min**, **1 000/jour**) et écrit dans la table séparée `public.rag_embeddings`.
> - Les migrations **`ev28_halfvec_and_archive`** (`0008`) et **`ev30_rag_embeddings_table`** (`0010`) sont appliquées sur `educmaths-cloud`.

---

## 1. Pourquoi ajouter un backend (et ce qu’il ne change pas)

Un service backend devient utile dès que l’un de ces besoins apparaît :

- **Extraction PDF fiable et complète** : `pymupdf` / `pypdf` (et OCR optionnel) au lieu du parseur JS léger du navigateur (limité à 20 Mo / 250 pages et aux flux `FlateDecode` standards).
- **Réindexation complète d’un semestre** : relire tous les fichiers de `library_files` (sur Cloudflare R2) + toutes les notes/résumés de `app_records` en une seule tâche, sans dépendre de l’onglet ouvert.
- **Vectorisation par lots multi-modèles** : alimenter `public.rag_embeddings` sous un modèle distinct (ex. `gemini-embedding-001` avec respect `100/min` & `1 000/jour`, ou un modèle `768d` ouvert via API d’inférence) **sans écraser** les vecteurs existants (`ollama:nomic-embed-text`, etc.).

Le frontend statique (Vercel), l’auth Supabase et le stockage R2 restent inchangés.

---

## 2. Contrainte clé : Render Free (mise en veille après 15 min)

Un web service Render Free s’endort après **15 minutes d’inactivité** et perd son disque local à chaque redémarrage/réveil.

Règles d’architecture obligatoires :

1. **Aucune donnée persistante sur le disque du worker** : tout état (jobs, progression, curseurs, quotas) vit dans **Supabase** (`rag_chunks`, `rag_embeddings`, et éventuellement une table `rag_jobs`).
2. **Jobs idempotents et reprenables** :
   - Ne jamais supposer qu’un job long termine avant la mise en veille.
   - Découper le travail par fichier (`rel_path`) et par lots de chunks (`list_rag_chunks_missing_embedding`), en écrivant chaque lot immédiatement dans Postgres.
   - En cas de coupure, relancer le job reprend exactement là où il s’est arrêté.
3. **Réveil asynchrone côté frontend** :
   - Premier appel `GET /health` avec tolérance au cold start (30–60 s).
   - Lancer la réindexation en mode asynchrone (`202 Accepted` + `job_id`), puis suivre la progression par polling léger (`GET /jobs/{job_id}`).
4. **Conscience des quotas** :
   - Pour Gemini (`gemini-embedding-001`, `768d`) : conserver les plafonds **100 embeddings/min** et **1 000 embeddings/jour**, et stopper proprement le job en sauvegardant le reste à traiter (`remaining`).

---

## 3. Schéma de données Supabase déjà prêt (`0010_ev30_rag_embeddings_table.sql`)

| Objet SQL | Rôle |
|---|---|
| `public.rag_chunks` | Texte et métadonnées (1 ligne par extrait, `content_tsv` calculé par trigger, `unique (user_id, semester_id, rel_path, chunk_index)`). |
| `public.rag_embeddings` | Vecteurs séparés par modèle (`unique (chunk_id, model)`, `halfvec(768)` + HNSW, `on delete cascade`). |
| `public.list_rag_chunks_missing_embedding(p_semester_id, p_model, p_after_id, p_limit)` | Retourne uniquement les chunks qui n’ont pas encore de vecteur pour `p_model`. |
| `public.match_rag_chunks(..., p_embedding_model)` | Recherche hybride RRF (plein texte `tsvector` + cosinus `halfvec(768)` filtré strictement sur `p_embedding_model`). |
| `public.get_rag_status(p_semester_id)` | Retourne `docCount`, `chunkCount`, `embeddedByModel`, `geminiEmbeddedCount`, `otherEmbeddedCount`, `separateEmbeddings: true`. |
| `public.purge_rag_chunks_for_semester(p_semester_id)` | Purge les chunks (et en cascade leurs embeddings) d’un semestre archivé sans toucher à R2. |

### Conventions de chemins (`rel_path`)

- **Fichiers uploadés (R2)** : `courses/<slug>/<courseId>/<filename>` (`doc_kind` inféré : `cours`, `td`, `correction`, `complement`).
- **Notes cloud (`app_records` → `progress.cloudNotes`)** : `notes/<slug>/<courseId>/<noteName>` (`doc_kind: "note"`).
- **Résumés cloud (`app_records` → `progress.resume.text`)** : `resumes/<slug>/<courseId>/resume.md` (`doc_kind: "resume"`).

### Nettoyage de stockage effectué (`0011_ev30_drop_legacy_rag_columns.sql`)

Les anciennes colonnes dupliquées `rag_chunks.embedding` / `rag_chunks.embedding_model` et l’index `idx_rag_chunks_embedding_hnsw` ont été supprimés et suivis d’un `VACUUM FULL public.rag_chunks;` après vérification (`0` vecteur manquant dans `public.rag_embeddings`).

- `public.rag_chunks` : **`54 MB` → `24 MB`** (`-30 MB`, dont `6,3 MB` d’index).
- `public.rag_embeddings` : **`34 MB`** (`8 459` vecteurs `halfvec(768)` + index HNSW).
- Base totale `educmaths-cloud` : **`71 MB`** / 500 Mo.

---

## 4. Contrat d’API recommandé pour le service backend

Réutilisation directe de la logique Python existante : `outils/rag_index.py` (`extract_pdf_chunks`, `extract_markdown_chunks`, découpage + normalisation) et `outils/migrer_rag_vers_cloud.py` (`upsert_batch`, `upsert_embeddings_batch`).

| Route | Méthode | Rôle |
|---|---|---|
| `/health` | `GET` | Ping de réveil Render (`{ ok: true, pymupdf: true, version: "..." }`). |
| `/rag/reindex` | `POST` | Déclenche une réindexation du semestre (`{ semesterId, force, sources: ["files", "notes", "resumes"] }`). Lit R2 (`library_files`) et `app_records`, réécrit `rag_chunks` en préservant les `content_hash` inchangés. |
| `/rag/embed` | `POST` | Vectorise les chunks manquants pour un modèle donné (`{ semesterId, model, maxChunks }`) via `list_rag_chunks_missing_embedding` → upsert `rag_embeddings`. Respecte les limites RPM/RPD. |
| `/rag/jobs/{id}` | `GET` | État du job (`queued`, `running`, `done`, `stopped_by_quota`, `error`), compteurs (`indexed`, `skipped`, `failed`, `computed`, `remaining`). |

### Authentification & sécurité

- **Vérifier le JWT Supabase** (`Authorization: Bearer <access_token>`) à chaque appel via `api/_auth.js` ou l’API Auth Supabase (`/auth/v1/user`), et contrôler que l’email est actif dans `public.allowed_users`.
- Ne **jamais** accepter un `user_id` arbitraire envoyé dans le body sans validation du JWT.
- **CORS** restreint au domaine Vercel de production (et éventuellement aux previews autorisées).
- **Secrets côté Render uniquement** : `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, et optionnellement `GEMINI_API_KEY` (sinon la clé est fournie par requête en header `X-Gemini-Api-Key`).

---

## 5. Variables de configuration frontend envisagées

Aucune URL backend n’est requise aujourd’hui. Pour brancher le service plus tard de façon optionnelle et réversible :

- Variable d’environnement Vercel : `RAG_BACKEND_URL=https://<service>.onrender.com` (exposée par `api/public-config.js`).
- Comportement frontend :
  - Si `RAG_BACKEND_URL` est **définie** : `EM_RAG.reindex()` peut déléguer la réindexation complète et/ou la vectorisation au backend Render (après `GET /health` de réveil), avec repli navigateur en cas d’indisponibilité.
  - Si `RAG_BACKEND_URL` est **absente / vide** : fonctionnement 100 % navigateur (état actuel).

---

## 6. Vérifier, désactiver ou réactiver (procédure réversible)

### Vérifier l’état actuel Supabase & migrations

```powershell
# Vérifier les migrations appliquées / le projet actif
supabase projects list

# Lancer une simulation de migration locale -> cloud (lecture seule)
python outils/migrer_rag_vers_cloud.py --source-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main

# Vérifier les tests cloud + RAG
node tests/cloud-adapter.test.js
node tests/critical.test.js
```

### Désactiver temporairement la recherche hybride Gemini ou un futur backend

- **Sans redéployer** : retirer la clé API Gemini dans **Réglages** → la plateforme repasse automatiquement en recherche lexicale `bm25` et l’indexation plein texte continue normalement.
- **Si un backend Render est branché plus tard** : vider `RAG_BACKEND_URL` dans **Vercel → Project Settings → Environment Variables** puis redéployer (ou suspendre le service dans le tableau de bord Render) → retour instantané au mode 100 % navigateur.

### Réactiver

- Remettre la clé API Gemini dans **Réglages** (et/ou remettre `RAG_BACKEND_URL` dans Vercel puis redéployer et relancer le service Render).
- Pour pousser des vecteurs calculés localement (ex. `ollama:nomic-embed-text`) dans la table séparée `rag_embeddings` sans écraser Gemini :

```powershell
python outils/migrer_rag_vers_cloud.py --source-dir C:\Users\tidia\Desktop\2A\educmathsplateforme-main --apply
```
