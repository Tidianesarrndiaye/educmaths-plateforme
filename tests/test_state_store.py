#!/usr/bin/env python3
"""
Tests unitaires et HTTP pour le stockage SQLite local (TECH-01 : outils/state_store.py)
et l'externalisation des pièces jointes base64 sur disque.
"""
import base64
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.request
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import serveur
# pyrefly: ignore [missing-import]
import state_store


class TestStateStore(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.repo_root = self.temp_dir.name
        self.data_dir = os.path.join(self.repo_root, "data")
        os.makedirs(self.data_dir, exist_ok=True)
        self.json_path = os.path.join(self.data_dir, "state.json")
        self.db_path = os.path.join(self.data_dir, "educmaths.sqlite")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_migrate_json_externalizes_base64_attachments_and_keeps_backup(self):
        pdf_bytes = b"%PDF-1.4 fake td submission content"
        img_bytes = b"\x89PNG\r\n\x1a\nfake image"
        legacy_state = {
            "_app": "educmaths",
            "_version": 3,
            "exportedAt": "2026-12-16T00:00:00Z",
            "stores": {
                "subjects": [{"slug": "edp", "name": "EDP", "courses": [{"id": "cm1", "title": "Cours 1"}]}],
                "progress": [
                    {
                        "key": "edp::cm1",
                        "slug": "edp",
                        "courseId": "cm1",
                        "content": {
                            "text": "",
                            "attachments": [
                                {"name": "schema.png", "mime": "image/png", "data": base64.b64encode(img_bytes).decode("ascii")}
                            ],
                        },
                        "tds": [
                            {
                                "submission": {
                                    "name": "Mon TD1.pdf",
                                    "mime": "application/pdf",
                                    "data": base64.b64encode(pdf_bytes).decode("ascii"),
                                }
                            }
                        ],
                    }
                ],
                "settings": [{"key": "theme", "value": "dark"}],
            },
        }
        with open(self.json_path, "w", encoding="utf-8") as f:
            json.dump(legacy_state, f)

        mig = state_store.migrate_json_if_needed(self.db_path, self.json_path, repo_root=self.repo_root)
        self.assertTrue(mig["migrated"])
        self.assertEqual(mig["extractedAttachments"], 2)
        self.assertTrue(os.path.isfile(mig["backupPath"]))
        self.assertFalse(os.path.exists(self.json_path))

        loaded = state_store.load_full_state(self.db_path)
        self.assertEqual(loaded["_app"], "educmaths")
        prog = loaded["stores"]["progress"][0]
        att = prog["content"]["attachments"][0]
        sub = prog["tds"][0]["submission"]

        self.assertNotIn("data", att)
        self.assertNotIn("data", sub)
        self.assertTrue(att["file"].startswith("data/attachments/edp/cm1/"))
        self.assertTrue(sub["file"].startswith("data/attachments/edp/cm1/"))

        with open(os.path.join(self.repo_root, *sub["file"].split("/")), "rb") as f:
            self.assertEqual(f.read(), pdf_bytes)
        with open(os.path.join(self.repo_root, *att["file"].split("/")), "rb") as f:
            self.assertEqual(f.read(), img_bytes)

    def test_granular_put_delete_and_batch(self):
        state_store.put_item(self.db_path, "settings", {"key": "k1", "value": "v1"})
        state_store.put_item(self.db_path, "settings", {"key": "k2", "value": "v2"})
        items = state_store.load_store_items(self.db_path, "settings")
        self.assertEqual({i["key"]: i["value"] for i in items}, {"k1": "v1", "k2": "v2"})

        state_store.delete_item(self.db_path, "settings", "k1")
        items = state_store.load_store_items(self.db_path, "settings")
        self.assertEqual([i["key"] for i in items], ["k2"])

        state_store.apply_batch(
            self.db_path,
            [
                {"store": "settings", "value": {"key": "k3", "value": "v3"}},
                {"store": "settings", "key": "k2", "delete": True},
            ],
        )
        items = state_store.load_store_items(self.db_path, "settings")
        self.assertEqual([i["key"] for i in items], ["k3"])

    def test_http_granular_state_and_attachment_upload_endpoints(self):
        with mock.patch.object(serveur, "REPO_ROOT", self.repo_root), \
             mock.patch.object(serveur, "STATE_PATH", self.json_path), \
             mock.patch.object(serveur, "STATE_DB_PATH", self.db_path):
            httpd = serveur.ThreadingHTTPServer(("127.0.0.1", 0), serveur.Handler)
            port = httpd.server_address[1]
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                # 1. PUT unitaire via /api/state/item
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/state/item",
                    data=json.dumps({"store": "settings", "key": "lang", "value": {"key": "lang", "value": "fr"}}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    body = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(body["ok"])

                # 2. Upload pièce jointe binaire via /api/attachments/upload
                raw_pdf = b"%PDF-1.7 hello world"
                up_req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/attachments/upload",
                    data=json.dumps({
                        "slug": "ro",
                        "course": "c1",
                        "filename": "Reponse TD1.pdf",
                        "mime": "application/pdf",
                        "dataBase64": base64.b64encode(raw_pdf).decode("ascii"),
                    }).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(up_req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    up_body = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(up_body["ok"])
                    self.assertTrue(up_body["file"].startswith("data/attachments/ro/c1/"))
                    self.assertEqual(up_body["size"], len(raw_pdf))

                # 3. GET /api/state renvoie l'état SQLite au format historique
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/state", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    state = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(state["_app"], "educmaths")
                    self.assertEqual(state["stores"]["settings"], [{"key": "lang", "value": "fr"}])
            finally:
                httpd.shutdown()
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
