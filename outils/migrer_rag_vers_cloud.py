#!/usr/bin/env python3
"""
EducMaths — EV-11 / EV-13 : Migration du RAG local (data/rag_index.sqlite)
vers Supabase pgvector (public.rag_chunks).

Mode simulation par défaut (--dry-run) : lit uniquement en lecture seule.

Variables d'environnement requises avec --apply :
  - SUPABASE_URL
  - SUPABASE_SERVICE_ROLE_KEY (clé sb_secret_... ou service_role JWT)
  - CLOUD_OWNER_USER_ID (UUID Supabase Auth)
"""
import argparse
import json
import os
import sqlite3
import struct
import sys
import urllib.error
import urllib.request


def unpack_vector_blob(blob, dim):
    if not blob:
        return None
    expected_bytes = int(dim) * 4
    if len(blob) != expected_bytes:
        return None
    vals = struct.unpack(f"<{dim}f", blob)
    return [round(v, 6) for v in vals]


def load_rag_chunks(sqlite_path, default_semester_id="s7-2026-2027"):
    if not os.path.isfile(sqlite_path):
        raise FileNotFoundError(f"Index RAG introuvable : {sqlite_path}")
    conn = sqlite3.connect(f"file:{os.path.abspath(sqlite_path)}?mode=ro", uri=True)
    try:
        rows = conn.execute(
            """
            SELECT
                d.semester_id,
                d.rel_path,
                d.subject_slug,
                d.subject_name,
                d.doc_kind,
                d.title,
                c.chunk_index,
                c.page,
                c.heading,
                c.content,
                c.content_hash,
                e.model,
                e.dim,
                e.vector
            FROM chunks c
            JOIN documents d ON d.id = c.doc_id
            LEFT JOIN embeddings e ON e.chunk_id = c.id
            ORDER BY d.rel_path, c.chunk_index
            """
        ).fetchall()
    finally:
        conn.close()

    items = []
    embedded_count = 0
    for row in rows:
        (
            sem_id,
            rel_path,
            subject_slug,
            subject_name,
            doc_kind,
            title,
            chunk_index,
            page,
            heading,
            content,
            content_hash,
            model,
            dim,
            vec_blob,
        ) = row
        vec = unpack_vector_blob(vec_blob, dim) if (vec_blob and dim == 768) else None
        if vec is not None:
            embedded_count += 1
        items.append(
            {
                "semester_id": sem_id or default_semester_id,
                "rel_path": rel_path,
                "subject_slug": subject_slug or "",
                "subject_name": subject_name or "",
                "doc_kind": doc_kind or "cours",
                "title": title or "",
                "chunk_index": int(chunk_index or 0),
                "page": page,
                "heading": heading or "",
                "content": content or "",
                "content_hash": content_hash or "",
                "embedding_model": model if vec is not None else None,
                "embedding": vec,
            }
        )
    return items, embedded_count


def upsert_batch(supabase_url, service_key, rows, separate_embeddings=True):
    chunk_rows = []
    emb_by_key = {}
    for row in rows:
        vec = row.get("embedding")
        model = row.get("embedding_model")
        clean_row = dict(row)
        if separate_embeddings:
            clean_row.pop("embedding", None)
            clean_row.pop("embedding_model", None)
            if vec is not None and model:
                key = (clean_row.get("semester_id"), clean_row.get("rel_path"), int(clean_row.get("chunk_index") or 0))
                emb_by_key[key] = {
                    "user_id": clean_row.get("user_id"),
                    "semester_id": clean_row.get("semester_id"),
                    "content_hash": clean_row.get("content_hash") or "",
                    "model": str(model),
                    "dim": len(vec),
                    "embedding": vec,
                }
        chunk_rows.append(clean_row)

    prefer = "resolution=merge-duplicates,return=representation" if (separate_embeddings and emb_by_key) else "resolution=merge-duplicates,return=minimal"
    select_qs = "&select=id,semester_id,rel_path,chunk_index,content_hash" if (separate_embeddings and emb_by_key) else ""
    url = f"{supabase_url.rstrip('/')}/rest/v1/rag_chunks?on_conflict=user_id,semester_id,rel_path,chunk_index{select_qs}"
    headers = {
        "Content-Type": "application/json",
        "apikey": service_key,
        "Prefer": prefer,
    }
    if service_key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {service_key}"
    data = json.dumps(chunk_rows, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            if resp.status >= 300:
                raise RuntimeError(f"Supabase rag_chunks HTTP {resp.status}")
            raw_body = resp.read().decode("utf-8", errors="replace") if (separate_embeddings and emb_by_key) else ""
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Supabase rag_chunks HTTP {err.code}: {body}") from err

    if separate_embeddings and emb_by_key:
        inserted = json.loads(raw_body) if raw_body else []
        emb_rows = []
        for ins in inserted:
            key = (ins.get("semester_id"), ins.get("rel_path"), int(ins.get("chunk_index") or 0))
            emb = emb_by_key.get(key)
            if emb and ins.get("id"):
                emb_rows.append({
                    "chunk_id": ins["id"],
                    "user_id": emb["user_id"],
                    "semester_id": emb["semester_id"],
                    "content_hash": ins.get("content_hash") or emb["content_hash"],
                    "model": emb["model"],
                    "dim": emb["dim"],
                    "embedding": emb["embedding"],
                })
        if emb_rows:
            upsert_embeddings_batch(supabase_url, service_key, emb_rows)


def upsert_embeddings_batch(supabase_url, service_key, emb_rows):
    url = f"{supabase_url.rstrip('/')}/rest/v1/rag_embeddings?on_conflict=chunk_id,model"
    headers = {
        "Content-Type": "application/json",
        "apikey": service_key,
        "Prefer": "resolution=merge-duplicates,return=minimal",
    }
    if service_key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {service_key}"
    data = json.dumps(emb_rows, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            if resp.status >= 300:
                raise RuntimeError(f"Supabase rag_embeddings HTTP {resp.status}")
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(
            f"Supabase rag_embeddings HTTP {err.code}: {body} "
            "(Applique supabase/migrations/0010_ev30_rag_embeddings_table.sql ou passe --legacy-columns)"
        ) from err


def main():
    parser = argparse.ArgumentParser(description="Migre rag_index.sqlite vers Supabase pgvector.")
    parser.add_argument(
        "--source-dir",
        default=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "educmathsplateforme-main")),
        help="Dossier du projet local source (par défaut : educmathsplateforme-main).",
    )
    parser.add_argument("--semester-id", default="s7-2026-2027", help="Semestre par défaut si vide.")
    parser.add_argument("--batch-size", type=int, default=50, help="Nombre de chunks par requête.")
    parser.add_argument(
        "--legacy-columns",
        action="store_true",
        help="Écrit encore dans les anciennes colonnes rag_chunks.embedding (avant la migration 0010).",
    )
    parser.add_argument("--apply", action="store_true", help="Envoie réellement vers Supabase.")
    args = parser.parse_args()

    sqlite_path = os.path.join(args.source_dir, "data", "rag_index.sqlite")
    items, embedded_count = load_rag_chunks(sqlite_path, default_semester_id=args.semester_id)
    docs = len({x["rel_path"] for x in items})
    print("=== Résumé migration RAG Cloud (pgvector) ===")
    print(f"Source        : {sqlite_path}")
    print(f"Documents     : {docs}")
    print(f"Chunks        : {len(items)}")
    print(f"Embeddings    : {embedded_count} (768 dims)")

    if not args.apply:
        print("\nMode simulation (--dry-run) : aucune donnée envoyée. Ajoute --apply pour migrer.")
        return 0

    for env_key in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CLOUD_OWNER_USER_ID"):
        if not os.environ.get(env_key):
            raise RuntimeError(f"Variable d'environnement manquante : {env_key}")

    supabase_url = os.environ["SUPABASE_URL"]
    service_key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    user_id = os.environ["CLOUD_OWNER_USER_ID"]

    batch_size = max(1, min(args.batch_size, 200))
    total = len(items)
    for start in range(0, total, batch_size):
        chunk = []
        for item in items[start:start + batch_size]:
            row = dict(item)
            row["user_id"] = user_id
            chunk.append(row)
        upsert_batch(supabase_url, service_key, chunk, separate_embeddings=not args.legacy_columns)
        print(f"  Envoyé {min(start + batch_size, total)} / {total} chunks…")

    print("Migration RAG cloud terminée ✅")
    return 0


if __name__ == "__main__":
    sys.exit(main())
