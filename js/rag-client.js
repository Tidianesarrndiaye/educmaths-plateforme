/* ============================================================
   EducMaths — client RAG local (SQLite FTS5 BM25 + embeddings Gemini)
   Communique avec /api/rag/* sur outils/serveur.py.
   ============================================================ */

(function () {
  const GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
  const GEMINI_EMBEDDING_DIM = 768;
  const GEMINI_EMBED_BATCH_SIZE = 25;
  const GEMINI_EMBED_RPM_LIMIT = 75; // Marge anti-TPM (~30k tokens/min) pour éviter les 429 inutiles
  const GEMINI_EMBED_RPD_LIMIT = 1000;
  const GEMINI_EMBED_QUOTA_STORAGE_KEY = "em_gemini_embed_quota_v1";
  const GEMINI_EMBED_QUOTA_SETTING_KEY = "gemini_embed_quota_v1";
  const GEMINI_EMBED_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_EMBEDDING_MODEL}:embedContent`;
  const GEMINI_BATCH_EMBED_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_EMBEDDING_MODEL}:batchEmbedContents`;
  const CLOUD_STATS_CACHE_TTL_MS = 60 * 1000;
  const QUERY_EMBED_CACHE_TTL_MS = 10 * 60 * 1000;
  const QUERY_EMBED_CACHE_MAX = 60;
  const _cloudStatsCache = new Map();
  const _queryEmbedCache = new Map();
  let _quotaState = null;

  function todayQuotaKey(nowMs = Date.now()) {
    // Google AI Studio réinitialise les quotas journaliers (RPD) à minuit heure du Pacifique.
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Los_Angeles",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(nowMs));
    } catch (_) {
      return new Date(nowMs).toISOString().slice(0, 10);
    }
  }

  function isSameQuotaDay(record, todayKey) {
    if (!record || typeof record !== "object") return false;
    if (record.date !== todayKey) return false;
    if (record.updatedAt) {
      const ts = Date.parse(String(record.updatedAt));
      if (Number.isFinite(ts) && todayQuotaKey(ts) !== todayKey) return false;
    }
    return true;
  }

  function loadQuotaState(nowMs = Date.now()) {
    const today = todayQuotaKey(nowMs);
    if (!_quotaState) {
      try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(GEMINI_EMBED_QUOTA_STORAGE_KEY) : null;
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") _quotaState = parsed;
        }
      } catch (_) { /* ignore */ }
    }
    if (!_quotaState || !isSameQuotaDay(_quotaState, today)) {
      _quotaState = {
        date: today,
        used: 0,
        rpmWindow: [],
        exhausted: false,
        exhaustedReason: "",
        updatedAt: "",
      };
    }
    if (!Array.isArray(_quotaState.rpmWindow)) _quotaState.rpmWindow = [];
    const cutoff = nowMs - 60000;
    _quotaState.rpmWindow = _quotaState.rpmWindow.filter((e) => e && Number(e.ts) > cutoff && Number(e.count) > 0);
    _quotaState.used = Math.max(0, Number(_quotaState.used) || 0);
    _quotaState.exhausted = Boolean(_quotaState.exhausted);
    _quotaState.exhaustedReason = String(_quotaState.exhaustedReason || "");
    _quotaState.updatedAt = String(_quotaState.updatedAt || "");
    return _quotaState;
  }

  function persistQuotaState(state) {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(GEMINI_EMBED_QUOTA_STORAGE_KEY, JSON.stringify({
          date: state.date,
          used: state.used,
          rpmWindow: state.rpmWindow,
          exhausted: Boolean(state.exhausted),
          exhaustedReason: state.exhaustedReason || "",
          updatedAt: state.updatedAt || new Date().toISOString(),
        }));
      }
    } catch (_) { /* ignore */ }
  }

  async function syncQuotaFromSettings() {
    if (typeof window === "undefined" || !window.EM_DB?.getSetting) return getGeminiEmbedQuotaStatus();
    try {
      const saved = await window.EM_DB.getSetting(GEMINI_EMBED_QUOTA_SETTING_KEY, null);
      const today = todayQuotaKey();
      const state = loadQuotaState();
      if (saved && isSameQuotaDay(saved, today)) {
        const savedTs = Date.parse(String(saved.updatedAt || "")) || 0;
        const localTs = Date.parse(String(state.updatedAt || "")) || 0;
        // Si la valeur Supabase est plus récente (ex. réalignement DB / autre appareil), elle fait foi
        if (savedTs > localTs) {
          state.used = Math.max(0, Number(saved.used) || 0);
          state.exhausted = Boolean(saved.exhausted);
          state.exhaustedReason = String(saved.exhaustedReason || "");
          state.updatedAt = String(saved.updatedAt);
          persistQuotaState(state);
        } else {
          let changed = false;
          if ((Number(saved.used) || 0) > state.used) {
            state.used = Number(saved.used) || 0;
            changed = true;
          }
          if (saved.exhausted && !state.exhausted) {
            state.exhausted = true;
            state.exhaustedReason = String(saved.exhaustedReason || "daily");
            changed = true;
          }
          if (changed) {
            state.updatedAt = new Date().toISOString();
            persistQuotaState(state);
          }
        }
      }
    } catch (_) { /* ignore */ }
    return getGeminiEmbedQuotaStatus();
  }

  function saveQuotaToSettingsAsync(state) {
    state.updatedAt = new Date().toISOString();
    persistQuotaState(state);
    if (typeof window === "undefined" || !window.EM_DB?.setSetting) return;
    window.EM_DB.setSetting(GEMINI_EMBED_QUOTA_SETTING_KEY, {
      date: state.date,
      used: state.used,
      exhausted: Boolean(state.exhausted),
      exhaustedReason: state.exhaustedReason || "",
      updatedAt: state.updatedAt,
    }).catch(() => {});
  }

  function clearGeminiDailyQuotaLock({ used = null, nowMs = Date.now() } = {}) {
    const state = loadQuotaState(nowMs);
    state.exhausted = false;
    state.exhaustedReason = "";
    if (used !== null && used !== undefined && Number.isFinite(Number(used))) {
      state.used = Math.max(0, Number(used));
    }
    state.updatedAt = new Date(nowMs).toISOString();
    persistQuotaState(state);
    saveQuotaToSettingsAsync(state);
    return getGeminiEmbedQuotaStatus(nowMs);
  }

  function markGeminiDailyQuotaExhausted(reason = "daily", nowMs = Date.now()) {
    const state = loadQuotaState(nowMs);
    state.exhausted = true;
    state.exhaustedReason = String(reason || "daily");
    persistQuotaState(state);
    saveQuotaToSettingsAsync(state);
    return getGeminiEmbedQuotaStatus(nowMs);
  }

  function getGeminiEmbedQuotaStatus(nowMs = Date.now()) {
    const state = loadQuotaState(nowMs);
    const minuteUsed = state.rpmWindow.reduce((sum, e) => sum + (Number(e.count) || 0), 0);
    const dailyRemaining = state.exhausted ? 0 : Math.max(0, GEMINI_EMBED_RPD_LIMIT - state.used);
    return {
      date: state.date,
      used: state.used,
      dailyLimit: GEMINI_EMBED_RPD_LIMIT,
      dailyRemaining,
      exhausted: Boolean(state.exhausted || state.used >= GEMINI_EMBED_RPD_LIMIT),
      exhaustedReason: state.exhaustedReason || (state.used >= GEMINI_EMBED_RPD_LIMIT ? "daily" : ""),
      minuteUsed,
      minuteLimit: GEMINI_EMBED_RPM_LIMIT,
      minuteRemaining: Math.max(0, GEMINI_EMBED_RPM_LIMIT - minuteUsed),
    };
  }

  function computeMinuteWaitMs(count, nowMs = Date.now()) {
    const state = loadQuotaState(nowMs);
    const minuteUsed = state.rpmWindow.reduce((sum, e) => sum + (Number(e.count) || 0), 0);
    if (minuteUsed + count <= GEMINI_EMBED_RPM_LIMIT) return 0;
    const sorted = [...state.rpmWindow].sort((a, b) => a.ts - b.ts);
    let freed = 0;
    const needed = (minuteUsed + count) - GEMINI_EMBED_RPM_LIMIT;
    for (const entry of sorted) {
      freed += Number(entry.count) || 0;
      if (freed >= needed) {
        return Math.max(500, (Number(entry.ts) + 60000 - nowMs) + 300);
      }
    }
    return 15500;
  }

  function defaultSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function reserveGeminiEmbedQuota(count, {
    waitForMinute = true,
    onWait = null,
    sleepFn = defaultSleep,
    nowFn = () => Date.now(),
  } = {}) {
    const needed = Math.max(1, Number(count) || 1);
    while (true) {
      const nowMs = nowFn();
      const status = getGeminiEmbedQuotaStatus(nowMs);
      if (status.dailyRemaining < needed) {
        const err = new Error(
          `Limite quotidienne Gemini atteinte (${status.used}/${status.dailyLimit} embeddings aujourd’hui). Reprends demain ou via le backend.`
        );
        err.status = 429;
        err.code = "GEMINI_DAILY_QUOTA";
        err.quota = status;
        throw err;
      }
      const waitMs = computeMinuteWaitMs(needed, nowMs);
      if (waitMs > 0) {
        if (!waitForMinute) {
          const err = new Error(`Limite par minute Gemini atteinte (${status.minuteUsed}/${status.minuteLimit} embeddings/min).`);
          err.status = 429;
          err.code = "GEMINI_MINUTE_QUOTA";
          err.quota = status;
          throw err;
        }
        if (typeof onWait === "function") {
          onWait({ waitMs, minuteUsed: status.minuteUsed, minuteLimit: status.minuteLimit, dailyUsed: status.used, dailyLimit: status.dailyLimit });
        }
        await sleepFn(waitMs);
        continue;
      }
      const state = loadQuotaState(nowMs);
      state.used += needed;
      state.rpmWindow.push({ ts: nowMs, count: needed });
      persistQuotaState(state);
      saveQuotaToSettingsAsync(state);
      return getGeminiEmbedQuotaStatus(nowMs);
    }
  }

  function refundGeminiEmbedQuota(count, reservedAtMs = null, nowMs = Date.now()) {
    const refund = Math.max(0, Number(count) || 0);
    if (!refund) return getGeminiEmbedQuotaStatus(nowMs);
    const state = loadQuotaState(nowMs);
    state.used = Math.max(0, state.used - refund);
    if (reservedAtMs !== null) {
      let rem = refund;
      for (let i = state.rpmWindow.length - 1; i >= 0 && rem > 0; i--) {
        const entry = state.rpmWindow[i];
        if (!entry || (entry.ts !== reservedAtMs && i < state.rpmWindow.length - 1)) continue;
        const take = Math.min(rem, Number(entry.count) || 0);
        entry.count -= take;
        rem -= take;
        if (entry.count <= 0) state.rpmWindow.splice(i, 1);
      }
    }
    persistQuotaState(state);
    saveQuotaToSettingsAsync(state);
    return getGeminiEmbedQuotaStatus(nowMs);
  }

  function classifyGeminiEmbedError(status, errText = "") {
    const s = Number(status) || 0;
    const txt = String(errText || "");
    if (s === 503 || s === 500 || s === 502 || s === 504) return "GEMINI_TRANSIENT_ERROR";
    if (s === 429) {
      // Seuls les marqueurs explicitement journaliers doivent bloquer toute la journée.
      // "exceeded your current quota" arrive aussi pour les pics RPM/TPM sur le palier gratuit.
      if (/per\s*day|generate\w*perday|daily|\brpd\b/i.test(txt)) {
        return "GEMINI_DAILY_QUOTA";
      }
      return "GEMINI_RATE_LIMIT";
    }
    return "GEMINI_HTTP_ERROR";
  }

  function resetGeminiEmbedQuotaForTests() {
    _quotaState = null;
    _queryEmbedCache.clear();
    try {
      if (typeof localStorage !== "undefined") localStorage.removeItem(GEMINI_EMBED_QUOTA_STORAGE_KEY);
    } catch (_) { /* ignore */ }
  }

  function invalidateCloudEmbeddingStats(semesterId = null) {
    if (semesterId) _cloudStatsCache.delete(String(semesterId));
    else _cloudStatsCache.clear();
  }

  function normalizeAndRoundVector(values) {
    if (!Array.isArray(values) || values.length !== GEMINI_EMBEDDING_DIM) return null;
    let sumSq = 0;
    for (let i = 0; i < values.length; i++) {
      const n = Number(values[i]) || 0;
      sumSq += n * n;
    }
    const norm = Math.sqrt(sumSq) || 1;
    const out = new Array(values.length);
    for (let i = 0; i < values.length; i++) {
      out[i] = Math.round(((Number(values[i]) || 0) / norm) * 1e6) / 1e6;
    }
    return out;
  }

  async function embedGeminiQuery(text, apiKey, opts = {}) {
    const key = String(apiKey || "").trim();
    const cleanText = String(text || "").trim();
    if (!key || !cleanText) return null;
    const cacheKey = cleanText.toLowerCase().slice(0, 500);
    const cached = _queryEmbedCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < QUERY_EMBED_CACHE_TTL_MS) {
      return cached.vec;
    }
    const reservedAt = Date.now();
    await reserveGeminiEmbedQuota(1, { waitForMinute: false, ...opts });
    let res;
    try {
      res = await fetch(`${GEMINI_EMBED_URL}?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: `models/${GEMINI_EMBEDDING_MODEL}`,
          content: { parts: [{ text: cleanText.slice(0, 4000) }] },
          taskType: "RETRIEVAL_QUERY",
          outputDimensionality: GEMINI_EMBEDDING_DIM,
        }),
      });
    } catch (netErr) {
      refundGeminiEmbedQuota(1, reservedAt);
      throw netErr;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      refundGeminiEmbedQuota(1, reservedAt);
      const err = new Error(`Embedding requête Gemini HTTP ${res.status}`);
      err.status = res.status;
      err.code = classifyGeminiEmbedError(res.status, errText);
      if (err.code === "GEMINI_DAILY_QUOTA") markGeminiDailyQuotaExhausted("daily");
      throw err;
    }
    const data = await res.json();
    const vec = normalizeAndRoundVector(data?.embedding?.values);
    if (!vec) throw new Error("Réponse d’embedding Gemini invalide");
    if (_queryEmbedCache.size >= QUERY_EMBED_CACHE_MAX) {
      const oldest = _queryEmbedCache.keys().next().value;
      if (oldest !== undefined) _queryEmbedCache.delete(oldest);
    }
    _queryEmbedCache.set(cacheKey, { vec, ts: Date.now() });
    return vec;
  }

  async function embedGeminiDocuments(texts, apiKey, {
    waitForMinute = true,
    onWait = null,
    sleepFn = defaultSleep,
    nowFn = () => Date.now(),
  } = {}) {
    const key = String(apiKey || "").trim();
    const list = Array.isArray(texts) ? texts : [];
    if (!key || !list.length) return [];
    const results = new Array(list.length);
    for (let start = 0; start < list.length; start += GEMINI_EMBED_BATCH_SIZE) {
      const slice = list.slice(start, start + GEMINI_EMBED_BATCH_SIZE);
      const reservedAt = nowFn();
      await reserveGeminiEmbedQuota(slice.length, { waitForMinute, onWait, sleepFn, nowFn });
      const requests = slice.map((t) => ({
        model: `models/${GEMINI_EMBEDDING_MODEL}`,
        content: { parts: [{ text: String(t || "").slice(0, 4000) }] },
        taskType: "RETRIEVAL_DOCUMENT",
        outputDimensionality: GEMINI_EMBEDDING_DIM,
      }));
      let res;
      try {
        res = await fetch(`${GEMINI_BATCH_EMBED_URL}?key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requests }),
        });
      } catch (netErr) {
        // Erreur réseau avant réponse : rembourser la réservation locale
        refundGeminiEmbedQuota(slice.length, reservedAt, nowFn());
        netErr.code = "GEMINI_TRANSIENT_ERROR";
        throw netErr;
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        // 503 / 500 / 429 refusé par Google : non consommé, rembourser le compteur local
        refundGeminiEmbedQuota(slice.length, reservedAt, nowFn());
        const err = new Error(`Embeddings Gemini HTTP ${res.status}${errText ? ` (${errText.slice(0, 140)})` : ""}`);
        err.status = res.status;
        err.code = classifyGeminiEmbedError(res.status, errText);
        if (err.code === "GEMINI_DAILY_QUOTA") {
          markGeminiDailyQuotaExhausted("daily", nowFn());
        }
        throw err;
      }
      const data = await res.json();
      const embeddings = Array.isArray(data?.embeddings) ? data.embeddings : [];
      if (embeddings.length !== slice.length) {
        throw new Error(`Nombre d’embeddings Gemini inattendu (${embeddings.length}/${slice.length})`);
      }
      for (let i = 0; i < slice.length; i++) {
        const vec = normalizeAndRoundVector(embeddings[i]?.values);
        if (!vec) throw new Error("Vecteur Gemini invalide");
        results[start + i] = vec;
      }
    }
    return results;
  }

  async function getCloudEmbeddingStats(semesterId, { force = false } = {}) {
    const cacheKey = String(semesterId || "__all__");
    if (!force) {
      const cached = _cloudStatsCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cached.stats;
    }
    if (!window.EM_CLOUD?.getRagEmbeddingModelStats) {
      return null;
    }
    try {
      const stats = await window.EM_CLOUD.getRagEmbeddingModelStats(semesterId || null, GEMINI_EMBEDDING_MODEL);
      _cloudStatsCache.set(cacheKey, { stats, expiresAt: Date.now() + CLOUD_STATS_CACHE_TTL_MS });
      return stats;
    } catch (_) {
      return null;
    }
  }

  async function getOptionalGeminiKey() {
    try {
      if (window.EM_GEMINI && typeof window.EM_GEMINI.geminiApiKey === "function") {
        const key = await window.EM_GEMINI.geminiApiKey();
        return String(key || "").trim();
      }
    } catch (_) { /* ignore */ }
    return "";
  }

  function getActiveSemesterParams() {
    const sem = typeof window !== "undefined" && window.EM_WORKSPACE?.getActiveSemesterSync?.();
    if (!sem) return { semesterId: null, libraryDir: null, code: null };
    return {
      semesterId: sem.id || null,
      libraryDir: sem.libraryDir || null,
      code: sem.code || sem.label || null,
    };
  }

  async function getStatus({ semesterId = null, libraryDir = null } = {}) {
    const active = getActiveSemesterParams();
    const sem = semesterId ?? active.semesterId;
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
      const cfg = await window.EM_CLOUD.detectConfig();
      const session = window.EM_CLOUD.getSession?.();
      if (!cfg?.enabled || !session?.access_token) {
        return { available: false, cloud: true, docCount: 0, chunkCount: 0, embeddedCount: 0 };
      }
      const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/get_rag_status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: cfg.supabaseAnonKey,
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ p_semester_id: sem || null }),
      });
      if (!res.ok) throw new Error(`Statut RAG cloud indisponible (HTTP ${res.status})`);
      const data = await res.json();
      if (data && (data.geminiEmbeddedCount === undefined || data.otherEmbeddedCount === undefined)) {
        const embStats = await getCloudEmbeddingStats(sem, { force: true });
        if (embStats) {
          data.geminiEmbeddedCount = embStats.geminiCount;
          data.otherEmbeddedCount = embStats.otherCount;
          data.pendingGeminiCount = embStats.pendingCount;
          data.separateEmbeddings = Boolean(embStats.separateEmbeddings);
          data.geminiModel = GEMINI_EMBEDDING_MODEL;
        }
      }
      data.geminiQuota = await syncQuotaFromSettings();
      return data;
    }
    const lib = libraryDir ?? active.libraryDir;
    const params = new URLSearchParams();
    if (sem) params.set("semester", sem);
    if (lib) params.set("libraryDir", lib);
    const qs = params.toString();
    const res = await fetch(`/api/rag/status${qs ? "?" + qs : ""}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Statut RAG indisponible (HTTP ${res.status})`);
    return res.json();
  }

  async function getGraph({ semesterId = null, libraryDir = null, slug = null, maxNodes = 48 } = {}) {
    const active = getActiveSemesterParams();
    const sem = semesterId ?? active.semesterId;
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
      const cfg = await window.EM_CLOUD.detectConfig();
      const session = window.EM_CLOUD.getSession?.();
      if (!cfg?.enabled || !session?.access_token) {
        return { nodes: [], edges: [], cloud: true };
      }
      const params = [
        "select=rel_path,subject_slug,subject_name,doc_kind,title",
        "chunk_index=eq.0",
        sem ? `semester_id=eq.${encodeURIComponent(sem)}` : "",
        slug ? `subject_slug=eq.${encodeURIComponent(slug)}` : "",
        `limit=${Math.max(12, Math.min(Number(maxNodes) || 48, 80))}`,
        "order=subject_slug.asc,doc_kind.asc,title.asc",
      ].filter(Boolean).join("&");
      const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rag_chunks?${params}`, {
        headers: {
          apikey: cfg.supabaseAnonKey,
          Authorization: `Bearer ${session.access_token}`,
        },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Graphe RAG cloud indisponible (HTTP ${res.status})`);
      const rows = await res.json();
      const stageOrder = { cours: 0, resume: 1, complement: 1, note: 2, td: 3, correction: 4 };
      const nodes = (Array.isArray(rows) ? rows : []).map((r, idx) => ({
        id: r.rel_path || `node-${idx}`,
        label: String(r.title || r.rel_path || "Document").slice(0, 48),
        title: r.title || r.rel_path || "Document",
        relPath: r.rel_path || "",
        subjectSlug: r.subject_slug || "",
        subjectName: r.subject_name || r.subject_slug || "",
        docKind: r.doc_kind || "cours",
        orderIndex: idx,
      }));
      // Construit les liens de prérequis au sein de chaque matière (cours -> résumé -> TD -> correction)
      const bySubject = new Map();
      for (const n of nodes) {
        if (!bySubject.has(n.subjectSlug)) bySubject.set(n.subjectSlug, []);
        bySubject.get(n.subjectSlug).push(n);
      }
      const edges = [];
      for (const group of bySubject.values()) {
        group.sort((a, b) => (stageOrder[a.docKind] ?? 2) - (stageOrder[b.docKind] ?? 2) || a.title.localeCompare(b.title));
        for (let i = 0; i < group.length - 1; i++) {
          const src = group[i];
          const dst = group[i + 1];
          edges.push({
            source: src.id,
            target: dst.id,
            kind: (stageOrder[src.docKind] ?? 2) < (stageOrder[dst.docKind] ?? 2) ? "prerequisite" : "related",
            weight: 0.75,
            reason: `Progression ${src.subjectName}`,
          });
        }
      }
      return {
        nodes,
        edges,
        basis: "cloud",
        stats: { docCount: nodes.length, edgeCount: edges.length },
        cloud: true,
      };
    }
    const lib = libraryDir ?? active.libraryDir;
    const params = new URLSearchParams();
    if (sem) params.set("semester", sem);
    if (lib) params.set("libraryDir", lib);
    if (slug) params.set("slug", slug);
    if (maxNodes) params.set("maxNodes", String(maxNodes));
    const qs = params.toString();
    const res = await fetch(`/api/rag/graph${qs ? "?" + qs : ""}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`Graphe RAG indisponible (HTTP ${res.status})`);
    return res.json();
  }

  async function search({ query, scope = "all", slug = null, slugs = null, relPaths = null, topK = 8, useEmbeddings = true, embeddingProvider = "auto", semesterId = null, libraryDir = null } = {}) {
    const active = getActiveSemesterParams();
    const effSem = semesterId ?? active.semesterId;
    const effLib = libraryDir ?? active.libraryDir;
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
      const cfg = await window.EM_CLOUD.detectConfig();
      const session = window.EM_CLOUD.getSession?.();
      if (!cfg?.enabled || !session?.access_token) {
        return { query, mode: "bm25", results: [], cloud: true };
      }
      const subjectSlug = scope === "subject" && slug ? slug : null;
      const subjectSlugs = Array.isArray(slugs) && slugs.length ? slugs : null;
      const cleanRelPaths = Array.isArray(relPaths)
        ? relPaths.map((p) => String(p || "").trim()).filter(Boolean)
        : [];
      let queryEmbedding = null;
      let embeddingModelFilter = null;
      let mixedModelFallback = false;
      if (useEmbeddings && embeddingProvider !== "ollama" && String(query || "").trim()) {
        const apiKey = await getOptionalGeminiKey();
        if (apiKey) {
          const embStats = await getCloudEmbeddingStats(effSem);
          // Protège contre la comparaison cosinus entre deux espaces vectoriels incompatibles
          // (ex. requête Gemini vs documents Ollama nomic-embed-text).
          if (!embStats || embStats.hasTargetModel) {
            try {
              queryEmbedding = await embedGeminiQuery(query, apiKey);
              if (embStats?.hasOtherModel) {
                embeddingModelFilter = GEMINI_EMBEDDING_MODEL;
                mixedModelFallback = true;
              }
            } catch (embErr) {
              console.warn("EducMaths RAG cloud : repli lexical BM25 (embedding requête impossible) :", embErr?.message || embErr);
              queryEmbedding = null;
            }
          } else if (embStats.hasOtherModel) {
            console.info("EducMaths RAG cloud : vecteurs non-Gemini détectés (mode BM25). Vectorise avec Gemini dans Réglages pour activer la recherche hybride.");
          }
        }
      }
      const rpcBody = {
        p_query_text: String(query || ""),
        p_query_embedding: queryEmbedding,
        p_semester_id: effSem || null,
        p_subject_slug: subjectSlug,
        p_subject_slugs: subjectSlugs,
        p_rel_paths: cleanRelPaths.length ? cleanRelPaths : null,
        p_match_count: Number(topK) || 8,
      };
      if (embeddingModelFilter) {
        rpcBody.p_embedding_model = embeddingModelFilter;
      }
      const rpcHeaders = {
        "Content-Type": "application/json",
        apikey: cfg.supabaseAnonKey,
        Authorization: `Bearer ${session.access_token}`,
      };
      let res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/match_rag_chunks`, {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify(rpcBody),
      });
      // Compatibilité ascendante si la migration 0009 (p_embedding_model) n'est pas encore appliquée
      if (!res.ok && (res.status === 400 || res.status === 404) && rpcBody.p_embedding_model) {
        const errTxt = await res.clone().text().catch(() => "");
        if (/p_embedding_model|match_rag_chunks/i.test(errTxt)) {
          const safeBody = { ...rpcBody };
          delete safeBody.p_embedding_model;
          // Si des vecteurs d'un autre modèle coexistent, repasse en BM25 pur pour éviter de polluer le classement
          if (mixedModelFallback) {
            console.warn("EducMaths RAG cloud : applique la migration 0009 pour activer l'hybride Gemini avec des vecteurs mixtes (repli BM25).");
            safeBody.p_query_embedding = null;
            queryEmbedding = null;
          }
          res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/match_rag_chunks`, {
            method: "POST",
            headers: rpcHeaders,
            body: JSON.stringify(safeBody),
          });
        }
      }
      // Compatibilité ascendante si la migration 0007 (p_rel_paths) n'est pas encore appliquée
      if (!res.ok && (res.status === 400 || res.status === 404)) {
        const errTxt = await res.clone().text().catch(() => "");
        if (/p_rel_paths|match_rag_chunks/i.test(errTxt)) {
          const legacyBody = { ...rpcBody };
          delete legacyBody.p_rel_paths;
          delete legacyBody.p_embedding_model;
          if (mixedModelFallback) {
            legacyBody.p_query_embedding = null;
            queryEmbedding = null;
          }
          res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/match_rag_chunks`, {
            method: "POST",
            headers: rpcHeaders,
            body: JSON.stringify(legacyBody),
          });
        }
      }
      if (!res.ok) throw new Error(`Recherche RAG cloud impossible (HTTP ${res.status})`);
      let rows = await res.json();
      if (cleanRelPaths.length && Array.isArray(rows)) {
        const wanted = new Set(cleanRelPaths.map((p) => p.toLowerCase()));
        rows = rows.filter((r) => {
          const rp = String(r.rel_path || "").toLowerCase();
          return wanted.has(rp) || [...wanted].some((w) => rp.endsWith("/" + w) || w.endsWith("/" + rp));
        });
      }
      const results = (Array.isArray(rows) ? rows : []).map((r) => ({
        relPath: r.rel_path || "",
        subjectSlug: r.subject_slug || "",
        subjectName: r.subject_name || "",
        docKind: r.doc_kind || "cours",
        title: r.title || "",
        sourceLabel: `${r.title || r.rel_path}${r.page ? ` (p. ${r.page})` : ""}`,
        page: r.page || null,
        heading: r.heading || "",
        text: r.content || "",
        score: r.score || 0,
      }));
      return {
        query,
        mode: rows?.[0]?.mode || (queryEmbedding ? "hybrid" : "bm25"),
        results,
        cloud: true,
      };
    }
    const headers = { "Content-Type": "application/json" };
    if (useEmbeddings && embeddingProvider !== "ollama") {
      const apiKey = await getOptionalGeminiKey();
      if (apiKey) headers["X-Gemini-Api-Key"] = apiKey;
    }
    const payload = {
      query, scope, slug, topK, useEmbeddings, embeddingProvider,
      semesterId: effSem, libraryDir: effLib,
    };
    if (Array.isArray(slugs) && slugs.length) payload.slugs = slugs;
    if (Array.isArray(relPaths) && relPaths.length) payload.relPaths = relPaths;
    const res = await fetch("/api/rag/search", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errData = await res.json();
        if (errData?.error) detail = errData.error;
      } catch (_) {}
      throw new Error(`Recherche RAG impossible (${detail})`);
    }
    return res.json();
  }

  async function reindex({ force = false, embed = false, background = false, maxChunks = null, embeddingProvider = "gemini", semesterId = null, libraryDir = null, onProgress = null } = {}) {
    const active = getActiveSemesterParams();
    const effSem = semesterId ?? active.semesterId;
    const effLib = libraryDir ?? active.libraryDir;
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
      if (embed) {
        if (embeddingProvider === "ollama") {
          throw new Error("Ollama local n’est pas disponible sur le cloud. Utilise Gemini pour vectoriser côté cloud.");
        }
        const apiKey = await getOptionalGeminiKey();
        if (!apiKey) {
          throw new Error("Configure d’abord une clé API Gemini dans les Réglages pour vectoriser sur le cloud.");
        }
        if (!window.EM_CLOUD_FILES?.computeMissingCloudEmbeddings) {
          throw new Error("Module de vectorisation cloud indisponible.");
        }
        const embOut = await window.EM_CLOUD_FILES.computeMissingCloudEmbeddings({
          semesterId: effSem,
          apiKey,
          maxChunks,
          onProgress,
        });
        invalidateCloudEmbeddingStats(effSem);
        return embOut;
      }
      if (!window.EM_CLOUD_FILES?.reindexAllCloudFiles) {
        throw new Error("Module d’indexation cloud indisponible.");
      }
      const reindexOut = await window.EM_CLOUD_FILES.reindexAllCloudFiles({
        semesterId: effSem,
        force,
        onProgress,
      });
      invalidateCloudEmbeddingStats(effSem);
      return reindexOut;
    }
    const headers = { "Content-Type": "application/json" };
    if (embed && embeddingProvider === "gemini") {
      const apiKey = await getOptionalGeminiKey();
      if (!apiKey) throw new Error("Configure d’abord une clé API Gemini dans les Réglages pour calculer les embeddings Gemini.");
      headers["X-Gemini-Api-Key"] = apiKey;
    }
    const res = await fetch("/api/rag/reindex", {
      method: "POST",
      headers,
      body: JSON.stringify({
        force, embed, background, maxChunks, embeddingProvider,
        semesterId: effSem, libraryDir: effLib,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Réindexation RAG impossible (HTTP ${res.status})`);
    }
    return data;
  }

  const KIND_LABELS = {
    cours: "Cours",
    td: "TD/TP",
    correction: "Correction",
    complement: "Complément",
    note: "Note",
    resume: "Résumé",
  };

  function buildRagContextBlock(results, scopeLabel = null, mode = "bm25") {
    const active = getActiveSemesterParams();
    const effLabel = scopeLabel || active.code || "Semestre";
    const items = Array.isArray(results) ? results : [];
    if (!items.length) {
      return {
        type: "text",
        text: `Recherche RAG (${effLabel}) : aucun passage correspondant n'a été trouvé dans les documents indexés. Indique clairement si l'information manque dans les cours.`,
      };
    }
    const modeLabel = mode === "hybrid" ? "hybride BM25 + sémantique" : "lexicale BM25";
    const lines = [
      `Extraits pertinents retrouvés par recherche RAG (${modeLabel}, périmètre : ${effLabel}).`,
      "Appuie-toi sur ces extraits et cite les sources pertinentes entre crochets sous la forme [Source 1], [Source 2], etc. :",
      "",
    ];
    items.forEach((item, index) => {
      const kind = KIND_LABELS[item.docKind] || "Document";
      const header = `[Source ${index + 1}] ${item.sourceLabel || item.title} (${kind})`;
      lines.push(header);
      lines.push(item.text || "");
      lines.push("");
    });
    return { type: "text", text: lines.join("\n").trim() };
  }

  function compactSources(results) {
    const items = Array.isArray(results) ? results : [];
    return items.map((item, idx) => ({
      index: idx + 1,
      sourceLabel: item.sourceLabel || item.title || "Source",
      relPath: item.relPath || "",
      subjectSlug: item.subjectSlug || "",
      docKind: item.docKind || "cours",
      page: item.page || null,
      heading: item.heading || "",
    }));
  }

  function buildSourceHref(src) {
    if (!src || !src.relPath) return null;
    const rel = String(src.relPath);
    if (rel.toLowerCase().endsWith(".pdf")) {
      const name = rel.split("/").pop() || "Document.pdf";
      const params = new URLSearchParams({ src: rel, kind: "pdf", name });
      if (src.subjectSlug) params.set("slug", src.subjectSlug);
      if (src.page) params.set("page", String(src.page));
      return `lecteur.html?${params.toString()}`;
    }
    const noteMatch = rel.match(/^notes\/([^/]+)\/([^/]+)\/(.+)$/);
    if (noteMatch) {
      const params = new URLSearchParams({
        slug: decodeURIComponent(noteMatch[1]),
        id: decodeURIComponent(noteMatch[2]),
        tab: "contenu",
        note: decodeURIComponent(noteMatch[3]),
      });
      return `cours.html?${params.toString()}`;
    }
    const resumeMatch = rel.match(/^resumes\/([^/]+)\/([^/]+)\/resume\.md$/);
    if (resumeMatch) {
      const params = new URLSearchParams({
        slug: decodeURIComponent(resumeMatch[1]),
        id: decodeURIComponent(resumeMatch[2]),
        tab: "resume",
      });
      return `cours.html?${params.toString()}`;
    }
    if (src.subjectSlug) {
      return `matiere.html?slug=${encodeURIComponent(src.subjectSlug)}`;
    }
    return null;
  }

  function renderSourcesElement(sources, mode = null) {
    const list = Array.isArray(sources) ? sources : [];
    if (!list.length) return null;
    const details = document.createElement("details");
    details.className = "rag-sources";
    const summary = document.createElement("summary");
    const modeTag = mode === "hybrid" ? " · hybride" : mode === "bm25" ? " · BM25" : "";
    summary.textContent = `📚 Sources utilisées (${list.length}${modeTag})`;
    details.appendChild(summary);

    const ul = document.createElement("div");
    ul.className = "rag-sources-list";
    for (const src of list) {
      const href = buildSourceHref(src);
      const chip = document.createElement(href ? "a" : "span");
      chip.className = "rag-source-chip";
      if (href) {
        chip.href = href;
        if (href.toLowerCase().includes(".pdf") || href.startsWith("lecteur.html")) {
          chip.target = "_blank";
          chip.rel = "noopener";
          chip.setAttribute("data-no-spa", "true");
        }
      }
      const kind = KIND_LABELS[src.docKind] || "Doc";
      chip.textContent = `[${src.index || "•"}] ${src.sourceLabel} · ${kind}`;
      chip.title = src.relPath || src.sourceLabel;
      ul.appendChild(chip);
    }
    details.appendChild(ul);
    return details;
  }

  window.EM_RAG = {
    GEMINI_EMBEDDING_MODEL,
    GEMINI_EMBEDDING_DIM,
    GEMINI_EMBED_RPM_LIMIT,
    GEMINI_EMBED_RPD_LIMIT,
    getStatus,
    getGraph,
    search,
    reindex,
    embedGeminiQuery,
    embedGeminiDocuments,
    getGeminiEmbedQuotaStatus,
    todayQuotaKey,
    syncQuotaFromSettings,
    reserveGeminiEmbedQuota,
    refundGeminiEmbedQuota,
    classifyGeminiEmbedError,
    markGeminiDailyQuotaExhausted,
    clearGeminiDailyQuotaLock,
    resetGeminiEmbedQuotaForTests,
    normalizeAndRoundVector,
    invalidateCloudEmbeddingStats,
    buildRagContextBlock,
    compactSources,
    buildSourceHref,
    renderSourcesElement,
  };
})();
