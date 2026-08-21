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

async function claudeApiKey() {
  return EM_DB.getSetting("claude_api_key", "");
}
async function claudeModel() {
  return EM_DB.getSetting("claude_model", DEFAULT_MODEL);
}

/**
 * Appelle l'API Messages de Claude.
 * @param {Object} opts
 * @param {string} [opts.system] - prompt système
 * @param {Array} opts.messages - [{role:'user'|'assistant', content: string | Array<block>}]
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
  if (system) body.system = system;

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
      "Impossible de joindre l'API Claude (réseau bloqué, ou tu es hors-ligne). Détail : " +
        networkErr.message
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
      throw new Error("Clé API refusée (401). Vérifie qu'elle est correcte dans les Réglages.");
    }
    if (res.status === 404 && /model/i.test(detail)) {
      throw new Error(
        `Modèle "${model}" introuvable (404). Vérifie le nom du modèle dans les Réglages ` +
          `(voir platform.claude.com/docs pour la liste à jour). Détail : ${detail}`
      );
    }
    throw new Error(`Erreur API Claude (${res.status}) : ${detail}`);
  }

  const data = await res.json();
  const text = (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  return { text, raw: data };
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

window.EM_CLAUDE = { callClaude, fileToContentBlock, claudeApiKey, claudeModel, DEFAULT_MODEL };
