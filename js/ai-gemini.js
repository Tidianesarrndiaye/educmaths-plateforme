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
const GEMINI_FALLBACK_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
];

const GEMINI_AVAILABLE_MODELS = [
  { id: "gemini-flash-lite-latest", label: "gemini-flash-lite-latest (recommandé — ultra-rapide & faible demande)" },
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (ultra-rapide, 500 req/j)" },
  { id: "gemini-3.1-flash-lite", label: "gemini-3.1-flash-lite (léger & stable, 500 req/j)" },
  { id: "gemini-flash-latest", label: "gemini-flash-latest (standard équilibré)" },
  { id: "gemini-3.7-flash", label: "gemini-3.7-flash (récent & multimodal)" },
  { id: "gemini-3.6-flash", label: "gemini-3.6-flash (raisonnement étendu, 20 req/j)" },
  { id: "gemini-4-hydrogen", label: "gemini-4-hydrogen (raisonnement avancé, 20 req/j)" },
  { id: "gemini-pro-latest", label: "gemini-pro-latest (raisonnement maximal)" },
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
  // Si l'utilisateur avait l'ancien modèle par défaut (3.6-flash ou 2.0-flash), bascule
  // automatiquement sur gemini-flash-lite-latest pour garantir réactivité et disponibilité.
  if (!stored || stored === "gemini-3.6-flash" || stored === "gemini-2.0-flash") {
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
async function requestGeminiOnce(apiKey, model, body) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (networkErr) {
    const friendly = geminiFriendlyMessage(0, networkErr.message);
    const err = new Error(friendly + " (Détail : " + networkErr.message + ")");
    err.status = 0;
    err.isRetryable = true;
    throw err;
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
    const friendly = geminiFriendlyMessage(res.status, detail);
    const err = new Error(friendly + " (Détail : " + detail + ")");
    err.status = res.status;
    err.isRetryable = res.status === 503 || res.status === 429 || res.status >= 500;
    throw err;
  }

  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const finishReason = data.candidates?.[0]?.finishReason || "";
  const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("\n");
  if (!text.trim()) {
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
  return { text, raw: data, model, truncated: finishReason === "MAX_TOKENS" };
}

/**
 * Appelle l'API Gemini (generateContent), avec routage par tâche et bascule auto sur 503/429.
 */
async function callGemini({ system, messages, maxTokens = 2048, task = "chat", modelOverride = null }) {
  const apiKey = await geminiApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Gemini configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const primaryModel = modelOverride || await geminiModelForTask(task);
  const autoFallback = !modelOverride && await geminiAutoFallbackEnabled();

  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: Array.isArray(m.content) ? m.content.map(blockToGeminiPart) : [{ text: m.content }],
  }));

  const body = { contents, generationConfig: { maxOutputTokens: maxTokens } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  try {
    return await requestGeminiOnce(apiKey, primaryModel, body);
  } catch (firstErr) {
    if (!autoFallback || (firstErr.status !== 503 && firstErr.status !== 429)) {
      throw firstErr;
    }

    let lastErr = firstErr;
    // Sur 503 (surcharge momentanée), 1 nouvelle tentative rapide sur le même modèle avant de basculer.
    if (firstErr.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 900));
      try {
        return await requestGeminiOnce(apiKey, primaryModel, body);
      } catch (retryErr) {
        lastErr = retryErr;
        if (retryErr.status !== 503 && retryErr.status !== 429) throw retryErr;
      }
    }

    const tried = new Set([primaryModel]);
    for (const fallbackModel of GEMINI_FALLBACK_CHAIN) {
      if (tried.has(fallbackModel)) continue;
      tried.add(fallbackModel);
      try {
        const result = await requestGeminiOnce(apiKey, fallbackModel, body);
        if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
          window.EM_COMMON.toast(`⚠️ ${primaryModel} indisponible (${lastErr.status}) → réponse via ${fallbackModel}`, 4000);
        }
        return result;
      } catch (fbErr) {
        lastErr = fbErr;
        if (fbErr.status !== 503 && fbErr.status !== 429 && fbErr.status !== 404) {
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
    ? `Contexte : cours "${courseTitle || ""}" (${subjectName || ""}). `
    : "";
  const res = await callGemini({
    task: "audio",
    system:
      `Tu es un transcripteur audio fidèle pour un étudiant ingénieur. ${contextLine}` +
      `Transcris exactement l'extrait audio en ${langLabel} (garde les termes techniques ou formules prononcées ` +
      `en notation lisible comme ln(x + 2) * 45, exp(2), ax + b). ` +
      `N'ajoute aucun commentaire, aucun préambule et n'invente rien. S'il n'y a que du silence ou du bruit, renvoie une chaîne vide.`,
    messages: [{
      role: "user",
      content: [
        { type: "audio", source: { type: "base64", media_type: mimeType, data: base64 } },
        { type: "text", text: "Transcris uniquement la parole audible dans cet extrait." },
      ],
    }],
    maxTokens: 1024,
  });
  return { text: (res.text || "").trim(), raw: res.raw };
}

window.EM_GEMINI = {
  callGemini,
  transcribeAudio,
  geminiApiKey,
  geminiModel,
  geminiModelForTask,
  geminiAutoFallbackEnabled,
  DEFAULT_MODEL: GEMINI_DEFAULT_MODEL,
  DEFAULT_AUDIO_MODEL: GEMINI_DEFAULT_AUDIO_MODEL,
  DEFAULT_HEAVY_MODEL: GEMINI_DEFAULT_HEAVY_MODEL,
  FALLBACK_CHAIN: GEMINI_FALLBACK_CHAIN,
  AVAILABLE_MODELS: GEMINI_AVAILABLE_MODELS,
  friendlyFallbackMessage: (err) => geminiFriendlyMessage(0, err && err.message ? err.message : err),
};
