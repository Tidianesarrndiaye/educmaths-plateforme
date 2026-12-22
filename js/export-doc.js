/* ============================================================
   EducMaths — export imprimable / PDF & Markdown autonome (EV-04)
   Prépare une vue d'impression propre (mode clair, KaTeX intact,
   sans barre latérale) et génère des fichiers .md autonomes pour
   les notes de cours et les résumés.
   ============================================================ */

(function () {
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

  function sanitizeFilenamePart(value) {
    return String(value ?? "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+|\.+$/g, "");
  }

  function buildExportFilename({
    subjectName = "",
    courseTitle = "",
    docTitle = "",
    kind = "note",
    ext = "md",
  } = {}) {
    const parts = [];
    const subj = sanitizeFilenamePart(subjectName);
    const course = sanitizeFilenamePart(courseTitle);
    const title = sanitizeFilenamePart(docTitle);

    if (subj) parts.push(subj);
    if (course && course.toLowerCase() !== subj.toLowerCase()) parts.push(course);

    if (kind === "resume") {
      parts.push("Résumé");
    } else if (title && title.toLowerCase() !== course.toLowerCase()) {
      parts.push(title);
    } else if (!parts.length) {
      parts.push("Note");
    }

    let base = parts.join(" - ").slice(0, 110).trim().replace(/[-.\s]+$/g, "");
    if (!base) base = kind === "resume" ? "Résumé" : "Note";
    const cleanExt = String(ext || "").replace(/^\.+/, "").trim();
    return cleanExt ? `${base}.${cleanExt}` : base;
  }

  function formatExportDate(dateInput) {
    const d = dateInput ? new Date(dateInput) : new Date();
    if (Number.isNaN(d.getTime())) return "";
    try {
      return d.toLocaleDateString("fr-FR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
    } catch (_) {
      return d.toISOString().slice(0, 10);
    }
  }

  function buildStandaloneMarkdown({
    kind = "note",
    subjectName = "",
    courseTitle = "",
    docTitle = "",
    content = "",
    exportedAt = null,
    generatedAt = null,
  } = {}) {
    const body = String(content ?? "").replace(/\r\n/g, "\n").trim();
    const heading = kind === "resume"
      ? `Résumé — ${String(courseTitle || "Cours").trim()}`
      : String(docTitle || courseTitle || "Note de cours").trim();

    const metaParts = [];
    if (subjectName) metaParts.push(`**Matière :** ${String(subjectName).trim()}`);
    if (courseTitle) metaParts.push(`**Cours :** ${String(courseTitle).trim()}`);
    if (generatedAt) {
      const genStr = formatExportDate(generatedAt);
      if (genStr) metaParts.push(`**Généré le :** ${genStr}`);
    }
    const expStr = formatExportDate(exportedAt || new Date());
    if (expStr) metaParts.push(`**Exporté le :** ${expStr}`);

    const lines = [`# ${heading}`];
    if (metaParts.length) {
      lines.push("", `> ${metaParts.join(" · ")}`);
    }
    lines.push("", "---", "");
    if (body) lines.push(body);
    return `${lines.join("\n").trimEnd()}\n`;
  }

  function buildPrintHeaderHtml({
    kind = "note",
    subjectName = "",
    courseTitle = "",
    docTitle = "",
    exportedAt = null,
    generatedAt = null,
  } = {}) {
    const eyebrow = kind === "resume" ? "Résumé de cours" : "Note de cours";
    const title = kind === "resume"
      ? String(courseTitle || "Résumé de cours").trim()
      : String(docTitle || courseTitle || "Note sans titre").trim();

    const metaParts = [];
    if (kind === "note" && courseTitle) metaParts.push(String(courseTitle).trim());
    if (generatedAt) {
      const genStr = formatExportDate(generatedAt);
      if (genStr) metaParts.push(`Généré le ${genStr}`);
    }
    const expStr = formatExportDate(exportedAt || new Date());
    if (expStr) metaParts.push(`Exporté le ${expStr}`);
    metaParts.push("EducMaths");

    const subjectHtml = subjectName
      ? `<span class="print-doc-sep" aria-hidden="true">·</span><span class="print-doc-subject">${escapeHtml(subjectName)}</span>`
      : "";

    return `
      <div class="print-doc-eyebrow">
        <span class="print-doc-kind">${escapeHtml(eyebrow)}</span>
        ${subjectHtml}
      </div>
      <h1 class="print-doc-title">${escapeHtml(title)}</h1>
      <div class="print-doc-meta">${escapeHtml(metaParts.join(" · "))}</div>
    `.trim();
  }

  function downloadMarkdown({
    filename = "document.md",
    markdown = "",
  } = {}) {
    const content = String(markdown ?? "");
    if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof document === "undefined") {
      return { filename, markdown: content, downloaded: false };
    }
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    try {
      a.click();
    } finally {
      a.remove();
      setTimeout(() => {
        try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
      }, 1000);
    }
    return { filename, markdown: content, downloaded: true };
  }

  function preparePrintSession({
    target = "note",
    headerEl = null,
    renderEl = null,
    markdown = "",
    subjectName = "",
    courseTitle = "",
    docTitle = "",
    generatedAt = null,
    exportedAt = null,
    ensurePreview = null,
    restoreEdit = null,
  } = {}) {
    const raw = String(markdown ?? "");
    if (!raw.trim()) {
      return { ok: false, reason: "empty", cleanup: () => {} };
    }

    if (typeof ensurePreview === "function") {
      ensurePreview();
    } else if (renderEl && window.EM_COMMON && typeof window.EM_COMMON.renderAiText === "function") {
      window.EM_COMMON.renderAiText(renderEl, raw);
      if (renderEl.style) renderEl.style.display = "";
    }

    if (headerEl) {
      headerEl.innerHTML = buildPrintHeaderHtml({
        kind: target === "resume" ? "resume" : "note",
        subjectName,
        courseTitle,
        docTitle,
        generatedAt,
        exportedAt,
      });
    }

    const previousTitle = typeof document !== "undefined" ? document.title : "";
    const printTitle = buildExportFilename({
      subjectName,
      courseTitle,
      docTitle,
      kind: target === "resume" ? "resume" : "note",
      ext: "",
    });

    if (typeof document !== "undefined") {
      if (document.body && document.body.dataset) {
        document.body.dataset.printTarget = target === "resume" ? "resume" : "note";
      }
      if (printTitle) document.title = printTitle;
    }

    const closedCollapsibles = [];
    if (renderEl && typeof renderEl.querySelectorAll === "function") {
      renderEl.querySelectorAll("details.md-collapsible:not([open])").forEach((el) => {
        el.open = true;
        closedCollapsibles.push(el);
      });
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      closedCollapsibles.forEach((el) => { el.open = false; });
      if (typeof document !== "undefined") {
        if (document.body && document.body.dataset) {
          delete document.body.dataset.printTarget;
        }
        document.title = previousTitle;
      }
      if (typeof restoreEdit === "function") {
        restoreEdit();
      }
      if (renderEl && window.EM_DIAGRAMS && typeof window.EM_DIAGRAMS.restoreAfterPrint === "function") {
        const hasDiagrams = typeof renderEl.querySelector === "function" && renderEl.querySelector(".em-diagram");
        if (hasDiagrams) window.EM_DIAGRAMS.restoreAfterPrint(renderEl);
      }
    };

    return { ok: true, printTitle, cleanup };
  }

  function runWindowPrint(session) {
    let onAfterPrint = null;
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      onAfterPrint = () => {
        window.removeEventListener("afterprint", onAfterPrint);
        session.cleanup();
      };
      window.addEventListener("afterprint", onAfterPrint);
    }

    try {
      if (typeof window !== "undefined" && typeof window.print === "function") {
        window.print();
      } else {
        session.cleanup();
      }
    } catch (err) {
      if (onAfterPrint && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("afterprint", onAfterPrint);
      }
      session.cleanup();
      throw err;
    }
  }

  function triggerPrint(options = {}) {
    const session = preparePrintSession(options);
    if (!session.ok) return session;

    const renderEl = options.renderEl || null;
    const hasDiagrams = Boolean(
      renderEl &&
      typeof renderEl.querySelector === "function" &&
      renderEl.querySelector(".em-diagram")
    );
    if (hasDiagrams && window.EM_DIAGRAMS && typeof window.EM_DIAGRAMS.prepareForPrint === "function") {
      Promise.resolve(window.EM_DIAGRAMS.prepareForPrint(renderEl))
        .catch(() => {})
        .then(() => runWindowPrint(session));
      return session;
    }

    runWindowPrint(session);
    return session;
  }

  window.EM_EXPORT = {
    sanitizeFilenamePart,
    buildExportFilename,
    formatExportDate,
    buildStandaloneMarkdown,
    buildPrintHeaderHtml,
    downloadMarkdown,
    preparePrintSession,
    triggerPrint,
  };
})();
