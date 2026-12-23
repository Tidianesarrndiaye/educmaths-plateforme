/* ============================================================
   EducMaths — Moteurs audio de dictée (Chunks IA + Gemini Live)
   Module extrait de js/cours-dictation.js (window.EM_COURS_DICTATION_ENGINES).
   Gère : capture audio par chunks (Groq Whisper, Gemini Audio, NVIDIA NIM),
   détection de silence, file de transcription et streaming WebSocket Gemini Live.
   ============================================================ */

(function (global) {
function createEngines(ctx) {
  const { getSubject, getCourse, statusEl, toggleBtn, langSelect, engineSelect,
    ENGINE_LABELS, AI_TIMER_TICK_MS, setCollapsed, updateTimerUi, renderTranscriptSegments,
    persistTranscriptSession, acquireWakeLock, finishRecordingUi, currentElapsedSec, unsupportedEngineMessage } = ctx;

  const AI_AUDIO_MIN_MS = 15000;
  const AI_AUDIO_MAX_MS = 30000;
  const AI_AUDIO_BG_CHUNK_MS = 60000;
  const AI_AUDIO_FALLBACK_MS = 25000;
  const AI_SILENCE_HOLD_MS = 350;
  const AI_SILENCE_POLL_MS = 500;
  const AI_AUDIO_BITS_PER_SECOND = 24000;
  const AI_SILENCE_RMS_THRESHOLD = 0.012;
  const AI_CHUNK_SILENT_RMS_THRESHOLD = 0.005;
  const LIVE_AUDIO_BACKLOG_MAX = 180;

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
        if (generation !== ctx.getSessionGeneration() || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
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
        const activeEngine = (ctx.getRecordingEngineMode() && ctx.getRecordingEngineMode() !== "browser" && ctx.getRecordingEngineMode() !== "gemini-live")
          ? ctx.getRecordingEngineMode()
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
          if (result && result.engine && result.engine !== ctx.getRecordingEngineMode() && ctx.getIsRecording()) {
            ctx.setRecordingEngineMode(result.engine);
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
        if (generation !== ctx.getSessionGeneration() || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
        ctx.getSessionStore().addCommittedSegment(text, offsetSec, iso);
        persistTranscriptSession(ctx.getSessionStore());
      } catch (err) {
        if (statusEl) statusEl.textContent = `⚠️ ${err.message}`;
        EM_COMMON.toast(`Transcription ${ENGINE_LABELS[engine] || engine} : ${err.message}`, 5000);
      } finally {
        aiPendingCount = Math.max(0, aiPendingCount - 1);
        if (!ctx.getIsRecording() && aiPendingCount === 0 && statusEl && statusEl.textContent.startsWith("⏳")) {
          const store = ctx.getSessionStore();
          if (store.isEnded?.()) {
            statusEl.textContent = store.getSegments().length
              ? "✓ Dictée terminée — insère tes passages ou démarre une nouvelle dictée."
              : "";
          } else {
            statusEl.textContent = store.getSegments().length ? "Dictée en pause." : "";
          }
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
    if (!recorder || !aiAnalyser || !aiAnalyserData || document.hidden || !ctx.getRecordingShouldContinue()) return;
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
    if (!ctx.getRecordingShouldContinue() || !aiStream) return;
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
      ctx.setRecordingShouldContinue(false);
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
      if (ctx.getRecordingShouldContinue() && aiStream) {
        startAiChunkCycle(courseKey, generation, engine, lang);
      } else {
        releaseAiMedia();
        if (ctx.getIsRecording()) finishRecordingUi();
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
    ctx.setRecordingShouldContinue(false);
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
      clearTimeout(ctx.getStopFallbackTimer());
      ctx.setStopFallbackTimer(setTimeout(() => {
        if (ctx.getIsRecording() && ctx.getRecordingEngineMode() !== "browser") {
          releaseAiMedia();
          finishRecordingUi();
        }
      }, 250));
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
    ctx.setEditingSegmentId(null);
    ctx.setRecordingEngineMode(engine);
    ctx.setActiveRunCourseKey(`${getSubject().slug}::${getCourse().id}`);
    const generation = ctx.getSessionGeneration();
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
    ctx.setRunStartedAtMs(Date.now());
    ctx.setBaseElapsedMs(ctx.getSessionStore().getElapsedMs());
    ctx.getSessionStore().beginRun?.(new Date().toISOString());
    ctx.setRecordingShouldContinue(true);
    ctx.setIsRecording(true);
    acquireWakeLock();
    if (langSelect) langSelect.disabled = true;
    if (engineSelect) engineSelect.disabled = true;
    toggleBtn.textContent = "⏸ Mettre en pause";
    statusEl.textContent = `Enregistrement (${ENGINE_LABELS[engine] || engine})…`;
    statusEl.classList.add("recording");
    clearInterval(ctx.getTimerInterval());
    if (!document.hidden) {
      ctx.setTimerInterval(setInterval(updateTimerUi, AI_TIMER_TICK_MS));
    }
    updateTimerUi();
    renderTranscriptSegments();
    startAiChunkCycle(ctx.getActiveRunCourseKey(), generation, engine, lang);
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
    if (generation !== ctx.getSessionGeneration() || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
    const stableText = appendLiveText(liveCommittedBaseText, liveWsText);
    const fullText = appendLiveText(stableText, liveInterimChunk);
    if (!fullText) return;
    const seg = ctx.getSessionStore().upsertLiveSegment(
      liveSegmentId,
      fullText,
      liveSegmentOffsetSec,
      new Date().toISOString()
    );
    if (seg) liveSegmentId = seg.id;
    ctx.getSessionStore().setInterim("", currentElapsedSec(), new Date().toISOString());
    persistTranscriptSession(ctx.getSessionStore());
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
    if (!ctx.getRecordingShouldContinue() || generation !== ctx.getSessionGeneration()) return;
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
      if (!ctx.getRecordingShouldContinue() || generation !== ctx.getSessionGeneration()) return;
      const effectiveDelay = document.hidden ? Math.max(delayMs, 1500) : delayMs;
      liveReconnectTimer = setTimeout(() => {
        if (!ctx.getRecordingShouldContinue() || generation !== ctx.getSessionGeneration()) return;
        openGeminiLiveWs({
          courseKey,
          generation,
          modelOverride: nextModel,
          includeVadConfig: nextIncludeVad,
        }).catch((err) => {
          ctx.setRecordingShouldContinue(false);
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
        if (sessionRef !== liveSession || !ctx.getRecordingShouldContinue()) return;
        liveReconnectAttempts = 0;
        flushLiveAudioBacklog(session);
        statusEl.textContent = `Enregistrement en direct (Gemini Live · ${model})…`;
      },
      onInterim: (text) => {
        if (sessionRef !== liveSession || !ctx.getIsRecording() || generation !== ctx.getSessionGeneration() || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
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
        if (sessionRef !== liveSession || generation !== ctx.getSessionGeneration() || `${getSubject().slug}::${getCourse().id}` !== courseKey) return;
        liveReconnectAttempts = 0;
        if (chunk && chunk.trim()) {
          liveWsText = EM_DICTATION.mergeLiveTranscriptText(liveWsText, chunk).text;
          liveInterimChunk = "";
          syncGlobalLiveSegment(courseKey, generation);
        }
      },
      onGoAway: () => {
        if (sessionRef !== liveSession || !ctx.getRecordingShouldContinue()) return;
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
        if (closedByClient || !ctx.getRecordingShouldContinue()) return;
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

        ctx.setRecordingShouldContinue(false);
        releaseLiveMedia();
        const tryCrossEngineLiveFallback = async () => {
          const canCrossFallback = window.EM_AI && typeof EM_AI.getAutoFallbackEnabled === "function" && (await EM_AI.getAutoFallbackEnabled());
          if (!canCrossFallback) return false;
          const nextAudioEngine = typeof EM_AI.pickAvailableAudioEngine === "function"
            ? await EM_AI.pickAvailableAudioEngine([])
            : null;
          if (nextAudioEngine) {
            EM_COMMON.toast(`⚠️ Gemini Live épuisé → bascule automatique sur ${ENGINE_LABELS[nextAudioEngine] || nextAudioEngine}`, 5000);
            ctx.setIsRecording(false);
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
    ctx.setRecordingShouldContinue(false);
    clearTimeout(liveReconnectTimer);
    liveReconnectTimer = null;
    if (liveProcessor) {
      try { liveProcessor.onaudioprocess = null; } catch (_) { /* ignore */ }
    }
    const courseKey = ctx.getActiveRunCourseKey();
    const generation = ctx.getSessionGeneration();
    const flushLiveAndRelease = () => {
      if (liveInterimChunk && liveInterimChunk.trim()) {
        liveWsText = EM_DICTATION.mergeLiveTranscriptText(liveWsText, liveInterimChunk).text;
        liveInterimChunk = "";
      }
      freezeCurrentLiveWsText();
      syncGlobalLiveSegment(courseKey, generation);
      ctx.getSessionStore().setInterim("", currentElapsedSec(), new Date().toISOString());
      releaseLiveMedia();
      finishRecordingUi();
    };
    if (immediate) {
      try { liveSession?.sendAudioStreamEnd(); } catch (_) { /* ignore */ }
      flushLiveAndRelease();
      return;
    }
    try { liveSession?.sendAudioStreamEnd(); } catch (_) { /* ignore */ }
    clearTimeout(ctx.getStopFallbackTimer());
    ctx.setStopFallbackTimer(setTimeout(() => {
      if (ctx.getRecordingEngineMode() === "gemini-live") {
        flushLiveAndRelease();
      }
    }, 300));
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
    ctx.setEditingSegmentId(null);
    ctx.setRecordingEngineMode("gemini-live");
    ctx.setActiveRunCourseKey(`${getSubject().slug}::${getCourse().id}`);
    const courseKey = ctx.getActiveRunCourseKey();
    const generation = ctx.getSessionGeneration();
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
    const existingSegs = ctx.getSessionStore().getSegments();
    if (!ctx.getSessionStore().isEnded() && existingSegs.length > 0) {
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
        if (!ctx.getRecordingShouldContinue()) return;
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

    ctx.setRunStartedAtMs(Date.now());
    ctx.setBaseElapsedMs(ctx.getSessionStore().getElapsedMs());
    ctx.getSessionStore().beginRun?.(new Date().toISOString());
    ctx.setRecordingShouldContinue(true);
    ctx.setIsRecording(true);
    acquireWakeLock();
    if (langSelect) langSelect.disabled = true;
    if (engineSelect) engineSelect.disabled = true;
    toggleBtn.textContent = "⏸ Mettre en pause";
    statusEl.textContent = "Connexion à Gemini Live…";
    statusEl.classList.add("recording");
    clearInterval(ctx.getTimerInterval());
    if (!document.hidden) {
      ctx.setTimerInterval(setInterval(updateTimerUi, AI_TIMER_TICK_MS));
    }
    updateTimerUi();
    renderTranscriptSegments();

    try {
      await openGeminiLiveWs({ courseKey, generation });
    } catch (err) {
      ctx.setRecordingShouldContinue(false);
      releaseLiveMedia();
      statusEl.textContent = `⚠️ ${err.message}`;
      EM_COMMON.toast(err.message, 5000);
      finishRecordingUi();
    }
  };


  const resetLiveSegmentState = () => {
    liveSegmentId = null;
    liveSegmentOffsetSec = 0;
    liveCommittedBaseText = "";
    liveWsText = "";
    liveInterimChunk = "";
  };

  const onEnterBackground = () => {
    const mode = ctx.getRecordingEngineMode();
    if (mode !== "browser" && mode !== "gemini-live") {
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

  const onExitBackground = () => {
    const mode = ctx.getRecordingEngineMode();
    if (mode === "gemini-live") {
      if (liveAudioContext && liveAudioContext.state === "suspended") {
        liveAudioContext.resume?.().catch?.(() => {});
      }
    } else if (mode !== "browser") {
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
  };

  return {
    startAiAudioRecording,
    stopAiAudioRecording,
    startGeminiLiveRecording,
    stopGeminiLiveRecording,
    releaseAiMedia,
    releaseLiveMedia,
    resetLiveSegmentState,
    onEnterBackground,
    onExitBackground,
    getPendingCount: () => aiPendingCount,
  };
}

global.EM_COURS_DICTATION_ENGINES = {
  createEngines,
};
})(window);
