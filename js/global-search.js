/* ============================================================
   EducMaths — recherche globale transversale (EV-02)
   Modale accessible via Ctrl+K / Cmd+K ou le bouton de la barre
   supérieure. Interroge GET /api/search côté serveur (matières,
   cours, notes .md sur disque, résumés, supports) avec repli
   transparent sur l'indexation locale IndexedDB hors ligne.
   ============================================================ */
(function () {
  const TYPE_FILTERS = [
    { id: "all", label: "Tout" },
    { id: "subject", label: "Matières" },
    { id: "course", label: "Cours" },
    { id: "note", label: "Notes" },
    { id: "resume", label: "Résumés" },
    { id: "support", label: "Supports" },
  ];

  const TYPE_ORDER = {
    subject: 0,
    course: 1,
    note: 2,
    resume: 3,
    support: 4,
  };

  const TYPE_ICONS = {
    subject: "📚",
    course: "📘",
    note: "📝",
    resume: "✨",
    support: "📄",
  };

  const SEARCH_STOPWORDS = new Set([
    "a", "au", "aux", "avec", "ce", "ces", "cet", "cette", "d", "dans", "de", "des", "du",
    "en", "est", "et", "etre", "il", "ils", "elle", "elles", "l", "la", "le", "les", "leur",
    "leurs", "ma", "mais", "me", "mes", "mon", "n", "ne", "ni", "nos", "notre", "nous", "on",
    "ou", "par", "pas", "plus", "pour", "qu", "que", "quel", "quelle", "quelles", "quels",
    "qui", "quoi", "s", "sa", "sans", "se", "ses", "si", "son", "sont", "sur", "t", "ta",
    "te", "tes", "ton", "un", "une", "vos", "votre", "vous", "y",
  ]);

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function escapeHtml(str) {
    if (window.EM_COMMON && typeof window.EM_COMMON.escapeHtml === "function") {
      return window.EM_COMMON.escapeHtml(str);
    }
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function normalizeText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function tokenizeQuery(query) {
    const norm = normalizeText(query);
    if (!norm) return { norm: "", tokens: [] };
    const rawTokens = norm.split(/[^a-z0-9]+/).filter(Boolean);
    if (!rawTokens.length) return { norm, tokens: [norm] };
    const significant = rawTokens.filter((tok) => !SEARCH_STOPWORDS.has(tok) && tok.length >= 2);
    const chosen = significant.length ? significant : rawTokens;
    return { norm, tokens: [...new Set(chosen)] };
  }

  function highlightText(text, query) {
    const raw = String(text ?? "");
    if (!raw) return "";
    const { norm, tokens } = tokenizeQuery(query);
    if (!tokens.length) return escapeHtml(raw);

    // Correspondance caractère par caractère entre la chaîne originale et la chaîne sans accents
    const normChars = [];
    const origMap = [];
    for (let i = 0; i < raw.length; i++) {
      const stripped = raw[i].normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      for (let j = 0; j < stripped.length; j++) {
        normChars.push(stripped[j]);
        origMap.push(i);
      }
    }
    const normStr = normChars.join("");
    const ranges = [];

    // 1. Surligner d'abord l'expression exacte complète (ex. "Fonction de densité" d'un seul tenant)
    if (norm && norm.includes(" ")) {
      let from = 0;
      while (from < normStr.length) {
        const idx = normStr.indexOf(norm, from);
        if (idx === -1) break;
        const prevCh = idx > 0 ? normStr[idx - 1] : "";
        if (!prevCh || !/[a-z0-9]/.test(prevCh)) {
          const start = origMap[idx];
          const end = (origMap[idx + norm.length - 1] ?? start) + 1;
          ranges.push([start, end]);
        }
        from = idx + norm.length;
      }
    }

    // 2. Surligner ensuite les mots-clés significatifs (en début de mot uniquement)
    for (const tok of tokens) {
      let from = 0;
      while (from < normStr.length) {
        const idx = normStr.indexOf(tok, from);
        if (idx === -1) break;
        // Correspondance uniquement en début de mot (évite de surligner "dè" dans "Modèles")
        const prevCh = idx > 0 ? normStr[idx - 1] : "";
        if (!prevCh || !/[a-z0-9]/.test(prevCh)) {
          const start = origMap[idx];
          const end = (origMap[idx + tok.length - 1] ?? start) + 1;
          ranges.push([start, end]);
        }
        from = idx + tok.length;
      }
    }
    if (!ranges.length) return escapeHtml(raw);

    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged = [ranges[0]];
    for (let i = 1; i < ranges.length; i++) {
      const prev = merged[merged.length - 1];
      if (ranges[i][0] <= prev[1]) {
        prev[1] = Math.max(prev[1], ranges[i][1]);
      } else {
        merged.push(ranges[i]);
      }
    }

    let html = "";
    let cursor = 0;
    for (const [start, end] of merged) {
      if (start > cursor) html += escapeHtml(raw.slice(cursor, start));
      html += `<mark class="gs-mark">${escapeHtml(raw.slice(start, end))}</mark>`;
      cursor = end;
    }
    if (cursor < raw.length) html += escapeHtml(raw.slice(cursor));
    return html;
  }

  function groupResultsBySubject(results) {
    const groupsMap = new Map();
    for (const item of results || []) {
      const key = item.subjectSlug || "_other";
      let group = groupsMap.get(key);
      if (!group) {
        group = {
          subjectSlug: item.subjectSlug || "",
          subjectName: item.subjectName || "Autres",
          subjectShortName: item.subjectShortName || item.subjectName || "Autres",
          subjectColor: item.subjectColor || "var(--primary)",
          maxScore: Number(item.score || 0),
          items: [],
        };
        groupsMap.set(key, group);
      }
      group.maxScore = Math.max(group.maxScore, Number(item.score || 0));
      group.items.push(item);
    }

    const groups = [...groupsMap.values()];
    groups.sort((a, b) => b.maxScore - a.maxScore || a.subjectName.localeCompare(b.subjectName));
    for (const group of groups) {
      group.items.sort((a, b) =>
        (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) ||
        Number(b.score || 0) - Number(a.score || 0) ||
        String(a.title || "").localeCompare(String(b.title || ""))
      );
    }
    return groups;
  }

  function scoreLocalMatch(normQuery, tokens, { title = "", extra = "", body = "", type = "support" }) {
    if (!tokens.length) return 0;
    const normTitle = normalizeText(title);
    const normExtra = normalizeText(extra);
    const normBody = normalizeText(body);
    const combined = `${normTitle} ${normExtra} ${normBody}`;
    const patterns = tokens.map((tok) => new RegExp(`(?<![a-z0-9])${escapeRegExp(tok)}`));
    for (const pat of patterns) {
      if (!pat.test(combined)) return 0;
    }
    const prio = { subject: 5, course: 4, note: 3, resume: 2, support: 1 }[type] || 0;
    let score = prio;
    if (normTitle === normQuery) score += 140;
    else if (normTitle.startsWith(normQuery)) score += 90;
    else if (normTitle.includes(normQuery)) score += 65;
    for (const pat of patterns) {
      if (pat.test(normTitle)) score += 20;
      else if (pat.test(normExtra)) score += 10;
      else if (pat.test(normBody)) score += 6;
    }
    if (normBody && normBody.includes(normQuery)) score += 40;
    return score;
  }

  function extractLocalSnippet(rawText, tokens, maxLen = 160, normQuery = "") {
    const cleaned = String(rawText || "")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) return "";
    const normChars = [];
    const origMap = [];
    for (let i = 0; i < cleaned.length; i++) {
      const stripped = cleaned[i].normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      for (let j = 0; j < stripped.length; j++) {
        normChars.push(stripped[j]);
        origMap.push(i);
      }
    }
    const normStr = normChars.join("");
    let hit = -1;
    if (normQuery && normQuery.length >= 3) {
      const m = new RegExp(`(?<![a-z0-9])${escapeRegExp(normQuery)}`).exec(normStr);
      if (m) hit = m.index;
    }
    if (hit === -1) {
      for (const tok of tokens) {
        const m = new RegExp(`(?<![a-z0-9])${escapeRegExp(tok)}`).exec(normStr);
        if (m && (hit === -1 || m.index < hit)) hit = m.index;
      }
    }
    if (hit === -1) return cleaned.length > maxLen ? cleaned.slice(0, maxLen) + "…" : cleaned;
    const origPos = origMap[hit] ?? 0;
    const start = Math.max(0, origPos - Math.floor(maxLen / 3));
    const end = Math.min(cleaned.length, start + maxLen);
    return `${start > 0 ? "…" : ""}${cleaned.slice(start, end).trim()}${end < cleaned.length ? "…" : ""}`;
  }

  function buildViewerUrl(filePath, name, slug, courseId) {
    const kind = window.EM_COMMON?.fileKindFromExt ? window.EM_COMMON.fileKindFromExt(filePath) : "other";
    const cloudActive = typeof window !== "undefined" && Boolean(window.EM_CLOUD?.isEnabled?.());
    if (!cloudActive && (kind === "pdf" || kind === "image" || kind === "text")) {
      return String(filePath || "").split("/").map((seg) => encodeURIComponent(seg)).join("/");
    }
    const params = new URLSearchParams({ src: filePath, kind, name: name || filePath.split("/").pop() || "Document" });
    if (slug) params.set("slug", slug);
    if (slug && courseId) params.set("cid", courseId);
    return `lecteur.html?${params.toString()}`;
  }

  async function searchLocal(query, { typeFilter = "all", slugFilter = null, limit = 80, semester = null } = {}) {
    const { norm, tokens } = tokenizeQuery(query);
    const emptyCounts = { all: 0, subject: 0, course: 0, note: 0, resume: 0, support: 0 };
    if (!tokens.length || !window.EM_DB) {
      return { query: String(query || "").trim(), results: [], counts: emptyCounts, total: 0, offline: true };
    }

    const allSemestersMode = semester === "all";
    const subjects = await window.EM_DB.getAllSubjects({ allSemesters: allSemestersMode });
    let progressRows = [];
    try {
      progressRows = await window.EM_DB.DB.getAll("progress");
    } catch (_) {
      progressRows = [];
    }
    const progressByKey = new Map(progressRows.map((p) => [p.key, p]));
    const allMatches = [];

    for (const subject of subjects || []) {
      const slug = subject.slug;
      if (!slug || (slugFilter && slug !== slugFilter)) continue;
      const subjName = subject.name || slug;
      const subjShort = subject.shortName || subjName;
      const subjColor = subject.color || "#4f6df5";
      const courses = Array.isArray(subject.courses) ? subject.courses : [];
      const excludedIds = new Set(subject.excludedLibraryIds || []);
      const excludedTd = new Set(subject.excludedTdFiles || []);
      const excludedCorr = new Set(subject.excludedCorrectionFiles || []);
      const excludedComp = new Set(subject.excludedComplementFiles || []);

      const subjScore = scoreLocalMatch(norm, tokens, {
        title: `${subjShort} ${subjName}`,
        extra: `${subject.prof || ""} ${slug}`,
        type: "subject",
      });
      if (subjScore > 0) {
        allMatches.push({
          type: "subject",
          typeLabel: "Matière",
          subjectSlug: slug,
          subjectName: subjName,
          subjectShortName: subjShort,
          subjectColor: subjColor,
          title: subjName,
          subtitle: subject.prof || `${courses.length} cours`,
          snippet: "",
          url: `matiere.html?slug=${encodeURIComponent(slug)}`,
          openInNewTab: false,
          score: subjScore,
        });
      }

      const seenSupportFiles = new Set();
      for (const course of courses) {
        if (!course?.id) continue;
        const cid = course.id;
        const ctitle = course.title || cid;
        const libFile = course.libraryFile || "";
        const basename = libFile ? libFile.split("/").pop() : "";
        if (libFile) seenSupportFiles.add(libFile);

        const cScore = scoreLocalMatch(norm, tokens, {
          title: ctitle,
          extra: `${subjShort} ${subjName} ${basename} ${course.date || ""}`,
          type: "course",
        });
        if (cScore > 0) {
          allMatches.push({
            type: "course",
            typeLabel: "Cours",
            subjectSlug: slug,
            subjectName: subjName,
            subjectShortName: subjShort,
            subjectColor: subjColor,
            courseId: cid,
            courseTitle: ctitle,
            title: ctitle,
            subtitle: basename || course.date || subjShort,
            snippet: "",
            url: `cours.html?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(cid)}`,
            openInNewTab: false,
            score: cScore,
          });
        }

        if (libFile && !excludedIds.has(cid)) {
          const supLabel = basename || ctitle;
          const supScore = scoreLocalMatch(norm, tokens, {
            title: supLabel,
            extra: `cours ${ctitle} ${subjShort}`,
            type: "support",
          });
          if (supScore > 0) {
            allMatches.push({
              type: "support",
              typeLabel: "Support · Cours",
              subType: "cours",
              subjectSlug: slug,
              subjectName: subjName,
              subjectShortName: subjShort,
              subjectColor: subjColor,
              courseId: cid,
              courseTitle: ctitle,
              file: libFile,
              title: supLabel,
              subtitle: `Cours · ${ctitle}`,
              snippet: "",
              url: buildViewerUrl(libFile, ctitle, slug, cid),
              openInNewTab: true,
              score: supScore,
            });
          }
        }

        const prog = progressByKey.get(`${slug}::${cid}`);
        const resumeText = typeof prog?.resume === "string" ? prog.resume : (prog?.resume?.text || "");
        if (resumeText.trim()) {
          const rScore = scoreLocalMatch(norm, tokens, {
            title: `Résumé — ${ctitle}`,
            extra: `${subjShort} ${subjName}`,
            body: resumeText,
            type: "resume",
          });
          if (rScore > 0) {
            allMatches.push({
              type: "resume",
              typeLabel: "Résumé",
              subjectSlug: slug,
              subjectName: subjName,
              subjectShortName: subjShort,
              subjectColor: subjColor,
              courseId: cid,
              courseTitle: ctitle,
              title: `Résumé — ${ctitle}`,
              subtitle: ctitle,
              snippet: extractLocalSnippet(resumeText, tokens, 160, norm),
              url: `cours.html?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(cid)}&tab=resume`,
              openInNewTab: false,
              score: rScore,
            });
          }
        }
      }

      const lib = window.EM_DB.getSubjectLibrary?.(slug) || window.COURSE_LIBRARY?.[slug] || {};
      const specs = [
        ["tdStatements", excludedTd, "td", "Support · TD/TP", "TD/TP"],
        ["correctionStatements", excludedCorr, "correction", "Support · Correction", "Corrections"],
        ["complements", excludedComp, "complement", "Support · Complément", "Compléments"],
      ];
      for (const [key, excludedSet, subType, typeLabel, sectionLabel] of specs) {
        for (const item of lib[key] || []) {
          if (!item?.file || excludedSet.has(item.file) || seenSupportFiles.has(item.file)) continue;
          seenSupportFiles.add(item.file);
          const basename = item.file.split("/").pop() || item.file;
          const label = item.label || basename;
          const sScore = scoreLocalMatch(norm, tokens, {
            title: label,
            extra: `${basename} ${sectionLabel} ${subjShort} ${subjName}`,
            type: "support",
          });
          if (sScore > 0) {
            allMatches.push({
              type: "support",
              typeLabel,
              subType,
              subjectSlug: slug,
              subjectName: subjName,
              subjectShortName: subjShort,
              subjectColor: subjColor,
              file: item.file,
              title: label,
              subtitle: `${sectionLabel} · ${basename}`,
              snippet: "",
              url: buildViewerUrl(item.file, label, slug),
              openInNewTab: true,
              score: sScore,
            });
          }
        }
      }
    }

    allMatches.sort((a, b) => b.score - a.score || a.subjectName.localeCompare(b.subjectName) || a.title.localeCompare(b.title));
    const counts = { all: allMatches.length, subject: 0, course: 0, note: 0, resume: 0, support: 0 };
    for (const m of allMatches) {
      if (Object.prototype.hasOwnProperty.call(counts, m.type)) counts[m.type]++;
    }
    const filtered = typeFilter && typeFilter !== "all" ? allMatches.filter((m) => m.type === typeFilter) : allMatches;
    return {
      query: String(query || "").trim(),
      results: filtered.slice(0, Math.max(1, Math.min(limit, 200))),
      counts,
      total: filtered.length,
      offline: true,
    };
  }

  async function search(query, { typeFilter = "all", slugFilter = null, limit = 80, signal = null, semester = null } = {}) {
    const trimmed = String(query || "").trim();
    const emptyCounts = { all: 0, subject: 0, course: 0, note: 0, resume: 0, support: 0 };
    if (!trimmed) {
      return { query: "", results: [], counts: emptyCounts, total: 0, offline: false };
    }
    const activeSemId = semester || (typeof window !== "undefined" && window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id) || null;
    const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
    if (isCloud) {
      return { ...(await searchLocal(trimmed, { typeFilter, slugFilter, limit, semester: activeSemId })), cloud: true, offline: false };
    }
    const canFetch = typeof fetch === "function" && (location.protocol === "http:" || location.protocol === "https:");
    if (canFetch) {
      try {
        const params = new URLSearchParams({ q: trimmed, type: typeFilter || "all", limit: String(limit) });
        if (slugFilter) params.set("slug", slugFilter);
        if (activeSemId) params.set("semester", activeSemId);
        const fetchOpts = signal ? { cache: "no-store", signal } : { cache: "no-store" };
        const res = await fetch(`/api/search?${params.toString()}`, fetchOpts);
        if (res.ok) {
          const data = await res.json();
          window.EM_DB?.reportServerStatus?.("online");
          return { ...data, offline: false };
        }
      } catch (err) {
        if (err && err.name === "AbortError") throw err;
        window.EM_DB?.reportServerStatus?.("offline", { error: err?.message || "Serveur local injoignable" });
      }
    }
    return searchLocal(trimmed, { typeFilter, slugFilter, limit, semester: activeSemId });
  }

  /* ---------------- Modale UI ---------------- */

  let modalEl = null;
  let lastFocusedEl = null;
  let activeType = "all";
  let currentSubjectOnly = false;
  let allSemestersOnly = false;
  let activeIndex = -1;
  let flatResults = [];
  let searchSeq = 0;
  let debounceTimer = null;
  let activeAbortCtrl = null;

  function getCurrentPageSlug() {
    try {
      const params = new URLSearchParams(location.search);
      const raw = params.get("slug");
      return raw ? (window.EM_DB?.resolveSubjectSlug?.(raw) || raw) : null;
    } catch (_) {
      return null;
    }
  }

  function ensureModal() {
    if (modalEl && document.body.contains(modalEl)) return modalEl;
    modalEl = document.createElement("div");
    modalEl.id = "global-search-modal";
    modalEl.className = "gs-backdrop";
    modalEl.hidden = true;
    modalEl.innerHTML = `
      <div class="gs-dialog" role="dialog" aria-modal="true" aria-label="Recherche globale">
        <div class="gs-input-row">
          <svg class="gs-search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7"></circle>
            <path d="m20 20-3.5-3.5"></path>
          </svg>
          <input type="search" id="gs-input" class="gs-input" placeholder="Rechercher un cours, un théorème, une note, un TD…" autocomplete="off" spellcheck="false" aria-label="Recherche globale" />
          <button type="button" id="gs-clear" class="gs-clear-btn" title="Effacer la saisie" aria-label="Effacer la saisie" hidden>Effacer</button>
          <button type="button" id="gs-close" class="gs-close-btn" title="Fermer (Échap)" aria-label="Fermer la recherche">✕</button>
        </div>
        <div class="gs-toolbar">
          <div class="gs-filters" id="gs-filters" role="tablist" aria-label="Filtrer par type"></div>
          <div style="display:flex; gap:6px; align-items:center;">
            <button type="button" id="gs-all-semesters-btn" class="gs-scope-chip" hidden aria-pressed="false" title="Étendre la recherche à tous les semestres">Tous les semestres</button>
            <button type="button" id="gs-scope-btn" class="gs-scope-chip" hidden aria-pressed="false" title="Restreindre à la matière ouverte">Matière actuelle</button>
          </div>
        </div>
        <div id="gs-notice" class="gs-notice" hidden role="status"></div>
        <div id="gs-results" class="gs-results" role="listbox" aria-label="Résultats de recherche"></div>
        <div class="gs-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> naviguer</span>
          <span><kbd>↵</kbd> ouvrir</span>
          <span><kbd>Ctrl</kbd>+<kbd>K</kbd> rechercher partout</span>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    const input = modalEl.querySelector("#gs-input");
    const clearBtn = modalEl.querySelector("#gs-clear");
    const closeBtn = modalEl.querySelector("#gs-close");
    const filtersBox = modalEl.querySelector("#gs-filters");
    const scopeBtn = modalEl.querySelector("#gs-scope-btn");
    const allSemBtn = modalEl.querySelector("#gs-all-semesters-btn");
    const resultsBox = modalEl.querySelector("#gs-results");

    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl) close();
    });

    closeBtn.addEventListener("click", close);

    clearBtn.addEventListener("click", () => {
      input.value = "";
      clearBtn.hidden = true;
      input.focus();
      runSearchNow();
    });

    input.addEventListener("input", () => {
      clearBtn.hidden = !input.value;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runSearchNow, 140);
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        moveSelection(1);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        moveSelection(-1);
        return;
      }
      if (e.key === "Enter" && activeIndex >= 0 && flatResults[activeIndex]) {
        e.preventDefault();
        activateResult(flatResults[activeIndex], { forceNewTab: e.ctrlKey || e.metaKey });
      }
    });

    filtersBox.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button[data-gs-type]");
      if (!btn) return;
      activeType = btn.dataset.gsType || "all";
      runSearchNow();
      input.focus();
    });

    scopeBtn.addEventListener("click", () => {
      currentSubjectOnly = !currentSubjectOnly;
      scopeBtn.classList.toggle("active", currentSubjectOnly);
      scopeBtn.setAttribute("aria-pressed", String(currentSubjectOnly));
      runSearchNow();
      input.focus();
    });

    allSemBtn?.addEventListener("click", () => {
      allSemestersOnly = !allSemestersOnly;
      allSemBtn.classList.toggle("active", allSemestersOnly);
      allSemBtn.setAttribute("aria-pressed", String(allSemestersOnly));
      runSearchNow();
      input.focus();
    });

    resultsBox.addEventListener("click", (e) => {
      const link = e.target?.closest?.("a.gs-item[data-gs-idx]");
      if (!link) return;
      const isPlain = window.EM_COMMON?.isPlainPrimaryClick
        ? window.EM_COMMON.isPlainPrimaryClick(e)
        : (!e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey);
      if (!isPlain) return;
      e.preventDefault();
      const idx = Number(link.dataset.gsIdx);
      if (Number.isInteger(idx) && flatResults[idx]) {
        activateResult(flatResults[idx], { forceNewTab: false });
      }
    });

    resultsBox.addEventListener("mousemove", (e) => {
      const link = e.target?.closest?.("a.gs-item[data-gs-idx]");
      if (!link) return;
      const idx = Number(link.dataset.gsIdx);
      if (Number.isInteger(idx) && idx !== activeIndex) {
        setActiveIndex(idx, { scroll: false });
      }
    });

    renderFilterChips({ all: 0, subject: 0, course: 0, note: 0, resume: 0, support: 0 });
    renderEmptyPrompt();
    return modalEl;
  }

  function renderFilterChips(counts) {
    if (!modalEl) return;
    const filtersBox = modalEl.querySelector("#gs-filters");
    filtersBox.innerHTML = TYPE_FILTERS.map((f) => {
      const count = counts && typeof counts[f.id] === "number" ? counts[f.id] : 0;
      const active = activeType === f.id;
      return `<button type="button" class="gs-chip ${active ? "active" : ""}" data-gs-type="${f.id}" role="tab" aria-selected="${active}">${escapeHtml(f.label)}${count > 0 ? ` <span class="gs-chip-count">${count}</span>` : ""}</button>`;
    }).join("");
  }

  function renderEmptyPrompt() {
    if (!modalEl) return;
    flatResults = [];
    activeIndex = -1;
    const notice = modalEl.querySelector("#gs-notice");
    if (notice) notice.hidden = true;
    const resultsBox = modalEl.querySelector("#gs-results");
    resultsBox.innerHTML = `
      <div class="gs-empty">
        <div class="gs-empty-title">Recherche transversale dans tout le semestre</div>
        <p class="gs-empty-desc">Tape un mot-clé, un théorème, un titre de cours, un extrait de note Markdown, un résumé ou un nom de support (Cours, TD/TP, Corrections, Compléments).</p>
      </div>
    `;
  }

  function renderResults(data) {
    if (!modalEl) return;
    const notice = modalEl.querySelector("#gs-notice");
    if (notice) {
      if (data.offline && data.query && !data.cloud) {
        notice.textContent = "Mode hors ligne : recherche locale dans les matières, cours, résumés et supports (notes .md sur disque indisponibles sans serveur).";
        notice.hidden = false;
      } else {
        notice.hidden = true;
      }
    }

    renderFilterChips(data.counts || {});
    const resultsBox = modalEl.querySelector("#gs-results");
    const groups = groupResultsBySubject(data.results || []);
    flatResults = [];
    activeIndex = -1;

    if (!groups.length) {
      const hint = activeType !== "all" || currentSubjectOnly
        ? "Essaie de passer le filtre sur « Tout » ou de désactiver la restriction de matière."
        : "Vérifie l’orthographe ou essaie un terme plus court.";
      resultsBox.innerHTML = `
        <div class="gs-empty">
          <div class="gs-empty-title">Aucun résultat pour « ${escapeHtml(data.query)} »</div>
          <p class="gs-empty-desc">${escapeHtml(hint)}</p>
        </div>
      `;
      return;
    }

    const htmlParts = [];
    for (const group of groups) {
      htmlParts.push(`
        <div class="gs-group">
          <div class="gs-group-header">
            <span class="badge-dot" style="background:${escapeHtml(group.subjectColor)}" aria-hidden="true"></span>
            <span class="gs-group-name">${escapeHtml(group.subjectShortName)}</span>
            ${group.subjectShortName !== group.subjectName ? `<span class="gs-group-fullname">${escapeHtml(group.subjectName)}</span>` : ""}
            <span class="gs-group-count">${group.items.length}</span>
          </div>
      `);
      for (const item of group.items) {
        const idx = flatResults.length;
        flatResults.push(item);
        const icon = TYPE_ICONS[item.type] || "📄";
        const targetAttrs = item.openInNewTab ? ' target="_blank" rel="noopener noreferrer" data-no-spa="true"' : "";
        htmlParts.push(`
          <a class="gs-item" id="gs-opt-${idx}" role="option" aria-selected="false" data-gs-idx="${idx}" href="${escapeHtml(item.url)}"${targetAttrs}>
            <span class="gs-item-icon" aria-hidden="true">${icon}</span>
            <span class="gs-item-body">
              <span class="gs-item-top">
                <span class="gs-item-title">${highlightText(item.title, data.query)}</span>
                ${allSemestersOnly && item.semesterCode ? `<span class="profile-badge">${escapeHtml(item.semesterCode)}</span>` : ""}
                <span class="gs-type-badge gs-type-${escapeHtml(item.type)}">${escapeHtml(item.typeLabel || item.type)}</span>
              </span>
              ${item.subtitle ? `<span class="gs-item-sub">${highlightText(item.subtitle, data.query)}</span>` : ""}
              ${item.snippet ? `<span class="gs-item-snippet">${highlightText(item.snippet, data.query)}</span>` : ""}
            </span>
          </a>
        `);
      }
      htmlParts.push("</div>");
    }

    resultsBox.innerHTML = htmlParts.join("");
    if (flatResults.length > 0) setActiveIndex(0, { scroll: false });
  }

  function setActiveIndex(nextIdx, { scroll = true } = {}) {
    if (!modalEl || !flatResults.length) {
      activeIndex = -1;
      return;
    }
    const clamped = ((nextIdx % flatResults.length) + flatResults.length) % flatResults.length;
    const prevEl = activeIndex >= 0 ? modalEl.querySelector(`#gs-opt-${activeIndex}`) : null;
    if (prevEl) {
      prevEl.classList.remove("active");
      prevEl.setAttribute("aria-selected", "false");
    }
    activeIndex = clamped;
    const nextEl = modalEl.querySelector(`#gs-opt-${activeIndex}`);
    if (nextEl) {
      nextEl.classList.add("active");
      nextEl.setAttribute("aria-selected", "true");
      if (scroll) nextEl.scrollIntoView?.({ block: "nearest" });
    }
  }

  function moveSelection(delta) {
    if (!flatResults.length) return;
    if (activeIndex < 0) setActiveIndex(delta > 0 ? 0 : flatResults.length - 1);
    else setActiveIndex(activeIndex + delta);
  }

  function activateResult(item, { forceNewTab = false } = {}) {
    if (!item || !item.url) return;
    close();
    if (item.openInNewTab || forceNewTab) {
      if (window.EM_COMMON?.openInNewTabOrReader) {
        window.EM_COMMON.openInNewTabOrReader(item.url, item.url);
      } else {
        const win = window.open(item.url, "_blank");
        if (win) {
          try { win.opener = null; } catch (_) { /* ignore */ }
        } else {
          location.href = item.url;
        }
      }
      return;
    }
    if (window.EM_ROUTER && typeof window.EM_ROUTER.navigate === "function") {
      window.EM_ROUTER.navigate(item.url, { historyMode: "push" });
    } else {
      location.href = item.url;
    }
  }

  async function runSearchNow() {
    if (!modalEl) return;
    const input = modalEl.querySelector("#gs-input");
    const q = (input.value || "").trim();
    const seq = ++searchSeq;
    if (activeAbortCtrl) {
      try { activeAbortCtrl.abort(); } catch (_) {}
      activeAbortCtrl = null;
    }
    if (!q) {
      renderFilterChips({ all: 0, subject: 0, course: 0, note: 0, resume: 0, support: 0 });
      renderEmptyPrompt();
      return;
    }
    const slugFilter = currentSubjectOnly ? getCurrentPageSlug() : null;
    const semesterParam = allSemestersOnly ? "all" : null;
    const abortCtrl = typeof AbortController === "function" ? new AbortController() : null;
    activeAbortCtrl = abortCtrl;
    try {
      const data = await search(q, { typeFilter: activeType, slugFilter, limit: 80, signal: abortCtrl?.signal || null, semester: semesterParam });
      if (seq !== searchSeq) return;
      renderResults(data);
    } catch (err) {
      if (err && err.name === "AbortError") return;
    } finally {
      if (activeAbortCtrl === abortCtrl) activeAbortCtrl = null;
    }
  }

  function open(initialQuery = null) {
    const modal = ensureModal();
    if (modal.hidden) {
      lastFocusedEl = document.activeElement;
    }
    const pageSlug = getCurrentPageSlug();
    const scopeBtn = modal.querySelector("#gs-scope-btn");
    if (scopeBtn) {
      scopeBtn.hidden = !pageSlug;
      if (!pageSlug) currentSubjectOnly = false;
      scopeBtn.classList.toggle("active", currentSubjectOnly);
      scopeBtn.setAttribute("aria-pressed", String(currentSubjectOnly));
    }
    const allSemBtn = modal.querySelector("#gs-all-semesters-btn");
    if (allSemBtn) {
      const semCount = window.EM_WORKSPACE?.getSemestersSync?.().length || 1;
      allSemBtn.hidden = semCount <= 1;
      if (semCount <= 1) allSemestersOnly = false;
      allSemBtn.classList.toggle("active", allSemestersOnly);
      allSemBtn.setAttribute("aria-pressed", String(allSemestersOnly));
    }
    modal.hidden = false;
    const input = modal.querySelector("#gs-input");
    const clearBtn = modal.querySelector("#gs-clear");
    if (typeof initialQuery === "string") {
      input.value = initialQuery;
    }
    clearBtn.hidden = !input.value;
    input.focus();
    input.select?.();
    if (input.value.trim()) {
      runSearchNow();
    }
  }

  function close() {
    if (!modalEl || modalEl.hidden) return;
    modalEl.hidden = true;
    clearTimeout(debounceTimer);
    if (activeAbortCtrl) {
      try { activeAbortCtrl.abort(); } catch (_) {}
      activeAbortCtrl = null;
    }
    if (lastFocusedEl && typeof lastFocusedEl.focus === "function" && document.contains(lastFocusedEl)) {
      lastFocusedEl.focus();
    }
    lastFocusedEl = null;
  }

  function toggle() {
    if (modalEl && !modalEl.hidden) close();
    else open();
  }

  function onGlobalKeydown(e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key || "").toLowerCase() === "k") {
      e.preventDefault();
      if (modalEl && !modalEl.hidden) {
        const input = modalEl.querySelector("#gs-input");
        input?.focus();
        input?.select?.();
      } else {
        open();
      }
    }
  }

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("keydown", onGlobalKeydown);
  }

  window.EM_SEARCH = {
    open,
    close,
    toggle,
    search,
    searchLocal,
    groupResultsBySubject,
    highlightText,
    normalizeText,
    tokenizeQuery,
  };
})();
