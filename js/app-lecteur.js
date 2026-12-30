/* ============================================================
   EducMaths — lecteur.html : lecteur de fichiers intégré avec :
   - affichage riche (PDF, images, Markdown+KaTeX, texte/code
     numéroté, CSV/TSV et Excel .xlsx via js/xlsx-lite.js),
   - saut direct vers une page (?page=N / #page=N) ou une ligne
     (?line=N / #L-N) avec mise en évidence temporaire,
   - intégration directe avec le vrai assistant contextuel
     flottant (js/context-chat.js) via window.EM_READER_CONTEXT,
     avec citations de pages/lignes cliquables.
   ============================================================ */

const CODE_EXTS = new Set([
  "py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "json", "sql", "css", "scss",
  "html", "htm", "xml", "yaml", "yml", "tex", "sh", "bash", "bat", "ps1",
  "ini", "cfg", "toml", "log", "r", "m", "c", "h", "cpp", "hpp", "java", "go", "rs",
]);
const MAX_INLINE_PDF_BYTES = 14 * 1024 * 1024;
const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CONTEXT_CHARS = 40000;

const _createdBlobUrls = [];
const READER_DOC = {
  name: "Document",
  kind: "other",
  subtype: "other",
  ext: "",
  relPath: "",
  r2Key: "",
  docKey: "",
  canReplaceSource: false,
  slug: "",
  courseId: "",
  semId: "",
  sourceUrl: "",
  blob: null,
  blobUrl: "",
  text: null,
  sheets: null,
  mimeType: "",
  totalLines: 0,
  initialPage: null,
  initialLine: null,
  currentPage: 1,
  viewMode: "preview", // "preview" | "source"
  pdfMode: "annotate", // "annotate" (PDF.js intégré) | "native" (repli erreur uniquement)
  activeSheetIndex: 0,
  restoredToastShown: false,
  pendingFreshBlob: null,
};

function getSavedReadingPosition() {
  if (!READER_DOC.docKey || !window.EM_READER_CACHE?.getPosition) return null;
  return window.EM_READER_CACHE.getPosition(READER_DOC.docKey);
}

function saveReadingPosition(patch) {
  if (!READER_DOC.docKey || !window.EM_READER_CACHE?.savePosition) return;
  window.EM_READER_CACHE.savePosition(READER_DOC.docKey, patch);
}

let _cleanupScrollTracker = null;
function detachScrollPositionTracker() {
  if (typeof _cleanupScrollTracker === "function") {
    try { _cleanupScrollTracker(); } catch (_) { /* ignore */ }
    _cleanupScrollTracker = null;
  }
}

function attachScrollPositionTracker(box) {
  detachScrollPositionTracker();
  if (!box || !READER_DOC.docKey) return;
  let timer = null;
  const persist = () => {
    if (READER_DOC.subtype === "pdf") return;
    saveReadingPosition({ scrollTop: box.scrollTop });
  };
  const onScroll = () => {
    clearTimeout(timer);
    timer = setTimeout(persist, 220);
  };
  const onPageHide = () => persist();
  box.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("pagehide", onPageHide);
  _cleanupScrollTracker = () => {
    clearTimeout(timer);
    box.removeEventListener("scroll", onScroll);
    window.removeEventListener("pagehide", onPageHide);
  };
}

function restoreNonPdfScrollPosition(box) {
  if (!box || READER_DOC.initialLine) return;
  const saved = getSavedReadingPosition();
  if (saved && saved.scrollTop > 0) {
    requestAnimationFrame(() => {
      box.scrollTop = saved.scrollTop;
    });
  }
}

function qsl(name) { return new URLSearchParams(location.search).get(name); }

function getExt(name) {
  const clean = String(name || "").split("?")[0].split("#")[0];
  const idx = clean.lastIndexOf(".");
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : "";
}

function detectSubtype(kind, name) {
  const ext = getExt(name);
  if (kind === "pdf" || ext === "pdf") return "pdf";
  if (kind === "image" || ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "image";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "csv") return "csv";
  if (ext === "tsv") return "tsv";
  if (ext === "xlsx") return "xlsx";
  if (kind === "text" || ext === "txt" || CODE_EXTS.has(ext)) return "code";
  return "other";
}

function base64ToBlob(base64, mime) {
  const byteChars = atob(base64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
  return new Blob([bytes], { type: mime || "application/octet-stream" });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("Lecture du fichier impossible."));
    reader.readAsDataURL(blob);
  });
}

function trackBlobUrl(blobUrl) {
  if (blobUrl) _createdBlobUrls.push(blobUrl);
  return blobUrl;
}

function downloadFilenameFor(name, kind) {
  const base = String(name || "document").trim() || "document";
  if (kind === "pdf" && !/\.pdf$/i.test(base)) return `${base}.pdf`;
  return base;
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} Ko`;
  return `${(n / (1024 * 1024)).toFixed(2).replace(".", ",")} Mo`;
}

function canRenderInlinePdf() {
  if (typeof navigator === "undefined") return true;
  if (navigator.pdfViewerEnabled === false) return false;
  // Chrome Android et certains navigateurs mobiles affichent un écran natif
  // cassé (UUID du blob + bouton « Ouvrir ») à l'intérieur des <iframe>/<embed>.
  if (/Android/i.test(navigator.userAgent || "")) return false;
  return true;
}

function isRemoteHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || ""));
}

function showError(msg) {
  const box = document.getElementById("viewer-box");
  if (box) {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">${EM_COMMON.escapeHtml(msg)}</div>`;
  }
}

function encodePathSegments(src) {
  return String(src || "").split("/").map((seg) => encodeURIComponent(seg)).join("/");
}

function setHeaderFileActions(localUrl, name, { allowOpen = true, kind = "other", page = null } = {}) {
  const openBtn = document.getElementById("blob-open-btn");
  const dlBtn = document.getElementById("download-btn");
  if (openBtn) {
    if (localUrl && allowOpen) {
      const targetHref = (kind === "pdf" && page && page > 0)
        ? withPageHash(localUrl, page)
        : localUrl;
      openBtn.href = targetHref;
      openBtn.hidden = false;
    } else {
      openBtn.removeAttribute("href");
      openBtn.hidden = true;
    }
  }
  if (dlBtn) {
    if (localUrl) {
      dlBtn.href = localUrl;
      dlBtn.setAttribute("download", downloadFilenameFor(name, kind));
      dlBtn.hidden = false;
    } else {
      dlBtn.removeAttribute("href");
      dlBtn.hidden = true;
    }
  }
}

function updateOpenBtnPageHash(page) {
  if (READER_DOC.subtype !== "pdf" || !READER_DOC.blobUrl) return;
  const openBtn = document.getElementById("blob-open-btn");
  if (!openBtn || openBtn.hidden) return;
  const n = Math.max(1, parseInt(page, 10) || 1);
  openBtn.href = withPageHash(READER_DOC.blobUrl, n);
}

function setModeToggle(modes, activeId, onChange) {
  const el = document.getElementById("viewer-mode-toggle");
  if (!el) return;
  if (!modes || modes.length < 2) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  el.innerHTML = modes
    .map((m) => `<button type="button" class="btn sm ghost${m.id === activeId ? " active" : ""}" data-view-mode="${m.id}">${EM_COMMON.escapeHtml(m.label)}</button>`)
    .join("");
  el.querySelectorAll("[data-view-mode]").forEach((btn) => {
    btn.addEventListener("click", () => onChange(btn.getAttribute("data-view-mode")));
  });
}

/* ---------- Navigation directe vers une page (PDF) ou une ligne (texte) ---------- */

function withPageHash(baseUrl, page) {
  const clean = String(baseUrl || "").split("#")[0];
  const n = Math.max(1, parseInt(page, 10) || 1);
  return `${clean}#page=${n}`;
}

function mountInlinePdf(box, targetUrl, safeName, useIframe, page = null) {
  const urlWithPage = page && page > 0 ? withPageHash(targetUrl, page) : targetUrl;
  if (useIframe) {
    box.innerHTML = `<iframe src="${EM_COMMON.escapeHtml(urlWithPage)}" title="${safeName}"></iframe>`;
  } else {
    box.innerHTML = `<embed src="${EM_COMMON.escapeHtml(urlWithPage)}" type="application/pdf" />`;
  }
}

function jumpToPage(page) {
  const n = parseInt(page, 10);
  if (!Number.isFinite(n) || n < 1) return;
  const box = document.getElementById("viewer-box");
  if (!box || READER_DOC.subtype !== "pdf") return;
  const activeAnnot = window.EM_PDF_ANNOTATOR?.getActiveInstance?.();
  if (READER_DOC.pdfMode === "annotate" && activeAnnot) {
    activeAnnot.jumpToPage(n);
    return;
  }
  const targetUrl = READER_DOC.blobUrl || READER_DOC.sourceUrl;
  if (!targetUrl) return;
  const useIframe = Boolean(READER_DOC.blobUrl && isRemoteHttpUrl(READER_DOC.sourceUrl));
  mountInlinePdf(box, targetUrl, EM_COMMON.escapeHtml(READER_DOC.name), useIframe, n);
}

function jumpToLine(line) {
  const n = parseInt(line, 10);
  if (!Number.isFinite(n) || n < 1) return;
  if (READER_DOC.subtype === "markdown" || READER_DOC.subtype === "csv" || READER_DOC.subtype === "tsv") {
    if (READER_DOC.viewMode !== "source") {
      READER_DOC.viewMode = "source";
      renderCurrentTextSubtype();
    }
  }
  const el = document.getElementById(`L-${n}`);
  if (!el) return;
  document.querySelectorAll(".reader-line.is-highlighted").forEach((node) => {
    node.classList.remove("is-highlighted");
  });
  el.classList.add("is-highlighted");
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => el.classList.remove("is-highlighted"), 4000);
}

/* ---------- Rendus riches (PDF mobile, Markdown, CSV/TSV, Excel, Code/Texte) ---------- */

function mountMobilePdfCard(box, targetUrl, name, { sizeBytes = 0, useIframe = true } = {}) {
  const fileName = downloadFilenameFor(name, "pdf");
  const safeFileName = EM_COMMON.escapeHtml(fileName);
  const safeTarget = EM_COMMON.escapeHtml(targetUrl);
  const sizeLabel = formatFileSize(sizeBytes);
  const metaText = sizeLabel
    ? `PDF · ${sizeLabel} — L’aperçu intégré est limité sur ce navigateur mobile.`
    : "L’aperçu intégré est limité sur ce navigateur mobile.";

  box.innerHTML =
    `<div class="pdf-mobile-wrap">` +
      `<div class="pdf-mobile-card">` +
        `<div class="pdf-mobile-icon" aria-hidden="true">PDF</div>` +
        `<div class="pdf-mobile-title">${safeFileName}</div>` +
        `<div class="pdf-mobile-meta">${EM_COMMON.escapeHtml(metaText)}</div>` +
        `<div class="pdf-mobile-actions">` +
          `<a class="btn primary" href="${safeTarget}" download="${safeFileName}">⬇ Télécharger le PDF</a>` +
          `<a class="btn ghost" href="${safeTarget}" target="_blank" rel="noopener noreferrer">↗ Ouvrir</a>` +
          `<button type="button" class="btn ghost" id="pdf-ask-ai-btn">💬 Poser une question à l’IA</button>` +
        `</div>` +
        `<button type="button" class="pdf-mobile-preview-btn" id="pdf-force-inline-btn">Essayer l’aperçu intégré</button>` +
      `</div>` +
    `</div>`;

  const inlineBtn = document.getElementById("pdf-force-inline-btn");
  if (inlineBtn) {
    inlineBtn.addEventListener("click", () => {
      mountInlinePdf(box, targetUrl, safeFileName, useIframe, READER_DOC.initialPage);
    });
  }
  const askBtn = document.getElementById("pdf-ask-ai-btn");
  if (askBtn) {
    askBtn.addEventListener("click", () => {
      window.EM_CONTEXT_CHAT?.openPanel?.();
    });
  }
}

function renderNumberedLines(box, txt) {
  const lines = String(txt ?? "").split(/\r?\n/);
  READER_DOC.totalLines = lines.length;
  const html = lines
    .map((line, i) => {
      const n = i + 1;
      return (
        `<div class="reader-line" id="L-${n}" data-line="${n}">` +
          `<span class="reader-line-num" data-copy-line="${n}" title="Aller à la ligne ${n}">${n}</span>` +
          `<span class="reader-line-text">${EM_COMMON.escapeHtml(line) || " "}</span>` +
        `</div>`
      );
    })
    .join("");
  box.innerHTML = `<div class="reader-lines">${html}</div>`;
  box.querySelectorAll("[data-copy-line]").forEach((el) => {
    el.addEventListener("click", () => {
      const n = el.getAttribute("data-copy-line");
      history.replaceState(null, "", `${location.pathname}${location.search}#L-${n}`);
      jumpToLine(n);
    });
  });
}

function parseDelimitedText(txt, delimiter = ",") {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const s = String(txt ?? "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function renderTableHtml(rows, { showRowNumbers = true, firstRowHeader = true, maxRows = 1000 } = {}) {
  const slice = rows.slice(0, maxRows);
  if (!slice.length) {
    return `<div style="padding:24px; color:var(--muted);">Table vide.</div>`;
  }
  const colCount = slice.reduce((m, r) => Math.max(m, r.length), 0);
  const headerRow = firstRowHeader ? slice[0] : [];
  const bodyRows = firstRowHeader ? slice.slice(1) : slice;
  const thead = firstRowHeader
    ? `<thead><tr>${showRowNumbers ? '<th class="row-num">#</th>' : ""}` +
      Array.from({ length: colCount }, (_, c) => `<th>${EM_COMMON.escapeHtml(headerRow[c] ?? "")}</th>`).join("") +
      `</tr></thead>`
    : "";
  const tbody = bodyRows
    .map((r, idx) =>
      `<tr>${showRowNumbers ? `<td class="row-num">${idx + (firstRowHeader ? 2 : 1)}</td>` : ""}` +
      Array.from({ length: colCount }, (_, c) => `<td>${EM_COMMON.escapeHtml(r[c] ?? "")}</td>`).join("") +
      `</tr>`
    )
    .join("");
  const truncatedNote = rows.length > maxRows
    ? `<div style="padding:10px 16px; font-size:12px; color:var(--muted);">Affichage limité aux ${maxRows} premières lignes sur ${rows.length}.</div>`
    : "";
  return `<div class="reader-table-wrap"><table class="reader-table">${thead}<tbody>${tbody}</tbody></table></div>${truncatedNote}`;
}

function renderCurrentTextSubtype() {
  const box = document.getElementById("viewer-box");
  if (!box || READER_DOC.text == null) return;
  if (READER_DOC.subtype === "markdown") {
    setModeToggle(
      [{ id: "preview", label: "Aperçu" }, { id: "source", label: "Lignes" }],
      READER_DOC.viewMode,
      (mode) => {
        READER_DOC.viewMode = mode;
        renderCurrentTextSubtype();
      }
    );
    if (READER_DOC.viewMode === "preview") {
      box.innerHTML = `<article class="reader-md-view markdown-body" id="reader-md-article"></article>`;
      EM_COMMON.renderAiText(document.getElementById("reader-md-article"), READER_DOC.text);
      return;
    }
    renderNumberedLines(box, READER_DOC.text);
    return;
  }
  if (READER_DOC.subtype === "csv" || READER_DOC.subtype === "tsv") {
    setModeToggle(
      [{ id: "preview", label: "Tableau" }, { id: "source", label: "Lignes" }],
      READER_DOC.viewMode,
      (mode) => {
        READER_DOC.viewMode = mode;
        renderCurrentTextSubtype();
      }
    );
    if (READER_DOC.viewMode === "preview") {
      const delim = READER_DOC.subtype === "tsv" ? "\t" : ",";
      const rows = parseDelimitedText(READER_DOC.text, delim);
      box.innerHTML = renderTableHtml(rows);
      return;
    }
    renderNumberedLines(box, READER_DOC.text);
    return;
  }
  setModeToggle([], "", () => {});
  renderNumberedLines(box, READER_DOC.text);
}

function gridObjToRows(grid) {
  if (!grid || typeof grid !== "object") return [];
  const rowNums = Object.keys(grid).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!rowNums.length) return [];
  const maxCol = rowNums.reduce((m, r) => {
    const cols = Object.keys(grid[r] || {}).map(Number).filter(Number.isFinite);
    return cols.length ? Math.max(m, ...cols) : m;
  }, 0);
  return rowNums.map((r) => {
    const rowObj = grid[r] || {};
    return Array.from({ length: maxCol }, (_, i) => rowObj[i + 1] ?? "");
  });
}

function renderXlsxViewer(box, sheets) {
  READER_DOC.sheets = sheets;
  if (!sheets || !sheets.length) {
    showError("Aucune feuille lisible dans ce classeur Excel.");
    return;
  }
  const idx = Math.max(0, Math.min(READER_DOC.activeSheetIndex, sheets.length - 1));
  const tabsHtml = sheets.length > 1
    ? `<div class="reader-sheet-bar">${sheets.map((s, i) =>
        `<button type="button" class="btn sm ghost${i === idx ? " active" : ""}" data-sheet-idx="${i}">${EM_COMMON.escapeHtml(s.name || `Feuille ${i + 1}`)}</button>`
      ).join("")}</div>`
    : "";
  const rows = gridObjToRows(sheets[idx].grid);
  box.innerHTML = tabsHtml + renderTableHtml(rows, { showRowNumbers: true, firstRowHeader: true });
  box.querySelectorAll("[data-sheet-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      READER_DOC.activeSheetIndex = Number(btn.getAttribute("data-sheet-idx"));
      saveReadingPosition({ sheetIndex: READER_DOC.activeSheetIndex, scrollTop: 0 });
      renderXlsxViewer(box, sheets);
    });
  });
}

function resolveInitialPdfPosition() {
  if (READER_DOC.initialPage && READER_DOC.initialPage > 0) {
    return { page: READER_DOC.initialPage, offsetRatio: 0, restoredFromSaved: false };
  }
  const saved = getSavedReadingPosition();
  if (saved && saved.page >= 1) {
    return {
      page: saved.page,
      offsetRatio: Number(saved.pageOffsetRatio) || 0,
      restoredFromSaved: saved.page > 1,
    };
  }
  return { page: 1, offsetRatio: 0, restoredFromSaved: false };
}

async function renderCurrentPdfMode(box, name, safeName) {
  const activeAnnot = window.EM_PDF_ANNOTATOR?.getActiveInstance?.();
  if (activeAnnot) {
    activeAnnot.destroy();
  }
  const inlineSupported = canRenderInlinePdf();
  const hasAnnotator = Boolean(window.EM_PDF_ANNOTATOR?.mount);

  // Le lecteur intégré PDF.js (annotable, compatible desktop + mobile) est le lecteur unique ;
  // le bouton « ↗ Ouvrir » reste disponible pour ouvrir dans le lecteur natif du navigateur.
  setModeToggle([], "", () => {});

  const startPos = resolveInitialPdfPosition();
  READER_DOC.currentPage = startPos.page;
  READER_DOC.initialPage = null;
  updateOpenBtnPageHash(startPos.page);

  if (hasAnnotator && READER_DOC.blob) {
    READER_DOC.pdfMode = "annotate";
    try {
      const buf = await READER_DOC.blob.arrayBuffer();
      await window.EM_PDF_ANNOTATOR.mount(box, {
        bytes: buf,
        fileName: downloadFilenameFor(name, "pdf"),
        initialPage: startPos.page,
        initialOffsetRatio: startPos.offsetRatio,
        canSave: READER_DOC.canReplaceSource,
        onPageChange: ({ page, pageOffsetRatio }) => {
          READER_DOC.currentPage = page;
          updateOpenBtnPageHash(page);
          saveReadingPosition({ page, pageOffsetRatio });
        },
        onSave: async (file) => {
          const res = await window.EM_DB.replaceSourceFile({
            relPath: READER_DOC.relPath,
            r2Key: READER_DOC.r2Key,
            semesterId: READER_DOC.semId,
            slug: READER_DOC.slug,
            courseId: READER_DOC.courseId,
            file,
            oldSizeBytes: READER_DOC.blob?.size || 0,
          });
          const freshBlobUrl = trackBlobUrl(URL.createObjectURL(file));
          READER_DOC.blob = file;
          READER_DOC.blobUrl = freshBlobUrl;
          READER_DOC.mimeType = "application/pdf";
          setHeaderFileActions(freshBlobUrl, name, {
            allowOpen: true,
            kind: "pdf",
            page: READER_DOC.currentPage,
          });
          if (READER_DOC.r2Key && READER_DOC.docKey && window.EM_READER_CACHE?.putFile) {
            const version = window.EM_READER_CACHE.buildVersionTag(res?.row || { size_bytes: file.size });
            window.EM_READER_CACHE.putFile(READER_DOC.docKey, {
              blob: file,
              mimeType: "application/pdf",
              version,
            }).catch(() => {});
          }

          const rag = res?.rag;
          if (rag?.error) {
            EM_COMMON.toast(`Surlignages enregistrés ⚠️ (erreur RAG : ${rag.error})`, 5000);
          } else if (rag?.indexed) {
            const embNote = rag.embeddingStarted ? ", vectorisation en cours" : "";
            EM_COMMON.toast(`Surlignages enregistrés et réindexés ✅ (${rag.chunkCount} extrait${rag.chunkCount > 1 ? "s" : ""}${embNote})`, 4500);
          } else {
            EM_COMMON.toast("Surlignages enregistrés dans la source ✅");
          }
        },
      });
      if (startPos.restoredFromSaved && !READER_DOC.restoredToastShown) {
        READER_DOC.restoredToastShown = true;
        EM_COMMON.toast(`Reprise à la page ${startPos.page}`, 2200);
      }
      return;
    } catch (err) {
      console.warn("Repli lecteur PDF natif :", err);
      EM_COMMON.toast("⚠️ Lecteur intégré indisponible pour ce PDF, bascule en lecteur natif.");
      READER_DOC.pdfMode = "native";
    }
  }

  const targetUrl = READER_DOC.blobUrl || READER_DOC.sourceUrl;
  const useIframe = Boolean(READER_DOC.blobUrl && isRemoteHttpUrl(READER_DOC.sourceUrl));
  if (inlineSupported) {
    mountInlinePdf(box, targetUrl, safeName, useIframe, startPos.page);
  } else {
    mountMobilePdfCard(box, targetUrl, name, { sizeBytes: READER_DOC.blob?.size || 0, useIframe });
  }
}

function renderViewer(url, kind, name, { initialBlob = null, initialMime = "", cacheSave = null } = {}) {
  const prevAnnot = window.EM_PDF_ANNOTATOR?.getActiveInstance?.();
  if (prevAnnot) prevAnnot.destroy();
  detachScrollPositionTracker();

  const box = document.getElementById("viewer-box");
  const safeUrl = EM_COMMON.escapeHtml(url);
  const safeName = EM_COMMON.escapeHtml(name);
  const remote = isRemoteHttpUrl(url);
  const subtype = detectSubtype(kind, name);

  READER_DOC.sourceUrl = url;
  READER_DOC.kind = kind;
  READER_DOC.subtype = subtype;
  READER_DOC.ext = getExt(name);
  READER_DOC.blob = initialBlob || null;
  READER_DOC.blobUrl = "";
  READER_DOC.text = null;
  READER_DOC.sheets = null;
  READER_DOC.mimeType = initialMime || initialBlob?.type || "";

  const persistToCache = (blob, mimeType) => {
    if (!cacheSave?.docKey || !blob || !window.EM_READER_CACHE?.putFile) return;
    window.EM_READER_CACHE.putFile(cacheSave.docKey, {
      blob,
      mimeType: mimeType || blob.type || "application/octet-stream",
      version: cacheSave.version || "",
    }).catch(() => {});
  };

  setHeaderFileActions(null, name, { kind });
  setModeToggle([], "", () => {});

  if (subtype === "pdf") {
    const inlineSupported = canRenderInlinePdf();
    if (initialBlob) {
      const pdfBlob = initialBlob.type && /pdf/i.test(initialBlob.type)
        ? initialBlob
        : new Blob([initialBlob], { type: "application/pdf" });
      const blobUrl = trackBlobUrl(URL.createObjectURL(pdfBlob));
      READER_DOC.blob = pdfBlob;
      READER_DOC.blobUrl = blobUrl;
      READER_DOC.mimeType = "application/pdf";
      setHeaderFileActions(blobUrl, name, { allowOpen: true, kind: "pdf" });
      renderCurrentPdfMode(box, name, safeName);
      return;
    }
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          throw new Error(`HTTP ${res.status}${detail ? " — " + detail.slice(0, 180) : ""}`);
        }
        const blob = await res.blob();
        const pdfBlob = blob.type && /pdf/i.test(blob.type)
          ? blob
          : new Blob([blob], { type: "application/pdf" });
        persistToCache(pdfBlob, "application/pdf");
        const blobUrl = trackBlobUrl(URL.createObjectURL(pdfBlob));
        READER_DOC.blob = pdfBlob;
        READER_DOC.blobUrl = blobUrl;
        READER_DOC.mimeType = "application/pdf";
        setHeaderFileActions(blobUrl, name, { allowOpen: true, kind: "pdf" });
        renderCurrentPdfMode(box, name, safeName);
      })
      .catch((err) => {
        if (/^HTTP \d+/i.test(String(err?.message || ""))) {
          showError(`Impossible de charger « ${name} » (${err.message}).`);
        } else if (inlineSupported) {
          mountInlinePdf(box, url, safeName, false, resolveInitialPdfPosition().page);
        } else {
          mountMobilePdfCard(box, url, name, { useIframe: false });
        }
      });
    return;
  }

  if (subtype === "image") {
    const mountImg = (imgSrc, isLocal) => {
      box.innerHTML = "";
      if (isLocal) setHeaderFileActions(imgSrc, name, { allowOpen: true, kind: "image" });
      const wrap = document.createElement("div");
      wrap.style.cssText = "width:100%; height:100%; display:flex; align-items:center; justify-content:center; overflow:auto; padding:12px; box-sizing:border-box;";
      const img = document.createElement("img");
      img.src = imgSrc;
      img.alt = name;
      img.style.cssText = "max-width:100%; max-height:100%; object-fit:contain; display:block;";
      img.onerror = () => {
        showError(`Impossible d’afficher l’image « ${name} » dans le lecteur.`);
      };
      wrap.appendChild(img);
      box.appendChild(wrap);
    };
    if (initialBlob) {
      const blobUrl = trackBlobUrl(URL.createObjectURL(initialBlob));
      READER_DOC.blob = initialBlob;
      READER_DOC.blobUrl = blobUrl;
      READER_DOC.mimeType = initialMime || initialBlob.type || "image/png";
      mountImg(blobUrl, true);
      return;
    }
    if (remote) {
      box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
      fetch(url)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const mime = blob.type || "image/png";
          persistToCache(blob, mime);
          const blobUrl = trackBlobUrl(URL.createObjectURL(blob));
          READER_DOC.blob = blob;
          READER_DOC.blobUrl = blobUrl;
          READER_DOC.mimeType = mime;
          mountImg(blobUrl, true);
        })
        .catch((err) => {
          if (/^HTTP \d+/i.test(String(err?.message || ""))) {
            showError(`Impossible d’afficher l’image « ${name} » (${err.message}).`);
          } else {
            mountImg(url, false);
          }
        });
    } else {
      READER_DOC.blobUrl = url;
      mountImg(url, true);
      if (!READER_DOC.blob) {
        fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => {
          if (b) {
            READER_DOC.blob = b;
            READER_DOC.mimeType = b.type || "image/png";
          }
        }).catch(() => {});
      }
    }
    return;
  }

  if (subtype === "xlsx") {
    const mountXlsxFromBlob = async (blob, blobUrl) => {
      READER_DOC.blob = blob;
      READER_DOC.blobUrl = blobUrl;
      setHeaderFileActions(blobUrl, name, { allowOpen: false, kind: "other" });
      if (!window.XLSX_LITE?.parseXlsxToSheets) {
        throw new Error("Module Excel indisponible.");
      }
      const buf = await blob.arrayBuffer();
      const sheets = await window.XLSX_LITE.parseXlsxToSheets(buf);
      const saved = getSavedReadingPosition();
      if (saved && saved.sheetIndex != null) {
        READER_DOC.activeSheetIndex = saved.sheetIndex;
      }
      renderXlsxViewer(box, sheets);
      attachScrollPositionTracker(box);
      restoreNonPdfScrollPosition(box);
    };
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Lecture du classeur Excel « ${safeName} »…</div>`;
    if (initialBlob) {
      const blobUrl = trackBlobUrl(URL.createObjectURL(initialBlob));
      mountXlsxFromBlob(initialBlob, blobUrl).catch((err) => {
        showError(`Impossible d’afficher « ${name} » (${err?.message || "erreur"}).`);
      });
      return;
    }
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        persistToCache(blob, blob.type || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        const blobUrl = remote ? trackBlobUrl(URL.createObjectURL(blob)) : url;
        await mountXlsxFromBlob(blob, blobUrl);
      })
      .catch((err) => {
        showError(`Impossible d’afficher « ${name} » (${err?.message || "erreur"}).`);
      });
    return;
  }

  if (subtype === "markdown" || subtype === "csv" || subtype === "tsv" || subtype === "code") {
    const mountTextContent = (txt) => {
      READER_DOC.text = txt;
      READER_DOC.totalLines = txt.split(/\r?\n/).length;
      READER_DOC.viewMode = (subtype === "markdown" || subtype === "csv" || subtype === "tsv")
        ? (READER_DOC.initialLine ? "source" : "preview")
        : "source";
      const textBlobUrl = trackBlobUrl(URL.createObjectURL(new Blob([txt], { type: "text/plain;charset=utf-8" })));
      READER_DOC.blobUrl = textBlobUrl;
      setHeaderFileActions(textBlobUrl, name, { allowOpen: false, kind: "text" });
      renderCurrentTextSubtype();
      attachScrollPositionTracker(box);
      if (READER_DOC.initialLine) {
        setTimeout(() => jumpToLine(READER_DOC.initialLine), 80);
      } else {
        restoreNonPdfScrollPosition(box);
      }
    };
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
    if (initialBlob) {
      initialBlob.text()
        .then(mountTextContent)
        .catch(() => showError(`Impossible de lire "${name}".`));
      return;
    }
    fetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const blob = await r.blob();
        persistToCache(blob, blob.type || "text/plain;charset=utf-8");
        return blob.text();
      })
      .then(mountTextContent)
      .catch(() => showError(`Impossible de lire "${name}".`));
    return;
  }

  if (initialBlob) {
    const blobUrl = trackBlobUrl(URL.createObjectURL(initialBlob));
    READER_DOC.blob = initialBlob;
    READER_DOC.blobUrl = blobUrl;
    setHeaderFileActions(blobUrl, name, { allowOpen: false, kind: "other" });
    box.innerHTML =
      `<div style="padding:40px; text-align:center;">Format non prévisualisable dans le navigateur.<br>` +
      `<a class="btn sm" href="${EM_COMMON.escapeHtml(blobUrl)}" download="${safeName}" style="margin-top:12px; display:inline-flex;">⬇ Télécharger "${safeName}"</a></div>`;
    return;
  }

  if (remote) {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Préparation du téléchargement de « ${safeName} »…</div>`;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        persistToCache(blob, blob.type || "application/octet-stream");
        const blobUrl = trackBlobUrl(URL.createObjectURL(blob));
        READER_DOC.blob = blob;
        READER_DOC.blobUrl = blobUrl;
        setHeaderFileActions(blobUrl, name, { allowOpen: false, kind: "other" });
        box.innerHTML =
          `<div style="padding:40px; text-align:center;">Format non prévisualisable dans le navigateur.<br>` +
          `<a class="btn sm" href="${EM_COMMON.escapeHtml(blobUrl)}" download="${safeName}" style="margin-top:12px; display:inline-flex;">⬇ Télécharger "${safeName}"</a></div>`;
      })
      .catch(() => showError(`Format non prévisualisable et téléchargement impossible pour "${name}".`));
  } else {
    setHeaderFileActions(url, name, { allowOpen: false, kind: "other" });
    box.innerHTML =
      `<div style="padding:40px; text-align:center;">Format non prévisualisable dans le navigateur.<br>` +
      `<a class="btn sm" href="${safeUrl}" download="${safeName}" style="margin-top:12px; display:inline-flex;">Télécharger "${safeName}"</a></div>`;
  }
}

/* ---------- Pont avec le vrai assistant contextuel (js/context-chat.js) ---------- */

function serializeSheetsForAi(sheets) {
  const parts = [];
  let total = 0;
  for (const s of sheets || []) {
    const rows = gridObjToRows(s.grid);
    parts.push(`=== Feuille : ${s.name || "Sans nom"} ===`);
    for (let r = 0; r < rows.length; r++) {
      const line = `L${r + 1}: ${rows[r].join(" | ")}`;
      if (total + line.length > MAX_TEXT_CONTEXT_CHARS) {
        parts.push("...(tronqué)");
        return parts.join("\n");
      }
      parts.push(line);
      total += line.length;
    }
  }
  return parts.join("\n");
}

function numberLinesForAi(txt) {
  const lines = String(txt ?? "").split(/\r?\n/);
  const out = [];
  let total = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = `${i + 1} | ${lines[i]}`;
    if (total + line.length > MAX_TEXT_CONTEXT_CHARS) {
      out.push(`...(tronqué à la ligne ${i + 1} sur ${lines.length})`);
      break;
    }
    out.push(line);
    total += line.length;
  }
  return out.join("\n");
}

function linkifyCitationsInElement(container) {
  if (!container || typeof document.createTreeWalker !== "function") return;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest("code, pre, .katex, .em-diagram, button, a, .rag-sources")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);

  const citeRe = /\b(?:(pages?|p\.)\s*(\d{1,4})|(lignes?|[lL]\.)\s*(\d{1,6}))\b/g;
  for (const node of textNodes) {
    const text = node.nodeValue || "";
    if (!citeRe.test(text)) continue;
    citeRe.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let lastIdx = 0;
    let match;
    while ((match = citeRe.exec(text))) {
      const isPage = Boolean(match[1]);
      const num = parseInt(isPage ? match[2] : match[4], 10);
      const canJump = (isPage && READER_DOC.subtype === "pdf") || (!isPage && READER_DOC.text != null);
      if (!canJump) continue;
      if (match.index > lastIdx) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "reader-cite-chip";
      if (isPage) {
        btn.dataset.jumpPage = String(num);
        btn.textContent = `📄 p. ${num}`;
        btn.title = `Aller à la page ${num}`;
        btn.addEventListener("click", () => jumpToPage(num));
      } else {
        btn.dataset.jumpLine = String(num);
        btn.textContent = `↵ L. ${num}`;
        btn.title = `Aller à la ligne ${num}`;
        btn.addEventListener("click", () => jumpToLine(num));
      }
      frag.appendChild(btn);
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx === 0) continue;
    if (lastIdx < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastIdx)));
    }
    node.parentNode.replaceChild(frag, node);
  }
}

window.EM_READER_CONTEXT = {
  async getContext({ includeBlocks = true } = {}) {
    const key = `lecteur::${READER_DOC.slug || "fichier"}::${READER_DOC.relPath || READER_DOC.name}`;
    const label = `📄 ${READER_DOC.name}`;
    const systemAddon = READER_DOC.subtype === "pdf"
      ? `Le sujet principal est le fichier ouvert « ${READER_DOC.name} ». Quand tu cites un passage précis, indique son numéro de page sous la forme « p. N » (ex. p. 3) afin que le lecteur puisse y sauter directement.`
      : READER_DOC.text != null
        ? `Le sujet principal est le fichier ouvert « ${READER_DOC.name} ». Quand tu cites un passage précis, indique son numéro de ligne sous la forme « ligne N » ou « L. N » (ex. ligne 14) afin que le lecteur puisse y sauter et le surligner.`
        : `Le sujet principal est le fichier ouvert « ${READER_DOC.name} ».`;

    if (!includeBlocks) {
      return { key, label, blocks: null, systemAddon };
    }

    const blocks = [{ type: "text", text: `Fichier actuellement ouvert dans le lecteur : « ${READER_DOC.name} » (${READER_DOC.subtype}).` }];
    if (READER_DOC.subtype === "pdf" && READER_DOC.blob && READER_DOC.blob.size <= MAX_INLINE_PDF_BYTES) {
      const b64 = await blobToBase64(READER_DOC.blob);
      blocks.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: b64 },
      });
    } else if (READER_DOC.subtype === "image" && READER_DOC.blob && READER_DOC.blob.size <= MAX_INLINE_IMAGE_BYTES) {
      const b64 = await blobToBase64(READER_DOC.blob);
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: READER_DOC.mimeType || "image/png", data: b64 },
      });
    } else if (READER_DOC.text != null) {
      blocks.push({
        type: "text",
        text: `Contenu numéroté du fichier « ${READER_DOC.name} » :\n\n${numberLinesForAi(READER_DOC.text)}`,
      });
    } else if (READER_DOC.subtype === "xlsx" && READER_DOC.sheets) {
      blocks.push({
        type: "text",
        text: `Contenu du classeur Excel « ${READER_DOC.name} » :\n\n${serializeSheetsForAi(READER_DOC.sheets)}`,
      });
    }
    return { key, label, blocks, systemAddon };
  },
  decorateMessage: linkifyCitationsInElement,
  jumpToPage,
  jumpToLine,
};

/* ---------- Remplacement de la source + réindexation ---------- */

let _pendingReplaceFile = null;

function _extEquiv(ext) {
  const e = String(ext || "").toLowerCase();
  return e === ".jpg" ? ".jpeg" : e;
}

function enableReplaceSourceButton() {
  const btn = document.getElementById("replace-source-btn");
  const input = document.getElementById("replace-source-input");
  const ext = getExt(READER_DOC.relPath || READER_DOC.name);
  READER_DOC.canReplaceSource = Boolean(READER_DOC.relPath || READER_DOC.r2Key);
  if (!btn || !READER_DOC.canReplaceSource) return;
  btn.hidden = false;
  if (input && ext) input.setAttribute("accept", `.${ext}`);
}

function validatePendingReplaceFile(file) {
  if (!file) return "Aucun fichier sélectionné.";
  if (file.size === 0) return "Le fichier sélectionné est vide.";
  if (file.size > 50 * 1024 * 1024) return "Le fichier dépasse la taille maximale autorisée (50 Mo).";
  const targetExt = getExt(READER_DOC.relPath || READER_DOC.name);
  const newExt = getExt(file.name);
  if (targetExt && newExt && _extEquiv(`.${newExt}`) !== _extEquiv(`.${targetExt}`)) {
    return `Extension incompatible : ce document est un fichier .${targetExt}, pas .${newExt}.`;
  }
  return "";
}

function openReplaceSourceModal(file) {
  if (!READER_DOC.canReplaceSource || !file) return;
  _pendingReplaceFile = file;
  const modal = document.getElementById("replace-source-modal");
  const srcEl = document.getElementById("replace-meta-source");
  const fileEl = document.getElementById("replace-meta-file");
  const sizeEl = document.getElementById("replace-meta-size");
  const errEl = document.getElementById("replace-modal-error");
  const confirmBtn = document.getElementById("replace-confirm-btn");
  if (!modal || !srcEl || !fileEl || !sizeEl || !errEl || !confirmBtn) return;

  srcEl.textContent = READER_DOC.relPath || READER_DOC.r2Key || READER_DOC.name;
  fileEl.textContent = file.name || "Fichier sélectionné";
  const oldSize = READER_DOC.blob?.size || 0;
  const newSizeText = formatFileSize(file.size) || `${file.size} o`;
  sizeEl.textContent = oldSize > 0
    ? `${formatFileSize(oldSize)} → ${newSizeText}`
    : newSizeText;

  const validationError = validatePendingReplaceFile(file);
  if (validationError) {
    errEl.textContent = validationError;
    errEl.hidden = false;
    confirmBtn.disabled = true;
  } else {
    errEl.textContent = "";
    errEl.hidden = true;
    confirmBtn.disabled = false;
  }
  confirmBtn.textContent = "Remplacer et réindexer";
  modal.hidden = false;
}

function closeReplaceSourceModal() {
  _pendingReplaceFile = null;
  const modal = document.getElementById("replace-source-modal");
  const confirmBtn = document.getElementById("replace-confirm-btn");
  if (modal) modal.hidden = true;
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.textContent = "Remplacer et réindexer";
  }
}

async function confirmReplaceSource() {
  const file = _pendingReplaceFile;
  if (!file || !READER_DOC.canReplaceSource) return;
  const errEl = document.getElementById("replace-modal-error");
  const confirmBtn = document.getElementById("replace-confirm-btn");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "Remplacement…";
  }
  if (errEl) {
    errEl.hidden = true;
    errEl.textContent = "";
  }
  try {
    const res = await window.EM_DB.replaceSourceFile({
      relPath: READER_DOC.relPath,
      r2Key: READER_DOC.r2Key,
      semesterId: READER_DOC.semId,
      slug: READER_DOC.slug,
      courseId: READER_DOC.courseId,
      file,
      oldSizeBytes: READER_DOC.blob?.size || 0,
    });

    closeReplaceSourceModal();

    if (READER_DOC.r2Key && READER_DOC.docKey && window.EM_READER_CACHE?.putFile) {
      const version = window.EM_READER_CACHE.buildVersionTag(res?.row || { size_bytes: file.size });
      window.EM_READER_CACHE.putFile(READER_DOC.docKey, {
        blob: file,
        mimeType: file.type || READER_DOC.mimeType || "application/octet-stream",
        version,
      }).catch(() => {});
    }

    const activeAnnot = window.EM_PDF_ANNOTATOR?.getActiveInstance?.();
    if (activeAnnot?.getReadingPosition) {
      const pos = activeAnnot.getReadingPosition();
      READER_DOC.currentPage = pos.page;
      saveReadingPosition({ page: pos.page, pageOffsetRatio: pos.pageOffsetRatio });
    }

    // Affiche immédiatement le fichier fraîchement enregistré (zéro problème de cache / signature R2)
    const freshBlobUrl = trackBlobUrl(URL.createObjectURL(file));
    renderViewer(freshBlobUrl, READER_DOC.kind, READER_DOC.name, {
      initialBlob: file,
      initialMime: file.type || READER_DOC.mimeType,
    });

    const rag = res?.rag;
    if (rag?.error) {
      EM_COMMON.toast(`Source remplacée ⚠️ (erreur RAG : ${rag.error})`, 5000);
    } else if (rag?.indexed) {
      const embNote = rag.embeddingStarted ? ", vectorisation en cours" : "";
      EM_COMMON.toast(`Source remplacée et réindexée ✅ (${rag.chunkCount} extrait${rag.chunkCount > 1 ? "s" : ""}${embNote})`, 4500);
    } else {
      EM_COMMON.toast("Source remplacée ✅");
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err?.message || "Échec du remplacement de la source.";
      errEl.hidden = false;
    }
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "Remplacer et réindexer";
    }
  }
}

function initReplaceSourceUi() {
  const btn = document.getElementById("replace-source-btn");
  const input = document.getElementById("replace-source-input");
  const cancelBtn = document.getElementById("replace-cancel-btn");
  const confirmBtn = document.getElementById("replace-confirm-btn");
  const modal = document.getElementById("replace-source-modal");
  const dropzone = document.getElementById("reader-dropzone");

  if (btn && input) {
    btn.addEventListener("click", () => {
      if (!READER_DOC.canReplaceSource) return;
      input.click();
    });
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.value = "";
      if (file) openReplaceSourceModal(file);
    });
  }
  if (cancelBtn) cancelBtn.addEventListener("click", closeReplaceSourceModal);
  if (confirmBtn) confirmBtn.addEventListener("click", confirmReplaceSource);
  if (modal) {
    modal.addEventListener("click", (ev) => {
      if (ev.target === modal) closeReplaceSourceModal();
    });
  }
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && modal && !modal.hidden) closeReplaceSourceModal();
  });

  // Glisser-déposer d'un fichier modifié sur le lecteur (barre supérieure, marges, contenu hors iframe PDF)
  let dragDepth = 0;
  const hasFiles = (ev) => Array.from(ev?.dataTransfer?.types || []).includes("Files");
  window.addEventListener("dragenter", (ev) => {
    if (!READER_DOC.canReplaceSource || !hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    if (dropzone) dropzone.hidden = false;
  });
  window.addEventListener("dragover", (ev) => {
    if (!READER_DOC.canReplaceSource || !hasFiles(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("dragleave", (ev) => {
    if (!READER_DOC.canReplaceSource || !hasFiles(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && dropzone) dropzone.hidden = true;
  });
  window.addEventListener("drop", (ev) => {
    if (!READER_DOC.canReplaceSource || !hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    if (dropzone) dropzone.hidden = true;
    const file = ev.dataTransfer?.files?.[0];
    if (file) openReplaceSourceModal(file);
  });
}

/* ---------- Chargement Cloud R2 avec cache local IndexedDB ---------- */

function showFreshVersionButton(freshBlob, mimeType) {
  READER_DOC.pendingFreshBlob = { blob: freshBlob, mimeType: mimeType || freshBlob.type || "" };
  const btn = document.getElementById("reader-refresh-btn");
  if (btn) btn.hidden = false;
}

function initRefreshVersionUi() {
  const btn = document.getElementById("reader-refresh-btn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const pending = READER_DOC.pendingFreshBlob;
    if (!pending?.blob) {
      btn.hidden = true;
      return;
    }
    const inst = window.EM_PDF_ANNOTATOR?.getActiveInstance?.();
    if (inst && inst.getDirtyCount() > 0) {
      if (!confirm("Tu as des surlignages non enregistrés. Charger la nouvelle version sans enregistrer ?")) {
        return;
      }
    }
    if (inst?.getReadingPosition) {
      const pos = inst.getReadingPosition();
      READER_DOC.currentPage = pos.page;
      saveReadingPosition({ page: pos.page, pageOffsetRatio: pos.pageOffsetRatio });
    }
    READER_DOC.pendingFreshBlob = null;
    btn.hidden = true;
    const freshBlobUrl = trackBlobUrl(URL.createObjectURL(pending.blob));
    renderViewer(freshBlobUrl, READER_DOC.kind, READER_DOC.name, {
      initialBlob: pending.blob,
      initialMime: pending.mimeType || READER_DOC.mimeType,
    });
    EM_COMMON.toast("Document actualisé ✅", 2200);
  });
}

async function checkCloudFreshnessInBackground(r2Key, docKey, cached) {
  if (!r2Key || !docKey || !window.EM_CLOUD?.getLibraryFileMetadata || !window.EM_READER_CACHE) return;
  try {
    const meta = await window.EM_CLOUD.getLibraryFileMetadata(r2Key);
    const remoteVersion = window.EM_READER_CACHE.buildVersionTag(meta);
    if (!remoteVersion) return;
    if (cached.version && remoteVersion === cached.version) return;
    if (!cached.version && Number(meta?.size_bytes) > 0 && Number(meta.size_bytes) === Number(cached.blob?.size)) {
      window.EM_READER_CACHE.updateVersion(docKey, remoteVersion).catch(() => {});
      return;
    }
    const signedUrl = await window.EM_CLOUD.getSignedR2Url(r2Key, "get");
    const res = await fetch(signedUrl);
    if (!res.ok) return;
    const freshBlob = await res.blob();
    if (!freshBlob || freshBlob.size <= 0) return;
    const mime = freshBlob.type || meta?.mime_type || cached.mimeType || "application/octet-stream";
    await window.EM_READER_CACHE.putFile(docKey, { blob: freshBlob, mimeType: mime, version: remoteVersion });
    showFreshVersionButton(freshBlob, mime);
  } catch (_) {
    // Hors-ligne ou erreur transitoire : on garde la version en cache sans perturber la lecture
  }
}

async function loadCloudFile(r2Key, kind, name) {
  const docKey = window.EM_READER_CACHE?.buildDocKey?.({ r2Key }) || `r2:${r2Key}`;
  READER_DOC.docKey = docKey;

  const cached = window.EM_READER_CACHE?.getFile
    ? await window.EM_READER_CACHE.getFile(docKey)
    : null;
  if (cached?.blob) {
    const cachedUrl = trackBlobUrl(URL.createObjectURL(cached.blob));
    renderViewer(cachedUrl, kind, name, {
      initialBlob: cached.blob,
      initialMime: cached.mimeType || cached.blob.type || "",
    });
    checkCloudFreshnessInBackground(r2Key, docKey, cached);
    return;
  }

  const [signedUrl, meta] = await Promise.all([
    window.EM_CLOUD.getSignedR2Url(r2Key, "get"),
    window.EM_CLOUD.getLibraryFileMetadata?.(r2Key).catch(() => null) || Promise.resolve(null),
  ]);
  const version = window.EM_READER_CACHE?.buildVersionTag?.(meta) || "";
  renderViewer(signedUrl, kind, name, {
    cacheSave: { docKey, version },
  });
}

/* ---------- Initialisation ---------- */

function parseInitialTarget() {
  const pageParam = parseInt(qsl("page") || "", 10);
  const hashPage = /^#page=(\d+)/i.exec(location.hash || "");
  READER_DOC.initialPage = Number.isFinite(pageParam) && pageParam > 0
    ? pageParam
    : hashPage ? parseInt(hashPage[1], 10) : null;

  const lineParam = parseInt(qsl("line") || "", 10);
  const hashLine = /^#L-?(\d+)/i.exec(location.hash || "");
  READER_DOC.initialLine = Number.isFinite(lineParam) && lineParam > 0
    ? lineParam
    : hashLine ? parseInt(hashLine[1], 10) : null;
}

(async function init() {
  const kind = qsl("kind") || "other";
  const name = qsl("name") || "Document";
  READER_DOC.name = name;
  READER_DOC.kind = kind;
  READER_DOC.slug = qsl("slug") || "";
  READER_DOC.courseId = qsl("cid") || "";
  parseInitialTarget();

  document.title = name;
  document.getElementById("viewer-title").textContent = name;

  if (READER_DOC.slug) {
    try {
      const subject = await EM_DB.getSubject(READER_DOC.slug);
      if (subject) {
        const course = READER_DOC.courseId && (subject.courses || []).find((c) => c.id === READER_DOC.courseId);
        EM_COMMON.setFavicon(subject.color || "#4f6df5", course ? EM_COMMON.courseBadge(course) : EM_COMMON.subjectInitials(subject));
      }
    } catch (_) { /* on garde le logo par défaut */ }
  }

  document.getElementById("close-btn").addEventListener("click", () => {
    window.close();
    setTimeout(() => {
      if (window.closed) return;
      try {
        if (document.referrer) {
          const ref = new URL(document.referrer);
          if (ref.origin === location.origin && !/\/lecteur\.html$/i.test(ref.pathname)) {
            window.location.href = ref.href;
            return;
          }
        }
      } catch (_) { /* ignore */ }
      if (READER_DOC.slug && READER_DOC.courseId) {
        window.location.href = `cours.html?slug=${encodeURIComponent(READER_DOC.slug)}&id=${encodeURIComponent(READER_DOC.courseId)}`;
      } else if (READER_DOC.slug) {
        window.location.href = `matiere.html?slug=${encodeURIComponent(READER_DOC.slug)}`;
      } else {
        window.location.href = "index.html";
      }
    }, 150);
  });
  window.addEventListener("beforeunload", () => {
    while (_createdBlobUrls.length) {
      try { URL.revokeObjectURL(_createdBlobUrls.pop()); } catch (_) { /* ignore */ }
    }
  });
  document.getElementById("fullscreen-btn").addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  });
  document.getElementById("blob-open-btn")?.addEventListener("click", () => {
    const inst = window.EM_PDF_ANNOTATOR?.getActiveInstance?.();
    if (inst?.getReadingPosition) {
      const pos = inst.getReadingPosition();
      READER_DOC.currentPage = pos.page;
      saveReadingPosition({ page: pos.page, pageOffsetRatio: pos.pageOffsetRatio });
      updateOpenBtnPageHash(pos.page);
    }
  });
  initReplaceSourceUi();
  initRefreshVersionUi();

  const r2Key = qsl("r2");
  if (r2Key) {
    READER_DOC.r2Key = r2Key;
    READER_DOC.relPath = r2Key;
    try {
      const cfg = await window.EM_CLOUD?.detectConfig?.();
      if (!cfg?.enabled) {
        showError("Mode cloud indisponible pour lire ce fichier.");
        return;
      }
      const session = await window.EM_CLOUD.ensureAuthenticated();
      if (!session) {
        showError("Connexion requise pour lire ce fichier.");
        return;
      }
      const m = r2Key.match(/^users\/[^/]+\/([^/]+)\/(.+)$/);
      if (m) {
        READER_DOC.semId = m[1];
        READER_DOC.relPath = m[2];
      }
      enableReplaceSourceButton();
      await loadCloudFile(r2Key, kind, name);
    } catch (err) {
      showError(err?.message || "Impossible de charger le fichier depuis Cloudflare R2.");
    }
    return;
  }

  const src = qsl("src");
  if (src) {
    if (src.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.includes("..")) {
      showError("Chemin de fichier non autorisé.");
      return;
    }
    READER_DOC.relPath = src;
    try {
      const cfg = await window.EM_CLOUD?.detectConfig?.();
      if (cfg?.enabled) {
        const session = await window.EM_CLOUD.ensureAuthenticated();
        if (!session) {
          showError("Connexion requise pour lire ce fichier.");
          return;
        }
        const clean = src.replace(/^\/+/, "").replace(/\\/g, "/");
        const rawSem = qsl("sem");
        const safeSem = rawSem && /^[a-zA-Z0-9._-]+$/.test(rawSem) ? rawSem : "";
        const sem = window.EM_WORKSPACE?.getActiveSemesterSync?.();
        const semId = safeSem || sem?.id || "s7-2026-2027";
        const libDir = String(sem?.libraryDir || "S7-2026-2027").replace(/^\/+|\/+$/g, "");
        let rel = clean;
        if (!safeSem && libDir && rel.toLowerCase().startsWith(libDir.toLowerCase() + "/")) {
          rel = rel.slice(libDir.length + 1);
        }
        READER_DOC.semId = semId;
        READER_DOC.relPath = rel;
        const key = `users/${session.user.id}/${semId}/${rel}`;
        READER_DOC.r2Key = key;
        enableReplaceSourceButton();
        await loadCloudFile(key, kind, name);
        return;
      }
    } catch (err) {
      showError(err?.message || "Impossible de charger le fichier depuis Cloudflare R2.");
      return;
    }
    const localSemId = qsl("sem") || window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "";
    READER_DOC.semId = localSemId;
    READER_DOC.docKey = window.EM_READER_CACHE?.buildDocKey?.({ semId: localSemId, relPath: src }) || `local:${src}`;
    enableReplaceSourceButton();
    renderViewer(encodePathSegments(src), kind, name);
    return;
  }

  const transferId = qsl("transferId");
  if (!transferId) {
    showError("Aucun fichier à afficher.");
    return;
  }
  const rec = await EM_DB.getViewerTransfer(transferId);
  if (!rec) {
    showError("Fichier introuvable — l'onglet d'origine a peut-être été fermé ou rechargé. Réessaie depuis la page du cours.");
    return;
  }
  const blob = base64ToBlob(rec.data, rec.mime);
  renderViewer(trackBlobUrl(URL.createObjectURL(blob)), kind, name, {
    initialBlob: blob,
    initialMime: rec.mime || blob.type,
  });
  EM_DB.deleteViewerTransfer(transferId);
})();
