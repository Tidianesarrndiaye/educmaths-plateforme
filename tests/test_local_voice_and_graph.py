#!/usr/bin/env python3
"""
Tests unitaires pour :
- Relais IA locale (Ollama / LM Studio) avec protection anti-SSRF stricte (outils/ai_proxy.py)
- Détection gracieuse / endpoints TTS local, ASR local et statut vocal
- Construction du graphe de connaissances & prérequis depuis le RAG (outils/rag_index.py)
"""
import base64
import io
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import ai_proxy
# pyrefly: ignore [missing-import]
import rag_index


class _FakeHandler:
    def __init__(self, body=None, headers=None):
        self._body = body or {}
        self.headers = headers or {}
        self.status = None
        self.response = None

    def address_string(self):
        return "127.0.0.1"

    def _read_json_body(self):
        return self._body

    def _send_json(self, status, data):
        self.status = status
        self.response = data

    def send_response(self, status):
        self.status = status

    def send_header(self, _k, _v):
        pass

    def end_headers(self):
        pass

    @property
    def wfile(self):
        class _W:
            def __init__(self, outer):
                self.outer = outer
            def write(self, b):
                self.outer.response = json.loads(b.decode("utf-8"))
        return _W(self)


class TestLocalVoiceProxy(unittest.TestCase):
    def test_validate_loopback_base_url_blocks_non_loopback(self):
        self.assertEqual(ai_proxy.validate_loopback_base_url("http://127.0.0.1:11434/v1/"), "http://127.0.0.1:11434/v1")
        self.assertEqual(ai_proxy.validate_loopback_base_url("http://localhost:1234"), "http://localhost:1234/v1")
        with self.assertRaises(ValueError):
            ai_proxy.validate_loopback_base_url("http://example.com:11434/v1")
        with self.assertRaises(ValueError):
            ai_proxy.validate_loopback_base_url("http://192.168.1.10:11434/v1")
        with self.assertRaises(ValueError):
            ai_proxy.validate_loopback_base_url("file:///etc/passwd")

    def test_local_chat_proxy_rejects_remote_host(self):
        handler = _FakeHandler(body={"baseUrl": "https://evil.example/v1", "model": "qwen3:8b", "messages": []})
        ai_proxy.handle_local_chat_proxy(handler, mock.MagicMock())
        self.assertEqual(handler.status, 400)
        self.assertIn("non autorisé", handler.response["error"]["message"])

    def test_local_asr_proxy_degrades_gracefully_when_missing(self):
        handler = _FakeHandler(body={
            "audioBase64": base64.b64encode(b"RIFF0000WAVE").decode("ascii"),
            "mimeType": "audio/wav",
            "language": "fr-FR",
        })
        with mock.patch.object(ai_proxy, "_has_python_module", return_value=False):
            ai_proxy.handle_local_asr_proxy(handler, mock.MagicMock())
        self.assertEqual(handler.status, 501)
        self.assertIn("modeles-locaux.md", handler.response["error"]["message"])

    def test_local_tts_proxy_returns_wav_or_501(self):
        handler = _FakeHandler(body={"text": "Bonjour", "lang": "fr-FR", "engine": "espeak"})
        with mock.patch.object(ai_proxy, "_synthesize_with_espeak", return_value=(b"RIFF" + b"0" * 44, "audio/wav", "espeak")):
            ai_proxy.handle_local_tts_proxy(handler, mock.MagicMock())
        self.assertEqual(handler.status, 200)
        self.assertTrue(handler.response["ok"])
        self.assertEqual(handler.response["engine"], "espeak")

        handler_missing = _FakeHandler(body={"text": "Bonjour", "lang": "fr-FR", "engine": "piper"})
        with mock.patch.object(ai_proxy, "_synthesize_with_piper", return_value=None):
            ai_proxy.handle_local_tts_proxy(handler_missing, mock.MagicMock())
        self.assertEqual(handler_missing.status, 501)

    def test_voice_status_shape(self):
        with mock.patch.object(ai_proxy, "_probe_ollama_tags", return_value=["qwen3:8b"]), \
             mock.patch.object(ai_proxy, "_probe_local_openai_models", return_value=None):
            status = ai_proxy.get_voice_status()
        self.assertTrue(status["ok"])
        self.assertTrue(status["localAi"]["ollama"]["available"])
        self.assertIn("qwen3:8b", status["localAi"]["ollama"]["models"])
        self.assertIn("localAvailable", status["tts"])
        self.assertIn("httpLocal", status["tts"])
        self.assertIn("localAvailable", status["asr"])

    def test_local_tts_openai_http_blocks_non_loopback(self):
        handler = _FakeHandler(body={
            "engine": "openai-http",
            "baseUrl": "https://evil.example/v1",
            "model": "mimvox",
            "text": "Bonjour",
        })
        ai_proxy.handle_local_tts_proxy(handler, mock.MagicMock())
        self.assertEqual(handler.status, 400)
        self.assertIn("non autorisé", handler.response["error"]["message"])

    def test_local_tts_openai_http_success_and_auth_forwarding(self):
        fake_wav = b"RIFF" + b"0" * 64
        captured = {}

        class _FakeResp:
            status = 200
            headers = {"Content-Type": "audio/wav"}
            def read(self):
                return fake_wav
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False

        def _fake_urlopen(req, timeout=0):
            captured["url"] = req.full_url
            captured["auth"] = req.get_header("Authorization")
            captured["body"] = json.loads(req.data.decode("utf-8"))
            return _FakeResp()

        handler = _FakeHandler(
            body={
                "engine": "mimvox",
                "baseUrl": "http://127.0.0.1:8765/v1",
                "model": "mimvox",
                "voice": "My voice",
                "text": "Salut Mimvox",
            },
            headers={"Authorization": "Bearer secret-local-token"},
        )
        with mock.patch("urllib.request.urlopen", side_effect=_fake_urlopen):
            ai_proxy.handle_local_tts_proxy(handler, mock.MagicMock())

        self.assertEqual(handler.status, 200)
        self.assertTrue(handler.response["ok"])
        self.assertEqual(handler.response["engine"], "openai-http")
        self.assertEqual(base64.b64decode(handler.response["audioBase64"]), fake_wav)
        self.assertEqual(captured["url"], "http://127.0.0.1:8765/v1/audio/speech")
        self.assertEqual(captured["auth"], "Bearer secret-local-token")
        self.assertEqual(captured["body"]["voice"], "My voice")
        self.assertEqual(captured["body"]["input"], "Salut Mimvox")

    def test_local_tts_openai_http_unreachable_returns_502(self):
        handler = _FakeHandler(body={
            "engine": "openai-http",
            "baseUrl": "http://127.0.0.1:8765/v1",
            "text": "Test",
        })
        with mock.patch("urllib.request.urlopen", side_effect=OSError("Connection refused")):
            ai_proxy.handle_local_tts_proxy(handler, mock.MagicMock())
        self.assertEqual(handler.status, 502)
        self.assertIn("Mimvox", handler.response["error"]["message"])


class TestRagKnowledgeGraph(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.repo_root = self.temp_dir.name
        self.db_path = os.path.join(self.repo_root, "data", "rag_index.sqlite")
        os.makedirs(os.path.join(self.repo_root, "S7-2026-2027", "EDP", "notes"), exist_ok=True)
        os.makedirs(os.path.join(self.repo_root, "S7-2026-2027", "EDP", "resumes"), exist_ok=True)

        with open(os.path.join(self.repo_root, "S7-2026-2027", "EDP", "notes", "Cours 1.md"), "w", encoding="utf-8") as f:
            f.write(
                "# Espaces de Hilbert\n\n"
                "Un espace de Hilbert est un espace préhilbertien complet pour la norme associée au produit scalaire.\n\n"
                "## Théorème de Lax-Milgram\n\n"
                "Dans un espace de Hilbert, une forme bilinéaire continue et coercive garantit l'existence et l'unicité.\n"
            )
        with open(os.path.join(self.repo_root, "S7-2026-2027", "EDP", "resumes", "Resume Lax-Milgram.md"), "w", encoding="utf-8") as f:
            f.write(
                "# Application de Lax-Milgram\n\n"
                "La formulation variationnelle sur un espace de Hilbert utilise la forme bilinéaire coercive.\n"
            )
        rag_index.sync_rag_index(self.repo_root, self.db_path)

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_build_knowledge_graph_lexical_fallback_and_sources(self):
        graph = rag_index.build_knowledge_graph(self.db_path, similarity_threshold=0.10)
        self.assertGreaterEqual(len(graph["nodes"]), 2)
        self.assertGreaterEqual(len(graph["edges"]), 1)
        self.assertEqual(graph["basis"], "lexical")
        for edge in graph["edges"]:
            self.assertIn("sourceRef", edge)
            self.assertTrue(edge["sourceRef"]["relPath"])
            self.assertIn(edge["kind"], ("prerequisite", "related"))

    def test_build_knowledge_graph_with_cached_embeddings(self):
        def fake_embed(texts, model="ollama:nomic-embed-text", is_query=False):
            return [[1.0, 0.0, 0.0, 0.0] for _ in texts]

        with mock.patch.object(rag_index, "_ollama_embed_texts", side_effect=fake_embed):
            rag_index.compute_missing_embeddings(self.db_path, provider="ollama")

        graph = rag_index.build_knowledge_graph(self.db_path, similarity_threshold=0.5)
        self.assertGreaterEqual(len(graph["nodes"]), 2)
        self.assertGreaterEqual(len(graph["edges"]), 1)
        self.assertEqual(graph["basis"], "embedding")
        self.assertEqual(graph["model"], "ollama:nomic-embed-text")


if __name__ == "__main__":
    unittest.main()
