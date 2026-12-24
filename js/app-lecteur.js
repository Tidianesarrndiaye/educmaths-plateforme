/* ============================================================
   EducMaths — lecteur.html : lecteur de fichiers intégré avec :
   - affichage riche (PDF, images, Markdown+KaTeX, texte/code
     numéroté, CSV/TSV et Excel .xlsx via js/xlsx-lite.js),
   - saut direct vers une page (?page=N / #page=N) ou une ligne
     (?line=N / #L-N) avec mise en évidence temporaire,
   - assistant IA contextuel centré uniquement sur le fichier
     ouvert, avec citations de pages/lignes cliquables et appui RAG.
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
  viewMode: "preview", // "preview" | "source"
  activeSheetIndex: 0,
};

let CHAT_HISTORY = [];
let CHAT_BUSY = false;
let CHAT_INITIALIZED = false;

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

function setHeaderFileActions(localUrl, name, { allowOpen = true, kind = "other" } = {}) {
  const openBtn = document.getElementById("blob-open-btn");
  const dlBtn = document.getElementById("download-btn");
  if (openBtn) {
    if (localUrl && allowOpen) {
      openBtn.href = localUrl;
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

function updateChatContextLabel() {
  const labelEl = document.getElementById("reader-chat-context-label");
  if (!labelEl) return;
  const parts = [READER_DOC.name];
  if (READER_DOC.subtype === "pdf") {
    parts.push("PDF");
    if (READER_DOC.blob?.size) parts.push(formatFileSize(READER_DOC.blob.size));
  } else if (READER_DOC.subtype === "image") {
    parts.push("Image");
  } else if (READER_DOC.subtype === "xlsx" && READER_DOC.sheets) {
    parts.push(`Excel · ${READER_DOC.sheets.length} feuille${READER_DOC.sheets.length > 1 ? "s" : ""}`);
  } else if (READER_DOC.totalLines) {
    parts.push(`${READER_DOC.totalLines} ligne${READER_DOC.totalLines > 1 ? "s" : ""}`);
  }
  labelEl.textContent = parts.filter(Boolean).join(" · ");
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
    askBtn.addEventListener("click", () => toggleChatPanel(true));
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
      renderXlsxViewer(box, sheets);
    });
  });
  updateChatContextLabel();
}

function renderViewer(url, kind, name, { initialBlob = null, initialMime = "" } = {}) {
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

  setHeaderFileActions(null, name, { kind });
  setModeToggle([], "", () => {});
  updateChatContextLabel();

  if (subtype === "pdf") {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
    const inlineSupported = canRenderInlinePdf();
    if (remote) {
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
          const blobUrl = trackBlobUrl(URL.createObjectURL(pdfBlob));
          READER_DOC.blob = pdfBlob;
          READER_DOC.blobUrl = blobUrl;
          READER_DOC.mimeType = "application/pdf";
          setHeaderFileActions(blobUrl, name, { allowOpen: true, kind: "pdf" });
          updateChatContextLabel();
          if (inlineSupported) {
            mountInlinePdf(box, blobUrl, safeName, true, READER_DOC.initialPage);
          } else {
            mountMobilePdfCard(box, blobUrl, name, { sizeBytes: pdfBlob.size, useIframe: true });
          }
        })
        .catch((err) => {
          if (/^HTTP \d+/i.test(String(err?.message || ""))) {
            showError(`Impossible de charger « ${name} » (${err.message}).`);
          } else {
            mountInlinePdf(box, url, safeName, false, READER_DOC.initialPage);
          }
        });
    } else {
      READER_DOC.blobUrl = url;
      READER_DOC.mimeType = "application/pdf";
      setHeaderFileActions(url, name, { allowOpen: true, kind: "pdf" });
      if (inlineSupported) {
        mountInlinePdf(box, url, safeName, false, READER_DOC.initialPage);
      } else {
        mountMobilePdfCard(box, url, name, { useIframe: false });
      }
      // Précharge en tâche de fond pour l'assistant IA contextuel (sans bloquer l'affichage)
      if (!READER_DOC.blob) {
        fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => {
          if (b) {
            READER_DOC.blob = b.type && /pdf/i.test(b.type) ? b : new Blob([b], { type: "application/pdf" });
            updateChatContextLabel();
          }
        }).catch(() => {});
      }
    }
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
    if (remote) {
      box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
      fetch(url)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const blobUrl = trackBlobUrl(URL.createObjectURL(blob));
          READER_DOC.blob = blob;
          READER_DOC.blobUrl = blobUrl;
          READER_DOC.mimeType = blob.type || "image/png";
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
      fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => {
        if (b) {
          READER_DOC.blob = b;
          READER_DOC.mimeType = b.type || "image/png";
        }
      }).catch(() => {});
    }
    return;
  }

  if (subtype === "xlsx") {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Lecture du classeur Excel « ${safeName} »…</div>`;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const blobUrl = remote ? trackBlobUrl(URL.createObjectURL(blob)) : url;
        READER_DOC.blob = blob;
        READER_DOC.blobUrl = blobUrl;
        setHeaderFileActions(blobUrl, name, { allowOpen: false, kind: "other" });
        if (!window.XLSX_LITE?.parseXlsxToSheets) {
          throw new Error("Module Excel indisponible.");
        }
        const buf = await blob.arrayBuffer();
        const sheets = await window.XLSX_LITE.parseXlsxToSheets(buf);
        renderXlsxViewer(box, sheets);
      })
      .catch((err) => {
        showError(`Impossible d’afficher « ${name} » (${err?.message || "erreur"}).`);
      });
    return;
  }

  if (subtype === "markdown" || subtype === "csv" || subtype === "tsv" || subtype === "code") {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((txt) => {
        READER_DOC.text = txt;
        READER_DOC.totalLines = txt.split(/\r?\n/).length;
        READER_DOC.viewMode = (subtype === "markdown" || subtype === "csv" || subtype === "tsv")
          ? (READER_DOC.initialLine ? "source" : "preview")
          : "source";
        const textBlobUrl = trackBlobUrl(URL.createObjectURL(new Blob([txt], { type: "text/plain;charset=utf-8" })));
        READER_DOC.blobUrl = textBlobUrl;
        setHeaderFileActions(textBlobUrl, name, { allowOpen: false, kind: "text" });
        renderCurrentTextSubtype();
        updateChatContextLabel();
        if (READER_DOC.initialLine) {
          setTimeout(() => jumpToLine(READER_DOC.initialLine), 80);
        }
      })
      .catch(() => showError(`Impossible de lire "${name}".`));
    return;
  }

  // Autres formats : téléchargement propre (blob local pour R2)
  if (remote) {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Préparation du téléchargement de « ${safeName} »…</div>`;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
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

/* ---------- Chat contextuel centré sur le fichier ouvert ---------- */

function chatStorageKey() {
  return `em_reader_chat_${READER_DOC.relPath || READER_DOC.name}`;
}

function loadChatHistory() {
  try {
    const raw = sessionStorage.getItem(chatStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-30) : [];
  } catch (_) {
    return [];
  }
}

function saveChatHistory() {
  try {
    sessionStorage.setItem(chatStorageKey(), JSON.stringify(CHAT_HISTORY.slice(-30)));
  } catch (_) { /* ignore */ }
}

function linkifyCitationsInElement(container) {
  if (!container) return;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest("code, pre, .katex, button, a")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);

  // Convertit "p. 3", "page 3", "ligne 42", "l. 42", "L. 42" en boutons de navigation directe.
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

function renderChatMessages() {
  const list = document.getElementById("reader-chat-messages");
  if (!list) return;
  if (!CHAT_HISTORY.length) {
    list.innerHTML = `<div class="reader-chat-empty">Pose une question sur <b>${EM_COMMON.escapeHtml(READER_DOC.name)}</b> : l’IA s’appuie uniquement sur ce fichier et cite les pages ou lignes cliquables.</div>`;
    return;
  }
  list.innerHTML = "";
  for (const msg of CHAT_HISTORY) {
    const div = document.createElement("div");
    div.className = `msg ${msg.role === "user" ? "user" : msg.role === "error" ? "error" : "bot"}`;
    if (msg.role === "assistant") {
      div.classList.add("markdown-body");
      EM_COMMON.renderAiText(div, msg.text || "");
      linkifyCitationsInElement(div);
    } else if (msg.role === "error") {
      div.innerHTML = `<div class="msg-error-header">⚠️ Erreur</div><div class="msg-error-text">${EM_COMMON.escapeHtml(msg.text || "")}</div>`;
    } else {
      div.textContent = msg.text || "";
    }
    list.appendChild(div);
  }
  list.scrollTop = list.scrollHeight;
}

function buildStarterPrompts() {
  if (READER_DOC.subtype === "xlsx") {
    return [
      "Résume le contenu de ce tableau",
      "Quelles sont les tendances ou anomalies clés ?",
      "Explique la structure des colonnes",
    ];
  }
  if (READER_DOC.subtype === "code" || READER_DOC.subtype === "markdown" || READER_DOC.subtype === "csv" || READER_DOC.subtype === "tsv") {
    return [
      "Résume ce fichier et cite les lignes clés",
      "Explique les points complexes étape par étape",
      "Repère d’éventuelles erreurs ou améliorations",
    ];
  }
  return [
    "Résume l’essentiel de ce document",
    "Explique les notions clés avec les numéros de page",
    "Pose-moi 3 questions pour tester ma compréhension",
  ];
}

function initChatPrompts() {
  const el = document.getElementById("reader-chat-prompts");
  if (!el) return;
  const prompts = buildStarterPrompts();
  el.innerHTML = prompts
    .map((p) => `<button type="button" class="reader-prompt-chip">${EM_COMMON.escapeHtml(p)}</button>`)
    .join("");
  el.querySelectorAll(".reader-prompt-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = document.getElementById("reader-chat-input");
      if (inp) {
        inp.value = btn.textContent || "";
        sendChatMessage();
      }
    });
  });
}

function setChatStatus(text) {
  const el = document.getElementById("reader-chat-status");
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = text;
}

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

async function fetchRagSnippetsForCurrentFile(question) {
  if (!window.EM_RAG?.search || !READER_DOC.relPath) return "";
  try {
    const res = await window.EM_RAG.search({
      query: question,
      scope: READER_DOC.slug ? "subject" : "all",
      slug: READER_DOC.slug || null,
      relPaths: [READER_DOC.relPath],
      topK: 6,
      useEmbeddings: false,
      semesterId: READER_DOC.semId || null,
    });
    const list = Array.isArray(res?.results) ? res.results : [];
    const targetLower = READER_DOC.relPath.toLowerCase();
    const matched = list.filter((r) => {
      const rp = String(r.relPath || "").toLowerCase();
      return rp === targetLower || rp.endsWith("/" + targetLower) || targetLower.endsWith("/" + rp);
    });
    if (!matched.length) return "";
    return matched
      .map((r, i) => `[Extrait RAG ${i + 1}${r.page ? ` — p. ${r.page}` : ""}]\n${r.text || ""}`)
      .join("\n\n");
  } catch (_) {
    return "";
  }
}

async function buildFileContextBlocks(question) {
  const blocks = [];
  const statusNotes = [];

  if (READER_DOC.subtype === "pdf" && READER_DOC.blob && READER_DOC.blob.size <= MAX_INLINE_PDF_BYTES) {
    const b64 = await blobToBase64(READER_DOC.blob);
    blocks.push({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: b64 },
    });
    statusNotes.push(`PDF joint (${formatFileSize(READER_DOC.blob.size)})`);
  } else if (READER_DOC.subtype === "image" && READER_DOC.blob && READER_DOC.blob.size <= MAX_INLINE_IMAGE_BYTES) {
    const b64 = await blobToBase64(READER_DOC.blob);
    blocks.push({
      type: "image",
      source: { type: "base64", media_type: READER_DOC.mimeType || "image/png", data: b64 },
    });
    statusNotes.push("Image jointe");
  } else if (READER_DOC.text != null) {
    blocks.push({
      type: "text",
      text: `Contenu numéroté du fichier « ${READER_DOC.name} » :\n\n${numberLinesForAi(READER_DOC.text)}`,
    });
    statusNotes.push(`${READER_DOC.totalLines} lignes`);
  } else if (READER_DOC.subtype === "xlsx" && READER_DOC.sheets) {
    blocks.push({
      type: "text",
      text: `Contenu du classeur Excel « ${READER_DOC.name} » :\n\n${serializeSheetsForAi(READER_DOC.sheets)}`,
    });
    statusNotes.push(`${READER_DOC.sheets.length} feuille(s)`);
  }

  const ragText = await fetchRagSnippetsForCurrentFile(question);
  if (ragText) {
    blocks.push({
      type: "text",
      text: `Extraits RAG indexés pour ce même fichier « ${READER_DOC.name} » :\n\n${ragText}`,
    });
    statusNotes.push("RAG actif");
  }

  return { blocks, statusNote: statusNotes.join(" · ") };
}

function buildSystemPrompt() {
  const citeInstruction = READER_DOC.subtype === "pdf"
    ? "Quand tu fais référence à un passage précis, indique son numéro de page sous la forme « p. N » (ex. p. 3) afin que l’interface rende le lien cliquable."
    : READER_DOC.text != null
      ? "Quand tu fais référence à un passage précis, indique son numéro de ligne sous la forme « ligne N » ou « L. N » (ex. ligne 14) afin que l’interface puisse s’y déplacer et le surligner."
      : "Cite précisément les sections, feuilles ou colonnes concernées.";
  return [
    `Tu es l’assistant pédagogique d’EducMaths intégré au lecteur de fichiers.`,
    `Le sujet exclusif de cette discussion est le fichier actuellement ouvert : « ${READER_DOC.name} ».`,
    `Réponds en français, de manière claire et structurée, avec LaTeX ($...$, $$...$$) pour les formules.`,
    citeInstruction,
    `Si une information n’apparaît pas dans le document fourni, dis-le honnêtement.`,
  ].join("\n");
}

async function sendChatMessage() {
  if (CHAT_BUSY) return;
  const input = document.getElementById("reader-chat-input");
  const sendBtn = document.getElementById("reader-chat-send-btn");
  const question = (input?.value || "").trim();
  if (!question) return;

  if (!window.EM_AI?.callAI) {
    CHAT_HISTORY.push({ role: "error", text: "Module IA indisponible sur cette page." });
    renderChatMessages();
    return;
  }

  CHAT_BUSY = true;
  if (input) input.value = "";
  if (sendBtn) sendBtn.disabled = true;
  CHAT_HISTORY.push({ role: "user", text: question });
  renderChatMessages();
  setChatStatus("Analyse du fichier en cours…");

  try {
    const { blocks, statusNote } = await buildFileContextBlocks(question);
    const hasPdf = blocks.some((b) => b.type === "document");
    const convTurns = CHAT_HISTORY
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-10);

    const messages = convTurns.map((m, idx) => {
      if (idx === convTurns.length - 1 && m.role === "user") {
        return { role: "user", content: [...blocks, { type: "text", text: m.text }] };
      }
      return { role: m.role, content: m.text };
    });

    setChatStatus(`Envoi à l’IA…${statusNote ? ` (${statusNote})` : ""}`);
    const res = await window.EM_AI.callAI({
      system: buildSystemPrompt(),
      messages,
      maxTokens: 2048,
      hasPdf,
      task: "chat",
    });

    CHAT_HISTORY.push({ role: "assistant", text: res?.text || "(Réponse vide)" });
    saveChatHistory();
    renderChatMessages();
    setChatStatus(res?.model ? `Réponse : ${res.providerLabel || res.provider || "IA"} (${res.model})` : "");
  } catch (err) {
    CHAT_HISTORY.push({ role: "error", text: err?.message || "Erreur lors de l’appel IA." });
    renderChatMessages();
    setChatStatus("");
  } finally {
    CHAT_BUSY = false;
    if (sendBtn) sendBtn.disabled = false;
    if (input) input.focus();
  }
}

function toggleChatPanel(forceOpen) {
  const panel = document.getElementById("reader-chat-panel");
  const toggleBtn = document.getElementById("chat-toggle-btn");
  if (!panel) return;
  const open = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  panel.hidden = !open;
  if (toggleBtn) toggleBtn.classList.toggle("active", open);
  if (open && !CHAT_INITIALIZED) {
    CHAT_INITIALIZED = true;
    CHAT_HISTORY = loadChatHistory();
    initChatPrompts();
    renderChatMessages();
  }
  if (open) {
    updateChatContextLabel();
    const inp = document.getElementById("reader-chat-input");
    if (inp) setTimeout(() => inp.focus(), 50);
  }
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

  // Favicon propre à la matière, et au cours s'il est précisé.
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
      if (!window.closed) {
        if (window.history.length > 1) window.history.back();
        else window.location.href = "index.html";
      }
    }, 120);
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

  // Contrôles du chat contextuel
  document.getElementById("chat-toggle-btn")?.addEventListener("click", () => toggleChatPanel());
  document.getElementById("reader-chat-close-btn")?.addEventListener("click", () => toggleChatPanel(false));
  document.getElementById("reader-chat-clear-btn")?.addEventListener("click", () => {
    CHAT_HISTORY = [];
    saveChatHistory();
    renderChatMessages();
    setChatStatus("");
  });
  document.getElementById("reader-chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    sendChatMessage();
  });
  document.getElementById("reader-chat-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage();
    }
  });

  // Fichier Cloud (Cloudflare R2) : récupère une URL signée temporaire.
  const r2Key = qsl("r2");
  if (r2Key) {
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
      const signedUrl = await window.EM_CLOUD.getSignedR2Url(r2Key, "get");
      renderViewer(signedUrl, kind, name);
    } catch (err) {
      showError(err?.message || "Impossible de charger le fichier depuis Cloudflare R2.");
    }
    return;
  }

  // Fichier du dossier local / cloud relatif via ?src=...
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
        const signedUrl = await window.EM_CLOUD.getSignedR2Url(key, "get");
        renderViewer(signedUrl, kind, name);
        return;
      }
    } catch (err) {
      showError(err?.message || "Impossible de charger le fichier depuis Cloudflare R2.");
      return;
    }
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
