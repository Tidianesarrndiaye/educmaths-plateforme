/* ============================================================
   EducMaths — Contrôleur de la page de présentation
   - Thème clair / sombre synchronisé avec em_theme
   - Onglets d'aperçu hero + zoom lightbox sur les captures
   - Connexion / inscription via EM_CLOUD (ou info mode local)
   - Coordonnées de contact centralisées ci-dessous
   ============================================================ */
(function () {
  "use strict";

  // Renseigne ici ton email public et tes liens de réseaux sociaux
  const PRESENTATION_CONTACT = {
    email: "",
    github: "https://github.com/Tidianesarrndiaye/educmaths-plateforme",
    linkedin: "",
    socialLabel: "Autres réseaux (X, Instagram, YouTube…)",
    socialUrl: "",
  };

  function applySavedTheme() {
    try {
      const saved = localStorage.getItem("em_theme");
      if (saved === "dark" || saved === "light") {
        document.documentElement.setAttribute("data-theme", saved);
      }
    } catch (_) { /* ignore */ }
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme");
    const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches;
    const isDark = cur === "dark" || (!cur && prefersDark);
    const next = isDark ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("em_theme", next);
    } catch (_) { /* ignore */ }
  }

  function initHeroTabs() {
    const tabs = [...document.querySelectorAll(".pres-tab")];
    const heroImg = document.getElementById("pres-hero-img");
    const heroCaption = document.getElementById("pres-hero-caption");
    const heroZoom = document.getElementById("pres-hero-zoom");
    if (!tabs.length || !heroImg) return;

    const selectTab = (tab) => {
      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      const src = tab.dataset.img;
      const alt = tab.dataset.alt || "Capture EducMaths";
      const caption = tab.dataset.caption || "";
      if (src) {
        heroImg.src = src;
        heroImg.alt = alt;
        if (heroZoom) {
          heroZoom.dataset.zoom = src;
          heroZoom.dataset.caption = caption;
        }
      }
      if (heroCaption) heroCaption.textContent = caption;
    };

    tabs.forEach((tab) => {
      tab.addEventListener("click", () => selectTab(tab));
    });
    selectTab(tabs[0]);
  }

  function initLightbox() {
    const box = document.getElementById("pres-lightbox");
    const img = document.getElementById("pres-lightbox-img");
    const caption = document.getElementById("pres-lightbox-caption");
    const closeBtn = document.getElementById("pres-lightbox-close");
    if (!box || !img) return;

    const close = () => {
      box.hidden = true;
      img.src = "";
    };

    const open = (src, text) => {
      if (!src) return;
      img.src = src;
      img.alt = text || "Capture EducMaths agrandie";
      if (caption) caption.textContent = text || "";
      box.hidden = false;
      closeBtn?.focus();
    };

    document.querySelectorAll("[data-zoom], #pres-hero-zoom").forEach((el) => {
      el.addEventListener("click", () => {
        const src = el.dataset.zoom || el.querySelector("img")?.getAttribute("src");
        const text = el.dataset.caption || el.querySelector("img")?.getAttribute("alt") || "";
        open(src, text);
      });
    });

    closeBtn?.addEventListener("click", close);
    box.addEventListener("click", (e) => {
      if (e.target === box) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !box.hidden) close();
    });
  }

  function initContact() {
    const noteEl = document.getElementById("pres-contact-note");
    const showNote = (message) => {
      if (!noteEl) return;
      noteEl.textContent = message;
      noteEl.hidden = false;
    };

    const emailLink = document.getElementById("pres-contact-email");
    const emailLabel = document.getElementById("pres-contact-email-label");
    if (emailLink && emailLabel) {
      if (PRESENTATION_CONTACT.email) {
        emailLink.href = `mailto:${PRESENTATION_CONTACT.email}`;
        emailLink.classList.remove("is-pending");
        emailLabel.textContent = PRESENTATION_CONTACT.email;
      } else {
        emailLink.classList.add("is-pending");
        emailLink.addEventListener("click", (e) => {
          e.preventDefault();
          showNote("L’adresse email publique n’est pas encore renseignée (modifiable dans PRESENTATION_CONTACT dans js/app-presentation.js).");
        });
      }
    }

    const githubLink = document.getElementById("pres-contact-github");
    if (githubLink && PRESENTATION_CONTACT.github) {
      githubLink.href = PRESENTATION_CONTACT.github;
    }

    const linkedinLink = document.getElementById("pres-contact-linkedin");
    if (linkedinLink) {
      if (PRESENTATION_CONTACT.linkedin) {
        linkedinLink.href = PRESENTATION_CONTACT.linkedin;
        linkedinLink.target = "_blank";
        linkedinLink.rel = "noopener noreferrer";
        linkedinLink.classList.remove("is-pending");
        const small = linkedinLink.querySelector("small");
        if (small) small.textContent = PRESENTATION_CONTACT.linkedin.replace(/^https?:\/\//, "");
      } else {
        linkedinLink.addEventListener("click", (e) => {
          e.preventDefault();
          showNote("Ajoute ton lien LinkedIn dans PRESENTATION_CONTACT (js/app-presentation.js) pour activer ce bouton.");
        });
      }
    }

    const socialLink = document.getElementById("pres-contact-social");
    if (socialLink) {
      if (PRESENTATION_CONTACT.socialUrl) {
        socialLink.href = PRESENTATION_CONTACT.socialUrl;
        socialLink.target = "_blank";
        socialLink.rel = "noopener noreferrer";
        socialLink.classList.remove("is-pending");
        const strong = socialLink.querySelector("strong");
        const small = socialLink.querySelector("small");
        if (strong) strong.textContent = PRESENTATION_CONTACT.socialLabel || "Réseaux sociaux";
        if (small) small.textContent = PRESENTATION_CONTACT.socialUrl.replace(/^https?:\/\//, "");
      } else {
        socialLink.addEventListener("click", (e) => {
          e.preventDefault();
          showNote("Ajoute tes liens de réseaux sociaux dans PRESENTATION_CONTACT (js/app-presentation.js).");
        });
      }
    }
  }

  function initAuthActions() {
    const authGroup = document.getElementById("pres-auth-group");
    const dashboardBtn = document.getElementById("pres-dashboard-btn");
    const loginBtn = document.getElementById("pres-login-btn");
    const signupBtn = document.getElementById("pres-signup-btn");
    const heroSignupBtn = document.getElementById("pres-hero-signup-btn");
    const localEntry = document.getElementById("pres-local-entry");
    const localModal = document.getElementById("pres-local-modal");
    const localClose = document.getElementById("pres-local-modal-close");
    const localOk = document.getElementById("pres-local-modal-ok");

    const closeLocalModal = () => {
      if (localModal) localModal.hidden = true;
    };
    localClose?.addEventListener("click", closeLocalModal);
    localOk?.addEventListener("click", closeLocalModal);
    localModal?.addEventListener("click", (e) => {
      if (e.target === localModal) closeLocalModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && localModal && !localModal.hidden) closeLocalModal();
    });

    const isLocalHost = ["127.0.0.1", "localhost", ""].includes(String(location.hostname || ""));
    if (localEntry) {
      localEntry.textContent = isLocalHost ? "Ouvrir l’espace local →" : "Accéder à l’application →";
    }

    const openAuth = async (mode) => {
      if (!window.EM_CLOUD?.detectConfig) {
        location.href = "index.html";
        return;
      }
      const cfg = await window.EM_CLOUD.detectConfig();
      if (!cfg?.enabled) {
        if (localModal) localModal.hidden = false;
        else location.href = "index.html";
        return;
      }
      const existing = window.EM_CLOUD.getSession?.();
      if (existing) {
        location.href = "index.html";
        return;
      }
      if (typeof window.EM_CLOUD.openAuthModal === "function") {
        const session = await window.EM_CLOUD.openAuthModal({ mode, dismissible: true });
        if (session) location.href = "index.html";
      } else {
        location.href = "index.html";
      }
    };

    let isCloudSignedIn = false;
    loginBtn?.addEventListener("click", () => openAuth("login"));
    signupBtn?.addEventListener("click", () => openAuth("signup"));
    heroSignupBtn?.addEventListener("click", () => {
      if (isCloudSignedIn) {
        location.href = "index.html";
        return;
      }
      openAuth("signup");
    });

    // Si une session cloud est déjà active, affiche directement "Ouvrir mon espace"
    window.EM_CLOUD?.detectConfig?.().then((cfg) => {
      if (cfg?.enabled && window.EM_CLOUD.getSession?.()) {
        isCloudSignedIn = true;
        if (authGroup) authGroup.hidden = true;
        if (dashboardBtn) dashboardBtn.hidden = false;
        if (heroSignupBtn) {
          heroSignupBtn.textContent = "Ouvrir mon espace →";
        }
      }
    }).catch(() => {});
  }

  applySavedTheme();
  document.getElementById("pres-theme-toggle")?.addEventListener("click", toggleTheme);
  initHeroTabs();
  initLightbox();
  initContact();
  initAuthActions();
})();
