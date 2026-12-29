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
  const pendingChunksBarEl = document.getElementById("transcript-pending-chunks-bar");
  const pendingChunksLabelEl = document.getElementById("transcript-pending-chunks-label");
  const retryPendingChunksBtn = document.getElementById("retry-pending-chunks-btn");
  const discardPendingChunksBtn = document.getElementById("discard-pending-chunks-btn");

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
  const AI_TIMER_TICK_MS = 1000;
  const ENGINE_LABELS = { browser: "Navigateur", "gemini-live": "Gemini Live", groq: "Groq Whisper", gemini: "Gemini Audio", nvidia: "NVIDIA NIM" };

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

  let engines = null;
  const getPendingCount = () => (engines ? engines.getPendingCount() : 0);

  let lastFormattedTranscriptHash = "";
  let lastFormattedTranscriptAt = "";
  let isFormattingTranscript = false;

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

  function syncFormatBtnState() {
    if (!formatBtn || isFormattingTranscript) return;
    const includeTs = Boolean(includeTimestampsEl && includeTimestampsEl.checked);
    const { raw, segments, exportedIds, useSelection } = exportSelectionOrAll({ includeTimestamps: includeTs });
    const curHash = raw && typeof EM_COMMON.hashAiText === "function" ? EM_COMMON.hashAiText(raw) : "";
    const allSelectedAlreadyInserted = useSelection && exportedIds.length > 0 && exportedIds.every((id) => {
      const seg = segments.find((s) => s.id === id);
      return Boolean(seg?.inserted);
    });
    const when = EM_COMMON.formatAiDate?.(lastFormattedTranscriptAt) || "";
    if ((segments.length > 0 && !useSelection && !raw) || (raw && lastFormattedTranscriptHash && curHash === lastFormattedTranscriptHash)) {
      EM_COMMON.setAiActionButtonState?.(formatBtn, {
        state: "done",
        label: raw ? "✓ Déjà mis en forme · Refaire" : "✓ Déjà mis en forme",
        stateNote: when ? `Déjà mis en forme le ${when}` : "Tous les passages ont déjà été traités / insérés",
      });
    } else if (allSelectedAlreadyInserted) {
      EM_COMMON.setAiActionButtonState?.(formatBtn, {
        state: "modified",
        label: "↻ Remettre en forme IA",
        stateNote: "Les passages sélectionnés ont déjà été insérés dans la note",
      });
    } else {
      EM_COMMON.setAiActionButtonState?.(formatBtn, {
        state: "idle",
        label: "✨ Mettre en forme IA",
        stateNote: "",
      });
    }
  }

  const autoResizeEditField = (field) => {
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight + 2}px`;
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
    syncFormatBtnState();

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
      if (isRecording || getPendingCount() > 0) {
        const isAiActive = recordingEngineMode !== "browser" || getPendingCount() > 0;
        const hasInterim = Boolean(interim && interim.text);
        const engineLabel = ENGINE_LABELS[recordingEngineMode] || ENGINE_LABELS[selectedEngine()] || "IA";
        liveBarEl.hidden = false;
        if (isRecording && hasInterim) {
          liveBarEl.classList.remove("is-idle");
          if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(interim.offsetSec);
          liveTextEl.textContent = interim.text;
        } else if (getPendingCount() > 0 && !isRecording) {
          liveBarEl.classList.add("is-idle");
          if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(currentElapsedSec());
          liveTextEl.textContent = `⏳ Transcription (${engineLabel}) en cours…`;
        } else if (isRecording && isAiActive) {
          liveBarEl.classList.add("is-idle");
          if (liveTimeEl) liveTimeEl.textContent = EM_DICTATION.formatDuration(currentElapsedSec());
          liveTextEl.textContent = recordingEngineMode === "gemini-live"
            ? "🎙 Streaming temps réel (Gemini Live) — à l'écoute…"
            : (getPendingCount() > 0
              ? `🎙 Enregistrement · transcription (${engineLabel}) en cours…`
              : `🎙 Enregistrement audio (${engineLabel}) — coupe auto sur silence (30–60 s)…`);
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
        autoResizeEditField(editField);
        editField.focus();
        const matches = searchQuery && typeof EM_DICTATION.findMatchRanges === "function"
          ? EM_DICTATION.findMatchRanges(editField.value, searchQuery)
          : [];
        if (matches.length) {
          editField.setSelectionRange(matches[0][0], matches[0][1]);
        } else {
          editField.setSelectionRange(editField.value.length, editField.value.length);
        }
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

    listEl.addEventListener("input", (e) => {
      const editInput = e.target.closest("[data-edit-input]");
      if (editInput) autoResizeEditField(editInput);
    });

    listEl.addEventListener("keydown", (e) => {
      const editInput = e.target.closest("[data-edit-input]");
      if (!editInput) return;
      const id = editInput.dataset.editInput;
      if (e.key === "Tab" && searchQuery && typeof EM_DICTATION.findMatchRanges === "function") {
        const matches = EM_DICTATION.findMatchRanges(editInput.value, searchQuery);
        if (matches.length) {
          e.preventDefault();
          const curStart = editInput.selectionStart;
          const curEnd = editInput.selectionEnd;
          let targetIdx = 0;
          if (e.shiftKey) {
            const prevIdx = matches.findLastIndex
              ? matches.findLastIndex(([s]) => s < curStart)
              : [...matches].reverse().findIndex(([s]) => s < curStart);
            if (matches.findLastIndex) {
              targetIdx = prevIdx !== -1 ? prevIdx : matches.length - 1;
            } else {
              targetIdx = prevIdx !== -1 ? matches.length - 1 - prevIdx : matches.length - 1;
            }
          } else {
            const curMatchIdx = matches.findIndex(([s, end]) => s === curStart && end === curEnd);
            if (curMatchIdx !== -1) {
              targetIdx = (curMatchIdx + 1) % matches.length;
            } else {
              const nextIdx = matches.findIndex(([s]) => s >= curEnd);
              targetIdx = nextIdx !== -1 ? nextIdx : 0;
            }
          }
          editInput.setSelectionRange(matches[targetIdx][0], matches[targetIdx][1]);
          return;
        }
      }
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
    engines.resetLiveSegmentState();
    selectedSegmentIds.clear();
    editingSegmentId = null;
    baseElapsedMs = 0;
    lastFormattedTranscriptHash = "";
    lastFormattedTranscriptAt = "";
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
    if (isFormattingTranscript || formatBtn.disabled) return;
    const includeTs = Boolean(includeTimestampsEl && includeTimestampsEl.checked);
    const includeDiag = includeDiagramsEl ? Boolean(includeDiagramsEl.checked) : true;
    const { raw, segments, exportedIds, useSelection } = exportSelectionOrAll({ includeTimestamps: includeTs });
    if (!raw) {
      if (segments.length && !useSelection) {
        EM_COMMON.toast("Tous les passages sont déjà dans la note (coche des passages pour les réinsérer).");
      }
      return;
    }
    const rawHash = typeof EM_COMMON.hashAiText === "function" ? EM_COMMON.hashAiText(raw) : "";
    const allSelectedAlreadyInserted = useSelection && exportedIds.length > 0 && exportedIds.every((id) => {
      const seg = segments.find((s) => s.id === id);
      return Boolean(seg?.inserted);
    });
    if (lastFormattedTranscriptHash && rawHash === lastFormattedTranscriptHash) {
      const when = EM_COMMON.formatAiDate?.(lastFormattedTranscriptAt);
      const whenTxt = when ? ` le ${when}` : "";
      if (!EM_COMMON.confirmAiRerun?.(`Cette transcription a déjà été mise en forme${whenTxt}.\nRelancer une mise en forme IA (consomme des tokens) ?`)) return;
    } else if (allSelectedAlreadyInserted) {
      if (!EM_COMMON.confirmAiRerun?.("Les passages sélectionnés ont déjà été insérés dans la note.\nLes remettre en forme avec l’IA (consomme des tokens) ?")) return;
    }

    isFormattingTranscript = true;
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
      lastFormattedTranscriptHash = rawHash;
      lastFormattedTranscriptAt = new Date().toISOString();
      await insertIntoTargetNote(formatted);
      markExportCompleted(exportedIds, useSelection);
      const modelSuffix = formatAiUsageSuffix(formatMeta);
      EM_COMMON.toast(`Transcription mise en forme et ajoutée à la note ✅${modelSuffix}`, formatMeta.didFallback ? 5500 : 3500);
    } catch (err) {
      EM_COMMON.toast("Erreur : " + err.message, 5000);
    } finally {
      isFormattingTranscript = false;
      formatBtn.disabled = false;
      formatBtn.textContent = "✨ Mettre en forme IA";
      syncFormatBtnState();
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
      statusEl.textContent = getPendingCount() > 0
        ? "⏳ Finalisation de la transcription IA…"
        : (hasSegments ? "Dictée en pause." : "");
    }
    persistTranscriptSession(sessionStore);
    renderTranscriptSegments({ preserveInlineEdit: true });
  };

  let refreshPendingChunksTimer = null;
  const refreshPendingChunksBar = async () => {
    if (!pendingChunksBarEl || !engines) return;
    const items = await engines.listPendingChunksFromDisk();
    if (!items.length) {
      pendingChunksBarEl.style.display = "none";
      return;
    }
    const failed = items.filter((m) => Number(m.attempts) > 0).length;
    const displayCount = failed || items.length;
    // N'affiche pas la bannière pendant qu'un tout premier chunk est simplement en cours d'envoi
    if (getPendingCount() > 0 && failed === 0) {
      pendingChunksBarEl.style.display = "none";
      return;
    }
    if (pendingChunksLabelEl) {
      pendingChunksLabelEl.textContent = failed
        ? `💾 ${displayCount} extrait(s) audio conservé(s) sur disque suite à un échec.`
        : `💾 ${displayCount} extrait(s) audio en attente sur disque.`;
    }
    pendingChunksBarEl.style.display = "flex";
    setCollapsed(false);
  };
  const schedulePendingChunksRefresh = () => {
    clearTimeout(refreshPendingChunksTimer);
    refreshPendingChunksTimer = setTimeout(() => { refreshPendingChunksBar(); }, 150);
  };

  if (retryPendingChunksBtn) {
    retryPendingChunksBtn.addEventListener("click", async () => {
      retryPendingChunksBtn.disabled = true;
      try {
        const count = await engines.retryPendingChunks();
        if (count) {
          EM_COMMON.toast(`↻ Nouvel essai sur ${count} extrait(s) audio…`);
        }
      } finally {
        retryPendingChunksBtn.disabled = false;
        schedulePendingChunksRefresh();
      }
    });
  }
  if (discardPendingChunksBtn) {
    discardPendingChunksBtn.addEventListener("click", async () => {
      if (!confirm("Supprimer définitivement les extraits audio en attente sur disque ?")) return;
      const removed = await engines.discardPendingChunks();
      if (removed) EM_COMMON.toast(`${removed} extrait(s) temporaire(s) supprimé(s).`);
      schedulePendingChunksRefresh();
    });
  }

  engines = EM_COURS_DICTATION_ENGINES.createEngines({
    getSubject,
    getCourse,
    getSessionStore: () => sessionStore,
    getSessionGeneration: () => sessionGeneration,
    getIsRecording: () => isRecording,
    setIsRecording: (v) => { isRecording = v; },
    getRecordingShouldContinue: () => recordingShouldContinue,
    setRecordingShouldContinue: (v) => { recordingShouldContinue = v; },
    getRecordingEngineMode: () => recordingEngineMode,
    setRecordingEngineMode: (v) => { recordingEngineMode = v; },
    getActiveRunCourseKey: () => activeRunCourseKey,
    setActiveRunCourseKey: (v) => { activeRunCourseKey = v; },
    setRunStartedAtMs: (v) => { runStartedAtMs = v; },
    setBaseElapsedMs: (v) => { baseElapsedMs = v; },
    setEditingSegmentId: (v) => { editingSegmentId = v; },
    getTimerInterval: () => timerInterval,
    setTimerInterval: (v) => { timerInterval = v; },
    getStopFallbackTimer: () => stopFallbackTimer,
    setStopFallbackTimer: (v) => { stopFallbackTimer = v; },
    AI_TIMER_TICK_MS,
    ENGINE_LABELS,
    statusEl,
    toggleBtn,
    langSelect,
    engineSelect,
    setCollapsed,
    updateTimerUi,
    renderTranscriptSegments,
    persistTranscriptSession,
    acquireWakeLock,
    finishRecordingUi,
    currentElapsedSec,
    unsupportedEngineMessage,
    onPendingChunksChanged: schedulePendingChunksRefresh,
  });
  schedulePendingChunksRefresh();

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
      engines.stopGeminiLiveRecording();
    } else {
      statusEl.textContent = "Finalisation de l'audio…";
      engines.stopAiAudioRecording();
    }
  };

  const applyRestoredSessionState = () => {
    pendingEndSessionAfterStop = false;
    sessionGeneration++;
    sessionStore = EM_DICTATION.createSessionStore(readPersistedTranscriptDraft());
    engines.resetLiveSegmentState();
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
    schedulePendingChunksRefresh();
  };

  // Mode économie arrière-plan : garde l'enregistrement CONTINU actif tout en coupant
  // tout traitement non essentiel (AudioContext/AnalyserNode, polling silence, timer UI, DOM)
  // pour minimiser la chauffe et la batterie écran éteint ou en changeant d'app.
  const enterBackgroundMode = () => {
    clearInterval(timerInterval);
    timerInterval = null;
    persistTranscriptSession(sessionStore);
    if (!isRecording) return;
    engines.onEnterBackground();
  };

  const exitBackgroundMode = () => {
    if (isRecording) {
      acquireWakeLock();
      clearInterval(timerInterval);
      timerInterval = setInterval(updateTimerUi, AI_TIMER_TICK_MS);
      engines.onExitBackground();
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
      engines.releaseLiveMedia();
      engines.releaseAiMedia();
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
      engines.stopGeminiLiveRecording({ immediate: true });
    } else {
      engines.stopAiAudioRecording({ immediate: true });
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
        engines.stopGeminiLiveRecording({ immediate: true });
      } else {
        engines.stopAiAudioRecording();
      }
    } else {
      engines.releaseLiveMedia();
      engines.releaseAiMedia();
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
    engines.releaseLiveMedia();
    engines.releaseAiMedia();
    activeStopRecordingHandler = null;
    clearTimeout(stopFallbackTimer);
    stopFallbackTimer = null;
    clearTimeout(refreshPendingChunksTimer);
    refreshPendingChunksTimer = null;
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
        engines.startGeminiLiveRecording();
        return;
      }
      if (engine !== "browser") {
        engines.startAiAudioRecording(engine);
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
