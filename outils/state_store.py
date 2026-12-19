#!/usr/bin/env python3
"""
EducMaths — persistance locale SQLite (data/educmaths.sqlite) et externalisation
des pièces jointes binaires sur disque (data/attachments/).

Remplace avantageusement le fichier monolithique data/state.json :
- Mode SQLite WAL : lectures et mises à jour granulaires (< 1 ms) sans réécrire
  l'intégralité de l'état à chaque clic.
- Externalisation automatique des pièces jointes base64 (TD/TP, dépôts de cours)
  vers data/attachments/<slug>/<courseId>/ afin de garder la base légère (~300 Ko).
- Migration automatique et sans perte depuis data/state.json au premier accès
  (avec conservation d'une sauvegarde data/state.json.migrated.bak).
"""
import base64
import datetime
import hashlib
import json
import os
import re
import sqlite3
import threading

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

ATTACHMENTS_DIR_REL = "data/attachments"
MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024  # 50 Mo

_SAFE_SEGMENT_RE = re.compile(r"^[^\\/\x00]+$")
_db_lock = threading.RLock()


def _utc_now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _safe_folder_part(value, fallback="general"):
    raw = re.sub(r'[\\/:*?"<>|\x00]', "_", str(value or "")).strip(" .")
    raw = re.sub(r"\s+", "_", raw)[:80]
    if not raw or raw in (".", "..") or not _SAFE_SEGMENT_RE.match(raw):
        return fallback
    return raw


def _safe_filename(name, mime=""):
    mime_to_ext = {
        "application/pdf": ".pdf",
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/jpg": ".jpg",
        "image/gif": ".gif",
        "image/webp": ".webp",
        "text/plain": ".txt",
        "text/markdown": ".md",
    }
    base_name = os.path.basename(str(name or "").strip())
    stem, ext = os.path.splitext(base_name)
    safe_stem = re.sub(r'[\\/:*?"<>|\x00]', "_", stem).strip(" .")
    safe_stem = re.sub(r"\s+", " ", safe_stem)[:90] or "fichier"
    clean_ext = re.sub(r"[^a-zA-Z0-9.]", "", ext)[:12]
    if not clean_ext:
        clean_ext = mime_to_ext.get(str(mime or "").lower().strip(), ".bin")
    return safe_stem, clean_ext


def save_attachment_bytes(repo_root, slug, course_id, filename, raw_bytes, mime=""):
    """Enregistre une pièce jointe binaire sous data/attachments/<slug>/<courseId>/ et
    retourne son chemin relatif (ex. 'data/attachments/edp/cm1/TD1.pdf')."""
    if len(raw_bytes) > MAX_ATTACHMENT_BYTES:
        raise ValueError("Pièce jointe trop volumineuse (> 50 Mo)")
    safe_slug = _safe_folder_part(slug, "general")
    safe_course = _safe_folder_part(course_id, "commun")
    target_dir = os.path.join(repo_root, "data", "attachments", safe_slug, safe_course)
    os.makedirs(target_dir, exist_ok=True)

    stem, ext = _safe_filename(filename, mime=mime)
    digest = hashlib.sha256(raw_bytes).hexdigest()[:10]
    candidate = f"{stem}_{digest}{ext}"
    final_path = os.path.join(target_dir, candidate)
    if not os.path.isfile(final_path):
        with open(final_path, "wb") as f:
            f.write(raw_bytes)

    rel_path = os.path.relpath(final_path, repo_root).replace("\\", "/")
    return rel_path, len(raw_bytes)


def _externalize_single_attachment(repo_root, slug, course_id, att):
    """Transforme {name, mime, data, ...} en {name, mime, file, size, ...} sur disque."""
    if not isinstance(att, dict):
        return att, False
    b64 = att.get("data")
    if not isinstance(b64, str) or not b64.strip():
        return att, False
    # Si un fichier disque existe déjà, on retire simplement le base64 redondant
    existing_file = att.get("file")
    if isinstance(existing_file, str) and existing_file.startswith("data/attachments/"):
        full_existing = os.path.join(repo_root, *existing_file.split("/"))
        if os.path.isfile(full_existing):
            cleaned = {k: v for k, v in att.items() if k != "data"}
            cleaned.setdefault("size", os.path.getsize(full_existing))
            return cleaned, True
    try:
        raw_bytes = base64.b64decode(b64)
    except Exception:
        return att, False
    rel_path, size = save_attachment_bytes(
        repo_root,
        slug=slug,
        course_id=course_id,
        filename=att.get("name") or "piece_jointe",
        raw_bytes=raw_bytes,
        mime=att.get("mime") or "",
    )
    cleaned = {k: v for k, v in att.items() if k != "data"}
    cleaned["file"] = rel_path
    cleaned["size"] = size
    return cleaned, True


def externalize_attachments_in_record(repo_root, store, record):
    """Extrait toute pièce jointe base64 d'un enregistrement progress/tds vers data/attachments/."""
    if not repo_root or not isinstance(record, dict):
        return record, 0
    if store != "progress":
        return record, 0

    extracted = 0
    slug = record.get("slug") or ""
    course_id = record.get("courseId") or ""
    if (not slug or not course_id) and "::" in str(record.get("key") or ""):
        parts = str(record["key"]).split("::", 1)
        slug = slug or parts[0]
        course_id = course_id or parts[1]

    # 1. Pièces jointes de cours (content.attachments)
    content = record.get("content")
    if isinstance(content, dict) and isinstance(content.get("attachments"), list):
        new_atts = []
        changed = False
        for att in content["attachments"]:
            updated, did = _externalize_single_attachment(repo_root, slug, course_id, att)
            new_atts.append(updated)
            if did:
                extracted += 1
                changed = True
        if changed:
            record = dict(record)
            record["content"] = dict(content, attachments=new_atts)

    # 2. Emplacements TD/TP (tds[].statement & tds[].submission)
    tds = record.get("tds")
    if isinstance(tds, list):
        new_tds = []
        tds_changed = False
        for slot in tds:
            if not isinstance(slot, dict):
                new_tds.append(slot)
                continue
            slot_copy = slot
            for field in ("statement", "submission"):
                if isinstance(slot.get(field), dict) and slot[field].get("data"):
                    updated, did = _externalize_single_attachment(repo_root, slug, course_id, slot[field])
                    if did:
                        if slot_copy is slot:
                            slot_copy = dict(slot)
                        slot_copy[field] = updated
                        extracted += 1
                        tds_changed = True
            new_tds.append(slot_copy)
        if tds_changed:
            record = dict(record)
            record["tds"] = new_tds

    return record, extracted


def _open_db(db_path):
    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=30.0)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS store_items (
            store TEXT NOT NULL,
            item_key TEXT NOT NULL,
            payload TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (store, item_key)
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_store_items_store ON store_items(store)")
    return conn


def _extract_item_key(store, value, explicit_key=None):
    if explicit_key is not None and str(explicit_key) != "":
        return str(explicit_key)
    key_path = STORE_KEY_PATHS.get(store)
    if key_path and isinstance(value, dict) and value.get(key_path) is not None:
        return str(value[key_path])
    raise ValueError(f"Clé introuvable pour le store {store!r}")


def _touch_meta_tx(conn, version=3):
    now = _utc_now_iso()
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('_app', 'educmaths')")
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('_version', ?)", (str(version),))
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('updated_at', ?)", (now,))
    return now


def migrate_json_if_needed(db_path, json_path, repo_root=None, log=None):
    """Migre data/state.json -> data/educmaths.sqlite une seule fois sans perte, en
    externalisant les pièces jointes base64 et en conservant une sauvegarde .migrated.bak."""
    if not json_path or not os.path.isfile(json_path):
        return {"migrated": False, "extractedAttachments": 0, "backupPath": None}

    with _db_lock:
        conn = _open_db(db_path)
        try:
            row = conn.execute("SELECT COUNT(*) FROM store_items").fetchone()
            if row and row[0] > 0:
                return {"migrated": False, "extractedAttachments": 0, "backupPath": None}
        finally:
            conn.close()

        with open(json_path, "r", encoding="utf-8") as f:
            dump = json.load(f)
        if not isinstance(dump, dict) or not isinstance(dump.get("stores"), dict):
            return {"migrated": False, "extractedAttachments": 0, "backupPath": None}

        extracted_total = save_full_state(db_path, dump, repo_root=repo_root)

        backup_path = f"{json_path}.migrated.bak"
        if os.path.exists(backup_path):
            stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
            backup_path = f"{json_path}.{stamp}.migrated.bak"
        try:
            os.replace(json_path, backup_path)
        except OSError:
            backup_path = None

        if log:
            log(
                f"Migration SQLite réussie : {json_path} -> {db_path} "
                f"({extracted_total} pièce(s) jointe(s) externalisée(s) sur disque, sauvegarde : {backup_path})"
            )
        return {"migrated": True, "extractedAttachments": extracted_total, "backupPath": backup_path}


def save_full_state(db_path, dump, repo_root=None):
    """Remplace atomiquement l'état complet dans SQLite (compatible POST /api/state)."""
    if not isinstance(dump, dict) or not isinstance(dump.get("stores"), dict):
        raise ValueError("Format d'état invalide (stores manquant)")
    version = dump.get("_version", 3)
    extracted_total = 0

    with _db_lock:
        conn = _open_db(db_path)
        try:
            now = _utc_now_iso()
            with conn:
                conn.execute("DELETE FROM store_items")
                for store, rows in dump["stores"].items():
                    if store not in STORE_KEY_PATHS or not isinstance(rows, list):
                        continue
                    for row in rows:
                        if not isinstance(row, dict):
                            continue
                        cleaned_row, count = externalize_attachments_in_record(repo_root, store, row)
                        extracted_total += count
                        try:
                            item_key = _extract_item_key(store, cleaned_row)
                        except ValueError:
                            continue
                        conn.execute(
                            "INSERT OR REPLACE INTO store_items (store, item_key, payload, updated_at) VALUES (?, ?, ?, ?)",
                            (store, item_key, json.dumps(cleaned_row, ensure_ascii=False), now),
                        )
                _touch_meta_tx(conn, version=version)
        finally:
            conn.close()
    return extracted_total


def load_full_state(db_path, json_path=None, repo_root=None, log=None):
    """Charge l'état complet au format historique {_app, _version, exportedAt, stores}."""
    if json_path:
        migrate_json_if_needed(db_path, json_path, repo_root=repo_root, log=log)
    if not os.path.exists(db_path):
        return {}

    with _db_lock:
        conn = _open_db(db_path)
        try:
            meta = dict(conn.execute("SELECT key, value FROM meta").fetchall())
            rows = conn.execute("SELECT store, payload FROM store_items").fetchall()
        finally:
            conn.close()

    if not rows and not meta:
        return {}

    stores = {name: [] for name in STORE_KEY_PATHS}
    for store, payload in rows:
        if store not in stores:
            continue
        try:
            stores[store].append(json.loads(payload))
        except Exception:
            continue

    try:
        version = int(meta.get("_version", 3))
    except ValueError:
        version = 3
    return {
        "_app": meta.get("_app", "educmaths"),
        "_version": version,
        "exportedAt": meta.get("updated_at") or _utc_now_iso(),
        "stores": stores,
    }


def load_store_items(db_path, store, json_path=None, repo_root=None, log=None):
    """Lecture rapide d'un seul store (ex. 'subjects' ou 'settings') sans charger les autres."""
    if store not in STORE_KEY_PATHS:
        raise ValueError(f"Store inconnu : {store!r}")
    if json_path:
        migrate_json_if_needed(db_path, json_path, repo_root=repo_root, log=log)
    if not os.path.exists(db_path):
        return []
    with _db_lock:
        conn = _open_db(db_path)
        try:
            rows = conn.execute(
                "SELECT payload FROM store_items WHERE store = ?",
                (store,),
            ).fetchall()
        finally:
            conn.close()
    items = []
    for (payload,) in rows:
        try:
            items.append(json.loads(payload))
        except Exception:
            continue
    return items


def put_item(db_path, store, value, key=None, repo_root=None):
    """Insère ou met à jour un seul enregistrement dans SQLite (< 1 ms)."""
    if store not in STORE_KEY_PATHS:
        raise ValueError(f"Store inconnu : {store!r}")
    if not isinstance(value, dict):
        raise ValueError("value doit être un objet JSON")
    cleaned_val, extracted = externalize_attachments_in_record(repo_root, store, value)
    item_key = _extract_item_key(store, cleaned_val, explicit_key=key)

    with _db_lock:
        conn = _open_db(db_path)
        try:
            now = _utc_now_iso()
            with conn:
                conn.execute(
                    "INSERT OR REPLACE INTO store_items (store, item_key, payload, updated_at) VALUES (?, ?, ?, ?)",
                    (store, item_key, json.dumps(cleaned_val, ensure_ascii=False), now),
                )
                _touch_meta_tx(conn)
        finally:
            conn.close()
    return cleaned_val, extracted


def delete_item(db_path, store, key):
    """Supprime un seul enregistrement dans SQLite."""
    if store not in STORE_KEY_PATHS:
        raise ValueError(f"Store inconnu : {store!r}")
    if key is None or str(key) == "":
        raise ValueError("Clé manquante")
    with _db_lock:
        conn = _open_db(db_path)
        try:
            with conn:
                conn.execute(
                    "DELETE FROM store_items WHERE store = ? AND item_key = ?",
                    (store, str(key)),
                )
                _touch_meta_tx(conn)
        finally:
            conn.close()


def apply_batch(db_path, changes, repo_root=None):
    """Applique une liste de mutations ({store, key?, value?, delete?}) en une transaction SQLite."""
    if not isinstance(changes, list):
        raise ValueError("changes doit être une liste")
    extracted_total = 0
    with _db_lock:
        conn = _open_db(db_path)
        try:
            now = _utc_now_iso()
            with conn:
                for change in changes:
                    if not isinstance(change, dict):
                        continue
                    store = change.get("store")
                    if store not in STORE_KEY_PATHS:
                        continue
                    if change.get("delete"):
                        item_key = change.get("key")
                        if item_key is not None and str(item_key) != "":
                            conn.execute(
                                "DELETE FROM store_items WHERE store = ? AND item_key = ?",
                                (store, str(item_key)),
                            )
                    else:
                        value = change.get("value")
                        if not isinstance(value, dict):
                            continue
                        cleaned_val, count = externalize_attachments_in_record(repo_root, store, value)
                        extracted_total += count
                        item_key = _extract_item_key(store, cleaned_val, explicit_key=change.get("key"))
                        conn.execute(
                            "INSERT OR REPLACE INTO store_items (store, item_key, payload, updated_at) VALUES (?, ?, ?, ?)",
                            (store, item_key, json.dumps(cleaned_val, ensure_ascii=False), now),
                        )
                _touch_meta_tx(conn)
        finally:
            conn.close()
    return extracted_total


def get_state_revision(db_path, json_path=None):
    """Retourne un jeton léger représentant la révision courante de l'état (pour les caches)."""
    if os.path.exists(db_path):
        try:
            with _db_lock:
                conn = _open_db(db_path)
                try:
                    row = conn.execute("SELECT value FROM meta WHERE key = 'updated_at'").fetchone()
                    return ("sqlite", row[0] if row else os.path.getmtime(db_path))
                finally:
                    conn.close()
        except Exception:
            pass
    if json_path and os.path.exists(json_path):
        try:
            return ("json", os.path.getmtime(json_path))
        except OSError:
            pass
    return ("none", 0)
