/*
============================================================
   EducMaths — client Gemini (Google) : appel direct navigateur -> API Google

   ⚠️ Important : ta clé API est stockée UNIQUEMENT dans la base
   locale de ton navigateur (IndexedDB), sur ta machine. Elle n'est
   envoyée qu'à l'API officielle de Google (generativelanguage.googleapis.com)
   quand TU déclenches une action (chat, résumé, correction, test, planning).
============================================================
*/

// Modèles Gemini officiellement disponibles et optimisés pour la plateforme.
// Privilégie les modèles "-flash-lite" pour une latence minimale (< 2s) et une très faible
// exposition aux erreurs "503 High Demand", idéaux pour les requêtes interactives.
const GEMINI_DEFAULT_MODEL = "gemini-flash-lite-latest";
const GEMINI_DEFAULT_AUDIO_MODEL = "gemini-3.1-flash-lite";
const GEMINI_DEFAULT_HEAVY_MODEL = "gemini-3.6-flash";
const GEMINI_DEFAULT_SEARCH_MODEL = "gemini-3.5-flash-lite";
const GEMINI_DEFAULT_LIVE_MODEL = "gemini-transcribe-live-1";
const GEMINI_LIVE_FALLBACK_MODEL = "gemini-3.5-transcribe-live";
const GEMINI_LIVE_FALLBACK_CHAIN = [
  "gemini-transcribe-live-1",
  "gemini-3.5-transcribe-live",
];
const GEMINI_LIVE_WS_URL = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const GEMINI_LIVE_MODELS = [
  { id: "gemini-transcribe-live-1", label: "gemini-transcribe-live-1 (50K TPM, illimité/j — recommandé)" },
  { id: "gemini-3.5-transcribe-live", label: "gemini-3.5-transcribe-live (20K TPM, illimité/j)" },
];
const GEMINI_AUDIO_MODELS = [
  { id: "gemini-transcribe-1", label: "gemini-transcribe-1 (dédié transcription audio → texte)" },
  { id: "gemini-3.1-flash-lite", label: "gemini-3.1-flash-lite (léger & multimodal)" },
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (ultra-rapide)" },
];
const GEMINI_FALLBACK_CHAIN = [
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
];
const GEMINI_HEAVY_FALLBACK_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3-flash-preview",
];

function getGeminiFallbackChain(task = "chat", primaryModel = "") {
  if (task === "heavy" || isGeminiReasoningModel(primaryModel)) {
    return GEMINI_HEAVY_FALLBACK_CHAIN;
  }
  return GEMINI_FALLBACK_CHAIN;
}

const GEMINI_AVAILABLE_MODELS = [
  { id: "gemini-flash-lite-latest", label: "gemini-flash-lite-latest (recommandé — ultra-rapide & faible demande)" },
  { id: "gemini-3.1-flash-lite", label: "gemini-3.1-flash-lite (le plus rapide — ~0,3 s, 500 req/j)" },
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (ultra-rapide, 500 req/j)" },
  { id: "gemini-3-flash-preview", label: "gemini-3-flash-preview (rapide & polyvalent — ~1 s)" },
  { id: "gemini-3.5-flash", label: "gemini-3.5-flash (équilibré & raisonnement)" },
  { id: "gemini-3.7-flash", label: "gemini-3.7-flash (récent & multimodal)" },
  { id: "gemini-3.6-flash", label: "gemini-3.6-flash (raisonnement étendu, 20 req/j)" },
  { id: "gemini-4-hydrogen", label: "gemini-4-hydrogen (raisonnement avancé, 20 req/j)" },
];

function geminiFriendlyMessage(status, detail) {
  const msg = String(detail || "");
  if (status === 503 || /high demand|overloaded|unavailable/i.test(msg)) {
    return "Le modèle Gemini est temporairement surchargé (503 High Demand). Utilise le bouton 'Réessayer' ci-dessous ou choisis un modèle plus léger comme 'gemini-flash-lite-latest' dans les Réglages.";
  }
  if (status === 429 || /quota|rate limit|resource exhausted/i.test(msg)) {
    return "Le quota ou la limite de requêtes Gemini est atteint (429 Rate Limit). Attends quelques secondes puis clique sur 'Réessayer'.";
  }
  if (status >= 500) return "Le service Gemini rencontre une erreur temporaire. Réessaie dans quelques instants.";
  if (status === 400 && /api key not valid|api_key_invalid/i.test(msg)) {
    return "La clé API Gemini est invalide. Vérifie-la dans les Réglages, puis réessaie.";
  }
  if (status === 403) {
    return "La clé API Gemini est refusée (droits insuffisants ou clé désactivée). Vérifie-la dans les Réglages.";
  }
  if (status === 404 || /not found|no longer available/i.test(msg)) {
    return "Le modèle Gemini sélectionné est introuvable ou obsolète. Choisis un autre modèle dans les Réglages (ex. gemini-flash-lite-latest), puis réessaie.";
  }
  if (/unable to process input|empty, corrupted, or malformed/i.test(msg)) {
    return "Le fichier ou média envoyé à Gemini est vide, introuvable ou corrompu (ce n'est pas un problème de clé API). Vérifie que le fichier du cours existe bien sur disque, puis réessaie.";
  }
  if (/network|fetch|failed to fetch|hors-ligne|connexion|réseau/i.test(msg)) {
    return "Le service Gemini n’est pas joignable pour le moment : vérifie ta connexion internet, puis réessaie.";
  }
  return "Une erreur est survenue avec Gemini. Vérifie ta clé API et ton modèle dans les Réglages, puis réessaie.";
}

async function geminiApiKey() {
  const stored = await EM_DB.getSetting("gemini_api_key", "");
  if (stored) return stored;
  const fallback = window.EM_DEFAULT_KEYS?.gemini || "";
  if (fallback) await EM_DB.setSetting("gemini_api_key", fallback);
  return fallback;
}
async function geminiModel() {
  const stored = await EM_DB.getSetting("gemini_model", "");
  // Migre automatiquement les anciens modèles par défaut ou retirés (404 / EOL)
  if (
    !stored ||
    stored === "gemini-3.6-flash" ||
    stored === "gemini-2.0-flash" ||
    stored === "gemini-2.5-flash" ||
    stored === "gemini-2.5-flash-lite"
  ) {
    return GEMINI_DEFAULT_MODEL;
  }
  return stored;
}
async function geminiModelForTask(task = "chat") {
  if (task === "audio") {
    const audioModel = await EM_DB.getSetting("gemini_audio_model", GEMINI_DEFAULT_AUDIO_MODEL);
    if (audioModel && String(audioModel).trim()) return String(audioModel).trim();
    return geminiModel();
  }
  if (task === "heavy") {
    const heavyModel = await EM_DB.getSetting("gemini_heavy_model", "");
    if (heavyModel && String(heavyModel).trim()) return String(heavyModel).trim();
  }
  return geminiModel();
}
async function geminiAutoFallbackEnabled() {
  const val = await EM_DB.getSetting("gemini_auto_fallback", true);
  return val !== false;
}
async function geminiSearchGroundingEnabled() {
  return Boolean(await EM_DB.getSetting("gemini_search_grounding", false));
}

function isSafeWebUrl(raw) {
  const s = String(raw || "").trim();
  return /^https?:\/\//i.test(s);
}

function extractGeminiGroundingSources(data) {
  const meta = data?.candidates?.[0]?.groundingMetadata || data?.serverContent?.groundingMetadata || null;
  if (!meta || typeof meta !== "object") return { webSources: [], searchQueries: [] };
  const chunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
  const seen = new Set();
  const webSources = [];
  for (const ch of chunks) {
    const web = ch?.web;
    const uri = String(web?.uri || "").trim();
    if (!isSafeWebUrl(uri) || seen.has(uri)) continue;
    seen.add(uri);
    let fallbackTitle = uri;
    try { fallbackTitle = new URL(uri).hostname.replace(/^www\./i, ""); } catch (_) { /* ignore */ }
    webSources.push({
      title: String(web?.title || fallbackTitle).trim().slice(0, 120),
      uri,
    });
    if (webSources.length >= 8) break;
  }
  const searchQueries = Array.isArray(meta.webSearchQueries)
    ? meta.webSearchQueries.map((q) => String(q || "").trim()).filter(Boolean).slice(0, 6)
    : [];
  return { webSources, searchQueries };
}

function renderWebSourcesElement(webSources, searchQueries = []) {
  if (typeof document === "undefined" || !Array.isArray(webSources) || !webSources.length) return null;
  const safeSources = webSources.filter((s) => s && isSafeWebUrl(s.uri));
  if (!safeSources.length) return null;
  const details = document.createElement("details");
  details.className = "rag-sources web-grounding-sources";
  const summary = document.createElement("summary");
  summary.textContent = `🌐 Sources Google Search (${safeSources.length})`;
  details.appendChild(summary);
  if (Array.isArray(searchQueries) && searchQueries.length) {
    const qDiv = document.createElement("div");
    qDiv.className = "web-grounding-queries";
    qDiv.textContent = `Requêtes : ${searchQueries.join(" · ")}`;
    details.appendChild(qDiv);
  }
  const list = document.createElement("div");
  list.className = "rag-sources-list";
  for (const src of safeSources) {
    const a = document.createElement("a");
    a.className = "rag-source-chip";
    a.href = src.uri;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.title = src.uri;
    a.textContent = src.title || src.uri;
    list.appendChild(a);
  }
  details.appendChild(list);
  return details;
}

function isSearchGroundingUnsupportedOrQuotaErr(err) {
  const status = Number(err?.status || 0);
  const msg = String(err?.message || "");
  if (status === 429 && /grounding|search/i.test(msg)) return true;
  if ((status === 400 || status === 403 || status === 429) && /google[_\s]?search|grounding|tool|not supported|quota/i.test(msg)) return true;
  return false;
}

/* Traduit un bloc de contenu (même format que pour Claude : text/image/document en
   base64) vers le format "part" attendu par l'API Gemini. */
function blockToGeminiPart(block) {
  if (typeof block === "string") return { text: block };
  if (block.type === "text") return { text: block.text };
  if (block.type === "image" || block.type === "document" || block.type === "audio") {
    return { inlineData: { mimeType: block.source.media_type, data: block.source.data } };
  }
  return { text: JSON.stringify(block) };
}

/**
 * Appelle l'API Gemini (generateContent), avec la même signature que callClaude.
 *
 * NOTE IMPORTANTE SUR LA GESTION D'ERREUR :
 * Au lieu de faire des tentatives automatiques espacées par des pauses silencieuses qui bloquent
 * l'interface pendant des dizaines de secondes lors de saturations (503/429), la requête échoue
 * immédiatement avec un message clair. L'interface affiche l'échec et propose un bouton "Réessayer"
 * pour relancer le même prompt instantanément d'un simple clic.
 *
 * @param {Object} opts
 * @param {string} [opts.system]
 * @param {Array} opts.messages - [{role:'user'|'assistant', content: string | Array<block>}]
 * @param {number} [opts.maxTokens]
 */
const GEMINI_REQUEST_TIMEOUT_MS = 90000;
const GEMINI_LIGHT_TIMEOUT_MS = 30000;
const GEMINI_MODEL_COOLDOWN_MS = 10 * 60 * 1000;
const GEMINI_RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;
const GEMINI_DAILY_QUOTA_COOLDOWN_MS = 60 * 60 * 1000;
const GEMINI_TIMEOUT_COOLDOWN_MS = 5 * 60 * 1000;
const modelCooldowns = new Map();

function cooldownDurationForError(err) {
  const status = Number(err?.status || 0);
  const msg = String(err?.message || "");
  if (status === 429) {
    if (/per\s*day|daily|rpd|requestsperday/i.test(msg)) return GEMINI_DAILY_QUOTA_COOLDOWN_MS;
    return GEMINI_RATE_LIMIT_COOLDOWN_MS;
  }
  if (status === 408) return GEMINI_TIMEOUT_COOLDOWN_MS;
  if (status === 503) return GEMINI_MODEL_COOLDOWN_MS;
  return 0;
}

function isModelInCooldown(model, now = Date.now()) {
  const until = modelCooldowns.get(model);
  if (!until) return false;
  if (now >= until) {
    modelCooldowns.delete(model);
    return false;
  }
  return true;
}

function markModelCooldown(model, durationMs = GEMINI_MODEL_COOLDOWN_MS, now = Date.now()) {
  if (!model || !(durationMs > 0)) return;
  modelCooldowns.set(model, now + durationMs);
}

function clearModelCooldowns() {
  modelCooldowns.clear();
}

function resolveTimeoutMs(model, task, explicitTimeoutMs) {
  if (explicitTimeoutMs !== undefined && explicitTimeoutMs !== null) return explicitTimeoutMs;
  if (task === "heavy" || isGeminiReasoningModel(model)) return GEMINI_REQUEST_TIMEOUT_MS;
  return GEMINI_LIGHT_TIMEOUT_MS;
}

async function requestGeminiOnce(apiKey, model, body, { timeoutMs = GEMINI_REQUEST_TIMEOUT_MS } = {}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const startedAt = Date.now();
  const hasAbort = typeof AbortController === "function" && Number(timeoutMs) > 0;
  const controller = hasAbort ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch (_) { /* ignore */ }
      }, timeoutMs)
    : null;

  console.info(`[EducMaths IA] → Gemini (${model}) : envoi de la requête…`);

  let res;
  try {
    const fetchOpts = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    };
    if (controller) fetchOpts.signal = controller.signal;
    res = await fetch(url, fetchOpts);
  } catch (networkErr) {
    if (timer) clearTimeout(timer);
    if (timedOut || networkErr?.name === "AbortError") {
      const secs = Math.round((timeoutMs || GEMINI_REQUEST_TIMEOUT_MS) / 1000);
      console.warn(`[EducMaths IA] ⏱ Gemini (${model}) : délai dépassé après ${secs} s.`);
      const err = new Error(`Délai dépassé (${secs} s) sur Gemini (${model}).`);
      err.status = 408;
      err.isRetryable = true;
      throw err;
    }
    console.warn(`[EducMaths IA] ✗ Gemini (${model}) : erreur réseau (${networkErr.message})`);
    const friendly = geminiFriendlyMessage(0, networkErr.message);
    const err = new Error(friendly + " (Détail : " + networkErr.message + ")");
    err.status = 0;
    err.isRetryable = true;
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!res.ok) {
    let rawDetail = "";
    try {
      rawDetail = await res.text();
    } catch (_) {
      rawDetail = res.statusText || "Réponse d'erreur illisible";
    }
    let detail = rawDetail;
    try { const j = JSON.parse(rawDetail); detail = j.error?.message || rawDetail; } catch (_) {}
    console.warn(`[EducMaths IA] ✗ Gemini (${model}) : HTTP ${res.status} — ${detail}`);
    const friendly = geminiFriendlyMessage(res.status, detail);
    const err = new Error(friendly + " (Détail : " + detail + ")");
    err.status = res.status;
    err.isRetryable = res.status === 503 || res.status === 429 || res.status >= 500;
    throw err;
  }

  const data = await res.json();
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  const parts = data.candidates?.[0]?.content?.parts || [];
  const finishReason = data.candidates?.[0]?.finishReason || "";
  const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("\n");
  if (!text.trim()) {
    console.warn(`[EducMaths IA] ✗ Gemini (${model}) : réponse vide après ${elapsedSec} s (${finishReason || "sans raison"}).`);
    if (finishReason === "MAX_TOKENS") {
      const err = new Error("Le modèle a épuisé sa limite de tokens pendant le raisonnement avant d'écrire la réponse. Réessaie ou choisis un modèle Flash dans les Réglages.");
      err.status = 422;
      err.isRetryable = false;
      throw err;
    }
    const err = new Error("Le modèle Gemini a renvoyé une réponse vide" + (finishReason ? " (" + finishReason + ")" : "") + ".");
    err.status = 502;
    err.isRetryable = true;
    throw err;
  }
  const usage = data.usageMetadata || {};
  const tokenInfo = (usage.thoughtsTokenCount || usage.candidatesTokenCount)
    ? ` [sortie: ${usage.candidatesTokenCount ?? "?"} tok., réflexion: ${usage.thoughtsTokenCount ?? 0} tok.]`
    : "";
  if (finishReason === "MAX_TOKENS") {
    console.warn(`[EducMaths IA] ⚠ Gemini (${model}) : réponse tronquée (MAX_TOKENS) après ${elapsedSec} s (${text.length} car.)${tokenInfo}.`);
  } else {
    console.info(`[EducMaths IA] ✓ Gemini (${model}) : réponse reçue en ${elapsedSec} s (${text.length} car.)${tokenInfo}.`);
  }
  const grounding = extractGeminiGroundingSources(data);
  return {
    text,
    raw: data,
    model,
    truncated: finishReason === "MAX_TOKENS",
    ...(grounding.webSources.length ? { webSources: grounding.webSources } : {}),
    ...(grounding.searchQueries.length ? { searchQueries: grounding.searchQueries } : {}),
  };
}

function isGeminiReasoningModel(model) {
  return /hydrogen|pro|3\.6-flash|3\.7-flash/i.test(String(model || ""));
}

/**
 * Appelle l'API Gemini (generateContent), avec routage par tâche, Google Search Grounding optionnel
 * et bascule auto sur 503/429.
 */
async function callGemini({
  system,
  messages,
  maxTokens = 2048,
  task = "chat",
  modelOverride = null,
  preferredModel = null,
  timeoutMs = undefined,
  useSearchGrounding = false,
}) {
  const apiKey = await geminiApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Gemini configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const primaryModel = modelOverride || preferredModel || await geminiModelForTask(task);
  const autoFallback = !modelOverride && await geminiAutoFallbackEnabled();
  const fallbackChain = getGeminiFallbackChain(task, primaryModel);
  const wantSearch = Boolean(useSearchGrounding);

  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: Array.isArray(m.content) ? m.content.map(blockToGeminiPart) : [{ text: m.content }],
  }));

  // Les modèles de raisonnement Gemini (ex. gemini-4-hydrogen, gemini-3.6-flash, pro)
  // décomptent les tokens de réflexion interne (thought) dans maxOutputTokens.
  // Pour les tâches lourdes (mise en forme, résumé), on réserve un budget plus large
  // afin d'éviter les troncatures MAX_TOKENS et le découpage récursif en cascade.
  const effectiveMaxTokens = (model) => {
    const base = Number(maxTokens) || 2048;
    if (isGeminiReasoningModel(model) && base >= 2000) {
      return Math.max(base, 32768);
    }
    if (task === "heavy" && base >= 4000) {
      return Math.max(base, 16384);
    }
    return base;
  };
  const buildBody = (model, withSearch = wantSearch) => {
    const b = { contents, generationConfig: { maxOutputTokens: effectiveMaxTokens(model) } };
    if (system) b.systemInstruction = { parts: [{ text: system }] };
    if (withSearch) b.tools = [{ googleSearch: {} }];
    return b;
  };
  const reqOptsFor = (model) => ({ timeoutMs: resolveTimeoutMs(model, task, timeoutMs) });

  const callWithSearchFallback = async (model) => {
    try {
      return await requestGeminiOnce(apiKey, model, buildBody(model, wantSearch), reqOptsFor(model));
    } catch (err) {
      if (!wantSearch || !isSearchGroundingUnsupportedOrQuotaErr(err)) throw err;
      // Sur les paliers où Gemini 3+ n'a pas de quota Search Grounding (0/0), bascule sur gemini-2.5-flash (1.5K/j)
      if (model !== GEMINI_DEFAULT_SEARCH_MODEL) {
        console.info(`[EducMaths IA] ↻ Search Grounding indisponible sur ${model} → tentative via ${GEMINI_DEFAULT_SEARCH_MODEL}`);
        try {
          const searchRes = await requestGeminiOnce(
            apiKey,
            GEMINI_DEFAULT_SEARCH_MODEL,
            buildBody(GEMINI_DEFAULT_SEARCH_MODEL, true),
            reqOptsFor(GEMINI_DEFAULT_SEARCH_MODEL)
          );
          if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
            window.EM_COMMON.toast(`🌐 Search Grounding via ${GEMINI_DEFAULT_SEARCH_MODEL} (quota 1.5K/j)`, 3500);
          }
          return searchRes;
        } catch (searchErr) {
          if (!isSearchGroundingUnsupportedOrQuotaErr(searchErr) && searchErr.status !== 404) throw searchErr;
        }
      }
      console.warn(`[EducMaths IA] ⚠ Search Grounding indisponible — réponse sans recherche web.`);
      if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
        window.EM_COMMON.toast("⚠️ Recherche Google indisponible sur ce modèle/quota → réponse sans web", 4000);
      }
      return await requestGeminiOnce(apiKey, model, buildBody(model, false), reqOptsFor(model));
    }
  };

  // Disjoncteur temporaire : évite de retenter un modèle récemment saturé (503 / 429 / 408)
  // sur chaque bloc suivant d'une mise en forme longue.
  if (autoFallback && isModelInCooldown(primaryModel)) {
    const triedCooldown = new Set([primaryModel]);
    let lastCdErr = null;
    for (const fallbackModel of fallbackChain) {
      if (triedCooldown.has(fallbackModel) || isModelInCooldown(fallbackModel)) continue;
      triedCooldown.add(fallbackModel);
      console.info(`[EducMaths IA] ↻ Modèle en pause temporaire (503/429/408 récent) : ${primaryModel} → ${fallbackModel}`);
      try {
        const cdRes = await callWithSearchFallback(fallbackModel);
        return cdRes && typeof cdRes === "object"
          ? { ...cdRes, fallbackFromModel: primaryModel }
          : cdRes;
      } catch (cdErr) {
        lastCdErr = cdErr;
        const cdMs = cooldownDurationForError(cdErr);
        if (cdMs > 0) markModelCooldown(fallbackModel, cdMs);
        if (cdErr.status !== 503 && cdErr.status !== 429 && cdErr.status !== 404 && cdErr.status !== 408) {
          throw cdErr;
        }
      }
    }
    if (lastCdErr) throw lastCdErr;
  }

  try {
    return await callWithSearchFallback(primaryModel);
  } catch (firstErr) {
    if (!autoFallback || (firstErr.status !== 503 && firstErr.status !== 429 && firstErr.status !== 408)) {
      throw firstErr;
    }

    let lastErr = firstErr;
    const firstCooldownMs = cooldownDurationForError(firstErr);
    // Pour les modèles légers uniquement, 1 nouvelle tentative rapide sur 503 avant bascule.
    // Sur les modèles lourds / de raisonnement (ex. gemini-4-hydrogen), bascule immédiate
    // pour éviter les doubles 503 et les attentes inutiles sur les longues mises en forme.
    if (firstErr.status === 503 && !isGeminiReasoningModel(primaryModel)) {
      await new Promise((resolve) => setTimeout(resolve, 900));
      try {
        return await callWithSearchFallback(primaryModel);
      } catch (retryErr) {
        lastErr = retryErr;
        const retryCdMs = cooldownDurationForError(retryErr);
        if (retryCdMs > 0) markModelCooldown(primaryModel, retryCdMs);
        if (retryErr.status !== 503 && retryErr.status !== 429 && retryErr.status !== 408) throw retryErr;
      }
    } else if (firstCooldownMs > 0) {
      markModelCooldown(primaryModel, firstCooldownMs);
    }

    const tried = new Set([primaryModel]);
    for (const fallbackModel of fallbackChain) {
      if (tried.has(fallbackModel) || isModelInCooldown(fallbackModel)) continue;
      tried.add(fallbackModel);
      console.info(`[EducMaths IA] ↻ Bascule intra-Gemini : ${primaryModel} → ${fallbackModel} (${lastErr.status})`);
      try {
        const result = await callWithSearchFallback(fallbackModel);
        if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
          window.EM_COMMON.toast(`⚠️ ${primaryModel} indisponible (${lastErr.status}) → réponse via ${fallbackModel}`, 4500);
        }
        return result && typeof result === "object"
          ? { ...result, fallbackFromModel: primaryModel }
          : result;
      } catch (fbErr) {
        lastErr = fbErr;
        const fbCdMs = cooldownDurationForError(fbErr);
        if (fbCdMs > 0) markModelCooldown(fallbackModel, fbCdMs);
        if (fbErr.status !== 503 && fbErr.status !== 429 && fbErr.status !== 404 && fbErr.status !== 408) {
          throw fbErr;
        }
      }
    }
    throw lastErr;
  }
}

/**
 * Transcrit un extrait audio (WAV/WebM/MP3 en base64) via Gemini multimodal.
 */
async function transcribeAudio({ base64, mimeType = "audio/wav", language = "fr-FR", subjectName = "", courseTitle = "" }) {
  if (!base64) return { text: "", raw: null };
  const langLabel = language.startsWith("en") ? "anglais" : language.startsWith("ar") ? "arabe" : "français";
  const contextLine = subjectName || courseTitle
    ? `Domaine : "${courseTitle || ""}" (${subjectName || ""}). `
    : "";
  const res = await callGemini({
    task: "audio",
    timeoutMs: 60000,
    system:
      `Tu es un transcripteur audio fidèle. ${contextLine}` +
      `Transcris UNIQUEMENT la voix humaine réellement prononcée en ${langLabel} (garde les termes techniques ou formules prononcées ` +
      `en notation lisible comme ln(x + 2) * 45, exp(2), ax + b). ` +
      `N'ajoute aucun commentaire, aucun préambule et n'invente JAMAIS d'exemple ni de phrase du cours si aucune voix humaine claire n'est entendue. ` +
      `S'il n'y a que du silence, un souffle ou du bruit, renvoie STRICTEMENT une chaîne vide.`,
    messages: [{
      role: "user",
      content: [
        { type: "audio", source: { type: "base64", media_type: mimeType, data: base64 } },
        { type: "text", text: "Transcris uniquement la parole audible dans cet extrait. Si c'est silencieux, ne réponds rien." },
      ],
    }],
    maxTokens: 1024,
  });
  return { text: (res.text || "").trim(), raw: res.raw };
}

function buildLiveTranscribeSetupMessage({
  model = GEMINI_DEFAULT_LIVE_MODEL,
  mode = "smart",
  includeVadConfig = true,
  vadConfig = null,
} = {}) {
  const cleanModel = String(model || GEMINI_DEFAULT_LIVE_MODEL).trim() || GEMINI_DEFAULT_LIVE_MODEL;
  const normalizedModel = cleanModel.startsWith("models/") ? cleanModel : `models/${cleanModel}`;
  const cleanMode = mode === "verbatim" ? "verbatim" : "smart";
  const setup = {
    model: normalizedModel,
    generationConfig: {
      responseModalities: ["TEXT"],
    },
    inputAudioTranscription: {
      mode: cleanMode,
    },
  };
  if (includeVadConfig) {
    setup.realtimeInputConfig = {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: "START_SENSITIVITY_HIGH",
        endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
        prefixPaddingMs: 300,
        silenceDurationMs: 600,
        ...(vadConfig && typeof vadConfig === "object" ? vadConfig : {}),
      },
    };
  }
  return { setup };
}

function buildLiveAudioChunkMessage(pcmBase64, sampleRate = 16000) {
  return {
    realtimeInput: {
      audio: {
        data: String(pcmBase64 || ""),
        mimeType: `audio/pcm;rate=${Number(sampleRate) || 16000}`,
      },
    },
  };
}

function buildLiveAudioStreamEndMessage() {
  return {
    realtimeInput: {
      audioStreamEnd: true,
    },
  };
}

function parseLiveTranscribeMessage(payload) {
  let obj = payload;
  if (typeof payload === "string") {
    const trimmed = payload.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch (_) {
      return null;
    }
  }
  if (!obj || typeof obj !== "object") return null;

  if (obj.setupComplete !== undefined) {
    return { type: "setupComplete" };
  }
  if (obj.goAway) {
    return { type: "goAway", timeLeft: String(obj.goAway.timeLeft || "") };
  }
  if (obj.serverContent) {
    const sc = obj.serverContent;
    const interimText = String(sc.interimInputTranscription?.text || "");
    const finalText = String(sc.inputTranscription?.text || "");
    let modelText = "";
    if (!interimText && !finalText && Array.isArray(sc.modelTurn?.parts)) {
      modelText = sc.modelTurn.parts
        .filter((p) => p && p.text && !p.thought)
        .map((p) => p.text)
        .join("");
    }
    return {
      type: "content",
      interimText,
      finalText,
      modelText,
      turnComplete: Boolean(sc.turnComplete),
    };
  }
  return null;
}

async function decodeLiveWsPayload(raw) {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw.text === "function") return await raw.text();
  if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
    return new TextDecoder().decode(raw);
  }
  return "";
}

function classifyLiveCloseReason(code, reason = "") {
  const numCode = Number(code) || 0;
  const msg = String(reason || "");
  if (/quota|rate.?limit|resource.?exhausted|429|too many/i.test(msg)) {
    return "quota";
  }
  if (numCode === 1008 && /inactivity/i.test(msg)) {
    return "inactivity";
  }
  if (numCode === 1011 || numCode === 1013 || /503|overloaded|high demand|unavailable|internal/i.test(msg)) {
    return "overloaded";
  }
  if (numCode === 1007 || numCode === 1008 || /not found|unsupported|invalid/i.test(msg)) {
    return "unavailable";
  }
  return "transient";
}

function pickNextLiveFallbackModel(currentModel, triedModels = []) {
  const tried = new Set([...(Array.isArray(triedModels) ? triedModels : []), currentModel].filter(Boolean));
  for (const candidate of GEMINI_LIVE_FALLBACK_CHAIN) {
    if (!tried.has(candidate)) return candidate;
  }
  return null;
}

/**
 * Ouvre une session WebSocket bidirectionnelle Gemini Live Transcribe (v1beta BidiGenerateContent).
 */
async function openLiveTranscribeSession(options = {}) {
  const {
    model,
    mode,
    includeVadConfig = true,
    vadConfig = null,
    onSetupComplete,
    onInterim,
    onFinal,
    onGoAway,
    onError,
    onClose,
    WebSocketImpl,
  } = options;

  const apiKey = await geminiApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Gemini configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const resolvedModel = String(
    model || (await EM_DB.getSetting("gemini_live_model", GEMINI_DEFAULT_LIVE_MODEL)) || GEMINI_DEFAULT_LIVE_MODEL
  ).trim();
  const resolvedMode = String(
    mode || (await EM_DB.getSetting("gemini_live_mode", "smart")) || "smart"
  ).trim();

  const WS = WebSocketImpl || (typeof globalThis !== "undefined" ? globalThis.WebSocket : undefined);
  if (typeof WS !== "function") {
    throw new Error("WebSocket non supporté par cet environnement.");
  }

  const wsUrl = `${GEMINI_LIVE_WS_URL}?key=${encodeURIComponent(apiKey)}`;
  const ws = new WS(wsUrl);
  let ready = false;
  let wasSetupComplete = false;
  let closed = false;
  let closedByClient = false;
  let errorNotified = false;
  let seenInputTranscription = false;
  const pendingChunks = [];
  let messageChain = Promise.resolve();

  const emitError = (err) => {
    if (errorNotified || closedByClient) return;
    errorNotified = true;
    onError?.(err instanceof Error ? err : new Error(String(err || "Erreur WebSocket Gemini Live")));
  };

  ws.onopen = () => {
    if (closed) return;
    try {
      ws.send(JSON.stringify(buildLiveTranscribeSetupMessage({
        model: resolvedModel,
        mode: resolvedMode,
        includeVadConfig,
        vadConfig,
      })));
    } catch (err) {
      emitError(err);
    }
  };

  ws.onmessage = (ev) => {
    if (closed) return Promise.resolve();
    messageChain = messageChain.then(async () => {
      if (closed) return;
      let rawText = "";
      try {
        rawText = await decodeLiveWsPayload(ev?.data);
      } catch (_) {
        return;
      }
      const parsed = parseLiveTranscribeMessage(rawText);
      if (!parsed) return;

      if (parsed.type === "setupComplete") {
        ready = true;
        wasSetupComplete = true;
        while (pendingChunks.length && !closed && ws.readyState === 1) {
          try {
            ws.send(pendingChunks.shift());
          } catch (_) {
            break;
          }
        }
        onSetupComplete?.({ model: resolvedModel });
        return;
      }

      if (parsed.type === "goAway") {
        onGoAway?.({ timeLeft: parsed.timeLeft });
        return;
      }

      if (parsed.type === "content") {
        if (parsed.interimText || parsed.finalText) {
          seenInputTranscription = true;
        }
        if (parsed.interimText) onInterim?.(parsed.interimText, parsed);
        const finalChunk = parsed.finalText || (!seenInputTranscription ? parsed.modelText : "");
        if (finalChunk || parsed.turnComplete) {
          onFinal?.(finalChunk, parsed);
        }
      }
    }).catch(() => { /* ignore */ });
    return messageChain;
  };

  ws.onerror = () => {
    emitError(new Error(`Erreur de connexion WebSocket Gemini Live (${resolvedModel}).`));
  };

  ws.onclose = (ev) => {
    const code = ev?.code ?? 1000;
    const reason = String(ev?.reason || "");
    ready = false;
    closed = true;
    if (!closedByClient && (!wasSetupComplete || (code !== 1000 && code !== 1005))) {
      emitError(new Error(`Session Gemini Live fermée (${code}${reason ? " : " + reason : ""}).`));
    }
    onClose?.({ code, reason, wasSetupComplete, closedByClient });
  };

  return {
    sendPcmBase64(base64, sampleRate = 16000) {
      if (closed || !base64) return false;
      const payload = JSON.stringify(buildLiveAudioChunkMessage(base64, sampleRate));
      if (!ready || ws.readyState !== 1) {
        if (pendingChunks.length >= 180) pendingChunks.shift();
        pendingChunks.push(payload);
        return false;
      }
      try {
        ws.send(payload);
        return true;
      } catch (_) {
        return false;
      }
    },
    sendAudioStreamEnd() {
      if (closed || !ready || ws.readyState !== 1) return false;
      try {
        ws.send(JSON.stringify(buildLiveAudioStreamEndMessage()));
        return true;
      } catch (_) {
        return false;
      }
    },
    close() {
      if (closed) return;
      closedByClient = true;
      closed = true;
      ready = false;
      pendingChunks.length = 0;
      try { ws.close(1000, "client close"); } catch (_) { /* ignore */ }
    },
    isReady: () => ready && !closed,
    getModel: () => resolvedModel,
  };
}

window.EM_GEMINI = {
  callGemini,
  transcribeAudio,
  geminiApiKey,
  geminiModel,
  geminiModelForTask,
  geminiAutoFallbackEnabled,
  geminiSearchGroundingEnabled,
  extractGeminiGroundingSources,
  renderWebSourcesElement,
  DEFAULT_MODEL: GEMINI_DEFAULT_MODEL,
  DEFAULT_AUDIO_MODEL: GEMINI_DEFAULT_AUDIO_MODEL,
  DEFAULT_HEAVY_MODEL: GEMINI_DEFAULT_HEAVY_MODEL,
  DEFAULT_SEARCH_MODEL: GEMINI_DEFAULT_SEARCH_MODEL,
  DEFAULT_LIVE_MODEL: GEMINI_DEFAULT_LIVE_MODEL,
  AUDIO_MODELS: GEMINI_AUDIO_MODELS,
  LIGHT_TIMEOUT_MS: GEMINI_LIGHT_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS: GEMINI_REQUEST_TIMEOUT_MS,
  MODEL_COOLDOWN_MS: GEMINI_MODEL_COOLDOWN_MS,
  RATE_LIMIT_COOLDOWN_MS: GEMINI_RATE_LIMIT_COOLDOWN_MS,
  DAILY_QUOTA_COOLDOWN_MS: GEMINI_DAILY_QUOTA_COOLDOWN_MS,
  TIMEOUT_COOLDOWN_MS: GEMINI_TIMEOUT_COOLDOWN_MS,
  resolveTimeoutMs,
  clearModelCooldowns,
  isModelInCooldown,
  LIVE_FALLBACK_MODEL: GEMINI_LIVE_FALLBACK_MODEL,
  LIVE_FALLBACK_CHAIN: GEMINI_LIVE_FALLBACK_CHAIN,
  LIVE_MODELS: GEMINI_LIVE_MODELS,
  FALLBACK_CHAIN: GEMINI_FALLBACK_CHAIN,
  HEAVY_FALLBACK_CHAIN: GEMINI_HEAVY_FALLBACK_CHAIN,
  getGeminiFallbackChain,
  AVAILABLE_MODELS: GEMINI_AVAILABLE_MODELS,
  buildLiveTranscribeSetupMessage,
  buildLiveAudioChunkMessage,
  buildLiveAudioStreamEndMessage,
  parseLiveTranscribeMessage,
  classifyLiveCloseReason,
  pickNextLiveFallbackModel,
  openLiveTranscribeSession,
  friendlyFallbackMessage: (err) => geminiFriendlyMessage(0, err && err.message ? err.message : err),
};
