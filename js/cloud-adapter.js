/* ============================================================
   EducMaths — EV-11 : Adaptateur Cloud (Supabase Auth/BDD + R2)
   Zéro dépendance CDN : utilise uniquement fetch() standard.
   En mode local (127.0.0.1), ce module reste totalement inactif
   et js/db.js continue d'utiliser outils/serveur.py + SQLite.
   ============================================================ */
(function (root) {
  "use strict";

  const SESSION_STORAGE_KEY = "em_cloud_session_v1";
  const STORE_KEY_PATHS = {
    subjects: "slug",
    progress: "key",
    tds: "id",
    tests: "id",
    attempts: "id",
    chat: "id",
    settings: "key",
    schedule: "id",
    viewer_transfer: "id",
    flashcards: "id",
  };

  let _config = null;
  let _configPromise = null;
  let _session = null;
  let _authWaitPromise = null;

  function loadStoredSession() {
    try {
      const raw = root.localStorage?.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.access_token && parsed.user?.id) {
        return parsed;
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  function saveStoredSession(session) {
    _session = session || null;
    try {
      if (!session) {
        root.localStorage?.removeItem(SESSION_STORAGE_KEY);
      } else {
        root.localStorage?.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      }
    } catch (_) { /* ignore */ }
  }

  function getInitialGlobalConfig() {
    const cfg = root.EM_CLOUD_CONFIG;
    if (cfg && typeof cfg === "object") {
      return {
        enabled: Boolean(cfg.enabled && cfg.supabaseUrl && cfg.supabaseAnonKey),
        supabaseUrl: String(cfg.supabaseUrl || "").replace(/\/+$/, ""),
        supabaseAnonKey: String(cfg.supabaseAnonKey || ""),
        r2Enabled: Boolean(cfg.r2Enabled),
      };
    }
    return null;
  }

  async function detectConfig() {
    if (_config) return _config;
    if (_configPromise) return _configPromise;

    _configPromise = (async () => {
      const inline = getInitialGlobalConfig();
      if (inline) {
        _config = inline;
        return _config;
      }
      // En local sur 127.0.0.1 / localhost, inutile d'interroger /api/public-config
      const host = String(root.location?.hostname || "");
      if (!host || host === "127.0.0.1" || host === "localhost" || root.location?.protocol === "file:") {
        _config = { enabled: false, supabaseUrl: "", supabaseAnonKey: "", r2Enabled: false };
        return _config;
      }
      if (typeof fetch !== "function") {
        _config = { enabled: false, supabaseUrl: "", supabaseAnonKey: "", r2Enabled: false };
        return _config;
      }
      try {
        const res = await fetch("/api/public-config", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        _config = {
          enabled: Boolean(data?.enabled && data?.supabaseUrl && data?.supabaseAnonKey),
          supabaseUrl: String(data?.supabaseUrl || "").replace(/\/+$/, ""),
          supabaseAnonKey: String(data?.supabaseAnonKey || ""),
          r2Enabled: Boolean(data?.r2Enabled),
        };
      } catch (_) {
        _config = { enabled: false, supabaseUrl: "", supabaseAnonKey: "", r2Enabled: false };
      }
      return _config;
    })();

    return _configPromise;
  }

  function isEnabled() {
    return Boolean(_config?.enabled);
  }

  function getSession() {
    if (!_session) _session = loadStoredSession();
    return _session;
  }

  function getUser() {
    return getSession()?.user || null;
  }

  function isSessionExpiringSoon(session) {
    if (!session || !session.expires_at) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return nowSec >= (Number(session.expires_at) - 60);
  }

  async function refreshSessionIfNeeded() {
    const cfg = await detectConfig();
    if (!cfg.enabled) return null;
    const session = getSession();
    if (!session) return null;
    if (!isSessionExpiringSoon(session)) return session;
    if (!session.refresh_token) {
      saveStoredSession(null);
      return null;
    }
    try {
      const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: cfg.supabaseAnonKey,
        },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      });
      if (!res.ok) {
        saveStoredSession(null);
        return null;
      }
      const next = await res.json();
      const normalized = normalizeSession(next);
      saveStoredSession(normalized);
      return normalized;
    } catch (_) {
      return session;
    }
  }

  function normalizeSession(raw) {
    if (!raw || !raw.access_token) return null;
    const expiresAt = raw.expires_at || (
      raw.expires_in ? Math.floor(Date.now() / 1000) + Number(raw.expires_in) : null
    );
    return {
      access_token: raw.access_token,
      refresh_token: raw.refresh_token || null,
      expires_at: expiresAt,
      token_type: raw.token_type || "bearer",
      user: raw.user || null,
    };
  }

  async function signInWithPassword(email, password) {
    const cfg = await detectConfig();
    if (!cfg.enabled) throw new Error("Mode cloud désactivé.");
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.supabaseAnonKey,
      },
      body: JSON.stringify({
        email: String(email || "").trim().toLowerCase(),
        password: String(password || ""),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(data?.error_description || data?.msg || "Identifiants invalides.");
    }
    const session = normalizeSession(data);
    saveStoredSession(session);
    // Vérifie que le compte passe bien la RLS (liste blanche allowed_users)
    const probe = await supabaseFetch("/rest/v1/app_records?select=record_key&limit=1", {}, session);
    if (probe.status === 401 || probe.status === 403) {
      saveStoredSession(null);
      throw new Error("Ce compte n'est pas autorisé à accéder à cette plateforme.");
    }
    return session;
  }

  async function signUpWithPassword(email, password) {
    const cfg = await detectConfig();
    if (!cfg.enabled) throw new Error("Mode cloud désactivé.");
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanPass = String(password || "");
    if (!cleanEmail || cleanPass.length < 6) {
      throw new Error("Utilise un email valide et un mot de passe d'au moins 6 caractères.");
    }
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/signup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.supabaseAnonKey,
      },
      body: JSON.stringify({ email: cleanEmail, password: cleanPass }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.msg || data?.error_description || "Impossible de créer le compte.");
    }
    // Si la confirmation d'email est désactivée, Supabase renvoie directement la session
    if (data?.access_token) {
      const session = normalizeSession(data);
      saveStoredSession(session);
      return { session, needsEmailConfirm: false };
    }
    return { session: null, needsEmailConfirm: true };
  }

  async function signOut() {
    const cfg = await detectConfig();
    const session = getSession();
    if (cfg.enabled && session?.access_token) {
      fetch(`${cfg.supabaseUrl}/auth/v1/logout`, {
        method: "POST",
        headers: {
          apikey: cfg.supabaseAnonKey,
          Authorization: `Bearer ${session.access_token}`,
        },
      }).catch(() => {});
    }
    saveStoredSession(null);
  }

  async function supabaseFetch(path, options = {}, explicitSession = null) {
    const cfg = await detectConfig();
    if (!cfg.enabled) throw new Error("Mode cloud non actif.");
    const session = explicitSession || await refreshSessionIfNeeded();
    if (!session?.access_token) {
      throw new Error("Session cloud requise.");
    }
    const headers = Object.assign(
      {
        apikey: cfg.supabaseAnonKey,
        Authorization: `Bearer ${session.access_token}`,
      },
      options.headers || {}
    );
    return fetch(`${cfg.supabaseUrl}${path}`, Object.assign({}, options, { headers }));
  }

  /* ---------- Mapping stores EducMaths <-> public.app_records ---------- */

  function extractRecordKey(store, record) {
    const keyField = STORE_KEY_PATHS[store];
    if (!keyField || !record || typeof record !== "object") return null;
    const val = record[keyField];
    if (val === undefined || val === null || val === "") return null;
    return String(val);
  }

  function recordsRowsToState(rows) {
    const stores = {};
    for (const name of Object.keys(STORE_KEY_PATHS)) {
      stores[name] = [];
    }
    for (const row of rows || []) {
      if (!row || !row.store || !stores[row.store]) continue;
      if (row.payload && typeof row.payload === "object") {
        stores[row.store].push(row.payload);
      }
    }
    return {
      _app: "educmaths",
      _version: 3,
      version: 1,
      source: "supabase",
      exportedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stores,
    };
  }

  function stateToRecordRows(state, userId) {
    const rows = [];
    const stores = state?.stores || {};
    for (const store of Object.keys(STORE_KEY_PATHS)) {
      const items = Array.isArray(stores[store]) ? stores[store] : [];
      for (const item of items) {
        const recordKey = extractRecordKey(store, item);
        if (!recordKey) continue;
        rows.push({
          user_id: userId,
          store,
          record_key: recordKey,
          payload: item,
        });
      }
    }
    return rows;
  }

  async function pullState() {
    const res = await supabaseFetch(
      "/rest/v1/app_records?select=store,record_key,payload,updated_at&order=store.asc,record_key.asc",
      { cache: "no-store" }
    );
    if (!res.ok) {
      throw new Error(`Erreur lecture Supabase (HTTP ${res.status})`);
    }
    const rows = await res.json();
    const state = recordsRowsToState(rows);
    // Hydrate la bibliothèque de cours (TD/TP, Corrections, Compléments) depuis Supabase
    const libSetting = (state.stores.settings || []).find((item) => item?.key === "course_library_index");
    if (libSetting && libSetting.value && typeof libSetting.value === "object") {
      root.COURSE_LIBRARY_DIR = libSetting.libraryDir || "S7-2026-2027";
      root.COURSE_LIBRARY = libSetting.value;
    }
    return state;
  }

  async function pushRecord(store, record) {
    const session = await refreshSessionIfNeeded();
    if (!session?.user?.id) throw new Error("Session cloud requise.");
    const recordKey = extractRecordKey(store, record);
    if (!recordKey) return null;
    const res = await supabaseFetch(
      "/rest/v1/app_records?on_conflict=user_id,store,record_key",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify([{
          user_id: session.user.id,
          store,
          record_key: recordKey,
          payload: record,
        }]),
      },
      session
    );
    if (!res.ok) {
      throw new Error(`Erreur écriture Supabase (HTTP ${res.status})`);
    }
    return true;
  }

  async function deleteRecord(store, recordKey) {
    if (recordKey === undefined || recordKey === null || recordKey === "") return false;
    const path = `/rest/v1/app_records?store=eq.${encodeURIComponent(store)}&record_key=eq.${encodeURIComponent(String(recordKey))}`;
    const res = await supabaseFetch(path, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    });
    if (!res.ok) {
      throw new Error(`Erreur suppression Supabase (HTTP ${res.status})`);
    }
    return true;
  }

  async function pushStateBatch(state) {
    const session = await refreshSessionIfNeeded();
    if (!session?.user?.id) throw new Error("Session cloud requise.");
    const rows = stateToRecordRows(state, session.user.id);
    if (!rows.length) return true;
    const CHUNK = 200;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const res = await supabaseFetch(
        "/rest/v1/app_records?on_conflict=user_id,store,record_key",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(slice),
        },
        session
      );
      if (!res.ok) {
        throw new Error(`Erreur sync lot Supabase (HTTP ${res.status})`);
      }
    }
    return true;
  }

  /* ---------- Fichiers de cours (index Supabase + URLs signées R2) ---------- */

  async function listLibraryFiles(semesterId) {
    const filter = semesterId
      ? `&semester_id=eq.${encodeURIComponent(semesterId)}`
      : "";
    const res = await supabaseFetch(
      `/rest/v1/library_files?select=id,semester_id,subject_slug,course_id,rel_path,r2_key,mime_type,size_bytes,category,updated_at${filter}&order=rel_path.asc`
    );
    if (!res.ok) {
      throw new Error(`Erreur liste fichiers (HTTP ${res.status})`);
    }
    return res.json();
  }

  async function listCourseFiles(subjectSlug, courseId) {
    const params = [
      "select=id,semester_id,subject_slug,course_id,rel_path,r2_key,mime_type,size_bytes,category,updated_at",
      `subject_slug=eq.${encodeURIComponent(String(subjectSlug || ""))}`,
      `course_id=eq.${encodeURIComponent(String(courseId || ""))}`,
      "order=updated_at.desc",
    ].join("&");
    const res = await supabaseFetch(`/rest/v1/library_files?${params}`, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Erreur lecture fichiers du cours (HTTP ${res.status})`);
    }
    return res.json();
  }

  async function registerLibraryFile({
    semesterId,
    subjectSlug = null,
    courseId = null,
    relPath,
    r2Key,
    mimeType = "application/octet-stream",
    sizeBytes,
    category = "library",
  }) {
    const session = await refreshSessionIfNeeded();
    if (!session?.user?.id) throw new Error("Session cloud requise.");
    const res = await supabaseFetch(
      "/rest/v1/library_files?on_conflict=user_id,semester_id,rel_path",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=representation",
        },
        body: JSON.stringify([{
          user_id: session.user.id,
          semester_id: semesterId,
          subject_slug: subjectSlug,
          course_id: courseId,
          rel_path: relPath,
          r2_key: r2Key,
          mime_type: mimeType,
          size_bytes: Number(sizeBytes) || 0,
          category,
        }]),
      },
      session
    );
    if (!res.ok) {
      throw new Error(`Erreur indexation fichier (HTTP ${res.status})`);
    }
    const rows = await res.json();
    return Array.isArray(rows) ? rows[0] : rows;
  }

  async function updateLibraryFileMetadata({ r2Key, mimeType, sizeBytes }) {
    const session = await refreshSessionIfNeeded();
    if (!session?.user?.id || !r2Key) return null;
    const patch = { size_bytes: Number(sizeBytes) || 0 };
    if (mimeType) patch.mime_type = mimeType;
    const res = await supabaseFetch(
      `/rest/v1/library_files?r2_key=eq.${encodeURIComponent(String(r2Key))}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(patch),
      },
      session
    );
    if (!res.ok) {
      throw new Error(`Erreur mise à jour métadonnées fichier (HTTP ${res.status})`);
    }
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }

  async function getLibraryFileMetadata(r2Key) {
    if (!r2Key) return null;
    try {
      const res = await supabaseFetch(
        `/rest/v1/library_files?select=updated_at,size_bytes,mime_type&r2_key=eq.${encodeURIComponent(String(r2Key))}&limit=1`,
        { cache: "no-store" }
      );
      if (!res.ok) return null;
      const rows = await res.json();
      return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    } catch (_) {
      return null;
    }
  }

  async function deleteLibraryFileRow(fileId) {
    const res = await supabaseFetch(
      `/rest/v1/library_files?id=eq.${encodeURIComponent(String(fileId))}`,
      {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      }
    );
    if (!res.ok) {
      throw new Error(`Erreur suppression index fichier (HTTP ${res.status})`);
    }
    return true;
  }

  async function listIndexedRagPaths(semesterId) {
    const filter = semesterId
      ? `&semester_id=eq.${encodeURIComponent(semesterId)}`
      : "";
    const res = await supabaseFetch(
      `/rest/v1/rag_chunks?select=rel_path&chunk_index=eq.0${filter}`
    );
    if (!res.ok) return new Set();
    const rows = await res.json();
    return new Set((Array.isArray(rows) ? rows : []).map((r) => String(r.rel_path || "")).filter(Boolean));
  }

  async function deleteRagChunksForFile({ semesterId, relPath }) {
    if (!relPath) return false;
    const qs = [
      semesterId ? `semester_id=eq.${encodeURIComponent(semesterId)}` : "",
      `rel_path=eq.${encodeURIComponent(relPath)}`,
    ].filter(Boolean).join("&");
    const res = await supabaseFetch(
      `/rest/v1/rag_chunks?${qs}`,
      {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      }
    );
    return res.ok;
  }

  async function purgeRagChunksForSemester(semesterId) {
    if (!semesterId) return 0;
    const res = await supabaseFetch("/rest/v1/rpc/purge_rag_chunks_for_semester", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ p_semester_id: String(semesterId) }),
    });
    if (!res.ok) {
      throw new Error(`Purge RAG cloud impossible (HTTP ${res.status})`);
    }
    const deleted = await res.json();
    return Number(deleted) || 0;
  }

  async function upsertRagChunks({
    semesterId,
    subjectSlug = "",
    subjectName = "",
    docKind = "cours",
    title = "",
    relPath,
    chunks = [],
  }) {
    const session = await refreshSessionIfNeeded();
    if (!session?.user?.id || !relPath) return 0;
    const safeChunks = Array.isArray(chunks) ? chunks.filter((c) => c && String(c.content || "").trim()) : [];
    // Remplace les anciens extraits de ce fichier pour éviter les chunks orphelins.
    await deleteRagChunksForFile({ semesterId, relPath });
    if (!safeChunks.length) return 0;

    const effSem = semesterId || "s7-2026-2027";
    const batchSize = 50;
    const pendingEmbeddings = [];
    for (let i = 0; i < safeChunks.length; i += batchSize) {
      const slice = safeChunks.slice(i, i + batchSize);
      const anyEmb = slice.some((c) => Array.isArray(c.embedding) && c.embedding.length === 768 && c.embeddingModel);
      const batch = slice.map((c, j) => ({
        user_id: session.user.id,
        semester_id: effSem,
        rel_path: relPath,
        subject_slug: subjectSlug || "",
        subject_name: subjectName || "",
        doc_kind: docKind || "cours",
        title: title || relPath.split("/").pop() || "",
        chunk_index: Number.isFinite(c.chunkIndex) ? c.chunkIndex : i + j,
        page: c.page != null ? Number(c.page) : null,
        heading: c.heading || "",
        content: String(c.content || ""),
        content_hash: String(c.contentHash || ""),
      }));
      const res = await supabaseFetch(
        `/rest/v1/rag_chunks?on_conflict=user_id,semester_id,rel_path,chunk_index${anyEmb ? "&select=id,chunk_index,content_hash" : ""}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Prefer: anyEmb ? "resolution=merge-duplicates,return=representation" : "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(batch),
        },
        session
      );
      if (!res.ok) {
        throw new Error(`Erreur indexation RAG cloud (HTTP ${res.status})`);
      }
      if (anyEmb) {
        const insertedRows = await res.json().catch(() => []);
        const idByIndex = new Map(
          (Array.isArray(insertedRows) ? insertedRows : []).map((r) => [Number(r.chunk_index), r])
        );
        for (let j = 0; j < slice.length; j++) {
          const c = slice[j];
          if (!Array.isArray(c.embedding) || c.embedding.length !== 768 || !c.embeddingModel) continue;
          const idx = Number.isFinite(c.chunkIndex) ? c.chunkIndex : i + j;
          const match = idByIndex.get(idx);
          if (match?.id) {
            pendingEmbeddings.push({
              chunk_id: match.id,
              user_id: session.user.id,
              semester_id: effSem,
              content_hash: String(match.content_hash || c.contentHash || ""),
              model: String(c.embeddingModel),
              dim: 768,
              embedding: c.embedding,
            });
          }
        }
      }
    }
    if (pendingEmbeddings.length) {
      await upsertRagEmbeddings(pendingEmbeddings, session);
    }
    return safeChunks.length;
  }

  async function upsertRagEmbeddings(rows, explicitSession = null) {
    const list = Array.isArray(rows) ? rows.filter((r) => r?.chunk_id && Array.isArray(r.embedding) && r.embedding.length === 768 && r.model) : [];
    if (!list.length) return 0;
    const session = explicitSession || await refreshSessionIfNeeded();
    if (!session?.user?.id) throw new Error("Session cloud requise.");
    const batchSize = 50;
    for (let i = 0; i < list.length; i += batchSize) {
      const batch = list.slice(i, i + batchSize).map((r) => ({
        chunk_id: r.chunk_id,
        user_id: r.user_id || session.user.id,
        semester_id: r.semester_id || "s7-2026-2027",
        content_hash: String(r.content_hash || ""),
        model: String(r.model),
        dim: Number(r.dim) || 768,
        embedding: r.embedding,
      }));
      const res = await supabaseFetch(
        "/rest/v1/rag_embeddings?on_conflict=chunk_id,model",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(batch),
        },
        session
      );
      if (res.status === 404) {
        // Compatibilité ascendante si la migration 0010 (rag_embeddings) n'est pas encore appliquée
        for (const row of batch) {
          await supabaseFetch(
            `/rest/v1/rag_chunks?id=eq.${encodeURIComponent(String(row.chunk_id))}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
              body: JSON.stringify({ embedding: row.embedding, embedding_model: row.model }),
            },
            session
          );
        }
        continue;
      }
      if (!res.ok) {
        throw new Error(`Erreur écriture rag_embeddings (HTTP ${res.status})`);
      }
    }
    return list.length;
  }

  function parseContentRangeTotal(res) {
    const cr = res?.headers?.get?.("content-range") || "";
    const m = String(cr).match(/\/(\d+)$/);
    return m ? Number(m[1]) : null;
  }

  async function getRagEmbeddingModelStats(semesterId, model = "gemini-embedding-001") {
    const semFilter = semesterId
      ? `&semester_id=eq.${encodeURIComponent(semesterId)}`
      : "";
    const encModel = encodeURIComponent(model);
    // Privilégie la table séparée public.rag_embeddings (migration 0010)
    const [totalChunksRes, targetEmbRes, otherEmbRes] = await Promise.all([
      supabaseFetch(
        `/rest/v1/rag_chunks?select=id${semFilter}&limit=1`,
        { headers: { Prefer: "count=exact" }, cache: "no-store" }
      ),
      supabaseFetch(
        `/rest/v1/rag_embeddings?select=id&model=eq.${encModel}${semFilter}&limit=1`,
        { headers: { Prefer: "count=exact" }, cache: "no-store" }
      ),
      supabaseFetch(
        `/rest/v1/rag_embeddings?select=id&model=neq.${encModel}${semFilter}&limit=1`,
        { headers: { Prefer: "count=exact" }, cache: "no-store" }
      ),
    ]);
    if (targetEmbRes.status !== 404 && otherEmbRes.status !== 404) {
      const targetRows = targetEmbRes.ok ? await targetEmbRes.json().catch(() => []) : [];
      const otherRows = otherEmbRes.ok ? await otherEmbRes.json().catch(() => []) : [];
      const totalRows = totalChunksRes.ok ? await totalChunksRes.json().catch(() => []) : [];
      const totalChunks = parseContentRangeTotal(totalChunksRes) ?? (Array.isArray(totalRows) ? totalRows.length : 0);
      const geminiCount = parseContentRangeTotal(targetEmbRes) ?? (Array.isArray(targetRows) ? targetRows.length : 0);
      const otherCount = parseContentRangeTotal(otherEmbRes) ?? (Array.isArray(otherRows) ? otherRows.length : 0);
      return {
        model,
        separateEmbeddings: true,
        totalChunks,
        geminiCount,
        otherCount,
        pendingCount: Math.max(0, totalChunks - geminiCount),
        hasTargetModel: geminiCount > 0 || (Array.isArray(targetRows) && targetRows.length > 0),
        hasOtherModel: otherCount > 0 || (Array.isArray(otherRows) && otherRows.length > 0),
      };
    }

    // Repli si la migration 0010 n'est pas encore appliquée
    const [targetRes, otherRes, missingRes] = await Promise.all([
      supabaseFetch(
        `/rest/v1/rag_chunks?select=id&embedding=not.is.null&embedding_model=eq.${encModel}${semFilter}&limit=1`,
        { headers: { Prefer: "count=exact" }, cache: "no-store" }
      ),
      supabaseFetch(
        `/rest/v1/rag_chunks?select=id&embedding=not.is.null&or=(embedding_model.is.null,embedding_model.neq.${encModel})${semFilter}&limit=1`,
        { headers: { Prefer: "count=exact" }, cache: "no-store" }
      ),
      supabaseFetch(
        `/rest/v1/rag_chunks?select=id&or=(embedding.is.null,embedding_model.is.null,embedding_model.neq.${encModel})${semFilter}&limit=1`,
        { headers: { Prefer: "count=exact" }, cache: "no-store" }
      ),
    ]);
    const targetRows = targetRes.ok ? await targetRes.json().catch(() => []) : [];
    const otherRows = otherRes.ok ? await otherRes.json().catch(() => []) : [];
    const missingRows = missingRes.ok ? await missingRes.json().catch(() => []) : [];
    const geminiCount = parseContentRangeTotal(targetRes) ?? (Array.isArray(targetRows) ? targetRows.length : 0);
    const otherCount = parseContentRangeTotal(otherRes) ?? (Array.isArray(otherRows) ? otherRows.length : 0);
    const pendingCount = parseContentRangeTotal(missingRes) ?? (Array.isArray(missingRows) ? missingRows.length : 0);
    return {
      model,
      separateEmbeddings: false,
      geminiCount,
      otherCount,
      pendingCount,
      hasTargetModel: geminiCount > 0 || (Array.isArray(targetRows) && targetRows.length > 0),
      hasOtherModel: otherCount > 0 || (Array.isArray(otherRows) && otherRows.length > 0),
    };
  }

  async function listRagChunksMissingEmbedding({
    semesterId,
    model = "gemini-embedding-001",
    afterId = 0,
    limit = 50,
  } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
    const rpcRes = await supabaseFetch("/rest/v1/rpc/list_rag_chunks_missing_embedding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_semester_id: semesterId || null,
        p_model: String(model || "gemini-embedding-001"),
        p_after_id: Number(afterId) || 0,
        p_limit: safeLimit,
      }),
      cache: "no-store",
    });
    if (rpcRes.ok) {
      const rows = await rpcRes.json();
      return Array.isArray(rows) ? rows : [];
    }
    // Repli si la migration 0010 n'est pas encore appliquée
    const encModel = encodeURIComponent(model);
    const qs = [
      "select=id,content_hash,title,subject_name,heading,content",
      semesterId ? `semester_id=eq.${encodeURIComponent(semesterId)}` : "",
      `or=(embedding.is.null,embedding_model.is.null,embedding_model.neq.${encModel})`,
      afterId > 0 ? `id=gt.${Number(afterId)}` : "",
      "order=id.asc",
      `limit=${safeLimit}`,
    ].filter(Boolean).join("&");
    const res = await supabaseFetch(`/rest/v1/rag_chunks?${qs}`, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Lecture des extraits à vectoriser impossible (HTTP ${res.status})`);
    }
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }

  async function updateRagChunkEmbedding({
    id,
    contentHash = "",
    semesterId = "s7-2026-2027",
    embedding,
    embeddingModel = "gemini-embedding-001",
  }) {
    if (!id || !Array.isArray(embedding) || embedding.length !== 768) return false;
    await upsertRagEmbeddings([{
      chunk_id: id,
      semester_id: semesterId || "s7-2026-2027",
      content_hash: String(contentHash || ""),
      model: String(embeddingModel),
      dim: 768,
      embedding,
    }]);
    return true;
  }

  async function getMyStorageUsage() {
    const res = await supabaseFetch("/rest/v1/rpc/get_my_storage_usage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) {
      throw new Error(`Erreur lecture quota (HTTP ${res.status})`);
    }
    return res.json();
  }

  async function getSignedR2Url(r2Key, operation = "get", extraBody = {}) {
    const session = await refreshSessionIfNeeded();
    if (!session?.access_token) throw new Error("Session cloud requise.");
    const res = await fetch("/api/r2-presign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(Object.assign({ key: r2Key, operation }, extraBody || {})),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.url) {
      throw new Error(data?.error || `Impossible de signer l'URL R2 (HTTP ${res.status})`);
    }
    return data.url;
  }

  /* ---------- Écran de connexion privé (affiché uniquement en mode cloud) ---------- */

  function ensureAuthenticated() {
    if (_authWaitPromise) return _authWaitPromise;
    _authWaitPromise = (async () => {
      const cfg = await detectConfig();
      if (!cfg.enabled) return null;
      const existing = await refreshSessionIfNeeded();
      if (existing) return existing;
      if (typeof document === "undefined" || !document.body) return null;
      return showLoginOverlay();
    })();
    return _authWaitPromise;
  }

  function showLoginOverlay({ mode: initialMode = "login", dismissible = false } = {}) {
    return new Promise((resolve) => {
      const existing = document.getElementById("em-cloud-login-overlay");
      if (existing) existing.remove();

      const overlay = document.createElement("div");
      overlay.id = "em-cloud-login-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.style.cssText = [
        "position:fixed",
        "inset:0",
        "z-index:99999",
        "display:flex",
        "align-items:center",
        "justify-content:center",
        "background:rgba(15,23,42,0.88)",
        "backdrop-filter:blur(8px)",
        "padding:20px",
      ].join(";");

      overlay.innerHTML = `
        <form id="em-cloud-login-form" style="position:relative;width:100%;max-width:400px;background:#111827;color:#f9fafb;border:1px solid #374151;border-radius:16px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.45);font-family:inherit;">
          ${dismissible ? '<button type="button" id="em-cloud-login-close" aria-label="Fermer" style="position:absolute;top:14px;right:14px;width:30px;height:30px;border-radius:8px;border:1px solid #374151;background:#1f2937;color:#d1d5db;cursor:pointer;font-size:14px;line-height:1;">✕</button>' : ""}
          <h2 style="margin:0 0 6px;font-size:20px;">EducMaths Cloud</h2>
          <p id="em-cloud-auth-subtitle" style="margin:0 0 14px;font-size:13px;color:#9ca3af;">Connecte-toi ou crée un compte pour accéder à ton espace (500 Mo inclus).</p>
          <div style="display:flex;gap:6px;margin-bottom:16px;background:#1f2937;padding:4px;border-radius:10px;">
            <button type="button" id="em-cloud-tab-login" style="flex:1;padding:7px 10px;border:0;border-radius:7px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;font-size:13px;">Se connecter</button>
            <button type="button" id="em-cloud-tab-signup" style="flex:1;padding:7px 10px;border:0;border-radius:7px;background:transparent;color:#d1d5db;font-weight:600;cursor:pointer;font-size:13px;">Créer un compte</button>
          </div>
          <label style="display:block;font-size:12px;color:#d1d5db;margin-bottom:4px;" for="em-cloud-email">Email</label>
          <input id="em-cloud-email" type="email" required autocomplete="email" style="width:100%;box-sizing:border-box;padding:10px 12px;margin-bottom:12px;border-radius:8px;border:1px solid #374151;background:#1f2937;color:#f9fafb;" />
          <label style="display:block;font-size:12px;color:#d1d5db;margin-bottom:4px;" for="em-cloud-password">Mot de passe</label>
          <div style="position:relative;margin-bottom:12px;">
            <input id="em-cloud-password" type="password" required minlength="6" autocomplete="current-password" style="width:100%;box-sizing:border-box;padding:10px 42px 10px 12px;border-radius:8px;border:1px solid #374151;background:#1f2937;color:#f9fafb;" />
            <button type="button" id="em-cloud-toggle-password" aria-label="Afficher le mot de passe" title="Afficher le mot de passe" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);border:0;background:transparent;color:#9ca3af;cursor:pointer;font-size:16px;padding:4px;line-height:1;">👁</button>
          </div>
          <div id="em-cloud-login-error" style="display:none;margin-bottom:12px;font-size:12px;color:#fca5a5;"></div>
          <div id="em-cloud-login-info" style="display:none;margin-bottom:12px;font-size:12px;color:#86efac;"></div>
          <button id="em-cloud-login-btn" type="submit" style="width:100%;padding:10px 14px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;">Se connecter</button>
        </form>
      `;

      document.body.appendChild(overlay);
      const form = overlay.querySelector("#em-cloud-login-form");
      const tabLogin = overlay.querySelector("#em-cloud-tab-login");
      const tabSignup = overlay.querySelector("#em-cloud-tab-signup");
      const emailInput = overlay.querySelector("#em-cloud-email");
      const passInput = overlay.querySelector("#em-cloud-password");
      const togglePassBtn = overlay.querySelector("#em-cloud-toggle-password");
      const errBox = overlay.querySelector("#em-cloud-login-error");
      const infoBox = overlay.querySelector("#em-cloud-login-info");
      const btn = overlay.querySelector("#em-cloud-login-btn");

      if (togglePassBtn && passInput) {
        togglePassBtn.addEventListener("click", () => {
          const showing = passInput.type === "text";
          passInput.type = showing ? "password" : "text";
          togglePassBtn.textContent = showing ? "👁" : "🙈";
          const label = showing ? "Afficher le mot de passe" : "Masquer le mot de passe";
          togglePassBtn.setAttribute("aria-label", label);
          togglePassBtn.setAttribute("title", label);
          passInput.focus();
        });
      }

      let mode = initialMode === "signup" ? "signup" : "login";
      const setMode = (next) => {
        mode = next;
        errBox.style.display = "none";
        infoBox.style.display = "none";
        const isLogin = mode === "login";
        tabLogin.style.background = isLogin ? "#2563eb" : "transparent";
        tabLogin.style.color = isLogin ? "#fff" : "#d1d5db";
        tabSignup.style.background = isLogin ? "transparent" : "#2563eb";
        tabSignup.style.color = isLogin ? "#d1d5db" : "#fff";
        passInput.setAttribute("autocomplete", isLogin ? "current-password" : "new-password");
        btn.textContent = isLogin ? "Se connecter" : "Créer mon compte";
      };
      const onKeyDown = (e) => {
        if (dismissible && e.key === "Escape") {
          cleanup();
          resolve(null);
        }
      };
      const cleanup = () => {
        document.removeEventListener("keydown", onKeyDown);
        overlay.remove();
      };
      if (dismissible) {
        const closeBtn = overlay.querySelector("#em-cloud-login-close");
        closeBtn?.addEventListener("click", () => {
          cleanup();
          resolve(null);
        });
        overlay.addEventListener("click", (e) => {
          if (e.target === overlay) {
            cleanup();
            resolve(null);
          }
        });
        document.addEventListener("keydown", onKeyDown);
      }
      tabLogin.addEventListener("click", () => setMode("login"));
      tabSignup.addEventListener("click", () => setMode("signup"));
      setMode(mode);

      emailInput.focus();

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        errBox.style.display = "none";
        infoBox.style.display = "none";
        btn.disabled = true;
        btn.textContent = mode === "login" ? "Connexion…" : "Création…";
        try {
          if (mode === "login") {
            const session = await signInWithPassword(emailInput.value, passInput.value);
            cleanup();
            resolve(session);
          } else {
            const result = await signUpWithPassword(emailInput.value, passInput.value);
            if (result.session) {
              cleanup();
              resolve(result.session);
            } else {
              infoBox.textContent = "Compte créé ✅ Vérifie ta boîte email pour confirmer ton adresse, puis connecte-toi.";
              infoBox.style.display = "block";
              setMode("login");
              btn.disabled = false;
            }
          }
        } catch (err) {
          errBox.textContent = err?.message || "Opération impossible.";
          errBox.style.display = "block";
          btn.disabled = false;
          btn.textContent = mode === "login" ? "Se connecter" : "Créer mon compte";
        }
      });
    });
  }

  function openAuthModal({ mode = "login", dismissible = true } = {}) {
    if (typeof document === "undefined" || !document.body) return Promise.resolve(null);
    return showLoginOverlay({ mode, dismissible });
  }

  root.EM_CLOUD = {
    STORE_KEY_PATHS,
    detectConfig,
    isEnabled,
    getSession,
    getUser,
    ensureAuthenticated,
    openAuthModal,
    signInWithPassword,
    signUpWithPassword,
    signOut,
    pullState,
    pushRecord,
    deleteRecord,
    pushStateBatch,
    listLibraryFiles,
    listCourseFiles,
    registerLibraryFile,
    updateLibraryFileMetadata,
    getLibraryFileMetadata,
    deleteLibraryFileRow,
    listIndexedRagPaths,
    upsertRagChunks,
    upsertRagEmbeddings,
    getRagEmbeddingModelStats,
    listRagChunksMissingEmbedding,
    updateRagChunkEmbedding,
    deleteRagChunksForFile,
    purgeRagChunksForSemester,
    getMyStorageUsage,
    getSignedR2Url,
    recordsRowsToState,
    stateToRecordRows,
    extractRecordKey,
  };
})(typeof window !== "undefined" ? window : globalThis);
