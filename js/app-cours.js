/* ============================================================
   EducMaths — logique de la page Cours (contenu, résumé, TDs, test, terminé)
   ============================================================ */

(function () {
function qsc(name) { return new URLSearchParams(location.search).get(name); }

let SLUG = null;
let COURSE_ID = null;

let SUBJECT = null;
let COURSE = null;
let PROGRESS = null;
let SIDEBAR = null;
let NAVIGATION_SEQ = 0;
let CONTENT_CTRL = null;
let TRANSCRIPTION_CTRL = null;
let RESUME_CTRL = null;
let TEST_CTRL = null;
let PRINT_CTRL = null;
let FLASHCARDS_CTRL = null;

function navigateOut(targetUrl, { historyMode = "replace", reloadSidebarSubjects = false } = {}) {
  if (window.EM_ROUTER) {
    EM_ROUTER.navigate(targetUrl, { historyMode, reloadSidebarSubjects });
  } else {
    location.href = targetUrl;
  }
}

/* ---------------- Utilitaires blocs de contenu depuis pièce jointe stockée ---------------- */

async function blockFromStoredAttachment(att) {
  if (!att) return null;
  if (att.file && !att.data) {
    const kind = att.mime && att.mime.startsWith("image/") ? "image"
      : att.mime === "application/pdf" ? "pdf"
      : fileKindFromExt(att.name || att.file);
    const block = await EM_COMMON.fetchLibraryFileBlock(att.file, kind, att.name || "Pièce jointe");
    if (block) return block;
    return { type: "text", text: `[Pièce jointe "${att.name || att.file}" introuvable sur disque]` };
  }
  if (att.mime && att.mime.startsWith("image/")) {
    return { type: "image", source: { type: "base64", media_type: att.mime, data: att.data } };
  }
  if (att.mime === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: att.data } };
  }
  try {
    const text = decodeURIComponent(escape(atob(att.data)));
    return { type: "text", text: `[Pièce jointe "${att.name}"]\n\n${text}` };
  } catch (_) {
    return { type: "text", text: `[Pièce jointe "${att.name}" — contenu binaire non affichable en texte]` };
  }
}

/* ---------------- Lecture de fichiers (contenu officiel + pièces jointes) ----------------
   Contenu connecté depuis le dossier local (importer_cours.py) : le fichier existe
   réellement sur le disque, à un chemin connu — on laisse simplement le navigateur
   l'afficher dans lecteur.html (qui fixe le titre de l'onglet : un PDF ouvert nativement afficherait sa métadonnée "Title").
   Pièce jointe uploadée (stockée en base64 dans IndexedDB, pas de fichier réel sur le
   disque) : on passe par lecteur.html, le seul moyen de la lui présenter. */

function fileKindFromExt(name) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "image";
  if (["txt", "md"].includes(ext)) return "text";
  return "other";
}

async function openViewerForAttachment(att) {
  if (!att) return;
  if (att.file && !att.data) {
    EM_COMMON.openLibraryFile(att.file, att.name, { slug: SLUG, courseId: COURSE_ID });
    return;
  }
  const kind = att.mime && att.mime.startsWith("image/") ? "image"
    : att.mime === "application/pdf" ? "pdf"
    : fileKindFromExt(att.name);
  const id = await EM_DB.putViewerTransfer({ name: att.name, mime: att.mime, data: att.data });
  const params = new URLSearchParams({ transferId: id, kind, name: att.name, slug: SLUG, cid: COURSE_ID });
  window.open(`lecteur.html?${params.toString()}`, "_blank");
}

async function renderLibraryContent() {
  const card = document.getElementById("library-content-card");
  if (!card) return;
  const labelEl = document.getElementById("library-content-label");
  const metaEl = document.getElementById("library-content-meta");
  const readBtn = document.getElementById("library-content-read-btn");
  const replaceBtn = document.getElementById("library-content-replace-btn");
  const replaceInput = document.getElementById("library-content-replace-input");
  const dismissBtn = document.getElementById("library-content-dismiss-btn");

  const bindReplace = () => {
    if (!replaceBtn || !replaceInput) return;
    replaceBtn.onclick = () => replaceInput.click();
    replaceInput.onchange = async () => {
      const file = replaceInput.files?.[0];
      replaceInput.value = "";
      if (!file) return;
      try {
        if (typeof EM_DB.uploadAttachment !== "function") {
          EM_COMMON.toast("⚠️ Serveur local requis pour enregistrer le fichier de remplacement.");
          return;
        }
        const uploaded = await EM_DB.uploadAttachment(SLUG, COURSE_ID, file);
        if (!uploaded || !uploaded.file) {
          EM_COMMON.toast("⚠️ Échec de l'enregistrement du fichier.");
          return;
        }
        const kind = fileKindFromExt(file.name || uploaded.file);
        const updated = await EM_DB.replaceCourseLibraryFile(SLUG, COURSE_ID, { file: uploaded.file, kind });
        if (updated) {
          COURSE.libraryFile = updated.libraryFile;
          COURSE.libraryKind = updated.libraryKind;
          delete COURSE.missingLibraryFile;
          delete COURSE.missingLibraryDetectedAt;
        }
        await renderLibraryContent();
        document.dispatchEvent(new CustomEvent("em:missingfileschange"));
        EM_COMMON.toast("Fichier officiel remplacé ✅");
      } catch (err) {
        EM_COMMON.toast("Erreur : " + (err?.message || err), 5000);
      }
    };
  };

  if (COURSE.libraryFile) {
    card.style.display = "block";
    card.style.borderColor = "";
    if (labelEl) labelEl.textContent = "📚 Contenu officiel (depuis ton dossier local)";
    const name = COURSE.libraryFile.split("/").pop();
    if (metaEl) metaEl.textContent = name;
    if (readBtn) {
      readBtn.style.display = "";
      readBtn.onclick = () => {
        EM_COMMON.openLibraryFile(COURSE.libraryFile, COURSE.title, { slug: SLUG, courseId: COURSE_ID });
      };
    }
    if (dismissBtn) dismissBtn.style.display = "none";
    if (replaceBtn) replaceBtn.textContent = "📎 Remplacer";
    bindReplace();
    return;
  }

  if (COURSE.missingLibraryFile) {
    card.style.display = "block";
    card.style.borderColor = "var(--warning, #d97706)";
    if (labelEl) labelEl.textContent = "⚠️ Fichier officiel supprimé ou introuvable sur disque";
    const name = COURSE.missingLibraryFile.split("/").pop();
    if (metaEl) metaEl.textContent = `${name} — Ce fichier n'existe plus dans le dossier local. Remplace-le, garde le cours sans fichier ou supprime le cours.`;
    if (readBtn) readBtn.style.display = "none";
    if (replaceBtn) replaceBtn.textContent = "📎 Remplacer le fichier";
    if (dismissBtn) {
      dismissBtn.style.display = "";
      dismissBtn.onclick = async () => {
        await EM_DB.dismissMissingLibraryFile(SLUG, COURSE_ID);
        delete COURSE.missingLibraryFile;
        delete COURSE.missingLibraryDetectedAt;
        await renderLibraryContent();
        document.dispatchEvent(new CustomEvent("em:missingfileschange"));
        EM_COMMON.toast("Cours conservé sans fichier officiel ✅");
      };
    }
    bindReplace();
    return;
  }

  card.style.display = "none";
}

/* ---------------- Suppression du cours ---------------- */

function initDeleteCourse() {
  document.getElementById("delete-course-btn").addEventListener("click", () => {
    if (COURSE.libraryFile) {
      // Chapitre connecté depuis un dossier local : proposer retrait ponctuel ou exclusion définitive.
      document.getElementById("remove-doc-modal").style.display = "flex";
    } else {
      if (!confirm(`Supprimer définitivement le cours "${COURSE.title}" ? Cette action est irréversible.`)) return;
      EM_DB.deleteCourseData(SLUG, COURSE_ID).then(() => {
        navigateOut(`matiere.html?slug=${encodeURIComponent(SLUG)}`, { historyMode: "replace", reloadSidebarSubjects: true });
      });
    }
  });
  document.getElementById("remove-doc-cancel-btn").addEventListener("click", () => {
    document.getElementById("remove-doc-modal").style.display = "none";
  });
  const confirmRemoval = (exclude) => async () => {
    await EM_DB.removeLibraryCourse(SLUG, COURSE_ID, { exclude });
    navigateOut(`matiere.html?slug=${encodeURIComponent(SLUG)}`, { historyMode: "replace", reloadSidebarSubjects: true });
  };
  document.getElementById("remove-doc-once-btn").addEventListener("click", confirmRemoval(false));
  document.getElementById("remove-doc-exclude-btn").addEventListener("click", confirmRemoval(true));
}

function base64ToBlobUrl(base64, mime) {
  const byteChars = atob(base64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime || "application/octet-stream" });
  return URL.createObjectURL(blob);
}

async function fileInputToAttachment(file) {
  const addedAt = new Date().toISOString();
  if (typeof EM_DB.uploadAttachment === "function") {
    try {
      const uploaded = await EM_DB.uploadAttachment(SLUG, COURSE_ID, file);
      if (uploaded && uploaded.file) {
        return {
          name: file.name,
          mime: file.type || uploaded.mime || "application/octet-stream",
          file: uploaded.file,
          size: uploaded.size ?? file.size,
          addedAt,
        };
      }
    } catch (_) { /* repli hors ligne en base64 dans IndexedDB */ }
  }
  const data = await EM_DB.fileToBase64(file);
  return { name: file.name, mime: file.type || "application/octet-stream", data, addedAt };
}

/* ---------------- Header ---------------- */

async function renderHeader() {
  document.title = `EducMaths — ${COURSE.title}`;
  document.getElementById("bc-subject-text").textContent = SUBJECT.shortName;
  const bcDot = document.getElementById("bc-subject-dot");
  if (bcDot) bcDot.style.background = SUBJECT.color || "var(--primary)";
  document.getElementById("bc-subject").href = `matiere.html?slug=${encodeURIComponent(SLUG)}`;
  document.getElementById("bc-course").textContent = COURSE.title;
  document.getElementById("course-title").textContent = COURSE.title;

  let dateStr = "";
  if (COURSE.week_index != null) {
    const iso = await EM_DATE.realDateFor(COURSE.week_index, COURSE.day_offset || 0);
    dateStr = `${EM_COMMON.fmtDate(iso)}${COURSE.time ? " · " + COURSE.time : ""}${COURSE.room ? " · " + COURSE.room : ""}`;
  } else if (COURSE.date) {
    dateStr = EM_COMMON.fmtDate(COURSE.date);
  }
  document.getElementById("course-meta").textContent = `${SUBJECT.name}${dateStr ? " — " + dateStr : ""}`;

  updateDoneButton();
}

function updateDoneButton() {
  const btn = document.getElementById("done-btn");
  if (PROGRESS.completed) {
    btn.textContent = "✓ Terminé";
    btn.classList.add("success");
  } else {
    btn.textContent = "Marquer comme terminé";
    btn.classList.remove("success");
  }
}

async function toggleDone() {
  PROGRESS.completed = !PROGRESS.completed;
  PROGRESS.completedAt = PROGRESS.completed ? new Date().toISOString() : null;
  await EM_DB.saveProgress(PROGRESS);
  updateDoneButton();
  EM_COMMON.toast(PROGRESS.completed ? "Cours marqué comme terminé 🎉" : "Cours marqué comme non terminé");
}

function initRename() {
  const titleEl = document.getElementById("course-title");
  const editEl = document.getElementById("course-title-edit");
  const btn = document.getElementById("rename-btn");
  btn.addEventListener("click", () => {
    const editing = editEl.style.display !== "none";
    if (!editing) {
      editEl.value = COURSE.title;
      editEl.style.display = "inline-block";
      editEl.focus();
    } else {
      commitRename();
    }
  });
  editEl.addEventListener("keydown", (e) => { if (e.key === "Enter") commitRename(); });
  async function commitRename() {
    const val = editEl.value.trim();
    if (val) {
      COURSE.title = val;
      const idx = SUBJECT.courses.findIndex((c) => c.id === COURSE_ID);
      SUBJECT.courses[idx] = COURSE;
      await EM_DB.saveSubject(SUBJECT);
      document.title = `EducMaths — ${val}`;
      document.getElementById("course-title").textContent = val;
      document.getElementById("bc-course").textContent = val;
      SIDEBAR?.syncCourse(SLUG, COURSE_ID, { reloadSubjects: true });
      await refreshNotesList();
    }
    editEl.style.display = "none";
  }
}

/* ---------------- Onglet Contenu ---------------- */

function renderAttachments() {
  const atts = PROGRESS.content.attachments || [];
  const box = document.getElementById("attach-list");
  if (!atts.length) { box.innerHTML = `<span style="color:var(--muted); font-size:12.5px;">Aucune pièce jointe.</span>`; return; }
  box.innerHTML = atts.map((att, i) => `
    <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-bottom:1px solid var(--border); font-size:12.5px;">
      <span>📎 ${EM_COMMON.escapeHtml(att.name)}</span>
      <span>
        <button class="btn sm ghost" data-preview="${i}">▶ Lire</button>
        <button class="btn sm ghost" data-dl="${i}">Télécharger</button>
        <button class="btn sm danger" data-rm="${i}">Suppr.</button>
      </span>
    </div>
  `).join("");
  box.querySelectorAll("[data-preview]").forEach((b) => b.addEventListener("click", () => {
    openViewerForAttachment(atts[Number(b.dataset.preview)]);
  }));
  box.querySelectorAll("[data-dl]").forEach((b) => b.addEventListener("click", () => {
    const att = atts[Number(b.dataset.dl)];
    const url = base64ToBlobUrl(att.data, att.mime);
    const a = document.createElement("a"); a.href = url; a.download = att.name; a.click();
  }));
  box.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", async () => {
    atts.splice(Number(b.dataset.rm), 1);
    await EM_DB.saveProgress(PROGRESS);
    renderAttachments();
  }));
}

/* ---------------- Notes de cours (fichiers .md, plusieurs par cours) ----------------
   Chaque note est un fichier réel sous data/notes/<slug>/<courseId>/ (voir outils/
   serveur.py) : elles survivent au navigateur/à la machine utilisée (tant que le
   serveur local tourne dessus), et un fichier .md ajouté à la main dans ce dossier
   apparaît lui aussi dans la liste. currentNoteName === null tant qu'une note n'a
   pas encore été enregistrée une première fois (pas de fichier créé avant "Enregistrer",
   pour ne pas laisser de notes fantômes vides). */
let currentNoteName = null;
let noteEditor = null;
let saveCurrentNoteFn = null;
let clearNoteFormatUndoFn = null;

function fmtNoteDate(iso) {
  try { return new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch (_) { return ""; }
}

function updateTranscriptTargetSelectLabel() {
  const select = document.getElementById("transcript-target-select");
  if (!select) return;
  const activeOption = select.querySelector('option[value="active"]');
  if (!activeOption) return;
  const editor = document.getElementById("note-editor");
  const isOpen = editor && editor.style.display !== "none";
  if (!isOpen) {
    activeOption.textContent = "Note active (nouvelle note auto)";
    return;
  }
  const titleVal = (document.getElementById("note-title-input")?.value || "").trim() || "Note sans titre";
  const shortTitle = titleVal.length > 26 ? titleVal.slice(0, 24) + "…" : titleVal;
  activeOption.textContent = `Note : ${shortTitle}`;
}

function showEmptyNoteState() {
  currentNoteName = null;
  clearNoteFormatUndoFn?.();
  const editor = document.getElementById("note-editor");
  const emptyState = document.getElementById("note-empty-state");
  const titleInput = document.getElementById("note-title-input");
  const metaEl = document.getElementById("note-autosave-meta");
  if (titleInput) titleInput.value = "";
  if (metaEl) metaEl.textContent = "";
  syncNoteEditor("");
  if (editor) editor.style.display = "none";
  if (emptyState) emptyState.style.display = "";
  updateTranscriptTargetSelectLabel();
}

function showNotePreview() {
  const textEl = document.getElementById("note-text");
  const renderEl = document.getElementById("note-render");
  const toggleBtn = document.getElementById("toggle-note-view-btn");
  EM_COMMON.renderAiText(renderEl, textEl.value);
  renderEl.style.display = "";
  document.getElementById("note-editor-surface").style.display = "none";
  toggleBtn.textContent = "✏️ Modifier";
}
function showNoteEdit() {
  document.getElementById("note-render").style.display = "none";
  document.getElementById("note-editor-surface").style.display = "";
  document.getElementById("toggle-note-view-btn").textContent = "👁 Aperçu";
}

function syncNoteEditor(text) {
  const textEl = document.getElementById("note-text");
  textEl.value = text || "";
  if (noteEditor && noteEditor.getContent() !== textEl.value) noteEditor.setContent(textEl.value);
}

async function refreshNotesList(selectedName) {
  const listEl = document.getElementById("notes-list");
  let notes = [];
  try {
    notes = await EM_DB.listCourseNotes(SUBJECT.slug, COURSE.id);
  } catch (err) {
    listEl.innerHTML = `<div class="note-item-empty">⚠️ ${EM_COMMON.escapeHtml(err.message)}</div>`;
    return notes;
  }
  if (!notes.length) {
    listEl.innerHTML = `<div class="note-item-empty">Aucune note pour ce cours pour l'instant. Clique sur "＋ Nouvelle note", ou dépose directement un fichier .md dans data/notes/${EM_COMMON.escapeHtml(SUBJECT.slug)}/${EM_COMMON.escapeHtml(COURSE.id)}/ pour qu'il apparaisse ici.</div>`;
  } else {
    listEl.innerHTML = notes.map((n) => `
      <div class="note-item ${n.name === selectedName ? "active" : ""}" data-note-name="${EM_COMMON.escapeHtml(n.name)}">
        <span class="note-item-title">${EM_COMMON.escapeHtml(n.title)}</span>
        <span class="note-item-meta">${fmtNoteDate(n.updatedAt)}</span>
      </div>
    `).join("");
    listEl.querySelectorAll(".note-item").forEach((el) => {
      el.addEventListener("click", () => openNote(el.dataset.noteName));
    });
  }
  return notes;
}

async function openNote(name, seq = NAVIGATION_SEQ) {
  // La dictée reste indépendante de la note consultée : changer de note n'interrompt pas l'enregistrement.
  currentNoteName = name || null;
  clearNoteFormatUndoFn?.();
  const targetSlug = SUBJECT.slug;
  const targetCourseId = COURSE.id;
  const emptyState = document.getElementById("note-empty-state");
  const editor = document.getElementById("note-editor");
  const titleInput = document.getElementById("note-title-input");
  const textEl = document.getElementById("note-text");
  const metaEl = document.getElementById("note-autosave-meta");
  if (emptyState) emptyState.style.display = "none";
  editor.style.display = "";
  if (name) {
    const note = await EM_DB.readCourseNote(targetSlug, targetCourseId, name);
    if (seq !== NAVIGATION_SEQ || SLUG !== targetSlug || COURSE_ID !== targetCourseId) return;
    titleInput.value = note.title;
    syncNoteEditor(note.text);
  } else {
    titleInput.value = "";
    syncNoteEditor("");
  }
  metaEl.textContent = "";
  if (textEl.value) showNotePreview(); else showNoteEdit();
  updateTranscriptTargetSelectLabel();
  await refreshNotesList(currentNoteName);
  if (seq !== NAVIGATION_SEQ || SLUG !== targetSlug || COURSE_ID !== targetCourseId) return;
  if (!name) titleInput.focus();
}

function initContentTab() {
  renderAttachments();
  TRANSCRIPTION_CTRL = initTranscription();

  noteEditor = new EnhancedMathEditor(document.getElementById("note-editor-surface"), {
    placeholder: "Commencez à écrire vos notes...",
    onUploadImage: (file) => EM_DB.uploadCourseNoteImage(SUBJECT.slug, COURSE.id, file),
    onChange: (content) => {
      const textEl = document.getElementById("note-text");
      if (textEl.value === content) return;
      textEl.value = content;
      textEl.dispatchEvent(new Event("input", { bubbles: true }));
    },
  });

  const toggleBtn = document.getElementById("toggle-note-view-btn");
  toggleBtn.addEventListener("click", () => {
    if (document.getElementById("note-render").style.display !== "none") showNoteEdit(); else showNotePreview();
  });

  const printNoteBtn = document.getElementById("print-note-btn");
  if (printNoteBtn) {
    printNoteBtn.addEventListener("click", () => {
      if (!window.EM_EXPORT) return;
      const textEl = document.getElementById("note-text");
      const titleInput = document.getElementById("note-title-input");
      const renderEl = document.getElementById("note-render");
      const headerEl = document.getElementById("note-print-header");
      const raw = textEl ? textEl.value : "";
      if (!raw.trim()) {
        EM_COMMON.toast("La note est vide : rien à imprimer.");
        return;
      }
      const wasEditing = renderEl ? renderEl.style.display === "none" : false;
      const docTitle = (titleInput?.value || "").trim() || "Note sans titre";
      EM_EXPORT.triggerPrint({
        target: "note",
        headerEl,
        renderEl,
        markdown: raw,
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        docTitle,
        ensurePreview: () => showNotePreview(),
        restoreEdit: wasEditing ? () => showNoteEdit() : null,
      });
    });
  }

  const exportNoteMdBtn = document.getElementById("export-note-md-btn");
  if (exportNoteMdBtn) {
    exportNoteMdBtn.addEventListener("click", () => {
      if (!window.EM_EXPORT) return;
      const textEl = document.getElementById("note-text");
      const titleInput = document.getElementById("note-title-input");
      const raw = textEl ? textEl.value : "";
      if (!raw.trim()) {
        EM_COMMON.toast("La note est vide : rien à exporter.");
        return;
      }
      const docTitle = (titleInput?.value || "").trim() || "Note sans titre";
      const filename = EM_EXPORT.buildExportFilename({
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        docTitle,
        kind: "note",
        ext: "md",
      });
      const markdown = EM_EXPORT.buildStandaloneMarkdown({
        kind: "note",
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        docTitle,
        content: raw,
      });
      EM_EXPORT.downloadMarkdown({ filename, markdown });
      EM_COMMON.toast(`Note exportée : ${filename} ✅`);
    });
  }

  document.getElementById("new-note-btn").addEventListener("click", () => openNote(null));
  document.getElementById("empty-new-note-btn")?.addEventListener("click", () => openNote(null));
  document.getElementById("note-title-input")?.addEventListener("input", updateTranscriptTargetSelectLabel);

  let autosaveTimer = null;
  const autosaveMeta = document.getElementById("note-autosave-meta");
  const doSaveNote = async () => {
    const titleInput = document.getElementById("note-title-input");
    const textEl = document.getElementById("note-text");
    const targetSlug = SUBJECT.slug;
    const targetCourseId = COURSE.id;
    const targetNoteName = currentNoteName;
    const title = titleInput.value.trim() || "Note sans titre";
    const saved = await EM_DB.saveCourseNote(targetSlug, targetCourseId, targetNoteName, title, textEl.value);
    if (SLUG !== targetSlug || COURSE_ID !== targetCourseId) return;
    currentNoteName = saved.name;
    titleInput.value = saved.title;
    if (autosaveMeta) autosaveMeta.textContent = `Sauvegardé à ${new Date().toLocaleTimeString("fr-FR")}`;
    updateTranscriptTargetSelectLabel();
    await refreshNotesList(currentNoteName);
  };
  saveCurrentNoteFn = doSaveNote;
  const flushPendingNoteSave = async () => {
    if (!autosaveTimer) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    try { await doSaveNote(); } catch (err) { EM_COMMON.toast(`⚠️ ${err.message}`); }
  };

  const NOTE_AUTOSAVE_DELAY_MS = 15000;
  document.getElementById("note-text").addEventListener("input", () => {
    clearTimeout(autosaveTimer);
    if (autosaveMeta) autosaveMeta.textContent = "Modifications non enregistrées (auto-save dans 15 s)…";
    autosaveTimer = setTimeout(() => doSaveNote().catch((err) => EM_COMMON.toast(`⚠️ ${err.message}`)), NOTE_AUTOSAVE_DELAY_MS);
  });

  let isFormattingNote = false;
  let lastFormattedNoteBackup = null;
  clearNoteFormatUndoFn = () => {
    lastFormattedNoteBackup = null;
    const undoBtn = document.getElementById("undo-format-note-btn");
    if (undoBtn) undoBtn.style.display = "none";
  };

  document.getElementById("save-note-btn").addEventListener("click", async () => {
    clearTimeout(autosaveTimer);
    try {
      await doSaveNote();
      EM_COMMON.toast("Note enregistrée ✅");
      if (document.getElementById("note-render").style.display === "none") showNotePreview();
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`);
    }
  });

  document.getElementById("undo-format-note-btn")?.addEventListener("click", async () => {
    if (!lastFormattedNoteBackup) return;
    if (
      SLUG !== lastFormattedNoteBackup.slug ||
      COURSE_ID !== lastFormattedNoteBackup.courseId ||
      currentNoteName !== lastFormattedNoteBackup.noteName
    ) {
      clearNoteFormatUndoFn?.();
      return;
    }
    const previousText = lastFormattedNoteBackup.previousText;
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    syncNoteEditor(previousText);
    clearNoteFormatUndoFn?.();
    try {
      await doSaveNote();
      if (document.getElementById("note-render").style.display !== "none") showNotePreview();
      EM_COMMON.toast("Contenu original restauré ↩");
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`);
    }
  });

  document.getElementById("format-note-btn")?.addEventListener("click", async () => {
    if (isFormattingNote) return;
    const formatNoteBtn = document.getElementById("format-note-btn");
    const undoFormatBtn = document.getElementById("undo-format-note-btn");
    const textEl = document.getElementById("note-text");
    const titleInput = document.getElementById("note-title-input");
    if (!textEl || !textEl.value.trim()) {
      EM_COMMON.toast("La note est vide : rien à mettre en forme.");
      return;
    }

    isFormattingNote = true;
    formatNoteBtn.disabled = true;
    formatNoteBtn.textContent = "Mise en forme…";
    clearNoteFormatUndoFn?.();

    const targetSlug = SUBJECT.slug;
    const targetCourseId = COURSE.id;
    let targetNoteName = currentNoteName;
    let targetTitle = (titleInput?.value || "").trim() || "Note sans titre";
    const originalText = textEl.value;

    try {
      await flushPendingNoteSave();
      targetNoteName = currentNoteName;
      targetTitle = (titleInput?.value || "").trim() || targetTitle;

      const formatMeta = {};
      const includeDiagNote = (() => {
        try { return localStorage.getItem("em_transcript_include_diagrams") !== "0"; } catch (_) { return true; }
      })();
      const formatted = await formatTranscriptWithAI(originalText, {
        sourceType: "note",
        includeDiagrams: includeDiagNote,
        excludeNoteName: targetNoteName,
        meta: formatMeta,
        onChunkProgress: (idx, total) => {
          if (total > 1) formatNoteBtn.textContent = `Mise en forme (${idx}/${total})…`;
        },
      });
      const modelSuffix = formatAiUsageSuffix(formatMeta);

      const editorEl = document.getElementById("note-editor");
      const sameActiveNote = (
        SLUG === targetSlug &&
        COURSE_ID === targetCourseId &&
        currentNoteName === targetNoteName &&
        editorEl && editorEl.style.display !== "none"
      );

      if (sameActiveNote && textEl.value === originalText) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
        syncNoteEditor(formatted);
        await doSaveNote();
        lastFormattedNoteBackup = {
          slug: targetSlug,
          courseId: targetCourseId,
          noteName: currentNoteName,
          previousText: originalText,
        };
        if (undoFormatBtn) undoFormatBtn.style.display = "";
        showNotePreview();
        EM_COMMON.toast(`Note mise en forme par l'IA ✨${modelSuffix}`, formatMeta.didFallback ? 5500 : 3500);
      } else if (sameActiveNote) {
        await EM_DB.saveCourseNote(
          targetSlug,
          targetCourseId,
          null,
          `${targetTitle} (mise en forme IA)`,
          formatted,
        );
        await refreshNotesList(currentNoteName);
        EM_COMMON.toast("Note modifiée pendant le traitement : version mise en forme enregistrée dans une nouvelle note ✅");
      } else {
        await EM_DB.saveCourseNote(
          targetSlug,
          targetCourseId,
          targetNoteName,
          targetTitle,
          formatted,
        );
        if (SLUG === targetSlug && COURSE_ID === targetCourseId) {
          await refreshNotesList(currentNoteName);
        }
        EM_COMMON.toast(`Note « ${targetTitle} » mise en forme et enregistrée ✅`);
      }
    } catch (err) {
      EM_COMMON.toast("Erreur : " + err.message, 5000);
    } finally {
      isFormattingNote = false;
      formatNoteBtn.disabled = false;
      formatNoteBtn.textContent = "✨ Mettre en forme IA";
    }
  });

  document.getElementById("delete-note-btn").addEventListener("click", async () => {
    clearNoteFormatUndoFn?.();
    if (!currentNoteName) {
      const remaining = await refreshNotesList(null);
      if (remaining && remaining.length) await openNote(remaining[0].name);
      else showEmptyNoteState();
      return;
    }
    try {
      await EM_DB.deleteCourseNote(SUBJECT.slug, COURSE.id, currentNoteName);
      EM_COMMON.toast("Note supprimée ✅");
      currentNoteName = null;
      const remaining = await refreshNotesList(null);
      if (remaining && remaining.length) await openNote(remaining[0].name);
      else showEmptyNoteState();
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`);
    }
  });

  const reloadForCourse = async (seq = NAVIGATION_SEQ, { preferredNoteName = null } = {}) => {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    clearNoteFormatUndoFn?.();
    showEmptyNoteState();
    renderAttachments();
    const notes = await refreshNotesList(null);
    if (seq !== NAVIGATION_SEQ) return;
    if (notes && notes.length) {
      const wanted = preferredNoteName ? notes.find((n) => n.name === preferredNoteName) : null;
      if (wanted) {
        await openNote(wanted.name, seq);
      } else if (currentNoteName === null && document.getElementById("note-editor").style.display === "none") {
        await openNote(notes[0].name, seq);
      }
    } else {
      showEmptyNoteState();
    }
  };
  reloadForCourse(NAVIGATION_SEQ, { preferredNoteName: qsc("note") });

  document.getElementById("attach-input").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!PROGRESS.content.attachments) PROGRESS.content.attachments = [];
    for (const f of files) PROGRESS.content.attachments.push(await fileInputToAttachment(f));
    await EM_DB.saveProgress(PROGRESS);
    e.target.value = "";
    renderAttachments();
    EM_COMMON.toast("Pièce(s) jointe(s) ajoutée(s) ✅");
  });

  const destroy = () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    clearNoteFormatUndoFn = null;
    if (noteEditor) {
      noteEditor.destroy?.();
      noteEditor = null;
    }
  };

  return { flushPendingNoteSave, reloadForCourse, openNoteByName: (name) => openNote(name, NAVIGATION_SEQ), destroy };
}

/* ---------------- Transcription vocale des notes ----------------
   Deux étapes, comme demandé : 1) transcription locale (Web Speech API du
   navigateur, gratuite, sans clé API) pendant la dictée ; 2) mise en forme par
   l'IA (fournisseur configuré dans Réglages) qui reformule le texte brut dicté
   en note propre, en s'inspirant du STYLE des notes déjà prises par l'étudiant
   dans cette matière (quelques exemples envoyés comme référence de mise en forme). */


/* ---------------- Filet de sécurité & mise en forme IA (délégués à cours-dictation-format.js) ---------------- */
function persistTranscriptSession(sessionStore, { removeIfEmpty = false } = {}) {
  return EM_COURS_DICTATION_FORMAT.persistTranscriptSession(sessionStore, {
    removeIfEmpty,
    subject: SUBJECT,
    course: COURSE,
  });
}
function clearPersistedTranscriptDraft() {
  return EM_COURS_DICTATION_FORMAT.clearPersistedTranscriptDraft(SUBJECT, COURSE);
}
function readPersistedTranscriptDraft() {
  return EM_COURS_DICTATION_FORMAT.readPersistedTranscriptDraft(SUBJECT, COURSE);
}
function formatAiUsageSuffix(meta) {
  return EM_COURS_DICTATION_FORMAT.formatAiUsageSuffix(meta);
}
async function formatTranscriptWithAI(rawText, options = {}) {
  const { excludeNoteName = currentNoteName, ...rest } = options;
  return EM_COURS_DICTATION_FORMAT.formatTranscriptWithAI(rawText, {
    ...rest,
    subject: SUBJECT,
    course: COURSE,
    excludeNoteName,
  });
}

function appendTextToNote(extraText) {
  const textEl = document.getElementById("note-text");
  const separator = textEl.value.trim() ? "\n\n" : "";
  const newContent = textEl.value + separator + extraText.trim();
  textEl.value = newContent;
  if (noteEditor) noteEditor.setContent(newContent);
  textEl.dispatchEvent(new Event("input", { bubbles: true }));
  showNoteEdit();
}

function defaultDictationNoteTitle() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `Dictée du ${dd}/${mm} à ${hh}h${min}`;
}

async function insertIntoTargetNote(contentToInsert, { forceNew = false } = {}) {
  const text = String(contentToInsert || "").trim();
  if (!text) return;
  const targetSelect = document.getElementById("transcript-target-select");
  const editorEl = document.getElementById("note-editor");
  const useNewNote = forceNew || (targetSelect && targetSelect.value === "new") || !editorEl || editorEl.style.display === "none";

  if (useNewNote) {
    currentNoteName = null;
    const emptyState = document.getElementById("note-empty-state");
    const titleInput = document.getElementById("note-title-input");
    const textEl = document.getElementById("note-text");
    if (emptyState) emptyState.style.display = "none";
    if (editorEl) editorEl.style.display = "";
    if (titleInput) titleInput.value = defaultDictationNoteTitle();
    if (textEl) textEl.value = text;
    if (noteEditor) noteEditor.setContent(text);
    showNoteEdit();
    updateTranscriptTargetSelectLabel();
    if (typeof saveCurrentNoteFn === "function") {
      try {
        await saveCurrentNoteFn();
      } catch (err) {
        EM_COMMON.toast(`Note préparée dans l'éditeur (sauvegarde serveur : ${err.message})`, 4500);
      }
    }
    return;
  }

  appendTextToNote(text);
}

function initTranscription() {
  return EM_COURS_DICTATION.initTranscription({
    getSubject: () => SUBJECT,
    getCourse: () => COURSE,
    getCurrentNoteName: () => currentNoteName,
    updateTranscriptTargetSelectLabel,
    insertIntoTargetNote,
  });
}

/* ---------------- Onglet Résumé ---------------- */

// Convertit un fichier connecté depuis le dossier local (chemin relatif servi par le
// site) en bloc de contenu utilisable dans un appel IA — même logique pour le contenu
// officiel d'un cours et pour un énoncé de TD connecté.
async function fetchLibraryFileBlock(filePath, kind, label) {
  try {
    const res = await fetch(encodeURI(filePath));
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
      return blockFromStoredAttachment({ name, mime, data: base64 });
    }
    if (resolvedKind === "text") {
      const text = await blob.text();
      return { type: "text", text: `[${label || "Contenu officiel"} "${name}"]\n\n${text}` };
    }
  } catch (_) { /* fichier local introuvable ou illisible : on ignore silencieusement */ }
  return null;
}

async function libraryContentBlocks() {
  if (!COURSE.libraryFile) return [];
  const block = await fetchLibraryFileBlock(COURSE.libraryFile, COURSE.libraryKind);
  return block ? [block] : [];
}

// Marque le dernier bloc d'un tableau comme fin de préfixe réutilisable (Claude uniquement —
// Gemini/Mistral ignorent ce champ). Utile quand le même contenu de cours est renvoyé
// plusieurs fois (résumé régénéré, nouveau test généré) : Claude facture la lecture du
// cache à ~10% du prix normal au lieu de renvoyer tout le contenu à plein tarif.
function markLastBlockCacheable(blocks) {
  if (blocks.length) blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: "ephemeral" } };
  return blocks;
}

async function courseContextBlocks() {
  const blocks = [...await libraryContentBlocks()];
  try {
    const notes = await EM_DB.listCourseNotes(SUBJECT.slug, COURSE.id);
    for (const n of notes) {
      const note = await EM_DB.readCourseNote(SUBJECT.slug, COURSE.id, n.name);
      if (note.text && note.text.trim()) {
        blocks.push({ type: "text", text: `Note de cours saisie par l'étudiant, "${note.title}" :\n\n${note.text}` });
      }
    }
  } catch (_) { /* serveur local indisponible : on continue sans les notes */ }
  for (const att of PROGRESS.content.attachments || []) {
    const block = await blockFromStoredAttachment(att);
    if (block) blocks.push(block);
  }
  return markLastBlockCacheable(blocks);
}

/* ---------------- Cartes mémoire (EV-15) ---------------- */

function renderFlashcardText(el, raw) {
  if (!el) return;
  el.innerHTML = EM_COMMON.escapeHtml(String(raw ?? "")).replace(/\n/g, "<br>");
  if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(el);
}

function fmtFlashcardStatus(card) {
  if (!card) return "";
  if (EM_FLASHCARDS.isDue(card)) return { label: "À réviser", due: true };
  const ms = Date.parse(card.dueAt || "");
  if (Number.isNaN(ms)) return { label: "À réviser", due: true };
  const days = Math.max(1, Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000)));
  return { label: days === 1 ? "Demain" : `Dans ${days} j`, due: false };
}

function closeFlashcardReview() {
  const m = document.getElementById("flashcard-review-modal");
  if (m) m.remove();
}

function openFlashcardReview(cards) {
  closeFlashcardReview();
  const queue = EM_FLASHCARDS.sortForReview(cards).slice(0, 20);
  if (!queue.length) {
    EM_COMMON.toast("Aucune carte à réviser pour ce cours.");
    return;
  }
  let index = 0;
  let revealed = false;
  let reviewed = 0;

  const modal = document.createElement("div");
  modal.id = "flashcard-review-modal";
  modal.setAttribute("data-page-modal", "");
  modal.style.cssText = "position:fixed; inset:0; z-index:1000; background:rgba(0,0,0,.6); display:flex; align-items:center; justify-content:center; padding:16px;";
  const render = async () => {
    if (index >= queue.length) {
      modal.innerHTML = `<div role="dialog" aria-label="Révision terminée" style="background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius); box-shadow:var(--shadow); width:min(540px,100%); padding:24px; text-align:center;">
        <div style="font-size:32px; margin-bottom:8px;">🎉</div>
        <h3 style="margin:0 0 8px;">Session terminée</h3>
        <p style="color:var(--muted); margin:0 0 18px;">${reviewed} carte(s) revue(s). Les prochains rappels SM-2 ont été mis à jour.</p>
        <button type="button" class="btn primary" id="flashcard-review-close">Terminer</button>
      </div>`;
      modal.querySelector("#flashcard-review-close")?.addEventListener("click", () => {
        closeFlashcardReview();
        FLASHCARDS_CTRL?.renderList?.();
      });
      return;
    }
    const card = queue[index];
    const pct = Math.round(((index) / queue.length) * 100);
    modal.innerHTML = `<div role="dialog" aria-label="Carte mémoire" class="fc-modal-shell">
      <div class="fc-modal-head">
        <div>
          <b style="font-size:13.5px;">🃏 Révision ${index + 1} / ${queue.length}</b>
          <div style="font-size:11.5px; color:var(--muted);">${EM_COMMON.escapeHtml(SUBJECT?.shortName || SUBJECT?.name || card.slug || "")}</div>
        </div>
        <button type="button" class="btn sm ghost" id="flashcard-review-cancel" aria-label="Fermer">✕</button>
      </div>
      <div class="fc-progress-track"><span style="width:${pct}%"></span></div>
      <div class="fc-modal-body">
        <div class="fc-stage">
          <div class="fc-card ${revealed ? "is-flipped" : ""}" id="fc-modal-card" role="button" tabindex="0" aria-label="Retourner la carte">
            <div class="fc-face fc-front">
              <div class="fc-face-top">
                <span class="fc-pill">QUESTION</span>
                <span class="fc-pill is-due">${EM_FLASHCARDS.isDue(card) ? "À réviser" : "Révision libre"}</span>
              </div>
              <div class="fc-face-content" id="fc-modal-front-text"></div>
              <div class="fc-face-hint">Cliquez sur la carte pour voir la réponse</div>
            </div>
            <div class="fc-face fc-back">
              <div class="fc-face-top">
                <span class="fc-pill is-answer">RÉPONSE</span>
                <span class="fc-face-hint-inline">Cliquez pour revenir</span>
              </div>
              <div class="fc-face-content fc-answer-content" id="fc-modal-back-text"></div>
            </div>
          </div>
        </div>
      </div>
      <div class="fc-modal-foot">
        ${revealed ? `
          <div class="fc-rate-row">
            <button type="button" class="btn sm danger" data-quality="1">✗ À revoir</button>
            <button type="button" class="btn sm" data-quality="3">~ Difficile</button>
            <button type="button" class="btn sm primary" data-quality="4">✓ Correct</button>
            <button type="button" class="btn sm success" data-quality="5">★ Facile</button>
          </div>
        ` : `<button type="button" class="btn primary" id="flashcard-reveal">Afficher la réponse</button>`}
      </div>
    </div>`;
    renderFlashcardText(modal.querySelector("#fc-modal-front-text"), card.front);
    renderFlashcardText(modal.querySelector("#fc-modal-back-text"), card.back);
    const flip = () => {
      revealed = !revealed;
      const cardEl = modal.querySelector("#fc-modal-card");
      if (cardEl) cardEl.classList.toggle("is-flipped", revealed);
      const foot = modal.querySelector(".fc-modal-foot");
      if (foot) {
        foot.innerHTML = revealed
          ? `<div class="fc-rate-row">
              <button type="button" class="btn sm danger" data-quality="1">✗ À revoir</button>
              <button type="button" class="btn sm" data-quality="3">~ Difficile</button>
              <button type="button" class="btn sm primary" data-quality="4">✓ Correct</button>
              <button type="button" class="btn sm success" data-quality="5">★ Facile</button>
            </div>`
          : `<button type="button" class="btn primary" id="flashcard-reveal">Afficher la réponse</button>`;
        bindFootActions();
      }
    };
    const bindFootActions = () => {
      modal.querySelector("#flashcard-reveal")?.addEventListener("click", flip);
      modal.querySelectorAll("[data-quality]").forEach((b) => b.addEventListener("click", async () => {
        const quality = Number(b.dataset.quality);
        b.disabled = true;
        const updated = EM_FLASHCARDS.scheduleCard(card, quality);
        await EM_DB.saveFlashcard(updated);
        reviewed += 1;
        index += 1;
        revealed = false;
        await render();
      }));
    };
    bindFootActions();
    modal.querySelector("#flashcard-review-cancel")?.addEventListener("click", () => {
      closeFlashcardReview();
      FLASHCARDS_CTRL?.renderList?.();
    });
    const cardEl = modal.querySelector("#fc-modal-card");
    cardEl?.addEventListener("click", flip);
    cardEl?.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); flip(); }
    });
  };
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      closeFlashcardReview();
      FLASHCARDS_CTRL?.renderList?.();
    }
  });
  document.body.appendChild(modal);
  render();
}

function initFlashcardsTab() {
  const listEl = document.getElementById("flashcards-list");
  const deckEl = document.getElementById("flashcards-deck");
  const metaEl = document.getElementById("flashcards-meta");
  const countEl = document.getElementById("flashcards-manage-count");
  const detailsEl = document.getElementById("flashcards-manage-details");
  const shuffleBtn = document.getElementById("shuffle-flashcards-btn");
  const reviewBtn = document.getElementById("review-flashcards-btn");
  if (!listEl || !metaEl || !EM_FLASHCARDS || !EM_DB.saveFlashcard) return null;

  let deckCards = [];
  let deckIndex = 0;
  let deckFlipped = false;

  const renderDeck = () => {
    if (!deckEl) return;
    if (!deckCards.length) {
      deckEl.innerHTML = `<div class="fc-empty">
        <div style="font-size:30px; margin-bottom:8px;">🃏</div>
        <div style="font-weight:600; margin-bottom:4px;">Aucune carte mémoire pour ce cours</div>
        <div style="font-size:13px; color:var(--muted);">Clique sur « Générer des cartes » pour créer un paquet à partir du résumé ou des notes.</div>
      </div>`;
      return;
    }
    if (deckIndex >= deckCards.length) deckIndex = 0;
    if (deckIndex < 0) deckIndex = deckCards.length - 1;
    const card = deckCards[deckIndex];
    const st = fmtFlashcardStatus(card);
    const pct = Math.round(((deckIndex + 1) / deckCards.length) * 100);

    deckEl.innerHTML = `
      <div class="fc-stage">
        <div class="fc-card ${deckFlipped ? "is-flipped" : ""}" id="fc-deck-card" role="button" tabindex="0" aria-label="Retourner la carte mémoire">
          <div class="fc-face fc-front">
            <div class="fc-face-top">
              <span class="fc-pill">QUESTION</span>
              <span class="fc-pill ${st.due ? "is-due" : "is-ok"}">${EM_COMMON.escapeHtml(st.label)}</span>
            </div>
            <div class="fc-face-content" id="fc-deck-front-text"></div>
            <div class="fc-face-hint">Cliquez pour voir la réponse</div>
          </div>
          <div class="fc-face fc-back">
            <div class="fc-face-top">
              <span class="fc-pill is-answer">RÉPONSE</span>
              <span class="fc-face-hint-inline">Cliquez pour voir la question</span>
            </div>
            <div class="fc-face-content fc-answer-content" id="fc-deck-back-text"></div>
          </div>
        </div>
      </div>

      <div class="fc-deck-rate" id="fc-deck-rate" ${deckFlipped ? "" : "hidden"}>
        <span class="fc-rate-label">Comment s'est passée cette carte ?</span>
        <div class="fc-rate-row">
          <button type="button" class="btn sm danger" data-deck-quality="1">✗ À revoir</button>
          <button type="button" class="btn sm" data-deck-quality="3">~ Difficile</button>
          <button type="button" class="btn sm primary" data-deck-quality="4">✓ Correct</button>
          <button type="button" class="btn sm success" data-deck-quality="5">★ Facile</button>
        </div>
      </div>

      <div class="fc-nav-row">
        <button type="button" class="btn sm" id="fc-prev-btn" aria-label="Carte précédente">← Précédent</button>
        <div class="fc-nav-progress">
          <span class="fc-counter">${deckIndex + 1} / ${deckCards.length}</span>
          <div class="fc-progress-track"><span style="width:${pct}%"></span></div>
        </div>
        <button type="button" class="btn sm" id="fc-next-btn" aria-label="Carte suivante">Suivant →</button>
      </div>
      <div class="fc-kbd-hint">Astuce : ← / → pour naviguer · Espace pour retourner</div>
    `;

    renderFlashcardText(deckEl.querySelector("#fc-deck-front-text"), card.front);
    renderFlashcardText(deckEl.querySelector("#fc-deck-back-text"), card.back);

    const toggleFlip = () => {
      deckFlipped = !deckFlipped;
      const cardEl = deckEl.querySelector("#fc-deck-card");
      if (cardEl) cardEl.classList.toggle("is-flipped", deckFlipped);
      const rateEl = deckEl.querySelector("#fc-deck-rate");
      if (rateEl) rateEl.hidden = !deckFlipped;
    };

    const cardEl = deckEl.querySelector("#fc-deck-card");
    cardEl?.addEventListener("click", toggleFlip);
    cardEl?.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); toggleFlip(); }
    });
    deckEl.querySelector("#fc-prev-btn")?.addEventListener("click", () => {
      deckIndex = (deckIndex - 1 + deckCards.length) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    });
    deckEl.querySelector("#fc-next-btn")?.addEventListener("click", () => {
      deckIndex = (deckIndex + 1) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    });
    deckEl.querySelectorAll("[data-deck-quality]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const quality = Number(btn.dataset.deckQuality);
        btn.disabled = true;
        const updated = EM_FLASHCARDS.scheduleCard(card, quality);
        await EM_DB.saveFlashcard(updated);
        deckCards[deckIndex] = updated;
        deckFlipped = false;
        if (deckIndex < deckCards.length - 1) deckIndex += 1;
        else deckIndex = 0;
        const due = EM_FLASHCARDS.dueCount(deckCards);
        metaEl.textContent = `${deckCards.length} carte(s) · ${due} à réviser aujourd'hui`;
        renderDeck();
        renderManageList();
        EM_COMMON.toast(quality < 3 ? "Carte remise à revoir demain" : "Rappel SM-2 enregistré ✓", 1800);
      });
    });
  };

  const renderManageList = () => {
    if (countEl) countEl.textContent = String(deckCards.length);
    if (detailsEl) detailsEl.hidden = !deckCards.length;
    listEl.innerHTML = deckCards.map((c, idx) => {
      const st = fmtFlashcardStatus(c);
      return `<div class="fc-manage-item" data-card-row="${idx}">
        <div class="fc-manage-main">
          <div class="fc-manage-q" data-q-idx="${idx}"></div>
          <div class="fc-manage-meta">
            <span class="fc-pill ${st.due ? "is-due" : "is-ok"}">${EM_COMMON.escapeHtml(st.label)}</span>
            <button type="button" class="btn sm ghost" data-toggle-ans="${idx}">Voir la réponse</button>
            <button type="button" class="btn sm ghost" data-jump-card="${idx}">Afficher dans le paquet</button>
          </div>
          <div class="fc-manage-a" data-a-idx="${idx}" hidden></div>
        </div>
        <button type="button" class="btn sm ghost danger" data-delete-card="${EM_COMMON.escapeHtml(String(c.id))}" aria-label="Supprimer cette carte">🗑</button>
      </div>`;
    }).join("");

    deckCards.forEach((c, idx) => {
      renderFlashcardText(listEl.querySelector(`[data-q-idx="${idx}"]`), c.front);
      renderFlashcardText(listEl.querySelector(`[data-a-idx="${idx}"]`), c.back);
    });

    listEl.querySelectorAll("[data-toggle-ans]").forEach((b) => {
      b.addEventListener("click", () => {
        const a = listEl.querySelector(`[data-a-idx="${b.dataset.toggleAns}"]`);
        if (!a) return;
        a.hidden = !a.hidden;
        b.textContent = a.hidden ? "Voir la réponse" : "Masquer la réponse";
      });
    });
    listEl.querySelectorAll("[data-jump-card]").forEach((b) => {
      b.addEventListener("click", () => {
        deckIndex = Number(b.dataset.jumpCard) || 0;
        deckFlipped = false;
        renderDeck();
        deckEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
    listEl.querySelectorAll("[data-delete-card]").forEach((b) => b.addEventListener("click", async () => {
      await EM_DB.deleteFlashcard(b.dataset.deleteCard);
      await renderList();
    }));
  };

  const renderList = async () => {
    const cards = await EM_DB.getFlashcardsForCourse(SLUG, COURSE_ID);
    deckCards = EM_FLASHCARDS.sortForReview(cards);
    if (deckIndex >= deckCards.length) deckIndex = 0;
    deckFlipped = false;
    const due = EM_FLASHCARDS.dueCount(deckCards);
    metaEl.textContent = deckCards.length
      ? `${deckCards.length} carte(s) · ${due} à réviser aujourd'hui`
      : "Aucune carte pour ce cours. Génère-les depuis le résumé ou les notes.";
    if (shuffleBtn) shuffleBtn.disabled = deckCards.length < 2;
    if (reviewBtn) reviewBtn.disabled = !deckCards.length;
    renderDeck();
    renderManageList();
    return deckCards;
  };
  renderList();

  if (shuffleBtn) {
    shuffleBtn.addEventListener("click", () => {
      if (deckCards.length < 2) return;
      for (let i = deckCards.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deckCards[i], deckCards[j]] = [deckCards[j], deckCards[i]];
      }
      deckIndex = 0;
      deckFlipped = false;
      renderDeck();
      EM_COMMON.toast("Cartes mélangées 🔀", 1400);
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    const panel = document.getElementById("panel-cartes");
    if (!panel || !panel.classList.contains("active")) return;
    if (document.getElementById("flashcard-review-modal")) return;
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) return;
    if (!deckCards.length) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      deckIndex = (deckIndex + 1) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      deckIndex = (deckIndex - 1 + deckCards.length) % deckCards.length;
      deckFlipped = false;
      renderDeck();
    } else if (e.key === " " && tag !== "button" && tag !== "a") {
      e.preventDefault();
      deckFlipped = !deckFlipped;
      const cardEl = deckEl?.querySelector("#fc-deck-card");
      if (cardEl) cardEl.classList.toggle("is-flipped", deckFlipped);
      const rateEl = deckEl?.querySelector("#fc-deck-rate");
      if (rateEl) rateEl.hidden = !deckFlipped;
    }
  });

  document.getElementById("gen-flashcards-btn").addEventListener("click", async () => {
    const btn = document.getElementById("gen-flashcards-btn");
    btn.disabled = true;
    btn.textContent = "Génération...";
    try {
      const text = (PROGRESS.resume?.text || "").trim();
      let contextText = text;
      if (!contextText) {
        const blocks = await courseContextBlocks();
        contextText = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n\n").trim();
      }
      if (!contextText) throw new Error("Ajoute d'abord un résumé ou des notes au cours.");
      const cards = await EM_FLASHCARDS.generateFromContext({
        slug: SLUG, courseId: COURSE_ID,
        subjectName: SUBJECT?.name || "", courseTitle: COURSE?.title || "",
        contextText, count: 6,
      });
      for (const c of cards) await EM_DB.saveFlashcard(c);
      await renderList();
      EM_COMMON.toast(`${cards.length} cartes générées ✅`);
    } catch (err) {
      EM_COMMON.toast("Erreur : " + (err?.message || err), 5000);
    } finally {
      btn.disabled = false;
      btn.textContent = "🤖 Générer des cartes";
    }
  });

  document.getElementById("review-flashcards-btn").addEventListener("click", async () => {
    const cards = await EM_DB.getFlashcardsForCourse(SLUG, COURSE_ID);
    const due = cards.filter((c) => EM_FLASHCARDS.isDue(c));
    openFlashcardReview(due.length ? due : EM_FLASHCARDS.sortForReview(cards));
  });

  return { renderList };
}

function initResumeTab() {
  const textEl = document.getElementById("resume-text");
  const renderEl = document.getElementById("resume-render");
  const toggleBtn = document.getElementById("toggle-resume-view-btn");

  const showPreview = () => {
    EM_COMMON.renderAiText(renderEl, textEl.value);
    renderEl.style.display = "";
    textEl.style.display = "none";
    toggleBtn.textContent = "✏️ Modifier";
  };
  const showEdit = () => {
    renderEl.style.display = "none";
    textEl.style.display = "";
    toggleBtn.textContent = "👁 Aperçu";
  };
  toggleBtn.addEventListener("click", () => {
    if (textEl.style.display === "none") showEdit(); else showPreview();
  });

  const printResumeBtn = document.getElementById("print-resume-btn");
  if (printResumeBtn) {
    printResumeBtn.addEventListener("click", () => {
      if (!window.EM_EXPORT) return;
      const raw = textEl ? textEl.value : "";
      if (!raw.trim()) {
        EM_COMMON.toast("Le résumé est vide : rien à imprimer.");
        return;
      }
      const wasEditing = textEl.style.display !== "none";
      EM_EXPORT.triggerPrint({
        target: "resume",
        headerEl: document.getElementById("resume-print-header"),
        renderEl,
        markdown: raw,
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        generatedAt: PROGRESS?.resume?.generatedAt || null,
        ensurePreview: () => showPreview(),
        restoreEdit: wasEditing ? () => showEdit() : null,
      });
    });
  }

  const exportResumeMdBtn = document.getElementById("export-resume-md-btn");
  if (exportResumeMdBtn) {
    exportResumeMdBtn.addEventListener("click", () => {
      if (!window.EM_EXPORT) return;
      const raw = textEl ? textEl.value : "";
      if (!raw.trim()) {
        EM_COMMON.toast("Le résumé est vide : rien à exporter.");
        return;
      }
      const filename = EM_EXPORT.buildExportFilename({
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        kind: "resume",
        ext: "md",
      });
      const markdown = EM_EXPORT.buildStandaloneMarkdown({
        kind: "resume",
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        content: raw,
        generatedAt: PROGRESS?.resume?.generatedAt || null,
      });
      EM_EXPORT.downloadMarkdown({ filename, markdown });
      EM_COMMON.toast(`Résumé exporté : ${filename} ✅`);
    });
  }

  const metaEl = document.getElementById("resume-meta");
  let autosaveTimer = null;
  let hasUnsavedInput = false;

  const syncResumeToDisk = async (slug, courseId, text) => {
    if (typeof EM_DB.saveCourseResume !== "function") return;
    try {
      await EM_DB.saveCourseResume(slug, courseId, text);
    } catch (_) { /* serveur local indisponible : IndexedDB/state.json reste à jour */ }
  };

  const reloadForCourse = () => {
    const existingBanner = document.getElementById("resume-error-banner");
    if (existingBanner) existingBanner.remove();
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    hasUnsavedInput = false;
    textEl.value = PROGRESS.resume.text || "";
    metaEl.textContent = PROGRESS.resume.generatedAt
      ? `Généré le ${new Date(PROGRESS.resume.generatedAt).toLocaleString("fr-FR")}` : "";
    if (textEl.value) showPreview(); else showEdit();

    const targetSlug = SLUG;
    const targetCourseId = COURSE_ID;
    const targetProgress = PROGRESS;
    if (typeof EM_DB.readCourseResume === "function") {
      EM_DB.readCourseResume(targetSlug, targetCourseId).then(async (disk) => {
        if (SLUG !== targetSlug || COURSE_ID !== targetCourseId) return;
        const currentText = targetProgress.resume.text || "";
        if (disk && disk.exists && disk.text && disk.text.trim()) {
          if (disk.text !== currentText && !hasUnsavedInput && document.activeElement !== textEl) {
            targetProgress.resume.text = disk.text;
            if (!targetProgress.resume.generatedAt && disk.updatedAt) {
              targetProgress.resume.generatedAt = disk.updatedAt;
            }
            textEl.value = disk.text;
            metaEl.textContent = targetProgress.resume.generatedAt
              ? `Généré le ${new Date(targetProgress.resume.generatedAt).toLocaleString("fr-FR")}` : "";
            showPreview();
            await EM_DB.saveProgress(targetProgress);
          }
        } else if ((!disk || !disk.exists) && currentText.trim()) {
          await syncResumeToDisk(targetSlug, targetCourseId, currentText);
        }
      }).catch(() => { /* serveur local indisponible */ });
    }
  };
  reloadForCourse();

  // Sauvegarde auto (debounce 800ms), même logique que pour les notes de cours : évite
  // de perdre une modification manuelle du résumé si l'onglet est rechargé/fermé avant
  // d'avoir cliqué "Enregistrer".
  const doSaveResume = async () => {
    const targetProgress = PROGRESS;
    const targetSlug = SLUG;
    const targetCourseId = COURSE_ID;
    targetProgress.resume.text = textEl.value;
    await EM_DB.saveProgress(targetProgress);
    await syncResumeToDisk(targetSlug, targetCourseId, textEl.value);
    if (COURSE_ID === targetCourseId) {
      hasUnsavedInput = false;
      metaEl.textContent = `Sauvegardé automatiquement à ${new Date().toLocaleTimeString("fr-FR")}`;
    }
  };
  const flushPendingSave = async () => {
    if (!autosaveTimer) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    await doSaveResume();
  };
  const RESUME_AUTOSAVE_DELAY_MS = 15000;
  textEl.addEventListener("input", () => {
    hasUnsavedInput = true;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(doSaveResume, RESUME_AUTOSAVE_DELAY_MS);
  });

  document.getElementById("save-resume-btn").addEventListener("click", async () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    hasUnsavedInput = false;
    PROGRESS.resume.text = textEl.value;
    await EM_DB.saveProgress(PROGRESS);
    await syncResumeToDisk(SLUG, COURSE_ID, textEl.value);
    EM_COMMON.toast("Résumé enregistré ✅");
  });

  const triggerGenerateResume = async () => {
    const existingBanner = document.getElementById("resume-error-banner");
    if (existingBanner) existingBanner.remove();

    const blocks = await courseContextBlocks();
    if (!blocks.length) {
      EM_COMMON.toast("⚠️ Ajoute d'abord du contenu ou une pièce jointe dans l'onglet Cours.");
      return;
    }
    const targetProgress = PROGRESS;
    const targetSlug = SLUG;
    const targetCourseId = COURSE_ID;
    const btn = document.getElementById("gen-resume-btn");
    btn.disabled = true; btn.textContent = "Génération...";
    try {
      const resumeIntro = window.EM_WORKSPACE?.buildAiSystemIntro
        ? window.EM_WORKSPACE.buildAiSystemIntro("resume")
        : "Tu es un enseignant qui aide un étudiant à réviser. ";
      const result = await EM_AI.callAI({
        system:
          resumeIntro +
          `Matière : ${SUBJECT.name}. Cours : "${COURSE.title}". ` +
          `À partir du contenu fourni, rédige un résumé de révision clair et structuré (définitions clés, théorèmes/résultats importants, ` +
          `méthodes de résolution, pièges classiques). ` +
          `Conserve les tableaux importants du cours en tableaux Markdown GFM (| col | col |) avec leurs valeurs et unités, ` +
          `et intègre les figures importantes (images locales ![légende](chemin) déjà présentes dans les notes conservées telles quelles, ` +
          `schémas ou graphiques simples reproduits en \`\`\`mermaid, ou repère structuré titre/page/axes/valeurs clés si la figure est trop complexe pour Mermaid). ` +
          `Réponds en français. ` +
          `Formatage : utilise "## " pour les titres de section, "- " pour les listes, "**mot**" pour les termes clés. ` +
          EM_COMMON.LATEX_INSTRUCTION + " " +
          (EM_COMMON.DIAGRAM_INSTRUCTION || ""),
        messages: [{ role: "user", content: [...blocks, { type: "text", text: "Génère le résumé de ce cours." }] }],
        maxTokens: 8000,
        cacheKey: `${targetSlug}::${targetCourseId}`,
        task: "heavy",
      });
      if (!result || !result.text || !result.text.trim()) {
        throw new Error("Réponse vide reçue du modèle IA — le résumé existant a été conservé.");
      }
      const text = result.truncated
        ? `${result.text}\n\n> La génération du résumé a atteint la limite de sortie du modèle. Tu peux compléter ou régénérer une partie si un tableau ou une section manque.`
        : result.text;
      targetProgress.resume = { text, generatedAt: new Date().toISOString() };
      await EM_DB.saveProgress(targetProgress);
      await syncResumeToDisk(targetSlug, targetCourseId, text);
      if (SLUG === targetSlug && COURSE_ID === targetCourseId) {
        hasUnsavedInput = false;
        textEl.value = text;
        document.getElementById("resume-meta").textContent = `Généré le ${new Date().toLocaleString("fr-FR")}`;
        showPreview();
      }
      EM_COMMON.toast("Résumé généré ✅");
    } catch (err) {
      if (SLUG === targetSlug && COURSE_ID === targetCourseId) {
        const meta = document.getElementById("resume-meta");
        const errHtml = `
          <div class="error-banner" id="resume-error-banner">
            <div class="error-banner-text">⚠️ Échec de la génération : ${EM_COMMON.escapeHtml(err.message)}</div>
            <button class="retry-action-btn" id="retry-resume-btn">🔄 Réessayer la génération</button>
          </div>
        `;
        meta.insertAdjacentHTML("beforebegin", errHtml);
        document.getElementById("retry-resume-btn")?.addEventListener("click", triggerGenerateResume);
      }
      EM_COMMON.toast("Erreur : " + err.message, 5000);
    } finally {
      btn.disabled = false; btn.textContent = "🤖 Générer / régénérer avec l'IA";
    }
  };

  document.getElementById("gen-resume-btn").addEventListener("click", triggerGenerateResume);
  const destroy = () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  };

  return { flushPendingSave, reloadForCourse, destroy };
}

/* ---------------- Onglet TDs ---------------- */

function renderTdSlots() {
  if (!PROGRESS.tds) PROGRESS.tds = [];
  const count = PROGRESS.tdSlotCount || 3;
  while (PROGRESS.tds.length < count) PROGRESS.tds.push({});

  const box = document.getElementById("td-slots");
  box.innerHTML = PROGRESS.tds.slice(0, count).map((slot, i) => `
    <div class="td-slot" data-slot="${i}">
      <div class="row">
        <b>TD ${i + 1}${slot.label ? " — " + EM_COMMON.escapeHtml(slot.label) : ""}</b>
        <button class="btn sm danger" data-clear="${i}">Effacer</button>
      </div>
      <div class="grid cols-2" style="margin-top:10px;">
        <div>
          <label class="field-label">Énoncé (optionnel)</label>
          ${slot.statementLibraryFile ? `
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="filename">📄 ${EM_COMMON.escapeHtml(slot.statementLibraryFile.split("/").pop())} (dossier local)</span>
              <button class="btn sm ghost" data-read-statement="${i}">▶ Lire</button>
              <button class="btn sm ghost" data-unlink-statement="${i}" title="Ce n'est pas le bon énoncé ? Le détacher">🗑</button>
            </div>
          ` : `
            <input type="file" data-statement="${i}" />
            ${slot.statement ? `<div class="filename">📎 ${EM_COMMON.escapeHtml(slot.statement.name)}</div>` : ""}
          `}
        </div>
        <div>
          <label class="field-label">Ma réponse</label>
          <input type="file" data-submission="${i}" />
          ${slot.submission ? `<div class="filename">📎 ${EM_COMMON.escapeHtml(slot.submission.name)}</div>` : ""}
        </div>
      </div>
      <div style="margin-top:10px; display:flex; justify-content:flex-end;">
        <button class="btn primary sm" data-correct="${i}" ${slot.submission ? "" : "disabled"}>🤖 Corriger avec l'IA</button>
      </div>
      ${slot.correction ? `<div class="correction-box markdown-body" data-correction-text="${i}"></div>
        <div style="font-size:11px; color:var(--muted); margin-top:4px;">Corrigé le ${new Date(slot.correction.date).toLocaleString("fr-FR")}</div>` : ""}
    </div>
  `).join("");

  box.querySelectorAll("[data-correction-text]").forEach((el) => {
    const i = Number(el.dataset.correctionText);
    EM_COMMON.renderAiText(el, PROGRESS.tds[i].correction.text);
  });

  box.querySelectorAll("[data-statement]").forEach((inp) => inp.addEventListener("change", async (e) => {
    const i = Number(inp.dataset.statement);
    const f = e.target.files[0]; if (!f) return;
    PROGRESS.tds[i].statement = await fileInputToAttachment(f);
    await EM_DB.saveProgress(PROGRESS);
    renderTdSlots();
  }));
  box.querySelectorAll("[data-submission]").forEach((inp) => inp.addEventListener("change", async (e) => {
    const i = Number(inp.dataset.submission);
    const f = e.target.files[0]; if (!f) return;
    PROGRESS.tds[i].submission = await fileInputToAttachment(f);
    await EM_DB.saveProgress(PROGRESS);
    renderTdSlots();
  }));
  box.querySelectorAll("[data-clear]").forEach((b) => b.addEventListener("click", async () => {
    const i = Number(b.dataset.clear);
    if (PROGRESS.tds[i].statementLibraryFile) {
      await EM_DB.removeTdStatementLink(SLUG, COURSE_ID, i, { exclude: true });
    }
    PROGRESS.tds[i] = {};
    await EM_DB.saveProgress(PROGRESS);
    renderTdSlots();
  }));
  box.querySelectorAll("[data-read-statement]").forEach((b) => b.addEventListener("click", () => {
    const i = Number(b.dataset.readStatement);
    EM_COMMON.openLibraryFile(PROGRESS.tds[i].statementLibraryFile, undefined, { slug: SLUG, courseId: COURSE_ID });
  }));
  box.querySelectorAll("[data-unlink-statement]").forEach((b) => b.addEventListener("click", async () => {
    const i = Number(b.dataset.unlinkStatement);
    if (!confirm("Détacher cet énoncé ? Ce n'est pas le bon cours pour ce TD, il ne sera plus jamais reconnecté automatiquement.")) return;
    await EM_DB.removeTdStatementLink(SLUG, COURSE_ID, i, { exclude: true });
    PROGRESS = await EM_DB.getProgress(SLUG, COURSE_ID);
    renderTdSlots();
    EM_COMMON.toast("Énoncé détaché ✅");
  }));
  box.querySelectorAll("[data-correct]").forEach((b) => b.addEventListener("click", () => correctTd(Number(b.dataset.correct))));
}

async function correctTd(i) {
  const targetProgress = PROGRESS;
  const targetSlug = SLUG;
  const targetCourseId = COURSE_ID;
  const slot = targetProgress.tds[i];
  if (!slot?.submission) return;
  const blocks = [];
  blocks.push({ type: "text", text: "Voici l'énoncé du TD (si fourni) puis la réponse de l'étudiant à corriger." });
  if (slot.statementLibraryFile) {
    const block = await fetchLibraryFileBlock(slot.statementLibraryFile, slot.statementLibraryKind, "Énoncé du TD");
    // L'énoncé est réutilisé si l'étudiant se corrige plusieurs fois sur le même TD :
    // le marquer (lui, pas la réponse qui change) permet un cache hit partiel côté Claude.
    if (block) blocks.push({ ...block, cache_control: { type: "ephemeral" } });
  } else if (slot.statement) {
    const stBlock = await blockFromStoredAttachment(slot.statement);
    if (stBlock) blocks.push({ ...stBlock, cache_control: { type: "ephemeral" } });
  }
  const subBlock = await blockFromStoredAttachment(slot.submission);
  if (subBlock) blocks.push(subBlock);

  const btn = document.querySelector(`[data-correct="${i}"]`);
  btn.disabled = true; btn.textContent = "Correction en cours...";
  const slotCard = document.querySelector(`.td-slot[data-slot="${i}"]`);
  const existingErr = slotCard?.querySelector(`[data-td-error="${i}"]`);
  if (existingErr) existingErr.remove();

  try {
    const tdIntro = window.EM_WORKSPACE?.buildAiSystemIntro
      ? window.EM_WORKSPACE.buildAiSystemIntro("td-correction")
      : "Tu es un enseignant qui corrige un travail dirigé ou exercice. ";
    const result = await EM_AI.callAI({
      system:
        tdIntro +
        `Matière : ${SUBJECT.name}. Cours : "${COURSE.title}". ` +
        `Corrige la réponse de l'étudiant comme le ferait un professeur : indique ce qui est correct, ce qui est faux ou incomplet et pourquoi, ` +
        `propose la méthode/solution correcte si besoin, et termine par une note indicative sur 20 (format "Note : X/20") ainsi que 2-3 conseils concrets. ` +
        `Réponds en français. Formatage : "## " pour les titres de section, "- " pour les listes, "**mot**" pour les termes clés. ` +
        EM_COMMON.LATEX_INSTRUCTION + " " +
        (EM_COMMON.DIAGRAM_INSTRUCTION || ""),
      messages: [{ role: "user", content: blocks }],
      maxTokens: 8000,
      cacheKey: `${targetSlug}::${targetCourseId}::td${i}`,
      task: "heavy",
    });
    const text = result.truncated
      ? `${result.text}\n\n> La correction a atteint la limite de sortie du modèle. Demande « continue à partir de la dernière section » pour poursuivre.`
      : result.text;
    slot.correction = { text, date: new Date().toISOString() };
    await EM_DB.saveProgress(targetProgress);
    if (SLUG === targetSlug && COURSE_ID === targetCourseId) renderTdSlots();
    EM_COMMON.toast("TD corrigé ✅");
  } catch (err) {
    EM_COMMON.toast("Erreur : " + err.message, 5000);
    if (SLUG === targetSlug && COURSE_ID === targetCourseId) {
      btn.disabled = false; btn.textContent = "🤖 Corriger avec l'IA";
      if (slotCard) {
        const errHtml = `
          <div class="error-banner" data-td-error="${i}" style="margin-top:10px;">
            <div class="error-banner-text">⚠️ Échec de la correction : ${EM_COMMON.escapeHtml(err.message)}</div>
            <button class="retry-action-btn" data-retry-td="${i}">🔄 Réessayer la correction</button>
          </div>
        `;
        slotCard.insertAdjacentHTML("beforeend", errHtml);
        slotCard.querySelector(`[data-retry-td="${i}"]`)?.addEventListener("click", () => correctTd(i));
      }
    }
  }
}

function initTdsTab() {
  renderTdSlots();
  document.getElementById("add-td-slot-btn").addEventListener("click", async () => {
    PROGRESS.tdSlotCount = (PROGRESS.tdSlotCount || 3) + 1;
    await EM_DB.saveProgress(PROGRESS);
    renderTdSlots();
  });
}

/* ---------------- Onglet Test de maîtrise ---------------- */

function renderQuiz(quiz) {
  const box = document.getElementById("quiz-box");
  box.innerHTML = `<div class="card quiz-container"></div>`;
  const container = box.querySelector('.quiz-container');

  quiz.questions.forEach((q, qi) => {
    // Créer la structure de la question
    const qEl = document.createElement('div');
    qEl.className = 'quiz-q';

    // Éléments pour la question (stem)
    const stemEl = document.createElement('div');
    stemEl.className = 'stem';
    stemEl.textContent = (qi + 1) + '. ' + q.question;
    qEl.appendChild(stemEl);

    // Container pour les options
    const optionsEl = document.createElement('div');
    optionsEl.className = 'quiz-options';
    qEl.appendChild(optionsEl);

    // Ajouter chaque option
    q.options.forEach((opt, oi) => {
      const labelEl = document.createElement('label');
      labelEl.className = 'quiz-opt';
      labelEl.dataset.q = qi;
      labelEl.dataset.o = oi;

      const inputEl = document.createElement('input');
      inputEl.type = 'radio';
      inputEl.name = `q${qi}`;
      inputEl.value = oi;

      const textSpan = document.createElement('span');
      textSpan.className = 'opt-text';
      textSpan.textContent = opt;

      labelEl.appendChild(inputEl);
      labelEl.appendChild(textSpan);
      optionsEl.appendChild(labelEl);
    });

    container.appendChild(qEl);
  });

  const submitBtn = document.createElement('button');
  submitBtn.className = 'btn primary';
  submitBtn.id = 'submit-quiz-btn';
  submitBtn.textContent = 'Valider mes réponses';
  container.appendChild(submitBtn);

  // Rendre toutes les formules LaTeX dans le quiz
  EM_COMMON.renderMath(container);

  document.getElementById("submit-quiz-btn").addEventListener("click", () => submitQuiz(quiz));
}

async function submitQuiz(quiz) {
  const box = document.getElementById("quiz-box");
  const submitBtn = box.querySelector("#submit-quiz-btn");
  if (!submitBtn || submitBtn.disabled) return;
  const answers = quiz.questions.map((q, qi) => {
    const checked = box.querySelector(`input[name="q${qi}"]:checked`);
    return checked ? Number(checked.value) : null;
  });
  const attempt = EM_QUIZ.createAttempt(SLUG, COURSE_ID, quiz, answers);
  const generateBtn = document.getElementById("gen-test-btn");
  const wasGenerating = generateBtn.disabled;
  submitBtn.disabled = true;
  submitBtn.textContent = "Enregistrement…";
  generateBtn.disabled = true;
  box.querySelectorAll('input[type="radio"]').forEach((input) => { input.disabled = true; });
  try {
    await EM_DB.DB.add("attempts", attempt);
  } catch (err) {
    submitBtn.disabled = false;
    submitBtn.textContent = "Valider mes réponses";
    box.querySelectorAll('input[type="radio"]').forEach((input) => { input.disabled = false; });
    EM_COMMON.toast("La tentative n'a pas pu être enregistrée. Réessaie : " + err.message, 5000);
    return;
  } finally {
    generateBtn.disabled = wasGenerating;
  }

  box.innerHTML = `<div class="card quiz-container">
    <p class="quiz-result" role="status"><strong>Score : ${attempt.score}/${attempt.total}</strong> · Tentative enregistrée dans l'historique</p>
    ${EM_QUIZ.reviewHtml(attempt)}
    <button class="btn" id="retry-saved-quiz-btn">Recommencer ce test</button>
  </div>`;
  EM_COMMON.renderMath(box);
  document.getElementById("retry-saved-quiz-btn").addEventListener("click", () => renderQuiz({ questions: attempt.questions }));
  EM_COMMON.toast(`Score : ${attempt.score}/${attempt.total} 🎯`);
  try {
    await renderAttemptsList();
  } catch (_) {
    EM_COMMON.toast("Tentative enregistrée. Recharge la page pour actualiser l'historique.", 5000);
  }
}

async function renderAttemptsList() {
  const all = (await EM_DB.DB.getAll("attempts")).filter((a) => a.slug === SLUG && a.courseId === COURSE_ID);
  all.sort((a, b) => new Date(b.date) - new Date(a.date));
  const box = document.getElementById("attempts-list");
  if (!all.length) { box.innerHTML = `<span style="color:var(--muted); font-size:12.5px;">Aucune tentative pour l'instant.</span>`; return; }
  box.innerHTML = "";
  all.forEach((attempt) => {
    const details = document.createElement("details");
    details.className = "quiz-attempt";
    const escape = EM_COMMON.escapeHtml;
    const percent = attempt.total > 0 ? Math.round((attempt.score / attempt.total) * 100) : 0;
    details.innerHTML = `<summary>
      <span class="quiz-attempt-date">${escape(new Date(attempt.date).toLocaleString("fr-FR"))}</span>
      <span class="quiz-attempt-score"><b>${escape(percent)}%</b> (${escape(attempt.score)}/${escape(attempt.total)})</span>
      <span class="quiz-attempt-action">${EM_QUIZ.hasReview(attempt) ? "Voir le corrigé" : "Questions non archivées"}</span>
    </summary><div class="quiz-attempt-review quiz-container"></div>`;
    // Les longs QCM ne sont rendus qu'à l'ouverture de leur tentative.
    let rendered = false;
    details.addEventListener("toggle", () => {
      if (!details.open || rendered) return;
      const review = details.querySelector(".quiz-attempt-review");
      review.innerHTML = EM_QUIZ.reviewHtml(attempt);
      EM_COMMON.renderMath(review);
      rendered = true;
    });
    box.appendChild(details);
  });
}

function initTestTab() {
  const reloadForCourse = async (seq = NAVIGATION_SEQ) => {
    const box = document.getElementById("quiz-box");
    if (box) box.innerHTML = "";
    await renderAttemptsList();
    if (seq !== NAVIGATION_SEQ) return;
    const t = await EM_DB.getLatestTest(SLUG, COURSE_ID);
    if (seq !== NAVIGATION_SEQ) return;
    if (t && t.questions && t.questions.length) renderQuiz({ questions: t.questions });
  };
  reloadForCourse(NAVIGATION_SEQ);

  const triggerGenerateTest = async () => {
    const btn = document.getElementById("gen-test-btn");
    if (btn.disabled) return;
    btn.disabled = true; btn.textContent = "Génération...";
    const activeSubmit = document.getElementById("submit-quiz-btn");
    const retryBtn = document.getElementById("retry-saved-quiz-btn");
    if (activeSubmit) activeSubmit.disabled = true;
    if (retryBtn) retryBtn.disabled = true;
    const oldErr = document.getElementById("quiz-error-banner");
    if (oldErr) oldErr.remove();

    const targetSlug = SLUG;
    const targetCourseId = COURSE_ID;
    try {
      const contentBlocks = await courseContextBlocks();
      const quizCtx = window.EM_WORKSPACE?.buildAiSystemIntro
        ? window.EM_WORKSPACE.buildAiSystemIntro("quiz")
        : "niveau supérieur";
      const promptText = contentBlocks.length
        ? "Génère le test à partir du contenu ci-dessus."
        : `Aucun contenu de cours n'a été fourni : base-toi sur tes connaissances générales du sujet "${COURSE.title}" en ${SUBJECT.name} (${quizCtx}).`;

      const quiz = await EM_QUIZ_GENERATOR.generate({
        system:
          `Tu génères un QCM de 6 questions pour tester la maîtrise d'un cours (matière : ${SUBJECT.name}, cours : "${COURSE.title}"), ` +
          `${quizCtx}. ` +
          `4 options par question, une seule correcte, explication brève en français.`,
        messages: [{ role: "user", content: [...contentBlocks, { type: "text", text: promptText }] }],
        maxTokens: 8000,
        cacheKey: `${targetSlug}::${targetCourseId}`,
        task: "heavy",
        onRepair: () => { btn.textContent = "Correction du format…"; },
      });
      await EM_DB.saveTest(targetSlug, targetCourseId, quiz.questions);
      if (SLUG === targetSlug && COURSE_ID === targetCourseId) renderQuiz(quiz);
      EM_COMMON.toast("Test généré ✅");
    } catch (err) {
      EM_COMMON.toast("Erreur : " + err.message, 5000);
      if (SLUG === targetSlug && COURSE_ID === targetCourseId) {
        const quizBox = document.getElementById("quiz-box");
        if (quizBox) {
          quizBox.insertAdjacentHTML("afterbegin", `
            <div class="error-banner" id="quiz-error-banner">
              <div class="error-banner-text">⚠️ Échec de la génération : ${EM_COMMON.escapeHtml(err.message)}</div>
              <button class="retry-action-btn" id="retry-quiz-btn">🔄 Réessayer la génération</button>
            </div>
          `);
          document.getElementById("retry-quiz-btn")?.addEventListener("click", triggerGenerateTest);
        }
      }
    } finally {
      btn.disabled = false; btn.textContent = "🤖 Générer un nouveau test";
      if (activeSubmit?.isConnected) activeSubmit.disabled = false;
      if (retryBtn?.isConnected) retryBtn.disabled = false;
    }
  };

  document.getElementById("gen-test-btn").addEventListener("click", triggerGenerateTest);
  return { reloadForCourse };
}

/* ---------------- Init & navigation sur place ---------------- */

async function navigateToCourse(targetCourseId, targetSlug = SLUG, { tab = "contenu", note = null, historyMode = "push" } = {}) {
  const resolvedSlug = EM_DB.resolveSubjectSlug?.(targetSlug) || targetSlug;
  const resolvedCourseId = EM_DB.resolveCourseId?.(resolvedSlug, targetCourseId) || targetCourseId;
  if (!resolvedSlug || !resolvedCourseId) return;

  const titleEditEl = document.getElementById("course-title-edit");
  if (titleEditEl) titleEditEl.style.display = "none";
  const removeDocModal = document.getElementById("remove-doc-modal");
  if (removeDocModal) removeDocModal.style.display = "none";

  if (resolvedSlug === SLUG && resolvedCourseId === COURSE_ID) {
    EM_COMMON.activateTab(tab, { updateUrl: historyMode !== "none" });
    if (note && CONTENT_CTRL?.openNoteByName) {
      await CONTENT_CTRL.openNoteByName(note);
    }
    return;
  }

  await CONTENT_CTRL?.flushPendingNoteSave();
  await RESUME_CTRL?.flushPendingSave();
  TRANSCRIPTION_CTRL?.onBeforeCourseLeave();

  const url = new URL(location.href);
  url.searchParams.set("slug", resolvedSlug);
  url.searchParams.set("id", resolvedCourseId);
  if (tab && tab !== "contenu") url.searchParams.set("tab", tab);
  else url.searchParams.delete("tab");
  if (note) url.searchParams.set("note", note);
  else url.searchParams.delete("note");
  if (historyMode === "push") {
    history.pushState({ slug: resolvedSlug, id: resolvedCourseId, tab }, "", url);
  } else if (historyMode === "replace") {
    history.replaceState({ slug: resolvedSlug, id: resolvedCourseId, tab }, "", url);
  }

  const seq = ++NAVIGATION_SEQ;
  const subjectChanged = resolvedSlug !== SLUG;
  SLUG = resolvedSlug;
  COURSE_ID = resolvedCourseId;

  EM_COMMON.activateTab(tab, { updateUrl: false });
  if (!subjectChanged) {
    SIDEBAR?.updateCourse(COURSE_ID, { ensureActiveVisible: historyMode === "none" });
  } else {
    SIDEBAR?.syncCourse(SLUG, COURSE_ID, { reloadSubjects: false, ensureActiveVisible: true });
  }

  const subject = await EM_DB.getSubject(SLUG);
  if (seq !== NAVIGATION_SEQ) return;
  if (!subject) { navigateOut("index.html"); return; }
  const course = subject.courses.find((c) => c.id === COURSE_ID);
  if (!course) { navigateOut(`matiere.html?slug=${encodeURIComponent(SLUG)}`); return; }
  const progress = await EM_DB.getProgress(SLUG, COURSE_ID);
  if (seq !== NAVIGATION_SEQ) return;

  SUBJECT = subject;
  COURSE = course;
  PROGRESS = progress;

  await renderHeader();
  if (seq !== NAVIGATION_SEQ) return;
  await renderLibraryContent();
  if (seq !== NAVIGATION_SEQ) return;
  TRANSCRIPTION_CTRL?.reloadForCourse();
  await CONTENT_CTRL?.reloadForCourse(seq, { preferredNoteName: note });
  if (seq !== NAVIGATION_SEQ) return;
  RESUME_CTRL?.reloadForCourse();
  FLASHCARDS_CTRL?.renderList?.();
  renderTdSlots();
  await TEST_CTRL?.reloadForCourse(seq);
  if (seq !== NAVIGATION_SEQ) return;

  window.scrollTo?.({ top: 0 });
  document.dispatchEvent(new CustomEvent("em:coursechange", { detail: { slug: SLUG, courseId: COURSE_ID } }));
}

async function beforeLeave() {
  await CONTENT_CTRL?.flushPendingNoteSave();
  await RESUME_CTRL?.flushPendingSave();
  TRANSCRIPTION_CTRL?.onBeforeCourseLeave();
  return true;
}

async function mount({ reloadSidebarSubjects = false } = {}) {
  SLUG = qsc("slug");
  COURSE_ID = qsc("id");
  if (!SLUG || !COURSE_ID) { navigateOut("index.html"); return; }
  const seq = ++NAVIGATION_SEQ;
  await EM_DB.ensureLibrarySynced();
  if (seq !== NAVIGATION_SEQ) return;
  const canonicalCourseId = EM_DB.resolveCourseId(SLUG, COURSE_ID);
  const canonicalSlug = EM_DB.resolveSubjectSlug(SLUG);
  if (canonicalSlug !== SLUG || canonicalCourseId !== COURSE_ID) {
    SLUG = canonicalSlug;
    COURSE_ID = canonicalCourseId;
    const url = new URL(location.href);
    url.searchParams.set("slug", SLUG);
    url.searchParams.set("id", COURSE_ID);
    history.replaceState(history.state, "", url);
  }
  SIDEBAR = EM_COMMON.ensureSidebar("matiere", {
    reloadSubjects: reloadSidebarSubjects,
    onCourseSelect: (courseId, slug) => {
      navigateToCourse(courseId, slug, { tab: "contenu", historyMode: "push" });
    },
  });

  SUBJECT = await EM_DB.getSubject(SLUG);
  if (seq !== NAVIGATION_SEQ) return;
  if (!SUBJECT) { navigateOut("index.html"); return; }
  COURSE = SUBJECT.courses.find((c) => c.id === COURSE_ID);
  if (!COURSE) { navigateOut(`matiere.html?slug=${encodeURIComponent(SLUG)}`); return; }
  PROGRESS = await EM_DB.getProgress(SLUG, COURSE_ID);
  if (seq !== NAVIGATION_SEQ) return;

  EM_COMMON.initTabs();
  await renderHeader();
  if (seq !== NAVIGATION_SEQ) return;
  initRename();
  document.getElementById("done-btn").addEventListener("click", toggleDone);
  await renderLibraryContent();
  if (seq !== NAVIGATION_SEQ) return;
  initDeleteCourse();
  CONTENT_CTRL = initContentTab();
  RESUME_CTRL = initResumeTab();
  FLASHCARDS_CTRL = initFlashcardsTab();
  initTdsTab();
  TEST_CTRL = initTestTab();
  PRINT_CTRL = initPrintHooks();
  initAiModelTooltips();
}

function initAiModelTooltips() {
  if (!window.EM_AI || typeof window.EM_AI.describeActiveModel !== "function") return;
  const targets = [
    { id: "format-note-btn", task: "heavy", fallbackTitle: "Mettre en forme toute cette note avec l'IA (structure, Markdown et LaTeX)" },
    { id: "format-transcript-btn", task: "heavy", fallbackTitle: "Mettre en forme la transcription avec l'IA" },
    { id: "gen-resume-btn", task: "heavy", fallbackTitle: "Générer ou régénérer le résumé du cours avec l'IA" },
    { id: "gen-test-btn", task: "heavy", fallbackTitle: "Générer un nouveau test de maîtrise avec l'IA" },
  ];

  const updateButtonTitle = async (btn, task, fallbackTitle) => {
    if (!btn) return;
    const base = btn.dataset.baseTitle || btn.getAttribute("title") || fallbackTitle;
    if (!btn.dataset.baseTitle) btn.dataset.baseTitle = base;
    try {
      const info = await EM_AI.describeActiveModel(task);
      btn.title = `${base}\nModèle actif : ${info.label}`;
    } catch (_) {
      btn.title = base;
    }
  };

  for (const { id, task, fallbackTitle } of targets) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    updateButtonTitle(btn, task, fallbackTitle);
    const refresh = () => updateButtonTitle(btn, task, fallbackTitle);
    btn.addEventListener("mouseenter", refresh);
    btn.addEventListener("focus", refresh);
  }
}

function initPrintHooks() {
  if (!window.EM_EXPORT) return { destroy: () => {} };
  let nativePrintCleanup = null;

  const onBeforePrint = () => {
    if (document.body?.dataset?.printTarget) return;
    const resumePanel = document.getElementById("panel-resume");
    const contentPanel = document.getElementById("panel-contenu");

    if (resumePanel && resumePanel.classList.contains("active")) {
      const textEl = document.getElementById("resume-text");
      const renderEl = document.getElementById("resume-render");
      const raw = textEl ? textEl.value : "";
      if (!raw.trim()) return;
      const wasEditing = textEl.style.display !== "none";
      const session = EM_EXPORT.preparePrintSession({
        target: "resume",
        headerEl: document.getElementById("resume-print-header"),
        renderEl,
        markdown: raw,
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        generatedAt: PROGRESS?.resume?.generatedAt || null,
        ensurePreview: () => {
          EM_COMMON.renderAiText(renderEl, raw);
          renderEl.style.display = "";
          textEl.style.display = "none";
        },
        restoreEdit: wasEditing ? () => {
          renderEl.style.display = "none";
          textEl.style.display = "";
        } : null,
      });
      if (session.ok) nativePrintCleanup = session.cleanup;
      return;
    }

    if (contentPanel && contentPanel.classList.contains("active")) {
      const editorEl = document.getElementById("note-editor");
      const textEl = document.getElementById("note-text");
      const renderEl = document.getElementById("note-render");
      const titleInput = document.getElementById("note-title-input");
      const raw = textEl ? textEl.value : "";
      if (!editorEl || editorEl.style.display === "none" || !raw.trim()) return;
      const wasEditing = renderEl ? renderEl.style.display === "none" : false;
      const docTitle = (titleInput?.value || "").trim() || "Note sans titre";
      const session = EM_EXPORT.preparePrintSession({
        target: "note",
        headerEl: document.getElementById("note-print-header"),
        renderEl,
        markdown: raw,
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        docTitle,
        ensurePreview: () => showNotePreview(),
        restoreEdit: wasEditing ? () => showNoteEdit() : null,
      });
      if (session.ok) nativePrintCleanup = session.cleanup;
    }
  };

  const onAfterPrint = () => {
    if (typeof nativePrintCleanup === "function") {
      const fn = nativePrintCleanup;
      nativePrintCleanup = null;
      fn();
    }
  };

  window.addEventListener("beforeprint", onBeforePrint);
  window.addEventListener("afterprint", onAfterPrint);
  return {
    destroy: () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
      onAfterPrint();
    },
  };
}

async function onSamePageNavigate(url, { historyMode = "push" } = {}) {
  const slug = url.searchParams.get("slug");
  const id = url.searchParams.get("id");
  if (!slug || !id) { navigateOut("index.html"); return; }
  const tab = url.searchParams.get("tab") || "contenu";
  const note = url.searchParams.get("note") || null;
  await navigateToCourse(id, slug, { tab, note, historyMode });
}

function unmount() {
  NAVIGATION_SEQ++;
  TRANSCRIPTION_CTRL?.destroy?.();
  CONTENT_CTRL?.destroy?.();
  RESUME_CTRL?.destroy?.();
  closeFlashcardReview();
  PRINT_CTRL?.destroy?.();
  TRANSCRIPTION_CTRL = null;
  CONTENT_CTRL = null;
  RESUME_CTRL = null;
  FLASHCARDS_CTRL = null;
  TEST_CTRL = null;
  PRINT_CTRL = null;
  SIDEBAR = null;
  SUBJECT = null;
  COURSE = null;
  PROGRESS = null;
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("cours.html", { mount, unmount, beforeLeave, onSamePageNavigate });
} else {
  mount();
  window.addEventListener("popstate", () => {
    const slug = qsc("slug");
    const id = qsc("id");
    if (!slug || !id) { location.reload(); return; }
    const tab = qsc("tab") || "contenu";
    const note = qsc("note") || null;
    navigateToCourse(id, slug, { tab, note, historyMode: "none" });
  });
}
})();
