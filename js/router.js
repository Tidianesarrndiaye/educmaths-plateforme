/* ============================================================
   EducMaths — routeur client léger (EV-01 : navigation fluide)
   Remplace <main> et les modales de page sans recharger le
   document, préserve la barre latérale et l'assistant flottant,
   et anime la transition via View Transitions API si disponible.
   ============================================================ */
(function () {
  const SPA_PAGES = new Set([
    "index.html",
    "matiere.html",
    "cours.html",
    "planning.html",
    "assistant.html",
    "reglages.html",
    "matiere-nouvelle.html",
  ]);

  const pageRegistry = new Map();
  const templateCache = new Map();
  const loadedScripts = new Set();
  const loadingScripts = new Map();

  let currentPage = null;
  let activeController = null;
  let booted = false;
  let navSeq = 0;

  function normalizePageName(pathname) {
    const clean = String(pathname || "").split("?")[0].split("#")[0];
    const segment = clean.split("/").filter(Boolean).pop() || "";
    return segment || "index.html";
  }

  function isHttpProtocol() {
    return location.protocol === "http:" || location.protocol === "https:";
  }

  function normalizeScriptUrl(src) {
    try {
      return new URL(src, location.href).pathname;
    } catch (_) {
      return src;
    }
  }

  function indexExistingScripts() {
    if (typeof document.querySelectorAll !== "function") return;
    document.querySelectorAll("script[src]").forEach((script) => {
      const src = script.getAttribute("src");
      if (src) loadedScripts.add(normalizeScriptUrl(src));
    });
  }

  function canInterceptLink(anchor, event) {
    if (!isHttpProtocol()) return null;
    if (event && !EM_COMMON.isPlainPrimaryClick(event)) return null;
    if (!anchor || typeof anchor.getAttribute !== "function") return null;
    if (anchor.hasAttribute("download") || anchor.hasAttribute("data-no-spa")) return null;
    const target = (anchor.getAttribute("target") || "").trim();
    if (target && target.toLowerCase() !== "_self") return null;
    const rel = (anchor.getAttribute("rel") || "").toLowerCase().split(/\s+/);
    if (rel.includes("external")) return null;
    const rawHref = anchor.getAttribute("href");
    if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("javascript:") || rawHref.startsWith("mailto:")) return null;

    let url;
    try {
      url = new URL(rawHref, location.href);
    } catch (_) {
      return null;
    }
    if (url.origin !== location.origin) return null;
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return null;
    if (!SPA_PAGES.has(normalizePageName(url.pathname))) return null;
    return url;
  }

  async function fetchPageTemplate(pageName) {
    if (templateCache.has(pageName)) return templateCache.get(pageName);
    const res = await fetch(pageName, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const main = doc.querySelector("main");
    if (!main) throw new Error(`Balise <main> introuvable dans ${pageName}`);
    const modals = [...doc.querySelectorAll("[data-page-modal]")];
    const scripts = [...doc.querySelectorAll("script[src]")]
      .map((s) => s.getAttribute("src"))
      .filter(Boolean);
    const template = {
      title: doc.title || "EducMaths",
      main,
      modals,
      scripts,
    };
    templateCache.set(pageName, template);
    return template;
  }

  function loadScriptOnce(src) {
    const key = normalizeScriptUrl(src);
    if (loadedScripts.has(key)) return Promise.resolve();
    if (loadingScripts.has(key)) return loadingScripts.get(key);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = false;
      script.onload = () => {
        loadedScripts.add(key);
        loadingScripts.delete(key);
        resolve();
      };
      script.onerror = () => {
        loadingScripts.delete(key);
        reject(new Error(`Impossible de charger ${src}`));
      };
      document.body.appendChild(script);
    });
    loadingScripts.set(key, promise);
    return promise;
  }

  async function ensureScriptsLoaded(scriptSrcs) {
    indexExistingScripts();
    for (const src of scriptSrcs) {
      await loadScriptOnce(src);
    }
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  async function runWithViewTransition(updateFn) {
    if (typeof document.startViewTransition !== "function" || prefersReducedMotion()) {
      updateFn();
      return Promise.resolve();
    }
    const transition = document.startViewTransition(() => {
      updateFn();
    });
    try {
      await transition.updateCallbackDone;
    } catch (_) { /* ignore transition abort */ }
    return transition.finished.catch(() => {});
  }

  function focusMainAfterNavigation() {
    const main = document.querySelector("main");
    if (!main || typeof main.focus !== "function") return;
    if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    main.focus({ preventScroll: true });
  }

  function swapPageDom(template) {
    document.querySelectorAll("[data-page-modal]").forEach((el) => el.remove());
    const currentMain = document.querySelector("main");
    const nextMain = document.importNode(template.main, true);
    if (currentMain && currentMain.parentNode) {
      currentMain.parentNode.replaceChild(nextMain, currentMain);
    }
    const chatRoot = document.querySelector(".context-chat-root");
    for (const modal of template.modals) {
      const cloned = document.importNode(modal, true);
      if (chatRoot && chatRoot.parentNode === document.body) {
        document.body.insertBefore(cloned, chatRoot);
      } else {
        document.body.appendChild(cloned);
      }
    }
    document.title = template.title;
    EM_COMMON.resetFavicon?.();
  }

  async function navigate(targetUrl, { historyMode = "push", reloadSidebarSubjects = false } = {}) {
    let url;
    try {
      url = new URL(targetUrl, location.href);
    } catch (_) {
      location.href = targetUrl;
      return false;
    }

    const targetPage = normalizePageName(url.pathname);
    if (!isHttpProtocol() || !SPA_PAGES.has(targetPage)) {
      location.href = url.href;
      return false;
    }

    if (targetPage === currentPage) {
      if (activeController && typeof activeController.onSamePageNavigate === "function") {
        await activeController.onSamePageNavigate(url, { historyMode });
        return true;
      }
      if (url.href === location.href) return true;
      if (historyMode === "push") history.pushState({ page: targetPage, url: url.href }, "", url);
      else if (historyMode === "replace") history.replaceState({ page: targetPage, url: url.href }, "", url);
      return true;
    }

    const seq = ++navSeq;
    if (activeController && typeof activeController.beforeLeave === "function") {
      const allowed = await activeController.beforeLeave(url);
      if (allowed === false || seq !== navSeq) return false;
    }

    let template;
    try {
      template = await fetchPageTemplate(targetPage);
      if (seq !== navSeq) return false;
      await ensureScriptsLoaded(template.scripts);
      if (seq !== navSeq) return false;
    } catch (err) {
      console.error("Navigation fluide impossible, rechargement complet :", err);
      location.href = url.href;
      return false;
    }

    const nextController = pageRegistry.get(targetPage);
    if (!nextController || typeof nextController.mount !== "function") {
      location.href = url.href;
      return false;
    }

    if (historyMode === "push") {
      history.pushState({ page: targetPage, url: url.href }, "", url);
    } else if (historyMode === "replace") {
      history.replaceState({ page: targetPage, url: url.href }, "", url);
    }

    const prevController = activeController;
    const transitionDone = await runWithViewTransition(() => {
      try {
        prevController?.unmount?.();
      } catch (err) {
        console.error("Erreur lors du démontage de la page :", err);
      }
      swapPageDom(template);
    });

    if (seq !== navSeq) return false;
    currentPage = targetPage;
    activeController = nextController;

    try {
      await nextController.mount({ url, reloadSidebarSubjects });
    } catch (err) {
      console.error("Erreur lors du montage de la page :", err);
    }
    if (seq !== navSeq) return false;

    window.scrollTo?.({ top: 0 });
    document.dispatchEvent(new CustomEvent("em:pagechange", { detail: { page: targetPage, url: url.href } }));
    Promise.resolve(transitionDone).finally(focusMainAfterNavigation);
    return true;
  }

  function registerPage(pageName, controller) {
    pageRegistry.set(pageName, controller);
    if (!booted && normalizePageName(location.pathname) === pageName) {
      booted = true;
      currentPage = pageName;
      activeController = controller;
      indexExistingScripts();
      Promise.resolve(controller.mount({ url: new URL(location.href) })).catch((err) => {
        console.error(`Erreur d'initialisation sur ${pageName} :`, err);
      });
    }
  }

  function handleDocumentClick(event) {
    const anchor = event.target?.closest?.("a[href]");
    const url = canInterceptLink(anchor, event);
    if (!url) return;
    event.preventDefault();
    navigate(url.href, { historyMode: "push" });
  }

  function handlePopState() {
    const url = new URL(location.href);
    navigate(url.href, { historyMode: "none" });
  }

  if (typeof document.addEventListener === "function") {
    document.addEventListener("click", handleDocumentClick);
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("popstate", handlePopState);
  }

  window.EM_ROUTER = {
    SPA_PAGES,
    normalizePageName,
    canInterceptLink,
    registerPage,
    navigate,
    getCurrentPage: () => currentPage,
    clearCache: () => templateCache.clear(),
  };
})();
