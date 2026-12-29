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


def save_subjects(repo, subjects):
    os.makedirs(os.path.join(repo, "data"), exist_ok=True)
    with open(os.path.join(repo, "data", "state.json"), "w", encoding="utf-8") as state_file:
        json.dump({"_app": "educmaths", "stores": {"subjects": subjects}}, state_file)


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

    def test_alias_folders_merge_without_losing_optimisation_tps(self):
        old_course = "S7-2026-2027/optim-stochastique/Cours.pdf"
        touch(self.repo, old_course)
        self.sync()
        touch(self.repo, "S7-2026-2027/Optimisation Stochastique/Cours.pdf")
        touch(self.repo, "S7-2026-2027/Optimisation Stochastique/TP1-SGD.pdf")
        touch(self.repo, "S7-2026-2027/Optimisation Stochastique/TD1-Correction.pdf")
        result = self.sync()
        entry = result["library"]["optim-stochastique"]
        self.assertEqual([course["file"] for course in entry["chapters"]], [old_course])
        self.assertEqual([td["label"] for td in entry["tdStatements"]], ["TP"])
        self.assertEqual(len(entry["correctionStatements"]), 1)
        self.assertEqual(entry["subjectMeta"]["sourceFolder"], "optim-stochastique")
        self.assertEqual(set(entry["sourceFolders"]), {"optim-stochastique", "Optimisation Stochastique"})
        self.assertFalse(self.sync()["changed"])

    def test_same_course_name_with_different_contents_keeps_both(self):
        for folder, content in (("optim-stochastique", "original"), ("Optimisation Stochastique", "nouveau")):
            path = "S7-2026-2027/" + folder + "/Cours.pdf"
            touch(self.repo, path)
            with open(os.path.join(self.repo, path), "w") as course_file:
                course_file.write(content)
        chapters = self.sync()["library"]["optim-stochastique"]["chapters"]
        self.assertEqual(len(chapters), 2)
        self.assertEqual(len({course["id"] for course in chapters}), 2)

    def test_tps_without_numbers_and_nested_statements_are_not_courses(self):
        prefix = "S7-2026-2027/Data-Analysis/"
        for filename in ("TP_gradient.pdf", "TP_EF_2026_2027_.pdf", "TPs/atelier.pdf",
                         "TP 3/Enonce.pdf", "TPs/Corrections/solution.pdf", "TD n°2.pdf"):
            touch(self.repo, prefix + filename)
        entry = self.sync()["library"]["data-analysis"]
        self.assertEqual(len(entry["chapters"]), 1)
        self.assertEqual(len(entry["tdStatements"]), 5)
        by_title = {td["title"]: td for td in entry["tdStatements"]}
        self.assertIsNone(by_title["TP gradient"]["number"])
        self.assertIsNone(by_title["TP EF 2026 2027"]["number"])
        self.assertEqual(by_title["Enonce"]["number"], 3)
        self.assertEqual(by_title["TD n°2"]["number"], 2)
        self.assertEqual(len(entry["correctionStatements"]), 1)

    def test_user_subject_slug_and_metadata_are_reused_for_manual_folder(self):
        save_subjects(self.repo, [{"slug": "analyse-numerique-abcd", "name": "Analyse numérique",
                                  "shortName": "AN", "prof": "Mon professeur", "color": "#123456"}])
        touch(self.repo, "S7-2026-2027/Analyse numérique/TP.pdf")
        result = self.sync()
        self.assertNotIn("analyse-numerique", result["library"])
        meta = result["library"]["analyse-numerique-abcd"]["subjectMeta"]
        self.assertEqual(meta["shortName"], "AN")
        self.assertEqual(meta["prof"], "Mon professeur")
        self.assertEqual(meta["color"], "#123456")

    def test_exercise_lists_exclude_images_and_project_assets(self):
        prefix = "S7-2026-2027/Data-Analysis/"
        documents = ["TPs/TP3.pdf", "TPs/atelier.md", "TPs/tp3-powerbi/Enonce.txt"]
        corrections = ["TPs/tp3-powerbi/PLAN_REALISATION_TP3_POWERBI.pdf",
                       "TPs/Corrections/solution.pdf"]
        assets = ["TPs/tp3-powerbi/sources/img/p1_vue_generale.png",
                  "TPs/tp3-powerbi/code/dax/00_TOUTES_LES_MESURES_lecture.txt",
                  "TPs/tp3-powerbi/sources/TP3-document-interne.pdf",
                  "TPs/TP3-illustration.png", "TPs/photo.jpg",
                  "TPs/Corrections/images/TD3-correction.pdf",
                  "TPs/Corrections/sources/solution.txt",
                  "TPs/Corrections/correction-TP3.webp"]
        for filename in documents + corrections + assets:
            touch(self.repo, prefix + filename)
        entry = self.sync()["library"]["data-analysis"]
        self.assertEqual({td["file"] for td in entry["tdStatements"]}, {prefix + f for f in documents})
        self.assertEqual({td["file"] for td in entry["correctionStatements"]}, {prefix + f for f in corrections})
        for filename in assets:
            self.assertTrue(os.path.isfile(os.path.join(self.repo, prefix + filename)))

    def test_empty_new_subject_folder_counts_as_a_change(self):
        self.sync()
        os.makedirs(os.path.join(self.repo, "S7-2026-2027", "Nouvelle matière"))
        result = self.sync()
        self.assertEqual(result["added"], [])
        self.assertTrue(result["changed"])
        self.assertEqual(result["subjectsAdded"], ["nouvelle-matiere"])

    def test_subject_saving_reuses_existing_folder_and_notes_location(self):
        folder = "Analyse numérique"
        os.makedirs(os.path.join(self.repo, "S7-2026-2027", folder))
        dump = {"stores": {"subjects": [{"slug": "analyse-numerique-abcd", "name": folder,
                                          "shortName": "AN", "courses": [{"id": "cm1", "title": "Chapitre",
                                                                           "sourceFolder": "Anciennes notes"}]}]}}
        with mock.patch.object(serveur, "REPO_ROOT", self.repo):
            serveur.ensure_subject_folders(dump)
            subject = dump["stores"]["subjects"][0]
            self.assertEqual(subject["sourceFolder"], folder)
            self.assertFalse(os.path.exists(os.path.join(self.repo, "S7-2026-2027", "AN")))
            with mock.patch.object(serveur, "load_state", return_value=dump):
                notes_dir, _ = serveur.resolve_course_notes_location(subject["slug"], "cm1")
            self.assertEqual(notes_dir, os.path.join(self.repo, "S7-2026-2027", "Anciennes notes", "notes"))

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

    def test_ignores_optional_data_and_random_report_folders(self):
        prefix = "S7-2026-2027/Modelisation/"
        touch(self.repo, prefix + "Cours1.pdf")
        touch(self.repo, prefix + "TD/TD1_Officiel.pdf")
        touch(self.repo, prefix + "TD/donnees-facultatives/TD1_brouillon.pdf")
        touch(self.repo, prefix + "Données facultatives/TD2_secret.pdf")
        touch(self.repo, prefix + "data-tp/resultats_TP2.md")
        touch(self.repo, prefix + "Rapport_TD4_TP2/01_Consignes/Sujet_TD4_TP2.pdf")
        touch(self.repo, prefix + "Rapport_TD4_TP2/01_Consignes/Plan_realisation_TD4_TP2.pdf")
        entry = self.sync()["library"]["modelisation"]
        self.assertEqual(
            [td["file"] for td in entry["tdStatements"]],
            [prefix + "TD/TD1_Officiel.pdf"],
        )
        self.assertEqual(entry["correctionStatements"], [])

    def test_deduplicates_identical_files_within_same_subject(self):
        prefix = "S7-2026-2027/Optimisation Stochastique/"
        for rel, content in (
            ("TD1-Gradient.pdf", b"%PDF-1.4 same-content-td1"),
            ("TD1-Gradient_.pdf", b"%PDF-1.4 same-content-td1"),
            ("TD2-Online.pdf", b"%PDF-1.4 different-content-td2"),
        ):
            full = os.path.join(self.repo, *(prefix + rel).split("/"))
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as f:
                f.write(content)
        entry = self.sync()["library"]["optim-stochastique"]
        self.assertEqual(
            [td["file"] for td in entry["tdStatements"]],
            [prefix + "TD1-Gradient.pdf", prefix + "TD2-Online.pdf"],
        )

    def test_per_item_subfolders_assign_explicit_groups(self):
        prefix = "S7-2026-2027/Modelisation/"
        touch(self.repo, prefix + "Cours/0-sommaire/0. Sommaire.pdf")
        touch(self.repo, prefix + "TDs/td1-gradient/enonces/TD1.pdf")
        touch(self.repo, prefix + "TDs/td1-gradient/corriges/Solution.pdf")
        touch(self.repo, prefix + "TDs/tp1-sgd/enonces/TP1.pdf")
        touch(self.repo, prefix + "Compléments/formulaire/Formulaire.pdf")
        touch(self.repo, prefix + "donnees-facultatives/brouillon/TD1_copy.pdf")
        entry = self.sync()["library"]["modelisation"]
        self.assertEqual(entry["chapters"][0]["group"], "0-sommaire")
        groups_by_td = {os.path.basename(td["file"]): td.get("group") for td in entry["tdStatements"]}
        self.assertEqual(groups_by_td, {"TD1.pdf": "td1-gradient", "TP1.pdf": "tp1-sgd"})
        self.assertEqual(len(entry["correctionStatements"]), 1)
        self.assertEqual(entry["correctionStatements"][0]["group"], "td1-gradient")
        self.assertEqual(entry["complements"][0]["group"], "formulaire")


class TestImportEndpoint(unittest.TestCase):
    def test_saved_subject_creates_a_folder_and_import_retains_its_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            make_repo(tmp)
            state_path = os.path.join(tmp, "data", "state.json")
            with mock.patch.object(serveur, "REPO_ROOT", tmp), mock.patch.object(serveur, "STATE_PATH", state_path), \
                    mock.patch.object(serveur, "DATA_DIR", os.path.dirname(state_path)):
                httpd = serveur.ThreadingHTTPServer(("127.0.0.1", 0), serveur.Handler)
                threading.Thread(target=httpd.serve_forever, daemon=True).start()
                try:
                    conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1])
                    dump = {"_app": "educmaths", "stores": {"subjects": [
                        {"slug": "nouvelle-matiere-abcd", "name": "Nouvelle matière", "shortName": "Nouvelle matière"}]}}
                    conn.request("POST", "/api/state", body=json.dumps(dump), headers={"Content-Type": "application/json"})
                    resp = conn.getresponse()
                    resp.read()
                    self.assertEqual(resp.status, 204)
                    self.assertTrue(os.path.isdir(os.path.join(tmp, "S7-2026-2027", "Nouvelle matière")))
                    conn.request("POST", "/api/importer")
                    body = json.loads(conn.getresponse().read())
                    self.assertIn("nouvelle-matiere-abcd", body["library"])
                    self.assertNotIn("nouvelle-matiere", body["library"])
                    conn.close()
                finally:
                    httpd.shutdown()
                    httpd.server_close()

    def test_multiple_new_folders_receive_distinct_colors(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = make_repo(tmp)
            for folder in ("Chimie", "Physique", "Philosophie", "Anglais", "Histoire"):
                touch(repo, f"S7-2026-2027/{folder}/Cours.pdf")
            library = importer_cours.sync_library(repo, log=lambda *_: None)["library"]
            colors = [library[slug]["subjectMeta"]["color"] for slug in ("chimie", "physique", "philosophie", "anglais", "histoire")]
            self.assertEqual(len(colors), len(set(colors)), f"Couleurs dupliquées détectées : {colors}")

    def test_custom_pattern_preserves_known_subject_color_or_assigns_distinct(self):
        meta_edp = importer_cours.detect_known_subject(
            "edp",
            use_legacy_ecc=True,
            custom_patterns={"edp": r"\bedp\b"},
        )
        self.assertEqual(meta_edp["color"], "#0ea5a3")

        meta_custom = importer_cours.detect_known_subject(
            "Chimie organique",
            use_legacy_ecc=False,
            custom_patterns={"chimie-orga": r"chimie"},
        )
        self.assertEqual(meta_custom["color"], "")
        resolved = importer_cours.resolve_folder_meta(
            "Chimie organique",
            [],
            use_legacy_ecc=False,
            custom_patterns={"chimie-orga": r"chimie"},
            used_colors=["#4f6df5"],
        )
        self.assertNotEqual(resolved["color"].lower(), "#4f6df5")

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
