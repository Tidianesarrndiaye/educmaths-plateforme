/* ============================================================
   EducMaths — logique de la page Nouvelle matière
   ============================================================ */
(function () {
  const SUBJECT_COLOR_PALETTE = [
    "#4f6df5", "#e11d48", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4",
    "#f97316", "#ec4899", "#84cc16", "#0ea5e9", "#dc2626", "#14b8a6",
    "#a855f7", "#eab308", "#2563eb", "#22c55e", "#d946ef", "#fb7185",
    "#0891b2", "#ca8a04", "#6366f1", "#059669", "#c026d3", "#64748b",
  ];
  let MOUNT_SEQ = 0;

  async function mount() {
    const seq = ++MOUNT_SEQ;
    EM_COMMON.ensureSidebar("matiere");
    const colorInput = document.getElementById("f-color");
    let colorManuallyEdited = false;
    colorInput.addEventListener("input", () => { colorManuallyEdited = true; });
    const colorSuggestion = EM_DB.getAllSubjects()
      .then((subjects) => EM_COMMON.firstUnusedColor(SUBJECT_COLOR_PALETTE, subjects.map((subject) => subject.color)))
      .then((color) => {
        if (seq === MOUNT_SEQ && !colorManuallyEdited && colorInput.isConnected) colorInput.value = color;
        return color;
      })
      .catch((error) => {
        console.error("Impossible de charger les matières pour proposer une couleur :", error);
        EM_COMMON.toast("Impossible de charger les matières pour proposer une couleur.");
        return null;
      });

    document.getElementById("create-btn").addEventListener("click", async () => {
      const name = document.getElementById("f-name").value.trim();
      if (!name) return;
      const shortName = document.getElementById("f-short").value.trim() || name;
      const prof = document.getElementById("f-prof").value.trim();
      const suggestedColor = await colorSuggestion;
      if (!suggestedColor) return;
      const color = colorInput.value.trim() || suggestedColor;
      const slug = EM_COMMON.slugify(name) + "-" + Date.now().toString(36).slice(-4);
      await EM_DB.saveSubject({ slug, name, shortName, prof, color, courses: [] });
      const target = `matiere.html?slug=${encodeURIComponent(slug)}`;
      if (window.EM_ROUTER) {
        await EM_ROUTER.navigate(target, { historyMode: "push", reloadSidebarSubjects: true });
      } else {
        location.href = target;
      }
    });
  }

  function unmount() {
    MOUNT_SEQ++;
  }

  if (window.EM_ROUTER) {
    EM_ROUTER.registerPage("matiere-nouvelle.html", { mount, unmount });
  } else {
    mount();
  }
})();
