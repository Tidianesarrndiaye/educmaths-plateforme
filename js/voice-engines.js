/* ============================================================
   EducMaths — Moteurs Text-to-Speech (TTS) & Speech-to-Speech (S2S)
   Supporte :
   - TTS navigateur (`window.speechSynthesis`, zéro dépendance)
   - TTS local (`POST /api/tts/local` : Piper / Windows SAPI / espeak-ng)
   - TTS API Gemini (`gemini-2.5-flash-preview-tts`, PCM 24 kHz → WAV)
   - TTS API Groq (`POST /api/groq/tts`, Canopylabs Orpheus / PlayAI)
   - S2S Gemini Live WebSocket (`responseModalities: ["AUDIO"]`)
   - S2S pipeline universel : ASR (navigateur / Whisper local / cloud) → LLM (local ou cloud) → TTS
   ============================================================ */

(function (global) {
  const DEFAULT_TTS_PROVIDER = "browser";
  const DEFAULT_LOCAL_TTS_HTTP_URL = "http://127.0.0.1:8765/v1";
  const DEFAULT_LOCAL_TTS_HTTP_MODEL = "mimvox";
  const DEFAULT_GEMINI_TTS_MODEL = "gemini-2.5-flash-preview-tts";
  const DEFAULT_GEMINI_TTS_VOICE = "Kore";
  const GEMINI_TTS_TIMEOUT_MS = 25000;
  const TTS_AUDIO_CACHE_MAX = 25;
  const ttsAudioCache = new Map();
  const GEMINI_TTS_MODELS = [
    { id: "gemini-2.5-flash-preview-tts", label: "gemini-2.5-flash-preview-tts (standard actuel)" },
    { id: "gemini-3.8-flash-tts", label: "gemini-3.8-flash-tts (nouvelle génération)" },
    { id: "gemini-3.8-flash-lite-tts", label: "gemini-3.8-flash-lite-tts (léger & rapide)" },
  ];
  const DEFAULT_GROQ_TTS_MODEL = "canopylabs/orpheus-v1-english";
  const DEFAULT_GROQ_TTS_VOICE = "autumn";
  const DEFAULT_S2S_PROVIDER = "pipeline";
  const DEFAULT_GEMINI_S2S_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";
  const DEFAULT_GEMINI_S2S_VOICE = "Aoede";
  const GEMINI_S2S_MODELS = [
    { id: "gemini-4-live", label: "gemini-4-live (Gemini 4 Live — temps réel & raisonnement)" },
    { id: "gemini-3.8-live", label: "gemini-3.8-live (Gemini 3.8 Live)" },
    { id: "gemini-3.1-flash-live-preview", label: "gemini-3.1-flash-live-preview (Flash Live preview)" },
    { id: "gemini-2.5-flash-native-audio-preview-12-2025", label: "gemini-2.5-flash-native-audio-preview-12-2025 (legacy preview, 1M TPM)" },
  ];
  const GEMINI_WS_ENDPOINT = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

  const TTS_PROVIDERS = [
    { id: "browser", label: "Navigateur (SpeechSynthesis — gratuit, hors ligne)" },
    { id: "local", label: "Local serveur (Piper / Windows SAPI / espeak-ng)" },
    { id: "local-openai", label: "HTTP local OpenAI — Kokoro / Piper (127.0.0.1)" },
    { id: "gemini", label: "Gemini TTS (API Google)" },
    { id: "groq", label: "Groq TTS (Orpheus via serveur local)" },
  ];

  const S2S_PROVIDERS = [
    { id: "pipeline", label: "Pipeline universel (ASR → LLM local/cloud → TTS)" },
    { id: "gemini-live", label: "Gemini Live Speech-to-Speech (WebSocket audio)" },
  ];

  const GEMINI_VOICES = ["Kore", "Aoede", "Puck", "Charon", "Fenrir", "Leda", "Orus", "Zephyr"];

  let activeAudioEl = null;
  let activeAudioUrl = null;
  let activeUtterance = null;
  let activeTtsAbort = null;
  let manualStopGeneration = 0;

  function splitSpeechChunks(text, maxLen = 220) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];
    const sentences = clean.match(/[^.!?;:\n]+[.!?;:\n]*/g) || [clean];
    const chunks = [];
    let current = "";
    for (const rawPart of sentences) {
      const part = rawPart.trim();
      if (!part) continue;
      if (part.length > maxLen) {
        if (current) { chunks.push(current); current = ""; }
        const words = part.split(" ");
        for (const w of words) {
          if (!current) current = w;
          else if ((current.length + 1 + w.length) <= maxLen) current += ` ${w}`;
          else { chunks.push(current); current = w; }
        }
        continue;
      }
      if (!current) current = part;
      else if ((current.length + 1 + part.length) <= maxLen) current += ` ${part}`;
      else { chunks.push(current); current = part; }
    }
    if (current) chunks.push(current);
    return chunks;
  }

  function isCancelledSpeechError(err) {
    const code = String(err?.error || err?.name || err?.message || "").toLowerCase();
    return code === "canceled" || code === "cancelled" || code === "interrupted" || code === "abort";
  }

  function scoreBrowserVoice(voice, lang = "") {
    if (!voice) return -1;
    const name = String(voice.name || "").toLowerCase();
    const vLang = String(voice.lang || "").toLowerCase();
    const prefix = String(lang || "").split("-")[0].toLowerCase();
    let score = 0;
    if (lang && vLang === String(lang).toLowerCase()) score += 40;
    else if (prefix && vLang.startsWith(prefix)) score += 25;
    if (/natural|neural|multilingual|hd|enhanced|premium/.test(name)) score += 50;
    if (/online/.test(name)) score += 35;
    if (/google/.test(name)) score += 30;
    if (voice.localService === false) score += 20;
    if (/desktop|espeak|festival|mbrola/.test(name)) score -= 25;
    return score;
  }

  function isRecommendedBrowserVoice(voice) {
    const name = String(voice?.name || "").toLowerCase();
    return /natural|neural|online|google|multilingual|enhanced|premium/.test(name) || voice?.localService === false;
  }

  function stripMarkdownForSpeech(input) {
    let text = String(input || "");
    if (!text.trim()) return "";
    // Retire les blocs mermaid/code verbeux
    text = text.replace(/```[\s\S]*?```/g, " (schéma ou code affiché à l'écran) ");
    // Convertit quelques macros LaTeX courantes pour une lecture orale compréhensible
    text = text
      .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1 sur $2")
      .replace(/\\sqrt\{([^{}]+)\}/g, "racine de $1")
      .replace(/\\infty/g, "infini")
      .replace(/\\alpha/g, "alpha").replace(/\\beta/g, "bêta").replace(/\\gamma/g, "gamma")
      .replace(/\\delta/g, "delta").replace(/\\theta/g, "thêta").replace(/\\lambda/g, "lambda")
      .replace(/\\mu/g, "mu").replace(/\\pi/g, "pi").replace(/\\sigma/g, "sigma")
      .replace(/\\phi/g, "phi").replace(/\\omega/g, "oméga").replace(/\\ell/g, "l")
      .replace(/\\leq?/g, "inférieur ou égal à ").replace(/\\geq?/g, "supérieur ou égal à ")
      .replace(/\\neq?/g, "différent de ").replace(/\\approx/g, "environ égal à ")
      .replace(/\\to|\\rightarrow/g, "tend vers ").replace(/\\sum/g, "somme ")
      .replace(/\\int/g, "intégrale ")
      .replace(/\\partial/g, "dérivée partielle ")
      .replace(/\\nabla/g, "nabla ")
      .replace(/\\Delta/g, "delta ")
      .replace(/\\cdot/g, " fois ");
    // Retire les délimiteurs Markdown / LaTeX
    text = text
      .replace(/\$\$?/g, " ")
      .replace(/\\\(|\\\)|\\\[|\\\]/g, " ")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/[*_`~>]+/g, " ")
      .replace(/\\[a-zA-Z]+/g, " ")
      .replace(/[{}]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return text;
  }

  function base64ToUint8(b64) {
    if (typeof global.atob === "function") {
      const bin = global.atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(b64, "base64"));
    }
    throw new Error("Décodage base64 indisponible");
  }

  function uint8ToBase64(bytes) {
    if (typeof global.btoa === "function") {
      let binary = "";
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
      }
      return global.btoa(binary);
    }
    if (typeof Buffer !== "undefined") {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
    }
    throw new Error("Encodage base64 indisponible");
  }

  function pcm16BytesToWavBytes(pcmBytes, sampleRate = 24000, channels = 1) {
    const dataLen = pcmBytes.byteLength;
    const buffer = new ArrayBuffer(44 + dataLen);
    const view = new DataView(buffer);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + dataLen, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, dataLen, true);
    new Uint8Array(buffer, 44).set(pcmBytes);
    return new Uint8Array(buffer);
  }

  function pcm16Base64ToWavBase64(pcmBase64, sampleRate = 24000, channels = 1) {
    const pcmBytes = base64ToUint8(pcmBase64);
    const wavBytes = pcm16BytesToWavBytes(pcmBytes, sampleRate, channels);
    return uint8ToBase64(wavBytes);
  }

  function parseSampleRateFromMime(mimeType, fallback = 24000) {
    const m = /rate=(\d+)/i.exec(String(mimeType || ""));
    return m ? Number(m[1]) || fallback : fallback;
  }

  function buildGeminiTtsPayload({ text, voiceName = DEFAULT_GEMINI_TTS_VOICE }) {
    return {
      contents: [{ parts: [{ text: String(text || "").slice(0, 3500) }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: String(voiceName || DEFAULT_GEMINI_TTS_VOICE) },
          },
        },
      },
    };
  }

  function buildGeminiS2SSetupMessage({
    model = DEFAULT_GEMINI_S2S_MODEL,
    systemInstruction = "",
    voiceName = DEFAULT_GEMINI_S2S_VOICE,
    enableGoogleSearch = false,
    language = "",
  }) {
    const modelStr = String(model || DEFAULT_GEMINI_S2S_MODEL);
    const modelPath = modelStr.startsWith("models/") ? modelStr : `models/${modelStr}`;
    const isLegacy25Preview = /2\.5-flash-native-audio/i.test(modelStr);
    const inputAudioTranscription = (language && !isLegacy25Preview)
      ? { languageCodes: [String(language).trim()] }
      : {};
    const setup = {
      model: modelPath,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: String(voiceName || DEFAULT_GEMINI_S2S_VOICE) },
          },
        },
      },
      inputAudioTranscription,
      outputAudioTranscription: {},
    };
    if (enableGoogleSearch) {
      setup.tools = [{ googleSearch: {} }];
    }
    if (systemInstruction && String(systemInstruction).trim()) {
      setup.systemInstruction = { parts: [{ text: String(systemInstruction).trim() }] };
    }
    return { setup };
  }

  function extractGeminiS2SEvents(msg) {
    const events = [];
    if (!msg || typeof msg !== "object") return events;
    if (msg.setupComplete !== undefined) events.push({ type: "setupComplete" });
    const sc = msg.serverContent;
    if (!sc) return events;
    if (sc.interimInputTranscription?.text) {
      events.push({ type: "userInterimTranscript", text: String(sc.interimInputTranscription.text) });
    }
    if (sc.inputTranscription?.text) {
      events.push({ type: "userTranscript", text: String(sc.inputTranscription.text) });
    }
    if (sc.outputTranscription?.text) {
      events.push({ type: "assistantText", text: String(sc.outputTranscription.text) });
    }
    if (sc.groundingMetadata) {
      const grounding = typeof global.EM_GEMINI?.extractGeminiGroundingSources === "function"
        ? global.EM_GEMINI.extractGeminiGroundingSources({ serverContent: sc })
        : {
            webSources: (sc.groundingMetadata.groundingChunks || [])
              .map((ch) => ch?.web)
              .filter((w) => w && /^https?:\/\//i.test(String(w.uri || "")))
              .map((w) => ({ title: String(w.title || w.uri).slice(0, 120), uri: String(w.uri) })),
            searchQueries: Array.isArray(sc.groundingMetadata.webSearchQueries)
              ? sc.groundingMetadata.webSearchQueries.map((q) => String(q || "").trim()).filter(Boolean)
              : [],
          };
      if (grounding.webSources.length) {
        events.push({ type: "groundingSources", ...grounding });
      }
    }
    const parts = sc.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const p of parts) {
        if (p?.inlineData?.data && /^audio\//i.test(String(p.inlineData.mimeType || ""))) {
          events.push({
            type: "assistantAudio",
            base64: p.inlineData.data,
            mimeType: p.inlineData.mimeType,
            sampleRate: parseSampleRateFromMime(p.inlineData.mimeType, 24000),
          });
        } else if (typeof p?.text === "string" && p.text.trim() && !p.thought) {
          events.push({ type: "assistantText", text: p.text });
        }
      }
    }
    if (sc.turnComplete) events.push({ type: "turnComplete" });
    if (sc.interrupted) events.push({ type: "interrupted" });
    return events;
  }

  function stopSpeaking() {
    manualStopGeneration++;
    activeUtterance = null;
    if (activeTtsAbort) {
      const ctrl = activeTtsAbort;
      activeTtsAbort = null;
      try { ctrl.abort(); } catch (_) { /* ignore */ }
    }
    try {
      if (global.speechSynthesis && typeof global.speechSynthesis.cancel === "function") {
        global.speechSynthesis.cancel();
      }
    } catch (_) { /* ignore */ }
    if (activeAudioEl) {
      const el = activeAudioEl;
      activeAudioEl = null;
      try {
        el.onplay = null;
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.currentTime = 0;
      } catch (_) { /* ignore */ }
    }
    if (activeAudioUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try { URL.revokeObjectURL(activeAudioUrl); } catch (_) { /* ignore */ }
      activeAudioUrl = null;
    }
  }

  function playBase64Audio(base64, mimeType = "audio/wav", { onStart, onEnd, onError } = {}) {
    stopSpeaking();
    const myGen = manualStopGeneration;
    const bytes = base64ToUint8(base64);
    const blob = new Blob([bytes], { type: mimeType || "audio/wav" });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeAudioEl = audio;
    activeAudioUrl = url;
    return new Promise((resolve) => {
      const cleanup = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        if (activeAudioUrl === url) {
          try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
          activeAudioUrl = null;
        }
      };
      audio.onplay = () => { if (myGen === manualStopGeneration) onStart?.(); };
      audio.onended = () => {
        cleanup();
        if (myGen === manualStopGeneration) onEnd?.();
        resolve({ ok: true });
      };
      audio.onerror = (err) => {
        cleanup();
        if (myGen !== manualStopGeneration) {
          resolve({ ok: false, canceled: true });
          return;
        }
        onError?.(err);
        resolve({ ok: false, error: err });
      };
      const p = audio.play();
      if (p && typeof p.catch === "function") {
        p.catch((err) => {
          cleanup();
          if (myGen !== manualStopGeneration) {
            resolve({ ok: false, canceled: true });
            return;
          }
          onError?.(err);
          resolve({ ok: false, error: err });
        });
      }
    });
  }

  function hasBrowserTts() {
    return Boolean(global.speechSynthesis && typeof global.SpeechSynthesisUtterance !== "undefined");
  }

  function listBrowserVoices(lang = "") {
    if (!hasBrowserTts()) return [];
    const voices = Array.from(global.speechSynthesis.getVoices?.() || []);
    const filtered = lang
      ? voices.filter((v) => String(v.lang || "").toLowerCase().startsWith(String(lang).split("-")[0].toLowerCase()))
      : voices;
    return filtered.sort((a, b) => {
      const diff = scoreBrowserVoice(b, lang) - scoreBrowserVoice(a, lang);
      if (diff !== 0) return diff;
      return String(a.name || "").localeCompare(String(b.name || ""), "fr");
    });
  }

  async function getVoiceStatus() {
    if (typeof window !== "undefined" && window.EM_CLOUD?.detectConfig) {
      const cfg = await window.EM_CLOUD.detectConfig();
      if (cfg?.enabled) {
        return {
          cloud: true,
          localAi: { ollama: { available: false, models: [] }, lmStudio: { available: false } },
          tts: { localAvailable: false, engines: [] },
          asr: { localAvailable: false, engines: [] },
        };
      }
    }
    const res = await fetch("/api/voice/status", { cache: "no-store" });
    if (!res.ok) throw new Error(`Statut vocal indisponible (HTTP ${res.status})`);
    return res.json();
  }

  async function getTtsSettings() {
    const provider = (await EM_DB.getSetting("tts_provider", DEFAULT_TTS_PROVIDER)) || DEFAULT_TTS_PROVIDER;
    const voice = String((await EM_DB.getSetting("tts_voice", "")) || "").trim();
    const localModel = String((await EM_DB.getSetting("local_tts_model", "")) || "").trim();
    const localHttpUrl = String((await EM_DB.getSetting("local_tts_http_url", DEFAULT_LOCAL_TTS_HTTP_URL)) || DEFAULT_LOCAL_TTS_HTTP_URL).trim();
    const localHttpModel = String((await EM_DB.getSetting("local_tts_http_model", DEFAULT_LOCAL_TTS_HTTP_MODEL)) || DEFAULT_LOCAL_TTS_HTTP_MODEL).trim();
    const localHttpVoice = String((await EM_DB.getSetting("local_tts_http_voice", "")) || "").trim();
    const localHttpToken = String((await EM_DB.getSetting("local_tts_http_token", "")) || "").trim();
    const geminiModel = String((await EM_DB.getSetting("gemini_tts_model", DEFAULT_GEMINI_TTS_MODEL)) || DEFAULT_GEMINI_TTS_MODEL).trim();
    const geminiVoice = String((await EM_DB.getSetting("gemini_tts_voice", DEFAULT_GEMINI_TTS_VOICE)) || DEFAULT_GEMINI_TTS_VOICE).trim();
    const groqModel = String((await EM_DB.getSetting("groq_tts_model", DEFAULT_GROQ_TTS_MODEL)) || DEFAULT_GROQ_TTS_MODEL).trim();
    const groqVoice = String((await EM_DB.getSetting("groq_tts_voice", DEFAULT_GROQ_TTS_VOICE)) || DEFAULT_GROQ_TTS_VOICE).trim();
    return {
      provider,
      voice,
      localModel,
      localHttpUrl,
      localHttpModel,
      localHttpVoice,
      localHttpToken,
      geminiModel,
      geminiVoice,
      groqModel,
      groqVoice,
    };
  }

  async function getS2SSettings() {
    const provider = (await EM_DB.getSetting("s2s_provider", DEFAULT_S2S_PROVIDER)) || DEFAULT_S2S_PROVIDER;
    const geminiModel = String((await EM_DB.getSetting("gemini_s2s_model", DEFAULT_GEMINI_S2S_MODEL)) || DEFAULT_GEMINI_S2S_MODEL).trim();
    const geminiVoice = String((await EM_DB.getSetting("gemini_s2s_voice", DEFAULT_GEMINI_S2S_VOICE)) || DEFAULT_GEMINI_S2S_VOICE).trim();
    const asrEngine = String((await EM_DB.getSetting("oral_asr_engine", "browser")) || "browser").trim();
    return { provider, geminiModel, geminiVoice, asrEngine };
  }

  function isVoiceCloudMode() {
    return Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
  }

  async function synthesizeLocal({ text, lang = "fr-FR", voice = "", model = "", engine = "auto" }) {
    if (isVoiceCloudMode()) {
      throw new Error("TTS serveur local indisponible en mode cloud (utilise Navigateur, Gemini TTS ou Groq TTS).");
    }
    const res = await fetch("/api/tts/local", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, lang, voice, model, engine }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `TTS local indisponible (HTTP ${res.status})`);
    }
    return { audioBase64: data.audioBase64, mimeType: data.mimeType || "audio/wav", engine: data.engine || "local" };
  }

  async function synthesizeLocalOpenAiHttp({
    text,
    baseUrl = DEFAULT_LOCAL_TTS_HTTP_URL,
    model = DEFAULT_LOCAL_TTS_HTTP_MODEL,
    voice = "",
    token = "",
  }) {
    if (isVoiceCloudMode()) {
      throw new Error("TTS HTTP local (127.0.0.1) indisponible en mode cloud.");
    }
    const headers = { "content-type": "application/json" };
    if (token && String(token).trim()) {
      headers.authorization = `Bearer ${String(token).trim()}`;
    }
    const res = await fetch("/api/tts/local", {
      method: "POST",
      headers,
      body: JSON.stringify({
        engine: "openai-http",
        baseUrl: String(baseUrl || DEFAULT_LOCAL_TTS_HTTP_URL).trim(),
        model: String(model || DEFAULT_LOCAL_TTS_HTTP_MODEL).trim(),
        voice: String(voice || "").trim(),
        text,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.audioBase64) {
      throw new Error(data?.error?.message || `TTS HTTP local indisponible (HTTP ${res.status})`);
    }
    return { audioBase64: data.audioBase64, mimeType: data.mimeType || "audio/wav", engine: data.engine || "openai-http" };
  }

  async function synthesizeGemini({
    text,
    model = DEFAULT_GEMINI_TTS_MODEL,
    voiceName = DEFAULT_GEMINI_TTS_VOICE,
    timeoutMs = GEMINI_TTS_TIMEOUT_MS,
  }) {
    const apiKey = typeof global.EM_GEMINI?.geminiApiKey === "function" ? await global.EM_GEMINI.geminiApiKey() : "";
    if (!apiKey) throw new Error("Clé API Gemini requise pour Gemini TTS.");
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const hasAbort = typeof AbortController === "function";
    const controller = hasAbort ? new AbortController() : null;
    let timedOut = false;
    if (controller) {
      if (activeTtsAbort) {
        try { activeTtsAbort.abort(); } catch (_) { /* ignore */ }
      }
      activeTtsAbort = controller;
    }
    const timer = controller && Number(timeoutMs) > 0
      ? setTimeout(() => {
          timedOut = true;
          try { controller.abort(); } catch (_) { /* ignore */ }
        }, timeoutMs)
      : null;
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildGeminiTtsPayload({ text, voiceName })),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err) {
      if (timedOut) {
        const secs = Math.round((timeoutMs || GEMINI_TTS_TIMEOUT_MS) / 1000);
        throw new Error(`Gemini TTS a dépassé le délai (${secs} s).`);
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      if (activeTtsAbort === controller) activeTtsAbort = null;
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`Gemini TTS HTTP ${res.status} : ${errBody.slice(0, 220)}`);
    }
    const data = await res.json();
    const parts = data.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p) => p?.inlineData?.data);
    if (!audioPart) throw new Error("Gemini TTS n'a renvoyé aucun audio.");
    const mime = String(audioPart.inlineData.mimeType || "audio/pcm;rate=24000");
    if (/wav|mpeg|mp3|ogg/i.test(mime)) {
      return { audioBase64: audioPart.inlineData.data, mimeType: mime, engine: "gemini" };
    }
    const sampleRate = parseSampleRateFromMime(mime, 24000);
    return {
      audioBase64: pcm16Base64ToWavBase64(audioPart.inlineData.data, sampleRate, 1),
      mimeType: "audio/wav",
      engine: "gemini",
    };
  }

  async function synthesizeGroq({ text, model = DEFAULT_GROQ_TTS_MODEL, voice = DEFAULT_GROQ_TTS_VOICE }) {
    const apiKey = typeof global.EM_GROQ?.groqApiKey === "function" ? await global.EM_GROQ.groqApiKey() : "";
    if (!apiKey) throw new Error("Clé API Groq requise pour Groq TTS.");
    const maxLen = /orpheus/i.test(String(model || "")) ? 190 : 3500;
    const payloadText = String(text || "").trim().slice(0, maxLen);
    if (isVoiceCloudMode()) {
      const res = await fetch("https://api.groq.com/openai/v1/audio/speech", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, voice, input: payloadText, response_format: "wav" }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        let rawMsg = `Groq TTS HTTP ${res.status}`;
        try { const j = JSON.parse(errText); rawMsg = j?.error?.message || rawMsg; } catch (_) {}
        if (/terms acceptance/i.test(rawMsg)) {
          throw new Error(`Accepte les conditions du modèle sur console.groq.com/playground (${model}).`);
        }
        throw new Error(rawMsg);
      }
      const buf = await res.arrayBuffer();
      return {
        audioBase64: uint8ToBase64(new Uint8Array(buf)),
        mimeType: res.headers?.get?.("content-type") || "audio/wav",
        engine: "groq",
      };
    }
    const res = await fetch("/api/groq/tts", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, voice, input: payloadText, response_format: "wav" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.audioBase64) {
      const rawMsg = String(data?.error?.message || `Groq TTS HTTP ${res.status}`);
      if (/terms acceptance/i.test(rawMsg)) {
        throw new Error(`Accepte les conditions du modèle sur console.groq.com/playground (${model}).`);
      }
      throw new Error(rawMsg);
    }
    return { audioBase64: data.audioBase64, mimeType: data.mimeType || "audio/wav", engine: "groq" };
  }

  async function speakGroqChunked({ text, model, voice, onStart, onEnd, onError }) {
    const chunks = splitSpeechChunks(text, /orpheus/i.test(String(model || "")) ? 190 : 3500);
    if (!chunks.length) return { ok: false, engine: "groq", error: new Error("Rien à lire.") };
    const myGen = manualStopGeneration;
    let startedOnce = false;
    for (let i = 0; i < chunks.length; i++) {
      if (myGen !== manualStopGeneration) {
        return { ok: false, engine: "groq", canceled: true };
      }
      const audio = await synthesizeGroq({ text: chunks[i], model, voice });
      if (myGen !== manualStopGeneration) {
        return { ok: false, engine: "groq", canceled: true };
      }
      const isLast = i === chunks.length - 1;
      const played = await playBase64Audio(audio.audioBase64, audio.mimeType, {
        onStart: () => {
          if (!startedOnce) {
            startedOnce = true;
            onStart?.();
          }
        },
        onEnd: isLast ? onEnd : undefined,
        onError,
      });
      if (!played?.ok) return { ...played, engine: "groq" };
    }
    return { ok: true, engine: "groq" };
  }

  function speakBrowser({ text, lang = "fr-FR", voiceName = "", rate = 1, onStart, onEnd, onError }) {
    if (!hasBrowserTts()) {
      const err = new Error("Synthèse vocale du navigateur (speechSynthesis) indisponible.");
      onError?.(err);
      return Promise.resolve({ ok: false, engine: "browser", error: err });
    }
    const chunks = splitSpeechChunks(text, 220);
    if (!chunks.length) {
      return Promise.resolve({ ok: false, engine: "browser", error: new Error("Rien à lire.") });
    }
    const wasActive = Boolean(global.speechSynthesis.speaking || global.speechSynthesis.pending);
    stopSpeaking();
    const myGen = manualStopGeneration;
    const numRate = Number(rate);
    const safeRate = Number.isFinite(numRate) && numRate >= 0.5 && numRate <= 2 ? numRate : 1;
    const voices = Array.from(global.speechSynthesis.getVoices?.() || []);
    let chosenVoice = null;
    if (voiceName) chosenVoice = voices.find((v) => v.name === voiceName) || null;
    if (!chosenVoice) {
      const matching = listBrowserVoices(lang);
      if (matching.length) chosenVoice = matching[0];
    }

    return new Promise((resolve) => {
      let settled = false;
      let startedOnce = false;
      let index = 0;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (activeUtterance && myGen === manualStopGeneration) activeUtterance = null;
        resolve(result);
      };

      const speakNext = () => {
        if (settled) return;
        if (myGen !== manualStopGeneration) {
          finish({ ok: false, engine: "browser", canceled: true });
          return;
        }
        if (index >= chunks.length) {
          onEnd?.();
          finish({ ok: true, engine: "browser" });
          return;
        }
        const utter = new global.SpeechSynthesisUtterance(chunks[index++]);
        utter.lang = lang || "fr-FR";
        utter.rate = safeRate;
        if (chosenVoice) utter.voice = chosenVoice;
        activeUtterance = utter;
        utter.onstart = () => {
          if (myGen !== manualStopGeneration) return;
          if (!startedOnce) {
            startedOnce = true;
            onStart?.();
          }
        };
        utter.onend = () => {
          if (myGen !== manualStopGeneration) {
            finish({ ok: false, engine: "browser", canceled: true });
            return;
          }
          speakNext();
        };
        utter.onerror = (ev) => {
          if (myGen !== manualStopGeneration || isCancelledSpeechError(ev)) {
            finish({ ok: false, engine: "browser", canceled: true });
            return;
          }
          onError?.(ev);
          finish({ ok: false, engine: "browser", error: ev });
        };
        try {
          if (typeof global.speechSynthesis.resume === "function") global.speechSynthesis.resume();
        } catch (_) { /* ignore */ }
        global.speechSynthesis.speak(utter);
      };

      // Évite le bug Chromium où cancel() + speak() sur le même tick bloque silencieusement la synthèse
      if (wasActive) {
        setTimeout(speakNext, 60);
      } else {
        speakNext();
      }
    });
  }

  async function speak({
    text,
    lang = "fr-FR",
    provider = null,
    voice = null,
    model = null,
    rate = 1,
    fallbackToBrowser = true,
    onFallback = null,
    onStart,
    onEnd,
    onError,
  }) {
    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText) return { ok: false, error: new Error("Rien à lire.") };
    const cfg = await getTtsSettings();
    const chosen = provider || cfg.provider || DEFAULT_TTS_PROVIDER;
    if (chosen === "none") {
      return { ok: true, engine: "none", skipped: true };
    }
    const preSettingsGen = manualStopGeneration;
    if (chosen === "browser") {
      return speakBrowser({ text: cleanText, lang, voiceName: voice ?? cfg.voice, rate, onStart, onEnd, onError });
    }
    const mySpeakGen = preSettingsGen;
    const cacheModel = chosen === "gemini" ? (model ?? cfg.geminiModel) : (model ?? "");
    const cacheVoice = chosen === "gemini" ? (voice || cfg.geminiVoice) : (voice ?? cfg.voice ?? "");
    const cacheKey = `${chosen}|${cacheModel}|${cacheVoice}|${cleanText}`;
    if (chosen === "gemini" && ttsAudioCache.has(cacheKey)) {
      const cached = ttsAudioCache.get(cacheKey);
      const played = await playBase64Audio(cached.audioBase64, cached.mimeType, { onStart, onEnd, onError });
      return { ...played, engine: cached.engine, cached: true };
    }
    try {
      let audio;
      if (chosen === "local") {
        audio = await synthesizeLocal({
          text: cleanText,
          lang,
          voice: voice ?? cfg.voice,
          model: model ?? cfg.localModel,
        });
      } else if (chosen === "local-openai") {
        audio = await synthesizeLocalOpenAiHttp({
          text: cleanText,
          baseUrl: cfg.localHttpUrl,
          model: model || cfg.localHttpModel,
          voice: voice || cfg.localHttpVoice || cfg.voice,
          token: cfg.localHttpToken,
        });
      } else if (chosen === "gemini") {
        audio = await synthesizeGemini({
          text: cleanText,
          model: model ?? cfg.geminiModel,
          voiceName: voice || cfg.geminiVoice,
        });
        if (audio?.audioBase64) {
          if (ttsAudioCache.size >= TTS_AUDIO_CACHE_MAX) {
            const firstKey = ttsAudioCache.keys().next().value;
            if (firstKey !== undefined) ttsAudioCache.delete(firstKey);
          }
          ttsAudioCache.set(cacheKey, audio);
        }
      } else if (chosen === "groq") {
        return await speakGroqChunked({
          text: cleanText,
          model: model ?? cfg.groqModel,
          voice: voice || cfg.groqVoice,
          onStart,
          onEnd,
          onError,
        });
      } else {
        return speakBrowser({ text: cleanText, lang, voiceName: voice ?? cfg.voice, rate, onStart, onEnd, onError });
      }
      if (mySpeakGen !== manualStopGeneration) {
        return { ok: false, engine: audio.engine || chosen, canceled: true };
      }
      const played = await playBase64Audio(audio.audioBase64, audio.mimeType, { onStart, onEnd, onError });
      return { ...played, engine: audio.engine };
    } catch (err) {
      if (mySpeakGen !== manualStopGeneration) {
        return { ok: false, engine: chosen, canceled: true };
      }
      if (fallbackToBrowser && hasBrowserTts()) {
        onFallback?.({ from: chosen, to: "browser", error: err });
        if (typeof global.EM_COMMON?.toast === "function") {
          const is429 = /429|quota|rate limit/i.test(String(err?.message || ""));
          const reason = is429 ? " (quota 429 atteint)" : (err?.message ? ` (${String(err.message).slice(0, 90)})` : "");
          global.EM_COMMON.toast(`⚠️ TTS ${chosen} indisponible${reason} → repli voix navigateur`, 4200);
        }
        const fbRes = await speakBrowser({ text: cleanText, lang, voiceName: "", rate, onStart, onEnd, onError });
        return { ...fbRes, fallbackFrom: chosen, fellBackToBrowser: true };
      }
      onError?.(err);
      return { ok: false, engine: chosen, error: err };
    }
  }

  /**
   * Session Speech-to-Speech en streaming via Gemini Live WebSocket.
   */
  async function openGeminiS2SSession({
    model = null,
    voiceName = null,
    systemInstruction = "",
    language = "fr-FR",
    enableGoogleSearch = undefined,
    onSetupComplete,
    onUserTranscript,
    onUserInterimTranscript,
    onAssistantText,
    onAssistantAudio,
    onGroundingSources,
    onTurnComplete,
    onInterrupted,
    onError,
    onClose,
  } = {}) {
    const apiKey = typeof global.EM_GEMINI?.geminiApiKey === "function" ? await global.EM_GEMINI.geminiApiKey() : "";
    if (!apiKey) throw new Error("Clé API Gemini requise pour le Speech-to-Speech Gemini Live.");
    const cfg = await getS2SSettings();
    const targetModel = String(model || cfg.geminiModel || DEFAULT_GEMINI_S2S_MODEL).trim();
    const targetVoice = String(voiceName || cfg.geminiVoice || DEFAULT_GEMINI_S2S_VOICE).trim();
    const useSearch = enableGoogleSearch !== undefined
      ? Boolean(enableGoogleSearch)
      : Boolean(typeof global.EM_GEMINI?.geminiSearchGroundingEnabled === "function"
          ? await global.EM_GEMINI.geminiSearchGroundingEnabled()
          : false);
    const ws = new global.WebSocket(`${GEMINI_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`);
    let ready = false;
    let closedByClient = false;
    let msgChain = Promise.resolve();

    const decodeRawMessage = async (raw) => {
      if (typeof raw === "string") return raw;
      if (raw && typeof raw.text === "function") return raw.text();
      if (raw instanceof ArrayBuffer) return new TextDecoder("utf-8").decode(raw);
      if (ArrayBuffer.isView(raw)) return new TextDecoder("utf-8").decode(raw);
      return "";
    };

    ws.onopen = () => {
      try {
        ws.send(JSON.stringify(buildGeminiS2SSetupMessage({
          model: targetModel,
          voiceName: targetVoice,
          systemInstruction,
          enableGoogleSearch: useSearch,
          language,
        })));
      } catch (err) {
        onError?.(err);
      }
    };

    ws.onmessage = (event) => {
      msgChain = msgChain.then(async () => {
        try {
          const text = await decodeRawMessage(event.data);
          if (!text) return;
          const parsed = JSON.parse(text);
          for (const ev of extractGeminiS2SEvents(parsed)) {
            if (ev.type === "setupComplete") { ready = true; onSetupComplete?.({ model: targetModel, enableGoogleSearch: useSearch }); }
            else if (ev.type === "userInterimTranscript") onUserInterimTranscript?.(ev.text);
            else if (ev.type === "userTranscript") onUserTranscript?.(ev.text);
            else if (ev.type === "assistantText") onAssistantText?.(ev.text);
            else if (ev.type === "assistantAudio") onAssistantAudio?.(ev);
            else if (ev.type === "groundingSources") onGroundingSources?.(ev);
            else if (ev.type === "interrupted") onInterrupted?.();
            else if (ev.type === "turnComplete") onTurnComplete?.();
          }
        } catch (err) {
          onError?.(err);
        }
      });
    };

    ws.onerror = (err) => onError?.(err);
    ws.onclose = (ev) => onClose?.({ code: ev?.code, reason: ev?.reason, closedByClient, wasReady: ready });

    return {
      isReady: () => ready && ws.readyState === 1,
      sendPcmBase64(base64, sampleRate = 16000) {
        if (!ready || ws.readyState !== 1 || !base64) return false;
        ws.send(JSON.stringify({
          realtimeInput: { audio: { mimeType: `audio/pcm;rate=${sampleRate}`, data: base64 } },
        }));
        return true;
      },
      sendText(text) {
        if (!ready || ws.readyState !== 1 || !text) return false;
        ws.send(JSON.stringify({
          clientContent: { turns: [{ role: "user", parts: [{ text: String(text) }] }], turnComplete: true },
        }));
        return true;
      },
      close() {
        closedByClient = true;
        try { ws.close(); } catch (_) { /* ignore */ }
      },
    };
  }

  /**
   * Pipeline Speech-to-Speech universel : ASR (si audio fourni) → LLM → TTS.
   */
  async function runPipelineS2STurn({
    transcript = "",
    audioBase64 = "",
    audioMimeType = "audio/wav",
    asrEngine = "groq",
    ttsProvider = null,
    ttsVoice = null,
    ttsRate = 1,
    lang = "fr-FR",
    systemPrompt = "",
    messages = null,
    maxTokens = 600,
    onStage = null,
    onReplyText = null,
    onTtsFallback = null,
    onTtsStart = null,
    onTtsEnd = null,
    onTtsError = null,
  }) {
    let userText = String(transcript || "").trim();
    if (!userText && audioBase64) {
      onStage?.("asr");
      const asrRes = await global.EM_AI.transcribeAudioWithFallback({
        engine: asrEngine,
        base64: audioBase64,
        mimeType: audioMimeType,
        language: lang,
      });
      userText = String(asrRes?.text || "").trim();
      if (!userText) throw new Error("Aucune parole détectée dans l'enregistrement.");
    }
    onStage?.("llm", { userText });
    const llmRes = await global.EM_AI.callAI({
      system: systemPrompt,
      messages: messages || [{ role: "user", content: userText }],
      maxTokens,
      task: "chat",
    });
    const replyText = String(llmRes?.text || "").trim();
    // Affiche le texte immédiatement AVANT le démarrage de la lecture vocale
    onReplyText?.(replyText, { userText, model: llmRes?.model || "", provider: llmRes?.provider || "" });
    onStage?.("tts", { userText, replyText, model: llmRes?.model || "", provider: llmRes?.provider || "" });
    const ttsRes = await speak({
      text: replyText,
      lang,
      provider: ttsProvider,
      voice: ttsVoice,
      rate: ttsRate,
      fallbackToBrowser: true,
      onFallback: onTtsFallback,
      onStart: onTtsStart,
      onEnd: onTtsEnd,
      onError: onTtsError,
    });
    return {
      userText,
      replyText,
      provider: llmRes?.provider || "",
      model: llmRes?.model || "",
      ttsEngine: ttsRes?.engine || ttsProvider || DEFAULT_TTS_PROVIDER,
      ttsFallbackFrom: ttsRes?.fallbackFrom || null,
      ttsCanceled: Boolean(ttsRes?.canceled),
    };
  }

  global.EM_VOICE = {
    TTS_PROVIDERS,
    S2S_PROVIDERS,
    GEMINI_VOICES,
    DEFAULT_TTS_PROVIDER,
    DEFAULT_LOCAL_TTS_HTTP_URL,
    DEFAULT_LOCAL_TTS_HTTP_MODEL,
    DEFAULT_GEMINI_TTS_MODEL,
    DEFAULT_GEMINI_TTS_VOICE,
    GEMINI_TTS_MODELS,
    GEMINI_TTS_TIMEOUT_MS,
    DEFAULT_GROQ_TTS_MODEL,
    DEFAULT_GROQ_TTS_VOICE,
    DEFAULT_S2S_PROVIDER,
    DEFAULT_GEMINI_S2S_MODEL,
    DEFAULT_GEMINI_S2S_VOICE,
    GEMINI_S2S_MODELS,
    stripMarkdownForSpeech,
    splitSpeechChunks,
    pcm16BytesToWavBytes,
    pcm16Base64ToWavBase64,
    buildGeminiTtsPayload,
    buildGeminiS2SSetupMessage,
    extractGeminiS2SEvents,
    isCancelledSpeechError,
    scoreBrowserVoice,
    isRecommendedBrowserVoice,
    hasBrowserTts,
    listBrowserVoices,
    getVoiceStatus,
    getTtsSettings,
    getS2SSettings,
    synthesizeLocal,
    synthesizeLocalOpenAiHttp,
    synthesizeGemini,
    synthesizeGroq,
    playBase64Audio,
    speak,
    stopSpeaking,
    openGeminiS2SSession,
    runPipelineS2STurn,
  };
})(window);
