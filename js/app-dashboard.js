/* ============================================================
   EducMaths — logique de la page d'accueil
   ============================================================ */

(function () {
let MOUNT_SEQ = 0;
let ACTIVE_GROUP_VALUES = {};
let ACTIVE_PROFILE = null;
let WORKSPACE_HANDLER = null;
let MODAL_ESC_HANDLER = null;
let ALL_DEADLINES = [];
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

function renderDeadlineRow(it) {
  const { wd, dm } = fmtDayShort(it.iso);
  const meta = [it.time, it.room].filter(Boolean).join(" · ");
  return `<a href="matiere.html?slug=${encodeURIComponent(it.slug)}" style="display:flex; align-items:center; gap:8px; padding:6px 0; border-bottom:1px solid var(--border); color:inherit; text-decoration:none; min-width:0;">
      <div style="min-width:50px; text-align:center; border-left:3px solid ${it.color}; padding-left:7px; line-height:1.15; flex-shrink:0;">
        <div style="font-size:10.5px; color:var(--muted);">${wd}</div><b style="font-size:12px;">${dm}</b>
      </div>
      <div style="flex:1; min-width:0;">
        <div style="font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${EM_COMMON.escapeHtml(it.name)}</div>
        <div style="color:var(--muted); font-size:11.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${it.kind}${meta ? " · " + EM_COMMON.escapeHtml(meta) : ""}</div>
      </div>
      <span style="color:${diffTone(it.diff)}; font-size:11.5px; font-weight:600; white-space:nowrap; flex-shrink:0;">${it.diff <= 0 ? "aujourd'hui" : "J-" + it.diff}</span>
    </a>`;
}

function closeDeadlinesModal() {
  const m = document.getElementById("deadlines-modal");
  if (m) m.remove();
}

function openDeadlinesModal() {
  closeDeadlinesModal();
  const body = ALL_DEADLINES.length
    ? ALL_DEADLINES.map(renderDeadlineRow).join("")
    : `<span style="color:var(--muted)">Aucune échéance à venir.</span>`;
  const modal = document.createElement("div");
  modal.id = "deadlines-modal";
  modal.setAttribute("data-page-modal", "");
  modal.style.cssText = "position:fixed; inset:0; z-index:1000; background:rgba(0,0,0,.55); display:flex; align-items:center; justify-content:center; padding:16px;";
  modal.innerHTML = `<div role="dialog" aria-label="Toutes les prochaines échéances" style="background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius); box-shadow:var(--shadow); width:min(580px,100%); max-height:85vh; display:flex; flex-direction:column; overflow:hidden;">
      <div style="display:flex; justify-content:space-between; align-items:center; padding:14px 18px; border-bottom:1px solid var(--border);">
        <div>
          <h3 style="margin:0; font-size:15px;">⏰ Toutes les prochaines échéances</h3>
          <div style="font-size:12px; color:var(--muted); margin-top:2px;">${ALL_DEADLINES.length} examen(s) / rattrapage(s) à venir</div>
        </div>
        <button type="button" class="btn sm ghost" id="deadlines-close" aria-label="Fermer">✕</button>
      </div>
      <div style="padding:10px 18px 16px; overflow:auto;">${body}</div>
    </div>`;
  modal.addEventListener("click", (e) => { if (e.target === modal) closeDeadlinesModal(); });
  document.body.appendChild(modal);
  document.getElementById("deadlines-close")?.addEventListener("click", closeDeadlinesModal);
}

async function renderDeadlines(stats) {
  const box = document.getElementById("deadlines-box");
  const allBtn = document.getElementById("deadlines-all-btn");
  const items = [];
  for (const s of stats.perSubject) {
    for (const key of ["exam", "rattrapage"]) {
      const ev = s.subject[key];
      if (!ev || ev.week_index == null) continue;
      const iso = await EM_DATE.realDateFor(ev.week_index, ev.day_offset);
      const diff = EM_DATE.daysUntil(iso);
      if (diff >= -1) {
        items.push({
          slug: s.slug,
          kind: key === "exam" ? "Examen" : "Rattrapage",
          name: s.subject.shortName || s.subject.name,
          iso, diff, color: s.subject.color, room: ev.room, time: ev.time,
        });
      }
    }
  }
  items.sort((a, b) => a.diff - b.diff || a.name.localeCompare(b.name));
  ALL_DEADLINES = items;
  if (!items.length) {
    box.innerHTML = `<span style="color:var(--muted)">Aucune échéance à venir.</span>`;
    if (allBtn) allBtn.hidden = true;
    return;
  }
  const VISIBLE = 3;
  box.innerHTML = items.slice(0, VISIBLE).map(renderDeadlineRow).join("");
  if (allBtn) {
    const restCount = items.length - VISIBLE;
    allBtn.hidden = false;
    allBtn.textContent = restCount > 0 ? `⏰ Afficher tout (+${restCount})` : `⏰ Voir les échéances (${items.length})`;
    allBtn.onclick = openDeadlinesModal;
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
    plan = await EM_STATS.computeRevisionPlan({ limit: 3 });
  } catch (e) {
    console.warn("Plan de révision indisponible", e);
  }
  if (!plan.length) {
    box.innerHTML = `<span style="color:var(--muted)">Rien d'urgent : aucun examen proche à préparer.</span>`;
    return;
  }
  box.innerHTML = plan
    .map((it) => `<a href="cours.html?slug=${encodeURIComponent(it.slug)}&id=${encodeURIComponent(it.courseId)}" style="display:block; padding:6px 0; border-bottom:1px solid var(--border); color:inherit; text-decoration:none; min-width:0;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; min-width:0;">
          <span style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"><span class="badge-dot" style="background:${it.color}"></span>${EM_COMMON.escapeHtml(it.courseTitle)}</span>
          <span style="color:${it.reminder ? "#dc2626" : "var(--muted)"}; font-size:11.5px; white-space:nowrap; flex-shrink:0;">${it.reminder ? "⏰ " : ""}${it.examLabel} J-${it.daysToExam}</span>
        </div>
        <div style="color:var(--muted); font-size:11.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${EM_COMMON.escapeHtml(it.subjectName)} · ${EM_COMMON.escapeHtml(it.reason)}</div>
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
    box.innerHTML = `<span style="color:var(--muted)">Aucune carte. Ouvre un cours, onglet Cartes mémoire, pour en générer avec l'IA.</span>`;
    return;
  }
  const courseKeys = new Set(cards.map((c) => `${c.slug || ""}::${c.courseId || ""}`));
  box.innerHTML = `<div style="display:flex; flex-direction:column; gap:4px;">
      <span><b>${cards.length}</b> carte(s) · <b style="color:${due ? "#d97706" : "#16a34a"}">${due}</b> à réviser aujourd'hui</span>
      <span style="color:var(--muted); font-size:11.5px;">${courseKeys.size} cours · répétition espacée SM-2</span>
    </div>`;
}

function closeFlashcardsPicker() {
  const m = document.getElementById("flashcards-picker-modal");
  if (m) m.remove();
}

function fmtNextDueShort(iso) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const diffDays = Math.ceil((t - Date.now()) / (24 * 60 * 60 * 1000));
  if (diffDays <= 0) return "à réviser aujourd'hui";
  if (diffDays === 1) return "prochain rappel demain";
  return `prochain rappel dans ${diffDays} j`;
}

async function openFlashcardsReview() {
  if (!EM_FLASHCARDS || !EM_DB.getAllFlashcards) return;
  closeFlashcardsPicker();
  try {
    const cards = await EM_DB.getAllFlashcards();
    if (!cards.length) {
      EM_COMMON.toast("Aucune carte mémoire pour l'instant. Ouvre un cours, onglet Cartes mémoire, pour en générer.");
      return;
    }
    const subjects = EM_DB.getAllSubjects ? await EM_DB.getAllSubjects() : [];
    const subjectBySlug = new Map((subjects || []).map((s) => [s.slug, s]));
  const groupsMap = new Map();
  for (const c of cards) {
    const slug = String(c.slug || "").trim();
    const courseId = String(c.courseId || "").trim();
    const key = `${slug}::${courseId}`;
    if (!groupsMap.has(key)) {
      const subj = subjectBySlug.get(slug);
      const course = subj?.courses?.find((cr) => String(cr.id) === courseId);
      groupsMap.set(key, {
        slug,
        courseId,
        subjectName: subj?.shortName || subj?.name || slug || "Matière",
        subjectColor: subj?.color || "var(--primary)",
        courseTitle: course?.title || courseId || "Cours",
        total: 0,
        due: 0,
        nextDueMs: Infinity,
        nextDueIso: null,
      });
    }
    const g = groupsMap.get(key);
    g.total += 1;
    if (EM_FLASHCARDS.isDue(c)) {
      g.due += 1;
    } else if (c.dueAt) {
      const ms = Date.parse(c.dueAt);
      if (!Number.isNaN(ms) && ms < g.nextDueMs) {
        g.nextDueMs = ms;
        g.nextDueIso = c.dueAt;
      }
    }
  }
  const groups = [...groupsMap.values()].sort((a, b) => {
    if ((b.due > 0) !== (a.due > 0)) return b.due > 0 ? 1 : -1;
    if (b.due !== a.due) return b.due - a.due;
    return a.subjectName.localeCompare(b.subjectName) || a.courseTitle.localeCompare(b.courseTitle);
  });

  const body = groups.map((g) => {
    const statusText = g.due > 0
      ? `<span style="color:#d97706; font-weight:600;">${g.due} à réviser</span> / ${g.total} carte(s)`
      : `<span style="color:#16a34a; font-weight:600;">✓ À jour</span> · ${g.total} carte(s)${g.nextDueIso ? ` · ${fmtNextDueShort(g.nextDueIso)}` : ""}`;
    return `<a href="cours.html?slug=${encodeURIComponent(g.slug)}&id=${encodeURIComponent(g.courseId)}&tab=cartes" class="fc-picker-item">
        <span class="fc-picker-dot" style="background:${EM_COMMON.escapeHtml(g.subjectColor)}"></span>
        <div class="fc-picker-info">
          <div class="fc-picker-course">${EM_COMMON.escapeHtml(g.courseTitle)}</div>
          <div class="fc-picker-meta">${EM_COMMON.escapeHtml(g.subjectName)} · ${statusText}</div>
        </div>
        <span class="fc-picker-arrow" aria-hidden="true">→</span>
      </a>`;
  }).join("");

  const totalDue = groups.reduce((acc, g) => acc + g.due, 0);
  const modal = document.createElement("div");
  modal.id = "flashcards-picker-modal";
  modal.setAttribute("data-page-modal", "");
  modal.style.cssText = "position:fixed; inset:0; z-index:1000; background:rgba(0,0,0,.55); display:flex; align-items:center; justify-content:center; padding:16px;";
  modal.innerHTML = `<div role="dialog" aria-label="Choisir un cours à réviser" style="background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius); box-shadow:var(--shadow); width:min(560px,100%); max-height:85vh; display:flex; flex-direction:column; overflow:hidden;">
      <div style="display:flex; justify-content:space-between; align-items:center; padding:14px 18px; border-bottom:1px solid var(--border);">
        <div>
          <h3 style="margin:0; font-size:15px;">🃏 Réviser mes cartes mémoire</h3>
          <div style="font-size:12px; color:var(--muted); margin-top:2px;">${groups.length} cours avec cartes · ${totalDue} carte(s) à réviser aujourd'hui</div>
        </div>
        <button type="button" class="btn sm ghost" id="flashcards-picker-close" aria-label="Fermer">✕</button>
      </div>
      <div style="padding:10px 14px; overflow:auto; display:flex; flex-direction:column; gap:8px;">${body}</div>
    </div>`;
  modal.addEventListener("click", (e) => { if (e.target === modal) closeFlashcardsPicker(); });
  document.body.appendChild(modal);
  document.getElementById("flashcards-picker-close")?.addEventListener("click", closeFlashcardsPicker);
  } catch (err) {
    console.error("Impossible d'ouvrir le sélecteur de cartes mémoire", err);
    EM_COMMON.toast("Erreur lors du chargement des cartes mémoire.", 4000);
  }
}

async function renderDashboardDiagnostic(stats) {
  const card = document.getElementById("dashboard-diagnostic-card");
  if (!card || !window.EM_STATS?.computeDiagnosticSummary) return;
  let summary;
  try {
    summary = await EM_STATS.computeDiagnosticSummary({ minCount: 2, limit: 4 });
  } catch (_) {
    card.style.display = "none";
    return;
  }
  const items = summary.recurring.length ? summary.recurring : [];
  if (!items.length) {
    card.style.display = "none";
    card.innerHTML = "";
    return;
  }
  const bySlug = new Map((stats?.perSubject || []).map((s) => [s.slug, s]));
  const escape = EM_COMMON.escapeHtml;
  card.style.display = "";
  card.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
      <h3 style="margin:0; font-size:14px;">🩺 À corriger en priorité (${summary.recurringCount} confusion(s) récurrente(s))</h3>
      <span style="font-size:12px; color:var(--muted);">Issu de tes tentatives QCM locales</span>
    </div>
    <ul class="diag-list">
      ${items.map((m) => {
        const sub = bySlug.get(m.slug);
        const subName = sub?.subject?.shortName || sub?.subject?.name || m.slug;
        const href = `cours.html?slug=${encodeURIComponent(m.slug)}&id=${encodeURIComponent(m.courseId)}&tab=test`;
        return `<li class="diag-item">
          <a href="${href}" style="color:inherit; text-decoration:none; display:block;">
            <div class="diag-item-head">
              <span class="diag-badge is-recurring">${m.count}×</span>
              <span class="diag-question">${escape(subName)} — ${escape(m.question)}</span>
            </div>
            <div class="diag-confusion">${escape(m.confusionLabel)}</div>
          </a>
        </li>`;
      }).join("")}
    </ul>
  `;
  if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(card);
}

let KG_SELECTED_NODE_ID = null;

async function renderKnowledgeGraph(stats) {
  const card = document.getElementById("knowledge-graph-card");
  const svg = document.getElementById("kg-svg");
  const metaEl = document.getElementById("kg-meta");
  const filterSel = document.getElementById("kg-subject-filter");
  const detailEl = document.getElementById("kg-detail");
  const pathBox = document.getElementById("kg-path-box");
  const refreshBtn = document.getElementById("kg-refresh-btn");
  if (!card || !svg || !window.EM_GRAPH || !window.EM_RAG?.getGraph) return;

  if (filterSel && stats?.perSubject) {
    const prev = filterSel.value;
    filterSel.innerHTML = `<option value="">Toutes les matières</option>` +
      stats.perSubject.map((s) => `<option value="${EM_COMMON.escapeHtml(s.slug)}">${EM_COMMON.escapeHtml(s.subject.shortName || s.subject.name)}</option>`).join("");
    if ([...filterSel.options].some((o) => o.value === prev)) filterSel.value = prev;
  }

  const draw = async () => {
    const slug = filterSel?.value || null;
    if (metaEl) metaEl.textContent = "Calcul du graphe depuis l'index RAG local…";
    try {
      const rawGraph = await EM_RAG.getGraph({ slug, maxNodes: 40 });
      const attempts = await EM_DB.DB.getAll("attempts").catch(() => []);
      const graph = EM_GRAPH.enrichGraphWithMastery(rawGraph, stats?.perSubject || [], attempts);
      const layout = EM_GRAPH.layoutGraph(graph, { width: 900, height: 380 });
      const path = EM_GRAPH.computeStudyPath(graph, { maxItems: 6 });
      const basisLabel = graph.basis === "embedding" ? "sémantique (embeddings)"
        : graph.basis === "hybrid" ? "hybride (embeddings + BM25)"
        : graph.basis === "cloud" ? "Supabase Cloud (pgvector)"
        : "lexical (hors ligne)";
      if (metaEl) {
        metaEl.textContent = graph.nodes.length
          ? `${graph.nodes.length} notion(s) · ${graph.edges.length} lien(s) · mode ${basisLabel}`
          : "Aucune notion indexée pour l'instant (indexe tes cours dans Réglages → Index RAG).";
      }

      const showDetail = (node) => {
        if (!detailEl) return;
        if (!node) {
          detailEl.innerHTML = `<span style="color:var(--muted); font-size:12.5px;">Clique sur un nœud du graphe pour voir sa source citée et ses liens de prérequis.</span>`;
          return;
        }
        const escape = EM_COMMON.escapeHtml;
        const href = EM_RAG.buildSourceHref?.({ relPath: node.relPath, page: node.page, subjectSlug: node.subjectSlug });
        const incoming = graph.edges.filter((e) => e.target === node.id);
        const outgoing = graph.edges.filter((e) => e.source === node.id);
        const byId = new Map(graph.nodes.map((n) => [n.id, n]));
        detailEl.innerHTML = `
          <div style="font-weight:700; font-size:13.5px; margin-bottom:4px;">${escape(node.label)}</div>
          <div style="font-size:12px; color:var(--muted); margin-bottom:6px;">${escape(node.subjectName)} · ${escape(node.docKind)}${node.masteryScore !== null ? ` · maîtrise ${node.masteryScore}%` : ""}</div>
          ${href ? `<a class="rag-source-chip" href="${escape(href)}" ${(href.toLowerCase().includes(".pdf") || href.startsWith("lecteur.html")) ? 'target="_blank" rel="noopener" data-no-spa="true"' : ""}>📚 ${escape(node.sourceLabel)}</a>` : `<span class="rag-source-chip">📚 ${escape(node.sourceLabel)}</span>`}
          ${incoming.length ? `<div style="margin-top:8px; font-size:12px;"><b>Prérequis (${incoming.length}) :</b><ul style="margin:4px 0 0; padding-left:16px;">${incoming.slice(0, 4).map((e) => `<li>${escape(byId.get(e.source)?.label || "")} <span style="color:var(--muted);">— ${escape(e.reason)}</span></li>`).join("")}</ul></div>` : ""}
          ${outgoing.length ? `<div style="margin-top:8px; font-size:12px;"><b>S'applique à (${outgoing.length}) :</b><ul style="margin:4px 0 0; padding-left:16px;">${outgoing.slice(0, 4).map((e) => `<li>${escape(byId.get(e.target)?.label || "")} <span style="color:var(--muted);">— ${escape(e.reason)}</span></li>`).join("")}</ul></div>` : ""}
        `;
      };

      const renderSvg = () => {
        EM_GRAPH.renderGraphSvg(svg, layout, {
          selectedNodeId: KG_SELECTED_NODE_ID,
          onSelectNode: (node) => {
            KG_SELECTED_NODE_ID = KG_SELECTED_NODE_ID === node.id ? null : node.id;
            renderSvg();
            showDetail(KG_SELECTED_NODE_ID ? node : null);
          },
        });
      };
      renderSvg();
      const pre = KG_SELECTED_NODE_ID ? graph.nodes.find((n) => n.id === KG_SELECTED_NODE_ID) : null;
      showDetail(pre || null);

      if (pathBox) {
        if (!path.length) {
          pathBox.innerHTML = "";
        } else {
          const escape = EM_COMMON.escapeHtml;
          pathBox.innerHTML = `<div style="font-size:12px; font-weight:700; margin-bottom:6px;">🧭 Chemin de révision recommandé</div>
            <ol class="kg-path-list">${path.map((n) => {
              const dot = EM_GRAPH.MASTERY_COLORS[n.masteryLevel] || "#64748b";
              return `<li><button type="button" class="kg-path-btn" data-kg-jump="${escape(n.id)}"><i class="kg-dot" style="background:${dot}"></i>${escape(n.label)}</button></li>`;
            }).join("")}</ol>`;
          pathBox.querySelectorAll("[data-kg-jump]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const target = graph.nodes.find((n) => n.id === btn.dataset.kgJump);
              if (!target) return;
              KG_SELECTED_NODE_ID = target.id;
              renderSvg();
              showDetail(target);
            });
          });
        }
      }
    } catch (_) {
      if (metaEl) metaEl.textContent = "Graphe RAG indisponible (lance python outils/serveur.py).";
      if (detailEl) detailEl.innerHTML = `<span style="color:var(--muted); font-size:12.5px;">Démarre le serveur local pour afficher le graphe.</span>`;
    }
  };

  if (filterSel) filterSel.onchange = () => { KG_SELECTED_NODE_ID = null; draw(); };
  if (refreshBtn) refreshBtn.onclick = () => draw();
  await draw();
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
  await renderDashboardDiagnostic(stats);
  await renderKnowledgeGraph(stats);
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
  if (!MODAL_ESC_HANDLER) {
    MODAL_ESC_HANDLER = (e) => {
      if (e.key !== "Escape") return;
      closeDeadlinesModal();
      closeFullPlan();
      closeFlashcardsPicker();
    };
    document.addEventListener("keydown", MODAL_ESC_HANDLER);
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
  if (MODAL_ESC_HANDLER) {
    document.removeEventListener("keydown", MODAL_ESC_HANDLER);
    MODAL_ESC_HANDLER = null;
  }
  closeDeadlinesModal();
  closeFullPlan();
  closeFlashcardsPicker();
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("index.html", { mount, unmount });
} else {
  mount();
}
})();
