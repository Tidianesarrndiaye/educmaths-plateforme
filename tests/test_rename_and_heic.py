import io
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "outils"))
import serveur  # noqa: E402


class TestRenameAndHeic(unittest.TestCase):
    def test_course_rename_migrates_notes_and_resume_and_subject_rename_keeps_alias(self):
        with tempfile.TemporaryDirectory() as tmp:
            notes_dir = os.path.join(tmp, "S7-2026-2027", "EDP", "notes")
            resumes_dir = os.path.join(tmp, "S7-2026-2027", "EDP", "resumes")
            os.makedirs(notes_dir, exist_ok=True)
            os.makedirs(resumes_dir, exist_ok=True)

            note_a = os.path.join(notes_dir, "CM 1 — Introduction.md")
            note_b = os.path.join(notes_dir, "CM 1 — Exercices.md")
            other_note = os.path.join(notes_dir, "CM 2 — Autre.md")
            resume_a = os.path.join(resumes_dir, "CM 1.md")
            for p, content in [
                (note_a, "# Intro"),
                (note_b, "# Exos"),
                (other_note, "# Autre"),
                (resume_a, "# Resume CM1"),
            ]:
                with open(p, "w", encoding="utf-8") as f:
                    f.write(content)

            old_subjects = [{
                "slug": "edp",
                "name": "EDP",
                "shortName": "EDP",
                "courses": [{"id": "c1", "title": "CM 1"}, {"id": "c2", "title": "CM 2"}],
            }]
            new_subjects = [{
                "slug": "edp",
                "name": "Équations aux dérivées partielles",
                "shortName": "EDP-Avancé",
                "courses": [{"id": "c1", "title": "CM 1 et 2"}, {"id": "c2", "title": "CM 2"}],
            }]

            with mock.patch.object(serveur, "REPO_ROOT", tmp), \
                 mock.patch.object(serveur, "RAG_DB_PATH", os.path.join(tmp, "rag.sqlite")):
                migrated = serveur._migrate_renamed_course_files(old_subjects, new_subjects, settings=[])

            self.assertEqual(migrated, 3)
            self.assertTrue(os.path.isfile(os.path.join(notes_dir, "CM 1 et 2 — Introduction.md")))
            self.assertTrue(os.path.isfile(os.path.join(notes_dir, "CM 1 et 2 — Exercices.md")))
            self.assertTrue(os.path.isfile(other_note))
            self.assertTrue(os.path.isfile(os.path.join(resumes_dir, "CM 1 et 2.md")))
            self.assertFalse(os.path.exists(note_a))
            self.assertFalse(os.path.exists(resume_a))
            self.assertIn("EDP", new_subjects[0].get("libraryAliases", []))

    def test_heic_upload_is_converted_to_jpeg(self):
        from PIL import Image
        import pillow_heif

        pillow_heif.register_heif_opener()
        heic_buf = io.BytesIO()
        Image.new("RGB", (32, 24), color=(80, 120, 200)).save(heic_buf, format="HEIF")
        heic_bytes = heic_buf.getvalue()
        self.assertEqual(heic_bytes[4:8], b"ftyp")

        out_bytes, ext = serveur._normalize_uploaded_image(heic_bytes, raw_name="photo.png", mime="image/png")
        self.assertEqual(ext, ".jpg")
        self.assertTrue(out_bytes.startswith(b"\xff\xd8\xff"))

        # Vérifie aussi qu'un JPEG nommé .png est bien reconnu en .jpg
        jpg_bytes, jpg_ext = serveur._normalize_uploaded_image(out_bytes, raw_name="fake.png", mime="image/png")
        self.assertEqual(jpg_ext, ".jpg")
        self.assertEqual(jpg_bytes, out_bytes)


if __name__ == "__main__":
    unittest.main()
