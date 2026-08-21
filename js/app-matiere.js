/* ============================================================
   EducMaths — logique de la page Matière (liste des cours)
   ============================================================ */

function qs(name) {
  return new URLSearchParams(location.search).get(name);
}

let CURRENT_SLUG = qs("slug");
let CURRENT_SUBJECT = null;

async function courseRealDate(course) {
  if (course.week_index != null) {
    return EM_DATE.realDateFor(course.week_index, course.day_offset || 0);
  }
  return course.date || null;
}

async function renderSubjectHeader(stat) {
  document.getElementById("bc-name").textContent = stat.subject.shortName;
  document.getElementById("subject-title").textContent = stat.subject.name;
  document.getElementById("subject-prof").textContent = stat.subject.prof ? `Enseignant·e : ${stat.subject.prof}` : "";

  document.getElementById("subject-stats").innerHTML = `
    <div class="stat-tile">
      <div class="label">Niveau</div>
      <div class="value" style="color:${stat.level.color}">${stat.level.label}</div>
      <div class="progress-bar"><span style="width:${stat.globalScore}%; background:${stat.level.color}"></span></div>
    </div>
    <div class="stat-tile">
      <div class="label">Cours terminés</div>
      <div class="value">${stat.completedCount} / ${stat.total}</div>
      <div class="hint">${stat.completionPct}%</div>
    </div>
    <div class="stat-tile">
      <div class="label">Moyenne tests de maîtrise</div>
      <div class="value">${stat.avgTestScore !== null ? stat.avgTestScore + "%" : "—"}</div>
      <div class="hint">${stat.testCount} test(s) pris en compte</div>
    </div>
  `;

  const examCard = document.getElementById("exam-card");
  const rows = [];
  for (const [key, label] of [["exam", "Examen"], ["rattrapage", "Rattrapage"]]) {
    const ev = stat.subject[key];
    if (!ev) continue;
    const iso = await courseRealDate({ ...ev });
    const diff = EM_DATE.daysUntil(iso);
    rows.push(`<div class="settings-row"><span>📌 ${label}${ev.room ? " — " + EM_COMMON.escapeHtml(ev.room) : ""}</span><span style="color:var(--muted)">${EM_COMMON.fmtDate(iso)} (${diff >= 0 ? "J-" + diff : "passé"})</span></div>`);
  }
  examCard.innerHTML = rows.length ? `<h3 style="font-size:14px; margin-bottom:6px;">Échéances</h3>${rows.join("")}` : "";
}

async function renderCourses() {
  const subject = CURRENT_SUBJECT;
  const progresses = await EM_DB.getAllProgressForSubject(CURRENT_SLUG);
  const progressByCourse = Object.fromEntries(progresses.map((p) => [p.courseId, p]));
  const allAttempts = (await EM_DB.DB.getAll("attempts")).filter((a) => a.slug === CURRENT_SLUG);

  const list = document.getElementById("courses-list");
  if (!subject.courses.length) {
    list.innerHTML = `<div class="empty-state"><div class="big-ic">📄</div>Aucun cours pour l'instant. Ajoute ton premier cours.</div>`;
    return;
  }

  const rows = [];
  for (const c of subject.courses) {
    const p = progressByCourse[c.id];
    const iso = await courseRealDate(c);
    const attempts = allAttempts.filter((a) => a.courseId === c.id);
    const lastScore = attempts.length
      ? Math.round((attempts.sort((a, b) => new Date(b.date) - new Date(a.date))[0].score / attempts[0].total) * 100)
      : null;
    rows.push(`
      <a href="cours.html?slug=${encodeURIComponent(CURRENT_SLUG)}&id=${encodeURIComponent(c.id)}" class="card" style="display:flex; justify-content:space-between; align-items:center; text-decoration:none;">
        <div>
          <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(c.title)}</div>
          <div style="font-size:12px; color:var(--muted); margin-top:2px;">
            ${iso ? EM_COMMON.fmtDate(iso) : "date libre"} ${c.time ? "· " + c.time : ""} ${c.room ? "· " + c.room : ""}
          </div>
        </div>
        <div style="display:flex; gap:8px; align-items:center;">
          ${lastScore !== null ? `<span class="chip">Test ${lastScore}%</span>` : ""}
          <span class="chip ${p?.completed ? "done" : "pending"}">${p?.completed ? "✓ Terminé" : "En cours"}</span>
        </div>
      </a>
    `);
  }
  list.innerHTML = rows.join("");
}

/* ---------- Modale : ajouter un cours ---------- */

function openCourseModal() {
  document.getElementById("new-course-title").value = "";
  document.getElementById("new-course-date").value = "";
  document.getElementById("course-modal").style.display = "flex";
}
function closeCourseModal() {
  document.getElementById("course-modal").style.display = "none";
}
async function saveNewCourse() {
  const title = document.getElementById("new-course-title").value.trim();
  if (!title) return;
  const date = document.getElementById("new-course-date").value.trim();
  const id = EM_COMMON.slugify(title) + "-" + Date.now().toString(36).slice(-4);
  CURRENT_SUBJECT.courses.push({ id, title, type: "cours", date: date || null });
  await EM_DB.saveSubject(CURRENT_SUBJECT);
  closeCourseModal();
  await refreshAll();
  EM_COMMON.toast("Cours ajouté ✅");
}

/* ---------- Modale : éditer la matière ---------- */

function openSubjectModal() {
  document.getElementById("edit-subject-name").value = CURRENT_SUBJECT.name || "";
  document.getElementById("edit-subject-short").value = CURRENT_SUBJECT.shortName || "";
  document.getElementById("edit-subject-prof").value = CURRENT_SUBJECT.prof || "";
  document.getElementById("edit-subject-color").value = CURRENT_SUBJECT.color || "#4f6df5";
  document.getElementById("subject-modal").style.display = "flex";
}
function closeSubjectModal() {
  document.getElementById("subject-modal").style.display = "none";
}
async function saveSubjectEdits() {
  CURRENT_SUBJECT.name = document.getElementById("edit-subject-name").value.trim() || CURRENT_SUBJECT.name;
  CURRENT_SUBJECT.shortName = document.getElementById("edit-subject-short").value.trim() || CURRENT_SUBJECT.shortName;
  CURRENT_SUBJECT.prof = document.getElementById("edit-subject-prof").value.trim();
  CURRENT_SUBJECT.color = document.getElementById("edit-subject-color").value.trim() || CURRENT_SUBJECT.color;
  await EM_DB.saveSubject(CURRENT_SUBJECT);
  closeSubjectModal();
  await refreshAll();
  EM_COMMON.toast("Matière mise à jour ✅");
}
async function deleteSubject() {
  if (!confirm(`Supprimer définitivement la matière "${CURRENT_SUBJECT.name}" et tous ses cours ?`)) return;
  await EM_DB.DB.delete("subjects", CURRENT_SUBJECT.slug);
  location.href = "index.html";
}

async function refreshAll() {
  const stat = await EM_STATS.computeSubjectStats(CURRENT_SLUG);
  CURRENT_SUBJECT = stat.subject;
  await renderSubjectHeader(stat);
  await renderCourses();
}

(async function init() {
  if (!CURRENT_SLUG) { location.href = "index.html"; return; }
  EM_COMMON.renderSidebar("matiere");
  await refreshAll();

  document.getElementById("add-course-btn").addEventListener("click", openCourseModal);
  document.getElementById("cancel-course-btn").addEventListener("click", closeCourseModal);
  document.getElementById("save-course-btn").addEventListener("click", saveNewCourse);

  document.getElementById("edit-subject-btn").addEventListener("click", openSubjectModal);
  document.getElementById("cancel-subject-btn").addEventListener("click", closeSubjectModal);
  document.getElementById("save-subject-btn").addEventListener("click", saveSubjectEdits);
  document.getElementById("delete-subject-btn").addEventListener("click", deleteSubject);
})();
