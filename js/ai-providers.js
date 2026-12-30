/* ============================================================
   EducMaths — sélecteur de fournisseur IA & chaîne de secours globale
   (Claude / Gemini / Mistral / NVIDIA NIM / Groq)

   Chaque fournisseur (js/claude-api.js, js/ai-gemini.js, js/ai-mistral.js,
   js/ai-nvidia.js, js/ai-groq.js) expose une fonction call*() avec la même
   signature : ({ system, messages, maxTokens }) -> { text, raw }.

   Chaîne de régression / bascule automatique inter-IA (`ai_auto_fallback`) :
   - Texte / résumés / QCM / chat : commence par le fournisseur sélectionné
     (qui applique déjà sa propre régression de modèles), puis bascule
     automatiquement vers les autres fournisseurs configurés (avec clé API)
     dans l'ordre optimal :
       • Standard : Gemini → Groq → NVIDIA NIM → Mistral → Claude
       • Avec PDF : Gemini → Mistral → Claude → Groq → NVIDIA NIM
   - Audio / dictée par tranches :
       Groq Whisper (2h/j gratuit) → Gemini Audio → NVIDIA Riva
   ============================================================ */

const AI_PROVIDERS = {
  claude: {
    label: "Claude (Anthropic)",
    capabilities: "Texte · PDF · Images",
    supportsPdf: true,
    hasKey: async () => (typeof window.EM_CLAUDE?.claudeApiKey === "function" ? Boolean(await window.EM_CLAUDE.claudeApiKey()) : false),
    getModel: async () => (typeof window.EM_CLAUDE?.claudeModel === "function" ? await window.EM_CLAUDE.claudeModel() : ""),
    call: (opts) => EM_CLAUDE.callClaude(opts),
  },
  gemini: {
    label: "Gemini (Google)",
    capabilities: "Texte · PDF · Images · Audio · Live",
    supportsPdf: true,
    hasKey: async () => (typeof window.EM_GEMINI?.geminiApiKey === "function" ? Boolean(await window.EM_GEMINI.geminiApiKey()) : false),
    getModel: async (task = "chat") => (typeof window.EM_GEMINI?.geminiModelForTask === "function" ? await window.EM_GEMINI.geminiModelForTask(task) : ""),
    call: (opts) => EM_GEMINI.callGemini(opts),
  },
  mistral: {
    label: "Mistral",
    capabilities: "Texte · PDF · Images",
    supportsPdf: true,
    hasKey: async () => (typeof window.EM_MISTRAL?.mistralApiKey === "function" ? Boolean(await window.EM_MISTRAL.mistralApiKey()) : false),
    getModel: async () => (typeof window.EM_MISTRAL?.mistralModel === "function" ? await window.EM_MISTRAL.mistralModel() : ""),
    call: (opts) => EM_MISTRAL.callMistral(opts),
  },
  nvidia: {
    label: "NVIDIA NIM",
    capabilities: "Texte · Vision · Audio (proxy local)",
    supportsPdf: false,
    hasKey: async () => (typeof window.EM_NVIDIA?.nvidiaApiKey === "function" ? Boolean(await window.EM_NVIDIA.nvidiaApiKey()) : false),
    getModel: async () => (typeof window.EM_NVIDIA?.nvidiaModel === "function" ? await window.EM_NVIDIA.nvidiaModel() : ""),
    call: (opts) => EM_NVIDIA.callNvidia(opts),
  },
  groq: {
    label: "Groq",
    capabilities: "Texte ultra-rapide · Vision · Whisper",
    supportsPdf: false,
    hasKey: async () => (typeof window.EM_GROQ?.groqApiKey === "function" ? Boolean(await window.EM_GROQ.groqApiKey()) : false),
    getModel: async () => (typeof window.EM_GROQ?.groqModel === "function" ? await window.EM_GROQ.groqModel() : ""),
    call: (opts) => EM_GROQ.callGroq(opts),
  },
  local: {
    label: "Local (Ollama / LM Studio)",
    capabilities: "100 % hors ligne (local)",
    supportsPdf: false,
    hasKey: async () => (
      typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()
        ? false
        : (typeof window.EM_LOCAL?.isLocalConfigured === "function" ? Boolean(await window.EM_LOCAL.isLocalConfigured()) : false)
    ),
    getModel: async () => (typeof window.EM_LOCAL?.localModel === "function" ? await window.EM_LOCAL.localModel() : ""),
    call: (opts) => EM_LOCAL.callLocal(opts),
  },
};

const DEFAULT_AI_PROVIDER = "gemini";
const DEFAULT_ENABLED_PROVIDERS = {
  gemini: true,
  groq: true,
  nvidia: true,
  mistral: false,
  claude: false,
  local: false,
};
const AI_FALLBACK_ORDER = ["gemini", "groq", "nvidia", "mistral", "claude", "local"];
const AI_PDF_FALLBACK_ORDER = ["gemini", "mistral", "claude", "groq", "nvidia", "local"];
const AUDIO_FALLBACK_ORDER = ["groq", "gemini", "nvidia", "local"];

const AUDIO_ENGINES = {
  groq: {
    label: "Groq Whisper",
    hasKey: async () => (typeof window.EM_GROQ?.groqApiKey === "function" ? Boolean(await window.EM_GROQ.groqApiKey()) : false),
    transcribe: (opts) => EM_GROQ.transcribeAudio(opts),
  },
  gemini: {
    label: "Gemini Audio",
    hasKey: async () => (typeof window.EM_GEMINI?.geminiApiKey === "function" ? Boolean(await window.EM_GEMINI.geminiApiKey()) : false),
    transcribe: (opts) => EM_GEMINI.transcribeAudio(opts),
  },
  nvidia: {
    label: "NVIDIA NIM",
    hasKey: async () => (
      typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()
        ? false
        : (typeof window.EM_NVIDIA?.nvidiaApiKey === "function" ? Boolean(await window.EM_NVIDIA.nvidiaApiKey()) : false)
    ),
    transcribe: (opts) => EM_NVIDIA.transcribeAudio(opts),
  },
  local: {
    label: "Whisper local",
    hasKey: async () => (
      typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()
        ? false
        : (typeof window.EM_LOCAL?.isLocalAsrEnabled === "function" ? Boolean(await window.EM_LOCAL.isLocalAsrEnabled()) : false)
    ),
    transcribe: (opts) => EM_LOCAL.transcribeAudioLocal(opts),
  },
};

async function getAIProvider() {
  return EM_DB.getSetting("ai_provider", DEFAULT_AI_PROVIDER);
}
async function setAIProvider(id) {
  return EM_DB.setSetting("ai_provider", id);
}
async function getEnabledProviders() {
  const stored = await EM_DB.getSetting("ai_enabled_providers", null);
  const localLegacy = await EM_DB.getSetting("local_ai_enabled", false);
  const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
  const result = {};
  for (const id of Object.keys(AI_PROVIDERS)) {
    if (id === "local" && isCloud) {
      result[id] = false;
    } else if (stored && typeof stored === "object" && Object.prototype.hasOwnProperty.call(stored, id)) {
      result[id] = Boolean(stored[id]);
    } else if (id === "local") {
      result[id] = Boolean(localLegacy);
    } else {
      result[id] = Boolean(DEFAULT_ENABLED_PROVIDERS[id]);
    }
  }
  return result;
}
async function isProviderEnabled(id) {
  if (!AI_PROVIDERS[id]) return false;
  const map = await getEnabledProviders();
  return Boolean(map[id]);
}
async function setEnabledProviders(map) {
  const current = await getEnabledProviders();
  const next = {};
  for (const id of Object.keys(AI_PROVIDERS)) {
    next[id] = map && Object.prototype.hasOwnProperty.call(map, id) ? Boolean(map[id]) : Boolean(current[id]);
  }
  await EM_DB.setSetting("ai_enabled_providers", next);
  if (Object.prototype.hasOwnProperty.call(next, "local")) {
    await EM_DB.setSetting("local_ai_enabled", next.local);
  }
  return next;
}
async function setProviderEnabled(id, enabled) {
  if (!AI_PROVIDERS[id]) return getEnabledProviders();
  return setEnabledProviders({ [id]: Boolean(enabled) });
}
async function getAutoFallbackEnabled() {
  return (await EM_DB.getSetting("ai_auto_fallback", true)) !== false;
}
async function setAutoFallbackEnabled(enabled) {
  return EM_DB.setSetting("ai_auto_fallback", Boolean(enabled));
}

async function describeActiveModel(task = "chat") {
  const requestedId = await getAIProvider();
  const providerId = AI_PROVIDERS[requestedId] ? requestedId : DEFAULT_AI_PROVIDER;
  const provider = AI_PROVIDERS[providerId];
  let model = "";
  try {
    model = typeof provider.getModel === "function" ? String((await provider.getModel(task)) || "").trim() : "";
  } catch (_) {
    model = "";
  }
  return {
    providerId,
    providerLabel: provider.label,
    model,
    label: model ? `${provider.label} · ${model}` : provider.label,
  };
}

function messagesHavePdf(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some(
    (m) => Array.isArray(m?.content) && m.content.some((block) => block && block.type === "document")
  );
}

function isRecoverableProviderError(err) {
  if (!err) return false;
  const status = Number(err.status);
  if (err.isRetryable) return true;
  if (status === 0 || status === 401 || status === 403 || status === 404 || status === 429 || status >= 500) {
    return true;
  }
  const msg = String(err.message || err);
  return /quota|rate|limit|exhaust|overloaded|503|429|injoignable|network|fetch|épuisé|indisponible|aucune clé|non installé|introuvable/i.test(msg);
}

function notifyFallback(message) {
  if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
    window.EM_COMMON.toast(message, 4500);
  }
}

async function callAI(opts) {
  const requestedId = opts?.preferredProvider && AI_PROVIDERS[opts.preferredProvider]
    ? opts.preferredProvider
    : await getAIProvider();
  const enabledMap = await getEnabledProviders();
  const baseOrder = messagesHavePdf(opts?.messages) ? AI_PDF_FALLBACK_ORDER : AI_FALLBACK_ORDER;
  let primaryId = AI_PROVIDERS[requestedId] ? requestedId : DEFAULT_AI_PROVIDER;
  if (!enabledMap[primaryId]) {
    const enabledFallback = baseOrder.find((id) => AI_PROVIDERS[id] && enabledMap[id]);
    if (!enabledFallback) {
      throw new Error("Aucun fournisseur IA activé. Active au moins un fournisseur (ex. Gemini, Groq ou NVIDIA) dans les Réglages.");
    }
    console.info(`[EducMaths IA] Fournisseur ${AI_PROVIDERS[primaryId]?.label || primaryId} désactivé → utilisation de ${AI_PROVIDERS[enabledFallback].label}`);
    primaryId = enabledFallback;
  }
  const primary = AI_PROVIDERS[primaryId];

  try {
    const res = await primary.call(opts);
    return res && typeof res === "object"
      ? { ...res, provider: primaryId, providerLabel: primary.label }
      : res;
  } catch (firstErr) {
    const autoFallback = await getAutoFallbackEnabled();
    if (!autoFallback || !isRecoverableProviderError(firstErr)) {
      throw firstErr;
    }

    const candidates = baseOrder.filter((id) => id !== primaryId && AI_PROVIDERS[id] && enabledMap[id]);
    let lastErr = firstErr;
    let triedAnyFallback = false;

    for (const candidateId of candidates) {
      const candidate = AI_PROVIDERS[candidateId];
      let configured = false;
      try {
        configured = await candidate.hasKey();
      } catch (_) {
        configured = false;
      }
      if (!configured) continue;

      triedAnyFallback = true;
      console.info(`[EducMaths IA] ↻ Bascule inter-IA : ${primary.label} → ${candidate.label} (${lastErr?.message || lastErr})`);
      try {
        const res = await candidate.call(opts);
        const targetLabel = res?.model ? `${candidate.label} (${res.model})` : candidate.label;
        notifyFallback(`⚠️ ${primary.label} indisponible → bascule auto sur ${targetLabel}`);
        return res && typeof res === "object"
          ? { ...res, provider: candidateId, providerLabel: candidate.label, fallbackFrom: primaryId }
          : res;
      } catch (fbErr) {
        console.warn(`[EducMaths IA] ✗ Échec bascule sur ${candidate.label} : ${fbErr?.message || fbErr}`);
        lastErr = fbErr;
        if (!isRecoverableProviderError(fbErr)) {
          throw fbErr;
        }
      }
    }

    throw triedAnyFallback ? lastErr : firstErr;
  }
}

/**
 * Retourne le meilleur moteur audio IA configuré (avec clé API et activé), en respectant
 * AUDIO_FALLBACK_ORDER (Groq Whisper → Gemini Audio → NVIDIA NIM).
 */
async function pickAvailableAudioEngine(exclude = []) {
  const excluded = new Set(exclude || []);
  const enabledMap = await getEnabledProviders();
  for (const id of AUDIO_FALLBACK_ORDER) {
    if (excluded.has(id)) continue;
    const engine = AUDIO_ENGINES[id];
    if (!engine || (AI_PROVIDERS[id] && !enabledMap[id])) continue;
    try {
      if (await engine.hasKey()) return id;
    } catch (_) { /* ignore */ }
  }
  return null;
}

/**
 * Transcrit un extrait audio en commençant par `engine`, puis en basculant
 * automatiquement sur les autres moteurs audio IA configurés si `ai_auto_fallback`
 * est activé (chaîne : Groq Whisper → Gemini Audio → NVIDIA NIM).
 */
async function transcribeAudioWithFallback({
  engine = "groq",
  base64 = "",
  mimeType = "audio/wav",
  getAudioPayload = null,
  language = "fr-FR",
  subjectName = "",
  courseTitle = "",
}) {
  const primaryId = AUDIO_ENGINES[engine] ? engine : AUDIO_FALLBACK_ORDER[0];
  const primary = AUDIO_ENGINES[primaryId];
  const payloadCache = new Map();
  const buildPayloadFor = async (engineId) => {
    const cleanDefaultMime = String(mimeType || "audio/wav").split(";")[0].trim() || "audio/wav";
    if (typeof getAudioPayload === "function") {
      if (!payloadCache.has(engineId)) {
        const resolved = await getAudioPayload(engineId);
        const cleanMime = String((resolved && resolved.mimeType) || cleanDefaultMime).split(";")[0].trim() || "audio/wav";
        payloadCache.set(engineId, {
          base64: (resolved && resolved.base64) || "",
          mimeType: cleanMime,
          language,
          subjectName,
          courseTitle,
        });
      }
      return payloadCache.get(engineId);
    }
    return { base64, mimeType: cleanDefaultMime, language, subjectName, courseTitle };
  };

  try {
    const payload = await buildPayloadFor(primaryId);
    const res = await primary.transcribe(payload);
    return { ...res, engine: primaryId, fallbackFrom: null };
  } catch (firstErr) {
    const autoFallback = await getAutoFallbackEnabled();
    if (!autoFallback || !isRecoverableProviderError(firstErr)) {
      throw firstErr;
    }

    const enabledMap = await getEnabledProviders();
    const candidates = AUDIO_FALLBACK_ORDER.filter((id) => id !== primaryId && AUDIO_ENGINES[id] && (!AI_PROVIDERS[id] || enabledMap[id]));
    let lastErr = firstErr;
    let triedAnyFallback = false;

    for (const candidateId of candidates) {
      const candidate = AUDIO_ENGINES[candidateId];
      let configured = false;
      try {
        configured = await candidate.hasKey();
      } catch (_) {
        configured = false;
      }
      if (!configured) continue;

      triedAnyFallback = true;
      try {
        const payload = await buildPayloadFor(candidateId);
        const res = await candidate.transcribe(payload);
        notifyFallback(`⚠️ ${primary.label} indisponible → dictée basculée sur ${candidate.label}`);
        return { ...res, engine: candidateId, fallbackFrom: primaryId };
      } catch (fbErr) {
        lastErr = fbErr;
        if (!isRecoverableProviderError(fbErr)) {
          throw fbErr;
        }
      }
    }

    throw triedAnyFallback ? lastErr : firstErr;
  }
}

async function generateSuggestions({ blocks = [], history = [], existing = [], count = 5, cacheKey = "ai-suggestions" } = {}) {
  const cleanedHistory = history
    .filter((item) => item && typeof item.text === "string" && item.text.trim())
    .slice(-10)
    .map((item) => item.text.trim());
  const prompt = `Retourne uniquement un tableau JSON de ${count} chaînes courtes, utiles et variées.
Chaque suggestion doit être une question en français directement applicable au contexte fourni.
Privilégie les questions sur les prochains cours, examens, TD, langues, vacances et révisions.
Ne reprends pas exactement les suggestions actuelles, évite les questions déjà posées et ne répète pas les mêmes formulations.
Suggestions actuelles : ${JSON.stringify(existing)}
Dernières questions demandées : ${JSON.stringify(cleanedHistory)}
Le tableau ne doit contenir aucune explication ni aucun bloc Markdown.`;
  const result = await callAI({
    system: "Tu génères des suggestions de questions pour un assistant pédagogique étudiant. Tu réponds uniquement en JSON.",
    messages: [{ role: "user", content: [...blocks, { type: "text", text: prompt }] }],
    maxTokens: 600,
    cacheKey,
  });
  const match = result.text.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    return parsed.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()).slice(0, count);
  } catch (_) {
    return [];
  }
}

window.EM_AI = {
  callAI,
  transcribeAudioWithFallback,
  pickAvailableAudioEngine,
  generateSuggestions,
  getAIProvider,
  setAIProvider,
  getEnabledProviders,
  isProviderEnabled,
  setEnabledProviders,
  setProviderEnabled,
  getAutoFallbackEnabled,
  setAutoFallbackEnabled,
  describeActiveModel,
  PROVIDERS: AI_PROVIDERS,
  AUDIO_ENGINES,
  DEFAULT_PROVIDER: DEFAULT_AI_PROVIDER,
  DEFAULT_ENABLED_PROVIDERS,
  FALLBACK_ORDER: AI_FALLBACK_ORDER,
  PDF_FALLBACK_ORDER: AI_PDF_FALLBACK_ORDER,
  AUDIO_FALLBACK_ORDER,
};
