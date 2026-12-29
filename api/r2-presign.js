// EducMaths EV-11 — Générateur d'URL signées Cloudflare R2 (AWS Signature V4).
// Implémentation pure Node.js crypto : aucune dépendance npm requise.
// Toutes les clés R2 sont strictement cloisonnées sous users/<user_id>/.
// Sur PUT, vérifie le type de fichier, la taille max (50 Mo) et le quota
// par utilisateur (500 Mo par défaut) dans Supabase.

const crypto = require("crypto");
const { verifySupabaseUser, isCloudModeDisabled } = require("./_auth");

const DEFAULT_QUOTA_BYTES = 500 * 1024 * 1024; // 500 Mo
const MAX_FILE_BYTES = 50 * 1024 * 1024;       // 50 Mo
const ALLOWED_EXTENSIONS = new Set([
  ".pdf", ".md", ".txt", ".png", ".jpg", ".jpeg", ".webp", ".svg",
]);

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(key, value) {
  return crypto.createHmac("sha256", key).update(value, "utf8").digest();
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function encodeR2Path(objectKey) {
  return String(objectKey || "")
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
}

function formatAmzDate(date) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function sanitizeKey(rawKey) {
  const key = String(rawKey || "").replace(/^\/+/, "");
  if (!key || key.includes("..") || key.includes("\\") || key.includes("\0")) {
    return null;
  }
  return key;
}

function getFileExtension(key) {
  const base = String(key || "").split("/").pop() || "";
  const idx = base.lastIndexOf(".");
  if (idx < 0) return "";
  return base.slice(idx).toLowerCase();
}

function checkQuotaAllowed({ usedBytes, incomingBytes, quotaBytes = DEFAULT_QUOTA_BYTES }) {
  const used = Math.max(0, Number(usedBytes) || 0);
  const incoming = Number(incomingBytes);
  const quota = Math.max(1, Number(quotaBytes) || DEFAULT_QUOTA_BYTES);

  if (!Number.isFinite(incoming) || incoming <= 0) {
    return { ok: false, status: 400, error: "Taille de fichier invalide." };
  }
  if (incoming > MAX_FILE_BYTES) {
    return { ok: false, status: 413, error: "Fichier trop volumineux (max 50 Mo par fichier)." };
  }
  if (used + incoming > quota) {
    const remainingMb = Math.max(0, (quota - used) / (1024 * 1024)).toFixed(1);
    const quotaMb = (quota / (1024 * 1024)).toFixed(0);
    return {
      ok: false,
      status: 413,
      error: `Quota dépassé (${quotaMb} Mo max). Espace restant : ${remainingMb} Mo.`,
      usedBytes: used,
      quotaBytes: quota,
      remainingBytes: Math.max(0, quota - used),
    };
  }
  return {
    ok: true,
    usedBytes: used,
    quotaBytes: quota,
    remainingBytes: quota - used - incoming,
  };
}

async function fetchExistingR2FileSize(key, accessToken) {
  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || "";
  if (!supabaseUrl || !supabaseAnonKey || !key) return 0;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/library_files?r2_key=eq.${encodeURIComponent(key)}&select=size_bytes&limit=1`,
      {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    if (!res.ok) return 0;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] ? Math.max(0, Number(rows[0].size_bytes) || 0) : 0;
  } catch (_) {
    return 0;
  }
}

async function fetchUserStorageUsage(user, accessToken) {
  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || "";
  const fallbackQuota = Number(process.env.DEFAULT_STORAGE_QUOTA_BYTES) || DEFAULT_QUOTA_BYTES;

  if (!supabaseUrl || !supabaseAnonKey) {
    return { usedBytes: 0, quotaBytes: fallbackQuota };
  }

  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/get_my_storage_usage`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    body: "{}",
  });
  if (!res.ok) {
    return { usedBytes: 0, quotaBytes: fallbackQuota };
  }
  const data = await res.json();
  return {
    usedBytes: Number(data?.used_bytes) || 0,
    quotaBytes: Number(data?.quota_bytes) || fallbackQuota,
  };
}

function buildPresignedR2Url({
  accountId,
  bucket,
  accessKeyId,
  secretAccessKey,
  objectKey,
  method = "GET",
  expiresIn = 900,
  now = new Date(),
}) {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = "auto";
  const service = "s3";
  const { amzDate, dateStamp } = formatAmzDate(now);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const canonicalUri = `/${encodeRfc3986(bucket)}/${encodeR2Path(objectKey)}`;
  const clampedExpiry = Math.max(60, Math.min(3600, Number(expiresIn) || 900));

  const queryParams = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(clampedExpiry),
    "X-Amz-SignedHeaders": "host",
  };

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join("&");

  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Méthode non autorisée" });
    return;
  }

  if (isCloudModeDisabled(process.env)) {
    res.status(503).json({ error: "Mode cloud désactivé sur le serveur." });
    return;
  }

  const accountId = process.env.R2_ACCOUNT_ID || "";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID || "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY || "";
  const bucket = process.env.R2_BUCKET_NAME || "";

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    res.status(503).json({ error: "Cloudflare R2 non configuré sur le serveur." });
    return;
  }

  const auth = await verifySupabaseUser(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (_) {
      res.status(400).json({ error: "JSON invalide." });
      return;
    }
  }

  const key = sanitizeKey(body?.key);
  const op = String(body?.operation || "get").toLowerCase();
  const method = op === "put" ? "PUT" : op === "delete" ? "DELETE" : "GET";
  const expiresIn = method === "GET" ? 1800 : 600;

  if (!key) {
    res.status(400).json({ error: "Clé de fichier invalide." });
    return;
  }

  const requiredPrefix = `users/${auth.user.id}/`;
  if (!key.startsWith(requiredPrefix)) {
    res.status(403).json({ error: "Accès refusé à cette clé R2." });
    return;
  }

  if (method === "PUT") {
    const ext = getFileExtension(key);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      res.status(400).json({ error: `Extension non autorisée (${ext || "aucune"}). Formats acceptés : PDF, MD, TXT, PNG, JPG, WEBP, SVG.` });
      return;
    }
    const [usage, existingSize] = await Promise.all([
      fetchUserStorageUsage(auth.user, auth.accessToken),
      fetchExistingR2FileSize(key, auth.accessToken),
    ]);
    const check = checkQuotaAllowed({
      usedBytes: Math.max(0, usage.usedBytes - existingSize),
      incomingBytes: body?.sizeBytes,
      quotaBytes: usage.quotaBytes,
    });
    if (!check.ok) {
      res.status(check.status).json({
        error: check.error,
        usedBytes: check.usedBytes,
        quotaBytes: check.quotaBytes,
        remainingBytes: check.remainingBytes,
      });
      return;
    }
  }

  const url = buildPresignedR2Url({
    accountId,
    bucket,
    accessKeyId,
    secretAccessKey,
    objectKey: key,
    method,
    expiresIn,
  });

  res.status(200).json({
    url,
    key,
    method,
    expiresIn,
  });
}

handler.buildPresignedR2Url = buildPresignedR2Url;
handler.sanitizeKey = sanitizeKey;
handler.checkQuotaAllowed = checkQuotaAllowed;
handler.DEFAULT_QUOTA_BYTES = DEFAULT_QUOTA_BYTES;
handler.MAX_FILE_BYTES = MAX_FILE_BYTES;
module.exports = handler;
