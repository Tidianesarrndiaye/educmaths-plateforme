/* ============================================================
   EducMaths — éléments communs à toutes les pages (sidebar, thème, toast)
   ============================================================ */

const NAV_ITEMS = [
  { id: "assistant", href: "assistant.html", icon: "💬", label: "Assistant IA" },
  { id: "planning", href: "planning.html", icon: "🗓️", label: "Emploi du temps" },
];

function firstUnusedColor(palette, usedColors) {
  const normalizedUsedColors = new Set(
    usedColors.filter((color) => typeof color === "string").map((color) => color.trim().toLowerCase()),
  );
  return palette.find((color) => !normalizedUsedColors.has(color.toLowerCase())) || palette[0] || "";
}

function renderSidebar(activeId) {
  const mount = document.getElementById("sidebar-mount");
  if (!mount) return;
  if (mount.cleanupNavigation) mount.cleanupNavigation();
  const collapsed = activeId === "matiere" || localStorage.getItem("em_sidebar_collapsed") === "1";
  const mobile = window.matchMedia("(max-width: 980px)");
  const params = new URLSearchParams(location.search);
  let currentSlug = activeId === "matiere" ? params.get("slug") : null;
  const currentCourseId = params.get("id");
  mount.classList.toggle("navigation-collapsed", collapsed);
  mount.classList.remove("navigation-open", "has-subject-panel");
  mount.innerHTML = `
    <header class="app-topbar">
      <button type="button" class="sidebar-toggle-btn" id="topbar-toggle" aria-controls="navigation-panels" aria-label="Afficher le menu" title="Afficher le menu">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h11M4 12h16M4 18h6"/></svg>
      </button>
      <a class="brand" href="index.html" aria-label="EducMaths — Accueil">
        <img class="logo" src="img/logo.svg" alt="" />
        <div><div class="name">EducMaths</div><div class="sub">S7 · ECC Casablanca</div></div>
      </a>
      <nav class="topbar-links" aria-label="Outils">
        ${NAV_ITEMS.map((item) => `<a class="topbar-link ${item.id === activeId ? "active" : ""}" href="${item.href}" ${item.id === activeId ? 'aria-current="page"' : ""}><span aria-hidden="true">${item.icon}</span><span>${item.label}</span></a>`).join("")}
      </nav>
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
          <button class="btn ghost sm block" id="import-library-btn" title="Synchroniser les fichiers déposés dans S7-2026-2027/" aria-label="Importer les fichiers">📥 <span class="label">Importer les fichiers</span></button>
          <button class="btn ghost sm block" id="theme-toggle" title="Changer le thème" aria-label="Changer le thème">🌓 <span class="label">Thème</span></button>
        </div>
      </aside>
      <aside class="subject-sidebar" id="subject-sidebar" aria-label="Sections de la matière" hidden></aside>
    </div>
  `;
  document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
  document.getElementById("import-library-btn").addEventListener("click", (e) => importLibraryFiles(e.currentTarget));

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
      if (mount.classList.contains("has-subject-panel")) {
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
      toggleBtn.focus();
    }
    if (event.key === "Tab") {
      const focusable = [toggleBtn, ...panels.querySelectorAll('a[href], button:not([disabled]), input')].filter((el) => el.getClientRects().length);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener("keydown", handleMenuKeys);
  mobile.addEventListener("change", closeMobileSidebar);
  updateMenuState();

  const updateSection = (tab) => {
    mount.querySelectorAll("[data-subject-section]").forEach((link) => {
      const active = link.dataset.subjectSection === (currentCourseId ? "cours" : tab);
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  };
  const handleSectionChange = (event) => updateSection(event.detail.tab);
  document.addEventListener("em:sectionchange", handleSectionChange);
  mount.cleanupNavigation = () => {
    document.removeEventListener("keydown", handleMenuKeys);
    document.removeEventListener("em:sectionchange", handleSectionChange);
    mobile.removeEventListener("change", closeMobileSidebar);
  };

  EM_DB.getAllSubjects().then((subjects) => {
    const box = document.getElementById("subjects-nav");
    if (!box) return;
    currentSlug = EM_DB.resolveSubjectSlug?.(currentSlug) || currentSlug;
    const normalizeSearch = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const renderSubjects = (query = "") => {
      const matches = subjects.filter((s) => normalizeSearch(`${s.name} ${s.shortName || ""}`).includes(normalizeSearch(query.trim())));
      box.innerHTML = matches.map((s) => `<a class="subject-link-main ${s.slug === currentSlug ? "active" : ""}" href="matiere.html?slug=${encodeURIComponent(s.slug)}" title="${escapeHtml(s.name)}" ${s.slug === currentSlug ? 'aria-current="page"' : ""}><span class="badge-dot" style="background:${escapeHtml(s.color || "var(--primary)")}" aria-hidden="true"></span><span class="label">${escapeHtml(s.shortName || s.name)}</span>${s.slug === currentSlug ? '<span class="subject-selected-mark" aria-hidden="true">›</span>' : ""}</a>`).join("") || '<p class="navigation-empty" role="status">Aucune matière trouvée.</p>';
    };
    renderSubjects();
    document.getElementById("subject-search").addEventListener("input", (event) => renderSubjects(event.target.value));
    const activeLink = box.querySelector(".active");
    if (activeLink) box.scrollTop = Math.max(0, activeLink.offsetTop - box.offsetTop - box.clientHeight / 2);

    const subject = subjects.find((s) => s.slug === currentSlug);
    const subjectPanel = document.getElementById("subject-sidebar");
    if (!subject || !subjectPanel) return;
    const library = EM_DB.getSubjectLibrary?.(subject.slug) || window.COURSE_LIBRARY?.[subject.slug] || {};
    const courses = (subject.courses || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const countFiles = (key, excludedKey) => (library[key] || []).filter((file) => !(subject[excludedKey] || []).includes(file.file)).length;
    const sections = [
      { id: "cours", label: "Cours", icon: "▤", count: courses.length },
      { id: "tds", label: "TD / TP", icon: "✎", count: countFiles("tdStatements", "excludedTdFiles") },
      { id: "corrections", label: "Corrections", icon: "✓", count: countFiles("correctionStatements", "excludedCorrectionFiles") },
      { id: "complements", label: "Compléments", icon: "⌁", count: countFiles("complements", "excludedComplementFiles") },
    ];
    subjectPanel.innerHTML = `<div class="subject-panel-heading"><span class="eyebrow">Ma matière</span><h2>${escapeHtml(subject.shortName || subject.name)}</h2>${subject.prof ? `<p>${escapeHtml(subject.prof)}</p>` : ""}</div>
      <nav class="subject-sections" id="subject-sections" aria-label="Sections de ${escapeHtml(subject.shortName || subject.name)}">${sections.map((section) => `<a class="section-link" data-subject-section="${section.id}" href="matiere.html?slug=${encodeURIComponent(subject.slug)}&tab=${section.id}"><span class="section-icon" aria-hidden="true">${section.icon}</span><span>${section.label}</span><span class="section-count">${section.count}</span></a>`).join("")}</nav>
      <div class="subject-course-heading">Chapitres</div><nav class="subject-courses" aria-label="Cours de la matière">${courses.map((course) => `<a class="course-link ${course.id === currentCourseId ? "active" : ""}" href="cours.html?slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(course.id)}" title="${escapeHtml(course.title)}" ${course.id === currentCourseId ? 'aria-current="page"' : ""}>${escapeHtml(course.title)}</a>`).join("") || '<p class="navigation-empty">Aucun cours pour le moment.</p>'}</nav>`;
    subjectPanel.hidden = false;
    mount.classList.add("has-subject-panel");
    const isSubjectCollapsed = localStorage.getItem("em_subject_panel_collapsed") === "1";
    mount.classList.toggle("subject-panel-collapsed", isSubjectCollapsed);
    updateMenuState();
    updateSection(params.get("tab") || "cours");
  }).catch((error) => {
    console.error("Chargement de la navigation impossible", error);
    const box = document.getElementById("subjects-nav");
    if (box) box.innerHTML = '<p class="navigation-empty" role="status">Impossible de charger les matières. Rechargez la page.</p>';
  });
}

function initTheme() {
  const saved = localStorage.getItem("em_theme");
  if (saved) document.documentElement.setAttribute("data-theme", saved);
}
function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("em_theme", next);
}
initTheme();

function toast(message, ms = 3000) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// Demande au serveur de rescanner S7-2026-2027/ (POST /api/importer, même logique que
// outils/importer_cours.py), puis applique toujours la bibliothèque fraîche : même
// sans nouveau chemin, un rattachement de matière ou un classement peut avoir changé.
async function importLibraryFiles(btn) {
  if (btn.disabled) return;
  const originalLabel = btn.innerHTML;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.textContent = "Synchronisation…";
  let completed = false;
  try {
    const res = await fetch("/api/importer", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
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
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
      if (!/^(?:https?:\/\/|mailto:)/i.test(url)) return match;
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    })
    .replace(/(\d+)/g, (_, i) => kept[Number(i)]);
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
  const openListItem = (indent, type, content) => {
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
      html += type === "ol" ? "<ol>" : "<ul>";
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
        const langClass = lang ? ` class="language-${escapeHtml(lang)}"` : "";
        html += `<pre><code${langClass}>${escapeHtml(lines.slice(i + 1, close).join("\n"))}</code></pre>`;
        i = close;
        continue;
      }
    }
    // Tableau GFM ("| a | b |" suivi d'une ligne de séparation "|---|---|") : la ligne courante
    // n'est reconnue comme en-tête que si la suivante est bien une ligne de séparation, pour ne
    // jamais confondre une formule contenant un "|" (valeur absolue) avec un tableau.
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(lines[i + 1])) {
      closeList();
      closeQuote();
      const splitRow = (l) => {
        let s = l.trim();
        if (s.startsWith("|")) s = s.slice(1);
        if (s.endsWith("|")) s = s.slice(0, -1);
        return s.split("|").map((c) => c.trim());
      };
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
      html += "<table><thead><tr>" +
        splitRow(line).map((c, idx) => `<th${alignAttr(idx)}>${inlineMd(escapeHtml(c))}</th>`).join("") +
        "</tr></thead><tbody>" +
        rows.map((row) => `<tr>${row.map((c, idx) => `<td${alignAttr(idx)}>${inlineMd(escapeHtml(c))}</td>`).join("")}</tr>`).join("") +
        "</tbody></table>";
      i = j - 1;
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    const ol = line.match(/^(\s*)\d+[.)]\s+(.*)$/);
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
      openListItem(ol[1].length, "ol", inlineMd(escapeHtml(ol[2])));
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
      throwOnError: false,
    });
  } catch (e) { /* formule mal formée : on laisse le texte brut */ }
}

// Raccourci: rend le markdown+maths d'un texte IA directement dans un conteneur.
function renderAiText(el, raw) {
  if (!el) return;
  el.innerHTML = renderMarkdown(raw);
  renderMath(el);
}

/* ---------- Lecture du contenu officiel (PDF/image/texte) d'un cours, depuis le
   dossier local servi par le site, en bloc de contenu utilisable dans un appel IA.
   Partagé entre js/app-cours.js et js/app-assistant.js. ---------- */
function fileKindFromExt(name) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "image";
  if (["txt", "md"].includes(ext)) return "text";
  return "other";
}

/* ---------- Ouverture d'un fichier du dossier local dans le lecteur de la plateforme ----------
   Ouvert directement, un PDF affiche dans l'onglet son titre interne (métadonnée "Title" du
   fichier : souvent un nom d'outil ou de document source sans rapport). On passe donc par
   lecteur.html, qui fixe lui-même le titre (nom du fichier sans extension) et embarque le fichier. */
function openLibraryFile(filePath, title, ctx) {
  const name = title || filePath.split("/").pop().replace(/\.[^.]+$/, "");
  const params = new URLSearchParams({ src: filePath, kind: fileKindFromExt(filePath), name });
  // Matière (et cours si précisé) : le lecteur en tire son favicon.
  if (ctx && ctx.slug) params.set("slug", ctx.slug);
  if (ctx && ctx.slug && ctx.courseId) params.set("cid", ctx.courseId);
  window.open(`lecteur.html?${params.toString()}`, "_blank");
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
      return { type: resolvedKind === "pdf" ? "document" : "image", source: { type: "base64", media_type: mime, data: base64 } };
    }
    if (resolvedKind === "text") {
      const text = await blob.text();
      return { type: "text", text: `[${label || "Contenu officiel"} "${name}"]\n\n${text}` };
    }
  } catch (_) { /* fichier local introuvable ou illisible : on ignore silencieusement */ }
  return null;
}

// Consigne LaTeX commune à tous les prompts IA (résumé, correction de TD, assistant, planning...).
// Précise explicitement de ne jamais inventer de commande (ex. \zeros, \toeplitz) : un mot ou un nom
// de fonction en toutes lettres dans une formule doit être enveloppé dans \text{...}, sinon KaTeX
// affiche la commande en rouge, non rendue (erreur constatée avec `\zeros` généré par l'IA).
const LATEX_INSTRUCTION =
  "Toute formule ou notation mathématique DOIT être écrite en LaTeX entre $...$ (en ligne) ou $$...$$ (bloc isolé), jamais en texte brut. " +
  "N'utilise JAMAIS les délimiteurs \\( \\) ni \\[ \\] : uniquement $ et $$. Pour un bloc, mets $$ seul sur une ligne, la formule sur la ou les lignes suivantes, puis $$ seul sur une ligne. " +
  "N'utilise que des commandes LaTeX standards et reconnues par KaTeX : un mot, un nom de fonction ou un identifiant en toutes lettres à l'intérieur " +
  "d'une formule (ex. noms de fonctions Scilab comme zeros, toeplitz, linspace) DOIT être écrit avec \\text{...} (ex. \\text{zeros}) — n'invente jamais " +
  "de commande LaTeX comme \\zeros ou \\toeplitz.";

// Bascule d'onglets générique (utilisée par la page Cours et la page Matière) : câble tout
// bouton `.section-tabs button[data-tab="x"]` pour activer le panneau `#panel-x` et lui seul.
function initTabs() {
  const buttons = [...document.querySelectorAll(".section-tabs button[data-tab]")];
  const activate = (btn, updateUrl) => {
    const panel = document.getElementById("panel-" + btn.dataset.tab);
    if (!panel) return;
    buttons.forEach((button) => {
      button.classList.toggle("active", button === btn);
      button.setAttribute("aria-selected", String(button === btn));
    });
    document.querySelectorAll(".tab-panel").forEach((item) => item.classList.toggle("active", item === panel));
    if (updateUrl) {
      const url = new URL(location.href);
      url.searchParams.set("tab", btn.dataset.tab);
      history.replaceState(null, "", url);
    }
    document.dispatchEvent(new CustomEvent("em:sectionchange", { detail: { tab: btn.dataset.tab } }));
  };
  buttons.forEach((btn) => {
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", "panel-" + btn.dataset.tab);
    btn.addEventListener("click", () => activate(btn, true));
  });
  document.querySelectorAll(".section-tabs").forEach((tabs) => tabs.setAttribute("role", "tablist"));
  const requested = new URLSearchParams(location.search).get("tab");
  const initial = buttons.find((btn) => btn.dataset.tab === requested) || buttons.find((btn) => btn.classList.contains("active")) || buttons[0];
  if (initial) activate(initial, false);
}

window.EM_COMMON = {
  renderSidebar, toast, fmtDate, escapeHtml, slugify, toggleTheme, renderMarkdown, renderMath, renderAiText, LATEX_INSTRUCTION, firstUnusedColor,
  initTabs,
  fileKindFromExt, fetchLibraryFileBlock, openLibraryFile, subjectInitials, courseBadge, setFavicon,
};
