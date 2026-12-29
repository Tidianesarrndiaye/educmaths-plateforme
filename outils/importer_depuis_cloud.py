#!/usr/bin/env python3
"""
EducMaths — Import Cloud -> Local (Supabase + ZIP d'archive ou Cloudflare R2).

Sens inverse de outils/migrer_vers_cloud.py : permet de travailler exclusivement
sur le cloud, puis de rapatrier périodiquement (ou en fin de semestre) toutes les
données, résumés, notes, historiques de discussion, fichiers de cours et leurs
associations matière/cours dans un dossier local EducMaths.

Sources prises en charge :
  1. Supabase (app_records + library_files) + archive .zip locale (--zip)
     -> Recommandé si tu exportes le .zip depuis l'appli (Réglages -> Semestres
        -> « 📦 .zip ») ou depuis Cloudflare R2. Aucune clé R2 nécessaire.
  2. Supabase (app_records + library_files) + Cloudflare R2 direct
     -> Nécessite boto3 et les variables R2_* (dans l'environnement ou .env.cloud.local).
  3. Archive .zip EducMaths seule (--zip sans clés Supabase)
     -> Fonctionne 100 % hors-ligne à partir d'archive-manifest.json.
  4. Supabase seul (sans --zip ni R2)
     -> Importe toute la base SQLite, les résumés, les notes cloudNotes (.md) et
        l'historique des chats, et affiche les fichiers R2 restants à télécharger.

Sécurité :
  - Mode simulation par défaut (--dry-run) : aucune écriture locale tant que
    --apply n'est pas passé.
  - Sauvegarde automatique horodatée de data/educmaths.sqlite dans data/backups/
    avant toute écriture avec --apply.
  - Protection anti Zip Slip sur tous les chemins extraits d'une archive .zip.
  - Aucune clé secrète n'est jamais affichée dans les journaux.

Variables lues depuis l'environnement ou .env.cloud.local (ignoré par Git) :
  - SUPABASE_URL
  - SUPABASE_SERVICE_ROLE_KEY   (recommandé pour lire app_records/library_files)
  - CLOUD_OWNER_USER_ID         (optionnel si 1 seul compte dans Supabase)
  - R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME
    (optionnels : uniquement pour le téléchargement direct depuis R2)
"""
import argparse
import datetime
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import importer_cours  # noqa: E402
import state_store  # noqa: E402
import workspace_config  # noqa: E402

APP_STORES = tuple(state_store.STORE_KEY_PATHS.keys())
STORE_KEY_PATHS = dict(state_store.STORE_KEY_PATHS)
ARCHIVE_FORMAT = "educmaths-semester-archive"
DEFAULT_ENV_FILE = ".env.cloud.local"
DEFAULT_SEMESTER_ID = "s7-2026-2027"
ITEM_COURSE_ID_RE = re.compile(r"^__item_(td|exam|complement)_(.+)_(primary|correction)__$")
CLOUD_COURSE_REL_RE = re.compile(r"^courses/([^/]+)/([^/]+)/(.+)$")


def _utc_now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _safe_filename(name, fallback="fichier"):
    cleaned = re.sub(r'[\\/:*?"<>|\x00]', " ", str(name or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")[:110]
    if not cleaned or cleaned in (".", ".."):
        return fallback
    return cleaned


def _safe_folder_name(name, fallback="general"):
    cleaned = re.sub(r'[\\/:*?"<>|\x00]', " ", str(name or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")[:80]
    if not cleaned or cleaned in (".", ".."):
        return fallback
    return cleaned


def _safe_rel_path(rel_path):
    """Normalise un chemin relatif et rejette toute tentative de traversée (..)."""
    raw = str(rel_path or "").replace("\\", "/").lstrip("/")
    if not raw or "\x00" in raw:
        raise ValueError(f"Chemin relatif invalide : {rel_path!r}")
    # Rejette les lecteurs Windows (C:/...)
    if re.match(r"^[a-zA-Z]:", raw):
        raise ValueError(f"Chemin absolu interdit : {rel_path!r}")
    parts = [p for p in raw.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        raise ValueError(f"Traversée de répertoire interdite : {rel_path!r}")
    return "/".join(parts)


def _safe_join(root_dir, rel_path):
    clean_rel = _safe_rel_path(rel_path)
    root_abs = os.path.abspath(root_dir)
    dest_abs = os.path.abspath(os.path.join(root_abs, *clean_rel.split("/")))
    if os.path.commonpath([root_abs, dest_abs]) != root_abs:
        raise ValueError(f"Destination hors du dossier cible : {rel_path!r}")
    return dest_abs


def _unique_path(base_path):
    if not os.path.exists(base_path):
        return base_path
    stem, ext = os.path.splitext(base_path)
    idx = 2
    while os.path.exists(f"{stem} ({idx}){ext}"):
        idx += 1
    return f"{stem} ({idx}){ext}"


def load_env_file(env_path):
    """Charge un fichier .env simple (KEY=VALUE) sans écraser l'environnement existant."""
    loaded = {}
    if not env_path or not os.path.isfile(env_path):
        return loaded
    with open(env_path, "r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].strip()
            if "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            if key:
                loaded[key] = val
    return loaded


def get_config_value(key, env_values):
    return os.environ.get(key) or env_values.get(key) or ""


def _supabase_headers(service_key, extra=None):
    headers = {
        "apikey": service_key,
        "Accept": "application/json",
    }
    if service_key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {service_key}"
    if extra:
        headers.update(extra)
    return headers


def supabase_get_all(supabase_url, service_key, table, params, page_size=1000):
    """Lit toutes les lignes d'une table Supabase via pagination PostgREST Range."""
    base = supabase_url.rstrip("/")
    query = urllib.parse.urlencode(params)
    all_rows = []
    offset = 0
    while True:
        headers = _supabase_headers(
            service_key,
            {"Range-Unit": "items", "Range": f"{offset}-{offset + page_size - 1}"},
        )
        url = f"{base}/rest/v1/{table}?{query}"
        req = urllib.request.Request(url, method="GET", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                chunk = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            body = err.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Supabase GET {table} HTTP {err.code}: {body}") from err
        if not isinstance(chunk, list) or not chunk:
            break
        all_rows.extend(chunk)
        if len(chunk) < page_size:
            break
        offset += len(chunk)
    return all_rows


def detect_single_owner_id(supabase_url, service_key):
    """Détecte automatiquement l'UUID si un seul utilisateur existe dans app_records ou Auth."""
    try:
        rows = supabase_get_all(
            supabase_url,
            service_key,
            "app_records",
            {"select": "user_id", "limit": "50"},
            page_size=50,
        )
        uids = sorted({r.get("user_id") for r in rows if r.get("user_id")})
        if len(uids) == 1:
            return uids[0]
        if len(uids) > 1:
            raise RuntimeError(
                f"Plusieurs utilisateurs trouvés ({len(uids)}). Spécifie CLOUD_OWNER_USER_ID ou --user-id."
            )
    except RuntimeError:
        pass

    # Repli via Admin Auth API
    base = supabase_url.rstrip("/")
    url = f"{base}/auth/v1/admin/users?page=1&per_page=10"
    req = urllib.request.Request(url, method="GET", headers=_supabase_headers(service_key))
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        users = data.get("users") if isinstance(data, dict) else []
        uids = sorted({u.get("id") for u in (users or []) if isinstance(u, dict) and u.get("id")})
        if len(uids) == 1:
            return uids[0]
        if len(uids) > 1:
            raise RuntimeError(
                f"Plusieurs comptes Auth trouvés ({len(uids)}). Spécifie CLOUD_OWNER_USER_ID ou --user-id."
            )
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Impossible de détecter le propriétaire Supabase (HTTP {err.code}): {body}") from err
    raise RuntimeError("Aucun utilisateur trouvé dans Supabase. Spécifie CLOUD_OWNER_USER_ID ou --user-id.")


def fetch_cloud_data(supabase_url, service_key, user_id=None, semester_id=None):
    """Récupère app_records et library_files depuis Supabase."""
    owner_id = user_id or detect_single_owner_id(supabase_url, service_key)
    app_rows = supabase_get_all(
        supabase_url,
        service_key,
        "app_records",
        {
            "select": "store,record_key,payload,updated_at",
            "user_id": f"eq.{owner_id}",
            "order": "store.asc,record_key.asc",
        },
    )
    lib_params = {
        "select": "id,semester_id,subject_slug,course_id,rel_path,r2_key,mime_type,size_bytes,sha256,category,updated_at",
        "user_id": f"eq.{owner_id}",
        "order": "semester_id.asc,rel_path.asc",
    }
    if semester_id:
        lib_params["semester_id"] = f"eq.{semester_id}"
    lib_rows = supabase_get_all(supabase_url, service_key, "library_files", lib_params)

    stores = {store: [] for store in APP_STORES}
    record_timestamps = {}
    for row in app_rows:
        store = row.get("store")
        payload = row.get("payload")
        rkey = row.get("record_key")
        if store in stores and isinstance(payload, dict):
            stores[store].append(payload)
            if rkey is not None:
                record_timestamps[(store, str(rkey))] = row.get("updated_at") or ""

    return {
        "user_id": owner_id,
        "stores": stores,
        "record_timestamps": record_timestamps,
        "library_files": lib_rows,
        "source": "supabase",
    }


def load_archive_zip(zip_path):
    """Inspecte une archive .zip locale et retourne (manifest_or_none, entry_names)."""
    if not os.path.isfile(zip_path):
        raise FileNotFoundError(f"Archive ZIP introuvable : {zip_path}")
    manifest = None
    entries = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            norm = info.filename.replace("\\", "/")
            entries.append(norm)
            if norm == "archive-manifest.json" or norm.endswith("/archive-manifest.json"):
                if manifest is None:
                    data = json.loads(zf.read(info.filename).decode("utf-8"))
                    if isinstance(data, dict) and data.get("_format") == ARCHIVE_FORMAT:
                        manifest = data
    return manifest, entries


def build_cloud_data_from_manifest(manifest, semester_id=None):
    """Construit la structure de données à partir du manifeste d'une archive .zip EducMaths."""
    raw_stores = manifest.get("stores") if isinstance(manifest.get("stores"), dict) else {}
    stores = {store: [] for store in APP_STORES}
    for store in APP_STORES:
        items = raw_stores.get(store)
        if isinstance(items, list):
            stores[store] = [dict(x) for x in items if isinstance(x, dict)]

    sem = manifest.get("semester") if isinstance(manifest.get("semester"), dict) else {}
    eff_sem_id = semester_id or sem.get("id") or DEFAULT_SEMESTER_ID

    lib_rows = []
    for fmeta in (manifest.get("files") or []):
        if not isinstance(fmeta, dict):
            continue
        lib_rows.append({
            "semester_id": eff_sem_id,
            "subject_slug": fmeta.get("subjectSlug") or "",
            "course_id": fmeta.get("courseId") or "",
            "rel_path": fmeta.get("oldRelPath") or fmeta.get("fileName") or "",
            "r2_key": fmeta.get("oldR2Key") or "",
            "mime_type": fmeta.get("mimeType") or "",
            "size_bytes": fmeta.get("sizeBytes") or 0,
            "category": fmeta.get("category") or "library",
            "_archive_path": fmeta.get("archivePath") or "",
        })

    return {
        "user_id": None,
        "stores": stores,
        "record_timestamps": {},
        "library_files": lib_rows,
        "semester": sem,
        "source": "zip-manifest",
    }


def _extract_record_key(store, record):
    field = STORE_KEY_PATHS.get(store)
    if not field or not isinstance(record, dict):
        return None
    val = record.get(field)
    if val is None or str(val) == "":
        return None
    return str(val)


def _settings_map(settings_rows):
    out = {}
    for row in settings_rows or []:
        if isinstance(row, dict) and row.get("key") is not None:
            out[str(row["key"])] = row.get("value")
    return out


def _get_semester_library_dir(cloud_stores, semester_id=None, override_dir=None):
    if override_dir:
        return override_dir
    smap = _settings_map(cloud_stores.get("settings") or [])
    raw_sems = smap.get("workspaceSemesters")
    sems = raw_sems if isinstance(raw_sems, list) else []
    target_id = semester_id or smap.get("activeSemesterId") or DEFAULT_SEMESTER_ID
    for sem in sems:
        if isinstance(sem, dict) and sem.get("id") == target_id and sem.get("libraryDir"):
            if workspace_config.is_safe_library_dir(sem["libraryDir"]):
                return sem["libraryDir"]
    if target_id == DEFAULT_SEMESTER_ID:
        return workspace_config.DEFAULT_LIBRARY_DIR
    return _safe_folder_name(target_id.upper(), workspace_config.DEFAULT_LIBRARY_DIR)


def _resolve_subject_folders(cloud_stores, target_dir, library_dir):
    """Retourne un dict slug -> nom de dossier sous target_dir/<library_dir>/."""
    subjects = cloud_stores.get("subjects") or []
    lib_root = os.path.join(target_dir, library_dir)
    existing_dirs = []
    if os.path.isdir(lib_root):
        existing_dirs = sorted(
            d for d in os.listdir(lib_root)
            if os.path.isdir(os.path.join(lib_root, d))
        )

    mapping = {}
    for subj in subjects:
        if not isinstance(subj, dict) or not subj.get("slug"):
            continue
        slug = str(subj["slug"])
        chosen = None
        for folder in importer_cours.subject_source_folders(subj, library_dir=library_dir):
            if folder in existing_dirs:
                chosen = folder
                break
        if not chosen and existing_dirs:
            for folder in existing_dirs:
                meta = importer_cours.resolve_folder_meta(folder, [subj], use_legacy_ecc=True)
                if meta.get("slug") == slug:
                    chosen = folder
                    break
        if not chosen:
            candidates = importer_cours.subject_source_folders(subj, library_dir=library_dir)
            chosen = candidates[0] if candidates else _safe_folder_name(
                subj.get("shortName") or subj.get("name") or slug, slug
            )
        mapping[slug] = _safe_folder_name(chosen, slug)
    return mapping


def filter_stores_by_semester(stores, semester_id=None, skip_settings=False):
    """Filtre optionnellement les stores liés aux matières sur un seul semestre."""
    if not semester_id and not skip_settings:
        return {k: [dict(x) for x in (stores.get(k) or [])] for k in APP_STORES}

    result = {k: [] for k in APP_STORES}
    allowed_slugs = set()
    for subj in stores.get("subjects") or []:
        if not isinstance(subj, dict):
            continue
        subj_sem = subj.get("semesterId") or DEFAULT_SEMESTER_ID
        if not semester_id or subj_sem == semester_id:
            result["subjects"].append(json.loads(json.dumps(subj)))
            if subj.get("slug"):
                allowed_slugs.add(str(subj["slug"]))

    for store in ("progress", "tests", "attempts", "flashcards", "tds"):
        for item in stores.get(store) or []:
            if not isinstance(item, dict):
                continue
            slug = str(item.get("slug") or "")
            if not semester_id or (slug and slug in allowed_slugs):
                result[store].append(json.loads(json.dumps(item)))

    for store in ("chat", "schedule", "viewer_transfer"):
        result[store] = [json.loads(json.dumps(x)) for x in (stores.get(store) or []) if isinstance(x, dict)]

    if not skip_settings:
        result["settings"] = [json.loads(json.dumps(x)) for x in (stores.get("settings") or []) if isinstance(x, dict)]

    return result


def classify_library_file(row, subject_folders, library_dir):
    """Détermine la destination locale exacte et le type d'association d'un fichier cloud."""
    rel = str(row.get("rel_path") or "").replace("\\", "/").lstrip("/")
    r2_key = str(row.get("r2_key") or "")
    category = str(row.get("category") or "library").lower()
    subject_slug = str(row.get("subject_slug") or "")
    course_id = str(row.get("course_id") or "")

    # Infère slug/course_id depuis rel_path = courses/<slug>/<courseId>/<filename>
    cloud_match = CLOUD_COURSE_REL_RE.match(rel)
    if cloud_match:
        subject_slug = subject_slug or cloud_match.group(1)
        course_id = course_id or cloud_match.group(2)
        file_name = _safe_filename(cloud_match.group(3).split("/")[-1], "fichier")
    else:
        file_name = _safe_filename(rel.split("/")[-1] if rel else (r2_key.split("/")[-1] if r2_key else "fichier"))

    subj_folder = subject_folders.get(subject_slug) or _safe_folder_name(subject_slug or "Divers", "Divers")

    # 1. Image de note -> <library_dir>/<matière>/notes/assets/<fichier>
    if category == "note" or "/assets/" in f"/{rel}":
        dest_rel = f"{library_dir}/{subj_folder}/notes/assets/{file_name}"
        return {
            "kind": "note_image",
            "dest_rel": _safe_rel_path(dest_rel),
            "subject_slug": subject_slug,
            "course_id": course_id,
            "file_name": file_name,
            "r2_key": r2_key,
            "rel_path": rel,
            "mime_type": row.get("mime_type") or mimetypes.guess_type(file_name)[0] or "application/octet-stream",
        }

    # 2. Fichier uploadé sur un cours / item dans le cloud -> data/attachments/<slug>/<courseId>/<fichier>
    if cloud_match or category == "attachment" or (course_id and ITEM_COURSE_ID_RE.match(course_id)):
        safe_slug = _safe_folder_name(subject_slug or "general", "general")
        safe_cid = _safe_folder_name(course_id or "commun", "commun")
        dest_rel = f"data/attachments/{safe_slug}/{safe_cid}/{file_name}"
        return {
            "kind": "attachment",
            "dest_rel": _safe_rel_path(dest_rel),
            "subject_slug": subject_slug,
            "course_id": course_id,
            "file_name": file_name,
            "r2_key": r2_key,
            "rel_path": rel,
            "mime_type": row.get("mime_type") or mimetypes.guess_type(file_name)[0] or "application/octet-stream",
        }

    # 3. Fichier de bibliothèque standard -> <library_dir>/<rel_path>
    if not rel:
        rel = f"{subj_folder}/{file_name}"
    dest_rel = f"{library_dir}/{_safe_rel_path(rel)}"
    return {
        "kind": "library",
        "dest_rel": _safe_rel_path(dest_rel),
        "subject_slug": subject_slug,
        "course_id": course_id,
        "file_name": file_name,
        "r2_key": r2_key,
        "rel_path": rel,
        "mime_type": row.get("mime_type") or mimetypes.guess_type(file_name)[0] or "application/octet-stream",
    }


def _rewrite_r2_refs(text, r2_url_map):
    if not isinstance(text, str) or "r2://" not in text or not r2_url_map:
        return text
    out = text
    for r2_key, local_rel in r2_url_map.items():
        if r2_key:
            out = out.replace(f"r2://{r2_key}", local_rel)
    return out


def _match_zip_entry(row, plan_item, zip_entries_set, zip_entries_lower):
    """Trouve le nom d'entrée correspondant dans une archive .zip."""
    archive_path = row.get("_archive_path")
    if archive_path and archive_path in zip_entries_set:
        return archive_path

    candidates = []
    rel = plan_item.get("rel_path") or ""
    r2_key = plan_item.get("r2_key") or ""
    if rel:
        candidates.append(rel)
        sem_id = row.get("semester_id") or ""
        if sem_id:
            candidates.append(f"{sem_id}/{rel}")
    if r2_key:
        candidates.append(r2_key)
        # Suffixe après users/<uid>/<sem>/
        parts = r2_key.split("/", 3)
        if len(parts) == 4:
            candidates.append(parts[3])

    for cand in candidates:
        norm = cand.replace("\\", "/").lstrip("/")
        if norm in zip_entries_set:
            return norm
        low = norm.lower()
        if low in zip_entries_lower:
            return zip_entries_lower[low]
        # Recherche par suffixe exact "/<rel_path>"
        suffix = f"/{low}"
        for k_low, orig in zip_entries_lower.items():
            if k_low.endswith(suffix):
                return orig
    return None


def _backup_sqlite_if_exists(db_path, target_dir):
    if not os.path.isfile(db_path):
        return None
    backups_dir = os.path.join(target_dir, "data", "backups")
    os.makedirs(backups_dir, exist_ok=True)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_path = os.path.join(backups_dir, f"avant-import-cloud-{stamp}.sqlite")
    shutil.copy2(db_path, backup_path)
    return backup_path


def _merge_stores(local_stores, cloud_stores, mode="cloud-wins"):
    """Fusionne les stores cloud dans les stores locaux."""
    if mode == "replace":
        return {store: [json.loads(json.dumps(x)) for x in (cloud_stores.get(store) or [])] for store in APP_STORES}

    merged = {store: [] for store in APP_STORES}
    for store in APP_STORES:
        by_key = {}
        order = []
        for item in local_stores.get(store) or []:
            key = _extract_record_key(store, item)
            if key is None:
                continue
            by_key[key] = json.loads(json.dumps(item))
            order.append(key)
        for item in cloud_stores.get(store) or []:
            key = _extract_record_key(store, item)
            if key is None:
                continue
            if key not in by_key:
                order.append(key)
            by_key[key] = json.loads(json.dumps(item))
        merged[store] = [by_key[k] for k in order]
    return merged


def _ensure_attachment_in_progress(progress_list, plan_item, size_bytes, updated_at=None):
    """Associe une pièce jointe importée au record progress[<slug>::<courseId>] sans doublon."""
    slug = plan_item.get("subject_slug")
    course_id = plan_item.get("course_id")
    if not slug or not course_id:
        return False
    pkey = f"{slug}::{course_id}"
    prog = next((p for p in progress_list if isinstance(p, dict) and p.get("key") == pkey), None)
    if prog is None:
        prog = {
            "key": pkey,
            "slug": slug,
            "courseId": course_id,
            "completed": False,
            "completedAt": None,
            "content": {"text": "", "updatedAt": None, "attachments": []},
            "resume": {"text": "", "generatedAt": None},
        }
        progress_list.append(prog)
    content = prog.get("content")
    if not isinstance(content, dict):
        content = {}
        prog["content"] = content
    atts = content.get("attachments")
    if not isinstance(atts, list):
        atts = []
        content["attachments"] = atts

    dest_rel = plan_item["dest_rel"]
    r2_key = plan_item.get("r2_key") or ""
    fname = plan_item["file_name"]
    for existing in atts:
        if not isinstance(existing, dict):
            continue
        if existing.get("file") == dest_rel:
            return False
        if r2_key and existing.get("sourceR2Key") == r2_key:
            existing["file"] = dest_rel
            return False
        if existing.get("name") == fname and not existing.get("data"):
            existing["file"] = dest_rel
            if size_bytes:
                existing["size"] = size_bytes
            return False

    entry = {
        "id": f"cloud-{re.sub(r'[^a-zA-Z0-9_-]+', '-', fname)[:32]}-{abs(hash(dest_rel)) % 100000}",
        "name": fname,
        "mime": plan_item["mime_type"],
        "file": dest_rel,
        "size": int(size_bytes or 0),
        "addedAt": updated_at or _utc_now_iso(),
    }
    if r2_key:
        entry["sourceR2Key"] = r2_key
    atts.append(entry)
    return True


def _write_if_changed(dest_abs, text):
    if os.path.isfile(dest_abs):
        try:
            with open(dest_abs, "r", encoding="utf-8") as existing:
                if existing.read() == text:
                    return False
        except OSError:
            pass
    os.makedirs(os.path.dirname(dest_abs), exist_ok=True)
    with open(dest_abs, "w", encoding="utf-8") as f:
        f.write(text)
    return True


def _write_notes_and_resumes(merged_stores, subject_folders, target_dir, library_dir, r2_url_map, apply=False):
    """Extrait cloudNotes -> <lib>/<matière>/notes/<Cours> — <Note>.md et resume.text -> resumes/<Cours>.md."""
    subjects_by_slug = {
        str(s["slug"]): s for s in (merged_stores.get("subjects") or [])
        if isinstance(s, dict) and s.get("slug")
    }
    notes_written = []
    resumes_written = []

    for prog in merged_stores.get("progress") or []:
        if not isinstance(prog, dict):
            continue
        slug = str(prog.get("slug") or "")
        course_id = str(prog.get("courseId") or "")
        if not slug or not course_id or "::" in course_id or ITEM_COURSE_ID_RE.match(course_id):
            continue
        subj = subjects_by_slug.get(slug)
        if not subj:
            continue
        course = next((c for c in (subj.get("courses") or []) if str(c.get("id")) == course_id), None)
        subj_folder = subject_folders.get(slug) or _safe_folder_name(subj.get("shortName") or subj.get("name") or slug, slug)
        if course and course.get("sourceFolder"):
            subj_folder = _safe_folder_name(course["sourceFolder"], subj_folder)
        course_title = _safe_filename(course.get("title") if course else course_id, course_id)

        # Résumé IA -> resumes/<Cours>.md
        resume_obj = prog.get("resume")
        if isinstance(resume_obj, dict) and isinstance(resume_obj.get("text"), str) and resume_obj["text"].strip():
            rewritten = _rewrite_r2_refs(resume_obj["text"], r2_url_map)
            resume_obj["text"] = rewritten
            dest_rel = f"{library_dir}/{subj_folder}/resumes/{course_title}.md"
            dest_abs = _safe_join(target_dir, dest_rel)
            if not apply:
                resumes_written.append(dest_rel)
            elif _write_if_changed(dest_abs, rewritten):
                resumes_written.append(dest_rel)

        # Notes cloud -> notes/<Cours> — <Titre>.md
        cloud_notes = prog.get("cloudNotes")
        if isinstance(cloud_notes, list):
            for note in cloud_notes:
                if not isinstance(note, dict) or not isinstance(note.get("text"), str):
                    continue
                rewritten = _rewrite_r2_refs(note["text"], r2_url_map)
                note["text"] = rewritten
                raw_title = note.get("title") or os.path.splitext(str(note.get("name") or "Note"))[0]
                note_title = _safe_filename(raw_title, "Note sans titre")
                dest_rel = f"{library_dir}/{subj_folder}/notes/{course_title} — {note_title}.md"
                dest_abs = _safe_join(target_dir, dest_rel)
                if not apply:
                    notes_written.append(dest_rel)
                elif _write_if_changed(dest_abs, rewritten):
                    notes_written.append(dest_rel)

        # Réécrit aussi les références r2:// dans les notes d'items éventuelles
        if isinstance(prog.get("notes"), str):
            prog["notes"] = _rewrite_r2_refs(prog["notes"], r2_url_map)

    return notes_written, resumes_written


def _write_chat_backup(merged_stores, target_dir):
    """Synchronise data/chat_backups/context_sessions.json depuis settings.context_chat_sessions."""
    smap = _settings_map(merged_stores.get("settings") or [])
    sessions = smap.get("context_chat_sessions")
    if isinstance(sessions, str):
        try:
            sessions = json.loads(sessions)
        except Exception:
            return None
    if not isinstance(sessions, list):
        return None
    cleaned = [s for s in sessions if isinstance(s, dict) and s.get("id")]
    if not cleaned:
        return None

    backup_dir = os.path.join(target_dir, "data", "chat_backups")
    os.makedirs(backup_dir, exist_ok=True)
    main_path = os.path.join(backup_dir, "context_sessions.json")
    prev_path = os.path.join(backup_dir, "context_sessions.prev.json")
    if os.path.isfile(main_path):
        try:
            shutil.copy2(main_path, prev_path)
        except OSError:
            pass
    payload = {
        "version": 1,
        "app": "educmaths",
        "updatedAt": _utc_now_iso(),
        "count": len(cleaned),
        "sessions": cleaned,
    }
    tmp_path = f"{main_path}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, main_path)
    return main_path


def _create_r2_client(env_values):
    req_keys = ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME")
    if not all(get_config_value(k, env_values) for k in req_keys):
        return None, ""
    try:
        import boto3
    except ImportError as exc:
        raise RuntimeError(
            "Le paquet 'boto3' est requis pour télécharger depuis R2 : pip install boto3 (ou uv add boto3)."
        ) from exc
    endpoint = f"https://{get_config_value('R2_ACCOUNT_ID', env_values)}.r2.cloudflarestorage.com"
    client = boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=get_config_value("R2_ACCESS_KEY_ID", env_values),
        aws_secret_access_key=get_config_value("R2_SECRET_ACCESS_KEY", env_values),
        region_name="auto",
    )
    return client, get_config_value("R2_BUCKET_NAME", env_values)


def run_import(
    target_dir,
    cloud_data,
    env_values=None,
    zip_path=None,
    semester_id=None,
    library_dir_override=None,
    mode="cloud-wins",
    skip_settings=False,
    sync_library=True,
    sync_chat_backup=True,
    reindex_rag=False,
    apply=False,
    log=print,
):
    """Exécute le plan d'import Cloud -> Local (simulation si apply=False)."""
    env_values = env_values or {}
    target_dir = os.path.abspath(target_dir)
    data_dir = os.path.join(target_dir, "data")
    db_path = os.path.join(data_dir, "educmaths.sqlite")
    json_path = os.path.join(data_dir, "state.json")

    filtered_cloud = filter_stores_by_semester(
        cloud_data["stores"], semester_id=semester_id, skip_settings=skip_settings
    )
    local_state = state_store.load_full_state(db_path, json_path=json_path, repo_root=target_dir)
    local_stores = local_state.get("stores") if isinstance(local_state.get("stores"), dict) else {k: [] for k in APP_STORES}

    library_dir = _get_semester_library_dir(
        filtered_cloud if filtered_cloud.get("settings") else local_stores,
        semester_id=semester_id,
        override_dir=library_dir_override,
    )
    merged_stores = _merge_stores(local_stores, filtered_cloud, mode=mode)
    subject_folders = _resolve_subject_folders(merged_stores, target_dir, library_dir)

    # Plan des fichiers (ZIP et/ou R2)
    zip_entries_set = set()
    zip_entries_lower = {}
    manifest_by_r2 = {}
    manifest_by_rel = {}
    if zip_path:
        zip_manifest, entries = load_archive_zip(zip_path)
        zip_entries_set = set(entries)
        zip_entries_lower = {e.lower(): e for e in entries}
        if isinstance(zip_manifest, dict):
            for fmeta in (zip_manifest.get("files") or []):
                if not isinstance(fmeta, dict):
                    continue
                ap = fmeta.get("archivePath") or ""
                if not ap:
                    continue
                if fmeta.get("oldR2Key"):
                    manifest_by_r2[str(fmeta["oldR2Key"])] = ap
                if fmeta.get("oldRelPath"):
                    manifest_by_rel[str(fmeta["oldRelPath"]).replace("\\", "/").lstrip("/")] = ap

    r2_client = None
    r2_bucket = ""
    if not zip_path:
        r2_client, r2_bucket = _create_r2_client(env_values)

    file_plans = []
    r2_url_map = {}
    for row in cloud_data.get("library_files") or []:
        if not isinstance(row, dict):
            continue
        if semester_id and row.get("semester_id") and row.get("semester_id") != semester_id:
            continue
        eff_row = dict(row)
        if not eff_row.get("_archive_path"):
            r2k = str(eff_row.get("r2_key") or "")
            rp = str(eff_row.get("rel_path") or "").replace("\\", "/").lstrip("/")
            if r2k and r2k in manifest_by_r2:
                eff_row["_archive_path"] = manifest_by_r2[r2k]
            elif rp and rp in manifest_by_rel:
                eff_row["_archive_path"] = manifest_by_rel[rp]
        plan = classify_library_file(eff_row, subject_folders, library_dir)
        zip_entry = _match_zip_entry(eff_row, plan, zip_entries_set, zip_entries_lower) if zip_path else None
        plan["zip_entry"] = zip_entry
        plan["row"] = eff_row
        plan["will_download_r2"] = bool(not zip_entry and r2_client and plan["r2_key"])
        if plan["kind"] == "note_image" and plan["r2_key"]:
            r2_url_map[plan["r2_key"]] = plan["dest_rel"]
        file_plans.append(plan)

    # Calcul des notes et résumés sans écrire tant que apply=False
    notes_plan, resumes_plan = _write_notes_and_resumes(
        merged_stores, subject_folders, target_dir, library_dir, r2_url_map, apply=False
    )

    from_zip = [p for p in file_plans if p["zip_entry"]]
    from_r2 = [p for p in file_plans if p["will_download_r2"]]
    missing_files = [p for p in file_plans if not p["zip_entry"] and not p["will_download_r2"]]

    log("=== Résumé import EducMaths Cloud -> Local ===")
    log(f"Source        : {cloud_data.get('source')}")
    if cloud_data.get("user_id"):
        log(f"Utilisateur   : {cloud_data['user_id']}")
    log(f"Cible locale  : {target_dir}")
    log(f"Bibliothèque  : {library_dir}/")
    log(f"Mode fusion   : {mode}" + (f" (semestre : {semester_id})" if semester_id else " (tous semestres)"))
    log("Enregistrements à importer :")
    for store in APP_STORES:
        c_cnt = len(filtered_cloud.get(store) or [])
        l_cnt = len(local_stores.get(store) or [])
        m_cnt = len(merged_stores.get(store) or [])
        if c_cnt or l_cnt:
            log(f"  * {store:<16} local={l_cnt:>3}  cloud={c_cnt:>3}  -> final={m_cnt:>3}")
    log(f"Notes (.md)   : {len(notes_plan)}")
    log(f"Résumés (.md) : {len(resumes_plan)}")
    log(f"Fichiers      : {len(file_plans)} au total ({len(from_zip)} via ZIP, {len(from_r2)} via R2, {len(missing_files)} sans source binaire)")
    if missing_files and len(missing_files) <= 10:
        for mf in missing_files:
            log(f"  ! non téléchargé : {mf['rel_path'] or mf['r2_key']} -> {mf['dest_rel']}")
    elif missing_files:
        for mf in missing_files[:5]:
            log(f"  ! non téléchargé : {mf['rel_path'] or mf['r2_key']} -> {mf['dest_rel']}")
        log(f"  ! ... et {len(missing_files) - 5} autre(s) fichier(s) (fournis --zip ou les variables R2_*).")

    summary = {
        "applied": bool(apply),
        "library_dir": library_dir,
        "backup_path": None,
        "records_final": {s: len(merged_stores.get(s) or []) for s in APP_STORES},
        "notes_count": len(notes_plan),
        "resumes_count": len(resumes_plan),
        "files_from_zip": len(from_zip),
        "files_from_r2": len(from_r2),
        "files_missing": len(missing_files),
        "chat_backup_path": None,
    }

    if not apply:
        log("\nMode simulation (--dry-run) : aucune écriture effectuée. Ajoute --apply pour importer.")
        return summary

    # 1. Sauvegarde SQLite avant toute écriture
    os.makedirs(data_dir, exist_ok=True)
    backup_path = _backup_sqlite_if_exists(db_path, target_dir)
    summary["backup_path"] = backup_path
    if backup_path:
        log(f"Sauvegarde SQLite créée : {backup_path}")

    # 2. Extraction / téléchargement des binaires + association attachments
    if from_zip:
        with zipfile.ZipFile(zip_path, "r") as zf:
            for idx, plan in enumerate(from_zip, start=1):
                dest_abs = _safe_join(target_dir, plan["dest_rel"])
                os.makedirs(os.path.dirname(dest_abs), exist_ok=True)
                raw = zf.read(plan["zip_entry"])
                with open(dest_abs, "wb") as out:
                    out.write(raw)
                if plan["kind"] == "attachment":
                    _ensure_attachment_in_progress(
                        merged_stores["progress"],
                        plan,
                        len(raw),
                        updated_at=plan["row"].get("updated_at"),
                    )
                if idx == len(from_zip) or idx % 25 == 0:
                    log(f"  [ZIP {idx}/{len(from_zip)}] {plan['dest_rel']}")

    if from_r2:
        for idx, plan in enumerate(from_r2, start=1):
            dest_abs = _safe_join(target_dir, plan["dest_rel"])
            os.makedirs(os.path.dirname(dest_abs), exist_ok=True)
            log(f"  [R2 {idx}/{len(from_r2)}] {plan['dest_rel']}")
            r2_client.download_file(r2_bucket, plan["r2_key"], dest_abs)
            if plan["kind"] == "attachment":
                size_bytes = os.path.getsize(dest_abs) if os.path.isfile(dest_abs) else 0
                _ensure_attachment_in_progress(
                    merged_stores["progress"],
                    plan,
                    size_bytes,
                    updated_at=plan["row"].get("updated_at"),
                )

    # 3. Écriture des notes .md et résumés .md (avec réécriture r2:// -> chemin local)
    _write_notes_and_resumes(
        merged_stores, subject_folders, target_dir, library_dir, r2_url_map, apply=True
    )

    # 4. Sauvegarde atomique de l'état SQLite
    dump = {
        "_app": "educmaths",
        "_version": 3,
        "exportedAt": _utc_now_iso(),
        "stores": merged_stores,
    }
    state_store.save_full_state(db_path, dump, repo_root=target_dir)

    # 5. Sauvegarde des sessions de chat contextuelles
    if sync_chat_backup:
        chat_backup = _write_chat_backup(merged_stores, target_dir)
        summary["chat_backup_path"] = chat_backup
        if chat_backup:
            log(f"Historique chat sauvegardé : {chat_backup}")

    # 6. Régénération de js/data-library.js si le dossier bibliothèque existe
    lib_root = os.path.join(target_dir, library_dir)
    if sync_library and os.path.isdir(lib_root):
        try:
            importer_cours.sync_library(
                target_dir,
                log=lambda _msg: None,
                library_dir=library_dir,
                semester_id=semester_id,
                allow_empty=True,
                write_js=True,
            )
            log(f"Index bibliothèque synchronisé : js/data-library.js ({library_dir}/)")
        except Exception as exc:
            log(f"⚠️ Synchro bibliothèque ignorée : {exc}")

    # 7. Réindexation RAG locale optionnelle
    if reindex_rag:
        import rag_index

        rag_db_path = os.path.join(data_dir, "rag_index.sqlite")
        rag_res = rag_index.reindex(target_dir, rag_db_path, library_dir=library_dir)
        log(f"Index RAG local mis à jour : {rag_res}")

    log("Import Cloud -> Local terminé ✅")
    return summary


def main():
    parser = argparse.ArgumentParser(
        description="Importe les données EducMaths depuis Supabase (+ archive .zip ou Cloudflare R2) vers le local."
    )
    parser.add_argument(
        "--target-dir",
        default=os.path.abspath(os.path.join(SCRIPT_DIR, "..")),
        help="Dossier racine du projet local cible (défaut : dossier du dépôt).",
    )
    parser.add_argument(
        "--env-file",
        default="",
        help=f"Fichier de variables cloud (défaut : <target-dir>/{DEFAULT_ENV_FILE} si présent).",
    )
    parser.add_argument("--zip", dest="zip_path", default="", help="Archive .zip exportée depuis l'appli ou Cloudflare R2.")
    parser.add_argument("--semester-id", default="", help="Importer uniquement ce semestre (ex. s7-2026-2027).")
    parser.add_argument("--library-dir", default="", help="Forcer le dossier de bibliothèque cible (ex. S8-2027-2028).")
    parser.add_argument("--user-id", default="", help="UUID propriétaire Supabase (auto-détecté si 1 seul compte).")
    parser.add_argument(
        "--mode",
        choices=("cloud-wins", "replace"),
        default="cloud-wins",
        help="cloud-wins (fusion : le cloud met à jour, le local unique est conservé) ou replace (remplace tout).",
    )
    parser.add_argument("--skip-settings", action="store_true", help="Ne pas écraser le store settings local.")
    parser.add_argument("--no-sync-library", action="store_true", help="Ne pas régénérer js/data-library.js.")
    parser.add_argument("--no-chat-backup", action="store_true", help="Ne pas mettre à jour data/chat_backups/context_sessions.json.")
    parser.add_argument("--reindex-rag", action="store_true", help="Réindexer le RAG local après import.")
    parser.add_argument("--apply", action="store_true", help="Applique réellement l'import (sinon simulation dry-run).")
    args = parser.parse_args()

    target_dir = os.path.abspath(args.target_dir)
    env_path = args.env_file or os.path.join(target_dir, DEFAULT_ENV_FILE)
    if not os.path.isfile(env_path) and not args.env_file:
        # Cherche aussi dans le repo courant si --target-dir pointe vers un autre worktree
        fallback_env = os.path.join(os.path.abspath(os.path.join(SCRIPT_DIR, "..")), DEFAULT_ENV_FILE)
        if os.path.isfile(fallback_env):
            env_path = fallback_env
    env_values = load_env_file(env_path)

    supabase_url = get_config_value("SUPABASE_URL", env_values)
    service_key = get_config_value("SUPABASE_SERVICE_ROLE_KEY", env_values)
    user_id = args.user_id or get_config_value("CLOUD_OWNER_USER_ID", env_values) or None
    semester_id = args.semester_id or None

    cloud_data = None
    if supabase_url and service_key:
        cloud_data = fetch_cloud_data(
            supabase_url,
            service_key,
            user_id=user_id,
            semester_id=semester_id,
        )
    elif args.zip_path:
        manifest, _ = load_archive_zip(args.zip_path)
        if not manifest:
            raise RuntimeError(
                "Variables SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY absentes et archive sans archive-manifest.json."
            )
        cloud_data = build_cloud_data_from_manifest(manifest, semester_id=semester_id)
    else:
        raise RuntimeError(
            "Configure SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY (env ou .env.cloud.local), ou passe --zip <archive-educmaths.zip>."
        )

    run_import(
        target_dir=target_dir,
        cloud_data=cloud_data,
        env_values=env_values,
        zip_path=args.zip_path or None,
        semester_id=semester_id,
        library_dir_override=args.library_dir or None,
        mode=args.mode,
        skip_settings=args.skip_settings,
        sync_library=not args.no_sync_library,
        sync_chat_backup=not args.no_chat_backup,
        reindex_rag=args.reindex_rag,
        apply=args.apply,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
