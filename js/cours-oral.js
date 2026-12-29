/* ============================================================
   EducMaths — EV-17 : Interrogation orale (TTS + micro + évaluation IA)
   + Multi-questions synchronisé via progress.oralQuestions (Supabase / SQLite)
   + Mode Speech-to-Speech (pipeline local/cloud et Gemini Live WebSocket)
   ============================================================ */

(function (global) {
  const MAX_ORAL_QUEUE = 30;
  const AUTOPLAY_STORAGE_KEY = "em_oral_autoplay";
  const RATE_STORAGE_KEY = "em_oral_rate";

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

  function tryParseJsonObject(raw) {
    const source = String(raw || "").replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    if (!source) return null;
    const fenced = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
    const candidates = [...new Set([...fenced, source, ...jsonBlocks(source)])];
    for (const c of candidates) {
      try {
        const cleaned = c.replace(/,\s*([}\]])/g, "$1");
        const val = JSON.parse(cleaned);
        if (val && typeof val === "object") return val;
      } catch (_) { /* next */ }
    }
    return null;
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
    const clean = String(raw || "").replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    if (!clean) throw new Error("L'IA n'a renvoyé aucune question orale.");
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
        "facile à énoncer à voix haute. " +
        'Réponds UNIQUEMENT en JSON : {"questions":[{"question":"...","referenceAnswer":"...","hints":["..."]}]}.'
      : "Tu es un examinateur oral bienveillant mais rigoureux. " +
        `Pose exactement ${qty} questions orales courtes, variées et claires en français (niveau : ${diffLabel}), ` +
        "faciles à énoncer à voix haute, couvrant différents aspects du cours. " +
        'Réponds UNIQUEMENT en JSON : {"questions":[{"question":"...","referenceAnswer":"...","hints":["..."]}]}.';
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
    const speakToggleBtn = document.getElementById("oral-speak-toggle-btn");
    const hintsEl = document.getElementById("oral-hints-box");
    const recordBtn = document.getElementById("oral-record-btn");
    const answerEl = document.getElementById("oral-answer-input");
    const evalBtn = document.getElementById("oral-eval-btn");
    const nextAfterEvalBtn = document.getElementById("oral-next-after-eval-btn");
    const statusEl = document.getElementById("oral-status");
    const resultEl = document.getElementById("oral-result-box");
    const historyEl = document.getElementById("oral-history-box");
    const qaWrap = document.getElementById("oral-qa-wrap");
    const s2sWrap = document.getElementById("oral-s2s-wrap");
    const s2sLiveStateEl = document.getElementById("oral-s2s-live-state");
    const s2sLiveTextEl = document.getElementById("oral-s2s-live-text");
    const s2sLogEl = document.getElementById("oral-s2s-log");
    const s2sStartBtn = document.getElementById("oral-s2s-start-btn");
    const s2sStopBtn = document.getElementById("oral-s2s-stop-btn");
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
    let s2sTurnSeq = 0;
    let s2sModeActive = "pipeline";
    let s2sHistory = [];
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

    const setSpeakingUi = (active) => {
      isSpeaking = Boolean(active);
      if (!speakToggleBtn) return;
      if (isSpeaking) {
        speakToggleBtn.textContent = "⏹ Stop";
        speakToggleBtn.classList.add("is-speaking");
        speakToggleBtn.setAttribute("aria-pressed", "true");
      } else {
        speakToggleBtn.textContent = "🔊 Écouter la question";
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
      }
      if (s2sStopBtn) {
        s2sStopBtn.disabled = !s2sActive;
        s2sStopBtn.hidden = !s2sActive;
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

      if (browserVoiceField) browserVoiceField.style.display = ttsProvider === "browser" ? "" : "none";
      if (speakToggleBtn) speakToggleBtn.disabled = !isSpeaking && (!voiceAllowed || !hasTts);
      if (recordBtn) {
        const chosenAsr = asrSel ? asrSel.value : "browser";
        const canRec = chosenAsr === "browser" ? Boolean(SR) : hasMedia;
        recordBtn.disabled = !micAllowed || !canRec;
      }
      const mode = modeSel ? modeSel.value : "qa";
      if (qaWrap) qaWrap.style.display = mode === "qa" ? "" : "none";
      if (s2sWrap) s2sWrap.style.display = mode === "s2s" ? "" : "none";
      syncS2SControls();
    };

    const loadSavedVoicePrefs = async () => {
      try {
        if (global.EM_VOICE) {
          const ttsCfg = await global.EM_VOICE.getTtsSettings();
          const s2sCfg = await global.EM_VOICE.getS2SSettings();
          if (ttsSel && ttsCfg.provider && [...ttsSel.options].some((o) => o.value === ttsCfg.provider)) {
            ttsSel.value = ttsCfg.provider;
          }
          savedVoiceName = ttsCfg.voice || "";
          if (asrSel && s2sCfg.asrEngine && [...asrSel.options].some((o) => o.value === s2sCfg.asrEngine)) {
            asrSel.value = s2sCfg.asrEngine;
          }
          if (s2sSel && s2sCfg.provider && [...s2sSel.options].some((o) => o.value === s2sCfg.provider)) {
            s2sSel.value = s2sCfg.provider;
          }
        }
        const savedLang = localStorage.getItem("em_dictation_lang");
        if (langSel && savedLang && [...langSel.options].some((o) => o.value === savedLang)) langSel.value = savedLang;
        const savedAuto = localStorage.getItem(AUTOPLAY_STORAGE_KEY);
        if (autoplayEnabledEl && savedAuto !== null) autoplayEnabledEl.checked = savedAuto !== "0";
        const savedRate = localStorage.getItem(RATE_STORAGE_KEY);
        if (rateSel && savedRate && [...rateSel.options].some((o) => o.value === savedRate)) rateSel.value = savedRate;
      } catch (_) { /* ignore */ }

      populateBrowserVoices();
      if (global.speechSynthesis && typeof global.speechSynthesis.addEventListener === "function" && !voicesChangedBound) {
        voicesChangedBound = true;
        global.speechSynthesis.addEventListener("voiceschanged", populateBrowserVoices);
      }

      if (!global.EM_VOICE?.hasBrowserTts?.() && ttsSel && ttsSel.value === "browser") {
        setStatus("ℹ️ Synthèse vocale navigateur absente : mode écrit actif (ou choisis un moteur local/Gemini/Groq).");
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

    const speakText = async (text, { force = false, statusPrefix = "🔊 Lecture en cours…" } = {}) => {
      if (!force && voiceEnabledEl && !voiceEnabledEl.checked) return;
      if (!global.EM_VOICE || !text || !text.trim()) return;
      const mySeq = ++speakSessionSeq;
      const lang = langSel ? langSel.value : "fr-FR";
      const provider = ttsSel ? ttsSel.value : "browser";
      const voice = provider === "browser" ? (browserVoiceSel?.value || "") : null;
      const rate = getRate();
      setSpeakingUi(true);
      setStatus(statusPrefix);
      const res = await global.EM_VOICE.speak({
        text,
        lang,
        provider,
        voice,
        rate,
        fallbackToBrowser: true,
        onStart: () => {
          if (mySeq !== speakSessionSeq) return;
          setSpeakingUi(true);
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

    const renderHints = (hints) => {
      if (!hintsEl) return;
      const list = Array.isArray(hints) ? hints : [];
      hintsEl.innerHTML = list.length
        ? `<details><summary>💡 Indices (${list.length})</summary><ul>${list.map((h) => `<li>${EM_COMMON.escapeHtml(h)}</li>`).join("")}</ul></details>`
        : "";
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

    const renderQueueBar = () => {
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
      if (!genQBtn) return;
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
        recordBtn.textContent = "🎙 Répondre au micro";
        recordBtn.classList.remove("danger");
      }
    };

    const releaseMediaStream = () => {
      if (mediaStream) {
        try { mediaStream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
        mediaStream = null;
      }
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
        speechRec.onerror = (ev) => setStatus(`⚠️ Micro : ${ev.error}`, true);
        speechRec.onend = () => stopAnswerRecording();
        isRecordingAnswer = true;
        if (recordBtn) {
          recordBtn.textContent = "⏹ Stopper le micro";
          recordBtn.classList.add("danger");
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
        recordBtn.textContent = "⏹ Stopper & transcrire";
        recordBtn.classList.add("danger");
      }
      setStatus(`🎙 Enregistrement (${asr})… clique pour arrêter.`);
      mediaRecorder.start();
    };

    // ---------------- Speech-to-Speech (pipeline & Gemini Live) ----------------
    const createS2SLogNode = (role, initialText = "", streaming = false) => {
      if (!s2sLogEl) return null;
      const row = document.createElement("div");
      row.className = `oral-s2s-msg is-${role}${streaming ? " is-streaming" : ""}`;
      const body = document.createElement("div");
      body.className = "oral-s2s-msg-body";
      const badge = document.createElement("strong");
      badge.textContent = role === "user" ? "Toi : " : "Examinateur : ";
      const span = document.createElement("span");
      span.textContent = initialText;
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
          const txt = span.textContent.trim();
          if (txt) speakText(txt, { force: true, statusPrefix: "🔊 Lecture du message…" });
        });
        row.appendChild(replayBtn);
      }
      s2sLogEl.appendChild(row);
      s2sLogEl.scrollTop = s2sLogEl.scrollHeight;
      return { row, span };
    };

    const appendS2SLog = (role, text) => createS2SLogNode(role, text, false);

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

    const startGeminiLiveS2S = async () => {
      s2sActive = true;
      s2sModeActive = "gemini-live";
      liveS2SMuted = false;
      liveS2SUserBuf = "";
      liveS2SAssistantBuf = "";
      liveS2SUserNode = null;
      liveS2SAssistantNode = null;
      const mySessionSeq = ++s2sTurnSeq;
      syncS2SControls();
      setS2SLiveState("thinking", "Connexion à Gemini Live…");
      setStatus("Connexion Gemini Live Speech-to-Speech…");

      const sys =
        `Tu es un examinateur oral pour la matière "${getSubject()?.name || ""}", cours "${getCourse()?.title || ""}". ` +
        "Pose une question courte, écoute la réponse de l'étudiant, corrige brièvement et pose une question de suivi en français.";
      try {
        const session = await global.EM_VOICE.openGeminiS2SSession({
          systemInstruction: sys,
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
          onUserTranscript: (t) => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            liveS2SUserBuf += (liveS2SUserBuf ? " " : "") + t;
            if (!liveS2SUserNode) liveS2SUserNode = createS2SLogNode("user", liveS2SUserBuf.trim(), true);
            else liveS2SUserNode.span.textContent = liveS2SUserBuf.trim();
            if (s2sLogEl) s2sLogEl.scrollTop = s2sLogEl.scrollHeight;
          },
          onAssistantText: (t) => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            liveS2SAssistantBuf += t;
            if (!liveS2SAssistantNode) liveS2SAssistantNode = createS2SLogNode("assistant", liveS2SAssistantBuf, true);
            else liveS2SAssistantNode.span.textContent = liveS2SAssistantBuf;
            if (s2sLogEl) s2sLogEl.scrollTop = s2sLogEl.scrollHeight;
          },
          onAssistantAudio: (ev) => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            setS2SLiveState("speaking", "L'examinateur parle (texte affiché en direct)…");
            if (!voiceEnabledEl || voiceEnabledEl.checked) playPcm24Chunk(ev.base64, ev.sampleRate || 24000);
          },
          onInterrupted: () => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            stopLiveAudioPlayback();
            setS2SLiveState("listening", "Interrompu — je t'écoute.");
          },
          onTurnComplete: () => {
            if (!s2sActive || mySessionSeq !== s2sTurnSeq) return;
            if (liveS2SUserNode) liveS2SUserNode.row.classList.remove("is-streaming");
            if (liveS2SAssistantNode) liveS2SAssistantNode.row.classList.remove("is-streaming");
            liveS2SUserNode = null;
            liveS2SAssistantNode = null;
            liveS2SUserBuf = "";
            liveS2SAssistantBuf = "";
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
              const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: 16000 } });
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
        "Réponds en 2 à 4 phrases maximum, évalue la réponse de l'étudiant et pose une question courte de suivi.";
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
          onTtsError: (err) => {
            if (!s2sActive || mySeq !== s2sTurnSeq) return;
            if (global.EM_VOICE?.isCancelledSpeechError?.(err)) return;
            ttsFailed = true;
            setStatus("⚠️ Audio bloqué ou indisponible — clique sur 🔊 sur le message pour l'écouter.");
          },
        });
        if (!s2sActive || mySeq !== s2sTurnSeq) return;
        setS2SLiveState("idle", "À toi — clique sur « 🎙 Parler » ou écris ci-dessous.");
        if (!ttsFailed) {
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
      if (modeSel.value !== "s2s" && s2sActive) stopS2S({ silent: true });
      syncCapabilityUi();
    });
    langSel?.addEventListener("change", populateBrowserVoices);
    ttsSel?.addEventListener("change", () => {
      if (isSpeaking) stopCurrentSpeech({ silent: true });
      if (ttsSel.value === "browser") populateBrowserVoices();
      syncCapabilityUi();
    });
    browserVoiceSel?.addEventListener("change", async () => {
      savedVoiceName = browserVoiceSel.value || "";
      try {
        if (global.EM_DB?.setSetting) await global.EM_DB.setSetting("tts_voice", savedVoiceName);
      } catch (_) { /* ignore */ }
    });
    testVoiceBtn?.addEventListener("click", () => {
      speakText("Bonjour, je suis ton examinateur oral EducMaths.", { force: true, statusPrefix: "🔊 Test de la voix…" });
    });
    rateSel?.addEventListener("change", () => {
      try { localStorage.setItem(RATE_STORAGE_KEY, rateSel.value); } catch (_) { /* ignore */ }
    });
    autoplayEnabledEl?.addEventListener("change", () => {
      try { localStorage.setItem(AUTOPLAY_STORAGE_KEY, autoplayEnabledEl.checked ? "1" : "0"); } catch (_) { /* ignore */ }
    });
    asrSel?.addEventListener("change", syncCapabilityUi);
    voiceEnabledEl?.addEventListener("change", () => {
      if (!voiceEnabledEl.checked) stopCurrentSpeech({ silent: true });
      syncCapabilityUi();
    });
    micEnabledEl?.addEventListener("change", () => {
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
    answerEl?.addEventListener("input", () => {
      if (currentIndex >= 0 && oralQueue[currentIndex]) {
        oralQueue[currentIndex].draftAnswer = answerEl.value;
        schedulePersistQueue();
      }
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
      const question = questionEl ? questionEl.value.trim() : "";
      const transcript = answerEl ? answerEl.value.trim() : "";
      if (!question) { setStatus("Pose ou génère d'abord une question.", true); return; }
      if (!transcript) { setStatus("Réponds au micro ou tape ta réponse avant d'évaluer.", true); return; }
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
        startGeminiLiveS2S();
      } else {
        s2sActive = true;
        s2sModeActive = "pipeline";
        s2sHistory = [];
        syncS2SControls();
        const opener = `Commençons un oral sur « ${getCourse()?.title || "ce cours"} ». Pose-moi une première question courte.`;
        runPipelineS2STextTurn(opener, { showUserBubble: false });
      }
    });

    s2sStopBtn?.addEventListener("click", () => stopS2S());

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
        s2sHistory = [];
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
      s2sHistory = [];
      if (s2sLogEl) s2sLogEl.innerHTML = "";
      setStatus("");
      loadQueueFromProgress();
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
