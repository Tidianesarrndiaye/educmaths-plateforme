/* ============================================================
   EducMaths — EV-17 : Interrogation orale (TTS + micro + évaluation IA)
   + Multi-questions synchronisé via progress.oralQuestions (Supabase / SQLite)
   + Mode Speech-to-Speech (pipeline local/cloud et Gemini Live WebSocket)
   ============================================================ */

(function (global) {
  const MAX_ORAL_QUEUE = 30;
  const MAX_S2S_SAVED_MSGS = 60;
  const S2S_STORAGE_PREFIX = "em_oral_s2s_log::";
  const AUTOPLAY_STORAGE_KEY = "em_oral_autoplay";
  const RATE_STORAGE_KEY = "em_oral_rate";
  const ORAL_PREFS_KEYS = {
    mode: "em_oral_mode",
    s2sEngine: "em_oral_s2s_engine",
    ttsProvider: "em_oral_tts_provider",
    ttsVoice: "em_oral_tts_voice",
    asrEngine: "em_oral_asr_engine",
    voiceEnabled: "em_oral_voice_enabled",
    micEnabled: "em_oral_mic_enabled",
    difficulty: "em_oral_difficulty",
    count: "em_oral_count",
  };

  const ORAL_COOLDOWN_KEY = "em_oral_engine_cooldowns";
  const ORAL_COOLDOWN_MS = 10 * 60 * 1000;

  function readLocalPref(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function writeLocalPref(key, value) {
    try { localStorage.setItem(key, String(value)); } catch (_) { /* ignore */ }
  }

  function getOralEngineCooldown(kind, engine) {
    if (!kind || !engine) return 0;
    try {
      const map = JSON.parse(localStorage.getItem(ORAL_COOLDOWN_KEY) || "{}");
      const until = Number(map?.[`${kind}:${engine}`] || 0);
      if (!until || Date.now() >= until) return 0;
      return until;
    } catch (_) {
      return 0;
    }
  }

  function markOralEngineCooldown(kind, engine, durationMs = ORAL_COOLDOWN_MS) {
    if (!kind || !engine) return;
    try {
      const map = JSON.parse(localStorage.getItem(ORAL_COOLDOWN_KEY) || "{}");
      const now = Date.now();
      for (const k of Object.keys(map)) {
        if (!map[k] || now >= Number(map[k])) delete map[k];
      }
      map[`${kind}:${engine}`] = now + durationMs;
      localStorage.setItem(ORAL_COOLDOWN_KEY, JSON.stringify(map));
    } catch (_) { /* ignore */ }
  }

  function clearOralEngineCooldown(kind, engine) {
    if (!kind || !engine) return;
    try {
      const map = JSON.parse(localStorage.getItem(ORAL_COOLDOWN_KEY) || "{}");
      if (`${kind}:${engine}` in map) {
        delete map[`${kind}:${engine}`];
        localStorage.setItem(ORAL_COOLDOWN_KEY, JSON.stringify(map));
      }
    } catch (_) { /* ignore */ }
  }

  function jsonBlocks(source) {
    const blocks = [];
    let start = -1;
    let depth = 0;
    let inString = false;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (start < 0) {
        if (ch !== "{" && ch !== "[") continue;
        start = i;
      }
      if (inString) {
        if (ch === "\\") i++;
        else if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === "{" || ch === "[") {
        depth++;
      } else if (ch === "}" || ch === "]") {
        if (--depth === 0) {
          blocks.push(source.slice(start, i + 1));
          start = -1;
        }
      }
    }
    return blocks;
  }

  function repairLatexJsonEscapes(str) {
    // Double les antislashs LaTeX invalides en JSON (ex. \Omega, \partial, \in, \alpha)
    // ainsi que les commandes LaTeX commençant par b/f/n/r/t suivies d'une lettre (ex. \frac, \beta, \nabla, \theta, \rightarrow).
    return String(str || "")
      .replace(/\\(?!(?:["\\/]|u[0-9a-fA-F]{4}|[bfnrt](?![a-zA-Z])))/g, "\\\\");
  }

  function tryParseJsonObject(raw) {
    const source = String(raw || "").replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    if (!source) return null;
    const fenced = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
    const candidates = [...new Set([...fenced, source, ...jsonBlocks(source)])];
    for (const c of candidates) {
      const cleaned = c.replace(/,\s*([}\]])/g, "$1");
      for (const variant of [cleaned, repairLatexJsonEscapes(cleaned)]) {
        try {
          const val = JSON.parse(variant);
          if (val && typeof val === "object") return val;
        } catch (_) { /* next */ }
      }
    }
    return null;
  }

  function extractQuestionsByRegex(raw) {
    const source = String(raw || "").replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    const matches = [...source.matchAll(/"question"\s*:\s*"((?:[^"\\]|\\[\s\S])*?)"/g)];
    if (!matches.length) return [];
    return matches
      .map((m) => {
        const q = m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
        return q ? { question: q.slice(0, 800), referenceAnswer: "", hints: [] } : null;
      })
      .filter(Boolean);
  }

  function normalizeQuestionItem(obj) {
    if (!obj || typeof obj !== "object") return null;
    const question = String(obj.question || "").trim();
    if (!question) return null;
    return {
      question: question.slice(0, 800),
      referenceAnswer: String(obj.referenceAnswer || obj.reference || obj.answer || "").trim().slice(0, 2000),
      hints: Array.isArray(obj.hints)
        ? obj.hints.map((h) => String(h || "").trim()).filter(Boolean).slice(0, 5)
        : [],
    };
  }

  function parseOralQuestion(raw) {
    const obj = tryParseJsonObject(raw);
    const single = normalizeQuestionItem(obj);
    if (single) return single;
    if (obj && Array.isArray(obj.questions)) {
      const first = obj.questions.map(normalizeQuestionItem).find(Boolean);
      if (first) return first;
    }
    if (Array.isArray(obj)) {
      const first = obj.map(normalizeQuestionItem).find(Boolean);
      if (first) return first;
    }
    const regexExtracted = extractQuestionsByRegex(raw);
    if (regexExtracted.length) return regexExtracted[0];
    const clean = String(raw || "").replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    if (!clean) throw new Error("L'IA n'a renvoyé aucune question orale.");
    if (/^\s*(?:```json\b|\{[\s\S]*"questions")/i.test(clean)) {
      throw new Error("Réponse JSON de l'IA invalide ou tronquée — réessaie.");
    }
    return { question: clean.slice(0, 600), referenceAnswer: "", hints: [] };
  }

  function parseOralQuestions(raw) {
    const obj = tryParseJsonObject(raw);
    let list = [];
    if (Array.isArray(obj)) {
      list = obj.map(normalizeQuestionItem).filter(Boolean);
    } else if (obj && Array.isArray(obj.questions)) {
      list = obj.questions.map(normalizeQuestionItem).filter(Boolean);
    } else {
      const single = normalizeQuestionItem(obj);
      if (single) list = [single];
    }
    if (!list.length) {
      list = extractQuestionsByRegex(raw);
    }
    if (!list.length) {
      const fallback = parseOralQuestion(raw);
      return [fallback];
    }
    const seen = new Set();
    return list.filter((item) => {
      const key = item.question.toLowerCase().replace(/\s+/g, " ").trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function parseOralEvaluation(raw) {
    const obj = tryParseJsonObject(raw);
    if (obj && (obj.score !== undefined || obj.note !== undefined || obj.feedback)) {
      const rawScore = Number(obj.score ?? obj.note ?? 0);
      const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(20, Math.round(rawScore * 10) / 10)) : 0;
      return {
        score,
        feedback: String(obj.feedback || obj.comment || obj.commentaire || "").trim(),
        missingPoints: Array.isArray(obj.missingPoints || obj.missing)
          ? (obj.missingPoints || obj.missing).map((x) => String(x || "").trim()).filter(Boolean)
          : [],
        modelAnswer: String(obj.modelAnswer || obj.expected || obj.referenceAnswer || "").trim(),
      };
    }
    const clean = String(raw || "").replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    if (!clean) throw new Error("L'IA n'a renvoyé aucune évaluation.");
    const noteMatch = /(\d+(?:[.,]\d+)?)\s*\/\s*20/.exec(clean);
    const score = noteMatch ? Math.max(0, Math.min(20, Number(noteMatch[1].replace(",", ".")))) : 10;
    return { score, feedback: clean.slice(0, 1200), missingPoints: [], modelAnswer: "" };
  }

  function makeOralItemId() {
    return `oq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function normalizeOralQueue(items) {
    if (!Array.isArray(items)) return [];
    const normalized = [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const question = String(raw.question || "").trim();
      if (!question) continue;
      const scoreNum = raw.lastScore !== null && raw.lastScore !== undefined && raw.lastScore !== ""
        ? Number(raw.lastScore)
        : null;
      const lastScore = Number.isFinite(scoreNum) ? Math.max(0, Math.min(20, Math.round(scoreNum * 10) / 10)) : null;
      normalized.push({
        id: String(raw.id || makeOralItemId()),
        question: question.slice(0, 800),
        referenceAnswer: String(raw.referenceAnswer || "").trim().slice(0, 2000),
        hints: Array.isArray(raw.hints)
          ? raw.hints.map((h) => String(h || "").trim()).filter(Boolean).slice(0, 5)
          : [],
        difficulty: ["easy", "standard", "hard"].includes(raw.difficulty) ? raw.difficulty : "standard",
        draftAnswer: String(raw.draftAnswer || "").slice(0, 4000),
        lastScore,
        lastEval: raw.lastEval && typeof raw.lastEval === "object" ? {
          score: Number.isFinite(Number(raw.lastEval.score)) ? Math.max(0, Math.min(20, Number(raw.lastEval.score))) : lastScore,
          feedback: String(raw.lastEval.feedback || "").slice(0, 1200),
          missingPoints: Array.isArray(raw.lastEval.missingPoints)
            ? raw.lastEval.missingPoints.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8)
            : [],
          modelAnswer: String(raw.lastEval.modelAnswer || "").slice(0, 1500),
          date: raw.lastEval.date || null,
          answerHash: raw.lastEval.answerHash ? String(raw.lastEval.answerHash) : "",
        } : null,
        createdAt: raw.createdAt || new Date().toISOString(),
      });
    }
    return normalized.slice(-MAX_ORAL_QUEUE);
  }

  function buildOralQuestionPrompt({
    subjectName,
    courseTitle,
    referenceText = "",
    difficulty = "standard",
    count = 1,
    existingQuestions = [],
  }) {
    const qty = Math.max(1, Math.min(5, Math.floor(Number(count) || 1)));
    const diffLabel = difficulty === "hard" ? "approfondi (démonstration ou piège conceptuel)"
      : difficulty === "easy" ? "fondamental (définition ou formule clé)"
      : "équilibré (compréhension et application orale)";
    const avoidBlock = Array.isArray(existingQuestions) && existingQuestions.length
      ? `\nQuestions déjà posées à ÉVITER (ne les répète pas) :\n${existingQuestions.slice(-12).map((q, i) => `${i + 1}. ${String(q).slice(0, 220)}`).join("\n")}`
      : "";
    const system = qty === 1
      ? "Tu es un examinateur oral bienveillant mais rigoureux. " +
        `Pose UNE seule question orale courte et claire en français (niveau : ${diffLabel}), ` +
        "facile à énoncer à voix haute. Si tu mets du LaTeX dans le JSON, échappe toujours les antislashs (ex. \\\\Omega, \\\\frac). " +
        'Réponds UNIQUEMENT en JSON valide : {"questions":[{"question":"...","referenceAnswer":"...","hints":["..."]}]}.'
      : "Tu es un examinateur oral bienveillant mais rigoureux. " +
        `Pose exactement ${qty} questions orales courtes, variées et claires en français (niveau : ${diffLabel}), ` +
        "faciles à énoncer à voix haute, couvrant différents aspects du cours. Si tu mets du LaTeX dans le JSON, échappe toujours les antislashs (ex. \\\\Omega, \\\\frac). " +
        'Réponds UNIQUEMENT en JSON valide : {"questions":[{"question":"...","referenceAnswer":"...","hints":["..."]}]}.';
    const user = [
      `Matière : ${subjectName || ""}`,
      `Cours : ${courseTitle || ""}`,
      referenceText ? `\nExtraits de référence :\n${String(referenceText).slice(0, 7000)}` : "\n(Aucun extrait fourni : appuie-toi sur le titre du cours.)",
      avoidBlock,
    ].filter(Boolean).join("\n");
    return { system, user };
  }

  function buildOralEvaluationPrompt({ subjectName, courseTitle, question, transcript, referenceAnswer = "", ragContext = "" }) {
    const system =
      "Tu évalues une réponse d'étudiant à une interrogation orale. " +
      "Compare la réponse transcrite à la réponse de référence et aux extraits du cours. " +
      "Sois tolérant sur les petites erreurs de transcription vocale phonétique. " +
      'Réponds UNIQUEMENT en JSON : {"score":14,"feedback":"retour court et constructif","missingPoints":["point oublié"],"modelAnswer":"réponse concise attendue"}. ' +
      "La note score est sur 20.";
    const user = [
      `Matière : ${subjectName || ""}`,
      `Cours : ${courseTitle || ""}`,
      `Question posée : ${question || ""}`,
      referenceAnswer ? `Réponse de référence : ${referenceAnswer}` : "",
      ragContext ? `\nExtraits RAG de référence :\n${String(ragContext).slice(0, 6000)}` : "",
      `\nRéponse de l'étudiant : ${transcript || "(vide)"}`,
    ].filter(Boolean).join("\n");
    return { system, user };
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function initOralTab(ctx) {
    const panel = document.getElementById("panel-oral");
    if (!panel) return null;

    const getSubject = () => ctx.getSubject?.();
    const getCourse = () => ctx.getCourse?.();
    const getSlug = () => ctx.getSlug?.();
    const getCourseId = () => ctx.getCourseId?.();
    const getProgress = () => ctx.getProgress?.();
    const onAttemptSaved = () => ctx.onAttemptSaved?.();

    const modeSel = document.getElementById("oral-mode-select");
    const modeTabs = [...panel.querySelectorAll("[data-oral-mode]")];
    const settingsSummaryText = document.getElementById("oral-settings-summary-text");
    const langSel = document.getElementById("oral-lang-select");
    const ttsSel = document.getElementById("oral-tts-select");
    const asrSel = document.getElementById("oral-asr-select");
    const browserVoiceField = document.getElementById("oral-browser-voice-field");
    const browserVoiceSel = document.getElementById("oral-browser-voice-select");
    const testVoiceBtn = document.getElementById("oral-test-voice-btn");
    const rateSel = document.getElementById("oral-rate-select");
    const s2sSel = document.getElementById("oral-s2s-select");
    const voiceEnabledEl = document.getElementById("oral-voice-enabled");
    const autoplayEnabledEl = document.getElementById("oral-autoplay-enabled");
    const micEnabledEl = document.getElementById("oral-mic-enabled");
    const diffSel = document.getElementById("oral-difficulty-select");
    const countSel = document.getElementById("oral-count-select");
    const genQBtn = document.getElementById("oral-gen-question-btn");
    const addQBtn = document.getElementById("oral-add-question-btn");
    const queueBar = document.getElementById("oral-queue-bar");
    const prevQBtn = document.getElementById("oral-prev-q-btn");
    const nextQBtn = document.getElementById("oral-next-q-btn");
    const queuePillsEl = document.getElementById("oral-queue-pills");
    const queueCounterEl = document.getElementById("oral-queue-counter");
    const deleteQBtn = document.getElementById("oral-delete-q-btn");
    const clearQueueBtn = document.getElementById("oral-clear-queue-btn");
    const questionEl = document.getElementById("oral-question-input");
    const questionRenderEl = document.getElementById("oral-question-render");
    const editQBtn = document.getElementById("oral-edit-q-btn");
    const speakToggleBtn = document.getElementById("oral-speak-toggle-btn");
    const speakLabelEl = document.getElementById("oral-speak-label");
    const hintsEl = document.getElementById("oral-hints-box");
    const recordBtn = document.getElementById("oral-record-btn");
    const recordLabelEl = document.getElementById("oral-record-label");
    const answerEl = document.getElementById("oral-answer-input");
    const evalBtn = document.getElementById("oral-eval-btn");
    const nextAfterEvalBtn = document.getElementById("oral-next-after-eval-btn");
    const statusEl = document.getElementById("oral-status");
    const resultEl = document.getElementById("oral-result-box");
    const historyEl = document.getElementById("oral-history-box");
    const qaWrap = document.getElementById("oral-qa-wrap");
    const s2sWrap = document.getElementById("oral-s2s-wrap");
    const s2sLiveStateEl = document.getElementById("oral-s2s-live-state");
    const s2sOrbBtn = document.getElementById("oral-s2s-orb-btn");
    const s2sStageLabelEl = document.getElementById("oral-s2s-stage-label");
    const s2sLiveTextEl = document.getElementById("oral-s2s-live-text");
    const s2sLogEl = document.getElementById("oral-s2s-log");
    const s2sStartBtn = document.getElementById("oral-s2s-start-btn");
    const s2sPauseBtn = document.getElementById("oral-s2s-pause-btn");
    const s2sStopBtn = document.getElementById("oral-s2s-stop-btn");
    const s2sClearBtn = document.getElementById("oral-s2s-clear-btn");
    const s2sMicBtn = document.getElementById("oral-s2s-mic-btn");
    const s2sTextInput = document.getElementById("oral-s2s-text-input");
    const s2sSendTextBtn = document.getElementById("oral-s2s-send-text-btn");

    // État QA multi-questions (synchronisé via progress.oralQuestions)
    let oralQueue = [];
    let currentIndex = -1;
    let currentReference = "";
    let currentHints = [];
    let saveTimer = null;
    let savedVoiceName = "";

    // État lecture TTS (QA)
    let isSpeaking = false;
    let speakSessionSeq = 0;

    // État micro (QA)
    let isRecordingAnswer = false;
    let mediaRecorder = null;
    let mediaStream = null;
    let speechRec = null;
    let audioChunks = [];

    // État Speech-to-Speech
    let s2sActive = false;
    let s2sPaused = false;
    let s2sTurnSeq = 0;
    let s2sModeActive = "pipeline";
    let s2sHistory = [];
    let s2sMessages = [];
    let s2sRecording = false;
    let s2sMediaRecorder = null;
    let s2sMediaStream = null;
    let s2sSpeechRec = null;
    let s2sAudioChunks = [];
    let liveS2SSession = null;
    let liveS2SStream = null;
    let liveS2SAudioCtx = null;
    let liveS2SProcessor = null;
    let liveS2SPlaybackCtx = null;
    let liveS2SNextTime = 0;
    let liveS2SMuted = false;
    let liveS2SUserBuf = "";
    let liveS2SUserInterimBuf = "";
    let liveS2SAssistantBuf = "";
    let liveS2SUserNode = null;
    let liveS2SAssistantNode = null;
    let voicesChangedBound = false;

    const getRate = () => {
      const r = Number(rateSel?.value || 1);
      return Number.isFinite(r) && r >= 0.5 && r <= 2 ? r : 1;
    };

    const setStatus = (msg, isError = false) => {
      if (!statusEl) return;
      statusEl.textContent = msg || "";
      statusEl.style.color = isError ? "#dc2626" : "var(--muted)";
    };

    const setSpeakLabel = (txt) => {
      if (speakLabelEl) speakLabelEl.textContent = txt;
      else if (speakToggleBtn) speakToggleBtn.textContent = txt;
    };

    const setRecordLabel = (txt) => {
      if (recordLabelEl) recordLabelEl.textContent = txt;
      else if (recordBtn) recordBtn.textContent = txt;
    };

    const updateSettingsSummary = () => {
      if (!settingsSummaryText) return;
      const modeLbl = modeSel?.value === "s2s" ? "Live S2S" : "Q/R";
      const langLbl = langSel?.value || "fr-FR";
      const ttsMap = {
        browser: "TTS nav.",
        local: "TTS local",
        "local-openai": "TTS HTTP",
        gemini: "Gemini TTS",
        groq: "Groq TTS",
      };
      const asrMap = {
        browser: "ASR nav.",
        local: "Whisper",
        groq: "Groq ASR",
        gemini: "Gemini ASR",
        nvidia: "NVIDIA",
      };
      const ttsLbl = ttsMap[ttsSel?.value || "browser"] || "TTS";
      const asrLbl = asrMap[asrSel?.value || "browser"] || "ASR";
      const rateLbl = `${rateSel?.value || "1"}×`;
      if (modeSel?.value === "s2s" && s2sSel?.value === "gemini-live") {
        settingsSummaryText.textContent = `Live S2S · ${langLbl} · Gemini Live (voix & micro intégrés)`;
        return;
      }
      settingsSummaryText.textContent = `${modeLbl} · ${langLbl} · ${ttsLbl} · ${asrLbl} · ${rateLbl}`;
    };

    const setSpeakingUi = (active) => {
      isSpeaking = Boolean(active);
      if (!speakToggleBtn) return;
      if (isSpeaking) {
        setSpeakLabel("Stop");
        speakToggleBtn.classList.add("is-speaking");
        speakToggleBtn.setAttribute("aria-pressed", "true");
      } else {
        setSpeakLabel("🔊 Écouter la question");
        speakToggleBtn.classList.remove("is-speaking");
        speakToggleBtn.setAttribute("aria-pressed", "false");
      }
    };

    const setS2SLiveState = (state, text) => {
      if (s2sLiveStateEl) {
        s2sLiveStateEl.classList.remove("is-listening", "is-thinking", "is-speaking");
        if (state === "listening" || state === "thinking" || state === "speaking") {
          s2sLiveStateEl.classList.add(`is-${state}`);
        }
      }
      if (s2sStageLabelEl) {
        const labels = {
          listening: "À l'écoute",
          speaking: "Examinateur",
          thinking: "Réflexion…",
          paused: "En pause",
        };
        s2sStageLabelEl.textContent = labels[state] || (s2sPaused ? "En pause" : s2sActive ? "Prêt" : "En attente");
      }
      if (s2sLiveTextEl) s2sLiveTextEl.textContent = text || "";
    };

    const syncS2SControls = () => {
      const micAllowed = micEnabledEl ? micEnabledEl.checked : true;
      const chosenAsr = asrSel ? asrSel.value : "browser";
      const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
      const hasMedia = Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
      const canRecPipeline = chosenAsr === "browser" ? Boolean(SR) : hasMedia;

      if (s2sStartBtn) {
        s2sStartBtn.disabled = s2sActive;
        s2sStartBtn.hidden = s2sActive;
        const isLiveMode = (s2sSel?.value || "gemini-live") === "gemini-live";
        s2sStartBtn.textContent = (isLiveMode && s2sMessages.length > 0)
          ? "▶ Nouveau dialogue"
          : (s2sMessages.length > 0 ? "▶ Reprendre le dialogue" : "▶ Démarrer le dialogue");
      }
      if (s2sPauseBtn) {
        s2sPauseBtn.disabled = !s2sActive;
        s2sPauseBtn.hidden = !s2sActive;
        s2sPauseBtn.textContent = s2sPaused ? "▶ Reprendre" : "⏸ Pause";
      }
      if (s2sStopBtn) {
        s2sStopBtn.disabled = !s2sActive;
        s2sStopBtn.hidden = !s2sActive;
      }
      if (s2sClearBtn) {
        s2sClearBtn.disabled = !s2sLogEl?.childElementCount && !s2sHistory.length && !s2sMessages.length;
      }
      if (s2sSel) s2sSel.disabled = s2sActive;
      if (s2sMicBtn) {
        s2sMicBtn.classList.remove("is-active", "is-muted");
        if (!s2sActive) {
          s2sMicBtn.disabled = true;
          s2sMicBtn.textContent = "🎙 Parler";
        } else if (s2sModeActive === "gemini-live") {
          const canLiveMic = micAllowed && Boolean(liveS2SStream);
          s2sMicBtn.disabled = !canLiveMic;
          if (!canLiveMic) {
            s2sMicBtn.textContent = "🔇 Micro indisponible";
            s2sMicBtn.classList.add("is-muted");
          } else if (liveS2SMuted) {
            s2sMicBtn.textContent = "🔇 Micro coupé";
            s2sMicBtn.classList.add("is-muted");
          } else {
            s2sMicBtn.textContent = "🎙 Micro actif";
            s2sMicBtn.classList.add("is-active");
          }
        } else {
          s2sMicBtn.disabled = !micAllowed || !canRecPipeline;
          if (s2sRecording) {
            s2sMicBtn.textContent = "⏹ Stop & envoyer";
            s2sMicBtn.classList.add("is-active");
          } else {
            s2sMicBtn.textContent = "🎙 Parler";
          }
        }
      }
    };

    const populateBrowserVoices = () => {
      if (!browserVoiceSel || !global.EM_VOICE?.listBrowserVoices) return;
      const lang = langSel ? langSel.value : "fr-FR";
      const currentVal = browserVoiceSel.value || savedVoiceName || "";
      const voices = global.EM_VOICE.listBrowserVoices(lang);
      browserVoiceSel.innerHTML = "";

      const autoOpt = document.createElement("option");
      autoOpt.value = "";
      autoOpt.textContent = voices.length
        ? `Auto — ${voices[0].name}`
        : "Auto (aucune voix dédiée détectée)";
      browserVoiceSel.appendChild(autoOpt);

      const recommended = [];
      const standard = [];
      voices.forEach((v) => {
        if (global.EM_VOICE.isRecommendedBrowserVoice?.(v)) recommended.push(v);
        else standard.push(v);
      });

      const appendGroup = (label, list) => {
        if (!list.length) return;
        const grp = document.createElement("optgroup");
        grp.label = label;
        list.forEach((v) => {
          const opt = document.createElement("option");
          opt.value = v.name;
          opt.textContent = `${v.name} (${v.lang})`;
          grp.appendChild(opt);
        });
        browserVoiceSel.appendChild(grp);
      };

      appendGroup("Voix recommandées (naturelles / en ligne)", recommended);
      appendGroup("Autres voix du navigateur", standard);

      if (currentVal && voices.some((v) => v.name === currentVal)) {
        browserVoiceSel.value = currentVal;
      } else {
        browserVoiceSel.value = "";
      }
    };

    const syncCapabilityUi = () => {
      const ttsProvider = ttsSel ? ttsSel.value : "browser";
      const hasTts = Boolean(global.EM_VOICE?.hasBrowserTts?.()) || ttsProvider !== "browser";
      const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
      const hasMedia = Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
      const micAllowed = micEnabledEl ? micEnabledEl.checked : true;
      const voiceAllowed = voiceEnabledEl ? voiceEnabledEl.checked : true;

      if (speakToggleBtn) speakToggleBtn.disabled = !isSpeaking && (!voiceAllowed || !hasTts);
      if (recordBtn) {
        const chosenAsr = asrSel ? asrSel.value : "browser";
        const canRec = chosenAsr === "browser" ? Boolean(SR) : hasMedia;
        recordBtn.disabled = !micAllowed || !canRec;
      }
      const mode = modeSel ? modeSel.value : "qa";
      const isGeminiLiveSelected = mode === "s2s" && (s2sSel?.value || "gemini-live") === "gemini-live";
      if (ttsSel) ttsSel.disabled = isGeminiLiveSelected;
      if (asrSel) asrSel.disabled = isGeminiLiveSelected;
      if (rateSel) rateSel.disabled = isGeminiLiveSelected;
      if (browserVoiceField) browserVoiceField.style.display = (!isGeminiLiveSelected && ttsProvider === "browser") ? "" : "none";
      modeTabs.forEach((btn) => {
        const active = btn.dataset.oralMode === mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
      if (qaWrap) qaWrap.style.display = mode === "qa" ? "" : "none";
      if (s2sWrap) s2sWrap.style.display = mode === "s2s" ? "" : "none";
      updateSettingsSummary();
      syncS2SControls();
    };

    const restoreSyncOralPrefs = () => {
      const applySelect = (el, val) => {
        if (el && val && [...el.options].some((o) => o.value === val)) el.value = val;
      };
      applySelect(modeSel, readLocalPref(ORAL_PREFS_KEYS.mode));
      applySelect(s2sSel, readLocalPref(ORAL_PREFS_KEYS.s2sEngine));
      const savedTts = readLocalPref(ORAL_PREFS_KEYS.ttsProvider);
      if (savedTts && savedTts !== "browser" && getOralEngineCooldown("tts", savedTts)) {
        applySelect(ttsSel, "browser");
      } else {
        applySelect(ttsSel, savedTts);
      }
      const savedAsr = readLocalPref(ORAL_PREFS_KEYS.asrEngine);
      if (savedAsr && getOralEngineCooldown("asr", savedAsr)) {
        const altAsr = readLocalPref("em_oral_asr_fallback_last");
        if (altAsr && !getOralEngineCooldown("asr", altAsr)) applySelect(asrSel, altAsr);
      } else {
        applySelect(asrSel, savedAsr);
      }
      applySelect(diffSel, readLocalPref(ORAL_PREFS_KEYS.difficulty));
      applySelect(countSel, readLocalPref(ORAL_PREFS_KEYS.count));
      applySelect(langSel, readLocalPref("em_dictation_lang"));
      applySelect(rateSel, readLocalPref(RATE_STORAGE_KEY));
      const savedVoice = readLocalPref(ORAL_PREFS_KEYS.ttsVoice);
      if (savedVoice !== null) savedVoiceName = savedVoice;
      const savedVoiceOn = readLocalPref(ORAL_PREFS_KEYS.voiceEnabled);
      if (voiceEnabledEl && savedVoiceOn !== null) voiceEnabledEl.checked = savedVoiceOn !== "0";
      const savedAuto = readLocalPref(AUTOPLAY_STORAGE_KEY);
      if (autoplayEnabledEl && savedAuto !== null) autoplayEnabledEl.checked = savedAuto !== "0";
      const savedMicOn = readLocalPref(ORAL_PREFS_KEYS.micEnabled);
      if (micEnabledEl && savedMicOn !== null) micEnabledEl.checked = savedMicOn !== "0";
    };

    const loadSavedVoicePrefs = async () => {
      restoreSyncOralPrefs();
      syncCapabilityUi();
      try {
        if (global.EM_VOICE) {
          const ttsCfg = await global.EM_VOICE.getTtsSettings();
          const s2sCfg = await global.EM_VOICE.getS2SSettings();
          if (ttsSel && readLocalPref(ORAL_PREFS_KEYS.ttsProvider) === null && ttsCfg.provider && [...ttsSel.options].some((o) => o.value === ttsCfg.provider)) {
            ttsSel.value = ttsCfg.provider;
          }
          if (readLocalPref(ORAL_PREFS_KEYS.ttsVoice) === null) {
            savedVoiceName = ttsCfg.voice || "";
          }
          if (asrSel && readLocalPref(ORAL_PREFS_KEYS.asrEngine) === null && s2sCfg.asrEngine && [...asrSel.options].some((o) => o.value === s2sCfg.asrEngine)) {
            asrSel.value = s2sCfg.asrEngine;
          }
          if (s2sSel && readLocalPref(ORAL_PREFS_KEYS.s2sEngine) === null && s2sCfg.provider && [...s2sSel.options].some((o) => o.value === s2sCfg.provider)) {
            s2sSel.value = s2sCfg.provider;
          }
        }
      } catch (_) { /* ignore */ }

      populateBrowserVoices();
      if (global.speechSynthesis && typeof global.speechSynthesis.addEventListener === "function" && !voicesChangedBound) {
        voicesChangedBound = true;
        global.speechSynthesis.addEventListener("voiceschanged", populateBrowserVoices);
      }

      if (!global.EM_VOICE?.hasBrowserTts?.() && ttsSel && ttsSel.value === "browser") {
        setStatus("ℹ️ Synthèse vocale navigateur absente : mode écrit actif (ou choisis un moteur local/Gemini).");
      }
      syncCapabilityUi();
    };
    loadSavedVoicePrefs();

    const stopCurrentSpeech = ({ silent = false } = {}) => {
      speakSessionSeq++;
      global.EM_VOICE?.stopSpeaking?.();
      setSpeakingUi(false);
      if (!silent) setStatus("Lecture arrêtée.");
    };

    const syncTtsFallbackUi = (fallbackFrom) => {
      if (!fallbackFrom || !ttsSel || ttsSel.value === "browser") return;
      markOralEngineCooldown("tts", fallbackFrom, ORAL_COOLDOWN_MS);
      ttsSel.value = "browser";
      populateBrowserVoices();
      syncCapabilityUi();
      setStatus(`↻ TTS ${fallbackFrom} en pause temporaire (10 min) → Navigateur actif.`);
    };

    const speakText = async (text, { force = false, statusPrefix = "🔊 Lecture en cours…" } = {}) => {
      if (!force && voiceEnabledEl && !voiceEnabledEl.checked) return;
      if (!global.EM_VOICE || !text || !text.trim()) return;
      const mySeq = ++speakSessionSeq;
      const lang = langSel ? langSel.value : "fr-FR";
      const provider = ttsSel ? ttsSel.value : "browser";
      const voice = provider === "browser" ? (browserVoiceSel?.value || "") : null;
      const rate = getRate();
      setSpeakingUi(true);
      setStatus(provider === "browser" ? statusPrefix : `⏳ Synthèse vocale (${provider}) — ne reclique pas pendant la génération…`);
      const res = await global.EM_VOICE.speak({
        text,
        lang,
        provider,
        voice,
        rate,
        fallbackToBrowser: true,
        onFallback: ({ from }) => {
          if (mySeq !== speakSessionSeq) return;
          syncTtsFallbackUi(from);
        },
        onStart: () => {
          if (mySeq !== speakSessionSeq) return;
          setSpeakingUi(true);
          setStatus(statusPrefix);
        },
        onEnd: () => {
          if (mySeq !== speakSessionSeq) return;
          setSpeakingUi(false);
          setStatus("");
        },
        onError: (err) => {
          if (mySeq !== speakSessionSeq) return;
          setSpeakingUi(false);
          if (global.EM_VOICE?.isCancelledSpeechError?.(err)) {
            setStatus("");
            return;
          }
          setStatus("⚠️ Lecture vocale indisponible : utilise le texte affiché.");
        },
      });
      if (mySeq === speakSessionSeq && res?.fallbackFrom) {
        syncTtsFallbackUi(res.fallbackFrom);
      }
      if (mySeq === speakSessionSeq && (res?.canceled || res?.skipped)) {
        setSpeakingUi(false);
        if (res?.canceled) setStatus("");
      }
    };

    // ---------------- Persistance cloud-friendly dans progress.oralQuestions ----------------
    const persistQueueNow = async (targetProgress = getProgress(), snapshot = oralQueue) => {
      if (!targetProgress || !global.EM_DB?.saveProgress) return;
      const clean = normalizeOralQueue(snapshot);
      targetProgress.oralQuestions = clean;
      try {
        await global.EM_DB.saveProgress(targetProgress);
      } catch (err) {
        console.warn("EducMaths : impossible de synchroniser la file orale.", err);
      }
    };

    const schedulePersistQueue = () => {
      if (saveTimer) clearTimeout(saveTimer);
      const targetProgress = getProgress();
      saveTimer = setTimeout(() => {
        saveTimer = null;
        persistQueueNow(targetProgress, oralQueue);
      }, 450);
    };

    const flushPendingQueueSave = async () => {
      if (!saveTimer) return;
      clearTimeout(saveTimer);
      saveTimer = null;
      await persistQueueNow(getProgress(), oralQueue);
    };

    let editingQuestion = false;

    const syncQuestionDisplay = ({ forceEdit = null } = {}) => {
      if (forceEdit !== null) editingQuestion = Boolean(forceEdit);
      const qText = questionEl ? questionEl.value.trim() : "";
      if (!questionRenderEl || !questionEl) return;
      const showEditor = editingQuestion || !qText;
      if (showEditor) {
        questionRenderEl.hidden = true;
        questionEl.hidden = false;
        if (editQBtn) {
          editQBtn.hidden = !qText;
          editQBtn.textContent = "✓ Aperçu LaTeX";
        }
      } else {
        if (typeof global.EM_COMMON?.renderAiText === "function") {
          global.EM_COMMON.renderAiText(questionRenderEl, qText);
        } else {
          questionRenderEl.textContent = qText;
          if (typeof global.EM_COMMON?.renderMath === "function") global.EM_COMMON.renderMath(questionRenderEl);
        }
        questionRenderEl.hidden = false;
        questionEl.hidden = true;
        if (editQBtn) {
          editQBtn.hidden = false;
          editQBtn.textContent = "✎ Modifier";
        }
      }
    };

    const renderHints = (hints) => {
      if (!hintsEl) return;
      const list = Array.isArray(hints) ? hints : [];
      hintsEl.innerHTML = list.length
        ? `<details><summary>💡 Indices (${list.length})</summary><ul>${list.map((h) => `<li>${EM_COMMON.escapeHtml(h)}</li>`).join("")}</ul></details>`
        : "";
      if (list.length && typeof global.EM_COMMON?.renderMath === "function") {
        global.EM_COMMON.renderMath(hintsEl);
      }
    };

    const renderEvalCard = (evalData) => {
      if (!resultEl) return;
      if (!evalData) {
        resultEl.innerHTML = "";
        return;
      }
      const attemptLike = {
        type: "oral",
        mode: "qa",
        question: questionEl ? questionEl.value.trim() : "",
        transcript: answerEl ? answerEl.value.trim() : "",
        feedback: evalData.feedback || "",
        missingPoints: evalData.missingPoints || [],
        modelAnswer: evalData.modelAnswer || "",
        ttsEngine: ttsSel ? ttsSel.value : "browser",
        asrEngine: asrSel ? asrSel.value : "browser",
      };
      resultEl.innerHTML = `<div class="card oral-eval-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong>Note indicative : ${EM_COMMON.escapeHtml(evalData.score)}/20</strong>
          <button type="button" class="btn sm" id="oral-speak-feedback-btn">🔊 Écouter le retour</button>
        </div>
        ${global.EM_QUIZ.oralReviewHtml(attemptLike)}
      </div>`;
      if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(resultEl);
      resultEl.querySelector("#oral-speak-feedback-btn")?.addEventListener("click", () => {
        speakText(`Note indicative : ${evalData.score} sur 20. ${evalData.feedback || ""}`, { force: true });
      });
    };

    const syncOralGenBtnState = () => {
      if (!genQBtn || genQBtn.disabled) return;
      const count = oralQueue.length;
      global.EM_COMMON?.setAiActionButtonState?.(genQBtn, {
        state: count > 0 ? "done" : "idle",
        label: count > 0 ? "✓ Série prête · Régénérer" : "🎲 Générer",
        stateNote: count > 0 ? `Une série de ${count} question(s) orale(s) existe déjà` : "",
      });
    };

    const syncOralEvalBtnState = () => {
      if (!evalBtn || evalBtn.disabled) return;
      const item = currentIndex >= 0 ? oralQueue[currentIndex] : null;
      const hasEval = Boolean(item?.lastEval);
      const curAns = (answerEl?.value || "").trim();
      const curHash = typeof global.EM_COMMON?.hashAiText === "function" ? global.EM_COMMON.hashAiText(curAns) : curAns;
      const evalHash = item?.lastEval?.answerHash || (
        item?.draftAnswer && typeof global.EM_COMMON?.hashAiText === "function"
          ? global.EM_COMMON.hashAiText(item.draftAnswer)
          : String(item?.draftAnswer || "").trim()
      );
      const sameAnswer = hasEval && Boolean(curAns) && curHash === evalHash;
      const when = global.EM_COMMON?.formatAiDate?.(item?.lastEval?.date) || "";
      if (sameAnswer) {
        global.EM_COMMON?.setAiActionButtonState?.(evalBtn, {
          state: "done",
          label: "✓ Évaluée · Réévaluer",
          stateNote: when ? `Déjà évaluée le ${when} (${item.lastEval.score}/20)` : `Déjà évaluée (${item.lastEval.score}/20)`,
        });
      } else if (hasEval) {
        global.EM_COMMON?.setAiActionButtonState?.(evalBtn, {
          state: "modified",
          label: "↻ Réévaluer ma réponse",
          stateNote: "Réponse modifiée depuis la dernière évaluation",
        });
      } else {
        global.EM_COMMON?.setAiActionButtonState?.(evalBtn, {
          state: "idle",
          label: "✅ Évaluer ma réponse",
          stateNote: "",
        });
      }
    };

    const renderQueueBar = () => {
      syncOralGenBtnState();
      syncOralEvalBtnState();
      if (!queueBar || !queuePillsEl) return;
      if (!oralQueue.length) {
        queueBar.hidden = true;
        queuePillsEl.innerHTML = "";
        if (queueCounterEl) queueCounterEl.textContent = "";
        if (nextAfterEvalBtn) nextAfterEvalBtn.hidden = true;
        return;
      }
      queueBar.hidden = false;
      queuePillsEl.innerHTML = "";
      oralQueue.forEach((item, idx) => {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "oral-q-pill";
        if (idx === currentIndex) pill.classList.add("is-active");
        if (item.lastScore !== null && item.lastScore !== undefined) pill.classList.add("is-evaluated");
        pill.title = item.question;
        const label = document.createElement("span");
        label.textContent = `Q${idx + 1}`;
        pill.appendChild(label);
        if (item.lastScore !== null && item.lastScore !== undefined) {
          const scoreSpan = document.createElement("span");
          scoreSpan.className = "oral-q-score";
          scoreSpan.textContent = `${item.lastScore}/20`;
          pill.appendChild(scoreSpan);
        }
        pill.addEventListener("click", () => selectQuestion(idx));
        queuePillsEl.appendChild(pill);
      });
      if (queueCounterEl) queueCounterEl.textContent = `${currentIndex + 1} / ${oralQueue.length}`;
      if (prevQBtn) prevQBtn.disabled = currentIndex <= 0;
      if (nextQBtn) nextQBtn.disabled = currentIndex >= oralQueue.length - 1;
      if (nextAfterEvalBtn) {
        const hasEval = Boolean(oralQueue[currentIndex]?.lastEval);
        nextAfterEvalBtn.hidden = !(hasEval && currentIndex < oralQueue.length - 1);
      }
    };

    const selectQuestion = (idx, { autoSpeak = false } = {}) => {
      if (isSpeaking) stopCurrentSpeech({ silent: true });
      if (idx < 0 || idx >= oralQueue.length) {
        currentIndex = -1;
        currentReference = "";
        currentHints = [];
        if (questionEl) questionEl.value = "";
        if (answerEl) answerEl.value = "";
        syncQuestionDisplay({ forceEdit: true });
        renderHints([]);
        renderEvalCard(null);
        renderQueueBar();
        return;
      }
      currentIndex = idx;
      const item = oralQueue[idx];
      currentReference = item.referenceAnswer || "";
      currentHints = Array.isArray(item.hints) ? item.hints : [];
      if (questionEl) questionEl.value = item.question || "";
      if (answerEl) answerEl.value = item.draftAnswer || "";
      syncQuestionDisplay({ forceEdit: false });
      renderHints(currentHints);
      renderEvalCard(item.lastEval || null);
      renderQueueBar();
      if (autoSpeak && (!autoplayEnabledEl || autoplayEnabledEl.checked) && (!voiceEnabledEl || voiceEnabledEl.checked)) {
        speakText(item.question);
      }
    };

    const loadQueueFromProgress = () => {
      const prog = getProgress();
      oralQueue = normalizeOralQueue(prog?.oralQuestions || []);
      if (oralQueue.length) {
        // Ouvre la première question non encore évaluée, sinon la première
        const firstPending = oralQueue.findIndex((q) => q.lastScore === null || q.lastScore === undefined);
        selectQuestion(firstPending >= 0 ? firstPending : 0, { autoSpeak: false });
      } else {
        selectQuestion(-1);
      }
    };

    const renderOralHistory = async () => {
      if (!historyEl || !global.EM_DB?.getAttemptsForCourse) return;
      const slug = getSlug();
      const courseId = getCourseId();
      if (!slug || !courseId) {
        historyEl.innerHTML = "";
        return;
      }
      try {
        const all = await global.EM_DB.getAttemptsForCourse(slug, courseId);
        const oralAttempts = (all || [])
          .filter((a) => global.EM_QUIZ?.isOralAttempt?.(a))
          .sort((a, b) => new Date(b.date) - new Date(a.date))
          .slice(0, 12);
        if (!oralAttempts.length) {
          historyEl.innerHTML = "";
          return;
        }
        const escape = EM_COMMON.escapeHtml;
        historyEl.innerHTML = `<details class="oral-history-details">
          <summary>🗂 Historique oral de ce cours (${oralAttempts.length})</summary>
          <div class="oral-history-list">${oralAttempts.map((a) => `<details class="oral-history-item">
            <summary>
              <span>${escape(String(a.question || "").slice(0, 72))}${String(a.question || "").length > 72 ? "…" : ""}</span>
              <span><strong>${escape(a.score)}/${escape(a.total || 20)}</strong> · ${escape(new Date(a.date).toLocaleDateString("fr-FR"))}</span>
            </summary>
            ${global.EM_QUIZ.oralReviewHtml(a)}
          </details>`).join("")}</div>
        </details>`;
        if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(historyEl);
      } catch (_) {
        historyEl.innerHTML = "";
      }
    };

    const gatherReferenceContext = async (queryHint = "") => {
      const chunks = [];
      if (global.EM_RAG?.search && getSlug()) {
        try {
          const q = queryHint || `${getCourse()?.title || ""} ${getSubject()?.name || ""}`.trim();
          const res = await global.EM_RAG.search({ query: q, scope: "subject", slug: getSlug(), topK: 5 });
          if (Array.isArray(res?.results) && res.results.length) {
            chunks.push(res.results.map((r, i) => `[Source ${i + 1}] ${r.sourceLabel}\n${r.text}`).join("\n\n"));
          }
        } catch (_) { /* RAG optionnel hors ligne */ }
      }
      const resumeText = String(getProgress()?.resume?.text || "").trim();
      if (resumeText) chunks.push(`Résumé du cours :\n${resumeText.slice(0, 4000)}`);
      return chunks.join("\n\n").slice(0, 7500);
    };

    const runQuestionGeneration = async ({ append = false, forcedCount = null } = {}) => {
      if (!genQBtn || genQBtn.disabled) return;
      if (!append && oralQueue.length > 0) {
        const msg = `Une série de ${oralQueue.length} question(s) orale(s) existe déjà pour ce cours.\nLa remplacer par une nouvelle génération IA consommera des tokens. Continuer ?`;
        if (!global.EM_COMMON?.confirmAiRerun?.(msg)) return;
      }
      const qty = forcedCount || Number(countSel?.value || 3);
      const difficulty = diffSel ? diffSel.value : "standard";
      genQBtn.disabled = true;
      if (addQBtn) addQBtn.disabled = true;
      setStatus(qty > 1 ? `🤖 Génération de ${qty} questions orales…` : "🤖 Génération d'une question orale…");
      try {
        const refText = await gatherReferenceContext();
        const existingQuestions = append ? oralQueue.map((q) => q.question) : [];
        const { system, user } = buildOralQuestionPrompt({
          subjectName: getSubject()?.name || "",
          courseTitle: getCourse()?.title || "",
          referenceText: refText,
          difficulty,
          count: qty,
          existingQuestions,
        });
        const res = await global.EM_AI.callAI({
          system,
          messages: [{ role: "user", content: user }],
          maxTokens: qty > 1 ? 1800 : 900,
          task: "chat",
        });
        const parsedList = parseOralQuestions(res?.text || "");
        const newItems = parsedList.map((p) => ({
          id: makeOralItemId(),
          question: p.question,
          referenceAnswer: p.referenceAnswer,
          hints: p.hints,
          difficulty,
          draftAnswer: "",
          lastScore: null,
          lastEval: null,
          createdAt: new Date().toISOString(),
        }));
        if (append) {
          oralQueue = normalizeOralQueue([...oralQueue, ...newItems]);
          const nextIdx = oralQueue.length - newItems.length;
          selectQuestion(Math.max(0, nextIdx), { autoSpeak: true });
        } else {
          oralQueue = normalizeOralQueue(newItems);
          selectQuestion(0, { autoSpeak: true });
        }
        await persistQueueNow(getProgress(), oralQueue);
        setStatus(
          newItems.length > 1
            ? `✓ ${newItems.length} questions enregistrées (${oralQueue.length} dans la série).`
            : "✓ Question enregistrée."
        );
      } catch (err) {
        setStatus(`⚠️ ${err.message}`, true);
      } finally {
        genQBtn.disabled = false;
        if (addQBtn) addQBtn.disabled = false;
        syncOralGenBtnState();
      }
    };

    // ---------------- Micro (Mode QA) ----------------
    const stopAnswerRecording = () => {
      isRecordingAnswer = false;
      if (speechRec) {
        try { speechRec.stop(); } catch (_) { /* ignore */ }
        speechRec = null;
      }
      if (mediaRecorder && mediaRecorder.state === "recording") {
        try { mediaRecorder.stop(); } catch (_) { /* ignore */ }
      }
      if (recordBtn) {
        setRecordLabel("🎙 Répondre au micro");
        recordBtn.classList.remove("danger", "is-recording");
        recordBtn.setAttribute("aria-pressed", "false");
      }
    };

    const releaseMediaStream = () => {
      if (mediaStream) {
        try { mediaStream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
        mediaStream = null;
      }
    };

    const isAudioBlobSilent = async (blob) => {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx || !blob || typeof blob.arrayBuffer !== "function") return false;
      let ctx = null;
      try {
        const buf = await blob.arrayBuffer();
        ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(buf.slice(0));
        if (!decoded || decoded.duration < 0.35) return true;
        const data = decoded.getChannelData(0);
        let sumSq = 0;
        let peak = 0;
        const step = Math.max(1, Math.floor(data.length / 20000));
        let count = 0;
        for (let i = 0; i < data.length; i += step) {
          const v = Math.abs(data[i]);
          if (v > peak) peak = v;
          sumSq += v * v;
          count++;
        }
        const rms = count ? Math.sqrt(sumSq / count) : 0;
        return peak < 0.018 || rms < 0.004;
      } catch (_) {
        return false;
      } finally {
        if (ctx) {
          try { await ctx.close(); } catch (_) { /* ignore */ }
        }
      }
    };

    const handleBrowserAsrNetworkError = async (contextLabel = "Micro") => {
      const fallbackEngine = typeof global.EM_AI?.pickAvailableAudioEngine === "function"
        ? await global.EM_AI.pickAvailableAudioEngine()
        : null;
      if (fallbackEngine && asrSel && [...asrSel.options].some((o) => o.value === fallbackEngine)) {
        markOralEngineCooldown("asr", "browser", ORAL_COOLDOWN_MS);
        writeLocalPref("em_oral_asr_fallback_last", fallbackEngine);
        asrSel.value = fallbackEngine;
        syncCapabilityUi();
        setStatus(`⚠️ ${contextLabel} navigateur inaccessible (erreur réseau) → bascule auto sur ${fallbackEngine} (pause 10 min). Clique à nouveau pour parler.`, true);
        if (typeof global.EM_COMMON?.toast === "function") {
          global.EM_COMMON.toast(`⚠️ Micro navigateur (network) → bascule sur ${fallbackEngine}`, 4200);
        }
        return;
      }
      setStatus(`⚠️ ${contextLabel} navigateur bloqué (erreur réseau). Essaie dans Chrome/Edge ou choisis Gemini Audio / Groq Whisper dans Audio & voix.`, true);
    };

    const startAnswerRecording = async () => {
      const asr = asrSel ? asrSel.value : "browser";
      const lang = langSel ? langSel.value : "fr-FR";
      if (isSpeaking) stopCurrentSpeech({ silent: true });

      if (asr === "browser") {
        const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
        if (!SR) {
          setStatus("⚠️ Reconnaissance vocale navigateur indisponible. Tape ta réponse ou choisis un moteur IA.", true);
          return;
        }
        speechRec = new SR();
        speechRec.lang = lang;
        speechRec.continuous = true;
        speechRec.interimResults = true;
        const base = answerEl ? answerEl.value.trim() : "";
        let finalized = "";
        speechRec.onresult = (ev) => {
          let interim = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const t = ev.results[i][0]?.transcript || "";
            if (ev.results[i].isFinal) finalized += (finalized ? " " : "") + t.trim();
            else interim += t;
          }
          if (answerEl) {
            answerEl.value = [base, finalized, interim.trim()].filter(Boolean).join(" ");
            if (currentIndex >= 0 && oralQueue[currentIndex]) {
              oralQueue[currentIndex].draftAnswer = answerEl.value;
              schedulePersistQueue();
            }
          }
        };
        speechRec.onerror = (ev) => {
          if (ev.error === "network") {
            handleBrowserAsrNetworkError("Micro");
            return;
          }
          if (ev.error !== "aborted") setStatus(`⚠️ Micro : ${ev.error}`, true);
        };
        speechRec.onend = () => stopAnswerRecording();
        isRecordingAnswer = true;
        if (recordBtn) {
          setRecordLabel("Stopper le micro");
          recordBtn.classList.add("danger", "is-recording");
          recordBtn.setAttribute("aria-pressed", "true");
        }
        setStatus("🎙 À l'écoute (navigateur)…");
        speechRec.start();
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setStatus("⚠️ Capture audio indisponible sur ce navigateur. Utilise la saisie écrite.", true);
        return;
      }
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        setStatus(`⚠️ Accès micro refusé : ${err.message}`, true);
        return;
      }
      audioChunks = [];
      mediaRecorder = new MediaRecorder(mediaStream);
      mediaRecorder.ondataavailable = (ev) => { if (ev.data?.size) audioChunks.push(ev.data); };
      mediaRecorder.onstop = async () => {
        releaseMediaStream();
        const blob = audioChunks.length ? new Blob(audioChunks, { type: mediaRecorder.mimeType || "audio/webm" }) : null;
        if (!blob || blob.size < 200) {
          setStatus("Enregistrement trop court.");
          return;
        }
        if (await isAudioBlobSilent(blob)) {
          setStatus("Aucune parole détectée (silence) — réessaie en parlant.");
          return;
        }
        setStatus(`⏳ Transcription (${asr})…`);
        try {
          let b64 = "";
          let mime = blob.type || "audio/webm";
          if (asr === "nvidia" && global.EM_DICTATION?.prepareAudioChunk) {
            const prep = await global.EM_DICTATION.prepareAudioChunk(blob);
            b64 = await global.EM_DICTATION.blobToBase64(prep.wavBlob || blob);
            mime = "audio/wav";
          } else {
            b64 = await global.EM_DICTATION.blobToBase64(blob);
          }
          const res = await global.EM_AI.transcribeAudioWithFallback({
            engine: asr,
            base64: b64,
            mimeType: mime,
            language: lang,
            subjectName: getSubject()?.name || "",
            courseTitle: getCourse()?.title || "",
          });
          const text = String(res?.text || "").trim();
          if (answerEl && text) {
            answerEl.value = answerEl.value.trim() ? `${answerEl.value.trim()} ${text}` : text;
            if (currentIndex >= 0 && oralQueue[currentIndex]) {
              oralQueue[currentIndex].draftAnswer = answerEl.value;
              schedulePersistQueue();
            }
          }
          setStatus(text ? "✓ Réponse transcrite." : "Aucune parole détectée.");
        } catch (err) {
          setStatus(`⚠️ Transcription impossible : ${err.message}`, true);
        }
      };
      isRecordingAnswer = true;
      if (recordBtn) {
        setRecordLabel("Stopper & transcrire");
        recordBtn.classList.add("danger", "is-recording");
        recordBtn.setAttribute("aria-pressed", "true");
      }
      setStatus(`🎙 Enregistrement (${asr})… clique pour arrêter.`);
      mediaRecorder.start();
    };

    // ---------------- Speech-to-Speech (pipeline & Gemini Live) ----------------
    const getS2SStorageKey = () => {
      const slug = getSlug() || "global";
      const courseId = getCourseId() || "default";
      return `${S2S_STORAGE_PREFIX}${slug}::${courseId}`;
    };

    const persistS2SMessages = () => {
      try {
        const key = getS2SStorageKey();
        if (!s2sMessages.length) {
          localStorage.removeItem(key);
          return;
        }
        localStorage.setItem(key, JSON.stringify(s2sMessages.slice(-MAX_S2S_SAVED_MSGS)));
      } catch (_) { /* ignore quota / private mode */ }
    };

    const renderS2SAssistantBody = (span, text) => {
      if (!span) return;
      const clean = String(text || "");
      if (typeof global.EM_COMMON?.renderAiText === "function") {
        span.classList.add("markdown-body");
        global.EM_COMMON.renderAiText(span, clean);
      } else {
        span.textContent = clean;
        if (typeof global.EM_COMMON?.renderMath === "function") global.EM_COMMON.renderMath(span);
      }
    };

    const createS2SLogNode = (role, initialText = "", streaming = false) => {
      if (!s2sLogEl) return null;
      const row = document.createElement("div");
      row.className = `oral-s2s-msg is-${role}${streaming ? " is-streaming" : ""}`;
      row.dataset.rawText = String(initialText || "");
      const body = document.createElement("div");
      body.className = "oral-s2s-msg-body";
      const badge = document.createElement("strong");
      badge.textContent = role === "user" ? "Toi : " : "Examinateur : ";
      const span = document.createElement("span");
      if (role === "assistant") {
        renderS2SAssistantBody(span, initialText);
      } else {
        span.textContent = initialText;
      }
      body.appendChild(badge);
      body.appendChild(span);
      row.appendChild(body);
      if (role === "assistant" && !streaming) {
        const replayBtn = document.createElement("button");
        replayBtn.type = "button";
        replayBtn.className = "btn sm oral-s2s-replay-btn";
        replayBtn.title = "Réécouter ce message";
        replayBtn.textContent = "🔊";
        replayBtn.addEventListener("click", () => {
          const txt = String(row.dataset.rawText || span.textContent || "").trim();
          if (txt) speakText(txt, { force: true, statusPrefix: "🔊 Lecture du message…" });
        });
        row.appendChild(replayBtn);
      }
      s2sLogEl.appendChild(row);
      s2sLogEl.scrollTop = s2sLogEl.scrollHeight;
      syncS2SControls();
      return { row, span };
    };

    const appendS2SLog = (role, text, { persist = true } = {}) => {
      const clean = String(text || "").trim();
      const node = createS2SLogNode(role, clean, false);
      if (persist && clean) {
        s2sMessages.push({ role, text: clean, ts: Date.now() });
        if (s2sMessages.length > MAX_S2S_SAVED_MSGS) s2sMessages = s2sMessages.slice(-MAX_S2S_SAVED_MSGS);
        persistS2SMessages();
      }
      return node;
    };

    const loadS2SLogFromStorage = () => {
      s2sHistory = [];
      s2sMessages = [];
      liveS2SUserNode = null;
      liveS2SAssistantNode = null;
      liveS2SUserBuf = "";
      liveS2SAssistantBuf = "";
      if (s2sLogEl) s2sLogEl.innerHTML = "";
      let parsed = [];
      try {
        const raw = localStorage.getItem(getS2SStorageKey());
        if (raw) {
          const data = JSON.parse(raw);
          if (Array.isArray(data)) parsed = data;
        }
      } catch (_) {
        parsed = [];
      }
      for (const item of parsed.slice(-MAX_S2S_SAVED_MSGS)) {
        if (!item || typeof item !== "object") continue;
        if (item.type === "grounding" && Array.isArray(item.webSources) && item.webSources.length) {
          const webEl = global.EM_GEMINI?.renderWebSourcesElement?.(item.webSources, item.searchQueries || []);
          if (webEl && s2sLogEl) s2sLogEl.appendChild(webEl);
          s2sMessages.push({
            type: "grounding",
            webSources: item.webSources,
            searchQueries: Array.isArray(item.searchQueries) ? item.searchQueries : [],
          });
          continue;
        }
        const role = item.role === "user" ? "user" : item.role === "assistant" ? "assistant" : "";
        const text = String(item.text || "").trim();
        if (!role || !text) continue;
        s2sMessages.push({ role, text, ts: item.ts || Date.now() });
        s2sHistory.push({ role, content: text });
        createS2SLogNode(role, text, false);
      }
      syncS2SControls();
      if (s2sMessages.length && !s2sActive) {
        setS2SLiveState("idle", "Dialogue restauré — clique sur « Démarrer le dialogue » ou écris pour continuer.");
      }
    };

    const updateS2SLogNode = (node, role, text) => {
      if (!node) return;
      node.row.dataset.rawText = String(text || "");
      if (role === "assistant") renderS2SAssistantBody(node.span, text);
      else node.span.textContent = String(text || "");
      if (s2sLogEl) s2sLogEl.scrollTop = s2sLogEl.scrollHeight;
    };

    const clearS2SLog = ({ silent = false } = {}) => {
      stopCurrentSpeech({ silent: true });
      s2sHistory = [];
      s2sMessages = [];
      liveS2SUserNode = null;
      liveS2SAssistantNode = null;
      liveS2SUserBuf = "";
      liveS2SAssistantBuf = "";
      if (s2sLogEl) s2sLogEl.innerHTML = "";
      try { localStorage.removeItem(getS2SStorageKey()); } catch (_) { /* ignore */ }
      syncS2SControls();
      if (!silent) {
        setStatus("Dialogue effacé.");
        if (!s2sActive) {
          setS2SLiveState("idle", "Dialogue effacé — clique sur le bouton rond ou « Démarrer le dialogue ».");
        }
      }
    };

    const togglePauseS2S = async () => {
      if (!s2sActive) return;
      if (!s2sPaused) {
        s2sPaused = true;
        if (s2sModeActive === "gemini-live") {
          liveS2SMuted = true;
          if (liveS2SPlaybackCtx && typeof liveS2SPlaybackCtx.suspend === "function") {
            try { await liveS2SPlaybackCtx.suspend(); } catch (_) { /* ignore */ }
          }
        } else {
          stopS2SPipelineRecording({ discard: true });
          stopCurrentSpeech({ silent: true });
        }
        syncS2SControls();
        setS2SLiveState("paused", "Dialogue en pause — clique sur « ▶ Reprendre » ou sur le bouton rond.");
        setStatus("⏸ Dialogue en pause.");
      } else {
        s2sPaused = false;
        if (s2sModeActive === "gemini-live") {
          liveS2SMuted = false;
          if (liveS2SPlaybackCtx && typeof liveS2SPlaybackCtx.resume === "function") {
            try { await liveS2SPlaybackCtx.resume(); } catch (_) { /* ignore */ }
          }
          setS2SLiveState(
            liveS2SStream ? "listening" : "idle",
            liveS2SStream ? "Dialogue repris — je t'écoute." : "Dialogue repris — écris ta réponse ci-dessous."
          );
        } else {
          setS2SLiveState("idle", "Dialogue repris — clique sur « 🎙 Parler » ou écris ci-dessous.");
        }
        syncS2SControls();
        setStatus("▶ Dialogue repris.");
      }
    };

    const stopS2SPipelineRecording = ({ discard = false } = {}) => {
      const wasRecording = s2sRecording;
      s2sRecording = false;
      if (s2sSpeechRec) {
        const rec = s2sSpeechRec;
        s2sSpeechRec = null;
        if (discard) {
          rec.onresult = null;
          rec.onend = null;
          rec.onerror = null;
        }
        try { rec.stop(); } catch (_) { /* ignore */ }
      }
      if (s2sMediaRecorder && s2sMediaRecorder.state === "recording") {
        if (discard) {
          s2sMediaRecorder.onstop = () => {
            if (s2sMediaStream) {
              try { s2sMediaStream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
              s2sMediaStream = null;
            }
          };
        }
        try { s2sMediaRecorder.stop(); } catch (_) { /* ignore */ }
      } else if (discard && s2sMediaStream) {
        try { s2sMediaStream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
        s2sMediaStream = null;
      }
      syncS2SControls();
      return wasRecording;
    };

    const stopLiveAudioPlayback = () => {
      if (liveS2SPlaybackCtx) {
        try { liveS2SPlaybackCtx.close(); } catch (_) { /* ignore */ }
        liveS2SPlaybackCtx = null;
      }
      liveS2SNextTime = 0;
    };

    const stopS2S = ({ silent = false } = {}) => {
      s2sTurnSeq++;
      s2sActive = false;
      s2sPaused = false;
      liveS2SMuted = false;
      stopS2SPipelineRecording({ discard: true });
      if (liveS2SSession) {
        const sess = liveS2SSession;
        liveS2SSession = null;
        try { sess.close(); } catch (_) { /* ignore */ }
      }
      if (liveS2SProcessor) {
        try { liveS2SProcessor.onaudioprocess = null; liveS2SProcessor.disconnect(); } catch (_) { /* ignore */ }
        liveS2SProcessor = null;
      }
      if (liveS2SAudioCtx) {
        try { liveS2SAudioCtx.close(); } catch (_) { /* ignore */ }
        liveS2SAudioCtx = null;
      }
      if (liveS2SStream) {
        try { liveS2SStream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
        liveS2SStream = null;
      }
      stopLiveAudioPlayback();
      liveS2SUserNode = null;
      liveS2SAssistantNode = null;
      liveS2SUserBuf = "";
      liveS2SAssistantBuf = "";
      stopCurrentSpeech({ silent: true });
      syncS2SControls();
      setS2SLiveState("idle", "Dialogue arrêté — clique sur « Démarrer le dialogue » pour commencer.");
      if (!silent) setStatus("Session Speech-to-Speech arrêtée.");
    };

    const playPcm24Chunk = (base64, sampleRate = 24000) => {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      if (!liveS2SPlaybackCtx) {
        liveS2SPlaybackCtx = new AudioCtx({ sampleRate });
        liveS2SNextTime = liveS2SPlaybackCtx.currentTime;
      }
      const bytes = base64ToUint8(base64);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const sampleCount = Math.floor(bytes.byteLength / 2);
      const buffer = liveS2SPlaybackCtx.createBuffer(1, sampleCount, sampleRate);
      const ch = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) ch[i] = view.getInt16(i * 2, true) / 0x8000;
      const src = liveS2SPlaybackCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(liveS2SPlaybackCtx.destination);
      const startAt = Math.max(liveS2SPlaybackCtx.currentTime, liveS2SNextTime);
      src.start(startAt);
      liveS2SNextTime = startAt + buffer.duration;
    };

    const normalizeStreamedTranscript = (raw) => String(raw || "")
      .replace(/<noise>/gi, "")
      .replace(/\s+/g, " ")
      .replace(/\s+([,.;:!?])/g, "$1")
      .replace(/(['’])\s+/g, "$1")
      .trim();

    const hasReadableSpeech = (txt) => /[\p{L}\p{N}]/u.test(String(txt || ""));

    const startGeminiLiveS2S = async () => {
      s2sActive = true;
      s2sPaused = false;
      s2sModeActive = "gemini-live";
      liveS2SMuted = false;
      liveS2SUserBuf = "";
      liveS2SUserInterimBuf = "";
      liveS2SAssistantBuf = "";
      liveS2SUserNode = null;
      liveS2SAssistantNode = null;
      const mySessionSeq = ++s2sTurnSeq;
      syncS2SControls();
      setS2SLiveState("thinking", "Connexion à Gemini Live…");
      setStatus("Connexion Gemini Live Speech-to-Speech…");

      const liveLang = langSel?.value || "fr-FR";
      const liveLangLabel = liveLang.startsWith("en") ? "anglais" : liveLang.startsWith("ar") ? "arabe" : "français";
      const sys =
        `Tu es un examinateur oral pour la matière "${getSubject()?.name || ""}", cours "${getCourse()?.title || ""}". ` +
        `L'étudiant parle EXCLUSIVEMENT en ${liveLangLabel}. Ne bascule jamais vers une autre langue et n'interprète jamais de bruit court ou de silence comme des mots étrangers. ` +
        `Pose une question courte, écoute la réponse de l'étudiant, corrige brièvement et pose une question de suivi en ${liveLangLabel}.`;
      try {
        const session = await global.EM_VOICE.openGeminiS2SSession({
          systemInstruction: sys,
          language: liveLang,
          onSetupComplete: async () => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            setStatus("⚡ Dialogue Gemini Live actif.");
            setS2SLiveState(
              liveS2SStream && !liveS2SMuted ? "listening" : "idle",
              liveS2SStream && !liveS2SMuted
                ? "Micro Gemini Live actif — parle naturellement ou utilise le champ texte."
                : "Gemini Live connecté (micro inactif — autorise le micro ou écris ci-dessous)."
            );
            session?.sendText("Bonjour ! Commence l'interrogation orale en me posant une première question courte sur ce cours.");
          },
          onUserInterimTranscript: (t) => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            const rawChunk = String(t || "").replace(/<noise>/gi, "");
            if (!rawChunk) return;
            liveS2SUserInterimBuf = rawChunk;
            if (!hasReadableSpeech(liveS2SUserBuf)) {
              const display = normalizeStreamedTranscript(rawChunk);
              if (!display || !hasReadableSpeech(display)) return;
              if (!liveS2SUserNode) liveS2SUserNode = createS2SLogNode("user", display, true);
              else updateS2SLogNode(liveS2SUserNode, "user", display);
            }
          },
          onUserTranscript: (t) => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            const rawChunk = String(t || "").replace(/<noise>/gi, "");
            if (!rawChunk) return;
            // Gemini Live envoie des sous-mots dont les espaces de début indiquent un nouveau mot :
            // ne JAMAIS insérer un espace forcé entre chaque fragment ni faire .trim() sur un chunk.
            liveS2SUserBuf += rawChunk;
            const display = normalizeStreamedTranscript(liveS2SUserBuf);
            if (!display || !hasReadableSpeech(display)) return;
            if (!liveS2SUserNode) liveS2SUserNode = createS2SLogNode("user", display, true);
            else updateS2SLogNode(liveS2SUserNode, "user", display);
          },
          onAssistantText: (t) => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            liveS2SAssistantBuf += t;
            if (!liveS2SAssistantNode) liveS2SAssistantNode = createS2SLogNode("assistant", liveS2SAssistantBuf, true);
            else updateS2SLogNode(liveS2SAssistantNode, "assistant", liveS2SAssistantBuf);
          },
          onAssistantAudio: (ev) => {
            if (!s2sActive || s2sPaused || mySessionSeq !== s2sTurnSeq) return;
            setS2SLiveState("speaking", "L'examinateur parle (texte affiché en direct)…");
            if (!voiceEnabledEl || voiceEnabledEl.checked) playPcm24Chunk(ev.base64, ev.sampleRate || 24000);
          },
          onGroundingSources: (ev) => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq || !s2sLogEl) return;
            const webSources = Array.isArray(ev?.webSources) ? ev.webSources : [];
            const searchQueries = Array.isArray(ev?.searchQueries) ? ev.searchQueries : [];
            const webEl = global.EM_GEMINI?.renderWebSourcesElement?.(webSources, searchQueries);
            if (webEl) {
              s2sLogEl.appendChild(webEl);
              s2sLogEl.scrollTop = s2sLogEl.scrollHeight;
              s2sMessages.push({ type: "grounding", webSources, searchQueries });
              persistS2SMessages();
            }
          },
          onInterrupted: () => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            stopLiveAudioPlayback();
            setS2SLiveState("listening", "Interrompu — je t'écoute.");
          },
          onTurnComplete: () => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            const rawUserFinal = normalizeStreamedTranscript(liveS2SUserBuf);
            const rawUserInterim = normalizeStreamedTranscript(liveS2SUserInterimBuf);
            const userFinal = hasReadableSpeech(rawUserFinal)
              ? rawUserFinal
              : (hasReadableSpeech(rawUserInterim) ? rawUserInterim : "");
            const assistantFinal = liveS2SAssistantBuf.trim();
            if (userFinal) {
              if (liveS2SUserNode) updateS2SLogNode(liveS2SUserNode, "user", userFinal);
              s2sMessages.push({ role: "user", text: userFinal, ts: Date.now() });
              s2sHistory.push({ role: "user", content: userFinal });
            } else if (liveS2SUserNode) {
              // Retire une bulle vide ou limitée à de la ponctuation (ex. ".")
              liveS2SUserNode.row.remove();
            }
            if (assistantFinal) {
              s2sMessages.push({ role: "assistant", text: assistantFinal, ts: Date.now() });
              s2sHistory.push({ role: "assistant", content: assistantFinal });
            }
            if (userFinal || assistantFinal) {
              if (s2sMessages.length > MAX_S2S_SAVED_MSGS) s2sMessages = s2sMessages.slice(-MAX_S2S_SAVED_MSGS);
              persistS2SMessages();
            }
            if (liveS2SUserNode) liveS2SUserNode.row.classList.remove("is-streaming");
            if (liveS2SAssistantNode) liveS2SAssistantNode.row.classList.remove("is-streaming");
            liveS2SUserNode = null;
            liveS2SAssistantNode = null;
            liveS2SUserBuf = "";
            liveS2SUserInterimBuf = "";
            liveS2SAssistantBuf = "";
            syncS2SControls();
            setS2SLiveState(
              liveS2SStream && !liveS2SMuted ? "listening" : "idle",
              liveS2SStream && !liveS2SMuted
                ? "À toi — parle au micro (ou écris ci-dessous)."
                : "À toi — réponds par écrit ci-dessous."
            );
          },
          onError: (err) => {
            if (mySessionSeq !== s2sTurnSeq) return;
            setStatus(`⚠️ Gemini Live S2S : ${err?.message || err}`, true);
          },
          onClose: () => {
            if (mySessionSeq !== s2sTurnSeq) return;
            stopS2S();
          },
        });

        if (!s2sActive || mySessionSeq !== s2sTurnSeq) {
          session?.close?.();
          return;
        }
        liveS2SSession = session;

        if (!micEnabledEl || micEnabledEl.checked) {
          const AudioCtx = global.AudioContext || global.webkitAudioContext;
          if (AudioCtx && navigator.mediaDevices?.getUserMedia && global.EM_DICTATION?.float32ToPcm16Base64) {
            try {
              const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                  channelCount: 1,
                  sampleRate: 16000,
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: true,
                },
              });
              if (!s2sActive || mySessionSeq !== s2sTurnSeq) {
                stream.getTracks().forEach((t) => t.stop());
                return;
              }
              liveS2SStream = stream;
              liveS2SAudioCtx = new AudioCtx({ sampleRate: 16000 });
              const src = liveS2SAudioCtx.createMediaStreamSource(liveS2SStream);
              liveS2SProcessor = liveS2SAudioCtx.createScriptProcessor(4096, 1, 1);
              liveS2SProcessor.onaudioprocess = (ev) => {
                if (!s2sActive || liveS2SMuted || !liveS2SSession?.isReady()) return;
                const pcm = global.EM_DICTATION.float32ToPcm16Base64(ev.inputBuffer.getChannelData(0), liveS2SAudioCtx.sampleRate);
                if (pcm?.base64) liveS2SSession.sendPcmBase64(pcm.base64, 16000);
              };
              src.connect(liveS2SProcessor);
              liveS2SProcessor.connect(liveS2SAudioCtx.destination);
              syncS2SControls();
            } catch (micErr) {
              setStatus(`⚠️ Micro indisponible (${micErr.message}) — repli écrit actif.`, true);
              syncS2SControls();
            }
          }
        }
      } catch (err) {
        if (mySessionSeq === s2sTurnSeq) {
          setStatus(`⚠️ ${err.message}`, true);
          stopS2S({ silent: true });
        }
      }
    };

    const runPipelineS2STextTurn = async (userText, { showUserBubble = true } = {}) => {
      const clean = String(userText || "").trim();
      if (!clean) return;
      const mySeq = ++s2sTurnSeq;
      if (showUserBubble) appendS2SLog("user", clean);
      s2sHistory.push({ role: "user", content: clean });
      const sys =
        `Tu es un examinateur oral concis en français pour "${getSubject()?.name || ""}" — "${getCourse()?.title || ""}". ` +
        "Réponds en 2 à 4 phrases maximum, évalue la réponse de l'étudiant et pose une question courte de suivi. " +
        "Pour les formules mathématiques, écris en LaTeX ($...$ ou $$...$$).";
      const ttsProvider = voiceEnabledEl?.checked === false ? "none" : (ttsSel ? ttsSel.value : "browser");
      const ttsVoice = ttsProvider === "browser" ? (browserVoiceSel?.value || "") : null;
      setS2SLiveState("thinking", "L'examinateur prépare sa question…");
      setStatus("🧠 Réflexion de l'examinateur…");
      let ttsFailed = false;
      try {
        const turn = await global.EM_VOICE.runPipelineS2STurn({
          transcript: clean,
          ttsProvider,
          ttsVoice,
          ttsRate: getRate(),
          lang: langSel ? langSel.value : "fr-FR",
          systemPrompt: sys,
          messages: s2sHistory.slice(-8),
          onReplyText: (replyText) => {
            if (!s2sActive || mySeq !== s2sTurnSeq) return;
            // Le texte apparaît IMMÉDIATEMENT avant même que la synthèse ne commence
            s2sHistory.push({ role: "assistant", content: replyText });
            appendS2SLog("assistant", replyText);
          },
          onStage: (stage) => {
            if (!s2sActive || mySeq !== s2sTurnSeq) return;
            if (stage === "llm") {
              setS2SLiveState("thinking", "Réflexion de l'examinateur…");
              setStatus("🧠 Réflexion de l'examinateur…");
            }
            if (stage === "tts") {
              setS2SLiveState("speaking", "Lecture de la réponse…");
              setStatus("🔊 Lecture de la réponse…");
            }
          },
          onTtsFallback: ({ from }) => {
            if (!s2sActive || mySeq !== s2sTurnSeq) return;
            syncTtsFallbackUi(from);
          },
          onTtsError: (err) => {
            if (!s2sActive || mySeq !== s2sTurnSeq) return;
            if (global.EM_VOICE?.isCancelledSpeechError?.(err)) return;
            ttsFailed = true;
            setStatus("⚠️ Audio bloqué ou indisponible — clique sur 🔊 sur le message pour l'écouter.");
          },
        });
        if (!s2sActive || mySeq !== s2sTurnSeq) return;
        if (turn.ttsFallbackFrom) syncTtsFallbackUi(turn.ttsFallbackFrom);
        setS2SLiveState("idle", "À toi — clique sur « 🎙 Parler » ou écris ci-dessous.");
        if (!ttsFailed && !turn.ttsFallbackFrom) {
          setStatus(`✓ À toi (${turn.provider || "IA"} · TTS ${turn.ttsEngine}).`);
        }
      } catch (err) {
        if (!s2sActive || mySeq !== s2sTurnSeq) return;
        setS2SLiveState("idle", "Erreur — réessaie en parlant ou en écrivant.");
        setStatus(`⚠️ Speech-to-Speech : ${err.message}`, true);
      }
    };

    const startS2SPipelineMic = async () => {
      if (!s2sActive) return;
      stopCurrentSpeech({ silent: true });
      const asr = asrSel ? asrSel.value : "browser";
      const lang = langSel ? langSel.value : "fr-FR";

      if (asr === "browser") {
        const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
        if (!SR) {
          setStatus("⚠️ Micro navigateur indisponible. Choisis un autre moteur ASR ou écris ci-dessous.", true);
          return;
        }
        let finalized = "";
        let lastInterim = "";
        const rec = new SR();
        s2sSpeechRec = rec;
        rec.lang = lang;
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          let interim = "";
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const t = ev.results[i][0]?.transcript || "";
            if (ev.results[i].isFinal) finalized += (finalized ? " " : "") + t.trim();
            else interim += t;
          }
          lastInterim = interim.trim();
          const preview = [finalized, lastInterim].filter(Boolean).join(" ");
          setS2SLiveState("listening", preview ? `🎙 « ${preview} »` : "🎙 À l'écoute… clique sur Stop pour envoyer.");
        };
        rec.onerror = (ev) => {
          if (ev.error === "network") {
            handleBrowserAsrNetworkError("Micro S2S");
            return;
          }
          if (ev.error !== "aborted") setStatus(`⚠️ Micro S2S : ${ev.error}`, true);
        };
        rec.onend = () => {
          s2sRecording = false;
          s2sSpeechRec = null;
          syncS2SControls();
          const finalText = [finalized, lastInterim].filter(Boolean).join(" ").trim();
          if (s2sActive && finalText) {
            runPipelineS2STextTurn(finalText, { showUserBubble: true });
          } else if (s2sActive) {
            setS2SLiveState("idle", "Aucune parole captée — réessaie ou écris ci-dessous.");
          }
        };
        s2sRecording = true;
        syncS2SControls();
        setS2SLiveState("listening", "🎙 À l'écoute… parle puis clique sur « ⏹ Stop & envoyer ».");
        setStatus("🎙 Enregistrement de ta réponse…");
        rec.start();
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setStatus("⚠️ Capture audio indisponible sur ce navigateur. Utilise le champ texte.", true);
        return;
      }
      try {
        s2sMediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        setStatus(`⚠️ Accès micro refusé : ${err.message}`, true);
        return;
      }
      s2sAudioChunks = [];
      s2sMediaRecorder = new MediaRecorder(s2sMediaStream);
      s2sMediaRecorder.ondataavailable = (ev) => { if (ev.data?.size) s2sAudioChunks.push(ev.data); };
      s2sMediaRecorder.onstop = async () => {
        const stream = s2sMediaStream;
        s2sMediaStream = null;
        if (stream) {
          try { stream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
        }
        const blob = s2sAudioChunks.length ? new Blob(s2sAudioChunks, { type: s2sMediaRecorder.mimeType || "audio/webm" }) : null;
        s2sRecording = false;
        syncS2SControls();
        if (!s2sActive || !blob || blob.size < 200) {
          setS2SLiveState("idle", "Enregistrement trop court — réessaie.");
          return;
        }
        if (await isAudioBlobSilent(blob)) {
          setS2SLiveState("idle", "Aucune parole détectée (silence) — réessaie en parlant.");
          setStatus("Aucune parole détectée (silence).");
          return;
        }
        setS2SLiveState("thinking", `Transcription (${asr})…`);
        setStatus(`⏳ Transcription (${asr})…`);
        try {
          let b64 = "";
          let mime = blob.type || "audio/webm";
          if (asr === "nvidia" && global.EM_DICTATION?.prepareAudioChunk) {
            const prep = await global.EM_DICTATION.prepareAudioChunk(blob);
            b64 = await global.EM_DICTATION.blobToBase64(prep.wavBlob || blob);
            mime = "audio/wav";
          } else {
            b64 = await global.EM_DICTATION.blobToBase64(blob);
          }
          const res = await global.EM_AI.transcribeAudioWithFallback({
            engine: asr,
            base64: b64,
            mimeType: mime,
            language: lang,
            subjectName: getSubject()?.name || "",
            courseTitle: getCourse()?.title || "",
          });
          const text = String(res?.text || "").trim();
          if (!text) {
            setS2SLiveState("idle", "Aucune parole détectée — réessaie.");
            setStatus("Aucune parole détectée.");
            return;
          }
          await runPipelineS2STextTurn(text, { showUserBubble: true });
        } catch (err) {
          setS2SLiveState("idle", "Erreur de transcription — réessaie ou écris ci-dessous.");
          setStatus(`⚠️ Transcription impossible : ${err.message}`, true);
        }
      };
      s2sRecording = true;
      syncS2SControls();
      setS2SLiveState("listening", `🎙 Enregistrement (${asr})… clique sur « ⏹ Stop & envoyer ».`);
      setStatus(`🎙 Enregistrement (${asr})…`);
      s2sMediaRecorder.start();
    };

    // ---------------- Événements ----------------
    modeSel?.addEventListener("change", () => {
      writeLocalPref(ORAL_PREFS_KEYS.mode, modeSel.value);
      if (modeSel.value !== "s2s" && s2sActive) stopS2S({ silent: true });
      syncCapabilityUi();
    });
    modeTabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.oralMode || "qa";
        if (modeSel && modeSel.value !== nextMode) {
          modeSel.value = nextMode;
          modeSel.dispatchEvent(new Event("change"));
        }
      });
    });
    langSel?.addEventListener("change", () => {
      writeLocalPref("em_dictation_lang", langSel.value);
      populateBrowserVoices();
      updateSettingsSummary();
    });
    ttsSel?.addEventListener("change", () => {
      clearOralEngineCooldown("tts", ttsSel.value);
      writeLocalPref(ORAL_PREFS_KEYS.ttsProvider, ttsSel.value);
      if (isSpeaking) stopCurrentSpeech({ silent: true });
      if (ttsSel.value === "browser") populateBrowserVoices();
      syncCapabilityUi();
    });
    browserVoiceSel?.addEventListener("change", async () => {
      savedVoiceName = browserVoiceSel.value || "";
      writeLocalPref(ORAL_PREFS_KEYS.ttsVoice, savedVoiceName);
      try {
        if (global.EM_DB?.setSetting) await global.EM_DB.setSetting("tts_voice", savedVoiceName);
      } catch (_) { /* ignore */ }
    });
    testVoiceBtn?.addEventListener("click", () => {
      speakText("Bonjour, je suis ton examinateur oral EducMaths.", { force: true, statusPrefix: "🔊 Test de la voix…" });
    });
    rateSel?.addEventListener("change", () => {
      writeLocalPref(RATE_STORAGE_KEY, rateSel.value);
      updateSettingsSummary();
    });
    autoplayEnabledEl?.addEventListener("change", () => {
      writeLocalPref(AUTOPLAY_STORAGE_KEY, autoplayEnabledEl.checked ? "1" : "0");
    });
    asrSel?.addEventListener("change", () => {
      clearOralEngineCooldown("asr", asrSel.value);
      writeLocalPref(ORAL_PREFS_KEYS.asrEngine, asrSel.value);
      syncCapabilityUi();
    });
    s2sSel?.addEventListener("change", () => {
      writeLocalPref(ORAL_PREFS_KEYS.s2sEngine, s2sSel.value);
      syncCapabilityUi();
    });
    diffSel?.addEventListener("change", () => {
      writeLocalPref(ORAL_PREFS_KEYS.difficulty, diffSel.value);
    });
    countSel?.addEventListener("change", () => {
      writeLocalPref(ORAL_PREFS_KEYS.count, countSel.value);
    });
    voiceEnabledEl?.addEventListener("change", () => {
      writeLocalPref(ORAL_PREFS_KEYS.voiceEnabled, voiceEnabledEl.checked ? "1" : "0");
      if (!voiceEnabledEl.checked) stopCurrentSpeech({ silent: true });
      syncCapabilityUi();
    });
    micEnabledEl?.addEventListener("change", () => {
      writeLocalPref(ORAL_PREFS_KEYS.micEnabled, micEnabledEl.checked ? "1" : "0");
      if (!micEnabledEl.checked) {
        stopAnswerRecording();
        stopS2SPipelineRecording({ discard: true });
        if (s2sModeActive === "gemini-live") liveS2SMuted = true;
      }
      syncCapabilityUi();
    });

    genQBtn?.addEventListener("click", () => runQuestionGeneration({ append: false }));
    addQBtn?.addEventListener("click", () => runQuestionGeneration({ append: true, forcedCount: 1 }));
    prevQBtn?.addEventListener("click", () => { if (currentIndex > 0) selectQuestion(currentIndex - 1); });
    nextQBtn?.addEventListener("click", () => { if (currentIndex < oralQueue.length - 1) selectQuestion(currentIndex + 1); });
    nextAfterEvalBtn?.addEventListener("click", () => {
      if (currentIndex < oralQueue.length - 1) selectQuestion(currentIndex + 1, { autoSpeak: true });
    });
    deleteQBtn?.addEventListener("click", async () => {
      if (currentIndex < 0 || currentIndex >= oralQueue.length) return;
      oralQueue.splice(currentIndex, 1);
      const nextIdx = oralQueue.length ? Math.min(currentIndex, oralQueue.length - 1) : -1;
      selectQuestion(nextIdx);
      await persistQueueNow(getProgress(), oralQueue);
      setStatus(oralQueue.length ? "Question supprimée." : "Série vide.");
    });
    clearQueueBtn?.addEventListener("click", async () => {
      if (!oralQueue.length) return;
      if (!confirm("Vider toute la série de questions orales en cours pour ce cours ?")) return;
      oralQueue = [];
      selectQuestion(-1);
      await persistQueueNow(getProgress(), oralQueue);
      setStatus("Série vidée.");
    });

    questionEl?.addEventListener("input", () => {
      if (currentIndex >= 0 && oralQueue[currentIndex]) {
        oralQueue[currentIndex].question = questionEl.value;
        schedulePersistQueue();
      }
    });
    questionEl?.addEventListener("blur", () => {
      if (questionEl.value.trim()) syncQuestionDisplay({ forceEdit: false });
    });
    editQBtn?.addEventListener("mousedown", (e) => {
      // Empêche le `blur` du textarea d'inverser `editingQuestion` juste avant le `click`
      e.preventDefault();
    });
    editQBtn?.addEventListener("click", () => {
      if (!editingQuestion && questionEl?.value.trim()) {
        syncQuestionDisplay({ forceEdit: true });
        questionEl.focus();
      } else {
        syncQuestionDisplay({ forceEdit: false });
      }
    });
    questionRenderEl?.addEventListener("dblclick", () => {
      syncQuestionDisplay({ forceEdit: true });
      questionEl?.focus();
    });
    answerEl?.addEventListener("input", () => {
      if (currentIndex >= 0 && oralQueue[currentIndex]) {
        oralQueue[currentIndex].draftAnswer = answerEl.value;
        schedulePersistQueue();
      }
      syncOralEvalBtnState();
    });

    speakToggleBtn?.addEventListener("click", () => {
      if (isSpeaking) {
        stopCurrentSpeech();
        return;
      }
      const q = questionEl ? questionEl.value.trim() : "";
      if (!q) { setStatus("Saisis ou génère d'abord une question."); return; }
      speakText(q, { force: true });
    });

    recordBtn?.addEventListener("click", () => {
      if (isRecordingAnswer) stopAnswerRecording();
      else startAnswerRecording();
    });

    evalBtn?.addEventListener("click", async () => {
      if (evalBtn.disabled) return;
      const question = questionEl ? questionEl.value.trim() : "";
      const transcript = answerEl ? answerEl.value.trim() : "";
      if (!question) { setStatus("Pose ou génère d'abord une question.", true); return; }
      if (!transcript) { setStatus("Réponds au micro ou tape ta réponse avant d'évaluer.", true); return; }
      const activeItem = currentIndex >= 0 ? oralQueue[currentIndex] : null;
      if (activeItem?.lastEval) {
        const scoreTxt = activeItem.lastEval.score !== undefined ? ` (${activeItem.lastEval.score}/20)` : "";
        const sameAnswer = transcript === String(activeItem.draftAnswer || "").trim() && evalBtn.dataset.aiState === "done";
        const msg = sameAnswer
          ? `Cette réponse a déjà été évaluée par l’IA${scoreTxt} et n’a pas été modifiée.\nRelancer une évaluation (consomme des tokens) ?`
          : `Cette question a déjà été évaluée par l’IA${scoreTxt}.\nLancer une nouvelle évaluation sur ta réponse modifiée (consomme des tokens) ?`;
        if (!global.EM_COMMON?.confirmAiRerun?.(msg)) return;
      }
      evalBtn.disabled = true;
      setStatus("🧠 Évaluation IA en cours…");
      try {
        const ragContext = await gatherReferenceContext(question);
        const { system, user } = buildOralEvaluationPrompt({
          subjectName: getSubject()?.name || "",
          courseTitle: getCourse()?.title || "",
          question,
          transcript,
          referenceAnswer: currentReference,
          ragContext,
        });
        const res = await global.EM_AI.callAI({ system, messages: [{ role: "user", content: user }], maxTokens: 1200, task: "chat" });
        const evalRes = parseOralEvaluation(res?.text || "");
        const attempt = global.EM_QUIZ.createOralAttempt({
          slug: getSlug(),
          courseId: getCourseId(),
          question,
          transcript,
          reference: currentReference,
          feedback: evalRes.feedback,
          missingPoints: evalRes.missingPoints,
          modelAnswer: evalRes.modelAnswer,
          score: evalRes.score,
          total: 20,
          mode: "qa",
          language: langSel ? langSel.value : "fr-FR",
          ttsEngine: ttsSel ? ttsSel.value : "browser",
          asrEngine: asrSel ? asrSel.value : "browser",
        });
        await global.EM_DB.DB.add("attempts", attempt);

        if (currentIndex >= 0 && oralQueue[currentIndex]) {
          oralQueue[currentIndex].question = question;
          oralQueue[currentIndex].draftAnswer = transcript;
          oralQueue[currentIndex].lastScore = evalRes.score;
          oralQueue[currentIndex].lastEval = {
            score: evalRes.score,
            feedback: evalRes.feedback,
            missingPoints: evalRes.missingPoints,
            modelAnswer: evalRes.modelAnswer,
            date: attempt.date,
            answerHash: typeof global.EM_COMMON?.hashAiText === "function" ? global.EM_COMMON.hashAiText(transcript) : transcript,
          };
          renderQueueBar();
          await persistQueueNow(getProgress(), oralQueue);
        }

        renderEvalCard(evalRes);
        await renderOralHistory();
        setStatus("✓ Évaluation enregistrée dans l'historique oral.");
        onAttemptSaved?.();
        if ((!autoplayEnabledEl || autoplayEnabledEl.checked) && (!voiceEnabledEl || voiceEnabledEl.checked)) {
          speakText(`Note indicative : ${evalRes.score} sur 20. ${evalRes.feedback}`);
        }
      } catch (err) {
        setStatus(`⚠️ Évaluation échouée : ${err.message}`, true);
      } finally {
        evalBtn.disabled = false;
        syncOralEvalBtnState();
      }
    });

    s2sStartBtn?.addEventListener("click", () => {
      try {
        if (global.speechSynthesis && typeof global.speechSynthesis.resume === "function") {
          global.speechSynthesis.resume();
        }
      } catch (_) { /* ignore */ }
      const s2sMode = s2sSel ? s2sSel.value : "pipeline";
      if (s2sMode === "gemini-live") {
        // Nouveau dialogue Gemini Live : efface proprement l'ancien fil avant de démarrer
        if (s2sMessages.length > 0 || s2sLogEl?.childElementCount) {
          clearS2SLog({ silent: true });
        }
        startGeminiLiveS2S();
      } else {
        s2sActive = true;
        s2sPaused = false;
        s2sModeActive = "pipeline";
        syncS2SControls();
        if (s2sHistory.length > 0) {
          setS2SLiveState("idle", "Dialogue repris — clique sur « 🎙 Parler » ou écris pour continuer.");
          setStatus("Dialogue repris.");
        } else {
          const opener = `Commençons un oral sur « ${getCourse()?.title || "ce cours"} ». Pose-moi une première question courte.`;
          runPipelineS2STextTurn(opener, { showUserBubble: false });
        }
      }
    });

    s2sPauseBtn?.addEventListener("click", () => { togglePauseS2S(); });
    s2sStopBtn?.addEventListener("click", () => stopS2S());
    s2sClearBtn?.addEventListener("click", () => clearS2SLog());

    s2sOrbBtn?.addEventListener("click", () => {
      if (!s2sActive) {
        s2sStartBtn?.click();
        return;
      }
      if (s2sPaused) {
        togglePauseS2S();
        return;
      }
      if (!s2sMicBtn?.disabled) s2sMicBtn.click();
    });

    s2sMicBtn?.addEventListener("click", () => {
      if (!s2sActive) return;
      if (s2sModeActive === "gemini-live") {
        if (!liveS2SStream) return;
        liveS2SMuted = !liveS2SMuted;
        syncS2SControls();
        setS2SLiveState(
          liveS2SMuted ? "idle" : "listening",
          liveS2SMuted ? "Micro coupé — clique pour reprendre la parole." : "Micro Gemini Live actif — parle maintenant."
        );
      } else {
        if (s2sRecording) stopS2SPipelineRecording({ discard: false });
        else startS2SPipelineMic();
      }
    });

    s2sSendTextBtn?.addEventListener("click", () => {
      const txt = s2sTextInput ? s2sTextInput.value.trim() : "";
      if (!txt) return;
      s2sTextInput.value = "";
      if (!s2sActive) {
        // Permet d'engager directement le pipeline si l'utilisateur écrit d'abord
        const s2sMode = s2sSel ? s2sSel.value : "pipeline";
        if (s2sMode === "gemini-live") {
          setStatus("Démarre d'abord le dialogue Gemini Live.", true);
          return;
        }
        s2sActive = true;
        s2sModeActive = "pipeline";
        syncS2SControls();
      }
      if (liveS2SSession?.isReady()) {
        appendS2SLog("user", txt);
        liveS2SSession.sendText(txt);
      } else {
        runPipelineS2STextTurn(txt, { showUserBubble: true });
      }
    });

    s2sTextInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        s2sSendTextBtn?.click();
      }
    });

    const resetForCourse = () => {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      stopCurrentSpeech({ silent: true });
      stopAnswerRecording();
      stopS2S({ silent: true });
      setStatus("");
      loadQueueFromProgress();
      loadS2SLogFromStorage();
      renderOralHistory();
    };

    const destroy = () => {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (global.speechSynthesis && typeof global.speechSynthesis.removeEventListener === "function" && voicesChangedBound) {
        global.speechSynthesis.removeEventListener("voiceschanged", populateBrowserVoices);
        voicesChangedBound = false;
      }
      stopCurrentSpeech({ silent: true });
      stopAnswerRecording();
      stopS2S({ silent: true });
    };

    // Initialisation pour le cours courant
    loadQueueFromProgress();
    loadS2SLogFromStorage();
    renderOralHistory();
    syncS2SControls();

    return { resetForCourse, destroy, flushPendingQueueSave };
  }

  global.EM_COURS_ORAL = {
    MAX_ORAL_QUEUE,
    parseOralQuestion,
    parseOralQuestions,
    parseOralEvaluation,
    normalizeOralQueue,
    buildOralQuestionPrompt,
    buildOralEvaluationPrompt,
    initOralTab,
  };
})(window);
