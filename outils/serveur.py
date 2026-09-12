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
import http.server
import json
import os
import socketserver
import sys

PORT = 8743
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DATA_DIR = os.path.join(REPO_ROOT, "data")
STATE_PATH = os.path.join(DATA_DIR, "state.json")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=REPO_ROOT, **kwargs)

    def log_message(self, fmt, *args):
        # Coupe le bruit des requêtes /api/state répétées (autosave) dans la console.
        if "/api/state" in (args[0] if args else ""):
            return
        super().log_message(fmt, *args)

    def do_GET(self):
        if self.path == "/api/state":
            self._handle_get_state()
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/state":
            self._handle_post_state()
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
