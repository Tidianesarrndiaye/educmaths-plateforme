/* ============================================================
   EducMaths — Contrôleur dictée & transcription vocale
   Module extrait de js/app-cours.js (window.EM_COURS_DICTATION).
   Gère : UI du lecteur de segments, capture audio par chunks (Groq/Gemini/NVIDIA),
   streaming WebSocket Gemini Live, Web Speech API et mode arrière-plan.
   ============================================================ */

(function (global) {
let speechRecognizer = null;
let activeStopRecordingHandler = null;
let isRecording = false;
let recordingShouldContinue = false;
let restartAttemptsInARow = 0;
let recognitionStartedAt = 0;
// Erreurs qui signifient qu'il est inutile de relancer (permission refusée, pas de micro...) :
// tout le reste (réseau, silence, coupure "aborted"...) est transitoire et géré par le
// redémarrage automatique dans onend, pour que la dictée continue tant que l'utilisateur
// n'a pas cliqué sur "Arrêter".
const SPEECH_FATAL_ERRORS = new Set(["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"]);

function stopRecordingIfActive() {
  if (isRecording && typeof activeStopRecordingHandler === "function") {
    activeStopRecordingHandler();
  } else if (isRecording && speechRecognizer) {
    recordingShouldContinue = false;
    try { speechRecognizer.stop(); } catch (_) { /* déjà arrêté */ }
  }
}

function initTranscription(ctx) {
  const getSubject = ctx.getSubject;
  const getCourse = ctx.getCourse;
  const getCurrentNoteName = ctx.getCurrentNoteName;
  const updateTranscriptTargetSelectLabel = ctx.updateTranscriptTargetSelectLabel;
  const insertIntoTargetNote = ctx.insertIntoTargetNote;
  const persistTranscriptSession = (sessionStore, { removeIfEmpty = false } = {}) =>
    EM_COURS_DICTATION_FORMAT.persistTranscriptSession(sessionStore, {
      removeIfEmpty,
      subject: getSubject(),
      course: getCourse(),
    });
  const clearPersistedTranscriptDraft = () =>
    EM_COURS_DICTATION_FORMAT.clearPersistedTranscriptDraft(getSubject(), getCourse());
  const readPersistedTranscriptDraft = () =>
    EM_COURS_DICTATION_FORMAT.readPersistedTranscriptDraft(getSubject(), getCourse());
  const formatAiUsageSuffix = (meta) => EM_COURS_DICTATION_FORMAT.formatAiUsageSuffix(meta);
  const formatTranscriptWithAI = (rawText, options = {}) => {
    const { excludeNoteName = getCurrentNoteName(), ...rest } = options;
    return EM_COURS_DICTATION_FORMAT.formatTranscriptWithAI(rawText, {
      ...rest,
      subject: getSubject(),
      course: getCourse(),
      excludeNoteName,
    });
  };

  const panelEl = document.getElementById("note-transcribe-panel");
  const collapseBtn = document.getElementById("transcript-collapse-btn");
  const bodyEl = document.getElementById("transcript-body");
  const toggleBtn = document.getElementById("record-toggle-btn");
  const stopBtn = document.getElementById("record-stop-btn");
  const clearBtn = document.getElementById("clear-transcript-btn");
  const timerBadge = document.getElementById("record-timer-badge");
  const sessionMetaEl = document.getElementById("transcript-session-meta");
  const statusEl = document.getElementById("record-status");
  const searchInput = document.getElementById("transcript-search-input");
  const searchCountEl = document.getElementById("transcript-search-count");
  const searchClearBtn = document.getElementById("transcript-search-clear");
  const engineSelect = document.getElementById("record-engine-select");
  const langSelect = document.getElementById("record-lang-select");
  const liveBarEl = document.getElementById("transcript-live-bar");
  const liveTimeEl = document.getElementById("transcript-live-time");
  const liveTextEl = document.getElementById("transcript-live-text");
  const listEl = document.getElementById("transcript-segments-list");
  const actionsBarEl = document.getElementById("transcript-actions-bar");
  const selectAllBtn = document.getElementById("transcript-select-all-btn");
  const selectionInfoEl = document.getElementById("transcript-selection-info");
  const includeTimestampsEl = document.getElementById("transcript-include-timestamps");
  const includeDiagramsEl = document.getElementById("transcript-include-diagrams");
  if (includeDiagramsEl) {
    try {
      const savedDiag = localStorage.getItem("em_transcript_include_diagrams");
      if (savedDiag === "0" || savedDiag === "1") includeDiagramsEl.checked = savedDiag === "1";
    } catch (_) { /* ignore */ }
    includeDiagramsEl.addEventListener("change", () => {
      try { localStorage.setItem("em_transcript_include_diagrams", includeDiagramsEl.checked ? "1" : "0"); } catch (_) { /* ignore */ }
    });
  }
  const formatBtn = document.getElementById("format-transcript-btn");
  const insertRawBtn = document.getElementById("insert-raw-transcript-btn");

  let sessionStore = EM_DICTATION.createSessionStore(readPersistedTranscriptDraft());
  const selectedSegmentIds = new Set();
  let editingSegmentId = null;
  let searchQuery = "";
  let timerInterval = null;
  let runStartedAtMs = 0;
  let baseElapsedMs = sessionStore.getElapsedMs();
  let activeRunCourseKey = null;
  let lastRenderedListHtml = "";
  let sessionGeneration = 0;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecordMedia = Boolean(
    navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== "undefined"
  );
  const canStreamLive = Boolean(
    navigator.mediaDevices &&
    navigator.mediaDevices.getUserMedia &&
    (window.AudioContext || window.webkitAudioContext) &&
    typeof WebSocket !== "undefined"
  );
  const AI_AUDIO_MIN_MS = 15000;
  const AI_AUDIO_MAX_MS = 30000;
  const AI_AUDIO_BG_CHUNK_MS = 60000;
  const AI_AUDIO_FALLBACK_MS = 25000;
  const AI_SILENCE_HOLD_MS = 350;
  const AI_SILENCE_POLL_MS = 500;
  const AI_TIMER_TICK_MS = 1000;
  const AI_AUDIO_BITS_PER_SECOND = 24000;
  const AI_SILENCE_RMS_THRESHOLD = 0.012;
  const AI_CHUNK_SILENT_RMS_THRESHOLD = 0.005;
  const LIVE_AUDIO_BACKLOG_MAX = 180;
  const ENGINE_LABELS = { browser: "Navigateur", "gemini-live": "Gemini Live", groq: "Groq Whisper", gemini: "Gemini Audio", nvidia: "NVIDIA NIM" };

  const pickMediaRecorderMimeType = () => {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4",
    ];
    for (const candidate of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(candidate)) return candidate;
      } catch (_) { /* ignore */ }
    }
    return "";
  };

  const createLowPowerAudioContext = () => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      return new AudioCtx({ sampleRate: 16000 });
    } catch (_) {
      return new AudioCtx();
    }
  };

  const normalizeAudioMime = (mime) => String(mime || "audio/wav").split(";")[0].trim().toLowerCase() || "audio/wav";

  let aiStream = null;
  let aiRecorder = null;
  let aiChunkTimer = null;
  let aiSilencePollTimer = null;
  let aiAudioContext = null;
  let aiAnalyser = null;
  let aiAnalyserData = null;
  let activeAiCycleStartedAt = 0;
  let activeAiChunkMaxRms = -1;
  let activeAiChunkFullyMonitored = false;
  let aiPendingCount = 0;
  let aiTranscribeChain = Promise.resolve();
  let liveSession = null;
  let liveStream = null;
  let liveAudioContext = null;
  let liveSource = null;
  let liveProcessor = null;
  let liveZeroGain = null;
  let liveSegmentId = null;
  let liveSegmentOffsetSec = 0;
  let liveCommittedBaseText = "";
  let liveWsText = "";
  let liveInterimChunk = "";
  let liveReconnectTimer = null;
  let liveReconnectAttempts = 0;
  const liveTriedModels = new Set();
  const liveAudioBacklog = [];
  let recordingEngineMode = "browser";
  let speechRecognizerRunning = false;
  let stopFallbackTimer = null;
  let pendingEndSessionAfterStop = false;

  try {
    const savedEngine = localStorage.getItem("em_dictation_engine");
    if (engineSelect && savedEngine && [...engineSelect.options].some((o) => o.value === savedEngine)) {
      engineSelect.value = savedEngine;
    } else if (engineSelect && !SR && canRecordMedia) {
      engineSelect.value = "gemini";
    }
  } catch (_) { /* ignore */ }
  try {
    const savedLang = localStorage.getItem("em_dictation_lang");
    if (langSelect && savedLang && [...langSelect.options].some((o) => o.value === savedLang)) langSelect.value = savedLang;
  } catch (_) { /* ignore */ }

  const selectedEngine = () => (engineSelect ? engineSelect.value : "browser");
  const isSelectedEngineSupported = () => {
    const eng = selectedEngine();
    if (eng === "browser") return Boolean(SR);
    if (eng === "gemini-live") return canStreamLive;
    return canRecordMedia;
  };
  const unsupportedEngineMessage = () => {
    const eng = selectedEngine();
    if (eng === "browser") {
      return "⚠️ Dictée navigateur non supportée ici (utilise Chrome/Edge ou choisis Gemini Live / Gemini Audio / NVIDIA NIM).";
    }
    if (eng === "gemini-live") {
      return "⚠️ Streaming temps réel (AudioContext / WebSocket / micro) non supporté par ce navigateur.";
    }
    return "⚠️ Capture microphone (MediaRecorder) non supportée par ce navigateur.";
  };

  const currentElapsedMs = () => {
    if (!isRecording) return sessionStore.getElapsedMs();
    return baseElapsedMs + Math.max(0, Date.now() - runStartedAtMs);
  };
  const currentElapsedSec = () => Math.floor(currentElapsedMs() / 1000);

  const setCollapsed = (collapsed) => {
    if (!panelEl || !bodyEl || !collapseBtn) return;
    panelEl.classList.toggle("is-collapsed", collapsed);
    bodyEl.hidden = collapsed;
    collapseBtn.textContent = collapsed ? "▸" : "▾";
    collapseBtn.setAttribute("aria-expanded", String(!collapsed));
  };

  const updateTimerUi = () => {
    if (document.hidden) return;
    const secs = currentElapsedSec();
    if (timerBadge) {
      timerBadge.textContent = EM_DICTATION.formatDuration(secs);
      timerBadge.classList.toggle("is-recording", isRecording);
    }
    if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(secs);
    if (sessionMetaEl) {
      sessionMetaEl.textContent = EM_DICTATION.formatSessionHeader(sessionStore.getSessionStartedAt());
    }
  };

  const updateRecordButtonsUi = () => {
    const hasSegments = sessionStore.getSegments().length > 0;
    const isEnded = sessionStore.isEnded();
    if (isRecording) {
      if (toggleBtn) {
        toggleBtn.disabled = false;
        toggleBtn.textContent = "⏸ Mettre en pause";
      }
      if (stopBtn) stopBtn.style.display = "";
      return;
    }
    if (toggleBtn) {
      toggleBtn.disabled = !isSelectedEngineSupported();
      if (hasSegments && isEnded) {
        toggleBtn.textContent = "🎙 Nouvelle dictée";
      } else if (hasSegments) {
        toggleBtn.textContent = "🎙 Reprendre";
      } else {
        toggleBtn.textContent = "🎙 Démarrer la dictée";
      }
    }
    if (stopBtn) {
      stopBtn.style.display = hasSegments && !isEnded ? "" : "none";
    }
  };

  const renderTranscriptSegments = ({ preserveInlineEdit = false } = {}) => {
    if (document.hidden) return;
    const segments = sessionStore.getSegments();
    const uninsertedCount = sessionStore.getUninsertedSegments().length;
    const existingIds = new Set(segments.map((s) => s.id));
    for (const id of [...selectedSegmentIds]) {
      if (!existingIds.has(id)) selectedSegmentIds.delete(id);
    }
    if (editingSegmentId && !existingIds.has(editingSegmentId)) editingSegmentId = null;

    if (clearBtn) clearBtn.style.display = segments.length ? "" : "none";
    if (actionsBarEl) actionsBarEl.style.display = segments.length ? "" : "none";

    if (selectionInfoEl) {
      if (selectedSegmentIds.size) {
        selectionInfoEl.textContent = `${selectedSegmentIds.size} sélectionné(s)`;
      } else if (segments.length > 0 && uninsertedCount === 0) {
        selectionInfoEl.textContent = `${segments.length} passage(s) · tous insérés ✓`;
      } else if (uninsertedCount < segments.length) {
        selectionInfoEl.textContent = `${uninsertedCount} nouveau(x) / ${segments.length}`;
      } else {
        selectionInfoEl.textContent = `${segments.length} passage(s)`;
      }
    }
    if (selectAllBtn) {
      const allSelected = segments.length > 0 && selectedSegmentIds.size === segments.length;
      selectAllBtn.textContent = allSelected ? "☐ Aucun" : "☑ Tout";
    }

    const normQuery = EM_DICTATION.normalizeForSearch(searchQuery).trim();
    const filtered = normQuery
      ? segments.filter((seg) => EM_DICTATION.normalizeForSearch(seg.text).includes(normQuery))
      : segments;

    if (searchClearBtn) searchClearBtn.hidden = !searchQuery;
    if (searchCountEl) {
      searchCountEl.textContent = normQuery ? `${filtered.length}/${segments.length}` : "";
    }

    const interim = sessionStore.getInterim();
    if (liveBarEl && liveTextEl) {
      if (isRecording || aiPendingCount > 0) {
        const isAiActive = recordingEngineMode !== "browser" || aiPendingCount > 0;
        const hasInterim = Boolean(interim && interim.text);
        const engineLabel = ENGINE_LABELS[recordingEngineMode] || ENGINE_LABELS[selectedEngine()] || "IA";
        liveBarEl.hidden = false;
        if (isRecording && hasInterim) {
          liveBarEl.classList.remove("is-idle");
          if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(interim.offsetSec);
          liveTextEl.textContent = interim.text;
        } else if (aiPendingCount > 0 && !isRecording) {
          liveBarEl.classList.add("is-idle");
          if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(currentElapsedSec());
          liveTextEl.textContent = `⏳ Transcription (${engineLabel}) en cours…`;
        } else if (isRecording && isAiActive) {
          liveBarEl.classList.add("is-idle");
          if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(currentElapsedSec());
          liveTextEl.textContent = recordingEngineMode === "gemini-live"
            ? "🎙 Streaming temps réel (Gemini Live) — à l'écoute…"
            : (aiPendingCount > 0
              ? `🎙 Enregistrement · transcription (${engineLabel}) en cours…`
              : `🎙 Enregistrement audio (${engineLabel}) — coupe auto sur silence (15–30 s)…`);
        } else {
          liveBarEl.classList.add("is-idle");
          if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(currentElapsedSec());
          liveTextEl.textContent = "À l'écoute…";
        }
      } else {
        liveBarEl.hidden = true;
        liveBarEl.classList.remove("is-idle");
        liveTextEl.textContent = "";
      }
    }

    updateTimerUi();
    updateRecordButtonsUi();

    if (!listEl) return;
    // Pendant une édition inline active, ne pas réécrire la liste sur onresult/onend
    // pour ne pas détruire le champ en cours de saisie.
    if (preserveInlineEdit && editingSegmentId) return;

    let nextHtml;
    if (!segments.length) {
      nextHtml = `<div class="yt-transcript-empty">Clique sur <strong>🎙 Démarrer la dictée</strong> pour enregistrer une transcription horodatée (façon YouTube).</div>`;
    } else if (!filtered.length) {
      nextHtml = `<div class="yt-transcript-empty">Aucun passage ne correspond à « ${EM_COMMON.escapeHtml(searchQuery)} ».</div>`;
    } else {
      const latestId = segments[segments.length - 1].id;
      nextHtml = filtered.map((seg) => {
        const idAttr = EM_COMMON.escapeHtml(seg.id);
        const isLatest = seg.id === latestId;
        const isInserted = Boolean(seg.inserted);
        const isEditing = editingSegmentId === seg.id;
        const checked = selectedSegmentIds.has(seg.id);
        const clock = EM_DICTATION.formatClockTime(seg.createdAt);
        const timeLabel = EM_DICTATION.formatDuration(seg.offsetSec);
        const clockTitle = clock ? `Dicté à ${EM_COMMON.escapeHtml(clock)}` : "";

        if (isEditing) {
          return `
            <div class="yt-transcript-row ${isLatest ? "is-latest" : ""} ${isInserted ? "is-inserted" : ""}" data-seg-id="${idAttr}">
              <span class="yt-transcript-time" title="${clockTitle}">${timeLabel}</span>
              <div class="yt-transcript-edit-box">
                <textarea class="yt-transcript-edit-input" data-edit-input="${idAttr}">${EM_COMMON.escapeHtml(seg.text)}</textarea>
                <button type="button" class="yt-transcript-row-btn" data-edit-save="${idAttr}" title="Valider (Entrée)" aria-label="Valider">✓</button>
                <button type="button" class="yt-transcript-row-btn" data-edit-cancel="${idAttr}" title="Annuler (Échap)" aria-label="Annuler">✕</button>
              </div>
            </div>
          `;
        }

        return `
          <div class="yt-transcript-row ${isLatest ? "is-latest" : ""} ${isInserted ? "is-inserted" : ""}" data-seg-id="${idAttr}">
            <input type="checkbox" class="yt-transcript-check" data-seg-check="${idAttr}" ${checked ? "checked" : ""} aria-label="Sélectionner ce passage" />
            <span class="yt-transcript-time" title="${clockTitle}">${timeLabel}</span>
            <div class="yt-transcript-content">
              <span class="yt-transcript-text" data-seg-text="${idAttr}" title="Double-cliquer pour modifier">${EM_DICTATION.highlightMatchHtml(seg.text, searchQuery, EM_COMMON.escapeHtml)}</span>${isInserted ? `<span class="yt-transcript-inserted-badge" title="Déjà ajouté à la note">✓</span>` : ""}
            </div>
            <div class="yt-transcript-row-actions">
              <button type="button" class="yt-transcript-row-btn" data-seg-edit="${idAttr}" title="Modifier ce passage" aria-label="Modifier">✏️</button>
              <button type="button" class="yt-transcript-row-btn" data-seg-insert="${idAttr}" title="Ajouter ce passage à la note" aria-label="Ajouter à la note">➕</button>
              <button type="button" class="yt-transcript-row-btn is-danger" data-seg-delete="${idAttr}" title="Supprimer ce passage" aria-label="Supprimer">✕</button>
            </div>
          </div>
        `;
      }).join("");
    }

    if (nextHtml === lastRenderedListHtml) return;

    const prevScrollTop = listEl.scrollTop;
    const wasAtBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight <= 24;
    listEl.innerHTML = nextHtml;
    lastRenderedListHtml = nextHtml;

    if (editingSegmentId) {
      const editField = listEl.querySelector(`[data-edit-input="${CSS.escape ? CSS.escape(editingSegmentId) : editingSegmentId}"]`);
      if (editField) {
        editField.focus();
        editField.setSelectionRange(editField.value.length, editField.value.length);
      }
    } else if (isRecording && !normQuery && wasAtBottom) {
      listEl.scrollTop = listEl.scrollHeight;
    } else {
      listEl.scrollTop = prevScrollTop;
    }
  };

  const commitInlineEdit = (id) => {
    const input = listEl?.querySelector(`[data-edit-input="${CSS.escape ? CSS.escape(id) : id}"]`);
    if (!input) return;
    sessionStore.updateSegmentText(id, input.value);
    editingSegmentId = null;
    persistTranscriptSession(sessionStore);
    renderTranscriptSegments();
  };

  // État initial : ouvert s'il y a déjà une session restaurée, replié sinon pour alléger la page.
  const hasRestored = sessionStore.getSegments().length > 0;
  setCollapsed(!hasRestored);
  if (hasRestored) {
    statusEl.textContent = sessionStore.hasUninsertedChanges()
      ? `📝 Session restaurée (${sessionStore.getSegments().length} passage(s) non encore inséré(s)).`
      : `📝 Dernière transcription conservée (${sessionStore.getSegments().length} passage(s)).`;
  }
  renderTranscriptSegments();
  updateTranscriptTargetSelectLabel();

  if (collapseBtn) {
    collapseBtn.addEventListener("click", () => {
      setCollapsed(!panelEl.classList.contains("is-collapsed"));
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      renderTranscriptSegments();
    });
  }
  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", () => {
      searchQuery = "";
      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }
      renderTranscriptSegments();
    });
  }

  if (selectAllBtn) {
    selectAllBtn.addEventListener("click", () => {
      const segments = sessionStore.getSegments();
      if (selectedSegmentIds.size === segments.length) {
        selectedSegmentIds.clear();
      } else {
        for (const seg of segments) selectedSegmentIds.add(seg.id);
      }
      renderTranscriptSegments();
    });
  }

  if (listEl) {
    listEl.addEventListener("change", (e) => {
      const check = e.target.closest("[data-seg-check]");
      if (!check) return;
      const id = check.dataset.segCheck;
      if (check.checked) selectedSegmentIds.add(id);
      else selectedSegmentIds.delete(id);
      renderTranscriptSegments();
    });

    listEl.addEventListener("click", async (e) => {
      const editBtn = e.target.closest("[data-seg-edit]");
      if (editBtn) {
        editingSegmentId = editBtn.dataset.segEdit;
        renderTranscriptSegments();
        return;
      }
      const saveBtn = e.target.closest("[data-edit-save]");
      if (saveBtn) {
        commitInlineEdit(saveBtn.dataset.editSave);
        return;
      }
      const cancelBtn = e.target.closest("[data-edit-cancel]");
      if (cancelBtn) {
        editingSegmentId = null;
        renderTranscriptSegments();
        return;
      }
      const delBtn = e.target.closest("[data-seg-delete]");
      if (delBtn) {
        const id = delBtn.dataset.segDelete;
        sessionStore.deleteSegment(id);
        selectedSegmentIds.delete(id);
        persistTranscriptSession(sessionStore, { removeIfEmpty: true });
        renderTranscriptSegments();
        return;
      }
      const insertBtn = e.target.closest("[data-seg-insert]");
      if (insertBtn) {
        const id = insertBtn.dataset.segInsert;
        const seg = sessionStore.getSegments().find((s) => s.id === id);
        if (!seg) return;
        const text = EM_DICTATION.buildExportText([seg], {
          includeTimestamps: Boolean(includeTimestampsEl && includeTimestampsEl.checked),
        });
        await insertIntoTargetNote(text);
        sessionStore.markSegmentsInserted([seg.id]);
        persistTranscriptSession(sessionStore);
        renderTranscriptSegments();
        EM_COMMON.toast("Passage ajouté à la note ✅");
      }
    });

    listEl.addEventListener("dblclick", (e) => {
      const textSpan = e.target.closest("[data-seg-text]");
      if (!textSpan) return;
      editingSegmentId = textSpan.dataset.segText;
      renderTranscriptSegments();
    });

    listEl.addEventListener("keydown", (e) => {
      const editInput = e.target.closest("[data-edit-input]");
      if (!editInput) return;
      const id = editInput.dataset.editInput;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        commitInlineEdit(id);
      } else if (e.key === "Escape") {
        e.preventDefault();
        editingSegmentId = null;
        renderTranscriptSegments();
      }
    });
  }

  const resetTranscriptSession = () => {
    clearInterval(timerInterval);
    timerInterval = null;
    sessionGeneration++;
    sessionStore.clear();
    liveSegmentId = null;
    liveSegmentOffsetSec = 0;
    liveCommittedBaseText = "";
    liveWsText = "";
    liveInterimChunk = "";
    selectedSegmentIds.clear();
    editingSegmentId = null;
    baseElapsedMs = 0;
    clearPersistedTranscriptDraft();
    statusEl.textContent = "";
    renderTranscriptSegments();
  };

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      if (sessionStore.getSegments().length && !confirm("Effacer toute la transcription de cette session ?")) return;
      pendingEndSessionAfterStop = false;
      stopRecordingIfActive();
      resetTranscriptSession();
    });
  }

  if (stopBtn) {
    stopBtn.addEventListener("click", () => {
      if (isRecording) {
        pendingEndSessionAfterStop = true;
        activeStopRecordingHandler();
        return;
      }
      if (!sessionStore.getSegments().length || sessionStore.isEnded()) return;
      sessionStore.markEnded();
      statusEl.textContent = "✓ Dictée terminée — insère tes passages ou démarre une nouvelle dictée.";
      statusEl.classList.remove("recording");
      persistTranscriptSession(sessionStore);
      renderTranscriptSegments();
    });
  }

  // Avertit avant de quitter/recharger la page tant qu'une dictée est en cours ou qu'une
  // transcription n'a pas encore été ajoutée à la note.
  const handleBeforeUnload = (e) => {
    if (isRecording || sessionStore.hasUninsertedChanges()) {
      e.preventDefault();
      e.returnValue = "";
    }
  };
  window.addEventListener("beforeunload", handleBeforeUnload);

  const exportSelectionOrAll = ({ includeTimestamps }) => {
    const segments = sessionStore.getSegments();
    const useSelection = selectedSegmentIds.size > 0;
    const exportedIds = useSelection
      ? [...selectedSegmentIds]
      : sessionStore.getUninsertedSegments().map((seg) => seg.id);
    const raw = EM_DICTATION.buildExportText(segments, {
      selectedIds: useSelection ? selectedSegmentIds : null,
      onlyUninserted: !useSelection,
      includeTimestamps,
    });
    return { raw, segments, exportedIds, useSelection };
  };

  const markExportCompleted = (exportedIds, useSelection) => {
    if (useSelection) selectedSegmentIds.clear();
    sessionStore.markSegmentsInserted(exportedIds);
    const remaining = sessionStore.getUninsertedSegments().length;
    if (remaining === 0) {
      statusEl.textContent = "✓ Ajouté à la note (transcription conservée ci-dessous).";
    } else {
      statusEl.textContent = `✓ ${exportedIds.length} passage(s) ajouté(s) à la note (${remaining} restant(s)).`;
    }
    persistTranscriptSession(sessionStore);
    renderTranscriptSegments();
  };

  formatBtn.addEventListener("click", async () => {
    const includeTs = Boolean(includeTimestampsEl && includeTimestampsEl.checked);
    const includeDiag = includeDiagramsEl ? Boolean(includeDiagramsEl.checked) : true;
    const { raw, segments, exportedIds, useSelection } = exportSelectionOrAll({ includeTimestamps: includeTs });
    if (!raw) {
      if (segments.length && !useSelection) {
        EM_COMMON.toast("Tous les passages sont déjà dans la note (coche des passages pour les réinsérer).");
      }
      return;
    }
    formatBtn.disabled = true;
    formatBtn.textContent = "Mise en forme...";
    try {
      const formatMeta = {};
      const formatted = await formatTranscriptWithAI(raw, {
        includeTimestamps: includeTs,
        includeDiagrams: includeDiag,
        meta: formatMeta,
        onChunkProgress: (idx, total) => {
          if (total > 1) formatBtn.textContent = `Mise en forme (${idx}/${total})…`;
        },
      });
      await insertIntoTargetNote(formatted);
      markExportCompleted(exportedIds, useSelection);
      const modelSuffix = formatAiUsageSuffix(formatMeta);
      EM_COMMON.toast(`Transcription mise en forme et ajoutée à la note ✅${modelSuffix}`, formatMeta.didFallback ? 5500 : 3500);
    } catch (err) {
      EM_COMMON.toast("Erreur : " + err.message, 5000);
    } finally {
      formatBtn.disabled = false;
      formatBtn.textContent = "✨ Mettre en forme IA";
    }
  });

  insertRawBtn.addEventListener("click", async () => {
    const includeTs = Boolean(includeTimestampsEl && includeTimestampsEl.checked);
    const { raw, segments, exportedIds, useSelection } = exportSelectionOrAll({ includeTimestamps: includeTs });
    if (!raw) {
      if (segments.length && !useSelection) {
        EM_COMMON.toast("Tous les passages sont déjà dans la note (coche des passages pour les réinsérer).");
      }
      return;
    }
    await insertIntoTargetNote(raw);
    markExportCompleted(exportedIds, useSelection);
    EM_COMMON.toast("Transcription brute ajoutée à la note ✅");
  });

  let wakeLockSentinel = null;
  let wakeLockRequestInFlight = false;

  const acquireWakeLock = async () => {
    if (!isRecording || document.hidden || wakeLockSentinel || wakeLockRequestInFlight) return;
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
    wakeLockRequestInFlight = true;
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      if (!isRecording || document.hidden) {
        try { await sentinel.release(); } catch (_) { /* ignore */ }
        return;
      }
      wakeLockSentinel = sentinel;
      sentinel.addEventListener?.("release", () => {
        if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
      });
    } catch (_) {
      // Refusé ou non supporté (ex. économie d'énergie OS) : sans impact sur l'enregistrement.
    } finally {
      wakeLockRequestInFlight = false;
    }
  };

  const releaseWakeLock = () => {
    const sentinel = wakeLockSentinel;
    wakeLockSentinel = null;
    if (sentinel) {
      try { sentinel.release?.().catch?.(() => {}); } catch (_) { /* ignore */ }
    }
  };

  // Fin de l'enregistrement côté interface (arrêt demandé, erreur fatale ou abandon après échecs répétés).
  const finishRecordingUi = () => {
    clearTimeout(stopFallbackTimer);
    stopFallbackTimer = null;
    speechRecognizerRunning = false;
    sessionStore.setElapsedMs(currentElapsedMs());
    isRecording = false;
    releaseWakeLock();
    clearInterval(timerInterval);
    timerInterval = null;
    if (langSelect) langSelect.disabled = false;
    if (engineSelect) engineSelect.disabled = false;
    const hasSegments = sessionStore.getSegments().length > 0;
    if (pendingEndSessionAfterStop) {
      pendingEndSessionAfterStop = false;
      if (hasSegments) {
        sessionStore.markEnded();
        statusEl.textContent = "✓ Dictée terminée — insère tes passages ou démarre une nouvelle dictée.";
      } else {
        sessionStore.clear();
        clearPersistedTranscriptDraft();
        statusEl.textContent = "";
      }
    }
    statusEl.classList.remove("recording");
    if (
      !statusEl.textContent.startsWith("⚠️") &&
      !statusEl.textContent.startsWith("✓") &&
      !statusEl.textContent.startsWith("⏸")
    ) {
      statusEl.textContent = aiPendingCount > 0
        ? "⏳ Finalisation de la transcription IA…"
        : (hasSegments ? "Dictée en pause." : "");
    }
    persistTranscriptSession(sessionStore);
    renderTranscriptSegments({ preserveInlineEdit: true });
  };

  const closeAiAudioContext = () => {
    clearInterval(aiSilencePollTimer);
    aiSilencePollTimer = null;
    if (aiAudioContext) {
      try { aiAudioContext.close(); } catch (_) { /* ignore */ }
      aiAudioContext = null;
    }
    aiAnalyser = null;
    aiAnalyserData = null;
  };

  const releaseAiMedia = () => {
    clearTimeout(aiChunkTimer);
    aiChunkTimer = null;
    closeAiAudioContext();
    if (aiStream) {
      try { aiStream.getTracks().forEach((track) => track.stop()); } catch (_) { /* ignore */ }
      aiStream = null;
    }
    aiRecorder = null;
  };

  const enqueueAiAudioChunk = ({ blob, rms = null, offsetSec, iso, courseKey, generation, engine, lang }) => {
    if (!blob || blob.size < 256) return;
    // Saute immédiatement les tranches purement silencieuses (mesurées par l'AnalyserNode actif)
    // sans décoder l'audio ni créer de second AudioContext.
    if (rms !== null && rms < AI_CHUNK_SILENT_RMS_THRESHOLD) return;
    aiPendingCount++;
    renderTranscriptSegments({ preserveInlineEdit: true });
    aiTranscribeChain = aiTranscribeChain.then(async () => {
      try {
        if (generation !== sessionGeneration || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
        const rawMime = normalizeAudioMime(blob.type || "audio/webm");
        let cachedCompressed = null;
        let cachedWav = null;
        const getCompressedPayload = async () => {
          if (!cachedCompressed) {
            cachedCompressed = {
              base64: await EM_DICTATION.blobToBase64(blob),
              mimeType: rawMime,
            };
          }
          return cachedCompressed;
        };
        const getWavPayload = async () => {
          if (!cachedWav) {
            const { wavBlob, rms: decodedRms } = await EM_DICTATION.prepareAudioChunk(blob);
            if (!wavBlob || wavBlob.size < 64) {
              cachedWav = { base64: "", mimeType: "audio/wav", rms: decodedRms };
            } else if (decodedRms !== null && decodedRms < AI_CHUNK_SILENT_RMS_THRESHOLD) {
              cachedWav = { base64: "", mimeType: "audio/wav", rms: decodedRms };
            } else {
              cachedWav = {
                base64: await EM_DICTATION.blobToBase64(wavBlob),
                mimeType: normalizeAudioMime(wavBlob.type || "audio/wav"),
                rms: decodedRms,
              };
            }
          }
          return cachedWav;
        };
        // Groq Whisper et Gemini Audio acceptent nativement webm/ogg/mp4 compressé :
        // seule la bascule vers NVIDIA Riva gRPC convertit paresseusement en WAV 16 kHz.
        const getAudioPayload = async (engineId) => (
          engineId === "nvidia" ? getWavPayload() : getCompressedPayload()
        );
        const activeEngine = (recordingEngineMode && recordingEngineMode !== "browser" && recordingEngineMode !== "gemini-live")
          ? recordingEngineMode
          : engine;
        let result;
        if (window.EM_AI && typeof EM_AI.transcribeAudioWithFallback === "function") {
          result = await EM_AI.transcribeAudioWithFallback({
            engine: activeEngine,
            mimeType: rawMime,
            getAudioPayload,
            language: lang,
            subjectName: getSubject() ? getSubject().name : "",
            courseTitle: getCourse() ? getCourse().title : "",
          });
          if (result && result.engine && result.engine !== recordingEngineMode && isRecording) {
            recordingEngineMode = result.engine;
            if (statusEl) statusEl.textContent = `Enregistrement (${ENGINE_LABELS[result.engine] || result.engine})…`;
          }
        } else if (activeEngine === "groq" && window.EM_GROQ) {
          const payload = await getCompressedPayload();
          result = await EM_GROQ.transcribeAudio({
            base64: payload.base64,
            mimeType: payload.mimeType,
            language: lang,
            subjectName: getSubject() ? getSubject().name : "",
            courseTitle: getCourse() ? getCourse().title : "",
          });
        } else if (activeEngine === "gemini") {
          const payload = await getCompressedPayload();
          result = await EM_GEMINI.transcribeAudio({
            base64: payload.base64,
            mimeType: payload.mimeType,
            language: lang,
            subjectName: getSubject() ? getSubject().name : "",
            courseTitle: getCourse() ? getCourse().title : "",
          });
        } else {
          const payload = await getWavPayload();
          if (!payload.base64) return;
          result = await EM_NVIDIA.transcribeAudio({
            base64: payload.base64,
            language: lang,
          });
        }
        const text = (result && result.text ? result.text : "").trim();
        if (!text) return;
        if (generation !== sessionGeneration || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
        sessionStore.addCommittedSegment(text, offsetSec, iso);
        persistTranscriptSession(sessionStore);
      } catch (err) {
        if (statusEl) statusEl.textContent = `⚠️ ${err.message}`;
        EM_COMMON.toast(`Transcription ${ENGINE_LABELS[engine] || engine} : ${err.message}`, 5000);
      } finally {
        aiPendingCount = Math.max(0, aiPendingCount - 1);
        if (!isRecording && aiPendingCount === 0 && statusEl && statusEl.textContent.startsWith("⏳")) {
          statusEl.textContent = sessionStore.getSegments().length ? "Dictée en pause." : "";
        }
        renderTranscriptSegments({ preserveInlineEdit: true });
      }
    });
  };

  const ensureAiAnalyser = () => {
    if (aiAudioContext || !aiStream) return Boolean(aiAnalyser && aiAnalyserData);
    try {
      aiAudioContext = createLowPowerAudioContext();
      if (!aiAudioContext) return false;
      if (aiAudioContext.state === "suspended") {
        aiAudioContext.resume?.().catch?.(() => {});
      }
      const source = aiAudioContext.createMediaStreamSource(aiStream);
      aiAnalyser = aiAudioContext.createAnalyser();
      aiAnalyser.fftSize = 256;
      aiAnalyserData = new Float32Array(aiAnalyser.fftSize);
      source.connect(aiAnalyser);
      return true;
    } catch (_) {
      closeAiAudioContext();
      return false;
    }
  };

  const startAiSilencePolling = (recorder, cycleStartedAt) => {
    clearInterval(aiSilencePollTimer);
    aiSilencePollTimer = null;
    if (!recorder || !aiAnalyser || !aiAnalyserData || document.hidden || !recordingShouldContinue) return;
    let silentSinceMs = 0;
    aiSilencePollTimer = setInterval(() => {
      if (recorder.state !== "recording" || document.hidden) return;
      try {
        aiAnalyser.getFloatTimeDomainData(aiAnalyserData);
        const rms = EM_DICTATION.computePcmRms(aiAnalyserData);
        if (rms > activeAiChunkMaxRms) activeAiChunkMaxRms = rms;
        if (Date.now() - cycleStartedAt < AI_AUDIO_MIN_MS) return;
        if (rms < AI_SILENCE_RMS_THRESHOLD) {
          if (!silentSinceMs) silentSinceMs = Date.now();
          else if (Date.now() - silentSinceMs >= AI_SILENCE_HOLD_MS) {
            clearInterval(aiSilencePollTimer);
            aiSilencePollTimer = null;
            recorder.stop();
          }
        } else {
          silentSinceMs = 0;
        }
      } catch (_) { /* ignore */ }
    }, AI_SILENCE_POLL_MS);
  };

  const scheduleAiChunkTimeout = (recorder, cycleStartedAt) => {
    clearTimeout(aiChunkTimer);
    aiChunkTimer = null;
    if (!recorder || recorder.state !== "recording") return;
    const targetMs = document.hidden
      ? AI_AUDIO_BG_CHUNK_MS
      : (aiAnalyser ? AI_AUDIO_MAX_MS : AI_AUDIO_FALLBACK_MS);
    const remainingMs = Math.max(0, targetMs - Math.max(0, Date.now() - cycleStartedAt));
    aiChunkTimer = setTimeout(() => {
      if (recorder.state === "recording") {
        try { recorder.stop(); } catch (_) { /* ignore */ }
      }
    }, remainingMs);
  };

  const startAiChunkCycle = (courseKey, generation, engine, lang) => {
    if (!recordingShouldContinue || !aiStream) return;
    const chunkOffsetSec = currentElapsedSec();
    const chunkIso = new Date().toISOString();
    const chunks = [];
    activeAiChunkMaxRms = -1;
    activeAiChunkFullyMonitored = false;
    let recorder;
    try {
      const mimeCandidate = pickMediaRecorderMimeType();
      const opts = mimeCandidate
        ? { mimeType: mimeCandidate, audioBitsPerSecond: AI_AUDIO_BITS_PER_SECOND }
        : { audioBitsPerSecond: AI_AUDIO_BITS_PER_SECOND };
      try {
        recorder = new MediaRecorder(aiStream, opts);
      } catch (_) {
        recorder = mimeCandidate ? new MediaRecorder(aiStream, { mimeType: mimeCandidate }) : new MediaRecorder(aiStream);
      }
    } catch (err) {
      recordingShouldContinue = false;
      releaseAiMedia();
      if (statusEl) statusEl.textContent = `⚠️ Impossible de démarrer l'audio : ${err.message}`;
      finishRecordingUi();
      return;
    }
    aiRecorder = recorder;
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      clearInterval(aiSilencePollTimer);
      aiSilencePollTimer = null;
      clearTimeout(aiChunkTimer);
      aiChunkTimer = null;
      const chunkMaxRms = activeAiChunkFullyMonitored ? activeAiChunkMaxRms : -1;
      activeAiChunkMaxRms = -1;
      activeAiChunkFullyMonitored = false;
      const blob = chunks.length ? new Blob(chunks, { type: recorder.mimeType || "audio/webm" }) : null;
      if (blob && blob.size > 0) {
        enqueueAiAudioChunk({
          blob,
          rms: chunkMaxRms >= 0 ? chunkMaxRms : null,
          offsetSec: chunkOffsetSec,
          iso: chunkIso,
          courseKey,
          generation,
          engine,
          lang,
        });
      }
      // Enregistrement continu : tant que l'utilisateur n'a pas mis en pause, on enchaîne
      // la tranche suivante même si l'écran est éteint ou l'app en arrière-plan.
      if (recordingShouldContinue && aiStream) {
        startAiChunkCycle(courseKey, generation, engine, lang);
      } else {
        releaseAiMedia();
        if (isRecording) finishRecordingUi();
      }
    };
    recorder.start();
    activeAiCycleStartedAt = Date.now();
    if (!document.hidden) {
      activeAiChunkFullyMonitored = ensureAiAnalyser();
      startAiSilencePolling(recorder, activeAiCycleStartedAt);
    } else {
      activeAiChunkFullyMonitored = false;
      closeAiAudioContext();
    }
    scheduleAiChunkTimeout(recorder, activeAiCycleStartedAt);
  };

  const stopAiAudioRecording = ({ immediate = false } = {}) => {
    recordingShouldContinue = false;
    clearTimeout(aiChunkTimer);
    aiChunkTimer = null;
    if (immediate) {
      const rec = aiRecorder;
      aiRecorder = null;
      if (rec && rec.state === "recording") {
        try { rec.stop(); } catch (_) { /* ignore */ }
      }
      releaseAiMedia();
      finishRecordingUi();
      return;
    }
    closeAiAudioContext();
    if (aiRecorder && aiRecorder.state === "recording") {
      clearTimeout(stopFallbackTimer);
      stopFallbackTimer = setTimeout(() => {
        if (isRecording && recordingEngineMode !== "browser") {
          releaseAiMedia();
          finishRecordingUi();
        }
      }, 250);
      try { aiRecorder.stop(); } catch (_) { releaseAiMedia(); finishRecordingUi(); }
    } else {
      releaseAiMedia();
      finishRecordingUi();
    }
  };

  const startAiAudioRecording = async (engine) => {
    const lang = langSelect ? langSelect.value : "fr-FR";
    let targetEngine = engine;
    const hasEngineKey = async (id) => {
      if (id === "gemini") return Boolean(await EM_GEMINI.geminiApiKey());
      if (id === "nvidia") return Boolean(await EM_NVIDIA.nvidiaApiKey());
      if (id === "groq") return Boolean(window.EM_GROQ && (await EM_GROQ.groqApiKey()));
      return false;
    };
    if (!(await hasEngineKey(targetEngine))) {
      const canFallback = window.EM_AI && typeof EM_AI.getAutoFallbackEnabled === "function" && (await EM_AI.getAutoFallbackEnabled());
      const altEngine = canFallback && typeof EM_AI.pickAvailableAudioEngine === "function"
        ? await EM_AI.pickAvailableAudioEngine([targetEngine])
        : null;
      if (altEngine) {
        EM_COMMON.toast(`⚠️ Clé ${ENGINE_LABELS[targetEngine] || targetEngine} absente → dictée sur ${ENGINE_LABELS[altEngine] || altEngine}`, 4500);
        targetEngine = altEngine;
      } else {
        EM_COMMON.toast(`⚠️ Configure d'abord ta clé API ${ENGINE_LABELS[targetEngine] || targetEngine} dans Assistant IA → Réglages.`, 5000);
        return;
      }
    }
    engine = targetEngine;
    setCollapsed(false);
    editingSegmentId = null;
    recordingEngineMode = engine;
    activeRunCourseKey = `${getSubject().slug}::${getCourse().id}`;
    const generation = sessionGeneration;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 16000, channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
    } catch (err) {
      statusEl.textContent = `⚠️ Accès micro refusé : ${err.message}`;
      return;
    }
    aiStream = stream;
    if (!document.hidden) {
      ensureAiAnalyser();
    }
    runStartedAtMs = Date.now();
    baseElapsedMs = sessionStore.getElapsedMs();
    recordingShouldContinue = true;
    isRecording = true;
    acquireWakeLock();
    if (langSelect) langSelect.disabled = true;
    if (engineSelect) engineSelect.disabled = true;
    toggleBtn.textContent = "⏸ Mettre en pause";
    statusEl.textContent = `Enregistrement (${ENGINE_LABELS[engine] || engine})…`;
    statusEl.classList.add("recording");
    clearInterval(timerInterval);
    if (!document.hidden) {
      timerInterval = setInterval(updateTimerUi, AI_TIMER_TICK_MS);
    }
    updateTimerUi();
    renderTranscriptSegments();
    startAiChunkCycle(activeRunCourseKey, generation, engine, lang);
  };

  const appendLiveText = (current, chunk) => {
    const piece = String(chunk || "").trim();
    if (!piece) return current;
    if (!current) return piece;
    if (piece.startsWith(current) && piece.length >= current.length) return piece;
    const needsSpace = !/[\s'’(-]$/.test(current) && !/^[,.;:!?%)\]]/.test(piece);
    return needsSpace ? `${current} ${piece}` : `${current}${piece}`;
  };

  const releaseLiveMedia = () => {
    clearTimeout(liveReconnectTimer);
    liveReconnectTimer = null;
    if (liveSession) {
      const s = liveSession;
      liveSession = null;
      try { s.close(); } catch (_) { /* ignore */ }
    }
    if (liveProcessor) {
      try { liveProcessor.onaudioprocess = null; liveProcessor.disconnect(); } catch (_) { /* ignore */ }
      liveProcessor = null;
    }
    if (liveSource) {
      try { liveSource.disconnect(); } catch (_) { /* ignore */ }
      liveSource = null;
    }
    if (liveZeroGain) {
      try { liveZeroGain.disconnect(); } catch (_) { /* ignore */ }
      liveZeroGain = null;
    }
    if (liveAudioContext) {
      try { liveAudioContext.close(); } catch (_) { /* ignore */ }
      liveAudioContext = null;
    }
    if (liveStream) {
      try { liveStream.getTracks().forEach((track) => track.stop()); } catch (_) { /* ignore */ }
      liveStream = null;
    }
    liveWsText = "";
    liveInterimChunk = "";
    liveTriedModels.clear();
    liveAudioBacklog.length = 0;
  };

  const flushLiveAudioBacklog = (session) => {
    if (!session || !session.isReady()) return;
    while (liveAudioBacklog.length && session.isReady()) {
      const pkt = liveAudioBacklog.shift();
      if (!session.sendPcmBase64(pkt.base64, pkt.sampleRate)) {
        liveAudioBacklog.unshift(pkt);
        break;
      }
    }
  };

  const syncGlobalLiveSegment = (courseKey, generation) => {
    if (generation !== sessionGeneration || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
    const stableText = appendLiveText(liveCommittedBaseText, liveWsText);
    const fullText = appendLiveText(stableText, liveInterimChunk);
    if (!fullText) return;
    const seg = sessionStore.upsertLiveSegment(
      liveSegmentId,
      fullText,
      liveSegmentOffsetSec,
      new Date().toISOString()
    );
    if (seg) liveSegmentId = seg.id;
    sessionStore.setInterim("", currentElapsedSec(), new Date().toISOString());
    persistTranscriptSession(sessionStore);
    renderTranscriptSegments({ preserveInlineEdit: true });
  };

  const freezeCurrentLiveWsText = () => {
    if (liveInterimChunk && liveInterimChunk.trim()) {
      liveWsText = EM_DICTATION.mergeLiveTranscriptText(liveWsText, liveInterimChunk).text;
      liveInterimChunk = "";
    }
    if (liveWsText && liveWsText.trim()) {
      liveCommittedBaseText = appendLiveText(liveCommittedBaseText, liveWsText);
      liveWsText = "";
    }
  };

  const openGeminiLiveWs = async ({ courseKey, generation, modelOverride = null, includeVadConfig = true }) => {
    if (!recordingShouldContinue || generation !== sessionGeneration) return;
    if (liveSession) {
      const prev = liveSession;
      liveSession = null;
      try { prev.close(); } catch (_) { /* ignore */ }
    }
    liveWsText = "";
    liveInterimChunk = "";
    const autoFallback = await EM_GEMINI.geminiAutoFallbackEnabled();
    let sessionRef = null;
    let lastWsError = null;
    const scheduleLiveReconnect = (nextModel, delayMs, nextIncludeVad = includeVadConfig) => {
      if (!recordingShouldContinue || generation !== sessionGeneration) return;
      const effectiveDelay = document.hidden ? Math.max(delayMs, 1500) : delayMs;
      liveReconnectTimer = setTimeout(() => {
        if (!recordingShouldContinue || generation !== sessionGeneration) return;
        openGeminiLiveWs({
          courseKey,
          generation,
          modelOverride: nextModel,
          includeVadConfig: nextIncludeVad,
        }).catch((err) => {
          recordingShouldContinue = false;
          releaseLiveMedia();
          statusEl.textContent = `⚠️ ${err.message}`;
          finishRecordingUi();
        });
      }, effectiveDelay);
    };
    const session = await EM_GEMINI.openLiveTranscribeSession({
      model: modelOverride || undefined,
      includeVadConfig,
      onSetupComplete: ({ model }) => {
        if (sessionRef !== liveSession || !recordingShouldContinue) return;
        liveReconnectAttempts = 0;
        flushLiveAudioBacklog(session);
        statusEl.textContent = `Enregistrement en direct (Gemini Live · ${model})…`;
      },
      onInterim: (text) => {
        if (sessionRef !== liveSession || !isRecording || generation !== sessionGeneration || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
        const rawInterim = String(text || "").trim();
        const { delta } = EM_DICTATION.extractLiveDelta(liveWsText, rawInterim);
        if (!delta) return;
        if (liveInterimChunk) {
          const merged = EM_DICTATION.mergeLiveTranscriptText(liveInterimChunk, delta);
          if (merged.mode === "append") {
            liveWsText = EM_DICTATION.mergeLiveTranscriptText(liveWsText, liveInterimChunk).text;
            liveInterimChunk = delta;
          } else {
            liveInterimChunk = merged.text;
          }
        } else {
          liveInterimChunk = delta;
        }
        syncGlobalLiveSegment(courseKey, generation);
      },
      onFinal: (chunk) => {
        if (sessionRef !== liveSession || generation !== sessionGeneration || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
        liveReconnectAttempts = 0;
        if (chunk && chunk.trim()) {
          liveWsText = EM_DICTATION.mergeLiveTranscriptText(liveWsText, chunk).text;
          liveInterimChunk = "";
          syncGlobalLiveSegment(courseKey, generation);
        }
      },
      onGoAway: () => {
        if (sessionRef !== liveSession || !recordingShouldContinue) return;
        freezeCurrentLiveWsText();
        syncGlobalLiveSegment(courseKey, generation);
        const s = liveSession;
        liveSession = null;
        try { s?.close(); } catch (_) { /* ignore */ }
        liveReconnectAttempts = 0;
        statusEl.textContent = "🔄 Renouvellement de la session Gemini Live…";
        scheduleLiveReconnect(session.getModel(), 150);
      },
      onError: (err) => {
        lastWsError = err;
      },
      onClose: ({ code, reason, wasSetupComplete, closedByClient }) => {
        if (sessionRef !== liveSession) return;
        liveSession = null;
        if (closedByClient || !recordingShouldContinue) return;
        freezeCurrentLiveWsText();
        syncGlobalLiveSegment(courseKey, generation);

        const currentModel = session.getModel();
        if (!wasSetupComplete && includeVadConfig && Number(code) === 1007) {
          scheduleLiveReconnect(currentModel, 100, false);
          return;
        }
        const kind = EM_GEMINI.classifyLiveCloseReason(code, reason);
        const nextModel = autoFallback
          ? EM_GEMINI.pickNextLiveFallbackModel(currentModel, [...liveTriedModels])
          : null;

        // Bascule immédiate si : échec avant setup, quota/429, modèle indisponible, ou 503 après 1 retry.
        const shouldSwitchImmediately = Boolean(nextModel) && (
          !wasSetupComplete ||
          kind === "quota" ||
          kind === "unavailable" ||
          (kind === "overloaded" && liveReconnectAttempts >= 1)
        );
        if (shouldSwitchImmediately) {
          liveTriedModels.add(currentModel);
          liveReconnectAttempts = 0;
          EM_COMMON.toast(`⚠️ ${currentModel} indisponible (${kind}) → bascule sur ${nextModel}`, 4000);
          statusEl.textContent = `🔄 Bascule Gemini Live vers ${nextModel}…`;
          scheduleLiveReconnect(nextModel, 150);
          return;
        }

        const maxSameModelRetries = kind === "overloaded" ? 1 : 3;
        if (wasSetupComplete && kind !== "quota" && kind !== "unavailable" && liveReconnectAttempts < maxSameModelRetries) {
          liveReconnectAttempts++;
          statusEl.textContent = "🔄 Reconnexion Gemini Live…";
          scheduleLiveReconnect(currentModel, kind === "overloaded" ? 900 : 400);
          return;
        }

        if (nextModel) {
          liveTriedModels.add(currentModel);
          liveReconnectAttempts = 0;
          EM_COMMON.toast(`⚠️ ${currentModel} instable → bascule sur ${nextModel}`, 4000);
          statusEl.textContent = `🔄 Bascule Gemini Live vers ${nextModel}…`;
          scheduleLiveReconnect(nextModel, 150);
          return;
        }

        recordingShouldContinue = false;
        releaseLiveMedia();
        const tryCrossEngineLiveFallback = async () => {
          const canCrossFallback = window.EM_AI && typeof EM_AI.getAutoFallbackEnabled === "function" && (await EM_AI.getAutoFallbackEnabled());
          if (!canCrossFallback) return false;
          const nextAudioEngine = typeof EM_AI.pickAvailableAudioEngine === "function"
            ? await EM_AI.pickAvailableAudioEngine([])
            : null;
          if (nextAudioEngine) {
            EM_COMMON.toast(`⚠️ Gemini Live épuisé → bascule automatique sur ${ENGINE_LABELS[nextAudioEngine] || nextAudioEngine}`, 5000);
            isRecording = false;
            await startAiAudioRecording(nextAudioEngine);
            return true;
          }
          return false;
        };
        tryCrossEngineLiveFallback().then((switched) => {
          if (switched) return;
          const errMsg = lastWsError ? lastWsError.message : "Session Gemini Live interrompue.";
          statusEl.textContent = `⚠️ ${errMsg}`;
          EM_COMMON.toast(errMsg, 5000);
          finishRecordingUi();
        }).catch(() => {
          const errMsg = lastWsError ? lastWsError.message : "Session Gemini Live interrompue.";
          statusEl.textContent = `⚠️ ${errMsg}`;
          EM_COMMON.toast(errMsg, 5000);
          finishRecordingUi();
        });
      },
    });
    sessionRef = session;
    liveSession = session;
  };

  const stopGeminiLiveRecording = ({ immediate = false } = {}) => {
    recordingShouldContinue = false;
    clearTimeout(liveReconnectTimer);
    liveReconnectTimer = null;
    if (liveProcessor) {
      try { liveProcessor.onaudioprocess = null; } catch (_) { /* ignore */ }
    }
    const courseKey = activeRunCourseKey;
    const generation = sessionGeneration;
    const flushLiveAndRelease = () => {
      if (liveInterimChunk && liveInterimChunk.trim()) {
        liveWsText = EM_DICTATION.mergeLiveTranscriptText(liveWsText, liveInterimChunk).text;
        liveInterimChunk = "";
      }
      freezeCurrentLiveWsText();
      syncGlobalLiveSegment(courseKey, generation);
      sessionStore.setInterim("", currentElapsedSec(), new Date().toISOString());
      releaseLiveMedia();
      finishRecordingUi();
    };
    if (immediate) {
      try { liveSession?.sendAudioStreamEnd(); } catch (_) { /* ignore */ }
      flushLiveAndRelease();
      return;
    }
    try { liveSession?.sendAudioStreamEnd(); } catch (_) { /* ignore */ }
    clearTimeout(stopFallbackTimer);
    stopFallbackTimer = setTimeout(() => {
      if (recordingEngineMode === "gemini-live") {
        flushLiveAndRelease();
      }
    }, 300);
  };

  const startGeminiLiveRecording = async () => {
    if (!(await EM_GEMINI.geminiApiKey())) {
      EM_COMMON.toast("⚠️ Configure d'abord ta clé API Gemini dans Assistant IA → Réglages.", 5000);
      return;
    }
    if (typeof EM_GEMINI.openLiveTranscribeSession !== "function") {
      statusEl.textContent = "⚠️ Module Gemini Live indisponible (rafraîchis la page).";
      return;
    }
    setCollapsed(false);
    editingSegmentId = null;
    recordingEngineMode = "gemini-live";
    activeRunCourseKey = `${getSubject().slug}::${getCourse().id}`;
    const courseKey = activeRunCourseKey;
    const generation = sessionGeneration;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 16000, channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
    } catch (err) {
      statusEl.textContent = `⚠️ Accès micro refusé : ${err.message}`;
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      try { stream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
      statusEl.textContent = unsupportedEngineMessage();
      return;
    }

    liveStream = stream;
    const existingSegs = sessionStore.getSegments();
    if (!sessionStore.isEnded() && existingSegs.length > 0) {
      const lastSeg = existingSegs[existingSegs.length - 1];
      liveSegmentId = lastSeg.id;
      liveSegmentOffsetSec = lastSeg.offsetSec;
      liveCommittedBaseText = lastSeg.text;
    } else {
      liveSegmentId = null;
      liveSegmentOffsetSec = currentElapsedSec();
      liveCommittedBaseText = "";
    }
    liveWsText = "";
    liveInterimChunk = "";
    liveReconnectAttempts = 0;
    liveTriedModels.clear();
    liveAudioBacklog.length = 0;

    try {
      liveAudioContext = createLowPowerAudioContext();
      if (!liveAudioContext) {
        releaseLiveMedia();
        statusEl.textContent = unsupportedEngineMessage();
        return;
      }
      if (liveAudioContext.state === "suspended") {
        await liveAudioContext.resume();
      }
      liveSource = liveAudioContext.createMediaStreamSource(stream);
      liveProcessor = liveAudioContext.createScriptProcessor(4096, 1, 1);
      liveZeroGain = liveAudioContext.createGain();
      liveZeroGain.gain.value = 0;
      liveSource.connect(liveProcessor);
      liveProcessor.connect(liveZeroGain);
      liveZeroGain.connect(liveAudioContext.destination);

      liveProcessor.onaudioprocess = (ev) => {
        if (!recordingShouldContinue) return;
        const input = ev.inputBuffer?.getChannelData(0);
        if (!input || !input.length) return;
        const { base64 } = EM_DICTATION.float32ToPcm16Base64(input, liveAudioContext.sampleRate);
        if (liveSession && liveSession.isReady()) {
          flushLiveAudioBacklog(liveSession);
          liveSession.sendPcmBase64(base64, 16000);
        } else {
          if (liveAudioBacklog.length >= LIVE_AUDIO_BACKLOG_MAX) {
            liveAudioBacklog.shift();
          }
          liveAudioBacklog.push({ base64, sampleRate: 16000 });
        }
      };
    } catch (err) {
      releaseLiveMedia();
      statusEl.textContent = `⚠️ AudioContext impossible : ${err.message}`;
      return;
    }

    runStartedAtMs = Date.now();
    baseElapsedMs = sessionStore.getElapsedMs();
    recordingShouldContinue = true;
    isRecording = true;
    acquireWakeLock();
    if (langSelect) langSelect.disabled = true;
    if (engineSelect) engineSelect.disabled = true;
    toggleBtn.textContent = "⏸ Mettre en pause";
    statusEl.textContent = "Connexion à Gemini Live…";
    statusEl.classList.add("recording");
    clearInterval(timerInterval);
    if (!document.hidden) {
      timerInterval = setInterval(updateTimerUi, AI_TIMER_TICK_MS);
    }
    updateTimerUi();
    renderTranscriptSegments();

    try {
      await openGeminiLiveWs({ courseKey, generation });
    } catch (err) {
      recordingShouldContinue = false;
      releaseLiveMedia();
      statusEl.textContent = `⚠️ ${err.message}`;
      EM_COMMON.toast(err.message, 5000);
      finishRecordingUi();
    }
  };

  activeStopRecordingHandler = () => {
    if (!isRecording) return;
    if (recordingEngineMode === "browser") {
      recordingShouldContinue = false;
      statusEl.textContent = "Arrêt en cours…";
      if (!speechRecognizerRunning) {
        sessionStore.flushInterimOnEnd(currentElapsedSec(), new Date().toISOString());
        finishRecordingUi();
        return;
      }
      clearTimeout(stopFallbackTimer);
      stopFallbackTimer = setTimeout(() => {
        if (isRecording && recordingEngineMode === "browser") {
          sessionStore.flushInterimOnEnd(currentElapsedSec(), new Date().toISOString());
          finishRecordingUi();
        }
      }, 500);
      try { speechRecognizer?.stop(); } catch (_) {
        sessionStore.flushInterimOnEnd(currentElapsedSec(), new Date().toISOString());
        finishRecordingUi();
      }
    } else if (recordingEngineMode === "gemini-live") {
      statusEl.textContent = "Finalisation du streaming…";
      stopGeminiLiveRecording();
    } else {
      statusEl.textContent = "Finalisation de l'audio…";
      stopAiAudioRecording();
    }
  };

  const applyRestoredSessionState = () => {
    pendingEndSessionAfterStop = false;
    sessionGeneration++;
    sessionStore = EM_DICTATION.createSessionStore(readPersistedTranscriptDraft());
    liveSegmentId = null;
    liveSegmentOffsetSec = 0;
    liveCommittedBaseText = "";
    liveWsText = "";
    liveInterimChunk = "";
    selectedSegmentIds.clear();
    editingSegmentId = null;
    searchQuery = "";
    lastRenderedListHtml = "";
    if (searchInput) searchInput.value = "";
    baseElapsedMs = sessionStore.getElapsedMs();
    const hasRestored = sessionStore.getSegments().length > 0;
    setCollapsed(!hasRestored);
    if (statusEl) {
      statusEl.classList.remove("recording");
      if (hasRestored) {
        if (sessionStore.isEnded()) {
          statusEl.textContent = `✓ Dernière dictée terminée (${sessionStore.getSegments().length} passage(s)).`;
        } else {
          statusEl.textContent = sessionStore.hasUninsertedChanges()
            ? `📝 Session restaurée (${sessionStore.getSegments().length} passage(s) non encore inséré(s)).`
            : `📝 Dernière transcription conservée (${sessionStore.getSegments().length} passage(s)).`;
        }
      } else {
        statusEl.textContent = !isSelectedEngineSupported() ? unsupportedEngineMessage() : "";
      }
    }
    renderTranscriptSegments();
    updateTranscriptTargetSelectLabel();
  };

  // Mode économie arrière-plan : garde l'enregistrement CONTINU actif tout en coupant
  // tout traitement non essentiel (AudioContext/AnalyserNode, polling silence, timer UI, DOM)
  // pour minimiser la chauffe et la batterie écran éteint ou en changeant d'app.
  const enterBackgroundMode = () => {
    clearInterval(timerInterval);
    timerInterval = null;
    persistTranscriptSession(sessionStore);
    if (!isRecording) return;
    if (recordingEngineMode !== "browser" && recordingEngineMode !== "gemini-live") {
      // Une partie de la tranche va être enregistrée sans AnalyserNode : on désactive
      // l'élimination de silence pour ne jamais jeter de parole captée écran éteint.
      activeAiChunkFullyMonitored = false;
      activeAiChunkMaxRms = -1;
      closeAiAudioContext();
      if (aiRecorder && aiRecorder.state === "recording") {
        scheduleAiChunkTimeout(aiRecorder, activeAiCycleStartedAt || Date.now());
      }
    }
  };

  const exitBackgroundMode = () => {
    if (isRecording) {
      acquireWakeLock();
      clearInterval(timerInterval);
      timerInterval = setInterval(updateTimerUi, AI_TIMER_TICK_MS);
      if (recordingEngineMode === "gemini-live") {
        if (liveAudioContext && liveAudioContext.state === "suspended") {
          liveAudioContext.resume?.().catch?.(() => {});
        }
      } else if (recordingEngineMode !== "browser") {
        if (aiStream) ensureAiAnalyser();
        if (aiRecorder && aiRecorder.state === "recording") {
          const cycleElapsed = Date.now() - (activeAiCycleStartedAt || Date.now());
          if (cycleElapsed >= AI_AUDIO_MAX_MS) {
            clearTimeout(aiChunkTimer);
            aiChunkTimer = null;
            try { aiRecorder.stop(); } catch (_) { /* ignore */ }
          } else {
            startAiSilencePolling(aiRecorder, activeAiCycleStartedAt || Date.now());
            scheduleAiChunkTimeout(aiRecorder, activeAiCycleStartedAt || Date.now());
          }
        }
      }
    }
    updateTimerUi();
    renderTranscriptSegments({ preserveInlineEdit: true });
  };

  const handleVisibilityChange = () => {
    if (document.hidden) enterBackgroundMode();
    else exitBackgroundMode();
  };

  const handlePageHide = (event) => {
    persistTranscriptSession(sessionStore);
    if (event && event.persisted) {
      enterBackgroundMode();
      return;
    }
    // Fermeture / déchargement réel de la page : libère proprement le matériel.
    releaseWakeLock();
    clearInterval(timerInterval);
    timerInterval = null;
    if (!isRecording) {
      releaseLiveMedia();
      releaseAiMedia();
      return;
    }
    pendingEndSessionAfterStop = false;
    recordingShouldContinue = false;
    if (recordingEngineMode === "browser") {
      sessionStore.flushInterimOnEnd(currentElapsedSec(), new Date().toISOString());
      try {
        if (typeof speechRecognizer?.abort === "function") speechRecognizer.abort();
        else speechRecognizer?.stop();
      } catch (_) { /* déjà arrêté */ }
      finishRecordingUi();
    } else if (recordingEngineMode === "gemini-live") {
      stopGeminiLiveRecording({ immediate: true });
    } else {
      stopAiAudioRecording({ immediate: true });
    }
  };

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", handlePageHide);

  const onBeforeCourseLeave = () => {
    if (isRecording) {
      if (recordingEngineMode === "browser") {
        recordingShouldContinue = false;
        sessionStore.flushInterimOnEnd(currentElapsedSec(), new Date().toISOString());
        try { speechRecognizer?.stop(); } catch (_) { /* déjà arrêté */ }
        finishRecordingUi();
      } else if (recordingEngineMode === "gemini-live") {
        stopGeminiLiveRecording({ immediate: true });
      } else {
        stopAiAudioRecording();
      }
    } else {
      releaseLiveMedia();
      releaseAiMedia();
      persistTranscriptSession(sessionStore);
    }
    activeRunCourseKey = null;
  };

  const reloadForCourse = () => {
    applyRestoredSessionState();
  };

  const destroy = () => {
    onBeforeCourseLeave();
    releaseWakeLock();
    releaseLiveMedia();
    releaseAiMedia();
    activeStopRecordingHandler = null;
    clearTimeout(stopFallbackTimer);
    stopFallbackTimer = null;
    clearInterval(timerInterval);
    timerInterval = null;
    window.removeEventListener("beforeunload", handleBeforeUnload);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("pagehide", handlePageHide);
  };

  if (engineSelect) {
    engineSelect.addEventListener("change", () => {
      try { localStorage.setItem("em_dictation_engine", engineSelect.value); } catch (_) { /* ignore */ }
      if (toggleBtn) toggleBtn.disabled = !isSelectedEngineSupported();
      if (!isSelectedEngineSupported()) {
        if (statusEl) statusEl.textContent = unsupportedEngineMessage();
      } else if (statusEl && statusEl.textContent.startsWith("⚠️")) {
        statusEl.textContent = "";
      }
    });
  }

  if (langSelect) {
    langSelect.addEventListener("change", () => {
      if (speechRecognizer) speechRecognizer.lang = langSelect.value;
      try { localStorage.setItem("em_dictation_lang", langSelect.value); } catch (_) { /* ignore */ }
    });
  }

  if (SR) {
    speechRecognizer = new SR();
    // L'API Web Speech ne reconnaît qu'UNE langue à la fois : l'utilisateur choisit (FR/EN/AR) avant de dicter.
    speechRecognizer.lang = langSelect ? langSelect.value : "fr-FR";
    speechRecognizer.continuous = true;
    speechRecognizer.interimResults = true;

    speechRecognizer.onresult = (e) => {
      if (!isRecording || recordingEngineMode !== "browser" || activeRunCourseKey !== `${getSubject().slug}::${getCourse().id}`) return;
      restartAttemptsInARow = 0;
      sessionStore.onResult(e.results, currentElapsedSec(), new Date().toISOString());
      persistTranscriptSession(sessionStore);
      renderTranscriptSegments({ preserveInlineEdit: true });
    };

    // Chaque session du navigateur repart de zéro (e.results vide) : on mémorise la base acquise.
    speechRecognizer.onstart = () => {
      if (!recordingShouldContinue) {
        speechRecognizerRunning = false;
        try { speechRecognizer.stop(); } catch (_) {}
        return;
      }
      speechRecognizerRunning = true;
      recognitionStartedAt = Date.now();
      sessionStore.beginRun(new Date().toISOString());
    };
    // Le micro capte réellement : c'est le signal que l'on peut parler (les relances laissent un court trou).
    speechRecognizer.onaudiostart = () => {
      if (recordingShouldContinue) statusEl.textContent = "Enregistrement en cours…";
    };
    speechRecognizer.onerror = (e) => {
      if (SPEECH_FATAL_ERRORS.has(e.error)) {
        recordingShouldContinue = false;
        statusEl.textContent = `⚠️ Erreur de reconnaissance vocale : ${e.error}`;
        statusEl.classList.remove("recording");
      }
      // Les autres erreurs ("no-speech", "network", "aborted"...) sont transitoires :
      // onend se déclenche juste après et se charge de relancer la dictée.
    };
    speechRecognizer.onend = () => {
      speechRecognizerRunning = false;
      if (recordingEngineMode !== "browser" || (!isRecording && !recordingShouldContinue)) return;
      // Le texte encore provisoire serait perdu à la coupure : on le valide en segment horodaté.
      sessionStore.flushInterimOnEnd(currentElapsedSec(), new Date().toISOString());
      persistTranscriptSession(sessionStore);
      renderTranscriptSegments({ preserveInlineEdit: true });

      if (recordingShouldContinue) {
        const sessionMs = Date.now() - recognitionStartedAt;
        if (sessionMs >= 3000) restartAttemptsInARow = 0;
        restartAttemptsInARow++;
        if (restartAttemptsInARow <= 20) {
          if (!document.hidden) statusEl.textContent = "🔄 Relance du micro…";
          const restart = (retriesLeft) => {
            if (!recordingShouldContinue) return;
            try {
              speechRecognizerRunning = true;
              speechRecognizer.start();
            } catch (_) {
              speechRecognizerRunning = false;
              if (retriesLeft > 0) {
                setTimeout(() => restart(retriesLeft - 1), document.hidden ? 1500 : 150);
                return;
              }
              recordingShouldContinue = false;
              statusEl.textContent = "⚠️ Le micro n'a pas pu être relancé : clique sur « Reprendre ».";
              finishRecordingUi();
            }
          };
          const initialDelay = document.hidden ? 1500 : (sessionMs < 1000 ? 300 : 0);
          if (initialDelay > 0) setTimeout(() => restart(10), initialDelay); else restart(10);
          return;
        }
        recordingShouldContinue = false;
        statusEl.textContent = "⚠️ La dictée s'est interrompue plusieurs fois de suite (vérifie ta connexion) et a été arrêtée.";
      }
      finishRecordingUi();
    };
  }

  toggleBtn.addEventListener("click", () => {
    if (!isRecording) {
      if (sessionStore.isEnded() && sessionStore.getSegments().length > 0) {
        if (
          sessionStore.hasUninsertedChanges() &&
          !confirm("La dictée terminée contient des passages non encore insérés. Démarrer une nouvelle session et effacer l'ancienne ?")
        ) {
          return;
        }
        resetTranscriptSession();
      }
      pendingEndSessionAfterStop = false;
      const engine = selectedEngine();
      if (engine === "gemini-live") {
        startGeminiLiveRecording();
        return;
      }
      if (engine !== "browser") {
        startAiAudioRecording(engine);
        return;
      }
      if (!speechRecognizer) {
        statusEl.textContent = unsupportedEngineMessage();
        return;
      }
      setCollapsed(false);
      editingSegmentId = null;
      recordingEngineMode = "browser";
      restartAttemptsInARow = 0;
      recognitionStartedAt = Date.now();
      runStartedAtMs = Date.now();
      baseElapsedMs = sessionStore.getElapsedMs();
      activeRunCourseKey = `${getSubject().slug}::${getCourse().id}`;
      recordingShouldContinue = true;
      isRecording = true;
      acquireWakeLock();
      if (langSelect) langSelect.disabled = true; // changer de langue en cours d'enregistrement n'a pas d'effet
      if (engineSelect) engineSelect.disabled = true;
      toggleBtn.textContent = "⏸ Mettre en pause";
      statusEl.textContent = "Enregistrement en cours…";
      statusEl.classList.add("recording");
      clearInterval(timerInterval);
      timerInterval = setInterval(updateTimerUi, AI_TIMER_TICK_MS);
      updateTimerUi();
      renderTranscriptSegments();
      try {
        speechRecognizerRunning = true;
        speechRecognizer.start();
      } catch (_) { /* déjà démarré */ }
    } else {
      activeStopRecordingHandler();
    }
  });

  if (!isSelectedEngineSupported()) {
    applyRestoredSessionState();
  }

  return { onBeforeCourseLeave, reloadForCourse, destroy };
}

global.EM_COURS_DICTATION = {
  initTranscription,
  stopRecordingIfActive,
};
})(window);
