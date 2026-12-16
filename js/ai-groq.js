/*
============================================================
   EducMaths — client Groq (API compatible OpenAI — Meta Llama, etc.)

   ⚠️ Ta clé API (console.groq.com, "gsk_...") est stockée UNIQUEMENT dans la
   base locale de ton navigateur (IndexedDB). Elle n'est envoyée qu'à Groq
   (api.groq.com) quand TU déclenches une action.

   Les requêtes passent par le serveur local (`python outils/serveur.py`,
   route /api/groq) qui les relaie sans souci CORS. Sans ce serveur, ce
   fournisseur ne fonctionne pas.

   Images : les modèles multimodaux (ex. Llama 4 Scout / Maverick) lisent les
   images. Les PDF ne sont pas acceptés par l'API : un bloc PDF est remplacé
   par une note textuelle.
============================================================
*/

const GROQ_DEFAULT_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct";
const GROQ_PROXY_URL = "/api/groq";

function groqFriendlyMessage(status, detail) {
  const msg = String(detail || "");
  if (status === 401 || status === 403) {
    return "La clé API Groq est refusée ou invalide. Vérifie-la dans les Réglages, puis réessaie.";
  }
  if (status === 404) {
    return "Le modèle Groq sélectionné est introuvable ou la route /api/groq n'existe pas : lance le site avec `python outils/serveur.py` et vérifie le nom du modèle dans les Réglages.";
  }
  if (status === 429) {
    return "Le quota ou la limite de requêtes Groq est dépassé. Réessaie un peu plus tard.";
  }
  if (status >= 500) {
    return "Le service Groq rencontre une erreur temporaire. Réessaie dans quelques instants.";
  }
  if (/network|fetch|failed to fetch|hors-ligne|connexion|réseau/i.test(msg)) {
    return "Le service Groq n’est pas joignable : vérifie ta connexion et que le serveur local (python outils/serveur.py) tourne, puis réessaie.";
  }
  return "Une erreur est survenue avec Groq. Vérifie ta clé API et ton modèle dans les Réglages, puis réessaie.";
}

async function groqApiKey() {
  const stored = await EM_DB.getSetting("groq_api_key", "");
  if (stored) return stored;
  const fallback = window.EM_DEFAULT_KEYS?.groq || "";
  if (fallback) await EM_DB.setSetting("groq_api_key", fallback);
  return fallback;
}

async function groqModel() {
  return EM_DB.getSetting("groq_model", GROQ_DEFAULT_MODEL);
}

/* Traduit un bloc de contenu (text/image/document en base64, même format que pour
   Claude) vers une "content part" compatible OpenAI pour Groq. */
function blockToGroqPart(block) {
  if (typeof block === "string") return { type: "text", text: block };
  if (block.type === "text") return { type: "text", text: block.text };
  if (block.type === "image") {
    return {
      type: "image_url",
      image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` },
    };
  }
  if (block.type === "document") {
    return {
      type: "text",
      text: "[Document joint non lisible par ce fournisseur : les PDF ne sont pas pris en charge par Groq.]",
    };
  }
  return { type: "text", text: JSON.stringify(block) };
}

/**
 * Appelle Groq (api.groq.com/openai/v1/chat/completions) via le serveur local,
 * avec la même signature que callClaude. `cacheKey` est accepté pour compatibilité et ignoré.
 */
async function callGroq({ system, messages, maxTokens = 2048 }) {
  const apiKey = await groqApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Groq configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const model = await groqModel();

  const outMessages = [];
  if (system) outMessages.push({ role: "system", content: system });
  for (const m of messages) {
    outMessages.push({
      role: m.role,
      content: Array.isArray(m.content) ? m.content.map(blockToGroqPart) : m.content,
    });
  }

  let res;
  try {
    res = await fetch(GROQ_PROXY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "authorization": `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: outMessages, max_tokens: maxTokens }),
    });
  } catch (networkErr) {
    const err = new Error(groqFriendlyMessage(0, networkErr.message) + " Détail : " + networkErr.message);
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
    try {
      const j = JSON.parse(rawDetail);
      detail = j.error?.message || j.detail || j.message || rawDetail;
    } catch (_) {}
    const err = new Error(groqFriendlyMessage(res.status, detail) + " Détail : " + detail);
    err.status = res.status;
    err.isRetryable = res.status === 429 || (res.status >= 500 && res.status !== 501);
    throw err;
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content ?? "";
  const text = Array.isArray(content) ? content.map((p) => p.text || "").join("\n") : content;
  return { text, raw: data, truncated: data.choices?.[0]?.finish_reason === "length" };
}

window.EM_GROQ = {
  callGroq,
  groqApiKey,
  groqModel,
  DEFAULT_MODEL: GROQ_DEFAULT_MODEL,
  friendlyFallbackMessage: (err) => groqFriendlyMessage(err?.status || 0, err && err.message ? err.message : err),
};
