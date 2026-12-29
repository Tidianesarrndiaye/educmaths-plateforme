/*
============================================================
   EducMaths — client Groq (API compatible OpenAI + Whisper Audio)

   ⚠️ Ta clé API (console.groq.com, "gsk_...") est stockée UNIQUEMENT dans la
   base locale de ton navigateur (IndexedDB). Elle n'est envoyée qu'à Groq
   (api.groq.com) quand TU déclenches une action.

   Les requêtes passent par le serveur local (`python outils/serveur.py`,
   routes /api/groq et /api/groq/audio) qui les relaie sans souci CORS. Sans
   ce serveur, ce fournisseur ne fonctionne pas.

   Images : seuls les modèles multimodaux (ex. qwen/qwen3.8-27b) lisent les
   images. Les PDF ne sont pas acceptés par l'API : un bloc PDF est remplacé
   par une note textuelle.
============================================================
*/

const GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b";
const GROQ_MODEL_FALLBACK_CHAIN = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
  "allam-2-7b",
];
const GROQ_DEFAULT_ASR_MODEL = "whisper-large-v3-turbo";
const GROQ_ASR_FALLBACK_CHAIN = [
  "whisper-large-v3-turbo",
  "whisper-large-v3",
];
const GROQ_PROXY_URL = "/api/groq";
const GROQ_AUDIO_PROXY_URL = "/api/groq/audio";
const GROQ_DIRECT_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_DIRECT_AUDIO_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_CHAT_TIMEOUT_MS = 90000;
const GROQ_AUDIO_TIMEOUT_MS = 60000;

function isGroqCloudMode() {
  return Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
}

function groqExtensionForMime(mimeType) {
  const m = normalizeGroqAudioMime(mimeType);
  if (m.includes("webm")) return "webm";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("mp4") || m.includes("m4a")) return "m4a";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("flac")) return "flac";
  return "wav";
}

function decodeBase64ToUint8(base64) {
  if (typeof atob === "function") {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  throw new Error("Décodage audio base64 indisponible.");
}

function normalizeGroqAudioMime(mimeType) {
  const clean = String(mimeType || "audio/wav").split(";")[0].trim().toLowerCase();
  return clean || "audio/wav";
}

async function fetchGroqWithTimeout(url, init, timeoutMs) {
  const hasAbort = typeof AbortController === "function" && Number(timeoutMs) > 0;
  const controller = hasAbort ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch (_) { /* ignore */ }
      }, timeoutMs)
    : null;
  try {
    const fetchOpts = controller ? { ...init, signal: controller.signal } : init;
    return await fetch(url, fetchOpts);
  } catch (networkErr) {
    if (timedOut || networkErr?.name === "AbortError") {
      const secs = Math.round(timeoutMs / 1000);
      const err = new Error(`Délai dépassé (${secs} s) sur Groq. Réessaie dans un instant.`);
      err.status = 408;
      err.isRetryable = true;
      throw err;
    }
    const err = new Error(groqFriendlyMessage(0, networkErr.message) + " Détail : " + networkErr.message);
    err.status = 0;
    err.isRetryable = true;
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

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

async function groqAsrModel() {
  return EM_DB.getSetting("groq_asr_model", GROQ_DEFAULT_ASR_MODEL);
}

async function buildGroqHttpError(res) {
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
  return err;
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

async function requestGroqChatOnce(apiKey, model, outMessages, maxTokens) {
  const endpoint = isGroqCloudMode() ? GROQ_DIRECT_CHAT_URL : GROQ_PROXY_URL;
  const res = await fetchGroqWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: { "content-type": "application/json", "authorization": `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: outMessages, max_tokens: maxTokens }),
    },
    GROQ_CHAT_TIMEOUT_MS,
  );

  if (!res.ok) {
    throw await buildGroqHttpError(res);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content ?? "";
  const text = Array.isArray(content) ? content.map((p) => p.text || "").join("\n") : content;
  return { text, raw: data, model, truncated: data.choices?.[0]?.finish_reason === "length" };
}

/**
 * Appelle Groq (api.groq.com/openai/v1/chat/completions) via le serveur local,
 * avec bascule automatique sur la chaîne de modèles Groq en cas de 429 / 5xx / 404.
 */
async function callGroq({ system, messages, maxTokens = 2048 }) {
  const apiKey = await groqApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Groq configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const primaryModel = (await groqModel()) || GROQ_DEFAULT_MODEL;

  const outMessages = [];
  if (system) outMessages.push({ role: "system", content: system });
  for (const m of messages) {
    outMessages.push({
      role: m.role,
      content: Array.isArray(m.content) ? m.content.map(blockToGroqPart) : m.content,
    });
  }

  try {
    return await requestGroqChatOnce(apiKey, primaryModel, outMessages, maxTokens);
  } catch (firstErr) {
    const canFallbackModel = firstErr.isRetryable || firstErr.status === 404;
    if (!canFallbackModel || firstErr.status === 0) {
      throw firstErr;
    }
    let lastErr = firstErr;
    const tried = new Set([primaryModel]);
    for (const fallbackModel of GROQ_MODEL_FALLBACK_CHAIN) {
      if (tried.has(fallbackModel)) continue;
      tried.add(fallbackModel);
      try {
        const result = await requestGroqChatOnce(apiKey, fallbackModel, outMessages, maxTokens);
        if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
          window.EM_COMMON.toast(`⚠️ Groq ${primaryModel} indisponible (${lastErr.status}) → bascule sur ${fallbackModel}`, 4000);
        }
        return result;
      } catch (fbErr) {
        lastErr = fbErr;
        if ((!fbErr.isRetryable && fbErr.status !== 404) || fbErr.status === 0) {
          throw fbErr;
        }
      }
    }
    throw lastErr;
  }
}

async function requestGroqAudioOnce(apiKey, model, base64, language, prompt, mimeType = "audio/wav") {
  const cleanMime = normalizeGroqAudioMime(mimeType);
  let res;
  if (isGroqCloudMode() && typeof FormData === "function" && typeof Blob === "function") {
    const bytes = decodeBase64ToUint8(base64);
    const ext = groqExtensionForMime(cleanMime);
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: cleanMime }), `dictation.${ext}`);
    form.append("model", model);
    if (language) {
      form.append("language", String(language).split("-")[0].toLowerCase());
    }
    if (prompt) form.append("prompt", prompt);
    res = await fetchGroqWithTimeout(
      GROQ_DIRECT_AUDIO_URL,
      {
        method: "POST",
        headers: { "authorization": `Bearer ${apiKey}` },
        body: form,
      },
      GROQ_AUDIO_TIMEOUT_MS,
    );
  } else {
    res = await fetchGroqWithTimeout(
      GROQ_AUDIO_PROXY_URL,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ audioBase64: base64, mimeType: cleanMime, model, language, prompt }),
      },
      GROQ_AUDIO_TIMEOUT_MS,
    );
  }

  if (!res.ok) {
    throw await buildGroqHttpError(res);
  }

  const data = await res.json();
  return { text: String(data.text || "").trim(), raw: data, model };
}

/**
 * Transcrit un extrait audio (WebM/OGG/M4A/WAV en base64) via Groq Whisper (/api/groq/audio),
 * avec reprise rapide sur 5xx et bascule automatique whisper-large-v3-turbo → whisper-large-v3.
 */
async function transcribeAudio({ base64, mimeType = "audio/wav", language = "fr-FR", subjectName = "", courseTitle = "" }) {
  if (!base64) return { text: "", raw: null };
  const apiKey = await groqApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API Groq configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const primaryModel = (await groqAsrModel()) || GROQ_DEFAULT_ASR_MODEL;
  const promptParts = [];
  if (subjectName) promptParts.push(`Matière : ${subjectName}.`);
  if (courseTitle) promptParts.push(`Cours : ${courseTitle}.`);
  const prompt = promptParts.join(" ");

  try {
    return await requestGroqAudioOnce(apiKey, primaryModel, base64, language, prompt, mimeType);
  } catch (firstErr) {
    if ((!firstErr.isRetryable && firstErr.status !== 404) || firstErr.status === 0) {
      throw firstErr;
    }

    let lastErr = firstErr;
    if (firstErr.status >= 500 && firstErr.status !== 501) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      try {
        return await requestGroqAudioOnce(apiKey, primaryModel, base64, language, prompt, mimeType);
      } catch (retryErr) {
        lastErr = retryErr;
        if ((!retryErr.isRetryable && retryErr.status !== 404) || retryErr.status === 0) {
          throw retryErr;
        }
      }
    }

    const tried = new Set([primaryModel]);
    for (const fallbackModel of GROQ_ASR_FALLBACK_CHAIN) {
      if (tried.has(fallbackModel)) continue;
      tried.add(fallbackModel);
      try {
        const result = await requestGroqAudioOnce(apiKey, fallbackModel, base64, language, prompt, mimeType);
        if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
          window.EM_COMMON.toast(`⚠️ Groq ${primaryModel} indisponible (${lastErr.status}) → transcription via ${fallbackModel}`, 4000);
        }
        return result;
      } catch (fbErr) {
        lastErr = fbErr;
        if ((!fbErr.isRetryable && fbErr.status !== 404) || fbErr.status === 0) {
          throw fbErr;
        }
      }
    }
    throw lastErr;
  }
}

window.EM_GROQ = {
  callGroq,
  transcribeAudio,
  groqApiKey,
  groqModel,
  groqAsrModel,
  DEFAULT_MODEL: GROQ_DEFAULT_MODEL,
  MODEL_FALLBACK_CHAIN: GROQ_MODEL_FALLBACK_CHAIN,
  DEFAULT_ASR_MODEL: GROQ_DEFAULT_ASR_MODEL,
  ASR_FALLBACK_CHAIN: GROQ_ASR_FALLBACK_CHAIN,
  friendlyFallbackMessage: (err) => groqFriendlyMessage(err?.status || 0, err && err.message ? err.message : err),
};
