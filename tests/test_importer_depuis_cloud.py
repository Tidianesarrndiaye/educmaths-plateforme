import json
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "outils"))
import importer_depuis_cloud as imp
import state_store


class TestImporterDepuisCloud(unittest.TestCase):
    def test_load_env_file_parses_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_path = os.path.join(tmp, ".env.cloud.local")
            with open(env_path, "w", encoding="utf-8") as f:
                f.write(
                    "# comment\n"
                    "SUPABASE_URL=https://example.supabase.co\n"
                    'export SUPABASE_SERVICE_ROLE_KEY="secret_val"\n'
                    "R2_BUCKET_NAME='educmaths-library'\n"
                )
            loaded = imp.load_env_file(env_path)
            self.assertEqual(loaded["SUPABASE_URL"], "https://example.supabase.co")
            self.assertEqual(loaded["SUPABASE_SERVICE_ROLE_KEY"], "secret_val")
            self.assertEqual(loaded["R2_BUCKET_NAME"], "educmaths-library")

    def test_safe_rel_path_rejects_traversal(self):
        self.assertEqual(imp._safe_rel_path("RO/Cours 1.pdf"), "RO/Cours 1.pdf")
        for bad in ("../evil.pdf", "RO/../../evil.pdf", "C:/Windows/System32/a.dll", ""):
            with self.assertRaises(ValueError):
                imp._safe_rel_path(bad)

    def test_dry_run_makes_no_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            cloud_data = {
                "source": "supabase",
                "user_id": "u-1",
                "stores": {
                    s: [] for s in imp.APP_STORES
                },
                "library_files": [],
            }
            cloud_data["stores"]["subjects"] = [
                {"slug": "chimie", "name": "Chimie", "semesterId": "s8-2027-2028", "courses": [{"id": "c1", "title": "Atome"}]}
            ]
            cloud_data["stores"]["progress"] = [
                {
                    "key": "chimie::c1",
                    "slug": "chimie",
                    "courseId": "c1",
                    "resume": {"text": "# Résumé\n\nContenu", "generatedAt": "2026-12-26T10:00:00Z"},
                    "cloudNotes": [{"title": "Klechkowski", "text": "Règle n+l", "name": "note-1.md"}],
                }
            ]
            logs = []
            summary = imp.run_import(
                target_dir=tmp,
                cloud_data=cloud_data,
                semester_id="s8-2027-2028",
                library_dir_override="S8-2027-2028",
                sync_library=False,
                apply=False,
                log=logs.append,
            )
            self.assertFalse(summary["applied"])
            self.assertEqual(summary["notes_count"], 1)
            self.assertEqual(summary["resumes_count"], 1)
            self.assertEqual(os.listdir(tmp), [])

    def test_apply_with_educmaths_archive_zip_and_supabase_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            # Prépare une base locale existante avec un chat local à préserver en mode cloud-wins
            db_path = os.path.join(tmp, "data", "educmaths.sqlite")
            state_store.save_full_state(
                db_path,
                {
                    "_app": "educmaths",
                    "_version": 3,
                    "stores": {
                        "chat": [{"id": 99, "title": "Ancien chat local"}],
                        "subjects": [],
                        "progress": [],
                        "tds": [],
                        "tests": [],
                        "attempts": [],
                        "settings": [],
                        "schedule": [],
                        "viewer_transfer": [],
                        "flashcards": [],
                    },
                },
                repo_root=tmp,
            )

            # Archive ZIP façon semester-archive.js (arborescence lisible + archive-manifest.json)
            zip_path = os.path.join(tmp, "export.zip")
            r2_img_key = "users/u1/s7-2026-2027/chimie/notes/assets/schema.png"
            r2_pdf_key = "users/u1/s7-2026-2027/courses/chimie/c1/poly.pdf"
            manifest = {
                "_format": imp.ARCHIVE_FORMAT,
                "_version": 1,
                "semester": {"id": "s7-2026-2027", "code": "S7", "label": "Semestre 7", "libraryDir": "S7-2026-2027"},
                "stores": {},
                "files": [
                    {
                        "archivePath": "S7-2026-2027/Chimie/cours/Atome/supports/poly.pdf",
                        "oldR2Key": r2_pdf_key,
                        "oldRelPath": "courses/chimie/c1/poly.pdf",
                        "subjectSlug": "chimie",
                        "courseId": "c1",
                        "category": "library",
                        "fileName": "poly.pdf",
                        "mimeType": "application/pdf",
                    },
                    {
                        "archivePath": "S7-2026-2027/Chimie/cours/Atome/notes/assets/schema.png",
                        "oldR2Key": r2_img_key,
                        "oldRelPath": "chimie/notes/assets/schema.png",
                        "subjectSlug": "chimie",
                        "courseId": "c1",
                        "category": "note",
                        "fileName": "schema.png",
                        "mimeType": "image/png",
                    },
                ],
            }
            with zipfile.ZipFile(zip_path, "w") as zf:
                zf.writestr("S7-2026-2027/archive-manifest.json", json.dumps(manifest))
                zf.writestr("S7-2026-2027/Chimie/cours/Atome/supports/poly.pdf", b"%PDF-1.4 TEST")
                zf.writestr("S7-2026-2027/Chimie/cours/Atome/notes/assets/schema.png", b"\x89PNGIMG")

            cloud_data = {
                "source": "supabase",
                "user_id": "u1",
                "stores": {s: [] for s in imp.APP_STORES},
                "library_files": [
                    {
                        "semester_id": "s7-2026-2027",
                        "subject_slug": "chimie",
                        "course_id": "c1",
                        "rel_path": "courses/chimie/c1/poly.pdf",
                        "r2_key": r2_pdf_key,
                        "mime_type": "application/pdf",
                        "category": "library",
                        "updated_at": "2026-12-25T10:00:00Z",
                    },
                    {
                        "semester_id": "s7-2026-2027",
                        "subject_slug": "chimie",
                        "course_id": "c1",
                        "rel_path": "chimie/notes/assets/schema.png",
                        "r2_key": r2_img_key,
                        "mime_type": "image/png",
                        "category": "note",
                        "updated_at": "2026-12-25T10:00:00Z",
                    },
                ],
            }
            cloud_data["stores"]["subjects"] = [
                {
                    "slug": "chimie",
                    "name": "Chimie",
                    "shortName": "Chimie",
                    "semesterId": "s7-2026-2027",
                    "courses": [{"id": "c1", "title": "1. L'atome"}],
                }
            ]
            cloud_data["stores"]["progress"] = [
                {
                    "key": "chimie::c1",
                    "slug": "chimie",
                    "courseId": "c1",
                    "resume": {"text": f"# Résumé\n\n![s](r2://{r2_img_key})", "generatedAt": "2026-12-25T10:00:00Z"},
                    "cloudNotes": [{"title": "Klechkowski", "text": f"Diagramme ![s](r2://{r2_img_key})"}],
                }
            ]
            cloud_data["stores"]["settings"] = [
                {"key": "context_chat_sessions", "value": [{"id": "sess-1", "messages": []}]}
            ]

            summary = imp.run_import(
                target_dir=tmp,
                cloud_data=cloud_data,
                zip_path=zip_path,
                semester_id="s7-2026-2027",
                mode="cloud-wins",
                sync_library=False,
                apply=True,
                log=lambda _m: None,
            )

            self.assertTrue(summary["applied"])
            self.assertIsNotNone(summary["backup_path"])
            self.assertTrue(os.path.isfile(summary["backup_path"]))
            self.assertEqual(summary["files_from_zip"], 2)
            self.assertEqual(summary["files_missing"], 0)

            # Image de note extraite & lien r2:// réécrit dans note + résumé
            expected_img = "S7-2026-2027/Chimie/notes/assets/schema.png"
            self.assertTrue(os.path.isfile(os.path.join(tmp, *expected_img.split("/"))))
            note_path = os.path.join(tmp, "S7-2026-2027", "Chimie", "notes", "1. L'atome — Klechkowski.md")
            resume_path = os.path.join(tmp, "S7-2026-2027", "Chimie", "resumes", "1. L'atome.md")
            self.assertTrue(os.path.isfile(note_path))
            self.assertTrue(os.path.isfile(resume_path))
            with open(note_path, "r", encoding="utf-8") as f:
                self.assertIn(expected_img, f.read())
            with open(resume_path, "r", encoding="utf-8") as f:
                self.assertIn(expected_img, f.read())

            # Pièce jointe associée au cours dans progress.content.attachments
            pdf_path = os.path.join(tmp, "data", "attachments", "chimie", "c1", "poly.pdf")
            self.assertTrue(os.path.isfile(pdf_path))
            loaded = state_store.load_full_state(db_path, repo_root=tmp)
            self.assertEqual(len(loaded["stores"]["chat"]), 1)  # chat local conservé
            prog = loaded["stores"]["progress"][0]
            self.assertEqual(len(prog["content"]["attachments"]), 1)
            self.assertEqual(prog["content"]["attachments"][0]["file"], "data/attachments/chimie/c1/poly.pdf")

            # Sauvegarde des sessions de chat écrite
            self.assertTrue(os.path.isfile(os.path.join(tmp, "data", "chat_backups", "context_sessions.json")))

    def test_offline_zip_manifest_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            zip_path = os.path.join(tmp, "archive.zip")
            manifest = {
                "_format": imp.ARCHIVE_FORMAT,
                "_version": 1,
                "semester": {"id": "s8-2027-2028", "code": "S8", "label": "Semestre 8", "libraryDir": "S8-2027-2028"},
                "stores": {
                    "subjects": [{"slug": "ro", "name": "RO", "semesterId": "s8-2027-2028", "courses": [{"id": "c1", "title": "PLNE"}]}],
                    "progress": [{"key": "ro::c1", "slug": "ro", "courseId": "c1", "cloudNotes": [{"title": "Intro", "text": "Salut"}]}],
                    "tests": [],
                    "attempts": [],
                    "flashcards": [],
                    "tds": [],
                },
                "files": [
                    {
                        "archivePath": "S8-2027-2028/RO/cours/PLNE/supports/cours1.pdf",
                        "oldR2Key": "users/u1/s8-2027-2028/RO/cours1.pdf",
                        "oldRelPath": "RO/cours1.pdf",
                        "subjectSlug": "ro",
                        "courseId": "c1",
                        "category": "library",
                        "fileName": "cours1.pdf",
                        "mimeType": "application/pdf",
                    }
                ],
            }
            with zipfile.ZipFile(zip_path, "w") as zf:
                zf.writestr("S8-2027-2028/archive-manifest.json", json.dumps(manifest))
                zf.writestr("S8-2027-2028/RO/cours/PLNE/supports/cours1.pdf", b"%PDF-1.4")

            loaded_manifest, _ = imp.load_archive_zip(zip_path)
            cloud_data = imp.build_cloud_data_from_manifest(loaded_manifest)
            summary = imp.run_import(
                target_dir=tmp,
                cloud_data=cloud_data,
                zip_path=zip_path,
                semester_id="s8-2027-2028",
                mode="replace",
                sync_library=False,
                apply=True,
                log=lambda _m: None,
            )
            self.assertEqual(summary["files_from_zip"], 1)
            self.assertTrue(os.path.isfile(os.path.join(tmp, "S8-2027-2028", "RO", "cours1.pdf")))
            self.assertTrue(os.path.isfile(os.path.join(tmp, "S8-2027-2028", "RO", "notes", "PLNE — Intro.md")))


if __name__ == "__main__":
    unittest.main()
