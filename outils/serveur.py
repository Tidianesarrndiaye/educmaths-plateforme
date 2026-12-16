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
import collections
import datetime
import http.server
import io
import json
import logging
from logging.handlers import RotatingFileHandler
import os
import re
import shutil
import socketserver
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import wave

import importer_cours  # outils/importer_cours.py (même dossier que ce script)
import rag_index  # outils/rag_index.py (index RAG local SQLite FTS5 + embeddings)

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
STATE_PATH = os.path.join(DATA_DIR, "state.json")
RAG_DB_PATH = os.path.join(DATA_DIR, "rag_index.sqlite")
_DEFAULT_RAG_DB_PATH = RAG_DB_PATH
LOG_PATH = os.path.join(DATA_DIR, "serveur.log")


def _get_rag_db_path():
    """Résout le chemin de rag_index.sqlite en restant isolé si REPO_ROOT est patché (tests)."""
    if RAG_DB_PATH != _DEFAULT_RAG_DB_PATH:
        return RAG_DB_PATH
    if REPO_ROOT != _DEFAULT_REPO_ROOT:
        return os.path.join(REPO_ROOT, "data", "rag_index.sqlite")
    return RAG_DB_PATH
LIBRARY_DIR_NAME = "S7-2026-2027"
LIBRARY_PREFIX = LIBRARY_DIR_NAME + "/"

# Logger partagé par le serveur
logger = logging.getLogger("educmaths")
if not logger.handlers:
    logger.addHandler(logging.NullHandler())


def setup_logging(log_path=LOG_PATH, verbose=False):
    """Configure la double sortie de logs : console (terminal) + fichier conservé."""
    os.makedirs(os.path.dirname(os.path.abspath(log_path)), exist_ok=True)
    logger.setLevel(logging.DEBUG)

    # Réinitialise les handlers existants si déjà configurés
    for handler in list(logger.handlers):
        logger.removeHandler(handler)

    # 1. Fichier de log persistant (RotatingFileHandler : max 5 Mo, 5 sauvegardes tournantes)
    # Format standard, clair et facilement analysable avec date ISO complète et niveau
    file_formatter = logging.Formatter(
        "%(asctime)s [%(levelname)-7s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S"
    )
    file_handler = RotatingFileHandler(
        log_path, maxBytes=5 * 1024 * 1024, backupCount=5, encoding="utf-8"
    )
    file_handler.setLevel(logging.DEBUG)  # Enregistre TOUT dans le fichier (y compris requêtes de synchro)
    file_handler.setFormatter(file_formatter)
    logger.addHandler(file_handler)

    # 2. Sortie dans le terminal (console)
    console_formatter = logging.Formatter(
        "[%(asctime)s] %(message)s",
        datefmt="%H:%M:%S"
    )
    console_handler = logging.StreamHandler(sys.stdout)
    # En console, on évite le spam des sauvegardes d'état /api/state (autosave) sauf si --verbose
    console_handler.setLevel(logging.DEBUG if verbose else logging.INFO)
    console_handler.setFormatter(console_formatter)
    logger.addHandler(console_handler)

    # Capture des exceptions Python non interceptées dans le journal
    def handle_exception(exc_type, exc_value, exc_traceback):
        if issubclass(exc_type, KeyboardInterrupt):
            sys.__excepthook__(exc_type, exc_value, exc_traceback)
            return
        logger.critical("Exception non interceptée :", exc_info=(exc_type, exc_value, exc_traceback))

    sys.excepthook = handle_exception
    return logger


# Un segment de chemin (slug de matière, id de cours, nom de fichier de note) ne doit
# jamais pouvoir sortir de son dossier (pas de "..", pas de "/" ou "\") : ces valeurs
# viennent de l'URL/du corps de requête, donc potentiellement d'un client mal formé.
_SAFE_SEGMENT_RE = re.compile(r"^[^\\/\x00]+$")


NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"
GROQ_AUDIO_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions"
NVIDIA_RIVA_URI = "grpc.nvcf.nvidia.com:443"
NVIDIA_ASR_FUNCTION_IDS = {
    "openai/whisper-large-v3": "b702f636-f60c-4a3d-a6f4-f3568c13bd7d",
    "nvidia/canary-1b-asr": "b0e8b4a5-217c-40b7-9b96-17d84e666317",
    "nvidia/canary-1b-v2": "b0e8b4a5-217c-40b7-9b96-17d84e666317",
    "nvidia/parakeet-ctc-1.1b-asr": "1598d209-5e27-4d3c-8079-4751568b1081",
    "nvidia/parakeet-tdt-0.6b-v3": "1598d209-5e27-4d3c-8079-4751568b1081",
}
_UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$")


def resolve_nvidia_asr_function_id(model_or_id):
    key = (model_or_id or "").strip()
    if _UUID_RE.match(key):
        return key
    return NVIDIA_ASR_FUNCTION_IDS.get(key, NVIDIA_ASR_FUNCTION_IDS["openai/whisper-large-v3"])


def _normalize_riva_language(language, model_or_id, function_id):
    raw = (language or "fr-FR").strip()
    is_whisper = (
        "whisper" in (model_or_id or "").lower()
        or function_id == NVIDIA_ASR_FUNCTION_IDS["openai/whisper-large-v3"]
    )
    if is_whisper:
        return raw.split("-")[0].split("_")[0].lower() or "fr"
    return raw if "-" in raw else {"fr": "fr-FR", "en": "en-US", "ar": "ar-SA"}.get(raw.lower(), raw)


def _extract_wav_pcm(audio_bytes):
    try:
        with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
            return wf.readframes(wf.getnframes()), wf.getframerate() or 16000, wf.getnchannels() or 1
    except Exception:
        return audio_bytes, 16000, 1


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


def synchroniser_bibliotheque():
    """Rescanne S7-2026-2027/ et régénère js/data-library.js. Retourne le résumé de
    importer_cours.sync_library() ({"files": total, "added": [nouveaux fichiers]})."""
    with _library_sync_lock:
        result = importer_cours.sync_library(REPO_ROOT, log=logger.debug)
    for f in result["added"]:
        logger.info(f"Bibliothèque : nouveau fichier connecté — {f['label']} ({f['subject']}) : {f['file']}")
    return result


def start_background_rag_sync(force=False):
    """Lance une synchronisation incrémentale de l'index RAG en arrière-plan."""
    repo_root = REPO_ROOT
    db_path = _get_rag_db_path()

    def _worker():
        try:
            res = rag_index.sync_rag_index(repo_root, db_path, force=force, log=logger.debug)
            logger.info(
                f"Index RAG synchronisé : {res['indexed']} mis à jour, {res['skipped']} inchangé(s), "
                f"{res['removed']} retiré(s) (total {res['totalFiles']} fichiers)"
            )
        except Exception as exc:
            logger.warning(f"Synchronisation de l'index RAG impossible : {exc}")

    t = threading.Thread(target=_worker, name="educmaths-rag-sync", daemon=True)
    t.start()
    return t


def load_state():
    with _state_write_lock:
        if not os.path.exists(STATE_PATH):
            raise ValueError("data/state.json introuvable — enregistre au moins une fois depuis la plateforme avant d'utiliser les notes")
        with open(STATE_PATH, "r", encoding="utf-8") as f:
            return json.load(f)


def resolve_subject_folder(state, slug):
    # Les notes d'une matière vivent dans SON dossier sous S7-2026-2027/ (celui de ses
    # PDF de cours), pas dans data/ : on le retrouve via le chemin libraryFile de
    # n'importe lequel de ses cours déjà connectés à un PDF local. À défaut (matière
    # 100% créée à la main, sans PDF importé), on crée un dossier à son nom.
    subjects = state.get("stores", {}).get("subjects", [])
    subject = next((s for s in subjects if s.get("slug") == slug), None)
    if subject is None:
        raise ValueError(f"matière introuvable : {slug!r}")
    folders = importer_cours.subject_source_folders(subject)
    for folder in folders:
        if os.path.isdir(os.path.join(REPO_ROOT, LIBRARY_DIR_NAME, folder)):
            return subject, _safe_segment(folder)
    library_root = os.path.join(REPO_ROOT, LIBRARY_DIR_NAME)
    if os.path.isdir(library_root):
        for folder in sorted(os.listdir(library_root)):
            if not os.path.isdir(os.path.join(library_root, folder)):
                continue
            meta = importer_cours.resolve_folder_meta(folder, [subject])
            if meta["slug"] == slug:
                return subject, _safe_segment(folder)
    if folders:
        return subject, _safe_segment(folders[0])
    fallback = _slugify_note_title(subject.get("shortName") or subject.get("name") or slug)
    return subject, _safe_segment(fallback)


def _resolve_course_folder_and_title(slug, course_id, state=None):
    state = state if state is not None else load_state()
    subject, folder = resolve_subject_folder(state, slug)
    course = next((c for c in subject.get("courses", []) if c.get("id") == course_id), None)
    if course and course.get("sourceFolder"):
        folder = _safe_segment(course["sourceFolder"])
    course_title = _slugify_note_title(course.get("title") if course else course_id)
    return folder, course_title


def resolve_course_notes_location(slug, course_id, state=None):
    folder, course_title = _resolve_course_folder_and_title(slug, course_id, state=state)
    notes_dir = os.path.join(REPO_ROOT, LIBRARY_DIR_NAME, folder, "notes")
    return notes_dir, course_title


def resolve_course_resume_location(slug, course_id, state=None):
    folder, course_title = _resolve_course_folder_and_title(slug, course_id, state=state)
    resumes_dir = os.path.join(REPO_ROOT, LIBRARY_DIR_NAME, folder, "resumes")
    return resumes_dir, f"{course_title}.md"


def sync_resumes_to_disk(state=None):
    """Matérialise en .md dans <Matière>/resumes/ les résumés non vides de state.json sans écraser les fichiers existants."""
    if state is None:
        if not os.path.exists(STATE_PATH):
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
        _, folder = resolve_subject_folder(state, subject["slug"])
        path = os.path.join(REPO_ROOT, LIBRARY_DIR_NAME, folder)
        os.makedirs(path, exist_ok=True)
        subject["sourceFolder"] = folder
        subject["sourceFolders"] = list(dict.fromkeys([folder, *importer_cours.subject_source_folders(subject)]))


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
        if urllib.parse.urlsplit(self.path).path.endswith("/data-library.js"):
            self.send_header("Cache-Control", "no-store")
        elif urllib.parse.urlsplit(self.path).path.endswith((".js", ".css", ".html", ".svg", ".pdf")):
            # Le site évolue souvent : l'onglet doit toujours revalider (304 si inchangé)
            # plutôt que de resservir un ancien JS/CSS/logo issu du cache heuristique.
            # Idem pour les PDF : un plan régénéré sous le même nom doit remplacer l'ancien.
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        # Le navigateur réclame /favicon.ico quand un PDF est ouvert directement (un PDF ne
        # peut pas déclarer <link rel="icon">) : on répond 204 pour éviter un 404/WARNING inutile.
        if parsed.path == "/favicon.ico":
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
            self._handle_rag_status()
            return
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/state":
            self._handle_post_state()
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
        if parsed.path == "/api/rag/search":
            self._handle_rag_search()
            return
        if parsed.path == "/api/rag/reindex":
            self._handle_rag_reindex()
            return
        self.send_error(404, "Not found")

    def _relay_api_request(self, target_url, content_type, timeout=180, context_label="_relay_api_request", provider_label="API"):
        """Relaie une requête POST JSON vers une API externe sans journaliser Authorization."""
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b""
        req = urllib.request.Request(
            target_url,
            data=raw,
            method="POST",
            headers={
                "Content-Type": content_type,
                "Accept": "application/json",
                "User-Agent": "EducMaths/1.0",
                "Authorization": self.headers.get("Authorization", ""),
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status, payload = resp.status, resp.read()
        except urllib.error.HTTPError as exc:
            status, payload = exc.code, exc.read()
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [{context_label}] {provider_label} injoignable : {exc}")
            self._send_json(502, {"error": {"message": f"{provider_label} injoignable : {exc}"}})
            return
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def _relay_nvidia_request(self, target_url, content_type, timeout=180, context_label="_handle_nvidia_proxy"):
        """Relaie une requête POST vers NVIDIA NIM sans journaliser Authorization."""
        self._relay_api_request(
            target_url,
            content_type,
            timeout=timeout,
            context_label=context_label,
            provider_label="NVIDIA",
        )

    def _handle_nvidia_proxy(self):
        """Relaie un appel chat/completions vers NVIDIA NIM : l'API NVIDIA n'envoie pas
        d'en-têtes CORS, le navigateur ne peut donc pas l'appeler directement. La clé
        (en-tête Authorization) est transmise telle quelle et n'est jamais journalisée."""
        self._relay_nvidia_request(NVIDIA_ENDPOINT, "application/json", timeout=180, context_label="_handle_nvidia_proxy")

    def _handle_groq_proxy(self):
        """Relaie un appel chat/completions vers Groq (api.groq.com) afin d'éviter les blocages
        CORS côté navigateur. La clé Authorization est transmise telle quelle sans être journalisée."""
        self._relay_api_request(
            GROQ_ENDPOINT,
            "application/json",
            timeout=180,
            context_label="_handle_groq_proxy",
            provider_label="Groq",
        )

    def _handle_groq_audio_proxy(self):
        """Transcrit un extrait audio WAV en base64 via Groq Whisper (multipart/form-data)
        sans journaliser la clé Authorization."""
        try:
            body = self._read_json_body()
            audio_b64 = body.get("audioBase64") or ""
            model = (body.get("model") or "whisper-large-v3-turbo").strip()
            language = (body.get("language") or "fr-FR").strip()
            prompt = (body.get("prompt") or "").strip()
            if not audio_b64:
                self._send_json(400, {"error": {"message": "audioBase64 manquant."}})
                return
            audio_bytes = base64.b64decode(audio_b64)
        except Exception as exc:
            self._send_json(400, {"error": {"message": f"Requête audio Groq invalide : {exc}"}})
            return

        lang_iso = language.split("-")[0].split("_")[0].lower() or "fr"
        boundary = f"----EducMathsGroqBoundary{int(time.time() * 1000)}"
        parts = []

        def add_field(name, value):
            parts.append(
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                f"{value}\r\n".encode("utf-8")
            )

        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="file"; filename="audio.wav"\r\n'
                f"Content-Type: audio/wav\r\n\r\n"
            ).encode("utf-8")
            + audio_bytes
            + b"\r\n"
        )
        add_field("model", model)
        add_field("language", lang_iso)
        add_field("response_format", "json")
        if prompt:
            add_field("prompt", prompt[:400])
        parts.append(f"--{boundary}--\r\n".encode("utf-8"))
        multipart_body = b"".join(parts)

        req = urllib.request.Request(
            GROQ_AUDIO_ENDPOINT,
            data=multipart_body,
            method="POST",
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Accept": "application/json",
                "User-Agent": "EducMaths/1.0",
                "Authorization": self.headers.get("Authorization", ""),
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                status, payload = resp.status, resp.read()
        except urllib.error.HTTPError as exc:
            status, payload = exc.code, exc.read()
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_groq_audio_proxy] Groq injoignable : {exc}")
            self._send_json(502, {"error": {"message": f"Groq injoignable : {exc}"}})
            return
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def _handle_nvidia_audio_proxy(self):
        """Transcrit un extrait audio WAV via NVIDIA Riva gRPC (grpc.nvcf.nvidia.com:443)."""
        try:
            body = self._read_json_body()
            audio_b64 = body.get("audioBase64") or ""
            model = body.get("model") or ""
            language = body.get("language") or "fr-FR"
            if not audio_b64:
                raise ValueError("audioBase64 manquant")
            audio_bytes = base64.b64decode(audio_b64)
        except Exception as exc:
            self._send_json(400, {"error": {"message": f"Requête audio invalide : {exc}"}})
            return

        auth_header = (self.headers.get("Authorization") or "").strip()
        if not auth_header:
            self._send_json(401, {"error": {"message": "En-tête Authorization manquant."}})
            return

        try:
            import riva.client  # type: ignore
        except ImportError as exc:
            logger.warning(f"{self.address_string()} - [_handle_nvidia_audio_proxy] nvidia-riva-client absent : {exc}")
            self._send_json(501, {"error": {"message": "Le module Python nvidia-riva-client n'est pas installé (lance avec uv run python outils/serveur.py)."}})
            return

        function_id = resolve_nvidia_asr_function_id(model)
        lang_code = _normalize_riva_language(language, model, function_id)
        pcm_bytes, sample_rate, channels = _extract_wav_pcm(audio_bytes)

        try:
            auth = riva.client.Auth(
                uri=NVIDIA_RIVA_URI,
                use_ssl=True,
                metadata_args=[
                    ["authorization", auth_header],
                    ["function-id", function_id],
                ],
            )
            asr_service = riva.client.ASRService(auth)
            config = riva.client.RecognitionConfig(
                encoding=riva.client.AudioEncoding.LINEAR_PCM,
                sample_rate_hertz=sample_rate,
                audio_channel_count=channels,
                language_code=lang_code,
                max_alternatives=1,
                enable_automatic_punctuation=True,
            )
            response = asr_service.offline_recognize(pcm_bytes, config)
            transcript = " ".join(
                res.alternatives[0].transcript.strip()
                for res in getattr(response, "results", [])
                if getattr(res, "alternatives", None) and res.alternatives[0].transcript.strip()
            ).strip()
            self._send_json(200, {"text": transcript})
        except Exception as exc:
            code_name = getattr(getattr(exc, "code", lambda: None)(), "name", "")
            detail = getattr(exc, "details", lambda: None)() or str(exc)
            http_status = {
                "UNAUTHENTICATED": 401,
                "PERMISSION_DENIED": 403,
                "NOT_FOUND": 404,
                "INVALID_ARGUMENT": 400,
                "RESOURCE_EXHAUSTED": 429,
            }.get(code_name, 502)
            logger.warning(f"{self.address_string()} - [_handle_nvidia_audio_proxy] Erreur Riva ({code_name or http_status}) : {detail}")
            self._send_json(http_status, {"error": {"message": detail}})

    def _handle_import_library(self):
        try:
            result = synchroniser_bibliotheque()
        except (Exception, SystemExit) as exc:
            logger.error(f"{self.address_string()} - [_handle_import_library] Échec de l'import : {exc}", exc_info=True)
            self._send_json(500, {"ok": False, "error": str(exc) or type(exc).__name__})
            return
        logger.info(f"{self.address_string()} - Import de la bibliothèque : {len(result['added'])} nouveau(x) fichier(s) sur {result['files']}")
        start_background_rag_sync(force=False)
        self._send_json(200, {"ok": True, **result})

    def _handle_get_state(self):
        with _state_write_lock:
            if os.path.exists(STATE_PATH):
                with open(STATE_PATH, "r", encoding="utf-8") as f:
                    body = f.read()
            else:
                body = "{}"
        payload = body.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def _handle_delete_subject(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length) if length else b""
            payload = json.loads(raw.decode("utf-8")) if raw else {}
            slug = _safe_segment(payload.get("slug"))
            folders = payload.get("folders") or []
            if not isinstance(folders, list):
                raise ValueError("folders doit être une liste")
        except (Exception, ValueError) as exc:
            logger.warning(f"{self.address_string()} - [_handle_delete_subject] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        removed = []
        try:
            with _state_write_lock:
                state = load_state() if os.path.exists(STATE_PATH) else {"stores": {"subjects": []}}
                remaining_subjects = [
                    subject for subject in state.get("stores", {}).get("subjects", [])
                    if subject.get("slug") != slug
                ]
                shared_folders = set()
                for subject in remaining_subjects:
                    shared_folders.update(importer_cours.subject_source_folders(subject))

                library_root = os.path.join(REPO_ROOT, LIBRARY_DIR_NAME)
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
            synchroniser_bibliotheque()
        except (Exception, SystemExit) as exc:
            logger.warning(f"{self.address_string()} - Resynchronisation après suppression impossible : {exc}")

        logger.info(f"{self.address_string()} - Matière supprimée : {slug}; dossiers retirés : {', '.join(removed) or 'aucun'}")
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
                ensure_subject_folders(dump)
                # Un seul écrivain, puis remplacement atomique de l'état complet.
                _atomic_write_json(STATE_PATH, dump)
        except (OSError, ValueError) as exc:
            logger.error(f"{self.address_string()} - Sauvegarde impossible : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        logger.debug(f"{self.address_string()} - État persisté dans {STATE_PATH} ({length} octets)")
        self.send_response(204)
        self.end_headers()

    def _send_json(self, status, obj):
        payload = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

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
        except Exception:
            pass

        stat = os.stat(final_path)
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
        self.send_response(204)
        self.end_headers()

    def _handle_upload_note_image(self):
        """Enregistre une image jointe à une note dans S7-2026-2027/<Matière>/notes/assets/."""
        allowed_exts = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
        mime_to_ext = {
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "image/jpg": ".jpg",
            "image/gif": ".gif",
            "image/webp": ".webp",
        }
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
            base_part, ext_part = os.path.splitext(os.path.basename(raw_name))
            ext = ext_part.lower() if ext_part.lower() in allowed_exts else mime_to_ext.get(mime, ".png")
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
        except Exception:
            pass
        stat = os.stat(full)
        logger.info(f"{self.address_string()} - Résumé enregistré : {filename} ({stat.st_size} octets)")
        self._send_json(200, {
            "name": filename,
            "updatedAt": datetime.datetime.fromtimestamp(stat.st_mtime).isoformat(),
            "size": stat.st_size,
            "deleted": False,
        })

    # ---- Index RAG local (SQLite FTS5 BM25 + embeddings Gemini optionnels) ----

    def _handle_rag_status(self):
        try:
            status = rag_index.get_rag_status(_get_rag_db_path())
            self._send_json(200, status)
        except Exception as exc:
            logger.error(f"{self.address_string()} - [_handle_rag_status] Erreur : {exc}")
            self._send_json(500, {"ok": False, "error": str(exc)})

    def _handle_rag_search(self):
        try:
            body = self._read_json_body()
            query = str(body.get("query") or "").strip()
            scope = str(body.get("scope") or "all").strip()
            slug = body.get("slug") or None
            top_k = int(body.get("topK") or 8)
            use_embeddings = body.get("useEmbeddings", True) is not False
            embedding_provider = str(body.get("embeddingProvider") or "auto").strip().lower()
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_rag_search] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        # Clé Gemini transmise ponctuellement en en-tête, jamais journalisée ni persistée
        api_key = (self.headers.get("X-Gemini-Api-Key") or "").strip() or None
        try:
            result = rag_index.search_rag(
                _get_rag_db_path(),
                query=query,
                scope=scope,
                slug=slug,
                top_k=top_k,
                api_key=api_key,
                use_embeddings=use_embeddings,
                embedding_provider=embedding_provider,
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
            embedding_provider = str(body.get("embeddingProvider") or "gemini").strip().lower()
            max_chunks = body.get("maxChunks")
            if max_chunks is not None:
                max_chunks = max(1, int(max_chunks))
        except Exception as exc:
            logger.warning(f"{self.address_string()} - [_handle_rag_reindex] Corps invalide : {exc}")
            self.send_error(400, f"Corps invalide : {exc}")
            return

        api_key = (self.headers.get("X-Gemini-Api-Key") or "").strip() or None
        db_path = _get_rag_db_path()
        try:
            sync_res = rag_index.sync_rag_index(REPO_ROOT, db_path, force=force, log=logger.debug)
            embed_res = None
            if embed:
                embed_res = rag_index.compute_missing_embeddings(
                    db_path,
                    api_key=api_key,
                    max_chunks=max_chunks,
                    log=logger.warning,
                    provider=embedding_provider,
                )
            status = rag_index.get_rag_status(db_path)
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
    if not os.path.exists(log_path):
        print(f"⚠️ Fichier de logs introuvable : {log_path}")
        print("Lance d'abord le serveur (python3 outils/serveur.py) pour générer des logs.")
        return 1

    file_size = os.path.getsize(log_path)
    size_str = f"{file_size / 1024:.1f} Ko" if file_size < 1024 * 1024 else f"{file_size / (1024 * 1024):.1f} Mo"

    total_lines = 0
    level_counts = collections.Counter()
    http_methods = collections.Counter()
    status_counts = collections.Counter()
    ip_counts = collections.Counter()
    top_paths = collections.Counter()
    notes_actions = collections.Counter()
    notes_distinctes = set()
    errors = []
    first_time = None
    last_time = None

    log_line_pattern = re.compile(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) \[(\w+)\s*\] (.*)$")
    req_pattern = re.compile(r"^([\d\.]+|localhost|[a-f0-9:]+) - \"([A-Z]+)\s+([^\s\"]+)\s+HTTP/[\d\.]+\"\s+(\d{3})")
    # Chaque frappe déclenche une auto-sauvegarde (debounce 900 ms) qui écrit la même
    # ligne "Note enregistrée" qu'un vrai clic sur "Enregistrer" : le nombre d'écritures
    # ne reflète donc pas le nombre de notes réelles. On déduplique par nom de fichier.
    note_pattern = re.compile(r"Note (enregistrée|supprimée|renommée) : (.+)$")

    with open(log_path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            total_lines += 1
            m = log_line_pattern.match(line)
            if not m:
                continue
            ts, level, rest = m.group(1), m.group(2).upper(), m.group(3)
            if first_time is None:
                first_time = ts
            last_time = ts
            level_counts[level] += 1

            rm = req_pattern.search(rest)
            if rm:
                ip, method, path, status = rm.group(1), rm.group(2), rm.group(3), int(rm.group(4))
                ip_counts[ip] += 1
                http_methods[method] += 1
                status_counts[status] += 1
                clean_path = path.split("?")[0]
                top_paths[clean_path] += 1

            nm = note_pattern.search(rest)
            if nm:
                action, detail = nm.group(1), nm.group(2)
                notes_actions[action] += 1
                if action == "enregistrée":
                    # Ne retirer que le suffixe " (N octets)" : certains titres de notes
                    # contiennent eux-mêmes des parenthèses (ex. "Note sans titre (2).md").
                    notes_distinctes.add(re.sub(r"\s\(\d+ octets\)$", "", detail).strip())
                elif action == "renommée" and "->" in detail:
                    notes_distinctes.add(detail.split("->")[-1].strip())

            if level in ("WARNING", "ERROR", "CRITICAL") or (rm and int(rm.group(4)) >= 400):
                errors.append(f"[{ts}] [{level}] {rest.strip()}")

    print("=" * 64)
    print("EducMaths — Rapport d'analyse du journal des logs")
    print("=" * 64)
    print(f"Fichier  : {log_path} ({size_str}, {total_lines} lignes)")
    if first_time:
        print(f"Période  : du {first_time} au {last_time}")
    print()

    print("📊 Répartition des événements :")
    for lvl in ["INFO", "DEBUG", "WARNING", "ERROR", "CRITICAL"]:
        if level_counts[lvl]:
            print(f"  • {lvl:<9} : {level_counts[lvl]:>5}")

    total_reqs = sum(http_methods.values())
    print()
    print(f"🌐 Requêtes HTTP ({total_reqs} au total) :")
    if status_counts:
        print("  Codes de statut :")
        status_names = {
            200: "OK", 204: "No Content", 304: "Not Modified",
            400: "Bad Request", 404: "Not Found", 500: "Internal Error"
        }
        for st, count in sorted(status_counts.items()):
            desc = status_names.get(st, "")
            print(f"    - {st} ({desc:<12}) : {count:>5}")

    if ip_counts:
        print("  Clients connectés (adresses IP) :")
        for ip, count in ip_counts.most_common(5):
            kind = "(PC local)" if ip in ("127.0.0.1", "localhost", "::1") else "(Réseau externe)"
            print(f"    - {ip:<16} {kind:<16} : {count:>5} requêtes")

    if top_paths:
        print()
        print("📄 Ressources les plus sollicitées :")
        for p, count in top_paths.most_common(8):
            print(f"  • {p:<36} : {count:>4} fois")

    if notes_actions:
        print()
        print("📝 Activité sur les notes de cours :")
        if "enregistrée" in notes_actions:
            print(f"  • Notes réelles (fichiers distincts) : {len(notes_distinctes):>4}")
            print(f"  • Écritures enregistrées (dont auto-sauvegarde) : {notes_actions['enregistrée']:>4}")
        for act, count in notes_actions.items():
            if act == "enregistrée":
                continue
            print(f"  • Notes {act:<12} : {count:>4}")

    if errors:
        print()
        print(f"⚠️ Avertissements / Erreurs ({len(errors)} au total, 5 plus récentes) :")
        for err in errors[-5:]:
            print(f"  • {err}")
    else:
        print()
        print("✅ Aucune erreur enregistrée dans le journal.")

    print("=" * 64)
    return 0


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

    # Import automatique des nouveaux fichiers de S7-2026-2027/ à chaque démarrage ; un
    # échec ne doit jamais empêcher le serveur de démarrer (le bouton du site reste dispo).
    try:
        result = synchroniser_bibliotheque()
        logger.info(f"Bibliothèque de cours synchronisée : {result['files']} fichier(s), {len(result['added'])} nouveau(x)")
    except (Exception, SystemExit) as exc:
        logger.error(f"Import de la bibliothèque impossible au démarrage : {exc}", exc_info=True)

    try:
        synced_resumes = sync_resumes_to_disk()
        if synced_resumes:
            logger.info(f"Résumés matérialisés sur disque : {synced_resumes} fichier(s)")
    except Exception as exc:
        logger.warning(f"Synchronisation des résumés sur disque impossible au démarrage : {exc}")

    # Indexation RAG incrémentale en arrière-plan (ne bloque pas le démarrage HTTP)
    start_background_rag_sync(force=False)

    server = ThreadingHTTPServer((HOST, args.port), Handler)
    logger.info(f"EducMaths — serveur démarré sur http://localhost:{args.port}/ (écoute {HOST}:{args.port} uniquement)")
    logger.info(f"Données d'état persistées dans : {STATE_PATH}")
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
