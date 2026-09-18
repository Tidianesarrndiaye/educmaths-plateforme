/* 
============================================================
   EducMaths — client Claude API (appel direct navigateur -> API Anthropic)

   ⚠️ Important : ta clé API est stockée UNIQUEMENT dans la base
   locale de ton navigateur (IndexedDB), sur ta machine. Elle n'est
   envoyée qu'à l'API officielle d'Anthropic (api.anthropic.com)
   quand TU déclenches une action (chat, résumé, correction, test,
   planning). Ne partage jamais ce site avec ta clé remplie dedans,
   et ne l'utilise que sur ta propre machine.
============================================================ 
*/

const CLAUDE_ENDPOINT = "https://api.anthropic.com/v1/messages";
const DEFAULT_MODEL = "claude-sonnet-5";

function friendlyFallbackMessage(error) {
  const message = String(error && error.message ? error.message : error || "");
  if (/401|refusée|clé API|key/i.test(message)) {
    return "La clé API Claude est refusée ou invalide. Vérifie-la dans les Réglages, puis réessaie.";
  }
  if (/404|model|modèle/i.test(message)) {
    return "Le modèle sélectionné est introuvable. Choisis un autre modèle dans les Réglages et réessaie.";
  }
  if (/network|fetch|hors-ligne|connexion|failed to fetch|réseau/i.test(message)) {
    return "Le service IA n’est pas joignable pour le moment : vérifie ta connexion internet, puis réessaie.";
  }
  if (/429|rate limit|quota|trop de requêtes/i.test(message)) {
    return "Le quota ou la limite de requêtes Claude est dépassé. Réessaie un peu plus tard.";
  }
  return "Une erreur est survenue avec Claude. Vérifie ton accès internet et ta clé API, puis réessaie.";
}

async function claudeApiKey() {
  const stored = await EM_DB.getSetting("claude_api_key", "");
  if (stored) return stored;
  const fallback = window.EM_DEFAULT_KEYS?.claude || "";
  if (fallback) await EM_DB.setSetting("claude_api_key", fallback);
  return fallback;
}
async function claudeModel() {
  return EM_DB.getSetting("claude_model", DEFAULT_MODEL);
}

/**
 * Appelle l'API Messages de Claude.
 * @param {Object} opts
 * @param {string} [opts.system] - prompt système
 * @param {Array} opts.messages - [{role:'user'|'assistant', content: string | Array<block>}]
 *   Un bloc de `content` peut porter `cache_control: {type:"ephemeral"}` (mis par l'appelant)
 *   pour marquer la fin d'un préfixe réutilisable (ex: le contenu d'un cours, avant
 *   l'instruction finale qui varie) — voir js/app-cours.js.
 * @param {number} [opts.maxTokens]
 */
async function callClaude({ system, messages, maxTokens = 2048 }) {
  const apiKey = await claudeApiKey();
  if (!apiKey) {
    throw new Error(
      "Aucune clé API Claude configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter."
    );
  }
  const model = await claudeModel();

  const body = {
    model,
    max_tokens: maxTokens,
    messages,
  };
  // Le prompt système est statique pour un même cours/tâche (seul le titre du cours change
  // d'un appel à l'autre) : le marquer comme cache réduit le coût des régénérations
  // (ex: "Générer un nouveau test" cliqué plusieurs fois) à ~10% de son prix normal.
  if (system) body.system = [{ type: "text", text: system, cache_control: { type: "ephemeral" } }];

  let res;
  try {
    res = await fetch(CLAUDE_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(body),
    });
  } catch (networkErr) {
    throw new Error(
      friendlyFallbackMessage(networkErr) + " Détail : " + networkErr.message
    );
  }

  if (!res.ok) {
    let detail = "";
    try {
      const j = await res.json();
      detail = j.error?.message || JSON.stringify(j);
    } catch (_) {
      detail = await res.text();
    }
    if (res.status === 401) {
      throw new Error(friendlyFallbackMessage(new Error("401: clé API refusée")) + " Détail : " + detail);
    }
    if (res.status === 404 && /model/i.test(detail)) {
      throw new Error(
        friendlyFallbackMessage(new Error("404: modèle introuvable")) + " Détail : " + detail
      );
    }
    throw new Error(friendlyFallbackMessage(new Error(`Erreur API Claude (${res.status})`)) + " Détail : " + detail);
  }

  const data = await res.json();
  const text = (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  return { text, raw: data, truncated: data.stop_reason === "max_tokens" };
}

/**
 * Transforme un File (image, pdf, texte) en bloc de contenu utilisable
 * dans un message Claude (image / document / texte).
 */
async function fileToContentBlock(file) {
  const mime = file.type || "";
  if (mime.startsWith("image/")) {
    const b64 = await EM_DB.fileToBase64(file);
    return { type: "image", source: { type: "base64", media_type: mime, data: b64 } };
  }
  if (mime === "application/pdf") {
    const b64 = await EM_DB.fileToBase64(file);
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } };
  }
  // texte brut, markdown, etc.
  try {
    const text = await EM_DB.fileToText(file);
    return { type: "text", text: `[Contenu du fichier "${file.name}"]\n\n${text}` };
  } catch (_) {
    return { type: "text", text: `[Fichier "${file.name}" (type ${mime || "inconnu"}) — impossible de le lire en texte, essaie un PDF, une image ou un .txt]` };
  }
}

window.EM_CLAUDE = { callClaude, fileToContentBlock, claudeApiKey, claudeModel, DEFAULT_MODEL, friendlyFallbackMessage };
