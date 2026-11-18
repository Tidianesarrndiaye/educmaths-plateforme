/* ============================================================
   EducMaths — logique de la page Cours (contenu, résumé, TDs, test, terminé)
   ============================================================ */

function qsc(name) { return new URLSearchParams(location.search).get(name); }

let SLUG = qsc("slug");
let COURSE_ID = qsc("id");

let SUBJECT = null;
let COURSE = null;
let PROGRESS = null;

/* ---------------- Utilitaires blocs de contenu depuis pièce jointe stockée ---------------- */

function blockFromStoredAttachment(att) {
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
  const kind = att.mime && att.mime.startsWith("image/") ? "image"
    : att.mime === "application/pdf" ? "pdf"
    : fileKindFromExt(att.name);
  const id = await EM_DB.putViewerTransfer({ name: att.name, mime: att.mime, data: att.data });
  const params = new URLSearchParams({ transferId: id, kind, name: att.name, slug: SLUG, cid: COURSE_ID });
  window.open(`lecteur.html?${params.toString()}`, "_blank");
}

async function renderLibraryContent() {
  const card = document.getElementById("library-content-card");
  if (!COURSE.libraryFile) { card.style.display = "none"; return; }
  card.style.display = "block";
  const name = COURSE.libraryFile.split("/").pop();
  document.getElementById("library-content-meta").textContent = name;
  document.getElementById("library-content-read-btn").onclick = () => {
    EM_COMMON.openLibraryFile(COURSE.libraryFile, COURSE.title, { slug: SLUG, courseId: COURSE_ID });
  };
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
        location.href = `matiere.html?slug=${encodeURIComponent(SLUG)}`;
      });
    }
  });
  document.getElementById("remove-doc-cancel-btn").addEventListener("click", () => {
    document.getElementById("remove-doc-modal").style.display = "none";
  });
  const confirmRemoval = (exclude) => async () => {
    await EM_DB.removeLibraryCourse(SLUG, COURSE_ID, { exclude });
    location.href = `matiere.html?slug=${encodeURIComponent(SLUG)}`;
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
  const data = await EM_DB.fileToBase64(file);
  return { name: file.name, mime: file.type || "application/octet-stream", data, addedAt: new Date().toISOString() };
}

/* ---------------- Header ---------------- */

async function renderHeader() {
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
      document.getElementById("course-title").textContent = val;
      document.getElementById("bc-course").textContent = val;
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

function fmtNoteDate(iso) {
  try { return new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch (_) { return ""; }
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

async function openNote(name) {
  stopRecordingIfActive();
  currentNoteName = name || null;
  const editor = document.getElementById("note-editor");
  const titleInput = document.getElementById("note-title-input");
  const textEl = document.getElementById("note-text");
  const metaEl = document.getElementById("note-autosave-meta");
  editor.style.display = "";
  if (name) {
    const note = await EM_DB.readCourseNote(SUBJECT.slug, COURSE.id, name);
    titleInput.value = note.title;
    syncNoteEditor(note.text);
  } else {
    titleInput.value = "";
    syncNoteEditor("");
  }
  metaEl.textContent = "";
  if (textEl.value) showNotePreview(); else showNoteEdit();
  await refreshNotesList(currentNoteName);
  if (!name) titleInput.focus();
}

function initContentTab() {
  renderAttachments();
  refreshNotesList(null);
  initTranscription();

  noteEditor = new EnhancedMathEditor(document.getElementById("note-editor-surface"), {
    placeholder: "Commencez à écrire vos notes...",
    onChange: (content) => {
      const textEl = document.getElementById("note-text");
      if (textEl.value === content) return;
      textEl.value = content;
      textEl.dispatchEvent(new Event("input", { bubbles: true }));
    },
  });

  const toggleBtn = document.getElementById("toggle-note-view-btn");
  toggleBtn.addEventListener("click", () => {
    const textEl = document.getElementById("note-text");
    if (document.getElementById("note-render").style.display !== "none") showNoteEdit(); else showNotePreview();
  });

  document.getElementById("new-note-btn").addEventListener("click", () => openNote(null));

  let autosaveTimer = null;
  const autosaveMeta = document.getElementById("note-autosave-meta");
  const doSaveNote = async () => {
    const titleInput = document.getElementById("note-title-input");
    const textEl = document.getElementById("note-text");
    const title = titleInput.value.trim() || "Note sans titre";
    const saved = await EM_DB.saveCourseNote(SUBJECT.slug, COURSE.id, currentNoteName, title, textEl.value);
    currentNoteName = saved.name;
    titleInput.value = saved.title;
    if (autosaveMeta) autosaveMeta.textContent = `Sauvegardé à ${new Date().toLocaleTimeString("fr-FR")}`;
    await refreshNotesList(currentNoteName);
  };
  document.getElementById("note-text").addEventListener("input", () => {
    clearTimeout(autosaveTimer);
    if (autosaveMeta) autosaveMeta.textContent = "Frappe en cours…";
    autosaveTimer = setTimeout(() => doSaveNote().catch((err) => EM_COMMON.toast(`⚠️ ${err.message}`)), 900);
  });

  document.getElementById("save-note-btn").addEventListener("click", async () => {
    clearTimeout(autosaveTimer);
    try {
      await doSaveNote();
      EM_COMMON.toast("Note enregistrée ✅");
      const textEl = document.getElementById("note-text");
      if (textEl.style.display !== "none") showNotePreview();
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`);
    }
  });

  document.getElementById("delete-note-btn").addEventListener("click", async () => {
    stopRecordingIfActive();
    if (!currentNoteName) {
      document.getElementById("note-editor").style.display = "none";
      return;
    }
    try {
      await EM_DB.deleteCourseNote(SUBJECT.slug, COURSE.id, currentNoteName);
      EM_COMMON.toast("Note supprimée ✅");
      currentNoteName = null;
      document.getElementById("note-editor").style.display = "none";
      await refreshNotesList(null);
    } catch (err) {
      EM_COMMON.toast(`⚠️ ${err.message}`);
    }
  });

  document.getElementById("attach-input").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!PROGRESS.content.attachments) PROGRESS.content.attachments = [];
    for (const f of files) PROGRESS.content.attachments.push(await fileInputToAttachment(f));
    await EM_DB.saveProgress(PROGRESS);
    e.target.value = "";
    renderAttachments();
    EM_COMMON.toast("Pièce(s) jointe(s) ajoutée(s) ✅");
  });
}

/* ---------------- Transcription vocale des notes ----------------
   Deux étapes, comme demandé : 1) transcription locale (Web Speech API du
   navigateur, gratuite, sans clé API) pendant la dictée ; 2) mise en forme par
   l'IA (fournisseur configuré dans Réglages) qui reformule le texte brut dicté
   en note propre, en s'inspirant du STYLE des notes déjà prises par l'étudiant
   dans cette matière (quelques exemples envoyés comme référence de mise en forme). */

let speechRecognizer = null;
let isRecording = false;
let recordingShouldContinue = false;
let transcriptFinalText = "";
// Fin de phrase encore "provisoire" (non validée par le navigateur) : déjà affichée dans le brouillon,
// à conserver si la session se coupe avant validation (voir onend).
let pendingInterimText = "";
// Texte acquis avant le début de la session de reconnaissance en cours.
let sessionBaseText = "";
let restartAttemptsInARow = 0;
let recognitionStartedAt = 0;
// Erreurs qui signifient qu'il est inutile de relancer (permission refusée, pas de micro...) :
// tout le reste (réseau, silence, coupure "aborted"...) est transitoire et géré par le
// redémarrage automatique dans onend, pour que la dictée continue tant que l'utilisateur
// n'a pas cliqué sur "Arrêter".
const SPEECH_FATAL_ERRORS = new Set(["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"]);

/* ---------------- Filet de sécurité : brouillon de dictée sauvegardé en local ----------------
   Le brouillon (texte dicté pas encore inséré dans la note) ne vit qu'en mémoire JS tant qu'on
   n'a pas cliqué sur "Mettre en forme"/"Insérer le texte brut" : un rechargement de page avant
   ce clic le perdait entièrement, sans aucune copie nulle part (ni serveur, ni IndexedDB). On le
   sauvegarde donc en localStorage au fil de la dictée, par matière+cours, et on le restaure au
   chargement de la page s'il n'a jamais été inséré. */
function transcriptDraftStorageKey() {
  return `em_transcript_draft:${SUBJECT.slug}:${COURSE.id}`;
}
function persistTranscriptDraft(text) {
  try {
    if (text && text.trim()) {
      localStorage.setItem(transcriptDraftStorageKey(), JSON.stringify({ text: text.trim(), savedAt: Date.now() }));
    } else {
      localStorage.removeItem(transcriptDraftStorageKey());
    }
  } catch (_) { /* localStorage indisponible (navigation privée...) : tant pis, pas de filet */ }
}
function clearPersistedTranscriptDraft() {
  try { localStorage.removeItem(transcriptDraftStorageKey()); } catch (_) { /* ignore */ }
}
function readPersistedTranscriptDraft() {
  try {
    const raw = localStorage.getItem(transcriptDraftStorageKey());
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
}

// Sélectionne quelques notes existantes de la matière (autres que celle en cours
// d'édition) comme exemples de style pour l'IA — les plus récentes d'abord.
async function getStyleExampleNotes(maxCount = 3) {
  const candidates = [];
  for (const course of SUBJECT.courses) {
    let notes;
    try { notes = await EM_DB.listCourseNotes(SUBJECT.slug, course.id); } catch (_) { continue; }
    for (const n of notes) {
      if (course.id === COURSE.id && n.name === currentNoteName) continue;
      candidates.push({ ...n, courseId: course.id, courseTitle: course.title });
    }
  }
  candidates.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  const blocks = [];
  for (const candidate of candidates.slice(0, maxCount)) {
    try {
      const note = await EM_DB.readCourseNote(SUBJECT.slug, candidate.courseId, candidate.name);
      if (note.text && note.text.trim()) {
        blocks.push({
          type: "text",
          text: `Exemple de note existante de l'étudiant (style à reproduire), cours "${candidate.courseTitle}" — "${note.title}" :\n\n${note.text}`,
        });
      }
    } catch (_) { /* note illisible : on l'ignore simplement */ }
  }
  return blocks;
}

const TRANSCRIPT_FORMAT_CHUNK_SIZE = 10000;

function splitTranscriptForFormatting(text, maxChars = TRANSCRIPT_FORMAT_CHUNK_SIZE) {
  const chunks = [];
  let remaining = text.trim();
  while (remaining) {
    if (remaining.length <= maxChars) {
      chunks.push(remaining);
      break;
    }

    // Coupe de préférence entre deux phrases ou deux mots pour ne pas perdre
    // une formule ou une idée au milieu d'un bloc.
    const window = remaining.slice(0, maxChars + 1);
    const boundary = Math.max(
      window.lastIndexOf("\n\n"),
      window.lastIndexOf(". "),
      window.lastIndexOf("! "),
      window.lastIndexOf("? "),
      window.lastIndexOf(" "),
    );
    const cutAt = boundary > Math.floor(maxChars * 0.6) ? boundary : maxChars;
    chunks.push(remaining.slice(0, cutAt).trim());
    remaining = remaining.slice(cutAt).trim();
  }
  return chunks;
}

async function formatTranscriptWithAI(rawText) {
  const chunks = splitTranscriptForFormatting(rawText);
  const exampleBlocks = await getStyleExampleNotes(3);
  const formattedChunks = [];

  for (let i = 0; i < chunks.length; i++) {
    const styleInstruction = i === 0 && exampleBlocks.length
      ? `Reproduis fidèlement le style, le niveau de détail et la mise en forme des exemples de notes de l'étudiant fournis ci-dessous (titres, listes, mise en gras, usage du LaTeX).`
      : `Utilise une mise en forme claire et standard pour des notes de cours de maths ("## " pour les titres, "- " pour les listes, "**mot**" pour les termes clés).`;
    const contextBlocks = i === 0 ? exampleBlocks : [];
    const result = await EM_AI.callAI({
      system:
        `Tu aides un étudiant ingénieur (S7, École Centrale Casablanca) à transformer une transcription orale brute d'une dictée en note de cours propre. ` +
        `Matière : ${SUBJECT.name}. Cours : "${COURSE.title}". ` +
        `La transcription vient d'une reconnaissance vocale : ponctuation quasi absente, hésitations et répétitions orales, formules mathématiques dites à voix haute ` +
        `(ex. "x au carré", "intégrale de zéro à l'infini de f de x dx") à convertir en notation standard. ` +
        styleInstruction +
        ` N'invente et n'ajoute AUCUN contenu, résultat ou explication qui n'est pas dans la transcription : reformule et structure uniquement ce qui a été dicté. ` +
        `Réponds dans la langue de la transcription (français, anglais ou arabe ; si plusieurs, garde la langue dominante et ne traduis rien), uniquement avec la note reformulée, sans commentaire ni préambule. ` +
        EM_COMMON.LATEX_INSTRUCTION,
      messages: [{
        role: "user",
        content: [
          ...contextBlocks,
          { type: "text", text: `Transcription brute à mettre en forme${chunks.length > 1 ? ` (partie ${i + 1}/${chunks.length})` : ""} :\n\n${chunks[i]}` },
        ],
      }],
      maxTokens: 4000,
    });
    if (result.truncated) {
      const error = new Error(
        "La réponse de l'IA a été tronquée. Le brouillon original a été conservé ; " +
        "réessaie avec une transcription plus courte."
      );
      error.code = "TRANSCRIPT_FORMAT_TRUNCATED";
      throw error;
    }
    const formatted = (result.text || "").trim();
    if (!formatted) {
      throw new Error("L'IA n'a renvoyé aucun contenu. Le brouillon original a été conservé.");
    }
    formattedChunks.push(formatted);
  }

  return formattedChunks.join("\n\n");
}

function stopRecordingIfActive() {
  if (isRecording && speechRecognizer) {
    recordingShouldContinue = false;
    try { speechRecognizer.stop(); } catch (_) { /* déjà arrêté */ }
  }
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

function initTranscription() {
  const toggleBtn = document.getElementById("record-toggle-btn");
  const statusEl = document.getElementById("record-status");
  const draftEl = document.getElementById("transcript-draft");
  const formatBtn = document.getElementById("format-transcript-btn");
  const insertRawBtn = document.getElementById("insert-raw-transcript-btn");

  let restoredDraftAt = null;
  const savedDraft = readPersistedTranscriptDraft();
  if (savedDraft && savedDraft.text && savedDraft.text.trim()) {
    transcriptFinalText = savedDraft.text.trim() + " ";
    draftEl.value = savedDraft.text.trim();
    draftEl.style.display = "";
    draftEl.readOnly = false;
    formatBtn.style.display = "";
    insertRawBtn.style.display = "";
    restoredDraftAt = savedDraft.savedAt;
    statusEl.textContent = `📝 Brouillon de dictée restauré (non inséré, du ${new Date(savedDraft.savedAt).toLocaleString("fr-FR")}) — vérifie puis ajoute-le à la note.`;
  }

  // Corrections manuelles du brouillon restauré (ou fait après l'arrêt de la dictée) : on les persiste aussi.
  draftEl.addEventListener("input", () => {
    if (!draftEl.readOnly) persistTranscriptDraft(draftEl.value);
  });

  // Avertit avant de quitter/recharger la page tant qu'une dictée est en cours ou qu'un brouillon
  // n'a pas encore été inséré dans la note : c'est exactement la situation qui a fait perdre une
  // transcription complète par le passé (page rechargée avant le clic "Insérer").
  window.addEventListener("beforeunload", (e) => {
    if (isRecording || draftEl.value.trim()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  formatBtn.addEventListener("click", async () => {
    const raw = draftEl.value.trim();
    if (!raw) return;
    formatBtn.disabled = true;
    formatBtn.textContent = "Mise en forme...";
    try {
      const formatted = await formatTranscriptWithAI(raw);
      appendTextToNote(formatted);
      draftEl.value = "";
      draftEl.style.display = "none";
      formatBtn.style.display = "none";
      insertRawBtn.style.display = "none";
      statusEl.textContent = "";
      transcriptFinalText = "";
      clearPersistedTranscriptDraft();
      EM_COMMON.toast("Transcription mise en forme et ajoutée à la note ✅");
    } catch (err) {
      EM_COMMON.toast("Erreur : " + err.message, 5000);
    } finally {
      formatBtn.disabled = false;
      formatBtn.textContent = "✨ Mettre en forme et ajouter à la note";
    }
  });

  insertRawBtn.addEventListener("click", () => {
    const raw = draftEl.value.trim();
    if (!raw) return;
    appendTextToNote(raw);
    draftEl.value = "";
    draftEl.style.display = "none";
    formatBtn.style.display = "none";
    insertRawBtn.style.display = "none";
    statusEl.textContent = "";
    transcriptFinalText = "";
    clearPersistedTranscriptDraft();
    EM_COMMON.toast("Transcription brute ajoutée à la note ✅");
  });

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    toggleBtn.disabled = true;
    if (!restoredDraftAt) statusEl.textContent = "⚠️ Dictée vocale non supportée par ce navigateur (utilise Chrome ou Edge).";
    return;
  }

  speechRecognizer = new SR();
  // L'API Web Speech ne reconnaît qu'UNE langue à la fois : l'utilisateur choisit (FR/EN/AR) avant de dicter.
  const langSelect = document.getElementById("record-lang-select");
  try {
    const savedLang = localStorage.getItem("em_dictation_lang");
    if (langSelect && savedLang && [...langSelect.options].some((o) => o.value === savedLang)) langSelect.value = savedLang;
  } catch (_) { /* ignore */ }
  speechRecognizer.lang = langSelect ? langSelect.value : "fr-FR";
  if (langSelect) {
    langSelect.addEventListener("change", () => {
      speechRecognizer.lang = langSelect.value;
      try { localStorage.setItem("em_dictation_lang", langSelect.value); } catch (_) { /* ignore */ }
    });
  }
  speechRecognizer.continuous = true;
  speechRecognizer.interimResults = true;

  speechRecognizer.onresult = (e) => {
    restartAttemptsInARow = 0;
    // On reconstruit le texte de la session à partir de TOUS les résultats à chaque événement (et non
    // seulement à partir de e.resultIndex) : le navigateur révise ses hypothèses provisoires et peut
    // ré-émettre des résultats déjà reçus. L'ancien cumul incrémental supprimait des bouts de phrase
    // encore provisoires ou dupliquait des phrases validées.
    let sessionFinal = "";
    let interim = "";
    for (let i = 0; i < e.results.length; i++) {
      const transcript = e.results[i][0].transcript;
      if (e.results[i].isFinal) sessionFinal += transcript.trim() + " ";
      else interim += (interim ? " " : "") + transcript.trim();
    }
    transcriptFinalText = sessionBaseText + sessionFinal;
    pendingInterimText = interim;
    draftEl.value = (transcriptFinalText + interim).trim();
    draftEl.scrollTop = draftEl.scrollHeight;
    persistTranscriptDraft(draftEl.value);
  };
  // Fin de l'enregistrement côté interface (arrêt demandé, erreur fatale ou abandon après échecs répétés).
  const finishRecordingUi = () => {
    isRecording = false;
    draftEl.readOnly = false; // corrections manuelles possibles une fois la dictée terminée
    const ls = document.getElementById("record-lang-select");
    if (ls) ls.disabled = false;
    toggleBtn.textContent = "🎙 Démarrer la dictée";
    statusEl.classList.remove("recording");
    const hasText = transcriptFinalText.trim().length > 0;
    if (!statusEl.textContent.startsWith("⚠️")) statusEl.textContent = hasText ? "Dictée arrêtée." : "";
    formatBtn.style.display = hasText ? "" : "none";
    insertRawBtn.style.display = hasText ? "" : "none";
  };
  // Chaque session du navigateur repart de zéro (e.results vide) : on mémorise le texte déjà acquis.
  speechRecognizer.onstart = () => { recognitionStartedAt = Date.now(); sessionBaseText = transcriptFinalText; };
  // Le micro capte réellement : c'est le signal que l'on peut parler (les relances laissent un court trou).
  speechRecognizer.onaudiostart = () => { if (recordingShouldContinue) statusEl.textContent = "Enregistrement en cours…"; };
  speechRecognizer.onerror = (e) => {
    if (SPEECH_FATAL_ERRORS.has(e.error)) {
      recordingShouldContinue = false;
      statusEl.textContent = `⚠️ Erreur de reconnaissance vocale : ${e.error}`;
      statusEl.classList.remove("recording");
    }
    // Les autres erreurs ("no-speech", "network", "aborted"...) sont transitoires :
    // onend se déclenche juste après et se charge de relancer la dictée.
  };
  speechRecognizer.onend = () => {
    // Le navigateur coupe automatiquement la session après un silence ou une brève
    // coupure réseau : tant que l'utilisateur n'a pas cliqué sur "Arrêter", on relance
    // (avec un court délai pour éviter une erreur "already started") — le texte déjà
    // transcrit reste dans transcriptFinalText, donc rien n'est perdu.
    // Le texte encore provisoire, lui, ne serait jamais validé par le navigateur : il s'effacerait du
    // brouillon au résultat suivant. On le garde comme du texte validé.
    if (pendingInterimText.trim()) {
      transcriptFinalText += pendingInterimText.trim() + " ";
      pendingInterimText = "";
      draftEl.value = transcriptFinalText.trim();
      persistTranscriptDraft(draftEl.value);
    }
    if (recordingShouldContinue) {
      const sessionMs = Date.now() - recognitionStartedAt;
      // Une session qui a tenu quelques secondes (silence, limite de durée du navigateur) est une
      // coupure normale, pas un échec : seuls les échecs immédiats et répétés arrêtent la dictée.
      if (sessionMs >= 3000) restartAttemptsInARow = 0;
      restartAttemptsInARow++;
      if (restartAttemptsInARow <= 20) {
        statusEl.textContent = "🔄 Relance du micro…";
        // Relance immédiate : chaque instant d'attente est de la parole qui n'est pas captée.
        // Attente de 300 ms seulement si la session vient de s'arrêter aussitôt (échec en boucle).
        // Si le navigateur refuse encore de démarrer ("déjà démarré"), on réessaie vite au lieu
        // de laisser la dictée morte alors que l'écran affiche "Enregistrement en cours…".
        const restart = (retriesLeft) => {
          if (!recordingShouldContinue) return;
          try {
            speechRecognizer.start();
          } catch (_) {
            if (retriesLeft > 0) { setTimeout(() => restart(retriesLeft - 1), 100); return; }
            recordingShouldContinue = false;
            statusEl.textContent = "⚠️ Le micro n'a pas pu être relancé : clique sur « Démarrer la dictée » pour reprendre.";
            finishRecordingUi();
          }
        };
        if (sessionMs < 1000) setTimeout(() => restart(5), 300); else restart(5);
        return;
      }
      // Trop d'échecs de relance consécutifs (ex. connexion coupée en continu) :
      // on abandonne plutôt que de boucler indéfiniment en silence.
      recordingShouldContinue = false;
      statusEl.textContent = "⚠️ La dictée s'est interrompue plusieurs fois de suite (vérifie ta connexion) et a été arrêtée.";
    }
    finishRecordingUi();
  };

  toggleBtn.addEventListener("click", () => {
    if (!isRecording) {
      // Reprend à la suite du brouillon non inséré (éventuellement corrigé à la main) au lieu de l'effacer :
      // il n'est vidé que lorsqu'on l'ajoute à la note.
      transcriptFinalText = draftEl.value.trim() ? draftEl.value.trim() + " " : "";
      pendingInterimText = "";
      restartAttemptsInARow = 0;
      recognitionStartedAt = Date.now();
      // Pendant l'enregistrement le brouillon est réécrit à chaque résultat : toute frappe y serait écrasée.
      draftEl.readOnly = true;
      draftEl.style.display = "";
      formatBtn.style.display = "none";
      insertRawBtn.style.display = "none";
      recordingShouldContinue = true;
      isRecording = true;
      if (langSelect) langSelect.disabled = true; // changer de langue en cours d'enregistrement n'a pas d'effet
      toggleBtn.textContent = "⏹ Arrêter la dictée";
      statusEl.textContent = "Enregistrement en cours…";
      statusEl.classList.add("recording");
      try { speechRecognizer.start(); } catch (_) { /* déjà démarré */ }
    } else {
      recordingShouldContinue = false;
      statusEl.textContent = "Arrêt en cours…";
      speechRecognizer.stop();
    }
  });
}

/* ---------------- Onglet Résumé ---------------- */

// Convertit un fichier connecté depuis le dossier local (chemin relatif servi par le
// site) en bloc de contenu utilisable dans un appel IA — même logique pour le contenu
// officiel d'un cours et pour un énoncé de TD connecté.
async function fetchLibraryFileBlock(filePath, kind, label) {
  try {
    const res = await fetch(encodeURI(filePath));
    const blob = await res.blob();
    const resolvedKind = kind || fileKindFromExt(filePath);
    const name = filePath.split("/").pop();
    if (resolvedKind === "pdf" || resolvedKind === "image") {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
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
    blocks.push(blockFromStoredAttachment(att));
  }
  return markLastBlockCacheable(blocks);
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

  textEl.value = PROGRESS.resume.text || "";
  const metaEl = document.getElementById("resume-meta");
  metaEl.textContent = PROGRESS.resume.generatedAt
    ? `Généré le ${new Date(PROGRESS.resume.generatedAt).toLocaleString("fr-FR")}` : "";
  if (textEl.value) showPreview(); else showEdit();

  // Sauvegarde auto (debounce 800ms), même logique que pour les notes de cours : évite
  // de perdre une modification manuelle du résumé si l'onglet est rechargé/fermé avant
  // d'avoir cliqué "Enregistrer".
  let autosaveTimer = null;
  const doSaveResume = async () => {
    PROGRESS.resume.text = textEl.value;
    await EM_DB.saveProgress(PROGRESS);
    metaEl.textContent = `Sauvegardé automatiquement à ${new Date().toLocaleTimeString("fr-FR")}`;
  };
  textEl.addEventListener("input", () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(doSaveResume, 800);
  });

  document.getElementById("save-resume-btn").addEventListener("click", async () => {
    clearTimeout(autosaveTimer);
    PROGRESS.resume.text = textEl.value;
    await EM_DB.saveProgress(PROGRESS);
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
    const btn = document.getElementById("gen-resume-btn");
    btn.disabled = true; btn.textContent = "Génération...";
    try {
      const { text } = await EM_AI.callAI({
        system:
          `Tu es un professeur de mathématiques qui aide un étudiant ingénieur (S7, École Centrale Casablanca) à réviser. ` +
          `Matière : ${SUBJECT.name}. Cours : "${COURSE.title}". ` +
          `À partir du contenu fourni, rédige un résumé de révision clair et structuré (définitions clés, théorèmes/résultats importants, ` +
          `méthodes de résolution, pièges classiques). Réponds en français. ` +
          `Formatage : utilise "## " pour les titres de section, "- " pour les listes, "**mot**" pour les termes clés. ` +
          EM_COMMON.LATEX_INSTRUCTION,
        messages: [{ role: "user", content: [...blocks, { type: "text", text: "Génère le résumé de ce cours." }] }],
        maxTokens: 2000,
        cacheKey: `${SLUG}::${COURSE_ID}`,
      });
      textEl.value = text;
      PROGRESS.resume = { text, generatedAt: new Date().toISOString() };
      await EM_DB.saveProgress(PROGRESS);
      document.getElementById("resume-meta").textContent = `Généré le ${new Date().toLocaleString("fr-FR")}`;
      showPreview();
      EM_COMMON.toast("Résumé généré ✅");
    } catch (err) {
      const meta = document.getElementById("resume-meta");
      const errHtml = `
        <div class="error-banner" id="resume-error-banner">
          <div class="error-banner-text">⚠️ Échec de la génération : ${EM_COMMON.escapeHtml(err.message)}</div>
          <button class="retry-action-btn" id="retry-resume-btn">🔄 Réessayer la génération</button>
        </div>
      `;
      meta.insertAdjacentHTML("beforebegin", errHtml);
      document.getElementById("retry-resume-btn")?.addEventListener("click", triggerGenerateResume);
      EM_COMMON.toast("Erreur : " + err.message, 5000);
    } finally {
      btn.disabled = false; btn.textContent = "🤖 Générer / régénérer avec l'IA";
    }
  };

  document.getElementById("gen-resume-btn").addEventListener("click", triggerGenerateResume);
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
  const slot = PROGRESS.tds[i];
  if (!slot.submission) return;
  const blocks = [];
  blocks.push({ type: "text", text: "Voici l'énoncé du TD (si fourni) puis la réponse de l'étudiant à corriger." });
  if (slot.statementLibraryFile) {
    const block = await fetchLibraryFileBlock(slot.statementLibraryFile, slot.statementLibraryKind, "Énoncé du TD");
    // L'énoncé est réutilisé si l'étudiant se corrige plusieurs fois sur le même TD :
    // le marquer (lui, pas la réponse qui change) permet un cache hit partiel côté Claude.
    if (block) blocks.push({ ...block, cache_control: { type: "ephemeral" } });
  } else if (slot.statement) {
    blocks.push({ ...blockFromStoredAttachment(slot.statement), cache_control: { type: "ephemeral" } });
  }
  blocks.push(blockFromStoredAttachment(slot.submission));

  const btn = document.querySelector(`[data-correct="${i}"]`);
  btn.disabled = true; btn.textContent = "Correction en cours...";
  const slotCard = document.querySelector(`.td-slot[data-slot="${i}"]`);
  const existingErr = slotCard?.querySelector(`[data-td-error="${i}"]`);
  if (existingErr) existingErr.remove();

  try {
    const result = await EM_AI.callAI({
      system:
        `Tu es un enseignant qui corrige un TD de mathématiques pour un étudiant ingénieur (S7, École Centrale Casablanca). ` +
        `Matière : ${SUBJECT.name}. Cours : "${COURSE.title}". ` +
        `Corrige la réponse de l'étudiant comme le ferait un professeur : indique ce qui est correct, ce qui est faux ou incomplet et pourquoi, ` +
        `propose la méthode/solution correcte si besoin, et termine par une note indicative sur 20 (format "Note : X/20") ainsi que 2-3 conseils concrets. ` +
        `Réponds en français. Formatage : "## " pour les titres de section, "- " pour les listes, "**mot**" pour les termes clés. ` +
        EM_COMMON.LATEX_INSTRUCTION,
      messages: [{ role: "user", content: blocks }],
      maxTokens: 8000,
      cacheKey: `${SLUG}::${COURSE_ID}::td${i}`,
    });
    const text = result.truncated
      ? `${result.text}\n\n> La correction a atteint la limite de sortie du modèle. Demande « continue à partir de la dernière section » pour poursuivre.`
      : result.text;
    slot.correction = { text, date: new Date().toISOString() };
    await EM_DB.saveProgress(PROGRESS);
    renderTdSlots();
    EM_COMMON.toast("TD corrigé ✅");
  } catch (err) {
    EM_COMMON.toast("Erreur : " + err.message, 5000);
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
  renderAttemptsList();
  EM_DB.getLatestTest(SLUG, COURSE_ID).then((t) => {
    if (t && t.questions && t.questions.length) renderQuiz({ questions: t.questions });
  });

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

    try {
      const contentBlocks = await courseContextBlocks();
      const promptText = contentBlocks.length
        ? "Génère le test à partir du contenu ci-dessus."
        : `Aucun contenu de cours n'a été fourni : base-toi sur tes connaissances générales du sujet "${COURSE.title}" en ${SUBJECT.name} pour un étudiant ingénieur de S7.`;

      const quiz = await EM_QUIZ_GENERATOR.generate({
        system:
          `Tu génères un QCM de 6 questions pour tester la maîtrise d'un cours de mathématiques (matière : ${SUBJECT.name}, cours : "${COURSE.title}"), ` +
          `niveau ingénieur (École Centrale). ` +
          `4 options par question, une seule correcte, explication brève en français.`,
        messages: [{ role: "user", content: [...contentBlocks, { type: "text", text: promptText }] }],
        maxTokens: 8000,
        cacheKey: `${SLUG}::${COURSE_ID}`,
        onRepair: () => { btn.textContent = "Correction du format…"; },
      });
      await EM_DB.saveTest(SLUG, COURSE_ID, quiz.questions);
      renderQuiz(quiz);
      EM_COMMON.toast("Test généré ✅");
    } catch (err) {
      EM_COMMON.toast("Erreur : " + err.message, 5000);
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
    } finally {
      btn.disabled = false; btn.textContent = "🤖 Générer un nouveau test";
      if (activeSubmit?.isConnected) activeSubmit.disabled = false;
      if (retryBtn?.isConnected) retryBtn.disabled = false;
    }
  };

  document.getElementById("gen-test-btn").addEventListener("click", triggerGenerateTest);
}

/* ---------------- Init ---------------- */

(async function init() {
  if (!SLUG || !COURSE_ID) { location.href = "index.html"; return; }
  await EM_DB.ensureLibrarySynced();
  const canonicalCourseId = EM_DB.resolveCourseId(SLUG, COURSE_ID);
  const canonicalSlug = EM_DB.resolveSubjectSlug(SLUG);
  if (canonicalSlug !== SLUG || canonicalCourseId !== COURSE_ID) {
    SLUG = canonicalSlug;
    COURSE_ID = canonicalCourseId;
    const url = new URL(location.href);
    url.searchParams.set("slug", SLUG);
    url.searchParams.set("id", COURSE_ID);
    history.replaceState(null, "", url);
  }
  EM_COMMON.renderSidebar("matiere");

  SUBJECT = await EM_DB.getSubject(SLUG);
  if (!SUBJECT) { location.href = "index.html"; return; }
  COURSE = SUBJECT.courses.find((c) => c.id === COURSE_ID);
  if (!COURSE) { location.href = `matiere.html?slug=${encodeURIComponent(SLUG)}`; return; }
  PROGRESS = await EM_DB.getProgress(SLUG, COURSE_ID);

  EM_COMMON.initTabs();
  await renderHeader();
  initRename();
  document.getElementById("done-btn").addEventListener("click", toggleDone);
  await renderLibraryContent();
  initDeleteCourse();
  initContentTab();
  initResumeTab();
  initTdsTab();
  initTestTab();
})();
