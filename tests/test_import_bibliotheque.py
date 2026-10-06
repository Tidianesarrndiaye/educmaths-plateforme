#!/usr/bin/env python3
"""
Tests de la synchronisation de la bibliothèque de cours : importer_cours.sync_library()
et l'endpoint POST /api/importer du serveur (bouton « Importer les nouveaux fichiers »).
Tout se passe dans un dépôt temporaire : aucun fichier du projet n'est modifié.
"""
import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import importer_cours
# pyrefly: ignore [missing-import]
import serveur

TP2_PATH = "S7-2026-2027/Data-Analysis/TPs/TP2.pdf"


def touch(repo, rel_path):
    full = os.path.join(repo, *rel_path.split("/"))
    os.makedirs(os.path.dirname(full), exist_ok=True)
    open(full, "wb").close()


def make_repo(tmp):
    os.makedirs(os.path.join(tmp, "js"))
    touch(tmp, "S7-2026-2027/Data-Analysis/Cours Data Analysis.pdf")
    return tmp


class TestSyncLibrary(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = make_repo(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def sync(self):
        return importer_cours.sync_library(self.repo, log=lambda _msg: None)

    def test_reports_only_files_added_since_previous_sync(self):
        first = self.sync()
        self.assertEqual([f["label"] for f in first["added"]], ["Cours Data Analysis"])

        touch(self.repo, TP2_PATH)
        touch(self.repo, "S7-2026-2027/Data-Analysis/TPs/donnees/athlete_events.csv")  # non prévisualisable : ignoré
        second = self.sync()
        self.assertEqual(second["added"], [{"subject": "Data Analysis", "label": "TP2", "file": TP2_PATH}])

        self.assertEqual(self.sync()["added"], [])
        with open(os.path.join(self.repo, "js", "data-library.js"), encoding="utf-8") as f:
            self.assertIn("TP2.pdf", f.read())

    def test_missing_library_folder_raises(self):
        with tempfile.TemporaryDirectory() as empty:
            with self.assertRaises(FileNotFoundError):
                importer_cours.sync_library(empty, log=lambda _msg: None)

    def test_td_statements_named_enonce_and_one_correction_for_all_tds(self):
        folder = "S7-2026-2027/Physique statistique/TDs/"
        for name in ("Enoncé TD n°1.pdf", "Enoncé TD n°2 .pdf", "Phy Stat correction TDs.pdf", "Physique exam 2019.pdf"):
            touch(self.repo, folder + name)
        touch(self.repo, "S7-2026-2027/Physique statistique/Correction examen.pdf")  # pas une correction de TD
        self.sync()

        with open(os.path.join(self.repo, "js", "data-library.js"), encoding="utf-8") as f:
            library = json.loads(f.read().split("window.COURSE_LIBRARY = ", 1)[1].rstrip().rstrip(";"))
        entry = library["physique-statistique"]
        self.assertEqual([td["number"] for td in entry["tdStatements"]], [1, 2])
        self.assertEqual(
            [(c["number"], c["file"]) for c in entry["correctionStatements"]],
            [(None, folder + "Phy Stat correction TDs.pdf")],
        )


class TestImportEndpoint(unittest.TestCase):
    def test_post_importer_returns_new_files_and_library_is_never_cached(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(serveur, "REPO_ROOT", make_repo(tmp)):
            httpd = serveur.ThreadingHTTPServer(("127.0.0.1", 0), serveur.Handler)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1])

                conn.request("POST", "/api/importer")
                resp = conn.getresponse()
                body = json.loads(resp.read())
                self.assertEqual(resp.status, 200)
                self.assertTrue(body["ok"])
                self.assertEqual([f["label"] for f in body["added"]], ["Cours Data Analysis"])

                touch(tmp, TP2_PATH)
                conn.request("POST", "/api/importer")
                body = json.loads(conn.getresponse().read())
                self.assertEqual([f["file"] for f in body["added"]], [TP2_PATH])

                conn.request("GET", "/js/data-library.js")
                resp = conn.getresponse()
                resp.read()
                self.assertEqual(resp.getheader("Cache-Control"), "no-store")
            finally:
                httpd.shutdown()
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
