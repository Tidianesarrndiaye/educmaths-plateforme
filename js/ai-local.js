/*
============================================================
   EducMaths — client IA locale (Ollama / LM Studio) & ASR local (Whisper)

   Relais via le serveur local (`python outils/serveur.py`) :
   - GET  /api/local/models?baseUrl=...
   - POST /api/local/chat
   - POST /api/asr/local (faster-whisper / whisper optionnel)

   Strictement limité à localhost / 127.0.0.1 / ::1 : aucune donnée ne quitte
   la machine lorsque le fournisseur "local" est sélectionné.
============================================================
*/

(function () {
  const LOCAL_DEFAULT_URL = "http://127.0.0.1:11434/v1";
  const LOCAL_LMSTUDIO_URL = "http://127.0.0.1:1234/v1";
  const LOCAL_DEFAULT_MODEL = "qwen3:8b";
  const LOCAL_DEFAULT_ASR_MODEL = "base";
  const LOCAL_CHAT_TIMEOUT_MS = 180000;
  const LOCAL_ASR_TIMEOUT_MS = 120000;

  async function localBaseUrl() {
    const val = await EM_DB.getSetting("local_ai_url", LOCAL_DEFAULT_URL);
    return String(val || LOCAL_DEFAULT_URL).trim().replace(/\/+$/, "");
  }

  async function localModel() {
    const val = await EM_DB.getSetting("local_ai_model", "");
    return String(val || "").trim();
  }

  async function localApiKey() {
    const val = await EM_DB.getSetting("local_ai_api_key", "");
    return String(val || "").trim();
  }

  async function localAsrModel() {
    const val = await EM_DB.getSetting("local_asr_model", LOCAL_DEFAULT_ASR_MODEL);
    return String(val || LOCAL_DEFAULT_ASR_MODEL).trim();
  }

  function isCloudModeActive() {
    return Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
  }

  async function isLocalConfigured() {
    if (isCloudModeActive()) return false;
    const model = await localModel();
    const enabled = await EM_DB.getSetting("local_ai_enabled", false);
    const activeProvider = await EM_DB.getSetting("ai_provider", "");
    return Boolean(model && (enabled || activeProvider === "local"));
  }

  async function isLocalAsrEnabled() {
    if (isCloudModeActive()) return false;
    return Boolean(await EM_DB.getSetting("local_asr_enabled", false));
  }

  function localFriendlyMessage(status, detail) {
    const msg = String(detail || "");
    if (status === 400 && /non autorisé|loopback/i.test(msg)) {
      return "L'URL locale doit pointer vers localhost, 127.0.0.1 ou ::1.";
    }
    if (status === 404) {
      return "Modèle local introuvable. Vérifie le nom exact (ex. `ollama list`) ou charge le modèle dans LM Studio.";
    }
    if (status === 501) {
      return "Moteur local non installé. Consulte docs/modeles-locaux.md pour l'installation.";
    }
    if (status === 502 || status === 0 || /network|fetch|injoignable/i.test(msg)) {
      return "Serveur IA local injoignable. Vérifie qu'Ollama (11434) ou LM Studio (1234) et `python outils/serveur.py` sont démarrés.";
    }
    return "Erreur du modèle IA local. Vérifie l'URL et le modèle dans les Réglages.";
  }

  function blockToOpenAiPart(block) {
    if (typeof block === "string") return { type: "text", text: block };
    if (block?.type === "text") return { type: "text", text: block.text };
    if (block?.type === "image" && block.source?.data) {
      return {
        type: "image_url",
        image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` },
      };
    }
    if (block?.type === "document") {
      return {
        type: "text",
        text: "[Document PDF joint — utilise un extrait texte/RAG pour les modèles locaux.]",
      };
    }
    return { type: "text", text: JSON.stringify(block) };
  }

  async function fetchWithTimeout(url, init, timeoutMs) {
    const hasAbort = typeof AbortController === "function" && timeoutMs > 0;
    const controller = hasAbort ? new AbortController() : null;
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => {
          timedOut = true;
          try { controller.abort(); } catch (_) { /* ignore */ }
        }, timeoutMs)
      : null;
    try {
      return await fetch(url, controller ? { ...init, signal: controller.signal } : init);
    } catch (networkErr) {
      if (timedOut || networkErr?.name === "AbortError") {
        const err = new Error(`Délai dépassé (${Math.round(timeoutMs / 1000)} s) sur le modèle local.`);
        err.status = 408;
        err.isRetryable = true;
        throw err;
      }
      const err = new Error(localFriendlyMessage(0, networkErr.message) + " Détail : " + networkErr.message);
      err.status = 0;
      err.isRetryable = true;
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function listModels(baseUrlOverride = null) {
    if (isCloudModeActive()) {
      throw new Error("Les modèles locaux (Ollama / LM Studio) sont désactivés en mode cloud.");
    }
    const baseUrl = String(baseUrlOverride || (await localBaseUrl())).trim();
    const apiKey = await localApiKey();
    const headers = {};
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    const res = await fetchWithTimeout(
      `/api/local/models?baseUrl=${encodeURIComponent(baseUrl)}`,
      { method: "GET", headers, cache: "no-store" },
      8000,
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      const detail = data?.error?.message || `HTTP ${res.status}`;
      const err = new Error(localFriendlyMessage(res.status, detail) + " Détail : " + detail);
      err.status = res.status;
      throw err;
    }
    return Array.isArray(data.models) ? data.models : [];
  }

  async function callLocal({ system, messages, maxTokens = 2048, temperature = null, model: modelOverride = null, baseUrl: urlOverride = null }) {
    if (isCloudModeActive()) {
      const err = new Error("Les modèles locaux (Ollama / LM Studio) sont indisponibles en mode cloud.");
      err.status = 501;
      err.isRetryable = false;
      throw err;
    }
    const baseUrl = String(urlOverride || (await localBaseUrl())).trim();
    const model = String(modelOverride || (await localModel()) || LOCAL_DEFAULT_MODEL).trim();
    if (!model) {
      throw new Error("Aucun modèle IA local configuré. Renseigne-le dans Réglages → Local (Ollama / LM Studio).");
    }
    const apiKey = await localApiKey();
    const outMessages = [];
    if (system) outMessages.push({ role: "system", content: system });
    for (const m of messages || []) {
      outMessages.push({
        role: m.role,
        content: Array.isArray(m.content) ? m.content.map(blockToOpenAiPart) : m.content,
      });
    }
    const headers = { "content-type": "application/json" };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    const payload = { baseUrl, model, messages: outMessages, max_tokens: maxTokens };
    if (typeof temperature === "number" && Number.isFinite(temperature)) payload.temperature = temperature;

    const res = await fetchWithTimeout(
      "/api/local/chat",
      { method: "POST", headers, body: JSON.stringify(payload) },
      LOCAL_CHAT_TIMEOUT_MS,
    );
    if (!res.ok) {
      const rawText = await res.text().catch(() => "");
      let detail = rawText;
      try {
        const j = JSON.parse(rawText);
        detail = j.error?.message || j.detail || j.message || rawText;
      } catch (_) { /* ignore */ }
      const err = new Error(localFriendlyMessage(res.status, detail) + " Détail : " + detail);
      err.status = res.status;
      err.isRetryable = res.status === 429 || (res.status >= 500 && res.status !== 501);
      throw err;
    }
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content ?? "";
    const rawText = Array.isArray(content) ? content.map((p) => p.text || "").join("\n") : String(content || "");
    const text = rawText.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim() || rawText;
    return {
      text,
      raw: data,
      model,
      truncated: data.choices?.[0]?.finish_reason === "length",
    };
  }

  async function transcribeAudioLocal({ base64, mimeType = "audio/wav", language = "fr-FR", model: modelOverride = null }) {
    if (!base64) return { text: "", raw: null };
    if (isCloudModeActive()) {
      const err = new Error("Whisper local est indisponible en mode cloud.");
      err.status = 501;
      err.isRetryable = false;
      throw err;
    }
    const model = String(modelOverride || (await localAsrModel()) || LOCAL_DEFAULT_ASR_MODEL).trim();
    const cleanMime = String(mimeType || "audio/wav").split(";")[0].trim().toLowerCase() || "audio/wav";
    const res = await fetchWithTimeout(
      "/api/asr/local",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audioBase64: base64, mimeType: cleanMime, language, model }),
      },
      LOCAL_ASR_TIMEOUT_MS,
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data?.error?.message || `HTTP ${res.status}`;
      const err = new Error(localFriendlyMessage(res.status, detail) + " Détail : " + detail);
      err.status = res.status;
      err.isRetryable = res.status >= 500 && res.status !== 501;
      throw err;
    }
    return { text: String(data.text || "").trim(), raw: data, model: data.model || model, engine: data.engine || "faster-whisper" };
  }

  window.EM_LOCAL = {
    callLocal,
    listModels,
    transcribeAudioLocal,
    localBaseUrl,
    localModel,
    localApiKey,
    localAsrModel,
    isLocalConfigured,
    isLocalAsrEnabled,
    DEFAULT_URL: LOCAL_DEFAULT_URL,
    LMSTUDIO_URL: LOCAL_LMSTUDIO_URL,
    DEFAULT_MODEL: LOCAL_DEFAULT_MODEL,
    DEFAULT_ASR_MODEL: LOCAL_DEFAULT_ASR_MODEL,
    friendlyFallbackMessage: (err) => localFriendlyMessage(err?.status || 0, err?.message || err),
  };
})();
