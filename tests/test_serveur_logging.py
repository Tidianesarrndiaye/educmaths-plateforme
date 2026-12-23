#!/usr/bin/env python3
"""
Tests unitaires pour le système de journalisation et d'analyse des logs d'EducMaths.
"""
import io
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import serveur


class TestServeurLogging(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.log_path = os.path.join(self.temp_dir.name, "test_serveur.log")
        patcher = mock.patch.object(serveur, "start_background_ollama_embed", return_value=None)
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self):
        # Sur Windows, il faut fermer les handlers pour libérer le fichier avant le cleanup
        for h in list(serveur.logger.handlers):
            h.close()
            serveur.logger.removeHandler(h)
        self.temp_dir.cleanup()

    def test_setup_logging_creates_file_and_logs(self):
        logger = serveur.setup_logging(self.log_path, verbose=False)
        logger.info("Message test info")
        logger.debug("Message test debug")
        logger.warning("Message test warning")
        logger.error("Message test error")

        # Flushe tous les handlers
        for h in logger.handlers:
            h.flush()

        self.assertTrue(os.path.exists(self.log_path), "Le fichier de logs doit exister.")
        with open(self.log_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("[INFO   ] Message test info", content)
        self.assertIn("[DEBUG  ] Message test debug", content)
        self.assertIn("[WARNING] Message test warning", content)
        self.assertIn("[ERROR  ] Message test error", content)

    def test_analyser_logs_parses_content(self):
        # Prépare un fichier de log avec des entrées représentatives
        with open(self.log_path, "w", encoding="utf-8") as f:
            f.write("2026-09-14 02:00:00 [INFO   ] EducMaths — serveur démarré sur http://localhost:8743/\n")
            f.write("2026-09-14 02:00:01 [INFO   ] 127.0.0.1 - \"GET /index.html HTTP/1.1\" 200 -\n")
            f.write("2026-09-14 02:00:02 [DEBUG  ] 127.0.0.1 - \"POST /api/state HTTP/1.1\" 204 -\n")
            f.write("2026-09-14 02:00:05 [INFO   ] 192.168.1.50 - \"GET /cours.html?slug=bifurcation HTTP/1.1\" 200 -\n")
            f.write("2026-09-14 02:00:10 [INFO   ] 127.0.0.1 - Note enregistrée : Cours 1 — Perturbation.md (2048 octets)\n")
            f.write("2026-09-14 02:00:15 [WARNING] 127.0.0.1 - \"GET /fichier_introuvable.pdf HTTP/1.1\" 404 -\n")

        captured_out = io.StringIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = captured_out
            ret = serveur.analyser_logs(self.log_path)
        finally:
            sys.stdout = orig_stdout

        self.assertEqual(ret, 0)
        report = captured_out.getvalue()
        self.assertIn("Rapport d'analyse du journal des logs", report)
        self.assertIn("127.0.0.1", report)
        self.assertIn("192.168.1.50", report)
        self.assertIn("200 (OK", report)
        self.assertIn("404 (Not Found", report)
        self.assertIn("Notes réelles (fichiers distincts) :    1", report)
        self.assertIn("Écritures enregistrées (dont auto-sauvegarde) :    1", report)

    def test_server_is_locked_to_localhost(self):
        self.assertEqual(serveur.HOST, "127.0.0.1")
        self.assertFalse(hasattr(serveur, "get_lan_ipv4_addresses"))

        bound = serveur.ThreadingHTTPServer((serveur.HOST, 0), serveur.Handler)
        try:
            self.assertEqual(bound.server_address[0], "127.0.0.1")
        finally:
            bound.server_close()

    def test_main_binds_only_to_localhost(self):
        fake_server = mock.MagicMock()
        captured_out = io.StringIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = captured_out
            with mock.patch.object(sys, "argv", ["serveur.py", "--port", "0", "--log-file", self.log_path]), \
                 mock.patch.object(serveur.state_store, "migrate_json_if_needed", return_value={"migrated": False}), \
                 mock.patch.object(serveur, "synchroniser_bibliotheque", return_value={"files": 0, "added": []}), \
                 mock.patch.object(serveur, "sync_resumes_to_disk", return_value=0), \
                 mock.patch.object(serveur, "start_background_rag_sync", return_value=None), \
                 mock.patch.object(serveur, "ThreadingHTTPServer", return_value=fake_server) as mock_cls:
                ret = serveur.main()
        finally:
            sys.stdout = orig_stdout

        self.assertEqual(ret, 0)
        mock_cls.assert_called_once_with(("127.0.0.1", 0), serveur.Handler)
        fake_server.serve_forever.assert_called_once_with()
        output = captured_out.getvalue()
        self.assertIn("127.0.0.1", output)
        self.assertNotIn("Wi-Fi", output)
        self.assertNotIn("téléphone", output)

    def test_nvidia_audio_proxy_route_uses_riva_grpc(self):
        import base64
        import json
        import types
        import wave

        self.assertEqual(serveur.NVIDIA_RIVA_URI, "grpc.nvcf.nvidia.com:443")
        self.assertEqual(
            serveur.resolve_nvidia_asr_function_id("openai/whisper-large-v3"),
            "b702f636-f60c-4a3d-a6f4-f3568c13bd7d",
        )
        custom_uuid = "12345678-1234-1234-1234-1234567890ab"
        self.assertEqual(serveur.resolve_nvidia_asr_function_id(custom_uuid), custom_uuid)

        wav_io = io.BytesIO()
        with wave.open(wav_io, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(b"\x00\x00" * 16)
        payload = json.dumps({
            "audioBase64": base64.b64encode(wav_io.getvalue()).decode("ascii"),
            "model": "openai/whisper-large-v3",
            "language": "fr-FR",
        }).encode("utf-8")

        captured = {}
        class FakeASRService:
            def __init__(self, auth):
                captured["auth"] = auth
            def offline_recognize(self, pcm, config):
                captured["pcm_len"] = len(pcm)
                captured["config"] = config
                alt = types.SimpleNamespace(transcript="ln(x + 2) * 45")
                return types.SimpleNamespace(results=[types.SimpleNamespace(alternatives=[alt])])

        fake_client = types.SimpleNamespace(
            Auth=lambda **kw: captured.setdefault("auth_kwargs", kw) or kw,
            ASRService=FakeASRService,
            AudioEncoding=types.SimpleNamespace(LINEAR_PCM=1),
            RecognitionConfig=lambda **kw: kw,
        )
        fake_riva = types.SimpleNamespace(client=fake_client)

        handler = serveur.Handler.__new__(serveur.Handler)
        handler.path = "/api/nvidia/audio"
        handler.headers = {"Content-Length": str(len(payload)), "Authorization": "Bearer nvapi-x"}
        handler.rfile = io.BytesIO(payload)
        sent = {}
        handler._send_json = lambda status, obj: sent.update(status=status, obj=obj)

        with mock.patch.dict(sys.modules, {"riva": fake_riva, "riva.client": fake_client}):
            serveur.Handler.do_POST(handler)

        self.assertEqual(sent["status"], 200)
        self.assertEqual(sent["obj"], {"text": "ln(x + 2) * 45"})
        self.assertEqual(captured["auth_kwargs"]["uri"], "grpc.nvcf.nvidia.com:443")
        self.assertEqual(captured["config"]["language_code"], "fr")
        self.assertEqual(captured["config"]["sample_rate_hertz"], 16000)
        self.assertEqual(captured["pcm_len"], 32)

    def test_resume_disk_endpoints_and_backfill(self):
        import json

        tmp_root = self.temp_dir.name
        state_path = os.path.join(tmp_root, "data", "state.json")
        os.makedirs(os.path.dirname(state_path), exist_ok=True)
        os.makedirs(os.path.join(tmp_root, "S7-2026-2027", "ACSP"), exist_ok=True)

        state = {
            "_app": "educmaths",
            "stores": {
                "subjects": [
                    {
                        "slug": "acsp-test",
                        "name": "ACSP",
                        "sourceFolder": "ACSP",
                        "courses": [
                            {"id": "c4", "title": "Cours 4"},
                            {"id": "c5", "title": "Cours 5"},
                        ],
                    }
                ],
                "progress": [
                    {
                        "key": "acsp-test::c5",
                        "slug": "acsp-test",
                        "courseId": "c5",
                        "resume": {"text": "## Résumé C5\nContenu depuis state.json"},
                    }
                ],
            },
        }
        with open(state_path, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)

        with mock.patch.object(serveur, "REPO_ROOT", tmp_root), \
             mock.patch.object(serveur, "STATE_PATH", state_path):
            # 1) GET avant création -> exists: False
            handler_get = serveur.Handler.__new__(serveur.Handler)
            handler_get.client_address = ("127.0.0.1", 0)
            handler_get.path = "/api/resumes/read?slug=acsp-test&course=c4"
            sent_get = {}
            handler_get._send_json = lambda status, obj: sent_get.update(status=status, obj=obj)
            serveur.Handler.do_GET(handler_get)
            self.assertEqual(sent_get["status"], 200)
            self.assertFalse(sent_get["obj"]["exists"])
            self.assertEqual(sent_get["obj"]["name"], "Cours 4.md")

            # 2) POST /api/resumes/save -> crée <tmp>/S7-2026-2027/ACSP/resumes/Cours 4.md
            save_payload = json.dumps({
                "slug": "acsp-test",
                "course": "c4",
                "text": "## Cours 4\nRésumé persisté sur disque.",
            }).encode("utf-8")
            handler_post = serveur.Handler.__new__(serveur.Handler)
            handler_post.client_address = ("127.0.0.1", 0)
            handler_post.path = "/api/resumes/save"
            handler_post.headers = {"Content-Length": str(len(save_payload))}
            handler_post.rfile = io.BytesIO(save_payload)
            sent_post = {}
            handler_post._send_json = lambda status, obj: sent_post.update(status=status, obj=obj)
            serveur.Handler.do_POST(handler_post)
            self.assertEqual(sent_post["status"], 200)
            self.assertFalse(sent_post["obj"]["deleted"])

            c4_path = os.path.join(tmp_root, "S7-2026-2027", "ACSP", "resumes", "Cours 4.md")
            self.assertTrue(os.path.isfile(c4_path))
            with open(c4_path, "r", encoding="utf-8") as f:
                self.assertEqual(f.read(), "## Cours 4\nRésumé persisté sur disque.")

            # 3) GET après création -> exists: True et même texte
            sent_get.clear()
            serveur.Handler.do_GET(handler_get)
            self.assertEqual(sent_get["status"], 200)
            self.assertTrue(sent_get["obj"]["exists"])
            self.assertEqual(sent_get["obj"]["text"], "## Cours 4\nRésumé persisté sur disque.")

            # 4) Backfill depuis state.json écrit Cours 5.md sans écraser Cours 4.md déjà présent
            state["stores"]["progress"].append({
                "key": "acsp-test::c4",
                "slug": "acsp-test",
                "courseId": "c4",
                "resume": {"text": "ANCIEN TEXTE NE DOIT PAS ECRASER"},
            })
            written = serveur.sync_resumes_to_disk(state)
            self.assertEqual(written, 1)
            c5_path = os.path.join(tmp_root, "S7-2026-2027", "ACSP", "resumes", "Cours 5.md")
            self.assertTrue(os.path.isfile(c5_path))
            with open(c5_path, "r", encoding="utf-8") as f:
                self.assertEqual(f.read(), "## Résumé C5\nContenu depuis state.json")
            with open(c4_path, "r", encoding="utf-8") as f:
                self.assertEqual(f.read(), "## Cours 4\nRésumé persisté sur disque.")

            # 5) POST /api/notes/upload-image -> enregistre dans S7-2026-2027/ACSP/notes/assets/
            img_payload = json.dumps({
                "slug": "acsp-test",
                "course": "c4",
                "filename": "Exercice 1.png",
                "mime": "image/png",
                "dataBase64": "iVBORw0KGgo=",
            }).encode("utf-8")
            h_img = serveur.Handler.__new__(serveur.Handler)
            h_img.client_address = ("127.0.0.1", 0)
            h_img.path = "/api/notes/upload-image"
            h_img.headers = {"Content-Length": str(len(img_payload))}
            h_img.rfile = io.BytesIO(img_payload)
            sent_img = {}
            h_img._send_json = lambda status, obj: sent_img.update(status=status, obj=obj)
            serveur.Handler.do_POST(h_img)
            self.assertEqual(sent_img["status"], 200)
            self.assertTrue(sent_img["obj"]["ok"])
            self.assertEqual(sent_img["obj"]["url"], "S7-2026-2027/ACSP/notes/assets/Exercice 1.png")
            self.assertTrue(os.path.isfile(os.path.join(tmp_root, "S7-2026-2027", "ACSP", "notes", "assets", "Exercice 1.png")))

    def test_atomic_write_json_retries_on_transient_permission_error(self):
        import json

        target = os.path.join(self.temp_dir.name, "state.json")
        real_replace = os.replace
        attempts = {"count": 0}

        def flaky_replace(src, dst):
            attempts["count"] += 1
            if attempts["count"] < 3:
                raise PermissionError(13, "Accès refusé", src, 5, dst)
            return real_replace(src, dst)

        with mock.patch("serveur.os.replace", side_effect=flaky_replace), \
             mock.patch("serveur.time.sleep", return_value=None):
            serveur._atomic_write_json(target, {"_app": "educmaths", "ok": True}, retries=5, base_delay=0.001)

        self.assertEqual(attempts["count"], 3)
        with open(target, "r", encoding="utf-8") as f:
            self.assertEqual(json.load(f), {"_app": "educmaths", "ok": True})
        leftover_tmps = [name for name in os.listdir(self.temp_dir.name) if name.endswith(".tmp")]
        self.assertEqual(leftover_tmps, [])

    def test_post_and_get_state_concurrent_requests(self):
        import json
        import threading

        tmp_root = self.temp_dir.name
        data_dir = os.path.join(tmp_root, "data")
        state_path = os.path.join(data_dir, "state.json")
        os.makedirs(data_dir, exist_ok=True)
        with open(state_path, "w", encoding="utf-8") as f:
            json.dump({"_app": "educmaths", "stores": {"subjects": []}}, f)

        errors = []
        with mock.patch.object(serveur, "REPO_ROOT", tmp_root), \
             mock.patch.object(serveur, "DATA_DIR", data_dir), \
             mock.patch.object(serveur, "STATE_PATH", state_path):

            def writer(idx):
                for i in range(6):
                    payload = json.dumps({
                        "_app": "educmaths",
                        "seq": f"{idx}-{i}",
                        "stores": {"subjects": []},
                    }).encode("utf-8")
                    h = serveur.Handler.__new__(serveur.Handler)
                    h.client_address = ("127.0.0.1", 0)
                    h.headers = {"Content-Length": str(len(payload))}
                    h.rfile = io.BytesIO(payload)
                    h.wfile = io.BytesIO()
                    status_box = {}
                    h.send_response = lambda code, *a: status_box.setdefault("code", code)
                    h.send_header = lambda *a: None
                    h.end_headers = lambda: None
                    h._send_json = lambda code, obj: status_box.update(code=code, obj=obj)
                    serveur.Handler._handle_post_state(h)
                    if status_box.get("code") != 204:
                        errors.append(("post", status_box))

            def reader():
                for _ in range(10):
                    h = serveur.Handler.__new__(serveur.Handler)
                    h.client_address = ("127.0.0.1", 0)
                    h.wfile = io.BytesIO()
                    h.send_response = lambda *a: None
                    h.send_header = lambda *a: None
                    h.end_headers = lambda: None
                    serveur.Handler._handle_get_state(h)
                    try:
                        parsed = json.loads(h.wfile.getvalue().decode("utf-8"))
                        if parsed.get("_app") != "educmaths":
                            errors.append(("get-invalid", parsed))
                    except Exception as exc:
                        errors.append(("get-exc", str(exc)))

            threads = [
                threading.Thread(target=writer, args=(1,)),
                threading.Thread(target=writer, args=(2,)),
                threading.Thread(target=reader),
                threading.Thread(target=reader),
            ]
            for t in threads:
                t.start()
            for t in threads:
                t.join()

        self.assertEqual(errors, [])

    def test_groq_proxy_relays_to_groq_endpoint(self):
        import json

        self.assertEqual(serveur.GROQ_ENDPOINT, "https://api.groq.com/openai/v1/chat/completions")
        payload = json.dumps({"model": "meta-llama/llama-4-scout-17b-16e-instruct", "messages": []}).encode("utf-8")
        response_bytes = json.dumps({"choices": [{"message": {"content": "bonjour"}}]}).encode("utf-8")

        fake_resp = mock.MagicMock()
        fake_resp.status = 200
        fake_resp.read.return_value = response_bytes
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False

        captured = {}

        def fake_urlopen(req, timeout=None):
            captured["url"] = req.full_url
            captured["auth"] = req.get_header("Authorization")
            captured["ua"] = req.get_header("User-agent")
            captured["data"] = req.data
            return fake_resp

        h = serveur.Handler.__new__(serveur.Handler)
        h.client_address = ("127.0.0.1", 0)
        h.headers = {
            "Content-Length": str(len(payload)),
            "Authorization": "Bearer gsk_secret_token",
        }
        h.rfile = io.BytesIO(payload)
        h.wfile = io.BytesIO()
        status_box = {}
        h.send_response = lambda code, *a: status_box.setdefault("code", code)
        h.send_header = lambda *a: None
        h.end_headers = lambda: None

        with mock.patch.object(serveur.urllib.request, "urlopen", side_effect=fake_urlopen):
            serveur.Handler._handle_groq_proxy(h)

        self.assertEqual(status_box.get("code"), 200)
        self.assertEqual(captured["url"], serveur.GROQ_ENDPOINT)
        self.assertEqual(captured["auth"], "Bearer gsk_secret_token")
        self.assertTrue(captured["ua"])
        self.assertEqual(h.wfile.getvalue(), response_bytes)

    def test_groq_audio_proxy_relays_multipart_to_whisper(self):
        import base64
        import json

        self.assertEqual(serveur.GROQ_AUDIO_ENDPOINT, "https://api.groq.com/openai/v1/audio/transcriptions")
        audio_raw = b"RIFF....WAVEfmt "
        payload = json.dumps({
            "audioBase64": base64.b64encode(audio_raw).decode("ascii"),
            "model": "whisper-large-v3-turbo",
            "language": "fr-FR",
            "prompt": "Matière : Analyse numérique.",
        }).encode("utf-8")
        response_bytes = json.dumps({"text": "théorème de Lax-Milgram"}).encode("utf-8")

        fake_resp = mock.MagicMock()
        fake_resp.status = 200
        fake_resp.read.return_value = response_bytes
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False

        captured = {}

        def fake_urlopen(req, timeout=None):
            captured["url"] = req.full_url
            captured["auth"] = req.get_header("Authorization")
            captured["ct"] = req.get_header("Content-type")
            captured["data"] = req.data
            return fake_resp

        h = serveur.Handler.__new__(serveur.Handler)
        h.client_address = ("127.0.0.1", 0)
        h.headers = {
            "Content-Length": str(len(payload)),
            "Authorization": "Bearer gsk_audio_token",
        }
        h.rfile = io.BytesIO(payload)
        h.wfile = io.BytesIO()
        status_box = {}
        h.send_response = lambda code, *a: status_box.setdefault("code", code)
        h.send_header = lambda *a: None
        h.end_headers = lambda: None

        with mock.patch.object(serveur.urllib.request, "urlopen", side_effect=fake_urlopen):
            serveur.Handler._handle_groq_audio_proxy(h)

        self.assertEqual(status_box.get("code"), 200)
        self.assertEqual(captured["url"], serveur.GROQ_AUDIO_ENDPOINT)
        self.assertEqual(captured["auth"], "Bearer gsk_audio_token")
        self.assertIn("multipart/form-data; boundary=", captured["ct"])
        self.assertIn(b'name="model"\r\n\r\nwhisper-large-v3-turbo', captured["data"])
        self.assertIn(b'name="language"\r\n\r\nfr', captured["data"])
        self.assertIn(audio_raw, captured["data"])
        self.assertEqual(h.wfile.getvalue(), response_bytes)

    def test_groq_audio_proxy_preserves_compressed_webm_format(self):
        import base64
        import json

        webm_raw = b"\x1a\x45\xdf\xa3fake-opus-webm"
        payload = json.dumps({
            "audioBase64": base64.b64encode(webm_raw).decode("ascii"),
            "mimeType": "audio/webm;codecs=opus",
            "model": "whisper-large-v3-turbo",
            "language": "fr-FR",
        }).encode("utf-8")
        response_bytes = json.dumps({"text": "ok webm"}).encode("utf-8")

        fake_resp = mock.MagicMock()
        fake_resp.status = 200
        fake_resp.read.return_value = response_bytes
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False

        captured = {}

        def fake_urlopen(req, timeout=None):
            captured["timeout"] = timeout
            captured["data"] = req.data
            return fake_resp

        h = serveur.Handler.__new__(serveur.Handler)
        h.client_address = ("127.0.0.1", 0)
        h.headers = {
            "Content-Length": str(len(payload)),
            "Authorization": "Bearer gsk_audio_token",
        }
        h.rfile = io.BytesIO(payload)
        h.wfile = io.BytesIO()
        status_box = {}
        h.send_response = lambda code, *a: status_box.setdefault("code", code)
        h.send_header = lambda *a: None
        h.end_headers = lambda: None

        with mock.patch.object(serveur.urllib.request, "urlopen", side_effect=fake_urlopen):
            serveur.Handler._handle_groq_audio_proxy(h)

        self.assertEqual(status_box.get("code"), 200)
        self.assertEqual(captured["timeout"], 90)
        self.assertIn(b'filename="audio.webm"', captured["data"])
        self.assertIn(b"Content-Type: audio/webm", captured["data"])
        self.assertIn(webm_raw, captured["data"])
        self.assertEqual(h.wfile.getvalue(), response_bytes)


if __name__ == "__main__":
    unittest.main()
