/* ============================================================
   EducMaths — logique de la page d'accueil
   ============================================================ */

(function () {
const FIRST_NAME = "Ahmed Tidiane Sarr";
const LAST_NAME = "NDIAYE";
const MATH_KEYWORDS = ["bifurcation", "dérivées partielles", "optimisation stochastique", "edp"];
let MOUNT_SEQ = 0;

// Même logique que dans app-planning.js : une ligne d'EDT propre à un groupe TD/TP
// commence par "GRPTD<n>" ; les cours de langues utilisent leur propre numérotation
// 1 à 12 ("G1 ANG : ...", "G12 FR : ..."). Sans ce filtre, la carte "Aujourd'hui"
// affiche les créneaux de TOUS les groupes au lieu de ceux de l'utilisateur.
const GRPTD_RE = /^GRPTD\s*(\d)/i;
const GLANG_RE = /^G\s*(\d{1,2})\s*(?:ANG|FR)\b/i;
let MY_GROUP = "2";
let MY_LANG_GROUP = "12";

function filterEntriesForMyGroup(entries) {
  return entries.filter((t) => {
    const trimmed = t.trim();
    const mTd = GRPTD_RE.exec(trimmed);
    if (mTd) return !MY_GROUP || mTd[1] === MY_GROUP;
    const mLang = GLANG_RE.exec(trimmed);
    if (mLang) return !MY_LANG_GROUP || mLang[1] === MY_LANG_GROUP;
    return true;
  });
}

function isMathEntry(text) {
  const low = text.toLowerCase();
  return MATH_KEYWORDS.some((k) => low.includes(k));
}

async function renderGreeting() {
  const start = await EM_DATE.getSemesterStart();
  const diff = EM_DATE.daysUntil(start);
  document.getElementById("greeting").textContent = `Bonjour ${FIRST_NAME} ${LAST_NAME} 👋`;
  const today = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  document.getElementById("subheading").textContent = `${today[0].toUpperCase() + today.slice(1)} — Semestre 7, École Centrale Casablanca`;

  const box = document.getElementById("countdown-box");
  if (diff > 0) {
    box.innerHTML = `<div class="label">Rentrée S7</div><div class="value">J-${diff}</div><div class="hint">${EM_COMMON.fmtDate(start)}</div>`;
  } else if (diff === 0) {
    box.innerHTML = `<div class="label">Aujourd'hui</div><div class="value">🎉 Rentrée !</div>`;
  } else {
    box.innerHTML = `<div class="label">Semestre en cours</div><div class="value">Semaine ${Math.floor(-diff / 7) + 1}</div><div class="hint">Rentrée le ${EM_COMMON.fmtDate(start)}</div>`;
  }
}

async function renderOverallStats() {
  const stats = await EM_STATS.computeOverallStats();
  const box = document.getElementById("overall-stats");
  box.innerHTML = `
    <div class="stat-tile">
      <div class="label">Niveau général — Maths</div>
      <div class="value" style="color:${stats.level.color}">${stats.level.label}</div>
      <div class="progress-bar"><span style="width:${stats.avgGlobal}%; background:${stats.level.color}"></span></div>
      <div class="hint">${stats.avgGlobal}% de maîtrise globale</div>
    </div>
    <div class="stat-tile">
      <div class="label">Cours terminés</div>
      <div class="value">${stats.totalCompleted} / ${stats.totalCourses}</div>
      <div class="hint">tous cours confondus</div>
    </div>
    <div class="stat-tile">
      <div class="label">Tests de maîtrise réalisés</div>
      <div class="value">${stats.testsDone}</div>
      <div class="hint">résultats enregistrés</div>
    </div>
  `;
  return stats;
}

async function renderSubjectCards(stats) {
  const grid = document.getElementById("subjects-grid");
  if (!stats.perSubject.length) {
    grid.innerHTML = `<div class="empty-state"><div class="big-ic">📚</div>Aucune matière pour l'instant.</div>`;
    return;
  }
  grid.innerHTML = stats.perSubject
    .map((s) => {
      return `
      <a class="subject-card" style="--subject-color:${s.subject.color}" href="matiere.html?slug=${encodeURIComponent(s.slug)}">
        <div class="top">
          <div>
            <div class="name">${EM_COMMON.escapeHtml(s.subject.shortName || s.subject.name)}</div>
            <div class="prof">${EM_COMMON.escapeHtml(s.subject.prof || "")}</div>
          </div>
          <span class="badge" style="color:${s.level.color}; background:${s.level.color}22;">${s.level.label}</span>
        </div>
        <div class="progress-bar"><span style="width:${s.completionPct}%; background:${s.subject.color}"></span></div>
        <div class="metrics">
          <div>Maîtrisé<br><b>${s.completionPct}%</b></div>
          <div>Cours<br><b>${s.completedCount}/${s.total}</b></div>
          <div>Tests<br><b>${s.avgTestScore !== null ? s.avgTestScore + "%" : "—"}</b></div>
        </div>
      </a>`;
    })
    .join("");
}

async function renderTodayBox() {
  const box = document.getElementById("today-box");
  const weeks = await EM_DB.getScheduleWeeks();
  if (!weeks.length) {
    box.innerHTML = `<span style="color:var(--muted)">Pas d'emploi du temps chargé.</span>`;
    return;
  }
  const wi = await EM_DATE.currentWeekIndex(weeks.length - 1);
  const week = weeks[wi];
  const dayNames = ["Lun", "Mar", "Mer", "Jeu", "Ven"];
  const start = await EM_DATE.getWeekGridStart();
  const todayIso = new Date().toISOString().slice(0, 10);

  let todayDay = null;
  for (let d = 0; d < 5; d++) {
    const iso = EM_DATE.addDays(start, wi * 7 + d);
    if (iso === todayIso) todayDay = dayNames[d];
  }

  if (!todayDay) {
    // weekend ou hors période : montrer le prochain jour de cours (lundi de la semaine courante ou suivante)
    box.innerHTML = `<span style="color:var(--muted)">Pas de cours aujourd'hui. Consulte l'emploi du temps de la semaine.</span>`;
    return;
  }

  let html = "";
  for (const slot of week.slots) {
    const entries = filterEntriesForMyGroup(
      (slot.entries[todayDay] || []).filter((t) => t.trim().toLowerCase() !== "pause")
    );
    if (!entries.length) continue;
    html += `<div style="margin-bottom:10px;"><b style="font-size:12px;">${slot.time}</b>`;
    for (const e of entries) {
      html += `<div class="edt-entry ${isMathEntry(e) ? "math" : ""}">${EM_COMMON.escapeHtml(e)}</div>`;
    }
    html += `</div>`;
  }
  box.innerHTML = html || `<span style="color:var(--muted)">Rien de programmé.</span>`;
}

async function renderDeadlines(stats) {
  const box = document.getElementById("deadlines-box");
  const items = [];
  for (const s of stats.perSubject) {
    for (const key of ["exam", "rattrapage"]) {
      const ev = s.subject[key];
      if (!ev) continue;
      const iso = await EM_DATE.realDateFor(ev.week_index, ev.day_offset);
      const diff = EM_DATE.daysUntil(iso);
      if (diff >= -1) {
        items.push({
          label: `${key === "exam" ? "Examen" : "Rattrapage"} — ${s.subject.shortName}`,
          iso, diff, color: s.subject.color, room: ev.room,
        });
      }
    }
  }
  items.sort((a, b) => a.diff - b.diff);
  if (!items.length) {
    box.innerHTML = `<span style="color:var(--muted)">Aucune échéance à venir.</span>`;
    return;
  }
  box.innerHTML = items
    .slice(0, 5)
    .map(
      (it) => `<div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--border);">
        <span><span class="badge-dot" style="background:${it.color}"></span>${EM_COMMON.escapeHtml(it.label)}</span>
        <span style="color:var(--muted); font-size:12px;">${it.diff === 0 ? "aujourd'hui" : "J-" + it.diff}</span>
      </div>`
    )
    .join("");
}

async function renderRevisionPlan() {
  const box = document.getElementById("revision-box");
  if (!box) return;
  let plan = [];
  try {
    plan = await EM_STATS.computeRevisionPlan({ limit: 5 });
  } catch (e) {
    console.warn("Plan de révision indisponible", e);
  }
  if (!plan.length) {
    box.innerHTML = `<span style="color:var(--muted)">Rien d'urgent : aucun examen proche à préparer.</span>`;
    return;
  }
  box.innerHTML = plan
    .map((it) => `<a href="cours.html?slug=${encodeURIComponent(it.slug)}&id=${encodeURIComponent(it.courseId)}" style="display:block; padding:6px 0; border-bottom:1px solid var(--border); color:inherit; text-decoration:none;">
        <div style="display:flex; justify-content:space-between; gap:8px;">
          <span><span class="badge-dot" style="background:${it.color}"></span>${EM_COMMON.escapeHtml(it.courseTitle)}</span>
          <span style="color:${it.reminder ? "#dc2626" : "var(--muted)"}; font-size:12px; white-space:nowrap;">${it.reminder ? "⏰ " : ""}${it.examLabel} J-${it.daysToExam}</span>
        </div>
        <div style="color:var(--muted); font-size:12px;">${EM_COMMON.escapeHtml(it.subjectName)} · ${EM_COMMON.escapeHtml(it.reason)}</div>
      </a>`)
    .join("");
}

async function mount({ reloadSidebarSubjects = false } = {}) {
  const seq = ++MOUNT_SEQ;
  EM_COMMON.ensureSidebar("dashboard", { reloadSubjects: reloadSidebarSubjects });
  MY_GROUP = await EM_DB.getSetting("mon_groupe_td", "2");
  MY_LANG_GROUP = await EM_DB.getSetting("mon_groupe_langue", "12");
  if (seq !== MOUNT_SEQ) return;
  await renderGreeting();
  if (seq !== MOUNT_SEQ) return;
  const stats = await renderOverallStats();
  if (seq !== MOUNT_SEQ) return;
  await renderSubjectCards(stats);
  if (seq !== MOUNT_SEQ) return;
  await renderTodayBox();
  if (seq !== MOUNT_SEQ) return;
  await renderDeadlines(stats);
  if (seq !== MOUNT_SEQ) return;
  await renderRevisionPlan();
}

function unmount() {
  MOUNT_SEQ++;
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("index.html", { mount, unmount });
} else {
  mount();
}
})();
