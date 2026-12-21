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
    if (syncRes.ok) {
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

async function populateCourseSelect() {
  const sel = document.getElementById("ctx-course");
  const subjects = await EM_DB.getAllSubjects();
  let html = `<option value="">— aucun —</option>`;
  for (const s of subjects) {
    for (const c of s.courses) {
      html += `<option value="${s.slug}::${c.id}">${EM_COMMON.escapeHtml(s.shortName)} — ${EM_COMMON.escapeHtml(c.title)}</option>`;
    }
  }
  sel.innerHTML = html;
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

  const courseVal = document.getElementById("ctx-course").value;
  const ragScope = document.getElementById("ctx-rag-scope")?.value || "none";
  if (userQuery && (ragScope === "subject" || ragScope === "all") && window.EM_RAG?.search) {
    const selectedSlug = courseVal ? courseVal.split("::")[0] : null;
    const effectiveScope = ragScope === "subject" && selectedSlug ? "subject" : "all";
    const sem = window.EM_WORKSPACE?.getActiveSemesterSync?.();
    let scopeLabel = sem ? `Tout le ${sem.code || sem.label}` : "Tout le semestre";
    if (effectiveScope === "subject" && selectedSlug) {
      const sub = await EM_DB.getSubject(selectedSlug).catch(() => null);
      scopeLabel = sub?.name || selectedSlug;
    }
    try {
      const ragRes = await window.EM_RAG.search({
        query: userQuery,
        scope: effectiveScope,
        slug: effectiveScope === "subject" ? selectedSlug : null,
        topK: 8,
      });
      blocks.push(window.EM_RAG.buildRagContextBlock(ragRes.results || [], scopeLabel, ragRes.mode || "bm25"));
      if (ragMetaOut) {
        ragMetaOut.sources = window.EM_RAG.compactSources(ragRes.results || []);
        ragMetaOut.ragMode = ragRes.mode || "bm25";
      }
    } catch (err) {
      console.warn("EducMaths RAG indisponible sur assistant.html :", err);
    }
  } else if (courseVal) {
    const [slug, courseId] = courseVal.split("::");
    const progress = await EM_DB.getProgress(slug, courseId);
    const subject = await EM_DB.getSubject(slug);
    const course = subject.courses.find((c) => c.id === courseId);
    let s = `Cours de référence : "${course.title}" (${subject.name}).\n`;
    if (progress.resume.text) s += `Résumé existant :\n${progress.resume.text}\n`;
    blocks.push({ type: "text", text: s });

    // Notes de cours : plusieurs fichiers .md possibles par cours (data/notes/<slug>/<id>/) —
    // voir outils/serveur.py. Si le serveur local n'est pas lancé, on continue sans elles.
    try {
      const notes = await EM_DB.listCourseNotes(slug, courseId);
      for (const n of notes) {
        const note = await EM_DB.readCourseNote(slug, courseId, n.name);
        if (note.text && note.text.trim()) {
          blocks.push({ type: "text", text: `Note de cours "${note.title}" :\n\n${note.text}` });
        }
      }
    } catch (_) { /* serveur local indisponible : on continue sans les notes */ }

    // Contenu officiel (PDF/support de cours) : envoyé en entier, comme sur la page
    // Cours, pour que l'étudiant puisse référencer une notation ou une partie précise
    // du document (numéro de section, page...) et que l'IA la voie réellement.
    if (course.libraryFile) {
      const fileBlock = await EM_COMMON.fetchLibraryFileBlock(course.libraryFile, course.libraryKind, "Support de cours officiel");
      if (fileBlock) blocks.push(fileBlock);
    }
    for (const att of progress.content.attachments || []) {
      if (att.mime && att.mime.startsWith("image/")) {
        blocks.push({ type: "image", source: { type: "base64", media_type: att.mime, data: att.data } });
      } else if (att.mime === "application/pdf") {
        blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: att.data } });
      }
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
        "Formatage : \"## \" pour les titres de section, \"- \" pour les listes, \"**mot**\" pour les termes clés. " +
        EM_COMMON.LATEX_INSTRUCTION,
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
  const settingsBtn = document.getElementById("settings-regenerate-suggestions-btn");
  regenBtn.disabled = true;
  settingsBtn.disabled = true;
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
    regenBtn.disabled = false;
    settingsBtn.disabled = false;
  }
}

async function mount() {
  const seq = ++MOUNT_SEQ;
  EM_COMMON.ensureSidebar("assistant");
  await loadSettings();
  if (seq !== MOUNT_SEQ) return;
  await populateCourseSelect();
  if (seq !== MOUNT_SEQ) return;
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
  document.getElementById("settings-regenerate-suggestions-btn").addEventListener("click", () => {
    regenerateAssistantSuggestions(document.getElementById("settings-suggestions-status"));
  });

  const isSettingsView = () => new URLSearchParams(location.search).get("tab") === "reglages";
  const applyAssistantTabView = () => {
    const settingsMode = isSettingsView();
    const card = document.getElementById("settings-card");
    const chatLayout = document.querySelector(".two-col");
    const h1 = document.querySelector(".page-header h1");
    const desc = document.querySelector(".page-header .desc");
    const toggleBtn = document.getElementById("toggle-settings-btn");
    if (card) card.style.display = settingsMode ? "block" : "none";
    if (chatLayout) chatLayout.style.display = settingsMode ? "none" : "";
    if (h1) h1.textContent = settingsMode ? "Réglages" : "Assistant IA";
    if (desc) {
      desc.textContent = settingsMode
        ? "Fournisseurs IA, modèles, index RAG, semestre et sauvegardes."
        : "Pose tes questions de cours, demande des explications de notions, ajuste tes réglages.";
    }
    if (toggleBtn) toggleBtn.textContent = settingsMode ? "💬 Retour au chat" : "⚙️ Réglages";
    document.title = settingsMode ? "EducMaths — Réglages" : "EducMaths — Assistant IA";
    EM_COMMON.ensureSidebar(settingsMode ? "settings" : "assistant");
    if (settingsMode) refreshRagStatus();
  };
  applyAssistantTabViewFn = applyAssistantTabView;

  document.getElementById("toggle-settings-btn").addEventListener("click", () => {
    const nextUrl = isSettingsView() ? "assistant.html" : "assistant.html?tab=reglages";
    if (window.EM_ROUTER) {
      window.EM_ROUTER.navigate(nextUrl, { historyMode: "push" });
    } else {
      history.pushState({}, "", nextUrl);
      applyAssistantTabView();
    }
  });

  let ragPollTimer = null;
  let ragWasEmbedding = false;
  const stopRagPolling = () => {
    if (ragPollTimer) {
      clearInterval(ragPollTimer);
      ragPollTimer = null;
    }
  };
  const ensureRagPolling = () => {
    if (ragPollTimer) return;
    ragPollTimer = setInterval(() => {
      if (!document.getElementById("rag-status-text")) {
        stopRagPolling();
        return;
      }
      if (document.hidden) return;
      refreshRagStatus();
    }, 10000);
  };

  async function refreshRagStatus() {
    const statusEl = document.getElementById("rag-status-text");
    const providerSel = document.getElementById("rag-embed-provider");
    const embedBtn = document.getElementById("rag-embed-btn");
    const reindexBtn = document.getElementById("rag-reindex-btn");
    if (!statusEl || !window.EM_RAG?.getStatus) return;
    try {
      const st = await window.EM_RAG.getStatus();
      const byModel = st.embeddedByModel || {};
      const ollamaCount = byModel[`ollama:${st.ollamaModel || "nomic-embed-text"}`] || 0;
      const geminiCount = byModel[st.embeddingModel || "gemini-embedding-001"] || 0;
      if (providerSel && !providerSel.dataset.userChanged) {
        providerSel.value = st.ollamaAvailable ? "ollama" : "gemini";
      }
      const selected = providerSel ? providerSel.value : (st.ollamaAvailable ? "ollama" : "gemini");
      const activeCount = selected === "ollama" ? ollamaCount : geminiCount;
      const embPct = st.totalChunks ? Math.round((activeCount / st.totalChunks) * 100) : 0;
      const stateTag = st.indexing ? "Indexation en cours…" : st.embedding ? "Calcul des embeddings en arrière-plan…" : st.ready ? "Prêt" : "Non indexé";
      const ollamaTag = st.ollamaAvailable
        ? (st.ollamaHasModel ? "Ollama prêt (nomic-embed-text)" : "Ollama détecté (modèle nomic-embed-text à télécharger)")
        : "Ollama non détecté";
      statusEl.textContent = `${stateTag} — ${st.indexedFiles} fichier(s) · ${st.totalChunks} extrait(s) · ${activeCount} vecteur(s) ${selected === "ollama" ? "Ollama" : "Gemini"} (${embPct} %) · ${ollamaTag}.`;

      if (st.embedding || st.indexing) {
        if (embedBtn) {
          embedBtn.disabled = true;
          embedBtn.textContent = "⏳ Vectorisation en cours…";
        }
        if (reindexBtn) reindexBtn.disabled = true;
        ragWasEmbedding = Boolean(st.embedding);
        ensureRagPolling();
      } else {
        stopRagPolling();
        if (embedBtn) {
          embedBtn.disabled = false;
          embedBtn.textContent = "✨ Calculer les embeddings manquants";
        }
        if (reindexBtn) reindexBtn.disabled = false;
        if (ragWasEmbedding) {
          ragWasEmbedding = false;
          EM_COMMON.toast(`Embeddings ${selected === "ollama" ? "Ollama" : "Gemini"} : ${activeCount} / ${st.totalChunks} vecteur(s) (${embPct} %) ✅`, 4500);
        }
      }
    } catch (_) {
      stopRagPolling();
      statusEl.textContent = "Index RAG indisponible (lance python outils/serveur.py).";
    }
  }
  const ragProviderSel = document.getElementById("rag-embed-provider");
  ragProviderSel?.addEventListener("change", () => {
    ragProviderSel.dataset.userChanged = "1";
    refreshRagStatus();
  });
  refreshRagStatus();

  const ragReindexBtn = document.getElementById("rag-reindex-btn");
  const ragEmbedBtn = document.getElementById("rag-embed-btn");
  ragReindexBtn?.addEventListener("click", async () => {
    const statusEl = document.getElementById("rag-status-text");
    ragReindexBtn.disabled = true;
    if (ragEmbedBtn) ragEmbedBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Réindexation des fichiers en cours…";
    try {
      const res = await window.EM_RAG.reindex({ force: false, embed: false });
      EM_COMMON.toast(`Index RAG mis à jour : ${res.sync?.indexed || 0} fichier(s) indexé(s) ✅`);
      await refreshRagStatus();
    } catch (err) {
      EM_COMMON.toast(`Échec RAG : ${err.message}`, 5000);
      await refreshRagStatus();
    } finally {
      ragReindexBtn.disabled = false;
      if (ragEmbedBtn) ragEmbedBtn.disabled = false;
    }
  });
  ragEmbedBtn?.addEventListener("click", async () => {
    const statusEl = document.getElementById("rag-status-text");
    const provider = document.getElementById("rag-embed-provider")?.value || "ollama";
    ragEmbedBtn.disabled = true;
    ragEmbedBtn.textContent = "⏳ Démarrage…";
    if (ragReindexBtn) ragReindexBtn.disabled = true;
    if (statusEl) {
      statusEl.textContent = provider === "ollama"
        ? "Lancement de la vectorisation Ollama en arrière-plan (continue même si tu quittes les Réglages)…"
        : "Lancement de la vectorisation Gemini en arrière-plan (continue même si tu quittes les Réglages)…";
    }
    try {
      const res = await window.EM_RAG.reindex({
        force: false,
        embed: true,
        background: true,
        embeddingProvider: provider,
      });
      if (res.alreadyRunning) {
        EM_COMMON.toast("Une vectorisation est déjà en cours en arrière-plan sur le serveur.", 4000);
      } else {
        EM_COMMON.toast(
          `Vectorisation ${provider === "ollama" ? "Ollama" : "Gemini"} lancée en arrière-plan — tu peux quitter les Réglages, le calcul continue ✅`,
          5000,
        );
      }
      ragWasEmbedding = true;
      ensureRagPolling();
      await refreshRagStatus();
    } catch (err) {
      EM_COMMON.toast(`Échec embeddings : ${err.message}`, 5000);
      await refreshRagStatus();
    }
  });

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
  document.getElementById("s-provider").addEventListener("change", updateProviderFieldsVisibility);
  document.getElementById("save-settings-btn").addEventListener("click", saveSettings);
  document.getElementById("ws-new-semester-btn")?.addEventListener("click", () => {
    EM_COMMON.openNewSemesterModal?.(async () => {
      await loadWorkspaceSettingsUI();
      await populateCourseSelect();
      await refreshRagStatus();
    });
  });
  document.getElementById("ws-wizard-btn")?.addEventListener("click", () => {
    EM_COMMON.openProfileWizardModal?.(async () => {
      await loadWorkspaceSettingsUI();
      await populateCourseSelect();
    });
  });
  document.getElementById("p-apply-preset-btn")?.addEventListener("click", async () => {
    const presetId = document.getElementById("p-preset")?.value;
    if (!presetId || !window.EM_WORKSPACE) return;
    const createSubjects = confirm("Appliquer ce modèle de profil ? (OK pour appliquer aussi les matières modèles si le semestre actif est vide, Annuler pour annuler)");
    if (!createSubjects) return;
    const updated = await window.EM_WORKSPACE.applyPreset(presetId, { keepStudentName: true, createSubjectsIfEmpty: true });
    fillProfileFormFields(updated);
    await populateCourseSelect();
    EM_COMMON.toast("Modèle de profil appliqué ✅");
  });
  document.getElementById("p-add-group-filter-btn")?.addEventListener("click", () => {
    draftGroupFilters.push({
      id: `grp-${draftGroupFilters.length + 1}`,
      label: "Groupe",
      pattern: "^Grp\\s*(\\d+)",
      options: [{ value: "1", label: "Groupe 1" }, { value: "2", label: "Groupe 2" }],
      defaultValue: "",
    });
    renderGroupFiltersEditor();
  });
  document.getElementById("p-save-profile-btn")?.addEventListener("click", async () => {
    if (!window.EM_WORKSPACE) return;
    try {
      const keywords = (document.getElementById("p-highlight-keywords")?.value || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await window.EM_WORKSPACE.saveProfile({
        appName: document.getElementById("p-app-name")?.value.trim() || "EducMaths",
        studentName: document.getElementById("p-student-name")?.value.trim() || "",
        institution: document.getElementById("p-institution")?.value.trim() || "",
        institutionShort: document.getElementById("p-institution-short")?.value.trim() || "",
        level: document.getElementById("p-level")?.value.trim() || "",
        track: document.getElementById("p-track")?.value.trim() || "",
        domainLabel: document.getElementById("p-domain-label")?.value.trim() || "Général",
        edtAdapter: document.getElementById("p-edt-adapter")?.value || "generic",
        aiPersona: document.getElementById("p-ai-persona")?.value.trim() || "",
        highlightKeywords: keywords,
        groupFilters: draftGroupFilters,
      });
      fillProfileFormFields(updated);
      EM_COMMON.toast("Profil enregistré ✅");
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`, 5000);
    }
  });
  document.getElementById("p-export-pack-btn")?.addEventListener("click", async () => {
    if (!window.EM_WORKSPACE) return;
    const pack = await window.EM_WORKSPACE.exportProfilePack({ includeActiveSemesterTemplate: true });
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `educmaths-profil-${EM_COMMON.slugify(pack.profile?.institutionShort || pack.profile?.id || "pack")}.json`;
    a.click();
    EM_COMMON.toast("Pack de profil exporté (sans données personnelles ni clés API) ✅");
  });
  document.getElementById("p-import-pack-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !window.EM_WORKSPACE) return;
    try {
      const text = await EM_DB.fileToText(file);
      const rawPack = JSON.parse(text);
      const createSem = Boolean(rawPack.semesterTemplate) && confirm("Créer aussi un nouveau semestre avec les matières de ce pack ? (Annuler = appliquer uniquement au profil)");
      const res = await window.EM_WORKSPACE.importProfilePack(rawPack, { createSemester: createSem });
      await loadWorkspaceSettingsUI();
      await populateCourseSelect();
      EM_COMMON.toast(res.createdSemester ? `Pack importé et semestre ${res.createdSemester.label} créé ✅` : "Pack de profil importé ✅");
    } catch (err) {
      EM_COMMON.toast(`⚠️ Import pack impossible : ${err.message}`, 5000);
    }
    e.target.value = "";
  });
  document.getElementById("reload-all-keys-btn")?.addEventListener("click", reloadAllKeysFromConfig);
  document.querySelectorAll("[data-reload-key]").forEach((btn) => {
    btn.addEventListener("click", () => reloadKeyFromConfig(btn.dataset.reloadKey));
  });
  apiKeysChangeHandler = () => { refreshApiKeyInputsFromDb().catch(() => {}); };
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
  document.getElementById("export-data-btn").addEventListener("click", async () => {
    const dump = await EM_DB.exportAllData();
    const blob = new Blob([JSON.stringify(dump, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `educmaths-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    EM_COMMON.toast("Sauvegarde exportée ✅");
  });

  document.getElementById("import-data-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const approved = window.confirm(
      "⚠️ L'import de sauvegarde remplace les données locales actuelles. Pour une restauration propre, il est recommandé de vider d'abord les données actuelles. Continuer ?"
    );
    if (!approved) {
      e.target.value = "";
      return;
    }
    try {
      const text = await EM_DB.fileToText(file);
      const dump = JSON.parse(text);
      if (!dump || dump._app !== "educmaths" || !dump.stores || typeof dump.stores !== "object") {
        throw new Error("Fichier de sauvegarde invalide.");
      }
      await EM_DB.replaceAllData(dump);
      const status = EM_DB.getServerStatus ? EM_DB.getServerStatus() : null;
      if (status && status.pendingSync) {
        EM_COMMON.toast("⚠️ Sauvegarde appliquée localement, mais non enregistrée sur le serveur local (vérifie outils/serveur.py).", 6000);
      } else {
        EM_COMMON.toast("Sauvegarde importée ✅ — rechargement…");
        setTimeout(() => window.location.reload(), 600);
      }
    } catch (err) {
      EM_COMMON.toast("Erreur d'import : " + err.message, 5000);
    }
    e.target.value = "";
  });

  document.getElementById("clear-chat-btn").addEventListener("click", async () => {
    if (!confirm("Effacer tout l'historique de chat ?")) return;
    const all = await EM_DB.DB.getAll("chat");
    if (all.length) {
      await EM_DB.DB.batch(all.map((m) => ({ store: "chat", key: m.id, delete: true })));
    }
    await renderChatHistory();
  });

  // ouvrir les réglages automatiquement si le fournisseur choisi n'a pas de clé API définie
  const provider = await EM_AI.getAIProvider();
  const keyGetter = { claude: EM_CLAUDE.claudeApiKey, gemini: EM_GEMINI.geminiApiKey, mistral: EM_MISTRAL.mistralApiKey, nvidia: EM_NVIDIA.nvidiaApiKey, groq: window.EM_GROQ?.groqApiKey }[provider];
  const key = keyGetter ? await keyGetter() : "";
  if (seq === MOUNT_SEQ) {
    applyAssistantTabView();
    if (!key && !isSettingsView()) {
      const card = document.getElementById("settings-card");
      if (card) card.style.display = "block";
    }
    if (!workspaceChangeHandler) {
      workspaceChangeHandler = () => {
        if (!document.getElementById("settings-card")) return;
        loadWorkspaceSettingsUI().catch(() => {});
        populateCourseSelect().catch(() => {});
        refreshRagStatus().catch(() => {});
      };
      document.addEventListener("em:semesterchange", workspaceChangeHandler);
      document.addEventListener("em:workspacechange", workspaceChangeHandler);
    }
  }
}

let applyAssistantTabViewFn = null;
let workspaceChangeHandler = null;
let apiKeysChangeHandler = null;

function onSamePageNavigate(url, { historyMode = "push" } = {}) {
  if (historyMode === "push") history.pushState({ page: "assistant.html", url: url.href }, "", url);
  else if (historyMode === "replace") history.replaceState({ page: "assistant.html", url: url.href }, "", url);
  applyAssistantTabViewFn?.();
}

function unmount() {
  MOUNT_SEQ++;
  applyAssistantTabViewFn = null;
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
