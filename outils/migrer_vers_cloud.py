#!/usr/bin/env python3
"""
EducMaths — EV-11 : Migration sélective d'un profil local (main) vers
Supabase (Postgres) + Cloudflare R2 (stockage objet S3).

Par défaut, le script tourne en mode simulation (--dry-run) : il ne modifie ni
ne supprime jamais le dossier local source (ex. educmathsplateforme-main).

Filtre strict par défaut pour les fichiers de cours :
  - Inclus  : .pdf, .md, .png, .jpg, .jpeg, .webp, .svg
  - Exclus  : .pptx, .csv, .xlsx, .pbix, .zip, .sqlite, .fsm, .odb, .docx, etc.

Variables d'environnement requises uniquement avec --apply :
  - SUPABASE_URL
  - SUPABASE_SERVICE_ROLE_KEY
  - CLOUD_OWNER_USER_ID (UUID de ton compte dans Supabase Auth -> Users)
  - R2_ACCOUNT_ID
  - R2_ACCESS_KEY_ID
  - R2_SECRET_ACCESS_KEY
  - R2_BUCKET_NAME
"""
import argparse
import datetime
import hashlib
import json
import mimetypes
import os
import re
import sqlite3
import sys
import unicodedata
import urllib.error
import urllib.request

FORBIDDEN_NOTE_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')

ALLOWED_EXTENSIONS = {".pdf", ".md", ".png", ".jpg", ".jpeg", ".webp", ".svg"}
DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024  # 50 Mo
APP_STORES = (
    "subjects",
    "progress",
    "tds",
    "tests",
    "attempts",
    "chat",
    "settings",
    "schedule",
    "viewer_transfer",
    "flashcards",
)
STORE_KEY_PATHS = {
    "subjects": "slug",
    "progress": "key",
    "tds": "id",
    "tests": "id",
    "attempts": "id",
    "chat": "id",
    "settings": "key",
    "schedule": "id",
    "viewer_transfer": "id",
    "flashcards": "id",
}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def scan_library_files(library_dir, max_file_bytes=DEFAULT_MAX_FILE_BYTES):
    """Sépare les fichiers à inclure (PDF, MD, images) des fichiers exclus.
    Les dossiers `donnees-facultatives/` restent strictement locaux (jamais envoyés en cloud)."""
    included = []
    excluded = []
    if not os.path.isdir(library_dir):
        raise FileNotFoundError(f"Dossier introuvable : {library_dir}")

    def _is_local_only_dir(name):
        norm = re.sub(r"[\s_-]+", "-", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii").lower()).strip("-")
        return norm in {"donnees-facultatives", "donnee-facultative", "optional-data", "data-tp", "rapport", "rapports", "projets", "projet"}

    for root, dirs, files in os.walk(library_dir):
        dirs[:] = [d for d in sorted(dirs) if not d.startswith(".") and not _is_local_only_dir(d)]
        for name in sorted(files):
            full_path = os.path.join(root, name)
            rel_path = os.path.relpath(full_path, library_dir).replace("\\", "/")
            ext = os.path.splitext(name)[1].lower()
            size = os.path.getsize(full_path)
            entry = {
                "full_path": full_path,
                "rel_path": rel_path,
                "ext": ext or "(no ext)",
                "size": size,
            }
            if ext not in ALLOWED_EXTENSIONS:
                entry["reason"] = f"extension exclue ({ext or 'sans extension'})"
                excluded.append(entry)
            elif size > max_file_bytes:
                entry["reason"] = f"taille > {max_file_bytes // (1024 * 1024)} Mo"
                excluded.append(entry)
            else:
                included.append(entry)
    return included, excluded


def load_sqlite_state(sqlite_path):
    """Lit les 10 stores depuis data/educmaths.sqlite (lecture seule)."""
    if not os.path.isfile(sqlite_path):
        return {store: [] for store in APP_STORES}
    uri = f"file:{os.path.abspath(sqlite_path)}?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    result = {store: [] for store in APP_STORES}
    try:
        cur = conn.cursor()
        tables = {
            row[0]
            for row in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        if "store_items" in tables:
            for store, payload in cur.execute("SELECT store, payload FROM store_items").fetchall():
                if store in result:
                    result[store].append(json.loads(payload))
        elif "records" in tables:
            for store, payload in cur.execute("SELECT store, payload FROM records").fetchall():
                if store in result:
                    result[store].append(json.loads(payload))
    finally:
        conn.close()
    return result


def supabase_upsert(supabase_url, service_key, table, on_conflict, rows, chunk_size=200):
    base = supabase_url.rstrip("/")
    url = f"{base}/rest/v1/{table}?on_conflict={on_conflict}"
    for i in range(0, len(rows), chunk_size):
        batch = rows[i:i + chunk_size]
        data = json.dumps(batch).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "apikey": service_key,
            "Prefer": "resolution=merge-duplicates,return=minimal",
        }
        if service_key.startswith("eyJ"):
            headers["Authorization"] = f"Bearer {service_key}"
        req = urllib.request.Request(
            url,
            data=data,
            method="POST",
            headers=headers,
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                if resp.status >= 300:
                    raise RuntimeError(f"Supabase {table} HTTP {resp.status}")
        except urllib.error.HTTPError as err:
            body = err.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Supabase {table} HTTP {err.code}: {body}") from err


def _norm_nfc(text):
    return unicodedata.normalize("NFC", str(text or "")).strip()


def _slugify_note_title(title):
    cleaned = FORBIDDEN_NOTE_CHARS.sub(" ", str(title or "")).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned.strip(" .") or "Note sans titre"


def _iso_mtime(path):
    return datetime.datetime.fromtimestamp(
        os.path.getmtime(path), tz=datetime.timezone.utc
    ).isoformat()


def _empty_progress(slug, course_id):
    return {
        "key": f"{slug}::{course_id}",
        "slug": slug,
        "courseId": course_id,
        "completed": False,
        "completedAt": None,
        "content": {"text": "", "updatedAt": None},
        "resume": {"text": "", "generatedAt": None},
        "cloudNotes": [],
    }


def _resolve_course_for_prefix(folder, prefix, subjects, folder_to_subjects):
    """Retourne (slug, course_id) pour un préfixe de note ou un nom de résumé."""
    norm_prefix = _norm_nfc(prefix)
    if not norm_prefix:
        return None
    candidate_slugs = list(folder_to_subjects.get(folder, []))
    for slug in sorted(subjects.keys()):
        if slug not in candidate_slugs:
            candidate_slugs.append(slug)

    for matcher in (
        lambda ct, cid: _norm_nfc(ct) == norm_prefix,
        lambda ct, cid: _norm_nfc(ct).lower() == norm_prefix.lower(),
        lambda ct, cid: _norm_nfc(cid) == norm_prefix,
    ):
        for slug in candidate_slugs:
            subj = subjects.get(slug) or {}
            # En cas de doublon de cours dans une même matière, le premier (ou l'id le plus court)
            # sert de cible canonique stable.
            matches = [
                c for c in (subj.get("courses") or [])
                if isinstance(c, dict) and c.get("id")
                and matcher(_slugify_note_title(c.get("title") or c.get("id")), c.get("id"))
            ]
            if matches:
                matches.sort(key=lambda c: len(str(c.get("id"))))
                return slug, str(matches[0]["id"])
    return None


def sync_notes_and_resumes_into_state(library_dir, state):
    """
    Rattache les fichiers <matière>/notes/*.md dans progress.cloudNotes et
    <matière>/resumes/*.md dans progress.resume (uniquement si absent), sans
    jamais écraser une note ou un résumé déjà présent.
    """
    stats = {
        "notes_added": 0,
        "notes_skipped_existing": 0,
        "notes_unmatched": [],
        "resumes_added": 0,
        "resumes_skipped_existing": 0,
        "resumes_unmatched": [],
    }
    if not os.path.isdir(library_dir):
        return stats

    subjects = {
        str(s["slug"]): s for s in (state.get("subjects") or [])
        if isinstance(s, dict) and s.get("slug")
    }
    folder_to_subjects = {}
    for slug, subj in subjects.items():
        folders = set()
        if subj.get("sourceFolder"):
            folders.add(_norm_nfc(subj["sourceFolder"]))
        for f in subj.get("sourceFolders") or []:
            if f:
                folders.add(_norm_nfc(f))
        for f in subj.get("libraryAliases") or []:
            if f:
                folders.add(_norm_nfc(f))
        for f in folders:
            folder_to_subjects.setdefault(f, []).append(slug)

    progress_list = state.setdefault("progress", [])
    progress_by_key = {
        str(p["key"]): p for p in progress_list
        if isinstance(p, dict) and p.get("key")
    }

    def get_or_create_progress(slug, course_id):
        key = f"{slug}::{course_id}"
        rec = progress_by_key.get(key)
        if rec is None:
            rec = _empty_progress(slug, course_id)
            progress_list.append(rec)
            progress_by_key[key] = rec
        return rec

    for folder_name in sorted(os.listdir(library_dir)):
        folder_path = os.path.join(library_dir, folder_name)
        if not os.path.isdir(folder_path):
            continue
        norm_folder = _norm_nfc(folder_name)

        # 1. Notes de cours : <matière>/notes/<Cours> — <Titre>.md
        notes_dir = os.path.join(folder_path, "notes")
        if os.path.isdir(notes_dir):
            for fname in sorted(os.listdir(notes_dir)):
                if not fname.lower().endswith(".md"):
                    continue
                fpath = os.path.join(notes_dir, fname)
                if not os.path.isfile(fpath):
                    continue
                if " — " not in fname:
                    stats["notes_unmatched"].append(f"{folder_name}/notes/{fname}")
                    continue
                course_prefix, rest = fname.split(" — ", 1)
                note_title = rest[:-3].strip() or "Note sans titre"
                resolved = _resolve_course_for_prefix(norm_folder, course_prefix, subjects, folder_to_subjects)
                if not resolved:
                    stats["notes_unmatched"].append(f"{folder_name}/notes/{fname}")
                    continue
                slug, course_id = resolved
                rec = get_or_create_progress(slug, course_id)
                cloud_notes = rec.get("cloudNotes")
                if not isinstance(cloud_notes, list):
                    cloud_notes = []
                    rec["cloudNotes"] = cloud_notes
                norm_name = _norm_nfc(fname)
                norm_title = _norm_nfc(note_title).lower()
                if any(
                    _norm_nfc(n.get("name")) == norm_name
                    or _norm_nfc(n.get("title")).lower() == norm_title
                    for n in cloud_notes if isinstance(n, dict)
                ):
                    stats["notes_skipped_existing"] += 1
                    continue
                with open(fpath, "r", encoding="utf-8", errors="replace") as f:
                    text = f.read()
                cloud_notes.append({
                    "name": fname,
                    "title": note_title,
                    "text": text,
                    "updatedAt": _iso_mtime(fpath),
                })
                stats["notes_added"] += 1

        # 2. Résumés : <matière>/resumes/<Cours>.md (complète uniquement si vide)
        resumes_dir = os.path.join(folder_path, "resumes")
        if os.path.isdir(resumes_dir):
            for fname in sorted(os.listdir(resumes_dir)):
                if not fname.lower().endswith(".md"):
                    continue
                fpath = os.path.join(resumes_dir, fname)
                if not os.path.isfile(fpath):
                    continue
                stem = fname[:-3]
                resolved = _resolve_course_for_prefix(norm_folder, stem, subjects, folder_to_subjects)
                if not resolved:
                    stats["resumes_unmatched"].append(f"{folder_name}/resumes/{fname}")
                    continue
                slug, course_id = resolved
                rec = get_or_create_progress(slug, course_id)
                resume_obj = rec.get("resume")
                if not isinstance(resume_obj, dict):
                    resume_obj = {"text": "", "generatedAt": None}
                    rec["resume"] = resume_obj
                if str(resume_obj.get("text") or "").strip():
                    stats["resumes_skipped_existing"] += 1
                    continue
                with open(fpath, "r", encoding="utf-8", errors="replace") as f:
                    text = f.read()
                if not text.strip():
                    stats["resumes_skipped_existing"] += 1
                    continue
                resume_obj["text"] = text
                resume_obj["generatedAt"] = _iso_mtime(fpath)
                stats["resumes_added"] += 1

    return stats


def print_summary(included, excluded, state, notes_stats=None):
    inc_bytes = sum(x["size"] for x in included)
    exc_bytes = sum(x["size"] for x in excluded)
    print("=== Résumé migration EducMaths Cloud (EV-11) ===")
    print(f"Fichiers INCLUS  : {len(included)} ({inc_bytes / (1024 * 1024):.2f} Mo)")
    by_ext = {}
    for item in included:
        by_ext.setdefault(item["ext"], [0, 0])
        by_ext[item["ext"]][0] += 1
        by_ext[item["ext"]][1] += item["size"]
    for ext, (cnt, sz) in sorted(by_ext.items(), key=lambda kv: -kv[1][1]):
        print(f"  + {ext:<8} {cnt:>4} fichiers  {sz / (1024 * 1024):>7.2f} Mo")

    print(f"Fichiers EXCLUS  : {len(excluded)} ({exc_bytes / (1024 * 1024):.2f} Mo)")
    exc_by_ext = {}
    for item in excluded:
        exc_by_ext.setdefault(item["ext"], [0, 0])
        exc_by_ext[item["ext"]][0] += 1
        exc_by_ext[item["ext"]][1] += item["size"]
    for ext, (cnt, sz) in sorted(exc_by_ext.items(), key=lambda kv: -kv[1][1]):
        print(f"  - {ext:<8} {cnt:>4} fichiers  {sz / (1024 * 1024):>7.2f} Mo")

    total_records = sum(len(v) for v in state.values())
    print(f"Enregistrements SQLite à migrer : {total_records}")
    for store in APP_STORES:
        cnt = len(state.get(store, []))
        if cnt:
            print(f"  * {store:<16} {cnt:>4}")

    if notes_stats:
        print(
            f"Notes cloud   : +{notes_stats['notes_added']} ajoutée(s), "
            f"{notes_stats['notes_skipped_existing']} déjà présente(s), "
            f"{len(notes_stats['notes_unmatched'])} non associée(s)"
        )
        print(
            f"Résumés cloud : +{notes_stats['resumes_added']} complété(s), "
            f"{notes_stats['resumes_skipped_existing']} déjà présent(s), "
            f"{len(notes_stats['resumes_unmatched'])} non associé(s)"
        )


def run_apply(included, state, semester_id):
    required_env = [
        "SUPABASE_URL",
        "SUPABASE_SERVICE_ROLE_KEY",
        "CLOUD_OWNER_USER_ID",
        "R2_ACCOUNT_ID",
        "R2_ACCESS_KEY_ID",
        "R2_SECRET_ACCESS_KEY",
        "R2_BUCKET_NAME",
    ]
    missing = [k for k in required_env if not os.environ.get(k)]
    if missing:
        raise RuntimeError(f"Variables d'environnement manquantes : {', '.join(missing)}")

    try:
        import boto3
    except ImportError as exc:
        raise RuntimeError(
            "Le paquet 'boto3' est requis pour l'upload R2 : uv add boto3 (ou pip install boto3)."
        ) from exc

    supabase_url = os.environ["SUPABASE_URL"]
    service_key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    user_id = os.environ["CLOUD_OWNER_USER_ID"]
    bucket = os.environ["R2_BUCKET_NAME"]
    endpoint = f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com"

    s3 = boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )

    # 1. Migration état applicatif -> public.app_records
    app_rows = []
    for store in APP_STORES:
        key_field = STORE_KEY_PATHS[store]
        for rec in state.get(store, []):
            if not isinstance(rec, dict):
                continue
            rkey = rec.get(key_field)
            if rkey is None or rkey == "":
                continue
            app_rows.append({
                "user_id": user_id,
                "store": store,
                "record_key": str(rkey),
                "payload": rec,
            })
    if app_rows:
        print(f"Upsert de {len(app_rows)} enregistrements dans Supabase app_records…")
        supabase_upsert(supabase_url, service_key, "app_records", "user_id,store,record_key", app_rows)

    # 2. Upload fichiers -> Cloudflare R2 + index public.library_files
    file_rows = []
    for idx, entry in enumerate(included, start=1):
        r2_key = f"users/{user_id}/{semester_id}/{entry['rel_path']}"
        mime = mimetypes.guess_type(entry["full_path"])[0] or "application/octet-stream"
        digest = sha256_file(entry["full_path"])
        print(f"[{idx}/{len(included)}] Upload R2 : {entry['rel_path']} ({entry['size'] / 1024:.1f} Ko)")
        s3.upload_file(
            entry["full_path"],
            bucket,
            r2_key,
            ExtraArgs={"ContentType": mime},
        )
        file_rows.append({
            "user_id": user_id,
            "semester_id": semester_id,
            "rel_path": entry["rel_path"],
            "r2_key": r2_key,
            "mime_type": mime,
            "size_bytes": entry["size"],
            "sha256": digest,
            "category": "library",
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        })

    if file_rows:
        print(f"Indexation de {len(file_rows)} fichiers dans Supabase library_files…")
        supabase_upsert(supabase_url, service_key, "library_files", "user_id,semester_id,rel_path", file_rows)

    print("Migration cloud terminée ✅")


def main():
    parser = argparse.ArgumentParser(description="Migre EducMaths local (main) vers Supabase + R2.")
    parser.add_argument(
        "--source-dir",
        default=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "educmathsplateforme-main")),
        help="Dossier du projet local source (par défaut : educmathsplateforme-main).",
    )
    parser.add_argument("--library-name", default="S7-2026-2027", help="Sous-dossier des cours à migrer.")
    parser.add_argument("--semester-id", default="s7-2026-2027", help="Identifiant du semestre dans Supabase.")
    parser.add_argument("--apply", action="store_true", help="Effectue réellement l'upload (sinon dry-run).")
    args = parser.parse_args()

    library_dir = os.path.join(args.source_dir, args.library_name)
    sqlite_path = os.path.join(args.source_dir, "data", "educmaths.sqlite")

    included, excluded = scan_library_files(library_dir)
    state = load_sqlite_state(sqlite_path)
    notes_stats = sync_notes_and_resumes_into_state(library_dir, state)
    print_summary(included, excluded, state, notes_stats=notes_stats)
    if notes_stats["notes_unmatched"]:
        print("Notes non associées :")
        for p in notes_stats["notes_unmatched"]:
            print(f"  ! {p}")
    if notes_stats["resumes_unmatched"]:
        print("Résumés non associés :")
        for p in notes_stats["resumes_unmatched"]:
            print(f"  ! {p}")

    if not args.apply:
        print("\nMode simulation (--dry-run) : aucune donnée envoyée. Ajoute --apply pour migrer.")
        return 0

    run_apply(included, state, args.semester_id)
    return 0


if __name__ == "__main__":
    sys.exit(main())
