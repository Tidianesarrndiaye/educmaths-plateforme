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


if __name__ == "__main__":
    unittest.main()
