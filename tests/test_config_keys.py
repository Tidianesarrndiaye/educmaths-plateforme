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


class ConfigLocalKeysUnitTests(unittest.TestCase):
    def test_parse_config_local_keys_handles_quotes_and_comments(self):
        sample = """
        /* comment with gemini: "fake-comment" */
        window.EM_DEFAULT_KEYS = {
          claude: "sk-ant-test-1",
          mistral: 'mis-test-2',
          nvidia: "",
          groq: "gsk_test\\'3",
          gemini: "AIza-test-4",
        };
        """
        parsed = serveur.parse_config_local_keys(sample)
        self.assertEqual(parsed["claude"], "sk-ant-test-1")
        self.assertEqual(parsed["mistral"], "mis-test-2")
        self.assertEqual(parsed["nvidia"], "")
        self.assertEqual(parsed["groq"], "gsk_test\\'3")
        self.assertEqual(parsed["gemini"], "AIza-test-4")

    def test_read_and_write_config_local_keys_are_isolated_and_partial(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = os.path.join(tmp, "js", "config.local.js")
            exists, keys = serveur.read_config_local_keys(target)
            self.assertFalse(exists)
            self.assertEqual(keys["gemini"], "")

            written, updated = serveur.write_config_local_keys(
                {"gemini": "AIza-first", "claude": "sk-ant-first"},
                path=target,
            )
            self.assertEqual(sorted(updated), ["claude", "gemini"])
            self.assertEqual(written["gemini"], "AIza-first")
            self.assertEqual(written["claude"], "sk-ant-first")

            # Mise à jour partielle : claude doit être conservée
            written2, updated2 = serveur.write_config_local_keys(
                {"gemini": "AIza-second", "unknown_provider": "ignored"},
                path=target,
            )
            self.assertEqual(updated2, ["gemini"])
            self.assertEqual(written2["gemini"], "AIza-second")
            self.assertEqual(written2["claude"], "sk-ant-first")

            # Effacement explicite avec chaîne vide
            written3, updated3 = serveur.write_config_local_keys(
                {"claude": ""},
                path=target,
            )
            self.assertEqual(updated3, ["claude"])
            self.assertEqual(written3["claude"], "")

            exists_after, reread = serveur.read_config_local_keys(target)
            self.assertTrue(exists_after)
            self.assertEqual(reread, written3)

    def test_write_config_local_keys_rejects_non_dict(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = os.path.join(tmp, "config.local.js")
            with self.assertRaises(ValueError):
                serveur.write_config_local_keys(["not-a-dict"], path=target)


class ConfigLocalKeysHttpTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.cfg_path = os.path.join(self._tmp.name, "js", "config.local.js")
        self._patch = mock.patch.object(serveur, "CONFIG_LOCAL_PATH", self.cfg_path)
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

    def test_get_and_post_config_keys_roundtrip(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request("GET", "/api/config/keys")
            res = conn.getresponse()
            body = json.loads(res.read().decode("utf-8"))
            self.assertEqual(res.status, 200)
            self.assertTrue(body["ok"])
            self.assertFalse(body["exists"])
            self.assertEqual(body["keys"]["gemini"], "")

            payload = json.dumps({"keys": {"gemini": "AIza-http-123", "groq": "gsk_http_456"}})
            conn.request(
                "POST",
                "/api/config/keys",
                body=payload,
                headers={"Content-Type": "application/json"},
            )
            res2 = conn.getresponse()
            body2 = json.loads(res2.read().decode("utf-8"))
            self.assertEqual(res2.status, 200)
            self.assertTrue(body2["ok"])
            self.assertEqual(sorted(body2["updated"]), ["gemini", "groq"])
            self.assertEqual(body2["keys"]["gemini"], "AIza-http-123")
            self.assertEqual(body2["keys"]["groq"], "gsk_http_456")

            conn.request("GET", "/api/config/keys")
            res3 = conn.getresponse()
            body3 = json.loads(res3.read().decode("utf-8"))
            self.assertEqual(res3.status, 200)
            self.assertTrue(body3["exists"])
            self.assertEqual(body3["keys"]["gemini"], "AIza-http-123")
            self.assertEqual(body3["keys"]["groq"], "gsk_http_456")
            self.assertEqual(res3.getheader("Cache-Control"), "no-store")
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
