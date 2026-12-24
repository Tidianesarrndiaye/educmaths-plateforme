/* ============================================================
   EducMaths — EV-17 : Interrogation orale (TTS + micro + évaluation IA)
   + Mode Speech-to-Speech (pipeline local/cloud et Gemini Live WebSocket)
   ============================================================ */

(function (global) {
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

  function parseOralQuestion(raw) {
    const obj = tryParseJsonObject(raw);
    if (obj && typeof obj.question === "string" && obj.question.trim()) {
      return {
        question: obj.question.trim(),
        referenceAnswer: String(obj.referenceAnswer || obj.reference || obj.answer || "").trim(),
        hints: Array.isArray(obj.hints) ? obj.hints.map((h) => String(h || "").trim()).filter(Boolean) : [],
      };
    }
    const clean = String(raw || "").replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    if (!clean) throw new Error("L'IA n'a renvoyé aucune question orale.");
    return { question: clean.slice(0, 600), referenceAnswer: "", hints: [] };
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

  function buildOralQuestionPrompt({ subjectName, courseTitle, referenceText = "", difficulty = "standard" }) {
    const diffLabel = difficulty === "hard" ? "approfondi (démonstration ou piège conceptuel)"
      : difficulty === "easy" ? "fondamental (définition ou formule clé)"
      : "équilibré (compréhension et application orale)";
    const system =
      "Tu es un examinateur oral bienveillant mais rigoureux. " +
      `Pose UNE seule question orale courte et claire en français (niveau : ${diffLabel}), ` +
      "facile à énoncer à voix haute. " +
      'Réponds UNIQUEMENT en JSON : {"question":"...","referenceAnswer":"...","hints":["..."]}.';
    const user = [
      `Matière : ${subjectName || ""}`,
      `Cours : ${courseTitle || ""}`,
      referenceText ? `\nExtraits de référence :\n${String(referenceText).slice(0, 7000)}` : "\n(Aucun extrait fourni : appuie-toi sur le titre du cours.)",
    ].join("\n");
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
    const s2sSel = document.getElementById("oral-s2s-select");
    const voiceEnabledEl = document.getElementById("oral-voice-enabled");
    const micEnabledEl = document.getElementById("oral-mic-enabled");
    const diffSel = document.getElementById("oral-difficulty-select");
    const genQBtn = document.getElementById("oral-gen-question-btn");
    const questionEl = document.getElementById("oral-question-input");
    const speakQBtn = document.getElementById("oral-speak-question-btn");
    const stopSpeakBtn = document.getElementById("oral-stop-speak-btn");
    const hintsEl = document.getElementById("oral-hints-box");
    const recordBtn = document.getElementById("oral-record-btn");
    const answerEl = document.getElementById("oral-answer-input");
    const evalBtn = document.getElementById("oral-eval-btn");
    const statusEl = document.getElementById("oral-status");
    const resultEl = document.getElementById("oral-result-box");
    const qaWrap = document.getElementById("oral-qa-wrap");
    const s2sWrap = document.getElementById("oral-s2s-wrap");
    const s2sLogEl = document.getElementById("oral-s2s-log");
    const s2sStartBtn = document.getElementById("oral-s2s-start-btn");
    const s2sStopBtn = document.getElementById("oral-s2s-stop-btn");
    const s2sTextInput = document.getElementById("oral-s2s-text-input");
    const s2sSendTextBtn = document.getElementById("oral-s2s-send-text-btn");

    let currentReference = "";
    let currentHints = [];
    let currentRagSources = [];
    let isRecordingAnswer = false;
    let mediaRecorder = null;
    let mediaStream = null;
    let speechRec = null;
    let audioChunks = [];
    let s2sHistory = [];
    let liveS2SSession = null;
    let liveS2SStream = null;
    let liveS2SAudioCtx = null;
    let liveS2SProcessor = null;
    let liveS2SPlaybackCtx = null;
    let liveS2SNextTime = 0;
    let liveS2SUserBuf = "";
    let liveS2SAssistantBuf = "";

    const setStatus = (msg, isError = false) => {
      if (!statusEl) return;
      statusEl.textContent = msg || "";
      statusEl.style.color = isError ? "#dc2626" : "var(--muted)";
    };

    const syncCapabilityUi = () => {
      const hasTts = Boolean(global.EM_VOICE?.hasBrowserTts?.()) || (ttsSel && ttsSel.value !== "browser");
      const SR = global.SpeechRecognition || global.webkitSpeechRecognition;
      const hasMedia = Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
      const micAllowed = micEnabledEl ? micEnabledEl.checked : true;
      const voiceAllowed = voiceEnabledEl ? voiceEnabledEl.checked : true;

      if (speakQBtn) speakQBtn.disabled = !voiceAllowed || !hasTts;
      if (recordBtn) {
        const chosenAsr = asrSel ? asrSel.value : "browser";
        const canRec = chosenAsr === "browser" ? Boolean(SR) : hasMedia;
        recordBtn.disabled = !micAllowed || !canRec;
      }
      const mode = modeSel ? modeSel.value : "qa";
      if (qaWrap) qaWrap.style.display = mode === "qa" ? "" : "none";
      if (s2sWrap) s2sWrap.style.display = mode === "s2s" ? "" : "none";
    };

    const loadSavedVoicePrefs = async () => {
      try {
        if (global.EM_VOICE) {
          const ttsCfg = await global.EM_VOICE.getTtsSettings();
          const s2sCfg = await global.EM_VOICE.getS2SSettings();
          if (ttsSel && ttsCfg.provider) ttsSel.value = ttsCfg.provider;
          if (asrSel && s2sCfg.asrEngine) asrSel.value = s2sCfg.asrEngine;
          if (s2sSel && s2sCfg.provider) s2sSel.value = s2sCfg.provider;
        }
        const savedLang = localStorage.getItem("em_dictation_lang");
        if (langSel && savedLang && [...langSel.options].some((o) => o.value === savedLang)) langSel.value = savedLang;
      } catch (_) { /* ignore */ }
      if (!global.EM_VOICE?.hasBrowserTts?.() && ttsSel && ttsSel.value === "browser") {
        setStatus("ℹ️ Synthèse vocale navigateur absente : mode question écrite actif (ou choisis TTS local/Gemini/Groq).");
      }
      syncCapabilityUi();
    };
    loadSavedVoicePrefs();

    const speakIfEnabled = async (text) => {
      if (voiceEnabledEl && !voiceEnabledEl.checked) return;
      if (!global.EM_VOICE || !text || !text.trim()) return;
      const lang = langSel ? langSel.value : "fr-FR";
      const provider = ttsSel ? ttsSel.value : "browser";
      setStatus("🔊 Lecture en cours…");
      await global.EM_VOICE.speak({
        text,
        lang,
        provider,
        fallbackToBrowser: true,
        onEnd: () => setStatus(""),
        onError: () => setStatus("⚠️ Lecture vocale indisponible : utilise le texte affiché."),
      });
    };

    const gatherReferenceContext = async (queryHint = "") => {
      const chunks = [];
      currentRagSources = [];
      if (global.EM_RAG?.search && getSlug()) {
        try {
          const q = queryHint || `${getCourse()?.title || ""} ${getSubject()?.name || ""}`.trim();
          const res = await global.EM_RAG.search({ query: q, scope: "subject", slug: getSlug(), topK: 5 });
          if (Array.isArray(res?.results) && res.results.length) {
            currentRagSources = global.EM_RAG.compactSources(res.results);
            chunks.push(res.results.map((r, i) => `[Source ${i + 1}] ${r.sourceLabel}\n${r.text}`).join("\n\n"));
          }
        } catch (_) { /* RAG optionnel hors ligne */ }
      }
      const resumeText = String(getProgress()?.resume?.text || "").trim();
      if (resumeText) chunks.push(`Résumé du cours :\n${resumeText.slice(0, 4000)}`);
      return chunks.join("\n\n").slice(0, 7500);
    };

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

    const appendS2SLog = (role, text) => {
      if (!s2sLogEl) return;
      const row = document.createElement("div");
      row.className = `oral-s2s-msg is-${role}`;
      const badge = document.createElement("strong");
      badge.textContent = role === "user" ? "Toi : " : "Examinateur : ";
      const span = document.createElement("span");
      span.textContent = text;
      row.appendChild(badge);
      row.appendChild(span);
      s2sLogEl.appendChild(row);
      s2sLogEl.scrollTop = s2sLogEl.scrollHeight;
    };

    const stopS2S = () => {
      if (liveS2SSession) {
        try { liveS2SSession.close(); } catch (_) { /* ignore */ }
        liveS2SSession = null;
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
      if (liveS2SPlaybackCtx) {
        try { liveS2SPlaybackCtx.close(); } catch (_) { /* ignore */ }
        liveS2SPlaybackCtx = null;
      }
      liveS2SNextTime = 0;
      global.EM_VOICE?.stopSpeaking?.();
      if (s2sStartBtn) s2sStartBtn.disabled = false;
      if (s2sStopBtn) s2sStopBtn.disabled = true;
      setStatus("Session Speech-to-Speech arrêtée.");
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
      const sys =
        `Tu es un examinateur oral pour la matière "${getSubject()?.name || ""}", cours "${getCourse()?.title || ""}". ` +
        "Pose une question courte, écoute la réponse de l'étudiant, corrige brièvement et pose une question de suivi en français.";
      liveS2SUserBuf = "";
      liveS2SAssistantBuf = "";
      setStatus("Connexion Gemini Live Speech-to-Speech…");
      if (s2sStartBtn) s2sStartBtn.disabled = true;
      if (s2sStopBtn) s2sStopBtn.disabled = false;
      try {
        liveS2SSession = await global.EM_VOICE.openGeminiS2SSession({
          systemInstruction: sys,
          onSetupComplete: async () => {
            setStatus("⚡ Dialogue Gemini Live actif — parle ou écris ci-dessous.");
            liveS2SSession?.sendText("Bonjour ! Commence l'interrogation orale en me posant une première question courte sur ce cours.");
          },
          onUserTranscript: (t) => { liveS2SUserBuf += (liveS2SUserBuf ? " " : "") + t; },
          onAssistantText: (t) => { liveS2SAssistantBuf += t; },
          onAssistantAudio: (ev) => {
            if (!voiceEnabledEl || voiceEnabledEl.checked) playPcm24Chunk(ev.base64, ev.sampleRate || 24000);
          },
          onTurnComplete: () => {
            if (liveS2SUserBuf.trim()) { appendS2SLog("user", liveS2SUserBuf.trim()); liveS2SUserBuf = ""; }
            if (liveS2SAssistantBuf.trim()) { appendS2SLog("assistant", liveS2SAssistantBuf.trim()); liveS2SAssistantBuf = ""; }
          },
          onError: (err) => setStatus(`⚠️ Gemini Live S2S : ${err?.message || err}`, true),
          onClose: () => stopS2S(),
        });

        if (!micEnabledEl || micEnabledEl.checked) {
          const AudioCtx = global.AudioContext || global.webkitAudioContext;
          if (AudioCtx && navigator.mediaDevices?.getUserMedia && global.EM_DICTATION?.float32ToPcm16Base64) {
            liveS2SStream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: 16000 } });
            liveS2SAudioCtx = new AudioCtx({ sampleRate: 16000 });
            const src = liveS2SAudioCtx.createMediaStreamSource(liveS2SStream);
            liveS2SProcessor = liveS2SAudioCtx.createScriptProcessor(4096, 1, 1);
            liveS2SProcessor.onaudioprocess = (ev) => {
              if (!liveS2SSession?.isReady()) return;
              const pcm = global.EM_DICTATION.float32ToPcm16Base64(ev.inputBuffer.getChannelData(0), liveS2SAudioCtx.sampleRate);
              if (pcm?.base64) liveS2SSession.sendPcmBase64(pcm.base64, 16000);
            };
            src.connect(liveS2SProcessor);
            liveS2SProcessor.connect(liveS2SAudioCtx.destination);
          }
        }
      } catch (err) {
        setStatus(`⚠️ ${err.message}`, true);
        stopS2S();
      }
    };

    const runPipelineS2STextTurn = async (userText) => {
      const clean = String(userText || "").trim();
      if (!clean) return;
      appendS2SLog("user", clean);
      s2sHistory.push({ role: "user", content: clean });
      const sys =
        `Tu es un examinateur oral concis en français pour "${getSubject()?.name || ""}" — "${getCourse()?.title || ""}". ` +
        "Réponds en 2 à 4 phrases maximum, évalue la réponse de l'étudiant et pose une question courte de suivi.";
      try {
        const turn = await global.EM_VOICE.runPipelineS2STurn({
          transcript: clean,
          ttsProvider: voiceEnabledEl?.checked === false ? "none" : (ttsSel ? ttsSel.value : "browser"),
          lang: langSel ? langSel.value : "fr-FR",
          systemPrompt: sys,
          messages: s2sHistory.slice(-8),
          onStage: (stage) => {
            if (stage === "llm") setStatus("🧠 Réflexion de l'examinateur…");
            if (stage === "tts") setStatus("🔊 Lecture de la réponse…");
          },
        });
        s2sHistory.push({ role: "assistant", content: turn.replyText });
        appendS2SLog("assistant", turn.replyText);
        setStatus(`✓ Tour terminé (${turn.provider || "IA"} · TTS ${turn.ttsEngine}).`);
      } catch (err) {
        setStatus(`⚠️ Speech-to-Speech : ${err.message}`, true);
      }
    };

    // Événements
    modeSel?.addEventListener("change", syncCapabilityUi);
    ttsSel?.addEventListener("change", syncCapabilityUi);
    asrSel?.addEventListener("change", syncCapabilityUi);
    voiceEnabledEl?.addEventListener("change", () => {
      if (!voiceEnabledEl.checked) global.EM_VOICE?.stopSpeaking?.();
      syncCapabilityUi();
    });
    micEnabledEl?.addEventListener("change", () => {
      if (!micEnabledEl.checked) stopAnswerRecording();
      syncCapabilityUi();
    });

    genQBtn?.addEventListener("click", async () => {
      genQBtn.disabled = true;
      setStatus("🤖 Génération d'une question orale…");
      try {
        const refText = await gatherReferenceContext();
        const { system, user } = buildOralQuestionPrompt({
          subjectName: getSubject()?.name || "",
          courseTitle: getCourse()?.title || "",
          referenceText: refText,
          difficulty: diffSel ? diffSel.value : "standard",
        });
        const res = await global.EM_AI.callAI({ system, messages: [{ role: "user", content: user }], maxTokens: 900, task: "chat" });
        const parsed = parseOralQuestion(res?.text || "");
        if (questionEl) questionEl.value = parsed.question;
        currentReference = parsed.referenceAnswer;
        currentHints = parsed.hints;
        if (hintsEl) {
          hintsEl.innerHTML = currentHints.length
            ? `<details><summary>💡 Indices (${currentHints.length})</summary><ul>${currentHints.map((h) => `<li>${EM_COMMON.escapeHtml(h)}</li>`).join("")}</ul></details>`
            : "";
        }
        if (resultEl) resultEl.innerHTML = "";
        setStatus("✓ Question prête.");
        if (!voiceEnabledEl || voiceEnabledEl.checked) await speakIfEnabled(parsed.question);
      } catch (err) {
        setStatus(`⚠️ ${err.message}`, true);
      } finally {
        genQBtn.disabled = false;
      }
    });

    speakQBtn?.addEventListener("click", () => {
      const q = questionEl ? questionEl.value.trim() : "";
      if (!q) { setStatus("Saisis ou génère d'abord une question."); return; }
      speakIfEnabled(q);
    });
    stopSpeakBtn?.addEventListener("click", () => {
      global.EM_VOICE?.stopSpeaking?.();
      setStatus("Lecture arrêtée.");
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
        if (resultEl) {
          resultEl.innerHTML = `<div class="card oral-eval-card">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <strong>Note indicative : ${evalRes.score}/20</strong>
              <button type="button" class="btn sm ghost" id="oral-speak-feedback-btn">🔊 Écouter le retour</button>
            </div>
            ${global.EM_QUIZ.oralReviewHtml(attempt)}
          </div>`;
          if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(resultEl);
          resultEl.querySelector("#oral-speak-feedback-btn")?.addEventListener("click", () => {
            speakIfEnabled(`Note indicative : ${evalRes.score} sur 20. ${evalRes.feedback}`);
          });
        }
        setStatus("✓ Évaluation enregistrée dans l'historique (type oral).");
        onAttemptSaved?.();
        if (!voiceEnabledEl || voiceEnabledEl.checked) {
          speakIfEnabled(`Note indicative : ${evalRes.score} sur 20. ${evalRes.feedback}`);
        }
      } catch (err) {
        setStatus(`⚠️ Évaluation échouée : ${err.message}`, true);
      } finally {
        evalBtn.disabled = false;
      }
    });

    s2sStartBtn?.addEventListener("click", () => {
      const s2sMode = s2sSel ? s2sSel.value : "pipeline";
      if (s2sMode === "gemini-live") {
        startGeminiLiveS2S();
      } else {
        if (s2sStartBtn) s2sStartBtn.disabled = true;
        if (s2sStopBtn) s2sStopBtn.disabled = false;
        const opener = `Commençons un oral sur « ${getCourse()?.title || "ce cours"} ». Pose-moi une première question courte.`;
        runPipelineS2STextTurn(opener);
      }
    });
    s2sStopBtn?.addEventListener("click", stopS2S);
    s2sSendTextBtn?.addEventListener("click", () => {
      const txt = s2sTextInput ? s2sTextInput.value.trim() : "";
      if (!txt) return;
      s2sTextInput.value = "";
      if (liveS2SSession?.isReady()) {
        appendS2SLog("user", txt);
        liveS2SSession.sendText(txt);
      } else {
        runPipelineS2STextTurn(txt);
      }
    });
    s2sTextInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        s2sSendTextBtn?.click();
      }
    });

    const resetForCourse = () => {
      stopAnswerRecording();
      stopS2S();
      currentReference = "";
      currentHints = [];
      currentRagSources = [];
      s2sHistory = [];
      if (questionEl) questionEl.value = "";
      if (answerEl) answerEl.value = "";
      if (hintsEl) hintsEl.innerHTML = "";
      if (resultEl) resultEl.innerHTML = "";
      if (s2sLogEl) s2sLogEl.innerHTML = "";
      setStatus("");
    };

    const destroy = () => {
      stopAnswerRecording();
      stopS2S();
    };

    return { resetForCourse, destroy };
  }

  global.EM_COURS_ORAL = {
    parseOralQuestion,
    parseOralEvaluation,
    buildOralQuestionPrompt,
    buildOralEvaluationPrompt,
    initOralTab,
  };
})(window);
