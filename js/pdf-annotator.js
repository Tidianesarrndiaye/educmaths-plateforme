/* ============================================================
   EducMaths — EV-31 Phase 2 : Lecteur PDF annotable intégré
   - Rendu fidèle HiDPI via vendor/pdfjs/ (canvas + couche texte)
   - Surlignage multi-couleurs (texte sélectionné OU zone libre
     souris/tactile pour les formules et PDF scannés)
   - Lecture et suppression des annotations /Highlight existantes
   - Écriture de vraies annotations PDF /Highlight (avec stream
     d'apparence /AP) via vendor/pdf-lib/, enregistrées directement
     dans le fichier source (local ou Cloud R2) via Ctrl+S /
     bouton « 💾 Enregistrer », avec réindexation automatique.
   - Pensé mobile-first : fit-width auto, rendu paresseux
     IntersectionObserver, DPR plafonné, barre tactile défilable,
     barre de surlignage ancrée en bas sur petit écran.
   ============================================================ */
(function (root) {
  "use strict";

  const PDFJS_SRC = "vendor/pdfjs/pdf.min.js";
  const PDFJS_WORKER_SRC = "vendor/pdfjs/pdf.worker.min.js";
  const PDFLIB_SRC = "vendor/pdf-lib/pdf-lib.min.js";

  const COLORS = {
    yellow: { key: "yellow", label: "Jaune", rgb: [0.98, 0.80, 0.08], css: "rgba(250, 204, 21, 0.38)", dot: "#facc15" },
    green:  { key: "green",  label: "Vert",  rgb: [0.29, 0.87, 0.50], css: "rgba(74, 222, 128, 0.38)", dot: "#4ade80" },
    blue:   { key: "blue",   label: "Bleu",  rgb: [0.38, 0.65, 0.98], css: "rgba(96, 165, 250, 0.38)", dot: "#60a5fa" },
    pink:   { key: "pink",   label: "Rose",  rgb: [0.96, 0.45, 0.71], css: "rgba(244, 114, 182, 0.38)", dot: "#f472b6" },
  };
  const COLOR_ORDER = ["yellow", "green", "blue", "pink"];
  const HIGHLIGHT_OPACITY = 0.38;

  const _scriptPromises = new Map();

  function loadScriptOnce(src) {
    if (_scriptPromises.has(src)) return _scriptPromises.get(src);
    const p = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-em-vendor="${src}"]`);
      if (existing) {
        if (existing.dataset.loaded === "1") { resolve(); return; }
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error(`Chargement impossible : ${src}`)), { once: true });
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.dataset.emVendor = src;
      s.onload = () => { s.dataset.loaded = "1"; resolve(); };
      s.onerror = () => { _scriptPromises.delete(src); reject(new Error(`Chargement impossible : ${src}`)); };
      document.head.appendChild(s);
    });
    _scriptPromises.set(src, p);
    return p;
  }

  async function ensurePdfJs() {
    if (root.pdfjsLib) return root.pdfjsLib;
    await loadScriptOnce(PDFJS_SRC);
    if (!root.pdfjsLib) throw new Error("pdf.js indisponible dans vendor/pdfjs/.");
    root.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
    return root.pdfjsLib;
  }

  async function ensurePdfLib() {
    if (root.PDFLib) return root.PDFLib;
    await loadScriptOnce(PDFLIB_SRC);
    if (!root.PDFLib) throw new Error("pdf-lib indisponible dans vendor/pdf-lib/.");
    return root.PDFLib;
  }

  function isMobileViewport() {
    return typeof window !== "undefined" && window.innerWidth <= 640;
  }

  function computeOutputScale(vpWidth, vpHeight, {
    devicePixelRatio = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1,
    mobile = isMobileViewport(),
  } = {}) {
    const w = Math.max(1, Number(vpWidth) || 1);
    const h = Math.max(1, Number(vpHeight) || 1);
    const dpr = Math.max(1, Number(devicePixelRatio) || 1);
    // Sur mobile (écrans 3x OLED + pinch-zoom) et sur écrans 1x (formules LaTeX fines),
    // garantit une largeur physique confortable tout en plafonnant la surface mémoire.
    const minTargetWidth = mobile ? 1280 : 1600;
    const minScaleForWidth = minTargetWidth / w;
    const desired = Math.min(mobile ? 3.5 : 3.0, Math.max(dpr, 2, minScaleForWidth));
    const maxPixels = mobile ? 4500000 : 8000000;
    const maxSide = 4096;
    const capByPixels = Math.sqrt(maxPixels / (w * h));
    const capBySide = Math.min(maxSide / w, maxSide / h);
    return Math.max(1, Math.min(desired, capByPixels, capBySide));
  }

  function toPdfDate(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return (
      `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
      `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
    );
  }

  function quadPointsToRects(quads) {
    if (!Array.isArray(quads) || quads.length < 8) return [];
    const rects = [];
    for (let i = 0; i + 7 < quads.length; i += 8) {
      const xs = [quads[i], quads[i + 2], quads[i + 4], quads[i + 6]];
      const ys = [quads[i + 1], quads[i + 3], quads[i + 5], quads[i + 7]];
      const x1 = Math.min(...xs);
      const x2 = Math.max(...xs);
      const y1 = Math.min(...ys);
      const y2 = Math.max(...ys);
      if (x2 - x1 > 0.5 && y2 - y1 > 0.5) rects.push([x1, y1, x2, y2]);
    }
    return rects;
  }

  function mergeLineRects(rects) {
    if (!rects.length) return [];
    const sorted = rects
      .map((r) => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])])
      .filter((r) => (r[2] - r[0]) > 1 && (r[3] - r[1]) > 1)
      .sort((a, b) => (b[3] - a[3]) || (a[0] - b[0]));

    const merged = [];
    for (const r of sorted) {
      const prev = merged[merged.length - 1];
      if (!prev) {
        merged.push([...r]);
        continue;
      }
      const hPrev = prev[3] - prev[1];
      const hCur = r[3] - r[1];
      const overlapY = Math.min(prev[3], r[3]) - Math.max(prev[1], r[1]);
      const sameLine = overlapY > Math.min(hPrev, hCur) * 0.45;
      const closeX = r[0] <= prev[2] + 8 && prev[0] <= r[2] + 8;
      if (sameLine && closeX) {
        prev[0] = Math.min(prev[0], r[0]);
        prev[1] = Math.min(prev[1], r[1]);
        prev[2] = Math.max(prev[2], r[2]);
        prev[3] = Math.max(prev[3], r[3]);
      } else {
        merged.push([...r]);
      }
    }
    return merged;
  }

  function normalizePdfColor(colorArr) {
    // pdf.js renvoie souvent un Uint8ClampedArray (ex. [74, 222, 128]) pour lequel
    // Array.isArray() vaut false : on accepte tout tableau ou TypedArray de longueur >= 3.
    if (!colorArr || typeof colorArr.length !== "number" || colorArr.length < 3) {
      return { rgb: COLORS.yellow.rgb, css: COLORS.yellow.css };
    }
    const c0 = Number(colorArr[0]);
    const c1 = Number(colorArr[1]);
    const c2 = Number(colorArr[2]);
    if (!Number.isFinite(c0) || !Number.isFinite(c1) || !Number.isFinite(c2)) {
      return { rgb: COLORS.yellow.rgb, css: COLORS.yellow.css };
    }
    const maxVal = Math.max(c0, c1, c2);
    const scale = maxVal > 1.01 ? 1 / 255 : 1;
    const r = Math.max(0, Math.min(1, c0 * scale));
    const g = Math.max(0, Math.min(1, c1 * scale));
    const b = Math.max(0, Math.min(1, c2 * scale));
    return {
      rgb: [r, g, b],
      css: `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${HIGHLIGHT_OPACITY})`,
    };
  }

  function rectsBBox(rects) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x1, y1, x2, y2] of rects) {
      if (x1 < minX) minX = x1;
      if (y1 < minY) minY = y1;
      if (x2 > maxX) maxX = x2;
      if (y2 > maxY) maxY = y2;
    }
    return [minX, minY, maxX, maxY];
  }

  function rectsToQuadPoints(rects) {
    const quads = [];
    for (const [x1, y1, x2, y2] of rects) {
      // Spec PDF 1.7 : top-left, top-right, bottom-left, bottom-right
      quads.push(x1, y2, x2, y2, x1, y1, x2, y1);
    }
    return quads;
  }

  function applyHighlightAnnotationsToPdfLib(PDFLib, pdfDoc, { newAnnotations = [], deletedExisting = [] } = {}) {
    const { PDFName, PDFNumber, PDFArray, PDFString, PDFDict } = PDFLib;
    const pages = pdfDoc.getPages();

    // 1. Suppression des annotations /Highlight existantes marquées supprimées
    if (deletedExisting.length) {
      const byPage = new Map();
      for (const del of deletedExisting) {
        if (!byPage.has(del.pageNum)) byPage.set(del.pageNum, []);
        byPage.get(del.pageNum).push(del);
      }
      for (const [pageNum, dels] of byPage.entries()) {
        const page = pages[pageNum - 1];
        if (!page) continue;
        const annots = page.node.Annots();
        if (!annots) continue;
        const kept = [];
        for (let i = 0; i < annots.size(); i++) {
          const entry = annots.get(i);
          const dict = pdfDoc.context.lookupMaybe(entry, PDFDict);
          if (!dict) { kept.push(entry); continue; }
          const subtype = dict.get(PDFName.of("Subtype"));
          if (subtype?.toString() !== "/Highlight") { kept.push(entry); continue; }
          const rectObj = pdfDoc.context.lookupMaybe(dict.get(PDFName.of("Rect")), PDFArray);
          const rectNums = rectObj ? rectObj.asArray().map((n) => Number(n?.asNumber?.() ?? n)) : null;
          let shouldDelete = false;
          for (const del of dels) {
            if (del.refString && entry?.toString?.() === del.refString) {
              shouldDelete = true;
              break;
            }
            if (rectNums && rectNums.length === 4 && del.bbox) {
              const eps = 2.5;
              const match =
                Math.abs(rectNums[0] - del.bbox[0]) < eps &&
                Math.abs(rectNums[1] - del.bbox[1]) < eps &&
                Math.abs(rectNums[2] - del.bbox[2]) < eps &&
                Math.abs(rectNums[3] - del.bbox[3]) < eps;
              if (match) { shouldDelete = true; break; }
            }
          }
          if (!shouldDelete) kept.push(entry);
        }
        const newAnnotsArr = pdfDoc.context.obj(kept);
        page.node.set(PDFName.of("Annots"), newAnnotsArr);
      }
    }

    // 2. Ajout des nouvelles annotations /Highlight avec flux d'apparence (/AP)
    for (const ann of newAnnotations) {
      const page = pages[ann.pageNum - 1];
      if (!page || !ann.rectsPdf?.length) continue;
      const [bx1, by1, bx2, by2] = rectsBBox(ann.rectsPdf);
      const pad = 0.5;
      const bbox = [bx1 - pad, by1 - pad, bx2 + pad, by2 + pad];
      const [r, g, b] = ann.rgb || COLORS.yellow.rgb;
      const quads = rectsToQuadPoints(ann.rectsPdf);

      // Stream d'apparence visuelle en mode Normal (fidèle sur fond blanc ET sur diapos sombres)
      const gsDict = pdfDoc.context.obj({
        Type: "ExtGState",
        ca: HIGHLIGHT_OPACITY,
        CA: HIGHLIGHT_OPACITY,
        BM: "Normal",
      });
      const gsRef = pdfDoc.context.register(gsDict);
      const drawOps = [
        "q",
        "/GS1 gs",
        `${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)} rg`,
        ...ann.rectsPdf.map(([x1, y1, x2, y2]) =>
          `${x1.toFixed(2)} ${y1.toFixed(2)} ${(x2 - x1).toFixed(2)} ${(y2 - y1).toFixed(2)} re f`
        ),
        "Q",
      ].join("\n");
      const apStream = pdfDoc.context.flateStream(drawOps, {
        Type: "XObject",
        Subtype: "Form",
        FormType: 1,
        BBox: bbox,
        Resources: { ExtGState: { GS1: gsRef } },
      });
      const apRef = pdfDoc.context.register(apStream);

      const dictObj = {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: bbox,
        QuadPoints: quads,
        C: [r, g, b],
        CA: HIGHLIGHT_OPACITY,
        F: 4, // Flag Print
        M: PDFString.of(toPdfDate(new Date())),
        AP: { N: apRef },
      };
      // N'écrit /Contents (ni /T) que s'il s'agit d'un vrai commentaire utilisateur :
      // sinon Edge/Chrome affichent une icône de bulle de commentaire et une note popup.
      if (ann.contents) {
        dictObj.T = PDFString.of("EducMaths");
        dictObj.Contents = PDFString.of(String(ann.contents).slice(0, 500));
      }
      const annotRef = pdfDoc.context.register(pdfDoc.context.obj(dictObj));

      let annots = page.node.Annots();
      if (!annots) {
        annots = pdfDoc.context.obj([]);
        page.node.set(PDFName.of("Annots"), annots);
      }
      annots.push(annotRef);
    }

    // Garde l'API PDFNumber référencée (évite warnings de lint si inutilisé)
    void PDFNumber;
  }

  let _activeInstance = null;

  async function mount(container, {
    bytes,
    fileName = "Document.pdf",
    initialPage = null,
    initialOffsetRatio = 0,
    canSave = true,
    onSave = null,
    onDirtyChange = null,
    onPageChange = null,
  } = {}) {
    if (_activeInstance) {
      _activeInstance.destroy();
      _activeInstance = null;
    }
    const pdfjsLib = await ensurePdfJs();

    let rawBytes = bytes instanceof Uint8Array
      ? bytes.slice()
      : new Uint8Array(bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes);

    let pdfDoc = await pdfjsLib.getDocument({ data: rawBytes.slice() }).promise;
    const numPages = pdfDoc.numPages;

    const state = {
      destroyed: false,
      currentPage: Math.max(1, Math.min(numPages, parseInt(initialPage, 10) || 1)),
      scale: 1.0,
      fitMode: "auto", // "auto" | "page" | "width" | "manual"
      activeTool: "select", // "select" | "highlight" | "box" | "erase"
      activeColor: "yellow",
      saving: false,
      existingAnnotations: [], // { id, refString, pageNum, rectsPdf, bbox, rgb, css, contents, deleted }
      newAnnotations: [],      // { id, pageNum, rectsPdf, rgb, css, colorKey, contents }
      history: [],
      redoStack: [],
      pageMeta: new Map(),     // pageNum -> { el, canvas, textLayer, annotLayer, renderedScale, rendering, viewport, widthPts, heightPts, drawOverlay }
      basePageWidthPts: 595,
      basePageHeightPts: 842,
      basePageAspect: 1.414,
    };

    try {
      const firstPage = await pdfDoc.getPage(1);
      const vp1 = firstPage.getViewport({ scale: 1 });
      state.basePageWidthPts = vp1.width || 595;
      state.basePageHeightPts = vp1.height || 842;
      if (vp1.width > 0 && vp1.height > 0) {
        state.basePageAspect = vp1.height / vp1.width;
      }
    } catch (_) { /* default A4 */ }

    const getPageBaseSize = (pageNum) => {
      const meta = state.pageMeta?.get(pageNum);
      return {
        w: meta?.widthPts || state.basePageWidthPts || 595,
        h: meta?.heightPts || state.basePageHeightPts || 842,
      };
    };

    const computeFitScale = (mode = state.fitMode) => {
      const availW = (scrollEl?.clientWidth || container.clientWidth || window.innerWidth) - (isMobileViewport() ? 16 : 36);
      const availH = (scrollEl?.clientHeight || container.clientHeight || (window.innerHeight - 90)) - 24;
      const { w, h } = getPageBaseSize(state.currentPage);
      const scaleW = Math.max(200, availW) / w;
      const scaleH = Math.max(200, availH) / h;
      if (mode === "page") {
        return Math.max(0.2, Math.min(5.0, Math.min(scaleW, scaleH)));
      }
      if (mode === "width") {
        return Math.max(0.2, Math.min(5.0, scaleW));
      }
      // Mode "auto" (confort de lecture) :
      // - Mobile : largeur complète de l'écran.
      // - Paysage / Beamer sur desktop : page entière visible d'un coup.
      // - Portrait (A4) sur desktop : largeur de lecture confortable (~860 px max, jamais 208 % géant).
      if (isMobileViewport()) {
        return Math.max(0.2, Math.min(3.0, scaleW));
      }
      if (w >= h) {
        return Math.max(0.2, Math.min(5.0, Math.min(scaleW, scaleH)));
      }
      const comfortableWidthPx = Math.min(availW, 860);
      return Math.max(0.2, Math.min(2.0, comfortableWidthPx / w));
    };

    container.innerHTML = `
      <div class="pdfa-root">
        <div class="pdfa-toolbar" role="toolbar" aria-label="Outils PDF et surlignage">
          <div class="pdfa-group">
            <button type="button" class="pdfa-btn active" data-pdfa-tool="select" title="Sélection libre" aria-label="Sélection libre">↖<span class="pdfa-lbl">Sélection</span></button>
            <div class="pdfa-hl-split">
              <button type="button" class="pdfa-btn pdfa-hl-main" data-pdfa-tool="highlight" title="Surligner le texte sélectionné (couleur active)" aria-label="Surligner">🖍<span class="pdfa-lbl">Surligner</span><span class="pdfa-hl-dot" id="pdfa-active-dot" style="background:${COLORS[state.activeColor].dot};"></span></button>
              <button type="button" class="pdfa-btn pdfa-hl-caret" id="pdfa-color-menu-btn" title="Choisir la couleur de surlignage" aria-label="Couleur de surlignage" aria-haspopup="menu" aria-expanded="false">▾</button>
              <div class="pdfa-color-menu" id="pdfa-color-menu" role="menu" hidden>
                ${COLOR_ORDER.map((k) => {
                  const c = COLORS[k];
                  return `<button type="button" class="pdfa-color-opt${k === state.activeColor ? " active" : ""}" data-pdfa-color="${k}" role="menuitemradio" aria-checked="${k === state.activeColor}"><span class="dot" style="background:${c.dot};"></span><span>${c.label}</span></button>`;
                }).join("")}
              </div>
            </div>
            <button type="button" class="pdfa-btn" data-pdfa-tool="box" title="Surligner une zone (formule / scan)" aria-label="Surligner une zone">▭<span class="pdfa-lbl">Zone</span></button>
            <button type="button" class="pdfa-btn" data-pdfa-tool="erase" title="Gomme : cliquer un surlignage pour le supprimer" aria-label="Gomme">⌫<span class="pdfa-lbl">Gomme</span></button>
          </div>
          <div class="pdfa-sep"></div>
          <div class="pdfa-group">
            <button type="button" class="pdfa-btn" data-pdfa-action="undo" title="Annuler (Ctrl+Z)" disabled>↶</button>
            <button type="button" class="pdfa-btn" data-pdfa-action="redo" title="Rétablir (Ctrl+Shift+Z)" disabled>↷</button>
          </div>
          <div class="pdfa-sep"></div>
          <div class="pdfa-group">
            <button type="button" class="pdfa-btn" data-pdfa-action="prev" title="Page précédente">‹</button>
            <input type="number" class="pdfa-page-input" min="1" max="${numPages}" value="${state.currentPage}" aria-label="Page actuelle" />
            <span class="pdfa-page-total">/ ${numPages}</span>
            <button type="button" class="pdfa-btn" data-pdfa-action="next" title="Page suivante">›</button>
          </div>
          <div class="pdfa-sep"></div>
          <div class="pdfa-group">
            <button type="button" class="pdfa-btn" data-pdfa-action="zoom-out" title="Dézoomer">−</button>
            <button type="button" class="pdfa-zoom-label" data-pdfa-action="zoom-reset" title="Revenir au zoom confort (Auto)">100%</button>
            <button type="button" class="pdfa-btn" data-pdfa-action="zoom-in" title="Zoomer">+</button>
            <button type="button" class="pdfa-btn active" data-pdfa-action="fit-toggle" title="Confort lecture — cliquer pour : Page entière → Pleine largeur">⤢</button>
          </div>
          ${canSave ? `
          <div class="pdfa-sep pdfa-sep-save"></div>
          <div class="pdfa-group pdfa-save-group">
            <button type="button" class="pdfa-btn pdfa-save-btn" data-pdfa-action="save" title="Enregistrer dans le fichier source (Ctrl+S)" disabled>💾 <span class="pdfa-save-lbl">Enregistrer</span></button>
          </div>` : ""}
        </div>
        <div class="pdfa-scroll" tabindex="0">
          <div class="pdfa-pages"></div>
        </div>
        <div class="pdfa-float-bar" role="toolbar" aria-label="Surligner la sélection" hidden>
          ${COLOR_ORDER.map((k) => {
            const c = COLORS[k];
            return `<button type="button" class="pdfa-color-btn" data-pdfa-float-color="${k}" title="Surligner en ${c.label.toLowerCase()}" aria-label="Surligner en ${c.label.toLowerCase()}"><span style="background:${c.dot};"></span></button>`;
          }).join("")}
        </div>
      </div>
    `;

    const rootEl = container.querySelector(".pdfa-root");
    const scrollEl = container.querySelector(".pdfa-scroll");
    const pagesEl = container.querySelector(".pdfa-pages");
    const pageInput = container.querySelector(".pdfa-page-input");
    const zoomLabel = container.querySelector(".pdfa-zoom-label");
    const fitBtn = container.querySelector('[data-pdfa-action="fit-toggle"]');
    const undoBtn = container.querySelector('[data-pdfa-action="undo"]');
    const redoBtn = container.querySelector('[data-pdfa-action="redo"]');
    const toolbarEl = container.querySelector(".pdfa-toolbar");
    const hlSplitEl = container.querySelector(".pdfa-hl-split");
    const colorMenuBtn = container.querySelector("#pdfa-color-menu-btn");
    const colorMenu = container.querySelector("#pdfa-color-menu");
    const activeDotEl = container.querySelector("#pdfa-active-dot");
    const saveBtn = container.querySelector('[data-pdfa-action="save"]');
    const saveLbl = container.querySelector(".pdfa-save-lbl");
    const floatBar = container.querySelector(".pdfa-float-bar");

    state.scale = computeFitScale("auto");
    if (zoomLabel) zoomLabel.textContent = `${Math.round(state.scale * 100)}%`;

    function updateFitButton() {
      if (!fitBtn) return;
      if (state.fitMode === "auto") {
        fitBtn.textContent = "⤢";
        fitBtn.title = "Confort lecture (Auto) — cliquer pour Page entière";
        fitBtn.classList.add("active");
      } else if (state.fitMode === "page") {
        fitBtn.textContent = "⊡";
        fitBtn.title = "Page entière — cliquer pour Pleine largeur";
        fitBtn.classList.add("active");
      } else if (state.fitMode === "width") {
        fitBtn.textContent = "↔";
        fitBtn.title = "Pleine largeur — cliquer pour Confort lecture (Auto)";
        fitBtn.classList.add("active");
      } else {
        fitBtn.textContent = "⤢";
        fitBtn.title = "Ajuster : Auto / Page entière / Pleine largeur";
        fitBtn.classList.remove("active");
      }
    }

    function dirtyCount() {
      const delExisting = state.existingAnnotations.filter((a) => a.deleted).length;
      return state.newAnnotations.length + delExisting;
    }

    function updateControls() {
      const dirty = dirtyCount();
      if (undoBtn) undoBtn.disabled = state.history.length === 0;
      if (redoBtn) redoBtn.disabled = state.redoStack.length === 0;
      if (saveBtn) {
        saveBtn.disabled = state.saving || dirty === 0;
        saveBtn.classList.toggle("is-dirty", dirty > 0 && !state.saving);
        if (saveLbl) {
          saveLbl.textContent = state.saving
            ? "Enregistrement…"
            : dirty > 0
              ? `Enregistrer (${dirty})`
              : "Enregistrer";
        }
      }
      rootEl.classList.toggle("tool-erase", state.activeTool === "erase");
      rootEl.classList.toggle("tool-box", state.activeTool === "box");
      rootEl.classList.toggle("tool-highlight", state.activeTool === "highlight");
      if (typeof onDirtyChange === "function") onDirtyChange(dirty);
    }

    function setTool(tool) {
      state.activeTool = tool;
      container.querySelectorAll("[data-pdfa-tool]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-pdfa-tool") === tool);
      });
      hideFloatBar();
      updateControls();
    }

    function setColor(colorKey) {
      if (!COLORS[colorKey]) return;
      state.activeColor = colorKey;
      if (activeDotEl) activeDotEl.style.background = COLORS[colorKey].dot;
      container.querySelectorAll("[data-pdfa-color]").forEach((btn) => {
        const isActive = btn.getAttribute("data-pdfa-color") === colorKey;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-checked", String(isActive));
      });
    }

    function positionColorMenu() {
      if (!colorMenu || colorMenu.hidden) return;
      const anchor = hlSplitEl || colorMenuBtn;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const menuW = Math.max(126, colorMenu.offsetWidth || 126);
      const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.left));
      const top = Math.max(8, Math.min(window.innerHeight - 150, rect.bottom + 5));
      colorMenu.style.left = `${left}px`;
      colorMenu.style.top = `${top}px`;
    }

    function setColorMenuOpen(open) {
      if (!colorMenu || !colorMenuBtn) return;
      colorMenu.hidden = !open;
      colorMenuBtn.setAttribute("aria-expanded", String(Boolean(open)));
      if (open) positionColorMenu();
    }

    function hideFloatBar() {
      if (floatBar) floatBar.hidden = true;
    }

    function drawPageAnnotations(pageNum) {
      const meta = state.pageMeta.get(pageNum);
      if (!meta || !meta.annotLayer || !meta.viewport) return;
      const layer = meta.annotLayer;
      layer.innerHTML = "";
      const vp = meta.viewport;

      const drawOne = (ann, isExisting) => {
        for (const pdfRect of ann.rectsPdf) {
          const [sx1, sy1, sx2, sy2] = vp.convertToViewportRectangle(pdfRect);
          const left = Math.min(sx1, sx2);
          const top = Math.min(sy1, sy2);
          const width = Math.max(2, Math.abs(sx2 - sx1));
          const height = Math.max(2, Math.abs(sy2 - sy1));
          const div = document.createElement("div");
          div.className = "pdfa-hl";
          div.style.left = `${left}px`;
          div.style.top = `${top}px`;
          div.style.width = `${width}px`;
          div.style.height = `${height}px`;
          div.style.background = ann.css;
          div.title = state.activeTool === "erase"
            ? "Cliquer pour supprimer ce surlignage"
            : (ann.contents || "Surlignage");
          div.addEventListener("click", (ev) => {
            if (state.activeTool !== "erase") return;
            ev.preventDefault();
            ev.stopPropagation();
            if (isExisting) {
              ann.deleted = true;
              state.history.push({ type: "deleteExisting", id: ann.id });
              state.redoStack = [];
            } else {
              const idx = state.newAnnotations.indexOf(ann);
              if (idx >= 0) {
                state.newAnnotations.splice(idx, 1);
                state.history.push({ type: "deleteNew", ann });
                state.redoStack = [];
              }
            }
            drawPageAnnotations(pageNum);
            updateControls();
          });
          layer.appendChild(div);
        }
      };

      for (const ann of state.existingAnnotations) {
        if (ann.pageNum === pageNum && !ann.deleted) drawOne(ann, true);
      }
      for (const ann of state.newAnnotations) {
        if (ann.pageNum === pageNum) drawOne(ann, false);
      }
    }

    function buildPagePlaceholders() {
      pagesEl.innerHTML = "";
      state.pageMeta.clear();
      const approxW = Math.round(state.basePageWidthPts * state.scale);
      const approxH = Math.round(approxW * state.basePageAspect);

      for (let p = 1; p <= numPages; p++) {
        const pageEl = document.createElement("div");
        pageEl.className = "pdfa-page";
        pageEl.dataset.page = String(p);
        pageEl.style.width = `${approxW}px`;
        pageEl.style.height = `${approxH}px`;

        const canvas = document.createElement("canvas");
        canvas.className = "pdfa-canvas";
        const annotLayer = document.createElement("div");
        annotLayer.className = "pdfa-annot-layer";
        const textLayer = document.createElement("div");
        textLayer.className = "pdfa-text-layer";
        const drawOverlay = document.createElement("div");
        drawOverlay.className = "pdfa-draw-overlay";

        pageEl.appendChild(canvas);
        pageEl.appendChild(annotLayer);
        pageEl.appendChild(textLayer);
        pageEl.appendChild(drawOverlay);
        pagesEl.appendChild(pageEl);

        const meta = {
          pageNum: p,
          el: pageEl,
          canvas,
          annotLayer,
          textLayer,
          drawOverlay,
          renderedScale: 0,
          rendering: false,
          viewport: null,
          widthPts: state.basePageWidthPts,
          heightPts: state.basePageWidthPts * state.basePageAspect,
          annotsLoaded: false,
        };
        state.pageMeta.set(p, meta);
        bindBoxDraw(drawOverlay, meta);
      }
    }

    function bindBoxDraw(overlay, meta) {
      let startX = 0, startY = 0, activeBox = null, pointerId = null;

      overlay.addEventListener("pointerdown", (ev) => {
        if (state.activeTool !== "box" || !meta.viewport) return;
        if (ev.button !== 0 && ev.pointerType === "mouse") return;
        ev.preventDefault();
        pointerId = ev.pointerId;
        try { overlay.setPointerCapture(pointerId); } catch (_) { /* ignore */ }
        const rect = overlay.getBoundingClientRect();
        startX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        startY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        activeBox = document.createElement("div");
        activeBox.className = "pdfa-draw-preview";
        activeBox.style.background = COLORS[state.activeColor].css;
        activeBox.style.left = `${startX}px`;
        activeBox.style.top = `${startY}px`;
        activeBox.style.width = "0px";
        activeBox.style.height = "0px";
        overlay.appendChild(activeBox);
      });

      overlay.addEventListener("pointermove", (ev) => {
        if (!activeBox || ev.pointerId !== pointerId) return;
        ev.preventDefault();
        const rect = overlay.getBoundingClientRect();
        const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        activeBox.style.left = `${Math.min(startX, curX)}px`;
        activeBox.style.top = `${Math.min(startY, curY)}px`;
        activeBox.style.width = `${Math.abs(curX - startX)}px`;
        activeBox.style.height = `${Math.abs(curY - startY)}px`;
      });

      const finish = (ev) => {
        if (!activeBox || ev.pointerId !== pointerId) return;
        const rect = overlay.getBoundingClientRect();
        const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        try { activeBox.remove(); } catch (_) { /* ignore */ }
        activeBox = null;
        pointerId = null;

        const left = Math.min(startX, curX);
        const top = Math.min(startY, curY);
        const right = Math.max(startX, curX);
        const bottom = Math.max(startY, curY);
        if (right - left < 6 || bottom - top < 6) return;

        const [px1, py1] = meta.viewport.convertToPdfPoint(left, bottom);
        const [px2, py2] = meta.viewport.convertToPdfPoint(right, top);
        const pdfRect = [Math.min(px1, px2), Math.min(py1, py2), Math.max(px1, px2), Math.max(py1, py2)];
        addNewHighlight(meta.pageNum, [pdfRect], state.activeColor, "");
      };

      overlay.addEventListener("pointerup", finish);
      overlay.addEventListener("pointercancel", finish);
    }

    function addNewHighlight(pageNum, rectsPdf, colorKey, contents = "") {
      const merged = mergeLineRects(rectsPdf);
      if (!merged.length) return;
      const c = COLORS[colorKey] || COLORS.yellow;
      const ann = {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        pageNum,
        rectsPdf: merged,
        colorKey: c.key,
        rgb: c.rgb,
        css: c.css,
        contents: String(contents || "").trim(),
      };
      state.newAnnotations.push(ann);
      state.history.push({ type: "add", id: ann.id, ann, pageNum });
      state.redoStack = [];
      drawPageAnnotations(pageNum);
      updateControls();
    }

    function captureSelectionHighlight(colorKey) {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
      const range = sel.getRangeAt(0);
      const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 1.5 && r.height > 1.5);
      if (!clientRects.length) return false;

      const rectsByPage = new Map();

      for (const meta of state.pageMeta.values()) {
        if (!meta.viewport) continue;
        const pageRect = meta.el.getBoundingClientRect();
        if (pageRect.bottom < 0 && pageRect.height === 0) continue;
        const hits = [];
        for (const cr of clientRects) {
          const left = Math.max(cr.left, pageRect.left) - pageRect.left;
          const right = Math.min(cr.right, pageRect.right) - pageRect.left;
          const top = Math.max(cr.top, pageRect.top) - pageRect.top;
          const bottom = Math.min(cr.bottom, pageRect.bottom) - pageRect.top;
          if (right - left <= 1 || bottom - top <= 1) continue;
          const [px1, py1] = meta.viewport.convertToPdfPoint(left, bottom);
          const [px2, py2] = meta.viewport.convertToPdfPoint(right, top);
          hits.push([Math.min(px1, px2), Math.min(py1, py2), Math.max(px1, px2), Math.max(py1, py2)]);
        }
        if (hits.length) rectsByPage.set(meta.pageNum, hits);
      }

      if (!rectsByPage.size) return false;
      for (const [pageNum, rects] of rectsByPage.entries()) {
        // Surlignage pur sans /Contents pour éviter l'icône commentaire dans Edge/Chrome/Acrobat
        addNewHighlight(pageNum, rects, colorKey, "");
      }
      try { sel.removeAllRanges(); } catch (_) { /* ignore */ }
      hideFloatBar();
      return true;
    }

    function showFloatBarForSelection() {
      // Sur desktop, on n'affiche jamais de pop-up flottante près du texte sélectionné :
      // elle entre en conflit avec le mini-menu natif d'Edge (Copilot/Copier/Rechercher)
      // et d'autres navigateurs. Les pastilles de la barre supérieure restent toujours accessibles.
      if (!isMobileViewport() || !floatBar) {
        hideFloatBar();
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideFloatBar();
        return;
      }
      const anchor = sel.anchorNode;
      if (!anchor || !pagesEl.contains(anchor.nodeType === 1 ? anchor : anchor.parentElement)) {
        hideFloatBar();
        return;
      }
      floatBar.hidden = false;
      floatBar.classList.add("is-docked");
      floatBar.style.left = "";
      floatBar.style.top = "";
    }

    function pruneDistantCanvases(centerPage) {
      const keepRadius = isMobileViewport() ? 8 : 14;
      for (const [p, m] of state.pageMeta.entries()) {
        if (Math.abs(p - centerPage) <= keepRadius) continue;
        if (m.rendering || !m.renderedScale) continue;
        if (m.canvas && (m.canvas.width > 0 || m.canvas.height > 0)) {
          m.canvas.width = 0;
          m.canvas.height = 0;
          m.renderedScale = 0;
        }
      }
    }

    async function renderPage(pageNum) {
      if (state.destroyed) return;
      const meta = state.pageMeta.get(pageNum);
      if (!meta || meta.rendering || meta.renderedScale === state.scale) return;
      meta.rendering = true;
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (state.destroyed) return;
        const vp1 = page.getViewport({ scale: 1 });
        if (vp1.width > 0 && vp1.height > 0) {
          meta.widthPts = vp1.width;
          meta.heightPts = vp1.height;
        }
        const vp = page.getViewport({ scale: state.scale });
        const outputScale = computeOutputScale(vp.width, vp.height);

        const cssW = Math.floor(vp.width);
        const cssH = Math.floor(vp.height);
        meta.viewport = vp;
        meta.el.style.width = `${cssW}px`;
        meta.el.style.height = `${cssH}px`;
        meta.el.style.setProperty("--scale-factor", String(vp.scale));

        meta.canvas.width = Math.max(1, Math.round(vp.width * outputScale));
        meta.canvas.height = Math.max(1, Math.round(vp.height * outputScale));
        meta.canvas.style.width = `${cssW}px`;
        meta.canvas.style.height = `${cssH}px`;

        const ctx = meta.canvas.getContext("2d", { alpha: false });
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
        // Désactive le dessin des annotations dans le canvas pdf.js : sinon les /Highlight
        // sont peints deux fois (canvas + .pdfa-annot-layer) et ne disparaissent pas à la gomme.
        const disableAnnots = pdfjsLib.AnnotationMode?.DISABLE ?? 0;
        await page.render({ canvasContext: ctx, viewport: vp, transform, annotationMode: disableAnnots }).promise;
        if (state.destroyed) return;

        // Couche texte sélectionnable
        meta.textLayer.innerHTML = "";
        meta.textLayer.style.width = `${Math.floor(vp.width)}px`;
        meta.textLayer.style.height = `${Math.floor(vp.height)}px`;
        const textContent = await page.getTextContent();
        if (state.destroyed) return;
        if (typeof pdfjsLib.renderTextLayer === "function") {
          const task = pdfjsLib.renderTextLayer({
            textContentSource: textContent,
            container: meta.textLayer,
            viewport: vp,
            textDivs: [],
          });
          await task.promise;
        }

        // Chargement unique des annotations /Highlight déjà présentes dans le PDF
        if (!meta.annotsLoaded) {
          meta.annotsLoaded = true;
          const annots = await page.getAnnotations().catch(() => []);
          for (const a of annots) {
            if (a.subtype !== "Highlight") continue;
            const rectsPdf = quadPointsToRects(a.quadPoints).length
              ? quadPointsToRects(a.quadPoints)
              : (Array.isArray(a.rect) && a.rect.length === 4 ? [a.rect] : []);
            if (!rectsPdf.length) continue;
            const normCol = normalizePdfColor(a.color);
            state.existingAnnotations.push({
              id: a.id || `ex-${pageNum}-${state.existingAnnotations.length}`,
              refString: a.id ? `${a.id}` : "",
              pageNum,
              rectsPdf,
              bbox: rectsBBox(rectsPdf),
              rgb: normCol.rgb,
              css: normCol.css,
              contents: a.contents || "",
              deleted: false,
            });
          }
        }

        meta.renderedScale = state.scale;
        drawPageAnnotations(pageNum);
        pruneDistantCanvases(state.currentPage);
      } catch (err) {
        if (!state.destroyed) console.warn("PDF render page error:", pageNum, err);
      } finally {
        meta.rendering = false;
      }
    }

    let io = null;
    function observePages() {
      if (io) io.disconnect();
      io = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const p = Number(entry.target.dataset.page);
          if (entry.isIntersecting && p) {
            renderPage(p);
            if (p > 1) renderPage(p - 1);
            if (p < numPages) renderPage(p + 1);
          }
        }
      }, { root: scrollEl, rootMargin: "450px 0px" });
      for (const meta of state.pageMeta.values()) io.observe(meta.el);
    }

    let isRestoringInitial = false;
    let pageSaveTimer = null;

    function computeCurrentPageOffsetRatio() {
      const meta = state.pageMeta.get(state.currentPage);
      if (!meta || !meta.el || !meta.el.offsetHeight) return 0;
      const delta = scrollEl.scrollTop - meta.el.offsetTop;
      if (delta <= 0) return 0;
      return Math.max(0, Math.min(0.95, delta / meta.el.offsetHeight));
    }

    function emitPageChange() {
      if (state.destroyed || isRestoringInitial || typeof onPageChange !== "function") return;
      try {
        onPageChange({
          page: state.currentPage,
          numPages,
          pageOffsetRatio: computeCurrentPageOffsetRatio(),
        });
      } catch (_) { /* ignore */ }
    }

    function schedulePageChange(immediate = false) {
      if (state.destroyed || isRestoringInitial || typeof onPageChange !== "function") return;
      clearTimeout(pageSaveTimer);
      if (immediate) {
        emitPageChange();
      } else {
        pageSaveTimer = setTimeout(emitPageChange, 220);
      }
    }

    function updateCurrentPageOnScroll() {
      if (isRestoringInitial) return;
      const mid = scrollEl.scrollTop + scrollEl.clientHeight * 0.3;
      let best = state.currentPage;
      for (const meta of state.pageMeta.values()) {
        if (meta.el.offsetTop <= mid) best = meta.pageNum;
        else break;
      }
      const changed = best !== state.currentPage;
      if (changed) {
        state.currentPage = best;
        if (pageInput && document.activeElement !== pageInput) {
          pageInput.value = String(best);
        }
      }
      schedulePageChange(changed);
    }

    function jumpToPage(n, { instant = false, offsetRatio = 0 } = {}) {
      const p = Math.max(1, Math.min(numPages, parseInt(n, 10) || 1));
      state.currentPage = p;
      if (pageInput) pageInput.value = String(p);
      const meta = state.pageMeta.get(p);
      if (!meta) return;
      const ratio = Math.max(0, Math.min(0.95, Number(offsetRatio) || 0));
      if (instant) {
        const extra = ratio > 0 ? Math.round(ratio * (meta.el.offsetHeight || 0)) : 0;
        scrollEl.scrollTop = Math.max(0, meta.el.offsetTop + extra - 10);
      } else {
        meta.el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      renderPage(p);
      if (p > 1) renderPage(p - 1);
      if (p < numPages) renderPage(p + 1);
      if (!isRestoringInitial) schedulePageChange(true);
    }

    function applyZoom(newScale, { fitMode = "manual" } = {}) {
      state.fitMode = fitMode;
      state.scale = Math.max(0.2, Math.min(5.0, newScale));
      if (zoomLabel) zoomLabel.textContent = `${Math.round(state.scale * 100)}%`;
      updateFitButton();
      for (const meta of state.pageMeta.values()) {
        meta.renderedScale = 0;
        const w = Math.floor((meta.widthPts || state.basePageWidthPts) * state.scale);
        const h = Math.floor((meta.heightPts || state.basePageHeightPts) * state.scale);
        meta.el.style.width = `${w}px`;
        meta.el.style.height = `${h}px`;
        if (meta.canvas && meta.canvas.width > 0) {
          meta.canvas.style.width = `${w}px`;
          meta.canvas.style.height = `${h}px`;
        }
      }
      renderPage(state.currentPage);
      if (state.currentPage > 1) renderPage(state.currentPage - 1);
      if (state.currentPage < numPages) renderPage(state.currentPage + 1);
    }

    function undo() {
      const last = state.history.pop();
      if (!last) return;
      if (last.type === "add") {
        const idx = state.newAnnotations.findIndex((a) => a.id === last.id);
        if (idx >= 0) {
          const [removed] = state.newAnnotations.splice(idx, 1);
          last.ann = removed;
          drawPageAnnotations(removed.pageNum);
        }
      } else if (last.type === "deleteNew") {
        state.newAnnotations.push(last.ann);
        drawPageAnnotations(last.ann.pageNum);
      } else if (last.type === "deleteExisting") {
        const target = state.existingAnnotations.find((a) => a.id === last.id);
        if (target) {
          target.deleted = false;
          drawPageAnnotations(target.pageNum);
        }
      }
      state.redoStack.push(last);
      updateControls();
    }

    function redo() {
      const entry = state.redoStack.pop();
      if (!entry) return;
      if (entry.type === "add" && entry.ann) {
        state.newAnnotations.push(entry.ann);
        drawPageAnnotations(entry.ann.pageNum);
      } else if (entry.type === "deleteNew" && entry.ann) {
        const idx = state.newAnnotations.findIndex((a) => a.id === entry.ann.id);
        if (idx >= 0) {
          state.newAnnotations.splice(idx, 1);
          drawPageAnnotations(entry.ann.pageNum);
        }
      } else if (entry.type === "deleteExisting") {
        const target = state.existingAnnotations.find((a) => a.id === entry.id);
        if (target) {
          target.deleted = true;
          drawPageAnnotations(target.pageNum);
        }
      }
      state.history.push(entry);
      updateControls();
    }

    async function save() {
      if (!canSave || typeof onSave !== "function" || state.saving) return;
      if (dirtyCount() === 0) return;
      state.saving = true;
      updateControls();
      try {
        const PDFLib = await ensurePdfLib();
        const doc = await PDFLib.PDFDocument.load(rawBytes.slice(), { ignoreEncryption: true });
        const deletedExisting = state.existingAnnotations.filter((a) => a.deleted);
        applyHighlightAnnotationsToPdfLib(PDFLib, doc, {
          newAnnotations: state.newAnnotations,
          deletedExisting,
        });
        const savedBytes = await doc.save();
        const file = new File([savedBytes], fileName, { type: "application/pdf" });
        await onSave(file, savedBytes);

        // Valide le nouvel état : les nouveaux surlignages deviennent existants
        rawBytes = new Uint8Array(savedBytes);
        state.existingAnnotations = state.existingAnnotations.filter((a) => !a.deleted);
        for (const a of state.newAnnotations) {
          state.existingAnnotations.push({
            id: a.id,
            refString: "",
            pageNum: a.pageNum,
            rectsPdf: a.rectsPdf,
            bbox: rectsBBox(a.rectsPdf),
            rgb: a.rgb,
            css: a.css,
            contents: a.contents,
            deleted: false,
          });
        }
        state.newAnnotations = [];
        state.history = [];
        state.redoStack = [];
        for (const p of state.pageMeta.keys()) drawPageAnnotations(p);
      } finally {
        state.saving = false;
        updateControls();
      }
    }

    // ---- Câblage des événements ----
    container.querySelectorAll("[data-pdfa-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tool = btn.getAttribute("data-pdfa-tool");
        setColorMenuOpen(false);
        setTool(tool);
        // Si du texte est déjà sélectionné (mode sélection libre) et qu'on clique Surligner,
        // on applique immédiatement la couleur active.
        if (tool === "highlight") {
          captureSelectionHighlight(state.activeColor);
        }
      });
    });
    colorMenuBtn?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      setColorMenuOpen(Boolean(colorMenu?.hidden));
    });
    container.querySelectorAll("[data-pdfa-color]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const colorKey = btn.getAttribute("data-pdfa-color");
        setColor(colorKey);
        setColorMenuOpen(false);
        setTool("highlight");
        // Surligne automatiquement le texte déjà sélectionné (sélection libre -> surligner + couleur)
        captureSelectionHighlight(colorKey);
      });
    });
    const onDocClickCloseMenu = (ev) => {
      if (colorMenu && !colorMenu.hidden && !colorMenu.contains(ev.target) && ev.target !== colorMenuBtn) {
        setColorMenuOpen(false);
      }
    };
    const onToolbarScrollCloseMenu = () => setColorMenuOpen(false);
    document.addEventListener("click", onDocClickCloseMenu);
    toolbarEl?.addEventListener("scroll", onToolbarScrollCloseMenu, { passive: true });
    container.querySelectorAll("[data-pdfa-float-color]").forEach((btn) => {
      btn.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        const colorKey = btn.getAttribute("data-pdfa-float-color");
        setColor(colorKey);
        captureSelectionHighlight(colorKey);
      });
    });

    undoBtn?.addEventListener("click", undo);
    redoBtn?.addEventListener("click", redo);
    container.querySelector('[data-pdfa-action="prev"]')?.addEventListener("click", () => jumpToPage(state.currentPage - 1));
    container.querySelector('[data-pdfa-action="next"]')?.addEventListener("click", () => jumpToPage(state.currentPage + 1));
    container.querySelector('[data-pdfa-action="zoom-out"]')?.addEventListener("click", () => applyZoom(state.scale / 1.15, { fitMode: "manual" }));
    container.querySelector('[data-pdfa-action="zoom-in"]')?.addEventListener("click", () => applyZoom(state.scale * 1.15, { fitMode: "manual" }));
    container.querySelector('[data-pdfa-action="zoom-reset"]')?.addEventListener("click", () => applyZoom(computeFitScale("auto"), { fitMode: "auto" }));
    fitBtn?.addEventListener("click", () => {
      const nextMode = state.fitMode === "auto"
        ? "page"
        : state.fitMode === "page"
          ? "width"
          : "auto";
      applyZoom(computeFitScale(nextMode), { fitMode: nextMode });
      if (nextMode === "page" || nextMode === "auto") {
        const meta = state.pageMeta.get(state.currentPage);
        meta?.el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    saveBtn?.addEventListener("click", () => { save().catch(() => {}); });

    pageInput?.addEventListener("change", () => jumpToPage(pageInput.value));
    scrollEl.addEventListener("scroll", updateCurrentPageOnScroll, { passive: true });

    const onMouseUp = () => {
      if (state.activeTool === "highlight") {
        setTimeout(() => captureSelectionHighlight(state.activeColor), 10);
      } else {
        setTimeout(showFloatBarForSelection, 10);
      }
    };
    pagesEl.addEventListener("mouseup", onMouseUp);

    let selTimer = null;
    const onSelectionChange = () => {
      if (!isMobileViewport()) { hideFloatBar(); return; }
      clearTimeout(selTimer);
      selTimer = setTimeout(() => {
        showFloatBarForSelection();
      }, 120);
    };
    document.addEventListener("selectionchange", onSelectionChange);

    const onKeyDown = (ev) => {
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === "s") {
        if (canSave) {
          ev.preventDefault();
          if (dirtyCount() > 0) save().catch(() => {});
        }
      } else if (mod && ((ev.key.toLowerCase() === "z" && ev.shiftKey) || ev.key.toLowerCase() === "y")) {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (tag !== "input" && tag !== "textarea") {
          ev.preventDefault();
          redo();
        }
      } else if (mod && ev.key.toLowerCase() === "z" && !ev.shiftKey) {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (tag !== "input" && tag !== "textarea") {
          ev.preventDefault();
          undo();
        }
      } else if (ev.key === "Escape") {
        setColorMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const onBeforeUnload = (ev) => {
      if (dirtyCount() > 0) {
        ev.preventDefault();
        ev.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    let resizeTimer = null;
    const onResize = () => {
      setColorMenuOpen(false);
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if ((state.fitMode === "auto" || state.fitMode === "width" || state.fitMode === "page") && !state.destroyed) {
          applyZoom(computeFitScale(state.fitMode), { fitMode: state.fitMode });
        }
      }, 180);
    };
    window.addEventListener("resize", onResize);

    const onPageHide = () => emitPageChange();
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") emitPageChange();
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange);

    buildPagePlaceholders();
    observePages();
    updateFitButton();
    updateControls();

    const safeInitialRatio = Math.max(0, Math.min(0.95, Number(initialOffsetRatio) || 0));
    const shouldRestoreOffset = state.currentPage > 1 || safeInitialRatio > 0;
    if (shouldRestoreOffset) {
      isRestoringInitial = true;
      jumpToPage(state.currentPage, { instant: true, offsetRatio: safeInitialRatio });
    }
    await renderPage(state.currentPage);
    if (shouldRestoreOffset && !state.destroyed) {
      // Recale une seconde fois une fois la hauteur réelle de la page rendue connue
      jumpToPage(state.currentPage, { instant: true, offsetRatio: safeInitialRatio });
      await new Promise((resolve) => {
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(resolve);
        else setTimeout(resolve, 16);
      });
      if (!state.destroyed) {
        jumpToPage(state.currentPage, { instant: true, offsetRatio: safeInitialRatio });
      }
      isRestoringInitial = false;
    } else {
      isRestoringInitial = false;
    }
    if (!state.destroyed) {
      if (state.currentPage > 1) renderPage(state.currentPage - 1);
      if (state.currentPage < numPages) renderPage(state.currentPage + 1);
      emitPageChange();
    }

    const instance = {
      jumpToPage,
      save,
      undo,
      redo,
      getDirtyCount: dirtyCount,
      getCurrentPage: () => state.currentPage,
      getNumPages: () => numPages,
      getReadingPosition: () => ({
        page: state.currentPage,
        numPages,
        pageOffsetRatio: computeCurrentPageOffsetRatio(),
      }),
      getRawBytes: () => rawBytes.slice(),
      destroy() {
        emitPageChange();
        state.destroyed = true;
        if (io) io.disconnect();
        clearTimeout(selTimer);
        clearTimeout(resizeTimer);
        clearTimeout(pageSaveTimer);
        document.removeEventListener("click", onDocClickCloseMenu);
        toolbarEl?.removeEventListener("scroll", onToolbarScrollCloseMenu);
        document.removeEventListener("selectionchange", onSelectionChange);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("beforeunload", onBeforeUnload);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("resize", onResize);
        try { pdfDoc.destroy(); } catch (_) { /* ignore */ }
      },
    };
    _activeInstance = instance;
    return instance;
  }

  root.EM_PDF_ANNOTATOR = {
    mount,
    COLORS,
    computeOutputScale,
    normalizePdfColor,
    quadPointsToRects,
    mergeLineRects,
    rectsBBox,
    rectsToQuadPoints,
    applyHighlightAnnotationsToPdfLib,
    getActiveInstance: () => _activeInstance,
  };
})(typeof window !== "undefined" ? window : globalThis);
