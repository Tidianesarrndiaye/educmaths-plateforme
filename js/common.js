/* ============================================================
   EducMaths — éléments communs à toutes les pages (sidebar, thème, toast)
   ============================================================ */

const NAV_ITEMS = [
  { id: "dashboard", href: "index.html", icon: "🏠", label: "Accueil" },
  { id: "planning", href: "planning.html", icon: "🗓️", label: "Emploi du temps" },
  { id: "assistant", href: "assistant.html", icon: "💬", label: "Assistant IA" },
];

function renderSidebar(activeId) {
  const mount = document.getElementById("sidebar-mount");
  if (!mount) return;
  const collapsed = localStorage.getItem("em_sidebar_collapsed") === "1";
  mount.innerHTML = `
    <div class="mobile-topbar">
      <button class="hamburger-btn" id="mobile-menu-toggle" aria-label="Ouvrir le menu">☰</button>
      <img src="img/logo.svg" alt="" style="width:24px;height:24px;border-radius:7px;margin-right:8px;" /><span class="title">EducMaths</span>
    </div>
    <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
    <aside class="sidebar ${collapsed ? "collapsed" : ""}">
      <div class="brand">
        <img class="logo" src="img/logo.svg" alt="EducMaths" />
        <div class="label">
          <div class="name">EducMaths</div>
          <div class="sub">S7 · ECC Casablanca</div>
        </div>
      </div>
      <button class="sidebar-toggle-btn" id="sidebar-toggle" title="Réduire/Étendre le menu">${collapsed ? "»" : "«"}</button>
      <nav id="nav-links"></nav>
      <div id="subjects-nav"></div>
      <div class="sidebar-footer">
        <button class="btn ghost sm block" id="import-library-btn" title="Importer les nouveaux fichiers déposés dans S7-2026-2027/">📥 <span class="label">Importer les fichiers</span></button>
        <button class="btn ghost sm block" id="theme-toggle" style="margin-top:6px;">🌓 <span class="label">Thème</span></button>
      </div>
    </aside>
  `;
  const navLinks = document.getElementById("nav-links");
  navLinks.innerHTML = NAV_ITEMS.map(
    (item) => `
    <a class="nav-link ${item.id === activeId ? "active" : ""}" href="${item.href}" title="${item.label}">
      <span class="ic">${item.icon}</span><span class="label"> ${item.label}</span>
    </a>`
  ).join("");

  document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
  document.getElementById("import-library-btn").addEventListener("click", (e) => importLibraryFiles(e.currentTarget));

  const sidebarEl = mount.querySelector(".sidebar");
  const toggleBtn = document.getElementById("sidebar-toggle");
  toggleBtn.addEventListener("click", () => {
    const isCollapsed = sidebarEl.classList.toggle("collapsed");
    localStorage.setItem("em_sidebar_collapsed", isCollapsed ? "1" : "0");
    toggleBtn.textContent = isCollapsed ? "»" : "«";
  });

  const backdrop = document.getElementById("sidebar-backdrop");
  const mobileMenuToggle = document.getElementById("mobile-menu-toggle");
  const closeMobileSidebar = () => {
    sidebarEl.classList.remove("mobile-open");
    backdrop.classList.remove("open");
  };
  mobileMenuToggle.addEventListener("click", () => {
    sidebarEl.classList.add("mobile-open");
    backdrop.classList.add("open");
  });
  backdrop.addEventListener("click", closeMobileSidebar);

  // liste des matières sous la nav principale, avec cours pliables par matière
  EM_DB.getAllSubjects().then((subjects) => {
    const box = document.getElementById("subjects-nav");
    if (!box) return;
    const params = new URLSearchParams(location.search);
    const currentSlug = params.get("slug");
    const currentCourseId = params.get("id");
    const onSubjectPage = activeId === "matiere" && !!currentSlug;

    let expandedMap = {};
    try { expandedMap = JSON.parse(localStorage.getItem("em_sidebar_expanded") || "{}"); } catch { expandedMap = {}; }

    box.innerHTML =
      `<div class="label" style="font-size:11px; text-transform:uppercase; letter-spacing:.03em; color:var(--muted); font-weight:700; padding:14px 12px 4px;">Matières</div>` +
      subjects
        .map((s) => {
          const isSubjectPage = onSubjectPage && currentSlug === s.slug;
          const courses = (s.courses || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
          const hasCourses = courses.length > 0;
          // La matière ouverte (page matière ou un de ses cours) se déplie toujours,
          // même si elle avait été repliée manuellement lors d'une visite précédente —
          // sinon on peut se retrouver coincé sans voir ses propres cours dans la nav.
          const expanded = isSubjectPage || (expandedMap[s.slug] ?? false);
          const label = escapeHtml(s.shortName || s.name);

          const courseLinks = hasCourses
            ? `<div class="subject-courses" ${expanded ? "" : "hidden"}>` +
              courses
                .map((c) => {
                  const active = isSubjectPage && currentCourseId === c.id;
                  return `<a class="course-link ${active ? "active" : ""}" href="cours.html?slug=${encodeURIComponent(s.slug)}&id=${encodeURIComponent(c.id)}" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</a>`;
                })
                .join("") +
              `</div>`
            : "";

          return `<div class="subject-nav-group ${expanded ? "open" : ""}">
            <div class="subject-link ${isSubjectPage && !currentCourseId ? "active" : ""}">
              <a class="subject-link-main" href="matiere.html?slug=${encodeURIComponent(s.slug)}" title="${label}">
                <span class="badge-dot" style="background:${s.color}"></span><span class="label"> ${label}</span>
              </a>
              ${hasCourses ? `<button type="button" class="subject-toggle-btn" data-slug="${s.slug}" aria-expanded="${expanded}" aria-label="Déplier les cours de ${label}">›</button>` : ""}
            </div>
            ${courseLinks}
          </div>`;
        })
        .join("") +
      `<a class="nav-link" href="matiere-nouvelle.html" title="Ajouter une matière"><span class="ic">＋</span><span class="label"> Ajouter une matière</span></a>`;

    // Fait apparaître la matière/le cours actif directement à l'écran dans le menu,
    // même après un rechargement de page complet (navigation classique multi-pages) :
    // sans ça, le menu redémarre toujours en haut et il faut re-scroller à chaque clic.
    const activeNavEl = box.querySelector(".course-link.active, .subject-link.active");
    if (activeNavEl) activeNavEl.scrollIntoView({ block: "center" });

    box.querySelectorAll(".subject-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const group = btn.closest(".subject-nav-group");
        const list = group.querySelector(".subject-courses");
        const nowOpen = !group.classList.contains("open");
        group.classList.toggle("open", nowOpen);
        btn.setAttribute("aria-expanded", String(nowOpen));
        if (list) list.hidden = !nowOpen;
        expandedMap[btn.dataset.slug] = nowOpen;
        localStorage.setItem("em_sidebar_expanded", JSON.stringify(expandedMap));
      });
    });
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
// outils/importer_cours.py). Recharge la page s'il y a du nouveau : js/data-library.js est
// fusionné dans les matières par db.js au chargement.
async function importLibraryFiles(btn) {
  btn.disabled = true;
  try {
    const res = await fetch("/api/importer", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (!data.added.length) {
      toast("Aucun nouveau fichier à importer.");
      return;
    }
    const names = data.added.slice(0, 3).map((f) => `${f.label} (${f.subject})`).join(", ");
    const more = data.added.length > 3 ? `, +${data.added.length - 3} autre(s)` : "";
    toast(`${data.added.length} nouveau(x) fichier(s) importé(s) : ${names}${more}`, 4000);
    setTimeout(() => location.reload(), 1500);
  } catch (err) {
    toast(`Import impossible : ${err.message} (le serveur outils/serveur.py est-il lancé ?)`, 6000);
  } finally {
    btn.disabled = false;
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
  document.querySelectorAll(".section-tabs button").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".section-tabs button").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("panel-" + btn.dataset.tab).classList.add("active");
    });
  });
}

window.EM_COMMON = {
  renderSidebar, toast, fmtDate, escapeHtml, slugify, toggleTheme, renderMarkdown, renderMath, renderAiText, LATEX_INSTRUCTION,
  initTabs,
  fileKindFromExt, fetchLibraryFileBlock, openLibraryFile, subjectInitials, courseBadge, setFavicon,
};
