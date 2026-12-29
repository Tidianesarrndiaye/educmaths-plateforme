#!/usr/bin/env python3
"""
EducMaths — serveur local avec persistance sur disque et journalisation.

Sert les fichiers du site comme `python3 -m http.server`, avec en plus :
1. Une API d'état (`/api/state`) qui lit/écrit l'état complet du site (matières,
   résumés, TDs, tests, réglages...) dans data/state.json, à la racine du projet.
2. Une API de notes (`/api/notes*`) qui stocke et sert les notes de cours sous forme
   de fichiers Markdown (.md) sous S7-2026-2027/<matière>/notes/.
3. Une synchronisation de la bibliothèque de cours (outils/importer_cours.py) : lancée à
   chaque démarrage du serveur, et à la demande via `POST /api/importer` (bouton
   « Importer les nouveaux fichiers » de la barre latérale du site).
4. Un système de journalisation complet (console + fichier de log conservé) :
   - Tous les logs sont affichés en direct dans le terminal.
   - Tous les logs sont également écrits et conservés dans data/serveur.log
     (avec rotation automatique pour préserver l'espace disque).
   - Les logs sont facilement analysables via `python3 outils/serveur.py --analyser`
     ou `python3 outils/analyser_logs.py`.

Usage :
    python3 outils/serveur.py
    # ou :
    python3 outils/serveur.py --verbose     # affiche aussi les sauvegardes d'état en console
    python3 outils/serveur.py --analyser    # affiche le rapport d'analyse des logs
"""
import argparse
import base64
import datetime
import http.server
import json
import logging
import os
import re
import shutil
import socketserver
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid

import ai_proxy  # outils/ai_proxy.py (relais NVIDIA NIM, Riva gRPC, Groq Chat & Whisper)
import importer_cours  # outils/importer_cours.py (même dossier que ce script)
import log_utils  # outils/log_utils.py (configuration et analyse des logs)
import rag_index  # outils/rag_index.py (index RAG local SQLite FTS5 + embeddings)
import search_index  # outils/search_index.py (recherche globale transversale EV-02)
import state_store  # outils/state_store.py (persistance SQLite WAL + pièces jointes sur disque)
import workspace_config  # outils/workspace_config.py (EV-09 multi-semestres / EV-10 profils)

# Quand la sortie standard n'est pas un vrai terminal (redirigée vers un fichier, lancée
# depuis certains launchers...), Python retombe sur l'encodage de la console Windows
# (cp1252 en français), qui ne sait pas écrire les emojis utilisés dans les messages
# (👉, 📊...) : ça plantait tout le serveur au démarrage avec un UnicodeEncodeError.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

HOST = "127.0.0.1"
PORT = 8743
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
_DEFAULT_REPO_ROOT = REPO_ROOT
DATA_DIR = os.path.join(REPO_ROOT, "data")
AUDIO_QUEUE_DIR = os.path.join(DATA_DIR, "audio_queue")
STATE_PATH = os.path.join(DATA_DIR, "state.json")
_DEFAULT_STATE_PATH = STATE_PATH
STATE_DB_PATH = os.path.join(DATA_DIR, "educmaths.sqlite")
_DEFAULT_STATE_DB_PATH = STATE_DB_PATH
RAG_DB_PATH = os.path.join(DATA_DIR, "rag_index.sqlite")
_DEFAULT_RAG_DB_PATH = RAG_DB_PATH
LOG_PATH = os.path.join(DATA_DIR, "serveur.log")


def _get_state_db_path(repo_root=None, state_path=None):
    """Résout le chemin de educmaths.sqlite en restant isolé si REPO_ROOT ou STATE_PATH est patché (tests)."""
    if STATE_DB_PATH != _DEFAULT_STATE_DB_PATH:
        return STATE_DB_PATH
    effective_state_path = state_path or STATE_PATH
    if state_path is not None or effective_state_path != _DEFAULT_STATE_PATH:
        return os.path.join(os.path.dirname(os.path.abspath(effective_state_path)), "educmaths.sqlite")
    effective_repo = repo_root or REPO_ROOT
    if effective_repo != _DEFAULT_REPO_ROOT:
        return os.path.join(effective_repo, "data", "educmaths.sqlite")
    return STATE_DB_PATH


def _get_rag_db_path():
    """Résout le chemin de rag_index.sqlite en restant isolé si REPO_ROOT est patché (tests)."""
    if RAG_DB_PATH != _DEFAULT_RAG_DB_PATH:
        return RAG_DB_PATH
    if REPO_ROOT != _DEFAULT_REPO_ROOT:
        return os.path.join(REPO_ROOT, "data", "rag_index.sqlite")
    return RAG_DB_PATH


CHAT_BACKUP_DIR = os.path.join(DATA_DIR, "chat_backups")
_DEFAULT_CHAT_BACKUP_DIR = CHAT_BACKUP_DIR


def _get_chat_backup_dir():
    """Résout le dossier data/chat_backups/ en restant isolé si REPO_ROOT est patché (tests)."""
    if CHAT_BACKUP_DIR != _DEFAULT_CHAT_BACKUP_DIR:
        return CHAT_BACKUP_DIR
    if REPO_ROOT != _DEFAULT_REPO_ROOT:
        return os.path.join(REPO_ROOT, "data", "chat_backups")
    return CHAT_BACKUP_DIR


CONFIG_LOCAL_PATH = os.path.join(REPO_ROOT, "js", "config.local.js")
_DEFAULT_CONFIG_LOCAL_PATH = CONFIG_LOCAL_PATH
CONFIG_KEY_PROVIDERS = ("claude", "mistral", "nvidia", "groq", "gemini")


def _get_config_local_path():
    """Résout le chemin de js/config.local.js en restant isolé si REPO_ROOT ou CONFIG_LOCAL_PATH est patché (tests)."""
    if CONFIG_LOCAL_PATH != _DEFAULT_CONFIG_LOCAL_PATH:
        return CONFIG_LOCAL_PATH
    if REPO_ROOT != _DEFAULT_REPO_ROOT:
        return os.path.join(REPO_ROOT, "js", "config.local.js")
    return CONFIG_LOCAL_PATH


def parse_config_local_keys(text):
    """Extrait les clés API de window.EM_DEFAULT_KEYS depuis le contenu de js/config.local.js."""
    keys = {p: "" for p in CONFIG_KEY_PROVIDERS}
    if not text:
        return keys
    match = re.search(r"window\.EM_DEFAULT_KEYS\s*=\s*\{([^}]*)\}", text, re.DOTALL)
    body = match.group(1) if match else text
    for provider in CONFIG_KEY_PROVIDERS:
        m = re.search(
            rf"""(?:^|[,{{\s])["']?{re.escape(provider)}["']?\s*:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')""",
            body,
        )
        if not m:
            continue
        raw = m.group(1)
        if raw.startswith('"'):
            try:
                keys[provider] = json.loads(raw).strip()
            except ValueError:
                keys[provider] = raw[1:-1].strip()
        else:
            inner = raw[1:-1]
            inner = inner.replace(r"\'", "'").replace(r"\\", "\\")
            keys[provider] = inner.strip()
    return keys


def read_config_local_keys(path=None):
    """Lit les clés API depuis js/config.local.js (retourne aussi si le fichier existe)."""
    target = path or _get_config_local_path()
    if not os.path.isfile(target):
        return False, {p: "" for p in CONFIG_KEY_PROVIDERS}
    with open(target, "r", encoding="utf-8") as f:
        return True, parse_config_local_keys(f.read())


def _render_config_local_js(keys):
    lines = [
        "/*",
        "============================================================",
        "   EducMaths — clés API locales (ignoré par Git)",
        "",
        "   Ce fichier est synchronisé dans les deux sens avec les",
        "   Réglages de la plateforme (assistant.html?tab=reglages) :",
        "   - Enregistrer dans le navigateur met à jour ce fichier.",
        "   - Modifier ce fichier puis actualiser le navigateur (ou",
        "     cliquer sur « Synchroniser » / « ↻ ») met à jour la",
        "     base locale du navigateur (IndexedDB).",
        "============================================================",
        "*/",
        "window.EM_DEFAULT_KEYS = {",
    ]
    for provider in CONFIG_KEY_PROVIDERS:
        val = str(keys.get(provider, "") or "").strip()
        lines.append(f"  {provider}: {json.dumps(val, ensure_ascii=False)},")
    lines.append("};")
    lines.append("")
    return "\n".join(lines)


def write_config_local_keys(updates, path=None):
    """Met à jour js/config.local.js de façon atomique sans jamais journaliser la valeur des clés."""
    if not isinstance(updates, dict):
        raise ValueError("Format invalide : objet JSON attendu.")
    target = path or _get_config_local_path()
    _, current = read_config_local_keys(target)
    updated_providers = []
    for provider in CONFIG_KEY_PROVIDERS:
        if provider not in updates:
            continue
        raw_val = updates.get(provider)
        val = "" if raw_val is None else str(raw_val).strip()
        if current.get(provider, "") != val:
            updated_providers.append(provider)
        current[provider] = val

    os.makedirs(os.path.dirname(os.path.abspath(target)), exist_ok=True)
    content = _render_config_local_js(current)
    tmp_path = target + ".tmp"
    with open(tmp_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    last_err = None
    for attempt in range(5):
        try:
            os.replace(tmp_path, target)
            last_err = None
            break
        except PermissionError as err:
            last_err = err
            time.sleep(0.05 * (attempt + 1))
    if last_err is not None:
        try:
            os.remove(tmp_path)
        except OSError:
            pass
        raise last_err
    return current, updated_providers


LIBRARY_DIR_NAME = "S7-2026-2027"
LIBRARY_PREFIX = LIBRARY_DIR_NAME + "/"

# Logger partagé par le serveur
logger = logging.getLogger("educmaths")
if not logger.handlers:
    logger.addHandler(logging.NullHandler())


def setup_logging(log_path=LOG_PATH, verbose=False):
    """Configure la double sortie de logs : console (terminal) + fichier conservé."""
    return log_utils.setup_logging(logger, log_path=log_path, verbose=verbose)


# Un segment de chemin (slug de matière, id de cours, nom de fichier de note) ne doit
# jamais pouvoir sortir de son dossier (pas de "..", pas de "/" ou "\") : ces valeurs
# viennent de l'URL/du corps de requête, donc potentiellement d'un client mal formé.
_SAFE_SEGMENT_RE = re.compile(r"^[^\\/\x00]+$")

# Ré-exports des constantes et utilitaires IA/audio (rétrocompatibilité tests et appelants)
NVIDIA_ENDPOINT = ai_proxy.NVIDIA_ENDPOINT
GROQ_ENDPOINT = ai_proxy.GROQ_ENDPOINT
GROQ_AUDIO_ENDPOINT = ai_proxy.GROQ_AUDIO_ENDPOINT
NVIDIA_RIVA_URI = ai_proxy.NVIDIA_RIVA_URI
NVIDIA_ASR_FUNCTION_IDS = ai_proxy.NVIDIA_ASR_FUNCTION_IDS
resolve_nvidia_asr_function_id = ai_proxy.resolve_nvidia_asr_function_id


def _safe_segment(value):
    value = (value or "").strip()
    if not value or value in (".", "..") or not _SAFE_SEGMENT_RE.match(value):
        raise ValueError(f"segment de chemin invalide : {value!r}")
    return value


def _slugify_note_title(title):
    # Retire uniquement les caractères interdits dans un nom de fichier ; garde le
    # titre lisible tel quel sinon (accents, espaces...), pour un fichier .md que
    # l'utilisateur peut aussi ouvrir/renommer à la main hors de la plateforme.
    base = re.sub(r'[\\/:*?"<>|\x00]', "", title or "").strip()
    base = re.sub(r"\s+", " ", base)
    return base or "Note sans titre"


def _unique_note_filename(dir_path, base, exclude=None):
    candidate = base + ".md"
    if candidate == exclude or not os.path.exists(os.path.join(dir_path, candidate)):
        return candidate
    i = 2
    while True:
        candidate = f"{base} ({i}).md"
        if candidate == exclude or not os.path.exists(os.path.join(dir_path, candidate)):
            return candidate
        i += 1


_library_sync_lock = threading.Lock()
_state_write_lock = threading.RLock()


def _atomic_write_bytes(path, raw_bytes, retries=8, base_delay=0.05):
    """Écrit un fichier binaire de façon atomique avec tentatives de reprise sur Windows.

    Protège la source contre toute corruption si l'écriture échoue ou si un lecteur
    (antivirus, lecteur PDF, indexeur Windows) tient brièvement un verrou.
    """
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp_path = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        with open(tmp_path, "wb") as f:
            f.write(raw_bytes)
            f.flush()
            os.fsync(f.fileno())
        for attempt in range(retries):
            try:
                os.replace(tmp_path, path)
                return
            except OSError as exc:
                winerror = getattr(exc, "winerror", None)
                is_transient_lock = isinstance(exc, PermissionError) or winerror in (5, 32)
                if not is_transient_lock or attempt == retries - 1:
                    raise
                time.sleep(base_delay * (1.5 ** attempt))
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _resolve_allowed_source_file(rel_path):
    """Valide qu'un chemin relatif cible un fichier source existant dans une bibliothèque ou data/attachments/."""
    raw = str(rel_path or "").strip()
    if not raw or "\x00" in raw:
        raise ValueError("Chemin source manquant ou invalide.")
    if raw.startswith(("/", "\\")) or re.match(r"^[a-zA-Z]:", raw):
        raise ValueError("Chemin absolu non autorisé.")
    norm = raw.replace("\\", "/")
    if norm.startswith("./"):
        norm = norm[2:]
    parts = [p for p in norm.split("/") if p]
    if not parts or any(p in (".", "..") for p in parts):
        raise ValueError("Traversée de répertoire non autorisée.")

    candidate = os.path.realpath(os.path.join(REPO_ROOT, *parts))
    all_lib_dirs = set(workspace_config.get_all_library_dirs(REPO_ROOT, default_dir=LIBRARY_DIR_NAME))
    all_lib_dirs.add(LIBRARY_DIR_NAME)

    allowed_lib_roots = [os.path.realpath(os.path.join(REPO_ROOT, d)) for d in all_lib_dirs if d]
    attachments_root = os.path.realpath(os.path.join(REPO_ROOT, "data", "attachments"))

    def _is_strictly_inside(path_val, root_val):
        try:
            common = os.path.commonpath([path_val, root_val])
        except ValueError:
            return False
        return common == root_val and path_val != root_val

    in_library = any(_is_strictly_inside(candidate, r) for r in allowed_lib_roots)
    in_attachments = _is_strictly_inside(candidate, attachments_root)
    if not (in_library or in_attachments):
        raise ValueError("Emplacement source non autorisé.")

    norm_rel = os.path.relpath(candidate, os.path.realpath(REPO_ROOT)).replace("\\", "/")
    return candidate, norm_rel, in_library


def _atomic_write_json(path, data, retries=8, base_delay=0.05):
    """Écrit un fichier JSON de façon atomique avec tentatives de reprise sur Windows.

    Sur Windows, os.replace() peut lever PermissionError (WinError 5) ou WinError 32
    si un lecteur (antivirus, indexeur Windows, autre requête) tient brièvement un
    verrou sur le fichier cible au moment du remplacement.
    """
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp_path = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        for attempt in range(retries):
            try:
                os.replace(tmp_path, path)
                return
            except OSError as exc:
                winerror = getattr(exc, "winerror", None)
                is_transient_lock = isinstance(exc, PermissionError) or winerror in (5, 32)
                if not is_transient_lock or attempt == retries - 1:
                    raise
                time.sleep(base_delay * (1.5 ** attempt))
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _resolve_library_dir(state=None, semester_id=None, library_dir=None):
    """Résout le dossier racine de bibliothèque pour un semestre donné ou le semestre actif."""
    if library_dir and workspace_config.is_safe_library_dir(library_dir):
        return library_dir
    if LIBRARY_DIR_NAME != workspace_config.DEFAULT_LIBRARY_DIR and semester_id is None:
        return LIBRARY_DIR_NAME
    settings_map = None
    if isinstance(state, dict):
        settings_map = workspace_config.settings_map_from_state(state)
    else:
        settings_map = workspace_config.load_settings_map(
            REPO_ROOT, db_path=_get_state_db_path(), state_path=STATE_PATH
        )
    return workspace_config.get_active_library_dir(
        REPO_ROOT,
        semester_id=semester_id,
        default_dir=LIBRARY_DIR_NAME,
        settings_map=settings_map,
    )


def synchroniser_bibliotheque(library_dir=None, semester_id=None, allow_empty=False, write_js=True):
    """Rescanne le dossier du semestre actif (ou demandé) et régénère js/data-library.js."""
    eff_dir = library_dir
    if eff_dir is None:
        eff_dir = _resolve_library_dir(semester_id=semester_id)
    with _library_sync_lock:
        result = importer_cours.sync_library(
            REPO_ROOT,
            log=logger.debug,
            library_dir=eff_dir,
            semester_id=semester_id,
            allow_empty=allow_empty,
            write_js=write_js,
        )
    for f in result["added"]:
        logger.info(f"Bibliothèque : nouveau fichier connecté — {f['label']} ({f['subject']}) : {f['file']}")
    return result


_rag_bg_lock = threading.Lock()
_rag_bg_running = False
_rag_bg_pending = None


def _run_ollama_auto_embed(db_path):
    """Lance la vectorisation incrémentale via Ollama local uniquement (jamais de modèle en ligne)."""
    ready, reason = rag_index.check_ollama_embed_ready()
    if not ready:
        logger.warning(
            f"Vectorisation automatique impossible : {reason} "
            "Aucun modèle en ligne n'est utilisé automatiquement ; démarrez Ollama ou lancez la vectorisation dans Réglages."
        )
        return {"ok": False, "skipped": True, "reason": reason}
    try:
        embed_res = rag_index.compute_missing_embeddings(
            db_path,
            provider="ollama",
            log=logger.info,
        )
    except Exception as exc:
        logger.warning(f"Vectorisation automatique Ollama échouée : {exc}")
        return {"ok": False, "error": str(exc)}
    if embed_res.get("busy"):
        logger.info("Vectorisation automatique Ollama différée : une vectorisation est déjà en cours.")
    elif embed_res.get("error"):
        logger.warning(
            f"Vectorisation automatique Ollama interrompue : {embed_res['error']} "
            f"({embed_res.get('computed', 0)} calculé(s), {embed_res.get('remaining', 0)} restant(s))."
        )
    elif embed_res.get("computed", 0) > 0:
        logger.info(
            f"Vectorisation automatique Ollama terminée : {embed_res['computed']} nouvel(aux) extrait(s) vectorisé(s), "
            f"{embed_res.get('remaining', 0)} restant(s)."
        )
    else:
        logger.info("Vectorisation automatique Ollama : tous les extraits sont déjà vectorisés.")
    return {"ok": not embed_res.get("error"), **embed_res}


def start_background_ollama_embed():
    """Lance uniquement la vectorisation des extraits manquants via Ollama local en arrière-plan."""
    db_path = _get_rag_db_path()

    def _worker():
        _run_ollama_auto_embed(db_path)

    t = threading.Thread(target=_worker, name="educmaths-rag-embed", daemon=True)
    t.start()
    return t


def start_background_rag_sync(force=False, library_dir=None, semester_id=None, auto_embed_ollama=True):
    """Lance une synchronisation incrémentale de l'index RAG en arrière-plan.

    Si `auto_embed_ollama` est vrai, vérifie ensuite la disponibilité d'Ollama local
    pour vectoriser uniquement les extraits manquants (sans jamais appeler de modèle en ligne).
    Les demandes reçues pendant une exécution sont regroupées dans une passe suivante.
    """
    global _rag_bg_running, _rag_bg_pending
    repo_root = REPO_ROOT
    db_path = _get_rag_db_path()
    eff_dir = library_dir if library_dir is not None else _resolve_library_dir(semester_id=semester_id)
    job = (bool(force), eff_dir, semester_id, bool(auto_embed_ollama))

    with _rag_bg_lock:
        if _rag_bg_running:
            _rag_bg_pending = job
            return None
        _rag_bg_running = True

    def _worker(initial_job):
        global _rag_bg_running, _rag_bg_pending
        current_job = initial_job
        try:
            while current_job is not None:
                cur_force, cur_dir, cur_sem, cur_embed = current_job
                try:
                    res = rag_index.sync_rag_index(
                        repo_root,
                        db_path,
                        force=cur_force,
                        log=logger.debug,
                        library_dir=cur_dir,
                        semester_id=cur_sem,
                    )
                    logger.info(
                        f"Index RAG synchronisé ({cur_dir}) : {res['indexed']} mis à jour, {res['skipped']} inchangé(s), "
                        f"{res['removed']} retiré(s) (total {res['totalFiles']} fichiers)"
                    )
                except Exception as exc:
                    logger.warning(f"Synchronisation de l'index RAG impossible : {exc}")
                else:
                    if cur_embed:
                        _run_ollama_auto_embed(db_path)
                with _rag_bg_lock:
                    if _rag_bg_pending is not None:
                        current_job = _rag_bg_pending
                        _rag_bg_pending = None
                    else:
                        current_job = None
                        _rag_bg_running = False
        finally:
            with _rag_bg_lock:
                _rag_bg_running = False

    t = threading.Thread(target=_worker, args=(job,), name="educmaths-rag-sync", daemon=True)
    t.start()
    return t


def _workspace_setup_is_complete():
    settings = workspace_config.load_settings_map(
        REPO_ROOT, db_path=_get_state_db_path(), state_path=STATE_PATH
    )
    explicit_status = settings.get("workspaceSetupComplete")
    if isinstance(explicit_status, bool):
        return explicit_status
    return bool(settings.get("workspaceProfile") and settings.get("semesters"))


def load_state():
    with _state_write_lock:
        db_path = _get_state_db_path()
        state = state_store.load_full_state(db_path, json_path=STATE_PATH, repo_root=REPO_ROOT, log=logger.info)
        if not state:
            raise ValueError("Base d'état introuvable — enregistre au moins une fois depuis la plateforme avant d'utiliser les notes")
        return state


def resolve_subject_folder_with_dir(state, slug):
    """Retourne (subject, library_dir, folder) pour une matière, dans son dossier de semestre."""
    subjects = state.get("stores", {}).get("subjects", [])
    subject = next((s for s in subjects if s.get("slug") == slug), None)
    if subject is None:
        raise ValueError(f"matière introuvable : {slug!r}")
    sem_id = workspace_config.subject_semester_id(subject)
    lib_dir = _resolve_library_dir(state=state, semester_id=sem_id)
    folders = importer_cours.subject_source_folders(subject, library_dir=lib_dir)
    for folder in folders:
        if os.path.isdir(os.path.join(REPO_ROOT, lib_dir, folder)):
            return subject, lib_dir, _safe_segment(folder)
    library_root = os.path.join(REPO_ROOT, lib_dir)
    settings_map = workspace_config.settings_map_from_state(state)
    profile = settings_map.get("workspaceProfile") if isinstance(settings_map.get("workspaceProfile"), dict) else {}
    use_legacy_ecc = profile.get("useLegacyEccSeed", True) is not False and (
        not profile or profile.get("edtAdapter", "ecc") == "ecc" or lib_dir == workspace_config.DEFAULT_LIBRARY_DIR
    )
    if os.path.isdir(library_root):
        for folder in sorted(os.listdir(library_root)):
            if not os.path.isdir(os.path.join(library_root, folder)):
                continue
            meta = importer_cours.resolve_folder_meta(folder, [subject], use_legacy_ecc=use_legacy_ecc)
            if meta["slug"] == slug:
                return subject, lib_dir, _safe_segment(folder)
    if folders:
        return subject, lib_dir, _safe_segment(folders[0])
    fallback = _slugify_note_title(subject.get("shortName") or subject.get("name") or slug)
    return subject, lib_dir, _safe_segment(fallback)


def resolve_subject_folder(state, slug):
    subject, _lib_dir, folder = resolve_subject_folder_with_dir(state, slug)
    return subject, folder


def _resolve_course_folder_and_title(slug, course_id, state=None):
    state = state if state is not None else load_state()
    subject, lib_dir, folder = resolve_subject_folder_with_dir(state, slug)
    course = next((c for c in subject.get("courses", []) if c.get("id") == course_id), None)
    if course:
        if course.get("sourceFolder"):
            folder = _safe_segment(course["sourceFolder"])
        course_title = _slugify_note_title(course.get("title") or course_id)
        return lib_dir, folder, course_title

    # Support des notes multiples rattachées aux TD/TP, Examens et Compléments (td::id, exam::id, complement::id)
    for prefix, list_key, fallback_label in (
        ("td::", "tdItems", "TD"),
        ("exam::", "examItems", "Examen"),
        ("complement::", "complementItems", "Complement"),
    ):
        if isinstance(course_id, str) and course_id.startswith(prefix):
            item_id = course_id[len(prefix):]
            items = subject.get(list_key) or []
            item = next((it for it in items if str(it.get("id")) == str(item_id)), None)
            if item and item.get("title"):
                return lib_dir, folder, _slugify_note_title(item["title"])
            return lib_dir, folder, _slugify_note_title(f"{fallback_label} {item_id}")

    course_title = _slugify_note_title(course_id)
    return lib_dir, folder, course_title


def resolve_course_notes_location(slug, course_id, state=None):
    lib_dir, folder, course_title = _resolve_course_folder_and_title(slug, course_id, state=state)
    notes_dir = os.path.join(REPO_ROOT, lib_dir, folder, "notes")
    return notes_dir, course_title


def resolve_course_resume_location(slug, course_id, state=None):
    lib_dir, folder, course_title = _resolve_course_folder_and_title(slug, course_id, state=state)
    resumes_dir = os.path.join(REPO_ROOT, lib_dir, folder, "resumes")
    return resumes_dir, f"{course_title}.md"


def _migrate_renamed_course_files(old_subjects, new_subjects, settings=None):
    """Préserve les notes .md et résumés sur disque lorsqu'un cours (ou une matière) est renommé."""
    if not old_subjects or not new_subjects:
        return 0
    old_by_slug = {
        s.get("slug"): s for s in old_subjects
        if isinstance(s, dict) and s.get("slug")
    }
    if not old_by_slug:
        return 0

    old_state = {"stores": {"subjects": list(old_subjects), "settings": list(settings or [])}}
    migrated = 0
    for new_subj in new_subjects:
        if not isinstance(new_subj, dict):
            continue
        slug = new_subj.get("slug")
        old_subj = old_by_slug.get(slug)
        if not old_subj:
            continue

        try:
            _s, lib_dir, old_folder = resolve_subject_folder_with_dir(old_state, slug)
        except ValueError:
            continue

        # Si le nom / sigle de la matière change, conserver l'ancien dossier dans libraryAliases
        # afin que la matière reste liée à son dossier sur disque (notes, assets, supports).
        old_name = (old_subj.get("shortName") or old_subj.get("name") or "").strip()
        new_name = (new_subj.get("shortName") or new_subj.get("name") or "").strip()
        if old_name and new_name and old_name != new_name and old_folder:
            aliases = list(new_subj.get("libraryAliases") or [])
            if old_folder not in aliases:
                aliases.append(old_folder)
                new_subj["libraryAliases"] = aliases

        old_courses = {
            c.get("id"): c for c in (old_subj.get("courses") or [])
            if isinstance(c, dict) and c.get("id")
        }
        for new_c in (new_subj.get("courses") or []):
            if not isinstance(new_c, dict) or not new_c.get("id"):
                continue
            old_c = old_courses.get(new_c["id"])
            if not old_c:
                continue
            old_title = _slugify_note_title(old_c.get("title") or old_c["id"])
            new_title = _slugify_note_title(new_c.get("title") or new_c["id"])
            if old_title == new_title:
                continue

            folder = _safe_segment(new_c["sourceFolder"]) if new_c.get("sourceFolder") else old_folder
            notes_dir = os.path.join(REPO_ROOT, lib_dir, folder, "notes")
            old_prefix = f"{old_title} — "
            if os.path.isdir(notes_dir):
                for fname in sorted(os.listdir(notes_dir)):
                    if not (fname.startswith(old_prefix) and fname.lower().endswith(".md")):
                        continue
                    src_path = os.path.join(notes_dir, fname)
                    if not os.path.isfile(src_path):
                        continue
                    note_suffix = fname[len(old_prefix):-3]
                    new_fname = _unique_note_filename(notes_dir, f"{new_title} — {note_suffix}", exclude=fname)
                    dst_path = os.path.join(notes_dir, new_fname)
                    try:
                        os.rename(src_path, dst_path)
                        migrated += 1
                        logger.info(f"Note renommée suite au renommage du cours : {fname} -> {new_fname}")
                        try:
                            rag_index.remove_single_file(REPO_ROOT, _get_rag_db_path(), src_path)
                            rag_index.index_single_file(REPO_ROOT, _get_rag_db_path(), dst_path)
                        except Exception:
                            pass
                    except OSError as exc:
                        logger.warning(f"Impossible de renommer la note {fname} -> {new_fname} : {exc}")

            resumes_dir = os.path.join(REPO_ROOT, lib_dir, folder, "resumes")
            old_res = os.path.join(resumes_dir, f"{old_title}.md")
            new_res = os.path.join(resumes_dir, f"{new_title}.md")
            if os.path.isfile(old_res) and not os.path.exists(new_res):
                try:
                    os.rename(old_res, new_res)
                    migrated += 1
                    logger.info(f"Résumé renommé suite au renommage du cours : {old_title}.md -> {new_title}.md")
                    try:
                        rag_index.remove_single_file(REPO_ROOT, _get_rag_db_path(), old_res)
                        rag_index.index_single_file(REPO_ROOT, _get_rag_db_path(), new_res)
                    except Exception:
                        pass
                except OSError as exc:
                    logger.warning(f"Impossible de renommer le résumé {old_title}.md -> {new_title}.md : {exc}")
    return migrated


def _normalize_uploaded_image(raw_bytes, raw_name="image.png", mime=""):
    """Détecte le format réel d'une image uploadée et convertit HEIC/HEIF en JPEG compatible navigateur."""
    allowed_exts = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
    mime_to_ext = {
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/jpg": ".jpg",
        "image/gif": ".gif",
        "image/webp": ".webp",
    }
    ext_part = os.path.splitext(os.path.basename(raw_name or ""))[1].lower()
    mime_l = str(mime or "").lower().strip()

    is_heic = (
        ext_part in (".heic", ".heif")
        or mime_l in ("image/heic", "image/heif")
        or (
            len(raw_bytes) >= 12
            and raw_bytes[4:8] == b"ftyp"
            and any(tag in raw_bytes[8:24] for tag in (b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"))
        )
    )
    if is_heic:
        try:
            import io as _io
            from PIL import Image, ImageOps
            import pillow_heif
            pillow_heif.register_heif_opener()
            with Image.open(_io.BytesIO(raw_bytes)) as img:
                img = ImageOps.exif_transpose(img)
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                out = _io.BytesIO()
                img.save(out, format="JPEG", quality=88, optimize=True)
                return out.getvalue(), ".jpg"
        except ImportError as exc:
            raise ValueError(
                "Format photo HEIC non pris en charge nativement par le navigateur : "
                "installe pillow et pillow-heif pour la conversion automatique."
            ) from exc

    # Détection par magic bytes pour éviter une extension mensongère (ex. JPEG nommé .png)
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return raw_bytes, ".png"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return raw_bytes, ".jpg"
    if raw_bytes.startswith((b"GIF87a", b"GIF89a")):
        return raw_bytes, ".gif"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return raw_bytes, ".webp"

    ext = ext_part if ext_part in allowed_exts else mime_to_ext.get(mime_l, ".png")
    return raw_bytes, ext


def sync_resumes_to_disk(state=None):
    """Matérialise en .md dans <Matière>/resumes/ les résumés non vides de la base locale sans écraser les fichiers existants."""
    if state is None:
        db_path = _get_state_db_path()
        if not os.path.exists(db_path) and not os.path.exists(STATE_PATH):
            return 0
        state = load_state()
    written = 0
    for entry in state.get("stores", {}).get("progress", []):
        if not isinstance(entry, dict):
            continue
        resume = entry.get("resume")
        text = resume.get("text") if isinstance(resume, dict) else (resume if isinstance(resume, str) else "")
        if not isinstance(text, str) or not text.strip():
            continue
        slug = entry.get("slug") or ""
        course_id = entry.get("courseId") or ""
        if (not slug or not course_id) and "::" in str(entry.get("key") or ""):
            parts = str(entry["key"]).split("::", 1)
            slug = slug or parts[0]
            course_id = course_id or parts[1]
        if not slug or not course_id:
            continue
        try:
            resumes_dir, filename = resolve_course_resume_location(
                _safe_segment(slug), _safe_segment(course_id), state=state
            )
        except ValueError:
            continue
        full = os.path.join(resumes_dir, filename)
        if os.path.exists(full):
            continue
        os.makedirs(resumes_dir, exist_ok=True)
        with open(full, "w", encoding="utf-8") as f:
            f.write(text)
        written += 1
    return written


def ensure_subject_folders(state):
    """Matérialise les matières créées sur le site dans leur dossier local."""
    for subject in state.get("stores", {}).get("subjects", []):
        if not isinstance(subject, dict) or not subject.get("slug"):
            continue
        _, lib_dir, folder = resolve_subject_folder_with_dir(state, subject["slug"])
        path = os.path.join(REPO_ROOT, lib_dir, folder)
        os.makedirs(path, exist_ok=True)
        subject["sourceFolder"] = folder
        subject["sourceFolders"] = list(dict.fromkeys([folder, *importer_cours.subject_source_folders(subject, library_dir=lib_dir)]))


# ---- Recherche globale transversale (EV-02, déléguée à outils/search_index.py) ----

invalidate_search_cache = search_index.invalidate_search_cache


def global_search(query, type_filter="all", slug_filter=None, limit=80, repo_root=None, state_path=None, semester_id=None):
    """Recherche transversale locale : matières, cours, notes .md, résumés et supports."""
    effective_repo = repo_root or REPO_ROOT
    effective_state = state_path or (STATE_PATH if effective_repo == REPO_ROOT else os.path.join(effective_repo, "data", "state.json"))
    db_path = _get_state_db_path(repo_root=effective_repo, state_path=effective_state)
    return search_index.global_search(
        query,
        type_filter=type_filter,
        slug_filter=slug_filter,
        limit=limit,
        repo_root=effective_repo,
        db_path=db_path,
        state_path=effective_state,
        semester_id=semester_id,
        log=logger.info,
    )


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=REPO_ROOT, **kwargs)

    def log_message(self, fmt, *args):
        try:
            msg = fmt % args
        except Exception:
            msg = f"{fmt} {args}"
        client_ip = self.address_string()
        log_line = f"{client_ip} - {msg}"

        # Les requêtes /api/state répétées (autosave / polling) sont enregistrées
        # en DEBUG dans le fichier de log (conservé) sans polluer la console du terminal.
        if "/api/state" in msg:
            logger.debug(log_line)
            return

        # Détection du code statut HTTP si présent
        code = None
        if len(args) >= 2:
            try:
                code = int(args[1])
            except (ValueError, TypeError):
                pass

        if code and code >= 500:
            logger.error(log_line)
        elif code and code >= 400:
            logger.warning(log_line)
        else:
            logger.info(log_line)

    def end_headers(self):
        # js/data-library.js est régénéré à chaque import (petit fichier) : jamais de cache,
        # sinon le navigateur peut resservir une ancienne bibliothèque (cache heuristique sur
        # Last-Modified, dont la précision d'une seconde donne même de faux 304).
        req_path = urllib.parse.urlsplit(self.path).path
        if req_path.endswith(("/data-library.js", "/config.local.js")):
            self.send_header("Cache-Control", "no-store")
        elif "/vendor/" in req_path:
            # Bibliothèques locales figées (KaTeX, polices, CodeMirror) : évite des
            # revalidations HTTP répétées à chaque navigation.
            self.send_header("Cache-Control", "public, max-age=604800, immutable")
        elif req_path.endswith((".js", ".css", ".html", ".svg", ".pdf")):
            # Le site évolue souvent : l'onglet doit toujours revalider (304 si inchangé)
            # plutôt que de resservir un ancien JS/CSS/logo issu du cache heuristique.
            # Idem pour les PDF : un plan régénéré sous le même nom doit remplacer l'ancien.
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        # Le navigateur réclame /favicon.ico quand un PDF est ouvert directement (un PDF ne
        # peut pas déclarer <link rel="icon">) et Chrome DevTools sonde /.well-known/appspecific/...
        # On répond 204 pour éviter des 404/WARNING inutiles dans serveur.log.
        if parsed.path in ("/favicon.ico", "/.well-known/appspecific/com.chrome.devtools.json"):
            self.send_response(204)
            self.end_headers()
            return
        if parsed.path == "/api/state":
            self._handle_get_state()
            return
        if parsed.path == "/api/notes":
            self._handle_list_notes(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/notes/read":
            self._handle_read_note(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/resumes/read":
            self._handle_read_resume(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/rag/status":
            self._handle_rag_status(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/rag/graph":
            self._handle_rag_graph(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/local/models":
            self._handle_local_models_proxy(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/voice/status":
            self._handle_voice_status()
            return
        if parsed.path == "/api/library":
            self._handle_get_library(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/search":
            self._handle_global_search(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/config/keys":
            self._handle_get_config_keys()
            return
        if parsed.path == "/api/dictation/chunks":
            self._handle_list_dictation_chunks(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/dictation/chunks/read":
            self._handle_read_dictation_chunk(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/chat/sessions/backup":
            self._handle_get_chat_sessions_backup()
            return
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/state":
            self._handle_post_state()
            return
        if parsed.path == "/api/state/item":
            self._handle_post_state_item()
            return
        if parsed.path == "/api/state/delete":
            self._handle_post_state_delete()
            return
        if parsed.path == "/api/state/batch":
            self._handle_post_state_batch()
            return
        if parsed.path == "/api/attachments/upload":
            self._handle_upload_attachment()
            return
        if parsed.path == "/api/files/replace-source":
            self._handle_replace_source()
            return
        if parsed.path == "/api/files/delete-source":
            self._handle_delete_source()
            return
        if parsed.path == "/api/subject/delete":
            self._handle_delete_subject()
            return
        if parsed.path == "/api/notes/save":
            self._handle_save_note()
            return
        if parsed.path == "/api/notes/delete":
            self._handle_delete_note()
            return
        if parsed.path == "/api/notes/upload-image":
            self._handle_upload_note_image()
            return
        if parsed.path == "/api/resumes/save":
            self._handle_save_resume()
            return
        if parsed.path == "/api/importer":
            self._handle_import_library()
            return
        if parsed.path == "/api/semesters/init-dir":
            self._handle_init_semester_dir()
            return
        if parsed.path == "/api/nvidia":
            self._handle_nvidia_proxy()
            return
        if parsed.path == "/api/nvidia/audio":
            self._handle_nvidia_audio_proxy()
            return
        if parsed.path == "/api/groq":
            self._handle_groq_proxy()
            return
        if parsed.path == "/api/groq/audio":
            self._handle_groq_audio_proxy()
            return
        if parsed.path == "/api/groq/tts":
            self._handle_groq_tts_proxy()
            return
        if parsed.path == "/api/local/chat":
            self._handle_local_chat_proxy()
            return
        if parsed.path == "/api/tts/local":
            self._handle_local_tts_proxy()
            return
        if parsed.path == "/api/asr/local":
            self._handle_local_asr_proxy()
            return
        if parsed.path == "/api/rag/search":
            self._handle_rag_search()
            return
        if parsed.path == "/api/rag/reindex":
            self._handle_rag_reindex()
            return
        if parsed.path == "/api/config/keys":
            self._handle_post_config_keys()
            return
        if parsed.path == "/api/dictation/chunks/save":
            self._handle_save_dictation_chunk()
            return
        if parsed.path == "/api/dictation/chunks/delete":
            self._handle_delete_dictation_chunk()
            return
        if parsed.path == "/api/dictation/chunks/status":
            self._handle_status_dictation_chunk()
            return
        if parsed.path == "/api/chat/sessions/backup":
            self._handle_save_chat_sessions_backup()
            return
        self.send_error(404, "Not found")

    def _relay_api_request(self, target_url, content_type, timeout=180, context_label="_relay_api_request", provider_label="API"):
        ai_proxy.relay_api_request(
            self, target_url, content_type, logger,
            timeout=timeout, context_label=context_label, provider_label=provider_label,
        )

    def _relay_nvidia_request(self, target_url, content_type, timeout=180, context_label="_handle_nvidia_proxy"):
        self._relay_api_request(
            target_url, content_type, timeout=timeout, context_label=context_label, provider_label="NVIDIA",
        )

    def _handle_get_chat_sessions_backup(self):
        """Lit la sauvegarde locale des sessions de discussion (data/chat_backups/context_sessions.json)."""
        backup_path = os.path.join(_get_chat_backup_dir(), "context_sessions.json")
        if not os.path.isfile(backup_path):
            self._send_json(200, {"exists": False, "sessions": [], "count": 0, "updatedAt": None})
            return
        try:
            with open(backup_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            sessions = data.get("sessions", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
            if not isinstance(sessions, list):
                sessions = []
            updated_at = data.get("updatedAt") if isinstance(data, dict) else None
            self._send_json(200, {
                "exists": True,
                "sessions": sessions,
                "count": len(sessions),
                "updatedAt": updated_at,
                "path": "data/chat_backups/context_sessions.json",
            })
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_get_chat_sessions_backup] Lecture impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_save_chat_sessions_backup(self):
        """Écrit de façon atomique la sauvegarde locale des sessions de discussion (avec rotation .prev.json)."""
        try:
            body = self._read_json_body()
            sessions = body.get("sessions") if isinstance(body, dict) else None
            if not isinstance(sessions, list):
                raise ValueError("Le champ 'sessions' doit être un tableau JSON.")
            allow_empty = bool(body.get("allowEmpty", False))
            cleaned = [s for s in sessions if isinstance(s, dict) and s.get("id")]
            payload_obj = {
                "version": 1,
                "app": "educmaths",
                "updatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "count": len(cleaned),
                "sessions": cleaned,
            }
            raw_bytes = json.dumps(payload_obj, ensure_ascii=False, indent=2).encode("utf-8")
            if len(raw_bytes) > 20 * 1024 * 1024:
                raise ValueError("Sauvegarde trop volumineuse (> 20 Mo).")
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_save_chat_sessions_backup] Requête invalide : {exc}")
            self._send_json(400, {"ok": False, "error": str(exc)})
            return

        backup_dir = _get_chat_backup_dir()
        os.makedirs(backup_dir, exist_ok=True)
        main_path = os.path.join(backup_dir, "context_sessions.json")
        prev_path = os.path.join(backup_dir, "context_sessions.prev.json")

        # Protège contre l'écrasement accidentel d'une sauvegarde non vide par un tableau vide
        if os.path.isfile(main_path):
            try:
                with open(main_path, "r", encoding="utf-8") as f:
                    old_data = json.load(f)
                old_sessions = old_data.get("sessions", []) if isinstance(old_data, dict) else []
                if old_sessions and not cleaned and not allow_empty:
                    self._send_json(200, {
                        "ok": True,
                        "skipped": True,
                        "reason": "Sauvegarde existante non vide préservée",
                        "count": len(old_sessions),
                    })
                    return
                if old_sessions:
                    shutil.copy2(main_path, prev_path)
            except Exception:
                pass

        tmp_path = f"{main_path}.tmp"
        try:
            with open(tmp_path, "wb") as f:
                f.write(raw_bytes)
            os.replace(tmp_path, main_path)
        except Exception as exc:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            logger.error(f"{self.address_string()} - [_handle_save_chat_sessions_backup] Écriture impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        self._send_json(200, {
            "ok": True,
            "count": len(cleaned),
            "updatedAt": payload_obj["updatedAt"],
            "size": len(raw_bytes),
            "path": "data/chat_backups/context_sessions.json",
        })

    def _handle_nvidia_proxy(self):
        self._relay_nvidia_request(NVIDIA_ENDPOINT, "application/json", timeout=180, context_label="_handle_nvidia_proxy")

    def _handle_groq_proxy(self):
        self._relay_api_request(
            GROQ_ENDPOINT, "application/json", timeout=180, context_label="_handle_groq_proxy", provider_label="Groq",
        )

    def _handle_groq_audio_proxy(self):
        ai_proxy.handle_groq_audio_proxy(self, logger)

    def _handle_nvidia_audio_proxy(self):
        ai_proxy.handle_nvidia_audio_proxy(self, logger)

    def _handle_local_models_proxy(self, query_params=None):
        ai_proxy.handle_local_models_proxy(self, logger, query_params)

    def _handle_local_chat_proxy(self):
        ai_proxy.handle_local_chat_proxy(self, logger)

    def _handle_groq_tts_proxy(self):
        ai_proxy.handle_groq_tts_proxy(self, logger)

    def _handle_voice_status(self):
        ai_proxy.handle_voice_status(self, logger)

    def _handle_local_tts_proxy(self):
        ai_proxy.handle_local_tts_proxy(self, logger)

    def _handle_local_asr_proxy(self):
        ai_proxy.handle_local_asr_proxy(self, logger)

    def _handle_get_library(self, query_params):
        semester_id = (query_params.get("semester", [""])[0] or "").strip() or None
        raw_lib_dir = (query_params.get("libraryDir", [""])[0] or "").strip() or None
        if raw_lib_dir and not workspace_config.is_safe_library_dir(raw_lib_dir):
            self._send_json(400, {"ok": False, "error": "Dossier de bibliothèque invalide"})
            return
        lib_dir = _resolve_library_dir(semester_id=semester_id, library_dir=raw_lib_dir)
        sem = workspace_config.get_active_semester(
            REPO_ROOT, semester_id=semester_id,
            db_path=_get_state_db_path(), state_path=STATE_PATH
        )
        eff_sem_id = semester_id or sem["id"]
        src_root = os.path.join(REPO_ROOT, lib_dir)
        if not os.path.isdir(src_root):
            self._send_json(200, {
                "ok": True,
                "exists": False,
                "libraryDir": lib_dir,
                "semesterId": eff_sem_id,
                "files": 0,
                "added": [],
                "library": {},
            })
            return
        try:
            result = synchroniser_bibliotheque(
                library_dir=lib_dir,
                semester_id=eff_sem_id,
                allow_empty=True,
                write_js=True,
            )
            self._send_json(200, {"ok": True, "exists": True, **result})
        except Exception as exc:
            logger.error(f"{self.address_string()} - [_handle_get_library] Erreur : {exc}", exc_info=True)
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_init_semester_dir(self):
        try:
            body = self._read_json_body()
            lib_dir = str(body.get("libraryDir") or "").strip()
            if not workspace_config.is_safe_library_dir(lib_dir):
                raise ValueError(f"Dossier de bibliothèque invalide : {lib_dir!r}")
            folders = body.get("folders") or []
            if not isinstance(folders, list):
                raise ValueError("folders doit être une liste")
            safe_folders = [_safe_segment(str(f)) for f in folders if str(f or "").strip()]
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_init_semester_dir] Corps invalide : {exc}")
            self._send_json(400, {"ok": False, "error": str(exc)})
            return

        target_root = os.path.join(REPO_ROOT, lib_dir)
        try:
            os.makedirs(target_root, exist_ok=True)
            for folder in safe_folders:
                os.makedirs(os.path.join(target_root, folder), exist_ok=True)
        except OSError as exc:
            logger.error(f"{self.address_string()} - Création dossier semestre impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        logger.info(f"{self.address_string()} - Dossier semestre initialisé : {lib_dir}/")
        self._send_json(200, {"ok": True, "libraryDir": lib_dir, "folders": safe_folders, "created": True})

    def _handle_import_library(self):
        semester_id = None
        raw_lib_dir = None
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length > 0:
                body = self._read_json_body()
                semester_id = str(body.get("semesterId") or "").strip() or None
                raw_lib_dir = str(body.get("libraryDir") or "").strip() or None
                if raw_lib_dir and not workspace_config.is_safe_library_dir(raw_lib_dir):
                    raise ValueError(f"Dossier de bibliothèque invalide : {raw_lib_dir!r}")
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_import_library] Corps invalide : {exc}")
            self._send_json(400, {"ok": False, "error": str(exc)})
            return

        eff_dir = _resolve_library_dir(semester_id=semester_id, library_dir=raw_lib_dir)
        try:
            result = synchroniser_bibliotheque(
                library_dir=eff_dir,
                semester_id=semester_id,
                allow_empty=bool(semester_id or raw_lib_dir),
            )
        except (Exception, SystemExit) as exc:
            logger.error(f"{self.address_string()} - [_handle_import_library] Échec de l'import : {exc}", exc_info=True)
            self._send_json(500, {"ok": False, "error": str(exc) or type(exc).__name__})
            return
        logger.info(f"{self.address_string()} - Import de la bibliothèque ({eff_dir}) : {len(result['added'])} nouveau(x) fichier(s) sur {result['files']}")
        invalidate_search_cache()
        start_background_rag_sync(force=False, library_dir=eff_dir, semester_id=result.get("semesterId"))
        self._send_json(200, {"ok": True, **result})

    def _handle_get_state(self):
        with _state_write_lock:
            db_path = _get_state_db_path()
            state = state_store.load_full_state(db_path, json_path=STATE_PATH, repo_root=REPO_ROOT, log=logger.info)
        self._send_json(200, state if state else {})

    def _handle_delete_subject(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length) if length else b""
            payload = json.loads(raw.decode("utf-8")) if raw else {}
            slug = _safe_segment(payload.get("slug"))
            folders = payload.get("folders") or []
            if not isinstance(folders, list):
                raise ValueError("folders doit être une liste")
            req_sem_id = str(payload.get("semesterId") or "").strip() or None
            req_lib_dir = str(payload.get("libraryDir") or "").strip() or None
            if req_lib_dir and not workspace_config.is_safe_library_dir(req_lib_dir):
                raise ValueError("libraryDir invalide")
        except (Exception, ValueError) as exc:
            logger.warning(f"{self.address_string()} - [_handle_delete_subject] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        removed = []
        lib_dir = req_lib_dir or _resolve_library_dir(semester_id=req_sem_id)
        try:
            with _state_write_lock:
                db_path = _get_state_db_path()
                state = state_store.load_full_state(db_path, json_path=STATE_PATH, repo_root=REPO_ROOT, log=logger.info) or {"stores": {"subjects": []}}
                deleted_target = next(
                    (s for s in state.get("stores", {}).get("subjects", []) if s.get("slug") == slug),
                    None,
                )
                if deleted_target and not req_lib_dir:
                    eff_sem_id = req_sem_id or workspace_config.subject_semester_id(deleted_target)
                    lib_dir = _resolve_library_dir(state=state, semester_id=eff_sem_id)
                remaining_subjects = [
                    subject for subject in state.get("stores", {}).get("subjects", [])
                    if subject.get("slug") != slug
                    and _resolve_library_dir(state=state, semester_id=workspace_config.subject_semester_id(subject)) == lib_dir
                ]
                shared_folders = set()
                for subject in remaining_subjects:
                    shared_folders.update(importer_cours.subject_source_folders(subject, library_dir=lib_dir))

                library_root = os.path.join(REPO_ROOT, lib_dir)
                for folder in dict.fromkeys(folders):
                    folder = _safe_segment(folder)
                    if folder in shared_folders:
                        continue
                    path = os.path.realpath(os.path.join(library_root, folder))
                    if os.path.commonpath([os.path.realpath(library_root), path]) != os.path.realpath(library_root):
                        continue
                    if os.path.isdir(path):
                        shutil.rmtree(path)
                        removed.append(folder)
        except (OSError, ValueError) as exc:
            logger.error(f"{self.address_string()} - Suppression du dossier de matière impossible : {exc}", exc_info=True)
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        try:
            synchroniser_bibliotheque(library_dir=lib_dir, semester_id=req_sem_id, allow_empty=True)
        except (Exception, SystemExit) as exc:
            logger.warning(f"{self.address_string()} - Resynchronisation après suppression impossible : {exc}")

        logger.info(f"{self.address_string()} - Matière supprimée : {slug}; dossiers retirés : {', '.join(removed) or 'aucun'}")
        invalidate_search_cache()
        start_background_rag_sync(force=False, library_dir=lib_dir, semester_id=req_sem_id, auto_embed_ollama=True)
        self._send_json(200, {"ok": True, "removed": removed})

    def _handle_post_state(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length) if length else b""
            dump = json.loads(raw.decode("utf-8")) if raw else {}
            if not isinstance(dump, dict) or dump.get("_app") != "educmaths":
                raise ValueError("format inattendu (dump._app != 'educmaths')")
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_post_state] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        try:
            with _state_write_lock, _library_sync_lock:
                db_path = _get_state_db_path()
                old_subjects = state_store.load_store_items(db_path, "subjects") if os.path.exists(db_path) else []
                stores = dump.get("stores") if isinstance(dump.get("stores"), dict) else {}
                _migrate_renamed_course_files(old_subjects, stores.get("subjects") or [], stores.get("settings") or [])
                ensure_subject_folders(dump)
                state_store.save_full_state(db_path, dump, repo_root=REPO_ROOT)
        except (OSError, ValueError) as exc:
            logger.error(f"{self.address_string()} - Sauvegarde impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        logger.debug(f"{self.address_string()} - État complet persisté dans SQLite ({length} octets reçus)")
        invalidate_search_cache()
        self.send_response(204)
        self.end_headers()

    def _handle_post_state_item(self):
        try:
            body = self._read_json_body()
            store = str(body.get("store") or "").strip()
            value = body.get("value")
            key = body.get("key")
            if store not in state_store.STORE_KEY_PATHS or not isinstance(value, dict):
                raise ValueError("store ou value invalide")
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_post_state_item] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        try:
            with _state_write_lock, _library_sync_lock:
                db_path = _get_state_db_path()
                if store == "subjects":
                    # Charge l'ancien état pour migrer les notes/résumés en cas de renommage de cours/matière
                    old_subjects = state_store.load_store_items(db_path, "subjects") if os.path.exists(db_path) else []
                    existing_settings = state_store.load_store_items(db_path, "settings") if os.path.exists(db_path) else []
                    _migrate_renamed_course_files(old_subjects, [value], existing_settings)
                    ensure_subject_folders({"stores": {"subjects": [value], "settings": existing_settings}})
                cleaned_val, extracted = state_store.put_item(db_path, store, value, key=key, repo_root=REPO_ROOT)
        except (OSError, ValueError) as exc:
            logger.error(f"{self.address_string()} - Sauvegarde unitaire impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        invalidate_search_cache()
        self._send_json(200, {"ok": True, "value": cleaned_val, "extractedAttachments": extracted})

    def _handle_post_state_delete(self):
        try:
            body = self._read_json_body()
            store = str(body.get("store") or "").strip()
            key = body.get("key")
            if store not in state_store.STORE_KEY_PATHS or key is None or str(key) == "":
                raise ValueError("store ou key invalide")
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_post_state_delete] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        try:
            with _state_write_lock:
                db_path = _get_state_db_path()
                state_store.delete_item(db_path, store, key)
        except (OSError, ValueError) as exc:
            logger.error(f"{self.address_string()} - Suppression unitaire impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        invalidate_search_cache()
        self.send_response(204)
        self.end_headers()

    def _handle_post_state_batch(self):
        try:
            body = self._read_json_body()
            changes = body.get("changes")
            if not isinstance(changes, list):
                raise ValueError("changes doit être une liste")
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_post_state_batch] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        try:
            with _state_write_lock, _library_sync_lock:
                subject_values = [
                    c["value"] for c in changes
                    if isinstance(c, dict) and not c.get("delete") and c.get("store") == "subjects" and isinstance(c.get("value"), dict)
                ]
                if subject_values:
                    db_path = _get_state_db_path()
                    old_subjects = state_store.load_store_items(db_path, "subjects") if os.path.exists(db_path) else []
                    existing_settings = [
                        c["value"] for c in changes
                        if isinstance(c, dict) and not c.get("delete") and c.get("store") == "settings" and isinstance(c.get("value"), dict)
                    ]
                    if not existing_settings and os.path.exists(db_path):
                        existing_settings = state_store.load_store_items(db_path, "settings")
                    _migrate_renamed_course_files(old_subjects, subject_values, existing_settings)
                    ensure_subject_folders({"stores": {"subjects": subject_values, "settings": existing_settings}})
                db_path = _get_state_db_path()
                extracted = state_store.apply_batch(db_path, changes, repo_root=REPO_ROOT)
        except (OSError, ValueError) as exc:
            logger.error(f"{self.address_string()} - Sauvegarde par lot impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        invalidate_search_cache()
        self._send_json(200, {"ok": True, "extractedAttachments": extracted})

    def _handle_upload_attachment(self):
        """Enregistre une pièce jointe binaire (TD, PDF, image) sous data/attachments/<slug>/<course>/."""
        try:
            body = self._read_json_body()
            slug = _safe_segment(body.get("slug") or "general")
            course = _safe_segment(body.get("course") or "commun")
            filename = str(body.get("filename") or "piece_jointe").strip()
            mime = str(body.get("mime") or "application/octet-stream").strip()
            data_b64 = body.get("dataBase64") or ""
            if not data_b64:
                raise ValueError("dataBase64 manquant")
            raw_bytes = base64.b64decode(data_b64)
            rel_path, size = state_store.save_attachment_bytes(
                REPO_ROOT, slug=slug, course_id=course, filename=filename, raw_bytes=raw_bytes, mime=mime
            )
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_upload_attachment] Requête invalide : {exc}")
            self._send_json(400, {"ok": False, "error": str(exc)})
            return

        logger.info(f"{self.address_string()} - Pièce jointe enregistrée sur disque : {rel_path} ({size} octets)")
        self._send_json(200, {"ok": True, "file": rel_path, "size": size, "name": filename, "mime": mime})

    def _handle_replace_source(self):
        """Remplace de façon atomique un fichier source existant (ex. PDF surligné) et réindexe RAG/recherche."""
        try:
            body = self._read_json_body()
            rel_path = str(body.get("relPath") or "").strip()
            data_b64 = body.get("dataBase64") or ""
            filename = str(body.get("filename") or "").strip()
            if not rel_path:
                raise ValueError("Chemin source (relPath) manquant.")
            if not data_b64:
                raise ValueError("Contenu du fichier (dataBase64) manquant.")
            target_path, norm_rel, in_library = _resolve_allowed_source_file(rel_path)
        except ValueError as exc:
            logger.warning(f"{self.address_string()} - [_handle_replace_source] Requête refusée : {exc}")
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_replace_source] Corps invalide : {exc}")
            self._send_json(400, {"ok": False, "error": f"Corps invalide : {exc}"})
            return

        if not os.path.isfile(target_path):
            self._send_json(404, {"ok": False, "error": "Fichier source introuvable sur le disque."})
            return

        target_ext = os.path.splitext(target_path)[1].lower()
        if filename:
            new_ext = os.path.splitext(os.path.basename(filename))[1].lower()
            equiv = {".jpg": ".jpeg", ".jpeg": ".jpeg"}
            if new_ext and equiv.get(new_ext, new_ext) != equiv.get(target_ext, target_ext):
                self._send_json(400, {
                    "ok": False,
                    "error": f"Extension incompatible : attendu « {target_ext or 'aucune'} », reçu « {new_ext} ».",
                })
                return

        try:
            raw_bytes = base64.b64decode(data_b64, validate=True)
        except Exception:
            self._send_json(400, {"ok": False, "error": "Encodage base64 invalide."})
            return

        if not raw_bytes:
            self._send_json(400, {"ok": False, "error": "Le fichier de remplacement est vide."})
            return
        if len(raw_bytes) > state_store.MAX_ATTACHMENT_BYTES:
            self._send_json(413, {"ok": False, "error": "Fichier trop volumineux (max 50 Mo)."})
            return
        if target_ext == ".pdf" and b"%PDF-" not in raw_bytes[:1024]:
            self._send_json(400, {"ok": False, "error": "Le fichier fourni n'est pas un PDF valide (en-tête %PDF- absent)."})
            return

        old_size = os.path.getsize(target_path)
        try:
            _atomic_write_bytes(target_path, raw_bytes)
        except OSError as exc:
            logger.error(f"{self.address_string()} - [_handle_replace_source] Écriture impossible pour {norm_rel} : {exc}")
            self._send_json(500, {"ok": False, "error": f"Impossible de remplacer le fichier (verrouillé ou en lecture seule ?) : {exc}"})
            return

        invalidate_search_cache()

        rag_info = {
            "supported": bool(in_library and target_ext in rag_index.SUPPORTED_EXTENSIONS),
            "indexed": False,
            "chunkCount": 0,
            "preservedEmbeddings": 0,
            "newChunks": 0,
            "embeddingStarted": False,
        }
        if rag_info["supported"]:
            rag_stats = {}
            try:
                indexed = rag_index.index_single_file(REPO_ROOT, _get_rag_db_path(), target_path, stats_out=rag_stats)
                rag_info["indexed"] = bool(indexed)
                rag_info["chunkCount"] = int(rag_stats.get("chunkCount", 0))
                rag_info["preservedEmbeddings"] = int(rag_stats.get("preservedEmbeddings", 0))
                rag_info["newChunks"] = int(rag_stats.get("newChunks", 0))
                if indexed and rag_info["newChunks"] > 0:
                    start_background_ollama_embed()
                    rag_info["embeddingStarted"] = True
            except Exception as exc:
                rag_info["error"] = str(exc)
                logger.warning(f"{self.address_string()} - [_handle_replace_source] Réindexation RAG échouée pour {norm_rel} : {exc}")

        stat = os.stat(target_path)
        logger.info(
            f"{self.address_string()} - Source remplacée : {norm_rel} "
            f"({old_size} -> {stat.st_size} octets, RAG indexed={rag_info['indexed']}, "
            f"chunks={rag_info['chunkCount']}, preserved={rag_info['preservedEmbeddings']}, new={rag_info['newChunks']})"
        )
        self._send_json(200, {
            "ok": True,
            "file": norm_rel,
            "size": stat.st_size,
            "oldSize": old_size,
            "mtime": stat.st_mtime,
            "updatedAt": datetime.datetime.fromtimestamp(stat.st_mtime, tz=datetime.timezone.utc).isoformat(),
            "rag": rag_info,
        })

    def _handle_delete_source(self):
        """Supprime un fichier source autorisé sur le disque, nettoie RAG/recherche et resynchronise la bibliothèque."""
        try:
            body = self._read_json_body()
            rel_path = str(body.get("relPath") or "").strip()
            if not rel_path:
                raise ValueError("Chemin source (relPath) manquant.")
            target_path, norm_rel, in_library = _resolve_allowed_source_file(rel_path)
        except ValueError as exc:
            logger.warning(f"{self.address_string()} - [_handle_delete_source] Requête refusée : {exc}")
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_delete_source] Corps invalide : {exc}")
            self._send_json(400, {"ok": False, "error": f"Corps invalide : {exc}"})
            return

        deleted_from_disk = False
        already_missing = not os.path.exists(target_path)
        if not already_missing:
            if os.path.isdir(target_path):
                self._send_json(400, {"ok": False, "error": "La cible est un dossier, pas un fichier."})
                return
            try:
                os.remove(target_path)
                deleted_from_disk = True
            except OSError as exc:
                logger.error(f"{self.address_string()} - [_handle_delete_source] Suppression impossible pour {norm_rel} : {exc}")
                self._send_json(500, {"ok": False, "error": f"Impossible de supprimer le fichier : {exc}"})
                return

        pruned_dirs = []
        if in_library:
            parts = norm_rel.split("/")
            # Ne remonte jamais plus haut que <lib_dir>/<matière>/<section>/ (ex. TDs/, Cours/, Examens/, Compléments/)
            if len(parts) >= 5:
                section_root = os.path.realpath(os.path.join(REPO_ROOT, parts[0], parts[1], parts[2]))
                cur_dir = os.path.realpath(os.path.dirname(target_path))
                while cur_dir != section_root:
                    try:
                        if os.path.commonpath([cur_dir, section_root]) != section_root:
                            break
                        if not os.path.isdir(cur_dir) or os.listdir(cur_dir):
                            break
                        os.rmdir(cur_dir)
                        pruned_dirs.append(os.path.relpath(cur_dir, os.path.realpath(REPO_ROOT)).replace("\\", "/"))
                        cur_dir = os.path.dirname(cur_dir)
                    except OSError:
                        break

        invalidate_search_cache()
        rag_removed = False
        if in_library:
            try:
                rag_removed = bool(rag_index.remove_single_file(REPO_ROOT, _get_rag_db_path(), target_path))
            except Exception as exc:
                logger.warning(f"{self.address_string()} - [_handle_delete_source] Nettoyage RAG échoué pour {norm_rel} : {exc}")

        library_synced = False
        if in_library:
            lib_dir = norm_rel.split("/", 1)[0] if "/" in norm_rel else LIBRARY_DIR_NAME
            try:
                importer_cours.sync_library(REPO_ROOT, log=lambda _m: None, library_dir=lib_dir, allow_empty=True)
                library_synced = True
            except Exception as exc:
                logger.warning(f"{self.address_string()} - [_handle_delete_source] Resynchro bibliothèque échouée : {exc}")

        logger.info(
            f"{self.address_string()} - Source supprimée : {norm_rel} "
            f"(deleted={deleted_from_disk}, already_missing={already_missing}, pruned_dirs={len(pruned_dirs)}, "
            f"rag_removed={rag_removed}, synced={library_synced})"
        )
        self._send_json(200, {
            "ok": True,
            "file": norm_rel,
            "deletedFromDisk": deleted_from_disk,
            "alreadyMissing": already_missing,
            "prunedDirs": pruned_dirs,
            "ragRemoved": rag_removed,
            "librarySynced": library_synced,
        })

    def _handle_get_config_keys(self):
        try:
            exists, keys = read_config_local_keys()
            self._send_json(200, {"ok": True, "exists": exists, "keys": keys})
        except Exception as exc:
            logger.error(f"{self.address_string()} - Lecture js/config.local.js impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_post_config_keys(self):
        try:
            body = self._read_json_body()
            updates = body.get("keys") if isinstance(body, dict) and isinstance(body.get("keys"), dict) else body
            if not isinstance(updates, dict):
                self._send_json(400, {"ok": False, "error": "Champ 'keys' attendu."})
                return
            keys, updated = write_config_local_keys(updates)
            if updated:
                logger.info(f"{self.address_string()} - Clés API synchronisées dans js/config.local.js : {', '.join(updated)}")
            self._send_json(200, {"ok": True, "keys": keys, "updated": updated})
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
        except Exception as exc:
            logger.error(f"{self.address_string()} - Écriture js/config.local.js impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _send_json(self, status, obj):
        payload = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            # Client déconnecté / requête annulée (ex. AbortController pendant la saisie)
            logger.debug(f"{self.address_string()} - Réponse annulée par le client (HTTP {status})")

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b""
        return json.loads(raw.decode("utf-8")) if raw else {}

    def _course_from(self, params_or_body):
        return self._resolve_from(params_or_body, resolve_course_notes_location)

    def _resume_from(self, params_or_body):
        return self._resolve_from(params_or_body, resolve_course_resume_location)

    def _resolve_from(self, params_or_body, resolver):
        def get(name):
            v = params_or_body.get(name, "")
            return v[0] if isinstance(v, list) else v
        slug = _safe_segment(get("slug"))
        course = _safe_segment(get("course"))
        return resolver(slug, course)

    # ---- Notes de cours : chaque note est un simple fichier .md dans le dossier de
    # la matière concernée, sous S7-2026-2027/<dossier matière>/notes/, nommé
    # "<Titre du cours> — <Titre de la note>.md" pour qu'on puisse les distinguer et
    # les retrouver facilement même hors de la plateforme. ----

    def _handle_list_notes(self, query):
        try:
            dir_path, course_title = self._course_from(query)
        except ValueError as exc:
            logger.warning(f"{self.address_string()} - [_handle_list_notes] Paramètres invalides : {exc}")
            self.send_error(400, str(exc))
            return
        prefix = f"{course_title} — "
        notes = []
        if os.path.isdir(dir_path):
            for name in os.listdir(dir_path):
                if not (name.startswith(prefix) and name.lower().endswith(".md")):
                    continue
                full = os.path.join(dir_path, name)
                if not os.path.isfile(full):
                    continue
                stat = os.stat(full)
                notes.append({
                    "name": name,
                    "title": name[len(prefix):-3],
                    "updatedAt": datetime.datetime.fromtimestamp(stat.st_mtime).isoformat(),
                    "size": stat.st_size,
                })
        notes.sort(key=lambda n: n["updatedAt"], reverse=True)
        logger.debug(f"{self.address_string()} - {len(notes)} note(s) listée(s) pour {course_title}")
        self._send_json(200, notes)

    def _handle_read_note(self, query):
        try:
            dir_path, course_title = self._course_from(query)
            name = _safe_segment(query.get("name", [""])[0])
        except ValueError as exc:
            logger.warning(f"{self.address_string()} - [_handle_read_note] Paramètres invalides : {exc}")
            self.send_error(400, str(exc))
            return
        full = os.path.join(dir_path, name)
        if not os.path.isfile(full):
            logger.warning(f"{self.address_string()} - Note introuvable : {full}")
            self.send_error(404, "Note introuvable")
            return
        with open(full, "r", encoding="utf-8") as f:
            text = f.read()
        prefix = f"{course_title} — "
        title = name[len(prefix):-3] if name.startswith(prefix) and name.lower().endswith(".md") else name
        logger.debug(f"{self.address_string()} - Note lue : {name}")
        self._send_json(200, {"name": name, "title": title, "text": text})

    def _handle_save_note(self):
        try:
            body = self._read_json_body()
            dir_path, course_title = self._course_from(body)
            note_title = _slugify_note_title(body.get("title") or "")
            text = body.get("text") or ""
            old_name = body.get("name") or None
            if old_name:
                old_name = _safe_segment(old_name)
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_save_note] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        os.makedirs(dir_path, exist_ok=True)
        base = f"{course_title} — {note_title}"
        old_path = os.path.join(dir_path, old_name) if old_name else None
        desired_name = old_name if old_name and old_name[:-3] == base else _unique_note_filename(dir_path, base, exclude=old_name)

        if old_path and os.path.exists(old_path) and desired_name != old_name:
            new_path = os.path.join(dir_path, desired_name)
            os.rename(old_path, new_path)
            logger.info(f"{self.address_string()} - Note renommée : {old_name} -> {desired_name}")
            try:
                rag_index.remove_single_file(REPO_ROOT, _get_rag_db_path(), old_path)
            except Exception:
                pass

        final_path = os.path.join(dir_path, desired_name)
        with open(final_path, "w", encoding="utf-8") as f:
            f.write(text)
        try:
            rag_index.index_single_file(REPO_ROOT, _get_rag_db_path(), final_path)
            start_background_ollama_embed()
        except Exception:
            pass

        stat = os.stat(final_path)
        invalidate_search_cache()
        logger.info(f"{self.address_string()} - Note enregistrée : {desired_name} ({stat.st_size} octets)")
        self._send_json(200, {
            "name": desired_name,
            "title": desired_name[len(f"{course_title} — "):-3],
            "updatedAt": datetime.datetime.fromtimestamp(stat.st_mtime).isoformat(),
        })

    def _handle_delete_note(self):
        try:
            body = self._read_json_body()
            dir_path, _course_title = self._course_from(body)
            name = _safe_segment(body.get("name") or "")
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_delete_note] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return
        full = os.path.join(dir_path, name)
        if os.path.isfile(full):
            os.remove(full)
            logger.info(f"{self.address_string()} - Note supprimée : {name}")
            try:
                rag_index.remove_single_file(REPO_ROOT, _get_rag_db_path(), full)
            except Exception:
                pass
            invalidate_search_cache()
        self.send_response(204)
        self.end_headers()

    def _handle_upload_note_image(self):
        """Enregistre une image jointe à une note dans <Bibliothèque>/<Matière>/notes/assets/."""
        try:
            body = self._read_json_body()
            dir_path, _course_title = self._course_from(body)
            data_b64 = body.get("dataBase64") or ""
            if not data_b64:
                raise ValueError("dataBase64 manquant")
            raw_bytes = base64.b64decode(data_b64)
            if len(raw_bytes) > 15 * 1024 * 1024:
                raise ValueError("Image trop volumineuse (> 15 Mo)")
            mime = str(body.get("mime") or "").lower().strip()
            raw_name = str(body.get("filename") or "image.png").strip()
            raw_bytes, ext = _normalize_uploaded_image(raw_bytes, raw_name=raw_name, mime=mime)
            base_part = os.path.splitext(os.path.basename(raw_name))[0]
            safe_base = _slugify_note_title(base_part) or "image"
            safe_base = safe_base[:80]
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_upload_note_image] Requête invalide : {exc}")
            self.send_error(400, f"Image invalide : {exc}")
            return

        assets_dir = os.path.join(dir_path, "assets")
        os.makedirs(assets_dir, exist_ok=True)
        candidate = f"{safe_base}{ext}"
        idx = 2
        while os.path.exists(os.path.join(assets_dir, candidate)):
            candidate = f"{safe_base} ({idx}){ext}"
            idx += 1

        final_path = os.path.join(assets_dir, candidate)
        with open(final_path, "wb") as f:
            f.write(raw_bytes)

        rel_url = os.path.relpath(final_path, REPO_ROOT).replace("\\", "/")
        logger.info(f"{self.address_string()} - Image de note enregistrée : {rel_url} ({len(raw_bytes)} octets)")
        self._send_json(200, {"ok": True, "url": rel_url, "name": candidate, "size": len(raw_bytes)})

    _AUDIO_CHUNK_ID_RE = re.compile(r"^chunk_[a-zA-Z0-9_-]{4,64}$")
    _AUDIO_CHUNK_EXT_BY_MIME = {
        "audio/webm": ".webm",
        "audio/ogg": ".ogg",
        "audio/mp4": ".mp4",
        "audio/wav": ".wav",
        "audio/x-wav": ".wav",
        "audio/mpeg": ".mp3",
        "audio/mp3": ".mp3",
        "audio/m4a": ".m4a",
        "audio/x-m4a": ".m4a",
    }

    def _dictation_chunk_meta_path(self, chunk_id):
        if not self._AUDIO_CHUNK_ID_RE.fullmatch(str(chunk_id or "")):
            raise ValueError("Identifiant de chunk audio invalide")
        return os.path.join(AUDIO_QUEUE_DIR, f"{chunk_id}.json")

    def _handle_save_dictation_chunk(self):
        """Enregistre temporairement un extrait audio en attente dans data/audio_queue/."""
        try:
            body = self._read_json_body()
            data_b64 = str(body.get("base64") or "").strip()
            if not data_b64:
                raise ValueError("base64 manquant")
            raw_bytes = base64.b64decode(data_b64)
            if not raw_bytes:
                raise ValueError("Audio vide")
            if len(raw_bytes) > 20 * 1024 * 1024:
                raise ValueError("Chunk audio trop volumineux (> 20 Mo)")
            mime = str(body.get("mimeType") or "audio/webm").split(";")[0].strip().lower()
            ext = self._AUDIO_CHUNK_EXT_BY_MIME.get(mime, ".webm")
            chunk_id = str(body.get("id") or "").strip() or f"chunk_{uuid.uuid4().hex}"
            meta_path = self._dictation_chunk_meta_path(chunk_id)
            audio_name = f"{chunk_id}{ext}"
            audio_path = os.path.join(AUDIO_QUEUE_DIR, audio_name)
            meta = {
                "id": chunk_id,
                "audioFile": audio_name,
                "mimeType": mime or "audio/webm",
                "size": len(raw_bytes),
                "slug": str(body.get("slug") or "").strip(),
                "courseId": str(body.get("courseId") or "").strip(),
                "offsetSec": int(body.get("offsetSec") or 0),
                "iso": str(body.get("iso") or "").strip(),
                "engine": str(body.get("engine") or "gemini").strip(),
                "lang": str(body.get("lang") or "fr-FR").strip(),
                "attempts": int(body.get("attempts") or 0),
                "lastError": str(body.get("lastError") or "").strip(),
                "createdAt": str(body.get("createdAt") or datetime.datetime.now().isoformat()).strip(),
            }
            os.makedirs(AUDIO_QUEUE_DIR, exist_ok=True)
            tmp_audio = f"{audio_path}.tmp"
            with open(tmp_audio, "wb") as f:
                f.write(raw_bytes)
            os.replace(tmp_audio, audio_path)
            tmp_meta = f"{meta_path}.tmp"
            with open(tmp_meta, "w", encoding="utf-8") as f:
                json.dump(meta, f, ensure_ascii=False)
            os.replace(tmp_meta, meta_path)
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_save_dictation_chunk] Requête invalide : {exc}")
            self.send_error(400, f"Chunk audio invalide : {exc}")
            return
        self._send_json(200, {"ok": True, "id": chunk_id, "size": len(raw_bytes), "mimeType": meta["mimeType"]})

    def _handle_list_dictation_chunks(self, query):
        """Liste les métadonnées des chunks audio en attente (optionnellement filtrés par slug/courseId)."""
        want_slug = (query.get("slug") or [""])[0].strip()
        want_course = (query.get("courseId") or [""])[0].strip()
        items = []
        if os.path.isdir(AUDIO_QUEUE_DIR):
            for entry in os.listdir(AUDIO_QUEUE_DIR):
                if not entry.endswith(".json"):
                    continue
                meta_path = os.path.join(AUDIO_QUEUE_DIR, entry)
                try:
                    with open(meta_path, "r", encoding="utf-8") as f:
                        meta = json.load(f)
                    if not isinstance(meta, dict):
                        continue
                    audio_file = str(meta.get("audioFile") or "")
                    if not audio_file or not os.path.isfile(os.path.join(AUDIO_QUEUE_DIR, audio_file)):
                        continue
                    if want_slug and meta.get("slug") != want_slug:
                        continue
                    if want_course and meta.get("courseId") != want_course:
                        continue
                    items.append(meta)
                except Exception:
                    continue
        items.sort(key=lambda m: (str(m.get("createdAt") or ""), int(m.get("offsetSec") or 0)))
        self._send_json(200, {"chunks": items})

    def _handle_read_dictation_chunk(self, query):
        """Lit un chunk audio en attente (base64 + métadonnées) pour le réessayer."""
        chunk_id = (query.get("id") or [""])[0].strip()
        try:
            meta_path = self._dictation_chunk_meta_path(chunk_id)
        except ValueError as exc:
            self.send_error(400, str(exc))
            return
        if not os.path.isfile(meta_path):
            self.send_error(404, "Chunk audio introuvable")
            return
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                meta = json.load(f)
            audio_name = os.path.basename(str(meta.get("audioFile") or ""))
            audio_path = os.path.join(AUDIO_QUEUE_DIR, audio_name)
            if not audio_name or not os.path.isfile(audio_path):
                self.send_error(404, "Fichier audio introuvable")
                return
            with open(audio_path, "rb") as f:
                raw_bytes = f.read()
        except Exception as exc:
            self.send_error(500, f"Lecture chunk impossible : {exc}")
            return
        self._send_json(200, {
            "id": chunk_id,
            "mimeType": meta.get("mimeType") or "audio/webm",
            "base64": base64.b64encode(raw_bytes).decode("ascii"),
            "meta": meta,
        })

    def _handle_status_dictation_chunk(self):
        """Met à jour le nombre de tentatives et la dernière erreur d'un chunk en attente."""
        try:
            body = self._read_json_body()
            chunk_id = str(body.get("id") or "").strip()
            meta_path = self._dictation_chunk_meta_path(chunk_id)
        except Exception as exc:
            self.send_error(400, f"Requête invalide : {exc}")
            return
        if not os.path.isfile(meta_path):
            self.send_error(404, "Chunk audio introuvable")
            return
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                meta = json.load(f)
            if "attempts" in body:
                meta["attempts"] = int(body.get("attempts") or 0)
            if "lastError" in body:
                meta["lastError"] = str(body.get("lastError") or "").strip()[:500]
            tmp_meta = f"{meta_path}.tmp"
            with open(tmp_meta, "w", encoding="utf-8") as f:
                json.dump(meta, f, ensure_ascii=False)
            os.replace(tmp_meta, meta_path)
        except Exception as exc:
            self.send_error(500, f"Mise à jour chunk impossible : {exc}")
            return
        self._send_json(200, {"ok": True, "meta": meta})

    def _handle_delete_dictation_chunk(self):
        """Supprime un chunk audio temporaire et ses métadonnées après transcription réussie."""
        try:
            body = self._read_json_body()
            chunk_id = str(body.get("id") or "").strip()
            meta_path = self._dictation_chunk_meta_path(chunk_id)
        except Exception as exc:
            self.send_error(400, f"Requête invalide : {exc}")
            return
        if os.path.isfile(meta_path):
            try:
                with open(meta_path, "r", encoding="utf-8") as f:
                    meta = json.load(f)
                audio_name = os.path.basename(str(meta.get("audioFile") or ""))
                if audio_name:
                    audio_path = os.path.join(AUDIO_QUEUE_DIR, audio_name)
                    if os.path.isfile(audio_path):
                        os.remove(audio_path)
            except Exception:
                pass
            try:
                os.remove(meta_path)
            except Exception:
                pass
        self._send_json(200, {"ok": True})

    def _handle_read_resume(self, query):
        try:
            resumes_dir, filename = self._resume_from(query)
        except ValueError as exc:
            logger.warning(f"{self.address_string()} - [_handle_read_resume] Paramètres invalides : {exc}")
            self.send_error(400, str(exc))
            return
        full = os.path.join(resumes_dir, filename)
        if not os.path.isfile(full):
            self._send_json(200, {"exists": False, "name": filename, "text": "", "updatedAt": None, "size": 0})
            return
        with open(full, "r", encoding="utf-8") as f:
            text = f.read()
        stat = os.stat(full)
        self._send_json(200, {
            "exists": True,
            "name": filename,
            "text": text,
            "updatedAt": datetime.datetime.fromtimestamp(stat.st_mtime).isoformat(),
            "size": stat.st_size,
        })

    def _handle_save_resume(self):
        try:
            body = self._read_json_body()
            resumes_dir, filename = self._resume_from(body)
            text = body.get("text") or ""
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_save_resume] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return
        full = os.path.join(resumes_dir, filename)
        if not str(text).strip():
            if os.path.isfile(full):
                os.remove(full)
                logger.info(f"{self.address_string()} - Résumé supprimé : {filename}")
                try:
                    rag_index.remove_single_file(REPO_ROOT, _get_rag_db_path(), full)
                except Exception:
                    pass
            self._send_json(200, {"name": filename, "updatedAt": None, "size": 0, "deleted": True})
            return
        os.makedirs(resumes_dir, exist_ok=True)
        with open(full, "w", encoding="utf-8") as f:
            f.write(text)
        try:
            rag_index.index_single_file(REPO_ROOT, _get_rag_db_path(), full)
            start_background_ollama_embed()
        except Exception:
            pass
        stat = os.stat(full)
        invalidate_search_cache()
        logger.info(f"{self.address_string()} - Résumé enregistré : {filename} ({stat.st_size} octets)")
        self._send_json(200, {
            "name": filename,
            "updatedAt": datetime.datetime.fromtimestamp(stat.st_mtime).isoformat(),
            "size": stat.st_size,
            "deleted": False,
        })

    # ---- Recherche globale transversale (EV-02) ----

    def _handle_global_search(self, query_params):
        q = (query_params.get("q", [""])[0] or "").strip()
        type_filter = (query_params.get("type", ["all"])[0] or "all").strip().lower()
        slug_filter = (query_params.get("slug", [""])[0] or "").strip() or None
        semester_id = (query_params.get("semester", [""])[0] or "").strip() or None
        raw_limit = (query_params.get("limit", ["80"])[0] or "80").strip()
        try:
            limit = int(raw_limit)
        except ValueError:
            limit = 80
        if slug_filter:
            try:
                slug_filter = _safe_segment(slug_filter)
            except ValueError as exc:
                self.send_error(400, str(exc))
                return
        try:
            payload = global_search(
                q,
                type_filter=type_filter,
                slug_filter=slug_filter,
                limit=limit,
                repo_root=REPO_ROOT,
                state_path=STATE_PATH,
                semester_id=semester_id,
            )
            self._send_json(200, payload)
        except Exception as exc:
            logger.error(f"{self.address_string()} - [_handle_global_search] Erreur : {exc}", exc_info=True)
            self._send_json(500, {"ok": False, "error": str(exc)})

    # ---- Index RAG local (SQLite FTS5 BM25 + embeddings Gemini optionnels) ----

    def _handle_rag_status(self, query_params=None):
        query_params = query_params or {}
        semester_id = (query_params.get("semester", [""])[0] or "").strip() or None
        raw_lib_dir = (query_params.get("libraryDir", [""])[0] or "").strip() or None
        lib_dir = _resolve_library_dir(semester_id=semester_id, library_dir=raw_lib_dir) if (semester_id or raw_lib_dir) else None
        try:
            status = rag_index.get_rag_status(_get_rag_db_path(), semester_id=semester_id, library_dir=lib_dir)
            self._send_json(200, status)
        except Exception as exc:
            logger.error(f"{self.address_string()} - [_handle_rag_status] Erreur : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_rag_graph(self, query_params=None):
        query_params = query_params or {}
        semester_id = (query_params.get("semester", [""])[0] or "").strip() or None
        raw_lib_dir = (query_params.get("libraryDir", [""])[0] or "").strip() or None
        slug = (query_params.get("slug", [""])[0] or "").strip() or None
        raw_max_nodes = (query_params.get("maxNodes", ["48"])[0] or "48").strip()
        try:
            max_nodes = max(4, min(int(raw_max_nodes), 120))
        except ValueError:
            max_nodes = 48
        if slug:
            try:
                slug = _safe_segment(slug)
            except ValueError as exc:
                self.send_error(400, str(exc))
                return
        if raw_lib_dir and not workspace_config.is_safe_library_dir(raw_lib_dir):
            self.send_error(400, "libraryDir invalide")
            return
        lib_dir = _resolve_library_dir(semester_id=semester_id, library_dir=raw_lib_dir) if (semester_id or raw_lib_dir) else None
        try:
            graph = rag_index.build_knowledge_graph(
                _get_rag_db_path(),
                semester_id=semester_id,
                library_dir=lib_dir,
                slug=slug,
                max_nodes=max_nodes,
            )
            self._send_json(200, graph)
        except Exception as exc:
            logger.error(f"{self.address_string()} - [_handle_rag_graph] Erreur : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_rag_search(self):
        try:
            body = self._read_json_body()
            query = str(body.get("query") or "").strip()
            scope = str(body.get("scope") or "all").strip()
            slug = body.get("slug") or None
            raw_slugs = body.get("slugs")
            slugs = [str(s).strip() for s in raw_slugs[:200] if str(s or "").strip()] if isinstance(raw_slugs, list) else None
            raw_rel_paths = body.get("relPaths")
            rel_paths = [str(p).strip() for p in raw_rel_paths[:200] if str(p or "").strip()] if isinstance(raw_rel_paths, list) else None
            semester_id = str(body.get("semesterId") or "").strip() or None
            raw_lib_dir = str(body.get("libraryDir") or "").strip() or None
            if raw_lib_dir and not workspace_config.is_safe_library_dir(raw_lib_dir):
                raise ValueError("libraryDir invalide")
            top_k = int(body.get("topK") or 8)
            use_embeddings = body.get("useEmbeddings", True) is not False
            embedding_provider = str(body.get("embeddingProvider") or "auto").strip().lower()
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_rag_search] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        lib_dir = _resolve_library_dir(semester_id=semester_id, library_dir=raw_lib_dir) if (semester_id or raw_lib_dir) else None
        # Clé Gemini transmise ponctuellement en en-tête, jamais journalisée ni persistée
        api_key = (self.headers.get("X-Gemini-Api-Key") or "").strip() or None
        try:
            result = rag_index.search_rag(
                _get_rag_db_path(),
                query=query,
                scope=scope,
                slug=slug,
                slugs=slugs,
                rel_paths=rel_paths,
                top_k=top_k,
                api_key=api_key,
                use_embeddings=use_embeddings,
                embedding_provider=embedding_provider,
                semester_id=semester_id,
                library_dir=lib_dir,
            )
            self._send_json(200, result)
        except Exception as exc:
            logger.error(f"{self.address_string()} - [_handle_rag_search] Erreur : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_rag_reindex(self):
        try:
            body = self._read_json_body()
            force = bool(body.get("force", False))
            embed = bool(body.get("embed", False))
            background = bool(body.get("background", False))
            embedding_provider = str(body.get("embeddingProvider") or "gemini").strip().lower()
            semester_id = str(body.get("semesterId") or "").strip() or None
            raw_lib_dir = str(body.get("libraryDir") or "").strip() or None
            if raw_lib_dir and not workspace_config.is_safe_library_dir(raw_lib_dir):
                raise ValueError("libraryDir invalide")
            max_chunks = body.get("maxChunks")
            if max_chunks is not None:
                max_chunks = max(1, int(max_chunks))
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_rag_reindex] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        lib_dir = _resolve_library_dir(semester_id=semester_id, library_dir=raw_lib_dir)
        api_key = (self.headers.get("X-Gemini-Api-Key") or "").strip() or None
        db_path = _get_rag_db_path()
        try:
            if embed and background:
                if embedding_provider not in ("gemini", "ollama"):
                    raise ValueError(f"Fournisseur d'embeddings inconnu : {embedding_provider}")
                if embedding_provider == "gemini" and not api_key:
                    raise ValueError("Clé API Gemini requise pour calculer les embeddings Gemini.")
                if embedding_provider == "ollama":
                    ready, reason = rag_index.check_ollama_embed_ready()
                    if not ready:
                        raise ValueError(reason or "Ollama local inaccessible.")

                if rag_index._indexing_state.get("embedding"):
                    status = rag_index.get_rag_status(db_path, semester_id=semester_id, library_dir=lib_dir)
                    self._send_json(200, {
                        "ok": True,
                        "background": True,
                        "started": False,
                        "alreadyRunning": True,
                        "status": status,
                    })
                    return

                def _bg_embed_worker():
                    try:
                        rag_index.sync_rag_index(
                            REPO_ROOT, db_path, force=force, log=logger.debug,
                            library_dir=lib_dir, semester_id=semester_id,
                        )
                        res = rag_index.compute_missing_embeddings(
                            db_path,
                            api_key=api_key,
                            max_chunks=max_chunks,
                            log=logger.warning,
                            provider=embedding_provider,
                        )
                        if res.get("error"):
                            logger.warning(
                                f"Vectorisation arrière-plan ({embedding_provider}) interrompue : "
                                f"{res['error']} ({res.get('computed', 0)} calculé(s), {res.get('remaining', 0)} restant(s))."
                            )
                        else:
                            logger.info(
                                f"Vectorisation arrière-plan ({embedding_provider}) terminée : "
                                f"{res.get('computed', 0)} calculé(s), {res.get('remaining', 0)} restant(s)."
                            )
                    except Exception as bg_exc:
                        logger.error(f"Vectorisation arrière-plan ({embedding_provider}) échouée : {bg_exc}", exc_info=True)

                t = threading.Thread(target=_bg_embed_worker, name="educmaths-rag-embed-bg", daemon=True)
                t.start()
                status = rag_index.get_rag_status(db_path, semester_id=semester_id, library_dir=lib_dir)
                status["embedding"] = True
                self._send_json(200, {
                    "ok": True,
                    "background": True,
                    "started": True,
                    "alreadyRunning": False,
                    "status": status,
                })
                return

            sync_res = rag_index.sync_rag_index(
                REPO_ROOT, db_path, force=force, log=logger.debug,
                library_dir=lib_dir, semester_id=semester_id,
            )
            embed_res = None
            if embed:
                embed_res = rag_index.compute_missing_embeddings(
                    db_path,
                    api_key=api_key,
                    max_chunks=max_chunks,
                    log=logger.warning,
                    provider=embedding_provider,
                )
            status = rag_index.get_rag_status(db_path, semester_id=semester_id, library_dir=lib_dir)
            self._send_json(200, {"ok": True, "sync": sync_res, "embeddings": embed_res, "status": status})
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
        except Exception as exc:
            logger.error(f"{self.address_string()} - [_handle_rag_reindex] Erreur : {exc}", exc_info=True)
            self._send_json(500, {"ok": False, "error": str(exc)})


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def analyser_logs(log_path=LOG_PATH):
    """Analyse le fichier de log et affiche un rapport complet et structuré."""
    return log_utils.analyser_logs(log_path)


def main():
    parser = argparse.ArgumentParser(
        description="EducMaths — serveur local avec persistance et journalisation conservée."
    )
    parser.add_argument("--port", "-p", type=int, default=PORT, help=f"Port d'écoute HTTP (défaut: {PORT})")
    parser.add_argument("--verbose", "-v", action="store_true", help="Afficher tous les logs en direct dans le terminal (y compris /api/state)")
    parser.add_argument("--log-file", default=LOG_PATH, help=f"Chemin du fichier de logs (défaut: {LOG_PATH})")
    parser.add_argument("--analyser", "--stats", action="store_true", help="Analyser le fichier de logs conservé et afficher les statistiques")
    args = parser.parse_args()

    if args.analyser:
        return analyser_logs(args.log_file)

    os.makedirs(DATA_DIR, exist_ok=True)
    setup_logging(args.log_file, verbose=args.verbose)

    # Migration automatique et sans perte de data/state.json -> data/educmaths.sqlite (TECH-01)
    try:
        state_store.migrate_json_if_needed(_get_state_db_path(), STATE_PATH, repo_root=REPO_ROOT, log=logger.info)
    except Exception as exc:
        logger.warning(f"Migration SQLite initiale impossible : {exc}")

    if _workspace_setup_is_complete():
        # La bibliothèque n'est synchronisée qu'après la configuration du profil et de la période.
        try:
            result = synchroniser_bibliotheque()
            logger.info(f"Bibliothèque de cours synchronisée : {result['files']} fichier(s), {len(result['added'])} nouveau(x)")
        except (Exception, SystemExit) as exc:
            logger.error(f"Import de la bibliothèque impossible au démarrage : {exc}", exc_info=True)
    else:
        logger.info("Configuration initiale incomplète : import de bibliothèque différé.")

    try:
        synced_resumes = sync_resumes_to_disk()
        if synced_resumes:
            logger.info(f"Résumés matérialisés sur disque : {synced_resumes} fichier(s)")
    except Exception as exc:
        logger.warning(f"Synchronisation des résumés sur disque impossible au démarrage : {exc}")

    # Indexation RAG incrémentale en arrière-plan (ne bloque pas le démarrage HTTP)
    if _workspace_setup_is_complete():
        start_background_rag_sync(force=False)

    server = ThreadingHTTPServer((HOST, args.port), Handler)
    logger.info(f"EducMaths — serveur démarré sur http://localhost:{args.port}/ (écoute {HOST}:{args.port} uniquement)")
    logger.info(f"Données d'état persistées dans : {_get_state_db_path()}")
    logger.info(f"Journal des logs conservé dans : {args.log_file}")
    print(f"\n👉 Sur cet ordinateur uniquement : http://localhost:{args.port}/index.html")
    print(f"🔒 Accès réseau désactivé (écoute limitée à {HOST}:{args.port}).")
    print("   Garde ce terminal ouvert pendant l’utilisation. Ctrl+C pour arrêter.\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("Arrêt du serveur.")
        server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
