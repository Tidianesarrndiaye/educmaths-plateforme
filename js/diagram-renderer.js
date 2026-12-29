/* ============================================================
   EducMaths — Rendu local des diagrammes UML / Mermaid (EV-24)
   Chargement paresseux de vendor/mermaid/mermaid.min.js uniquement
   lorsqu'un bloc ```mermaid est présent dans la page.
   Sécurité : securityLevel "strict", htmlLabels désactivé, source
   échappée conservée en repli en cas d'erreur de syntaxe.
   ============================================================ */

(function () {
  const DIAGRAM_LANGS = new Set(["mermaid"]);
  const MERMAID_SCRIPT_SRC = "vendor/mermaid/mermaid.min.js";
  const MAX_DIAGRAM_SOURCE_CHARS = 30000;

  let loadPromise = null;
  let initializedTheme = null;
  let renderSeq = 0;
  let renderQueue = Promise.resolve();
  let wired = false;
  let modalEl = null;
  let modalEscHandler = null;
  let themeObserverBound = false;

  function escapeHtml(str) {
    if (window.EM_COMMON && typeof window.EM_COMMON.escapeHtml === "function") {
      return window.EM_COMMON.escapeHtml(str);
    }
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/\r/g, "&#13;").replace(/\n/g, "&#10;");
  }

  function isDiagramLang(lang) {
    const clean = String(lang || "").trim().toLowerCase();
    return DIAGRAM_LANGS.has(clean);
  }

  function normalizeLang(lang) {
    const clean = String(lang || "").trim().toLowerCase();
    return DIAGRAM_LANGS.has(clean) ? clean : "";
  }

  function getEffectiveTheme() {
    if (typeof document !== "undefined" && document.documentElement) {
      const attr = document.documentElement.getAttribute("data-theme");
      if (attr === "dark" || attr === "light") return attr;
    }
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      try {
        if (window.matchMedia("(prefers-color-scheme: dark)").matches) return "dark";
      } catch (_) { /* ignore */ }
    }
    return "light";
  }

  function normalizeMermaidNodeLabels(source) {
    const first = String(source || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("%%"));
    if (!first || !/^(flowchart|graph)\b/i.test(first)) return source;
    // Corrige un motif fréquent produit par les LLM : A["Titre" | "Détail"] -> A["Titre — Détail"]
    return source.replace(
      /\[\s*("[^"\r\n]*"(?:\s*\|\s*"[^"\r\n]*")+)\s*\]/g,
      (_match, inner) => {
        const parts = [...inner.matchAll(/"([^"\r\n]*)"/g)].map((m) => m[1].trim()).filter(Boolean);
        return parts.length ? `["${parts.join(" — ")}"]` : _match;
      }
    );
  }

  function sanitizeMermaidSource(source) {
    const text = String(source ?? "").replace(/\r\n/g, "\n").trim();
    if (!text) return { ok: false, error: "Bloc Mermaid vide.", source: "" };
    if (text.length > MAX_DIAGRAM_SOURCE_CHARS) {
      return {
        ok: false,
        error: `Diagramme trop volumineux (${text.length} car., max ${MAX_DIAGRAM_SOURCE_CHARS}).`,
        source: text,
      };
    }
    // Bloque les directives %%{init:...}%% susceptibles d'écraser securityLevel ou theme.
    if (/%%\{\s*init\b/i.test(text)) {
      return {
        ok: false,
        error: "Les directives %%{init:...}%% sont désactivées pour des raisons de sécurité.",
        source: text,
      };
    }
    return { ok: true, source: normalizeMermaidNodeLabels(text) };
  }

  function detectDiagramLabel(source) {
    const first = String(source || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("%%"));
    if (!first) return "UML / Diagramme";
    if (/^classDiagram\b/i.test(first)) return "UML · Classes";
    if (/^sequenceDiagram\b/i.test(first)) return "UML · Séquence";
    if (/^stateDiagram/i.test(first)) return "UML · États";
    if (/^usecase(?:-beta)?\b/i.test(first)) return "UML · Cas d’utilisation";
    if (/^erDiagram\b/i.test(first)) return "Modèle ER";
    if (/^(flowchart|graph)\b/i.test(first)) return "Schéma / Flux";
    if (/^gantt\b/i.test(first)) return "Gantt";
    if (/^mindmap\b/i.test(first)) return "Carte mentale";
    if (/^timeline\b/i.test(first)) return "Frise";
    if (/^gitGraph\b/i.test(first)) return "Graphe Git";
    if (/^pie\b/i.test(first)) return "Secteurs";
    if (/^xychart(?:-beta)?\b/i.test(first)) return "Graphique XY";
    if (/^quadrantChart\b/i.test(first)) return "Quadrant";
    if (/^radar(?:-beta)?\b/i.test(first)) return "Radar";
    if (/^venn(?:-beta)?\b/i.test(first)) return "Diagramme de Venn";
    if (/^sankey(?:-beta)?\b/i.test(first)) return "Flux (Sankey)";
    if (/^block(?:-beta)?\b/i.test(first)) return "Schéma blocs";
    if (/^treemap(?:-beta)?\b/i.test(first)) return "Treemap";
    if (/^packet(?:-beta)?\b/i.test(first)) return "Paquet";
    return "UML / Diagramme";
  }

  function buildPlaceholderHtml(lang, rawSource) {
    const kind = normalizeLang(lang) || "mermaid";
    const source = String(rawSource ?? "").replace(/\r\n/g, "\n");
    const label = kind === "mermaid" ? detectDiagramLabel(source) : "Diagramme";
    const escapedSource = escapeHtml(source);
    const escapedAttr = escapeAttr(source);
    return (
      `<figure class="em-diagram em-diagram-pending" data-diagram-lang="${escapeAttr(kind)}" data-diagram-code="${escapedAttr}" data-diagram-rendered-theme="">` +
      `<div class="em-diagram-head">` +
      `<div class="em-diagram-title-wrap">` +
      `<button type="button" class="em-diagram-collapse-btn" data-diagram-action="toggle-collapse" aria-expanded="true" title="Plier ou déplier le diagramme" aria-label="Plier ou déplier le diagramme">▾</button>` +
      `<span class="em-diagram-badge" data-diagram-action="toggle-collapse" role="button" tabindex="0" title="Plier ou déplier le diagramme">${escapeHtml(label)}</span>` +
      `</div>` +
      `<div class="em-diagram-actions">` +
      `<button type="button" class="em-diagram-btn" data-diagram-action="toggle-code" aria-expanded="true" title="Afficher ou masquer le code source">Code</button>` +
      `<button type="button" class="em-diagram-btn" data-diagram-action="copy" title="Copier le bloc Mermaid prêt à coller">Copier</button>` +
      `<button type="button" class="em-diagram-btn" data-diagram-action="expand" title="Agrandir le diagramme" hidden>⤢</button>` +
      `<button type="button" class="em-diagram-btn" data-diagram-action="download-svg" title="Télécharger en SVG" hidden>SVG</button>` +
      `</div>` +
      `</div>` +
      `<div class="em-diagram-error" data-diagram-error role="alert" hidden></div>` +
      `<pre class="em-diagram-source" data-diagram-source><code class="language-${escapeAttr(kind)}">${escapedSource}</code></pre>` +
      `<div class="em-diagram-stage" data-diagram-stage></div>` +
      `</figure>`
    );
  }

  function loadMermaid() {
    if (typeof window === "undefined") return Promise.reject(new Error("Environnement sans navigateur."));
    if (window.mermaid && typeof window.mermaid.render === "function") {
      return Promise.resolve(window.mermaid);
    }
    if (loadPromise) return loadPromise;
    loadPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${MERMAID_SCRIPT_SRC}"]`);
      if (existing) {
        if (window.mermaid && typeof window.mermaid.render === "function") {
          resolve(window.mermaid);
          return;
        }
        existing.addEventListener("load", () => resolve(window.mermaid), { once: true });
        existing.addEventListener("error", () => {
          loadPromise = null;
          reject(new Error("Impossible de charger vendor/mermaid/mermaid.min.js."));
        }, { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = MERMAID_SCRIPT_SRC;
      script.async = true;
      script.onload = () => {
        if (window.mermaid && typeof window.mermaid.render === "function") {
          resolve(window.mermaid);
        } else {
          loadPromise = null;
          reject(new Error("Mermaid chargé mais API introuvable."));
        }
      };
      script.onerror = () => {
        loadPromise = null;
        reject(new Error("Impossible de charger vendor/mermaid/mermaid.min.js."));
      };
      document.head.appendChild(script);
    });
    return loadPromise;
  }

  function ensureMermaidConfigured(mermaid, theme) {
    const mode = theme === "dark" ? "dark" : "light";
    if (initializedTheme === mode) return;
    const xyPalette = mode === "dark"
      ? "#60a5fa, #fb923c, #4ade80, #c084fc, #f87171, #22d3ee"
      : "#2563eb, #ea580c, #16a34a, #9333ea, #dc2626, #0891b2";
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: mode === "dark" ? "dark" : "default",
      themeVariables: {
        xyChart: {
          plotColorPalette: xyPalette,
        },
      },
      fontFamily: "var(--font, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif)",
      flowchart: { useMaxWidth: true, htmlLabels: false },
      sequence: { useMaxWidth: true },
      class: { useMaxWidth: true, htmlLabels: false },
      state: { useMaxWidth: true },
      er: { useMaxWidth: true },
      gantt: { useMaxWidth: true },
      mindmap: { useMaxWidth: true },
    });
    initializedTheme = mode;
  }

  function cleanupMermaidArtifacts(renderId) {
    if (typeof document === "undefined") return;
    const stray = document.getElementById(`d${renderId}`) || document.getElementById(renderId);
    if (stray && stray.parentNode === document.body) {
      stray.remove();
    }
  }

  function formatMermaidError(err) {
    const msg = String(err?.str || err?.message || err || "Erreur de syntaxe Mermaid.").trim();
    return msg.split(/\r?\n/).slice(0, 3).join(" ").slice(0, 260);
  }

  function showErrorState(figure, message) {
    const stage = figure.querySelector("[data-diagram-stage]");
    const errEl = figure.querySelector("[data-diagram-error]");
    const srcEl = figure.querySelector("[data-diagram-source]");
    const toggleBtn = figure.querySelector('[data-diagram-action="toggle-code"]');
    const expandBtn = figure.querySelector('[data-diagram-action="expand"]');
    const svgBtn = figure.querySelector('[data-diagram-action="download-svg"]');
    figure.classList.remove("em-diagram-pending", "em-diagram-ready");
    figure.classList.add("em-diagram-has-error");
    if (stage) stage.innerHTML = "";
    if (errEl) {
      errEl.textContent = `Diagramme invalide : ${message}`;
      errEl.hidden = false;
    }
    if (srcEl) srcEl.hidden = false;
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", "true");
      toggleBtn.classList.add("is-active");
    }
    if (expandBtn) expandBtn.hidden = true;
    if (svgBtn) svgBtn.hidden = true;
  }

  function showReadyState(figure, svgMarkup, theme) {
    const stage = figure.querySelector("[data-diagram-stage]");
    const errEl = figure.querySelector("[data-diagram-error]");
    const srcEl = figure.querySelector("[data-diagram-source]");
    const toggleBtn = figure.querySelector('[data-diagram-action="toggle-code"]');
    const expandBtn = figure.querySelector('[data-diagram-action="expand"]');
    const svgBtn = figure.querySelector('[data-diagram-action="download-svg"]');
    figure.classList.remove("em-diagram-pending", "em-diagram-has-error");
    figure.classList.add("em-diagram-ready");
    figure.dataset.diagramRenderedTheme = theme;
    if (stage) stage.innerHTML = svgMarkup;
    if (errEl) {
      errEl.textContent = "";
      errEl.hidden = true;
    }
    if (srcEl && figure.dataset.diagramShowCode !== "true") {
      srcEl.hidden = true;
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-expanded", "false");
        toggleBtn.classList.remove("is-active");
      }
    }
    if (expandBtn) expandBtn.hidden = false;
    if (svgBtn) svgBtn.hidden = false;
  }

  function renderSingleMermaid(figure, mermaid, theme) {
    if (!figure || !figure.isConnected) return Promise.resolve(false);
    const rawCode = figure.getAttribute("data-diagram-code") ?? "";
    const check = sanitizeMermaidSource(rawCode);
    if (!check.ok) {
      showErrorState(figure, check.error);
      return Promise.resolve(false);
    }
    const id = `em-mermaid-${++renderSeq}`;
    ensureMermaidConfigured(mermaid, theme);
    return Promise.resolve()
      .then(() => mermaid.render(id, check.source))
      .then((result) => {
        cleanupMermaidArtifacts(id);
        const svg = typeof result === "string" ? result : result?.svg;
        if (!svg) throw new Error("Rendu SVG vide.");
        showReadyState(figure, svg, theme);
        return true;
      })
      .catch((err) => {
        cleanupMermaidArtifacts(id);
        showErrorState(figure, formatMermaidError(err));
        return false;
      });
  }

  function closeModal() {
    if (modalEl) {
      modalEl.remove();
      modalEl = null;
    }
    if (modalEscHandler) {
      document.removeEventListener("keydown", modalEscHandler);
      modalEscHandler = null;
    }
  }

  function openFullscreenModal(figure) {
    const svg = figure.querySelector("[data-diagram-stage] svg");
    if (!svg) return;
    closeModal();
    const label = figure.querySelector(".em-diagram-badge")?.textContent || "Diagramme UML";
    const backdrop = document.createElement("div");
    backdrop.className = "em-diagram-modal-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", label);
    backdrop.innerHTML =
      `<div class="em-diagram-modal">` +
      `<div class="em-diagram-modal-head">` +
      `<span class="em-diagram-badge">${escapeHtml(label)}</span>` +
      `<div class="em-diagram-actions">` +
      `<button type="button" class="em-diagram-btn" data-modal-action="download-svg">SVG</button>` +
      `<button type="button" class="em-diagram-btn" data-modal-action="close" aria-label="Fermer">✕ Fermer</button>` +
      `</div>` +
      `</div>` +
      `<div class="em-diagram-modal-body"></div>` +
      `</div>`;
    const body = backdrop.querySelector(".em-diagram-modal-body");
    body.appendChild(svg.cloneNode(true));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop || e.target.closest('[data-modal-action="close"]')) {
        closeModal();
      } else if (e.target.closest('[data-modal-action="download-svg"]')) {
        downloadSvgFromFigure(figure);
      }
    });
    modalEscHandler = (e) => {
      if (e.key === "Escape") closeModal();
    };
    document.addEventListener("keydown", modalEscHandler);
    document.body.appendChild(backdrop);
    modalEl = backdrop;
  }

  function buildStandaloneSvgMarkup(svg, theme) {
    const clone = svg.cloneNode(true);
    let vx = 0, vy = 0, vw = 0, vh = 0;
    const vbAttr = svg.getAttribute("viewBox");
    if (vbAttr) {
      const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
        [vx, vy, vw, vh] = parts;
      }
    }
    if (!(vw > 0 && vh > 0) && typeof svg.getBBox === "function") {
      try {
        const bb = svg.getBBox();
        vx = bb.x - 12;
        vy = bb.y - 12;
        vw = bb.width + 24;
        vh = bb.height + 24;
      } catch (_) { /* ignore */ }
    }
    if (!(vw > 0 && vh > 0) && typeof svg.getBoundingClientRect === "function") {
      const rect = svg.getBoundingClientRect();
      vw = rect.width || 600;
      vh = rect.height || 400;
    }
    // Ajoute une marge nette autour du schéma pour les visionneuses externes (Photos Windows, Word, PDF…).
    const pad = 16;
    const outX = Math.floor(vx - pad);
    const outY = Math.floor(vy - pad);
    const outW = Math.max(120, Math.ceil(vw + pad * 2));
    const outH = Math.max(80, Math.ceil(vh + pad * 2));

    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("viewBox", `${outX} ${outY} ${outW} ${outH}`);
    clone.setAttribute("width", String(outW));
    clone.setAttribute("height", String(outH));
    clone.setAttribute("preserveAspectRatio", "xMidYMid meet");

    // Supprime uniquement max-width / width / height du style inline (tout en gardant les variables --_* de Mermaid 13).
    const styleAttr = clone.getAttribute("style") || "";
    if (styleAttr) {
      const cleanedStyle = styleAttr
        .split(";")
        .map((d) => d.trim())
        .filter((d) => d && !/^(max-width|width|height)\s*:/i.test(d))
        .join("; ");
      if (cleanedStyle) clone.setAttribute("style", cleanedStyle);
      else clone.removeAttribute("style");
    }

    // Fond opaque adapté au thème rendu (évite la transparence illisible dans Photos Windows mode sombre).
    const bgColor = theme === "dark" ? "#1c1e28" : "#ffffff";
    const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    bgRect.setAttribute("x", String(outX));
    bgRect.setAttribute("y", String(outY));
    bgRect.setAttribute("width", String(outW));
    bgRect.setAttribute("height", String(outH));
    bgRect.setAttribute("fill", bgColor);
    clone.insertBefore(bgRect, clone.firstChild);

    const serializer = new XMLSerializer();
    return `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(clone)}`;
  }

  function downloadSvgFromFigure(figure) {
    const svg = figure.querySelector("[data-diagram-stage] svg");
    if (!svg || typeof Blob === "undefined" || typeof URL === "undefined") return;
    const theme = figure.dataset.diagramRenderedTheme || getEffectiveTheme();
    const markup = buildStandaloneSvgMarkup(svg, theme);
    const label = (figure.querySelector(".em-diagram-badge")?.textContent || "diagramme")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "diagramme";
    const blob = new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${label}.svg`;
    a.style.display = "none";
    document.body.appendChild(a);
    try {
      a.click();
    } finally {
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ } }, 1000);
    }
  }

  function formatCopyText(lang, rawCode) {
    const kind = normalizeLang(lang) || "mermaid";
    const code = String(rawCode ?? "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
    if (!code) return "";
    return `\`\`\`${kind}\n${code}\n\`\`\``;
  }

  async function copySource(btn, figure) {
    const lang = figure.getAttribute("data-diagram-lang") || "mermaid";
    const code = formatCopyText(lang, figure.getAttribute("data-diagram-code") ?? "");
    const orig = btn.textContent;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(code);
      } else {
        const ta = document.createElement("textarea");
        ta.value = code;
        ta.style.cssText = "position:fixed;opacity:0;";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      btn.textContent = "Copié ✓";
      setTimeout(() => { btn.textContent = orig; }, 1400);
    } catch (_) {
      window.EM_COMMON?.toast?.("Impossible de copier le code du diagramme.");
    }
  }

  function setCollapsedState(figure, collapsed) {
    if (!figure) return;
    figure.classList.toggle("em-diagram-collapsed", collapsed);
    const btn = figure.querySelector('.em-diagram-collapse-btn');
    if (btn) {
      btn.textContent = collapsed ? "▸" : "▾";
      btn.setAttribute("aria-expanded", String(!collapsed));
    }
  }

  function wireActions() {
    if (wired || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    wired = true;
    document.addEventListener("click", (e) => {
      const target = e.target && typeof e.target.closest === "function"
        ? e.target.closest("[data-diagram-action]")
        : null;
      if (!target) return;
      const figure = target.closest(".em-diagram");
      if (!figure) return;
      const action = target.dataset.diagramAction;
      if (action === "toggle-collapse") {
        setCollapsedState(figure, !figure.classList.contains("em-diagram-collapsed"));
      } else if (action === "toggle-code") {
        const srcEl = figure.querySelector("[data-diagram-source]");
        if (!srcEl) return;
        const wasCollapsed = figure.classList.contains("em-diagram-collapsed");
        if (wasCollapsed) setCollapsedState(figure, false);
        const willShow = wasCollapsed ? true : srcEl.hidden;
        srcEl.hidden = !willShow;
        figure.dataset.diagramShowCode = willShow ? "true" : "false";
        target.setAttribute("aria-expanded", String(willShow));
        target.classList.toggle("is-active", willShow);
      } else if (action === "copy") {
        copySource(target, figure);
      } else if (action === "download-svg") {
        downloadSvgFromFigure(figure);
      } else if (action === "expand") {
        openFullscreenModal(figure);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const target = e.target && typeof e.target.closest === "function"
        ? e.target.closest('.em-diagram-badge[data-diagram-action="toggle-collapse"]')
        : null;
      if (!target) return;
      e.preventDefault();
      const figure = target.closest(".em-diagram");
      if (figure) setCollapsedState(figure, !figure.classList.contains("em-diagram-collapsed"));
    });
  }

  function bindThemeListener() {
    if (themeObserverBound || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    themeObserverBound = true;
    document.addEventListener("em:themechange", () => {
      enhance(document, { force: true });
    });
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      try {
        const mq = window.matchMedia("(prefers-color-scheme: dark)");
        const onChange = () => {
          if (!document.documentElement?.getAttribute("data-theme")) {
            enhance(document, { force: true });
          }
        };
        if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
      } catch (_) { /* ignore */ }
    }
  }

  function collectTargets(root, { force = false, targetTheme = null } = {}) {
    if (!root || typeof root.querySelectorAll !== "function") return [];
    const theme = targetTheme || getEffectiveTheme();
    const list = [...root.querySelectorAll('.em-diagram[data-diagram-lang="mermaid"]')];
    if (force) return list;
    return list.filter((fig) => (
      fig.classList.contains("em-diagram-pending") ||
      fig.dataset.diagramRenderedTheme !== theme
    ));
  }

  function enhance(root, { force = false, theme = null } = {}) {
    if (typeof document === "undefined") return Promise.resolve({ rendered: 0, failed: 0 });
    wireActions();
    bindThemeListener();
    const container = root || document;
    const targets = collectTargets(container, { force, targetTheme: theme });
    if (!targets.length) return Promise.resolve({ rendered: 0, failed: 0 });

    const effectiveTheme = theme || getEffectiveTheme();
    const job = renderQueue.then(async () => {
      let mermaid;
      try {
        mermaid = await loadMermaid();
      } catch (err) {
        targets.forEach((fig) => showErrorState(fig, formatMermaidError(err)));
        return { rendered: 0, failed: targets.length };
      }
      let rendered = 0;
      let failed = 0;
      for (const fig of targets) {
        const ok = await renderSingleMermaid(fig, mermaid, effectiveTheme);
        if (ok) rendered++;
        else failed++;
      }
      return { rendered, failed };
    });
    renderQueue = job.catch(() => {});
    return job;
  }

  function prepareForPrint(root) {
    return enhance(root || document, { force: true, theme: "light" });
  }

  function restoreAfterPrint(root) {
    if (getEffectiveTheme() === "dark") {
      return enhance(root || document, { force: true, theme: "dark" });
    }
    return Promise.resolve({ rendered: 0, failed: 0 });
  }

  wireActions();
  bindThemeListener();

  window.EM_DIAGRAMS = {
    DIAGRAM_LANGS,
    isDiagramLang,
    detectDiagramLabel,
    sanitizeMermaidSource,
    formatCopyText,
    buildPlaceholderHtml,
    buildStandaloneSvgMarkup,
    enhance,
    prepareForPrint,
    restoreAfterPrint,
    getEffectiveTheme,
  };
})();
