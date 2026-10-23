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

const GEMINI_AVAILABLE_MODELS = [
  { id: "gemini-flash-lite-latest", label: "gemini-flash-lite-latest (recommandé — ultra-rapide & faible demande)" },
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (ultra-rapide, réponse < 1s)" },
  { id: "gemini-3.1-flash-lite", label: "gemini-3.1-flash-lite (léger & stable)" },
  { id: "gemini-flash-latest", label: "gemini-flash-latest (standard équilibré)" },
  { id: "gemini-3.7-flash", label: "gemini-3.7-flash (récent & multimodal)" },
  { id: "gemini-3.6-flash", label: "gemini-3.6-flash (raisonnement étendu)" },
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

/* Traduit un bloc de contenu (même format que pour Claude : text/image/document en
   base64) vers le format "part" attendu par l'API Gemini. */
function blockToGeminiPart(block) {
  if (typeof block === "string") return { text: block };
  if (block.type === "text") return { text: block.text };
  if (block.type === "image" || block.type === "document") {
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
async function callGemini({ system, messages, maxTokens = 2048 }) {
  const apiKey = await geminiApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Gemini configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const model = await geminiModel();

  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: Array.isArray(m.content) ? m.content.map(blockToGeminiPart) : [{ text: m.content }],
  }));

  const body = { contents, generationConfig: { maxOutputTokens: maxTokens } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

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
  const text = parts.filter((p) => p.text).map((p) => p.text).join("\n");
  return { text, raw: data, truncated: data.candidates?.[0]?.finishReason === "MAX_TOKENS" };
}

window.EM_GEMINI = {
  callGemini,
  geminiApiKey,
  geminiModel,
  DEFAULT_MODEL: GEMINI_DEFAULT_MODEL,
  AVAILABLE_MODELS: GEMINI_AVAILABLE_MODELS,
  friendlyFallbackMessage: (err) => geminiFriendlyMessage(0, err && err.message ? err.message : err),
};
