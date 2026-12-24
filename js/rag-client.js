/* ============================================================
   EducMaths — client RAG local (SQLite FTS5 BM25 + embeddings Gemini)
   Communique avec /api/rag/* sur outils/serveur.py.
   ============================================================ */

(function () {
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
      return res.json();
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
      const rpcBody = {
        p_query_text: String(query || ""),
        p_query_embedding: null,
        p_semester_id: effSem || null,
        p_subject_slug: subjectSlug,
        p_subject_slugs: subjectSlugs,
        p_rel_paths: cleanRelPaths.length ? cleanRelPaths : null,
        p_match_count: Number(topK) || 8,
      };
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
      // Compatibilité ascendante si la migration 0007 (p_rel_paths) n'est pas encore appliquée
      if (!res.ok && (res.status === 400 || res.status === 404)) {
        const errTxt = await res.clone().text().catch(() => "");
        if (/p_rel_paths|match_rag_chunks/i.test(errTxt)) {
          const legacyBody = { ...rpcBody };
          delete legacyBody.p_rel_paths;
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
        mode: rows?.[0]?.mode || "bm25",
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
      if (!window.EM_CLOUD_FILES?.reindexAllCloudFiles) {
        throw new Error("Module d’indexation cloud indisponible.");
      }
      return window.EM_CLOUD_FILES.reindexAllCloudFiles({
        semesterId: effSem,
        force,
        onProgress,
      });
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
      if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
        const name = rel.split("/").pop() || "Document.pdf";
        const params = new URLSearchParams({ src: rel, kind: "pdf", name });
        if (src.subjectSlug) params.set("slug", src.subjectSlug);
        if (src.page) params.set("page", String(src.page));
        return `lecteur.html?${params.toString()}`;
      }
      const pageSuffix = src.page ? `#page=${encodeURIComponent(src.page)}` : "";
      return `${encodeURI(rel)}${pageSuffix}`;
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
    getStatus,
    getGraph,
    search,
    reindex,
    buildRagContextBlock,
    compactSources,
    buildSourceHref,
    renderSourcesElement,
  };
})();
