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
let ORAL_CTRL = null;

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
      : EM_COMMON.fileKindFromExt(att.name || att.file);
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

async function openViewerForAttachment(att) {
  if (!att) return;
  if (att.file && !att.data) {
    EM_COMMON.openLibraryFile(att.file, att.name, { slug: SLUG, courseId: COURSE_ID });
    return;
  }
  const kind = att.mime && att.mime.startsWith("image/") ? "image"
    : att.mime === "application/pdf" ? "pdf"
    : EM_COMMON.fileKindFromExt(att.name);
  const id = await EM_DB.putViewerTransfer({ name: att.name, mime: att.mime, data: att.data });
  const params = new URLSearchParams({ transferId: id, kind, name: att.name, slug: SLUG, cid: COURSE_ID });
  const readerUrl = `lecteur.html?${params.toString()}`;
  if (EM_COMMON.openInNewTabOrReader) {
    EM_COMMON.openInNewTabOrReader(readerUrl, readerUrl);
  } else {
    window.open(readerUrl, "_blank");
  }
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
        if (typeof EM_DB.replaceSourceFile === "function" && COURSE.libraryFile && !COURSE.missingLibraryFile) {
          const fileExt = file.name && file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase() : "";
          const srcExt = COURSE.libraryFile.includes(".") ? COURSE.libraryFile.slice(COURSE.libraryFile.lastIndexOf(".")).toLowerCase() : "";
          const equiv = (e) => (e === ".jpg" ? ".jpeg" : e);
          if (!srcExt || !fileExt || equiv(fileExt) === equiv(srcExt)) {
            const confirmed = confirm(
              `Remplacer le fichier source « ${COURSE.libraryFile} » par « ${file.name} » ?\n\n` +
              `Le fichier d’origine sera remplacé de façon atomique (sans copie .bak) puis réindexé automatiquement dans le RAG et la recherche.`
            );
            if (!confirmed) return;
            const res = await EM_DB.replaceSourceFile({
              relPath: COURSE.libraryFile,
              file,
              slug: SLUG,
              courseId: COURSE_ID,
            });
            await renderLibraryContent();
            const ragNote = res?.rag?.indexed
              ? ` (${res.rag.chunkCount} extrait${res.rag.chunkCount > 1 ? "s" : ""}${res.rag.embeddingStarted ? ", vectorisation en cours" : ""})`
              : res?.rag?.error
                ? ` (erreur RAG : ${res.rag.error})`
                : "";
            EM_COMMON.toast(`Source remplacée et réindexée ✅${ragNote}`);
            return;
          }
        }
        if (typeof EM_DB.uploadAttachment !== "function") {
          EM_COMMON.toast("⚠️ Serveur local requis pour enregistrer le fichier de remplacement.");
          return;
        }
        const uploaded = await EM_DB.uploadAttachment(SLUG, COURSE_ID, file);
        if (!uploaded || !uploaded.file) {
          EM_COMMON.toast("⚠️ Échec de l'enregistrement du fichier.");
          return;
        }
        const kind = EM_COMMON.fileKindFromExt(file.name || uploaded.file);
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
    if (labelEl) {
      labelEl.textContent = (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.())
        ? "📚 Support officiel (Cloud R2)"
        : "📚 Contenu officiel (depuis ton dossier local)";
    }
    const name = COURSE.libraryFile.split("/").pop();
    if (metaEl) metaEl.textContent = name;
    if (readBtn) {
      readBtn.style.display = "";
      const readUrl = EM_COMMON.resolveLibraryOpenUrl
        ? EM_COMMON.resolveLibraryOpenUrl(COURSE.libraryFile, COURSE.title, { slug: SLUG, courseId: COURSE_ID })
        : COURSE.libraryFile;
      if (readBtn.tagName === "A") {
        readBtn.href = readUrl;
        readBtn.target = "_blank";
        readBtn.rel = "noopener noreferrer";
        readBtn.setAttribute("data-no-spa", "true");
        readBtn.onclick = null;
      } else {
        readBtn.onclick = () => {
          EM_COMMON.openLibraryFile(COURSE.libraryFile, COURSE.title, { slug: SLUG, courseId: COURSE_ID });
        };
      }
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

/* ---------------- Onglet Contenu / Notes (délégué à cours-notes.js) ---------------- */
function refreshNotesList(selectedName) {
  return EM_COURS_NOTES.refreshNotesList(selectedName);
}
function showNotePreview(opts) {
  return EM_COURS_NOTES.showNotePreview(opts);
}
function showNoteEdit(opts) {
  return EM_COURS_NOTES.showNoteEdit(opts);
}
function initContentTab() {
  return EM_COURS_NOTES.initContentTab({
    getSubject: () => SUBJECT,
    getCourse: () => COURSE,
    getSlug: () => SLUG,
    getCourseId: () => COURSE_ID,
    getProgress: () => PROGRESS,
    getNavigationSeq: () => NAVIGATION_SEQ,
    qsc,
    openViewerForAttachment,
    base64ToBlobUrl,
    fileInputToAttachment,
    formatTranscriptWithAI,
    formatAiUsageSuffix,
    initTranscription: (dictCtx) => { TRANSCRIPTION_CTRL = EM_COURS_DICTATION.initTranscription({
      getSubject: () => SUBJECT,
      getCourse: () => COURSE,
      ...dictCtx,
    }); },
  });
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
  const { excludeNoteName = EM_COURS_NOTES.getCurrentNoteName(), ...rest } = options;
  return EM_COURS_DICTATION_FORMAT.formatTranscriptWithAI(rawText, {
    ...rest,
    subject: SUBJECT,
    course: COURSE,
    excludeNoteName,
  });
}


/* ---------------- Onglet Résumé ---------------- */

async function libraryContentBlocks() {
  if (!COURSE.libraryFile) return [];
  const block = await EM_COMMON.fetchLibraryFileBlock(COURSE.libraryFile, COURSE.libraryKind);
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

function closeFlashcardReview() {
  return EM_COURS_FLASHCARDS.closeFlashcardReview();
}
function initFlashcardsTab() {
  return EM_COURS_FLASHCARDS.initFlashcardsTab({
    getSubject: () => SUBJECT,
    getCourse: () => COURSE,
    getSlug: () => SLUG,
    getCourseId: () => COURSE_ID,
    getProgress: () => PROGRESS,
    courseContextBlocks,
  });
}

function initResumeTab() {
  const textEl = document.getElementById("resume-text");
  const renderEl = document.getElementById("resume-render");
  const toggleBtn = document.getElementById("toggle-resume-view-btn");
  let resumeSearchCtrl = null;

  const showPreview = ({ preserveScroll = false } = {}) => {
    const tools = window.EM_NOTE_TOOLS;
    const wasEditing = textEl && textEl.style.display !== "none";
    const anchor = (preserveScroll && wasEditing && tools)
      ? tools.captureTextareaAnchor(textEl)
      : null;
    const activeSearchRatio = resumeSearchCtrl?.getActiveRatio?.() ?? null;
    EM_COMMON.renderAiText(renderEl, textEl.value);
    renderEl.style.display = "";
    textEl.style.display = "none";
    toggleBtn.textContent = "✏️ Modifier";
    if (resumeSearchCtrl?.getQuery?.()) {
      resumeSearchCtrl.refresh({ scroll: false, preserveIndex: true, preferredRatio: activeSearchRatio });
    }
    if (preserveScroll && anchor && tools) {
      tools.applyScrollToPreview(renderEl, anchor);
    }
  };
  const showEdit = ({ preserveScroll = false } = {}) => {
    const tools = window.EM_NOTE_TOOLS;
    const wasPreview = renderEl && renderEl.style.display !== "none";
    const anchor = (preserveScroll && wasPreview && tools)
      ? tools.capturePreviewAnchor(renderEl)
      : null;
    const activeSearchRatio = resumeSearchCtrl?.getActiveRatio?.() ?? null;
    renderEl.style.display = "none";
    textEl.style.display = "";
    toggleBtn.textContent = "👁 Aperçu";
    if (resumeSearchCtrl?.getQuery?.()) {
      resumeSearchCtrl.refresh({ scroll: false, preserveIndex: true, preferredRatio: activeSearchRatio });
    }
    if (preserveScroll && anchor && tools) {
      tools.applyScrollToTextarea(textEl, anchor);
    }
  };
  toggleBtn.addEventListener("click", () => {
    if (textEl.style.display === "none") showEdit({ preserveScroll: true });
    else showPreview({ preserveScroll: true });
  });

  resumeSearchCtrl = window.EM_NOTE_TOOLS?.createNoteSearch?.({
    inputEl: document.getElementById("resume-search-input"),
    countEl: document.getElementById("resume-search-count"),
    prevBtn: document.getElementById("resume-search-prev-btn"),
    nextBtn: document.getElementById("resume-search-next-btn"),
    clearBtn: document.getElementById("resume-search-clear-btn"),
    scopeEl: document.getElementById("panel-resume"),
    getMode: () => (renderEl?.style.display !== "none" ? "preview" : "edit"),
    getPreviewEl: () => renderEl,
    getTextarea: () => textEl,
    getRawText: () => textEl?.value || "",
    isVisible: () => Boolean(document.getElementById("panel-resume")?.classList.contains("active")),
  }) || null;
  textEl?.addEventListener("input", () => {
    if (resumeSearchCtrl?.getQuery?.()) resumeSearchCtrl.refresh({ scroll: false, preserveIndex: true });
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

  const syncResumeBtnState = () => {
    const btn = document.getElementById("gen-resume-btn");
    if (!btn || btn.disabled) return;
    const hasResume = Boolean((PROGRESS?.resume?.text || textEl.value || "").trim());
    const when = EM_COMMON.formatAiDate?.(PROGRESS?.resume?.generatedAt) || "";
    EM_COMMON.setAiActionButtonState?.(btn, {
      state: hasResume ? "done" : "idle",
      label: hasResume ? "✓ Résumé généré · Régénérer" : "🤖 Générer avec l'IA",
      stateNote: hasResume
        ? (when ? `Déjà généré le ${when}` : "Un résumé existe déjà pour ce cours")
        : "",
    });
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
    syncResumeBtnState();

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
            syncResumeBtnState();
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
    if (!autosaveTimer && !hasUnsavedInput) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    await doSaveResume();
  };
  const onResumePageLeave = () => {
    flushPendingSave().catch(() => {});
  };
  const onResumeVisibilityChange = () => {
    if (document.visibilityState === "hidden") onResumePageLeave();
  };
  window.addEventListener("pagehide", onResumePageLeave);
  window.addEventListener("beforeunload", onResumePageLeave);
  document.addEventListener("visibilitychange", onResumeVisibilityChange);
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

  const triggerGenerateResume = async ({ skipConfirm = false } = {}) => {
    const btn = document.getElementById("gen-resume-btn");
    if (!btn || btn.disabled) return;
    const existingResumeText = (PROGRESS?.resume?.text || textEl.value || "").trim();
    if (!skipConfirm && existingResumeText) {
      const when = EM_COMMON.formatAiDate?.(PROGRESS?.resume?.generatedAt);
      const whenTxt = when ? ` (généré le ${when})` : "";
      if (!EM_COMMON.confirmAiRerun?.(`Un résumé existe déjà pour ce cours${whenTxt}.\nLe régénérer avec l’IA remplacera le texte actuel et consommera des tokens. Continuer ?`)) {
        return;
      }
    }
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
          (EM_COMMON.READER_FORMAT_INSTRUCTION || EM_COMMON.LATEX_INSTRUCTION),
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
        document.getElementById("retry-resume-btn")?.addEventListener("click", () => triggerGenerateResume({ skipConfirm: true }));
      }
      EM_COMMON.toast("Erreur : " + err.message, 5000);
    } finally {
      btn.disabled = false;
      syncResumeBtnState();
    }
  };

  document.getElementById("gen-resume-btn").addEventListener("click", () => triggerGenerateResume());
  const destroy = () => {
    window.removeEventListener("pagehide", onResumePageLeave);
    window.removeEventListener("beforeunload", onResumePageLeave);
    document.removeEventListener("visibilitychange", onResumeVisibilityChange);
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    resumeSearchCtrl?.destroy?.();
    resumeSearchCtrl = null;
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
              <a class="btn sm ghost" href="${EM_COMMON.escapeHtml(EM_COMMON.resolveLibraryOpenUrl ? EM_COMMON.resolveLibraryOpenUrl(slot.statementLibraryFile, undefined, { slug: SLUG, courseId: COURSE_ID }) : slot.statementLibraryFile)}" target="_blank" rel="noopener noreferrer" data-no-spa="true">▶ Lire</a>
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
        <button class="btn ${slot.correction ? "is-ai-done" : "primary"} sm" data-correct="${i}" data-ai-state="${slot.correction ? "done" : "idle"}" ${slot.submission ? "" : "disabled"} title="${slot.correction ? `Déjà corrigé le ${EM_COMMON.escapeHtml(EM_COMMON.formatAiDate?.(slot.correction.date) || "")}` : "Corriger cette réponse de TD avec l'IA"}">${slot.correction ? "✓ Corrigé · Recorriger" : "🤖 Corriger avec l'IA"}</button>
      </div>
      ${slot.correction ? `<div class="correction-box markdown-body" data-correction-text="${i}"></div>
        <div style="font-size:11px; color:var(--muted); margin-top:4px;">Corrigé le ${new Date(slot.correction.date).toLocaleString("fr-FR")}</div>` : ""}
    </div>
  `).join("");

  box.querySelectorAll("[data-correction-text]").forEach((el) => {
    const i = Number(el.dataset.correctionText);
    EM_COMMON.renderAiText(el, PROGRESS.tds[i].correction.text);
  });

  box.querySelectorAll("[data-statement]").forEach((inp) => {
    EM_COMMON.initFileDropzone?.(inp, { compact: true });
    inp.addEventListener("change", async (e) => {
      const i = Number(inp.dataset.statement);
      const f = e.target.files[0]; if (!f) return;
      PROGRESS.tds[i].statement = await fileInputToAttachment(f);
      await EM_DB.saveProgress(PROGRESS);
      renderTdSlots();
    });
  });
  box.querySelectorAll("[data-submission]").forEach((inp) => {
    EM_COMMON.initFileDropzone?.(inp, { compact: true });
    inp.addEventListener("change", async (e) => {
      const i = Number(inp.dataset.submission);
      const f = e.target.files[0]; if (!f) return;
      PROGRESS.tds[i].submission = await fileInputToAttachment(f);
      await EM_DB.saveProgress(PROGRESS);
      renderTdSlots();
    });
  });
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

async function correctTd(i, { skipConfirm = false } = {}) {
  const targetProgress = PROGRESS;
  const targetSlug = SLUG;
  const targetCourseId = COURSE_ID;
  const slot = targetProgress.tds[i];
  if (!slot?.submission) return;
  if (!skipConfirm && slot.correction) {
    const when = EM_COMMON.formatAiDate?.(slot.correction.date);
    const whenTxt = when ? ` le ${when}` : "";
    if (!EM_COMMON.confirmAiRerun?.(`Le TD ${i + 1} a déjà été corrigé${whenTxt}.\nRelancer une correction IA consommera des tokens. Continuer ?`)) {
      return;
    }
  }
  const blocks = [];
  blocks.push({ type: "text", text: "Voici l'énoncé du TD (si fourni) puis la réponse de l'étudiant à corriger." });
  if (slot.statementLibraryFile) {
    const block = await EM_COMMON.fetchLibraryFileBlock(slot.statementLibraryFile, slot.statementLibraryKind, "Énoncé du TD");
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
        `Réponds en français. ` +
        (EM_COMMON.READER_FORMAT_INSTRUCTION || EM_COMMON.LATEX_INSTRUCTION),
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
      btn.disabled = false;
      btn.textContent = slot.correction ? "✓ Corrigé · Recorriger" : "🤖 Corriger avec l'IA";
      if (slotCard) {
        const errHtml = `
          <div class="error-banner" data-td-error="${i}" style="margin-top:10px;">
            <div class="error-banner-text">⚠️ Échec de la correction : ${EM_COMMON.escapeHtml(err.message)}</div>
            <button class="retry-action-btn" data-retry-td="${i}">🔄 Réessayer la correction</button>
          </div>
        `;
        slotCard.insertAdjacentHTML("beforeend", errHtml);
        slotCard.querySelector(`[data-retry-td="${i}"]`)?.addEventListener("click", () => correctTd(i, { skipConfirm: true }));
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

async function renderDiagnosticBox(allAttemptsForCourse = null) {
  const box = document.getElementById("quiz-diagnostic-box");
  if (!box || !window.EM_STATS?.collectMistakes) return;
  const attempts = allAttemptsForCourse || (await EM_DB.DB.getAll("attempts")).filter((a) => a.slug === SLUG && a.courseId === COURSE_ID);
  const mistakes = EM_STATS.collectMistakes(attempts, { slug: SLUG, courseId: COURSE_ID });
  const recurring = mistakes.filter((m) => m.count >= 2);
  const savedLessons = Array.isArray(PROGRESS?.microLessons) ? PROGRESS.microLessons : [];

  if (!mistakes.length && !savedLessons.length) {
    box.style.display = "none";
    box.innerHTML = "";
    return;
  }

  const escape = EM_COMMON.escapeHtml;
  const targetList = recurring.length ? recurring : mistakes.slice(0, 4);
  const heading = recurring.length
    ? `🩺 Diagnostic : ${recurring.length} confusion(s) récurrente(s)`
    : `🩺 Diagnostic : ${mistakes.length} erreur(s) à consolider`;

  box.style.display = "";
  box.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap;">
      <div>
        <h3 style="font-size:14px; margin:0;">${heading}</h3>
        <div class="desc" style="margin-top:4px;">Analyse locale de l'historique (hors ligne, ne modifie ni ton score ni le résumé principal).</div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="btn sm ghost" id="diag-open-cards-btn">🃏 Voir les cartes</button>
        ${mistakes.length && window.EM_QUIZ_DIAGNOSTIC ? `<button type="button" class="btn primary sm" id="diag-gen-lesson-btn">✨ Micro-leçon + cartes</button>` : ""}
      </div>
    </div>
    ${targetList.length ? `<ul class="diag-list">${targetList.map((m) => `
      <li class="diag-item">
        <div class="diag-item-head">
          <span class="diag-badge${m.count >= 2 ? " is-recurring" : ""}">${m.count}×</span>
          <span class="diag-question">${escape(m.question)}</span>
        </div>
        <div class="diag-confusion">${escape(m.confusionLabel)}</div>
      </li>`).join("")}</ul>` : ""}
    ${savedLessons.length ? `<div class="diag-lessons-wrap">
      <div style="font-size:12px; font-weight:600; color:var(--muted); margin:10px 0 6px;">Micro-leçons générées (${savedLessons.length})</div>
      ${savedLessons.slice(0, 4).map((l, idx) => `
        <details class="diag-lesson-details">
          <summary>${escape(l.title || "Micro-leçon")} <span style="color:var(--muted); font-weight:400;">· ${escape(new Date(l.createdAt || Date.now()).toLocaleDateString("fr-FR"))}${l.cardCount ? ` · ${l.cardCount} carte(s)` : ""}</span></summary>
          <div class="markdown-body diag-lesson-body" data-diag-lesson-idx="${idx}"></div>
        </details>`).join("")}
    </div>` : ""}
  `;

  if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(box);
  box.querySelectorAll("[data-diag-lesson-idx]").forEach((el) => {
    const idx = Number(el.dataset.diagLessonIdx);
    const lesson = savedLessons[idx];
    if (lesson?.markdown) EM_COMMON.renderAiText(el, lesson.markdown);
  });
  box.querySelector("#diag-open-cards-btn")?.addEventListener("click", () => {
    EM_COMMON.activateTab("cartes", { updateUrl: true });
  });
  box.querySelector("#diag-gen-lesson-btn")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = "Génération…";
    try {
      const lesson = await EM_QUIZ_DIAGNOSTIC.generateMicroLesson({
        slug: SLUG,
        courseId: COURSE_ID,
        subjectName: SUBJECT?.name || "",
        courseTitle: COURSE?.title || "",
        confusions: targetList,
      });
      const saved = await EM_QUIZ_DIAGNOSTIC.saveMicroLessonAndCards({
        slug: SLUG,
        courseId: COURSE_ID,
        lesson,
        progress: PROGRESS,
      });
      FLASHCARDS_CTRL?.renderList?.();
      await renderDiagnosticBox();
      EM_COMMON.toast(`Micro-leçon créée ✅ (${saved.savedCards.length} carte(s) ciblée(s) ajoutée(s))`, 4500);
    } catch (err) {
      EM_COMMON.toast(`Erreur micro-leçon : ${err.message}`, 5000);
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = "✨ Micro-leçon + cartes";
      }
    }
  });
}

async function renderAttemptsList() {
  const all = (await EM_DB.DB.getAll("attempts")).filter((a) => a.slug === SLUG && a.courseId === COURSE_ID);
  all.sort((a, b) => new Date(b.date) - new Date(a.date));
  const box = document.getElementById("attempts-list");
  if (!all.length) {
    box.innerHTML = `<span style="color:var(--muted); font-size:12.5px;">Aucune tentative pour l'instant.</span>`;
    await renderDiagnosticBox(all);
    return;
  }
  box.innerHTML = "";
  all.forEach((attempt) => {
    const details = document.createElement("details");
    details.className = "quiz-attempt";
    const escape = EM_COMMON.escapeHtml;
    const isOral = Boolean(window.EM_QUIZ?.isOralAttempt?.(attempt));
    const percent = attempt.total > 0 ? Math.round((attempt.score / attempt.total) * 100) : 0;
    const typeBadge = isOral ? `<span class="attempt-type-badge is-oral">🎙 Oral</span> ` : "";
    const actionText = isOral ? "Voir le retour oral" : (EM_QUIZ.hasReview(attempt) ? "Voir le corrigé" : "Questions non archivées");
    details.innerHTML = `<summary>
      <span class="quiz-attempt-date">${typeBadge}${escape(new Date(attempt.date).toLocaleString("fr-FR"))}</span>
      <span class="quiz-attempt-score"><b>${escape(percent)}%</b> (${escape(attempt.score)}/${escape(attempt.total)})</span>
      <span class="quiz-attempt-action">${actionText}</span>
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
  await renderDiagnosticBox(all);
}

function initTestTab() {
  let latestSavedTest = null;
  const syncTestBtnState = () => {
    const btn = document.getElementById("gen-test-btn");
    if (!btn || btn.disabled) return;
    const hasTest = Boolean(latestSavedTest && Array.isArray(latestSavedTest.questions) && latestSavedTest.questions.length);
    const when = EM_COMMON.formatAiDate?.(latestSavedTest?.createdAt || latestSavedTest?.date) || "";
    EM_COMMON.setAiActionButtonState?.(btn, {
      state: hasTest ? "done" : "idle",
      label: hasTest ? "✓ Test généré · Régénérer" : "🤖 Générer un nouveau test",
      stateNote: hasTest
        ? (when ? `Dernier test généré le ${when}` : "Un test existe déjà pour ce cours")
        : "",
    });
  };

  const reloadForCourse = async (seq = NAVIGATION_SEQ) => {
    latestSavedTest = null;
    const box = document.getElementById("quiz-box");
    if (box) box.innerHTML = "";
    syncTestBtnState();
    await renderAttemptsList();
    if (seq !== NAVIGATION_SEQ) return;
    const t = await EM_DB.getLatestTest(SLUG, COURSE_ID);
    if (seq !== NAVIGATION_SEQ) return;
    if (t && t.questions && t.questions.length) {
      latestSavedTest = t;
      renderQuiz({ questions: t.questions });
    }
    syncTestBtnState();
  };
  reloadForCourse(NAVIGATION_SEQ);

  const triggerGenerateTest = async ({ skipConfirm = false } = {}) => {
    const btn = document.getElementById("gen-test-btn");
    if (!btn || btn.disabled) return;
    const hasTest = Boolean(latestSavedTest && Array.isArray(latestSavedTest.questions) && latestSavedTest.questions.length);
    if (!skipConfirm && hasTest) {
      const when = EM_COMMON.formatAiDate?.(latestSavedTest?.createdAt || latestSavedTest?.date);
      const whenTxt = when ? ` (le ${when})` : "";
      if (!EM_COMMON.confirmAiRerun?.(`Un test existe déjà pour ce cours${whenTxt}.\nGénérer un nouveau test consommera des tokens IA et remplacera le test affiché. Continuer ?`)) {
        return;
      }
    }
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
      const saved = await EM_DB.saveTest(targetSlug, targetCourseId, quiz.questions);
      if (SLUG === targetSlug && COURSE_ID === targetCourseId) {
        latestSavedTest = saved || { questions: quiz.questions, createdAt: new Date().toISOString() };
        renderQuiz(quiz);
      }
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
          document.getElementById("retry-quiz-btn")?.addEventListener("click", () => triggerGenerateTest({ skipConfirm: true }));
        }
      }
    } finally {
      btn.disabled = false;
      syncTestBtnState();
      if (activeSubmit?.isConnected) activeSubmit.disabled = false;
      if (retryBtn?.isConnected) retryBtn.disabled = false;
    }
  };

  document.getElementById("gen-test-btn").addEventListener("click", () => triggerGenerateTest());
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
  ORAL_CTRL?.resetForCourse?.();
  renderTdSlots();
  await TEST_CTRL?.reloadForCourse(seq);
  if (seq !== NAVIGATION_SEQ) return;

  window.scrollTo?.({ top: 0 });
  document.dispatchEvent(new CustomEvent("em:coursechange", { detail: { slug: SLUG, courseId: COURSE_ID } }));
}

async function beforeLeave() {
  await CONTENT_CTRL?.flushPendingNoteSave();
  await ORAL_CTRL?.flushPendingQueueSave?.();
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
  ORAL_CTRL = window.EM_COURS_ORAL?.initOralTab?.({
    getSubject: () => SUBJECT,
    getCourse: () => COURSE,
    getSlug: () => SLUG,
    getCourseId: () => COURSE_ID,
    getProgress: () => PROGRESS,
    onAttemptSaved: () => { renderAttemptsList().catch(() => {}); },
  }) || null;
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
      btn.dataset.aiModelLabel = info.label;
      const parts = [base];
      if (btn.dataset.aiStateNote) parts.push(btn.dataset.aiStateNote);
      parts.push(`Modèle actif : ${info.label}`);
      btn.title = parts.join("\n");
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
          window.EM_NOTE_TOOLS?.clearPreviewHighlights?.(renderEl);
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
        ensurePreview: () => {
          showNotePreview({ preserveScroll: true });
          window.EM_NOTE_TOOLS?.clearPreviewHighlights?.(renderEl);
        },
        restoreEdit: wasEditing ? () => showNoteEdit({ preserveScroll: true }) : null,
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
  ORAL_CTRL?.destroy?.();
  closeFlashcardReview();
  PRINT_CTRL?.destroy?.();
  TRANSCRIPTION_CTRL = null;
  CONTENT_CTRL = null;
  RESUME_CTRL = null;
  FLASHCARDS_CTRL = null;
  ORAL_CTRL = null;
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
