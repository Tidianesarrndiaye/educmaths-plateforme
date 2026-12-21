#!/usr/bin/env python3
"""
Tests unitaires pour le moteur RAG hybride local (outils/rag_index.py)
et ses endpoints dans outils/serveur.py.
"""
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "outils"))
# pyrefly: ignore [missing-import]
import rag_index
# pyrefly: ignore [missing-import]
import serveur


def _create_minimal_pdf(path, text_content):
    """Crée un petit PDF valide lisible par pypdf/pymupdf."""
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(width=595, height=842)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    font_ref = writer._add_object(font)
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})
    })
    safe = text_content.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = DecodedStreamObject()
    stream.set_data(f"BT /F1 12 Tf 72 720 Td ({safe}) Tj ET".encode("latin-1", errors="ignore"))
    page[NameObject("/Contents")] = writer._add_object(stream)
    with open(path, "wb") as f:
        writer.write(f)


class TestRagIndex(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.repo_root = self.temp_dir.name
        self.db_path = os.path.join(self.repo_root, "data", "rag_index.sqlite")
        os.makedirs(os.path.join(self.repo_root, "S7-2026-2027", "EDP", "notes"), exist_ok=True)
        os.makedirs(os.path.join(self.repo_root, "S7-2026-2027", "Bifurcation", "resumes"), exist_ok=True)

        self.edp_note = os.path.join(self.repo_root, "S7-2026-2027", "EDP", "notes", "Cours 1 — Lax-Milgram.md")
        with open(self.edp_note, "w", encoding="utf-8") as f:
            f.write(
                "# Théorème de Lax-Milgram\n\n"
                "Une forme bilinéaire continue et coercive sur un espace de Hilbert assure l'existence et l'unicité.\n\n"
                "## Application aux éléments finis\n\n"
                "La formulation variationnelle transforme une EDP elliptique en problème discret.\n"
            )

        self.bif_resume = os.path.join(self.repo_root, "S7-2026-2027", "Bifurcation", "resumes", "Flambage.md")
        with open(self.bif_resume, "w", encoding="utf-8") as f:
            f.write(
                "# Flambage d'Euler\n\n"
                "La charge critique de flambage d'une poutre articulée vaut pi^2 E I / L^2.\n"
            )

        self.edp_pdf = os.path.join(self.repo_root, "S7-2026-2027", "EDP", "TD1_Sobolev.pdf")
        _create_minimal_pdf(self.edp_pdf, "Espace de Sobolev H1 et inegalite de Poincare en dimension 2.")

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_incremental_sync_bm25_and_scope_filtering(self):
        first = rag_index.sync_rag_index(self.repo_root, self.db_path)
        self.assertEqual(first["indexed"], 3)
        self.assertEqual(first["skipped"], 0)
        self.assertEqual(first["removed"], 0)

        # Deuxième passe sans modification : tout doit être ignoré (incrémental)
        second = rag_index.sync_rag_index(self.repo_root, self.db_path)
        self.assertEqual(second["indexed"], 0)
        self.assertEqual(second["skipped"], 3)

        # Recherche BM25 insensible aux accents (theoreme == théorème)
        res_all = rag_index.search_rag(self.db_path, "theoreme coercivite Lax-Milgram", scope="all")
        self.assertEqual(res_all["mode"], "bm25")
        self.assertGreaterEqual(len(res_all["results"]), 1)
        self.assertEqual(res_all["results"][0]["subjectSlug"], "edp")
        self.assertEqual(res_all["results"][0]["docKind"], "note")

        # Recherche dans le PDF indexé
        res_pdf = rag_index.search_rag(self.db_path, "Poincare Sobolev", scope="subject", slug="edp")
        self.assertGreaterEqual(len(res_pdf["results"]), 1)
        self.assertEqual(res_pdf["results"][0]["docKind"], "td")
        self.assertEqual(res_pdf["results"][0]["page"], 1)

        # Filtrage par matière : ne doit pas renvoyer EDP quand on cherche dans Bifurcation
        res_bif = rag_index.search_rag(self.db_path, "Lax-Milgram", scope="subject", slug="bifurcation")
        self.assertEqual(res_bif["results"], [])

        # Suppression d'un fichier puis synchro : retiré de l'index
        os.remove(self.bif_resume)
        third = rag_index.sync_rag_index(self.repo_root, self.db_path)
        self.assertEqual(third["removed"], 1)
        res_after = rag_index.search_rag(self.db_path, "flambage Euler", scope="all")
        self.assertEqual(res_after["results"], [])

    def test_hybrid_rrf_with_mocked_gemini_embeddings_and_fallback(self):
        rag_index.sync_rag_index(self.repo_root, self.db_path)

        # Vecteurs factices de dimension 4 : le texte sur le flambage pointe sur [0, 1, 0, 0],
        # les textes EDP pointent sur [1, 0, 0, 0]
        def fake_batch_embed(texts, api_key, timeout=45):
            vecs = []
            for t in texts:
                if "flambage" in t.lower() or "euler" in t.lower():
                    vecs.append([0.0, 1.0, 0.0, 0.0])
                else:
                    vecs.append([1.0, 0.0, 0.0, 0.0])
            return vecs

        with mock.patch.object(rag_index, "_gemini_batch_embed_documents", side_effect=fake_batch_embed):
            emb_res = rag_index.compute_missing_embeddings(self.db_path, api_key="AIza-test")

        self.assertGreaterEqual(emb_res["computed"], 3)
        self.assertEqual(emb_res["remaining"], 0)
        self.assertIsNone(emb_res["error"])

        # Requête reformulée (sans mot-clé lexical exact) -> retrouvée grâce au vecteur sémantique
        with mock.patch.object(rag_index, "_gemini_embed_query", return_value=[0.0, 1.0, 0.0, 0.0]):
            hybrid = rag_index.search_rag(
                self.db_path,
                "instabilite mecanique colonne comprimee",
                scope="all",
                api_key="AIza-test",
                use_embeddings=True,
            )
        self.assertEqual(hybrid["mode"], "hybrid")
        self.assertGreaterEqual(len(hybrid["results"]), 1)
        self.assertEqual(hybrid["results"][0]["subjectSlug"], "bifurcation")

        # En cas d'erreur réseau/429 sur Gemini, repli propre sur BM25 pur
        with mock.patch.object(rag_index, "_gemini_embed_query", side_effect=RuntimeError("429 quota")):
            fallback = rag_index.search_rag(
                self.db_path,
                "hi donne moi la formule de Lax-Milgram",
                scope="all",
                api_key="AIza-test",
                use_embeddings=True,
            )
        self.assertEqual(fallback["mode"], "bm25")
        self.assertGreaterEqual(len(fallback["results"]), 1)

        # Couverture partielle (< 50 %) -> ne doit pas basculer en hybride (évite le biais vers le 1er PDF)
        conn = rag_index._open_db(self.db_path)
        try:
            conn.execute("DELETE FROM embeddings WHERE chunk_id NOT IN (SELECT chunk_id FROM embeddings LIMIT 1)")
            conn.commit()
        finally:
            conn.close()
        with mock.patch.object(rag_index, "_gemini_embed_query", return_value=[0.0, 1.0, 0.0, 0.0]) as mock_q:
            partial = rag_index.search_rag(
                self.db_path,
                "Lax-Milgram",
                scope="all",
                api_key="AIza-test",
                use_embeddings=True,
            )
        self.assertEqual(partial["mode"], "bm25")
        mock_q.assert_not_called()

    def test_ollama_local_embeddings_and_resume_skip(self):
        rag_index.sync_rag_index(self.repo_root, self.db_path)
        calls = []

        def fake_ollama(texts, model=rag_index.OLLAMA_EMBED_MODEL, is_query=False, base_url=rag_index.OLLAMA_BASE_URL, timeout=90):
            calls.append((len(texts), is_query))
            return [[0.0, 1.0, 0.0, 0.0] if ("flambage" in t.lower() or "colonne" in t.lower()) else [1.0, 0.0, 0.0, 0.0] for t in texts]

        with mock.patch.object(rag_index, "_ollama_embed_texts", side_effect=fake_ollama):
            # 1) Premier passage partiel (max_chunks=1)
            first = rag_index.compute_missing_embeddings(self.db_path, provider="ollama", max_chunks=1)
            self.assertEqual(first["computed"], 1)
            self.assertGreater(first["remaining"], 0)
            # 2) Deuxième passage : reprend uniquement les extraits restants sans recalculer le 1er
            second = rag_index.compute_missing_embeddings(self.db_path, provider="ollama")
            self.assertEqual(second["computed"], first["remaining"])
            self.assertEqual(second["remaining"], 0)
            # 3) Troisième passage : 0 calcul car tout est déjà vectorisé
            third = rag_index.compute_missing_embeddings(self.db_path, provider="ollama")
            self.assertEqual(third["computed"], 0)

            res = rag_index.search_rag(
                self.db_path,
                "colonne comprimee",
                scope="all",
                use_embeddings=True,
                embedding_provider="ollama",
            )
        self.assertEqual(res["mode"], "hybrid")
        self.assertEqual(res["results"][0]["subjectSlug"], "bifurcation")

    def test_server_rag_endpoints(self):
        with mock.patch.object(serveur, "REPO_ROOT", self.repo_root), \
             mock.patch.object(serveur, "RAG_DB_PATH", self.db_path):
            # 1) POST /api/rag/reindex
            payload = json.dumps({"force": False, "embed": False}).encode("utf-8")
            h_re = serveur.Handler.__new__(serveur.Handler)
            h_re.client_address = ("127.0.0.1", 0)
            h_re.path = "/api/rag/reindex"
            h_re.headers = {"Content-Length": str(len(payload))}
            h_re.rfile = io.BytesIO(payload)
            sent_re = {}
            h_re._send_json = lambda status, obj: sent_re.update(status=status, obj=obj)
            serveur.Handler.do_POST(h_re)
            self.assertEqual(sent_re["status"], 200)
            self.assertTrue(sent_re["obj"]["ok"])
            self.assertEqual(sent_re["obj"]["status"]["indexedFiles"], 3)

            # 2) GET /api/rag/status
            h_st = serveur.Handler.__new__(serveur.Handler)
            h_st.client_address = ("127.0.0.1", 0)
            h_st.path = "/api/rag/status"
            sent_st = {}
            h_st._send_json = lambda status, obj: sent_st.update(status=status, obj=obj)
            serveur.Handler.do_GET(h_st)
            self.assertEqual(sent_st["status"], 200)
            self.assertTrue(sent_st["obj"]["ready"])
            self.assertEqual(sent_st["obj"]["indexedFiles"], 3)

            # 3) POST /api/rag/search
            q_payload = json.dumps({"query": "Lax-Milgram", "scope": "all", "topK": 5}).encode("utf-8")
            h_q = serveur.Handler.__new__(serveur.Handler)
            h_q.client_address = ("127.0.0.1", 0)
            h_q.path = "/api/rag/search"
            h_q.headers = {"Content-Length": str(len(q_payload))}
            h_q.rfile = io.BytesIO(q_payload)
            sent_q = {}
            h_q._send_json = lambda status, obj: sent_q.update(status=status, obj=obj)
            serveur.Handler.do_POST(h_q)
            self.assertEqual(sent_q["status"], 200)
            self.assertEqual(sent_q["obj"]["mode"], "bm25")
            self.assertGreaterEqual(len(sent_q["obj"]["results"]), 1)

    def test_check_ollama_embed_ready_and_lock(self):
        with mock.patch.object(rag_index, "_ollama_list_models", return_value=None):
            ok, reason = rag_index.check_ollama_embed_ready()
            self.assertFalse(ok)
            self.assertIn("Ollama local inaccessible", reason)

        with mock.patch.object(rag_index, "_ollama_list_models", return_value=["llama3:latest"]):
            ok, reason = rag_index.check_ollama_embed_ready()
            self.assertFalse(ok)
            self.assertIn("nomic-embed-text", reason)

        with mock.patch.object(rag_index, "_ollama_list_models", return_value=["nomic-embed-text:latest"]):
            ok, reason = rag_index.check_ollama_embed_ready()
            self.assertTrue(ok)
            self.assertIsNone(reason)

        rag_index._embed_lock.acquire()
        try:
            res = rag_index.compute_missing_embeddings(self.db_path, provider="ollama")
            self.assertTrue(res.get("busy"))
            self.assertEqual(res.get("computed"), 0)
        finally:
            rag_index._embed_lock.release()

    def test_auto_embed_skips_when_ollama_unavailable_and_never_uses_gemini(self):
        import serveur
        with mock.patch.object(rag_index, "check_ollama_embed_ready", return_value=(False, "Ollama arrêté")), \
             mock.patch.object(rag_index, "compute_missing_embeddings") as mock_embed:
            res = serveur._run_ollama_auto_embed(self.db_path)
            self.assertTrue(res.get("skipped"))
            mock_embed.assert_not_called()

        with mock.patch.object(rag_index, "check_ollama_embed_ready", return_value=(True, None)), \
             mock.patch.object(rag_index, "compute_missing_embeddings", return_value={"computed": 2, "remaining": 0, "error": None}) as mock_embed:
            res = serveur._run_ollama_auto_embed(self.db_path)
            self.assertTrue(res.get("ok"))
            self.assertEqual(res.get("computed"), 2)
            mock_embed.assert_called_once_with(self.db_path, provider="ollama", log=serveur.logger.info)

    def test_ollama_timeout_splits_batch_and_completes(self):
        rag_index.sync_rag_index(self.repo_root, self.db_path)
        calls = []

        def fake_embed(texts, **kwargs):
            calls.append(len(texts))
            if len(texts) > 1:
                raise TimeoutError("timed out")
            return [[0.25] * 8 for _ in texts]

        with mock.patch.object(rag_index, "_ollama_embed_texts", side_effect=fake_embed):
            res = rag_index.compute_missing_embeddings(self.db_path, provider="ollama")
        self.assertIsNone(res["error"])
        self.assertGreater(res["computed"], 0)
        self.assertEqual(res["remaining"], 0)
        self.assertIn(1, calls)

    def test_reindex_background_embed_returns_immediately(self):
        import threading
        done_evt = threading.Event()

        def fake_compute(*args, **kwargs):
            done_evt.set()
            return {"computed": 1, "remaining": 0, "error": None}

        payload = json.dumps({"force": False, "embed": True, "background": True, "embeddingProvider": "ollama"}).encode("utf-8")
        h_re = serveur.Handler.__new__(serveur.Handler)
        h_re.client_address = ("127.0.0.1", 0)
        h_re.path = "/api/rag/reindex"
        h_re.headers = {"Content-Length": str(len(payload))}
        h_re.rfile = io.BytesIO(payload)
        sent = {}
        h_re._send_json = lambda status, obj: sent.update(status=status, obj=obj)

        with mock.patch.object(serveur, "REPO_ROOT", self.repo_root), \
             mock.patch.object(serveur, "RAG_DB_PATH", self.db_path), \
             mock.patch.object(rag_index, "check_ollama_embed_ready", return_value=(True, None)), \
             mock.patch.object(rag_index, "compute_missing_embeddings", side_effect=fake_compute):
            serveur.Handler.do_POST(h_re)
            done_evt.wait(timeout=5)

        self.assertEqual(sent.get("status"), 200)
        self.assertTrue(sent["obj"]["ok"])
        self.assertTrue(sent["obj"]["background"])
        self.assertTrue(sent["obj"]["started"])

    def test_auto_embed_disabled_by_default_and_opt_in(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("EDUCMATHS_AUTO_EMBED", None)
            self.assertFalse(serveur._auto_embed_ollama_enabled())
        with mock.patch.dict(os.environ, {"EDUCMATHS_AUTO_EMBED": "1"}):
            self.assertTrue(serveur._auto_embed_ollama_enabled())

    def test_ollama_status_cache_and_embed_options(self):
        rag_index.clear_ollama_status_cache()
        with mock.patch.object(rag_index, "_ollama_list_models", return_value=["nomic-embed-text:latest"]) as mock_list:
            first = rag_index._ollama_list_models_cached(ttl=60.0)
            second = rag_index._ollama_list_models_cached(ttl=60.0)
            self.assertEqual(first, ["nomic-embed-text:latest"])
            self.assertEqual(second, ["nomic-embed-text:latest"])
            self.assertEqual(mock_list.call_count, 1)
        rag_index.clear_ollama_status_cache()

        captured = {}

        class FakeResp:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return json.dumps({"embeddings": [[0.1, 0.2]]}).encode("utf-8")

        def fake_urlopen(req, timeout=None):
            captured["body"] = json.loads(req.data.decode("utf-8"))
            return FakeResp()

        with mock.patch.dict(os.environ, {"EDUCMATHS_OLLAMA_THREADS": "2", "EDUCMATHS_OLLAMA_KEEP_ALIVE": "45s", "EDUCMATHS_OLLAMA_NUM_CTX": "2048"}), \
             mock.patch.object(rag_index.urllib.request, "urlopen", side_effect=fake_urlopen):
            embs = rag_index._ollama_embed_texts(["bonjour"])
        self.assertEqual(len(embs), 1)
        self.assertEqual(captured["body"]["keep_alive"], "45s")
        self.assertEqual(captured["body"]["options"]["num_thread"], 2)
        self.assertEqual(captured["body"]["options"]["num_ctx"], 2048)


    def test_vendor_assets_use_long_cache_headers(self):
        def headers_for(path):
            h = serveur.Handler.__new__(serveur.Handler)
            h.path = path
            recorded = {}
            h.send_header = lambda k, v: recorded.setdefault(k, v)
            with mock.patch.object(serveur.http.server.SimpleHTTPRequestHandler, "end_headers", return_value=None):
                serveur.Handler.end_headers(h)
            return recorded

        self.assertEqual(headers_for("/vendor/katex/katex.min.js").get("Cache-Control"), "public, max-age=604800, immutable")
        self.assertEqual(headers_for("/js/data-library.js").get("Cache-Control"), "no-store")
        self.assertEqual(headers_for("/js/common.js").get("Cache-Control"), "no-cache")

    def test_embedding_insert_skips_deleted_chunk_without_fk_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            note = root / "S7-2026-2027" / "EDP" / "notes" / "Ch1 — note.md"
            note.parent.mkdir(parents=True)
            note.write_text("# A\nPremier bloc important.\n\n# B\nSecond bloc important.\n", encoding="utf-8")
            db_path = root / "data" / "rag_index.sqlite"
            rag_index.sync_rag_index(root, db_path, force=True, library_dir="S7-2026-2027", semester_id="s7-2026-2027")

            # Supprime le premier chunk pendant le calcul Ollama pour simuler un autosave concurrent.
            def fake_ollama_embed(texts, model=None, is_query=False, **kwargs):
                conn = rag_index._open_db(db_path)
                first_id = conn.execute("SELECT id FROM chunks ORDER BY id ASC LIMIT 1").fetchone()["id"]
                conn.execute("DELETE FROM chunks WHERE id = ?", (first_id,))
                conn.commit()
                conn.close()
                return [[0.1, 0.2, 0.3, 0.4] for _ in texts]

            with mock.patch.object(rag_index, "_ollama_embed_texts", side_effect=fake_ollama_embed):
                res = rag_index.compute_missing_embeddings(
                    db_path, provider="ollama", model_name="nomic-embed-text",
                )

            self.assertIsNone(res["error"])
            self.assertGreaterEqual(res["computed"], 1)

    def test_devtools_well_known_returns_204(self):
        h = serveur.Handler.__new__(serveur.Handler)
        h.path = "/.well-known/appspecific/com.chrome.devtools.json"
        sent = {}
        h.send_response = lambda code: sent.setdefault("status", code)
        h.end_headers = lambda: None
        serveur.Handler.do_GET(h)
        self.assertEqual(sent.get("status"), 204)

    def test_selection_scope_supports_mixed_subjects_and_courses(self):
        rag_index.sync_rag_index(self.repo_root, self.db_path)

        # Sélection mixte : une matière entière (bifurcation) + un seul fichier d'une autre matière (TD1_Sobolev.pdf)
        res = rag_index.search_rag(
            self.db_path,
            "Poincare flambage",
            scope="selection",
            slugs=["bifurcation"],
            rel_paths=["S7-2026-2027/EDP/TD1_Sobolev.pdf"],
            top_k=10,
            use_embeddings=False,
        )
        returned_paths = {r["relPath"] for r in res["results"]}
        self.assertIn("S7-2026-2027/Bifurcation/resumes/Flambage.md", returned_paths)
        self.assertIn("S7-2026-2027/EDP/TD1_Sobolev.pdf", returned_paths)
        # La note EDP non cochée ne doit PAS apparaître
        self.assertNotIn("S7-2026-2027/EDP/notes/Cours 1 — Lax-Milgram.md", returned_paths)

        # Sélection vide avec scope="selection" -> aucun résultat
        empty_res = rag_index.search_rag(
            self.db_path,
            "Poincare flambage",
            scope="selection",
            slugs=[],
            rel_paths=[],
            top_k=10,
            use_embeddings=False,
        )
        self.assertEqual(empty_res["results"], [])

if __name__ == "__main__":
    unittest.main()
