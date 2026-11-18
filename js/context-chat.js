/* Assistant contextuel disponible sans quitter la page courante. */
(function () {
  const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven"];
  let busy = false;
  let suggestionsBusy = false;
  let activeKey = "";
  let history = [];
  let dictation = null;

  async function buildScheduleContextForChat(options = {}) {
    if (typeof EM_DATE.buildFullScheduleContext === "function") {
      return EM_DATE.buildFullScheduleContext(options);
    }
    const weeks = options.weeks || [];
    const tdGroup = (options.tdGroup || "").trim();
    const langGroup = (options.langGroup || "").trim();
    const start = await EM_DATE.getWeekGridStart();
    let text = "Emploi du temps complet du semestre :\n";
    for (let index = 0; index < weeks.length; index++) {
      text += `\nSemaine ${index + 1} :\n`;
      for (const slot of weeks[index].slots || []) {
        for (let dayIndex = 0; dayIndex < DAYS.length; dayIndex++) {
          const day = DAYS[dayIndex];
          const entries = (slot.entries?.[day] || []).filter((entry) => {
            const value = entry.trim();
            if (!value || value.toLowerCase() === "pause") return false;
            const td = /^GRPTD\s*(\d)/i.exec(value);
            const lang = /^G\s*(\d{1,2})\s*(?:ANG|FR)\b/i.exec(value);
            return (!td || !tdGroup || td[1] === tdGroup) && (!lang || !langGroup || lang[1] === langGroup);
          });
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
      button.textContent = "🎙 Dicter";
      button.setAttribute("aria-pressed", "false");
      if (!status.textContent.startsWith("⚠️")) status.textContent = "Dictée arrêtée. Tu peux modifier le texte avant de l’envoyer.";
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
      if (!active || stopping) { finish(); return; }
      if (Date.now() - startedAt >= 3000) attempts = 0;
      if (++attempts > 20) {
        status.textContent = "⚠️ La dictée s’est interrompue. Vérifie ta connexion puis reprends.";
        finish();
        return;
      }
      status.textContent = "Relance du micro…";
      setTimeout(() => {
        if (!active || stopping) return;
        try { recognizer.start(); status.textContent = "Dictée en cours…"; }
        catch (_) { status.textContent = "⚠️ Le micro n’a pas pu redémarrer. Reprends la dictée."; finish(); }
      }, Date.now() - startedAt < 1000 ? 300 : 0);
    };
    const stop = () => {
      if (!active || stopping) return;
      stopping = true;
      status.textContent = "Arrêt du micro…";
      try { recognizer.stop(); } catch (_) { finish(); }
    };
    button.addEventListener("click", () => {
      if (active) { stop(); return; }
      active = true;
      stopping = false;
      attempts = 0;
      recognizer.lang = language.value;
      input.readOnly = true;
      language.disabled = true;
      button.textContent = "⏹ Arrêter";
      button.setAttribute("aria-pressed", "true");
      status.textContent = "Dictée en cours…";
      try { recognizer.start(); } catch (_) { status.textContent = "⚠️ Impossible de démarrer le micro."; finish(); }
    });
    return { isActive: () => active || stopping, stop };
  }

  async function context() {
    const page = location.pathname.split("/").pop();
    const params = new URLSearchParams(location.search);
    if (page === "planning.html") {
      const weeks = await EM_DB.getScheduleWeeks();
      const index = Number(document.getElementById("week-select")?.value || 0);
      const week = weeks[index];
      const tdGroup = document.getElementById("my-group-select")?.value || "";
      const langGroup = document.getElementById("my-lang-group-select")?.value || "";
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
      const scheduleWeeks = await EM_DB.getScheduleWeeks();
      blocks.push({ type: "text", text: await buildScheduleContextForChat({ weeks: scheduleWeeks }) });
      return { key: course ? `cours::${slug}::${courseId}` : `matiere::${slug}`, label: course ? `${subject.shortName || subject.name} · ${course.title}` : subject.name, blocks };
    }
    const scheduleWeeks = await EM_DB.getScheduleWeeks();
    return { key: "general", label: "Contexte général", blocks: [{ type: "text", text: await buildScheduleContextForChat({ weeks: scheduleWeeks }) }] };
  }

  function renderHistory() {
    const list = document.getElementById("context-chat-messages");
    list.replaceChildren();
    if (!history.length) {
      const empty = document.createElement("p");
      empty.className = "context-chat-empty";
      empty.textContent = "Pose ta question : je tiens compte de la page que tu consultes.";
      list.appendChild(empty);
    }
    for (const item of history) {
      const message = document.createElement("div");
      message.className = `context-chat-message ${item.role === "user" ? "is-user" : "is-assistant"}`;
      if (item.role === "user") message.textContent = item.text;
      else { message.classList.add("markdown-body"); EM_COMMON.renderAiText(message, item.text); }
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
      button.addEventListener("click", () => {
        const input = document.getElementById("context-chat-input");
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
    button.disabled = true;
    try {
      const settingKey = `context_ai_suggestions::${ctx.key}`;
      const existing = await EM_DB.getSetting(settingKey, []);
      const recentHistory = history
        .filter((item) => item.role === "user")
        .slice(-10)
        .map((item) => ({ text: item.text }));
      const suggestions = await EM_AI.generateSuggestions({
        blocks: ctx.blocks,
        history: recentHistory,
        existing: Array.isArray(existing) ? existing : [],
        count: 5,
        cacheKey: `suggestions::${ctx.key}`,
      });
      if (suggestions.length) {
        await EM_DB.setSetting(settingKey, suggestions);
        renderSuggestions(suggestions);
      }
    } catch (_) {
      /* La génération reste optionnelle : les suggestions ne bloquent pas le chat. */
    } finally {
      suggestionsBusy = false;
      button.disabled = false;
    }
  }

  async function selectContext(ctx) {
    document.getElementById("context-chat-label").textContent = ctx.label;
    if (ctx.key !== activeKey) {
      activeKey = ctx.key;
      history = await EM_DB.getSetting(`context_chat::${activeKey}`, []);
      if (!Array.isArray(history)) history = [];
      renderHistory();
    }
    const settingKey = `context_ai_suggestions::${ctx.key}`;
    const stored = await EM_DB.getSetting(settingKey, []);
    renderSuggestions(Array.isArray(stored) ? stored : []);
    if (!Array.isArray(stored) || !stored.length) regenerateContextSuggestions(ctx);
  }

  async function send() {
    const input = document.getElementById("context-chat-input");
    const text = input.value.trim();
    if (dictation?.isActive()) {
      document.getElementById("context-chat-voice-status").textContent = "Arrête la dictée avant d’envoyer ta question.";
      return;
    }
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
    try {
      ctx = await context();
      await selectContext(ctx);
      const prior = history.slice(-16).map((item) => ({ role: item.role, content: item.text }));
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      history.push({ role: "user", text });
      renderHistory();
      status.textContent = "Réponse en cours…";
      const result = await EM_AI.callAI({
        system: "Tu es un assistant pédagogique pour un étudiant ingénieur. Réponds en français avec clarté et rigueur. Utilise le contexte transmis et indique si une information manque. Pour l'emploi du temps, ne propose pas de travail pendant les créneaux occupés. " + EM_COMMON.LATEX_INSTRUCTION,
        messages: [...prior, { role: "user", content: [...ctx.blocks, { type: "text", text }] }],
        maxTokens: 8000,
        cacheKey: `context-chat::${ctx.key}`,
      });
      history.push({ role: "assistant", text: result.truncated ? `${result.text}\n\n> La réponse a atteint la limite de sortie. Demande à l'assistant de continuer.` : result.text });
      await EM_DB.setSetting(`context_chat::${ctx.key}`, history);
      renderHistory();
      regenerateContextSuggestions(ctx);
      status.textContent = "";
    } catch (err) {
      // Ne pas conserver une question sans réponse dans l'historique envoyé au modèle.
      if (ctx && history[history.length - 1]?.role === "user" && history[history.length - 1].text === text) history.pop();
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
        try { await selectContext(await context()); } catch (_) { /* L'erreur sera affichée au prochain envoi. */ }
        input.focus();
      }
    }
  }

  function init() {
    const root = document.createElement("div");
    root.className = "context-chat";
    root.innerHTML = `<button type="button" class="context-chat-launcher" aria-expanded="false" aria-controls="context-chat-panel">✦ <span>Assistant IA</span></button>
      <section class="context-chat-panel" id="context-chat-panel" aria-label="Assistant IA contextuel" hidden>
        <header class="context-chat-header"><div><strong>✦ Assistant IA</strong><div id="context-chat-label">Chargement du contexte…</div></div><button type="button" class="context-chat-close" aria-label="Fermer l’assistant">×</button></header>
        <div class="context-chat-messages" id="context-chat-messages" aria-live="polite"></div>
        <div class="context-chat-suggestions" id="context-chat-suggestions">
          <div class="context-chat-suggestions-head"><span>Suggestions</span><button type="button" id="context-chat-regenerate">↻ Affiner</button></div>
          <div class="context-chat-suggestion-list" id="context-chat-suggestion-list"></div>
        </div>
        <div class="context-chat-status" id="context-chat-status" role="status"></div>
        <div class="context-chat-voice"><select id="context-chat-language" aria-label="Langue de la dictée"><option value="fr-FR">🇫🇷 Français</option><option value="en-US">🇬🇧 English</option><option value="ar-SA">🇸🇦 العربية</option></select><button type="button" id="context-chat-mic" aria-pressed="false">🎙 Dicter</button><span id="context-chat-voice-status" role="status"></span></div>
        <form class="context-chat-form"><label class="context-chat-sr" for="context-chat-input">Votre question</label><textarea id="context-chat-input" rows="2" placeholder="Pose ta question…"></textarea><button type="submit" id="context-chat-send" aria-label="Envoyer la question">➤</button></form>
        <div class="context-chat-footer"><span>Contexte de la page inclus</span><a href="assistant.html">Réglages et assistant complet ↗</a></div>
      </section>`;
    document.body.appendChild(root);
    const launcher = root.querySelector(".context-chat-launcher");
    const panel = root.querySelector(".context-chat-panel");
    const input = document.getElementById("context-chat-input");
    const resizeInput = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
    };
    const draftKey = `context_chat_draft::${location.pathname}${location.search}`;
    try { input.value = sessionStorage.getItem(draftKey) || ""; } catch (_) { /* Stockage indisponible. */ }
    input.addEventListener("input", () => {
      resizeInput();
      try { if (input.value) sessionStorage.setItem(draftKey, input.value); else sessionStorage.removeItem(draftKey); } catch (_) { /* ignore */ }
    });
    dictation = createDictation(input, document.getElementById("context-chat-mic"), document.getElementById("context-chat-language"), document.getElementById("context-chat-voice-status"));
    const close = () => { dictation.stop(); panel.hidden = true; launcher.setAttribute("aria-expanded", "false"); launcher.focus(); };
    launcher.addEventListener("click", async () => {
      if (!panel.hidden) { close(); return; }
      panel.hidden = false;
      launcher.setAttribute("aria-expanded", "true");
      resizeInput();
      try { await selectContext(await context()); } catch (err) { document.getElementById("context-chat-status").textContent = err.message; }
      document.getElementById("context-chat-input").focus();
    });
    root.querySelector(".context-chat-close").addEventListener("click", close);
    document.getElementById("context-chat-regenerate").addEventListener("click", async () => {
      try { await regenerateContextSuggestions(await context()); } catch (_) { /* Les erreurs restent optionnelles. */ }
    });
    root.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); send(); });
    root.querySelector("textarea").addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); } });
    root.addEventListener("keydown", (event) => { if (event.key === "Escape" && !panel.hidden) close(); });
    const weekRange = document.getElementById("week-range");
    if (weekRange) {
      new MutationObserver(async () => {
        if (panel.hidden || busy) return;
        try { await selectContext(await context()); } catch (_) { /* L'erreur sera affichée au prochain envoi. */ }
      }).observe(weekRange, { childList: true, characterData: true, subtree: true });
    }
  }
  window.EM_CONTEXT_CHAT = { context, createDictation };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
