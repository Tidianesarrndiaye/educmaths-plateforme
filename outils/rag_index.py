#!/usr/bin/env python3
"""
EducMaths — moteur RAG hybride local (SQLite FTS5 BM25 + embeddings Gemini optionnels).

Indexe de façon incrémentale les documents de S7-2026-2027/ (PDF de cours/TD/corrections/
compléments, notes .md et résumés .md) dans data/rag_index.sqlite :
- Recherche lexicale BM25 via SQLite FTS5 (insensible aux accents, 100 % locale, zéro API).
- Recherche sémantique optionnelle via Gemini (`gemini-embedding-001`, vecteurs 768-dim
  mis en cache sur disque) fusionnée avec BM25 par Reciprocal Rank Fusion (RRF).
- Repli transparent sur BM25 pur si aucune clé Gemini n'est fournie ou en cas d'erreur réseau/429.
"""
import array
import datetime
import hashlib
import json
import math
import os
import re
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import importer_cours  # outils/importer_cours.py (même dossier)
import workspace_config  # outils/workspace_config.py (EV-09/EV-10)

LIBRARY_DIR_NAME = "S7-2026-2027"
EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIM = 768
EMBEDDING_BATCH_SIZE = 25
OLLAMA_BASE_URL = "http://127.0.0.1:11434"
OLLAMA_EMBED_MODEL = "nomic-embed-text"
OLLAMA_BATCH_SIZE = 8
OLLAMA_STATUS_CACHE_TTL = 15.0
OLLAMA_DEFAULT_NUM_CTX = 2048
OLLAMA_DEFAULT_KEEP_ALIVE = "90s"
GEMINI_EMBED_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{EMBEDDING_MODEL}:embedContent"
GEMINI_BATCH_EMBED_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{EMBEDDING_MODEL}:batchEmbedContents"

SUPPORTED_EXTENSIONS = {".pdf", ".md", ".txt"}
CHUNK_TARGET_CHARS = 1000
CHUNK_OVERLAP_CHARS = 150
MAX_CONTEXT_CHARS = 14000
RRF_K = 60

# Mots vides français courants à ignorer lors de la construction de requêtes FTS5
_FR_STOPWORDS = frozenset({
    "alors", "au", "aucuns", "aussi", "autre", "avant", "avec", "avoir", "bon", "car",
    "ce", "cela", "ces", "ceux", "chaque", "ci", "comme", "comment", "dans", "des",
    "du", "dedans", "dehors", "depuis", "deux", "devrait", "doit", "donc", "dos",
    "droite", "debut", "elle", "elles", "en", "encore", "essai", "est", "et", "eu",
    "fait", "faites", "fois", "font", "force", "haut", "hors", "ici", "il", "ils",
    "je", "juste", "la", "le", "les", "leur", "la", "ma", "maintenant", "mais",
    "mes", "mine", "moins", "mon", "mot", "meme", "ni", "nommes", "notre", "nous",
    "nouveaux", "ou", "par", "parce", "parole", "pas", "personnes", "peut", "peu",
    "piece", "plupart", "pour", "pourquoi", "quand", "que", "quel", "quelle",
    "quelles", "quels", "qui", "sa", "sans", "ses", "seulement", "si", "sien",
    "son", "sont", "sous", "soyez", "sujet", "sur", "ta", "tandis", "tellement",
    "tels", "tes", "ton", "tous", "tout", "trop", "tres", "tu", "valeur", "voie",
    "voient", "vont", "votre", "vous", "vu", "ca", "etaient", "etat", "etions",
    "ete", "etre", "un", "une", "de", "d", "l", "n", "s", "c", "j", "m", "t", "y",
    "a", "me", "te", "se", "explique", "expliquer", "peux", "dis", "donne", "moi",
    "cours", "quoi", "estce", "cest", "hi", "hello", "hey", "bonjour", "bonsoir",
    "salut", "coucou", "svp", "stp", "merci", "please", "formule", "definition",
    "chapitre", "resume", "question", "aide", "aider",
})

_db_lock = threading.RLock()
_embed_lock = threading.Lock()
_indexing_state = {
    "indexing": False,
    "embedding": False,
    "lastIndexedAt": None,
    "lastError": None,
}

try:
    import numpy as _np  # type: ignore
except ImportError:
    _np = None


def _has_pymupdf():
    try:
        import pymupdf  # type: ignore
        return pymupdf
    except ImportError:
        return None


def _has_pypdf():
    try:
        import logging
        import pypdf  # type: ignore
        logging.getLogger("pypdf").setLevel(logging.ERROR)
        return pypdf
    except ImportError:
        return None


def has_pdf_extractor():
    return (_has_pymupdf() is not None) or (_has_pypdf() is not None)


def _open_db(db_path):
    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA foreign_keys=ON")
    _ensure_schema(conn)
    return conn


def _ensure_schema(conn):
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS documents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rel_path TEXT UNIQUE NOT NULL,
            subject_slug TEXT NOT NULL,
            subject_name TEXT NOT NULL,
            doc_kind TEXT NOT NULL,
            title TEXT NOT NULL,
            mtime REAL NOT NULL,
            size INTEGER NOT NULL,
            chunk_count INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            semester_id TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_documents_subject ON documents(subject_slug);

        CREATE TABLE IF NOT EXISTS chunks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            chunk_index INTEGER NOT NULL,
            page INTEGER,
            heading TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL,
            content_hash TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id);
        CREATE INDEX IF NOT EXISTS idx_chunks_hash ON chunks(content_hash);

        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
            content,
            heading,
            title,
            subject_name,
            content='chunks',
            content_rowid='id',
            tokenize='unicode61 remove_diacritics 2'
        );

        CREATE TABLE IF NOT EXISTS embeddings (
            chunk_id INTEGER PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE,
            content_hash TEXT NOT NULL,
            model TEXT NOT NULL,
            dim INTEGER NOT NULL,
            vector BLOB NOT NULL
        );

        CREATE TABLE IF NOT EXISTS rag_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
    """)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(documents)").fetchall()}
    if "semester_id" not in cols:
        conn.execute("ALTER TABLE documents ADD COLUMN semester_id TEXT NOT NULL DEFAULT ''")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_documents_semester ON documents(semester_id)")


def _set_meta(conn, key, value):
    conn.execute(
        "INSERT INTO rag_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, str(value)),
    )


def _get_meta(conn, key, default=None):
    row = conn.execute("SELECT value FROM rag_meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def _normalize_whitespace(text):
    text = str(text or "").replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _split_long_text(text, target=CHUNK_TARGET_CHARS, overlap=CHUNK_OVERLAP_CHARS):
    text = _normalize_whitespace(text)
    if not text:
        return []
    if len(text) <= target:
        return [text]

    chunks = []
    start = 0
    length = len(text)
    while start < length:
        end = min(start + target, length)
        if end < length:
            # Préfère couper sur un double saut de ligne, puis un saut de ligne, puis un point/espace
            window = text[start:end]
            cut = window.rfind("\n\n")
            if cut < int(target * 0.45):
                cut = window.rfind("\n")
            if cut < int(target * 0.45):
                cut = window.rfind(". ")
                if cut >= int(target * 0.45):
                    cut += 1
            if cut < int(target * 0.45):
                cut = window.rfind(" ")
            if cut >= int(target * 0.45):
                end = start + cut
        piece = text[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= length:
            break
        next_start = max(end - overlap, start + 1)
        start = next_start
    return chunks


def extract_markdown_chunks(text):
    """Découpe un fichier Markdown/texte par sections (#, ##, ###) puis en morceaux bornés."""
    clean = _normalize_whitespace(text)
    if not clean:
        return []
    heading_re = re.compile(r"^(#{1,4})\s+(.+?)\s*$", re.MULTILINE)
    matches = list(heading_re.finditer(clean))
    sections = []
    if not matches:
        sections.append(("", clean))
    else:
        if matches[0].start() > 0:
            preamble = clean[:matches[0].start()].strip()
            if preamble:
                sections.append(("", preamble))
        for i, m in enumerate(matches):
            heading = m.group(2).strip()
            sec_start = m.start()
            sec_end = matches[i + 1].start() if i + 1 < len(matches) else len(clean)
            body = clean[sec_start:sec_end].strip()
            if body:
                sections.append((heading, body))

    result = []
    for heading, body in sections:
        for piece in _split_long_text(body):
            result.append({"page": None, "heading": heading, "content": piece})
    return result


def extract_pdf_chunks(full_path):
    """Extrait le texte page par page d'un PDF (pymupdf prioritaire, repli pypdf)."""
    pages = []
    pymupdf = _has_pymupdf()
    if pymupdf is not None:
        doc = pymupdf.open(full_path)
        try:
            for idx, page in enumerate(doc):
                txt = page.get_text("text") or ""
                if txt.strip():
                    pages.append((idx + 1, txt))
        finally:
            doc.close()
    else:
        pypdf = _has_pypdf()
        if pypdf is None:
            return []
        reader = pypdf.PdfReader(full_path)
        for idx, page in enumerate(reader.pages):
            txt = page.extract_text() or ""
            if txt.strip():
                pages.append((idx + 1, txt))

    result = []
    for page_num, txt in pages:
        for piece in _split_long_text(txt):
            result.append({"page": page_num, "heading": f"Page {page_num}", "content": piece})
    return result


def classify_document(rel_path):
    """Détermine le type de document à partir de son chemin relatif sous S7-2026-2027/."""
    parts = [p.lower() for p in rel_path.replace("\\", "/").split("/")]
    filename = parts[-1] if parts else ""
    subdirs = parts[2:-1] if len(parts) > 3 else []
    if "notes" in subdirs:
        return "note"
    if "resumes" in subdirs:
        return "resume"
    norm_sub = " ".join(subdirs)
    if any(re.search(r"corr|solut|plan_realisation", s) for s in subdirs) or re.search(r"corrig|correction|plan_realisation|plan_de.correction", filename):
        return "correction"
    if any(s in ("td", "tds", "tp", "tps") for s in subdirs) or re.search(r"(^|[^a-z0-9])(td|tp)\s*[-_.]?\d", filename):
        return "td"
    if any(s in ("complements", "annexes", "ressources", "documents") for s in subdirs) or "complement" in norm_sub:
        return "complement"
    return "cours"


def _load_existing_subjects(repo_root):
    db_path = os.path.join(repo_root, "data", "educmaths.sqlite")
    if os.path.isfile(db_path):
        try:
            import state_store
            subjects = state_store.load_store_items(db_path, "subjects")
            if isinstance(subjects, list):
                return subjects
        except Exception:
            pass
    state_path = os.path.join(repo_root, "data", "state.json")
    if not os.path.isfile(state_path):
        return []
    try:
        with open(state_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        subjects = data.get("stores", {}).get("subjects", [])
        return subjects if isinstance(subjects, list) else []
    except Exception:
        return []


def _should_skip_dir(dirname):
    low = dirname.lower()
    return low.startswith(".") or low in importer_cours.EXERCISE_ASSET_DIRS or low in {"__pycache__", ".git", "node_modules"}


def _resolve_effective_library_and_semester(repo_root, library_dir=None, semester_id=None):
    settings_map = workspace_config.load_settings_map(repo_root)
    if library_dir and workspace_config.is_safe_library_dir(library_dir):
        eff_dir = library_dir
    elif LIBRARY_DIR_NAME != workspace_config.DEFAULT_LIBRARY_DIR and not semester_id:
        eff_dir = LIBRARY_DIR_NAME
    else:
        eff_dir = workspace_config.get_active_library_dir(
            repo_root, semester_id=semester_id, default_dir=LIBRARY_DIR_NAME, settings_map=settings_map
        )
    if semester_id:
        eff_sem = semester_id
    elif eff_dir == workspace_config.DEFAULT_LIBRARY_DIR:
        eff_sem = workspace_config.DEFAULT_SEMESTER_ID
    else:
        semesters = workspace_config.get_semesters(repo_root, settings_map=settings_map)
        matched = next((s["id"] for s in semesters if s.get("libraryDir") == eff_dir), None)
        eff_sem = matched or workspace_config.get_active_semester(repo_root, settings_map=settings_map)["id"]
    return eff_dir, eff_sem, settings_map


def _iter_library_files(repo_root, library_dir=None, semester_id=None):
    eff_dir, eff_sem, settings_map = _resolve_effective_library_and_semester(
        repo_root, library_dir=library_dir, semester_id=semester_id
    )
    library_root = os.path.join(repo_root, eff_dir)
    if not os.path.isdir(library_root):
        return
    all_subjects = _load_existing_subjects(repo_root)
    subjects = workspace_config.filter_subjects_for_semester(all_subjects, eff_sem)
    profile = workspace_config.get_workspace_profile(repo_root, settings_map=settings_map)
    use_legacy_ecc = (
        profile.get("useLegacyEccSeed", True) is not False
        and (not profile or profile.get("edtAdapter", "ecc") == "ecc" or eff_dir == workspace_config.DEFAULT_LIBRARY_DIR)
    )
    if profile and profile.get("useLegacyEccSeed") is False:
        use_legacy_ecc = False
    custom_patterns = profile.get("subjectPatterns") if isinstance(profile.get("subjectPatterns"), dict) else None
    for folder in sorted(os.listdir(library_root)):
        folder_path = os.path.join(library_root, folder)
        if not os.path.isdir(folder_path) or _should_skip_dir(folder):
            continue
        meta = importer_cours.resolve_folder_meta(
            folder, subjects, use_legacy_ecc=use_legacy_ecc, custom_patterns=custom_patterns
        )
        slug = meta["slug"]
        subject_name = meta.get("name") or folder
        for root, dirs, files in os.walk(folder_path):
            dirs[:] = sorted(d for d in dirs if not _should_skip_dir(d))
            for fname in sorted(files):
                ext = os.path.splitext(fname)[1].lower()
                if ext not in SUPPORTED_EXTENSIONS:
                    continue
                if fname.startswith(".") or fname.lower() == "readme.md":
                    continue
                full_path = os.path.join(root, fname)
                rel_path = os.path.relpath(full_path, repo_root).replace("\\", "/")
                yield {
                    "full_path": full_path,
                    "rel_path": rel_path,
                    "subject_slug": slug,
                    "subject_name": subject_name,
                    "doc_kind": classify_document(rel_path),
                    "title": os.path.splitext(fname)[0],
                    "ext": ext,
                    "semester_id": eff_sem,
                }


def _delete_document_fts(conn, doc_id):
    rows = conn.execute(
        "SELECT c.id, c.content, c.heading, d.title, d.subject_name "
        "FROM chunks c JOIN documents d ON d.id = c.doc_id WHERE c.doc_id = ?",
        (doc_id,),
    ).fetchall()
    for r in rows:
        conn.execute(
            "INSERT INTO chunks_fts(chunks_fts, rowid, content, heading, title, subject_name) "
            "VALUES('delete', ?, ?, ?, ?, ?)",
            (r["id"], r["content"], r["heading"], r["title"], r["subject_name"]),
        )


def _upsert_document_chunks(conn, item, mtime, size, chunks, stats_out=None):
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    existing = conn.execute("SELECT id FROM documents WHERE rel_path = ?", (item["rel_path"],)).fetchone()
    # Préserve les embeddings déjà calculés pour des content_hash identiques
    preserved_embeddings = {}
    if existing is not None:
        doc_id = existing["id"]
        emb_rows = conn.execute(
            "SELECT content_hash, model, dim, vector FROM embeddings WHERE chunk_id IN "
            "(SELECT id FROM chunks WHERE doc_id = ?)",
            (doc_id,),
        ).fetchall()
        for er in emb_rows:
            preserved_embeddings[er["content_hash"]] = (er["model"], er["dim"], er["vector"])
        _delete_document_fts(conn, doc_id)
        conn.execute("DELETE FROM chunks WHERE doc_id = ?", (doc_id,))
        conn.execute(
            "UPDATE documents SET subject_slug=?, subject_name=?, doc_kind=?, title=?, mtime=?, size=?, chunk_count=?, updated_at=?, semester_id=? "
            "WHERE id=?",
            (item["subject_slug"], item["subject_name"], item["doc_kind"], item["title"], mtime, size, len(chunks), now_iso, item.get("semester_id") or "", doc_id),
        )
    else:
        cur = conn.execute(
            "INSERT INTO documents(rel_path, subject_slug, subject_name, doc_kind, title, mtime, size, chunk_count, updated_at, semester_id) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (item["rel_path"], item["subject_slug"], item["subject_name"], item["doc_kind"], item["title"], mtime, size, len(chunks), now_iso, item.get("semester_id") or ""),
        )
        doc_id = cur.lastrowid

    preserved_count = 0
    for idx, ch in enumerate(chunks):
        content = ch["content"]
        heading = ch.get("heading") or ""
        page = ch.get("page")
        ch_hash = hashlib.sha256(f"{item['title']}\n{heading}\n{content}".encode("utf-8")).hexdigest()[:24]
        cur = conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, page, heading, content, content_hash) VALUES (?, ?, ?, ?, ?, ?)",
            (doc_id, idx, page, heading, content, ch_hash),
        )
        chunk_id = cur.lastrowid
        conn.execute(
            "INSERT INTO chunks_fts(rowid, content, heading, title, subject_name) VALUES (?, ?, ?, ?, ?)",
            (chunk_id, content, heading, item["title"], item["subject_name"]),
        )
        if ch_hash in preserved_embeddings:
            model, dim, vec_blob = preserved_embeddings[ch_hash]
            conn.execute(
                "INSERT INTO embeddings(chunk_id, content_hash, model, dim, vector) VALUES (?, ?, ?, ?, ?)",
                (chunk_id, ch_hash, model, dim, vec_blob),
            )
            preserved_count += 1

    if isinstance(stats_out, dict):
        stats_out["chunkCount"] = len(chunks)
        stats_out["preservedEmbeddings"] = preserved_count
        stats_out["newChunks"] = max(0, len(chunks) - preserved_count)


def _extract_item_chunks(item):
    if item["ext"] == ".pdf":
        return extract_pdf_chunks(item["full_path"])
    with open(item["full_path"], "r", encoding="utf-8", errors="replace") as f:
        return extract_markdown_chunks(f.read())


def sync_rag_index(repo_root, db_path, force=False, log=None, library_dir=None, semester_id=None):
    """Synchronise l'index RAG incrémentalement avec le dossier de bibliothèque actif/ciblé."""
    _indexing_state["indexing"] = True
    _indexing_state["lastError"] = None
    indexed = 0
    skipped = 0
    removed = 0
    errors = 0
    try:
        eff_dir, eff_sem, _settings = _resolve_effective_library_and_semester(
            repo_root, library_dir=library_dir, semester_id=semester_id
        )
        eff_prefix = eff_dir + "/"
        items = list(_iter_library_files(repo_root, library_dir=eff_dir, semester_id=eff_sem))
        seen_paths = {item["rel_path"] for item in items}

        with _db_lock:
            conn = _open_db(db_path)
            try:
                existing_docs = {
                    row["rel_path"]: (row["id"], row["mtime"], row["size"])
                    for row in conn.execute("SELECT id, rel_path, mtime, size FROM documents").fetchall()
                }
                # Supprime les fichiers disparus uniquement dans le périmètre de ce dossier de semestre
                for rel_path, (doc_id, _m, _s) in list(existing_docs.items()):
                    if rel_path.startswith(eff_prefix) and rel_path not in seen_paths:
                        _delete_document_fts(conn, doc_id)
                        conn.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
                        removed += 1
                conn.commit()
            finally:
                conn.close()

        for item in items:
            try:
                stat = os.stat(item["full_path"])
                mtime, size = float(stat.st_mtime), int(stat.st_size)
            except OSError:
                continue
            prev = existing_docs.get(item["rel_path"])
            if not force and prev is not None and abs(prev[1] - mtime) < 0.01 and prev[2] == size:
                skipped += 1
                continue
            try:
                chunks = _extract_item_chunks(item)
            except Exception as exc:
                errors += 1
                if log:
                    log(f"RAG : extraction impossible pour {item['rel_path']} ({exc})")
                continue
            with _db_lock:
                conn = _open_db(db_path)
                try:
                    _upsert_document_chunks(conn, item, mtime, size, chunks)
                    conn.commit()
                finally:
                    conn.close()
            indexed += 1

        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with _db_lock:
            conn = _open_db(db_path)
            try:
                _set_meta(conn, "last_indexed_at", now_iso)
                conn.commit()
            finally:
                conn.close()
        _indexing_state["lastIndexedAt"] = now_iso
        return {"indexed": indexed, "skipped": skipped, "removed": removed, "errors": errors, "totalFiles": len(items)}
    except Exception as exc:
        _indexing_state["lastError"] = str(exc)
        raise
    finally:
        _indexing_state["indexing"] = False


def index_single_file(repo_root, db_path, full_path, stats_out=None):
    """Réindexe un seul fichier (ex. après sauvegarde d'une note ou d'un résumé)."""
    if not os.path.isfile(full_path):
        return remove_single_file(repo_root, db_path, full_path)
    ext = os.path.splitext(full_path)[1].lower()
    if ext not in SUPPORTED_EXTENSIONS:
        return False
    rel_path = os.path.relpath(full_path, repo_root).replace("\\", "/")
    parts = rel_path.split("/")
    all_dirs = set(workspace_config.get_all_library_dirs(repo_root, default_dir=LIBRARY_DIR_NAME))
    all_dirs.add(LIBRARY_DIR_NAME)
    if len(parts) < 3 or parts[0] not in all_dirs:
        return False
    lib_dir = parts[0]
    folder = parts[1]
    settings_map = workspace_config.load_settings_map(repo_root)
    semesters = workspace_config.get_semesters(repo_root, settings_map=settings_map)
    eff_sem = next((s["id"] for s in semesters if s.get("libraryDir") == lib_dir), workspace_config.DEFAULT_SEMESTER_ID if lib_dir == LIBRARY_DIR_NAME else "")
    all_subjects = _load_existing_subjects(repo_root)
    subjects = workspace_config.filter_subjects_for_semester(all_subjects, eff_sem) if eff_sem else all_subjects
    meta = importer_cours.resolve_folder_meta(folder, subjects)
    item = {
        "full_path": full_path,
        "rel_path": rel_path,
        "subject_slug": meta["slug"],
        "subject_name": meta.get("name") or folder,
        "doc_kind": classify_document(rel_path),
        "title": os.path.splitext(os.path.basename(full_path))[0],
        "ext": ext,
        "semester_id": eff_sem,
    }
    stat = os.stat(full_path)
    chunks = _extract_item_chunks(item)
    with _db_lock:
        conn = _open_db(db_path)
        try:
            _upsert_document_chunks(conn, item, float(stat.st_mtime), int(stat.st_size), chunks, stats_out=stats_out)
            _set_meta(conn, "last_indexed_at", datetime.datetime.now(datetime.timezone.utc).isoformat())
            conn.commit()
        finally:
            conn.close()
    return True


def remove_single_file(repo_root, db_path, full_path):
    """Retire un fichier supprimé de l'index RAG."""
    rel_path = os.path.relpath(full_path, repo_root).replace("\\", "/")
    with _db_lock:
        conn = _open_db(db_path)
        try:
            row = conn.execute("SELECT id FROM documents WHERE rel_path = ?", (rel_path,)).fetchone()
            if not row:
                return False
            _delete_document_fts(conn, row["id"])
            conn.execute("DELETE FROM documents WHERE id = ?", (row["id"],))
            conn.commit()
            return True
        finally:
            conn.close()


def _pack_vector(values):
    arr = array.array("f", (float(v) for v in values))
    norm = math.sqrt(sum(v * v for v in arr)) or 1.0
    if norm > 0:
        for i in range(len(arr)):
            arr[i] /= norm
    return arr.tobytes()


def _unpack_vector(blob):
    arr = array.array("f")
    arr.frombytes(blob)
    return arr


def _cosine_dot_normalized(query_vec, blob):
    if _np is not None:
        v = _np.frombuffer(blob, dtype=_np.float32)
        if v.shape[0] != query_vec.shape[0]:
            return 0.0
        return float(_np.dot(query_vec, v))
    v = _unpack_vector(blob)
    if len(v) != len(query_vec):
        return 0.0
    return sum(a * b for a, b in zip(query_vec, v))


def _gemini_embed_query(text, api_key, timeout=20):
    payload = json.dumps({
        "model": f"models/{EMBEDDING_MODEL}",
        "content": {"parts": [{"text": text[:4000]}]},
        "taskType": "RETRIEVAL_QUERY",
        "outputDimensionality": EMBEDDING_DIM,
    }).encode("utf-8")
    url = f"{GEMINI_EMBED_URL}?key={urllib.parse.quote(api_key, safe='')}"
    req = urllib.request.Request(url, data=payload, method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    values = data.get("embedding", {}).get("values")
    if not values:
        raise ValueError("Réponse d'embedding Gemini vide")
    return values


def _gemini_batch_embed_documents(texts, api_key, timeout=45):
    requests_body = [
        {
            "model": f"models/{EMBEDDING_MODEL}",
            "content": {"parts": [{"text": t[:4000]}]},
            "taskType": "RETRIEVAL_DOCUMENT",
            "outputDimensionality": EMBEDDING_DIM,
        }
        for t in texts
    ]
    payload = json.dumps({"requests": requests_body}).encode("utf-8")
    url = f"{GEMINI_BATCH_EMBED_URL}?key={urllib.parse.quote(api_key, safe='')}"
    req = urllib.request.Request(url, data=payload, method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    embeddings = data.get("embeddings") or []
    if len(embeddings) != len(texts):
        raise ValueError(f"Nombre d'embeddings inattendu ({len(embeddings)}/{len(texts)})")
    return [item["values"] for item in embeddings]


def _model_key(provider="gemini", model_name=None):
    if provider == "ollama":
        name = (model_name or OLLAMA_EMBED_MODEL).strip()
        return name if name.startswith("ollama:") else f"ollama:{name}"
    return (model_name or EMBEDDING_MODEL).strip()


_ollama_status_cache = {}
_ollama_status_cache_lock = threading.Lock()


def clear_ollama_status_cache():
    """Vide le cache mémoire de disponibilité Ollama (utile pour les tests)."""
    with _ollama_status_cache_lock:
        _ollama_status_cache.clear()


def _ollama_list_models(base_url=OLLAMA_BASE_URL, timeout=1.5):
    """Retourne la liste des modèles Ollama installés localement, ou None si Ollama est arrêté."""
    try:
        req = urllib.request.Request(f"{base_url.rstrip('/')}/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return [m.get("name", "") for m in data.get("models", []) if isinstance(m, dict)]
    except Exception:
        return None


def _ollama_list_models_cached(base_url=OLLAMA_BASE_URL, timeout=1.5, ttl=OLLAMA_STATUS_CACHE_TTL):
    """Version mise en cache (TTL court) de `_ollama_list_models` pour éviter de marteler /api/tags."""
    key = base_url.rstrip("/")
    now = time.monotonic()
    with _ollama_status_cache_lock:
        entry = _ollama_status_cache.get(key)
        if entry is not None and (now - entry[0]) < ttl:
            return entry[1]
    models = _ollama_list_models(base_url=base_url, timeout=timeout)
    with _ollama_status_cache_lock:
        _ollama_status_cache[key] = (now, models)
    return models


def _ollama_embed_options():
    """Construit les options Ollama d'embedding (contexte adapté, limite de threads CPU optionnelle)."""
    opts = {}
    raw_ctx = str(os.environ.get("EDUCMATHS_OLLAMA_NUM_CTX", OLLAMA_DEFAULT_NUM_CTX) or "").strip()
    if raw_ctx:
        try:
            ctx = int(raw_ctx)
            if ctx > 0:
                opts["num_ctx"] = ctx
        except ValueError:
            pass
    raw_threads = str(os.environ.get("EDUCMATHS_OLLAMA_THREADS", "") or "").strip()
    if raw_threads:
        try:
            threads = int(raw_threads)
            if threads > 0:
                opts["num_thread"] = threads
        except ValueError:
            pass
    return opts


def _ollama_embed_keep_alive():
    """Durée de maintien du modèle Ollama en RAM après un embedding (libère la mémoire plus vite sur mobile)."""
    raw = str(os.environ.get("EDUCMATHS_OLLAMA_KEEP_ALIVE", OLLAMA_DEFAULT_KEEP_ALIVE) or "").strip()
    return raw or OLLAMA_DEFAULT_KEEP_ALIVE



def _ollama_has_model(models, target=OLLAMA_EMBED_MODEL):
    if not models:
        return False
    base = target.split(":")[0].lower()
    return any(m.lower() == target.lower() or m.lower().startswith(base + ":") or m.lower() == base for m in models)


def _ollama_embed_texts(texts, model=OLLAMA_EMBED_MODEL, is_query=False, base_url=OLLAMA_BASE_URL, timeout=180):
    """Appelle POST /api/embed d'Ollama en local (100 % hors-ligne, sans quota)."""
    clean_model = model[len("ollama:"):] if model.startswith("ollama:") else model
    prefix = "search_query: " if is_query else "search_document: "
    formatted = [f"{prefix}{t[:4000]}" if "nomic-embed" in clean_model.lower() else t[:4000] for t in texts]
    body = {
        "model": clean_model,
        "input": formatted,
        "keep_alive": _ollama_embed_keep_alive(),
    }
    options = _ollama_embed_options()
    if options:
        body["options"] = options
    payload = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url.rstrip('/')}/api/embed",
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    embeddings = data.get("embeddings")
    if not embeddings or len(embeddings) != len(texts):
        raise ValueError(f"Réponse Ollama /api/embed invalide ({len(embeddings or [])}/{len(texts)})")
    return embeddings


def check_ollama_embed_ready(model=OLLAMA_EMBED_MODEL, base_url=OLLAMA_BASE_URL, timeout=1.5):
    """Vérifie qu'Ollama local est accessible et dispose du modèle d'embedding."""
    models = _ollama_list_models(base_url=base_url, timeout=timeout)
    if models is None:
        return False, f"Ollama local inaccessible sur {base_url} (service arrêté ou non démarré)."
    if not _ollama_has_model(models, model):
        installed = ", ".join(models) if models else "aucun modèle installé"
        return False, f"Modèle Ollama '{model}' introuvable localement ({installed})."
    return True, None


def compute_missing_embeddings(db_path, api_key=None, max_chunks=None, log=None, provider="gemini", model_name=None):
    """Calcule et met en cache uniquement les embeddings manquants (Gemini ou Ollama local).

    Ne recalcule jamais les extraits déjà présents dans la table `embeddings` pour ce modèle :
    on peut donc relancer autant de fois que nécessaire pour reprendre exactement là où
    le calcul précédent s'était arrêté. Protégé par un verrou pour éviter deux calculs
    parallèles sur le même index.
    """
    provider = (provider or "gemini").strip().lower()
    if provider not in ("gemini", "ollama"):
        raise ValueError(f"Fournisseur d'embeddings inconnu : {provider}")
    if provider == "gemini":
        if not api_key or not api_key.strip():
            raise ValueError("Clé API Gemini requise pour calculer les embeddings Gemini.")
        api_key = api_key.strip()

    m_key = _model_key(provider, model_name)
    batch_size = OLLAMA_BATCH_SIZE if provider == "ollama" else EMBEDDING_BATCH_SIZE
    if not _embed_lock.acquire(blocking=False):
        return {
            "computed": 0,
            "remaining": 0,
            "model": m_key,
            "provider": provider,
            "error": "Une vectorisation est déjà en cours.",
            "busy": True,
        }
    _indexing_state["embedding"] = True
    computed = 0
    remaining = 0
    error_msg = None
    try:
        with _db_lock:
            conn = _open_db(db_path)
            try:
                rows = conn.execute(
                    "SELECT c.id, c.content_hash, c.heading, c.content, d.title, d.subject_name "
                    "FROM chunks c JOIN documents d ON d.id = c.doc_id "
                    "LEFT JOIN embeddings e ON e.chunk_id = c.id AND e.model = ? "
                    "WHERE e.chunk_id IS NULL ORDER BY c.id",
                    (m_key,),
                ).fetchall()
            finally:
                conn.close()

        pending = [dict(r) for r in rows]
        if max_chunks is not None:
            pending = pending[:max_chunks]

        i = 0
        cur_batch_size = batch_size
        while i < len(pending):
            batch = pending[i:i + cur_batch_size]
            texts = [
                f"{r['subject_name']} — {r['title']}\n{r['heading']}\n{r['content']}".strip()
                for r in batch
            ]
            try:
                if provider == "ollama":
                    vectors = _ollama_embed_texts(texts, model=m_key, is_query=False)
                else:
                    vectors = _gemini_batch_embed_documents(texts, api_key)
            except urllib.error.HTTPError as exc:
                error_msg = f"HTTP {exc.code}"
                if log:
                    log(f"RAG embeddings ({provider}) interrompus ({error_msg}) après {computed} extraits.")
                break
            except Exception as exc:
                if provider == "ollama" and cur_batch_size > 1 and "timed out" in str(exc).lower():
                    next_size = max(1, cur_batch_size // 2)
                    if log:
                        log(f"RAG embeddings (ollama) : lot de {cur_batch_size} expiré, nouvel essai par lots de {next_size}.")
                    cur_batch_size = next_size
                    continue
                error_msg = str(exc)
                if log:
                    log(f"RAG embeddings ({provider}) interrompus ({error_msg}) après {computed} extraits.")
                break

            inserted_in_batch = 0
            with _db_lock:
                conn = _open_db(db_path)
                try:
                    for row, vec in zip(batch, vectors):
                        blob = _pack_vector(vec)
                        # Un chunk peut avoir été supprimé/recréé par un autosave pendant
                        # le calcul Ollama : INSERT ... SELECT ignore proprement les IDs
                        # obsolètes au lieu de déclencher FOREIGN KEY constraint failed.
                        cur = conn.execute(
                            "INSERT OR REPLACE INTO embeddings(chunk_id, content_hash, model, dim, vector) "
                            "SELECT id, content_hash, ?, ?, ? FROM chunks WHERE id = ? AND content_hash = ?",
                            (m_key, len(vec), blob, row["id"], row["content_hash"]),
                        )
                        if cur.rowcount:
                            inserted_in_batch += 1
                    conn.commit()
                finally:
                    conn.close()
            computed += inserted_in_batch
            i += len(batch)
            if provider == "gemini" and i < len(pending):
                time.sleep(0.05)

        with _db_lock:
            conn = _open_db(db_path)
            try:
                remaining = conn.execute(
                    "SELECT COUNT(*) FROM chunks c LEFT JOIN embeddings e ON e.chunk_id = c.id AND e.model = ? "
                    "WHERE e.chunk_id IS NULL",
                    (m_key,),
                ).fetchone()[0]
            finally:
                conn.close()
        return {"computed": computed, "remaining": remaining, "model": m_key, "provider": provider, "error": error_msg}
    finally:
        _indexing_state["embedding"] = False
        _embed_lock.release()


def _tokenize_query(query):
    raw_tokens = re.findall(r"[0-9A-Za-zÀ-ÖØ-öø-ÿ_]{2,}", str(query or ""))
    tokens = []
    seen = set()
    for tok in raw_tokens:
        low = tok.lower()
        # Normalise les accents pour comparer aux stopwords
        ascii_low = importer_cours.normalize_ascii(low).replace(" ", "")
        if low in _FR_STOPWORDS or ascii_low in _FR_STOPWORDS:
            continue
        if low not in seen:
            seen.add(low)
            tokens.append(tok)
    if not tokens:
        tokens = [t for t in raw_tokens if len(t) >= 2][:6]
    return tokens[:12]


def _normalize_str_list(values):
    if not values:
        return []
    seen = set()
    out = []
    for item in values:
        s = str(item or "").strip()
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    return out


def _build_scope_filter(scope="all", slug=None, slugs=None, rel_paths=None, semester_id=None, library_dir=None):
    clauses = []
    params = []
    clean_slugs = _normalize_str_list(slugs)
    clean_paths = _normalize_str_list(rel_paths)

    if scope == "selection" or (scope == "subject" and (clean_slugs or clean_paths)):
        or_parts = []
        if slug and str(slug).strip() and str(slug).strip() not in clean_slugs:
            clean_slugs.append(str(slug).strip())
        if clean_slugs:
            ph = ",".join("?" for _ in clean_slugs)
            or_parts.append(f"d.subject_slug IN ({ph})")
            params.extend(clean_slugs)
        if clean_paths:
            ph = ",".join("?" for _ in clean_paths)
            or_parts.append(f"d.rel_path IN ({ph})")
            params.extend(clean_paths)
        if or_parts:
            clauses.append("(" + " OR ".join(or_parts) + ")")
        else:
            clauses.append("1=0")
    elif scope == "subject" and slug:
        clauses.append("d.subject_slug = ?")
        params.append(slug)
    if semester_id and semester_id != "all":
        if library_dir:
            clauses.append("(d.semester_id = ? OR d.rel_path LIKE ?)")
            params.extend([semester_id, f"{library_dir}/%"])
        else:
            clauses.append("d.semester_id = ?")
            params.append(semester_id)
    elif library_dir:
        clauses.append("d.rel_path LIKE ?")
        params.append(f"{library_dir}/%")
    where_sql = ("AND " + " AND ".join(clauses)) if clauses else ""
    return where_sql, params


def _bm25_search(conn, query, scope="all", slug=None, slugs=None, rel_paths=None, limit=25, semester_id=None, library_dir=None):
    tokens = _tokenize_query(query)
    if not tokens:
        return []

    where_scope, scope_params = _build_scope_filter(
        scope=scope, slug=slug, slugs=slugs, rel_paths=rel_paths,
        semester_id=semester_id, library_dir=library_dir,
    )

    def run_fts(fts_expr):
        sql = f"""
            SELECT c.id AS chunk_id, c.page, c.heading, c.content,
                   d.rel_path, d.subject_slug, d.subject_name, d.doc_kind, d.title,
                   bm25(chunks_fts, 1.0, 2.0, 2.5, 1.5) AS rank_score
            FROM chunks_fts
            JOIN chunks c ON c.id = chunks_fts.rowid
            JOIN documents d ON d.id = c.doc_id
            WHERE chunks_fts MATCH ? {where_scope}
            ORDER BY rank_score ASC
            LIMIT ?
        """
        try:
            return [dict(r) for r in conn.execute(sql, [fts_expr, *scope_params, limit]).fetchall()]
        except sqlite3.OperationalError:
            return []

    quoted = [f'"{t.replace(chr(34), "")}"' for t in tokens]
    # 1) Recherche stricte (AND)
    results = run_fts(" AND ".join(quoted)) if len(quoted) > 1 else run_fts(quoted[0])
    # 2) Élargissement progressif (OR) si peu de résultats
    if len(results) < min(limit, 8) and len(quoted) > 1:
        or_results = run_fts(" OR ".join(quoted))
        seen = {r["chunk_id"] for r in results}
        for r in or_results:
            if r["chunk_id"] not in seen:
                results.append(r)
                seen.add(r["chunk_id"])
            if len(results) >= limit:
                break
    return results


def _vector_search(conn, query_vec_raw, model_key=EMBEDDING_MODEL, scope="all", slug=None, slugs=None, rel_paths=None, limit=25, semester_id=None, library_dir=None):
    where_scope, scope_params = _build_scope_filter(
        scope=scope, slug=slug, slugs=slugs, rel_paths=rel_paths,
        semester_id=semester_id, library_dir=library_dir,
    )
    params = [model_key, *scope_params]

    rows = conn.execute(
        f"""
        SELECT e.chunk_id, e.vector, c.page, c.heading, c.content,
               d.rel_path, d.subject_slug, d.subject_name, d.doc_kind, d.title
        FROM embeddings e
        JOIN chunks c ON c.id = e.chunk_id
        JOIN documents d ON d.id = c.doc_id
        WHERE e.model = ? {where_scope}
        """,
        params,
    ).fetchall()
    if not rows:
        return []

    if _np is not None:
        q = _np.array(query_vec_raw, dtype=_np.float32)
        q_norm = float(_np.linalg.norm(q)) or 1.0
        q = q / q_norm
    else:
        q = _unpack_vector(_pack_vector(query_vec_raw))

    scored = []
    for r in rows:
        sim = _cosine_dot_normalized(q, r["vector"])
        scored.append((sim, r))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    top = []
    for sim, r in scored[:limit]:
        if sim <= 0.15:
            continue
        item = dict(r)
        item.pop("vector", None)
        item["vec_score"] = round(float(sim), 4)
        top.append(item)
    return top


def search_rag(db_path, query, scope="all", slug=None, slugs=None, rel_paths=None, top_k=8, api_key=None, use_embeddings=True, embedding_provider="auto", semester_id=None, library_dir=None):
    """Recherche hybride (BM25 + embeddings locaux Ollama ou Gemini fusionnés par RRF)."""
    query = str(query or "").strip()
    if not query:
        return {"mode": "bm25", "results": [], "query": query}
    top_k = max(1, min(int(top_k or 8), 20))
    clean_slugs = _normalize_str_list(slugs)
    clean_paths = _normalize_str_list(rel_paths)

    with _db_lock:
        conn = _open_db(db_path)
        try:
            bm25_hits = _bm25_search(
                conn, query, scope=scope, slug=slug, slugs=clean_slugs, rel_paths=clean_paths,
                limit=max(top_k * 3, 24), semester_id=semester_id, library_dir=library_dir,
            )
            vec_hits = []
            mode = "bm25"

            if use_embeddings:
                # N'active la recherche vectorielle que si les embeddings couvrent au moins 50 %
                # du périmètre interrogé : sinon, un index partiel biaiserait RRF vers le 1er PDF.
                where_scope, scope_params = _build_scope_filter(
                    scope=scope, slug=slug, slugs=clean_slugs, rel_paths=clean_paths,
                    semester_id=semester_id, library_dir=library_dir,
                )
                total_in_scope = conn.execute(
                    f"SELECT COUNT(*) FROM chunks c JOIN documents d ON d.id = c.doc_id WHERE 1=1 {where_scope}",
                    scope_params,
                ).fetchone()[0]

                candidates = []
                if embedding_provider in ("auto", "ollama"):
                    candidates.append(("ollama", _model_key("ollama")))
                if embedding_provider in ("auto", "gemini") and api_key and api_key.strip():
                    candidates.append(("gemini", _model_key("gemini")))

                for prov, m_key in candidates:
                    if total_in_scope <= 0:
                        break
                    emb_in_scope = conn.execute(
                        f"SELECT COUNT(*) FROM embeddings e JOIN chunks c ON c.id = e.chunk_id "
                        f"JOIN documents d ON d.id = c.doc_id WHERE e.model = ? {where_scope}",
                        [m_key, *scope_params],
                    ).fetchone()[0]
                    if (emb_in_scope / total_in_scope) < 0.5:
                        continue
                    try:
                        if prov == "ollama":
                            q_vec = _ollama_embed_texts([query], model=m_key, is_query=True, timeout=10)[0]
                        else:
                            q_vec = _gemini_embed_query(query, api_key.strip())
                        vec_hits = _vector_search(
                            conn, q_vec, model_key=m_key, scope=scope, slug=slug,
                            slugs=clean_slugs, rel_paths=clean_paths, limit=max(top_k * 3, 24),
                            semester_id=semester_id, library_dir=library_dir,
                        )
                        if vec_hits:
                            mode = "hybrid"
                            break
                    except Exception:
                        vec_hits = []
                        mode = "bm25"
        finally:
            conn.close()

    by_id = {}
    rrf_scores = {}

    for rank, hit in enumerate(bm25_hits, start=1):
        cid = hit["chunk_id"]
        by_id[cid] = hit
        rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (RRF_K + rank)

    for rank, hit in enumerate(vec_hits, start=1):
        cid = hit["chunk_id"]
        if cid not in by_id:
            by_id[cid] = hit
        rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (RRF_K + rank)

    ranked_ids = sorted(rrf_scores.keys(), key=lambda cid: rrf_scores[cid], reverse=True)
    is_multi = scope == "all" or len(clean_slugs) > 1 or len(clean_paths) > 1 or (bool(clean_slugs) and bool(clean_paths))
    max_per_doc = 2 if is_multi else 4
    per_doc_counts = {}
    results = []
    total_chars = 0
    for cid in ranked_ids:
        if len(results) >= top_k:
            break
        hit = by_id[cid]
        rel = hit["rel_path"]
        if per_doc_counts.get(rel, 0) >= max_per_doc:
            continue
        content = hit["content"]
        if results and total_chars + len(content) > MAX_CONTEXT_CHARS:
            continue
        per_doc_counts[rel] = per_doc_counts.get(rel, 0) + 1
        total_chars += len(content)
        page = hit.get("page")
        heading = hit.get("heading") or ""
        loc = f"p. {page}" if page else (heading if heading and heading != hit["title"] else "")
        source_label = f"{hit['subject_name']} — {hit['title']}" + (f" ({loc})" if loc else "")
        results.append({
            "chunkId": cid,
            "relPath": hit["rel_path"],
            "subjectSlug": hit["subject_slug"],
            "subjectName": hit["subject_name"],
            "docKind": hit["doc_kind"],
            "title": hit["title"],
            "page": page,
            "heading": heading,
            "sourceLabel": source_label,
            "text": content,
            "score": round(rrf_scores[cid], 5),
        })

    return {"mode": mode, "results": results, "query": query}


def get_rag_status(db_path, semester_id=None, library_dir=None):
    """Renvoie l'état courant de l'index RAG (compteurs, embeddings Gemini/Ollama, disponibilité)."""
    ollama_models = _ollama_list_models_cached()
    ollama_available = ollama_models is not None
    ollama_has_model = _ollama_has_model(ollama_models, OLLAMA_EMBED_MODEL)
    gemini_key = _model_key("gemini")
    ollama_key = _model_key("ollama")

    if not os.path.exists(db_path):
        return {
            "ready": False,
            "indexing": _indexing_state["indexing"],
            "embedding": _indexing_state["embedding"],
            "indexedFiles": 0,
            "totalChunks": 0,
            "embeddedChunks": 0,
            "embeddedByModel": {gemini_key: 0, ollama_key: 0},
            "lastIndexedAt": _indexing_state["lastIndexedAt"],
            "lastError": _indexing_state["lastError"],
            "embeddingModel": EMBEDDING_MODEL,
            "ollamaModel": OLLAMA_EMBED_MODEL,
            "ollamaAvailable": ollama_available,
            "ollamaHasModel": ollama_has_model,
            "hasPdfExtractor": has_pdf_extractor(),
            "semesterId": semester_id,
            "libraryDir": library_dir,
        }
    where_scope, scope_params = _build_scope_filter(scope="all", slug=None, semester_id=semester_id, library_dir=library_dir)
    with _db_lock:
        conn = _open_db(db_path)
        try:
            doc_count = conn.execute(f"SELECT COUNT(*) FROM documents d WHERE 1=1 {where_scope}", scope_params).fetchone()[0]
            chunk_count = conn.execute(
                f"SELECT COUNT(*) FROM chunks c JOIN documents d ON d.id = c.doc_id WHERE 1=1 {where_scope}",
                scope_params,
            ).fetchone()[0]
            gemini_count = conn.execute(
                f"SELECT COUNT(*) FROM embeddings e JOIN chunks c ON c.id = e.chunk_id "
                f"JOIN documents d ON d.id = c.doc_id WHERE e.model = ? {where_scope}",
                [gemini_key, *scope_params],
            ).fetchone()[0]
            ollama_count = conn.execute(
                f"SELECT COUNT(*) FROM embeddings e JOIN chunks c ON c.id = e.chunk_id "
                f"JOIN documents d ON d.id = c.doc_id WHERE e.model = ? {where_scope}",
                [ollama_key, *scope_params],
            ).fetchone()[0]
            last_indexed = _get_meta(conn, "last_indexed_at") or _indexing_state["lastIndexedAt"]
        finally:
            conn.close()
    return {
        "ready": doc_count > 0,
        "indexing": _indexing_state["indexing"],
        "embedding": _indexing_state["embedding"],
        "indexedFiles": doc_count,
        "totalChunks": chunk_count,
        "embeddedChunks": max(gemini_count, ollama_count),
        "embeddedByModel": {gemini_key: gemini_count, ollama_key: ollama_count},
        "lastIndexedAt": last_indexed,
        "lastError": _indexing_state["lastError"],
        "embeddingModel": EMBEDDING_MODEL,
        "ollamaModel": OLLAMA_EMBED_MODEL,
        "ollamaAvailable": ollama_available,
        "ollamaHasModel": ollama_has_model,
        "hasPdfExtractor": has_pdf_extractor(),
        "semesterId": semester_id,
        "libraryDir": library_dir,
    }


_GENERIC_HEADINGS = frozenset({
    "introduction", "conclusion", "sommaire", "table des matieres", "plan",
    "resume", "rappel", "rappels", "annexe", "annexes", "references",
    "bibliographie", "objectifs", "notes", "exercices", "exercice", "correction",
    "corrige", "definitions", "definition", "theoreme", "exemple", "exemples",
})

_KIND_STAGE = {
    "cours": 0,
    "resume": 1,
    "complement": 1,
    "note": 2,
    "td": 3,
    "correction": 4,
}


def _clean_node_label(heading, title):
    h = re.sub(r"^#+\s*", "", str(heading or "")).strip()
    h = re.sub(r"^\d+(?:\.\d+)*\s*[.)—–-]\s*", "", h).strip()
    if not h or re.match(r"^page\s+\d+$", h, re.IGNORECASE):
        return str(title or "").strip()
    norm = importer_cours.normalize_ascii(h).strip()
    if norm in _GENERIC_HEADINGS and title:
        return f"{str(title).strip()} — {h}"
    return h


def _node_key(subject_slug, label):
    return f"{subject_slug}::{importer_cours.normalize_ascii(label).strip()[:90]}"


def _mean_normalized_vector(blobs):
    if not blobs:
        return None
    if _np is not None:
        vecs = [_np.frombuffer(b, dtype=_np.float32) for b in blobs]
        dim = vecs[0].shape[0]
        compat = [v for v in vecs if v.shape[0] == dim]
        if not compat:
            return None
        avg = _np.mean(compat, axis=0)
        norm = float(_np.linalg.norm(avg)) or 1.0
        return avg / norm
    vecs = [_unpack_vector(b) for b in blobs]
    dim = len(vecs[0])
    compat = [v for v in vecs if len(v) == dim]
    if not compat:
        return None
    acc = [0.0] * dim
    for v in compat:
        for i in range(dim):
            acc[i] += v[i]
    norm = math.sqrt(sum(x * x for x in acc)) or 1.0
    return [x / norm for x in acc]


def _vec_dot(a, b):
    if a is None or b is None:
        return None
    if _np is not None and not isinstance(a, list) and not isinstance(b, list):
        if a.shape[0] != b.shape[0]:
            return None
        return float(_np.dot(a, b))
    if len(a) != len(b):
        return None
    return float(sum(float(x) * float(y) for x, y in zip(a, b)))


def _lexical_similarity(tokens_a, tokens_b):
    if not tokens_a or not tokens_b:
        return 0.0
    inter = tokens_a & tokens_b
    if not inter:
        return 0.0
    union = tokens_a | tokens_b
    jaccard = len(inter) / float(len(union))
    overlap = len(inter) / float(min(len(tokens_a), len(tokens_b)))
    return 0.65 * jaccard + 0.35 * overlap


def build_knowledge_graph(
    db_path,
    semester_id=None,
    library_dir=None,
    slug=None,
    max_nodes=48,
    similarity_threshold=None,
    max_edges_per_node=3,
):
    """Construit un graphe de connaissances et prérequis à partir de l'index RAG local.

    Utilise en priorité les embeddings déjà mis en cache (Ollama puis Gemini) et se replie
    transparentement sur une similarité lexicale BM25/mots-clés afin de fonctionner 100 % hors ligne.
    Chaque arc est justifiable par une source citée (`sourceRef`).
    """
    max_nodes = max(4, min(int(max_nodes or 48), 120))
    max_edges_per_node = max(1, min(int(max_edges_per_node or 3), 8))
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    if not os.path.exists(db_path):
        return {
            "nodes": [],
            "edges": [],
            "basis": "empty",
            "model": None,
            "totalCandidates": 0,
            "generatedAt": now_iso,
            "semesterId": semester_id,
            "slug": slug,
        }

    scope = "subject" if slug else "all"
    where_scope, scope_params = _build_scope_filter(
        scope=scope, slug=slug, semester_id=semester_id, library_dir=library_dir
    )

    with _db_lock:
        conn = _open_db(db_path)
        try:
            rows = conn.execute(
                f"""
                SELECT c.id AS chunk_id, c.chunk_index, c.page, c.heading, c.content,
                       d.id AS doc_id, d.rel_path, d.subject_slug, d.subject_name, d.doc_kind, d.title
                FROM chunks c
                JOIN documents d ON d.id = c.doc_id
                WHERE 1=1 {where_scope}
                ORDER BY d.subject_slug ASC, d.doc_kind ASC, d.rel_path ASC, c.chunk_index ASC
                """,
                scope_params,
            ).fetchall()

            if not rows:
                return {
                    "nodes": [],
                    "edges": [],
                    "basis": "empty",
                    "model": None,
                    "totalCandidates": 0,
                    "generatedAt": now_iso,
                    "semesterId": semester_id,
                    "slug": slug,
                }

            # Choisit le modèle d'embedding ayant le plus de vecteurs en cache dans le périmètre
            model_candidates = [_model_key("ollama"), _model_key("gemini")]
            chosen_model = None
            chosen_count = 0
            for m_key in model_candidates:
                cnt = conn.execute(
                    f"""
                    SELECT COUNT(*) FROM embeddings e
                    JOIN chunks c ON c.id = e.chunk_id
                    JOIN documents d ON d.id = c.doc_id
                    WHERE e.model = ? {where_scope}
                    """,
                    [m_key, *scope_params],
                ).fetchone()[0]
                if cnt > chosen_count:
                    chosen_count = cnt
                    chosen_model = m_key

            emb_by_chunk = {}
            if chosen_model and chosen_count >= 2:
                emb_rows = conn.execute(
                    f"""
                    SELECT e.chunk_id, e.vector FROM embeddings e
                    JOIN chunks c ON c.id = e.chunk_id
                    JOIN documents d ON d.id = c.doc_id
                    WHERE e.model = ? {where_scope}
                    """,
                    [chosen_model, *scope_params],
                ).fetchall()
                for er in emb_rows:
                    emb_by_chunk[er["chunk_id"]] = er["vector"]
        finally:
            conn.close()

    # Agrège les extraits par notion (titre Markdown significatif ou titre de document)
    grouped = {}
    order_counter = 0
    for r in rows:
        label = _clean_node_label(r["heading"], r["title"])
        if not label:
            continue
        key = _node_key(r["subject_slug"], label)
        node = grouped.get(key)
        if node is None:
            order_counter += 1
            page = r["page"]
            heading = r["heading"] or ""
            loc = f"p. {page}" if page else (heading if heading and heading != r["title"] else "")
            source_label = f"{r['subject_name']} — {r['title']}" + (f" ({loc})" if loc else "")
            node = {
                "id": hashlib.sha1(key.encode("utf-8")).hexdigest()[:12],
                "label": label[:84],
                "subjectSlug": r["subject_slug"],
                "subjectName": r["subject_name"],
                "docKind": r["doc_kind"],
                "title": r["title"],
                "relPath": r["rel_path"],
                "page": page,
                "heading": heading,
                "sourceLabel": source_label,
                "chunkIds": [],
                "chunkCount": 0,
                "orderIndex": order_counter,
                "_tokens": set(),
                "_embBlobs": [],
            }
            grouped[key] = node
        node["chunkIds"].append(r["chunk_id"])
        node["chunkCount"] += 1
        if len(node["_tokens"]) < 60:
            snippet = f"{label} {r['content'][:600]}"
            for tok in _tokenize_query(snippet):
                node["_tokens"].add(importer_cours.normalize_ascii(tok).strip())
        if r["chunk_id"] in emb_by_chunk and len(node["_embBlobs"]) < 8:
            node["_embBlobs"].append(emb_by_chunk[r["chunk_id"]])

    total_candidates = len(grouped)
    all_nodes = sorted(
        grouped.values(),
        key=lambda n: (-n["chunkCount"], _KIND_STAGE.get(n["docKind"], 2), n["orderIndex"]),
    )[:max_nodes]
    all_nodes.sort(key=lambda n: (n["subjectSlug"], _KIND_STAGE.get(n["docKind"], 2), n["orderIndex"]))

    for n in all_nodes:
        n["_vec"] = _mean_normalized_vector(n["_embBlobs"])
        n["hasEmbedding"] = n["_vec"] is not None

    nodes_with_emb = sum(1 for n in all_nodes if n["hasEmbedding"])
    use_embeddings_graph = nodes_with_emb >= 2
    emb_threshold = float(similarity_threshold) if similarity_threshold is not None else 0.52
    lex_threshold = float(similarity_threshold) if similarity_threshold is not None else 0.16

    edges_candidates = []
    for i in range(len(all_nodes)):
        a = all_nodes[i]
        for j in range(i + 1, len(all_nodes)):
            b = all_nodes[j]
            sim = None
            basis = "lexical"
            common_terms = []
            if use_embeddings_graph and a["_vec"] is not None and b["_vec"] is not None:
                sim = _vec_dot(a["_vec"], b["_vec"])
                if sim is not None and sim >= emb_threshold:
                    basis = "embedding"
                else:
                    sim = None
            if sim is None:
                lex = _lexical_similarity(a["_tokens"], b["_tokens"])
                if lex >= lex_threshold:
                    sim = lex
                    basis = "lexical"
                    common_terms = sorted(t for t in (a["_tokens"] & b["_tokens"]) if len(t) >= 3)[:4]
            if sim is None:
                continue

            same_subject = a["subjectSlug"] == b["subjectSlug"]
            stage_a = _KIND_STAGE.get(a["docKind"], 2)
            stage_b = _KIND_STAGE.get(b["docKind"], 2)
            # Détermine l'orientation prérequis -> s'applique à
            src, dst = a, b
            kind = "related"
            if same_subject:
                if (stage_a, a["orderIndex"]) <= (stage_b, b["orderIndex"]):
                    src, dst = a, b
                else:
                    src, dst = b, a
                if (src["docKind"] in ("cours", "resume", "complement") and dst["docKind"] in ("td", "correction", "note")) or (
                    abs(src["orderIndex"] - dst["orderIndex"]) > 0
                ):
                    kind = "prerequisite"
            else:
                # Entre matières : préfère orienter un cours/résumé vers un TD/note si applicable
                if stage_a < stage_b:
                    src, dst = a, b
                elif stage_b < stage_a:
                    src, dst = b, a

            if basis == "embedding":
                reason = (
                    f"Prérequis probable (similarité sémantique {round(sim * 100)} %)"
                    if kind == "prerequisite"
                    else f"Notion proche (similarité sémantique {round(sim * 100)} %)"
                )
            else:
                terms_hint = f" ({', '.join(common_terms)})" if common_terms else ""
                reason = (
                    f"Prérequis lexical{terms_hint}"
                    if kind == "prerequisite"
                    else f"Notions liées{terms_hint}"
                )

            edges_candidates.append({
                "source": src["id"],
                "target": dst["id"],
                "weight": round(float(sim), 4),
                "kind": kind,
                "basis": basis,
                "reason": reason,
                "sourceRef": {
                    "relPath": src["relPath"],
                    "page": src["page"],
                    "heading": src["heading"],
                    "sourceLabel": src["sourceLabel"],
                },
                "targetRef": {
                    "relPath": dst["relPath"],
                    "page": dst["page"],
                    "heading": dst["heading"],
                    "sourceLabel": dst["sourceLabel"],
                },
            })

    # Trie par poids décroissant et limite le degré par nœud pour un graphe lisible
    edges_candidates.sort(key=lambda e: (0 if e["kind"] == "prerequisite" else 1, -e["weight"]))
    degree = {}
    selected_edges = []
    for e in edges_candidates:
        d_s = degree.get(e["source"], 0)
        d_t = degree.get(e["target"], 0)
        if d_s >= max_edges_per_node or d_t >= max_edges_per_node:
            continue
        selected_edges.append(e)
        degree[e["source"]] = d_s + 1
        degree[e["target"]] = d_t + 1

    # Garantit au moins les nœuds propres sans clés privées
    clean_nodes = []
    for n in all_nodes:
        clean_nodes.append({
            "id": n["id"],
            "label": n["label"],
            "subjectSlug": n["subjectSlug"],
            "subjectName": n["subjectName"],
            "docKind": n["docKind"],
            "title": n["title"],
            "relPath": n["relPath"],
            "page": n["page"],
            "heading": n["heading"],
            "sourceLabel": n["sourceLabel"],
            "chunkCount": n["chunkCount"],
            "orderIndex": n["orderIndex"],
            "hasEmbedding": n["hasEmbedding"],
        })

    basis_used = (
        "hybrid"
        if any(e["basis"] == "embedding" for e in selected_edges) and any(e["basis"] == "lexical" for e in selected_edges)
        else ("embedding" if any(e["basis"] == "embedding" for e in selected_edges) else "lexical")
    )
    return {
        "nodes": clean_nodes,
        "edges": selected_edges,
        "basis": basis_used,
        "model": chosen_model if use_embeddings_graph else None,
        "totalCandidates": total_candidates,
        "generatedAt": now_iso,
        "semesterId": semester_id,
        "slug": slug,
    }
