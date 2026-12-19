/* ============================================================
   EducMaths — logique de la page d'accueil
   ============================================================ */

(function () {
let MOUNT_SEQ = 0;
let ACTIVE_GROUP_VALUES = {};
let ACTIVE_PROFILE = null;
let WORKSPACE_HANDLER = null;
let INITIAL_SETUP_PROMPTED = false;

function filterEntriesForMyGroup(entries) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.filterScheduleEntries) {
    return window.EM_WORKSPACE.filterScheduleEntries(entries, ACTIVE_GROUP_VALUES, ACTIVE_PROFILE);
  }
  return entries;
}

function isHighlightedEntry(text) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.isHighlightedScheduleEntry) {
    return window.EM_WORKSPACE.isHighlightedScheduleEntry(text, ACTIVE_PROFILE);
  }
  return false;
}

async function renderGreeting() {
  const ws = typeof window !== "undefined" ? window.EM_WORKSPACE : null;
  const profile = ACTIVE_PROFILE || (ws ? await ws.getProfile() : null) || {};
  const semester = (ws ? await ws.getActiveSemester() : null) || { code: "S7", label: "Semestre 7", startDate: EM_DATE.DEFAULT_SEMESTER_START, archived: false };
  const start = await EM_DATE.getSemesterStart();
  const diff = EM_DATE.daysUntil(start);
  const studentName = String(profile.studentName || "").trim();
  document.getElementById("greeting").textContent = studentName ? `Bonjour ${studentName} 👋` : "Bonjour 👋";
  const today = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  const instPart = profile.institution || profile.institutionShort || profile.level || "";
  const periodLabel = [semester.label || semester.code, semester.cycle, instPart].filter(Boolean).join(" — ");
  document.getElementById("subheading").textContent = `${today[0].toUpperCase() + today.slice(1)}${periodLabel ? " — " + periodLabel : ""}`;

  const box = document.getElementById("countdown-box");
  if (semester.archived) {
    box.innerHTML = `<div class="label">Archive (${EM_COMMON.escapeHtml(semester.code || semester.label)})</div><div class="value">📦 Archivé</div><div class="hint">${EM_COMMON.escapeHtml(semester.academicYear || EM_COMMON.fmtDate(start))}</div>`;
  } else if (diff > 0) {
    box.innerHTML = `<div class="label">Rentrée ${EM_COMMON.escapeHtml(semester.code || semester.label)}</div><div class="value">J-${diff}</div><div class="hint">${EM_COMMON.fmtDate(start)}</div>`;
  } else if (diff === 0) {
    box.innerHTML = `<div class="label">Aujourd'hui</div><div class="value">🎉 Rentrée !</div>`;
  } else {
    box.innerHTML = `<div class="label">${EM_COMMON.escapeHtml(semester.label || "Semestre")} en cours</div><div class="value">Semaine ${Math.floor(-diff / 7) + 1}</div><div class="hint">Rentrée le ${EM_COMMON.fmtDate(start)}</div>`;
  }
}

async function renderOverallStats() {
  const stats = await EM_STATS.computeOverallStats();
  const domainLabel = ACTIVE_PROFILE?.domainLabel || "Général";
  const box = document.getElementById("overall-stats");
  box.innerHTML = `
    <div class="stat-tile">
      <div class="label">Niveau général — ${EM_COMMON.escapeHtml(domainLabel)}</div>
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
      html += `<div class="edt-entry ${isHighlightedEntry(e) ? "math" : ""}">${EM_COMMON.escapeHtml(e)}</div>`;
    }
    html += `</div>`;
  }
  box.innerHTML = html || `<span style="color:var(--muted)">Rien de programmé.</span>`;
}

function fmtDayShort(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  const wd = d.toLocaleDateString("fr-FR", { weekday: "short", timeZone: "UTC" }).replace(".", "");
  const dm = d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).replace(".", "");
  return { wd: wd[0].toUpperCase() + wd.slice(1), dm };
}

function diffTone(diff) {
  if (diff <= 3) return "#dc2626";
  if (diff <= 7) return "#d97706";
  return "var(--muted)";
}

async function renderDeadlines(stats) {
  const box = document.getElementById("deadlines-box");
  const items = [];
  for (const s of stats.perSubject) {
    for (const key of ["exam", "rattrapage"]) {
      const ev = s.subject[key];
      if (!ev || ev.week_index == null) continue;
      const iso = await EM_DATE.realDateFor(ev.week_index, ev.day_offset);
      const diff = EM_DATE.daysUntil(iso);
      if (diff >= -1) {
        items.push({
          kind: key === "exam" ? "Examen" : "Rattrapage",
          name: s.subject.shortName || s.subject.name,
          iso, diff, color: s.subject.color, room: ev.room, time: ev.time,
        });
      }
    }
  }
  items.sort((a, b) => a.diff - b.diff || a.name.localeCompare(b.name));
  if (!items.length) {
    box.innerHTML = `<span style="color:var(--muted)">Aucune échéance à venir.</span>`;
    return;
  }
  const VISIBLE = 6;
  const row = (it) => {
    const { wd, dm } = fmtDayShort(it.iso);
    const meta = [it.time, it.room].filter(Boolean).join(" · ");
    return `<div style="display:flex; align-items:center; gap:10px; padding:7px 0; border-bottom:1px solid var(--border);">
        <div style="min-width:54px; text-align:center; border-left:3px solid ${it.color}; padding-left:8px; line-height:1.2;">
          <div style="font-size:11px; color:var(--muted);">${wd}</div><b style="font-size:13px;">${dm}</b>
        </div>
        <div style="flex:1; min-width:0;">
          <div style="font-weight:600;">${EM_COMMON.escapeHtml(it.name)}</div>
          <div style="color:var(--muted); font-size:12px;">${it.kind}${meta ? " · " + EM_COMMON.escapeHtml(meta) : ""}</div>
        </div>
        <span style="color:${diffTone(it.diff)}; font-size:12px; font-weight:600; white-space:nowrap;">${it.diff <= 0 ? "aujourd'hui" : "J-" + it.diff}</span>
      </div>`;
  };
  const head = items.slice(0, VISIBLE).map(row).join("");
  const rest = items.slice(VISIBLE);
  box.innerHTML = head + (rest.length
    ? `<div id="deadlines-more" hidden>${rest.map(row).join("")}</div>
       <button type="button" id="deadlines-toggle" class="btn sm ghost" style="margin-top:8px;">Afficher tout (+${rest.length})</button>`
    : "");
  const toggle = document.getElementById("deadlines-toggle");
  if (toggle) {
    toggle.addEventListener("click", () => {
      const more = document.getElementById("deadlines-more");
      more.hidden = !more.hidden;
      toggle.textContent = more.hidden ? `Afficher tout (+${rest.length})` : "Réduire";
    });
  }
}

function closeFullPlan() {
  const m = document.getElementById("revision-modal");
  if (m) m.remove();
}

async function openFullPlan() {
  closeFullPlan();
  const plan = await EM_STATS.computeRevisionPlan({ limit: 1000 });
  const groups = new Map();
  for (const it of plan) {
    if (!groups.has(it.slug)) groups.set(it.slug, { first: it, items: [] });
    groups.get(it.slug).items.push(it);
  }
  const ordered = [...groups.values()].sort((a, b) => a.first.daysToExam - b.first.daysToExam);
  const body = ordered.length
    ? ordered.map((g) => {
        const f = g.first;
        const when = f.examIso ? `${fmtDayShort(f.examIso).wd} ${fmtDayShort(f.examIso).dm} · ` : "";
        return `<section style="margin-bottom:18px;">
          <h4 style="margin:0 0 6px; display:flex; justify-content:space-between; gap:8px;">
            <span><span class="badge-dot" style="background:${f.color}"></span>${EM_COMMON.escapeHtml(f.subjectName)}</span>
            <span style="font-size:12px; color:${diffTone(f.daysToExam)};">${f.examLabel} · ${when}J-${f.daysToExam}</span>
          </h4>
          ${g.items.map((it) => `<a href="cours.html?slug=${encodeURIComponent(it.slug)}&id=${encodeURIComponent(it.courseId)}" style="display:flex; justify-content:space-between; gap:8px; padding:6px 0; border-bottom:1px solid var(--border); color:inherit; text-decoration:none; font-size:13px;">
            <span>${EM_COMMON.escapeHtml(it.courseTitle)}<br><span style="color:var(--muted); font-size:12px;">${EM_COMMON.escapeHtml(it.reason)}</span></span>
            <b style="color:var(--muted); font-size:12px;">${it.priority}</b></a>`).join("")}
        </section>`;
      }).join("")
    : `<span style="color:var(--muted)">Rien d'urgent : aucun examen proche à préparer.</span>`;
  const modal = document.createElement("div");
  modal.id = "revision-modal";
  modal.setAttribute("data-page-modal", "");
  modal.style.cssText = "position:fixed; inset:0; z-index:1000; background:rgba(0,0,0,.55); display:flex; align-items:center; justify-content:center; padding:16px;";
  modal.innerHTML = `<div role="dialog" aria-label="Priorités de révision" style="background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius); box-shadow:var(--shadow); width:min(680px,100%); max-height:85vh; display:flex; flex-direction:column;">
      <div style="display:flex; justify-content:space-between; align-items:center; padding:14px 18px; border-bottom:1px solid var(--border);">
        <h3 style="margin:0; font-size:15px;">🎯 Priorités de révision par examen</h3>
        <button type="button" class="btn sm ghost" id="revision-close">✕</button>
      </div>
      <div style="padding:14px 18px; overflow:auto;">${body}</div>
    </div>`;
  modal.addEventListener("click", (e) => { if (e.target === modal) closeFullPlan(); });
  document.body.appendChild(modal);
  document.getElementById("revision-close").addEventListener("click", closeFullPlan);
}

// Re-synchronise une fois les examens/rattrapages de toutes les matières (y compris celles
// créées par l'utilisateur) depuis l'EDT déjà enregistré, sans réimporter le fichier.
async function migrateExamDetection() {
  const KEY = "edt_exam_detection_version";
  if ((await EM_DB.getSetting(KEY, 0)) >= 2) return;
  if (window.EM_EDT_IMPORT && typeof EM_EDT_IMPORT.resyncFromStoredSchedule === "function") {
    try { await EM_EDT_IMPORT.resyncFromStoredSchedule(); } catch (e) { console.warn("Resync EDT impossible", e); return; }
  }
  await EM_DB.setSetting(KEY, 2);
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

async function renderFlashcardsBox() {
  const box = document.getElementById("flashcards-box");
  if (!box || !EM_FLASHCARDS || !EM_DB.getAllFlashcards) return;
  let cards = [];
  try {
    cards = await EM_DB.getAllFlashcards();
  } catch (_) { /* IndexedDB indisponible */ }
  const due = EM_FLASHCARDS.dueCount(cards);
  if (!cards.length) {
    box.innerHTML = `<span style="color:var(--muted)">Aucune carte. Ouvre un cours, onglet Résumé, pour en générer avec l'IA.</span>`;
    return;
  }
  box.innerHTML = `<div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; align-items:center;">
      <span><b>${cards.length}</b> carte(s) · <b style="color:${due ? "#d97706" : "#16a34a"}">${due}</b> à réviser aujourd'hui</span>
      <span style="color:var(--muted); font-size:12px;">répétition espacée SM-2</span>
    </div>`;
}

function openFlashcardsReview() {
  if (!EM_FLASHCARDS || !EM_DB.getAllFlashcards) return;
  EM_DB.getAllFlashcards().then((cards) => {
    const due = cards.filter((c) => EM_FLASHCARDS.isDue(c));
    if (!due.length) {
      EM_COMMON.toast("Aucune carte à réviser aujourd'hui ✅");
      return;
    }
    location.href = `cours.html?slug=${encodeURIComponent(due[0].slug || "")}&id=${encodeURIComponent(due[0].courseId || "")}&tab=resume`;
  });
}

async function mount({ reloadSidebarSubjects = false } = {}) {
  const seq = ++MOUNT_SEQ;
  EM_COMMON.ensureSidebar("dashboard", { reloadSubjects: reloadSidebarSubjects });
  if (window.EM_WORKSPACE) {
    await window.EM_WORKSPACE.ensureInitialized();
    ACTIVE_PROFILE = await window.EM_WORKSPACE.getProfile();
    ACTIVE_GROUP_VALUES = await window.EM_WORKSPACE.getGroupFilterValues(ACTIVE_PROFILE);
  }
  if (seq !== MOUNT_SEQ) return;
  await migrateExamDetection();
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
  await renderFlashcardsBox();
  const fullBtn = document.getElementById("revision-full-btn");
  if (fullBtn) fullBtn.onclick = openFullPlan;
  EM_COMMON.renderArchiveBanner?.();
  if (!WORKSPACE_HANDLER) {
    WORKSPACE_HANDLER = () => {
      if (document.getElementById("greeting")) {
        mount({ reloadSidebarSubjects: false });
      }
    };
    document.addEventListener("em:semesterchange", WORKSPACE_HANDLER);
    document.addEventListener("em:workspacechange", WORKSPACE_HANDLER);
  }
  const flashBtn = document.getElementById("flashcards-review-btn");
  if (flashBtn) flashBtn.onclick = openFlashcardsReview;
  if (!INITIAL_SETUP_PROMPTED && window.EM_WORKSPACE && EM_COMMON.openProfileWizardModal) {
    const setupComplete = await window.EM_WORKSPACE.isInitialSetupComplete();
    if (!setupComplete) {
      INITIAL_SETUP_PROMPTED = true;
      EM_COMMON.openProfileWizardModal(async () => {
        await mount({ reloadSidebarSubjects: true });
      }, { initialSetup: true });
    }
  }
}

function unmount() {
  MOUNT_SEQ++;
  if (WORKSPACE_HANDLER) {
    document.removeEventListener("em:semesterchange", WORKSPACE_HANDLER);
    document.removeEventListener("em:workspacechange", WORKSPACE_HANDLER);
    WORKSPACE_HANDLER = null;
  }
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("index.html", { mount, unmount });
} else {
  mount();
}
})();
