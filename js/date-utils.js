/* ============================================================
   EducMaths — recalcul des vraies dates de l'année en cours
   à partir de la trame (prototype) de l'EDT.

   La rentrée S7 a lieu le 02/09 (réglable dans Assistant IA → Réglages).
   Le fichier Excel fourni est l'exemple de l'année dernière : on garde
   sa STRUCTURE (jour de la semaine + créneau horaire pour chaque cours)
   mais on recalcule les dates réelles à partir de la rentrée choisie.
   ============================================================ */

const DEFAULT_SEMESTER_START = "2026-09-02"; // Lun 2 septembre

async function getSemesterStart() {
  const v = await EM_DB.getSetting("semestre_start", DEFAULT_SEMESTER_START);
  return v || DEFAULT_SEMESTER_START;
}

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Renvoie la date ISO réelle pour un week_index (0-based) + day_offset (0=Lun..4=Ven). */
async function realDateFor(weekIndex, dayOffset) {
  const start = await getSemesterStart();
  if (weekIndex == null) return null;
  return addDays(start, weekIndex * 7 + (dayOffset || 0));
}

/** Renvoie l'index de semaine courant (0-based), clampé à [0, maxIndex]. */
async function currentWeekIndex(maxIndex) {
  const start = await getSemesterStart();
  const startDate = new Date(`${start}T12:00:00Z`);
  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const startUtc = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate());
  const diffDays = Math.floor((todayUtc - startUtc) / 86400000);
  let idx = Math.floor(diffDays / 7);
  if (idx < 0) idx = 0;
  if (maxIndex != null && idx > maxIndex) idx = maxIndex;
  return idx;
}

function daysUntil(iso) {
  const target = new Date(`${iso}T12:00:00Z`);
  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const targetUtc = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  return Math.round((targetUtc - todayUtc) / 86400000);
}

window.EM_DATE = { getSemesterStart, realDateFor, currentWeekIndex, addDays, daysUntil, DEFAULT_SEMESTER_START };
