/*
============================================================
   EducMaths — client Gemini (Google) : appel direct navigateur -> API Google

   ⚠️ Important : ta clé API est stockée UNIQUEMENT dans la base
   locale de ton navigateur (IndexedDB), sur ta machine. Elle n'est
   envoyée qu'à l'API officielle de Google (generativelanguage.googleapis.com)
   quand TU déclenches une action (chat, résumé, correction, test, planning).
============================================================
*/

// Les identifiants de modèles Gemini (contrairement à Mistral, qui propose des alias
// "-latest" stables) sont datés et finissent par être retirés par Google — si ce modèle
// par défaut renvoie un jour une erreur "no longer available", Google indique lui-même
// le nouveau nom dans le message d'erreur : mets simplement à jour le champ "Modèle"
// dans les Réglages avec ce nom-là, pas besoin d'attendre une mise à jour du site.
const GEMINI_DEFAULT_MODEL = "gemini-3.6-flash";

function geminiFriendlyMessage(status, detail) {
  const msg = String(detail || "");
  if (status === 400 && /api key not valid|api_key_invalid/i.test(msg)) {
    return "La clé API Gemini est invalide. Vérifie-la dans les Réglages, puis réessaie.";
  }
  if (status === 403) {
    return "La clé API Gemini est refusée (droits insuffisants ou clé désactivée). Vérifie-la dans les Réglages.";
  }
  if (status === 404) {
    return "Le modèle Gemini sélectionné est introuvable. Vérifie son nom dans les Réglages, puis réessaie.";
  }
  if (status === 429) {
    return "Le quota Gemini est dépassé (limite gratuite ou facturation). Réessaie un peu plus tard.";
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
  return EM_DB.getSetting("gemini_model", GEMINI_DEFAULT_MODEL);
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

  // Gemini renvoie parfois 503 ("high demand") sur un modèle très sollicité : une ou deux
  // nouvelles tentatives espacées suffisent en général, sans que l'utilisateur ait à relancer.
  const maxAttempts = 3;
  let res, lastDetail = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (networkErr) {
      throw new Error(geminiFriendlyMessage(0, networkErr.message) + " Détail : " + networkErr.message);
    }
    if (res.ok) break;
    try {
      const j = await res.json();
      lastDetail = j.error?.message || JSON.stringify(j);
    } catch (_) {
      lastDetail = await res.text();
    }
    const retryable = res.status === 503 || res.status === 429;
    if (!retryable || attempt === maxAttempts) {
      throw new Error(geminiFriendlyMessage(res.status, lastDetail) + " Détail : " + lastDetail);
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }

  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => p.text).map((p) => p.text).join("\n");
  return { text, raw: data };
}

window.EM_GEMINI = {
  callGemini, geminiApiKey, geminiModel,
  DEFAULT_MODEL: GEMINI_DEFAULT_MODEL,
  friendlyFallbackMessage: (err) => geminiFriendlyMessage(0, err && err.message ? err.message : err),
};
