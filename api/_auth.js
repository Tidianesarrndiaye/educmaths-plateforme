// EducMaths EV-11 — Vérification JWT Supabase + liste blanche côté Vercel.
// Aucune dépendance npm externe : uniquement fetch standard.

function isCloudModeDisabled(env = process.env) {
  const raw = String(env?.EDUC_MATHS_CLOUD_MODE ?? "").trim().toLowerCase();
  return raw === "false" || raw === "0" || raw === "off" || raw === "no";
}

async function verifySupabaseUser(req) {
  if (isCloudModeDisabled(process.env)) {
    return { ok: false, status: 503, error: "Mode cloud désactivé sur le serveur." };
  }

  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, status: 503, error: "Supabase non configuré sur le serveur." };
  }

  const authHeader = String(req.headers.authorization || req.headers.Authorization || "");
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: "Authentification requise." };
  }
  const accessToken = match[1].trim();

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      apikey: supabaseAnonKey,
    },
  });

  if (!userRes.ok) {
    return { ok: false, status: 401, error: "Session invalide ou expirée." };
  }

  const user = await userRes.json();
  if (!user || !user.id || !user.email) {
    return { ok: false, status: 401, error: "Profil utilisateur invalide." };
  }

  // Vérification stricte de la liste blanche si ALLOWED_EMAILS ou service_role est configuré
  const envAllowlist = String(process.env.ALLOWED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (envAllowlist.length > 0 && !envAllowlist.includes(user.email.toLowerCase())) {
    return { ok: false, status: 403, error: "Ce compte n'est pas autorisé." };
  }

  if (serviceRoleKey) {
    const checkUrl = `${supabaseUrl}/rest/v1/allowed_users?select=email,role,is_active&email=eq.${encodeURIComponent(user.email.toLowerCase())}&limit=1`;
    const adminHeaders = { apikey: serviceRoleKey };
    if (serviceRoleKey.startsWith("eyJ")) {
      adminHeaders.Authorization = `Bearer ${serviceRoleKey}`;
    }
    const allowRes = await fetch(checkUrl, { headers: adminHeaders });
    if (allowRes.ok) {
      const rows = await allowRes.json();
      if (!Array.isArray(rows) || rows.length === 0 || rows[0].is_active === false) {
        return { ok: false, status: 403, error: "Compte absent ou désactivé de la liste blanche." };
      }
    }
  }

  return { ok: true, user, accessToken };
}

module.exports = { verifySupabaseUser, isCloudModeDisabled };
