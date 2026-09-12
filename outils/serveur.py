#!/usr/bin/env python3
"""
EducMaths — serveur local avec persistance sur disque.

Sert les fichiers du site comme `python3 -m http.server`, avec en plus une petite
API (`/api/state`) qui lit/écrit l'état complet du site (matières, notes, résumés,
TDs, tests, réglages...) dans data/state.json, à la racine du projet.

Pourquoi : auparavant, tout était stocké dans IndexedDB, propre à CHAQUE navigateur/
profil — une matière ajoutée ou une note prise dans un navigateur n'apparaissait pas
dans un autre, et un "Effacer les données de navigation" pouvait tout perdre. Avec ce
serveur, js/db.js synchronise IndexedDB (cache local rapide) avec data/state.json
(source de vérité, dans le dossier du projet) à chaque chargement et après chaque
modification : les données survivent au navigateur utilisé et aux nettoyages de cache.

Usage : identique à avant, juste le nom du script change.
    python3 outils/serveur.py
    # puis ouvre http://localhost:8743/index.html

data/state.json contient potentiellement une clé API (réglages IA) : il est exclu de
Git via .gitignore, comme js/config.local.js.
"""
import datetime
import http.server
import json
import os
import re
import socketserver
import sys
import urllib.parse

PORT = 8743
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DATA_DIR = os.path.join(REPO_ROOT, "data")
STATE_PATH = os.path.join(DATA_DIR, "state.json")
LIBRARY_DIR_NAME = "S7-2026-2027"
LIBRARY_PREFIX = LIBRARY_DIR_NAME + "/"

# Un segment de chemin (slug de matière, id de cours, nom de fichier de note) ne doit
# jamais pouvoir sortir de data/notes/ (pas de "..", pas de "/" ou "\") : ces valeurs
# viennent de l'URL/du corps de requête, donc potentiellement d'un client mal formé.
_SAFE_SEGMENT_RE = re.compile(r"^[^\\/\x00]+$")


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


def load_state():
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
    for c in subject.get("courses", []):
        lib = c.get("libraryFile") or ""
        if lib.startswith(LIBRARY_PREFIX):
            folder = lib[len(LIBRARY_PREFIX):].split("/", 1)[0]
            if folder:
                return subject, _safe_segment(folder)
    fallback = _slugify_note_title(subject.get("shortName") or subject.get("name") or slug)
    return subject, _safe_segment(fallback)


def resolve_course_notes_location(slug, course_id):
    state = load_state()
    subject, folder = resolve_subject_folder(state, slug)
    course = next((c for c in subject.get("courses", []) if c.get("id") == course_id), None)
    course_title = _slugify_note_title(course.get("title") if course else course_id)
    notes_dir = os.path.join(REPO_ROOT, LIBRARY_DIR_NAME, folder, "notes")
    return notes_dir, course_title


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=REPO_ROOT, **kwargs)

    def log_message(self, fmt, *args):
        # Coupe le bruit des requêtes /api/state répétées (autosave) dans la console.
        if "/api/state" in (args[0] if args else ""):
            return
        super().log_message(fmt, *args)

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/state":
            self._handle_get_state()
            return
        if parsed.path == "/api/notes":
            self._handle_list_notes(urllib.parse.parse_qs(parsed.query))
            return
        if parsed.path == "/api/notes/read":
            self._handle_read_note(urllib.parse.parse_qs(parsed.query))
            return
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/state":
            self._handle_post_state()
            return
        if parsed.path == "/api/notes/save":
            self._handle_save_note()
            return
        if parsed.path == "/api/notes/delete":
            self._handle_delete_note()
            return
        self.send_error(404, "Not found")

    def _handle_get_state(self):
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

    def _handle_post_state(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length) if length else b""
            dump = json.loads(raw.decode("utf-8")) if raw else {}
            if not isinstance(dump, dict) or dump.get("_app") != "educmaths":
                raise ValueError("format inattendu (dump._app != 'educmaths')")
        except Exception as exc:
            self.send_error(400, f"Corps invalide : {exc}")
            return

        os.makedirs(DATA_DIR, exist_ok=True)
        # Écriture atomique (fichier temporaire + remplacement) : une coupure de courant
        # ou un crash en plein milieu de l'écriture ne doit jamais corrompre l'état déjà
        # sauvegardé — le pire cas possible reste "on perd la toute dernière sauvegarde".
        tmp_path = STATE_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(dump, f, ensure_ascii=False)
        os.replace(tmp_path, STATE_PATH)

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
        # params_or_body vient soit de parse_qs (valeurs = listes), soit d'un corps JSON
        # (valeurs = chaînes) : on gère les deux formes.
        def get(name):
            v = params_or_body.get(name, "")
            return v[0] if isinstance(v, list) else v
        slug = _safe_segment(get("slug"))
        course = _safe_segment(get("course"))
        return resolve_course_notes_location(slug, course)

    # ---- Notes de cours : chaque note est un simple fichier .md dans le dossier de
    # la matière concernée, sous S7-2026-2027/<dossier matière>/notes/, nommé
    # "<Titre du cours> — <Titre de la note>.md" pour qu'on puisse les distinguer et
    # les retrouver facilement même hors de la plateforme (explorateur de fichiers,
    # éditeur de texte...) ; un fichier .md ajouté à la main dans ce dossier avec ce
    # même format de nom apparaîtra dans la liste des notes du cours correspondant. ----

    def _handle_list_notes(self, query):
        try:
            dir_path, course_title = self._course_from(query)
        except ValueError as exc:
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
        self._send_json(200, notes)

    def _handle_read_note(self, query):
        try:
            dir_path, course_title = self._course_from(query)
            name = _safe_segment(query.get("name", [""])[0])
        except ValueError as exc:
            self.send_error(400, str(exc))
            return
        full = os.path.join(dir_path, name)
        if not os.path.isfile(full):
            self.send_error(404, "Note introuvable")
            return
        with open(full, "r", encoding="utf-8") as f:
            text = f.read()
        prefix = f"{course_title} — "
        title = name[len(prefix):-3] if name.startswith(prefix) and name.lower().endswith(".md") else name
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
            self.send_error(400, f"Corps invalide : {exc}")
            return

        os.makedirs(dir_path, exist_ok=True)
        base = f"{course_title} — {note_title}"
        old_path = os.path.join(dir_path, old_name) if old_name else None
        desired_name = old_name if old_name and old_name[:-3] == base else _unique_note_filename(dir_path, base, exclude=old_name)

        if old_path and os.path.exists(old_path) and desired_name != old_name:
            new_path = os.path.join(dir_path, desired_name)
            os.rename(old_path, new_path)
        final_path = os.path.join(dir_path, desired_name)
        with open(final_path, "w", encoding="utf-8") as f:
            f.write(text)

        stat = os.stat(final_path)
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
            self.send_error(400, f"Corps invalide : {exc}")
            return
        full = os.path.join(dir_path, name)
        if os.path.isfile(full):
            os.remove(full)
        self.send_response(204)
        self.end_headers()


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"EducMaths — serveur démarré sur http://localhost:{PORT}/")
    print(f"Données persistées dans : {STATE_PATH}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêt du serveur.")
        server.shutdown()


if __name__ == "__main__":
    sys.exit(main())
