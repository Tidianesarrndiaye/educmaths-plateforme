// EducMaths EV-11 — Expose uniquement la configuration publique (zéro secret).
// Permet de garder le frontend statique sans étape de build.

const { isCloudModeDisabled } = require("./_auth");

const DEFAULT_QUOTA_BYTES = 500 * 1024 * 1024; // 500 Mo par utilisateur
const MAX_FILE_BYTES = 50 * 1024 * 1024;       // 50 Mo par fichier

module.exports = function handler(req, res) {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Méthode non autorisée" });
    return;
  }

  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || "";
  const disabled = isCloudModeDisabled(process.env);
  const cloudMode = String(process.env.EDUC_MATHS_CLOUD_MODE || "").trim().toLowerCase();
  const enabled = !disabled && (
    cloudMode === "1" ||
    cloudMode === "true" ||
    Boolean(supabaseUrl && supabaseAnonKey)
  );

  const r2Enabled = enabled && Boolean(
    process.env.R2_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET_NAME
  );

  res.status(200).json({
    enabled,
    supabaseUrl: enabled ? supabaseUrl : "",
    supabaseAnonKey: enabled ? supabaseAnonKey : "",
    r2Enabled,
    defaultQuotaBytes: Number(process.env.DEFAULT_STORAGE_QUOTA_BYTES) || DEFAULT_QUOTA_BYTES,
    maxFileBytes: MAX_FILE_BYTES,
  });
};
