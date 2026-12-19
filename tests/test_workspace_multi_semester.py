#!/usr/bin/env python3
"""
Tests d'intégration et de non-régression pour EV-09 (multi-semestres & cycles)
et EV-10 (profils configurables multi-niveaux & multi-établissements).
Tout s'exécute dans un dossier temporaire isolé sans jamais toucher data/ ni S7-2026-2027/.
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
import rag_index
# pyrefly: ignore [missing-import]
import regenerer_donnees
# pyrefly: ignore [missing-import]
import serveur
# pyrefly: ignore [missing-import]
import state_store
# pyrefly: ignore [missing-import]
import workspace_config


def touch_text(repo, rel_path, content=""):
    full = os.path.join(repo, *rel_path.split("/"))
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(content)
    return full


class TestWorkspaceMultiSemester(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = self.tmp.name
        self.data_dir = os.path.join(self.repo, "data")
        self.state_path = os.path.join(self.data_dir, "state.json")
        self.db_path = os.path.join(self.data_dir, "educmaths.sqlite")
        self.rag_db_path = os.path.join(self.data_dir, "rag_index.sqlite")
        os.makedirs(self.data_dir, exist_ok=True)
        os.makedirs(os.path.join(self.repo, "js"), exist_ok=True)

        # Semestre 7 (historique) + Semestre 8 (nouveau cycle)
        touch_text(self.repo, "S7-2026-2027/EDP/Cours1.md", "# Lax-Milgram S7\nFormulation variationnelle coercive.")
        touch_text(self.repo, "S8-2026-2027/Algebre_L3/Cours1.md", "# Théorie des groupes S8\nThéorème de Lagrange et sous-groupes normaux.")
        # Dossier nommé comme une matière ECC mais utilisé avec un profil générique non-ECC
        touch_text(self.repo, "S8-2026-2027/Bifurcation/Cours1.md", "# Bifurcation générique\nContenu hors ECC.")

        self.initial_state = {
            "_app": "educmaths",
            "_version": 3,
            "stores": {
                "settings": [
                    {
                        "key": "semesters",
                        "value": [
                            {
                                "id": "s7-2026-2027",
                                "code": "S7",
                                "label": "Semestre 7",
                                "cycle": "2A",
                                "academicYear": "2026-2027",
                                "startDate": "2026-09-02",
                                "libraryDir": "S7-2026-2027",
                                "archived": False,
                                "isLegacyDefault": True,
                            },
                            {
                                "id": "s8-2026-2027",
                                "code": "S8",
                                "label": "Semestre 8",
                                "cycle": "L3",
                                "academicYear": "2026-2027",
                                "startDate": "2027-01-18",
                                "libraryDir": "S8-2026-2027",
                                "archived": False,
                                "isLegacyDefault": False,
                            },
                        ],
                    },
                    {"key": "activeSemesterId", "value": "s8-2026-2027"},
                    {
                        "key": "workspaceProfile",
                        "value": {
                            "id": "universite-licence-master",
                            "institution": "Université Exemple",
                            "edtAdapter": "generic",
                            "useLegacyEccSeed": False,
                        },
                    },
                ],
                "subjects": [
                    {
                        "slug": "edp",
                        "semesterId": "s7-2026-2027",
                        "name": "Équations aux dérivées partielles",
                        "shortName": "EDP",
                        "sourceFolder": "EDP",
                        "sourceFolders": ["EDP"],
                        "courses": [
                            {
                                "id": "cm1",
                                "title": "Cours 1 S7",
                                "type": "cours",
                                "libraryFile": "S7-2026-2027/EDP/Cours1.md",
                                "sourceFolder": "EDP",
                            }
                        ],
                    },
                    {
                        "slug": "s8-algebre",
                        "semesterId": "s8-2026-2027",
                        "name": "Algèbre L3",
                        "shortName": "Algèbre",
                        "sourceFolder": "Algebre_L3",
                        "sourceFolders": ["Algebre_L3"],
                        "courses": [
                            {
                                "id": "cm1",
                                "title": "Groupes et anneaux",
                                "type": "cours",
                                "libraryFile": "S8-2026-2027/Algebre_L3/Cours1.md",
                                "sourceFolder": "Algebre_L3",
                            }
                        ],
                    },
                ],
                "progress": [],
                "tds": [],
                "tests": [],
                "attempts": [],
                "chat": [],
                "schedule": [],
                "viewer_transfer": [],
            },
        }
        state_store.save_full_state(self.db_path, self.initial_state, repo_root=self.repo)

    def tearDown(self):
        self.tmp.cleanup()

    def test_workspace_config_validation_and_resolution(self):
        self.assertTrue(workspace_config.is_safe_library_dir("S8-2026-2027"))
        self.assertTrue(workspace_config.is_safe_library_dir("L3_Maths"))
        for bad in ("", ".", "..", ".hidden", "../evil", "a/b", "a\\b", "data", "js", "outils", "https:"):
            self.assertFalse(workspace_config.is_safe_library_dir(bad), msg=f"devrait rejeter {bad!r}")

        active = workspace_config.get_active_semester(self.repo, db_path=self.db_path)
        self.assertEqual(active["id"], "s8-2026-2027")
        self.assertEqual(workspace_config.get_active_library_dir(self.repo, db_path=self.db_path), "S8-2026-2027")

        # Repli sur S7 dans un dépôt sans configuration
        with tempfile.TemporaryDirectory() as empty_repo:
            fallback = workspace_config.get_active_semester(empty_repo)
            self.assertEqual(fallback["id"], workspace_config.DEFAULT_SEMESTER_ID)
            self.assertEqual(fallback["libraryDir"], workspace_config.DEFAULT_LIBRARY_DIR)

    def test_server_defers_library_setup_until_workspace_is_configured(self):
        with mock.patch.object(serveur.workspace_config, "load_settings_map", return_value={}):
            self.assertFalse(serveur._workspace_setup_is_complete())
        with mock.patch.object(
            serveur.workspace_config,
            "load_settings_map",
            return_value={"workspaceSetupComplete": False, "workspaceProfile": {"id": "generique"}},
        ):
            self.assertFalse(serveur._workspace_setup_is_complete())
        with mock.patch.object(
            serveur.workspace_config,
            "load_settings_map",
            return_value={
                "workspaceProfile": {"id": "universite-licence-master"},
                "semesters": [{"id": "l3-s5"}],
            },
        ):
            self.assertTrue(serveur._workspace_setup_is_complete())

    def test_importer_cours_isolates_s8_and_skips_legacy_ecc_profs(self):
        res_s8 = importer_cours.sync_library(self.repo, log=lambda _m: None)
        self.assertEqual(res_s8["libraryDir"], "S8-2026-2027")
        self.assertEqual(res_s8["semesterId"], "s8-2026-2027")
        self.assertIn("s8-algebre", res_s8["library"])
        self.assertNotIn("edp", res_s8["library"])

        # Avec useLegacyEccSeed=False, le dossier "Bifurcation" ne reçoit pas "N. Damil" (ECC)
        self.assertIn("bifurcation", res_s8["library"])
        self.assertEqual(res_s8["library"]["bifurcation"]["subjectMeta"]["prof"], "")

        # Le marqueur COURSE_LIBRARY_DIR doit précéder COURSE_LIBRARY pour la rétrocompatibilité
        with open(os.path.join(self.repo, "js", "data-library.js"), "r", encoding="utf-8") as f:
            content = f.read()
        self.assertIn('window.COURSE_LIBRARY_DIR = "S8-2026-2027";', content)
        parsed = json.loads(content.split("window.COURSE_LIBRARY = ", 1)[1].rstrip().rstrip(";"))
        self.assertIn("s8-algebre", parsed)

        # Dossier vide autorisé uniquement si allow_empty=True
        os.makedirs(os.path.join(self.repo, "S9-Vide"), exist_ok=True)
        empty_res = importer_cours.sync_library(
            self.repo, log=lambda _m: None, library_dir="S9-Vide", semester_id="s9", allow_empty=True, write_js=False
        )
        self.assertEqual(empty_res["library"], {})

    def test_rag_index_isolates_s7_and_s8(self):
        s7_sync = rag_index.sync_rag_index(
            self.repo, self.rag_db_path, library_dir="S7-2026-2027", semester_id="s7-2026-2027"
        )
        self.assertEqual(s7_sync["indexed"], 1)
        s8_sync = rag_index.sync_rag_index(
            self.repo, self.rag_db_path, library_dir="S8-2026-2027", semester_id="s8-2026-2027"
        )
        self.assertEqual(s8_sync["indexed"], 2)

        # La réindexation de S8 ne doit pas supprimer S7
        status_all = rag_index.get_rag_status(self.rag_db_path)
        self.assertEqual(status_all["indexedFiles"], 3)
        status_s7 = rag_index.get_rag_status(self.rag_db_path, semester_id="s7-2026-2027", library_dir="S7-2026-2027")
        self.assertEqual(status_s7["indexedFiles"], 1)
        status_s8 = rag_index.get_rag_status(self.rag_db_path, semester_id="s8-2026-2027", library_dir="S8-2026-2027")
        self.assertEqual(status_s8["indexedFiles"], 2)

        # Recherche scopée par semestre
        hit_s8 = rag_index.search_rag(
            self.rag_db_path, "Lagrange", semester_id="s8-2026-2027", library_dir="S8-2026-2027"
        )
        self.assertEqual(len(hit_s8["results"]), 1)
        self.assertTrue(hit_s8["results"][0]["relPath"].startswith("S8-2026-2027/"))

        miss_s7 = rag_index.search_rag(
            self.rag_db_path, "Lagrange", semester_id="s7-2026-2027", library_dir="S7-2026-2027"
        )
        self.assertEqual(miss_s7["results"], [])

    def test_regenerer_donnees_generic_profile_keeps_electives(self):
        self.assertFalse(regenerer_donnees.is_relevant_elective("CR1-Module optionnel"))
        self.assertTrue(regenerer_donnees.is_relevant_elective("CR1-Module optionnel", profile={"edtAdapter": "generic"}))

    def test_http_endpoints_for_semesters_notes_library_and_search(self):
        with mock.patch.object(serveur, "REPO_ROOT", self.repo), \
             mock.patch.object(serveur, "DATA_DIR", self.data_dir), \
             mock.patch.object(serveur, "STATE_PATH", self.state_path), \
             mock.patch.object(serveur, "STATE_DB_PATH", self.db_path), \
             mock.patch.object(serveur, "RAG_DB_PATH", self.rag_db_path):
            httpd = serveur.ThreadingHTTPServer(("127.0.0.1", 0), serveur.Handler)
            port = httpd.server_address[1]
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)

                # 1) GET /api/library sur un dossier non encore créé -> exists=False (pas d'erreur 500)
                conn.request("GET", "/api/library?semester=s9-futur&libraryDir=S9-2027-2028")
                resp = conn.getresponse()
                lib_missing = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(resp.status, 200)
                self.assertFalse(lib_missing["exists"])

                # 2) POST /api/semesters/init-dir : rejet traversal + création valide
                conn.request(
                    "POST",
                    "/api/semesters/init-dir",
                    body=json.dumps({"libraryDir": "../evil"}),
                    headers={"Content-Type": "application/json"},
                )
                bad_resp = conn.getresponse()
                bad_resp.read()
                self.assertEqual(bad_resp.status, 400)

                conn.request(
                    "POST",
                    "/api/semesters/init-dir",
                    body=json.dumps({"libraryDir": "S9-2027-2028", "folders": ["Topologie"]}),
                    headers={"Content-Type": "application/json"},
                )
                ok_resp = conn.getresponse()
                ok_body = json.loads(ok_resp.read().decode("utf-8"))
                self.assertEqual(ok_resp.status, 200)
                self.assertTrue(ok_body["created"])
                self.assertTrue(os.path.isdir(os.path.join(self.repo, "S9-2027-2028", "Topologie")))

                # 3) Sauvegarde de note & résumé dans S8 (pas S7!)
                conn.request(
                    "POST",
                    "/api/notes/save",
                    body=json.dumps({
                        "slug": "s8-algebre",
                        "course": "cm1",
                        "title": "Sous-groupes",
                        "text": "Un sous-groupe distingué H est stable par conjugaison.",
                    }),
                    headers={"Content-Type": "application/json"},
                )
                note_resp = conn.getresponse()
                note_resp.read()
                self.assertEqual(note_resp.status, 200)
                self.assertTrue(
                    os.path.isfile(os.path.join(self.repo, "S8-2026-2027", "Algebre_L3", "notes", "Groupes et anneaux — Sous-groupes.md"))
                )

                conn.request(
                    "POST",
                    "/api/resumes/save",
                    body=json.dumps({
                        "slug": "s8-algebre",
                        "course": "cm1",
                        "text": "## Synthèse groupes\nThéorème d'isomorphisme.",
                    }),
                    headers={"Content-Type": "application/json"},
                )
                res_resp = conn.getresponse()
                res_resp.read()
                self.assertEqual(res_resp.status, 200)
                self.assertTrue(
                    os.path.isfile(os.path.join(self.repo, "S8-2026-2027", "Algebre_L3", "resumes", "Groupes et anneaux.md"))
                )

                # 4) Recherche globale isolée par semestre vs "all"
                serveur.invalidate_search_cache()
                conn.request("GET", "/api/search?q=conjugaison&semester=s7-2026-2027")
                s7_search = json.loads(conn.getresponse().read().decode("utf-8"))
                self.assertEqual(s7_search["total"], 0)

                conn.request("GET", "/api/search?q=conjugaison&semester=s8-2026-2027")
                s8_search = json.loads(conn.getresponse().read().decode("utf-8"))
                self.assertEqual(s8_search["total"], 1)
                self.assertEqual(s8_search["results"][0]["subjectSlug"], "s8-algebre")

                conn.request("GET", "/api/search?q=Cours&semester=all")
                all_search = json.loads(conn.getresponse().read().decode("utf-8"))
                sem_ids = {r.get("semesterId") for r in all_search["results"]}
                self.assertIn("s7-2026-2027", sem_ids)
                self.assertIn("s8-2026-2027", sem_ids)

                conn.close()
            finally:
                httpd.shutdown()
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
