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
      <span class="title">EducMaths</span>
    </div>
    <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
    <aside class="sidebar ${collapsed ? "collapsed" : ""}">
      <div class="brand">
        <div class="logo">Σ</div>
        <div class="label">
          <div class="name">EducMaths</div>
          <div class="sub">S7 · ECC Casablanca</div>
        </div>
      </div>
      <button class="sidebar-toggle-btn" id="sidebar-toggle" title="Réduire/Étendre le menu">${collapsed ? "»" : "«"}</button>
      <nav id="nav-links"></nav>
      <div id="subjects-nav"></div>
      <div class="sidebar-footer">
        <button class="btn ghost sm block" id="theme-toggle">🌓 <span class="label">Thème</span></button>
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

  // liste des matières sous la nav principale
  EM_DB.getAllSubjects().then((subjects) => {
    const box = document.getElementById("subjects-nav");
    if (!box) return;
    box.innerHTML =
      `<div class="label" style="font-size:11px; text-transform:uppercase; letter-spacing:.03em; color:var(--muted); font-weight:700; padding:14px 12px 4px;">Matières</div>` +
      subjects
        .map((s) => {
          const isActive =
            activeId === "matiere" &&
            new URLSearchParams(location.search).get("slug") === s.slug;
          return `<a class="nav-link ${isActive ? "active" : ""}" href="matiere.html?slug=${encodeURIComponent(s.slug)}" title="${escapeHtml(s.shortName || s.name)}">
            <span class="badge-dot" style="background:${s.color}"></span><span class="label"> ${s.shortName || s.name}</span>
          </a>`;
        })
        .join("") +
      `<a class="nav-link" href="matiere-nouvelle.html" title="Ajouter une matière"><span class="ic">＋</span><span class="label"> Ajouter une matière</span></a>`;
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

window.EM_COMMON = { renderSidebar, toast, fmtDate, escapeHtml, slugify, toggleTheme };
