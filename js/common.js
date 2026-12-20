/* ============================================================
   EducMaths — éléments communs à toutes les pages (sidebar, thème, toast)
   ============================================================ */

const NAV_ITEMS = [
  { id: "assistant", href: "assistant.html", icon: "💬", label: "Assistant IA" },
  { id: "planning", href: "planning.html", icon: "🗓️", label: "Emploi du temps" },
  { id: "settings", href: "assistant.html?tab=reglages", icon: "⚙️", label: "Réglages" },
];

function firstUnusedColor(palette, usedColors) {
  if (!Array.isArray(palette) || !palette.length) return "";
  const counts = new Map(palette.map((color) => [color.toLowerCase(), 0]));
  for (const color of usedColors || []) {
    if (typeof color !== "string") continue;
    const norm = color.trim().toLowerCase();
    if (counts.has(norm)) counts.set(norm, counts.get(norm) + 1);
  }
  const unused = palette.find((color) => counts.get(color.toLowerCase()) === 0);
  if (unused) return unused;
  let best = palette[0];
  let bestCount = counts.get(best.toLowerCase());
  for (const color of palette.slice(1)) {
    const c = counts.get(color.toLowerCase());
    if (c < bestCount) {
      best = color;
      bestCount = c;
    }
  }
  return best;
}

function isPlainPrimaryClick(event) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function openQuickAddCourseModal(slug, onCreated) {
  let backdrop = document.getElementById("quick-add-course-modal");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "quick-add-course-modal";
    backdrop.className = "modal-backdrop";
    backdrop.style.display = "none";
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="quick-course-modal-title">
        <h3 id="quick-course-modal-title">Ajouter un cours</h3>
        <div class="field" style="margin-top:12px;">
          <label class="field-label" for="quick-course-title">Titre du cours</label>
          <input type="text" id="quick-course-title" placeholder="Ex. CM 5 — Codage de Huffman" />
        </div>
        <div class="field">
          <label class="field-label" for="quick-course-date">Date (optionnel)</label>
          <input type="date" id="quick-course-date" />
        </div>
        <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:16px;">
          <button type="button" class="btn sm ghost" id="quick-course-cancel">Annuler</button>
          <button type="button" class="btn sm primary" id="quick-course-save">Ajouter</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) backdrop.style.display = "none"; });
    backdrop.querySelector("#quick-course-cancel").addEventListener("click", () => { backdrop.style.display = "none"; });
  }
  const titleInput = backdrop.querySelector("#quick-course-title");
  const dateInput = backdrop.querySelector("#quick-course-date");
  const saveBtn = backdrop.querySelector("#quick-course-save");
  titleInput.value = "";
  dateInput.value = typeof window.EM_DATE?.todayLocalIso === "function" ? window.EM_DATE.todayLocalIso() : "";
  backdrop.style.display = "flex";
  titleInput.focus();

  const submit = async () => {
    const title = titleInput.value.trim();
    if (!title) { titleInput.focus(); return; }
    saveBtn.disabled = true;
    try {
      const subject = await EM_DB.getSubject(slug);
      if (!subject) throw new Error("Matière introuvable.");
      const id = slugify(title) + "-" + Date.now().toString(36).slice(-4);
      const newCourse = { id, title, type: "cours", date: dateInput.value.trim() || null };
      subject.courses = Array.isArray(subject.courses) ? subject.courses : [];
      subject.courses.push(newCourse);
      await EM_DB.saveSubject(subject);
      backdrop.style.display = "none";
      toast("Cours ajouté ✅");
      if (typeof onCreated === "function") await onCreated(newCourse);
    } catch (err) {
      toast(`⚠️ ${err?.message || "Impossible d'ajouter le cours."}`);
    } finally {
      saveBtn.disabled = false;
    }
  };
  saveBtn.onclick = submit;
  titleInput.onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); submit(); }
    if (e.key === "Escape") backdrop.style.display = "none";
  };
}

function renderSidebar(activeId, options = {}) {
  const mount = document.getElementById("sidebar-mount");
  if (!mount) return null;
  if (mount.cleanupNavigation) mount.cleanupNavigation();
  const params = new URLSearchParams(location.search);
  const effectiveActiveId = activeId === "assistant" && params.get("tab") === "reglages" ? "settings" : activeId;
  const collapsed = activeId === "matiere" || localStorage.getItem("em_sidebar_collapsed") === "1";
  const mobile = window.matchMedia("(max-width: 980px)");
  let currentSlug = activeId === "matiere" ? params.get("slug") : null;
  let currentCourseId = params.get("id");
  let activeTab = params.get("tab") || "cours";
  let cachedSubjects = [];
  let loadSeq = 0;
  let renderedSubjectSlug = null;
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
      <button type="button" class="topbar-search-btn" id="global-search-trigger" aria-label="Recherche globale (Ctrl+K)" title="Recherche globale (Ctrl+K)">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <span class="topbar-search-label">Rechercher…</span>
        <kbd class="topbar-search-kbd">Ctrl K</kbd>
      </button>
      <nav class="topbar-links" aria-label="Outils">
        ${NAV_ITEMS.map((item) => `<a class="topbar-link ${item.id === effectiveActiveId ? "active" : ""}" data-nav-id="${item.id}" href="${item.href}" ${item.id === effectiveActiveId ? 'aria-current="page"' : ""}><span aria-hidden="true">${item.icon}</span><span>${item.label}</span></a>`).join("")}
      </nav>
      <button type="button" class="server-status-pill is-checking" id="server-status-pill" aria-live="polite" title="Vérification du serveur local (127.0.0.1)…">
        <span class="server-status-dot" aria-hidden="true"></span>
        <span class="server-status-text">Local</span>
      </button>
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
  document.getElementById("global-search-trigger")?.addEventListener("click", () => {
    window.EM_SEARCH?.open?.();
  });

  // Indicateur discret d'état du serveur local (EV-05)
  const serverStatusPill = document.getElementById("server-status-pill");
  const serverStatusText = serverStatusPill?.querySelector(".server-status-text");
  let recheckInFlight = false;
  const applyServerStatus = (status) => {
    if (!serverStatusPill) return;
    const state = status?.state || "checking";
    const pendingSync = Boolean(status?.pendingSync);
    serverStatusPill.classList.toggle("is-online", state === "online");
    serverStatusPill.classList.toggle("is-offline", state === "offline");
    serverStatusPill.classList.toggle("is-checking", state === "checking");
    if (state === "offline") {
      if (serverStatusText) serverStatusText.textContent = pendingSync ? "Hors ligne · en attente" : "Hors ligne";
      const detail = status?.lastError ? ` (${status.lastError})` : "";
      const tip = `Serveur local (127.0.0.1) hors ligne${detail} — lecture/écriture locale IndexedDB active. Cliquer pour retester.`;
      serverStatusPill.title = tip;
      serverStatusPill.setAttribute("aria-label", tip);
    } else if (state === "online") {
      if (serverStatusText) serverStatusText.textContent = "Local";
      const tip = "Serveur local connecté (127.0.0.1) — cliquer pour vérifier";
      serverStatusPill.title = tip;
      serverStatusPill.setAttribute("aria-label", tip);
    } else {
      if (serverStatusText) serverStatusText.textContent = "Vérif…";
      serverStatusPill.title = "Vérification du serveur local (127.0.0.1)…";
      serverStatusPill.setAttribute("aria-label", "Vérification du serveur local");
    }
  };
  const triggerServerRecheck = async ({ notify = false } = {}) => {
    if (recheckInFlight || !window.EM_DB?.checkServerConnection) return;
    const wasPending = Boolean(window.EM_DB.getServerStatus?.().pendingSync);
    recheckInFlight = true;
    applyServerStatus({ state: "checking" });
    try {
      const ok = await window.EM_DB.checkServerConnection({ syncIfPending: true });
      applyServerStatus(window.EM_DB.getServerStatus?.() || { state: ok ? "online" : "offline" });
      if (notify) {
        if (ok) {
          toast(wasPending ? "✅ Serveur local reconnecté et données synchronisées" : "✅ Serveur local connecté (127.0.0.1)");
        } else {
          toast("⚠️ Serveur local injoignable (mode IndexedDB actif). Lance python outils/serveur.py.", 4500);
        }
      }
    } finally {
      recheckInFlight = false;
    }
  };
  const handleServerStatusEvent = (event) => applyServerStatus(event.detail);
  const handleAutoReconnect = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (window.EM_DB?.getServerStatus?.().state === "offline") {
      triggerServerRecheck({ notify: false });
    }
  };
  serverStatusPill?.addEventListener("click", () => triggerServerRecheck({ notify: true }));
  document.addEventListener("em:serverstatus", handleServerStatusEvent);
  window.addEventListener?.("focus", handleAutoReconnect);
  document.addEventListener("visibilitychange", handleAutoReconnect);
  if (window.EM_DB?.getServerStatus) {
    applyServerStatus(window.EM_DB.getServerStatus());
  }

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
      if (!mobile.matches && mount.classList.contains("has-subject-panel")) {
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
      (topbarToggleBtn || sidebarToggleBtn)?.focus();
    }
    if (event.key === "Tab") {
      const focusTrigger = topbarToggleBtn || sidebarToggleBtn;
      const focusable = [focusTrigger, ...panels.querySelectorAll('a[href], button:not([disabled]), input')].filter((el) => el && el.getClientRects().length);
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
    activeTab = tab || "cours";
    mount.querySelectorAll("[data-subject-section]").forEach((link) => {
      const active = link.dataset.subjectSection === (currentCourseId ? "cours" : activeTab);
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  };
  const updateCourse = (courseId, { ensureActiveVisible = false } = {}) => {
    currentCourseId = courseId || null;
    let activeCourseLink = null;
    mount.querySelectorAll("[data-course-id]").forEach((link) => {
      const active = Boolean(currentCourseId) && link.dataset.courseId === currentCourseId;
      link.classList.toggle("active", active);
      if (active) {
        link.setAttribute("aria-current", "page");
        activeCourseLink = link;
      } else {
        link.removeAttribute("aria-current");
      }
    });
    if (ensureActiveVisible) activeCourseLink?.scrollIntoView?.({ block: "nearest" });
  };
  const handleSectionChange = (event) => updateSection(event.detail.tab);
  document.addEventListener("em:sectionchange", handleSectionChange);
  mount.cleanupNavigation = () => {
    document.removeEventListener("keydown", handleMenuKeys);
    document.removeEventListener("em:sectionchange", handleSectionChange);
    document.removeEventListener("em:serverstatus", handleServerStatusEvent);
    document.removeEventListener("visibilitychange", handleAutoReconnect);
    window.removeEventListener?.("focus", handleAutoReconnect);
    mobile.removeEventListener("change", closeMobileSidebar);
  };

  const box = document.getElementById("subjects-nav");
  const searchInput = document.getElementById("subject-search");
  const subjectPanel = document.getElementById("subject-sidebar");
  const normalizeSearch = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  const renderSubjects = (query = "") => {
    if (!box) return;
    const matches = cachedSubjects.filter((s) => normalizeSearch(`${s.name} ${s.shortName || ""}`).includes(normalizeSearch(query.trim())));
    box.innerHTML = matches.map((s) => `<a class="subject-link-main ${s.slug === currentSlug ? "active" : ""}" data-subject-slug="${escapeHtml(s.slug)}" href="matiere.html?slug=${encodeURIComponent(s.slug)}" title="${escapeHtml(s.name)}" ${s.slug === currentSlug ? 'aria-current="page"' : ""}><span class="badge-dot" style="background:${escapeHtml(s.color || "var(--primary)")}" aria-hidden="true"></span><span class="label">${escapeHtml(s.shortName || s.name)}</span>${s.slug === currentSlug ? '<span class="subject-selected-mark" aria-hidden="true">›</span>' : ""}</a>`).join("") || '<p class="navigation-empty" role="status">Aucune matière trouvée.</p>';
  };

  const renderSubjectPanel = (subject, { resetScroll = false } = {}) => {
    if (!subject || !subjectPanel) return;
    const sameRenderedSubject = !resetScroll && renderedSubjectSlug === subject.slug;
    const prevScrollTop = sameRenderedSubject ? subjectPanel.scrollTop : 0;
    const prevCoursesScrollTop = sameRenderedSubject ? (subjectPanel.querySelector?.(".subject-courses")?.scrollTop || 0) : 0;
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
      <div class="subject-course-heading"><span>Chapitres</span><button type="button" class="add-course-link" data-add-course-slug="${escapeHtml(subject.slug)}" aria-label="Ajouter un cours" title="Ajouter un cours">＋</button></div><nav class="subject-courses" aria-label="Cours de la matière">${courses.map((course) => `<a class="course-link ${course.id === currentCourseId ? "active" : ""}" data-course-id="${escapeHtml(course.id)}" data-course-slug="${escapeHtml(subject.slug)}" href="cours.html?slug=${encodeURIComponent(subject.slug)}&id=${encodeURIComponent(course.id)}" title="${escapeHtml(course.title)}" ${course.id === currentCourseId ? 'aria-current="page"' : ""}>${escapeHtml(course.title)}</a>`).join("") || '<p class="navigation-empty">Aucun cours pour le moment.</p>'}</nav>`;
    subjectPanel.hidden = false;
    mount.classList.add("has-subject-panel");
    const isSubjectCollapsed = localStorage.getItem("em_subject_panel_collapsed") === "1";
    mount.classList.toggle("subject-panel-collapsed", isSubjectCollapsed);
    subjectPanel.scrollTop = sameRenderedSubject ? prevScrollTop : 0;
    const coursesNav = subjectPanel.querySelector?.(".subject-courses");
    if (coursesNav) coursesNav.scrollTop = sameRenderedSubject ? prevCoursesScrollTop : 0;
    renderedSubjectSlug = subject.slug;
    updateMenuState();
    updateSection(activeTab);
  };

  const callbacks = {
    onSectionSelect: typeof options.onSectionSelect === "function" ? options.onSectionSelect : null,
    onSubjectSelect: typeof options.onSubjectSelect === "function" ? options.onSubjectSelect : null,
    onCourseSelect: typeof options.onCourseSelect === "function" ? options.onCourseSelect : null,
  };

  if (searchInput) {
    searchInput.addEventListener("input", (event) => renderSubjects(event.target.value));
  }
  if (box) {
    box.addEventListener("click", (event) => {
      if (typeof callbacks.onSubjectSelect !== "function") return;
      if (!isPlainPrimaryClick(event)) return;
      const link = event.target?.closest?.("a.subject-link-main[data-subject-slug]");
      if (!link) return;
      event.preventDefault();
      if (mobile.matches) closeMobileSidebar();
      callbacks.onSubjectSelect(link.dataset.subjectSlug);
    });
  }
  if (subjectPanel) {
    subjectPanel.addEventListener("click", (event) => {
      if (!isPlainPrimaryClick(event)) return;
      const addCourseBtn = event.target?.closest?.("button.add-course-link[data-add-course-slug]");
      if (addCourseBtn && addCourseBtn.dataset?.addCourseSlug) {
        event.preventDefault();
        if (mobile.matches) closeMobileSidebar();
        const targetSlug = addCourseBtn.dataset.addCourseSlug;
        openQuickAddCourseModal(targetSlug, async (newCourse) => {
          await loadAndRender({ reloadSubjects: true });
          const targetUrl = `cours.html?slug=${encodeURIComponent(targetSlug)}&id=${encodeURIComponent(newCourse.id)}`;
          if (window.EM_ROUTER) {
            await window.EM_ROUTER.navigate(targetUrl, { historyMode: "push" });
          } else {
            location.href = targetUrl;
          }
        });
        return;
      }
      if (typeof callbacks.onSectionSelect === "function") {
        const sectionLink = event.target?.closest?.("a.section-link[data-subject-section]");
        if (sectionLink) {
          event.preventDefault();
          if (mobile.matches) closeMobileSidebar();
          callbacks.onSectionSelect(sectionLink.dataset.subjectSection);
          return;
        }
      }
      if (typeof callbacks.onCourseSelect === "function") {
        const courseLink = event.target?.closest?.("a.course-link[data-course-id]");
        if (courseLink) {
          event.preventDefault();
          if (mobile.matches) closeMobileSidebar();
          callbacks.onCourseSelect(courseLink.dataset.courseId, courseLink.dataset.courseSlug);
        }
      }
    });
  }

  const hideSubjectPanel = () => {
    if (subjectPanel) subjectPanel.hidden = true;
    mount.classList.remove("has-subject-panel", "subject-panel-collapsed");
    renderedSubjectSlug = null;
    updateMenuState();
  };

  const updateActiveNavLinks = (nextActiveId) => {
    const resolvedId = nextActiveId === "assistant" && new URLSearchParams(location.search).get("tab") === "reglages"
      ? "settings"
      : nextActiveId;
    mount.querySelectorAll(".topbar-link").forEach((link) => {
      const navId = link.dataset.navId || NAV_ITEMS.find((entry) => entry.href === link.getAttribute("href"))?.id;
      const isActive = Boolean(navId && navId === resolvedId);
      link.classList.toggle("active", isActive);
      if (isActive) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const homeLink = mount.querySelector('a.nav-link[href="index.html"]');
    if (homeLink) {
      const isHome = nextActiveId === "dashboard";
      homeLink.classList.toggle("active", isHome);
      if (isHome) homeLink.setAttribute("aria-current", "page");
      else homeLink.removeAttribute("aria-current");
    }
  };

  async function loadAndRender({ reloadSubjects = true, centerActive = false, ensureActiveVisible = false, resetPanelScroll = false } = {}) {
    if (!box) return;
    const seq = ++loadSeq;
    if (reloadSubjects || !cachedSubjects.length) {
      const subjects = await EM_DB.getAllSubjects();
      if (seq !== loadSeq) return;
      cachedSubjects = subjects;
    }
    currentSlug = currentSlug ? (EM_DB.resolveSubjectSlug?.(currentSlug) || currentSlug) : null;
    const prevBoxScroll = box.scrollTop;
    const query = searchInput ? searchInput.value : "";
    renderSubjects(query);
    const activeLink = box.querySelector(".active");
    if (centerActive) {
      if (activeLink) box.scrollTop = Math.max(0, activeLink.offsetTop - box.offsetTop - box.clientHeight / 2);
    } else {
      box.scrollTop = prevBoxScroll;
      if (ensureActiveVisible) activeLink?.scrollIntoView?.({ block: "nearest" });
    }
    const subject = currentSlug ? cachedSubjects.find((s) => s.slug === currentSlug) : null;
    if (subject) renderSubjectPanel(subject, { resetScroll: resetPanelScroll });
    else hideSubjectPanel();
    if (typeof refreshMissingFilesBanner === "function") {
      refreshMissingFilesBanner({ onMutated: () => loadAndRender({ reloadSubjects: true }) });
    }
    if (typeof refreshApiKeysSyncBanner === "function") {
      refreshApiKeysSyncBanner();
    }
  }

  loadAndRender({ reloadSubjects: true, centerActive: true }).catch((error) => {
    console.error("Chargement de la navigation impossible", error);
    if (box) box.innerHTML = '<p class="navigation-empty" role="status">Impossible de charger les matières. Rechargez la page.</p>';
  });

  const controller = {
    updateSection,
    updateCourse,
    setRoute(nextActiveId, nextOptions = {}) {
      callbacks.onSectionSelect = typeof nextOptions.onSectionSelect === "function" ? nextOptions.onSectionSelect : null;
      callbacks.onSubjectSelect = typeof nextOptions.onSubjectSelect === "function" ? nextOptions.onSubjectSelect : null;
      callbacks.onCourseSelect = typeof nextOptions.onCourseSelect === "function" ? nextOptions.onCourseSelect : null;

      const nextParams = new URLSearchParams(location.search);
      const nextSlug = nextActiveId === "matiere" ? nextParams.get("slug") : null;
      const nextCourseId = nextParams.get("id");
      const nextTab = nextParams.get("tab") || "cours";
      const prevSlug = currentSlug;
      currentSlug = nextSlug;
      currentCourseId = nextCourseId || null;
      activeTab = nextTab;

      const nextCollapsed = nextActiveId === "matiere" || localStorage.getItem("em_sidebar_collapsed") === "1";
      mount.classList.toggle("navigation-collapsed", nextCollapsed);
      if (mobile.matches) mount.classList.remove("navigation-open");
      updateActiveNavLinks(nextActiveId);

      if (!nextSlug) {
        hideSubjectPanel();
        const prevBoxScroll = box ? box.scrollTop : 0;
        renderSubjects(searchInput ? searchInput.value : "");
        if (box) box.scrollTop = prevBoxScroll;
        return Promise.resolve();
      }
      return loadAndRender({
        reloadSubjects: Boolean(nextOptions.reloadSubjects),
        centerActive: false,
        ensureActiveVisible: false,
        resetPanelScroll: nextSlug !== prevSlug,
      });
    },
    async reloadSubjects() {
      await loadAndRender({ reloadSubjects: true, centerActive: false, ensureActiveVisible: false, resetPanelScroll: false });
    },
    async syncSubject(slug, tab, { reloadSubjects = false, ensureActiveVisible = false } = {}) {
      const resolved = EM_DB.resolveSubjectSlug?.(slug) || slug;
      const changed = resolved !== currentSlug;
      currentSlug = resolved;
      if (tab) activeTab = tab;
      await loadAndRender({
        reloadSubjects,
        centerActive: false,
        ensureActiveVisible,
        resetPanelScroll: changed,
      });
    },
    async syncCourse(slug, courseId, { reloadSubjects = false, ensureActiveVisible = false } = {}) {
      const resolvedSlug = EM_DB.resolveSubjectSlug?.(slug) || slug;
      const resolvedCourseId = EM_DB.resolveCourseId?.(resolvedSlug, courseId) || courseId;
      const subjectChanged = resolvedSlug !== currentSlug;
      currentSlug = resolvedSlug;
      currentCourseId = resolvedCourseId || null;
      if (!subjectChanged && !reloadSubjects && renderedSubjectSlug === currentSlug) {
        updateCourse(currentCourseId, { ensureActiveVisible });
        return;
      }
      await loadAndRender({
        reloadSubjects,
        centerActive: false,
        ensureActiveVisible,
        resetPanelScroll: subjectChanged,
      });
      if (ensureActiveVisible) updateCourse(currentCourseId, { ensureActiveVisible: true });
    },
  };
  mount._sidebarCtrl = controller;
  return controller;
}

function ensureSidebar(activeId, options = {}) {
  const mount = document.getElementById("sidebar-mount");
  if (mount && mount._sidebarCtrl && typeof mount._sidebarCtrl.setRoute === "function") {
    mount._sidebarCtrl.setRoute(activeId, options);
    return mount._sidebarCtrl;
  }
  return renderSidebar(activeId, options);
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
    window.EM_DB?.reportServerStatus?.("online");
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
    window.EM_DB?.reportServerStatus?.("offline", { error: err?.message || "Import impossible" });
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

function isSafeLibraryPath(url) {
  if (typeof url !== "string") return false;
  let decoded = url;
  try { decoded = decodeURI(url); } catch (_) { return false; }
  return /^S7-2026-2027\/[^?#]+$/.test(decoded) && !decoded.includes("..") && !decoded.includes("\\");
}

function libraryViewerHref(url, fallbackKind = "image", label = "") {
  let decoded = url;
  try { decoded = decodeURI(url); } catch (_) {}
  const ext = (decoded.split(".").pop() || "").toLowerCase();
  const kind = ext === "pdf" ? "pdf"
    : ["png", "jpg", "jpeg", "gif", "webp"].includes(ext) ? "image"
    : ["md", "txt"].includes(ext) ? "text"
    : fallbackKind;
  const name = label || decoded.split("/").pop() || "Document";
  return `lecteur.html?src=${encodeURIComponent(decoded)}&kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
}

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
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, url) => {
      if (isSafeLibraryPath(url)) {
        const viewerHref = libraryViewerHref(url, "image", alt);
        return keep(
          `<a class="md-image-link" href="${viewerHref}" target="_blank" rel="noopener noreferrer" data-no-spa="true" title="Ouvrir l’image dans le lecteur">` +
          `<img class="md-inline-img" src="${url}" alt="${alt}" loading="lazy" /></a>`
        );
      }
      if (/^https?:\/\//i.test(url)) {
        return keep(
          `<a class="md-image-link" href="${url}" target="_blank" rel="noopener noreferrer">` +
          `<img class="md-inline-img" src="${url}" alt="${alt}" loading="lazy" /></a>`
        );
      }
      return match;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
      if (isSafeLibraryPath(url)) {
        const viewerHref = libraryViewerHref(url, "other", label);
        return keep(`<a href="${viewerHref}" target="_blank" rel="noopener noreferrer" data-no-spa="true">${label}</a>`);
      }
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

function resetFavicon() {
  let link = document.querySelector('link[rel="icon"]');
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
  link.type = "image/svg+xml";
  link.href = "img/logo.svg";
}

async function fetchLibraryFileBlock(filePath, kind, label) {
  try {
    const res = await fetch(encodeURI(filePath));
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const resolvedKind = kind || fileKindFromExt(filePath);
    const name = filePath.split("/").pop();
    if (resolvedKind === "pdf" || resolvedKind === "image") {
      if (/^text\/html/i.test(blob.type || "")) return null;
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (!base64) return null;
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
function activateTab(tabName, { updateUrl = true } = {}) {
  const buttons = [...document.querySelectorAll(".section-tabs button[data-tab]")];
  const btn = buttons.find((button) => button.dataset.tab === tabName);
  if (!btn) return false;
  const panel = document.getElementById("panel-" + btn.dataset.tab);
  if (!panel) return false;
  buttons.forEach((button) => {
    button.classList.toggle("active", button === btn);
    button.setAttribute("aria-selected", String(button === btn));
  });
  document.querySelectorAll(".tab-panel").forEach((item) => item.classList.toggle("active", item === panel));
  if (updateUrl) {
    const url = new URL(location.href);
    url.searchParams.set("tab", btn.dataset.tab);
    history.replaceState(history.state, "", url);
  }
  document.dispatchEvent(new CustomEvent("em:sectionchange", { detail: { tab: btn.dataset.tab } }));
  return true;
}

function initTabs() {
  const buttons = [...document.querySelectorAll(".section-tabs button[data-tab]")];
  buttons.forEach((btn) => {
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", "panel-" + btn.dataset.tab);
    btn.addEventListener("click", () => activateTab(btn.dataset.tab, { updateUrl: true }));
  });
  document.querySelectorAll(".section-tabs").forEach((tabs) => tabs.setAttribute("role", "tablist"));
  const requested = new URLSearchParams(location.search).get("tab");
  const initial = buttons.find((btn) => btn.dataset.tab === requested) || buttons.find((btn) => btn.classList.contains("active")) || buttons[0];
  if (initial) activateTab(initial.dataset.tab, { updateUrl: false });
}

let _missingBannerOnMutated = null;

function openMissingFilesModal(items) {
  const existing = document.getElementById("em-missing-files-modal");
  if (existing) existing.remove();
  if (!items.length) return;

  const modal = document.createElement("div");
  modal.id = "em-missing-files-modal";
  modal.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:16px;";

  const box = document.createElement("div");
  box.style.cssText = "background:var(--card,#181c28);color:var(--text,#f1f5f9);border:1px solid var(--border,#2c3347);border-radius:12px;max-width:640px;width:100%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.45);";

  const rowsHtml = items.map((item, idx) => {
    const fileName = String(item.missingFile || "").split("/").pop();
    return `
      <div data-missing-row="${idx}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border,#2c3347);flex-wrap:wrap;">
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:600;">${escapeHtml(item.title)} <span style="font-weight:400;color:var(--muted,#94a3b8);">· ${escapeHtml(item.subjectName)}</span></div>
          <div style="font-size:12px;color:var(--muted,#94a3b8);word-break:break-all;">${escapeHtml(fileName)}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="btn ghost sm" data-missing-keep="${idx}">Garder</button>
          <button type="button" class="btn sm" style="background:#dc2626;color:#fff;border:none;" data-missing-del="${idx}">Supprimer</button>
        </div>
      </div>`;
  }).join("");

  box.innerHTML = `
    <div style="padding:16px 20px;border-bottom:1px solid var(--border,#2c3347);display:flex;justify-content:space-between;align-items:center;">
      <h3 style="margin:0;font-size:15px;">⚠️ ${items.length} fichier${items.length > 1 ? "s" : ""} de cours supprimé${items.length > 1 ? "s" : ""} du disque</h3>
      <button type="button" class="btn ghost sm" id="em-missing-close-top" aria-label="Fermer">✕</button>
    </div>
    <div style="padding:12px 20px;overflow-y:auto;flex:1;">
      <p style="margin:0 0 8px;font-size:12px;color:var(--muted,#94a3b8);">Les liens cassés ont déjà été détachés. Choisis pour chaque cours si tu veux le garder (sans fichier) ou le supprimer définitivement.</p>
      ${rowsHtml}
    </div>
    <div style="padding:12px 20px;border-top:1px solid var(--border,#2c3347);display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn ghost sm" id="em-missing-keep-all">Tout garder</button>
      <button type="button" class="btn sm" style="background:#dc2626;color:#fff;border:none;" id="em-missing-del-all">Tout supprimer</button>
      <button type="button" class="btn primary sm" id="em-missing-close">Fermer</button>
    </div>`;

  modal.appendChild(box);
  document.body.appendChild(modal);

  const afterAction = async (deletedAny = false, deletedItems = []) => {
    const remaining = await EM_DB.listMissingLibraryCourses();
    if (_missingBannerOnMutated) await _missingBannerOnMutated();
    document.dispatchEvent(new CustomEvent("em:missingfileschange"));
    if (deletedAny && typeof location !== "undefined" && /cours\.html$/i.test(location.pathname)) {
      const qs = new URLSearchParams(location.search);
      const curSlug = qs.get("slug");
      const curId = qs.get("id");
      if (deletedItems.some((it) => it.slug === curSlug && it.courseId === curId)) {
        location.href = `matiere.html?slug=${encodeURIComponent(curSlug)}`;
        return;
      }
    }
    if (remaining.length) openMissingFilesModal(remaining);
    else modal.remove();
  };

  const closeModal = () => modal.remove();
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
  box.querySelector("#em-missing-close")?.addEventListener("click", closeModal);
  box.querySelector("#em-missing-close-top")?.addEventListener("click", closeModal);

  box.querySelectorAll("[data-missing-keep]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = items[Number(btn.dataset.missingKeep)];
      if (!item) return;
      await EM_DB.dismissMissingLibraryFile(item.slug, item.courseId);
      toast(`Cours "${item.title}" conservé sans fichier ✅`);
      await afterAction(false);
    });
  });

  box.querySelectorAll("[data-missing-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = items[Number(btn.dataset.missingDel)];
      if (!item) return;
      await EM_DB.deleteCourseData(item.slug, item.courseId);
      toast(`Cours "${item.title}" supprimé`);
      await afterAction(true, [item]);
    });
  });

  box.querySelector("#em-missing-keep-all")?.addEventListener("click", async () => {
    for (const item of items) {
      await EM_DB.dismissMissingLibraryFile(item.slug, item.courseId);
    }
    toast("Tous les cours ont été conservés sans fichier ✅");
    await afterAction(false);
  });

  box.querySelector("#em-missing-del-all")?.addEventListener("click", async () => {
    if (!confirm(`Supprimer définitivement ces ${items.length} cours ? Cette action est irréversible.`)) return;
    for (const item of items) {
      await EM_DB.deleteCourseData(item.slug, item.courseId);
    }
    toast(`${items.length} cours supprimé(s)`);
    await afterAction(true, items);
  });
}

async function refreshMissingFilesBanner({ onMutated } = {}) {
  if (typeof document === "undefined" || typeof document.createElement !== "function") return;
  if (!window.EM_DB || typeof EM_DB.listMissingLibraryCourses !== "function") return;
  if (onMutated) _missingBannerOnMutated = onMutated;

  let items = [];
  try {
    items = await EM_DB.listMissingLibraryCourses();
  } catch (_) {
    return;
  }
  const existing = document.getElementById("em-missing-files-banner");
  if (!items.length) {
    if (existing) existing.remove();
    return;
  }

  const label = items.length === 1
    ? `1 fichier de cours a été supprimé du disque (${String(items[0].missingFile || "").split("/").pop()})`
    : `${items.length} fichiers de cours ont été supprimés du disque`;

  const banner = existing || document.createElement("div");
  banner.id = "em-missing-files-banner";
  banner.setAttribute("role", "alert");
  banner.style.cssText = "margin:10px 16px 0;padding:10px 14px;border-radius:10px;border:1px solid rgba(217,119,6,0.55);background:rgba(217,119,6,0.12);color:var(--text,#f1f5f9);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13px;";
  banner.innerHTML = `
    <span>⚠️ ${escapeHtml(label)}</span>
    <button type="button" class="btn sm primary" id="em-missing-files-manage-btn">Gérer (${items.length})</button>
  `;

  if (!existing) {
    const target = document.querySelector("main") || document.body;
    target.insertBefore(banner, target.firstChild);
  }
  banner.querySelector("#em-missing-files-manage-btn")?.addEventListener("click", () => openMissingFilesModal(items));
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("em:missingfileschange", () => {
    refreshMissingFilesBanner();
  });
}

const API_KEY_PROVIDERS = [
  { id: "claude", label: "Claude (Anthropic)", setting: "claude_api_key", inputId: "s-apikey" },
  { id: "gemini", label: "Gemini (Google)", setting: "gemini_api_key", inputId: "s-gemini-apikey" },
  { id: "mistral", label: "Mistral", setting: "mistral_api_key", inputId: "s-mistral-apikey" },
  { id: "nvidia", label: "NVIDIA NIM", setting: "nvidia_api_key", inputId: "s-nvidia-apikey" },
  { id: "groq", label: "Groq", setting: "groq_api_key", inputId: "s-groq-apikey" },
];

function maskApiKey(value) {
  const s = String(value || "").trim();
  if (!s) return "(vide)";
  if (s.length <= 8) return "••••";
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function computeApiKeyDiffs(configKeys = {}, dbKeys = {}) {
  const diffs = [];
  for (const p of API_KEY_PROVIDERS) {
    const configValue = String(configKeys?.[p.id] || "").trim();
    const dbValue = String(dbKeys?.[p.id] || "").trim();
    if (configValue === dbValue) continue;
    let status = "different";
    if (configValue && !dbValue) status = "only_config";
    else if (!configValue && dbValue) status = "only_browser";
    diffs.push({
      provider: p.id,
      label: p.label,
      setting: p.setting,
      inputId: p.inputId,
      configValue,
      dbValue,
      status,
    });
  }
  return diffs;
}

function _applyDefaultKeysInMemory(keys) {
  if (typeof window === "undefined" || !keys || typeof keys !== "object") return;
  window.EM_DEFAULT_KEYS = { ...(window.EM_DEFAULT_KEYS || {}) };
  for (const p of API_KEY_PROVIDERS) {
    if (Object.prototype.hasOwnProperty.call(keys, p.id)) {
      window.EM_DEFAULT_KEYS[p.id] = String(keys[p.id] || "").trim();
    }
  }
}

async function fetchConfigLocalKeys() {
  const fallback = {};
  for (const p of API_KEY_PROVIDERS) {
    fallback[p.id] = String((typeof window !== "undefined" && window.EM_DEFAULT_KEYS?.[p.id]) || "").trim();
  }
  if (typeof fetch !== "function") {
    return { ok: false, offline: true, exists: false, keys: fallback };
  }
  try {
    const res = await fetch("/api/config/keys", { cache: "no-store" });
    if (!res.ok) return { ok: false, offline: false, exists: false, keys: fallback };
    const data = await res.json();
    const keys = {};
    for (const p of API_KEY_PROVIDERS) {
      keys[p.id] = String(data?.keys?.[p.id] || "").trim();
    }
    _applyDefaultKeysInMemory(keys);
    return { ok: true, offline: false, exists: Boolean(data?.exists), keys };
  } catch (_) {
    return { ok: false, offline: true, exists: false, keys: fallback };
  }
}

async function saveConfigLocalKeys(partialKeys = {}) {
  const payload = {};
  for (const p of API_KEY_PROVIDERS) {
    if (Object.prototype.hasOwnProperty.call(partialKeys, p.id)) {
      payload[p.id] = String(partialKeys[p.id] || "").trim();
    }
  }
  if (typeof fetch !== "function") {
    return { ok: false, offline: true, error: "fetch indisponible" };
  }
  try {
    const res = await fetch("/api/config/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      return { ok: false, offline: false, error: data?.error || `HTTP ${res.status}` };
    }
    _applyDefaultKeysInMemory(data.keys || payload);
    return { ok: true, offline: false, keys: data.keys || payload, updated: data.updated || [] };
  } catch (err) {
    return { ok: false, offline: true, error: err?.message || String(err) };
  }
}

async function _readBrowserApiKeys() {
  const dbKeys = {};
  for (const p of API_KEY_PROVIDERS) {
    dbKeys[p.id] = String((await EM_DB.getSetting(p.setting, "")) || "").trim();
  }
  return dbKeys;
}

async function getApiKeySyncStatus() {
  const fileRes = await fetchConfigLocalKeys();
  const dbKeys = await _readBrowserApiKeys();
  const diffs = computeApiKeyDiffs(fileRes.keys, dbKeys);
  return { fileRes, dbKeys, diffs };
}

function openApiKeysSyncModal(diffs) {
  const existing = document.getElementById("em-apikeys-sync-modal");
  if (existing) existing.remove();
  if (!diffs || !diffs.length) return;

  const modal = document.createElement("div");
  modal.id = "em-apikeys-sync-modal";
  modal.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:16px;";

  const box = document.createElement("div");
  box.style.cssText = "background:var(--card,#181c28);color:var(--text,#f1f5f9);border:1px solid var(--border,#2c3347);border-radius:12px;max-width:680px;width:100%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.45);";

  const statusLabel = (d) => {
    if (d.status === "only_config") return "Présente uniquement dans js/config.local.js";
    if (d.status === "only_browser") return "Présente uniquement dans le navigateur";
    return "Valeurs différentes entre le navigateur et js/config.local.js";
  };

  const rowsHtml = diffs.map((d, idx) => `
    <div data-key-sync-row="${idx}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border,#2c3347);flex-wrap:wrap;">
      <div style="min-width:200px;flex:1;">
        <div style="font-size:13px;font-weight:600;">${escapeHtml(d.label)}</div>
        <div style="font-size:11.5px;color:var(--muted,#94a3b8);margin-top:2px;">${escapeHtml(statusLabel(d))}</div>
        <div style="font-size:12px;color:var(--muted,#94a3b8);margin-top:4px;font-family:monospace;">
          Navigateur : <strong>${escapeHtml(maskApiKey(d.dbValue))}</strong> · Fichier : <strong>${escapeHtml(maskApiKey(d.configValue))}</strong>
        </div>
      </div>
      <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
        <button type="button" class="btn sm ${d.status === "only_config" ? "primary" : "ghost"}" data-key-use-file="${idx}">${d.status === "only_config" ? "Importer du fichier" : "Utiliser le fichier"}</button>
        <button type="button" class="btn sm ${d.status === "only_browser" ? "primary" : "ghost"}" data-key-use-browser="${idx}">${d.status === "only_browser" ? "Écrire dans le fichier" : "Utiliser le navigateur"}</button>
      </div>
    </div>`).join("");

  box.innerHTML = `
    <div style="padding:16px 20px;border-bottom:1px solid var(--border,#2c3347);display:flex;justify-content:space-between;align-items:center;">
      <h3 style="margin:0;font-size:15px;">⚠️ ${diffs.length} clé${diffs.length > 1 ? "s" : ""} API non synchronisée${diffs.length > 1 ? "s" : ""}</h3>
      <button type="button" class="btn ghost sm" id="em-apikeys-close-top" aria-label="Fermer">✕</button>
    </div>
    <div style="padding:12px 20px;overflow-y:auto;flex:1;">
      <p style="margin:0 0 8px;font-size:12px;color:var(--muted,#94a3b8);">
        La base du navigateur (IndexedDB) et le fichier <code>js/config.local.js</code> n’ont pas les mêmes clés. Choisis la bonne valeur pour les aligner.
      </p>
      ${rowsHtml}
    </div>
    <div style="padding:12px 20px;border-top:1px solid var(--border,#2c3347);display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
      <button type="button" class="btn ghost sm" id="em-apikeys-use-all-file">Tout prendre du fichier</button>
      <button type="button" class="btn ghost sm" id="em-apikeys-use-all-browser">Tout prendre du navigateur</button>
      <button type="button" class="btn primary sm" id="em-apikeys-close">Fermer</button>
    </div>`;

  modal.appendChild(box);
  document.body.appendChild(modal);

  const afterAction = async () => {
    document.dispatchEvent(new CustomEvent("em:apikeyschange"));
    const status = await getApiKeySyncStatus();
    if (status.diffs.length) openApiKeysSyncModal(status.diffs);
    else modal.remove();
  };

  const closeModal = () => modal.remove();
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
  box.querySelector("#em-apikeys-close")?.addEventListener("click", closeModal);
  box.querySelector("#em-apikeys-close-top")?.addEventListener("click", closeModal);

  box.querySelectorAll("[data-key-use-file]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const d = diffs[Number(btn.dataset.keyUseFile)];
      if (!d) return;
      await EM_DB.setSetting(d.setting, d.configValue);
      toast(`Clé ${d.label} synchronisée depuis js/config.local.js ✅`);
      await afterAction();
    });
  });

  box.querySelectorAll("[data-key-use-browser]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const d = diffs[Number(btn.dataset.keyUseBrowser)];
      if (!d) return;
      const res = await saveConfigLocalKeys({ [d.provider]: d.dbValue });
      if (!res.ok) {
        toast(`Impossible de mettre à jour js/config.local.js : ${res.error || "serveur local arrêté"}`, 5000);
        return;
      }
      toast(`Clé ${d.label} enregistrée dans js/config.local.js ✅`);
      await afterAction();
    });
  });

  box.querySelector("#em-apikeys-use-all-file")?.addEventListener("click", async () => {
    const entries = {};
    for (const d of diffs) entries[d.setting] = d.configValue;
    await EM_DB.setSettings(entries);
    toast("Toutes les clés ont été alignées sur js/config.local.js ✅");
    await afterAction();
  });

  box.querySelector("#em-apikeys-use-all-browser")?.addEventListener("click", async () => {
    const updates = {};
    for (const d of diffs) updates[d.provider] = d.dbValue;
    const res = await saveConfigLocalKeys(updates);
    if (!res.ok) {
      toast(`Impossible de mettre à jour js/config.local.js : ${res.error || "serveur local arrêté"}`, 5000);
      return;
    }
    toast("Toutes les clés ont été écrites dans js/config.local.js ✅");
    await afterAction();
  });
}

async function refreshApiKeysSyncBanner() {
  if (typeof document === "undefined" || typeof document.createElement !== "function") return;
  if (!window.EM_DB || typeof EM_DB.getSetting !== "function") return;

  let status;
  try {
    status = await getApiKeySyncStatus();
  } catch (_) {
    return;
  }
  const existing = document.getElementById("em-apikeys-sync-banner");
  const diffs = status.diffs || [];
  if (!diffs.length) {
    if (existing) existing.remove();
    return;
  }

  const label = diffs.length === 1
    ? `1 clé API n'est pas synchronisée entre le navigateur et js/config.local.js (${diffs[0].label})`
    : `${diffs.length} clés API ne sont pas synchronisées entre le navigateur et js/config.local.js`;

  const banner = existing || document.createElement("div");
  banner.id = "em-apikeys-sync-banner";
  banner.setAttribute("role", "alert");
  banner.style.cssText = "margin:10px 16px 0;padding:10px 14px;border-radius:10px;border:1px solid rgba(217,119,6,0.55);background:rgba(217,119,6,0.12);color:var(--text,#f1f5f9);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13px;";
  banner.innerHTML = `
    <span>⚠️ ${escapeHtml(label)}</span>
    <button type="button" class="btn sm primary" id="em-apikeys-sync-manage-btn">Synchroniser (${diffs.length})</button>
  `;

  if (!existing) {
    const target = document.querySelector("main") || document.body;
    target.insertBefore(banner, target.firstChild);
  }
  banner.querySelector("#em-apikeys-sync-manage-btn")?.addEventListener("click", () => openApiKeysSyncModal(diffs));
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("em:apikeyschange", () => {
    refreshApiKeysSyncBanner();
  });
}

window.EM_COMMON = {
  renderSidebar, ensureSidebar, isPlainPrimaryClick,
  toast, fmtDate, escapeHtml, slugify, toggleTheme, renderMarkdown, renderMath, renderAiText, LATEX_INSTRUCTION, firstUnusedColor,
  activateTab, initTabs,
  fileKindFromExt, fetchLibraryFileBlock, openLibraryFile, subjectInitials, courseBadge, setFavicon, resetFavicon,
  API_KEY_PROVIDERS, maskApiKey, computeApiKeyDiffs, fetchConfigLocalKeys, saveConfigLocalKeys,
  getApiKeySyncStatus, openApiKeysSyncModal, refreshApiKeysSyncBanner,
};
