/* ============================================================
   EducMaths — Onglet Contenu (notes .md, pièces jointes, formatage IA)
   Module extrait de js/app-cours.js (window.EM_COURS_NOTES).
   ============================================================ */

(function (global) {
let activeCtx = null;
const getSubject = () => activeCtx?.getSubject?.();
const getCourse = () => activeCtx?.getCourse?.();
const getSlug = () => activeCtx?.getSlug?.();
const getCourseId = () => activeCtx?.getCourseId?.();
const getProgress = () => activeCtx?.getProgress?.();
const getNavigationSeq = () => activeCtx?.getNavigationSeq?.() ?? 0;
const qsc = (name) => activeCtx?.qsc?.(name) ?? null;
const openViewerForAttachment = (att) => activeCtx.openViewerForAttachment(att);
const base64ToBlobUrl = (b64, mime) => activeCtx.base64ToBlobUrl(b64, mime);
const fileInputToAttachment = (file) => activeCtx.fileInputToAttachment(file);
const formatTranscriptWithAI = (text, opts) => activeCtx.formatTranscriptWithAI(text, opts);
const formatAiUsageSuffix = (meta) => activeCtx.formatAiUsageSuffix(meta);

/* ---------------- Onglet Contenu ---------------- */

function renderAttachments() {
  const box = document.getElementById("attach-list");
  if (!box) return;
  const atts = getProgress().content.attachments || [];
  if (!atts.length) { box.innerHTML = `<span style="color:var(--muted); font-size:12.5px;">Aucune pièce jointe.</span>`; return; }
  box.innerHTML = atts.map((att, i) => {
    const directHref = (att.file && !att.data && EM_COMMON.resolveLibraryOpenUrl)
      ? EM_COMMON.resolveLibraryOpenUrl(att.file, att.name)
      : "";
    const readEl = directHref
      ? `<a class="btn sm ghost" href="${EM_COMMON.escapeHtml(directHref)}" target="_blank" rel="noopener noreferrer" data-no-spa="true">▶ Lire</a>`
      : `<button class="btn sm ghost" data-preview="${i}">▶ Lire</button>`;
    return `
    <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-bottom:1px solid var(--border); font-size:12.5px;">
      <span>📎 ${EM_COMMON.escapeHtml(att.name)}</span>
      <span>
        ${readEl}
        <button class="btn sm ghost" data-dl="${i}">Télécharger</button>
        <button class="btn sm danger" data-rm="${i}">Suppr.</button>
      </span>
    </div>
  `;
  }).join("");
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
    await EM_DB.saveProgress(getProgress());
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
let noteSearchCtrl = null;
let saveCurrentNoteFn = null;
let clearNoteFormatUndoFn = null;
let syncFormatNoteBtnFn = null;
let lastSavedNoteText = "";
let lastSavedNoteTitle = "";

const NOTE_FORMAT_HISTORY_KEY = "ai_format_history";
const NOTE_FORMAT_HISTORY_MAX = 300;
let noteFormatHistoryCache = null;

function noteFormatKey(slug, courseId, noteName) {
  if (!slug || !courseId || !noteName) return "";
  return `${slug}::${courseId}::${noteName}`;
}

async function loadNoteFormatHistory() {
  if (noteFormatHistoryCache) return noteFormatHistoryCache;
  try {
    const raw = await EM_DB.getSetting(NOTE_FORMAT_HISTORY_KEY, {});
    noteFormatHistoryCache = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch (_) {
    noteFormatHistoryCache = {};
  }
  return noteFormatHistoryCache;
}

async function saveNoteFormatEntry(slug, courseId, noteName, text) {
  const key = noteFormatKey(slug, courseId, noteName);
  if (!key || typeof EM_COMMON.hashAiText !== "function") return null;
  const map = await loadNoteFormatHistory();
  const entry = { formattedAt: new Date().toISOString(), hash: EM_COMMON.hashAiText(text) };
  map[key] = entry;
  const keys = Object.keys(map);
  if (keys.length > NOTE_FORMAT_HISTORY_MAX) {
    keys
      .sort((a, b) => String(map[a]?.formattedAt || "").localeCompare(String(map[b]?.formattedAt || "")))
      .slice(0, keys.length - NOTE_FORMAT_HISTORY_MAX)
      .forEach((k) => { delete map[k]; });
  }
  try {
    await EM_DB.setSetting(NOTE_FORMAT_HISTORY_KEY, map);
  } catch (_) { /* ignore */ }
  return entry;
}

async function clearNoteFormatEntry(slug, courseId, noteName) {
  const key = noteFormatKey(slug, courseId, noteName);
  if (!key) return;
  const map = await loadNoteFormatHistory();
  if (key in map) {
    delete map[key];
    try {
      await EM_DB.setSetting(NOTE_FORMAT_HISTORY_KEY, map);
    } catch (_) { /* ignore */ }
  }
}

function getNoteFormatEntrySync(slug, courseId, noteName) {
  const key = noteFormatKey(slug, courseId, noteName);
  if (!key || !noteFormatHistoryCache) return null;
  return noteFormatHistoryCache[key] || null;
}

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
  lastSavedNoteText = "";
  lastSavedNoteTitle = "";
  if (editor) editor.style.display = "none";
  if (emptyState) emptyState.style.display = "";
  updateTranscriptTargetSelectLabel();
  syncFormatNoteBtnFn?.();
}

function lockNoteCardHeightBriefly() {
  const card = document.getElementById("note-card");
  if (!card || !card.getBoundingClientRect) return;
  const h = card.getBoundingClientRect().height;
  if (!h) return;
  card.style.minHeight = `${Math.ceil(h)}px`;
  setTimeout(() => { card.style.minHeight = ""; }, 260);
}

function showNotePreview({ preserveScroll = false } = {}) {
  const textEl = document.getElementById("note-text");
  const renderEl = document.getElementById("note-render");
  const editorSurface = document.getElementById("note-editor-surface");
  const toggleBtn = document.getElementById("toggle-note-view-btn");
  const tools = window.EM_NOTE_TOOLS;
  const wasEditing = editorSurface && editorSurface.style.display !== "none";
  const anchor = (preserveScroll && wasEditing && tools)
    ? tools.captureCodeMirrorAnchor(noteEditor)
    : null;
  const activeSearchRatio = noteSearchCtrl?.getActiveRatio?.() ?? null;

  if (preserveScroll) lockNoteCardHeightBriefly();
  EM_COMMON.renderAiText(renderEl, textEl.value);
  renderEl.style.display = "";
  if (editorSurface) editorSurface.style.display = "none";
  toggleBtn.textContent = "✏️ Modifier";

  if (noteSearchCtrl?.getQuery?.()) {
    noteSearchCtrl.refresh({ scroll: false, preserveIndex: true, preferredRatio: activeSearchRatio });
  }
  if (preserveScroll && anchor && tools) {
    tools.applyScrollToPreview(renderEl, anchor);
  } else if (!preserveScroll && renderEl) {
    renderEl.scrollTop = 0;
  }
}
function showNoteEdit({ preserveScroll = false } = {}) {
  const renderEl = document.getElementById("note-render");
  const editorSurface = document.getElementById("note-editor-surface");
  const toggleBtn = document.getElementById("toggle-note-view-btn");
  const tools = window.EM_NOTE_TOOLS;
  const wasPreview = renderEl && renderEl.style.display !== "none";
  const anchor = (preserveScroll && wasPreview && tools)
    ? tools.capturePreviewAnchor(renderEl)
    : null;
  const activeSearchRatio = noteSearchCtrl?.getActiveRatio?.() ?? null;

  if (preserveScroll) lockNoteCardHeightBriefly();
  if (editorSurface) editorSurface.style.display = "";
  renderEl.style.display = "none";
  noteEditor?.view?.requestMeasure?.();
  toggleBtn.textContent = "👁 Aperçu";

  if (noteSearchCtrl?.getQuery?.()) {
    noteSearchCtrl.refresh({ scroll: false, preserveIndex: true, preferredRatio: activeSearchRatio });
  }
  if (preserveScroll && anchor && tools) {
    tools.applyScrollToEditor(noteEditor, anchor, { flash: true });
  }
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
    notes = await EM_DB.listCourseNotes(getSubject().slug, getCourse().id);
  } catch (err) {
    listEl.innerHTML = `<div class="note-item-empty">⚠️ ${EM_COMMON.escapeHtml(err.message)}</div>`;
    return notes;
  }
  if (!notes.length) {
    const isCloud = Boolean(window.EM_CLOUD?.isEnabled?.());
    const itemLabel = activeCtx?.getItemLabel?.() || "ce cours";
    listEl.innerHTML = isCloud
      ? `<div class="note-item-empty">Aucune note pour ${EM_COMMON.escapeHtml(itemLabel)} pour l'instant. Clique sur "＋ Nouvelle note" pour commencer (synchronisé avec le cloud).</div>`
      : `<div class="note-item-empty">Aucune note pour ${EM_COMMON.escapeHtml(itemLabel)} pour l'instant. Clique sur "＋ Nouvelle note", ou dépose directement un fichier .md dans data/notes/${EM_COMMON.escapeHtml(getSubject().slug)}/${EM_COMMON.escapeHtml(getCourse().id)}/ pour qu'il apparaisse ici.</div>`;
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

async function openNote(name, seq = getNavigationSeq()) {
  // La dictée reste indépendante de la note consultée : changer de note n'interrompt pas l'enregistrement.
  currentNoteName = name || null;
  clearNoteFormatUndoFn?.();
  const targetSlug = getSubject().slug;
  const targetCourseId = getCourse().id;
  const emptyState = document.getElementById("note-empty-state");
  const editor = document.getElementById("note-editor");
  const titleInput = document.getElementById("note-title-input");
  const textEl = document.getElementById("note-text");
  const metaEl = document.getElementById("note-autosave-meta");
  if (emptyState) emptyState.style.display = "none";
  editor.style.display = "";
  if (name) {
    const note = await EM_DB.readCourseNote(targetSlug, targetCourseId, name);
    if (seq !== getNavigationSeq() || getSlug() !== targetSlug || getCourseId() !== targetCourseId) return;
    titleInput.value = note.title;
    syncNoteEditor(note.text);
    lastSavedNoteTitle = note.title || "";
    lastSavedNoteText = note.text || "";
  } else {
    titleInput.value = "";
    syncNoteEditor("");
    lastSavedNoteTitle = "";
    lastSavedNoteText = "";
  }
  metaEl.textContent = "";
  if (textEl.value) showNotePreview(); else showNoteEdit();
  updateTranscriptTargetSelectLabel();
  await loadNoteFormatHistory();
  syncFormatNoteBtnFn?.();
  await refreshNotesList(currentNoteName);
  if (seq !== getNavigationSeq() || getSlug() !== targetSlug || getCourseId() !== targetCourseId) return;
  if (!name) titleInput.focus();
}

function initContentTab(ctx) {
  activeCtx = ctx;
  renderAttachments();
  ctx.initTranscription({ getCurrentNoteName: () => currentNoteName, updateTranscriptTargetSelectLabel, insertIntoTargetNote });

  noteEditor = new EnhancedMathEditor(document.getElementById("note-editor-surface"), {
    placeholder: "Commencez à écrire vos notes...",
    onUploadImage: (file) => EM_DB.uploadCourseNoteImage(getSubject().slug, getCourse().id, file),
    onChange: (content) => {
      const textEl = document.getElementById("note-text");
      if (textEl.value === content) return;
      textEl.value = content;
      textEl.dispatchEvent(new Event("input", { bubbles: true }));
    },
  });

  noteSearchCtrl?.destroy?.();
  noteSearchCtrl = window.EM_NOTE_TOOLS?.createNoteSearch?.({
    inputEl: document.getElementById("note-search-input"),
    countEl: document.getElementById("note-search-count"),
    prevBtn: document.getElementById("note-search-prev-btn"),
    nextBtn: document.getElementById("note-search-next-btn"),
    clearBtn: document.getElementById("note-search-clear-btn"),
    scopeEl: document.getElementById("note-editor"),
    getMode: () => (document.getElementById("note-render")?.style.display !== "none" ? "preview" : "edit"),
    getPreviewEl: () => document.getElementById("note-render"),
    getEditor: () => noteEditor,
    getRawText: () => document.getElementById("note-text")?.value || "",
    isVisible: () => {
      const editorEl = document.getElementById("note-editor");
      return Boolean(editorEl && editorEl.style.display !== "none" && editorEl.offsetParent !== null);
    },
  }) || null;

  const toggleBtn = document.getElementById("toggle-note-view-btn");
  toggleBtn.addEventListener("click", () => {
    if (document.getElementById("note-render").style.display !== "none") showNoteEdit({ preserveScroll: true });
    else showNotePreview({ preserveScroll: true });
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
        subjectName: getSubject()?.name || "",
        courseTitle: getCourse()?.title || "",
        docTitle,
        ensurePreview: () => {
          showNotePreview({ preserveScroll: true });
          window.EM_NOTE_TOOLS?.clearPreviewHighlights?.(renderEl);
        },
        restoreEdit: wasEditing ? () => showNoteEdit({ preserveScroll: true }) : null,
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
        subjectName: getSubject()?.name || "",
        courseTitle: getCourse()?.title || "",
        docTitle,
        kind: "note",
        ext: "md",
      });
      const markdown = EM_EXPORT.buildStandaloneMarkdown({
        kind: "note",
        subjectName: getSubject()?.name || "",
        courseTitle: getCourse()?.title || "",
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
  let saveInFlight = null;
  const autosaveMeta = document.getElementById("note-autosave-meta");
  const syncEditorToHiddenInput = () => {
    const textEl = document.getElementById("note-text");
    if (textEl && noteEditor) {
      const content = noteEditor.getContent();
      if (textEl.value !== content) textEl.value = content;
    }
  };
  const doSaveNote = async () => {
    if (saveInFlight) {
      await saveInFlight;
    }
    syncEditorToHiddenInput();
    const titleInput = document.getElementById("note-title-input");
    const textEl = document.getElementById("note-text");
    const targetSlug = getSubject()?.slug;
    const targetCourseId = getCourse()?.id;
    if (!targetSlug || !targetCourseId || !titleInput || !textEl) return;
    const targetNoteName = currentNoteName;
    const rawTitle = titleInput.value;
    const title = rawTitle.trim() || "Note sans titre";
    const text = textEl.value;
    const promise = EM_DB.saveCourseNote(targetSlug, targetCourseId, targetNoteName, title, text);
    saveInFlight = promise;
    try {
      const saved = await promise;
      if (getSlug() !== targetSlug || getCourseId() !== targetCourseId) return;
      currentNoteName = saved.name;
      titleInput.value = saved.title;
      lastSavedNoteTitle = saved.title || "";
      lastSavedNoteText = text;
      if (autosaveMeta) autosaveMeta.textContent = `Sauvegardé à ${new Date().toLocaleTimeString("fr-FR")}`;
      updateTranscriptTargetSelectLabel();
      await refreshNotesList(currentNoteName);
    } finally {
      if (saveInFlight === promise) saveInFlight = null;
    }
  };
  saveCurrentNoteFn = doSaveNote;
  const flushPendingNoteSave = async () => {
    syncEditorToHiddenInput();
    const editorEl = document.getElementById("note-editor");
    const titleInput = document.getElementById("note-title-input");
    const textEl = document.getElementById("note-text");
    const isEditorOpen = Boolean(editorEl && editorEl.style.display !== "none");
    const isDirty = isEditorOpen && Boolean(
      autosaveTimer ||
      (textEl && textEl.value !== lastSavedNoteText) ||
      (titleInput && titleInput.value !== lastSavedNoteTitle)
    );
    if (!isDirty) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    try { await doSaveNote(); } catch (err) { EM_COMMON.toast(`⚠️ ${err.message}`); }
  };
  const onPageLeave = () => {
    flushPendingNoteSave().catch(() => {});
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") onPageLeave();
  };
  window.addEventListener("pagehide", onPageLeave);
  window.addEventListener("beforeunload", onPageLeave);
  document.addEventListener("visibilitychange", onVisibilityChange);

  const NOTE_AUTOSAVE_DELAY_MS = 15000;
  document.getElementById("note-text").addEventListener("input", () => {
    clearTimeout(autosaveTimer);
    if (autosaveMeta) autosaveMeta.textContent = "Modifications non enregistrées (auto-save dans 15 s)…";
    if (noteSearchCtrl?.getQuery?.()) noteSearchCtrl.refresh({ scroll: false, preserveIndex: true });
    syncFormatNoteBtnFn?.();
    autosaveTimer = setTimeout(() => doSaveNote().catch((err) => EM_COMMON.toast(`⚠️ ${err.message}`)), NOTE_AUTOSAVE_DELAY_MS);
  });

  let isFormattingNote = false;
  let lastFormattedNoteBackup = null;
  clearNoteFormatUndoFn = () => {
    lastFormattedNoteBackup = null;
    const undoBtn = document.getElementById("undo-format-note-btn");
    if (undoBtn) undoBtn.style.display = "none";
  };

  syncFormatNoteBtnFn = () => {
    const btn = document.getElementById("format-note-btn");
    if (!btn || isFormattingNote) return;
    const textEl = document.getElementById("note-text");
    const entry = getNoteFormatEntrySync(getSlug(), getCourseId(), currentNoteName);
    if (!entry || !entry.formattedAt) {
      EM_COMMON.setAiActionButtonState?.(btn, {
        state: "idle",
        label: "✨ Mettre en forme IA",
        stateNote: "",
      });
      return;
    }
    const when = EM_COMMON.formatAiDate?.(entry.formattedAt) || "";
    const curHash = typeof EM_COMMON.hashAiText === "function" ? EM_COMMON.hashAiText(textEl?.value || "") : "";
    const unchanged = Boolean(entry.hash && curHash === entry.hash);
    EM_COMMON.setAiActionButtonState?.(btn, {
      state: unchanged ? "done" : "modified",
      label: unchanged ? "✓ Mis en forme · Refaire" : "↻ Remettre en forme IA",
      stateNote: when
        ? (unchanged ? `Déjà mis en forme le ${when}` : `Dernière mise en forme le ${when} (modifiée depuis)`)
        : (unchanged ? "Déjà mis en forme" : "Modifiée depuis la dernière mise en forme"),
    });
  };

  document.getElementById("save-note-btn").addEventListener("click", async () => {
    clearTimeout(autosaveTimer);
    try {
      await doSaveNote();
      EM_COMMON.toast("Note enregistrée ✅");
      if (document.getElementById("note-render").style.display === "none") showNotePreview({ preserveScroll: true });
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`);
    }
  });

  document.getElementById("undo-format-note-btn")?.addEventListener("click", async () => {
    if (!lastFormattedNoteBackup) return;
    if (
      getSlug() !== lastFormattedNoteBackup.slug ||
      getCourseId() !== lastFormattedNoteBackup.courseId ||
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
      await clearNoteFormatEntry(lastFormattedNoteBackup?.slug || getSlug(), lastFormattedNoteBackup?.courseId || getCourseId(), currentNoteName);
      await doSaveNote();
      syncFormatNoteBtnFn?.();
      if (document.getElementById("note-render").style.display !== "none") showNotePreview({ preserveScroll: true });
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

    await loadNoteFormatHistory();
    const existingFormat = getNoteFormatEntrySync(getSubject()?.slug, getCourse()?.id, currentNoteName);
    if (existingFormat && existingFormat.formattedAt) {
      const when = EM_COMMON.formatAiDate?.(existingFormat.formattedAt);
      const whenTxt = when ? ` le ${when}` : "";
      const curHash = typeof EM_COMMON.hashAiText === "function" ? EM_COMMON.hashAiText(textEl.value) : "";
      const unchanged = Boolean(existingFormat.hash && curHash === existingFormat.hash);
      const msg = unchanged
        ? `Cette note a déjà été mise en forme${whenTxt} et n’a pas été modifiée depuis.\nRelancer une mise en forme IA (consomme des tokens) ?`
        : `Cette note a déjà été mise en forme${whenTxt}.\nRelancer une mise en forme IA sur la version modifiée (consomme des tokens) ?`;
      if (!EM_COMMON.confirmAiRerun?.(msg)) return;
    }

    isFormattingNote = true;
    formatNoteBtn.disabled = true;
    formatNoteBtn.textContent = "Mise en forme…";
    clearNoteFormatUndoFn?.();

    const targetSlug = getSubject().slug;
    const targetCourseId = getCourse().id;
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
        getSlug() === targetSlug &&
        getCourseId() === targetCourseId &&
        currentNoteName === targetNoteName &&
        editorEl && editorEl.style.display !== "none"
      );

      if (sameActiveNote && textEl.value === originalText) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
        syncNoteEditor(formatted);
        await doSaveNote();
        await saveNoteFormatEntry(targetSlug, targetCourseId, currentNoteName, formatted);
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
        const savedCopy = await EM_DB.saveCourseNote(
          targetSlug,
          targetCourseId,
          null,
          `${targetTitle} (mise en forme IA)`,
          formatted,
        );
        if (savedCopy?.name) await saveNoteFormatEntry(targetSlug, targetCourseId, savedCopy.name, formatted);
        await refreshNotesList(currentNoteName);
        EM_COMMON.toast("Note modifiée pendant le traitement : version mise en forme enregistrée dans une nouvelle note ✅");
      } else {
        const savedBg = await EM_DB.saveCourseNote(
          targetSlug,
          targetCourseId,
          targetNoteName,
          targetTitle,
          formatted,
        );
        await saveNoteFormatEntry(targetSlug, targetCourseId, savedBg?.name || targetNoteName, formatted);
        if (getSlug() === targetSlug && getCourseId() === targetCourseId) {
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
      syncFormatNoteBtnFn?.();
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
      await EM_DB.deleteCourseNote(getSubject().slug, getCourse().id, currentNoteName);
      EM_COMMON.toast("Note supprimée ✅");
      currentNoteName = null;
      const remaining = await refreshNotesList(null);
      if (remaining && remaining.length) await openNote(remaining[0].name);
      else showEmptyNoteState();
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`);
    }
  });

  const reloadForCourse = async (seq = getNavigationSeq(), { preferredNoteName = null } = {}) => {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    clearNoteFormatUndoFn?.();
    showEmptyNoteState();
    renderAttachments();
    const notes = await refreshNotesList(null);
    if (seq !== getNavigationSeq()) return;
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
  reloadForCourse(getNavigationSeq(), { preferredNoteName: qsc("note") });

  const attachInput = document.getElementById("attach-input");
  if (attachInput) {
    EM_COMMON.initFileDropzone?.(attachInput, { hint: "PDF, images, TXT", compact: true });
    attachInput.addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      if (!getProgress().content.attachments) getProgress().content.attachments = [];
      for (const f of files) getProgress().content.attachments.push(await fileInputToAttachment(f));
      await EM_DB.saveProgress(getProgress());
      e.target.value = "";
      attachInput._emSyncDropzone?.();
      renderAttachments();
      EM_COMMON.toast("Pièce(s) jointe(s) ajoutée(s) ✅");
    });
  }

  const destroy = () => {
    window.removeEventListener("pagehide", onPageLeave);
    window.removeEventListener("beforeunload", onPageLeave);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    clearNoteFormatUndoFn = null;
    syncFormatNoteBtnFn = null;
    noteSearchCtrl?.destroy?.();
    noteSearchCtrl = null;
    if (noteEditor) {
      noteEditor.destroy?.();
      noteEditor = null;
    }
  };

  return { flushPendingNoteSave, reloadForCourse, openNoteByName: (name) => openNote(name, getNavigationSeq()), destroy };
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


global.EM_COURS_NOTES = {
  initContentTab,
  refreshNotesList,
  openNote,
  showNotePreview,
  showNoteEdit,
  showEmptyNoteState,
  updateTranscriptTargetSelectLabel,
  insertIntoTargetNote,
  getCurrentNoteName: () => currentNoteName,
};
})(window);
