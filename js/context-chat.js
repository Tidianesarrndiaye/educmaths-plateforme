/* Assistant contextuel disponible sans quitter la page courante. */
(function () {
  const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven"];
  let busy = false;
  let suggestionsBusy = false;
  let activeKey = "";
  let currentContext = null;
  let allSessions = [];
  let currentSession = null;
  let clearedDisplaySessions = new Set();
  let sessionsFilter = "all";
  let sessionsDrawerOpen = false;
  const LOCAL_BACKUP_KEY = "em_context_chat_sessions_backup";
  const BACKUP_API_URL = "/api/chat/sessions/backup";
  let serverBackupTimer = null;
  let history = [];
  let dictation = null;
  let ragScope = "course";
  let webSearchEnabled = false;

  function currentPageSlug() {
    const page = location.pathname.split("/").pop();
    if (page !== "cours.html" && page !== "matiere.html" && page !== "lecteur.html") return null;
    const rawSlug = new URLSearchParams(location.search).get("slug");
    if (!rawSlug) return null;
    return (typeof EM_DB !== "undefined" && EM_DB.resolveSubjectSlug?.(rawSlug)) || rawSlug;
  }

  function syncRagScopeControl() {
    const sel = document.getElementById("context-chat-rag-scope");
    if (!sel) return;
    const hasSubject = Boolean(currentPageSlug());
    const subjectOpt = sel.querySelector('option[value="subject"]');
    if (subjectOpt) subjectOpt.disabled = !hasSubject;
    const allOpt = sel.querySelector('option[value="all"]');
    if (allOpt) {
      const sem = typeof window !== "undefined" && window.EM_WORKSPACE?.getActiveSemesterSync?.();
      allOpt.textContent = sem ? `🌐 Tout le ${sem.code || sem.label} (RAG)` : "🌐 Tout le semestre (RAG)";
    }
    if (ragScope === "subject" && !hasSubject) {
      ragScope = "course";
    }
    sel.value = ragScope;
  }

  async function buildScheduleContextForChat(options = {}) {
    if (typeof EM_DATE.buildFullScheduleContext === "function") {
      return EM_DATE.buildFullScheduleContext(options);
    }
    const weeks = options.weeks || [];
    const tdGroup = (options.tdGroup || "").trim();
    const langGroup = (options.langGroup || "").trim();
    const profile = typeof window !== "undefined" && window.EM_WORKSPACE?.getProfileSync ? window.EM_WORKSPACE.getProfileSync() : null;
    const groupValues = options.groupValues || { td: tdGroup, langue: langGroup };
    const start = await EM_DATE.getWeekGridStart();
    let text = "Emploi du temps complet du semestre :\n";
    for (let index = 0; index < weeks.length; index++) {
      text += `\nSemaine ${index + 1} :\n`;
      for (const slot of weeks[index].slots || []) {
        for (let dayIndex = 0; dayIndex < DAYS.length; dayIndex++) {
          const day = DAYS[dayIndex];
          let entries = (slot.entries?.[day] || []).filter((entry) => {
            const value = entry.trim();
            return Boolean(value) && value.toLowerCase() !== "pause";
          });
          if (typeof window !== "undefined" && window.EM_WORKSPACE?.filterScheduleEntries && profile) {
            entries = window.EM_WORKSPACE.filterScheduleEntries(entries, groupValues, profile);
          } else {
            entries = entries.filter((entry) => {
              const value = entry.trim();
              const td = /^GRPTD\s*(\d)/i.exec(value);
              const lang = /^G\s*(\d{1,2})\s*(?:ANG|FR)\b/i.exec(value);
              return (!td || !tdGroup || td[1] === tdGroup) && (!lang || !langGroup || lang[1] === langGroup);
            });
          }
          if (entries.length) {
            const date = EM_DATE.addDays ? await EM_DATE.addDays(start, index * 7 + dayIndex) : "";
            text += `- ${day}${date ? " " + date : ""} ${slot.time} : ${entries.join(" | ")}\n`;
          }
        }
      }
    }
    return text;
  }

  function createDictation(input, button, language, status) {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) {
      button.disabled = true;
      button.title = "Dictée vocale indisponible dans ce navigateur";
      status.textContent = "Dictée vocale indisponible : utilise Chrome ou Edge.";
      return { isActive: () => false, stop() {} };
    }
    const recognizer = new Speech();
    recognizer.continuous = true;
    recognizer.interimResults = true;
    let active = false;
    let stopping = false;
    let base = "";
    let current = "";
    let startedAt = 0;
    let attempts = 0;
    const fatal = new Set(["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"]);
    try {
      const saved = localStorage.getItem("em_dictation_lang");
      if ([...language.options].some((option) => option.value === saved)) language.value = saved;
    } catch (_) { /* Langue par défaut. */ }
    language.addEventListener("change", () => {
      try { localStorage.setItem("em_dictation_lang", language.value); } catch (_) { /* ignore */ }
    });
    const persist = () => input.dispatchEvent(new Event("input", { bubbles: true }));
    const finish = () => {
      active = false;
      stopping = false;
      input.readOnly = false;
      language.disabled = false;
      button.textContent = "🎙";
      button.setAttribute("aria-pressed", "false");
      if (!status.textContent.startsWith("⚠️")) status.textContent = "";
    };
    recognizer.onstart = () => { startedAt = Date.now(); base = input.value.trim(); current = ""; };
    recognizer.onresult = (event) => {
      attempts = 0;
      const parts = [];
      for (let i = 0; i < event.results.length; i++) parts.push(event.results[i][0].transcript.trim());
      current = parts.filter(Boolean).join(" ");
      input.value = [base, current].filter(Boolean).join(" ");
      persist();
    };
    recognizer.onerror = (event) => {
      if (fatal.has(event.error)) {
        active = false;
        status.textContent = `⚠️ Micro indisponible : ${event.error}. Vérifie les autorisations du navigateur.`;
      }
    };
    recognizer.onend = () => {
      if (!active || stopping || document.hidden) { finish(); return; }
      if (Date.now() - startedAt >= 3000) attempts = 0;
      if (++attempts > 20) {
        status.textContent = "⚠️ La dictée s’est interrompue. Vérifie ta connexion puis reprends.";
        finish();
        return;
      }
      status.textContent = "Relance du micro…";
      setTimeout(() => {
        if (!active || stopping || document.hidden) return;
        try { recognizer.start(); status.textContent = "Dictée en cours…"; }
        catch (_) { status.textContent = "⚠️ Le micro n’a pas pu redémarrer. Reprends la dictée."; finish(); }
      }, Date.now() - startedAt < 1000 ? 300 : 0);
    };
    const stop = ({ immediate = false, silent = false } = {}) => {
      if (!active && !stopping) {
        if (silent && !status.textContent.startsWith("⚠️")) status.textContent = "";
        return;
      }
      if (!active || stopping) return;
      stopping = true;
      if (silent) status.textContent = "";
      else status.textContent = "Arrêt du micro…";
      try {
        if (immediate && typeof recognizer.abort === "function") recognizer.abort();
        else recognizer.stop();
      } catch (_) { finish(); }
      if (immediate && (active || stopping)) {
        finish();
      }
    };
    const onBackground = () => {
      if (!active || stopping) return;
      status.textContent = "⏸ Dictée mise en pause (arrière-plan).";
      stop({ immediate: true });
    };
    const onVisibilityChange = () => { if (document.hidden) onBackground(); };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("pagehide", onBackground);
    }
    button.addEventListener("click", () => {
      if (active) { stop(); return; }
      active = true;
      stopping = false;
      attempts = 0;
      recognizer.lang = language.value;
      input.readOnly = true;
      language.disabled = true;
      button.textContent = "⏹";
      button.setAttribute("aria-pressed", "true");
      status.textContent = "Dictée en cours…";
      try { recognizer.start(); } catch (_) { status.textContent = "⚠️ Impossible de démarrer le micro."; finish(); }
    });
    return { isActive: () => active || stopping, stop };
  }

  const SCHEDULE_QUERY_RE = /\b(emploi\s+du\s+temps|edt|planning|horaire|horaires|cr[eé]neau|cr[eé]neaux|demain|aujourd['’]?hui|hier|semaine|prochain\s+cours|prochaine\s+s[eé]ance|s[eé]ance|examen|examens|partiel|partiels|contr[oô]le|vacances|r[eé]viser|r[eé]vision|r[eé]visions|quand|date|dates|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|groupe|grptd|salle)\b/i;

  function needsScheduleContext(text) {
    const value = String(text || "").trim();
    if (!value) return false;
    return SCHEDULE_QUERY_RE.test(value);
  }

  async function context({ includeBlocks = true, includeSchedule = true } = {}) {
    const page = location.pathname.split("/").pop();
    const params = new URLSearchParams(location.search);
    if (page === "lecteur.html" && typeof window.EM_READER_CONTEXT?.getContext === "function") {
      return window.EM_READER_CONTEXT.getContext({ includeBlocks, includeSchedule });
    }
    if (page === "planning.html") {
      const index = Number(document.getElementById("week-select")?.value || 0);
      const tdGroup = document.getElementById("my-group-select")?.value || "";
      const langGroup = document.getElementById("my-lang-group-select")?.value || "";
      if (!includeBlocks) {
        return { key: `planning::${index}::${tdGroup}::${langGroup}`, label: `Emploi du temps · semaine ${index + 1}`, blocks: null };
      }
      const weeks = await EM_DB.getScheduleWeeks();
      const text = await buildScheduleContextForChat({ weeks, tdGroup, langGroup });
      return { key: `planning::${index}::${tdGroup}::${langGroup}`, label: `Emploi du temps · semaine ${index + 1}`, blocks: [{ type: "text", text }] };
    }
    const rawSlug = params.get("slug");
    if ((page === "matiere.html" || page === "cours.html") && rawSlug) {
      const slug = EM_DB.resolveSubjectSlug?.(rawSlug) || rawSlug;
      const subject = await EM_DB.getSubject(slug);
      if (!subject) throw new Error("Matière introuvable. Recharge la page.");
      const rawCourseId = page === "cours.html" ? params.get("id") : null;
      const courseId = rawCourseId && (EM_DB.resolveCourseId?.(slug, rawCourseId) || rawCourseId);
      const course = courseId && (subject.courses || []).find((item) => item.id === courseId);
      if (courseId && !course) throw new Error("Cours introuvable. Recharge la page.");
      const key = course ? `cours::${slug}::${courseId}` : `matiere::${slug}`;
      const label = course ? `${subject.shortName || subject.name} · ${course.title}` : subject.name;
      if (!includeBlocks) {
        return { key, label, blocks: null };
      }
      let text = `Matière consultée : ${subject.name}.`;
      if (!course) text += `\nChapitres : ${(subject.courses || []).map((item) => item.title).join(", ") || "aucun renseigné"}.`;
      const blocks = [{ type: "text", text: course ? `${text}\nChapitre consulté : ${course.title}.` : text }];
      if (course) {
        const progress = await EM_DB.getProgress(slug, courseId);
        if (progress.resume?.text) blocks.push({ type: "text", text: `Résumé du cours :\n${progress.resume.text}` });
        if (progress.content?.text) blocks.push({ type: "text", text: `Contenu du cours :\n${progress.content.text}` });
        try {
          const notes = await EM_DB.listCourseNotes(slug, courseId);
          for (const item of notes) {
            const note = await EM_DB.readCourseNote(slug, courseId, item.name);
            if (note.text?.trim()) blocks.push({ type: "text", text: `Note « ${note.title} » :\n${note.text}` });
          }
        } catch (_) { /* Les notes locales nécessitent le serveur. */ }
        if (course.libraryFile) {
          const file = await EM_COMMON.fetchLibraryFileBlock(course.libraryFile, course.libraryKind, "Support de cours officiel");
          if (file) blocks.push(file);
        }
        for (const attachment of progress.content?.attachments || []) {
          if (attachment.mime === "application/pdf" || attachment.mime?.startsWith("image/")) {
            blocks.push({ type: attachment.mime === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: attachment.mime, data: attachment.data } });
          }
        }
      }
      if (includeSchedule) {
        const scheduleWeeks = await EM_DB.getScheduleWeeks();
        blocks.push({ type: "text", text: await buildScheduleContextForChat({ weeks: scheduleWeeks }) });
      }
      return { key, label, blocks };
    }
    if (!includeBlocks) {
      return { key: "general", label: "Contexte général", blocks: null };
    }
    if (!includeSchedule) {
      return { key: "general", label: "Contexte général", blocks: [{ type: "text", text: "Contexte général : aucun cours précis ouvert." }] };
    }
    const scheduleWeeks = await EM_DB.getScheduleWeeks();
    return { key: "general", label: "Contexte général", blocks: [{ type: "text", text: await buildScheduleContextForChat({ weeks: scheduleWeeks }) }] };
  }

  /* Gestion des sessions de discussion & sauvegarde locale */
  function readLocalBackupSessions() {
    try {
      const raw = localStorage.getItem(LOCAL_BACKUP_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.sessions) ? parsed.sessions : []);
      return list.filter((s) => s && typeof s === "object" && s.id);
    } catch (_) {
      return [];
    }
  }

  function stripHeavyAttachments(sessions) {
    return (sessions || []).map((s) => ({
      ...s,
      messages: Array.isArray(s?.messages)
        ? s.messages.map((m) => {
            if (!Array.isArray(m?.attachments) || !m.attachments.length) return m;
            return {
              ...m,
              attachments: m.attachments.map((a) => ({
                name: a?.name,
                mime: a?.mime,
              })),
            };
          })
        : [],
    }));
  }

  function writeLocalBackupSessions(sessions) {
    const write = (list) => localStorage.setItem(LOCAL_BACKUP_KEY, JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      count: list.length,
      sessions: list,
    }));
    try {
      write(sessions);
    } catch (_) {
      try {
        write(stripHeavyAttachments(sessions));
      } catch (_e) { /* quota localStorage ou mode privé */ }
    }
  }

  function mergeSessionBackups(current, incoming) {
    const map = new Map();
    for (const s of [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])]) {
      if (!s || typeof s !== "object" || !s.id) continue;
      const prev = map.get(s.id);
      if (!prev || (Number(s.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) {
        map.set(s.id, s);
      }
    }
    return [...map.values()].sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }

  async function pushSessionsBackupToServer(sessions, { allowEmpty = false } = {}) {
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) return { ok: true, cloud: true };
    if (typeof fetch !== "function") return { ok: false, offline: true };
    try {
      const res = await fetch(BACKUP_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessions, allowEmpty }),
      });
      if (!res.ok) return { ok: false, status: res.status };
      return await res.json();
    } catch (_) {
      return { ok: false, offline: true };
    }
  }

  function scheduleServerBackup(sessions, { allowEmpty = false } = {}) {
    clearTimeout(serverBackupTimer);
    serverBackupTimer = setTimeout(() => {
      pushSessionsBackupToServer(sessions, { allowEmpty }).catch(() => {});
    }, 1200);
  }

  async function fetchServerBackupSessions() {
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) return [];
    if (typeof fetch !== "function") return [];
    try {
      const res = await fetch(BACKUP_API_URL, { cache: "no-store" });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.sessions) ? data.sessions.filter((s) => s && typeof s === "object" && s.id) : [];
    } catch (_) {
      return [];
    }
  }

  function downloadSessionsBackupFile(sessions) {
    const payload = {
      version: 1,
      app: "educmaths",
      exportedAt: new Date().toISOString(),
      count: sessions.length,
      sessions,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `educmaths-sessions-chat-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1000);
  }

  async function loadAllSessions() {
    try {
      const stored = await EM_DB.getSetting("context_chat_sessions", []);
      allSessions = Array.isArray(stored) ? stored : [];
    } catch (_) {
      allSessions = [];
    }
    // Reprise automatique depuis la sauvegarde locale si la base principale est vide
    if (!allSessions.length) {
      const localBackup = readLocalBackupSessions();
      const serverBackup = await fetchServerBackupSessions();
      const restored = mergeSessionBackups(localBackup, serverBackup);
      if (restored.length) {
        allSessions = restored;
        await saveAllSessions();
      }
    }
    // Purge des sessions actives vides créées par erreur (0 message),
    // en conservant au plus une session active vide par contexte (la plus récente)
    const latestEmptyByCtx = new Map();
    allSessions.forEach((s) => {
      if (s.status === "active" && (!s.messages || s.messages.length === 0)) {
        const existing = latestEmptyByCtx.get(s.contextKey);
        if (!existing || s.createdAt > existing.createdAt) latestEmptyByCtx.set(s.contextKey, s);
      }
    });
    const before = allSessions.length;
    allSessions = allSessions.filter((s) => {
      if (s.status !== "active" || (s.messages && s.messages.length > 0)) return true;
      return latestEmptyByCtx.get(s.contextKey) === s; // garde seulement la plus récente vide
    });
    if (allSessions.length !== before) await saveAllSessions();
    // Migration transparente des anciens historiques mono-clés
    if (activeKey && !allSessions.some((s) => s.contextKey === activeKey)) {
      try {
        const legacy = await EM_DB.getSetting(`context_chat::${activeKey}`, []);
        if (Array.isArray(legacy) && legacy.length) {
          const migrated = {
            id: `cs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            title: currentContext?.label || "Discussion précédente",
            contextKey: activeKey,
            contextLabel: currentContext?.label || "Discussion",
            status: "active",
            createdAt: Date.now() - 3600000,
            updatedAt: Date.now(),
            messages: legacy.map((m) => ({
              role: m.role,
              text: m.text,
              timestamp: m.timestamp || Date.now()
            }))
          };
          allSessions.unshift(migrated);
          await saveAllSessions();
        }
      } catch (_) { /* ignore */ }
    }
    return allSessions;
  }

  async function saveAllSessions({ allowEmpty = false } = {}) {
    writeLocalBackupSessions(allSessions);
    scheduleServerBackup(allSessions, { allowEmpty });
    try {
      await EM_DB.setSetting("context_chat_sessions", allSessions);
    } catch (_) { /* ignore */ }
  }

  function getActiveSessionForContext(ctx, createIfMissing = false) {
    if (!ctx) return null;
    let session = allSessions.find((s) => s.contextKey === ctx.key && s.status === "active");
    if (!session && createIfMissing) {
      session = {
        id: `cs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: ctx.label || "Nouvelle discussion",
        contextKey: ctx.key,
        contextLabel: ctx.label || "Discussion",
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: []
      };
      allSessions.unshift(session);
      saveAllSessions();
    }
    return session || null;
  }

  async function createNewSession(ctx, closeCurrent = true) {
    if (closeCurrent && currentSession && currentSession.status === "active" && currentSession.messages?.length) {
      currentSession.status = "closed";
      currentSession.updatedAt = Date.now();
    }
    const targetCtx = ctx || currentContext;
    const session = {
      id: `cs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: targetCtx?.label || "Nouvelle discussion",
      contextKey: targetCtx?.key || "general",
      contextLabel: targetCtx?.label || "Discussion",
      status: "active",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: []
    };
    allSessions.unshift(session);
    currentSession = session;
    history = currentSession.messages;
    clearedDisplaySessions.delete(session.id);
    await saveAllSessions();
    closeSessionsDrawer();
    updateSessionUI();
    renderHistory();
    const input = document.getElementById("context-chat-input");
    if (input) input.focus();
    return session;
  }

  async function closeCurrentSession() {
    if (!currentSession || currentSession.status === "closed") return;
    currentSession.status = "closed";
    currentSession.updatedAt = Date.now();
    await saveAllSessions();
    updateSessionUI();
    renderSessionsList();
  }

  async function deleteSession(id) {
    const idx = allSessions.findIndex((s) => s.id === id);
    if (idx === -1) return;
    allSessions.splice(idx, 1);
    await saveAllSessions({ allowEmpty: allSessions.length === 0 });
    if (currentSession && currentSession.id === id) {
      currentSession = getActiveSessionForContext(currentContext, false);
      history = currentSession ? currentSession.messages : [];
      updateSessionUI();
      renderHistory();
    }
    renderSessionsList();
  }

  function selectSession(id) {
    const session = allSessions.find((s) => s.id === id);
    if (!session) return;
    currentSession = session;
    history = currentSession.messages;
    closeSessionsDrawer();
    updateSessionUI();
    renderHistory();
  }

  function formatSessionDate(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday = d.toDateString() === yesterday.toDateString();
    const timeStr = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    if (isToday) return `Aujourd’hui à ${timeStr}`;
    if (isYesterday) return `Hier à ${timeStr}`;
    return `${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} à ${timeStr}`;
  }

  function getFilteredSessions() {
    return allSessions.filter((s) => {
      if (sessionsFilter === "current") {
        return s.contextKey === (currentContext ? currentContext.key : activeKey);
      }
      if (sessionsFilter === "active") {
        return s.status === "active";
      }
      if (sessionsFilter === "closed") {
        return s.status === "closed";
      }
      return true;
    });
  }

  function renderSessionsList() {
    const container = document.getElementById("context-chat-sessions-list");
    if (!container) return;
    container.replaceChildren();

    const filtered = getFilteredSessions();
    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "context-chat-sessions-empty";
      empty.textContent = sessionsFilter === "current"
        ? "Aucune session pour cette page."
        : (sessionsFilter === "closed" ? "Aucune session fermée." : (sessionsFilter === "active" ? "Aucune session en cours." : "Aucune session enregistrée."));
      container.appendChild(empty);
      return;
    }

    for (const s of filtered) {
      const isCurrent = currentSession && currentSession.id === s.id;
      const card = document.createElement("div");
      card.className = `context-chat-session-item ${isCurrent ? "is-current" : ""}`;
      card.dataset.id = s.id;

      const count = s.messages ? s.messages.length : 0;
      const countText = `${count} message${count > 1 ? "s" : ""}`;
      const dateText = formatSessionDate(s.updatedAt || s.createdAt);

      const body = document.createElement("div");
      body.className = "context-chat-session-item-body";

      const header = document.createElement("div");
      header.className = "context-chat-session-item-header";

      const title = document.createElement("span");
      title.className = "context-chat-session-item-title";
      title.textContent = s.title || "Discussion";

      const badge = document.createElement("span");
      badge.className = `context-chat-item-badge ${s.status === "closed" ? "is-closed" : "is-active"}`;
      badge.textContent = s.status === "closed" ? "Fermée" : "En cours";

      header.appendChild(title);
      header.appendChild(badge);

      const meta = document.createElement("div");
      meta.className = "context-chat-session-item-meta";
      meta.innerHTML = `<span class="context-chat-session-item-context">${EM_COMMON.escapeHtml ? EM_COMMON.escapeHtml(s.contextLabel || "Général") : (s.contextLabel || "Général")}</span><span class="context-chat-session-item-dot">·</span><span>${dateText}</span><span class="context-chat-session-item-dot">·</span><span>${countText}</span>`;

      body.appendChild(header);
      body.appendChild(meta);

      body.addEventListener("click", () => {
        selectSession(s.id);
      });

      const actions = document.createElement("div");
      actions.className = "context-chat-session-item-actions";

      if (s.status === "active") {
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "context-chat-session-item-btn btn-close-session";
        closeBtn.title = "Clôturer cette session";
        closeBtn.setAttribute("aria-label", "Clôturer la session");
        closeBtn.textContent = "🔒";
        closeBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          s.status = "closed";
          s.updatedAt = Date.now();
          await saveAllSessions();
          if (currentSession && currentSession.id === s.id) {
            updateSessionUI();
          }
          renderSessionsList();
        });
        actions.appendChild(closeBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "context-chat-session-item-btn btn-delete-session";
      delBtn.title = "Supprimer définitivement";
      delBtn.setAttribute("aria-label", "Supprimer la session");
      delBtn.textContent = "🗑";
      delBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (confirm("Supprimer cette session et ses messages ?")) {
          await deleteSession(s.id);
        }
      });
      actions.appendChild(delBtn);

      card.appendChild(body);
      card.appendChild(actions);
      container.appendChild(card);
    }
  }

  function syncClearViewVisibility() {
    const clearBtn = document.getElementById("context-chat-clear-view");
    if (clearBtn) clearBtn.hidden = sessionsDrawerOpen;
  }

  function toggleSessionsDrawer() {
    const drawer = document.getElementById("context-chat-sessions-drawer");
    const btn = document.getElementById("context-chat-toggle-sessions");
    if (!drawer) return;
    sessionsDrawerOpen = !sessionsDrawerOpen;
    drawer.hidden = !sessionsDrawerOpen;
    if (btn) btn.classList.toggle("is-active", sessionsDrawerOpen);
    syncClearViewVisibility();
    if (sessionsDrawerOpen) {
      renderSessionsList();
    }
  }

  function closeSessionsDrawer() {
    const drawer = document.getElementById("context-chat-sessions-drawer");
    const btn = document.getElementById("context-chat-toggle-sessions");
    if (!drawer) return;
    sessionsDrawerOpen = false;
    drawer.hidden = true;
    if (btn) btn.classList.remove("is-active");
    syncClearViewVisibility();
  }

  function updateSessionUI() {
    const badge = document.getElementById("context-chat-session-badge");
    const closedNotice = document.getElementById("context-chat-closed-notice");
    const form = document.getElementById("context-chat-form");
    const actionsSlot = document.getElementById("context-chat-session-actions-slot");
    const clearBtn = document.getElementById("context-chat-clear-view");
    const barCloseBtn = document.getElementById("context-chat-bar-close-session");
    const countBtn = document.getElementById("context-chat-sessions-count-btn");

    if (!currentSession) return;
    const isClosed = currentSession.status === "closed";
    const hasMsgs = Boolean(currentSession.messages && currentSession.messages.length > 0);

    if (countBtn) {
      const ctxKey = currentContext?.key || currentSession.contextKey;
      const ctxCount = allSessions.filter((s) => s.contextKey === ctxKey && (s.messages?.length || 0) > 0).length;
      countBtn.textContent = ctxCount > 0 ? `Sessions (${ctxCount})` : "Sessions";
    }

    if (barCloseBtn) {
      barCloseBtn.hidden = isClosed || !hasMsgs;
    }

    if (badge) {
      badge.textContent = isClosed ? "Fermée · Consultation" : "Session en cours";
      badge.className = `context-chat-session-badge ${isClosed ? "is-closed" : "is-active"}`;
    }

    if (closedNotice) {
      closedNotice.hidden = !isClosed;
    }

    if (form) {
      form.style.display = isClosed ? "none" : "flex";
    }

    if (clearBtn) {
      clearBtn.hidden = sessionsDrawerOpen;
      const isCleared = clearedDisplaySessions.has(currentSession.id);
      clearBtn.title = isCleared
        ? "Réafficher les messages masqués"
        : "Effacer l’affichage (conserve l’historique)";
      clearBtn.style.opacity = isCleared ? "1" : ".7";
    }

    if (actionsSlot) {
      actionsSlot.replaceChildren();
      if (!isClosed) {
        if (currentSession.messages && currentSession.messages.length > 0) {
          const closeBtn = document.createElement("button");
          closeBtn.type = "button";
          closeBtn.className = "context-chat-btn-link";
          closeBtn.textContent = "🔒 Clôturer la session";
          closeBtn.title = "Figer cette discussion en consultation seule";
          closeBtn.addEventListener("click", () => {
            closeCurrentSession();
          });
          actionsSlot.appendChild(closeBtn);
        } else {
          const span = document.createElement("span");
          span.textContent = "Contexte de la page inclus";
          actionsSlot.appendChild(span);
        }
      } else {
        const span = document.createElement("span");
        span.textContent = "Discussion en lecture seule";
        actionsSlot.appendChild(span);
      }
    }
  }

  function renderHistory() {
    const list = document.getElementById("context-chat-messages");
    if (!list) return;
    list.replaceChildren();

    if (!currentSession) return;

    // Suppression uniquement côté affichage si demandée
    if (clearedDisplaySessions.has(currentSession.id)) {
      const banner = document.createElement("div");
      banner.className = "context-chat-cleared-banner";
      const msgCount = currentSession.messages ? currentSession.messages.length : 0;
      banner.innerHTML = `
        <div class="context-chat-cleared-icon">🧹</div>
        <div class="context-chat-cleared-title">Affichage effacé</div>
        <div class="context-chat-cleared-text">
          La discussion a été effacée de l’écran.<br>
          L’historique complet (${msgCount} message${msgCount > 1 ? "s" : ""}) reste conservé dans la session.
        </div>
        <button type="button" class="context-chat-btn-restore" id="context-chat-btn-restore">↺ Réafficher la discussion</button>
      `;
      banner.querySelector("#context-chat-btn-restore").addEventListener("click", () => {
        clearedDisplaySessions.delete(currentSession.id);
        updateSessionUI();
        renderHistory();
      });
      list.appendChild(banner);
      return;
    }

    const msgs = currentSession.messages || [];
    if (!msgs.length) {
      const empty = document.createElement("p");
      empty.className = "context-chat-empty";
      empty.textContent = currentSession.status === "closed"
        ? "Cette session est terminée et ne contient aucun message."
        : "Pose ta question : je tiens compte de la page que tu consultes.";
      list.appendChild(empty);
      return;
    }

    for (const item of msgs) {
      const message = document.createElement("div");
      message.className = `context-chat-message ${item.role === "user" ? "is-user" : "is-assistant"}`;
      if (item.role === "user") {
        message.textContent = item.text;
      } else {
        message.classList.add("markdown-body");
        if (typeof EM_COMMON !== "undefined" && typeof EM_COMMON.renderAiText === "function") {
          EM_COMMON.renderAiText(message, item.text);
        } else {
          message.textContent = item.text;
        }
        if (typeof window.EM_READER_CONTEXT?.decorateMessage === "function") {
          try { window.EM_READER_CONTEXT.decorateMessage(message); } catch (_) { /* ignore */ }
        }
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "msg-copy-btn";
        copyBtn.title = "Copier la réponse";
        copyBtn.setAttribute("aria-label", "Copier la réponse");
        copyBtn.textContent = "📋";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(item.text);
            copyBtn.textContent = "✅";
            setTimeout(() => { copyBtn.textContent = "📋"; }, 1200);
          } catch (_) {
            EM_COMMON.toast("Impossible de copier ⚠️");
          }
        });
        message.appendChild(copyBtn);
        if (Array.isArray(item.sources) && item.sources.length && window.EM_RAG?.renderSourcesElement) {
          const sourcesEl = window.EM_RAG.renderSourcesElement(item.sources, item.ragMode || null);
          if (sourcesEl) message.appendChild(sourcesEl);
        }
        if (Array.isArray(item.webSources) && item.webSources.length && window.EM_GEMINI?.renderWebSourcesElement) {
          const webEl = window.EM_GEMINI.renderWebSourcesElement(item.webSources, item.searchQueries || []);
          if (webEl) message.appendChild(webEl);
        }
        const metaLabel = item.modelLabel || [item.providerLabel, item.model].filter(Boolean).join(" · ");
        if (metaLabel) {
          const metaEl = document.createElement("div");
          metaEl.className = "context-chat-message-meta";
          metaEl.textContent = item.fallbackFrom ? `Modèle : ${metaLabel} (bascule auto)` : `Modèle : ${metaLabel}`;
          message.appendChild(metaEl);
        }
      }
      list.appendChild(message);
    }
    list.scrollTop = list.scrollHeight;
  }

  function renderSuggestions(items) {
    const list = document.getElementById("context-chat-suggestion-list");
    if (!list) return;
    list.replaceChildren();
    for (const text of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "context-chat-suggestion";
      button.textContent = text;
      button.addEventListener("click", async () => {
        if (currentSession && currentSession.status === "closed") {
          await createNewSession(currentContext);
        }
        const input = document.getElementById("context-chat-input");
        if (!input) return;
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      });
      list.appendChild(button);
    }
  }

  async function regenerateContextSuggestions(ctx) {
    if (!ctx || suggestionsBusy) return;
    suggestionsBusy = true;
    const button = document.getElementById("context-chat-regenerate");
    if (button) button.disabled = true;
    try {
      const fullCtx = Array.isArray(ctx.blocks) ? ctx : await context({ includeBlocks: true, includeSchedule: true });
      const settingKey = `context_ai_suggestions::${fullCtx.key}`;
      const existing = await EM_DB.getSetting(settingKey, []);
      const recentHistory = (currentSession ? currentSession.messages : [])
        .filter((item) => item.role === "user")
        .slice(-10)
        .map((item) => ({ text: item.text }));
      const suggestions = await EM_AI.generateSuggestions({
        blocks: fullCtx.blocks,
        history: recentHistory,
        existing: Array.isArray(existing) ? existing : [],
        count: 5,
        cacheKey: `suggestions::${fullCtx.key}`,
      });
      if (suggestions.length) {
        await EM_DB.setSetting(settingKey, suggestions);
        renderSuggestions(suggestions);
      }
    } catch (_) {
      /* La génération reste optionnelle : les suggestions ne bloquent pas le chat. */
    } finally {
      suggestionsBusy = false;
      if (button) button.disabled = false;
    }
  }

  async function selectContext(ctx, createSession = false) {
    currentContext = ctx;
    const labelEl = document.getElementById("context-chat-label");
    if (labelEl) labelEl.textContent = ctx.label;
    if (ctx.key !== activeKey) {
      activeKey = ctx.key;
      await loadAllSessions();
      currentSession = getActiveSessionForContext(ctx, createSession);
      history = currentSession ? currentSession.messages : [];
      updateSessionUI();
      renderHistory();
    } else if (!currentSession) {
      await loadAllSessions();
      currentSession = getActiveSessionForContext(ctx, createSession);
      history = currentSession ? currentSession.messages : [];
      updateSessionUI();
      renderHistory();
    } else {
      updateSessionUI();
    }
    const settingKey = `context_ai_suggestions::${ctx.key}`;
    const stored = await EM_DB.getSetting(settingKey, []);
    renderSuggestions(Array.isArray(stored) ? stored : []);
    if (!Array.isArray(stored) || !stored.length) regenerateContextSuggestions(ctx);
  }

  async function send() {
    if (currentSession && currentSession.status === "closed") {
      const statusEl = document.getElementById("context-chat-status");
      if (statusEl) statusEl.textContent = "Cette session est clôturée (consultation seule). Démarre une nouvelle discussion pour poser une question.";
      return;
    }
    const input = document.getElementById("context-chat-input");
    const voiceStatusEl = document.getElementById("context-chat-voice-status");
    if (dictation?.isActive()) {
      dictation.stop({ immediate: true, silent: true });
    }
    if (voiceStatusEl && !voiceStatusEl.textContent.startsWith("⚠️")) {
      voiceStatusEl.textContent = "";
    }
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    const button = document.getElementById("context-chat-send");
    const mic = document.getElementById("context-chat-mic");
    const micWasDisabled = mic.disabled;
    const status = document.getElementById("context-chat-status");
    button.disabled = true;
    mic.disabled = true;
    input.disabled = true;
    status.textContent = "Préparation du contexte…";
    let ctx;
    let ragSources = [];
    let ragMode = null;
    try {
      const page = location.pathname.split("/").pop();
      const includeSchedule = page === "planning.html" || needsScheduleContext(text);
      const useRag = (ragScope === "subject" || ragScope === "all") && window.EM_RAG && typeof window.EM_RAG.search === "function";
      ctx = await context({ includeBlocks: !useRag, includeSchedule });
      await selectContext(ctx, true); // crée la session si nécessaire car l'utilisateur envoie un message

      // Titrage automatique dès la première question
      if (currentSession && (!currentSession.messages.length || currentSession.title === ctx.label || currentSession.title === "Nouvelle discussion")) {
        currentSession.title = text.length > 40 ? text.slice(0, 38) + "…" : text;
      }
      if (!currentSession) { busy = false; button.disabled = false; mic.disabled = micWasDisabled; input.disabled = false; return; }

      let contextBlocks = Array.isArray(ctx.blocks) ? ctx.blocks : [];
      if (useRag) {
        status.textContent = "Recherche dans les cours (RAG)…";
        const slug = ragScope === "subject" ? currentPageSlug() : null;
        const effectiveScope = ragScope === "subject" && slug ? "subject" : "all";
        const sem = typeof window !== "undefined" && window.EM_WORKSPACE?.getActiveSemesterSync?.();
        const scopeLabel = effectiveScope === "subject" ? (ctx.label || slug) : (sem ? `Tout le ${sem.code || sem.label}` : "Tout le semestre");
        try {
          const ragRes = await window.EM_RAG.search({ query: text, scope: effectiveScope, slug, topK: 8 });
          ragMode = ragRes.mode || "bm25";
          ragSources = window.EM_RAG.compactSources(ragRes.results || []);
          contextBlocks = [window.EM_RAG.buildRagContextBlock(ragRes.results || [], scopeLabel, ragMode)];
        } catch (ragErr) {
          // Si le serveur local ou l'index RAG est indisponible, on bascule proprement sur le contexte normal
          console.warn("EducMaths RAG indisponible, repli sur le contexte direct :", ragErr);
          ctx = await context({ includeBlocks: true, includeSchedule });
          contextBlocks = Array.isArray(ctx.blocks) ? ctx.blocks : [];
        }
      }

      clearedDisplaySessions.delete(currentSession.id);
      const prior = currentSession.messages.slice(-16).map((item) => ({ role: item.role, content: item.text }));
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      currentSession.messages.push({ role: "user", text, timestamp: Date.now() });
      currentSession.updatedAt = Date.now();
      history = currentSession.messages;
      renderHistory();
      status.textContent = "Réponse en cours…";
      const chatIntro = typeof window !== "undefined" && window.EM_WORKSPACE?.buildAiSystemIntro
        ? window.EM_WORKSPACE.buildAiSystemIntro("context-chat")
        : "Tu es un assistant pédagogique. ";
      const scheduleRule = includeSchedule
        ? "Pour l'emploi du temps, ne propose pas de travail pendant les créneaux occupés. "
        : "Ne mentionne ni la date du jour, ni la semaine, ni l'emploi du temps sauf si la question porte explicitement dessus. ";
      const systemPrompt = chatIntro
        + "Réponds en français avec clarté et rigueur. "
        + "Va directement à la réponse : pas de « Bonjour », pas de « En tant qu'assistant pédagogique », ni de formule de politesse répétitive en introduction ou conclusion. "
        + "Adapte la longueur à la question (explique en détail quand on te demande d'approfondir une notion, reste concis sinon). "
        + (webSearchEnabled
          ? "Appuie-toi d'abord sur le contexte transmis ; si une information manque ou est peu détaillée dans le cours, complète-la avec la recherche Google en précisant brièvement ce qui vient du web. "
          : "Utilise le contexte transmis et indique si une information manque. ")
        + (ctx.systemAddon ? `${ctx.systemAddon} ` : "")
        + scheduleRule
        + (EM_COMMON.READER_FORMAT_INSTRUCTION || EM_COMMON.LATEX_INSTRUCTION);
      const result = await EM_AI.callAI({
        system: systemPrompt,
        messages: [...prior, { role: "user", content: [...contextBlocks, { type: "text", text }] }],
        maxTokens: 8000,
        useSearchGrounding: webSearchEnabled,
        cacheKey: `context-chat::${ctx.key}::${ragScope}${webSearchEnabled ? "::web" : ""}`,
      });
      const modelLabel = [result.providerLabel, result.model].filter(Boolean).join(" · ") || result.model || result.providerLabel || "";
      const assistantEntry = {
        role: "assistant",
        text: result.truncated ? `${result.text}\n\n> La réponse a atteint la limite de sortie. Demande à l'assistant de continuer.` : result.text,
        timestamp: Date.now(),
      };
      if (modelLabel) {
        assistantEntry.model = result.model || "";
        assistantEntry.providerLabel = result.providerLabel || "";
        assistantEntry.modelLabel = modelLabel;
        if (result.fallbackFrom) assistantEntry.fallbackFrom = result.fallbackFrom;
      }
      if (ragSources.length) {
        assistantEntry.sources = ragSources;
        assistantEntry.ragMode = ragMode;
      }
      if (Array.isArray(result.webSources) && result.webSources.length) {
        assistantEntry.webSources = result.webSources;
        if (Array.isArray(result.searchQueries) && result.searchQueries.length) {
          assistantEntry.searchQueries = result.searchQueries;
        }
      }
      currentSession.messages.push(assistantEntry);
      currentSession.updatedAt = Date.now();
      history = currentSession.messages;
      await saveAllSessions();
      renderHistory();
      updateSessionUI();
      regenerateContextSuggestions(ctx);
      status.textContent = "";
    } catch (err) {
      if (currentSession && currentSession.messages[currentSession.messages.length - 1]?.role === "user" && currentSession.messages[currentSession.messages.length - 1].text === text) {
        currentSession.messages.pop();
        history = currentSession.messages;
      }
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      renderHistory();
      status.textContent = `Échec : ${err.message} Réessaie ou vérifie les réglages IA.`;
    } finally {
      busy = false;
      button.disabled = false;
      mic.disabled = micWasDisabled;
      input.disabled = false;
      if (!document.getElementById("context-chat-panel").hidden) {
        try { await selectContext(await context({ includeBlocks: false }), true); } catch (_) { /* L'erreur sera affichée au prochain envoi. */ }
        input.focus();
      }
    }
  }

  function isAssistantPage() {
    const seg = location.pathname.split("/").filter(Boolean).pop() || "";
    return seg === "assistant.html";
  }

  function init() {
    if (document.querySelector(".context-chat-root, .context-chat")) return;
    const root = document.createElement("div");
    root.className = "context-chat context-chat-root";
    root.innerHTML = `<div class="context-chat-backdrop" hidden></div>
      <button type="button" class="context-chat-launcher" aria-expanded="false" aria-controls="context-chat-panel" aria-label="Ouvrir l’assistant IA" title="Assistant IA"><svg class="context-chat-bot-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v3"/><circle cx="12" cy="3" r="1"/><rect x="4" y="7" width="16" height="12" rx="4"/><path d="M2 12h2M20 12h2"/><circle cx="9.2" cy="12.8" r="1.2" fill="currentColor" stroke="none"/><circle cx="14.8" cy="12.8" r="1.2" fill="currentColor" stroke="none"/><path d="M9.5 16h5"/></svg><span class="context-chat-sr">Assistant IA</span></button>
      <section class="context-chat-panel" id="context-chat-panel" aria-label="Assistant IA contextuel" hidden>
        <header class="context-chat-header">
          <div class="context-chat-header-main">
            <button type="button" class="context-chat-nav-btn" id="context-chat-toggle-sessions" aria-label="Historique des conversations" title="Historique des conversations">
              <svg class="context-chat-history-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="3"></rect>
                <line x1="15" y1="3" x2="15" y2="21"></line>
              </svg>
            </button>
            <div class="context-chat-header-text">
              <div class="context-chat-title-row">
                <strong class="context-chat-brand-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v3"/><rect x="4" y="7" width="16" height="12" rx="4"/><circle cx="9.2" cy="12.8" r="1.2" fill="currentColor" stroke="none"/><circle cx="14.8" cy="12.8" r="1.2" fill="currentColor" stroke="none"/><path d="M9.5 16h5"/></svg> Assistant IA</strong>
              </div>
              <div id="context-chat-label">Chargement du contexte…</div>
            </div>
          </div>
          <div class="context-chat-header-actions">
            <button type="button" class="context-chat-close" aria-label="Fermer l’assistant">×</button>
          </div>
        </header>

        <div class="context-chat-inline-bar" id="context-chat-quick-session-bar">
          <div class="context-chat-inline-left">
            <button type="button" class="context-chat-inline-count-btn" id="context-chat-sessions-count-btn" title="Ouvrir l’historique des sessions">Sessions</button>
            <span class="context-chat-session-badge" id="context-chat-session-badge">Session en cours</span>
          </div>
          <div class="context-chat-inline-right">
            <button type="button" class="context-chat-inline-btn is-close" id="context-chat-bar-close-session" title="Clôturer la session en cours (consultation seule)" hidden>🔒 Clôturer</button>
            <button type="button" class="context-chat-inline-icon-btn" id="context-chat-clear-view" aria-label="Effacer l’affichage de la discussion" title="Effacer l’affichage (conserve l’historique)">🧹</button>
            <button type="button" class="context-chat-btn-new-session" id="context-chat-bar-new-session">+ Nouvelle session</button>
          </div>
        </div>

        <div class="context-chat-sessions-drawer" id="context-chat-sessions-drawer" hidden>
          <div class="context-chat-sessions-drawer-header">
            <div class="context-chat-sessions-drawer-title">Sessions de discussion</div>
            <button type="button" class="context-chat-btn-new-session" id="context-chat-btn-new-session">+ Nouvelle session</button>
          </div>
          <div class="context-chat-sessions-filter">
            <button type="button" class="context-chat-filter-btn is-active" data-filter="all">Toutes</button>
            <button type="button" class="context-chat-filter-btn" data-filter="current">Cette page</button>
            <button type="button" class="context-chat-filter-btn" data-filter="active">En cours</button>
            <button type="button" class="context-chat-filter-btn" data-filter="closed">Closes</button>
          </div>
          <div class="context-chat-sessions-backup-bar">
            <button type="button" class="context-chat-backup-btn" id="context-chat-backup-save" title="Enregistrer sur disque (data/chat_backups/) et télécharger un fichier JSON">💾 Sauvegarder</button>
            <label class="context-chat-backup-btn" title="Restaurer ou fusionner des sessions depuis un fichier JSON">
              📂 Importer
              <input type="file" id="context-chat-backup-import" accept=".json" hidden />
            </label>
          </div>
          <div class="context-chat-sessions-list" id="context-chat-sessions-list"></div>
        </div>

        <div class="context-chat-body" id="context-chat-body">
          <div class="context-chat-messages" id="context-chat-messages" aria-live="polite"></div>
          <div class="context-chat-dock">
            <div class="context-chat-suggestions" id="context-chat-suggestions">
              <div class="context-chat-suggestions-head">
                <div class="context-chat-suggestions-title">
                  <button type="button" id="context-chat-suggestions-toggle" aria-expanded="true" aria-controls="context-chat-suggestion-list" title="Replier les suggestions">▾</button>
                  <span>Suggestions</span>
                </div>
                <button type="button" id="context-chat-regenerate">↻ Affiner</button>
              </div>
              <div class="context-chat-suggestion-list" id="context-chat-suggestion-list"></div>
            </div>
            <div class="context-chat-scope-bar">
              <label for="context-chat-rag-scope" class="context-chat-scope-label">Portée :</label>
              <select id="context-chat-rag-scope" class="context-chat-scope-select" aria-label="Portée du contexte">
                <option value="course">📄 Page / cours actuel</option>
                <option value="subject">📚 Cette matière (RAG)</option>
                <option value="all">🌐 Tout le semestre (RAG)</option>
              </select>
              <label class="context-chat-web-toggle" title="Compléter les réponses avec Google Search Grounding (Gemini)">
                <input type="checkbox" id="context-chat-web-search" />
                <span>🌐 Web</span>
              </label>
            </div>
            <div class="context-chat-status" id="context-chat-status" role="status"></div>
            <div class="context-chat-closed-notice" id="context-chat-closed-notice" hidden>
              <div class="context-chat-closed-notice-text">
                🔒 <strong>Session terminée</strong> : Cette discussion est en consultation seule.
              </div>
              <button type="button" class="context-chat-btn-resume" id="context-chat-new-from-closed">+ Nouvelle discussion</button>
            </div>
            <form class="assistant-composer context-chat-form" id="context-chat-form">
              <label class="context-chat-sr" for="context-chat-input">Votre question</label>
              <textarea id="context-chat-input" rows="1" placeholder="Pose ta question…"></textarea>
              <div class="assistant-composer-bar">
                <div class="assistant-composer-left">
                  <select id="context-chat-language" class="composer-lang-select" aria-label="Langue de la dictée" title="Langue de la dictée">
                    <option value="fr-FR">FR</option>
                    <option value="en-US">EN</option>
                    <option value="ar-SA">AR</option>
                  </select>
                </div>
                <div class="assistant-composer-right">
                  <button type="button" class="composer-icon-btn" id="context-chat-mic" aria-label="Activer la dictée" title="Dicter" aria-pressed="false">🎙</button>
                  <button type="submit" class="composer-send-btn" id="context-chat-send" aria-label="Envoyer la question" title="Envoyer (Entrée)">➔</button>
                </div>
              </div>
            </form>
            <div class="context-chat-voice-status" id="context-chat-voice-status" role="status"></div>
            <div class="context-chat-footer">
              <div class="context-chat-footer-left">
                <span id="context-chat-session-actions-slot"></span>
              </div>
              <a href="assistant.html">Assistant IA ↗</a> · <a href="reglages.html">Réglages</a>
            </div>
          </div>
        </div>
      </section>`;
    document.body.appendChild(root);
    const backdrop = root.querySelector(".context-chat-backdrop");
    const launcher = root.querySelector(".context-chat-launcher");
    const panel = root.querySelector(".context-chat-panel");
    const input = document.getElementById("context-chat-input");
    const resizeInput = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
    };
    const getDraftKey = () => {
      const p = new URLSearchParams(location.search);
      const ctxKey = [p.get("slug"), p.get("id")].filter(Boolean).join("::");
      return `context_chat_draft::${location.pathname}${ctxKey ? "::" + ctxKey : ""}`;
    };
    try { input.value = sessionStorage.getItem(getDraftKey()) || ""; } catch (_) { /* Stockage indisponible. */ }
    input.addEventListener("input", () => {
      resizeInput();
      try { const k = getDraftKey(); if (input.value) sessionStorage.setItem(k, input.value); else sessionStorage.removeItem(k); } catch (_) { /* ignore */ }
    });
    dictation = createDictation(input, document.getElementById("context-chat-mic"), document.getElementById("context-chat-language"), document.getElementById("context-chat-voice-status"));

    // Gestion du repli des suggestions
    const suggestionsBlock = document.getElementById("context-chat-suggestions");
    const suggestionsToggle = document.getElementById("context-chat-suggestions-toggle");
    const setSuggestionsCollapsed = (collapsed) => {
      suggestionsBlock.classList.toggle("is-collapsed", collapsed);
      suggestionsToggle.textContent = collapsed ? "▸" : "▾";
      suggestionsToggle.setAttribute("aria-expanded", String(!collapsed));
      suggestionsToggle.title = collapsed ? "Afficher les suggestions" : "Replier les suggestions";
      try { localStorage.setItem("em_context_suggestions_collapsed", collapsed ? "1" : "0"); } catch (_) { /* ignore */ }
    };
    let suggestionsCollapsed = true;
    try { suggestionsCollapsed = (localStorage.getItem("em_context_suggestions_collapsed") || "1") === "1"; } catch (_) { /* default: compact */ }
    setSuggestionsCollapsed(suggestionsCollapsed);
    suggestionsToggle.addEventListener("click", () => {
      setSuggestionsCollapsed(!suggestionsBlock.classList.contains("is-collapsed"));
    });

    // Bascule du tiroir des sessions
    document.getElementById("context-chat-toggle-sessions")?.addEventListener("click", () => {
      toggleSessionsDrawer();
    });
    document.getElementById("context-chat-sessions-count-btn")?.addEventListener("click", () => {
      toggleSessionsDrawer();
    });

    // Boutons de nouvelle session & clôture rapide
    document.getElementById("context-chat-btn-new-session")?.addEventListener("click", () => {
      createNewSession(currentContext);
    });
    document.getElementById("context-chat-bar-new-session")?.addEventListener("click", () => {
      createNewSession(currentContext);
    });
    document.getElementById("context-chat-bar-close-session")?.addEventListener("click", () => {
      closeCurrentSession();
    });
    document.getElementById("context-chat-new-from-closed")?.addEventListener("click", () => {
      createNewSession(currentContext);
    });

    // Sauvegarde et import local des sessions (localStorage + disque + export JSON)
    document.getElementById("context-chat-backup-save")?.addEventListener("click", async () => {
      writeLocalBackupSessions(allSessions);
      const srv = await pushSessionsBackupToServer(allSessions, { allowEmpty: allSessions.length === 0 });
      downloadSessionsBackupFile(allSessions);
      const detail = srv?.ok ? " (navigateur, serveur local et JSON)" : " (navigateur et fichier JSON)";
      window.EM_COMMON?.toast?.(`${allSessions.length} session(s) sauvegardée(s)${detail} ✅`, 4000);
    });
    document.getElementById("context-chat-backup-import")?.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.sessions) ? parsed.sessions : null);
        if (!Array.isArray(list)) throw new Error("Format de sauvegarde invalide.");
        const before = allSessions.length;
        allSessions = mergeSessionBackups(allSessions, list);
        await saveAllSessions();
        renderSessionsList();
        const added = Math.max(0, allSessions.length - before);
        window.EM_COMMON?.toast?.(`Sauvegarde importée : ${list.length} lue(s), ${added} nouvelle(s) ✅`, 4000);
      } catch (err) {
        window.EM_COMMON?.toast?.(`⚠️ Import impossible : ${err?.message || err}`, 5000);
      }
    });

    // Bouton effacer l'affichage (uniquement côté affichage)
    document.getElementById("context-chat-clear-view")?.addEventListener("click", () => {
      if (!currentSession) return;
      if (clearedDisplaySessions.has(currentSession.id)) {
        clearedDisplaySessions.delete(currentSession.id);
      } else {
        clearedDisplaySessions.add(currentSession.id);
      }
      updateSessionUI();
      renderHistory();
    });

    // Filtres du tiroir des sessions
    root.querySelectorAll(".context-chat-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        root.querySelectorAll(".context-chat-filter-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        sessionsFilter = btn.dataset.filter || "all";
        renderSessionsList();
      });
    });

    const scopeSelect = document.getElementById("context-chat-rag-scope");
    if (scopeSelect) {
      syncRagScopeControl();
      scopeSelect.addEventListener("change", () => {
        ragScope = scopeSelect.value || "course";
      });
    }
    const webSearchInput = document.getElementById("context-chat-web-search");
    if (webSearchInput) {
      EM_DB.getSetting("gemini_search_grounding", false).then((val) => {
        webSearchEnabled = Boolean(val);
        webSearchInput.checked = webSearchEnabled;
      }).catch(() => {});
      webSearchInput.addEventListener("change", () => {
        webSearchEnabled = Boolean(webSearchInput.checked);
        EM_DB.setSetting("gemini_search_grounding", webSearchEnabled).catch(() => {});
      });
    }
    let hasHistoryEntry = false;
    let skipNextPopState = false;
    const close = (opts = {}) => {
      const fromPopState = Boolean(opts && opts.fromPopState);
      dictation.stop();
      panel.hidden = true;
      if (backdrop) backdrop.hidden = true;
      root.classList.remove("is-open");
      document.body?.classList?.remove("em-context-chat-open");
      launcher.setAttribute("aria-expanded", "false");
      if (!fromPopState && hasHistoryEntry) {
        const ownsEntry = Boolean(window.history?.state?.emContextChat === "open");
        hasHistoryEntry = false;
        if (ownsEntry && typeof window.history.back === "function") {
          skipNextPopState = true;
          try { window.history.back(); } catch (_) { skipNextPopState = false; }
        }
      } else if (fromPopState) {
        hasHistoryEntry = false;
      }
      launcher.focus();
    };
    const openPanel = async () => {
      if (!panel.hidden) return;
      panel.hidden = false;
      if (backdrop) backdrop.hidden = false;
      root.classList.add("is-open");
      document.body?.classList?.add("em-context-chat-open");
      launcher.setAttribute("aria-expanded", "true");
      if (window.history && typeof window.history.pushState === "function" && window.history.state?.emContextChat !== "open") {
        try {
          window.history.pushState({ ...(window.history.state || {}), emContextChat: "open" }, "", location.href);
          hasHistoryEntry = true;
        } catch (_) { /* ignore */ }
      }
      syncRagScopeControl();
      resizeInput();
      try { await selectContext(await context({ includeBlocks: false }), true); } catch (err) { document.getElementById("context-chat-status").textContent = err.message; }
      document.getElementById("context-chat-input").focus();
    };
    launcher.addEventListener("click", async () => {
      if (!panel.hidden) { close(); return; }
      await openPanel();
    });
    if (backdrop) backdrop.addEventListener("click", () => close());
    window.EM_CONTEXT_CHAT.openPanel = openPanel;
    window.EM_CONTEXT_CHAT.closePanel = close;
    root.querySelector(".context-chat-close").addEventListener("click", () => close());
    window.addEventListener("popstate", (event) => {
      if (skipNextPopState) {
        skipNextPopState = false;
        event.stopImmediatePropagation?.();
        return;
      }
      if (!panel.hidden && hasHistoryEntry) {
        event.stopImmediatePropagation?.();
        if (sessionsDrawerOpen) {
          closeSessionsDrawer();
          try {
            window.history.pushState({ ...(window.history.state || {}), emContextChat: "open" }, "", location.href);
            hasHistoryEntry = true;
          } catch (_) {
            close({ fromPopState: true });
          }
          return;
        }
        close({ fromPopState: true });
      }
    }, true);
    document.getElementById("context-chat-regenerate").addEventListener("click", async () => {
      try { await regenerateContextSuggestions(await context()); } catch (_) { /* Les erreurs restent optionnelles. */ }
    });
    root.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); send(); });
    root.querySelector("textarea").addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); } });
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !panel.hidden) {
        if (sessionsDrawerOpen) closeSessionsDrawer();
        else close();
      }
    });
    let weekRangeObserver = null;
    const attachWeekRangeObserver = () => {
      if (weekRangeObserver) {
        weekRangeObserver.disconnect();
        weekRangeObserver = null;
      }
      const weekRange = document.getElementById("week-range");
      if (weekRange) {
        weekRangeObserver = new MutationObserver(async () => {
          if (panel.hidden || busy) return;
          try { await selectContext(await context({ includeBlocks: false })); } catch (_) { /* L'erreur sera affichée au prochain envoi. */ }
        });
        weekRangeObserver.observe(weekRange, { childList: true, characterData: true, subtree: true });
      }
    };
    const syncVisibilityForPage = () => {
      const hiddenOnPage = isAssistantPage();
      root.hidden = hiddenOnPage;
      if (hiddenOnPage && !panel.hidden) {
        dictation.stop();
        panel.hidden = true;
        if (backdrop) backdrop.hidden = true;
        root.classList.remove("is-open");
        document.body?.classList?.remove("em-context-chat-open");
        launcher.setAttribute("aria-expanded", "false");
        if (!window.history?.state?.emContextChat) hasHistoryEntry = false;
      }
    };
    syncVisibilityForPage();
    attachWeekRangeObserver();
    const refreshOnContextNavigation = async () => {
      if (hasHistoryEntry && window.history?.state?.emContextChat !== "open") {
        hasHistoryEntry = false;
      }
      syncVisibilityForPage();
      attachWeekRangeObserver();
      syncRagScopeControl();
      if (root.hidden) return;
      try {
        input.value = sessionStorage.getItem(getDraftKey()) || "";
        resizeInput();
      } catch (_) { /* ignore */ }
      if (panel.hidden || busy) return;
      try { await selectContext(await context({ includeBlocks: false })); } catch (_) { /* L'erreur sera affichée au prochain envoi. */ }
    };
    document.addEventListener("em:subjectchange", refreshOnContextNavigation);
    document.addEventListener("em:coursechange", refreshOnContextNavigation);
    document.addEventListener("em:pagechange", refreshOnContextNavigation);
  }
  async function createSessionForContext({ contextKey, contextLabel, title, closePrevious = true } = {}) {
    const key = contextKey || currentContext?.key || "general";
    const label = contextLabel || currentContext?.label || "Discussion";
    if (closePrevious) {
      const prev = allSessions.find((s) => s.contextKey === key && s.status === "active");
      if (prev && Array.isArray(prev.messages) && prev.messages.length) {
        prev.status = "closed";
        prev.updatedAt = Date.now();
      }
    }
    const session = {
      id: `cs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: title || label || "Nouvelle discussion",
      contextKey: key,
      contextLabel: label,
      status: "active",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    allSessions.unshift(session);
    await saveAllSessions();
    if (currentContext && currentContext.key === key) {
      currentSession = session;
      history = session.messages;
      clearedDisplaySessions.delete(session.id);
      updateSessionUI();
      renderHistory();
    }
    renderSessionsList();
    return session;
  }

  function getSessions() {
    return allSessions;
  }

  function getSessionsForContext(contextKey) {
    return allSessions
      .filter((s) => s.contextKey === contextKey)
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  }

  function getActiveSession(contextKey) {
    return allSessions.find((s) => s.contextKey === contextKey && s.status === "active") || null;
  }

  function getSessionById(id) {
    return allSessions.find((s) => s.id === id) || null;
  }

  async function upsertSession(session) {
    if (!session || !session.id) return null;
    const idx = allSessions.findIndex((s) => s.id === session.id);
    if (idx === -1) allSessions.unshift(session);
    else allSessions[idx] = session;
    await saveAllSessions();
    if (currentSession && currentSession.id === session.id) {
      currentSession = session;
      history = session.messages || [];
      updateSessionUI();
    }
    renderSessionsList();
    return session;
  }

  async function closeSession(id) {
    const s = allSessions.find((item) => item.id === id);
    if (!s || s.status === "closed") return s || null;
    s.status = "closed";
    s.updatedAt = Date.now();
    await saveAllSessions();
    if (currentSession && currentSession.id === id) {
      updateSessionUI();
    }
    renderSessionsList();
    return s;
  }

  async function deleteSessionById(id) {
    await deleteSession(id);
    return true;
  }

  async function backupSessions() {
    writeLocalBackupSessions(allSessions);
    const srv = await pushSessionsBackupToServer(allSessions, { allowEmpty: allSessions.length === 0 });
    downloadSessionsBackupFile(allSessions);
    return { count: allSessions.length, serverOk: Boolean(srv?.ok) };
  }

  async function importSessionsFromList(list) {
    if (!Array.isArray(list)) throw new Error("Format de sauvegarde invalide.");
    const before = allSessions.length;
    allSessions = mergeSessionBackups(allSessions, list);
    await saveAllSessions();
    renderSessionsList();
    return {
      read: list.length,
      added: Math.max(0, allSessions.length - before),
      total: allSessions.length,
    };
  }

  function autoTitleFromText(text, fallback = "Nouvelle discussion") {
    const clean = String(text || "").trim().replace(/\s+/g, " ");
    if (!clean) return fallback;
    return clean.length > 40 ? clean.slice(0, 38) + "…" : clean;
  }

  function createInlineSessionsUI(options) {
    const {
      container,
      contextKey,
      contextLabel,
      defaultFilter = "current",
      getCurrentSession = () => null,
      isViewCleared = () => false,
      onSelectSession = () => {},
      onNewSession = () => {},
      onCloseSession = () => {},
      onDeleteSession = () => {},
      onToggleClearView = null,
    } = options || {};
    if (!container) return null;

    let filter = defaultFilter;
    let drawerOpen = false;

    const root = document.createElement("div");
    root.className = "em-inline-sessions";
    root.innerHTML = `
      <div class="em-inline-sessions-bar">
        <div class="em-inline-sessions-bar-left">
          <button type="button" class="context-chat-nav-btn em-is-toggle" aria-expanded="false" aria-label="Sessions de discussion" title="Historique des sessions">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="3"></rect>
              <line x1="15" y1="3" x2="15" y2="21"></line>
            </svg>
          </button>
          <span class="em-is-count-label">Sessions</span>
          <span class="context-chat-session-badge em-is-badge is-active">Session en cours</span>
        </div>
        <div class="em-inline-sessions-bar-right">
          <button type="button" class="btn sm ghost em-is-close-btn" title="Clôturer la session active en consultation seule" hidden>🔒 Clôturer</button>
          ${onToggleClearView ? `<button type="button" class="context-chat-header-btn em-is-clear-btn" aria-label="Effacer l’affichage" title="Effacer l’affichage (conserve l’historique)">🧹</button>` : ""}
          <button type="button" class="context-chat-btn-new-session em-is-new-btn">+ Nouvelle session</button>
        </div>
      </div>
      <div class="em-inline-sessions-drawer" hidden>
        <div class="context-chat-sessions-filter">
          <button type="button" class="context-chat-filter-btn" data-is-filter="current">Ce contexte</button>
          <button type="button" class="context-chat-filter-btn" data-is-filter="all">Toutes</button>
          <button type="button" class="context-chat-filter-btn" data-is-filter="active">En cours</button>
          <button type="button" class="context-chat-filter-btn" data-is-filter="closed">Closes</button>
        </div>
        <div class="context-chat-sessions-backup-bar">
          <button type="button" class="context-chat-backup-btn em-is-backup-save" title="Enregistrer sur disque (data/chat_backups/) et télécharger un fichier JSON">💾 Sauvegarder</button>
          <label class="context-chat-backup-btn" title="Restaurer ou fusionner des sessions depuis un fichier JSON">
            📂 Importer
            <input type="file" class="em-is-backup-import" accept=".json" hidden />
          </label>
        </div>
        <div class="context-chat-sessions-list em-is-list"></div>
      </div>
    `;
    container.replaceChildren(root);

    const toggleBtn = root.querySelector(".em-is-toggle");
    const badgeEl = root.querySelector(".em-is-badge");
    const countLabelEl = root.querySelector(".em-is-count-label");
    const closeBtn = root.querySelector(".em-is-close-btn");
    const clearBtn = root.querySelector(".em-is-clear-btn");
    const newBtn = root.querySelector(".em-is-new-btn");
    const drawer = root.querySelector(".em-inline-sessions-drawer");
    const listEl = root.querySelector(".em-is-list");
    const filterBtns = root.querySelectorAll("[data-is-filter]");
    const backupSaveBtn = root.querySelector(".em-is-backup-save");
    const backupImportInput = root.querySelector(".em-is-backup-import");

    function syncFilterButtons() {
      filterBtns.forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.isFilter === filter);
      });
    }

    function getFiltered() {
      const sorted = [...allSessions].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
      return sorted.filter((s) => {
        if (filter === "current") return s.contextKey === contextKey;
        if (filter === "active") return s.status === "active";
        if (filter === "closed") return s.status === "closed";
        return true;
      });
    }

    function renderList() {
      listEl.replaceChildren();
      const filtered = getFiltered();
      if (!filtered.length) {
        const empty = document.createElement("div");
        empty.className = "context-chat-sessions-empty";
        empty.textContent = filter === "current"
          ? "Aucune session pour ce contexte."
          : (filter === "closed" ? "Aucune session fermée." : (filter === "active" ? "Aucune session en cours." : "Aucune session enregistrée."));
        listEl.appendChild(empty);
        return;
      }
      const active = getCurrentSession();
      for (const s of filtered) {
        const isCurrent = active && active.id === s.id;
        const card = document.createElement("div");
        card.className = `context-chat-session-item ${isCurrent ? "is-current" : ""}`;
        card.dataset.id = s.id;

        const body = document.createElement("div");
        body.className = "context-chat-session-item-body";

        const header = document.createElement("div");
        header.className = "context-chat-session-item-header";

        const title = document.createElement("span");
        title.className = "context-chat-session-item-title";
        title.textContent = s.title || s.contextLabel || "Discussion";

        const badge = document.createElement("span");
        badge.className = `context-chat-item-badge ${s.status === "closed" ? "is-closed" : "is-active"}`;
        badge.textContent = s.status === "closed" ? "Fermée" : "En cours";

        header.appendChild(title);
        header.appendChild(badge);

        const count = Array.isArray(s.messages) ? s.messages.length : 0;
        const meta = document.createElement("div");
        meta.className = "context-chat-session-item-meta";
        const ctxSpan = document.createElement("span");
        ctxSpan.className = "context-chat-session-item-context";
        ctxSpan.textContent = s.contextLabel || contextLabel || "Général";
        const dot1 = document.createElement("span");
        dot1.className = "context-chat-session-item-dot";
        dot1.textContent = "·";
        const dateSpan = document.createElement("span");
        dateSpan.textContent = formatSessionDate(s.updatedAt || s.createdAt);
        const dot2 = document.createElement("span");
        dot2.className = "context-chat-session-item-dot";
        dot2.textContent = "·";
        const countSpan = document.createElement("span");
        countSpan.textContent = `${count} message${count > 1 ? "s" : ""}`;
        meta.append(ctxSpan, dot1, dateSpan, dot2, countSpan);

        body.append(header, meta);
        body.addEventListener("click", () => {
          setDrawerOpen(false);
          onSelectSession(s);
        });

        const actions = document.createElement("div");
        actions.className = "context-chat-session-item-actions";

        if (s.status === "active") {
          const itemCloseBtn = document.createElement("button");
          itemCloseBtn.type = "button";
          itemCloseBtn.className = "context-chat-session-item-btn btn-close-session";
          itemCloseBtn.title = "Clôturer cette session";
          itemCloseBtn.setAttribute("aria-label", "Clôturer la session");
          itemCloseBtn.textContent = "🔒";
          itemCloseBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            await onCloseSession(s.id);
            update();
          });
          actions.appendChild(itemCloseBtn);
        }

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "context-chat-session-item-btn btn-delete-session";
        delBtn.title = "Supprimer définitivement";
        delBtn.setAttribute("aria-label", "Supprimer la session");
        delBtn.textContent = "🗑";
        delBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (confirm("Supprimer cette session et ses messages ?")) {
            await onDeleteSession(s.id);
            update();
          }
        });
        actions.appendChild(delBtn);

        card.append(body, actions);
        listEl.appendChild(card);
      }
    }

    function positionDrawer() {
      const bar = root.querySelector(".em-inline-sessions-bar");
      if (!bar) return;
      const topPx = bar.offsetTop + bar.offsetHeight;
      if (topPx > 0) drawer.style.top = `${topPx}px`;
    }

    function setDrawerOpen(open) {
      drawerOpen = Boolean(open);
      drawer.hidden = !drawerOpen;
      toggleBtn.classList.toggle("is-active", drawerOpen);
      toggleBtn.setAttribute("aria-expanded", String(drawerOpen));
      if (drawerOpen) {
        positionDrawer();
        syncFilterButtons();
        renderList();
      }
    }

    const onInlineKeydown = (e) => {
      if (e.key === "Escape" && drawerOpen) {
        e.preventDefault();
        setDrawerOpen(false);
      }
    };
    const onInlineResize = () => {
      if (drawerOpen) positionDrawer();
    };
    document.addEventListener("keydown", onInlineKeydown);
    window.addEventListener("resize", onInlineResize);

    function update() {
      const ctxCount = allSessions.filter((s) => s.contextKey === contextKey && (s.messages?.length || 0) > 0).length;
      countLabelEl.textContent = ctxCount > 0 ? `Sessions (${ctxCount})` : "Sessions";
      const cur = getCurrentSession();
      const isClosed = Boolean(cur && cur.status === "closed");
      badgeEl.textContent = isClosed ? "Fermée · Consultation" : "Session en cours";
      badgeEl.className = `context-chat-session-badge em-is-badge ${isClosed ? "is-closed" : "is-active"}`;
      const canClose = Boolean(cur && cur.status === "active" && (cur.messages?.length || 0) > 0);
      closeBtn.hidden = !canClose;
      if (clearBtn) {
        const cleared = Boolean(cur && isViewCleared(cur.id));
        clearBtn.title = cleared ? "Réafficher les messages masqués" : "Effacer l’affichage (conserve l’historique)";
        clearBtn.style.opacity = cleared ? "1" : ".7";
        clearBtn.hidden = !cur || !(cur.messages?.length || 0);
      }
      if (drawerOpen) renderList();
    }

    toggleBtn.addEventListener("click", () => setDrawerOpen(!drawerOpen));
    newBtn.addEventListener("click", async () => {
      setDrawerOpen(false);
      await onNewSession();
      update();
    });
    closeBtn.addEventListener("click", async () => {
      const cur = getCurrentSession();
      if (!cur) return;
      await onCloseSession(cur.id);
      update();
    });
    if (clearBtn && onToggleClearView) {
      clearBtn.addEventListener("click", () => {
        onToggleClearView();
        update();
      });
    }
    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        filter = btn.dataset.isFilter || "current";
        syncFilterButtons();
        renderList();
      });
    });
    backupSaveBtn.addEventListener("click", async () => {
      const res = await backupSessions();
      const detail = res.serverOk ? " (navigateur, serveur local et JSON)" : " (navigateur et fichier JSON)";
      window.EM_COMMON?.toast?.(`${res.count} session(s) sauvegardée(s)${detail} ✅`, 4000);
    });
    backupImportInput.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.sessions) ? parsed.sessions : null);
        const res = await importSessionsFromList(list);
        update();
        window.EM_COMMON?.toast?.(`Sauvegarde importée : ${res.read} lue(s), ${res.added} nouvelle(s) ✅`, 4000);
      } catch (err) {
        window.EM_COMMON?.toast?.(`⚠️ Import impossible : ${err?.message || err}`, 5000);
      }
    });

    syncFilterButtons();
    update();
    return {
      update,
      setDrawerOpen,
      isDrawerOpen: () => drawerOpen,
      destroy: () => {
        document.removeEventListener("keydown", onInlineKeydown);
        window.removeEventListener("resize", onInlineResize);
        root.remove();
      },
    };
  }

  window.EM_CONTEXT_CHAT = {
    context,
    needsScheduleContext,
    createDictation,
    loadAllSessions,
    saveAllSessions,
    createNewSession,
    getSessions,
    getSessionsForContext,
    getActiveSession,
    getSessionById,
    createSessionForContext,
    upsertSession,
    closeSession,
    deleteSessionById,
    formatSessionDate,
    autoTitleFromText,
    backupSessions,
    importSessionsFromList,
    createInlineSessionsUI,
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
