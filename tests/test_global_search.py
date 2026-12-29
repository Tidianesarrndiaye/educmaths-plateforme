#!/usr/bin/env python3
"""
Tests unitaires et HTTP pour la recherche globale transversale (EV-02 : /api/search).
"""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import serveur


class TestGlobalSearch(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.repo_root = self.temp_dir.name
        self.data_dir = os.path.join(self.repo_root, "data")
        self.state_path = os.path.join(self.data_dir, "state.json")
        os.makedirs(self.data_dir, exist_ok=True)
        os.makedirs(os.path.join(self.repo_root, "js"), exist_ok=True)

        # Arborescence de bibliothèque factice
        edp_dir = os.path.join(self.repo_root, serveur.LIBRARY_DIR_NAME, "EDP")
        os.makedirs(os.path.join(edp_dir, "notes"), exist_ok=True)
        os.makedirs(os.path.join(edp_dir, "resumes"), exist_ok=True)

        ro_dir = os.path.join(self.repo_root, serveur.LIBRARY_DIR_NAME, "RO")
        os.makedirs(os.path.join(ro_dir, "notes"), exist_ok=True)

        # Note Markdown sur disque (avec accents)
        with open(os.path.join(edp_dir, "notes", "Cours 1 — Théorème de Lax-Milgram.md"), "w", encoding="utf-8") as f:
            f.write(
                "# Théorème de Lax-Milgram\n\n"
                "Soit $H$ un espace de Hilbert et $a$ une forme bilinéaire continue et coercive. "
                "Alors il existe une unique solution faible au problème variationnel.\n"
            )

        # Résumé sur disque pour EDP cm1
        with open(os.path.join(edp_dir, "resumes", "Cours 1.md"), "w", encoding="utf-8") as f:
            f.write("## Points clés\n- Formulation variationnelle et lemme de Céa.\n")

        # Note pour RO
        with open(os.path.join(ro_dir, "notes", "Simplexe — Dualité.md"), "w", encoding="utf-8") as f:
            f.write("Le théorème de dualité forte relie le primal et le dual.\n")

        # Note longue pour vérifier les mots vides ("de"), la fenêtre d'extrait et l'absence de faux positifs
        with open(os.path.join(edp_dir, "notes", "Cours 1 — Formules probas.md"), "w", encoding="utf-8") as f:
            f.write(
                "## 1. Le concept de variable aléatoire\n"
                "Les modèles statistiques en simulation permettent d'étudier de nombreux phénomènes. "
                + ("Blabla introductif de contexte. " * 12)
                + "\n## 2. Loi continue\nLa fonction de densité f(x) vérifie l'intégrale égale à 1.\n"
            )

        # state.json avec une matière active, une seconde matière, une matière supprimée et des exclusions
        state = {
            "_app": "educmaths",
            "_version": 3,
            "stores": {
                "settings": [
                    {"key": "deletedSubjectSlugs", "value": ["archive-supprimee"]},
                ],
                "subjects": [
                    {
                        "slug": "edp",
                        "name": "Équations aux Dérivées Partielles",
                        "shortName": "EDP",
                        "prof": "Prof. Martin",
                        "color": "#4f6df5",
                        "sourceFolder": "EDP",
                        "sourceFolders": ["EDP"],
                        "excludedLibraryIds": ["cm-exclu"],
                        "excludedTdFiles": ["S7-2026-2027/EDP/TD/TD_exclu.pdf"],
                        "excludedCorrectionFiles": ["S7-2026-2027/EDP/Corrections/Corr_exclu.pdf"],
                        "excludedComplementFiles": ["S7-2026-2027/EDP/Complements/Comp_exclu.pdf"],
                        "courses": [
                            {
                                "id": "cm1",
                                "title": "Cours 1",
                                "type": "cours",
                                "libraryFile": "S7-2026-2027/EDP/Poly_EDP_Variationnel.pdf",
                                "sourceFolder": "EDP",
                            },
                        ],
                    },
                    {
                        "slug": "ro",
                        "name": "Recherche Opérationnelle",
                        "shortName": "RO",
                        "prof": "Prof. Durand",
                        "color": "#16a34a",
                        "sourceFolder": "RO",
                        "sourceFolders": ["RO"],
                        "courses": [
                            {"id": "c1", "title": "Simplexe", "type": "cours", "sourceFolder": "RO"},
                        ],
                    },
                    {
                        "slug": "archive-supprimee",
                        "name": "Ancienne Matière Lax-Milgram",
                        "shortName": "OLD",
                        "courses": [{"id": "c0", "title": "Cours Lax-Milgram", "type": "cours"}],
                    },
                ],
                "progress": [
                    {
                        "key": "ro::c1",
                        "slug": "ro",
                        "courseId": "c1",
                        "resume": {"text": "Résumé en mémoire : algorithme du simplexe et pivotage de Bland."},
                    },
                ],
            },
        }
        with open(self.state_path, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)

        # js/data-library.js avec supports actifs et supports exclus
        library = {
            "edp": {
                "sourceFolders": ["EDP"],
                "subjectMeta": {"name": "Équations aux Dérivées Partielles", "shortName": "EDP", "sourceFolder": "EDP"},
                "chapters": [
                    {"id": "cm1", "title": "Cours 1", "file": "S7-2026-2027/EDP/Poly_EDP_Variationnel.pdf", "kind": "pdf"},
                ],
                "tdStatements": [
                    {"label": "TD 1 — Espaces de Sobolev", "file": "S7-2026-2027/EDP/TD/TD1_Sobolev.pdf", "kind": "pdf"},
                    {"label": "TD Exclu — Sobolev caché", "file": "S7-2026-2027/EDP/TD/TD_exclu.pdf", "kind": "pdf"},
                ],
                "correctionStatements": [
                    {"label": "Correction TD 1 Sobolev", "file": "S7-2026-2027/EDP/Corrections/Corr1_Sobolev.pdf", "kind": "pdf"},
                    {"label": "Correction exclue Sobolev", "file": "S7-2026-2027/EDP/Corrections/Corr_exclu.pdf", "kind": "pdf"},
                ],
                "complements": [
                    {"label": "Formulaire de Sobolev", "file": "S7-2026-2027/EDP/Complements/Formulaire_Sobolev.pdf", "kind": "pdf"},
                    {"label": "Complément exclu Sobolev", "file": "S7-2026-2027/EDP/Complements/Comp_exclu.pdf", "kind": "pdf"},
                ],
            }
        }
        with open(os.path.join(self.repo_root, "js", "data-library.js"), "w", encoding="utf-8") as f:
            f.write("window.COURSE_LIBRARY = " + json.dumps(library, ensure_ascii=False) + ";\n")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_search_finds_note_content_accent_insensitive_and_builds_direct_url(self):
        res = serveur.global_search("theoreme lax milgram", repo_root=self.repo_root, state_path=self.state_path)
        self.assertEqual(res["total"], 1)
        item = res["results"][0]
        self.assertEqual(item["type"], "note")
        self.assertEqual(item["subjectSlug"], "edp")
        self.assertEqual(item["courseId"], "cm1")
        self.assertEqual(item["title"], "Théorème de Lax-Milgram")
        self.assertIn("forme bilinéaire", item["snippet"])
        self.assertIn("cours.html?slug=edp&id=cm1&tab=contenu&note=", item["url"])
        self.assertFalse(item["openInNewTab"])

    def test_search_finds_resumes_from_disk_and_state_fallback(self):
        res_disk = serveur.global_search("lemme de cea", repo_root=self.repo_root, state_path=self.state_path)
        self.assertEqual(res_disk["total"], 1)
        self.assertEqual(res_disk["results"][0]["type"], "resume")
        self.assertEqual(res_disk["results"][0]["url"], "cours.html?slug=edp&id=cm1&tab=resume")

        res_state = serveur.global_search("pivotage de bland", repo_root=self.repo_root, state_path=self.state_path)
        self.assertEqual(res_state["total"], 1)
        self.assertEqual(res_state["results"][0]["type"], "resume")
        self.assertEqual(res_state["results"][0]["subjectSlug"], "ro")
        self.assertEqual(res_state["results"][0]["url"], "cours.html?slug=ro&id=c1&tab=resume")

    def test_search_respects_all_library_and_subject_exclusions(self):
        # Les supports exclus (TD, Correction, Complément) ne doivent pas apparaître
        res = serveur.global_search("sobolev", repo_root=self.repo_root, state_path=self.state_path)
        files = {r["file"] for r in res["results"]}
        self.assertEqual(files, {
            "S7-2026-2027/EDP/TD/TD1_Sobolev.pdf",
            "S7-2026-2027/EDP/Corrections/Corr1_Sobolev.pdf",
            "S7-2026-2027/EDP/Complements/Formulaire_Sobolev.pdf",
        })
        self.assertTrue(all(r["openInNewTab"] and r["url"].startswith("lecteur.html?") and "kind=pdf" in r["url"] for r in res["results"]))
        self.assertTrue(serveur.search_index._build_viewer_url("S7-2026-2027/EDP/fiche.docx", "Fiche").startswith("lecteur.html?"))
        self.assertTrue(serveur.search_index._build_viewer_url("S7-2026-2027/EDP/schema.png", "Schema").endswith(".png"))

        # La matière supprimée (deletedSubjectSlugs) ne doit jamais apparaître
        res_del = serveur.global_search("ancienne matiere", repo_root=self.repo_root, state_path=self.state_path)
        self.assertEqual(res_del["total"], 0)

    def test_search_type_and_slug_filters_preserve_counts(self):
        res = serveur.global_search("variationnel", type_filter="resume", repo_root=self.repo_root, state_path=self.state_path)
        # "variationnel" apparaît dans le cours (via Poly_EDP_Variationnel.pdf), support cours, note et résumé
        self.assertGreaterEqual(res["counts"]["all"], 3)
        self.assertEqual(res["counts"]["resume"], 1)
        self.assertEqual(len(res["results"]), 1)
        self.assertEqual(res["results"][0]["type"], "resume")

        res_ro = serveur.global_search("theoreme", slug_filter="ro", repo_root=self.repo_root, state_path=self.state_path)
        self.assertEqual(res_ro["total"], 1)
        self.assertEqual(res_ro["results"][0]["subjectSlug"], "ro")

    def test_search_ignores_stopwords_and_centers_snippet_on_exact_phrase(self):
        serveur.invalidate_search_cache()
        res = serveur.global_search("fonction de densité", repo_root=self.repo_root, state_path=self.state_path)
        self.assertEqual(res["total"], 1)
        item = res["results"][0]
        self.assertEqual(item["title"], "Formules probas")
        # L'extrait doit être centré sur "fonction de densité", pas sur le premier "de" en début de note
        self.assertIn("fonction de densité", item["snippet"].lower())
        self.assertNotIn("concept de variable", item["snippet"].lower())

    def test_send_json_ignores_client_abort_without_error_log(self):
        handler = serveur.Handler.__new__(serveur.Handler)
        handler.address_string = lambda: "127.0.0.1"
        handler.send_response = lambda code: None
        handler.send_header = lambda k, v: None
        handler.end_headers = lambda: None
        handler.wfile = mock.MagicMock()
        handler.wfile.write.side_effect = ConnectionAbortedError("WinError 10053")

        with mock.patch.object(serveur.logger, "error") as mock_err:
            handler._send_json(200, {"ok": True})
        mock_err.assert_not_called()

    def test_http_api_search_endpoint(self):
        with mock.patch.object(serveur, "REPO_ROOT", self.repo_root), \
             mock.patch.object(serveur, "STATE_PATH", self.state_path):
            httpd = serveur.ThreadingHTTPServer(("127.0.0.1", 0), serveur.Handler)
            port = httpd.server_address[1]
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                url = f"http://127.0.0.1:{port}/api/search?q={urllib.parse.quote('dualité forte')}"
                with urllib.request.urlopen(url, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    data = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(data["total"], 1)
                self.assertEqual(data["results"][0]["type"], "note")
                self.assertEqual(data["results"][0]["subjectSlug"], "ro")

                # Un slug invalide (path traversal) doit retourner 400
                bad_url = f"http://127.0.0.1:{port}/api/search?q=test&slug=../secret"
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(bad_url, timeout=5)
                self.assertEqual(ctx.exception.code, 400)
            finally:
                httpd.shutdown()
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
