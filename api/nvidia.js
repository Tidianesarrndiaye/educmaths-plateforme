// EducMaths — Proxy serverless Vercel pour NVIDIA NIM chat/completions.
// L'API NVIDIA n'autorise pas le CORS navigateur : ce relais exige une session
// Supabase valide (liste blanche allowed_users via api/_auth.js) et transmet
// la clé fournie par l'utilisateur dans `x-nvidia-api-key` sans rien stocker.

const { verifySupabaseUser, isCloudModeDisabled } = require("./_auth");

const NVIDIA_CHAT_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";
const NVIDIA_TIMEOUT_MS = 85000;

async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: { message: "Méthode non autorisée." } });
    return;
  }

  if (isCloudModeDisabled(process.env)) {
    res.status(503).json({ error: { message: "Mode cloud désactivé sur le serveur." } });
    return;
  }

  const auth = await verifySupabaseUser(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: { message: auth.error } });
    return;
  }

  const rawKey = String(req.headers["x-nvidia-api-key"] || "").trim();
  if (!rawKey) {
    res.status(400).json({ error: { message: "En-tête x-nvidia-api-key manquant." } });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (_) {
      res.status(400).json({ error: { message: "Corps JSON invalide." } });
      return;
    }
  }
  if (!body || typeof body !== "object" || !body.model || !Array.isArray(body.messages)) {
    res.status(400).json({ error: { message: "Champs model et messages requis." } });
    return;
  }

  const payload = {
    model: String(body.model),
    messages: body.messages,
  };
  if (body.max_tokens !== undefined) payload.max_tokens = Number(body.max_tokens) || 2048;
  if (typeof body.temperature === "number" && Number.isFinite(body.temperature)) {
    payload.temperature = body.temperature;
  }

  const hasAbort = typeof AbortController === "function";
  const controller = hasAbort ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch (_) { /* ignore */ }
      }, NVIDIA_TIMEOUT_MS)
    : null;

  try {
    const upstream = await fetch(NVIDIA_CHAT_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${rawKey}`,
      },
      body: JSON.stringify(payload),
      ...(controller ? { signal: controller.signal } : {}),
    });
    const text = await upstream.text();
    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    res.setHeader("Content-Type", contentType);
    res.status(upstream.status).send(text);
  } catch (err) {
    if (timedOut || err?.name === "AbortError") {
      res.status(504).json({ error: { message: "Délai dépassé auprès de NVIDIA NIM." } });
      return;
    }
    res.status(502).json({ error: { message: `Erreur relais NVIDIA NIM : ${err?.message || "inconnue"}` } });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = handler;
