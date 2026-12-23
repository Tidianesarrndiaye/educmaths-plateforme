import base64
import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

OUTILS_DIR = Path(__file__).resolve().parents[1] / "outils"
if str(OUTILS_DIR) not in sys.path:
    sys.path.insert(0, str(OUTILS_DIR))

import serveur  # noqa: E402


class DictationChunkQueueTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.queue_dir = os.path.join(self._tmp.name, "audio_queue")
        self._patch = mock.patch.object(serveur, "AUDIO_QUEUE_DIR", self.queue_dir)
        self._patch.start()
        self.httpd = serveur.ThreadingHTTPServer(("127.0.0.1", 0), serveur.Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        self._patch.stop()
        self._tmp.cleanup()

    def _req(self, method, path, payload=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"} if body is not None else {}
        conn.request(method, path, body=body, headers=headers)
        res = conn.getresponse()
        raw = res.read().decode("utf-8")
        conn.close()
        return res.status, raw

    def test_save_list_read_status_and_delete_chunk(self):
        audio_bytes = b"OggS-fake-audio-chunk-1234"
        b64 = base64.b64encode(audio_bytes).decode("ascii")
        status, raw = self._req("POST", "/api/dictation/chunks/save", {
            "id": "chunk_test_0001",
            "base64": b64,
            "mimeType": "audio/webm",
            "slug": "ro",
            "courseId": "cm5",
            "offsetSec": 45,
            "engine": "gemini",
            "lang": "fr-FR",
        })
        self.assertEqual(status, 200)
        saved = json.loads(raw)
        self.assertTrue(saved["ok"])
        self.assertEqual(saved["id"], "chunk_test_0001")

        # Filtre par cours
        status, raw = self._req("GET", "/api/dictation/chunks?slug=ro&courseId=cm5")
        self.assertEqual(status, 200)
        chunks = json.loads(raw)["chunks"]
        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["id"], "chunk_test_0001")
        self.assertEqual(chunks[0]["offsetSec"], 45)

        status, raw = self._req("GET", "/api/dictation/chunks?slug=other&courseId=cm1")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(raw)["chunks"], [])

        # Mise à jour des tentatives / erreur
        status, raw = self._req("POST", "/api/dictation/chunks/status", {
            "id": "chunk_test_0001",
            "attempts": 2,
            "lastError": "HTTP 429",
        })
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(raw)["meta"]["attempts"], 2)

        # Lecture du contenu base64
        status, raw = self._req("GET", "/api/dictation/chunks/read?id=chunk_test_0001")
        self.assertEqual(status, 200)
        loaded = json.loads(raw)
        self.assertEqual(base64.b64decode(loaded["base64"]), audio_bytes)

        # Suppression après transcription réussie
        status, raw = self._req("POST", "/api/dictation/chunks/delete", {"id": "chunk_test_0001"})
        self.assertEqual(status, 200)
        status, raw = self._req("GET", "/api/dictation/chunks?slug=ro&courseId=cm5")
        self.assertEqual(json.loads(raw)["chunks"], [])
        self.assertEqual(os.listdir(self.queue_dir), [])

    def test_rejects_invalid_chunk_id(self):
        status, _ = self._req("GET", "/api/dictation/chunks/read?id=../evil")
        self.assertEqual(status, 400)
        status, _ = self._req("POST", "/api/dictation/chunks/delete", {"id": "../evil"})
        self.assertEqual(status, 400)


if __name__ == "__main__":
    unittest.main()
