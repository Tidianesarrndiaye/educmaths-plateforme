#!/usr/bin/env python3
"""Tests unitaires pour le remplacement atomique d'un fichier source et sa réindexation RAG/recherche."""
import base64
import hashlib
import os
import sqlite3
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import rag_index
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


def _make_minimal_pdf(text_token):
    """Construit un PDF minimal valide contenant le texte lisible par pypdf."""
    stream = f"BT /F1 12 Tf 72 720 Td ({text_token}) Tj ET".encode("latin-1")
    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>\nendobj\n",
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        f"5 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream\nendobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


class TestReplaceSource(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo_root = self.tmp.name
        self.lib_dir = os.path.join(self.repo_root, "S7-2026-2027", "EDP", "Cours")
        os.makedirs(self.lib_dir, exist_ok=True)
        self.rag_db = os.path.join(self.repo_root, "data", "rag_index.sqlite")
        self.state_path = os.path.join(self.repo_root, "data", "state.json")
        self.state_db = os.path.join(self.repo_root, "data", "educmaths.sqlite")

    def tearDown(self):
        self.tmp.cleanup()

    def _call_replace(self, body):
        h = _FakeHandler(body=body)
        with (
            mock.patch.object(serveur, "REPO_ROOT", self.repo_root),
            mock.patch.object(serveur, "STATE_PATH", self.state_path),
            mock.patch.object(serveur, "STATE_DB_PATH", self.state_db),
            mock.patch.object(serveur, "RAG_DB_PATH", self.rag_db),
            mock.patch.object(serveur, "start_background_ollama_embed") as embed_mock,
            mock.patch.object(serveur, "invalidate_search_cache") as cache_mock,
        ):
            serveur.Handler._handle_replace_source(h)
        return h, embed_mock, cache_mock

    def test_replace_markdown_reindexes_and_preserves_unchanged_embeddings(self):
        rel_path = "S7-2026-2027/EDP/Cours/resume.md"
        full_path = os.path.join(self.repo_root, rel_path)
        initial_text = "# Section 1\n\nContenu stable initial pour tester.\n\n# Section 2\n\nAncien passage obsolete."
        with open(full_path, "w", encoding="utf-8") as f:
            f.write(initial_text)

        # Indexation initiale + embedding factice pour la Section 1
        self.assertTrue(rag_index.index_single_file(self.repo_root, self.rag_db, full_path))
        conn = sqlite3.connect(self.rag_db)
        row = conn.execute("SELECT id, content_hash FROM chunks WHERE content LIKE '%Contenu stable%'").fetchone()
        self.assertIsNotNone(row)
        chunk_id, ch_hash = row
        fake_vec = rag_index._pack_vector([1.0, 0.0, 0.0])
        conn.execute(
            "INSERT INTO embeddings(chunk_id, content_hash, model, dim, vector) VALUES (?, ?, ?, ?, ?)",
            (chunk_id, ch_hash, "nomic-embed-text", 3, fake_vec),
        )
        conn.commit()
        conn.close()

        # Remplacement : Section 1 inchangée, Section 2 modifiée
        new_text = "# Section 1\n\nContenu stable initial pour tester.\n\n# Section 2\n\nNouveau passage surligne important."
        raw = new_text.encode("utf-8")
        h, embed_mock, cache_mock = self._call_replace({
            "relPath": rel_path,
            "filename": "resume_surligne.md",
            "mime": "text/markdown",
            "dataBase64": base64.b64encode(raw).decode("ascii"),
        })

        self.assertEqual(h.status, 200)
        self.assertTrue(h.response["ok"])
        self.assertEqual(h.response["file"], rel_path)
        self.assertEqual(h.response["size"], len(raw))
        self.assertTrue(h.response["rag"]["indexed"])
        self.assertGreaterEqual(h.response["rag"]["preservedEmbeddings"], 1)
        self.assertGreaterEqual(h.response["rag"]["newChunks"], 1)
        embed_mock.assert_called_once()
        cache_mock.assert_called_once()

        # Aucun fichier .bak ne doit être laissé dans le dossier source
        self.assertEqual(os.listdir(self.lib_dir), ["resume.md"])

        # L'ancien passage ne remonte plus en recherche RAG, le nouveau oui
        old_res = rag_index.search_rag(self.rag_db, "obsolete", use_embeddings=False)
        self.assertEqual(len(old_res["results"]), 0)
        new_res = rag_index.search_rag(self.rag_db, "surligne", use_embeddings=False)
        self.assertGreaterEqual(len(new_res["results"]), 1)

    def test_replace_pdf_validates_and_reindexes(self):
        rel_path = "S7-2026-2027/EDP/Cours/Cours1.pdf"
        full_path = os.path.join(self.repo_root, rel_path)
        old_pdf = _make_minimal_pdf("AncienTexteUnique")
        new_pdf = _make_minimal_pdf("NouveauTexteSurligne")
        with open(full_path, "wb") as f:
            f.write(old_pdf)

        self.assertTrue(rag_index.index_single_file(self.repo_root, self.rag_db, full_path))

        h, embed_mock, cache_mock = self._call_replace({
            "relPath": rel_path,
            "filename": "Cours1_annote.pdf",
            "mime": "application/pdf",
            "dataBase64": base64.b64encode(new_pdf).decode("ascii"),
        })
        self.assertEqual(h.status, 200)
        self.assertTrue(h.response["ok"])
        self.assertEqual(h.response["oldSize"], len(old_pdf))
        self.assertEqual(h.response["size"], len(new_pdf))
        cache_mock.assert_called_once()
        with open(full_path, "rb") as f:
            self.assertEqual(hashlib.sha256(f.read()).hexdigest(), hashlib.sha256(new_pdf).hexdigest())

        if rag_index.has_pdf_extractor():
            self.assertTrue(h.response["rag"]["indexed"])
            self.assertGreaterEqual(h.response["rag"]["chunkCount"], 1)
            embed_mock.assert_called_once()
            old_hits = rag_index.search_rag(self.rag_db, "AncienTexteUnique", use_embeddings=False)
            new_hits = rag_index.search_rag(self.rag_db, "NouveauTexteSurligne", use_embeddings=False)
            self.assertEqual(len(old_hits["results"]), 0)
            self.assertGreaterEqual(len(new_hits["results"]), 1)

    def test_replace_rejects_traversal_mismatch_invalid_pdf_and_missing(self):
        rel_path = "S7-2026-2027/EDP/Cours/Cours1.pdf"
        full_path = os.path.join(self.repo_root, rel_path)
        valid_pdf = _make_minimal_pdf("Original")
        with open(full_path, "wb") as f:
            f.write(valid_pdf)

        b64_pdf = base64.b64encode(valid_pdf).decode("ascii")
        b64_txt = base64.b64encode(b"pas un pdf").decode("ascii")

        for bad_path in ("../secret.pdf", "/etc/passwd", "js/common.js", "S7-2026-2027/../data/state.json"):
            h, _, _ = self._call_replace({"relPath": bad_path, "dataBase64": b64_pdf})
            self.assertEqual(h.status, 400, f"Chemin dangereux non bloqué : {bad_path}")

        h_missing, _, _ = self._call_replace({
            "relPath": "S7-2026-2027/EDP/Cours/Inexistant.pdf",
            "dataBase64": b64_pdf,
        })
        self.assertEqual(h_missing.status, 404)

        h_ext, _, _ = self._call_replace({
            "relPath": rel_path,
            "filename": "notes.txt",
            "dataBase64": b64_pdf,
        })
        self.assertEqual(h_ext.status, 400)

        h_magic, _, _ = self._call_replace({
            "relPath": rel_path,
            "filename": "faux.pdf",
            "dataBase64": b64_txt,
        })
        self.assertEqual(h_magic.status, 400)

        # Le fichier d'origine doit être resté strictement intact
        with open(full_path, "rb") as f:
            self.assertEqual(f.read(), valid_pdf)


if __name__ == "__main__":
    unittest.main()
