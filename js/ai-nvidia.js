/*
============================================================
   EducMaths — client NVIDIA NIM (API compatible OpenAI)

   ⚠️ Ta clé API (build.nvidia.com, "nvapi-...") est stockée UNIQUEMENT dans la
   base locale de ton navigateur (IndexedDB). Elle n'est envoyée qu'à NVIDIA.

   L'API NVIDIA n'autorise pas les appels directs depuis un navigateur (pas
   d'en-têtes CORS) : les requêtes passent donc par le serveur local
   (`python outils/serveur.py`, route /api/nvidia) qui les relaie. Sans ce
   serveur, ce fournisseur ne fonctionne pas.

   Images : seuls les modèles "vision" les lisent. Les PDF ne sont pas
   acceptés par l'API : un bloc PDF est remplacé par une note textuelle.
============================================================
*/

const NVIDIA_DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
const NVIDIA_MODEL_FALLBACK_CHAIN = [
  "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "poolside/laguna-xs-2.1",
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "thinkingmachines/inkling-2-mini",
];
const NVIDIA_DEPRECATED_MODELS = new Set([
  "nvidia/nemotron-3-super-120b-a12b",
  "meta/llama-4-maverick-17b-128e-instruct",
  "meta/llama-4-scout-17b-16e-instruct",
  "meta/llama-3.3-70b-instruct",
  "meta/llama-3.2-90b-vision-instruct",
  "meta/llama-3.1-405b-instruct",
  "qwen/qwen2.5-coder-32b-instruct",
  "moonshotai/kimi-k3",
  "mistralai/mistral-large-2-instruct",
]);
const NVIDIA_CHAT_TIMEOUT_MS = 90000;
const NVIDIA_DEFAULT_ASR_MODEL = "openai/whisper-large-v3";
const NVIDIA_ASR_FALLBACK_CHAIN = [
  "openai/whisper-large-v3",
  "nvidia/canary-1b-asr",
];
const NVIDIA_PROXY_URL = "/api/nvidia";
const NVIDIA_AUDIO_PROXY_URL = "/api/nvidia/audio";

function isNvidiaCloudMode() {
  return Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
}

async function buildNvidiaChatHeaders(apiKey) {
  if (isNvidiaCloudMode()) {
    const headers = {
      "content-type": "application/json",
      "x-nvidia-api-key": apiKey,
    };
    const session = typeof window.EM_CLOUD?.refreshSessionIfNeeded === "function"
      ? await window.EM_CLOUD.refreshSessionIfNeeded()
      : window.EM_CLOUD?.getSession?.();
    if (!session?.access_token) {
      const err = new Error("Session cloud requise pour utiliser NVIDIA NIM sur Vercel.");
      err.status = 401;
      err.isRetryable = false;
      throw err;
    }
    headers.authorization = `Bearer ${session.access_token}`;
    return headers;
  }
  return { "content-type": "application/json", "authorization": `Bearer ${apiKey}` };
}

function nvidiaFriendlyMessage(status, detail) {
  const msg = String(detail || "");
  if (status === 401 || status === 403) {
    return "La clé API NVIDIA est refusée ou invalide. Vérifie-la dans les Réglages, puis réessaie.";
  }
  if (status === 404) {
    return "Le modèle NVIDIA sélectionné est introuvable ou la route /api/nvidia n'existe pas : lance le site avec `python outils/serveur.py` et vérifie le nom du modèle dans les Réglages.";
  }
  if (status === 429) {
    return "Le quota ou la limite de requêtes NVIDIA est dépassé. Réessaie un peu plus tard.";
  }
  if (status >= 500) return "Le service NVIDIA rencontre une erreur temporaire. Réessaie dans quelques instants.";
  if (/network|fetch|failed to fetch|hors-ligne|connexion|réseau/i.test(msg)) {
    return "Le service NVIDIA n’est pas joignable : vérifie ta connexion et que le serveur local (python outils/serveur.py) tourne, puis réessaie.";
  }
  return "Une erreur est survenue avec NVIDIA. Vérifie ta clé API et ton modèle dans les Réglages, puis réessaie.";
}

async function nvidiaApiKey() {
  const stored = await EM_DB.getSetting("nvidia_api_key", "");
  if (stored) return stored;
  const fallback = window.EM_DEFAULT_KEYS?.nvidia || "";
  if (fallback) await EM_DB.setSetting("nvidia_api_key", fallback);
  return fallback;
}
async function nvidiaModel() {
  const stored = await EM_DB.getSetting("nvidia_model", NVIDIA_DEFAULT_MODEL);
  if (!stored || NVIDIA_DEPRECATED_MODELS.has(stored)) {
    return NVIDIA_DEFAULT_MODEL;
  }
  return stored;
}
async function nvidiaAsrModel() {
  return EM_DB.getSetting("nvidia_asr_model", NVIDIA_DEFAULT_ASR_MODEL);
}

async function buildNvidiaHttpError(res) {
  let rawDetail = "";
  try {
    rawDetail = await res.text();
  } catch (_) {
    rawDetail = res.statusText || "Réponse d'erreur illisible";
  }
  let detail = rawDetail;
  try { const j = JSON.parse(rawDetail); detail = j.error?.message || j.detail || j.message || rawDetail; } catch (_) {}
  const err = new Error(nvidiaFriendlyMessage(res.status, detail) + " Détail : " + detail);
  err.status = res.status;
  err.isRetryable = res.status === 429 || (res.status >= 500 && res.status !== 501);
  return err;
}

/* Traduit un bloc de contenu (text/image/document en base64, même format que pour
   Claude) vers une "content part" OpenAI. */
function blockToNvidiaPart(block) {
  if (typeof block === "string") return { type: "text", text: block };
  if (block.type === "text") return { type: "text", text: block.text };
  if (block.type === "image") return { type: "image_url", image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` } };
  if (block.type === "document") return { type: "text", text: "[Document joint non lisible par ce fournisseur : les PDF ne sont pas pris en charge par NVIDIA NIM.]" };
  return { type: "text", text: JSON.stringify(block) };
}

async function requestNvidiaChatOnce(apiKey, model, outMessages, maxTokens) {
  const hasAbort = typeof AbortController === "function" && NVIDIA_CHAT_TIMEOUT_MS > 0;
  const controller = hasAbort ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch (_) { /* ignore */ }
      }, NVIDIA_CHAT_TIMEOUT_MS)
    : null;
  let res;
  try {
    const headers = await buildNvidiaChatHeaders(apiKey);
    const fetchOpts = {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages: outMessages, max_tokens: maxTokens }),
    };
    if (controller) fetchOpts.signal = controller.signal;
    res = await fetch(NVIDIA_PROXY_URL, fetchOpts);
  } catch (networkErr) {
    if (networkErr?.status === 401) throw networkErr;
    if (timedOut || networkErr?.name === "AbortError") {
      const err = new Error(`Délai dépassé (${Math.round(NVIDIA_CHAT_TIMEOUT_MS / 1000)} s) sur NVIDIA (${model}).`);
      err.status = 408;
      err.isRetryable = true;
      throw err;
    }
    const err = new Error(nvidiaFriendlyMessage(0, networkErr.message) + " Détail : " + networkErr.message);
    err.status = 0;
    err.isRetryable = true;
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!res.ok) {
    throw await buildNvidiaHttpError(res);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content ?? "";
  const text = Array.isArray(content) ? content.map((p) => p.text || "").join("\n") : content;
  return { text, raw: data, model, truncated: data.choices?.[0]?.finish_reason === "length" };
}

/**
 * Appelle NVIDIA NIM (chat/completions) via le serveur local, avec la même signature
 * que callClaude et bascule intra-NVIDIA sur 404/408/410/429/5xx.
 */
async function callNvidia({ system, messages, maxTokens = 2048 }) {
  const apiKey = await nvidiaApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API NVIDIA configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const primaryModel = await nvidiaModel();

  const outMessages = [];
  if (system) outMessages.push({ role: "system", content: system });
  for (const m of messages) {
    outMessages.push({
      role: m.role,
      content: Array.isArray(m.content) ? m.content.map(blockToNvidiaPart) : m.content,
    });
  }

  try {
    return await requestNvidiaChatOnce(apiKey, primaryModel, outMessages, maxTokens);
  } catch (firstErr) {
    const canFallback = firstErr.isRetryable || firstErr.status === 404 || firstErr.status === 410 || firstErr.status === 408;
    if (!canFallback || firstErr.status === 0) {
      throw firstErr;
    }
    let lastErr = firstErr;
    const tried = new Set([primaryModel]);
    for (const fallbackModel of NVIDIA_MODEL_FALLBACK_CHAIN) {
      if (tried.has(fallbackModel)) continue;
      tried.add(fallbackModel);
      try {
        const result = await requestNvidiaChatOnce(apiKey, fallbackModel, outMessages, maxTokens);
        if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
          window.EM_COMMON.toast(`⚠️ NVIDIA ${primaryModel} indisponible (${lastErr.status}) → bascule sur ${fallbackModel}`, 4000);
        }
        return result;
      } catch (fbErr) {
        lastErr = fbErr;
        if ((!fbErr.isRetryable && fbErr.status !== 404 && fbErr.status !== 410 && fbErr.status !== 408) || fbErr.status === 0) {
          throw fbErr;
        }
      }
    }
    throw lastErr;
  }
}

async function requestNvidiaAudioOnce(apiKey, model, base64, language) {
  let res;
  try {
    res = await fetch(NVIDIA_AUDIO_PROXY_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ audioBase64: base64, model, language }),
    });
  } catch (networkErr) {
    const err = new Error(nvidiaFriendlyMessage(0, networkErr.message) + " Détail : " + networkErr.message);
    err.status = 0;
    err.isRetryable = true;
    throw err;
  }

  if (!res.ok) {
    throw await buildNvidiaHttpError(res);
  }

  const data = await res.json();
  return { text: String(data.text || "").trim(), raw: data, model };
}

/**
 * Transcrit un extrait audio (WAV en base64) via NVIDIA Riva gRPC relayé par /api/nvidia/audio,
 * avec reprise rapide sur erreur serveur (502/503) et bascule automatique vers nvidia/canary-1b-asr.
 */
async function transcribeAudio({ base64, language = "fr-FR" }) {
  if (!base64) return { text: "", raw: null };
  if (isNvidiaCloudMode()) {
    const err = new Error("NVIDIA Riva Audio (gRPC) est disponible uniquement en mode local. Utilise Groq Whisper ou Gemini Audio sur le cloud.");
    err.status = 501;
    err.isRetryable = false;
    throw err;
  }
  const apiKey = await nvidiaApiKey();
  if (!apiKey) {
    throw new Error("Aucune clé API NVIDIA configurée. Va dans 'Assistant IA' → Réglages pour l'ajouter.");
  }
  const primaryModel = (await nvidiaAsrModel()) || NVIDIA_DEFAULT_ASR_MODEL;

  try {
    return await requestNvidiaAudioOnce(apiKey, primaryModel, base64, language);
  } catch (firstErr) {
    if (!firstErr.isRetryable || firstErr.status === 0) {
      throw firstErr;
    }

    let lastErr = firstErr;
    // Sur 502/503 (ex. réveil worker NVCF / "failed to establish link to worker"), 1 nouvelle tentative.
    if (firstErr.status >= 500 && firstErr.status !== 501) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      try {
        return await requestNvidiaAudioOnce(apiKey, primaryModel, base64, language);
      } catch (retryErr) {
        lastErr = retryErr;
        if (!retryErr.isRetryable || retryErr.status === 0) {
          throw retryErr;
        }
      }
    }

    const tried = new Set([primaryModel]);
    for (const fallbackModel of NVIDIA_ASR_FALLBACK_CHAIN) {
      if (tried.has(fallbackModel)) continue;
      tried.add(fallbackModel);
      try {
        const result = await requestNvidiaAudioOnce(apiKey, fallbackModel, base64, language);
        if (typeof window !== "undefined" && typeof window.EM_COMMON?.toast === "function") {
          window.EM_COMMON.toast(`⚠️ ${primaryModel} indisponible (${lastErr.status}) → transcription via ${fallbackModel}`, 4000);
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

window.EM_NVIDIA = {
  callNvidia,
  transcribeAudio,
  nvidiaApiKey,
  nvidiaModel,
  nvidiaAsrModel,
  DEFAULT_MODEL: NVIDIA_DEFAULT_MODEL,
  MODEL_FALLBACK_CHAIN: NVIDIA_MODEL_FALLBACK_CHAIN,
  DEPRECATED_MODELS: [...NVIDIA_DEPRECATED_MODELS],
  DEFAULT_ASR_MODEL: NVIDIA_DEFAULT_ASR_MODEL,
  ASR_FALLBACK_CHAIN: NVIDIA_ASR_FALLBACK_CHAIN,
  friendlyFallbackMessage: (err) => nvidiaFriendlyMessage(0, err && err.message ? err.message : err),
};
