/* ============================================================
   EducMaths — logique de la page Réglages
   ============================================================ */

(function () {
let MOUNT_SEQ = 0;

let serverStatusCleanup = null;

let draftEnabledProviders = null;

function getProviderOrderForUI() {
  const order = Array.isArray(window.EM_AI?.FALLBACK_ORDER)
    ? window.EM_AI.FALLBACK_ORDER
    : ["gemini", "groq", "nvidia", "mistral", "claude", "local"];
  const providers = window.EM_AI?.PROVIDERS || {};
  const isCloud = Boolean(window.EM_CLOUD?.isEnabled?.());
  return order.filter((id) => Boolean(providers[id]) && !(isCloud && id === "local"));
}

function getEffectiveDraftEnabled() {
  if (draftEnabledProviders && typeof draftEnabledProviders === "object") return draftEnabledProviders;
  const defaults = window.EM_AI?.DEFAULT_ENABLED_PROVIDERS || {
    gemini: true,
    groq: true,
    nvidia: true,
    mistral: false,
    claude: false,
    local: false,
  };
  return { ...defaults };
}

function renderProvidersManagerUI() {
  const box = document.getElementById("ai-providers-list");
  const providerSel = document.getElementById("s-provider");
  if (!box || !providerSel) return;
  const providers = window.EM_AI?.PROVIDERS || {};
  const enabledMap = getEffectiveDraftEnabled();
  const order = getProviderOrderForUI();
  let selectedId = providerSel.value;
  if (!providers[selectedId] || !enabledMap[selectedId]) {
    const firstEnabled = order.find((id) => enabledMap[id]);
    if (firstEnabled) {
      selectedId = firstEnabled;
      providerSel.value = firstEnabled;
    }
  }

  // Synchronise le <select> caché pour compatibilité.
  [...providerSel.options].forEach((opt) => {
    opt.disabled = !enabledMap[opt.value];
  });

  const isCloud = Boolean(window.EM_CLOUD?.isEnabled?.());
  if (isCloud && selectedId === "local") {
    const firstEnabled = order.find((id) => enabledMap[id]);
    if (firstEnabled) {
      selectedId = firstEnabled;
      providerSel.value = firstEnabled;
    }
  }
  box.innerHTML = order.map((id) => {
    const p = providers[id];
    const isEnabled = Boolean(enabledMap[id]);
    const isSelected = isEnabled && id === selectedId;
    const badgeHtml = isSelected
      ? `<span class="ai-provider-badge is-primary">Sélectionné</span>`
      : isEnabled
        ? `<span class="ai-provider-badge is-enabled">Activé (secours)</span>`
        : `<span class="ai-provider-badge">Désactivé</span>`;
    const caps = p.capabilities || (p.supportsPdf ? "Texte · PDF · Images" : "Texte");
    return `
      <div class="ai-provider-row ${isSelected ? "is-selected" : ""} ${isEnabled ? "" : "is-disabled"}" data-ai-provider-row="${EM_COMMON.escapeHtml(id)}">
        <div class="ai-provider-main">
          <div class="ai-provider-title">
            <span>${EM_COMMON.escapeHtml(p.label || id)}</span>
            ${badgeHtml}
          </div>
          <div class="ai-provider-caps">${EM_COMMON.escapeHtml(caps)}</div>
        </div>
        <div class="ai-provider-actions">
          <button type="button" class="btn sm ${isSelected ? "primary" : ""}" data-select-provider="${EM_COMMON.escapeHtml(id)}" ${isEnabled ? "" : "disabled"} title="${isEnabled ? "Utiliser comme fournisseur principal" : "Active d’abord ce fournisseur"}">
            ${isSelected ? "✓ Sélectionné" : "Sélectionner"}
          </button>
          <button type="button" class="btn sm ${isEnabled ? "is-ai-done" : "ghost"}" data-toggle-provider="${EM_COMMON.escapeHtml(id)}" aria-pressed="${isEnabled ? "true" : "false"}" title="${isEnabled ? "Désactiver ce fournisseur (exclu de la bascule)" : "Activer ce fournisseur"}">
            ${isEnabled ? "Activé" : "Désactivé"}
          </button>
        </div>
      </div>
    `;
  }).join("");

  box.querySelectorAll("[data-select-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.selectProvider;
      if (!enabledMap[id]) return;
      providerSel.value = id;
      renderProvidersManagerUI();
      updateProviderFieldsVisibility();
    });
  });

  box.querySelectorAll("[data-toggle-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.toggleProvider;
      const nextVal = !enabledMap[id];
      if (!nextVal) {
        const remainingEnabled = order.filter((k) => k !== id && enabledMap[k]);
        if (!remainingEnabled.length) {
          EM_COMMON.toast("⚠️ Garde au moins un fournisseur IA activé.");
          return;
        }
        enabledMap[id] = false;
        if (providerSel.value === id) {
          providerSel.value = remainingEnabled[0];
          EM_COMMON.toast(`${providers[id]?.label || id} désactivé — principal basculé sur ${providers[remainingEnabled[0]]?.label || remainingEnabled[0]}.`);
        }
      } else {
        enabledMap[id] = true;
      }
      draftEnabledProviders = { ...enabledMap };
      if (id === "local") {
        const localChk = document.getElementById("s-local-enabled");
        if (localChk) localChk.checked = nextVal;
      }
      renderProvidersManagerUI();
      updateProviderFieldsVisibility();
    });
  });
}

function updateProviderFieldsVisibility() {
  const provider = document.getElementById("s-provider")?.value;
  if (!provider) return;
  document.querySelectorAll("[data-provider-fields]").forEach((el) => {
    el.style.display = el.dataset.providerFields === provider ? "" : "none";
  });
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
          <button type="button" class="btn sm" data-sem-export-zip="${EM_COMMON.escapeHtml(sem.id)}" title="Télécharger une archive .zip organisée (cours, TD/TP, examens, notes et résumés)">📦 .zip</button>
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
        EM_COMMON.toast("Semestre activé ✅");
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err.message}`, 5000);
      }
    });
  });
  box.querySelectorAll("[data-sem-export-zip]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!window.EM_ARCHIVE?.exportSemesterArchive) {
        EM_COMMON.toast("⚠️ Module d’archive indisponible.");
        return;
      }
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "⏳…";
      try {
        const res = await window.EM_ARCHIVE.exportSemesterArchive({
          semesterId: btn.dataset.semExportZip,
          onProgress: ({ phase, done, total }) => {
            btn.textContent = phase === "download" ? `⏳ ${done}/${total}` : "⏳ ZIP…";
          },
        });
        EM_COMMON.toast(`Archive exportée : ${res.fileName} (${res.entryCount} fichiers) ✅`, 5000);
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err?.message || "Échec export archive."}`, 5000);
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  });
  box.querySelectorAll("[data-sem-archive]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const semId = btn.dataset.semArchive;
        const nextVal = btn.dataset.semNextArchived === "true";
        await window.EM_WORKSPACE.setSemesterArchived(semId, nextVal);
        let purgedMsg = "";
        if (nextVal && window.EM_CLOUD?.isEnabled?.() && typeof window.EM_CLOUD.purgeRagChunksForSemester === "function") {
          const wantPurge = confirm(
            "Semestre archivé !\n\nSouhaites-tu aussi purger l’index RAG de ce semestre dans Supabase pour libérer de l’espace ?\n(Les fichiers dans R2 et l’archive .zip restent intacts.)"
          );
          if (wantPurge) {
            const deleted = await window.EM_CLOUD.purgeRagChunksForSemester(semId);
            purgedMsg = ` · ${deleted} extrait(s) RAG purgé(s)`;
          }
        }
        await loadWorkspaceSettingsUI();
        EM_COMMON.toast((nextVal ? "Semestre archivé 📦" : "Semestre désarchivé ✅") + purgedMsg, 4500);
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
  await renderSemestersListUI();
  fillProfileFormFields(profile);
}

const VOICE_PRESETS_CUSTOM_VALUE = "__custom__";
const VOICE_COMBO_REGISTRY = [];

const HTTP_LOCAL_TTS_MODEL_PRESETS = [
  { value: "kokoro", label: "kokoro (Kokoro-82M — léger & rapide)" },
  { value: "piper", label: "piper (Piper HTTP — ultra-léger)" },
];
const HTTP_LOCAL_TTS_VOICES_BY_MODEL = {
  kokoro: [
    { value: "ff_siwis", label: "ff_siwis (FR féminin)" },
    { value: "af_heart", label: "af_heart (EN féminin)" },
    { value: "af_bella", label: "af_bella (EN féminin)" },
    { value: "am_adam", label: "am_adam (EN masculin)" },
    { value: "bf_emma", label: "bf_emma (UK féminin)" },
  ],
  piper: [
    { value: "fr_FR-siwis-medium", label: "fr_FR-siwis-medium (FR)" },
    { value: "fr_FR-upmc-medium", label: "fr_FR-upmc-medium (FR)" },
    { value: "en_US-lessac-medium", label: "en_US-lessac-medium (EN)" },
  ],
};
const GEMINI_TTS_MODEL_PRESETS = [
  { value: "gemini-2.5-flash-preview-tts", label: "gemini-2.5-flash-preview-tts (standard actuel)" },
  { value: "gemini-3.8-flash-tts", label: "gemini-3.8-flash-tts (nouvelle génération)" },
  { value: "gemini-3.8-flash-lite-tts", label: "gemini-3.8-flash-lite-tts (léger & rapide)" },
];
const GEMINI_TTS_VOICE_PRESETS = [
  { value: "Kore", label: "Kore" },
  { value: "Aoede", label: "Aoede" },
  { value: "Puck", label: "Puck" },
  { value: "Charon", label: "Charon" },
  { value: "Fenrir", label: "Fenrir" },
  { value: "Leda", label: "Leda" },
  { value: "Orus", label: "Orus" },
  { value: "Zephyr", label: "Zephyr" },
];
const GROQ_TTS_MODEL_PRESETS = [
  { value: "canopylabs/orpheus-v1-english", label: "canopylabs/orpheus-v1-english (EN — 200 car./req)" },
  { value: "canopylabs/orpheus-arabic-saudi", label: "canopylabs/orpheus-arabic-saudi (AR — 200 car./req)" },
];
const GROQ_TTS_VOICES_BY_MODEL = {
  "canopylabs/orpheus-v1-english": [
    { value: "autumn", label: "autumn (EN)" },
    { value: "diana", label: "diana (EN)" },
    { value: "hannah", label: "hannah (EN)" },
    { value: "austin", label: "austin (EN)" },
    { value: "daniel", label: "daniel (EN)" },
    { value: "troy", label: "troy (EN)" },
  ],
  "canopylabs/orpheus-arabic-saudi": [
    { value: "fahad", label: "fahad (AR)" },
    { value: "sultan", label: "sultan (AR)" },
    { value: "abdullah", label: "abdullah (AR)" },
    { value: "lulwa", label: "lulwa (AR)" },
    { value: "noura", label: "noura (AR)" },
  ],
};
const GEMINI_S2S_MODEL_PRESETS = [
  { value: "gemini-4-live", label: "gemini-4-live (Gemini 4 Live — temps réel & raisonnement)" },
  { value: "gemini-3.8-live", label: "gemini-3.8-live (Gemini 3.8 Live)" },
  { value: "gemini-3.1-flash-live-preview", label: "gemini-3.1-flash-live-preview (Flash Live preview)" },
  { value: "gemini-2.5-flash-native-audio-preview-12-2025", label: "gemini-2.5-flash-native-audio-preview-12-2025 (legacy preview, 1M TPM)" },
];

function getGeneralTtsVoicePresets() {
  const provider = document.getElementById("s-tts-provider")?.value || "browser";
  if (provider === "browser" && typeof window !== "undefined" && window.EM_VOICE?.hasBrowserTts?.()) {
    const rawVoices = Array.from(window.speechSynthesis?.getVoices?.() || []);
    const sorted = rawVoices.slice().sort((a, b) => {
      const aFr = String(a.lang || "").toLowerCase().startsWith("fr") ? 1 : 0;
      const bFr = String(b.lang || "").toLowerCase().startsWith("fr") ? 1 : 0;
      if (aFr !== bFr) return bFr - aFr;
      const scoreDiff = (window.EM_VOICE.scoreBrowserVoice?.(b, "fr-FR") || 0) - (window.EM_VOICE.scoreBrowserVoice?.(a, "fr-FR") || 0);
      if (scoreDiff !== 0) return scoreDiff;
      return String(a.name || "").localeCompare(String(b.name || ""), "fr");
    });
    const list = [{ value: "", label: "Auto (meilleure voix disponible)" }];
    for (const v of sorted) {
      if (!v?.name) continue;
      const star = window.EM_VOICE.isRecommendedBrowserVoice?.(v) ? "★ " : "";
      list.push({ value: v.name, label: `${star}${v.name} (${v.lang})` });
    }
    return list;
  }
  if (provider === "local") {
    return [
      { value: "", label: "Auto selon la langue (Piper / SAPI / espeak)" },
      { value: "fr", label: "fr (espeak / SAPI français)" },
      { value: "fr-FR", label: "fr-FR" },
      { value: "en-US", label: "en-US" },
    ];
  }
  return [
    { value: "", label: "Auto (utilise le sélecteur dédié ci-dessous)" },
  ];
}

function createPresetCombo(inputId, getOptions, { onChange = null } = {}) {
  const input = document.getElementById(inputId);
  if (!input) return null;
  let select = input.parentElement?.querySelector?.(`[data-combo-for="${inputId}"]`) || null;
  if (!select) {
    select = document.createElement("select");
    select.className = "settings-combo-select";
    select.dataset.comboFor = inputId;
    select.setAttribute("aria-label", input.closest(".field")?.querySelector(".field-label")?.textContent?.trim() || inputId);
    input.classList.add("settings-combo-input");
    const parent = input.parentElement;
    if (parent && getComputedStyle(parent).display === "flex") {
      // Préserve l'alignement quand un bouton (ex. 🔊 Tester) est à côté du champ
      const wrap = document.createElement("div");
      wrap.style.cssText = "flex:1; min-width:0;";
      parent.insertBefore(wrap, input);
      wrap.appendChild(select);
      wrap.appendChild(input);
    } else {
      parent?.insertBefore(select, input);
    }
    select.addEventListener("change", () => {
      if (select.value === VOICE_PRESETS_CUSTOM_VALUE) {
        input.hidden = false;
        input.focus();
      } else {
        input.value = select.value;
        input.hidden = true;
      }
      onChange?.(input.value);
    });
    input.addEventListener("input", () => {
      onChange?.(input.value);
    });
  }

  const sync = ({ fallbackToFirst = false } = {}) => {
    const opts = Array.isArray(getOptions()) ? getOptions() : [];
    const curVal = String(input.value || "").trim();
    select.innerHTML = "";
    for (const o of opts) {
      const optEl = document.createElement("option");
      optEl.value = o.value;
      optEl.textContent = o.label || o.value;
      select.appendChild(optEl);
    }
    const customOpt = document.createElement("option");
    customOpt.value = VOICE_PRESETS_CUSTOM_VALUE;
    customOpt.textContent = "✎ Autre (saisie libre)…";
    select.appendChild(customOpt);

    const hasMatch = opts.some((o) => o.value === curVal);
    if (hasMatch) {
      select.value = curVal;
      input.hidden = true;
    } else if (fallbackToFirst && opts.length) {
      input.value = opts[0].value;
      select.value = opts[0].value;
      input.hidden = true;
    } else {
      select.value = VOICE_PRESETS_CUSTOM_VALUE;
      input.hidden = false;
    }
  };

  return { input, select, sync };
}

let settingsVoicesChangedBound = false;

function initVoicePresetCombos() {
  VOICE_COMBO_REGISTRY.length = 0;
  const generalVoiceCombo = createPresetCombo("s-tts-voice", getGeneralTtsVoicePresets);
  const ttsProviderSel = document.getElementById("s-tts-provider");
  if (ttsProviderSel && !ttsProviderSel.dataset.comboSyncBound) {
    ttsProviderSel.dataset.comboSyncBound = "1";
    ttsProviderSel.addEventListener("change", () => generalVoiceCombo?.sync({ fallbackToFirst: false }));
  }
  if (typeof window !== "undefined" && window.speechSynthesis?.addEventListener && !settingsVoicesChangedBound) {
    settingsVoicesChangedBound = true;
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      if (VOICE_COMBO_REGISTRY[0]?.input?.isConnected) {
        VOICE_COMBO_REGISTRY[0].sync({ fallbackToFirst: false });
      }
    });
  }

  const httpVoiceCombo = createPresetCombo("s-local-tts-http-voice", () => {
    const model = (document.getElementById("s-local-tts-http-model")?.value || "").trim().toLowerCase();
    if (model.includes("piper")) return HTTP_LOCAL_TTS_VOICES_BY_MODEL.piper;
    if (model.includes("kokoro")) return HTTP_LOCAL_TTS_VOICES_BY_MODEL.kokoro;
    return [...HTTP_LOCAL_TTS_VOICES_BY_MODEL.kokoro, ...HTTP_LOCAL_TTS_VOICES_BY_MODEL.piper];
  });
  const httpModelCombo = createPresetCombo("s-local-tts-http-model", () => HTTP_LOCAL_TTS_MODEL_PRESETS, {
    onChange: () => httpVoiceCombo?.sync({ fallbackToFirst: false }),
  });

  const geminiVoiceCombo = createPresetCombo("s-gemini-tts-voice", () => GEMINI_TTS_VOICE_PRESETS);
  const geminiModelCombo = createPresetCombo("s-gemini-tts-model", () => GEMINI_TTS_MODEL_PRESETS, {
    onChange: () => geminiVoiceCombo?.sync({ fallbackToFirst: false }),
  });

  const groqVoiceCombo = createPresetCombo("s-groq-tts-voice", () => {
    const model = (document.getElementById("s-groq-tts-model")?.value || "").trim();
    return GROQ_TTS_VOICES_BY_MODEL[model] || GROQ_TTS_VOICES_BY_MODEL["canopylabs/orpheus-v1-english"];
  });
  const groqModelCombo = createPresetCombo("s-groq-tts-model", () => GROQ_TTS_MODEL_PRESETS, {
    onChange: () => groqVoiceCombo?.sync({ fallbackToFirst: true }),
  });

  const s2sVoiceCombo = createPresetCombo("s-gemini-s2s-voice", () => GEMINI_TTS_VOICE_PRESETS);
  const s2sModelCombo = createPresetCombo("s-gemini-s2s-model", () => GEMINI_S2S_MODEL_PRESETS, {
    onChange: () => s2sVoiceCombo?.sync({ fallbackToFirst: false }),
  });

  [generalVoiceCombo, httpModelCombo, httpVoiceCombo, geminiModelCombo, geminiVoiceCombo, groqModelCombo, groqVoiceCombo, s2sModelCombo, s2sVoiceCombo]
    .filter(Boolean)
    .forEach((c) => VOICE_COMBO_REGISTRY.push(c));
}

function syncVoicePresetCombos() {
  if (!VOICE_COMBO_REGISTRY.length || !VOICE_COMBO_REGISTRY[0]?.input?.isConnected) {
    initVoicePresetCombos();
  }
  VOICE_COMBO_REGISTRY.forEach((c) => c.sync());
}

async function loadSettings() {
  draftEnabledProviders = typeof EM_AI.getEnabledProviders === "function"
    ? await EM_AI.getEnabledProviders()
    : { gemini: true, groq: true, nvidia: true, mistral: false, claude: false, local: false };
  document.getElementById("s-provider").value = await EM_AI.getAIProvider();
  renderProvidersManagerUI();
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
  const geminiSearchGrounding = document.getElementById("s-gemini-search-grounding");
  if (geminiSearchGrounding) {
    geminiSearchGrounding.checked = Boolean(await EM_DB.getSetting("gemini_search_grounding", false));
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
  const localUrlInput = document.getElementById("s-local-url");
  if (localUrlInput && window.EM_LOCAL) {
    localUrlInput.value = await EM_DB.getSetting("local_ai_url", EM_LOCAL.DEFAULT_URL);
  }
  const localModelInput = document.getElementById("s-local-model");
  if (localModelInput && window.EM_LOCAL) {
    localModelInput.value = await EM_DB.getSetting("local_ai_model", "");
  }
  const localEnabledEl = document.getElementById("s-local-enabled");
  if (localEnabledEl) {
    localEnabledEl.checked = Boolean(draftEnabledProviders?.local ?? (await EM_DB.getSetting("local_ai_enabled", false)));
  }
  const localAsrModelEl = document.getElementById("s-local-asr-model");
  if (localAsrModelEl && window.EM_LOCAL) {
    localAsrModelEl.value = await EM_DB.getSetting("local_asr_model", EM_LOCAL.DEFAULT_ASR_MODEL);
  }
  const localAsrEnabledEl = document.getElementById("s-local-asr-enabled");
  if (localAsrEnabledEl) {
    localAsrEnabledEl.checked = Boolean(await EM_DB.getSetting("local_asr_enabled", false));
  }
  if (window.EM_VOICE) {
    const ttsCfg = await EM_VOICE.getTtsSettings();
    const s2sCfg = await EM_VOICE.getS2SSettings();
    const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ""; };
    setV("s-tts-provider", ttsCfg.provider);
    setV("s-tts-voice", ttsCfg.voice);
    setV("s-local-tts-model", ttsCfg.localModel);
    setV("s-local-tts-http-url", ttsCfg.localHttpUrl);
    setV("s-local-tts-http-model", ttsCfg.localHttpModel);
    setV("s-local-tts-http-voice", ttsCfg.localHttpVoice);
    setV("s-local-tts-http-token", ttsCfg.localHttpToken);
    setV("s-gemini-tts-model", ttsCfg.geminiModel);
    setV("s-gemini-tts-voice", ttsCfg.geminiVoice);
    setV("s-groq-tts-model", ttsCfg.groqModel);
    setV("s-groq-tts-voice", ttsCfg.groqVoice);
    setV("s-s2s-provider", s2sCfg.provider);
    setV("s-oral-asr-engine", s2sCfg.asrEngine);
    setV("s-gemini-s2s-model", s2sCfg.geminiModel);
    setV("s-gemini-s2s-voice", s2sCfg.geminiVoice);
    syncVoicePresetCombos();
  }
  updateProviderFieldsVisibility();
  document.getElementById("s-semester-start").value = await EM_DATE.getSemesterStart();
  document.getElementById("s-td-count").value = await EM_DB.getSetting("default_td_slots", 3);
  await loadWorkspaceSettingsUI();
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
    const geminiSearchGrounding = document.getElementById("s-gemini-search-grounding");
    if (geminiSearchGrounding) {
      entries.gemini_search_grounding = Boolean(geminiSearchGrounding.checked);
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
    const localUrlInput = document.getElementById("s-local-url");
    if (localUrlInput && window.EM_LOCAL) {
      entries.local_ai_url = localUrlInput.value.trim() || EM_LOCAL.DEFAULT_URL;
    }
    const localModelInput = document.getElementById("s-local-model");
    if (localModelInput) {
      entries.local_ai_model = localModelInput.value.trim();
    }
    const enabledProvidersSnapshot = getEffectiveDraftEnabled();
    const localEnabledEl = document.getElementById("s-local-enabled");
    if (localEnabledEl) {
      enabledProvidersSnapshot.local = Boolean(localEnabledEl.checked);
      entries.local_ai_enabled = Boolean(localEnabledEl.checked);
    }
    entries.ai_enabled_providers = { ...enabledProvidersSnapshot };
    const localAsrModelEl = document.getElementById("s-local-asr-model");
    if (localAsrModelEl && window.EM_LOCAL) {
      entries.local_asr_model = localAsrModelEl.value.trim() || EM_LOCAL.DEFAULT_ASR_MODEL;
    }
    const localAsrEnabledEl = document.getElementById("s-local-asr-enabled");
    if (localAsrEnabledEl) {
      entries.local_asr_enabled = Boolean(localAsrEnabledEl.checked);
    }
    const setOpt = (key, id, fallback = "") => {
      const el = document.getElementById(id);
      if (el) entries[key] = el.value.trim() || fallback;
    };
    if (window.EM_VOICE) {
      setOpt("tts_provider", "s-tts-provider", EM_VOICE.DEFAULT_TTS_PROVIDER);
      setOpt("tts_voice", "s-tts-voice", "");
      setOpt("local_tts_model", "s-local-tts-model", "");
      setOpt("local_tts_http_url", "s-local-tts-http-url", EM_VOICE.DEFAULT_LOCAL_TTS_HTTP_URL);
      setOpt("local_tts_http_model", "s-local-tts-http-model", EM_VOICE.DEFAULT_LOCAL_TTS_HTTP_MODEL);
      setOpt("local_tts_http_voice", "s-local-tts-http-voice", "");
      setOpt("local_tts_http_token", "s-local-tts-http-token", "");
      setOpt("gemini_tts_model", "s-gemini-tts-model", EM_VOICE.DEFAULT_GEMINI_TTS_MODEL);
      setOpt("gemini_tts_voice", "s-gemini-tts-voice", EM_VOICE.DEFAULT_GEMINI_TTS_VOICE);
      setOpt("groq_tts_model", "s-groq-tts-model", EM_VOICE.DEFAULT_GROQ_TTS_MODEL);
      setOpt("groq_tts_voice", "s-groq-tts-voice", EM_VOICE.DEFAULT_GROQ_TTS_VOICE);
      setOpt("s2s_provider", "s-s2s-provider", EM_VOICE.DEFAULT_S2S_PROVIDER);
      setOpt("oral_asr_engine", "s-oral-asr-engine", "browser");
      setOpt("gemini_s2s_model", "s-gemini-s2s-model", EM_VOICE.DEFAULT_GEMINI_S2S_MODEL);
      setOpt("gemini_s2s_voice", "s-gemini-s2s-voice", EM_VOICE.DEFAULT_GEMINI_S2S_VOICE);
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

const FULL_ASSISTANT_SUGGESTIONS_KEY = "assistant_full_suggestions";
let suggestionsBusy = false;

async function regenerateAssistantSuggestions(statusElement = null) {
  if (suggestionsBusy) return;
  suggestionsBusy = true;
  const settingsBtn = document.getElementById("settings-regenerate-suggestions-btn");
  if (settingsBtn) settingsBtn.disabled = true;
  if (statusElement) statusElement.textContent = "Affinage en cours…";
  try {
    const existing = await EM_DB.getSetting(FULL_ASSISTANT_SUGGESTIONS_KEY, []);
    const msgs = (await EM_DB.DB.getAll("chat")).sort((a, b) => (a.ts || 0) - (b.ts || 0));
    const history = msgs.slice(-12).map((m) => ({ role: m.role, content: m.content }));
    const suggestions = await EM_AI.generateSuggestions({
      blocks: [],
      history,
      existing: Array.isArray(existing) ? existing : [],
      count: 5,
      cacheKey: "suggestions::assistant-full",
    });
    if (suggestions.length) {
      await EM_DB.setSetting(FULL_ASSISTANT_SUGGESTIONS_KEY, suggestions);
    }
    if (statusElement) statusElement.textContent = suggestions.length ? "Suggestions affinées ✅" : "Impossible d’affiner les suggestions.";
  } catch (err) {
    if (statusElement) statusElement.textContent = `Échec : ${err.message}`;
  } finally {
    suggestionsBusy = false;
    if (settingsBtn) settingsBtn.disabled = false;
  }
}

let ragPollTimer = null;
let workspaceChangeHandler = null;
let apiKeysChangeHandler = null;

async function mount() {
  const seq = ++MOUNT_SEQ;
  EM_COMMON.ensureSidebar("settings");
  document.title = "EducMaths — Réglages";
  await loadSettings();
  if (seq !== MOUNT_SEQ) return;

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

  let lastRagSnapshot = null;

  function formatRagInt(n) {
    return (Number(n) || 0).toLocaleString("fr-FR");
  }

  function ragBarFillClass(key) {
    const k = String(key || "").toLowerCase();
    if (k.includes("ollama") || k.includes("nomic")) return "is-ollama";
    if (k.includes("gemini")) return "is-gemini";
    return "is-other";
  }

  function renderRagProgressBars({
    stateLabel = "Prêt",
    stateKind = "ready",
    docs = 0,
    chunks = 0,
    models = [],
    separateEmbeddings = false,
    quota = null,
    activeModel = "",
    minuteInfo = null,
    note = "",
  } = {}) {
    const wrap = document.getElementById("rag-progress-bars");
    if (!wrap) return;
    const esc = EM_COMMON.escapeHtml;
    const badgeClass = stateKind === "busy" ? "is-busy" : (stateKind === "ready" ? "is-ready" : "");
    const safeChunks = Math.max(0, Number(chunks) || 0);

    const summaryParts = [
      `<span class="rag-state-badge ${badgeClass}">${esc(stateLabel)}</span>`,
      `<span><strong>${formatRagInt(docs)}</strong> document(s)</span>`,
      `<span><strong>${formatRagInt(safeChunks)}</strong> extrait(s)</span>`,
    ];
    if (separateEmbeddings) summaryParts.push(`<span>table <code>rag_embeddings</code> séparée</span>`);

    const modelRows = (models || []).map((entry) => {
      const count = Math.max(0, Number(entry.count) || 0);
      const pct = safeChunks > 0 ? Math.min(100, (count / safeChunks) * 100) : 0;
      const pctLabel = pct > 0 && pct < 1 ? pct.toFixed(1) : (pct >= 99.5 && count < safeChunks ? pct.toFixed(1) : String(Math.round(pct * 10) / 10));
      const isAct = activeModel && entry.name === activeModel;
      return `<div class="rag-bar-row">
        <div class="rag-bar-head">
          <span class="rag-bar-label">${esc(entry.name)}${isAct ? ` <span class="rag-bar-active-tag">actif</span>` : ""}</span>
          <span class="rag-bar-meta"><strong>${formatRagInt(count)}</strong> / ${formatRagInt(safeChunks)} (${esc(pctLabel)} %)</span>
        </div>
        <div class="rag-bar-track" role="progressbar" aria-label="${esc(entry.name)}" aria-valuenow="${count}" aria-valuemin="0" aria-valuemax="${safeChunks}">
          <div class="rag-bar-fill ${ragBarFillClass(entry.name)}" style="width:${pct.toFixed(2)}%"></div>
        </div>
      </div>`;
    }).join("");

    let quotaRow = "";
    if (quota && Number(quota.dailyLimit) > 0) {
      const used = Math.max(0, Number(quota.used) || 0);
      const limit = Number(quota.dailyLimit) || 1000;
      const pct = Math.min(100, (used / limit) * 100);
      const tone = pct >= 100 ? "is-danger" : (pct >= 75 ? "is-warn" : "");
      const minText = minuteInfo
        ? ` · ${formatRagInt(minuteInfo.used)}/${formatRagInt(minuteInfo.limit)}/min`
        : ` · ${formatRagInt(quota.minuteLimit || 75)}/min`;
      quotaRow = `<div class="rag-bar-row">
        <div class="rag-bar-head">
          <span class="rag-bar-label">Quota Gemini (jour)</span>
          <span class="rag-bar-meta"><strong>${formatRagInt(used)}</strong> / ${formatRagInt(limit)} (${(Math.round(pct * 10) / 10)} %${esc(minText)})</span>
        </div>
        <div class="rag-bar-track" role="progressbar" aria-label="Quota Gemini jour" aria-valuenow="${used}" aria-valuemin="0" aria-valuemax="${limit}">
          <div class="rag-bar-fill is-quota ${tone}" style="width:${pct.toFixed(2)}%"></div>
        </div>
      </div>`;
    }

    const noteHtml = note ? `<div class="rag-bars-note">${esc(note)}</div>` : "";
    wrap.innerHTML = `<div class="rag-bars-summary">${summaryParts.join("<span>·</span>")}</div>${modelRows}${quotaRow}${noteHtml}`;
    wrap.hidden = false;
  }

  async function refreshRagStatus() {
    const statusEl = document.getElementById("rag-status-text");
    const barsEl = document.getElementById("rag-progress-bars");
    const providerSel = document.getElementById("rag-embed-provider");
    const embedBtn = document.getElementById("rag-embed-btn");
    const reindexBtn = document.getElementById("rag-reindex-btn");
    if (!statusEl || !window.EM_RAG?.getStatus) return;
    try {
      const st = await window.EM_RAG.getStatus();
      if (st.cloud) {
        stopRagPolling();
        const docs = Number(st.docCount ?? st.indexedFiles ?? 0);
        const chunks = Number(st.chunkCount ?? st.totalChunks ?? 0);
        const vecs = Number(st.embeddedCount ?? 0);
        const geminiVecs = Number(st.geminiEmbeddedCount ?? 0);
        const otherVecs = Number(st.otherEmbeddedCount ?? 0);
        const byModel = st.embeddedByModel && typeof st.embeddedByModel === "object" ? st.embeddedByModel : null;
        const quota = st.geminiQuota || null;
        const stateLabel = docs > 0 ? "Prêt (Cloud)" : "Non indexé (Cloud)";
        const models = [];
        if (byModel && Object.keys(byModel).length > 0) {
          Object.entries(byModel)
            .sort(([nameA, countA], [nameB, countB]) => {
              const aGemini = nameA.toLowerCase().includes("gemini") ? 0 : 1;
              const bGemini = nameB.toLowerCase().includes("gemini") ? 0 : 1;
              if (aGemini !== bGemini) return aGemini - bGemini;
              return Number(countB) - Number(countA);
            })
            .forEach(([name, count]) => models.push({ name, count: Number(count) || 0 }));
          if (!models.some((m) => m.name.toLowerCase().includes("gemini"))) {
            models.unshift({ name: "gemini-embedding-001", count: geminiVecs });
          }
        } else {
          models.push({ name: "gemini-embedding-001", count: geminiVecs || vecs });
          if (otherVecs > 0) models.push({ name: "Autre modèle", count: otherVecs });
        }
        const exhaustedToday = Boolean(quota && (quota.exhausted || quota.dailyRemaining <= 0));
        const autoOn = Boolean(window.EM_CLOUD_FILES?.isAutoEmbedEnabled?.() ?? true);
        lastRagSnapshot = {
          docs,
          chunks,
          models,
          separateEmbeddings: Boolean(st.separateEmbeddings),
          quota,
        };
        statusEl.textContent = "";
        statusEl.style.display = "none";
        renderRagProgressBars({
          stateLabel: exhaustedToday ? "Quota jour atteint" : (autoOn ? stateLabel : "Mode manuel"),
          stateKind: exhaustedToday ? "busy" : (docs > 0 ? "ready" : "idle"),
          docs,
          chunks,
          models,
          separateEmbeddings: Boolean(st.separateEmbeddings),
          quota,
          activeModel: "gemini-embedding-001",
          note: exhaustedToday
            ? "Pause quotidienne active (tu peux la lever avec « ↺ Réessayer le quota » si AI Studio affiche encore des appels disponibles)."
            : quota
              ? (autoOn
                ? "En cloud, Gemini est le modèle actif (automatique en arrière-plan). Les erreurs 429/503 sont remboursées du compteur local."
                : "Vectorisation automatique en pause — clique sur « ✨ Vectoriser avec Gemini » pour lancer un lot manuellement.")
              : "",
        });
        if (reindexBtn) reindexBtn.disabled = false;
        const unlockBtn = document.getElementById("rag-quota-unlock-btn");
        if (unlockBtn) unlockBtn.style.display = exhaustedToday ? "" : "none";
        if (embedBtn) {
          embedBtn.disabled = exhaustedToday;
          embedBtn.textContent = exhaustedToday
            ? "⏳ Reprise automatique demain"
            : (otherVecs > 0 ? "✨ Vectoriser avec Gemini (séparé)" : "✨ Vectoriser avec Gemini");
        }
        return;
      }
      const byModel = st.embeddedByModel || {};
      const ollamaModelName = `ollama:${st.ollamaModel || "nomic-embed-text"}`;
      const geminiModelName = st.embeddingModel || "gemini-embedding-001";
      const ollamaCount = byModel[ollamaModelName] || 0;
      const geminiCount = byModel[geminiModelName] || 0;
      if (providerSel && !providerSel.dataset.userChanged) {
        let savedProvider = "";
        try { savedProvider = localStorage.getItem("em_rag_embed_provider") || ""; } catch (_) { /* ignore */ }
        // En mode local, Ollama est le moteur par défaut (même si le service n'est pas encore démarré)
        providerSel.value = (savedProvider === "ollama" || savedProvider === "gemini") ? savedProvider : "ollama";
      }
      const selected = providerSel ? providerSel.value : "ollama";
      const activeCount = selected === "ollama" ? ollamaCount : geminiCount;
      const embPct = st.totalChunks ? Math.round((activeCount / st.totalChunks) * 100) : 0;
      const stateTag = st.indexing ? "Indexation en cours…" : st.embedding ? "Vectorisation en cours…" : st.ready ? "Prêt" : "Non indexé";
      const ollamaTag = st.ollamaAvailable
        ? (st.ollamaHasModel ? "Ollama prêt (nomic-embed-text)" : "Ollama détecté (modèle nomic-embed-text à télécharger)")
        : "Ollama non détecté";
      const models = [
        { name: ollamaModelName, count: ollamaCount },
        { name: geminiModelName, count: geminiCount },
      ];
      Object.entries(byModel).forEach(([name, count]) => {
        if (name !== ollamaModelName && name !== geminiModelName) {
          models.push({ name, count: Number(count) || 0 });
        }
      });
      statusEl.textContent = "";
      statusEl.style.display = "none";
      renderRagProgressBars({
        stateLabel: stateTag,
        stateKind: (st.embedding || st.indexing) ? "busy" : (st.ready ? "ready" : "idle"),
        docs: st.indexedFiles || 0,
        chunks: st.totalChunks || 0,
        models,
        activeModel: selected === "ollama" ? ollamaModelName : geminiModelName,
        note: ollamaTag,
      });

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
    } catch (err) {
      stopRagPolling();
      if (barsEl) barsEl.hidden = true;
      statusEl.style.display = "";
      statusEl.textContent = (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.())
        ? `Index RAG cloud indisponible (${err?.message || "erreur réseau"}).`
        : "Index RAG indisponible (lance python outils/serveur.py).";
    }
  }

  const ragProviderSel = document.getElementById("rag-embed-provider");
  if (ragProviderSel) {
    try {
      const savedProvider = localStorage.getItem("em_rag_embed_provider");
      if (savedProvider === "ollama" || savedProvider === "gemini") {
        ragProviderSel.value = savedProvider;
      } else {
        ragProviderSel.value = "ollama";
      }
    } catch (_) {
      ragProviderSel.value = "ollama";
    }
  }
  ragProviderSel?.addEventListener("change", () => {
    ragProviderSel.dataset.userChanged = "1";
    try { localStorage.setItem("em_rag_embed_provider", ragProviderSel.value); } catch (_) { /* ignore */ }
    refreshRagStatus();
  });
  const ragAutoEmbedToggle = document.getElementById("rag-auto-embed-toggle");
  if (ragAutoEmbedToggle && window.EM_CLOUD_FILES?.isAutoEmbedEnabled) {
    ragAutoEmbedToggle.checked = window.EM_CLOUD_FILES.isAutoEmbedEnabled();
    ragAutoEmbedToggle.addEventListener("change", () => {
      const enabled = window.EM_CLOUD_FILES.setAutoEmbedEnabled(ragAutoEmbedToggle.checked);
      EM_COMMON.toast(
        enabled
          ? "Vectorisation Gemini automatique activée ✅"
          : "Vectorisation Gemini automatique mise en pause.",
        3000
      );
      refreshRagStatus();
    });
  }
  const ragQuotaUnlockBtn = document.getElementById("rag-quota-unlock-btn");
  ragQuotaUnlockBtn?.addEventListener("click", () => {
    window.EM_RAG?.clearGeminiDailyQuotaLock?.({ used: 0 });
    EM_COMMON.toast("Compteur local remis à 0 et verrou levé — Google AI Studio contrôle la vraie limite ✅", 4000);
    refreshRagStatus();
  });
  let autoRunBaseGeminiCount = null;
  document.addEventListener("em:rag-embed-progress", (ev) => {
    const info = ev?.detail;
    if (!info || !lastRagSnapshot) return;
    if (info.phase === "daily_exhausted" || info.phase === "complete" || info.phase === "error" || info.phase === "idle") {
      autoRunBaseGeminiCount = null;
      refreshRagStatus();
      return;
    }
    if (autoRunBaseGeminiCount === null) {
      autoRunBaseGeminiCount = lastRagSnapshot.models.find((m) => m.name.toLowerCase().includes("gemini"))?.count || 0;
    }
    const liveModels = lastRagSnapshot.models.map((m) => (
      m.name.toLowerCase().includes("gemini")
        ? { ...m, count: autoRunBaseGeminiCount + (Number(info.computed) || 0) }
        : m
    ));
    const liveQuota = info.dailyLimit
      ? { used: Number(info.dailyUsed) || 0, dailyLimit: Number(info.dailyLimit), exhausted: false }
      : lastRagSnapshot.quota;
    renderRagProgressBars({
      stateLabel: info.phase === "wait" ? "Pause limite Gemini…" : "Vectorisation auto…",
      stateKind: "busy",
      docs: lastRagSnapshot.docs,
      chunks: lastRagSnapshot.chunks,
      models: liveModels,
      separateEmbeddings: lastRagSnapshot.separateEmbeddings,
      quota: liveQuota,
      activeModel: "gemini-embedding-001",
      minuteInfo: info.minuteLimit ? { used: Number(info.minuteUsed) || 0, limit: Number(info.minuteLimit) } : null,
      note: info.phase === "wait"
        ? `Pause automatique (${info.minuteUsed}/${info.minuteLimit}/min) : reprise dans ~${Math.max(1, Math.ceil((Number(info.waitMs) || 1000) / 1000))} s…`
        : `Vectorisation Gemini en arrière-plan : +${info.computed || 0} enregistré(s)${info.failed ? ` · ${info.failed} erreur(s)` : ""}.`,
    });
  });
  refreshRagStatus();

  const ragReindexBtn = document.getElementById("rag-reindex-btn");
  const ragEmbedBtn = document.getElementById("rag-embed-btn");
  const migrateNoteImgsBtn = document.getElementById("cloud-migrate-note-images-btn");
  migrateNoteImgsBtn?.addEventListener("click", async () => {
    if (!window.EM_CLOUD_FILES?.migrateBase64NoteImagesToR2) return;
    migrateNoteImgsBtn.disabled = true;
    migrateNoteImgsBtn.textContent = "⏳ Migration…";
    try {
      const res = await window.EM_CLOUD_FILES.migrateBase64NoteImagesToR2({
        onProgress: ({ migratedImages }) => {
          migrateNoteImgsBtn.textContent = `⏳ ${migratedImages} image(s)…`;
        },
      });
      EM_COMMON.toast(
        res.migratedImages > 0
          ? `${res.migratedImages} image(s) migrée(s) vers R2 (${res.updatedRecords} fiche(s)) ✅`
          : "Aucune image base64 à migrer ✅",
        5000
      );
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err?.message || "Échec migration images."}`, 5000);
    } finally {
      migrateNoteImgsBtn.disabled = false;
      migrateNoteImgsBtn.textContent = "🖼 Migrer images notes → R2";
    }
  });
  const importArchiveInput = document.getElementById("ws-import-archive-input");
  importArchiveInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !window.EM_ARCHIVE?.importSemesterArchive) return;
    EM_COMMON.toast("Import de l’archive .zip en cours…", 4000);
    try {
      const res = await window.EM_ARCHIVE.importSemesterArchive(file, {
        onProgress: ({ phase, done, total }) => {
          if (phase === "upload") {
            const st = document.getElementById("rag-status-text");
            if (st) st.textContent = `Import archive : envoi R2 ${done}/${total}…`;
          }
        },
      });
      await loadWorkspaceSettingsUI();
      EM_COMMON.toast(`Archive importée (${res.recordCount} enregistrement(s), ${res.uploadedFiles} fichier(s) R2) ✅`, 5500);
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err?.message || "Échec import archive."}`, 5500);
    }
  });
  ragReindexBtn?.addEventListener("click", async () => {
    const statusEl = document.getElementById("rag-status-text");
    ragReindexBtn.disabled = true;
    if (ragEmbedBtn) ragEmbedBtn.disabled = true;
    if (statusEl) {
      statusEl.style.display = "";
      statusEl.textContent = "Réindexation des fichiers en cours…";
    }
    try {
      const res = await window.EM_RAG.reindex({
        force: false,
        embed: false,
        onProgress: ({ done, total, fileName }) => {
          if (statusEl) {
            statusEl.textContent = `Indexation cloud : ${done}/${total} — ${fileName || ""}…`;
          }
        },
      });
      const s = res.sync || {};
      const parts = [`${s.indexed || 0} indexé(s)`];
      if (s.notesIndexed) parts.push(`${s.notesIndexed} note(s)`);
      if (s.resumesIndexed) parts.push(`${s.resumesIndexed} résumé(s)`);
      if (s.skipped) parts.push(`${s.skipped} déjà à jour/ignoré(s)`);
      if (s.failed) parts.push(`${s.failed} erreur(s)`);
      EM_COMMON.toast(`Index RAG mis à jour : ${parts.join(", ")} ✅`);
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
    const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
    if (isCloud) {
      ragEmbedBtn.disabled = true;
      ragEmbedBtn.textContent = "⏳ Vectorisation Gemini…";
      if (ragReindexBtn) ragReindexBtn.disabled = true;
      const baseSnapshot = lastRagSnapshot ? {
        ...lastRagSnapshot,
        models: lastRagSnapshot.models.map((m) => ({ ...m })),
      } : null;
      const baseGeminiCount = baseSnapshot
        ? (baseSnapshot.models.find((m) => m.name.toLowerCase().includes("gemini"))?.count || 0)
        : 0;
      if (statusEl) {
        statusEl.style.display = "";
        statusEl.textContent = "Vectorisation cloud Gemini en cours depuis le navigateur…";
      }
      try {
        const res = await window.EM_RAG.reindex({
          force: false,
          embed: true,
          embeddingProvider: "gemini",
          onProgress: (info) => {
            if (!info) return;
            if (baseSnapshot) {
              const liveModels = baseSnapshot.models.map((m) => (
                m.name.toLowerCase().includes("gemini")
                  ? { ...m, count: baseGeminiCount + (Number(info.computed) || 0) }
                  : m
              ));
              const liveQuota = info.dailyLimit
                ? { used: Number(info.dailyUsed) || 0, dailyLimit: Number(info.dailyLimit) }
                : baseSnapshot.quota;
              renderRagProgressBars({
                stateLabel: info.phase === "wait" ? "Pause limite Gemini…" : "Vectorisation Gemini…",
                stateKind: "busy",
                docs: baseSnapshot.docs,
                chunks: baseSnapshot.chunks,
                models: liveModels,
                separateEmbeddings: baseSnapshot.separateEmbeddings,
                quota: liveQuota,
                activeModel: "gemini-embedding-001",
                minuteInfo: info.minuteLimit ? { used: Number(info.minuteUsed) || 0, limit: Number(info.minuteLimit) } : null,
                note: info.phase === "wait"
                  ? `Pause automatique (${info.minuteUsed}/${info.minuteLimit}/min) : reprise dans ~${Math.max(1, Math.ceil((Number(info.waitMs) || 1000) / 1000))} s…`
                  : `${info.computed || 0} calculé(s)${info.failed ? ` · ${info.failed} erreur(s)` : ""} sur cette session.`,
              });
            }
            if (!statusEl) return;
            if (info.phase === "wait") {
              const secs = Math.max(1, Math.ceil((Number(info.waitMs) || 1000) / 1000));
              statusEl.textContent = `Pause limite Gemini (${info.minuteUsed}/${info.minuteLimit}/min) : reprise dans ~${secs} s (${info.computed} calculé(s), jour ${info.dailyUsed}/${info.dailyLimit})…`;
              return;
            }
            const qTxt = info.dailyLimit ? ` · jour ${info.dailyUsed}/${info.dailyLimit}` : "";
            statusEl.textContent = `Vectorisation Gemini cloud : ${info.done}/${info.total} (${info.computed} calculé(s)${info.failed ? `, ${info.failed} erreur(s)` : ""}${qTxt})…`;
          },
        });
        const msg = res.stoppedByQuota
          ? `${res.error || "Limite Gemini atteinte."} Progression sauvegardée : ${res.computed || 0} extrait(s) vectorisé(s), ${res.remaining || 0} restant(s).`
          : res.error
            ? `Vectorisation interrompue (${res.error}) : ${res.computed || 0} extrait(s) vectorisé(s), ${res.remaining || 0} restant(s). Tu peux relancer pour reprendre.`
            : `Embeddings Gemini cloud : ${res.computed || 0} extrait(s) vectorisé(s), ${res.remaining || 0} restant(s) ✅`;
        EM_COMMON.toast(msg, (res.error || res.stoppedByQuota) ? 6500 : 4500);
      } catch (err) {
        EM_COMMON.toast(`Échec embeddings Gemini : ${err.message}`, 5000);
      } finally {
        if (ragReindexBtn) ragReindexBtn.disabled = false;
        ragEmbedBtn.disabled = false;
        await refreshRagStatus();
      }
      return;
    }
    const provider = document.getElementById("rag-embed-provider")?.value || "ollama";
    ragEmbedBtn.disabled = true;
    ragEmbedBtn.textContent = "⏳ Démarrage…";
    if (ragReindexBtn) ragReindexBtn.disabled = true;
    if (statusEl) {
      statusEl.style.display = "";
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

  document.getElementById("settings-regenerate-suggestions-btn")?.addEventListener("click", () => {
    regenerateAssistantSuggestions(document.getElementById("settings-suggestions-status"));
  });
  document.getElementById("s-provider").addEventListener("change", () => {
    renderProvidersManagerUI();
    updateProviderFieldsVisibility();
  });
  document.getElementById("s-local-enabled")?.addEventListener("change", (e) => {
    const map = getEffectiveDraftEnabled();
    map.local = Boolean(e.target?.checked);
    draftEnabledProviders = { ...map };
    renderProvidersManagerUI();
  });
  document.getElementById("s-local-preset-ollama")?.addEventListener("click", () => {
    const el = document.getElementById("s-local-url");
    if (el && window.EM_LOCAL) el.value = EM_LOCAL.DEFAULT_URL;
  });
  document.getElementById("s-local-preset-lmstudio")?.addEventListener("click", () => {
    const el = document.getElementById("s-local-url");
    if (el && window.EM_LOCAL) el.value = EM_LOCAL.LMSTUDIO_URL;
  });
  document.getElementById("s-local-detect-btn")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("s-local-status");
    const url = document.getElementById("s-local-url")?.value.trim() || window.EM_LOCAL?.DEFAULT_URL;
    if (!window.EM_LOCAL) return;
    if (statusEl) statusEl.textContent = "Détection des modèles locaux…";
    try {
      const models = await EM_LOCAL.listModels(url);
      const list = document.getElementById("local-model-options");
      if (list && models.length) {
        list.innerHTML = models.map((m) => `<option value="${EM_COMMON.escapeHtml(m.id)}">${EM_COMMON.escapeHtml(m.label || m.id)}</option>`).join("");
      }
      const modelInp = document.getElementById("s-local-model");
      if (modelInp && !modelInp.value.trim() && models[0]?.id) modelInp.value = models[0].id;
      if (statusEl) statusEl.textContent = models.length ? `✅ ${models.length} modèle(s) détecté(s) : ${models.slice(0, 6).map((m) => m.id).join(", ")}` : "Serveur local accessible, mais aucun modèle installé.";
    } catch (err) {
      if (statusEl) statusEl.textContent = `⚠️ ${err.message}`;
    }
  });
  document.getElementById("s-tts-test-btn")?.addEventListener("click", async () => {
    if (!window.EM_VOICE) return;
    const provider = document.getElementById("s-tts-provider")?.value || "browser";
    const voice = document.getElementById("s-tts-voice")?.value.trim() || "";
    const testText = "Bonjour ! La synthèse vocale d'EducMaths fonctionne correctement.";
    if (provider === "local-openai") {
      try {
        const audio = await EM_VOICE.synthesizeLocalOpenAiHttp({
          text: testText,
          baseUrl: document.getElementById("s-local-tts-http-url")?.value.trim() || EM_VOICE.DEFAULT_LOCAL_TTS_HTTP_URL,
          model: document.getElementById("s-local-tts-http-model")?.value.trim() || EM_VOICE.DEFAULT_LOCAL_TTS_HTTP_MODEL,
          voice: document.getElementById("s-local-tts-http-voice")?.value.trim() || voice,
          token: document.getElementById("s-local-tts-http-token")?.value.trim() || "",
        });
        const played = await EM_VOICE.playBase64Audio(audio.audioBase64, audio.mimeType);
        if (!played?.ok) EM_COMMON.toast(`⚠️ Lecture audio échouée : ${played?.error?.message || "erreur"}`, 5000);
      } catch (err) {
        EM_COMMON.toast(`⚠️ Test voix échoué : ${err?.message || "HTTP local indisponible"}`, 5000);
      }
      return;
    }
    const model = provider === "local"
      ? (document.getElementById("s-local-tts-model")?.value.trim() || "")
      : provider === "gemini"
        ? (document.getElementById("s-gemini-tts-model")?.value.trim() || EM_VOICE.DEFAULT_GEMINI_TTS_MODEL)
        : provider === "groq"
          ? (document.getElementById("s-groq-tts-model")?.value.trim() || EM_VOICE.DEFAULT_GROQ_TTS_MODEL)
          : "";
    const res = await EM_VOICE.speak({
      text: testText,
      lang: "fr-FR",
      provider,
      voice: voice || (provider === "gemini" ? document.getElementById("s-gemini-tts-voice")?.value.trim() : provider === "groq" ? document.getElementById("s-groq-tts-voice")?.value.trim() : ""),
      model,
      fallbackToBrowser: false,
    });
    if (!res?.ok) EM_COMMON.toast(`⚠️ Test voix échoué : ${res?.error?.message || "moteur indisponible"}`, 5000);
  });
  (async () => {
    const vEl = document.getElementById("voice-status-text");
    if (!vEl || !window.EM_VOICE?.getVoiceStatus) return;
    try {
      const cfg = window.EM_CLOUD?.detectConfig ? await window.EM_CLOUD.detectConfig() : null;
      if (cfg?.enabled) {
        vEl.textContent = "Mode Cloud — synthèse navigateur, Gemini et Groq disponibles (détection locale Ollama/Whisper inactive en ligne).";
        return;
      }
      const st = await EM_VOICE.getVoiceStatus();
      const parts = [];
      parts.push(`Ollama : ${st.localAi?.ollama?.available ? `✅ (${(st.localAi.ollama.models || []).length} modèle(s))` : "arrêté"}`);
      parts.push(`LM Studio : ${st.localAi?.lmStudio?.available ? "✅" : "arrêté"}`);
      parts.push(`TTS local : ${st.tts?.localAvailable ? `✅ (${st.tts.engines.join(", ")})` : "navigateur seul"}`);
      parts.push(`HTTP local : ${st.tts?.httpLocal?.available ? "✅" : "arrêté"}`);
      parts.push(`ASR local : ${st.asr?.localAvailable ? `✅ (${st.asr.engines.join(", ")})` : "non installé"}`);
      vEl.textContent = parts.join(" · ");
    } catch (_) {
      vEl.textContent = "Détection locale indisponible (lance python outils/serveur.py).";
    }
  })();
  document.getElementById("save-settings-btn").addEventListener("click", saveSettings);
  const tdCountInput = document.getElementById("s-td-count");
  const adjustTdCount = (delta) => {
    if (!tdCountInput) return;
    const min = Number(tdCountInput.min) || 1;
    const max = Number(tdCountInput.max) || 20;
    const cur = Number(tdCountInput.value) || min;
    tdCountInput.value = String(Math.max(min, Math.min(max, cur + delta)));
  };
  document.getElementById("s-td-count-dec")?.addEventListener("click", () => adjustTdCount(-1));
  document.getElementById("s-td-count-inc")?.addEventListener("click", () => adjustTdCount(1));
  document.getElementById("ws-new-semester-btn")?.addEventListener("click", () => {
    EM_COMMON.openNewSemesterModal?.(async () => {
      await loadWorkspaceSettingsUI();
      await refreshRagStatus();
    });
  });
  document.getElementById("ws-wizard-btn")?.addEventListener("click", () => {
    EM_COMMON.openProfileWizardModal?.(async () => {
      await loadWorkspaceSettingsUI();
    });
  });
  document.getElementById("p-apply-preset-btn")?.addEventListener("click", async () => {
    const presetId = document.getElementById("p-preset")?.value;
    if (!presetId || !window.EM_WORKSPACE) return;
    const createSubjects = confirm("Appliquer ce modèle de profil ? (OK pour appliquer aussi les matières modèles si le semestre actif est vide, Annuler pour annuler)");
    if (!createSubjects) return;
    const updated = await window.EM_WORKSPACE.applyPreset(presetId, { keepStudentName: true, createSubjectsIfEmpty: true });
    fillProfileFormFields(updated);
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

  const readerCacheStatsEl = document.getElementById("reader-cache-stats");
  const clearReaderCacheBtn = document.getElementById("clear-reader-cache-btn");
  const refreshReaderCacheStats = async () => {
    if (!readerCacheStatsEl) return;
    if (!window.EM_READER_CACHE?.getCacheStats) {
      readerCacheStatsEl.textContent = "Cache indisponible dans ce navigateur.";
      if (clearReaderCacheBtn) clearReaderCacheBtn.disabled = true;
      return;
    }
    const { count, totalBytes } = await window.EM_READER_CACHE.getCacheStats();
    const sizeLabel = window.EM_COMMON?.formatBytes ? window.EM_COMMON.formatBytes(totalBytes) : `${totalBytes} o`;
    readerCacheStatsEl.textContent = count > 0
      ? `${count} fichier${count > 1 ? "s" : ""} en cache (${sizeLabel})`
      : "Aucun fichier en cache (0 o)";
    if (clearReaderCacheBtn) clearReaderCacheBtn.disabled = count === 0;
  };
  refreshReaderCacheStats().catch(() => {});
  if (clearReaderCacheBtn) {
    clearReaderCacheBtn.addEventListener("click", async () => {
      if (!window.EM_READER_CACHE?.clearFiles) return;
      clearReaderCacheBtn.disabled = true;
      await window.EM_READER_CACHE.clearFiles();
      await refreshReaderCacheStats();
      EM_COMMON.toast("Cache local du lecteur vidé ✅");
    });
  }

  if (!workspaceChangeHandler) {
    workspaceChangeHandler = () => {
      if (!document.getElementById("settings-card")) return;
      loadWorkspaceSettingsUI().catch(() => {});
      refreshRagStatus().catch(() => {});
    };
    document.addEventListener("em:semesterchange", workspaceChangeHandler);
    document.addEventListener("em:workspacechange", workspaceChangeHandler);
  }
  if (window.EM_CLOUD_FILES?.autoMount) {
    window.EM_CLOUD_FILES.autoMount();
  }
  if (serverStatusCleanup) {
    serverStatusCleanup();
    serverStatusCleanup = null;
  }
  if (window.EM_COMMON?.bindServerStatusControl) {
    serverStatusCleanup = window.EM_COMMON.bindServerStatusControl(
      document.getElementById("server-status-pill"),
      document.getElementById("server-status-detail")
    );
  }
}

function unmount() {
  MOUNT_SEQ++;
  if (serverStatusCleanup) {
    serverStatusCleanup();
    serverStatusCleanup = null;
  }
  if (ragPollTimer) {
    clearInterval(ragPollTimer);
    ragPollTimer = null;
  }
  if (workspaceChangeHandler) {
    document.removeEventListener("em:semesterchange", workspaceChangeHandler);
    document.removeEventListener("em:workspacechange", workspaceChangeHandler);
    workspaceChangeHandler = null;
  }
  if (apiKeysChangeHandler) {
    document.removeEventListener("em:apikeyschange", apiKeysChangeHandler);
    apiKeysChangeHandler = null;
  }
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("reglages.html", { mount, unmount });
} else {
  mount();
}
})();
