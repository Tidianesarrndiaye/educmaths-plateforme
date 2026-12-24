/* ============================================================
   EducMaths — logique de la page Matière (liste des cours)
   ============================================================ */

(function () {
function qs(name) {
  return new URLSearchParams(location.search).get(name);
}

let CURRENT_SLUG = null;
let CURRENT_SUBJECT = null;
let SIDEBAR = null;
let NAVIGATION_SEQ = 0;

function redirectHome({ reloadSidebarSubjects = false } = {}) {
  if (window.EM_ROUTER) {
    EM_ROUTER.navigate("index.html", { historyMode: "replace", reloadSidebarSubjects });
  } else {
    location.href = "index.html";
  }
}

function getActiveTab() {
  return document.querySelector(".section-tabs button.active")?.dataset.tab || "cours";
}

async function courseRealDate(course) {
  if (course.week_index != null) {
    return EM_DATE.realDateFor(course.week_index, course.day_offset || 0);
  }
  return course.date || null;
}

async function renderSubjectHeader(stat) {
  document.getElementById("bc-name").textContent = stat.subject.shortName;
  const bcDot = document.getElementById("bc-name-dot");
  if (bcDot) bcDot.style.background = stat.subject.color || "var(--primary)";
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

  function courseCard(c) {
    const p = progressByCourse[c.id];
    const attempts = allAttempts.filter((a) => a.courseId === c.id);
    const lastScore = attempts.length
      ? Math.round((attempts.sort((a, b) => new Date(b.date) - new Date(a.date))[0].score / attempts[0].total) * 100)
      : null;
    return { c, p, lastScore };
  }

  function rowHtml({ c, p, lastScore }, iso) {
    return `
      <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
        <a href="cours.html?slug=${encodeURIComponent(CURRENT_SLUG)}&id=${encodeURIComponent(c.id)}" style="flex:1; min-width:0; text-decoration:none; color:inherit;">
          <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(c.title)}</div>
          <div style="font-size:12px; color:var(--muted); margin-top:2px;">
            ${iso ? EM_COMMON.fmtDate(iso) : "date libre"} ${c.time ? "· " + c.time : ""} ${c.room ? "· " + c.room : ""}
          </div>
        </a>
        <div style="display:flex; gap:8px; align-items:center; flex-shrink:0;">
          ${lastScore !== null ? `<span class="chip">Test ${lastScore}%</span>` : ""}
          <span class="chip ${p?.completed ? "done" : "pending"}">${p?.completed ? "✓ Terminé" : "En cours"}</span>
          <button class="btn sm ghost" data-remove-course="${c.id}" title="Supprimer ce cours">🗑</button>
        </div>
      </div>
    `;
  }

  const parts = [];
  for (const c of subject.courses) {
    parts.push(rowHtml(courseCard(c), await courseRealDate(c)));
  }
  list.innerHTML = parts.join("");
  list.querySelectorAll("[data-remove-course]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const c = subject.courses.find((x) => x.id === btn.dataset.removeCourse);
      if (!c) return;
      if (c.libraryFile) {
        openRemoveDocModal(c);
      } else {
        deleteGenericCourse(c);
      }
    });
  });
}

function renderTds() {
  const tabBtn = document.getElementById("tab-tds");
  const list = document.getElementById("tds-list");
  const excluded = new Set(CURRENT_SUBJECT.excludedTdFiles || []);
  const statements = (EM_DB.getSubjectLibrary(CURRENT_SLUG).tdStatements || [])
    .filter((td) => !excluded.has(td.file))
    .slice()
    .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || (a.label || "TD").localeCompare(b.label || "TD"));

  tabBtn.hidden = false;
  if (!statements.length) {
    list.innerHTML = '<div class="empty-state">Aucun TD ou TP pour cette matière. Dépose les documents dans son dossier, puis clique sur « Importer les fichiers ».</div>';
    return;
  }
  tabBtn.hidden = false;
  list.innerHTML = statements.map((td) => `
    <div class="card doc-row-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
      <div role="button" tabindex="0" class="doc-row-link" data-read-td="${EM_COMMON.escapeHtml(td.file)}" style="flex:1; min-width:0; cursor:pointer;">
        <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(td.title || `${td.label || "TD"}${td.number == null ? "" : " " + td.number}`)}</div>
        <div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(td.file.split("/").pop())}</div>
      </div>
      <div style="display:flex; gap:8px; align-items:center; flex-shrink:0;">
        <button class="btn sm ghost" data-read-td="${EM_COMMON.escapeHtml(td.file)}">▶ Lire</button>
        <button class="btn sm ghost" data-exclude-td="${EM_COMMON.escapeHtml(td.file)}" title="Exclure ce document">🗑</button>
      </div>
    </div>
  `).join("");
  list.querySelectorAll("[data-read-td]").forEach((el) => {
    el.addEventListener("click", () => EM_COMMON.openLibraryFile(el.dataset.readTd, undefined, { slug: CURRENT_SLUG }));
    if (el.getAttribute("role") === "button") {
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          EM_COMMON.openLibraryFile(el.dataset.readTd, undefined, { slug: CURRENT_SLUG });
        }
      });
    }
  });
  list.querySelectorAll("[data-exclude-td]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Exclure définitivement ce document de la liste des TD/TP ? Il ne réapparaîtra plus, même après une nouvelle synchronisation du dossier local.")) return;
      await EM_DB.excludeLibraryFile(CURRENT_SLUG, "excludedTdFiles", btn.dataset.excludeTd);
      await refreshAll();
      EM_COMMON.toast("Document exclu ✅");
    });
  });
}

function renderComplements() {
  const tabBtn = document.getElementById("tab-complements");
  const list = document.getElementById("complements-list");
  const excluded = new Set(CURRENT_SUBJECT.excludedComplementFiles || []);
  const docs = (EM_DB.getSubjectLibrary(CURRENT_SLUG).complements || [])
    .filter((doc) => !excluded.has(doc.file))
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title));

  tabBtn.hidden = false;
  if (!docs.length) {
    list.innerHTML = '<div class="empty-state">Aucun complément pour cette matière. Les documents du sous-dossier « Compléments » apparaîtront ici après l’import.</div>';
    return;
  }
  tabBtn.hidden = false;
  const readableKinds = new Set(["pdf", "image", "text"]);
  list.innerHTML = docs.map((doc) => `
    <div class="card doc-row-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
      <div role="button" tabindex="0" class="doc-row-link" data-read-complement="${EM_COMMON.escapeHtml(doc.file)}" style="flex:1; min-width:0; cursor:pointer;">
        <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(doc.title)}</div>
        <div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(doc.file.split("/").pop())}</div>
      </div>
      <div style="display:flex; gap:8px; align-items:center; flex-shrink:0;">
        <button class="btn sm ghost" data-read-complement="${EM_COMMON.escapeHtml(doc.file)}">${readableKinds.has(doc.kind) ? "▶ Lire" : "⬇ Télécharger"}</button>
        <button class="btn sm ghost" data-exclude-complement="${EM_COMMON.escapeHtml(doc.file)}" title="Exclure ce document">🗑</button>
      </div>
    </div>
  `).join("");
  list.querySelectorAll("[data-read-complement]").forEach((el) => {
    el.addEventListener("click", () => EM_COMMON.openLibraryFile(el.dataset.readComplement, undefined, { slug: CURRENT_SLUG }));
    if (el.getAttribute("role") === "button") {
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          EM_COMMON.openLibraryFile(el.dataset.readComplement, undefined, { slug: CURRENT_SLUG });
        }
      });
    }
  });
  list.querySelectorAll("[data-exclude-complement]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Exclure définitivement ce document des compléments ? Il ne réapparaîtra plus, même après une nouvelle synchronisation du dossier local.")) return;
      await EM_DB.excludeLibraryFile(CURRENT_SLUG, "excludedComplementFiles", btn.dataset.excludeComplement);
      await refreshAll();
      EM_COMMON.toast("Document exclu ✅");
    });
  });
}

// Si l'onglet actif vient d'être masqué (dernier document de la section retiré/exclu), on
// retombe sur l'onglet "Cours", toujours visible.
function ensureActiveTabVisible() {
  const active = document.querySelector(".section-tabs button.active");
  if (active && active.hidden) {
    document.querySelector('.section-tabs button[data-tab="cours"]').click();
  }
}

async function renderExams() {
  const tabBtn = document.getElementById("tab-examens");
  const list = document.getElementById("examens-list");
  if (!tabBtn || !list) return;
  tabBtn.hidden = false;

  const isCloud = Boolean(window.EM_CLOUD_FILES?.isCloudMode && (await window.EM_CLOUD_FILES.isCloudMode()));
  const semId = window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
  const lib = EM_DB.getSubjectLibrary(CURRENT_SLUG) || {};
  const libExams = Array.isArray(lib.examStatements) ? lib.examStatements : [];
  const libExamCorrections = Array.isArray(lib.examCorrections) ? lib.examCorrections : [];

  const [subjectFiles, correctionFiles] = await Promise.all([
    isCloud
      ? window.EM_CLOUD.listCourseFiles(CURRENT_SLUG, "__exams__").catch(() => [])
      : window.EM_CLOUD_FILES?.listLocalCourseFiles?.(CURRENT_SLUG, "__exams__").catch(() => []) || [],
    isCloud
      ? window.EM_CLOUD.listCourseFiles(CURRENT_SLUG, "__exam_corrections__").catch(() => [])
      : window.EM_CLOUD_FILES?.listLocalCourseFiles?.(CURRENT_SLUG, "__exam_corrections__").catch(() => []) || [],
  ]);

  const buildSection = (sectionKey, title, subtitle, addLabel, libDocs, uploadedDocs) => {
    const libHtml = libDocs.map((doc) => `
      <div class="card doc-row-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
        <div role="button" tabindex="0" class="doc-row-link" data-exam-lib-open="${EM_COMMON.escapeHtml(doc.file)}" style="flex:1; min-width:0; cursor:pointer;">
          <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(doc.title || doc.file.split("/").pop())}</div>
          <div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(doc.file.split("/").pop())}</div>
        </div>
        <button class="btn sm ghost" data-exam-lib-open="${EM_COMMON.escapeHtml(doc.file)}">▶ Lire</button>
      </div>
    `).join("");

    const upHtml = uploadedDocs.map((f, idx) => {
      const label = isCloud
        ? (String(f.rel_path || "").split("/").pop() || "fichier")
        : (f.name || String(f.file || "").split("/").pop() || "fichier");
      const sz = isCloud ? f.size_bytes : f.size;
      const szText = window.EM_CLOUD_FILES?.formatBytes ? window.EM_CLOUD_FILES.formatBytes(sz) : "";
      return `
        <div class="card doc-row-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <div role="button" tabindex="0" class="doc-row-link" data-exam-open="${sectionKey}:${idx}" style="flex:1; min-width:0; cursor:pointer;">
            <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(label)}</div>
            <div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(szText)}</div>
          </div>
          <div style="display:flex; gap:8px; align-items:center; flex-shrink:0;">
            <button type="button" class="btn sm ghost" data-exam-open="${sectionKey}:${idx}">▶ Lire</button>
            <button type="button" class="btn sm ghost" data-exam-del="${sectionKey}:${idx}" title="Supprimer">🗑</button>
          </div>
        </div>
      `;
    }).join("");

    const empty = !libHtml && !upHtml
      ? `<div class="empty-state" style="padding:18px;">Aucun fichier dans cette section pour l’instant.</div>`
      : "";

    return `
      <div class="card" style="display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <div>
            <h3 style="font-size:14.5px; margin:0;">${title}</h3>
            <div style="font-size:12px; color:var(--muted); margin-top:2px;">${subtitle}</div>
          </div>
          <div>
            <input type="file" id="exam-upload-input-${sectionKey}" accept=".pdf,.md,.txt,.png,.jpg,.jpeg,.webp,.svg" multiple style="display:none;" />
            <button type="button" class="btn primary sm" data-exam-upload="${sectionKey}">${addLabel}</button>
          </div>
        </div>
        ${libHtml}${upHtml}${empty}
      </div>
    `;
  };

  list.innerHTML =
    buildSection(
      "subject",
      "📝 Sujets d’examens",
      "Annales, partiels, examens finaux et rattrapages.",
      "⬆ Ajouter un sujet",
      libExams,
      subjectFiles
    ) +
    buildSection(
      "correction",
      "✅ Corrigés d’examens",
      "Corrections officielles, barèmes et fiches de résolution.",
      "⬆ Ajouter un corrigé",
      libExamCorrections,
      correctionFiles
    );

  const courseIdFor = (sectionKey) => (sectionKey === "correction" ? "__exam_corrections__" : "__exams__");
  const filesFor = (sectionKey) => (sectionKey === "correction" ? correctionFiles : subjectFiles);

  list.querySelectorAll("[data-exam-lib-open]").forEach((el) => {
    el.addEventListener("click", () => EM_COMMON.openLibraryFile(el.dataset.examLibOpen, undefined, { slug: CURRENT_SLUG }));
  });

  list.querySelectorAll("[data-exam-upload]").forEach((btn) => {
    const key = btn.dataset.examUpload;
    const input = list.querySelector(`#exam-upload-input-${key}`);
    if (!input) return;
    btn.addEventListener("click", () => input.click());
    input.addEventListener("change", async () => {
      const selected = Array.from(input.files || []);
      if (!selected.length) return;
      btn.disabled = true;
      btn.textContent = "Envoi…";
      try {
        for (const f of selected) {
          await window.EM_CLOUD_FILES.uploadCourseFile({
            semesterId: semId,
            subjectSlug: CURRENT_SLUG,
            courseId: courseIdFor(key),
            file: f,
          });
        }
        EM_COMMON.toast("Examen ajouté ✅");
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err?.message || "Échec de l’ajout."}`, 5000);
      } finally {
        input.value = "";
        await renderExams();
      }
    });
  });

  list.querySelectorAll("[data-exam-open]").forEach((el) => {
    el.addEventListener("click", async () => {
      const [key, idxStr] = el.dataset.examOpen.split(":");
      const row = filesFor(key)[Number(idxStr)];
      if (!row) return;
      try {
        await window.EM_CLOUD_FILES.openCourseFile(row);
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err?.message || "Ouverture impossible."}`);
      }
    });
  });

  list.querySelectorAll("[data-exam-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const [key, idxStr] = btn.dataset.examDel.split(":");
      const idx = Number(idxStr);
      const row = filesFor(key)[idx];
      if (!row) return;
      if (!confirm("Supprimer ce fichier d’examen ?")) return;
      btn.disabled = true;
      try {
        if (isCloud) {
          await window.EM_CLOUD_FILES.deleteCourseFile(row);
        } else {
          await window.EM_CLOUD_FILES.deleteLocalCourseFile({
            subjectSlug: CURRENT_SLUG,
            courseId: courseIdFor(key),
            index: idx,
          });
        }
        EM_COMMON.toast("Fichier supprimé 🗑");
      } catch (err) {
        EM_COMMON.toast(`⚠️ ${err?.message || "Suppression impossible."}`);
      } finally {
        await renderExams();
      }
    });
  });
}

function renderTdCorrections() {
  const tabBtn = document.getElementById("tab-corrections");
  const list = document.getElementById("corrections-list");
  const excluded = new Set(CURRENT_SUBJECT.excludedCorrectionFiles || []);
  // number == null : un seul fichier corrige tous les TD (ex: "Phy Stat correction TDs.pdf"), listé après les corrections numérotées.
  const corrections = (EM_DB.getSubjectLibrary(CURRENT_SLUG).correctionStatements || [])
    .filter((correction) => !excluded.has(correction.file))
    .slice()
    .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || (a.label || "TD").localeCompare(b.label || "TD"));

  tabBtn.hidden = false;
  if (!corrections.length) {
    list.innerHTML = '<div class="empty-state">Aucune correction pour cette matière. Les corrigés des TD et TP sont regroupés dans cette section.</div>';
    return;
  }
  tabBtn.hidden = false;
  list.innerHTML = corrections.map((correction) => `
    <div class="card doc-row-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
      <div role="button" tabindex="0" class="doc-row-link" data-read-correction="${EM_COMMON.escapeHtml(correction.file)}" style="flex:1; min-width:0; cursor:pointer;">
        <div style="font-weight:600; font-size:14px;">${correction.number == null ? "Tous les TDs" : `${correction.label || "TD"} ${correction.number}`}</div>
        <div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(correction.file.split("/").pop())}</div>
      </div>
      <div style="display:flex; gap:8px; align-items:center; flex-shrink:0;">
        <button class="btn sm ghost" data-read-correction="${EM_COMMON.escapeHtml(correction.file)}">▶ Lire</button>
        <button class="btn sm ghost" data-exclude-correction="${EM_COMMON.escapeHtml(correction.file)}" title="Exclure ce document">🗑</button>
      </div>
    </div>
  `).join("");
  list.querySelectorAll("[data-read-correction]").forEach((el) => {
    el.addEventListener("click", () => EM_COMMON.openLibraryFile(el.dataset.readCorrection, undefined, { slug: CURRENT_SLUG }));
    if (el.getAttribute("role") === "button") {
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          EM_COMMON.openLibraryFile(el.dataset.readCorrection, undefined, { slug: CURRENT_SLUG });
        }
      });
    }
  });
  list.querySelectorAll("[data-exclude-correction]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Exclure définitivement cette correction ? Elle ne réapparaîtra plus, même après une nouvelle synchronisation du dossier local.")) return;
      await EM_DB.excludeLibraryFile(CURRENT_SLUG, "excludedCorrectionFiles", btn.dataset.excludeCorrection);
      await refreshAll();
      EM_COMMON.toast("Document exclu ✅");
    });
  });
}

async function deleteGenericCourse(c) {
  if (!confirm(`Supprimer définitivement le cours "${c.title}" ? Cette action est irréversible.`)) return;
  await EM_DB.deleteCourseData(CURRENT_SLUG, c.id);
  await refreshAll();
  EM_COMMON.toast("Cours supprimé ✅");
}

/* ---------- Modale : retirer un cours connecté depuis un dossier local ---------- */

let _removeDocTarget = null;

function openRemoveDocModal(course) {
  _removeDocTarget = course;
  document.getElementById("remove-doc-title").textContent = course.title;
  document.getElementById("remove-doc-modal").style.display = "flex";
}
function closeRemoveDocModal() {
  _removeDocTarget = null;
  document.getElementById("remove-doc-modal").style.display = "none";
}
async function removeDocConfirmed(exclude) {
  if (!_removeDocTarget) return;
  await EM_DB.removeLibraryCourse(CURRENT_SLUG, _removeDocTarget.id, { exclude });
  closeRemoveDocModal();
  await refreshAll();
  EM_COMMON.toast(exclude ? "Cours exclu définitivement ✅" : "Cours retiré ✅");
}

/* ---------- Modale : ajouter un cours ---------- */

function openCourseModal() {
  document.getElementById("new-course-title").value = "";
  document.getElementById("new-course-date").value = EM_DATE.todayLocalIso();
  const fileInput = document.getElementById("new-course-file");
  if (fileInput) {
    fileInput.value = "";
    fileInput.onchange = () => {
      const f = fileInput.files?.[0];
      const titleInput = document.getElementById("new-course-title");
      if (f && titleInput && !titleInput.value.trim()) {
        titleInput.value = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      }
    };
  }
  document.getElementById("course-modal").style.display = "flex";
}
function closeCourseModal() {
  document.getElementById("course-modal").style.display = "none";
}
async function saveNewCourse() {
  const saveBtn = document.getElementById("save-course-btn");
  const fileInput = document.getElementById("new-course-file");
  const selectedFile = fileInput?.files?.[0] || null;
  let title = document.getElementById("new-course-title").value.trim();
  if (!title && selectedFile) {
    title = selectedFile.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  }
  if (!title) return;
  const date = document.getElementById("new-course-date").value.trim();
  const id = EM_COMMON.slugify(title) + "-" + Date.now().toString(36).slice(-4);
  const newCourse = { id, title, type: "cours", date: date || null };
  CURRENT_SUBJECT.courses.push(newCourse);
  const origText = saveBtn?.textContent;
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = selectedFile ? "Envoi…" : "Ajout…";
  }
  try {
    await EM_DB.saveSubject(CURRENT_SUBJECT);
    if (selectedFile && window.EM_CLOUD_FILES?.uploadCourseFile) {
      const semId = window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
      await window.EM_CLOUD_FILES.uploadCourseFile({
        semesterId: semId,
        subjectSlug: CURRENT_SLUG,
        courseId: id,
        file: selectedFile,
      });
    }
    closeCourseModal();
    await refreshAll();
    EM_COMMON.toast(selectedFile ? "Cours créé et fichier envoyé ✅" : "Cours ajouté ✅");
  } catch (err) {
    EM_COMMON.toast(`⚠️ Cours créé, mais échec d'envoi du fichier : ${err?.message || err}`, 5500);
    closeCourseModal();
    await refreshAll();
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = origText || "Ajouter";
    }
    if (fileInput) fileInput.value = "";
  }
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
  const deletedSubject = await EM_DB.deleteSubjectData(CURRENT_SUBJECT.slug);
  if (deletedSubject) {
    try {
      const sem = window.EM_WORKSPACE?.getActiveSemesterSync?.();
      await fetch("/api/subject/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: deletedSubject.slug,
          semesterId: deletedSubject.semesterId || sem?.id,
          libraryDir: sem?.libraryDir,
          folders: [
            deletedSubject.sourceFolder,
            ...(deletedSubject.sourceFolders || []),
            ...(deletedSubject.courses || []).map((course) => course.sourceFolder),
          ].filter(Boolean),
        }),
      });
    } catch (error) {
      console.warn("Suppression du dossier local impossible :", error);
    }
  }
  redirectHome({ reloadSidebarSubjects: true });
}

async function refreshAll({ syncSidebar = true, reloadSidebarSubjects = true, seq = ++NAVIGATION_SEQ } = {}) {
  await EM_DB.ensureLibrarySynced();
  if (seq !== NAVIGATION_SEQ) return;
  const canonicalSlug = EM_DB.resolveSubjectSlug(CURRENT_SLUG);
  if (canonicalSlug !== CURRENT_SLUG) {
    CURRENT_SLUG = canonicalSlug;
    const url = new URL(location.href);
    url.searchParams.set("slug", canonicalSlug);
    history.replaceState(history.state, "", url);
  }
  const stat = await EM_STATS.computeSubjectStats(CURRENT_SLUG);
  if (seq !== NAVIGATION_SEQ) return;
  if (!stat) { redirectHome(); return; }
  CURRENT_SUBJECT = stat.subject;
  document.title = `EducMaths — ${CURRENT_SUBJECT.shortName || CURRENT_SUBJECT.name}`;
  await renderSubjectHeader(stat);
  if (seq !== NAVIGATION_SEQ) return;
  await renderCourses();
  if (seq !== NAVIGATION_SEQ) return;
  renderTds();
  renderTdCorrections();
  await renderExams();
  renderComplements();
  ensureActiveTabVisible();
  if (syncSidebar && SIDEBAR) {
    await SIDEBAR.syncSubject(CURRENT_SLUG, getActiveTab(), { reloadSubjects: reloadSidebarSubjects });
  }
}

async function navigateToSubject(targetSlug, { tab = "cours", historyMode = "push" } = {}) {
  const resolvedSlug = EM_DB.resolveSubjectSlug?.(targetSlug) || targetSlug;
  if (!resolvedSlug) return;
  closeCourseModal();
  closeSubjectModal();
  closeRemoveDocModal();
  if (resolvedSlug === CURRENT_SLUG) {
    EM_COMMON.activateTab(tab, { updateUrl: historyMode !== "none" });
    return;
  }
  const url = new URL(location.href);
  url.searchParams.set("slug", resolvedSlug);
  if (tab && tab !== "cours") url.searchParams.set("tab", tab);
  else url.searchParams.delete("tab");
  if (historyMode === "push") {
    history.pushState({ slug: resolvedSlug, tab }, "", url);
  } else if (historyMode === "replace") {
    history.replaceState({ slug: resolvedSlug, tab }, "", url);
  }
  const seq = ++NAVIGATION_SEQ;
  CURRENT_SLUG = resolvedSlug;
  EM_COMMON.activateTab(tab, { updateUrl: false });
  SIDEBAR?.syncSubject(CURRENT_SLUG, getActiveTab(), {
    reloadSubjects: false,
    ensureActiveVisible: historyMode === "none",
  });
  await refreshAll({ syncSidebar: true, reloadSidebarSubjects: false, seq });
  if (seq !== NAVIGATION_SEQ) return;
  window.scrollTo?.({ top: 0 });
  document.dispatchEvent(new CustomEvent("em:subjectchange", { detail: { slug: CURRENT_SLUG } }));
}

async function mount({ reloadSidebarSubjects = false } = {}) {
  CURRENT_SLUG = qs("slug");
  if (!CURRENT_SLUG) { redirectHome(); return; }
  const seq = ++NAVIGATION_SEQ;
  SIDEBAR = EM_COMMON.ensureSidebar("matiere", {
    reloadSubjects: reloadSidebarSubjects,
    onSectionSelect: (section) => {
      EM_COMMON.activateTab(section, { updateUrl: true });
    },
    onSubjectSelect: (slug) => {
      navigateToSubject(slug, { tab: "cours", historyMode: "push" });
    },
  });
  EM_COMMON.initTabs();
  await refreshAll({ syncSidebar: true, reloadSidebarSubjects, seq });
  if (seq !== NAVIGATION_SEQ) return;

  document.getElementById("remove-doc-once-btn").addEventListener("click", () => removeDocConfirmed(false));
  document.getElementById("remove-doc-exclude-btn").addEventListener("click", () => removeDocConfirmed(true));
  document.getElementById("remove-doc-cancel-btn").addEventListener("click", closeRemoveDocModal);

  document.getElementById("add-course-btn").addEventListener("click", openCourseModal);
  document.getElementById("cancel-course-btn").addEventListener("click", closeCourseModal);
  document.getElementById("save-course-btn").addEventListener("click", saveNewCourse);

  document.getElementById("edit-subject-btn").addEventListener("click", openSubjectModal);
  document.getElementById("cancel-subject-btn").addEventListener("click", closeSubjectModal);
  document.getElementById("save-subject-btn").addEventListener("click", saveSubjectEdits);
  document.getElementById("delete-subject-btn").addEventListener("click", deleteSubject);
}

async function onSamePageNavigate(url, { historyMode = "push" } = {}) {
  const slug = url.searchParams.get("slug");
  if (!slug) { redirectHome(); return; }
  const tab = url.searchParams.get("tab") || "cours";
  await navigateToSubject(slug, { tab, historyMode });
}

function unmount() {
  NAVIGATION_SEQ++;
  closeCourseModal();
  closeSubjectModal();
  closeRemoveDocModal();
  CURRENT_SUBJECT = null;
  SIDEBAR = null;
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("matiere.html", { mount, unmount, onSamePageNavigate });
} else {
  mount();
  window.addEventListener("popstate", () => {
    const slug = qs("slug");
    if (!slug) { location.reload(); return; }
    const tab = qs("tab") || "cours";
    navigateToSubject(slug, { tab, historyMode: "none" });
  });
}
})();
