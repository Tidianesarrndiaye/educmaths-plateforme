/* ============================================================
   EducMaths — recalcul des vraies dates de l'année en cours
   à partir de la trame (prototype) de l'EDT.

   La rentrée S7 a lieu le 02/09 (réglable dans Assistant IA → Réglages),
   qui peut tomber n'importe quel jour de la semaine. Le fichier Excel fourni
   est l'exemple de l'année dernière : on garde sa STRUCTURE (jour de la
   semaine + créneau horaire pour chaque cours) mais on recalcule les dates
   réelles à partir de la rentrée choisie, en ancrant la grille Lun..Ven sur
   le lundi de la semaine de rentrée (voir getWeekGridStart).
   ============================================================ */

const DEFAULT_SEMESTER_START = "2026-09-02"; // vraie date de rentrée (un mercredi)

async function getSemesterStart() {
  if (typeof window !== "undefined" && window.EM_WORKSPACE && typeof window.EM_WORKSPACE.getActiveSemester === "function") {
    try {
      const sem = await window.EM_WORKSPACE.getActiveSemester();
      if (sem && sem.startDate) return sem.startDate;
    } catch (_) { /* repli */ }
  }
  const v = await EM_DB.getSetting("semestre_start", DEFAULT_SEMESTER_START);
  return v || DEFAULT_SEMESTER_START;
}

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function todayLocalIso() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

/** Lundi de la semaine calendaire contenant la date ISO donnée. */
function mondayOfWeek(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  const dow = d.getUTCDay(); // 0=dim, 1=lun, ..., 6=sam
  d.setUTCDate(d.getUTCDate() - ((dow + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Ancre de la grille EDT (colonnes Lun..Ven, formule week_index*7 + day_offset).
 *  La rentrée réelle peut tomber n'importe quel jour de la semaine (ex: mercredi) :
 *  on ancre donc la grille sur le lundi de sa semaine pour que les colonnes Lun..Ven
 *  restent alignées sur les vrais jours de la semaine, quelle que soit la date de rentrée. */
async function getWeekGridStart() {
  return mondayOfWeek(await getSemesterStart());
}

/** Renvoie la date ISO réelle pour un week_index (0-based) + day_offset (0=Lun..4=Ven). */
async function realDateFor(weekIndex, dayOffset) {
  const start = await getWeekGridStart();
  if (weekIndex == null) return null;
  return addDays(start, weekIndex * 7 + (dayOffset || 0));
}

/** Renvoie l'index de semaine courant (0-based), clampé à [0, maxIndex]. */
async function currentWeekIndex(maxIndex) {
  const start = await getWeekGridStart();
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

async function buildFullScheduleContext(options = {}) {
  const weeks = options.weeks || window.EDT_WEEKS || [];
  const tdGroup = (options.tdGroup || "").trim();
  const langGroup = (options.langGroup || "").trim();
  const dayNames = ["Lun", "Mar", "Mer", "Jeu", "Ven"];
  const now = new Date();
  const todayIso = todayLocalIso();
  const todayLabel = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const gridStart = await getWeekGridStart();
  const currentIndex = await currentWeekIndex(weeks.length - 1);
  const profile = typeof window !== "undefined" && window.EM_WORKSPACE?.getProfileSync ? window.EM_WORKSPACE.getProfileSync() : null;
  const sem = typeof window !== "undefined" && window.EM_WORKSPACE?.getActiveSemesterSync ? window.EM_WORKSPACE.getActiveSemesterSync() : null;
  const groupValues = options.groupValues || { td: tdGroup, langue: langGroup };
  let text = `Date du jour : ${todayLabel} (${todayIso}).\n`;
  text += `Nous sommes dans la semaine ${currentIndex + 1}${sem?.label ? ` (${sem.label})` : " du semestre"}.\n`;
  text += "Emploi du temps complet du semestre, avec les vraies dates calculées :\n";
  for (let index = 0; index < weeks.length; index++) {
    const week = weeks[index];
    const monday = addDays(gridStart, index * 7);
    const friday = addDays(gridStart, index * 7 + 4);
    text += `\nSemaine ${index + 1} (${monday} au ${friday})${index === currentIndex ? " — semaine actuelle" : ""} :\n`;
    for (const slot of week.slots || []) {
      for (let dayIndex = 0; dayIndex < dayNames.length; dayIndex++) {
        const day = dayNames[dayIndex];
        const date = addDays(gridStart, index * 7 + dayIndex);
        let entries = (slot.entries?.[day] || []).filter((entry) => {
          const value = entry.trim();
          return Boolean(value) && value.toLowerCase() !== "pause";
        });
        if (typeof window !== "undefined" && window.EM_WORKSPACE?.filterScheduleEntries && profile) {
          entries = window.EM_WORKSPACE.filterScheduleEntries(entries, groupValues, profile);
        } else {
          entries = entries.filter((entry) => {
            const value = entry.trim();
            const td = /^GRPTD\s*(\d)/i.exec(value);
            const lang = /^G\s*(\d{1,2})\s*(?:ANG|FR)\b/i.exec(value);
            if (td && tdGroup && td[1] !== tdGroup) return false;
            if (lang && langGroup && lang[1] !== langGroup) return false;
            return true;
          });
        }
        if (entries.length) text += `- ${day} ${date}, ${slot.time} : ${entries.join(" | ")}\n`;
      }
    }
  }
  return text;
}

window.EM_DATE = { getSemesterStart, getWeekGridStart, realDateFor, currentWeekIndex, addDays, todayLocalIso, daysUntil, buildFullScheduleContext, DEFAULT_SEMESTER_START };
