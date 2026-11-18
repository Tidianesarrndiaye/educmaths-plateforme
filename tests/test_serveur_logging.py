#!/usr/bin/env python3
"""
Tests unitaires pour le système de journalisation et d'analyse des logs d'EducMaths.
"""
import io
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import serveur


class TestServeurLogging(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.log_path = os.path.join(self.temp_dir.name, "test_serveur.log")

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


if __name__ == "__main__":
    unittest.main()
