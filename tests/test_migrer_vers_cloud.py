import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "outils"))
import migrer_vers_cloud as mig


class TestMigrerVersCloud(unittest.TestCase):
    def test_scan_filters_only_pdf_md_and_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            files = {
                "RO/Cours1.pdf": b"%PDF-1.4",
                "RO/Notes.md": b"# Notes",
                "RO/fig.png": b"\x89PNG",
                "RO/photo.jpeg": b"\xff\xd8",
                "Sim/Intro.pptx": b"pptx",
                "Data/athlete_events.csv": b"a,b",
                "Data/data.xlsx": b"xlsx",
                "Data/report.pbix": b"pbix",
                "RO/ProgLin.zip": b"PK",
                "Sim/model.fsm": b"fsm",
            }
            for rel, content in files.items():
                full = os.path.join(tmp, *rel.split("/"))
                os.makedirs(os.path.dirname(full), exist_ok=True)
                with open(full, "wb") as f:
                    f.write(content)

            included, excluded = mig.scan_library_files(tmp)
            inc_paths = sorted(x["rel_path"] for x in included)
            exc_paths = sorted(x["rel_path"] for x in excluded)

            self.assertEqual(
                inc_paths,
                ["RO/Cours1.pdf", "RO/Notes.md", "RO/fig.png", "RO/photo.jpeg"],
            )
            self.assertEqual(
                exc_paths,
                [
                    "Data/athlete_events.csv",
                    "Data/data.xlsx",
                    "Data/report.pbix",
                    "RO/ProgLin.zip",
                    "Sim/Intro.pptx",
                    "Sim/model.fsm",
                ],
            )

    def test_sync_notes_and_resumes_merges_without_overwriting(self):
        with tempfile.TemporaryDirectory() as tmp:
            notes_dir = os.path.join(tmp, "théorie de l’information", "notes")
            resumes_dir = os.path.join(tmp, "théorie de l’information", "resumes")
            os.makedirs(notes_dir, exist_ok=True)
            os.makedirs(resumes_dir, exist_ok=True)

            with open(os.path.join(notes_dir, "CM1 et 2 — note 1.md"), "w", encoding="utf-8") as f:
                f.write("# Note 1\nContenu entropie")
            with open(os.path.join(notes_dir, "CM1 et 2 — note existante.md"), "w", encoding="utf-8") as f:
                f.write("ancienne version locale")
            with open(os.path.join(notes_dir, "Orpheline — note.md"), "w", encoding="utf-8") as f:
                f.write("sans cours")
            with open(os.path.join(resumes_dir, "CM1 et 2.md"), "w", encoding="utf-8") as f:
                f.write("# Résumé CM1 et 2")
            with open(os.path.join(resumes_dir, "CM 3 et 4.md"), "w", encoding="utf-8") as f:
                f.write("ancien résumé local")

            state = {
                "subjects": [
                    {
                        "slug": "theorie-info",
                        "sourceFolder": "théorie de l’information",
                        "courses": [
                            {"id": "cm1-2", "title": "CM1 et 2"},
                            {"id": "cm3-4", "title": "CM 3 et 4"},
                        ],
                    }
                ],
                "progress": [
                    {
                        "key": "theorie-info::cm1-2",
                        "slug": "theorie-info",
                        "courseId": "cm1-2",
                        "resume": {"text": "", "generatedAt": None},
                        "cloudNotes": [
                            {
                                "name": "note-cloud-123.md",
                                "title": "note existante",
                                "text": "version cloud plus récente",
                                "updatedAt": "2026-12-26T10:00:00Z",
                            }
                        ],
                    },
                    {
                        "key": "theorie-info::cm3-4",
                        "slug": "theorie-info",
                        "courseId": "cm3-4",
                        "resume": {"text": "résumé cloud conservé", "generatedAt": "2026-12-25T10:00:00Z"},
                        "cloudNotes": [],
                    },
                ],
            }

            stats = mig.sync_notes_and_resumes_into_state(tmp, state)

            self.assertEqual(stats["notes_added"], 1)
            self.assertEqual(stats["notes_skipped_existing"], 1)
            self.assertEqual(stats["notes_unmatched"], ["théorie de l’information/notes/Orpheline — note.md"])
            self.assertEqual(stats["resumes_added"], 1)
            self.assertEqual(stats["resumes_skipped_existing"], 1)

            prog = {p["key"]: p for p in state["progress"]}
            notes = prog["theorie-info::cm1-2"]["cloudNotes"]
            self.assertEqual(len(notes), 2)
            self.assertEqual(notes[0]["text"], "version cloud plus récente")
            self.assertEqual(notes[1]["title"], "note 1")
            self.assertEqual(notes[1]["text"], "# Note 1\nContenu entropie")
            self.assertEqual(prog["theorie-info::cm1-2"]["resume"]["text"], "# Résumé CM1 et 2")
            self.assertEqual(prog["theorie-info::cm3-4"]["resume"]["text"], "résumé cloud conservé")


if __name__ == "__main__":
    unittest.main()
