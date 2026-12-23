#!/usr/bin/env python3
"""Tests unitaires pour la sauvegarde locale des sessions de discussion (data/chat_backups/)."""
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import serveur


class _FakeHandler:
    def __init__(self, body=None):
        self._body = body
        self.status = None
        self.response = None

    def address_string(self):
        return "127.0.0.1"

    def _read_json_body(self):
        return self._body

    def _send_json(self, status, data):
        self.status = status
        self.response = data


class TestChatSessionsBackup(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo_root = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def test_backup_save_read_rotation_and_empty_guard(self):
        with mock.patch.object(serveur, "REPO_ROOT", self.repo_root):
            h_get0 = _FakeHandler()
            serveur.Handler._handle_get_chat_sessions_backup(h_get0)
            self.assertEqual(h_get0.status, 200)
            self.assertFalse(h_get0.response["exists"])

            s1 = [{"id": "cs_1", "title": "EDP", "messages": [{"role": "user", "text": "Salut"}]}]
            h_save1 = _FakeHandler(body={"sessions": s1})
            serveur.Handler._handle_save_chat_sessions_backup(h_save1)
            self.assertEqual(h_save1.status, 200)
            self.assertEqual(h_save1.response["count"], 1)

            # Un tableau vide sans allowEmpty ne doit pas écraser une sauvegarde non vide
            h_empty_guard = _FakeHandler(body={"sessions": []})
            serveur.Handler._handle_save_chat_sessions_backup(h_empty_guard)
            self.assertEqual(h_empty_guard.status, 200)
            self.assertTrue(h_empty_guard.response.get("skipped"))

            # Une deuxième sauvegarde non vide crée .prev.json
            s2 = s1 + [{"id": "cs_2", "title": "Proba", "messages": []}]
            h_save2 = _FakeHandler(body={"sessions": s2})
            serveur.Handler._handle_save_chat_sessions_backup(h_save2)
            self.assertEqual(h_save2.status, 200)
            self.assertEqual(h_save2.response["count"], 2)

            prev_path = os.path.join(self.repo_root, "data", "chat_backups", "context_sessions.prev.json")
            self.assertTrue(os.path.isfile(prev_path))
            with open(prev_path, "r", encoding="utf-8") as f:
                self.assertEqual(len(json.load(f)["sessions"]), 1)

            h_get1 = _FakeHandler()
            serveur.Handler._handle_get_chat_sessions_backup(h_get1)
            self.assertTrue(h_get1.response["exists"])
            self.assertEqual(h_get1.response["count"], 2)

            # Suppression explicite autorisée avec allowEmpty=True
            h_clear = _FakeHandler(body={"sessions": [], "allowEmpty": True})
            serveur.Handler._handle_save_chat_sessions_backup(h_clear)
            self.assertEqual(h_clear.status, 200)
            self.assertEqual(h_clear.response["count"], 0)

    def test_backup_rejects_invalid_payload(self):
        with mock.patch.object(serveur, "REPO_ROOT", self.repo_root):
            h_bad = _FakeHandler(body={"sessions": "not-a-list"})
            serveur.Handler._handle_save_chat_sessions_backup(h_bad)
            self.assertEqual(h_bad.status, 400)


if __name__ == "__main__":
    unittest.main()
