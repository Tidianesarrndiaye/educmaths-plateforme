/* ============================================================
   EducMaths — logique de la page Assistant IA
   ============================================================ */

(function () {
let MOUNT_SEQ = 0;

function isMathEntryAssistant(text) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.isHighlightedScheduleEntry) {
    return window.EM_WORKSPACE.isHighlightedScheduleEntry(text);
  }
  const low = text.toLowerCase();
  return ["bifurcation", "dérivées partielles", "optimisation stochastique", "edp"].some((k) => low.includes(k));
}

function updateProviderFieldsVisibility() {
  const provider = document.getElementById("s-provider").value;
  document.querySelectorAll("[data-provider-fields]").forEach((el) => {
    el.style.display = el.dataset.providerFields === provider ? "" : "none";
  });
}

async function loadSettings() {
  document.getElementById("s-provider").value = await EM_AI.getAIProvider();
  const aiAutoFallback = document.getElementById("s-ai-auto-fallback");
  if (aiAutoFallback && typeof EM_AI.getAutoFallbackEnabled === "function") {
    aiAutoFallback.checked = await EM_AI.getAutoFallbackEnabled();
  }
  document.getElementById("s-apikey").value = await EM_CLAUDE.claudeApiKey();
  document.getElementById("s-model").value = await EM_DB.getSetting("claude_model", EM_CLAUDE.DEFAULT_MODEL);
  document.getElementById("s-gemini-apikey").value = await EM_GEMINI.geminiApiKey();
  document.getElementById("s-gemini-model").value = await EM_DB.getSetting("gemini_model", EM_GEMINI.DEFAULT_MODEL);
  const geminiAudioInput = document.getElementById("s-gemini-audio-model");
  if (geminiAudioInput) {
    geminiAudioInput.value = await EM_DB.getSetting("gemini_audio_model", EM_GEMINI.DEFAULT_AUDIO_MODEL || "gemini-3.1-flash-lite");
  }
  const geminiHeavyInput = document.getElementById("s-gemini-heavy-model");
  if (geminiHeavyInput) {
    geminiHeavyInput.value = await EM_DB.getSetting("gemini_heavy_model", "");
  }
  const geminiAutoFallback = document.getElementById("s-gemini-auto-fallback");
  if (geminiAutoFallback) {
    geminiAutoFallback.checked = (await EM_DB.getSetting("gemini_auto_fallback", true)) !== false;
  }
  const geminiLiveModelInput = document.getElementById("s-gemini-live-model");
  if (geminiLiveModelInput) {
    geminiLiveModelInput.value = await EM_DB.getSetting("gemini_live_model", EM_GEMINI.DEFAULT_LIVE_MODEL || "gemini-transcribe-live-1");
  }
  const geminiLiveModeSelect = document.getElementById("s-gemini-live-mode");
  if (geminiLiveModeSelect) {
    geminiLiveModeSelect.value = await EM_DB.getSetting("gemini_live_mode", "smart");
  }
  document.getElementById("s-mistral-apikey").value = await EM_MISTRAL.mistralApiKey();
  document.getElementById("s-mistral-model").value = await EM_DB.getSetting("mistral_model", EM_MISTRAL.DEFAULT_MODEL);
  document.getElementById("s-nvidia-apikey").value = await EM_NVIDIA.nvidiaApiKey();
  document.getElementById("s-nvidia-model").value = await EM_DB.getSetting("nvidia_model", EM_NVIDIA.DEFAULT_MODEL);
  const nvidiaAsrInput = document.getElementById("s-nvidia-asr-model");
  if (nvidiaAsrInput) {
    nvidiaAsrInput.value = await EM_DB.getSetting("nvidia_asr_model", EM_NVIDIA.DEFAULT_ASR_MODEL || "openai/whisper-large-v3");
  }
  const groqKeyInput = document.getElementById("s-groq-apikey");
  if (groqKeyInput && window.EM_GROQ) {
    groqKeyInput.value = await EM_GROQ.groqApiKey();
  }
  const groqModelInput = document.getElementById("s-groq-model");
  if (groqModelInput && window.EM_GROQ) {
    groqModelInput.value = await EM_DB.getSetting("groq_model", EM_GROQ.DEFAULT_MODEL);
  }
  const groqAsrInput = document.getElementById("s-groq-asr-model");
  if (groqAsrInput && window.EM_GROQ) {
    groqAsrInput.value = await EM_DB.getSetting("groq_asr_model", EM_GROQ.DEFAULT_ASR_MODEL || "whisper-large-v3-turbo");
  }
  updateProviderFieldsVisibility();
  document.getElementById("s-semester-start").value = await EM_DATE.getSemesterStart();
  document.getElementById("s-td-count").value = await EM_DB.getSetting("default_td_slots", 3);
  await loadWorkspaceSettingsUI();
}

let draftGroupFilters = [];

function renderGroupFiltersEditor() {
  const box = document.getElementById("p-group-filters-list");
  if (!box) return;
  if (!draftGroupFilters.length) {
    box.innerHTML = '<div style="font-size:12px; color:var(--muted); margin-top:4px;">Aucun filtre de groupe configuré (tous les créneaux sont affichés).</div>';
    return;
  }
  box.innerHTML = draftGroupFilters.map((f, idx) => `
    <div class="group-filter-row" data-gf-idx="${idx}">
      <input type="text" data-gf-field="label" value="${EM_COMMON.escapeHtml(f.label || "")}" placeholder="Libellé (ex. TD/TP)" />
      <input type="text" data-gf-field="pattern" value="${EM_COMMON.escapeHtml(f.pattern || "")}" placeholder="Regex avec groupe (ex. ^TD\\s*(\\d))" />
      <input type="text" data-gf-field="options" value="${EM_COMMON.escapeHtml((f.options || []).map((o) => o.value ?? o).join(", "))}" placeholder="Options (ex. 1, 2, 3, A, B)" />
      <button type="button" class="btn sm danger" data-gf-remove="${idx}" title="Supprimer ce filtre">✕</button>
    </div>
  `).join("");
  box.querySelectorAll("[data-gf-idx]").forEach((row) => {
    const idx = Number(row.dataset.gfIdx);
    row.querySelectorAll("[data-gf-field]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const field = inp.dataset.gfField;
        if (field === "options") {
          draftGroupFilters[idx].options = inp.value
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
            .map((v) => ({ value: v, label: `Groupe ${v}` }));
        } else {
          draftGroupFilters[idx][field] = inp.value;
        }
      });
    });
  });
  box.querySelectorAll("[data-gf-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      draftGroupFilters.splice(Number(btn.dataset.gfRemove), 1);
      renderGroupFiltersEditor();
    });
  });
}

function fillProfileFormFields(profile) {
  if (!profile) return;
  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ""; };
  setVal("p-app-name", profile.appName || "EducMaths");
  setVal("p-student-name", profile.studentName || "");
  setVal("p-institution", profile.institution || "");
  setVal("p-institution-short", profile.institutionShort || "");
  setVal("p-level", profile.level || "");
  setVal("p-track", profile.track || "");
  setVal("p-domain-label", profile.domainLabel || "Général");
  setVal("p-edt-adapter", profile.edtAdapter || "generic");
  setVal("p-ai-persona", profile.aiPersona || "");
  setVal("p-highlight-keywords", (profile.highlightKeywords || []).join(", "));
  const presetSel = document.getElementById("p-preset");
  if (presetSel && window.EM_WORKSPACE?.BUILTIN_PROFILE_PRESETS) {
    presetSel.innerHTML = Object.values(window.EM_WORKSPACE.BUILTIN_PROFILE_PRESETS)
      .map((p) => `<option value="${EM_COMMON.escapeHtml(p.id)}">${EM_COMMON.escapeHtml(p.label)}</option>`)
      .join("");
    presetSel.value = window.EM_WORKSPACE.BUILTIN_PROFILE_PRESETS[profile.id] ? profile.id : "generique";
  }
  draftGroupFilters = JSON.parse(JSON.stringify(profile.groupFilters || []));
  renderGroupFiltersEditor();
}

async function renderSemestersListUI() {
  const box = document.getElementById("ws-semesters-list");
  if (!box || !window.EM_WORKSPACE) return;
  const semesters = await window.EM_WORKSPACE.getSemesters();
  const active = await window.EM_WORKSPACE.getActiveSemester();
  box.innerHTML = semesters.map((sem) => {
    const isActive = sem.id === active.id;
    return `
      <div class="workspace-item ${isActive ? "is-active" : ""}" data-sem-id="${EM_COMMON.escapeHtml(sem.id)}">
        <div class="workspace-item-main">
          <div class="workspace-item-title">
            <span>${EM_COMMON.escapeHtml(sem.label)} (${EM_COMMON.escapeHtml(sem.code)})</span>
            ${isActive ? '<span class="profile-badge is-primary">Actif</span>' : ""}
            ${sem.archived ? '<span class="profile-badge">📦 Archivé</span>' : ""}
          </div>
          <div class="workspace-item-meta">
            ${[sem.cycle, sem.academicYear, `Rentrée : ${sem.startDate || "—"}`, `Dossier : ${sem.libraryDir}/`].filter(Boolean).map(EM_COMMON.escapeHtml).join(" · ")}
          </div>
        </div>
        <div class="workspace-item-actions">
          ${!isActive ? `<button type="button" class="btn sm primary" data-sem-activate="${EM_COMMON.escapeHtml(sem.id)}">Activer</button>` : ""}
          <button type="button" class="btn sm" data-sem-archive="${EM_COMMON.escapeHtml(sem.id)}" data-sem-next-archived="${!sem.archived}">${sem.archived ? "Désarchiver" : "Archiver"}</button>
          ${semesters.length > 1 ? `<button type="button" class="btn sm danger" data-sem-delete="${EM_COMMON.escapeHtml(sem.id)}">Supprimer</button>` : ""}
        </div>
      </div>
    `;
  }).join("");

  box.querySelectorAll("[data-sem-activate]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await window.EM_WORKSPACE.switchSemester(btn.dataset.semActivate, { syncLibrary: true });
        await loadWorkspaceSettingsUI();
        await populateCourseSelect();
        EM_COMMON.toast("Semestre activé ✅");
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err.message}`, 5000);
      }
    });
  });
  box.querySelectorAll("[data-sem-archive]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const nextVal = btn.dataset.semNextArchived === "true";
        await window.EM_WORKSPACE.setSemesterArchived(btn.dataset.semArchive, nextVal);
        await loadWorkspaceSettingsUI();
        EM_COMMON.toast(nextVal ? "Semestre archivé 📦" : "Semestre désarchivé ✅");
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err.message}`, 5000);
      }
    });
  });
  box.querySelectorAll("[data-sem-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Supprimer ce semestre de la plateforme (les fichiers locaux sur disque ne sont pas supprimés) ?")) return;
      try {
        await window.EM_WORKSPACE.deleteSemester(btn.dataset.semDelete);
        await loadWorkspaceSettingsUI();
        await populateCourseSelect();
        EM_COMMON.toast("Semestre supprimé ✅");
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err.message}`, 5000);
      }
    });
  });
}

async function loadWorkspaceSettingsUI() {
  if (!window.EM_WORKSPACE) return;
  await window.EM_WORKSPACE.ensureInitialized();
  const sem = await window.EM_WORKSPACE.getActiveSemester();
  const profile = await window.EM_WORKSPACE.getProfile();
  const startLabel = document.getElementById("s-semester-start-label");
  if (startLabel) startLabel.textContent = `Date de rentrée (${sem.code || sem.label})`;
  const startInput = document.getElementById("s-semester-start");
  if (startInput && sem.startDate) startInput.value = sem.startDate;
  const ragDirLabel = document.getElementById("rag-library-dir-label");
  if (ragDirLabel) ragDirLabel.textContent = `${sem.libraryDir}/`;
  const ragAllOpt = document.getElementById("ctx-rag-all-opt");
  if (ragAllOpt) ragAllOpt.textContent = `🌐 Tout le ${sem.code || sem.label}`;
  await renderSemestersListUI();
  fillProfileFormFields(profile);
}
let isSavingSettings = false;

async function saveSettings() {
  if (isSavingSettings) return;
  isSavingSettings = true;
  const saveBtn = document.getElementById("save-settings-btn");
  const originalLabel = saveBtn ? saveBtn.textContent : "";
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Enregistrement…";
  }
  try {
    const entries = {
      ai_provider: document.getElementById("s-provider").value,
      claude_api_key: document.getElementById("s-apikey").value.trim(),
      claude_model: document.getElementById("s-model").value,
      gemini_api_key: document.getElementById("s-gemini-apikey").value.trim(),
      gemini_model: document.getElementById("s-gemini-model").value.trim() || EM_GEMINI.DEFAULT_MODEL,
      mistral_api_key: document.getElementById("s-mistral-apikey").value.trim(),
      mistral_model: document.getElementById("s-mistral-model").value.trim() || EM_MISTRAL.DEFAULT_MODEL,
      nvidia_api_key: document.getElementById("s-nvidia-apikey").value.trim(),
      nvidia_model: document.getElementById("s-nvidia-model").value.trim() || EM_NVIDIA.DEFAULT_MODEL,
      groq_api_key: document.getElementById("s-groq-apikey")?.value.trim() || "",
      groq_model: document.getElementById("s-groq-model")?.value.trim() || (window.EM_GROQ ? EM_GROQ.DEFAULT_MODEL : "openai/gpt-oss-120b"),
      semestre_start: document.getElementById("s-semester-start").value.trim() || EM_DATE.DEFAULT_SEMESTER_START,
      default_td_slots: Number(document.getElementById("s-td-count").value) || 3,
    };
    const geminiAudioInput = document.getElementById("s-gemini-audio-model");
    if (geminiAudioInput) {
      entries.gemini_audio_model = geminiAudioInput.value.trim() || EM_GEMINI.DEFAULT_AUDIO_MODEL || "gemini-3.1-flash-lite";
    }
    const geminiHeavyInput = document.getElementById("s-gemini-heavy-model");
    if (geminiHeavyInput) {
      entries.gemini_heavy_model = geminiHeavyInput.value.trim();
    }
    const geminiAutoFallback = document.getElementById("s-gemini-auto-fallback");
    if (geminiAutoFallback) {
      entries.gemini_auto_fallback = Boolean(geminiAutoFallback.checked);
    }
    const geminiLiveModelInput = document.getElementById("s-gemini-live-model");
    if (geminiLiveModelInput) {
      entries.gemini_live_model = geminiLiveModelInput.value.trim() || EM_GEMINI.DEFAULT_LIVE_MODEL || "gemini-transcribe-live-1";
    }
    const geminiLiveModeSelect = document.getElementById("s-gemini-live-mode");
    if (geminiLiveModeSelect) {
      entries.gemini_live_mode = geminiLiveModeSelect.value || "smart";
    }
    const nvidiaAsrInput = document.getElementById("s-nvidia-asr-model");
    if (nvidiaAsrInput) {
      entries.nvidia_asr_model = nvidiaAsrInput.value.trim() || EM_NVIDIA.DEFAULT_ASR_MODEL || "openai/whisper-large-v3";
    }
    const groqAsrInput = document.getElementById("s-groq-asr-model");
    if (groqAsrInput) {
      entries.groq_asr_model = groqAsrInput.value.trim() || (window.EM_GROQ ? EM_GROQ.DEFAULT_ASR_MODEL : "whisper-large-v3-turbo");
    }
    const aiAutoFallback = document.getElementById("s-ai-auto-fallback");
    if (aiAutoFallback) {
      entries.ai_auto_fallback = Boolean(aiAutoFallback.checked);
    }
    await EM_DB.setSettings(entries);
    if (window.EM_WORKSPACE) {
      const activeSem = await window.EM_WORKSPACE.getActiveSemester();
      if (activeSem && entries.semestre_start && activeSem.startDate !== entries.semestre_start) {
        await window.EM_WORKSPACE.updateSemester(activeSem.id, { startDate: entries.semestre_start });
      }
    }
    const keyUpdates = {
      claude: entries.claude_api_key,
      gemini: entries.gemini_api_key,
      mistral: entries.mistral_api_key,
      nvidia: entries.nvidia_api_key,
      groq: entries.groq_api_key,
    };
    const syncRes = typeof EM_COMMON.saveConfigLocalKeys === "function"
      ? await EM_COMMON.saveConfigLocalKeys(keyUpdates)
      : { ok: false, offline: true };
    if (typeof document !== "undefined") {
      document.dispatchEvent(new CustomEvent("em:apikeyschange"));
    }
    if (syncRes.cloud) {
      EM_COMMON.toast("Réglages et clés API enregistrés sur ton compte cloud ✅");
    } else if (syncRes.ok) {
      EM_COMMON.toast("Réglages enregistrés et clés synchronisées avec js/config.local.js ✅");
    } else if (syncRes.offline) {
      EM_COMMON.toast("Réglages enregistrés dans le navigateur (serveur local arrêté : js/config.local.js non mis à jour) ⚠️", 5000);
    } else {
      EM_COMMON.toast(`Réglages enregistrés, mais échec de synchro js/config.local.js : ${syncRes.error || "erreur"}`, 5000);
    }
  } catch (err) {
    EM_COMMON.toast("Échec de l'enregistrement des réglages : " + (err?.message || err), 5000);
  } finally {
    isSavingSettings = false;
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = originalLabel || "Enregistrer les réglages";
    }
  }
}

// Synchronisation bidirectionnelle avec js/config.local.js :
// - Enregistrer dans le navigateur écrit aussi les clés dans js/config.local.js via /api/config/keys.
// - Ce bouton "↻" (et "↻ Actualiser les clés") relit le fichier sur disque à jour sans cache
//   et aligne IndexedDB + le champ affiché.
const RELOAD_KEY_SETTING = { claude: "claude_api_key", gemini: "gemini_api_key", mistral: "mistral_api_key", nvidia: "nvidia_api_key", groq: "groq_api_key" };
const RELOAD_KEY_INPUT = { claude: "s-apikey", gemini: "s-gemini-apikey", mistral: "s-mistral-apikey", nvidia: "s-nvidia-apikey", groq: "s-groq-apikey" };
async function reloadKeyFromConfig(provider) {
  const fresh = typeof EM_COMMON.fetchConfigLocalKeys === "function"
    ? await EM_COMMON.fetchConfigLocalKeys()
    : { keys: window.EM_DEFAULT_KEYS || {} };
  const value = String(fresh.keys?.[provider] || "").trim();
  if (!value) {
    EM_COMMON.toast(`⚠️ Aucune clé ${provider} dans js/config.local.js`);
    return;
  }
  await EM_DB.setSetting(RELOAD_KEY_SETTING[provider], value);
  const input = document.getElementById(RELOAD_KEY_INPUT[provider]);
  if (input) input.value = value;
  document.dispatchEvent(new CustomEvent("em:apikeyschange"));
  EM_COMMON.toast(`Clé ${provider} synchronisée depuis js/config.local.js ✅`);
}

async function reloadAllKeysFromConfig() {
  const fresh = typeof EM_COMMON.fetchConfigLocalKeys === "function"
    ? await EM_COMMON.fetchConfigLocalKeys()
    : { ok: false, keys: window.EM_DEFAULT_KEYS || {} };
  const entries = {};
  const updated = [];
  for (const [provider, settingKey] of Object.entries(RELOAD_KEY_SETTING)) {
    const fileVal = String(fresh.keys?.[provider] || "").trim();
    const curVal = String((await EM_DB.getSetting(settingKey, "")) || "").trim();
    if (fileVal !== curVal) {
      entries[settingKey] = fileVal;
      updated.push(provider);
    }
    const input = document.getElementById(RELOAD_KEY_INPUT[provider]);
    if (input) input.value = fileVal;
  }
  if (Object.keys(entries).length) {
    await EM_DB.setSettings(entries);
    document.dispatchEvent(new CustomEvent("em:apikeyschange"));
    EM_COMMON.toast(`Clés synchronisées depuis js/config.local.js (${updated.join(", ")}) ✅`);
  } else {
    document.dispatchEvent(new CustomEvent("em:apikeyschange"));
    EM_COMMON.toast("Les clés sont déjà synchronisées avec js/config.local.js ✅");
  }
}

async function refreshApiKeyInputsFromDb() {
  for (const [provider, settingKey] of Object.entries(RELOAD_KEY_SETTING)) {
    const input = document.getElementById(RELOAD_KEY_INPUT[provider]);
    if (!input) continue;
    input.value = String((await EM_DB.getSetting(settingKey, "")) || "").trim();
  }
}

const CTX_SELECTION_STORAGE_KEY = "em_assistant_ctx_selection";
let ctxSubjectsCache = [];
let ctxSelection = { subjects: new Set(), courses: new Set() };
let ctxExpandedSubjects = new Set();
let ctxFilterText = "";
let ctxSelectionLoaded = false;

function loadCtxSelection() {
  if (ctxSelectionLoaded) return;
  ctxSelectionLoaded = true;
  try {
    const raw = localStorage.getItem(CTX_SELECTION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.subjects)) {
      ctxSelection.subjects = new Set(parsed.subjects.map((s) => String(s || "").trim()).filter(Boolean));
    }
    if (Array.isArray(parsed?.courses)) {
      ctxSelection.courses = new Set(parsed.courses.map((c) => String(c || "").trim()).filter(Boolean));
    }
  } catch (_) { /* ignore */ }
}

function saveCtxSelection() {
  try {
    localStorage.setItem(CTX_SELECTION_STORAGE_KEY, JSON.stringify({
      subjects: [...ctxSelection.subjects],
      courses: [...ctxSelection.courses],
    }));
  } catch (_) { /* ignore */ }
}

function pruneCtxSelection(subjects) {
  const validSlugs = new Set((subjects || []).map((s) => s.slug));
  const validCourseKeys = new Set();
  for (const s of subjects || []) {
    for (const c of s.courses || []) {
      validCourseKeys.add(`${s.slug}::${c.id}`);
    }
  }
  let changed = false;
  for (const slug of [...ctxSelection.subjects]) {
    if (!validSlugs.has(slug)) { ctxSelection.subjects.delete(slug); changed = true; }
  }
  for (const key of [...ctxSelection.courses]) {
    if (!validCourseKeys.has(key)) { ctxSelection.courses.delete(key); changed = true; }
  }
  for (const slug of [...ctxExpandedSubjects]) {
    if (!validSlugs.has(slug)) ctxExpandedSubjects.delete(slug);
  }
  if (changed) saveCtxSelection();
}

function getCtxSelectionSummary(subjects = ctxSubjectsCache) {
  const wholeSubjectSlugs = [];
  const wholeSubjects = [];
  const individualCourseItems = [];
  const allSelectedCourses = [];
  const ragRelPaths = [];
  const seenRelPaths = new Set();
  const seenCourseKeys = new Set();

  for (const s of subjects || []) {
    const courses = Array.isArray(s.courses) ? s.courses : [];
    const isWhole = ctxSelection.subjects.has(s.slug);
    if (isWhole) {
      wholeSubjectSlugs.push(s.slug);
      wholeSubjects.push(s);
      for (const c of courses) {
        const key = `${s.slug}::${c.id}`;
        if (!seenCourseKeys.has(key)) {
          seenCourseKeys.add(key);
          allSelectedCourses.push({ subject: s, course: c, fromWholeSubject: true });
        }
      }
      continue;
    }
    for (const c of courses) {
      const key = `${s.slug}::${c.id}`;
      if (ctxSelection.courses.has(key)) {
        const item = { subject: s, course: c, fromWholeSubject: false };
        individualCourseItems.push(item);
        if (!seenCourseKeys.has(key)) {
          seenCourseKeys.add(key);
          allSelectedCourses.push(item);
        }
        if (c.libraryFile && !seenRelPaths.has(c.libraryFile)) {
          seenRelPaths.add(c.libraryFile);
          ragRelPaths.push(c.libraryFile);
        }
      }
    }
  }

  let summaryLabel = "";
  if (wholeSubjects.length === 1 && !individualCourseItems.length) {
    summaryLabel = wholeSubjects[0].name || wholeSubjects[0].shortName || wholeSubjects[0].slug;
  } else if (!wholeSubjects.length && individualCourseItems.length === 1) {
    const { subject, course } = individualCourseItems[0];
    summaryLabel = `${subject.shortName || subject.name} — ${course.title}`;
  } else {
    const parts = [];
    if (wholeSubjects.length) parts.push(`${wholeSubjects.length} matière${wholeSubjects.length > 1 ? "s" : ""}`);
    if (individualCourseItems.length) parts.push(`${individualCourseItems.length} cours`);
    summaryLabel = parts.join(" · ");
  }

  return {
    wholeSubjectSlugs,
    wholeSubjects,
    individualCourseItems,
    allSelectedCourses,
    ragSlugs: wholeSubjectSlugs,
    ragRelPaths,
    hasSelection: wholeSubjectSlugs.length > 0 || individualCourseItems.length > 0,
    summaryLabel,
  };
}

function updateCtxSelectionUI() {
  const summary = getCtxSelectionSummary(ctxSubjectsCache);
  const countEl = document.getElementById("ctx-tree-count");
  const clearBtn = document.getElementById("ctx-tree-clear");
  const toggleAllBtn = document.getElementById("ctx-tree-toggle-all");
  const hintEl = document.getElementById("ctx-tree-hint");
  const ragScope = document.getElementById("ctx-rag-scope")?.value || "none";

  if (countEl) {
    if (summary.hasSelection) {
      countEl.hidden = false;
      const parts = [];
      if (summary.wholeSubjects.length) parts.push(`${summary.wholeSubjects.length} mat.`);
      if (summary.individualCourseItems.length) parts.push(`${summary.individualCourseItems.length} cours`);
      countEl.textContent = parts.join(" + ");
      countEl.title = summary.summaryLabel;
    } else {
      countEl.hidden = true;
    }
  }
  if (clearBtn) clearBtn.hidden = !summary.hasSelection;
  if (toggleAllBtn) {
    const expandable = ctxSubjectsCache.filter((s) => (s.courses || []).length > 0);
    const allOpen = expandable.length > 0 && expandable.every((s) => ctxExpandedSubjects.has(s.slug));
    toggleAllBtn.textContent = allOpen ? "⊟" : "⊞";
    toggleAllBtn.title = allOpen ? "Tout replier" : "Tout déplier";
    toggleAllBtn.setAttribute("aria-label", toggleAllBtn.title);
  }
  if (hintEl) {
    const tooManyForDirect = ragScope === "none" && (summary.wholeSubjects.length > 0 || summary.allSelectedCourses.length > 2);
    if (tooManyForDirect) {
      hintEl.hidden = false;
      hintEl.innerHTML = `<span>Sélection large (${EM_COMMON.escapeHtml(summary.summaryLabel)}) : active la recherche RAG pour interroger tous les supports sans dépasser la limite.</span><button type="button" class="ctx-tree-hint-btn" id="ctx-enable-rag-btn">Activer le RAG sur la sélection</button>`;
      hintEl.querySelector("#ctx-enable-rag-btn")?.addEventListener("click", () => {
        const ragSel = document.getElementById("ctx-rag-scope");
        if (ragSel) {
          ragSel.value = "subject";
          updateCtxSelectionUI();
        }
      });
    } else if (ragScope === "subject" && !summary.hasSelection) {
      hintEl.hidden = false;
      hintEl.textContent = "Aucune matière ni aucun cours coché : la recherche RAG portera sur tout le semestre actif.";
    } else {
      hintEl.hidden = true;
      hintEl.innerHTML = "";
    }
  }
}

function renderCtxTree() {
  const treeEl = document.getElementById("ctx-tree");
  if (!treeEl) return;
  const query = ctxFilterText.trim().toLowerCase();

  if (!ctxSubjectsCache.length) {
    treeEl.innerHTML = `<div class="ctx-tree-empty">Aucune matière disponible.</div>`;
    updateCtxSelectionUI();
    return;
  }

  let html = "";
  let visibleCount = 0;

  for (const s of ctxSubjectsCache) {
    const courses = Array.isArray(s.courses) ? s.courses : [];
    const subjectText = `${s.shortName || ""} ${s.name || ""}`.toLowerCase();
    const subjectMatches = !query || subjectText.includes(query);
    const matchingCourses = query && !subjectMatches
      ? courses.filter((c) => String(c.title || "").toLowerCase().includes(query))
      : courses;

    if (query && !subjectMatches && !matchingCourses.length) continue;
    visibleCount++;

    const isWhole = ctxSelection.subjects.has(s.slug);
    const checkedCourseCount = courses.reduce((n, c) => n + (ctxSelection.courses.has(`${s.slug}::${c.id}`) ? 1 : 0), 0);
    const isPartial = !isWhole && checkedCourseCount > 0;
    const isExpanded = (Boolean(query) && matchingCourses.length > 0) || ctxExpandedSubjects.has(s.slug);
    const hasCourses = matchingCourses.length > 0;
    const badgeText = isWhole
      ? `${courses.length || "✓"}`
      : (isPartial ? `${checkedCourseCount}/${courses.length}` : `${courses.length}`);

    html += `<div class="ctx-tree-group" role="treeitem" aria-expanded="${hasCourses ? String(isExpanded) : "false"}" data-subject-slug="${EM_COMMON.escapeHtml(s.slug)}">`;
    html += `<div class="ctx-tree-subject${isWhole || isPartial ? " is-selected" : ""}">`;
    html += `<button type="button" class="ctx-tree-toggle${hasCourses ? "" : " is-leaf"}" data-ctx-toggle="${EM_COMMON.escapeHtml(s.slug)}" aria-label="Plier ou déplier ${EM_COMMON.escapeHtml(s.name || s.shortName)}" aria-expanded="${String(isExpanded)}">${isExpanded ? "▾" : "▸"}</button>`;
    html += `<label class="ctx-tree-label" title="${EM_COMMON.escapeHtml(s.name || s.shortName)} (toute la matière)">`;
    html += `<input type="checkbox" data-ctx-subject="${EM_COMMON.escapeHtml(s.slug)}"${isWhole ? " checked" : ""} />`;
    html += `<span class="ctx-tree-dot" style="background:${EM_COMMON.escapeHtml(s.color || "var(--primary)")}"></span>`;
    html += `<span class="ctx-tree-name">${EM_COMMON.escapeHtml(s.shortName || s.name)}</span>`;
    html += `<span class="ctx-tree-badge">${EM_COMMON.escapeHtml(badgeText)}</span>`;
    html += `</label></div>`;

    if (hasCourses) {
      html += `<div class="ctx-tree-courses" role="group"${isExpanded ? "" : " hidden"}>`;
      for (const c of matchingCourses) {
        const key = `${s.slug}::${c.id}`;
        const isChecked = isWhole || ctxSelection.courses.has(key);
        html += `<label class="ctx-tree-course${isChecked ? " is-selected" : ""}" role="treeitem" title="${EM_COMMON.escapeHtml(s.shortName || s.name)} — ${EM_COMMON.escapeHtml(c.title)}">`;
        html += `<input type="checkbox" data-ctx-course-key="${EM_COMMON.escapeHtml(key)}" data-ctx-parent-slug="${EM_COMMON.escapeHtml(s.slug)}"${isChecked ? " checked" : ""} />`;
        html += `<span class="ctx-tree-name">${EM_COMMON.escapeHtml(c.title)}</span>`;
        html += `</label>`;
      }
      html += `</div>`;
    }
    html += `</div>`;
  }

  if (!visibleCount) {
    treeEl.innerHTML = `<div class="ctx-tree-empty">Aucun résultat pour « ${EM_COMMON.escapeHtml(ctxFilterText.trim())} ».</div>`;
    updateCtxSelectionUI();
    return;
  }

  treeEl.innerHTML = html;

  // Applique l'état indéterminé aux matières partiellement cochées
  treeEl.querySelectorAll("input[data-ctx-subject]").forEach((cb) => {
    const slug = cb.dataset.ctxSubject;
    const s = ctxSubjectsCache.find((item) => item.slug === slug);
    if (!s) return;
    const courses = Array.isArray(s.courses) ? s.courses : [];
    const isWhole = ctxSelection.subjects.has(s.slug);
    const checkedCount = courses.reduce((n, c) => n + (ctxSelection.courses.has(`${s.slug}::${c.id}`) ? 1 : 0), 0);
    cb.indeterminate = !isWhole && checkedCount > 0;
  });

  treeEl.querySelectorAll("[data-ctx-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slug = btn.dataset.ctxToggle;
      if (ctxExpandedSubjects.has(slug)) ctxExpandedSubjects.delete(slug);
      else ctxExpandedSubjects.add(slug);
      renderCtxTree();
    });
  });

  treeEl.querySelectorAll("input[data-ctx-subject]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const slug = cb.dataset.ctxSubject;
      const subject = ctxSubjectsCache.find((s) => s.slug === slug);
      const courses = Array.isArray(subject?.courses) ? subject.courses : [];
      if (cb.checked) {
        ctxSelection.subjects.add(slug);
        for (const c of courses) ctxSelection.courses.delete(`${slug}::${c.id}`);
      } else {
        ctxSelection.subjects.delete(slug);
        for (const c of courses) ctxSelection.courses.delete(`${slug}::${c.id}`);
      }
      saveCtxSelection();
      renderCtxTree();
    });
  });

  treeEl.querySelectorAll("input[data-ctx-course-key]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const key = cb.dataset.ctxCourseKey;
      const parentSlug = cb.dataset.ctxParentSlug;
      const subject = ctxSubjectsCache.find((s) => s.slug === parentSlug);
      const courses = Array.isArray(subject?.courses) ? subject.courses : [];
      if (ctxSelection.subjects.has(parentSlug) && !cb.checked) {
        // Décocher un cours d'une matière entière bascule vers la sélection individuelle des autres cours
        ctxSelection.subjects.delete(parentSlug);
        for (const c of courses) {
          const otherKey = `${parentSlug}::${c.id}`;
          if (otherKey !== key) ctxSelection.courses.add(otherKey);
        }
      } else if (cb.checked) {
        ctxSelection.courses.add(key);
        if (courses.length > 0 && courses.every((c) => ctxSelection.courses.has(`${parentSlug}::${c.id}`))) {
          ctxSelection.subjects.add(parentSlug);
          for (const c of courses) ctxSelection.courses.delete(`${parentSlug}::${c.id}`);
        }
      } else {
        ctxSelection.courses.delete(key);
      }
      saveCtxSelection();
      renderCtxTree();
    });
  });

  updateCtxSelectionUI();
}

async function populateCourseSelect() {
  loadCtxSelection();
  ctxSubjectsCache = await EM_DB.getAllSubjects();
  pruneCtxSelection(ctxSubjectsCache);
  renderCtxTree();
}

let isSendingChat = false;
let pendingChatAttachments = [];
let assistantDictation = null;

function renderPendingChatAttachments() {
  const bar = document.getElementById("assistant-pending-attachments");
  if (!bar) return;
  if (!pendingChatAttachments.length) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.hidden = false;
  bar.innerHTML = pendingChatAttachments
    .map((att, idx) => {
      if (att.mime.startsWith("image/")) {
        return `<span class="chat-att-card" title="${EM_COMMON.escapeHtml(att.name)}"><img src="data:${EM_COMMON.escapeHtml(att.mime)};base64,${att.data}" alt="${EM_COMMON.escapeHtml(att.name)}" class="chat-att-thumb-sq" /><button type="button" class="chat-att-rm-badge" data-att-rm="${idx}" aria-label="Retirer">×</button></span>`;
      }
      return `<span class="chat-att-chip"><span class="chat-att-icon">📄</span><span class="chat-att-name">${EM_COMMON.escapeHtml(att.name)}</span><button type="button" class="chat-att-rm" data-att-rm="${idx}" aria-label="Retirer">×</button></span>`;
    })
    .join("");
  bar.querySelectorAll("[data-att-rm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      pendingChatAttachments.splice(Number(btn.dataset.attRm), 1);
      renderPendingChatAttachments();
    });
  });
}

async function addChatAttachmentFiles(files) {
  for (const file of files || []) {
    if (!file) continue;
    const isImg = file.type && file.type.startsWith("image/");
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    if (!isImg && !isPdf) {
      EM_COMMON.toast(`Format non pris en charge : ${file.name} (images ou PDF uniquement).`);
      continue;
    }
    if (file.size > 15 * 1024 * 1024) {
      EM_COMMON.toast(`Fichier trop volumineux (> 15 Mo) : ${file.name}`);
      continue;
    }
    const base64 = await EM_DB.fileToBase64(file);
    pendingChatAttachments.push({
      name: file.name || (isImg ? `image-${Date.now()}.png` : "document.pdf"),
      mime: file.type || (isPdf ? "application/pdf" : "image/png"),
      data: base64,
    });
  }
  renderPendingChatAttachments();
}

async function renderChatHistory() {
  const win = document.getElementById("chat-window");
  const all = await EM_DB.DB.getAll("chat");
  all.sort((a, b) => a.id - b.id);
  const isGeminiProvider = (await EM_AI.getAIProvider()) === "gemini";

  win.innerHTML = all
    .map((m) => {
      if (m.isError) {
        return `
          <div class="msg error" data-msg-id="${m.id}">
            <div class="msg-error-header">⚠️ Échec de la réponse</div>
            <div class="msg-error-text">${EM_COMMON.escapeHtml(m.text)}</div>
            <div class="msg-error-actions">
              <button class="retry-chat-btn" data-retry-id="${m.id}">
                🔄 Réessayer ce prompt
              </button>
              ${isGeminiProvider ? `
                <button class="retry-chat-btn" data-recommended-id="${m.id}">
                  ⚡ Modèle conseillé
                </button>
              ` : ""}
            </div>
          </div>
        `;
      }
      if (m.role === "user") {
        const attsHtml = Array.isArray(m.attachments) && m.attachments.length
          ? `<div class="msg-user-atts">${m.attachments.map((att) =>
              att.mime && att.mime.startsWith("image/") && att.data
                ? `<img class="msg-user-img" src="data:${EM_COMMON.escapeHtml(att.mime)};base64,${att.data}" alt="${EM_COMMON.escapeHtml(att.name || "Image")}" />`
                : `<span class="chat-att-chip">📄 ${EM_COMMON.escapeHtml(att.name || "PDF")}</span>`
            ).join("")}</div>`
          : "";
        return `<div class="msg user">${attsHtml}${EM_COMMON.escapeHtml(m.text)}</div>`;
      }
      return `
        <div class="msg bot">
          <button type="button" class="msg-copy-btn" data-copy-id="${m.id}" title="Copier la réponse" aria-label="Copier la réponse">📋</button>
          <div class="markdown-body" data-bot-msg-id="${m.id}"></div>
        </div>
      `;
    })
    .join("");

  win.querySelectorAll("[data-bot-msg-id]").forEach((el) => {
    const msg = all.find((item) => item.id === Number(el.dataset.botMsgId));
    if (msg) {
      EM_COMMON.renderAiText(el, msg.text);
      if (Array.isArray(msg.sources) && msg.sources.length && window.EM_RAG?.renderSourcesElement) {
        const sourcesEl = window.EM_RAG.renderSourcesElement(msg.sources, msg.ragMode || null);
        if (sourcesEl) el.parentElement.appendChild(sourcesEl);
      }
    }
  });

  // Bouton copier sur chaque réponse de l'IA (copie le texte brut, pas le HTML rendu)
  win.querySelectorAll(".msg-copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const msg = all.find((item) => item.id === Number(btn.dataset.copyId));
      if (!msg) return;
      try {
        await navigator.clipboard.writeText(msg.text);
        const original = btn.textContent;
        btn.textContent = "✅";
        setTimeout(() => { btn.textContent = original; }, 1200);
      } catch (_) {
        EM_COMMON.toast("Impossible de copier ⚠️");
      }
    });
  });

  // Attache les événements de relance automatique
  win.querySelectorAll("[data-retry-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const msgId = Number(btn.dataset.retryId);
      const msg = all.find((item) => item.id === msgId);
      if (!msg) return;
      const promptToRetry = msg.failedPrompt || "";
      if (promptToRetry) {
        await executeChatTurn(promptToRetry, msgId);
      }
    });
  });

  win.querySelectorAll("[data-recommended-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const msgId = Number(btn.dataset.recommendedId);
      const msg = all.find((item) => item.id === msgId);
      if (!msg) return;
      await EM_DB.setSetting("gemini_model", "gemini-3.5-flash-lite");
      const modelInput = document.getElementById("s-gemini-model");
      if (modelInput) modelInput.value = "gemini-3.5-flash-lite";
      EM_COMMON.toast("⚡ Modèle principal basculé sur gemini-3.5-flash-lite");
      const promptToRetry = msg.failedPrompt || "";
      if (promptToRetry) {
        await executeChatTurn(promptToRetry, msgId);
      }
    });
  });

  win.scrollTop = win.scrollHeight;
}

async function buildCourseContextBlocks(subject, course, { includeFiles = true, charBudget = null } = {}) {
  const blocks = [];
  let usedChars = 0;
  const progress = await EM_DB.getProgress(subject.slug, course.id);
  let header = `Cours de référence : "${course.title}" (${subject.name}).\n`;
  if (progress?.resume?.text) {
    const remaining = charBudget ? Math.max(0, charBudget - header.length) : Infinity;
    const resumeText = remaining < Infinity && progress.resume.text.length > remaining
      ? progress.resume.text.slice(0, remaining) + "\n…"
      : progress.resume.text;
    header += `Résumé existant :\n${resumeText}\n`;
  }
  blocks.push({ type: "text", text: header });
  usedChars += header.length;

  try {
    const notes = await EM_DB.listCourseNotes(subject.slug, course.id);
    for (const n of notes) {
      if (charBudget && usedChars >= charBudget) break;
      const note = await EM_DB.readCourseNote(subject.slug, course.id, n.name);
      if (note.text && note.text.trim()) {
        const prefix = `Note de cours "${note.title}" (${subject.shortName || subject.name} — ${course.title}) :\n\n`;
        const remaining = charBudget ? Math.max(0, charBudget - usedChars - prefix.length) : Infinity;
        if (remaining <= 0) break;
        const body = remaining < Infinity && note.text.length > remaining
          ? note.text.slice(0, remaining) + "\n…"
          : note.text;
        const text = prefix + body;
        blocks.push({ type: "text", text });
        usedChars += text.length;
      }
    }
  } catch (_) { /* serveur local indisponible : on continue sans les notes */ }

  if (includeFiles) {
    if (course.libraryFile) {
      const fileBlock = await EM_COMMON.fetchLibraryFileBlock(
        course.libraryFile,
        course.libraryKind,
        `Support de cours officiel (${subject.shortName || subject.name} — ${course.title})`
      );
      if (fileBlock) blocks.push(fileBlock);
    }
    for (const att of progress?.content?.attachments || []) {
      if (att.mime && att.mime.startsWith("image/")) {
        blocks.push({ type: "image", source: { type: "base64", media_type: att.mime, data: att.data } });
      } else if (att.mime === "application/pdf") {
        blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: att.data } });
      }
    }
  }

  return { blocks, usedChars };
}

async function buildContextBlocks(userQuery = "", ragMetaOut = null) {
  const blocks = [];

  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const todayLabel = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const semesterStart = await EM_DATE.getSemesterStart();
  const weeks = await EM_DB.getScheduleWeeks();
  const currentWeek = await EM_DATE.currentWeekIndex(weeks.length - 1);
  blocks.push({
    type: "text",
    text: `Date du jour : ${todayLabel} (${todayIso}).\nDate de rentrée du semestre : ${semesterStart}.\nSemaine actuelle du semestre : ${currentWeek + 1}.`,
  });

  if (document.getElementById("ctx-schedule").checked) {
    blocks.push({ type: "text", text: await EM_DATE.buildFullScheduleContext({ weeks }) });
  }

  if (document.getElementById("ctx-stats").checked) {
    const overall = await EM_STATS.computeOverallStats();
    let s = "Statistiques de progression actuelles en mathématiques :\n";
    for (const st of overall.perSubject) {
      s += `- ${st.subject.shortName} : ${st.completionPct}% des cours terminés, niveau ${st.level.label}` +
        (st.avgTestScore !== null ? `, moyenne tests ${st.avgTestScore}%` : "") + "\n";
    }
    blocks.push({ type: "text", text: s });
  }

  const subjects = ctxSubjectsCache.length ? ctxSubjectsCache : await EM_DB.getAllSubjects();
  const sel = getCtxSelectionSummary(subjects);
  const ragScope = document.getElementById("ctx-rag-scope")?.value || "none";

  if (userQuery && (ragScope === "subject" || ragScope === "all") && window.EM_RAG?.search) {
    const sem = window.EM_WORKSPACE?.getActiveSemesterSync?.();
    const useSelection = ragScope === "subject" && sel.hasSelection;
    let scopeLabel = sem ? `Tout le ${sem.code || sem.label}` : "Tout le semestre";
    const ragParams = { query: userQuery, scope: "all", topK: 8 };

    if (useSelection) {
      scopeLabel = sel.summaryLabel || "Sélection";
      const hasRagTargets = sel.ragSlugs.length > 0 || sel.ragRelPaths.length > 0;
      if (hasRagTargets) {
        ragParams.scope = "selection";
        ragParams.slugs = sel.ragSlugs;
        ragParams.relPaths = sel.ragRelPaths;
        ragParams.topK = (sel.ragSlugs.length + sel.ragRelPaths.length) > 1 ? 10 : 8;
        try {
          const ragRes = await window.EM_RAG.search(ragParams);
          blocks.push(window.EM_RAG.buildRagContextBlock(ragRes.results || [], scopeLabel, ragRes.mode || "bm25"));
          if (ragMetaOut) {
            ragMetaOut.sources = window.EM_RAG.compactSources(ragRes.results || []);
            ragMetaOut.ragMode = ragRes.mode || "bm25";
          }
        } catch (err) {
          console.warn("EducMaths RAG indisponible sur assistant.html :", err);
        }
      }
      // Si certains cours cochés individuellement n'ont pas de PDF indexable (notes/résumé uniquement), on les joint directement.
      const unindexedCourses = sel.individualCourseItems.filter((item) => !item.course.libraryFile);
      let noteBudget = 20000;
      for (const { subject, course } of unindexedCourses) {
        if (noteBudget <= 0) break;
        const added = await buildCourseContextBlocks(subject, course, { includeFiles: false, charBudget: noteBudget });
        blocks.push(...added.blocks);
        noteBudget -= added.usedChars;
      }
    } else {
      try {
        const ragRes = await window.EM_RAG.search(ragParams);
        blocks.push(window.EM_RAG.buildRagContextBlock(ragRes.results || [], scopeLabel, ragRes.mode || "bm25"));
        if (ragMetaOut) {
          ragMetaOut.sources = window.EM_RAG.compactSources(ragRes.results || []);
          ragMetaOut.ragMode = ragRes.mode || "bm25";
        }
      } catch (err) {
        console.warn("EducMaths RAG indisponible sur assistant.html :", err);
      }
    }
  } else if (sel.hasSelection) {
    const selectedCourses = sel.allSelectedCourses;
    if (sel.wholeSubjects.length) {
      const list = sel.wholeSubjects.map((s) => `${s.name} (${(s.courses || []).length} cours)`).join(", ");
      blocks.push({ type: "text", text: `Matière(s) entière(s) sélectionnée(s) : ${list}.` });
    }
    const maxDirectPdfs = selectedCourses.length <= 3 ? selectedCourses.length : 2;
    let remainingTextBudget = selectedCourses.length <= 3 ? null : 60000;
    let pdfCount = 0;
    for (const { subject, course } of selectedCourses) {
      if (remainingTextBudget !== null && remainingTextBudget <= 0) break;
      const includeFiles = Boolean(course.libraryFile || selectedCourses.length <= 3) && pdfCount < maxDirectPdfs;
      if (includeFiles && course.libraryFile) pdfCount++;
      const added = await buildCourseContextBlocks(subject, course, {
        includeFiles,
        charBudget: remainingTextBudget,
      });
      blocks.push(...added.blocks);
      if (remainingTextBudget !== null) remainingTextBudget -= added.usedChars;
    }
    if (selectedCourses.length > maxDirectPdfs) {
      blocks.push({
        type: "text",
        text: `Note : ${selectedCourses.length} cours sont cochés en mode direct. Les résumés et notes disponibles ont été inclus (supports PDF limités aux ${maxDirectPdfs} premiers). L'utilisateur peut activer « RAG sur la sélection cochée » pour interroger l'intégralité des documents.`,
      });
    }
  }

  // Marque le dernier bloc de contexte comme fin de préfixe réutilisable (Claude/Mistral) :
  // le PDF du cours ne change pas d'un message à l'autre dans une même conversation, le
  // cache évite de le refacturer plein tarif à chaque tour.
  if (blocks.length) blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: "ephemeral" } };

  return blocks;
}

/**
 * Exécute un tour de conversation avec l'IA.
 * @param {string} userText - Le texte de la question / du prompt utilisateur.
 * @param {number|null} [failedMsgId] - ID du message d'échec s'il s'agit d'une relance (bouton Réessayer).
 */
async function executeChatTurn(userText, failedMsgId = null, attachedItems = null) {
  if (isSendingChat) return;
  if (assistantDictation?.isActive?.()) {
    const vStatus = document.getElementById("assistant-voice-status");
    if (vStatus) vStatus.textContent = "Arrête la dictée avant d’envoyer ta question.";
    return;
  }
  isSendingChat = true;

  const input = document.getElementById("chat-input");
  const sendBtn = document.getElementById("send-btn");
  const micBtn = document.getElementById("assistant-mic-btn");
  const attachBtn = document.getElementById("assistant-attach-btn");
  input.disabled = true;
  sendBtn.disabled = true;
  if (micBtn) micBtn.disabled = true;
  if (attachBtn) attachBtn.disabled = true;

  const currentAttachments = Array.isArray(attachedItems) ? attachedItems : pendingChatAttachments.slice();

  if (failedMsgId) {
    try {
      await EM_DB.DB.delete("chat", failedMsgId);
    } catch (_) {}
  } else {
    const userEntry = { role: "user", text: userText, date: new Date().toISOString() };
    if (currentAttachments.length) {
      userEntry.attachments = currentAttachments.map((a) => ({
        name: a.name,
        mime: a.mime,
        data: a.mime.startsWith("image/") && a.data.length <= 2_500_000 ? a.data : undefined,
      }));
    }
    await EM_DB.DB.add("chat", userEntry, { awaitServerSync: false });
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    pendingChatAttachments = [];
    renderPendingChatAttachments();
  }
  await renderChatHistory();

  const win = document.getElementById("chat-window");
  const thinkingEl = document.createElement("div");
  thinkingEl.className = "msg bot";
  thinkingEl.textContent = "…";
  win.appendChild(thinkingEl);
  win.scrollTop = win.scrollHeight;

  try {
    const ragMeta = { sources: [], ragMode: null };
    const ctxBlocks = await buildContextBlocks(userText, ragMeta);
    const history = await EM_DB.DB.getAll("chat");
    history.sort((a, b) => a.id - b.id);
    // On exclut les messages d'erreur de l'historique envoyé au modèle
    const validHistory = history.filter((m) => !m.isError);
    const recentHistory = validHistory.slice(-16, -1);

    const messages = recentHistory.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text }));
    if (messages.length) {
      // Marque la fin de l'historique pour Claude et Mistral
      const last = messages[messages.length - 1];
      last.content = [{ type: "text", text: last.content, cache_control: { type: "ephemeral" } }];
    }
    const attachmentBlocks = currentAttachments.map((att) => ({
      type: att.mime === "application/pdf" ? "document" : "image",
      source: { type: "base64", media_type: att.mime, data: att.data },
    }));
    const userContentBlocks = [...ctxBlocks, ...attachmentBlocks];
    messages.push({
      role: "user",
      content: userContentBlocks.length ? [...userContentBlocks, { type: "text", text: userText }] : userText,
    });

    const subjects = await EM_DB.getAllSubjects();
    const subjectList = subjects.map((s) => s.name).join(", ");
    const systemIntro = window.EM_WORKSPACE?.buildAiSystemIntro
      ? window.EM_WORKSPACE.buildAiSystemIntro("assistant", {
          profile: window.EM_WORKSPACE.getProfileSync(),
          semester: window.EM_WORKSPACE.getActiveSemesterSync(),
          subjects,
        })
      : `Tu es un tuteur pédagogique spécialisé dans les matières suivantes : ${subjectList}. `;

    const result = await EM_AI.callAI({
      system:
        systemIntro +
        "Si on te demande quelles matières tu couvres, cite-les TOUTES explicitement, sans en omettre ni en résumer certaines sous couvert d'autres : " +
        "chacune des matières listées ci-dessus mérite sa propre entrée, même celle avec peu de contenu pour l'instant. " +
        "Explique les notions clairement, avec rigueur pédagogique et des exemples si utile, en français. " +
        "Si le contexte fourni contient un emploi du temps ou des statistiques, utilise-les pour personnaliser tes conseils. " +
        (EM_COMMON.READER_FORMAT_INSTRUCTION || EM_COMMON.LATEX_INSTRUCTION),
      messages,
      maxTokens: 8000,
      cacheKey: "chat",
    });
    const reply = result.truncated
      ? `${result.text}\n\n> La réponse a atteint la limite de sortie du modèle. Demande « continue à partir de la dernière section » pour poursuivre.`
      : result.text;

    thinkingEl.remove();
    const botEntry = { role: "assistant", text: reply, date: new Date().toISOString() };
    if (ragMeta.sources.length) {
      botEntry.sources = ragMeta.sources;
      botEntry.ragMode = ragMeta.ragMode;
    }
    await EM_DB.DB.add("chat", botEntry, { awaitServerSync: false });
    await renderChatHistory();
    regenerateAssistantSuggestions();
  } catch (err) {
    thinkingEl.remove();
    // Enregistre l'échec pour afficher la bannière d'erreur et le bouton Réessayer ce prompt
    await EM_DB.DB.add("chat", {
      role: "assistant",
      text: err.message,
      isError: true,
      failedPrompt: userText,
      date: new Date().toISOString(),
    }, { awaitServerSync: false });
    await renderChatHistory();
  } finally {
    isSendingChat = false;
    input.disabled = false;
    sendBtn.disabled = false;
    if (micBtn) micBtn.disabled = false;
    if (attachBtn) attachBtn.disabled = false;
    input.focus();
  }
}

async function sendMessage() {
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if ((!text && !pendingChatAttachments.length) || isSendingChat) return;
  await executeChatTurn(text || "Analyse la pièce jointe ci-dessus.");
}

const FULL_ASSISTANT_SUGGESTIONS_KEY = "ai_suggestions::assistant-full";
let suggestionsBusy = false;

async function getSuggestionHistory() {
  const all = await EM_DB.DB.getAll("chat");
  all.sort((a, b) => a.id - b.id);
  return all.filter((item) => item.role === "user" && !item.isError).slice(-10).map((item) => ({ text: item.text }));
}

function renderSuggestions(items) {
  const list = document.getElementById("ai-suggestion-list");
  list.innerHTML = "";
  for (const text of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-suggestion-btn";
    button.textContent = text;
    button.addEventListener("click", () => {
      const input = document.getElementById("chat-input");
      input.value = text;
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    list.appendChild(button);
  }
  if (!items.length) list.innerHTML = `<span style="font-size:12px;color:var(--muted)">Aucune suggestion disponible.</span>`;
}

async function regenerateAssistantSuggestions(statusElement = null) {
  if (suggestionsBusy) return;
  suggestionsBusy = true;
  const regenBtn = document.getElementById("regenerate-suggestions-btn");
  if (regenBtn) regenBtn.disabled = true;
  if (statusElement) statusElement.textContent = "Affinage en cours…";
  try {
    const existing = await EM_DB.getSetting(FULL_ASSISTANT_SUGGESTIONS_KEY, []);
    const history = await getSuggestionHistory();
    const blocks = await buildContextBlocks();
    const suggestions = await EM_AI.generateSuggestions({
      blocks,
      history,
      existing,
      count: 5,
      cacheKey: "suggestions::assistant-full",
    });
    if (suggestions.length) {
      await EM_DB.setSetting(FULL_ASSISTANT_SUGGESTIONS_KEY, suggestions);
      renderSuggestions(suggestions);
    }
    if (statusElement) statusElement.textContent = suggestions.length ? "Suggestions affinées ✅" : "Impossible d’affiner les suggestions.";
  } catch (err) {
    if (statusElement) statusElement.textContent = `Échec : ${err.message}`;
  } finally {
    suggestionsBusy = false;
    if (regenBtn) regenBtn.disabled = false;
  }
}

async function updateMissingKeyBanner() {
  const banner = document.getElementById("missing-key-banner");
  if (!banner) return;
  const provider = await EM_AI.getAIProvider();
  const keyGetter = { claude: EM_CLAUDE.claudeApiKey, gemini: EM_GEMINI.geminiApiKey, mistral: EM_MISTRAL.mistralApiKey, nvidia: EM_NVIDIA.nvidiaApiKey, groq: window.EM_GROQ?.groqApiKey }[provider];
  const key = keyGetter ? await keyGetter() : "";
  banner.style.display = key ? "none" : "flex";
}

async function mount() {
  if (new URLSearchParams(location.search).get("tab") === "reglages") {
    if (window.EM_ROUTER) {
      await window.EM_ROUTER.navigate("reglages.html", { historyMode: "replace" });
    } else {
      location.replace("reglages.html");
    }
    return;
  }
  const seq = ++MOUNT_SEQ;
  EM_COMMON.ensureSidebar("assistant");
  document.title = "EducMaths — Assistant IA";
  await populateCourseSelect();
  if (seq !== MOUNT_SEQ) return;
  if (window.EM_WORKSPACE) {
    const sem = await window.EM_WORKSPACE.getActiveSemester();
    const ragAllOpt = document.getElementById("ctx-rag-all-opt");
    if (ragAllOpt && sem) ragAllOpt.textContent = `🌐 Tout le ${sem.code || sem.label}`;
  }
  await renderChatHistory();
  if (seq !== MOUNT_SEQ) return;
  const initialSuggestions = await EM_DB.getSetting(FULL_ASSISTANT_SUGGESTIONS_KEY, []);
  if (seq !== MOUNT_SEQ) return;
  renderSuggestions(Array.isArray(initialSuggestions) ? initialSuggestions : []);
  if (!initialSuggestions.length) regenerateAssistantSuggestions();

  const suggestionsToggle = document.getElementById("ai-suggestions-toggle");
  const suggestionsList = document.getElementById("ai-suggestion-list");
  const setSuggestionsExpanded = (expanded) => {
    suggestionsList.hidden = !expanded;
    suggestionsToggle.setAttribute("aria-expanded", String(expanded));
    suggestionsToggle.textContent = `${expanded ? "▾" : "▸"} Suggestions`;
    suggestionsToggle.title = expanded ? "Replier les suggestions" : "Déplier les suggestions";
  };
  setSuggestionsExpanded(localStorage.getItem("em_assistant_suggestions_expanded") === "1");
  suggestionsToggle.addEventListener("click", () => {
    const expanded = suggestionsList.hidden;
    setSuggestionsExpanded(expanded);
    localStorage.setItem("em_assistant_suggestions_expanded", expanded ? "1" : "0");
  });

  document.getElementById("regenerate-suggestions-btn").addEventListener("click", () => regenerateAssistantSuggestions());

  // Panneau "Contexte à inclure" repliable, pour laisser plus de place au chat
  const ctxBody = document.getElementById("ctx-card-body");
  const ctxToggleBtn = document.getElementById("ctx-toggle-btn");
  const ctxCollapsed = localStorage.getItem("em_ctx_collapsed") === "1";
  ctxBody.hidden = ctxCollapsed;
  ctxToggleBtn.classList.toggle("collapsed", ctxCollapsed);
  ctxToggleBtn.setAttribute("aria-expanded", String(!ctxCollapsed));
  ctxToggleBtn.addEventListener("click", () => {
    const nowCollapsed = !ctxBody.hidden;
    ctxBody.hidden = nowCollapsed;
    ctxToggleBtn.classList.toggle("collapsed", nowCollapsed);
    ctxToggleBtn.setAttribute("aria-expanded", String(!nowCollapsed));
    localStorage.setItem("em_ctx_collapsed", nowCollapsed ? "1" : "0");
  });

  // Arbre hiérarchique matières / cours : filtre, tout déplier/replier, tout décocher
  const ctxTreeSearch = document.getElementById("ctx-tree-search");
  if (ctxTreeSearch) {
    ctxTreeSearch.value = ctxFilterText;
    ctxTreeSearch.addEventListener("input", () => {
      ctxFilterText = ctxTreeSearch.value;
      renderCtxTree();
    });
  }
  document.getElementById("ctx-tree-toggle-all")?.addEventListener("click", () => {
    const expandable = ctxSubjectsCache.filter((s) => (s.courses || []).length > 0);
    const allOpen = expandable.length > 0 && expandable.every((s) => ctxExpandedSubjects.has(s.slug));
    if (allOpen) ctxExpandedSubjects.clear();
    else expandable.forEach((s) => ctxExpandedSubjects.add(s.slug));
    renderCtxTree();
  });
  document.getElementById("ctx-tree-clear")?.addEventListener("click", () => {
    ctxSelection.subjects.clear();
    ctxSelection.courses.clear();
    saveCtxSelection();
    renderCtxTree();
  });
  document.getElementById("ctx-rag-scope")?.addEventListener("change", updateCtxSelectionUI);

  apiKeysChangeHandler = () => { updateMissingKeyBanner().catch(() => {}); };
  document.addEventListener("em:apikeyschange", apiKeysChangeHandler);
  document.getElementById("send-btn").addEventListener("click", sendMessage);
  const chatInput = document.getElementById("chat-input");
  const resizeChatInput = () => {
    const maxHeight = 104; // ~4 lignes visibles avant défilement interne
    chatInput.style.height = "auto";
    const next = Math.min(chatInput.scrollHeight, maxHeight);
    chatInput.style.height = `${Math.max(next, 44)}px`;
    chatInput.style.overflowY = chatInput.scrollHeight > maxHeight ? "auto" : "hidden";
  };
  resizeChatInput();
  chatInput.addEventListener("input", resizeChatInput);
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  chatInput.addEventListener("paste", async (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const imageFiles = items.filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(Boolean);
    if (imageFiles.length) {
      e.preventDefault();
      await addChatAttachmentFiles(imageFiles);
    }
  });
  const attachBtn = document.getElementById("assistant-attach-btn");
  const attachInput = document.getElementById("assistant-attach-input");
  attachBtn?.addEventListener("click", () => attachInput?.click());
  attachInput?.addEventListener("change", async (e) => {
    if (e.target.files?.length) await addChatAttachmentFiles([...e.target.files]);
    e.target.value = "";
  });
  pendingChatAttachments = [];
  renderPendingChatAttachments();

  const micBtn = document.getElementById("assistant-mic-btn");
  const langSel = document.getElementById("assistant-dict-lang");
  const voiceStatus = document.getElementById("assistant-voice-status");
  if (micBtn && langSel && voiceStatus && window.EM_CONTEXT_CHAT?.createDictation) {
    assistantDictation = window.EM_CONTEXT_CHAT.createDictation(chatInput, micBtn, langSel, voiceStatus);
  }

  document.getElementById("clear-chat-btn").addEventListener("click", async () => {
    if (!confirm("Effacer tout l'historique de chat ?")) return;
    const all = await EM_DB.DB.getAll("chat");
    if (all.length) {
      await EM_DB.DB.batch(all.map((m) => ({ store: "chat", key: m.id, delete: true })));
    }
    await renderChatHistory();
  });

  await updateMissingKeyBanner();
  if (seq === MOUNT_SEQ && !workspaceChangeHandler) {
    workspaceChangeHandler = () => {
      if (!document.getElementById("chat-window")) return;
      populateCourseSelect().catch(() => {});
      if (window.EM_WORKSPACE) {
        window.EM_WORKSPACE.getActiveSemester().then((sem) => {
          const ragAllOpt = document.getElementById("ctx-rag-all-opt");
          if (ragAllOpt && sem) ragAllOpt.textContent = `🌐 Tout le ${sem.code || sem.label}`;
        }).catch(() => {});
      }
    };
    document.addEventListener("em:semesterchange", workspaceChangeHandler);
    document.addEventListener("em:workspacechange", workspaceChangeHandler);
  }
}

let workspaceChangeHandler = null;
let apiKeysChangeHandler = null;

function onSamePageNavigate(url, { historyMode = "push" } = {}) {
  if (new URLSearchParams(url.search).get("tab") === "reglages") {
    if (window.EM_ROUTER) window.EM_ROUTER.navigate("reglages.html", { historyMode: "replace" });
    else location.replace("reglages.html");
    return;
  }
  if (historyMode === "push") history.pushState({ page: "assistant.html", url: url.href }, "", url);
  else if (historyMode === "replace") history.replaceState({ page: "assistant.html", url: url.href }, "", url);
}

function unmount() {
  MOUNT_SEQ++;
  if (workspaceChangeHandler) {
    document.removeEventListener("em:semesterchange", workspaceChangeHandler);
    document.removeEventListener("em:workspacechange", workspaceChangeHandler);
    workspaceChangeHandler = null;
  }
  if (apiKeysChangeHandler) {
    document.removeEventListener("em:apikeyschange", apiKeysChangeHandler);
    apiKeysChangeHandler = null;
  }
  assistantDictation?.stop?.();
  assistantDictation = null;
  pendingChatAttachments = [];
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("assistant.html", { mount, unmount, onSamePageNavigate });
} else {
  mount();
}
})();
