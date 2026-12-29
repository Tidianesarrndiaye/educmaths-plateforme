/* ============================================================
   EducMaths — éléments communs à toutes les pages (sidebar, thème, toast)
   ============================================================ */

const NAV_ITEMS = [
  { id: "assistant", href: "assistant.html", icon: "💬", label: "Assistant IA" },
  { id: "planning", href: "planning.html", icon: "🗓️", label: "Emploi du temps" },
  { id: "settings", href: "reglages.html", icon: "⚙️", label: "Réglages" },
];

function firstUnusedColor(palette, usedColors) {
  if (!Array.isArray(palette) || !palette.length) return "";
  const counts = new Map(palette.map((color) => [color.toLowerCase(), 0]));
  for (const color of usedColors || []) {
    if (typeof color !== "string") continue;
    const norm = color.trim().toLowerCase();
    if (counts.has(norm)) counts.set(norm, counts.get(norm) + 1);
  }
  const unused = palette.find((color) => counts.get(color.toLowerCase()) === 0);
  if (unused) return unused;
  let best = palette[0];
  let bestCount = counts.get(best.toLowerCase());
  for (const color of palette.slice(1)) {
    const c = counts.get(color.toLowerCase());
    if (c < bestCount) {
      best = color;
      bestCount = c;
    }
  }
  return best;
}

function isPlainPrimaryClick(event) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function openQuickAddCourseModal(slug, onCreated) {
  let backdrop = document.getElementById("quick-add-course-modal");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "quick-add-course-modal";
    backdrop.className = "modal-backdrop";
    backdrop.style.display = "none";
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="quick-course-modal-title">
        <h3 id="quick-course-modal-title">Ajouter un cours</h3>
        <div class="field" style="margin-top:12px;">
          <label class="field-label" for="quick-course-title">Titre du cours</label>
          <input type="text" id="quick-course-title" placeholder="Ex. CM 5 — Codage de Huffman" />
        </div>
        <div class="field">
          <label class="field-label" for="quick-course-date">Date (optionnel)</label>
          <input type="date" id="quick-course-date" />
        </div>
        <div class="field">
          <label class="field-label" for="quick-course-file">Fichier (optionnel — PDF, MD, TXT, image)</label>
          <input type="file" id="quick-course-file" accept=".pdf,.md,.txt,.png,.jpg,.jpeg,.webp,.svg" />
        </div>
        <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:16px;">
          <button type="button" class="btn sm ghost" id="quick-course-cancel">Annuler</button>
          <button type="button" class="btn sm primary" id="quick-course-save">Ajouter</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) backdrop.style.display = "none"; });
    backdrop.querySelector("#quick-course-cancel").addEventListener("click", () => { backdrop.style.display = "none"; });
  }
  const titleInput = backdrop.querySelector("#quick-course-title");
  const dateInput = backdrop.querySelector("#quick-course-date");
  const fileInput = backdrop.querySelector("#quick-course-file");
  const saveBtn = backdrop.querySelector("#quick-course-save");
  titleInput.value = "";
  dateInput.value = typeof window.EM_DATE?.todayLocalIso === "function" ? window.EM_DATE.todayLocalIso() : "";
  if (fileInput) {
    fileInput.value = "";
    initFileDropzone(fileInput);
    fileInput.onchange = () => {
      const f = fileInput.files?.[0];
      if (f && !titleInput.value.trim()) {
        titleInput.value = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      }
    };
  }
  backdrop.style.display = "flex";
  titleInput.focus();

  const submit = async () => {
    const selectedFile = fileInput?.files?.[0] || null;
    let title = titleInput.value.trim();
    if (!title && selectedFile) {
      title = selectedFile.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
    }
    if (!title) { titleInput.focus(); return; }
    saveBtn.disabled = true;
    const origText = saveBtn.textContent;
    saveBtn.textContent = selectedFile ? "Envoi…" : "Ajout…";
    try {
      const subject = await EM_DB.getSubject(slug);
      if (!subject) throw new Error("Matière introuvable.");
      const id = slugify(title) + "-" + Date.now().toString(36).slice(-4);
      const newCourse = { id, title, type: "cours", date: dateInput.value.trim() || null };
      subject.courses = Array.isArray(subject.courses) ? subject.courses : [];
      subject.courses.push(newCourse);
      await EM_DB.saveSubject(subject);
      if (selectedFile && window.EM_CLOUD_FILES?.uploadCourseFile) {
        const semId = window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
        await window.EM_CLOUD_FILES.uploadCourseFile({
          semesterId: semId,
          subjectSlug: slug,
          courseId: id,
          file: selectedFile,
        });
      }
      backdrop.style.display = "none";
      toast(selectedFile ? "Cours créé et fichier envoyé ✅" : "Cours ajouté ✅");
      if (typeof onCreated === "function") await onCreated(newCourse);
    } catch (err) {
      toast(`⚠️ ${err?.message || "Impossible d'ajouter le cours."}`, 5000);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = origText || "Ajouter";
      if (fileInput) {
        fileInput.value = "";
        fileInput._emSyncDropzone?.();
      }
    }
  };
  saveBtn.onclick = submit;
  titleInput.onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); submit(); }
    if (e.key === "Escape") backdrop.style.display = "none";
  };
}

function getWorkspaceBrandMeta() {
  const ws = typeof window !== "undefined" ? window.EM_WORKSPACE : null;
  const profile = ws?.getProfileSync?.() || { appName: "EducMaths", institutionShort: "" };
  const sem = ws?.getActiveSemesterSync?.() || { id: "s7-2026-2027", code: "S7", label: "Semestre 7", libraryDir: "S7-2026-2027", archived: false };
  const semesters = ws?.getSemestersSync?.() || [sem];
  const subParts = [sem.code || sem.label, profile.institutionShort || profile.institution || profile.level].filter(Boolean);
  return {
    appName: profile.appName || "EducMaths",
    subText: subParts.join(" · ") || sem.label || "",
    sem,
    semesters,
    profile,
  };
}

function renderArchiveBanner() {
  const main = typeof document !== "undefined" && typeof document.querySelector === "function"
    ? document.querySelector("main.main, main")
    : null;
  if (!main) return;
  const existing = document.getElementById("em-archive-banner");
  const ws = typeof window !== "undefined" ? window.EM_WORKSPACE : null;
  const sem = ws?.getActiveSemesterSync?.();
  if (!sem || !sem.archived) {
    existing?.remove();
    return;
  }
  const semesters = ws?.getSemestersSync?.() || [];
  const activeTarget = semesters.find((s) => !s.archived && s.id !== sem.id) || null;
  const banner = existing || document.createElement("div");
  banner.id = "em-archive-banner";
  banner.className = "archive-banner";
  banner.setAttribute("role", "status");
  banner.innerHTML = `
    <span>📦 <strong>Archive :</strong> tu consultes la période <strong>${escapeHtml(sem.label || sem.code)}</strong>${sem.academicYear ? ` (${escapeHtml(sem.academicYear)})` : ""}.</span>
    ${activeTarget ? `<button type="button" class="btn sm ghost" id="archive-return-active-btn">Revenir à ${escapeHtml(activeTarget.code || activeTarget.label)}</button>` : ""}
  `;
  if (!existing) {
    main.insertBefore(banner, main.firstChild);
  }
  const backBtn = banner.querySelector("#archive-return-active-btn");
  if (backBtn && activeTarget) {
    backBtn.onclick = async () => {
      await ws.switchSemester(activeTarget.id, { syncLibrary: true });
      if (window.EM_ROUTER) {
        await window.EM_ROUTER.navigate("index.html", { historyMode: "replace", reloadSidebarSubjects: true });
      } else {
        location.href = "index.html";
      }
    };
  }
}

function openNewSemesterModal(onCreated) {
  let backdrop = document.getElementById("new-semester-modal");
  const ws = window.EM_WORKSPACE;
  if (!ws) return;
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "new-semester-modal";
    backdrop.className = "modal-backdrop";
    backdrop.style.display = "none";
    backdrop.innerHTML = `
      <div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="new-sem-modal-title">
        <h3 id="new-sem-modal-title">Nouveau semestre / cycle</h3>
        <p class="desc" style="font-size:12px; color:var(--muted); margin:4px 0 12px;">
          Crée une nouvelle période sans perdre tes cours, notes ni historiques précédents.
        </p>
        <div class="grid cols-2">
          <div class="field">
            <label class="field-label" for="ns-code">Code court</label>
            <input type="text" id="ns-code" placeholder="Ex. S8, L3-S5, M1" />
          </div>
          <div class="field">
            <label class="field-label" for="ns-label">Libellé complet</label>
            <input type="text" id="ns-label" placeholder="Ex. Semestre 8" />
          </div>
          <div class="field">
            <label class="field-label" for="ns-cycle">Cycle / Niveau</label>
            <input type="text" id="ns-cycle" placeholder="Ex. 2A, Licence 3, MP" />
          </div>
          <div class="field">
            <label class="field-label" for="ns-year">Année académique</label>
            <input type="text" id="ns-year" placeholder="Ex. 2026-2027" />
          </div>
          <div class="field">
            <label class="field-label" for="ns-start">Date de rentrée</label>
            <input type="date" id="ns-start" />
          </div>
          <div class="field">
            <label class="field-label" for="ns-end">Date de fin (optionnel)</label>
            <input type="date" id="ns-end" />
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="ns-dir">Dossier local des supports</label>
          <input type="text" id="ns-dir" placeholder="Ex. S8-2026-2027" />
          <div style="font-size:11px; color:var(--muted); margin-top:3px;">Sera créé à la racine du projet si le serveur local est actif.</div>
        </div>
        <div class="field">
          <label class="field-label" for="ns-copy-from">Initialiser les matières depuis</label>
          <select id="ns-copy-from"></select>
        </div>
        <div class="field" id="ns-custom-subjects-wrap">
          <label class="field-label" for="ns-subjects">Matières initiales (optionnel, une par ligne)</label>
          <textarea id="ns-subjects" rows="3" placeholder="Ex.&#10;Analyse complexe&#10;Mécanique des fluides"></textarea>
        </div>
        <label class="ctx-check" style="margin-top:6px;">
          <input type="checkbox" id="ns-archive-prev" />
          <span>Archiver le semestre actuellement actif</span>
        </label>
        <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:16px;">
          <button type="button" class="btn sm ghost" id="ns-cancel">Annuler</button>
          <button type="button" class="btn sm primary" id="ns-save">Créer et activer</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) backdrop.style.display = "none"; });
    backdrop.querySelector("#ns-cancel").addEventListener("click", () => { backdrop.style.display = "none"; });
  }

  const profile = ws.getProfileSync();
  const activeSem = ws.getActiveSemesterSync();
  const semesters = ws.getSemestersSync();
  const codeEl = backdrop.querySelector("#ns-code");
  const labelEl = backdrop.querySelector("#ns-label");
  const cycleEl = backdrop.querySelector("#ns-cycle");
  const yearEl = backdrop.querySelector("#ns-year");
  const startEl = backdrop.querySelector("#ns-start");
  const endEl = backdrop.querySelector("#ns-end");
  const dirEl = backdrop.querySelector("#ns-dir");
  const copyEl = backdrop.querySelector("#ns-copy-from");
  const customWrap = backdrop.querySelector("#ns-custom-subjects-wrap");
  const subjectsEl = backdrop.querySelector("#ns-subjects");
  const archiveEl = backdrop.querySelector("#ns-archive-prev");
  const saveBtn = backdrop.querySelector("#ns-save");

  const nextMatch = /^S(\d+)$/i.exec(activeSem.code || "");
  const suggestedCode = nextMatch ? `S${Number(nextMatch[1]) + 1}` : "";
  const suggestedLabel = nextMatch ? `Semestre ${Number(nextMatch[1]) + 1}` : "";
  codeEl.value = suggestedCode;
  labelEl.value = suggestedLabel;
  cycleEl.value = activeSem.cycle || profile.level || "";
  yearEl.value = activeSem.academicYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`;
  startEl.value = typeof window.EM_DATE?.todayLocalIso === "function" ? window.EM_DATE.todayLocalIso() : new Date().toISOString().slice(0, 10);
  endEl.value = "";
  let dirManuallyEdited = false;
  dirEl.value = suggestedCode ? ws.suggestLibraryDir(suggestedCode, yearEl.value) : "";
  dirEl.oninput = () => { dirManuallyEdited = true; };
  const updateSuggestedDir = () => {
    if (!dirManuallyEdited && codeEl.value.trim()) {
      dirEl.value = ws.suggestLibraryDir(codeEl.value.trim(), yearEl.value.trim());
    }
  };
  codeEl.oninput = updateSuggestedDir;
  yearEl.oninput = updateSuggestedDir;

  const hasPresetSubjects = Array.isArray(profile.defaultSubjects) && profile.defaultSubjects.length > 0;
  copyEl.innerHTML = [
    '<option value="__custom__">Liste personnalisée ci-dessous (ou vide)</option>',
    hasPresetSubjects ? '<option value="__preset__">Matières modèles du profil actif</option>' : "",
    ...semesters.map((s) => `<option value="copy:${escapeHtml(s.id)}">Copier la structure de : ${escapeHtml(s.label)} (${escapeHtml(s.code)})</option>`),
  ].join("");
  copyEl.onchange = () => {
    customWrap.style.display = copyEl.value === "__custom__" ? "" : "none";
  };
  copyEl.onchange();
  subjectsEl.value = "";
  archiveEl.checked = false;

  backdrop.style.display = "flex";
  codeEl.focus();

  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    try {
      let copySubjectsFromSemesterId = null;
      let initialSubjects = null;
      if (copyEl.value === "__preset__") {
        initialSubjects = profile.defaultSubjects || [];
      } else if (copyEl.value.startsWith("copy:")) {
        copySubjectsFromSemesterId = copyEl.value.slice(5);
      } else {
        const lines = subjectsEl.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length) initialSubjects = lines;
      }
      const res = await ws.createSemester({
        code: codeEl.value.trim(),
        label: labelEl.value.trim(),
        cycle: cycleEl.value.trim(),
        academicYear: yearEl.value.trim(),
        startDate: startEl.value.trim(),
        endDate: endEl.value.trim(),
        libraryDir: dirEl.value.trim(),
        archivePrevious: archiveEl.checked,
        copySubjectsFromSemesterId,
        initialSubjects,
        activate: true,
      });
      backdrop.style.display = "none";
      toast(`Semestre ${res.semester.label} créé et activé ✅`);
      if (typeof onCreated === "function") {
        await onCreated(res);
      } else if (window.EM_ROUTER) {
        await window.EM_ROUTER.navigate("index.html", { historyMode: "replace", reloadSidebarSubjects: true });
      } else {
        location.href = "index.html";
      }
    } catch (err) {
      toast(`⚠️ ${err?.message || "Impossible de créer le semestre."}`, 5000);
    } finally {
      saveBtn.disabled = false;
    }
  };
}

function openProfileWizardModal(onSaved, { initialSetup = false } = {}) {
  const ws = window.EM_WORKSPACE;
  if (!ws) return;
  let backdrop = document.getElementById("profile-wizard-modal");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "profile-wizard-modal";
    backdrop.className = "modal-backdrop";
    backdrop.style.display = "none";
    backdrop.innerHTML = `
      <div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="pw-modal-title">
        <h3 id="pw-modal-title">Assistant de configuration (établissement &amp; niveau)</h3>
        <p class="desc" style="font-size:12px; color:var(--muted); margin:4px 0 12px;">
          Adapte la plateforme à ton établissement, ton niveau et ton programme sans modifier le code source.
        </p>
        <div class="field">
          <label class="field-label" for="pw-preset">1. Modèle de départ</label>
          <select id="pw-preset"></select>
        </div>
        <div class="grid cols-2">
          <div class="field">
            <label class="field-label" for="pw-institution">2. Établissement</label>
            <input type="text" id="pw-institution" placeholder="Ex. Université Paris-Saclay, Lycée..." />
          </div>
          <div class="field">
            <label class="field-label" for="pw-institution-short">Nom court (barre supérieure)</label>
            <input type="text" id="pw-institution-short" placeholder="Ex. L3 Maths" />
          </div>
          <div class="field">
            <label class="field-label" for="pw-level">Niveau / Cycle</label>
            <input type="text" id="pw-level" placeholder="Ex. Licence 3, MP, Terminale" />
          </div>
          <div class="field">
            <label class="field-label" for="pw-track">Filière / Spécialité</label>
            <input type="text" id="pw-track" placeholder="Ex. Mathématiques appliquées" />
          </div>
          <div class="field">
            <label class="field-label" for="pw-student">Prénom / Nom (optionnel)</label>
            <input type="text" id="pw-student" placeholder="Affiché sur l'accueil" />
          </div>
          <div class="field">
            <label class="field-label" for="pw-domain">Libellé indicateur principal</label>
            <input type="text" id="pw-domain" placeholder="Ex. Maths, Cours, Sciences" />
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="pw-persona">Contexte pédagogique envoyé à l'IA</label>
          <input type="text" id="pw-persona" placeholder="Ex. un étudiant en Licence 3 de mathématiques" />
        </div>
        <div id="pw-initial-semester-fields" style="display:none;">
          <h4 style="margin:14px 0 8px;">Première période</h4>
          <p class="desc" style="font-size:12px; color:var(--muted); margin:4px 0 12px;">
            Ces informations évitent de charger par défaut les cours d'un autre établissement.
          </p>
          <div class="grid cols-2">
            <div class="field">
              <label class="field-label" for="pw-semester-code">Code (obligatoire)</label>
              <input type="text" id="pw-semester-code" placeholder="Ex. S1, L3-S5, Terminale" />
            </div>
            <div class="field">
              <label class="field-label" for="pw-semester-year">Année académique (obligatoire)</label>
              <input type="text" id="pw-semester-year" placeholder="Ex. 2026-2027" />
            </div>
            <div class="field">
              <label class="field-label" for="pw-semester-cycle">Cycle / niveau</label>
              <input type="text" id="pw-semester-cycle" placeholder="Ex. Licence 3, MP, Terminale" />
            </div>
            <div class="field">
              <label class="field-label" for="pw-semester-library">Dossier des cours (obligatoire)</label>
              <input type="text" id="pw-semester-library" placeholder="Ex. S1-2026-2027" />
            </div>
            <div class="field">
              <label class="field-label" for="pw-semester-start">Date de rentrée</label>
              <input type="date" id="pw-semester-start" />
            </div>
          </div>
        </div>
        <label class="ctx-check">
          <input type="checkbox" id="pw-create-subjects" />
          <span>Ajouter les matières modèles du profil si le semestre actif est vide</span>
        </label>
        <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:16px;">
          <button type="button" class="btn sm ghost" id="pw-cancel">Annuler</button>
          <button type="button" class="btn sm primary" id="pw-save">Appliquer la configuration</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop && backdrop.dataset.initialSetup !== "true") backdrop.style.display = "none";
    });
    backdrop.querySelector("#pw-cancel").addEventListener("click", () => {
      if (backdrop.dataset.initialSetup !== "true") backdrop.style.display = "none";
    });
  }

  const presetSel = backdrop.querySelector("#pw-preset");
  const instEl = backdrop.querySelector("#pw-institution");
  const shortEl = backdrop.querySelector("#pw-institution-short");
  const levelEl = backdrop.querySelector("#pw-level");
  const trackEl = backdrop.querySelector("#pw-track");
  const studentEl = backdrop.querySelector("#pw-student");
  const domainEl = backdrop.querySelector("#pw-domain");
  const personaEl = backdrop.querySelector("#pw-persona");
  const createSubjEl = backdrop.querySelector("#pw-create-subjects");
  const initialSemesterFields = backdrop.querySelector("#pw-initial-semester-fields");
  const semesterCodeEl = backdrop.querySelector("#pw-semester-code");
  const semesterYearEl = backdrop.querySelector("#pw-semester-year");
  const semesterCycleEl = backdrop.querySelector("#pw-semester-cycle");
  const semesterLibraryEl = backdrop.querySelector("#pw-semester-library");
  const semesterStartEl = backdrop.querySelector("#pw-semester-start");
  const cancelBtn = backdrop.querySelector("#pw-cancel");
  const saveBtn = backdrop.querySelector("#pw-save");

  const current = ws.getProfileSync();
  presetSel.innerHTML = Object.values(ws.BUILTIN_PROFILE_PRESETS)
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)
    .join("");
  presetSel.value = ws.BUILTIN_PROFILE_PRESETS[current.id] ? current.id : "generique";

  const fillFromProfile = (p) => {
    instEl.value = p.institution || "";
    shortEl.value = p.institutionShort || "";
    levelEl.value = p.level || "";
    trackEl.value = p.track || "";
    domainEl.value = p.domainLabel || "Général";
    personaEl.value = p.aiPersona || "";
  };
  fillFromProfile(current);
  studentEl.value = current.studentName || "";
  backdrop.dataset.initialSetup = initialSetup ? "true" : "false";
  initialSemesterFields.style.display = initialSetup ? "block" : "none";
  cancelBtn.style.display = initialSetup ? "none" : "";
  backdrop.querySelector("#pw-modal-title").textContent = initialSetup
    ? "Bienvenue — configurons ton espace"
    : "Assistant de configuration (établissement & niveau)";
  backdrop.querySelector(".desc").textContent = initialSetup
    ? "Choisis ton établissement, ton niveau et ta première période. Aucun cours S7 ne sera chargé sans ton choix."
    : "Adapte la plateforme à ton établissement, ton niveau et ton programme sans modifier le code source.";
  createSubjEl.checked = initialSetup;
  const activeSemester = ws.getActiveSemesterSync();
  semesterCodeEl.value = initialSetup ? "" : activeSemester?.code || "";
  semesterYearEl.value = initialSetup ? "" : activeSemester?.academicYear || "";
  semesterCycleEl.value = initialSetup ? "" : activeSemester?.cycle || "";
  semesterLibraryEl.value = initialSetup ? "" : activeSemester?.libraryDir || "";
  semesterStartEl.value = activeSemester?.startDate || "";
  let libraryDirEdited = false;
  semesterLibraryEl.oninput = () => { libraryDirEdited = true; };
  const updateSuggestedLibraryDir = () => {
    if (initialSetup && !libraryDirEdited) {
      semesterLibraryEl.value = ws.suggestLibraryDir(semesterCodeEl.value, semesterYearEl.value);
    }
  };
  semesterCodeEl.oninput = updateSuggestedLibraryDir;
  semesterYearEl.oninput = updateSuggestedLibraryDir;

  presetSel.onchange = () => {
    const chosen = ws.BUILTIN_PROFILE_PRESETS[presetSel.value];
    if (chosen) fillFromProfile(chosen);
  };

  backdrop.style.display = "flex";
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    try {
      const presetId = presetSel.value;
      if (initialSetup) {
        const institution = instEl.value.trim();
        const level = levelEl.value.trim();
        const semesterCode = semesterCodeEl.value.trim();
        const academicYear = semesterYearEl.value.trim();
        const libraryDir = semesterLibraryEl.value.trim() || ws.suggestLibraryDir(semesterCode, academicYear);
        if (!institution || !level || !semesterCode || !academicYear) {
          throw new Error("Renseigne l'établissement, le niveau, le code de période et l'année académique.");
        }
        if (!ws.isSafeLibraryDir(libraryDir)) {
          throw new Error("Le nom du dossier de cours est invalide.");
        }
        const sem = ws.getActiveSemesterSync();
        await ws.updateSemester(sem.id, {
          code: semesterCode,
          label: semesterCode,
          cycle: semesterCycleEl.value.trim() || level,
          academicYear,
          libraryDir,
          startDate: semesterStartEl.value || new Date().toISOString().slice(0, 10),
        });
      }
      await ws.applyPreset(presetId, { keepStudentName: true, createSubjectsIfEmpty: createSubjEl.checked });
      const updated = await ws.saveProfile({
        institution: instEl.value.trim(),
        institutionShort: shortEl.value.trim() || instEl.value.trim(),
        level: levelEl.value.trim(),
        track: trackEl.value.trim(),
        studentName: studentEl.value.trim(),
        domainLabel: domainEl.value.trim() || "Général",
        aiPersona: personaEl.value.trim(),
      });
      if (initialSetup) await ws.completeInitialSetup();
      backdrop.style.display = "none";
      toast(initialSetup ? "Ton espace est prêt ✅" : "Profil enregistré ✅");
      if (typeof onSaved === "function") await onSaved(updated);
    } catch (err) {
      toast(`⚠️ ${err?.message || "Impossible d'appliquer le profil."}`, 5000);
    } finally {
      saveBtn.disabled = false;
    }
  };
}

function renderSidebar(activeId, options = {}) {
  const mount = document.getElementById("sidebar-mount");
  if (!mount) return null;
  if (mount.cleanupNavigation) mount.cleanupNavigation();
  const params = new URLSearchParams(location.search);
  const effectiveActiveId = activeId === "assistant" && params.get("tab") === "reglages" ? "settings" : activeId;
  const collapsed = activeId === "matiere" || localStorage.getItem("em_sidebar_collapsed") === "1";
  const mobile = window.matchMedia("(max-width: 980px)");
  const isItemPage = /\/item\.html$/i.test(location.pathname || "");
  let currentSlug = activeId === "matiere" ? (options.slug || params.get("slug")) : null;
  let currentCourseId = options.courseId !== undefined ? options.courseId : (isItemPage ? null : params.get("id"));
  let currentItemId = options.itemId !== undefined ? options.itemId : (isItemPage ? params.get("id") : null);
  let activeTab = options.tab || params.get("tab") || "cours";
  let cachedSubjects = [];
  let loadSeq = 0;
  let renderedSubjectSlug = null;
  let renderedSubjectData = null;
  mount.classList.toggle("navigation-collapsed", collapsed);
  mount.classList.remove("navigation-open", "has-subject-panel");
  const brandMeta = getWorkspaceBrandMeta();
  mount.innerHTML = `
    <header class="app-topbar">
      <button type="button" class="sidebar-toggle-btn" id="topbar-toggle" aria-controls="navigation-panels" aria-label="Afficher le menu" title="Afficher le menu">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h11M4 12h16M4 18h6"/></svg>
      </button>
      <a class="brand" href="index.html" aria-label="EducMaths — Accueil">
        <img class="logo" src="img/logo.svg" alt="" />
        <div><div class="name" id="brand-name">${escapeHtml(brandMeta.appName)}</div><div class="sub" id="brand-sub">${escapeHtml(brandMeta.subText)}</div></div>
      </a>
      <select id="semester-switcher" class="semester-switcher" aria-label="Semestre ou cycle actif" title="Changer de semestre / cycle"></select>
      <button type="button" class="topbar-search-btn" id="global-search-trigger" aria-label="Recherche globale (Ctrl+K)" title="Recherche globale (Ctrl+K)">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <span class="topbar-search-label">Rechercher…</span>
        <kbd class="topbar-search-kbd">Ctrl K</kbd>
      </button>
      <nav class="topbar-links" aria-label="Outils">
        ${NAV_ITEMS.map((item) => `<a class="topbar-link ${item.id === effectiveActiveId ? "active" : ""}" data-nav-id="${item.id}" href="${item.href}" aria-label="${item.label}" title="${item.label}" ${item.id === effectiveActiveId ? 'aria-current="page"' : ""}><span aria-hidden="true">${item.icon}</span><span>${item.label}</span></a>`).join("")}
      </nav>
      <button type="button" class="topbar-logout-btn" id="topbar-logout-btn" aria-label="Se déconnecter" title="Se déconnecter">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
        <span class="topbar-logout-text">Se déconnecter</span>
      </button>
    </header>
    <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
    <div class="navigation-panels" id="navigation-panels">
      <aside class="sidebar" aria-label="Navigation principale">
        <div class="sidebar-nav-header">
          <button type="button" class="sidebar-toggle-btn sidebar-inner-toggle" id="sidebar-toggle" aria-controls="navigation-panels" aria-label="Masquer le menu" title="Masquer le menu">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h11M4 12h16M4 18h6"/></svg>
          </button>
          <span class="sidebar-nav-title">Menu</span>
        </div>
        <div class="sidebar-semester-row">
          <span class="sidebar-semester-label">Semestre</span>
          <select id="sidebar-semester-switcher" class="semester-switcher sidebar-semester-switcher" aria-label="Semestre ou cycle actif" title="Changer de semestre / cycle"></select>
        </div>
        <a class="nav-link ${activeId === "dashboard" ? "active" : ""}" href="index.html" title="Accueil" ${activeId === "dashboard" ? 'aria-current="page"' : ""}>
          <span class="ic" aria-hidden="true">⌂</span><span class="label">Accueil</span>
        </a>
        <div class="subjects-heading"><span class="label">Matières</span><a href="matiere-nouvelle.html" class="add-subject-link" aria-label="Ajouter une matière" title="Ajouter une matière">＋</a></div>
        <label class="subject-search" for="subject-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          <input type="search" id="subject-search" placeholder="Rechercher une matière" aria-label="Rechercher une matière" autocomplete="off" />
        </label>
        <nav id="subjects-nav" aria-label="Matières"></nav>
        <div class="sidebar-footer">
          <button class="btn ghost sm block" id="import-library-btn" title="Synchroniser les fichiers déposés dans ${escapeHtml(brandMeta.sem.libraryDir)}/" aria-label="Importer les fichiers">📥 <span class="label">Importer les fichiers</span></button>
          <button class="btn ghost sm block" id="theme-toggle" title="Changer le thème" aria-label="Changer le thème">🌓 <span class="label">Thème</span></button>
        </div>
      </aside>
      <aside class="subject-sidebar" id="subject-sidebar" aria-label="Sections de la matière" hidden></aside>
    </div>
  `;
  const semesterSwitchers = [
    document.getElementById("semester-switcher"),
    document.getElementById("sidebar-semester-switcher"),
  ].filter(Boolean);
  const refreshWorkspaceChrome = () => {
    const meta = getWorkspaceBrandMeta();
    const nameEl = document.getElementById("brand-name");
    const subEl = document.getElementById("brand-sub");
    const importBtn = document.getElementById("import-library-btn");
    if (nameEl) nameEl.textContent = meta.appName;
    if (subEl) subEl.textContent = meta.subText;
    if (importBtn) {
      const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
      importBtn.title = isCloud
        ? "Synchroniser ton compte avec Supabase Cloud"
        : `Synchroniser les fichiers déposés dans ${meta.sem.libraryDir}/`;
      const lbl = importBtn.querySelector(".label");
      if (lbl) lbl.textContent = isCloud ? "Synchroniser" : "Importer les fichiers";
    }
    if (semesterSwitchers.length) {
      const ws = typeof window !== "undefined" ? window.EM_WORKSPACE : null;
      const list = meta.semesters || [];
      const optionsHtml = [
        ...list.map((s) => `<option value="${escapeHtml(s.id)}">${s.archived ? "📦 " : ""}${escapeHtml(s.code || s.label)}${s.academicYear ? ` (${escapeHtml(s.academicYear)})` : ""}</option>`),
        ws ? '<option value="__new__">＋ Nouveau semestre…</option>' : "",
        '<option value="__manage__">⚙️ Profil &amp; semestres…</option>',
      ].join("");
      semesterSwitchers.forEach((sel) => {
        sel.innerHTML = optionsHtml;
        sel.value = meta.sem.id;
      });
    }
    renderArchiveBanner();
  };
  refreshWorkspaceChrome();
  const handleSemesterSelectChange = async (e) => {
    const val = e.target.value;
    const meta = getWorkspaceBrandMeta();
    const syncValue = (id) => semesterSwitchers.forEach((sel) => { sel.value = id; });
    if (val === "__new__") {
      syncValue(meta.sem.id);
      openNewSemesterModal();
      return;
    }
    if (val === "__manage__") {
      syncValue(meta.sem.id);
      const target = "reglages.html";
      if (window.EM_ROUTER) await window.EM_ROUTER.navigate(target, { historyMode: "push" });
      else location.href = target;
      return;
    }
    if (!window.EM_WORKSPACE) return;
    try {
      await window.EM_WORKSPACE.switchSemester(val, { syncLibrary: true });
      const curPage = window.EM_ROUTER?.getCurrentPage?.() || location.pathname.split("/").pop() || "index.html";
      if (curPage === "matiere.html" || curPage === "cours.html") {
        if (window.EM_ROUTER) {
          await window.EM_ROUTER.navigate("index.html", { historyMode: "replace", reloadSidebarSubjects: true });
        } else {
          location.href = "index.html";
        }
        return;
      }
      await loadAndRender({ reloadSubjects: true, centerActive: true });
      refreshWorkspaceChrome();
    } catch (err) {
      toast(`⚠️ ${err?.message || "Impossible de changer de semestre."}`);
      syncValue(meta.sem.id);
    }
  };
  semesterSwitchers.forEach((sel) => {
    sel.addEventListener("change", handleSemesterSelectChange);
  });
  const handleWorkspaceChange = () => {
    refreshWorkspaceChrome();
    loadAndRender({ reloadSubjects: true, centerActive: false }).catch(() => {});
  };
  document.addEventListener("em:workspacechange", handleWorkspaceChange);
  document.addEventListener("em:semesterchange", handleWorkspaceChange);
  window.EM_WORKSPACE?.ensureInitialized?.().then(() => {
    refreshWorkspaceChrome();
  }).catch(() => {});
  document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
  document.getElementById("import-library-btn").addEventListener("click", (e) => importLibraryFiles(e.currentTarget));
  document.getElementById("global-search-trigger")?.addEventListener("click", () => {
    window.EM_SEARCH?.open?.();
  });

  // Bouton Se déconnecter dans la barre du haut : déconnecte la session Cloud et renvoie sur la page de présentation
  const logoutBtn = document.getElementById("topbar-logout-btn");
  logoutBtn?.addEventListener("click", async () => {
    logoutBtn.disabled = true;
    try {
      if (window.EM_CLOUD?.isEnabled?.() && typeof window.EM_CLOUD.signOut === "function") {
        await window.EM_CLOUD.signOut();
      }
    } catch (_) { /* ignore */ }
    location.href = "presentation.html";
  });

  // Reconnexion automatique discrète au retour de focus (l'indicateur visuel est dans Réglages)
  let recheckInFlight = false;
  const triggerServerRecheck = async ({ notify = false } = {}) => {
    if (recheckInFlight || !window.EM_DB?.checkServerConnection) return;
    const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
    const wasPending = Boolean(window.EM_DB.getServerStatus?.().pendingSync);
    recheckInFlight = true;
    try {
      const ok = await window.EM_DB.checkServerConnection({ syncIfPending: true });
      if (notify) {
        if (ok) {
          toast(isCloud
            ? (wasPending ? "✅ Cloud reconnecté et données synchronisées" : "✅ Supabase Cloud connecté")
            : (wasPending ? "✅ Serveur local reconnecté et données synchronisées" : "✅ Serveur local connecté (127.0.0.1)"));
        } else {
          toast(isCloud
            ? "⚠️ Cloud inaccessible (mode IndexedDB actif). Vérifie ta connexion."
            : "⚠️ Serveur local injoignable (mode IndexedDB actif). Lance python outils/serveur.py.", 4500);
        }
      }
    } finally {
      recheckInFlight = false;
    }
  };
  const handleAutoReconnect = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (window.EM_DB?.getServerStatus?.().state === "offline") {
      triggerServerRecheck({ notify: false });
    }
  };
  window.addEventListener?.("focus", handleAutoReconnect);
  document.addEventListener("visibilitychange", handleAutoReconnect);

  const panels = document.getElementById("navigation-panels");
  const topbarToggleBtn = document.getElementById("topbar-toggle");
  const sidebarToggleBtn = document.getElementById("sidebar-toggle");
  const updateMenuState = () => {
    const isSidebarOpen = mobile.matches ? mount.classList.contains("navigation-open") : !mount.classList.contains("navigation-collapsed");
    if (sidebarToggleBtn) {
      sidebarToggleBtn.setAttribute("aria-expanded", String(isSidebarOpen));
      sidebarToggleBtn.setAttribute("aria-label", isSidebarOpen ? "Masquer le menu" : "Afficher le menu");
      sidebarToggleBtn.title = isSidebarOpen ? "Masquer le menu" : "Afficher le menu";
    }
    if (topbarToggleBtn) {
      if (!mobile.matches && mount.classList.contains("has-subject-panel")) {
        const isSubjectOpen = !mount.classList.contains("subject-panel-collapsed");
        topbarToggleBtn.setAttribute("aria-expanded", String(isSubjectOpen));
        topbarToggleBtn.setAttribute("aria-label", isSubjectOpen ? "Masquer la matière" : "Afficher la matière");
        topbarToggleBtn.title = isSubjectOpen ? "Masquer la matière" : "Afficher la matière";
      } else {
        topbarToggleBtn.setAttribute("aria-expanded", String(isSidebarOpen));
        topbarToggleBtn.setAttribute("aria-label", isSidebarOpen ? "Masquer le menu" : "Afficher le menu");
        topbarToggleBtn.title = isSidebarOpen ? "Masquer le menu" : "Afficher le menu";
      }
    }
    panels.inert = mobile.matches && !isSidebarOpen;
  };
  const closeMobileSidebar = () => {
    mount.classList.remove("navigation-open");
    updateMenuState();
  };
  if (topbarToggleBtn) {
    topbarToggleBtn.addEventListener("click", () => {
      if (mobile.matches) {
        mount.classList.toggle("navigation-open");
      } else if (mount.classList.contains("has-subject-panel")) {
        const isCollapsed = mount.classList.toggle("subject-panel-collapsed");
        localStorage.setItem("em_subject_panel_collapsed", isCollapsed ? "1" : "0");
      } else {
        const isCollapsed = mount.classList.toggle("navigation-collapsed");
        localStorage.setItem("em_sidebar_collapsed", isCollapsed ? "1" : "0");
      }
      updateMenuState();
    });
  }
  if (sidebarToggleBtn) {
    sidebarToggleBtn.addEventListener("click", () => {
      if (mobile.matches) {
        mount.classList.toggle("navigation-open");
      } else {
        const isCollapsed = mount.classList.toggle("navigation-collapsed");
        localStorage.setItem("em_sidebar_collapsed", isCollapsed ? "1" : "0");
      }
      updateMenuState();
    });
  }
  document.getElementById("sidebar-backdrop").addEventListener("click", closeMobileSidebar);
  const handleMenuKeys = (event) => {
    if (!mobile.matches || !mount.classList.contains("navigation-open")) return;
    if (event.key === "Escape") {
      closeMobileSidebar();
      (topbarToggleBtn || sidebarToggleBtn)?.focus();
    }
    if (event.key === "Tab") {
      const focusTrigger = topbarToggleBtn || sidebarToggleBtn;
      const focusable = [focusTrigger, ...panels.querySelectorAll('a[href], button:not([disabled]), input')].filter((el) => el && el.getClientRects().length);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener("keydown", handleMenuKeys);
  mobile.addEventListener("change", closeMobileSidebar);
  updateMenuState();

  const SUBJECT_SECTION_IDS = new Set(["cours", "tds", "examens", "complements"]);
  const buildSubjectSectionModel = (subject, library, tab) => {
    const safeTab = SUBJECT_SECTION_IDS.has(tab) ? tab : "cours";
    const courses = (subject.courses || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const excludedTd = new Set(subject.excludedTdFiles || []);
    const excludedCorr = new Set(subject.excludedCorrectionFiles || []);
    const excludedExam = new Set(subject.excludedExamFiles || []);
    const excludedComp = new Set(subject.excludedComplementFiles || []);
    const titleOverrides = subject.itemTitleOverrides && typeof subject.itemTitleOverrides === "object"
      ? subject.itemTitleOverrides
      : {};

    if (safeTab === "tds") {
      const customTds = Array.isArray(subject.tdItems) ? subject.tdItems : [];
      const statements = (library.tdStatements || [])
        .filter((file) => !excludedTd.has(file.file))
        .slice()
        .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || (a.label || "TD").localeCompare(b.label || "TD"));
      const hasGeneralCorr = (library.correctionStatements || []).some((file) => !excludedCorr.has(file.file) && file.number == null);
      const items = [
        ...customTds.map((item) => ({
          id: item.id,
          title: item.title || item.id,
          href: `item.html?type=td&slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(item.id)}`,
          isActive: Boolean(currentItemId) && String(currentItemId) === String(item.id),
          kind: "item",
        })),
        ...statements.map((td) => {
          const tdId = slugify(td.title || td.file);
          return {
            id: tdId,
            title: titleOverrides[`td::${tdId}`] || td.title || `${td.label || "TD"}${td.number == null ? "" : " " + td.number}`,
            href: `item.html?type=td&slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(tdId)}`,
            isActive: Boolean(currentItemId) && String(currentItemId) === String(tdId),
            kind: "item",
          };
        }),
        ...(hasGeneralCorr ? [{
          id: "corrections-generales",
          title: titleOverrides["td::corrections-generales"] || "Corrections générales",
          href: `item.html?type=td&slug=${encodeURIComponent(subject.slug)}&id=corrections-generales`,
          isActive: Boolean(currentItemId) && String(currentItemId) === "corrections-generales",
          kind: "item",
        }] : []),
      ];
      return {
        heading: "TD / TP",
        addLabel: "Ajouter un TD/TP",
        addAction: "td",
        ariaLabel: "TD et TP de la matière",
        emptyText: "Aucun TD/TP pour le moment.",
        items,
      };
    }

    if (safeTab === "examens") {
      const customExams = Array.isArray(subject.examItems) ? subject.examItems : [];
      const libExams = (library.examStatements || []).filter((file) => !excludedExam.has(file.file));
      const items = [
        ...customExams.map((item) => ({
          id: item.id,
          title: item.title || item.id,
          href: `item.html?type=exam&slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(item.id)}`,
          isActive: Boolean(currentItemId) && String(currentItemId) === String(item.id),
          kind: "item",
        })),
        ...libExams.map((doc) => ({
          id: doc.id || slugify(doc.title || doc.file),
          title: doc.title || String(doc.file || "").split("/").pop() || "Examen",
          href: resolveLibraryOpenUrl ? resolveLibraryOpenUrl(doc.file, doc.title, { slug: subject.slug }) : doc.file,
          isActive: false,
          external: true,
          kind: "item",
        })),
      ];
      return {
        heading: "Examens",
        addLabel: "Ajouter un examen",
        addAction: "exam",
        ariaLabel: "Examens de la matière",
        emptyText: "Aucun examen pour le moment.",
        items,
      };
    }

    if (safeTab === "complements") {
      const customComps = Array.isArray(subject.complementItems) ? subject.complementItems : [];
      const libComps = (library.complements || [])
        .filter((file) => !excludedComp.has(file.file))
        .slice()
        .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
      const items = [
        ...customComps.map((item) => ({
          id: item.id,
          title: item.title || item.id,
          href: `item.html?type=complement&slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(item.id)}`,
          isActive: Boolean(currentItemId) && String(currentItemId) === String(item.id),
          kind: "item",
        })),
        ...libComps.map((doc) => {
          const compId = doc.id || slugify(doc.title || doc.file);
          return {
            id: compId,
            title: titleOverrides[`complement::${compId}`] || doc.title || String(doc.file || "").split("/").pop() || "Complément",
            href: `item.html?type=complement&slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(compId)}`,
            isActive: Boolean(currentItemId) && String(currentItemId) === String(compId),
            kind: "item",
          };
        }),
      ];
      return {
        heading: "Compléments",
        addLabel: "Ajouter un complément",
        addAction: "complement",
        ariaLabel: "Compléments de la matière",
        emptyText: "Aucun complément pour le moment.",
        items,
      };
    }

    return {
      heading: "Chapitres",
      addLabel: "Ajouter un cours",
      addAction: "cours",
      ariaLabel: "Cours de la matière",
      emptyText: "Aucun cours pour le moment.",
      items: courses.map((course) => ({
        id: course.id,
        title: course.title,
        href: `cours.html?slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(course.id)}`,
        isActive: Boolean(currentCourseId) && course.id === currentCourseId,
        kind: "course",
      })),
    };
  };

  const renderSubjectItemsHtml = (subject, library, tab) => {
    const model = buildSubjectSectionModel(subject, library, tab);
    const linksHtml = model.items.map((item) => {
      if (item.kind === "course") {
        return `<a class="course-link ${item.isActive ? "active" : ""}" data-course-id="${escapeHtml(item.id)}" data-course-slug="${escapeHtml(subject.slug)}" href="${escapeHtml(item.href)}" title="${escapeHtml(item.title)}" ${item.isActive ? 'aria-current="page"' : ""}>${escapeHtml(item.title)}</a>`;
      }
      const extraAttrs = item.external ? ' target="_blank" rel="noopener noreferrer" data-no-spa="true"' : "";
      return `<a class="course-link ${item.isActive ? "active" : ""}" data-item-id="${escapeHtml(item.id)}" data-item-slug="${escapeHtml(subject.slug)}" href="${escapeHtml(item.href)}" title="${escapeHtml(item.title)}"${extraAttrs}${item.isActive ? ' aria-current="page"' : ""}>${escapeHtml(item.title)}</a>`;
    }).join("") || `<p class="navigation-empty">${escapeHtml(model.emptyText)}</p>`;
    return `<div class="subject-course-heading"><span>${escapeHtml(model.heading)}</span><button type="button" class="add-course-link" data-add-course-slug="${escapeHtml(subject.slug)}" data-add-section-action="${escapeHtml(model.addAction)}" aria-label="${escapeHtml(model.addLabel)}" title="${escapeHtml(model.addLabel)}">＋</button></div><nav class="subject-courses" aria-label="${escapeHtml(model.ariaLabel)}">${linksHtml}</nav>`;
  };

  const updateSection = (tab) => {
    const prevTab = activeTab;
    const isValidSection = Boolean(tab && SUBJECT_SECTION_IDS.has(tab));
    if (isValidSection) {
      activeTab = tab;
    } else if (!SUBJECT_SECTION_IDS.has(activeTab)) {
      activeTab = "cours";
    }
    const displayTab = currentCourseId ? "cours" : activeTab;
    mount.querySelectorAll("[data-subject-section]").forEach((link) => {
      const active = link.dataset.subjectSection === displayTab;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (isValidSection && prevTab !== activeTab && renderedSubjectData && subjectPanel && !subjectPanel.hidden) {
      const library = EM_DB.getSubjectLibrary?.(renderedSubjectData.slug) || window.COURSE_LIBRARY?.[renderedSubjectData.slug] || {};
      const headingEl = subjectPanel.querySelector?.(".subject-course-heading");
      const navEl = subjectPanel.querySelector?.(".subject-courses");
      if (headingEl && navEl && typeof headingEl.outerHTML === "string") {
        const model = buildSubjectSectionModel(renderedSubjectData, library, displayTab);
        const titleSpan = headingEl.querySelector?.("span");
        if (titleSpan) titleSpan.textContent = model.heading;
        const addBtn = headingEl.querySelector?.("button.add-course-link");
        if (addBtn) {
          addBtn.dataset.addSectionAction = model.addAction;
          addBtn.setAttribute("aria-label", model.addLabel);
          addBtn.title = model.addLabel;
        }
        navEl.setAttribute("aria-label", model.ariaLabel);
        navEl.innerHTML = model.items.map((item) => {
          if (item.kind === "course") {
            return `<a class="course-link ${item.isActive ? "active" : ""}" data-course-id="${escapeHtml(item.id)}" data-course-slug="${escapeHtml(renderedSubjectData.slug)}" href="${escapeHtml(item.href)}" title="${escapeHtml(item.title)}" ${item.isActive ? 'aria-current="page"' : ""}>${escapeHtml(item.title)}</a>`;
          }
          const extraAttrs = item.external ? ' target="_blank" rel="noopener noreferrer" data-no-spa="true"' : "";
          return `<a class="course-link ${item.isActive ? "active" : ""}" data-item-id="${escapeHtml(item.id)}" data-item-slug="${escapeHtml(renderedSubjectData.slug)}" href="${escapeHtml(item.href)}" title="${escapeHtml(item.title)}"${extraAttrs}${item.isActive ? ' aria-current="page"' : ""}>${escapeHtml(item.title)}</a>`;
        }).join("") || `<p class="navigation-empty">${escapeHtml(model.emptyText)}</p>`;
        navEl.scrollTop = 0;
      } else {
        renderSubjectPanel(renderedSubjectData, { resetScroll: false });
      }
    }
  };
  const updateCourse = (courseId, { ensureActiveVisible = false } = {}) => {
    currentCourseId = courseId || null;
    let activeCourseLink = null;
    mount.querySelectorAll("[data-course-id]").forEach((link) => {
      const active = Boolean(currentCourseId) && link.dataset.courseId === currentCourseId;
      link.classList.toggle("active", active);
      if (active) {
        link.setAttribute("aria-current", "page");
        activeCourseLink = link;
      } else {
        link.removeAttribute("aria-current");
      }
    });
    if (ensureActiveVisible) activeCourseLink?.scrollIntoView?.({ block: "nearest" });
  };
  const handleSectionChange = (event) => updateSection(event.detail.tab);
  document.addEventListener("em:sectionchange", handleSectionChange);
  mount.cleanupNavigation = () => {
    document.removeEventListener("keydown", handleMenuKeys);
    document.removeEventListener("em:sectionchange", handleSectionChange);
    document.removeEventListener("em:workspacechange", handleWorkspaceChange);
    document.removeEventListener("em:semesterchange", handleWorkspaceChange);
    document.removeEventListener("visibilitychange", handleAutoReconnect);
    window.removeEventListener?.("focus", handleAutoReconnect);
    mobile.removeEventListener("change", closeMobileSidebar);
  };

  const box = document.getElementById("subjects-nav");
  const searchInput = document.getElementById("subject-search");
  const subjectPanel = document.getElementById("subject-sidebar");
  const normalizeSearch = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  const renderSubjects = (query = "") => {
    if (!box) return;
    const matches = cachedSubjects.filter((s) => normalizeSearch(`${s.name} ${s.shortName || ""}`).includes(normalizeSearch(query.trim())));
    box.innerHTML = matches.map((s) => `<a class="subject-link-main ${s.slug === currentSlug ? "active" : ""}" data-subject-slug="${escapeHtml(s.slug)}" href="matiere.html?slug=${encodeURIComponent(s.slug)}" title="${escapeHtml(s.name)}" ${s.slug === currentSlug ? 'aria-current="page"' : ""}><span class="badge-dot" style="background:${escapeHtml(s.color || "var(--primary)")}" aria-hidden="true"></span><span class="label">${escapeHtml(s.shortName || s.name)}</span>${s.slug === currentSlug ? '<span class="subject-selected-mark" aria-hidden="true">›</span>' : ""}</a>`).join("") || '<p class="navigation-empty" role="status">Aucune matière trouvée.</p>';
  };

  const renderSubjectPanel = (subject, { resetScroll = false } = {}) => {
    if (!subject || !subjectPanel) return;
    const sameRenderedSubject = !resetScroll && renderedSubjectSlug === subject.slug;
    const prevScrollTop = sameRenderedSubject ? subjectPanel.scrollTop : 0;
    const prevCoursesScrollTop = sameRenderedSubject ? (subjectPanel.querySelector?.(".subject-courses")?.scrollTop || 0) : 0;
    const library = EM_DB.getSubjectLibrary?.(subject.slug) || window.COURSE_LIBRARY?.[subject.slug] || {};
    const courses = (subject.courses || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const excludedTd = new Set(subject.excludedTdFiles || []);
    const excludedCorr = new Set(subject.excludedCorrectionFiles || []);
    const excludedExam = new Set(subject.excludedExamFiles || []);
    const excludedComp = new Set(subject.excludedComplementFiles || []);
    const titleOverrides = subject.itemTitleOverrides && typeof subject.itemTitleOverrides === "object"
      ? subject.itemTitleOverrides
      : {};
    const tdCount = (library.tdStatements || []).filter((file) => !excludedTd.has(file.file)).length
      + (Array.isArray(subject.tdItems) ? subject.tdItems.length : 0)
      + ((library.correctionStatements || []).some((file) => !excludedCorr.has(file.file) && file.number == null) ? 1 : 0);
    const examCount = (library.examStatements || []).filter((file) => !excludedExam.has(file.file)).length
      + (Array.isArray(subject.examItems) ? subject.examItems.length : 0);
    const compCount = (library.complements || []).filter((file) => !excludedComp.has(file.file)).length
      + (Array.isArray(subject.complementItems) ? subject.complementItems.length : 0);
    const sections = [
      { id: "cours", label: "Cours", icon: "▤", count: courses.length },
      { id: "tds", label: "TD / TP", icon: "✎", count: tdCount },
      { id: "examens", label: "Examens", icon: "◈", count: examCount },
      { id: "complements", label: "Compléments", icon: "⌁", count: compCount },
    ];
    const displayTab = currentCourseId ? "cours" : (SUBJECT_SECTION_IDS.has(activeTab) ? activeTab : "cours");
    renderedSubjectData = subject;
    subjectPanel.innerHTML = `<div class="subject-panel-heading"><span class="eyebrow">Ma matière</span><h2>${escapeHtml(subject.shortName || subject.name)}</h2>${subject.prof ? `<p>${escapeHtml(subject.prof)}</p>` : ""}</div>
      <nav class="subject-sections" id="subject-sections" aria-label="Sections de ${escapeHtml(subject.shortName || subject.name)}">${sections.map((section) => `<a class="section-link" data-subject-section="${section.id}" href="matiere.html?slug=${encodeURIComponent(subject.slug)}&tab=${section.id}"><span class="section-icon" aria-hidden="true">${section.icon}</span><span>${section.label}</span><span class="section-count">${section.count}</span></a>`).join("")}</nav>
      ${renderSubjectItemsHtml(subject, library, displayTab)}`;
    subjectPanel.hidden = false;
    mount.classList.add("has-subject-panel");
    const isSubjectCollapsed = localStorage.getItem("em_subject_panel_collapsed") === "1";
    mount.classList.toggle("subject-panel-collapsed", isSubjectCollapsed);
    subjectPanel.scrollTop = sameRenderedSubject ? prevScrollTop : 0;
    const coursesNav = subjectPanel.querySelector?.(".subject-courses");
    if (coursesNav) coursesNav.scrollTop = sameRenderedSubject ? prevCoursesScrollTop : 0;
    renderedSubjectSlug = subject.slug;
    updateMenuState();
    updateSection(activeTab);
  };

  const callbacks = {
    onSectionSelect: typeof options.onSectionSelect === "function" ? options.onSectionSelect : null,
    onSubjectSelect: typeof options.onSubjectSelect === "function" ? options.onSubjectSelect : null,
    onCourseSelect: typeof options.onCourseSelect === "function" ? options.onCourseSelect : null,
  };

  if (searchInput) {
    searchInput.addEventListener("input", (event) => renderSubjects(event.target.value));
  }
  if (box) {
    box.addEventListener("click", (event) => {
      if (typeof callbacks.onSubjectSelect !== "function") return;
      if (!isPlainPrimaryClick(event)) return;
      const link = event.target?.closest?.("a.subject-link-main[data-subject-slug]");
      if (!link) return;
      event.preventDefault();
      if (mobile.matches) closeMobileSidebar();
      callbacks.onSubjectSelect(link.dataset.subjectSlug);
    });
  }
  if (subjectPanel) {
    subjectPanel.addEventListener("click", (event) => {
      if (!isPlainPrimaryClick(event)) return;
      const addCourseBtn = event.target?.closest?.("button.add-course-link[data-add-course-slug]");
      if (addCourseBtn && addCourseBtn.dataset?.addCourseSlug) {
        event.preventDefault();
        if (mobile.matches) closeMobileSidebar();
        const targetSlug = addCourseBtn.dataset.addCourseSlug;
        const action = addCourseBtn.dataset.addSectionAction || "cours";
        if (action !== "cours") {
          const triggerId = action === "td" ? "tab-add-td-btn"
            : (action === "exam" ? "tab-add-exam-btn" : "tab-add-complement-btn");
          const pageBtn = document.getElementById(triggerId);
          if (pageBtn && typeof pageBtn.click === "function") {
            pageBtn.click();
          } else {
            const tabName = action === "td" ? "tds" : (action === "exam" ? "examens" : "complements");
            const targetUrl = `matiere.html?slug=${encodeURIComponent(targetSlug)}&tab=${tabName}`;
            if (window.EM_ROUTER) {
              window.EM_ROUTER.navigate(targetUrl, { historyMode: "push" });
            } else {
              location.href = targetUrl;
            }
          }
          return;
        }
        openQuickAddCourseModal(targetSlug, async (newCourse) => {
          await loadAndRender({ reloadSubjects: true });
          const targetUrl = `cours.html?slug=${encodeURIComponent(targetSlug)}&id=${encodeURIComponent(newCourse.id)}`;
          if (window.EM_ROUTER) {
            await window.EM_ROUTER.navigate(targetUrl, { historyMode: "push" });
          } else {
            location.href = targetUrl;
          }
        });
        return;
      }
      if (typeof callbacks.onSectionSelect === "function") {
        const sectionLink = event.target?.closest?.("a.section-link[data-subject-section]");
        if (sectionLink) {
          event.preventDefault();
          if (mobile.matches) closeMobileSidebar();
          callbacks.onSectionSelect(sectionLink.dataset.subjectSection);
          return;
        }
      }
      if (typeof callbacks.onCourseSelect === "function") {
        const courseLink = event.target?.closest?.("a.course-link[data-course-id]");
        if (courseLink) {
          event.preventDefault();
          if (mobile.matches) closeMobileSidebar();
          callbacks.onCourseSelect(courseLink.dataset.courseId, courseLink.dataset.courseSlug);
        }
      }
    });
  }

  const hideSubjectPanel = () => {
    if (subjectPanel) subjectPanel.hidden = true;
    mount.classList.remove("has-subject-panel", "subject-panel-collapsed");
    renderedSubjectSlug = null;
    updateMenuState();
  };

  const updateActiveNavLinks = (nextActiveId) => {
    const resolvedId = nextActiveId === "assistant" && new URLSearchParams(location.search).get("tab") === "reglages"
      ? "settings"
      : nextActiveId;
    mount.querySelectorAll(".topbar-link").forEach((link) => {
      const navId = link.dataset.navId || NAV_ITEMS.find((entry) => entry.href === link.getAttribute("href"))?.id;
      const isActive = Boolean(navId && navId === resolvedId);
      link.classList.toggle("active", isActive);
      if (isActive) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const homeLink = mount.querySelector('a.nav-link[href="index.html"]');
    if (homeLink) {
      const isHome = nextActiveId === "dashboard";
      homeLink.classList.toggle("active", isHome);
      if (isHome) homeLink.setAttribute("aria-current", "page");
      else homeLink.removeAttribute("aria-current");
    }
  };

  async function loadAndRender({ reloadSubjects = true, centerActive = false, ensureActiveVisible = false, resetPanelScroll = false } = {}) {
    if (!box) return;
    const seq = ++loadSeq;
    if (reloadSubjects || !cachedSubjects.length) {
      const subjects = await EM_DB.getAllSubjects();
      if (seq !== loadSeq) return;
      cachedSubjects = subjects;
    }
    currentSlug = currentSlug ? (EM_DB.resolveSubjectSlug?.(currentSlug) || currentSlug) : null;
    const prevBoxScroll = box.scrollTop;
    const query = searchInput ? searchInput.value : "";
    renderSubjects(query);
    const activeLink = box.querySelector(".active");
    if (centerActive) {
      if (activeLink) box.scrollTop = Math.max(0, activeLink.offsetTop - box.offsetTop - box.clientHeight / 2);
    } else {
      box.scrollTop = prevBoxScroll;
      if (ensureActiveVisible) activeLink?.scrollIntoView?.({ block: "nearest" });
    }
    const subject = currentSlug ? cachedSubjects.find((s) => s.slug === currentSlug) : null;
    if (subject) renderSubjectPanel(subject, { resetScroll: resetPanelScroll });
    else hideSubjectPanel();
    if (typeof refreshMissingFilesBanner === "function") {
      refreshMissingFilesBanner({ onMutated: () => loadAndRender({ reloadSubjects: true }) });
    }
    if (typeof refreshApiKeysSyncBanner === "function") {
      refreshApiKeysSyncBanner();
    }
  }

  loadAndRender({ reloadSubjects: true, centerActive: true }).catch((error) => {
    console.error("Chargement de la navigation impossible", error);
    if (box) box.innerHTML = '<p class="navigation-empty" role="status">Impossible de charger les matières. Rechargez la page.</p>';
  });

  const controller = {
    updateSection,
    updateCourse,
    setRoute(nextActiveId, nextOptions = {}) {
      callbacks.onSectionSelect = typeof nextOptions.onSectionSelect === "function" ? nextOptions.onSectionSelect : null;
      callbacks.onSubjectSelect = typeof nextOptions.onSubjectSelect === "function" ? nextOptions.onSubjectSelect : null;
      callbacks.onCourseSelect = typeof nextOptions.onCourseSelect === "function" ? nextOptions.onCourseSelect : null;

      const nextParams = new URLSearchParams(location.search);
      const nextIsItem = /\/item\.html$/i.test(location.pathname || "");
      const nextSlug = nextActiveId === "matiere" ? (nextOptions.slug || nextParams.get("slug")) : null;
      const nextCourseId = nextOptions.courseId !== undefined ? nextOptions.courseId : (nextIsItem ? null : nextParams.get("id"));
      const nextItemId = nextOptions.itemId !== undefined ? nextOptions.itemId : (nextIsItem ? nextParams.get("id") : null);
      const nextTab = nextOptions.tab || nextParams.get("tab") || "cours";
      const prevSlug = currentSlug;
      currentSlug = nextSlug;
      currentCourseId = nextCourseId || null;
      currentItemId = nextItemId || null;
      activeTab = nextTab;

      const nextCollapsed = nextActiveId === "matiere" || localStorage.getItem("em_sidebar_collapsed") === "1";
      mount.classList.toggle("navigation-collapsed", nextCollapsed);
      if (mobile.matches) mount.classList.remove("navigation-open");
      updateActiveNavLinks(nextActiveId);
      refreshWorkspaceChrome();

      if (!nextSlug) {
        hideSubjectPanel();
        const prevBoxScroll = box ? box.scrollTop : 0;
        renderSubjects(searchInput ? searchInput.value : "");
        if (box) box.scrollTop = prevBoxScroll;
        return Promise.resolve();
      }
      return loadAndRender({
        reloadSubjects: Boolean(nextOptions.reloadSubjects),
        centerActive: false,
        ensureActiveVisible: false,
        resetPanelScroll: nextSlug !== prevSlug,
      });
    },
    async reloadSubjects() {
      await loadAndRender({ reloadSubjects: true, centerActive: false, ensureActiveVisible: false, resetPanelScroll: false });
    },
    async syncSubject(slug, tab, { reloadSubjects = false, ensureActiveVisible = false, itemId = undefined, courseId = undefined } = {}) {
      const resolved = EM_DB.resolveSubjectSlug?.(slug) || slug;
      const changed = resolved !== currentSlug;
      currentSlug = resolved;
      if (tab) activeTab = tab;
      if (itemId !== undefined) currentItemId = itemId || null;
      if (courseId !== undefined) currentCourseId = courseId || null;
      await loadAndRender({
        reloadSubjects,
        centerActive: false,
        ensureActiveVisible,
        resetPanelScroll: changed,
      });
    },
    async syncCourse(slug, courseId, { reloadSubjects = false, ensureActiveVisible = false } = {}) {
      const resolvedSlug = EM_DB.resolveSubjectSlug?.(slug) || slug;
      const resolvedCourseId = EM_DB.resolveCourseId?.(resolvedSlug, courseId) || courseId;
      const subjectChanged = resolvedSlug !== currentSlug;
      currentSlug = resolvedSlug;
      currentCourseId = resolvedCourseId || null;
      if (!subjectChanged && !reloadSubjects && renderedSubjectSlug === currentSlug) {
        updateCourse(currentCourseId, { ensureActiveVisible });
        return;
      }
      await loadAndRender({
        reloadSubjects,
        centerActive: false,
        ensureActiveVisible,
        resetPanelScroll: subjectChanged,
      });
      if (ensureActiveVisible) updateCourse(currentCourseId, { ensureActiveVisible: true });
    },
  };
  mount._sidebarCtrl = controller;
  return controller;
}

function ensureSidebar(activeId, options = {}) {
  const mount = document.getElementById("sidebar-mount");
  if (mount && mount._sidebarCtrl && typeof mount._sidebarCtrl.setRoute === "function") {
    mount._sidebarCtrl.setRoute(activeId, options);
    return mount._sidebarCtrl;
  }
  return renderSidebar(activeId, options);
}

function bindServerStatusControl(pillEl, detailEl) {
  if (!pillEl) return () => {};
  const textEl = pillEl.querySelector(".server-status-text");
  let checking = false;
  const apply = (status) => {
    const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
    const state = status?.state || "checking";
    const pendingSync = Boolean(status?.pendingSync);
    pillEl.classList.toggle("is-online", state === "online");
    pillEl.classList.toggle("is-offline", state === "offline");
    pillEl.classList.toggle("is-checking", state === "checking");
    if (state === "offline") {
      if (textEl) textEl.textContent = pendingSync ? "Hors ligne · en attente" : "Hors ligne";
      const detail = status?.lastError ? ` (${status.lastError})` : "";
      const tip = isCloud
        ? `Cloud hors ligne${detail} — lecture/écriture locale IndexedDB active. Cliquer pour retester.`
        : `Serveur local (127.0.0.1) hors ligne${detail} — lecture/écriture locale IndexedDB active. Cliquer pour retester.`;
      pillEl.title = tip;
      pillEl.setAttribute("aria-label", tip);
      if (detailEl) detailEl.textContent = isCloud ? `Cloud hors ligne${detail} — mode local IndexedDB actif.` : `Serveur local hors ligne${detail} — mode local IndexedDB actif.`;
    } else if (state === "online") {
      if (textEl) textEl.textContent = isCloud ? "Cloud" : "Local";
      const tip = isCloud
        ? "Supabase Cloud connecté — cliquer pour vérifier"
        : "Serveur local connecté (127.0.0.1) — cliquer pour vérifier";
      pillEl.title = tip;
      pillEl.setAttribute("aria-label", tip);
      if (detailEl) detailEl.textContent = isCloud ? "Supabase Cloud connecté et synchronisé. Clique sur le badge pour vérifier." : "Serveur local connecté (127.0.0.1). Clique sur le badge pour vérifier.";
    } else {
      if (textEl) textEl.textContent = "Vérif…";
      pillEl.title = isCloud ? "Vérification de Supabase Cloud…" : "Vérification du serveur local (127.0.0.1)…";
      pillEl.setAttribute("aria-label", isCloud ? "Vérification de Supabase Cloud" : "Vérification du serveur local");
      if (detailEl) detailEl.textContent = isCloud ? "Vérification de Supabase Cloud…" : "Vérification du serveur local (127.0.0.1)…";
    }
  };
  const onEvent = (event) => apply(event.detail);
  const onClick = async () => {
    if (checking || !window.EM_DB?.checkServerConnection) return;
    const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
    const wasPending = Boolean(window.EM_DB.getServerStatus?.().pendingSync);
    checking = true;
    apply({ state: "checking" });
    try {
      const ok = await window.EM_DB.checkServerConnection({ syncIfPending: true });
      apply(window.EM_DB.getServerStatus?.() || { state: ok ? "online" : "offline" });
      if (ok) {
        toast(isCloud
          ? (wasPending ? "✅ Cloud reconnecté et données synchronisées" : "✅ Supabase Cloud connecté")
          : (wasPending ? "✅ Serveur local reconnecté et données synchronisées" : "✅ Serveur local connecté (127.0.0.1)"));
      } else {
        toast(isCloud
          ? "⚠️ Cloud inaccessible (mode IndexedDB actif). Vérifie ta connexion."
          : "⚠️ Serveur local injoignable (mode IndexedDB actif). Lance python outils/serveur.py.", 4500);
      }
    } finally {
      checking = false;
    }
  };
  pillEl.addEventListener("click", onClick);
  document.addEventListener("em:serverstatus", onEvent);
  if (window.EM_DB?.getServerStatus) apply(window.EM_DB.getServerStatus());
  return () => {
    pillEl.removeEventListener("click", onClick);
    document.removeEventListener("em:serverstatus", onEvent);
  };
}

function initTheme() {
  const saved = localStorage.getItem("em_theme");
  if (saved) document.documentElement.setAttribute("data-theme", saved);
}
function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
  const isDark = current === "dark" || (!current && prefersDark);
  const next = isDark ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("em_theme", next);
  document.dispatchEvent(new CustomEvent("em:themechange", { detail: { theme: next } }));
}
initTheme();

function toast(message, ms = 3000) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// Empreinte déterministe légère (FNV-1a 32 bits) pour détecter si un texte a déjà
// été traité par l'IA (mise en forme, évaluation orale, dictée) sans stocker le contenu.
function hashAiText(text) {
  const s = String(text ?? "").replace(/\r\n/g, "\n").trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0") + `:${s.length}`;
}

function formatAiDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch (_) {
    return "";
  }
}

function setAiActionButtonState(btn, { state = "idle", label = "", stateNote = "" } = {}) {
  if (!btn) return;
  const normalized = state === "done" || state === "modified" ? state : "idle";
  btn.dataset.aiState = normalized;
  btn.classList?.toggle?.("is-ai-done", normalized === "done");
  btn.classList?.toggle?.("is-ai-modified", normalized === "modified");
  if (label) btn.textContent = label;
  if (stateNote !== undefined) {
    btn.dataset.aiStateNote = String(stateNote || "");
  }
  const base = btn.dataset.baseTitle || "";
  if (base) {
    const parts = [base];
    if (btn.dataset.aiStateNote) parts.push(btn.dataset.aiStateNote);
    if (btn.dataset.aiModelLabel) parts.push(`Modèle actif : ${btn.dataset.aiModelLabel}`);
    btn.title = parts.join("\n");
  }
}

function confirmAiRerun(message) {
  const fn = typeof window !== "undefined" && typeof window.confirm === "function"
    ? window.confirm
    : (typeof confirm === "function" ? confirm : null);
  if (!fn) return true;
  return Boolean(fn(message));
}

// Demande au serveur de rescanner le dossier du semestre actif (POST /api/importer),
// puis applique toujours la bibliothèque fraîche.
async function importLibraryFiles(btn) {
  if (btn.disabled) return;
  const isCloud = Boolean(typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.());
  if (isCloud) {
    const originalLabel = btn.innerHTML;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.textContent = "Synchronisation…";
    try {
      const ok = await window.EM_DB?.checkServerConnection?.({ syncIfPending: true });
      if (ok) {
        toast("Données synchronisées depuis Supabase Cloud ✅");
        setTimeout(() => window.location.reload(), 350);
      } else {
        toast("⚠️ Impossible de joindre Supabase Cloud.");
      }
    } finally {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.innerHTML = originalLabel;
    }
    return;
  }
  const originalLabel = btn.innerHTML;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.textContent = "Synchronisation…";
  let completed = false;
  try {
    const sem = typeof window !== "undefined" && window.EM_WORKSPACE?.getActiveSemesterSync?.();
    const fetchOpts = sem
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ semesterId: sem.id, libraryDir: sem.libraryDir }),
        }
      : { method: "POST" };
    const res = await fetch("/api/importer", fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    window.EM_DB?.reportServerStatus?.("online");
    if (data.libraryDir && typeof window !== "undefined") {
      window.COURSE_LIBRARY_DIR = data.libraryDir;
    }
    if (data.library) {
      await EM_DB.syncLibrary(data.library);
    }
    const added = data.added || [];
    const names = added.slice(0, 3).map((f) => `${f.label} (${f.subject})`).join(", ");
    const more = added.length > 3 ? `, +${added.length - 3} autre(s)` : "";
    toast(added.length
      ? `${added.length} nouveau(x) fichier(s) importé(s) : ${names}${more}`
      : `Synchronisation terminée : ${data.files ?? 0} fichier(s) vérifié(s), matières mises à jour.`, 4000);
    completed = true;
    // Recharge aussi avec un ancien serveur sans payload library, qui régénère le JS.
    setTimeout(() => location.reload(), 900);
  } catch (err) {
    window.EM_DB?.reportServerStatus?.("offline", { error: err?.message || "Import impossible" });
    toast(`Import impossible : ${err.message} (le serveur outils/serveur.py est-il lancé ?)`, 6000);
  } finally {
    if (!completed) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      btn.innerHTML = originalLabel;
    }
  }
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function slugify(str) {
  return str
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/* ---------- Rendu Markdown + maths (LaTeX/KaTeX) des réponses de l'IA ----------
  Sous-ensemble volontairement limité (titres #/##, **gras**, *italique*, `code`, blocs ```code```, listes, citations) : les
   prompts envoyés à l'IA (voir js/app-cours.js, js/app-assistant.js, js/app-planning.js)
   demandent explicitement de rester dans ce sous-ensemble et d'utiliser $...$/$$...$$
   pour les formules. Les underscores ne sont PAS convertis en italique pour ne pas
   casser les indices LaTeX (ex: x_i).

   L'italique *...* ne doit jamais être confondu avec le produit/la convolution "*" :
   - les segments de maths ($...$, $$...$$, \(...\), \[...\]) et de code sont mis de côté avant
     toute conversion, donc "$f*g$" reste intact ;
   - hors maths, une étoile ouvrante doit être collée au mot suivant et ne pas suivre une
     lettre/un chiffre, et la fermante collée au mot précédent : "2 * 3 * 4" et "a*b*c" restent du texte. */
const MD_LITERAL_RE = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|`[^`\n]+`/g;
const MD_ITALIC_RE = /(?<![\p{L}\p{N}*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\p{L}\p{N}*])/gu;

// Macros LaTeX que l'éditeur de notes insère telles quelles ("->" donne \rightarrow, "alpha" donne \alpha…,
// voir autoFormatMap dans js/editor-enhanced.js). Écrites hors $...$, KaTeX ne les verrait pas et
// elles s'afficheraient en brut : au rendu on les met en maths, avec leurs indices/exposants
// éventuels (\alpha_1, \infty^{2}) et les \mathbb{R} / \mathrm{Var} des raccourcis RR, Var…
const MD_BARE_LATEX_RE = new RegExp(
  "\\\\(?:(?:mathbb|mathrm)\\{[A-Za-z]+\\}|(?:" + [
    "rightarrow", "leftarrow", "leftrightarrow", "Rightarrow", "Leftrightarrow", "Longrightarrow", "longrightarrow", "to", "mapsto",
    "neq", "geq", "leq", "infty",
    "alpha", "beta", "gamma", "delta", "Delta", "epsilon", "zeta", "eta", "theta", "Theta", "lambda", "Lambda", "mu",
    "pi", "Pi", "rho", "sigma", "Sigma", "tau", "phi", "Phi", "chi", "psi", "Psi", "omega", "Omega",
    "sum", "prod", "int", "iint", "iiint", "oint", "lim", "max", "min", "sin", "cos", "tan", "log", "ln", "exp",
    "pm", "mp", "times", "div", "cdot", "forall", "exists", "in", "notin", "subset", "subseteq", "cup", "cap", "emptyset",
  ].join("|") + ")(?![A-Za-z]))(?:[_^](?:\\{[^{}]*\\}|[A-Za-z0-9]))*", "g");

function isSafeLibraryPath(url) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE && typeof window.EM_WORKSPACE.isSafeLibraryPath === "function") {
    return window.EM_WORKSPACE.isSafeLibraryPath(url);
  }
  if (typeof url !== "string") return false;
  let decoded = url;
  try { decoded = decodeURI(url); } catch (_) { return false; }
  if (!decoded || decoded.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(decoded)) return false;
  if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("?") || decoded.includes("#")) return false;
  const parts = decoded.split("/");
  if (parts.length < 2 || parts.some((p) => !p)) return false;
  const top = parts[0];
  const reserved = new Set(["data", "js", "css", "img", "vendor", "outils", "tests", "docs", "local", ".git", ".venv", "__pycache__", "node_modules"]);
  return Boolean(top && !top.startsWith(".") && !/[\\/:*?"<>|\x00]/.test(top) && !reserved.has(top.toLowerCase()));
}

function encodeLibraryPath(filePath) {
  let decoded = String(filePath || "");
  try { decoded = decodeURI(decoded); } catch (_) {}
  return decoded.split("/").map((seg) => encodeURIComponent(seg)).join("/");
}

function isBrowserNativeKind(kind) {
  return kind === "pdf" || kind === "image" || kind === "text";
}

function libraryViewerHref(url, fallbackKind = "image", label = "") {
  let decoded = url;
  try { decoded = decodeURI(url); } catch (_) {}
  const ext = (decoded.split(".").pop() || "").toLowerCase();
  const kind = ext === "pdf" ? "pdf"
    : ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext) ? "image"
    : ["md", "txt"].includes(ext) ? "text"
    : fallbackKind;
  const cloudActive = typeof window !== "undefined" && Boolean(window.EM_CLOUD?.isEnabled?.());
  // Les PDF s'ouvrent dans lecteur.html par défaut pour garder la barre d'actions
  // (remplacement de la source, plein écran, chat contextuel) toujours accessible.
  if (!cloudActive && kind !== "pdf" && isBrowserNativeKind(kind)) {
    return encodeLibraryPath(decoded);
  }
  const name = label || decoded.split("/").pop() || "Document";
  return `lecteur.html?src=${encodeURIComponent(decoded)}&kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
}

function renderMarkdownImageHtml(safeAlt, safeUrl, rawUrl = safeUrl) {
  if (isSafeLibraryPath(rawUrl)) {
    let decoded = rawUrl;
    try { decoded = decodeURI(rawUrl); } catch (_) {}
    const r2Key = typeof resolveCloudR2Key === "function" ? resolveCloudR2Key(decoded) : null;
    if (r2Key) {
      const plainAlt = String(safeAlt || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
      const viewerHref = typeof buildReaderUrlForR2Key === "function"
        ? buildReaderUrlForR2Key(r2Key, { kind: "image", name: plainAlt || r2Key.split("/").pop() || "Image" })
        : libraryViewerHref(safeUrl, "image", safeAlt);
      return `<a class="md-image-link" href="${escapeHtml(viewerHref)}" data-no-spa="true" title="Ouvrir l’image dans le lecteur">` +
        `<img class="md-inline-img" data-r2-key="${escapeHtml(r2Key)}" alt="${safeAlt}" loading="lazy" /></a>`;
    }
    const viewerHref = libraryViewerHref(safeUrl, "image", safeAlt);
    return `<a class="md-image-link" href="${viewerHref}" data-no-spa="true" title="Ouvrir l’image dans le lecteur">` +
      `<img class="md-inline-img" src="${safeUrl}" alt="${safeAlt}" loading="lazy" /></a>`;
  }
  if (/^r2:\/\/(users\/[^()\s]+)$/i.test(rawUrl)) {
    const r2Key = rawUrl.slice(5);
    const plainAlt = String(safeAlt || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
    const viewerHref = typeof buildReaderUrlForR2Key === "function"
      ? buildReaderUrlForR2Key(r2Key, { kind: "image", name: plainAlt || r2Key.split("/").pop() || "Image" })
      : "#";
    return `<a class="md-image-link" href="${escapeHtml(viewerHref)}" data-no-spa="true" title="Ouvrir l’image dans le lecteur">` +
      `<img class="md-inline-img" data-r2-key="${escapeHtml(r2Key)}" alt="${safeAlt}" loading="lazy" /></a>`;
  }
  if (/^https?:\/\//i.test(rawUrl)) {
    return `<a class="md-image-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer">` +
      `<img class="md-inline-img" src="${safeUrl}" alt="${safeAlt}" loading="lazy" /></a>`;
  }
  return null;
}

function inlineMd(text) {
  // Segments protégés (maths, code) remplacés par un repère le temps des conversions.
  const kept = [];
  const keep = (html) => `${kept.push(html) - 1}`;
  return text
    .replace(MD_LITERAL_RE, (seg) => keep(seg.startsWith("`") ? `<code>${seg.slice(1, -1)}</code>` : seg))
    .replace(MD_BARE_LATEX_RE, (macro) => keep(`$${macro}$`))
    .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(MD_ITALIC_RE, "<em>$1</em>")
    .replace(/!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (match, alt, url) => {
      const rendered = renderMarkdownImageHtml(alt, url, url);
      return rendered ? keep(rendered) : match;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
      if (isSafeLibraryPath(url)) {
        const viewerHref = libraryViewerHref(url, "other", label);
        return keep(`<a href="${viewerHref}" data-no-spa="true">${label}</a>`);
      }
      if (/^r2:\/\/(users\/[^)\s]+)$/i.test(url)) {
        const r2Key = url.slice(5);
        const ext = (r2Key.split(".").pop() || "").toLowerCase();
        const kind = ext === "pdf" ? "pdf"
          : ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext) ? "image"
          : ["md", "txt"].includes(ext) ? "text"
          : "other";
        const viewerHref = typeof buildReaderUrlForR2Key === "function"
          ? buildReaderUrlForR2Key(r2Key, { kind, name: label || r2Key.split("/").pop() || "Document" })
          : "#";
        return keep(`<a href="${escapeHtml(viewerHref)}" target="_blank" rel="noopener noreferrer" data-no-spa="true">${label}</a>`);
      }
      if (!/^(?:https?:\/\/|mailto:)/i.test(url)) return match;
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    })
    .replace(/(\d+)/g, (_, i) => kept[Number(i)]);
}

function splitMarkdownTableRow(line) {
  let s = String(line ?? "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let current = "";
  let inCode = false;
  let mathDelim = null;
  for (let idx = 0; idx < s.length; idx++) {
    const ch = s[idx];
    const next = s[idx + 1];
    if (ch === "\\" && next === "|") {
      current += mathDelim ? "\\|" : "|";
      idx++;
      continue;
    }
    if (!mathDelim && ch === "`") {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (!inCode) {
      if (!mathDelim && ch === "$" && next === "$") {
        mathDelim = "$$";
        current += "$$";
        idx++;
        continue;
      }
      if (mathDelim === "$$" && ch === "$" && next === "$") {
        mathDelim = null;
        current += "$$";
        idx++;
        continue;
      }
      if (!mathDelim && ch === "$") {
        mathDelim = "$";
        current += ch;
        continue;
      }
      if (mathDelim === "$" && ch === "$") {
        mathDelim = null;
        current += ch;
        continue;
      }
      if (!mathDelim && ch === "\\" && next === "(") {
        mathDelim = "\\(";
        current += "\\(";
        idx++;
        continue;
      }
      if (mathDelim === "\\(" && ch === "\\" && next === ")") {
        mathDelim = null;
        current += "\\)";
        idx++;
        continue;
      }
    }
    if (!inCode && !mathDelim && ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function renderMarkdown(raw) {
  if (!raw) return "";
  const lines = String(raw).split(/\r?\n/);
  let html = "", inQuote = false;
  // Pile des listes ouvertes (une entrée par niveau d'indentation), pour supporter les
  // puces imbriquées ("- a" puis "    - b" doit produire <ul><li>a<ul><li>b</li></ul></li></ul>
  // et non deux <li> au même niveau). Chaque entrée garde une trace du <li> encore ouvert,
  // car il ne doit être refermé qu'une fois sûr qu'aucune sous-liste ne va s'y nicher.
  const listStack = [];
  const closeList = () => {
    while (listStack.length) {
      const top = listStack.pop();
      if (top.liOpen) html += "</li>";
      html += top.type === "ol" ? "</ol>" : "</ul>";
    }
  };
  const closeQuote = () => { if (inQuote) { html += "</blockquote>"; inQuote = false; } };
  const openListItem = (indent, type, content, startNum = 1) => {
    while (listStack.length) {
      const top = listStack[listStack.length - 1];
      if (indent < top.indent || (indent === top.indent && top.type !== type)) {
        listStack.pop();
        if (top.liOpen) html += "</li>";
        html += top.type === "ol" ? "</ol>" : "</ul>";
        continue;
      }
      break;
    }
    const top = listStack[listStack.length - 1];
    if (!top || indent > top.indent) {
      html += type === "ol" ? (startNum > 1 ? `<ol start="${startNum}">` : "<ol>") : "<ul>";
      listStack.push({ type, indent, liOpen: false });
    } else if (top.liOpen) {
      html += "</li>";
    }
    html += `<li>${content}`;
    listStack[listStack.length - 1].liOpen = true;
  };
  // Délimiteurs seuls sur leur ligne : "$$" ... "$$" ou "\[" ... "\]" (que l'IA écrit souvent malgré la consigne).
  const MATH_OPEN_RE = /^\s*(\$\$|\\\[)\s*$/;
  const MATH_CLOSE = { "$$": /^\s*\$\$\s*$/, "\\[": /^\s*\\\]\s*$/ };
  const isCodeFence = (l) => /^\s*```/.test(l);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Bloc de maths sur plusieurs lignes ("$$", formule, "$$"), tel que l'insère l'éditeur de notes :
    // il doit rester d'un seul tenant pour que KaTeX le voie (et sans conversion markdown à l'intérieur).
    const mathOpen = line.match(MATH_OPEN_RE);
    if (mathOpen) {
      const close = lines.findIndex((l, j) => j > i && MATH_CLOSE[mathOpen[1]].test(l));
      if (close > i) {
        closeList();
        closeQuote();
        html += `<div class="math-block">$$\n${escapeHtml(lines.slice(i + 1, close).join("\n"))}\n$$</div>`;
        i = close;
        continue;
      }
    }
    // Bloc de code sur plusieurs lignes ("```lang", code, "```") : rendu tel quel dans <pre><code>,
    // sans passer par inlineMd (le code ne doit pas être interprété comme du markdown).
    if (isCodeFence(line)) {
      const close = lines.findIndex((l, j) => j > i && /^\s*```\s*$/.test(l));
      if (close > i) {
        closeList();
        closeQuote();
        const lang = line.replace(/^\s*```/, "").trim();
        const rawCode = lines.slice(i + 1, close).join("\n");
        const isDiagram = window.EM_DIAGRAMS && typeof window.EM_DIAGRAMS.isDiagramLang === "function"
          ? window.EM_DIAGRAMS.isDiagramLang(lang)
          : lang.trim().toLowerCase() === "mermaid";
        if (isDiagram && window.EM_DIAGRAMS && typeof window.EM_DIAGRAMS.buildPlaceholderHtml === "function") {
          html += window.EM_DIAGRAMS.buildPlaceholderHtml(lang, rawCode);
        } else if (isDiagram) {
          html += `<figure class="em-diagram em-diagram-pending" data-diagram-lang="mermaid" data-diagram-code="${escapeHtml(rawCode).replace(/\r/g, "&#13;").replace(/\n/g, "&#10;")}"><pre class="em-diagram-source"><code class="language-mermaid">${escapeHtml(rawCode)}</code></pre></figure>`;
        } else {
          const langClass = lang ? ` class="language-${escapeHtml(lang)}"` : "";
          html += `<pre><code${langClass}>${escapeHtml(rawCode)}</code></pre>`;
        }
        i = close;
        continue;
      }
    }
    // Image seule sur sa ligne ("![alt](url)") : encapsulée dans un bloc pliable <details>
    // cohérent avec les diagrammes UML (évite d'imbriquer <details> dans <p>).
    const standaloneImg = line.match(/^\s*!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)\s*$/);
    if (standaloneImg) {
      const imgAlt = standaloneImg[1];
      const imgUrl = standaloneImg[2];
      const safeAlt = escapeHtml(imgAlt);
      const safeUrl = escapeHtml(imgUrl);
      const linkHtml = renderMarkdownImageHtml(safeAlt, safeUrl, imgUrl);
      if (linkHtml) {
        closeList();
        closeQuote();
        const label = imgAlt.trim() ? `Image · ${safeAlt}` : "Image";
        html += `<details class="md-collapsible md-collapsible-image" open>` +
          `<summary class="md-collapsible-head"><span class="md-collapsible-badge">${label}</span></summary>` +
          `<div class="md-collapsible-body">${linkHtml}</div></details>`;
        continue;
      }
    }
    // Tableau GFM ("| a | b |" suivi d'une ligne de séparation "|---|---|") : la ligne courante
    // n'est reconnue comme en-tête que si la suivante est bien une ligne de séparation, pour ne
    // jamais confondre une formule contenant un "|" (valeur absolue) avec un tableau.
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(lines[i + 1])) {
      closeList();
      closeQuote();
      const splitRow = splitMarkdownTableRow;
      const aligns = splitRow(lines[i + 1]).map((c) => {
        if (c.startsWith(":") && c.endsWith(":")) return "center";
        if (c.endsWith(":")) return "right";
        if (c.startsWith(":")) return "left";
        return "";
      });
      const alignAttr = (idx) => (aligns[idx] ? ` style="text-align:${aligns[idx]}"` : "");
      let j = i + 2;
      const rows = [];
      while (j < lines.length && lines[j].includes("|") && lines[j].trim()) { rows.push(splitRow(lines[j])); j++; }
      const headers = splitRow(line);
      const tableLabel = `Tableau · ${headers.length} col. × ${rows.length} ligne${rows.length > 1 ? "s" : ""}`;
      const tableHtml = "<table><thead><tr>" +
        headers.map((c, idx) => `<th${alignAttr(idx)}>${inlineMd(escapeHtml(c))}</th>`).join("") +
        "</tr></thead><tbody>" +
        rows.map((row) => `<tr>${row.map((c, idx) => `<td${alignAttr(idx)}>${inlineMd(escapeHtml(c))}</td>`).join("")}</tr>`).join("") +
        "</tbody></table>";
      html += `<details class="md-collapsible md-collapsible-table" open>` +
        `<summary class="md-collapsible-head"><span class="md-collapsible-badge">${tableLabel}</span></summary>` +
        `<div class="md-collapsible-body">${tableHtml}</div></details>`;
      i = j - 1;
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    const ol = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
    const ul = line.match(/^(\s*)[-*]\s+(.*)$/);
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (!line.trim()) { closeList(); closeQuote(); continue; }
    if (quote) {
      closeList();
      if (!inQuote) { html += "<blockquote>"; inQuote = true; }
      html += `<p>${inlineMd(escapeHtml(quote[1]))}</p>`;
      continue;
    }
    closeQuote();
    if (heading) {
      closeList();
      const level = Math.min(heading[1].length + 2, 6);
      html += `<h${level}>${inlineMd(escapeHtml(heading[2]))}</h${level}>`;
    } else if (ol) {
      openListItem(ol[1].length, "ol", inlineMd(escapeHtml(ol[3])), Number(ol[2]));
    } else if (ul) {
      openListItem(ul[1].length, "ul", inlineMd(escapeHtml(ul[2])));
    } else {
      closeList();
      html += `<p>${inlineMd(escapeHtml(line))}</p>`;
    }
  }
  closeList();
  closeQuote();
  return html;
}

// Corrige avant rendu les commandes d'espacement suivies directement de ^ ou _
// (ex. "20 \, ^\circ\text{C}" généré par certaines IA), qui provoquent l'erreur
// KaTeX "Got group of unknown type: 'internal'".
function sanitizeLatexForKatex(math) {
  return String(math || "").replace(
    /(\\\\|\\[,;:! ]|\\q?quad)(\s*)([_^])/g,
    (full, cmd, _ws, op) => (cmd === "\\\\" ? full : `${cmd}{}${op}`)
  );
}

// Convertit le HTML de `el` (déjà inséré via renderMarkdown) en maths rendues KaTeX.
// Ne fait rien si KaTeX n'est pas chargé sur la page (ex: page sans réponse IA).
function renderMath(el) {
  if (!el || typeof window.renderMathInElement !== "function") return;
  try {
    window.renderMathInElement(el, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\[", right: "\\]", display: true },
        { left: "$", right: "$", display: false },
        { left: "\\(", right: "\\)", display: false },
      ],
      preProcess: sanitizeLatexForKatex,
      throwOnError: false,
    });
  } catch (e) { /* formule mal formée : on laisse le texte brut */ }
}

// Raccourci: rend le markdown+maths d'un texte IA directement dans un conteneur.
function renderAiText(el, raw) {
  if (!el) return;
  el.innerHTML = renderMarkdown(raw);
  renderMath(el);
  if (window.EM_DIAGRAMS && typeof window.EM_DIAGRAMS.enhance === "function") {
    window.EM_DIAGRAMS.enhance(el);
  }
  if (window.EM_CLOUD_FILES && typeof window.EM_CLOUD_FILES.hydrateR2Images === "function") {
    window.EM_CLOUD_FILES.hydrateR2Images(el);
  }
}

/* ---------- Lecture du contenu officiel (PDF/image/texte) d'un cours, depuis le
   dossier local servi par le site, en bloc de contenu utilisable dans un appel IA.
   Partagé entre js/app-cours.js et js/app-assistant.js. ---------- */
function fileKindFromExt(name) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "image";
  if (["txt", "md"].includes(ext)) return "text";
  return "other";
}

/* ---------- Ouverture d'un fichier du dossier local ----------
   Priorité au lecteur natif du navigateur (URL directe du fichier) pour tous les formats
   pris en charge (images, PDF, texte) ; lecteur.html ne sert qu'en second lieu (repli
   pour les formats non natifs ou les pièces jointes stockées en base64 dans IndexedDB). */
function resolveCloudR2Key(filePath) {
  if (typeof window === "undefined" || !window.EM_CLOUD?.isEnabled?.()) return null;
  const session = window.EM_CLOUD.getSession?.();
  if (!session?.user?.id) return null;
  const clean = String(filePath || "").replace(/^\/+/, "").replace(/\\/g, "/");
  const sem = window.EM_WORKSPACE?.getActiveSemesterSync?.();
  const semId = sem?.id || "s7-2026-2027";
  const libDir = String(sem?.libraryDir || "S7-2026-2027").replace(/^\/+|\/+$/g, "");
  let rel = clean;
  if (libDir && rel.toLowerCase().startsWith(libDir.toLowerCase() + "/")) {
    rel = rel.slice(libDir.length + 1);
  }
  return `users/${session.user.id}/${semId}/${rel}`;
}

function buildReaderUrlForR2Key(r2Key, { kind = "other", name = "Document", slug = "", courseId = "" } = {}) {
  const params = new URLSearchParams();
  const raw = String(r2Key || "");
  const match = raw.match(/^users\/[^/]+\/([^/]+)\/(.+)$/);
  if (match && /^[a-zA-Z0-9._-]+$/.test(match[1]) && !match[2].includes("..")) {
    const keySem = match[1];
    const relPath = match[2];
    const activeSem = typeof window !== "undefined" ? window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id : "";
    params.set("src", relPath);
    if (keySem && keySem !== activeSem) params.set("sem", keySem);
  } else {
    params.set("r2", raw);
  }
  params.set("kind", kind);
  params.set("name", name);
  if (slug) params.set("slug", slug);
  if (slug && courseId) params.set("cid", courseId);
  return `lecteur.html?${params.toString()}`;
}

function showNewTabFallbackBanner(url, label = "Ouvrir dans un nouvel onglet") {
  if (typeof document === "undefined" || !document.body) return;
  const existing = document.getElementById("em-newtab-fallback-bar");
  if (existing && typeof existing.remove === "function") existing.remove();
  const bar = document.createElement("div");
  bar.id = "em-newtab-fallback-bar";
  bar.style.cssText =
    "position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:99999;" +
    "display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-radius:10px;" +
    "background:var(--surface,#1e293b);color:var(--text,#f8fafc);border:1px solid var(--border,#334155);" +
    "box-shadow:0 8px 28px rgba(0,0,0,0.28);font-size:13px;max-width:calc(100vw - 24px);";
  bar.innerHTML =
    `<span>Le navigateur a bloqué le nouvel onglet.</span>` +
    `<a class="btn primary sm" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" data-no-spa="true">↗ ${escapeHtml(label)}</a>` +
    `<button type="button" class="btn ghost sm" aria-label="Fermer">✕</button>`;
  const close = () => { if (typeof bar.remove === "function") bar.remove(); };
  bar.querySelector?.("a")?.addEventListener("click", () => setTimeout(close, 50));
  bar.querySelector?.("button")?.addEventListener("click", close);
  document.body.appendChild(bar);
}

function openInNewTabOrReader(targetUrl, fallbackReaderUrl) {
  const readerUrl = fallbackReaderUrl || targetUrl;
  let win = null;
  try {
    // Ne pas passer "noopener" en 3e argument : selon la spec HTML cela force
    // window.open() à retourner null même quand l'onglet s'est bien ouvert.
    win = window.open(targetUrl, "_blank");
  } catch (_) {
    win = null;
  }
  if (win) {
    try { win.opener = null; } catch (_) { /* ignore */ }
    return true;
  }
  // Ne JAMAIS remplacer l'onglet courant (window.location.href = ...) :
  // on propose un vrai lien <a target="_blank"> cliquable que le navigateur ne bloquera pas.
  showNewTabFallbackBanner(readerUrl);
  return false;
}

function resolveLibraryOpenUrl(filePath, title, ctx) {
  const kind = fileKindFromExt(filePath);
  const name = title || String(filePath || "").split("/").pop().replace(/\.[^.]+$/, "");
  const r2Key = resolveCloudR2Key(filePath);
  if (r2Key) {
    return buildReaderUrlForR2Key(r2Key, {
      kind,
      name,
      slug: ctx && ctx.slug ? ctx.slug : "",
      courseId: ctx && ctx.courseId ? ctx.courseId : "",
    });
  }
  if (kind !== "pdf" && isBrowserNativeKind(kind)) {
    return encodeLibraryPath(filePath);
  }
  const params = new URLSearchParams({ src: filePath, kind, name });
  if (ctx && ctx.slug) params.set("slug", ctx.slug);
  if (ctx && ctx.slug && ctx.courseId) params.set("cid", ctx.courseId);
  return `lecteur.html?${params.toString()}`;
}

function openLibraryFile(filePath, title, ctx) {
  const kind = fileKindFromExt(filePath);
  const name = title || filePath.split("/").pop().replace(/\.[^.]+$/, "");
  const r2Key = resolveCloudR2Key(filePath);
  if (r2Key) {
    const readerUrl = buildReaderUrlForR2Key(r2Key, {
      kind,
      name,
      slug: ctx && ctx.slug ? ctx.slug : "",
      courseId: ctx && ctx.courseId ? ctx.courseId : "",
    });
    openInNewTabOrReader(readerUrl, readerUrl);
    return;
  }
  const params = new URLSearchParams({ src: filePath, kind, name });
  // Matière (et cours si précisé) : le lecteur en tire son favicon.
  if (ctx && ctx.slug) params.set("slug", ctx.slug);
  if (ctx && ctx.slug && ctx.courseId) params.set("cid", ctx.courseId);
  const readerUrl = `lecteur.html?${params.toString()}`;
  if (kind !== "pdf" && isBrowserNativeKind(kind)) {
    openInNewTabOrReader(encodeLibraryPath(filePath), readerUrl);
    return;
  }
  openInNewTabOrReader(readerUrl, readerUrl);
}

/* ---------- Favicon par matière / par cours ----------
   Pastille SVG à la couleur de la matière : initiales de la matière, ou badge du cours
   (ex. "C3" pour "Cours 3") quand un cours est précisé. */
function subjectInitials(subject) {
  const label = (subject.shortName || subject.name || "?").trim();
  // Sigle déjà court (EDP, RO, ADPL) : gardé tel quel.
  if (/^[A-ZÀ-Ý]{1,4}$/.test(label)) return label;
  const words = label.split(/[\s\-_/.&]+/).filter((w) => /^[A-Za-zÀ-ÿ]/.test(w));
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "?").slice(0, 2);
  return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
}

function courseBadge(course) {
  // Numéro de chapitre (sans zéros de tête) ; une année comme "2023" n'en est pas un.
  const raw = ((course.title || "").match(/\d+/) || [])[0];
  const num = raw && Number(raw) < 100 ? String(Number(raw)) : "";
  const prefix = course.type === "td" ? "TD" : course.type === "test" ? "T" : "C";
  if (num) return prefix + num;
  // Pas de numéro : initiales du titre, sans le mot générique "Cours".
  const words = (course.title || "").split(/[\s\-_/.:]+/).filter((w) => /^[A-Za-zÀ-ÿ]/.test(w) && !/^cours$/i.test(w));
  const letters = words.slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  return letters || prefix;
}

function setFavicon(color, text) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="16" fill="${color}"/>` +
    `<text x="32" y="43" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" ` +
    `font-size="${text.length > 2 ? 26 : 32}" fill="#fff">${escapeHtml(text)}</text></svg>`;
  let link = document.querySelector('link[rel="icon"]');
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
  link.type = "image/svg+xml";
  link.href = "data:image/svg+xml," + encodeURIComponent(svg);
}

function resetFavicon() {
  let link = document.querySelector('link[rel="icon"]');
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
  link.type = "image/svg+xml";
  link.href = "img/logo.svg";
}

async function fetchLibraryFileBlock(filePath, kind, label) {
  try {
    const r2Key = resolveCloudR2Key(filePath);
    const fetchUrl = r2Key
      ? await window.EM_CLOUD.getSignedR2Url(r2Key, "get")
      : encodeURI(filePath);
    const res = await fetch(fetchUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const resolvedKind = kind || fileKindFromExt(filePath);
    const name = filePath.split("/").pop();
    if (resolvedKind === "pdf" || resolvedKind === "image") {
      if (/^text\/html/i.test(blob.type || "")) return null;
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (!base64) return null;
      const mime = resolvedKind === "pdf" ? "application/pdf" : (blob.type || "image/png");
      return { type: resolvedKind === "pdf" ? "document" : "image", source: { type: "base64", media_type: mime, data: base64 } };
    }
    if (resolvedKind === "text") {
      const text = await blob.text();
      return { type: "text", text: `[${label || "Contenu officiel"} "${name}"]\n\n${text}` };
    }
  } catch (_) { /* fichier local introuvable ou illisible : on ignore silencieusement */ }
  return null;
}

// Consigne de formatage unique pour les réponses IA : toutes les capacités du lecteur
// (Markdown, tableaux GFM, images locales, LaTeX et diagrammes/graphiques Mermaid) au même niveau.
const LATEX_INSTRUCTION =
  "Toute formule ou notation mathématique DOIT être écrite en LaTeX entre $...$ (en ligne) ou $$...$$ (bloc isolé), jamais en texte brut. " +
  "N'utilise JAMAIS les délimiteurs \\( \\) ni \\[ \\] : uniquement $ et $$. Pour un bloc, mets $$ seul sur une ligne, la formule sur la ou les lignes suivantes, puis $$ seul sur une ligne. " +
  "N'utilise que des commandes LaTeX standards et reconnues par KaTeX : un mot, un nom de fonction ou un identifiant en toutes lettres à l'intérieur " +
  "d'une formule (ex. noms de fonctions Scilab comme zeros, toeplitz, linspace) DOIT être écrit avec \\text{...} (ex. \\text{zeros}) — n'invente jamais " +
  "de commande LaTeX comme \\zeros ou \\toeplitz. " +
  "Laisse les montants monétaires, unités simples et pourcentages courants en texte brut hors $...$ (ex. 981 €/t, 981 $/t, 90 %) — " +
  "pour les degrés en LaTeX écris $20^\\circ\\text{C}$ (jamais $20 \\, ^\\circ\\text{C}$), " +
  "ne mets jamais de commande mathématique (comme \\in, \\alpha, \\to) à l'intérieur de \\text{...} et ne confonds jamais € avec \\in.";

const READER_FORMAT_INSTRUCTION =
  "Formatage (capacités natives du lecteur) : " +
  "Markdown (\"## \" pour les titres de section, \"- \" pour les listes, \"**mot**\" pour les termes clés, tableaux GFM \"| col | col |\" pour les tableaux importants avec leurs valeurs/unités, images locales ![légende](chemin) déjà présentes conservées telles quelles). " +
  LATEX_INSTRUCTION + " " +
  "Blocs ```mermaid pris en charge si besoin (flowchart, classDiagram, sequenceDiagram, stateDiagram-v2, usecase, erDiagram, gantt, mindmap, xychart-beta, pie, quadrantChart) : " +
  "n'ajoute un diagramme ou un graphique que lorsqu'il est vraiment indispensable à la compréhension ou explicitement demandé, jamais systématiquement. " +
  "Si tu en écris un, mets entre guillemets tout libellé contenant parenthèses, crochets ou deux-points en un seul libellé par nœud (ex. A[\"Titre — Détail\"], jamais A[\"a\" | \"b\"]), sans balise HTML, sans directive %%{init:...}%% ni callback. " +
  "Pour xychart-beta, n'écris JAMAIS de nom de couleur (bleu, vert, rouge, orange, etc.) dans les légendes de séries ni dans le texte qui les décrit, car Mermaid attribue les couleurs automatiquement selon l'ordre des séries. " +
  "Pour une figure importante trop complexe dans une source, indique plutôt un repère structuré (titre/légende, page si connue, axes/unités et valeurs clés).";

// Alias conservé pour compatibilité ; préférer READER_FORMAT_INSTRUCTION (consigne unique).
const DIAGRAM_INSTRUCTION = READER_FORMAT_INSTRUCTION;

const DIAGRAM_FORMAT_INSTRUCTION =
  "Uniquement si la source décrit explicitement un diagramme UML, un enchaînement d'étapes, un automate ou un graphique simple (valeurs explicites), " +
  "tu peux l'illustrer par un bloc ```mermaid concis placé juste après le texte correspondant (en gardant le repère [M:SS] si présent), " +
  "basé uniquement sur les éléments de la source (sans rien inventer), suivi de : > ⚠️ Schéma généré par l’IA — à vérifier. " +
  "Reproduis les tableaux importants en tableau Markdown GFM (| col | col |). " +
  "Mets entre guillemets les libellés contenant parenthèses, crochets ou deux-points, en un seul libellé par nœud (ex. A[\"Titre — Détail\"], jamais A[\"a\" | \"b\"]), sans balise HTML ni directive %%{init:...}%%.";

// Bascule d'onglets générique (utilisée par la page Cours et la page Matière) : câble tout
// bouton `.section-tabs button[data-tab="x"]` pour activer le panneau `#panel-x` et lui seul.
function activateTab(tabName, { updateUrl = true } = {}) {
  const buttons = [...document.querySelectorAll(".section-tabs button[data-tab]")];
  const btn = buttons.find((button) => button.dataset.tab === tabName);
  if (!btn) return false;
  const panel = document.getElementById("panel-" + btn.dataset.tab);
  if (!panel) return false;
  buttons.forEach((button) => {
    button.classList.toggle("active", button === btn);
    button.setAttribute("aria-selected", String(button === btn));
  });
  document.querySelectorAll(".tab-panel").forEach((item) => item.classList.toggle("active", item === panel));
  if (updateUrl) {
    const url = new URL(location.href);
    url.searchParams.set("tab", btn.dataset.tab);
    history.replaceState(history.state, "", url);
  }
  document.dispatchEvent(new CustomEvent("em:sectionchange", { detail: { tab: btn.dataset.tab } }));
  return true;
}

function initTabs() {
  const buttons = [...document.querySelectorAll(".section-tabs button[data-tab]")];
  buttons.forEach((btn) => {
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", "panel-" + btn.dataset.tab);
    btn.addEventListener("click", () => activateTab(btn.dataset.tab, { updateUrl: true }));
  });
  document.querySelectorAll(".section-tabs").forEach((tabs) => tabs.setAttribute("role", "tablist"));
  const requested = new URLSearchParams(location.search).get("tab");
  const initial = buttons.find((btn) => btn.dataset.tab === requested) || buttons.find((btn) => btn.classList.contains("active")) || buttons[0];
  if (initial) activateTab(initial.dataset.tab, { updateUrl: false });
}

let _missingBannerOnMutated = null;

function openMissingFilesModal(items) {
  const existing = document.getElementById("em-missing-files-modal");
  if (existing) existing.remove();
  if (!items.length) return;

  const modal = document.createElement("div");
  modal.id = "em-missing-files-modal";
  modal.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:16px;";

  const box = document.createElement("div");
  box.style.cssText = "background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:12px;max-width:640px;width:100%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.45);";

  const rowsHtml = items.map((item, idx) => {
    const fileName = String(item.missingFile || "").split("/").pop();
    return `
      <div data-missing-row="${idx}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap;">
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:600;">${escapeHtml(item.title)} <span style="font-weight:400;color:var(--muted);">· ${escapeHtml(item.subjectName)}</span></div>
          <div style="font-size:12px;color:var(--muted);word-break:break-all;">${escapeHtml(fileName)}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="btn ghost sm" data-missing-keep="${idx}">Garder</button>
          <button type="button" class="btn sm" style="background:var(--danger);color:#fff;border:none;" data-missing-del="${idx}">Supprimer</button>
        </div>
      </div>`;
  }).join("");

  box.innerHTML = `
    <div style="padding:16px 20px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
      <h3 style="margin:0;font-size:15px;">⚠️ ${items.length} fichier${items.length > 1 ? "s" : ""} de cours supprimé${items.length > 1 ? "s" : ""} du disque</h3>
      <button type="button" class="btn ghost sm" id="em-missing-close-top" aria-label="Fermer">✕</button>
    </div>
    <div style="padding:12px 20px;overflow-y:auto;flex:1;">
      <p style="margin:0 0 8px;font-size:12px;color:var(--muted);">Les liens cassés ont déjà été détachés. Choisis pour chaque cours si tu veux le garder (sans fichier) ou le supprimer définitivement.</p>
      ${rowsHtml}
    </div>
    <div style="padding:12px 20px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn ghost sm" id="em-missing-keep-all">Tout garder</button>
      <button type="button" class="btn sm" style="background:var(--danger);color:#fff;border:none;" id="em-missing-del-all">Tout supprimer</button>
      <button type="button" class="btn primary sm" id="em-missing-close">Fermer</button>
    </div>`;

  modal.appendChild(box);
  document.body.appendChild(modal);

  const afterAction = async (deletedAny = false, deletedItems = []) => {
    const remaining = await EM_DB.listMissingLibraryCourses();
    if (_missingBannerOnMutated) await _missingBannerOnMutated();
    document.dispatchEvent(new CustomEvent("em:missingfileschange"));
    if (deletedAny && typeof location !== "undefined" && /cours\.html$/i.test(location.pathname)) {
      const qs = new URLSearchParams(location.search);
      const curSlug = qs.get("slug");
      const curId = qs.get("id");
      if (deletedItems.some((it) => it.slug === curSlug && it.courseId === curId)) {
        location.href = `matiere.html?slug=${encodeURIComponent(curSlug)}`;
        return;
      }
    }
    if (remaining.length) openMissingFilesModal(remaining);
    else modal.remove();
  };

  const closeModal = () => modal.remove();
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
  box.querySelector("#em-missing-close")?.addEventListener("click", closeModal);
  box.querySelector("#em-missing-close-top")?.addEventListener("click", closeModal);

  box.querySelectorAll("[data-missing-keep]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = items[Number(btn.dataset.missingKeep)];
      if (!item) return;
      await EM_DB.dismissMissingLibraryFile(item.slug, item.courseId);
      toast(`Cours "${item.title}" conservé sans fichier ✅`);
      await afterAction(false);
    });
  });

  box.querySelectorAll("[data-missing-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = items[Number(btn.dataset.missingDel)];
      if (!item) return;
      await EM_DB.deleteCourseData(item.slug, item.courseId);
      toast(`Cours "${item.title}" supprimé`);
      await afterAction(true, [item]);
    });
  });

  box.querySelector("#em-missing-keep-all")?.addEventListener("click", async () => {
    for (const item of items) {
      await EM_DB.dismissMissingLibraryFile(item.slug, item.courseId);
    }
    toast("Tous les cours ont été conservés sans fichier ✅");
    await afterAction(false);
  });

  box.querySelector("#em-missing-del-all")?.addEventListener("click", async () => {
    if (!confirm(`Supprimer définitivement ces ${items.length} cours ? Cette action est irréversible.`)) return;
    for (const item of items) {
      await EM_DB.deleteCourseData(item.slug, item.courseId);
    }
    toast(`${items.length} cours supprimé(s)`);
    await afterAction(true, items);
  });
}

async function refreshMissingFilesBanner({ onMutated } = {}) {
  if (typeof document === "undefined" || typeof document.createElement !== "function") return;
  if (!window.EM_DB || typeof EM_DB.listMissingLibraryCourses !== "function") return;
  if (onMutated) _missingBannerOnMutated = onMutated;

  let items = [];
  try {
    items = await EM_DB.listMissingLibraryCourses();
  } catch (_) {
    return;
  }
  const existing = document.getElementById("em-missing-files-banner");
  if (!items.length) {
    if (existing) existing.remove();
    return;
  }

  const label = items.length === 1
    ? `1 fichier de cours a été supprimé du disque (${String(items[0].missingFile || "").split("/").pop()})`
    : `${items.length} fichiers de cours ont été supprimés du disque`;

  const banner = existing || document.createElement("div");
  banner.id = "em-missing-files-banner";
  banner.setAttribute("role", "alert");
  banner.style.cssText = "margin:10px 16px 0;padding:10px 14px;border-radius:10px;border:1px solid rgba(217,119,6,0.55);background:rgba(217,119,6,0.12);color:var(--text);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13px;";
  banner.innerHTML = `
    <span>⚠️ ${escapeHtml(label)}</span>
    <button type="button" class="btn sm primary" id="em-missing-files-manage-btn">Gérer (${items.length})</button>
  `;

  if (!existing) {
    const target = document.querySelector("main") || document.body;
    target.insertBefore(banner, target.firstChild);
  }
  banner.querySelector("#em-missing-files-manage-btn")?.addEventListener("click", () => openMissingFilesModal(items));
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("em:missingfileschange", () => {
    refreshMissingFilesBanner();
  });
}

const API_KEY_PROVIDERS = [
  { id: "claude", label: "Claude (Anthropic)", setting: "claude_api_key", inputId: "s-apikey" },
  { id: "gemini", label: "Gemini (Google)", setting: "gemini_api_key", inputId: "s-gemini-apikey" },
  { id: "mistral", label: "Mistral", setting: "mistral_api_key", inputId: "s-mistral-apikey" },
  { id: "nvidia", label: "NVIDIA NIM", setting: "nvidia_api_key", inputId: "s-nvidia-apikey" },
  { id: "groq", label: "Groq", setting: "groq_api_key", inputId: "s-groq-apikey" },
];

function maskApiKey(value) {
  const s = String(value || "").trim();
  if (!s) return "(vide)";
  if (s.length <= 8) return "••••";
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function computeApiKeyDiffs(configKeys = {}, dbKeys = {}) {
  const diffs = [];
  for (const p of API_KEY_PROVIDERS) {
    const configValue = String(configKeys?.[p.id] || "").trim();
    const dbValue = String(dbKeys?.[p.id] || "").trim();
    if (configValue === dbValue) continue;
    let status = "different";
    if (configValue && !dbValue) status = "only_config";
    else if (!configValue && dbValue) status = "only_browser";
    diffs.push({
      provider: p.id,
      label: p.label,
      setting: p.setting,
      inputId: p.inputId,
      configValue,
      dbValue,
      status,
    });
  }
  return diffs;
}

function _applyDefaultKeysInMemory(keys) {
  if (typeof window === "undefined" || !keys || typeof keys !== "object") return;
  window.EM_DEFAULT_KEYS = { ...(window.EM_DEFAULT_KEYS || {}) };
  for (const p of API_KEY_PROVIDERS) {
    if (Object.prototype.hasOwnProperty.call(keys, p.id)) {
      window.EM_DEFAULT_KEYS[p.id] = String(keys[p.id] || "").trim();
    }
  }
}

async function fetchConfigLocalKeys() {
  if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
    return { ok: true, offline: false, exists: false, cloud: true, keys: {} };
  }
  const fallback = {};
  for (const p of API_KEY_PROVIDERS) {
    fallback[p.id] = String((typeof window !== "undefined" && window.EM_DEFAULT_KEYS?.[p.id]) || "").trim();
  }
  if (typeof fetch !== "function") {
    return { ok: false, offline: true, exists: false, keys: fallback };
  }
  try {
    const res = await fetch("/api/config/keys", { cache: "no-store" });
    if (!res.ok) return { ok: false, offline: false, exists: false, keys: fallback };
    const data = await res.json();
    const keys = {};
    for (const p of API_KEY_PROVIDERS) {
      keys[p.id] = String(data?.keys?.[p.id] || "").trim();
    }
    _applyDefaultKeysInMemory(keys);
    return { ok: true, offline: false, exists: Boolean(data?.exists), keys };
  } catch (_) {
    return { ok: false, offline: true, exists: false, keys: fallback };
  }
}

async function saveConfigLocalKeys(partialKeys = {}) {
  if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
    return { ok: true, offline: false, cloud: true, keys: partialKeys, updated: [] };
  }
  const payload = {};
  for (const p of API_KEY_PROVIDERS) {
    if (Object.prototype.hasOwnProperty.call(partialKeys, p.id)) {
      payload[p.id] = String(partialKeys[p.id] || "").trim();
    }
  }
  if (typeof fetch !== "function") {
    return { ok: false, offline: true, error: "fetch indisponible" };
  }
  try {
    const res = await fetch("/api/config/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      return { ok: false, offline: false, error: data?.error || `HTTP ${res.status}` };
    }
    _applyDefaultKeysInMemory(data.keys || payload);
    return { ok: true, offline: false, keys: data.keys || payload, updated: data.updated || [] };
  } catch (err) {
    return { ok: false, offline: true, error: err?.message || String(err) };
  }
}

async function _readBrowserApiKeys() {
  const dbKeys = {};
  for (const p of API_KEY_PROVIDERS) {
    dbKeys[p.id] = String((await EM_DB.getSetting(p.setting, "")) || "").trim();
  }
  return dbKeys;
}

async function getApiKeySyncStatus() {
  const fileRes = await fetchConfigLocalKeys();
  const dbKeys = await _readBrowserApiKeys();
  const diffs = computeApiKeyDiffs(fileRes.keys, dbKeys);
  return { fileRes, dbKeys, diffs };
}

function openApiKeysSyncModal(diffs) {
  const existing = document.getElementById("em-apikeys-sync-modal");
  if (existing) existing.remove();
  if (!diffs || !diffs.length) return;

  const modal = document.createElement("div");
  modal.id = "em-apikeys-sync-modal";
  modal.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:16px;";

  const box = document.createElement("div");
  box.style.cssText = "background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:12px;max-width:680px;width:100%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.45);";

  const statusLabel = (d) => {
    if (d.status === "only_config") return "Présente uniquement dans js/config.local.js";
    if (d.status === "only_browser") return "Présente uniquement dans le navigateur";
    return "Valeurs différentes entre le navigateur et js/config.local.js";
  };

  const rowsHtml = diffs.map((d, idx) => `
    <div data-key-sync-row="${idx}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap;">
      <div style="min-width:200px;flex:1;">
        <div style="font-size:13px;font-weight:600;">${escapeHtml(d.label)}</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${escapeHtml(statusLabel(d))}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;font-family:monospace;">
          Navigateur : <strong>${escapeHtml(maskApiKey(d.dbValue))}</strong> · Fichier : <strong>${escapeHtml(maskApiKey(d.configValue))}</strong>
        </div>
      </div>
      <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
        <button type="button" class="btn sm ${d.status === "only_config" ? "primary" : "ghost"}" data-key-use-file="${idx}">${d.status === "only_config" ? "Importer du fichier" : "Utiliser le fichier"}</button>
        <button type="button" class="btn sm ${d.status === "only_browser" ? "primary" : "ghost"}" data-key-use-browser="${idx}">${d.status === "only_browser" ? "Écrire dans le fichier" : "Utiliser le navigateur"}</button>
      </div>
    </div>`).join("");

  box.innerHTML = `
    <div style="padding:16px 20px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
      <h3 style="margin:0;font-size:15px;">⚠️ ${diffs.length} clé${diffs.length > 1 ? "s" : ""} API non synchronisée${diffs.length > 1 ? "s" : ""}</h3>
      <button type="button" class="btn ghost sm" id="em-apikeys-close-top" aria-label="Fermer">✕</button>
    </div>
    <div style="padding:12px 20px;overflow-y:auto;flex:1;">
      <p style="margin:0 0 8px;font-size:12px;color:var(--muted);">
        La base du navigateur (IndexedDB) et le fichier <code>js/config.local.js</code> n’ont pas les mêmes clés. Choisis la bonne valeur pour les aligner.
      </p>
      ${rowsHtml}
    </div>
    <div style="padding:12px 20px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn ghost sm" id="em-apikeys-use-all-file">Tout prendre du fichier</button>
      <button type="button" class="btn ghost sm" id="em-apikeys-use-all-browser">Tout prendre du navigateur</button>
      <button type="button" class="btn primary sm" id="em-apikeys-close">Fermer</button>
    </div>`;

  modal.appendChild(box);
  document.body.appendChild(modal);

  const afterAction = async () => {
    document.dispatchEvent(new CustomEvent("em:apikeyschange"));
    const status = await getApiKeySyncStatus();
    if (status.diffs.length) openApiKeysSyncModal(status.diffs);
    else modal.remove();
  };

  const closeModal = () => modal.remove();
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
  box.querySelector("#em-apikeys-close")?.addEventListener("click", closeModal);
  box.querySelector("#em-apikeys-close-top")?.addEventListener("click", closeModal);

  box.querySelectorAll("[data-key-use-file]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const d = diffs[Number(btn.dataset.keyUseFile)];
      if (!d) return;
      await EM_DB.setSetting(d.setting, d.configValue);
      toast(`Clé ${d.label} synchronisée depuis js/config.local.js ✅`);
      await afterAction();
    });
  });

  box.querySelectorAll("[data-key-use-browser]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const d = diffs[Number(btn.dataset.keyUseBrowser)];
      if (!d) return;
      const res = await saveConfigLocalKeys({ [d.provider]: d.dbValue });
      if (!res.ok) {
        toast(`Impossible de mettre à jour js/config.local.js : ${res.error || "serveur local arrêté"}`, 5000);
        return;
      }
      toast(`Clé ${d.label} enregistrée dans js/config.local.js ✅`);
      await afterAction();
    });
  });

  box.querySelector("#em-apikeys-use-all-file")?.addEventListener("click", async () => {
    const entries = {};
    for (const d of diffs) entries[d.setting] = d.configValue;
    await EM_DB.setSettings(entries);
    toast("Toutes les clés ont été alignées sur js/config.local.js ✅");
    await afterAction();
  });

  box.querySelector("#em-apikeys-use-all-browser")?.addEventListener("click", async () => {
    const updates = {};
    for (const d of diffs) updates[d.provider] = d.dbValue;
    const res = await saveConfigLocalKeys(updates);
    if (!res.ok) {
      toast(`Impossible de mettre à jour js/config.local.js : ${res.error || "serveur local arrêté"}`, 5000);
      return;
    }
    toast("Toutes les clés ont été écrites dans js/config.local.js ✅");
    await afterAction();
  });
}

async function refreshApiKeysSyncBanner() {
  if (typeof document === "undefined" || typeof document.createElement !== "function") return;
  if (!window.EM_DB || typeof EM_DB.getSetting !== "function") return;
  if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
    const existing = document.getElementById("em-apikeys-sync-banner");
    if (existing) existing.remove();
    return;
  }
  let status;
  try {
    status = await getApiKeySyncStatus();
  } catch (_) {
    return;
  }
  const existing = document.getElementById("em-apikeys-sync-banner");
  const diffs = status.diffs || [];
  if (!diffs.length) {
    if (existing) existing.remove();
    return;
  }

  const label = diffs.length === 1
    ? `1 clé API n'est pas synchronisée entre le navigateur et js/config.local.js (${diffs[0].label})`
    : `${diffs.length} clés API ne sont pas synchronisées entre le navigateur et js/config.local.js`;

  const banner = existing || document.createElement("div");
  banner.id = "em-apikeys-sync-banner";
  banner.setAttribute("role", "alert");
  banner.style.cssText = "margin:10px 16px 0;padding:10px 14px;border-radius:10px;border:1px solid rgba(217,119,6,0.55);background:rgba(217,119,6,0.12);color:var(--text);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13px;";
  banner.innerHTML = `
    <span>⚠️ ${escapeHtml(label)}</span>
    <button type="button" class="btn sm primary" id="em-apikeys-sync-manage-btn">Synchroniser (${diffs.length})</button>
  `;

  if (!existing) {
    const target = document.querySelector("main") || document.body;
    target.insertBefore(banner, target.firstChild);
  }
  banner.querySelector("#em-apikeys-sync-manage-btn")?.addEventListener("click", () => openApiKeysSyncModal(diffs));
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("em:apikeyschange", () => {
    refreshApiKeysSyncBanner();
  });
}

/* ---------- Zone glisser-déposer réutilisable pour les champs <input type="file"> ---------- */

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} Ko`;
  return `${(n / (1024 * 1024)).toFixed(2).replace(".", ",")} Mo`;
}

function matchesFileAccept(file, accept) {
  const raw = String(accept || "").trim();
  if (!raw || !file) return true;
  const tokens = raw.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length) return true;
  const name = String(file.name || "").toLowerCase();
  const mime = String(file.type || "").toLowerCase();
  return tokens.some((tok) => {
    if (tok.startsWith(".")) return name.endsWith(tok);
    if (tok.endsWith("/*")) {
      const prefix = tok.slice(0, -1);
      return mime.startsWith(prefix);
    }
    return mime === tok;
  });
}

function assignFilesToInput(inputEl, fileList, { notify = true } = {}) {
  if (!inputEl || !fileList) return 0;
  const all = Array.from(fileList);
  if (!all.length) return 0;
  const accepted = all.filter((f) => matchesFileAccept(f, inputEl.accept));
  const rejectedCount = all.length - accepted.length;
  if (!accepted.length) {
    if (notify) {
      toast(`⚠️ Format non accepté${inputEl.accept ? ` (${inputEl.accept})` : ""}.`, 4000);
    }
    return 0;
  }
  const picked = inputEl.multiple ? accepted : [accepted[0]];
  if (typeof DataTransfer === "function") {
    const dt = new DataTransfer();
    for (const f of picked) dt.items.add(f);
    inputEl.files = dt.files;
  }
  if (rejectedCount > 0 && notify) {
    toast(`ℹ️ ${rejectedCount} fichier${rejectedCount > 1 ? "s" : ""} ignoré${rejectedCount > 1 ? "s" : ""} (format non accepté).`, 4000);
  }
  inputEl.dispatchEvent(new Event("change", { bubbles: true }));
  return picked.length;
}

function bindDropTarget(targetEl, inputEl, { activeClass = "is-drop-target" } = {}) {
  if (!targetEl || !inputEl || targetEl.dataset?.emDropBound === "1") return;
  if (targetEl.dataset) targetEl.dataset.emDropBound = "1";
  let dragDepth = 0;
  const hasFiles = (ev) => Array.from(ev?.dataTransfer?.types || []).includes("Files");
  targetEl.addEventListener("dragenter", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    targetEl.classList.add(activeClass);
  });
  targetEl.addEventListener("dragover", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    targetEl.classList.add(activeClass);
  });
  targetEl.addEventListener("dragleave", (ev) => {
    if (!hasFiles(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) targetEl.classList.remove(activeClass);
  });
  targetEl.addEventListener("drop", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    ev.stopPropagation();
    dragDepth = 0;
    targetEl.classList.remove(activeClass);
    assignFilesToInput(inputEl, ev.dataTransfer?.files);
  });
}

function describeAcceptHint(accept) {
  const raw = String(accept || "").trim();
  if (!raw) return "Tous les formats acceptés";
  const parts = raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      if (t === "image/*") return "images";
      if (t.startsWith(".")) return t.slice(1).toUpperCase();
      return t;
    });
  return parts.join(", ");
}

function initFileDropzone(inputEl, options = {}) {
  if (!inputEl || typeof document === "undefined" || !inputEl.parentNode) return null;
  if (typeof inputEl._emSyncDropzone === "function") {
    inputEl._emSyncDropzone();
    return inputEl.closest?.(".file-dropzone") || null;
  }
  const isMultiple = Boolean(inputEl.multiple);
  const compact = Boolean(options.compact);
  const hint = options.hint || describeAcceptHint(inputEl.accept);

  const zone = document.createElement("div");
  zone.className = `file-dropzone${compact ? " is-compact" : ""}`;
  zone.setAttribute("role", "button");
  zone.setAttribute("tabindex", "0");
  zone.setAttribute(
    "aria-label",
    isMultiple
      ? "Glisser-déposer des fichiers ici ou cliquer pour en choisir"
      : "Glisser-déposer un fichier ici ou cliquer pour en choisir"
  );

  const body = document.createElement("div");
  body.className = "file-dropzone-body";
  body.style.cssText = "width:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px;";

  inputEl.parentNode.insertBefore(zone, inputEl);
  inputEl.classList.add("file-dropzone-input");
  zone.appendChild(inputEl);
  zone.appendChild(body);

  const sync = () => {
    const files = Array.from(inputEl.files || []);
    zone.classList.toggle("has-file", files.length > 0);
    if (!files.length) {
      const noun = isMultiple ? "tes fichiers" : "un fichier";
      body.innerHTML =
        `<span class="file-dropzone-icon" aria-hidden="true">` +
          `<svg width="${compact ? 18 : 22}" height="${compact ? 18 : 22}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` +
            `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>` +
            `<polyline points="17 8 12 3 7 8"/>` +
            `<line x1="12" y1="3" x2="12" y2="15"/>` +
          `</svg>` +
        `</span>` +
        `<span class="file-dropzone-text">Glisse ${noun} ici ou <span class="file-dropzone-action">clique pour choisir</span></span>` +
        (hint ? `<span class="file-dropzone-hint">${escapeHtml(hint)}</span>` : "");
      return;
    }
    const primaryName = files.length === 1
      ? files[0].name
      : `${files.length} fichiers sélectionnés`;
    const totalBytes = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
    const metaText = files.length === 1
      ? [formatBytes(totalBytes), "Cliquer ou déposer pour remplacer"].filter(Boolean).join(" · ")
      : [files.map((f) => f.name).slice(0, 2).join(", ") + (files.length > 2 ? "…" : ""), formatBytes(totalBytes)].filter(Boolean).join(" · ");
    body.innerHTML =
      `<div class="file-dropzone-selected">` +
        `<div class="file-dropzone-file-info">` +
          `<span class="file-dropzone-file-name" title="${escapeHtml(primaryName)}">📄 ${escapeHtml(primaryName)}</span>` +
          `<span class="file-dropzone-file-meta">${escapeHtml(metaText)}</span>` +
        `</div>` +
        `<button type="button" class="file-dropzone-clear" title="Retirer la sélection" aria-label="Retirer la sélection">✕</button>` +
      `</div>`;
    body.querySelector(".file-dropzone-clear")?.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      inputEl.value = "";
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };

  zone.addEventListener("click", (ev) => {
    if (ev.target === inputEl || ev.target?.closest?.(".file-dropzone-clear")) return;
    inputEl.click();
  });
  zone.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      inputEl.click();
    }
  });
  inputEl.addEventListener("change", sync);
  bindDropTarget(zone, inputEl, { activeClass: "is-dragover" });

  inputEl._emSyncDropzone = sync;
  sync();
  return zone;
}

window.EM_COMMON = {
  renderSidebar, ensureSidebar, bindServerStatusControl, isPlainPrimaryClick,
  openNewSemesterModal, openProfileWizardModal, renderArchiveBanner,
  toast, fmtDate, escapeHtml, slugify, toggleTheme, renderMarkdown, sanitizeLatexForKatex, renderMath, renderAiText,
  hashAiText, formatAiDate, setAiActionButtonState, confirmAiRerun,
  LATEX_INSTRUCTION, READER_FORMAT_INSTRUCTION, DIAGRAM_INSTRUCTION, DIAGRAM_FORMAT_INSTRUCTION, firstUnusedColor,
  activateTab, initTabs,
  formatBytes, matchesFileAccept, assignFilesToInput, bindDropTarget, initFileDropzone,
  fileKindFromExt, fetchLibraryFileBlock, resolveLibraryOpenUrl, openLibraryFile, buildReaderUrlForR2Key, openInNewTabOrReader, subjectInitials, courseBadge, setFavicon, resetFavicon,
  API_KEY_PROVIDERS, maskApiKey, computeApiKeyDiffs, fetchConfigLocalKeys, saveConfigLocalKeys,
  getApiKeySyncStatus, openApiKeysSyncModal, refreshApiKeysSyncBanner,
};
