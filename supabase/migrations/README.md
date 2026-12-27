# Migrations Supabase (`educmaths-cloud`)

Seules les migrations réellement nécessaires et appliquées sont conservées ici (les numéros historiques sont gardés pour la traçabilité avec le code et les tests).

| Fichier | Rôle | Statut sur `educmaths-cloud` |
|---|---|---|
| `0001_ev11_cloud_schema.sql` | Schéma initial (`allowed_users`, `app_records`, `library_files`, RLS) | Appliquée (`20261223162202`) |
| `0002_ev11_user_quotas_and_uploads.sql` | Quotas 500 Mo / utilisateur et RPC `get_my_storage_usage` | Appliquée (`20261223162544`) |
| `0003_ev11_self_signup_trigger.sql` | Provisioning auto `allowed_users` à l’inscription | Appliquée (`20261223163906`) |
| `0004_ev11_restrict_signup_to_allowlist.sql` | Restriction des inscriptions à la liste blanche | Appliquée (`20261223164848`) |
| `0005_ev11_rag_pgvector.sql` | Base RAG (`vector`, `unaccent`, table `rag_chunks`, trigger TSV, RLS) | Appliquée manuellement (requise pour un bootstrap neuf) |
| `0007_ev11_rag_rel_paths.sql` | Filtrage `p_rel_paths` dans `match_rag_chunks` | Appliquée (`20261224153815`) |
| `0008_ev28_halfvec_and_archive.sql` | Migration `halfvec(768)` + RPC `purge_rag_chunks_for_semester` | Appliquée (`20261227153821`) |
| `0010_ev30_rag_embeddings_table.sql` | Table séparée `rag_embeddings`, `list_rag_chunks_missing_embedding`, `match_rag_chunks` & `get_rag_status` par modèle | Appliquée (`20261227153851`) |
| `0011_ev30_drop_legacy_rag_columns.sql` | Suppression des anciennes colonnes dupliquées `rag_chunks.embedding` / `embedding_model` | Appliquée (`20261227154430`) |

> Les migrations intermédiaires remplacées (`0006`, `0009`) ont été supprimées pour éviter toute confusion ou écrasement accidentel de `0010` / `0011`.
