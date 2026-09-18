/*
============================================================
   EducMaths — client Mistral : appel direct navigateur -> API Mistral

   ⚠️ Important : ta clé API est stockée UNIQUEMENT dans la base
   locale de ton navigateur (IndexedDB), sur ta machine. Elle n'est
   envoyée qu'à l'API officielle de Mistral (api.mistral.ai) quand
   TU déclenches une action (chat, résumé, correction, test, planning).

   Note : la correction de TD par image/PDF et la lecture de pièces jointes
   PDF nécessitent un modèle Mistral capable de vision/documents (ex:
   pixtral-large-latest). Un modèle texte seul (mistral-large-latest) ignorera
   ou refusera ces blocs — choisis un modèle vision si tu utilises ces fonctions.
============================================================
*/

const MISTRAL_DEFAULT_MODEL = "mistral-large-latest";

function mistralFriendlyMessage(status, detail) {
  const msg = String(detail || "");
  if (status === 401) {
    return "La clé API Mistral est refusée ou invalide. Vérifie-la dans les Réglages, puis réessaie.";
  }
  if (status === 404 && /model/i.test(msg)) {
    return "Le modèle Mistral sélectionné est introuvable. Vérifie son nom dans les Réglages, puis réessaie.";
  }
  if (status === 429) {
    return "Le quota ou la limite de requêtes Mistral est dépassé. Réessaie un peu plus tard.";
  }
  if (/network|fetch|failed to fetch|hors-ligne|connexion|réseau/i.test(msg)) {
    return "Le service Mistral n’est pas joignable pour le moment : vérifie ta connexion internet, puis réessaie.";
  }
  return "Une erreur est survenue avec Mistral. Vérifie ta clé API et ton modèle dans les Réglages, puis réessaie.";
}

async function mistralApiKey() {
  const stored = await EM_DB.getSetting("mistral_api_key", "");
  if (stored) return stored;
  const fallback = window.EM_DEFAULT_KEYS?.mistral || "";
  if (fallback) await EM_DB.setSetting("mistral_api_key", fallback);
  return fallback;
}
async function mistralModel() {
  return EM_DB.getSetting("mistral_model", MISTRAL_DEFAULT_MODEL);
}

/* Traduit un bloc de contenu (même format que pour Claude : text/image/document en
   base64) vers le format "content part" attendu par l'API Mistral. */
function blockToMistralPart(block) {
  if (typeof block === "string") return { type: "text", text: block };
  if (block.type === "text") return { type: "text", text: block.text };
  if (block.type === "image") return { type: "image_url", image_url: `data:${block.source.media_type};base64,${block.source.data}` };
  if (block.type === "document") return { type: "document_url", document_url: `data:${block.source.media_type};base64,${block.source.data}` };
  return { type: "text", text: JSON.stringify(block) };
}

/**
 * Appelle l'API Mistral (chat/completions), avec la même signature que callClaude.
 * @param {Object} opts
 * @param {string} [opts.system]
 * @param {Array} opts.messages - [{role:'user'|'assistant', content: string | Array<block>}]
 * @param {number} [opts.maxTokens]
 * @param {string} [opts.cacheKey] - identifiant stable (ex: `${slug}::${courseId}`) pour
 *   augmenter les chances de cache hit sur les appels qui repartagent le même préfixe
 *   (même cours régénéré, même conversation de chat) — tokens en cache facturés à ~10%.
 */
async function callMistral({ system, messages, maxTokens = 2048, cacheKey }) {
  const apiKey = await mistralApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Mistral configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const model = await mistralModel();

  const outMessages = [];
  if (system) outMessages.push({ role: "system", content: system });
  for (const m of messages) {
    outMessages.push({
      role: m.role,
      content: Array.isArray(m.content) ? m.content.map(blockToMistralPart) : m.content,
    });
  }

  const body = { model, messages: outMessages, max_tokens: maxTokens };
  if (cacheKey) body.prompt_cache_key = cacheKey;

  let res;
  try {
    res = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", "authorization": `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
  } catch (networkErr) {
    throw new Error(mistralFriendlyMessage(0, networkErr.message) + " Détail : " + networkErr.message);
  }

  if (!res.ok) {
    let detail = "";
    try {
      const j = await res.json();
      detail = j.error?.message || j.message || JSON.stringify(j);
    } catch (_) {
      detail = await res.text();
    }
    throw new Error(mistralFriendlyMessage(res.status, detail) + " Détail : " + detail);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content ?? "";
  const text = Array.isArray(content) ? content.map((p) => p.text || "").join("\n") : content;
  return { text, raw: data, truncated: data.choices?.[0]?.finish_reason === "length" };
}

window.EM_MISTRAL = {
  callMistral, mistralApiKey, mistralModel,
  DEFAULT_MODEL: MISTRAL_DEFAULT_MODEL,
  friendlyFallbackMessage: (err) => mistralFriendlyMessage(0, err && err.message ? err.message : err),
};
