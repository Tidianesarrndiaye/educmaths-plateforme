/* ============================================================
   EducMaths — gestion des semestres/cycles (EV-09) et
   des profils d'établissement / niveau (EV-10).
   ============================================================ */
(function (root) {
  "use strict";

  const DEFAULT_SEMESTER_ID = "s7-2026-2027";
  const DEFAULT_LIBRARY_DIR = "S7-2026-2027";
  const DEFAULT_START_DATE = "2026-09-02";
  const SETUP_SEMESTER_ID = "workspace-a-configurer";
  const SETUP_LIBRARY_DIR = "Cours";
  const PROFILE_PACK_FORMAT = "educmaths-profile-pack";
  const CACHE_STORAGE_KEY = "em_workspace_cache";

  const RESERVED_TOP_DIRS = new Set([
    "data", "js", "css", "img", "vendor", "outils", "tests",
    "docs", "local", ".git", ".venv", "__pycache__", "node_modules",
  ]);

  const BUILTIN_PROFILE_PRESETS = {
    "ecc-ingenieur": {
      id: "ecc-ingenieur",
      label: "École Centrale Casablanca (Cycle Ingénieur)",
      appName: "EducMaths",
      studentName: "",
      institution: "École Centrale Casablanca",
      institutionShort: "ECC Casablanca",
      level: "Cycle ingénieur (2A)",
      track: "Mathématiques appliquées",
      domainLabel: "Maths",
      aiPersona: "un étudiant en cycle ingénieur à l'École Centrale Casablanca",
      edtAdapter: "ecc",
      useLegacyEccSeed: true,
      highlightKeywords: ["bifurcation", "dérivées partielles", "optimisation stochastique", "edp"],
      electiveFilter: {
        enabled: true,
        prefixPattern: "^\\s*(CR|DR|DI)\\s*[-–]?\\s*(\\d+)",
        keepPrefix: "DI",
        keepNumber: "3",
        keepKeywords: ["nouvelles technologies pour la mobilite terrestre"],
      },
      groupFilters: [
        {
          id: "td",
          label: "TD/TP",
          settingKey: "mon_groupe_td",
          domId: "my-group-select",
          pattern: "^GRPTD\\s*(\\d)",
          options: ["1", "2", "3", "4", "5", "6"].map((v) => ({ value: v, label: `Groupe ${v}` })),
          defaultValue: "2",
        },
        {
          id: "langue",
          label: "Langues",
          settingKey: "mon_groupe_langue",
          domId: "my-lang-group-select",
          pattern: "^G\\s*(\\d{1,2})\\s*(?:ANG|FR)\\b",
          options: Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `Groupe ${i + 1}` })),
          defaultValue: "12",
        },
      ],
      subjectPatterns: {
        bifurcation: "bifurcation",
        edp: "(aux\\s+d[ée]riv[ée]es\\s+partielles|\\bEDP\\b)",
        "optim-stochastique": "optimisation\\s+stochastique",
        ro: "recherche\\s+op[eé]rationnelle|\\bRO\\b",
        "data-analysis": "data\\s+analysis|data\\s+driven\\s+decision\\s+making|dddm",
        "modelisation-sd": "modélisation\\s+et\\s+simulation|^\\s*modélisation\\s*$",
        "physique-statistique": "^(?!\\s*CR\\d)[\\s\\S]*physique\\s+stat",
      },
      defaultSubjects: [],
    },
    "universite-licence-master": {
      id: "universite-licence-master",
      label: "Université (Licence / Master)",
      appName: "EducMaths",
      studentName: "",
      institution: "Université",
      institutionShort: "Université",
      level: "Licence / Master",
      track: "Sciences & Mathématiques",
      domainLabel: "Cours",
      aiPersona: "un étudiant universitaire en Licence / Master scientifique",
      edtAdapter: "generic",
      useLegacyEccSeed: false,
      highlightKeywords: ["analyse", "algèbre", "probabilités", "mathématiques"],
      electiveFilter: { enabled: false },
      groupFilters: [
        {
          id: "td",
          label: "Groupe TD/TP",
          settingKey: "mon_groupe_td",
          domId: "my-group-select",
          pattern: "^(?:TD|TP|Grp|Groupe)\\s*([A-Z0-9]+)\\b",
          options: ["1", "2", "3", "4", "A", "B", "C", "D"].map((v) => ({ value: v, label: `Groupe ${v}` })),
          defaultValue: "",
        },
      ],
      subjectPatterns: {},
      defaultSubjects: [
        { slug: "analyse", name: "Analyse", shortName: "Analyse", color: "#4f6df5" },
        { slug: "algebre", name: "Algèbre linéaire et bilinéaire", shortName: "Algèbre", color: "#0ea5a3" },
        { slug: "probabilites", name: "Probabilités & Statistique", shortName: "Probabilités", color: "#8b5cf6" },
        { slug: "informatique", name: "Algorithmique & Programmation", shortName: "Informatique", color: "#e0704f" },
      ],
    },
    "cpge-prepa": {
      id: "cpge-prepa",
      label: "Classes Préparatoires (CPGE)",
      appName: "EducMaths",
      studentName: "",
      institution: "Classe Préparatoire (CPGE)",
      institutionShort: "CPGE",
      level: "MPSI / MP / PCSI / PSI",
      track: "Scientifique",
      domainLabel: "Sciences",
      aiPersona: "un élève de classe préparatoire scientifique (CPGE)",
      edtAdapter: "generic",
      useLegacyEccSeed: false,
      highlightKeywords: ["maths", "mathématiques", "physique", "khôlle", "ds"],
      electiveFilter: { enabled: false },
      groupFilters: [
        {
          id: "td",
          label: "Groupe Khôlle / TD",
          settingKey: "mon_groupe_td",
          domId: "my-group-select",
          pattern: "^(?:Grp|Groupe|Kholle|Khôlle|TD)\\s*(\\d{1,2}|[A-Z])\\b",
          options: Array.from({ length: 16 }, (_, i) => ({ value: String(i + 1), label: `Groupe ${i + 1}` })),
          defaultValue: "",
        },
      ],
      subjectPatterns: {},
      defaultSubjects: [
        { slug: "mathematiques", name: "Mathématiques", shortName: "Maths", color: "#4f6df5" },
        { slug: "physique-chimie", name: "Physique-Chimie", shortName: "Physique", color: "#0ea5a3" },
        { slug: "informatique", name: "Informatique", shortName: "Info", color: "#8b5cf6" },
        { slug: "si", name: "Sciences Industrielles", shortName: "SI", color: "#e2711d" },
        { slug: "francais-philo", name: "Français-Philosophie", shortName: "Français", color: "#10b981" },
        { slug: "anglais", name: "Anglais", shortName: "Anglais", color: "#f59e0b" },
      ],
    },
    "lycee-general": {
      id: "lycee-general",
      label: "Lycée (Général / Technologique)",
      appName: "EducMaths",
      studentName: "",
      institution: "Lycée",
      institutionShort: "Lycée",
      level: "Terminale",
      track: "Spécialité Mathématiques",
      domainLabel: "Matières",
      aiPersona: "un élève de lycée (filière générale / technologique)",
      edtAdapter: "generic",
      useLegacyEccSeed: false,
      highlightKeywords: ["maths", "mathématiques", "spécialité"],
      electiveFilter: { enabled: false },
      groupFilters: [
        {
          id: "demi-groupe",
          label: "Demi-groupe",
          settingKey: "mon_groupe_td",
          domId: "my-group-select",
          pattern: "^(?:DG|Demi[- ]?groupe|Grp)\\s*([12AB])\\b",
          options: ["1", "2", "A", "B"].map((v) => ({ value: v, label: `Groupe ${v}` })),
          defaultValue: "",
        },
      ],
      subjectPatterns: {},
      defaultSubjects: [
        { slug: "mathematiques", name: "Mathématiques", shortName: "Maths", color: "#4f6df5" },
        { slug: "physique-chimie", name: "Physique-Chimie", shortName: "Physique", color: "#0ea5a3" },
        { slug: "nsi", name: "Numérique et Sciences Informatiques", shortName: "NSI", color: "#8b5cf6" },
        { slug: "philosophie", name: "Philosophie", shortName: "Philo", color: "#10b981" },
        { slug: "anglais", name: "Anglais", shortName: "Anglais", color: "#f59e0b" },
      ],
    },
    generique: {
      id: "generique",
      label: "Établissement personnalisé (modèle vierge)",
      appName: "EducMaths",
      studentName: "",
      institution: "",
      institutionShort: "Espace personnel",
      level: "",
      track: "",
      domainLabel: "Général",
      aiPersona: "un étudiant ou apprenant",
      edtAdapter: "generic",
      useLegacyEccSeed: false,
      highlightKeywords: [],
      electiveFilter: { enabled: false },
      groupFilters: [],
      subjectPatterns: {},
      defaultSubjects: [],
    },
  };

  function deepClone(obj) {
    return obj == null ? obj : JSON.parse(JSON.stringify(obj));
  }

  function initialSetupSemester() {
    return {
      id: SETUP_SEMESTER_ID,
      code: "S1",
      label: "Période à configurer",
      cycle: "",
      academicYear: "",
      startDate: new Date().toISOString().slice(0, 10),
      endDate: "",
      libraryDir: SETUP_LIBRARY_DIR,
      archived: false,
      isLegacyDefault: false,
    };
  }

  function slugifyStr(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
  }

  function isSafeLibraryDir(name) {
    if (typeof name !== "string") return false;
    const cleaned = name.trim();
    if (!cleaned || cleaned.length > 80) return false;
    if (cleaned === "." || cleaned === ".." || cleaned.startsWith(".")) return false;
    if (/[\\/:*?"<>|\x00]/.test(cleaned)) return false;
    if (RESERVED_TOP_DIRS.has(cleaned.toLowerCase())) return false;
    return true;
  }

  function suggestLibraryDir(code, academicYear) {
    const cleanCode = String(code || "S1")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/(^-|-$)/g, "") || "Semestre";
    const cleanYear = String(academicYear || "")
      .replace(/[^0-9-]+/g, "-")
      .replace(/(^-|-$)/g, "");
    const candidate = cleanYear ? `${cleanCode}-${cleanYear}` : cleanCode;
    return isSafeLibraryDir(candidate) ? candidate : "Cours-" + Date.now().toString(36);
  }

  function extractLibraryDirFromPath(filePath) {
    if (typeof filePath !== "string") return null;
    const cleaned = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = cleaned.split("/");
    if (parts.length < 2) return null;
    return isSafeLibraryDir(parts[0]) ? parts[0] : null;
  }

  function extractSubjectFolderFromPath(filePath) {
    if (typeof filePath !== "string") return null;
    const cleaned = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = cleaned.split("/");
    if (parts.length < 3 || !isSafeLibraryDir(parts[0])) return null;
    return parts[1] || null;
  }

  function isSafeLibraryPath(url, knownDirs = null) {
    if (typeof url !== "string") return false;
    let decoded = url;
    try { decoded = decodeURI(url); } catch (_) { return false; }
    if (!decoded || decoded.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(decoded)) return false;
    if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("?") || decoded.includes("#")) {
      return false;
    }
    const parts = decoded.split("/");
    if (parts.length < 2 || parts.some((p) => !p)) return false;
    const rootDir = parts[0];
    if (!isSafeLibraryDir(rootDir)) return false;
    if (Array.isArray(knownDirs) && knownDirs.length) {
      return knownDirs.includes(rootDir);
    }
    return true;
  }

  function makeSemesterSubjectSlug(baseSlug, semesterId, existingSlugs = []) {
    const cleanBase = slugifyStr(baseSlug) || "matiere";
    const existing = existingSlugs instanceof Set ? existingSlugs : new Set(existingSlugs || []);
    const semId = String(semesterId || DEFAULT_SEMESTER_ID);
    let candidate = cleanBase;
    if (semId !== DEFAULT_SEMESTER_ID) {
      const semPrefix = slugifyStr(semId.split("-")[0] || semId) || "sem";
      candidate = cleanBase.startsWith(`${semPrefix}-`) ? cleanBase : `${semPrefix}-${cleanBase}`;
    }
    if (!existing.has(candidate)) return candidate;
    let n = 2;
    while (existing.has(`${candidate}-${n}`)) n += 1;
    return `${candidate}-${n}`;
  }

  function scheduleRecordId(semesterId) {
    const sid = String(semesterId || DEFAULT_SEMESTER_ID);
    return sid === DEFAULT_SEMESTER_ID ? "current" : `semester::${sid}`;
  }

  function deletedSlugsSettingKey(semesterId) {
    const sid = String(semesterId || DEFAULT_SEMESTER_ID);
    return sid === DEFAULT_SEMESTER_ID ? "deletedSubjectSlugs" : `deletedSubjectSlugs::${sid}`;
  }

  function weekPlanSettingKey(weekIdx, semesterId = null) {
    const sid = String(semesterId || getActiveSemesterSync()?.id || DEFAULT_SEMESTER_ID);
    return sid === DEFAULT_SEMESTER_ID ? `weekplan::${weekIdx}` : `weekplan::${sid}::${weekIdx}`;
  }

  function defaultSemester(startDate = DEFAULT_START_DATE, libraryDir = DEFAULT_LIBRARY_DIR) {
    return {
      id: DEFAULT_SEMESTER_ID,
      code: "S7",
      label: "Semestre 7",
      cycle: "2A",
      academicYear: "2026-2027",
      startDate: String(startDate || DEFAULT_START_DATE).trim() || DEFAULT_START_DATE,
      endDate: "",
      libraryDir: isSafeLibraryDir(libraryDir) ? libraryDir : DEFAULT_LIBRARY_DIR,
      archived: false,
      isLegacyDefault: true,
    };
  }

  function normalizeSemester(raw, fallbackStart = DEFAULT_START_DATE) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || "").trim();
    if (!id) return null;
    const code = String(raw.code || id).trim();
    const label = String(raw.label || code).trim();
    const libDir = isSafeLibraryDir(raw.libraryDir)
      ? raw.libraryDir.trim()
      : (id === DEFAULT_SEMESTER_ID ? DEFAULT_LIBRARY_DIR : suggestLibraryDir(code, raw.academicYear));
    return {
      id,
      code,
      label,
      cycle: String(raw.cycle || "").trim(),
      academicYear: String(raw.academicYear || "").trim(),
      startDate: String(raw.startDate || fallbackStart || DEFAULT_START_DATE).trim(),
      endDate: String(raw.endDate || "").trim(),
      libraryDir: libDir,
      archived: Boolean(raw.archived),
      isLegacyDefault: Boolean(raw.isLegacyDefault ?? (id === DEFAULT_SEMESTER_ID)),
    };
  }

  function normalizeGroupFilter(raw, index = 0) {
    if (!raw || typeof raw !== "object") return null;
    const label = String(raw.label || "").trim();
    const pattern = String(raw.pattern || "").trim();
    if (!label || !pattern) return null;
    const id = slugifyStr(raw.id || label) || `grp-${index + 1}`;
    const rawOpts = Array.isArray(raw.options) ? raw.options : [];
    const options = rawOpts
      .map((opt) => {
        if (typeof opt === "string" || typeof opt === "number") {
          const val = String(opt).trim();
          return val ? { value: val, label: `Groupe ${val}` } : null;
        }
        if (opt && typeof opt === "object" && opt.value !== undefined) {
          const val = String(opt.value).trim();
          return val ? { value: val, label: String(opt.label || `Groupe ${val}`).trim() } : null;
        }
        return null;
      })
      .filter(Boolean);
    return {
      id,
      label,
      settingKey: String(raw.settingKey || `group_filter::${id}`),
      domId: raw.domId ? String(raw.domId) : "",
      pattern,
      options,
      defaultValue: String(raw.defaultValue ?? ""),
    };
  }

  function normalizeProfile(raw, basePresetId = "ecc-ingenieur") {
    const preset = BUILTIN_PROFILE_PRESETS[raw?.id] || BUILTIN_PROFILE_PRESETS[basePresetId] || BUILTIN_PROFILE_PRESETS.generique;
    const src = raw && typeof raw === "object" ? raw : {};
    const groupFilters = Array.isArray(src.groupFilters)
      ? src.groupFilters.map((g, i) => normalizeGroupFilter(g, i)).filter(Boolean)
      : deepClone(preset.groupFilters || []);
    const highlightKeywords = Array.isArray(src.highlightKeywords)
      ? src.highlightKeywords.map((k) => String(k || "").trim()).filter(Boolean)
      : deepClone(preset.highlightKeywords || []);
    const subjectPatterns = src.subjectPatterns && typeof src.subjectPatterns === "object"
      ? { ...src.subjectPatterns }
      : deepClone(preset.subjectPatterns || {});
    const defaultSubjects = Array.isArray(src.defaultSubjects)
      ? src.defaultSubjects
          .filter((s) => s && (s.name || s.shortName))
          .map((s) => ({
            slug: slugifyStr(s.slug || s.shortName || s.name) || "matiere",
            name: String(s.name || s.shortName).trim(),
            shortName: String(s.shortName || s.name).trim(),
            prof: String(s.prof || "").trim(),
            color: String(s.color || "#4f6df5").trim(),
          }))
      : deepClone(preset.defaultSubjects || []);

    return {
      id: String(src.id || preset.id || "generique").trim(),
      label: String(src.label || preset.label || "Profil personnalisé").trim(),
      appName: String(src.appName ?? preset.appName ?? "EducMaths").trim() || "EducMaths",
      studentName: String(src.studentName ?? "").trim(),
      institution: String(src.institution ?? preset.institution ?? "").trim(),
      institutionShort: String(src.institutionShort ?? preset.institutionShort ?? "").trim(),
      level: String(src.level ?? preset.level ?? "").trim(),
      track: String(src.track ?? preset.track ?? "").trim(),
      domainLabel: String(src.domainLabel ?? preset.domainLabel ?? "Général").trim() || "Général",
      aiPersona: String(src.aiPersona ?? preset.aiPersona ?? "").trim(),
      edtAdapter: src.edtAdapter === "ecc" || src.edtAdapter === "generic" ? src.edtAdapter : (preset.edtAdapter || "generic"),
      useLegacyEccSeed: src.useLegacyEccSeed !== undefined ? Boolean(src.useLegacyEccSeed) : Boolean(preset.useLegacyEccSeed),
      highlightKeywords,
      electiveFilter: src.electiveFilter && typeof src.electiveFilter === "object"
        ? deepClone(src.electiveFilter)
        : deepClone(preset.electiveFilter || { enabled: false }),
      groupFilters,
      subjectPatterns,
      defaultSubjects,
    };
  }

  /* ---------- Cache mémoire & localStorage (évite le flash au chargement) ---------- */
  let _memState = null; // { semesters, activeSemesterId, profile }
  let _initPromise = null;

  function readLocalCache() {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(CACHE_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function writeLocalCache(state) {
    try {
      if (typeof localStorage === "undefined" || !state) return;
      localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify({
        semesters: state.semesters,
        activeSemesterId: state.activeSemesterId,
        profile: state.profile,
      }));
    } catch (_) { /* ignore */ }
  }

  function resolveInitialStateSync() {
    if (_memState) return _memState;
    const cached = readLocalCache();
    if (cached && Array.isArray(cached.semesters) && cached.semesters.length) {
      const semesters = cached.semesters.map((s) => normalizeSemester(s)).filter(Boolean);
      const activeSemesterId = cached.activeSemesterId || semesters[0]?.id || SETUP_SEMESTER_ID;
      const profile = normalizeProfile(cached.profile, "generique");
      return {
        semesters: semesters.length ? semesters : [initialSetupSemester()],
        activeSemesterId,
        profile,
        setupComplete: typeof cached.setupComplete === "boolean" ? cached.setupComplete : Boolean(cached.profile),
      };
    }
    return {
      semesters: [initialSetupSemester()],
      activeSemesterId: SETUP_SEMESTER_ID,
      profile: normalizeProfile(BUILTIN_PROFILE_PRESETS.generique, "generique"),
      setupComplete: false,
    };
  }

  function getSemestersSync() {
    return resolveInitialStateSync().semesters;
  }

  function getActiveSemesterSync(semesterId = null) {
    const st = resolveInitialStateSync();
    const targetId = semesterId || st.activeSemesterId;
    return st.semesters.find((s) => s.id === targetId)
      || st.semesters.find((s) => !s.archived)
      || st.semesters[0]
      || defaultSemester();
  }

  function getProfileSync() {
    return resolveInitialStateSync().profile;
  }

  function getAllLibraryDirsSync() {
    const dirs = getSemestersSync().map((s) => s.libraryDir).filter(isSafeLibraryDir);
    return dirs.length ? [...new Set(dirs)] : [SETUP_LIBRARY_DIR];
  }

  function emitWorkspaceChange(eventName, detail) {
    if (typeof document === "undefined" || typeof document.dispatchEvent !== "function") return;
    try {
      const EventCtor = typeof CustomEvent === "function" ? CustomEvent : null;
      if (EventCtor) document.dispatchEvent(new EventCtor(eventName, { detail }));
    } catch (_) { /* ignore */ }
  }

  async function ensureInitialized({ persist = true } = {}) {
    if (_initPromise) return _initPromise;
    _initPromise = (async () => {
      const db = root.EM_DB;
      if (!db || typeof db.getSetting !== "function") {
        _memState = resolveInitialStateSync();
        return _memState;
      }
      const legacyStart = await db.getSetting("semestre_start", null);
      const savedSemesters = await db.getSetting("semesters", null);
      const savedActiveId = await db.getSetting("activeSemesterId", null);
      const savedProfile = await db.getSetting("workspaceProfile", null);
      const savedSetupComplete = await db.getSetting("workspaceSetupComplete", null);

      let needsSave = false;
      let semesters = Array.isArray(savedSemesters)
        ? savedSemesters.map((s) => normalizeSemester(s, legacyStart)).filter(Boolean)
        : [];
      if (!semesters.length) {
        semesters = legacyStart
          ? [defaultSemester(legacyStart, DEFAULT_LIBRARY_DIR)]
          : [initialSetupSemester()];
        needsSave = true;
      }

      let activeSemesterId = savedActiveId && semesters.some((s) => s.id === savedActiveId)
        ? savedActiveId
        : (semesters.find((s) => !s.archived)?.id || semesters[0].id);
      if (activeSemesterId !== savedActiveId) needsSave = true;

      const activeSem = semesters.find((s) => s.id === activeSemesterId) || semesters[0];
      if (activeSem && activeSem.isLegacyDefault && legacyStart && activeSem.startDate !== legacyStart && !savedSemesters) {
        activeSem.startDate = legacyStart;
      }

      const profile = savedProfile && typeof savedProfile === "object"
        ? normalizeProfile(savedProfile, savedProfile.id || "generique")
        : normalizeProfile(
          BUILTIN_PROFILE_PRESETS[legacyStart ? "ecc-ingenieur" : "generique"],
          legacyStart ? "ecc-ingenieur" : "generique",
        );
      const setupComplete = typeof savedSetupComplete === "boolean"
        ? savedSetupComplete
        : Boolean(savedProfile || legacyStart);
      if (!savedProfile) needsSave = true;

      _memState = { semesters, activeSemesterId, profile, setupComplete };
      writeLocalCache(_memState);

      if (persist && needsSave && typeof db.setSettings === "function") {
        try {
          await db.setSettings({
            semesters,
            activeSemesterId,
            workspaceProfile: profile,
            workspaceSetupComplete: setupComplete,
          });
        } catch (_) { /* ignore */ }
      }
      return _memState;
    })().catch((err) => {
      _initPromise = null;
      throw err;
    });
    return _initPromise;
  }

  async function getSemesters() {
    const st = await ensureInitialized();
    return deepClone(st.semesters);
  }

  async function getActiveSemester() {
    const st = await ensureInitialized();
    const sem = st.semesters.find((s) => s.id === st.activeSemesterId)
      || st.semesters.find((s) => !s.archived)
      || st.semesters[0];
    return deepClone(sem);
  }

  async function getProfile() {
    const st = await ensureInitialized();
    return deepClone(st.profile);
  }

  async function isInitialSetupComplete() {
    const st = await ensureInitialized();
    return Boolean(st.setupComplete);
  }

  async function completeInitialSetup() {
    const st = deepClone(await ensureInitialized());
    const activeSemester = st.semesters.find((semester) => semester.id === st.activeSemesterId) || st.semesters[0];
    await initServerSemesterDir(
      activeSemester.libraryDir,
      (st.profile.defaultSubjects || []).map((subject) => subject.shortName || subject.name).filter(Boolean),
    );
    st.setupComplete = true;
    await persistState(st);
    await switchSemester(activeSemester.id, { syncLibrary: true });
    emitWorkspaceChange("em:workspacechange", { semester: getActiveSemesterSync(), profile: deepClone(st.profile) });
  }

  async function persistState(nextState) {
    _memState = nextState;
    _initPromise = Promise.resolve(_memState);
    writeLocalCache(_memState);
    const active = getActiveSemesterSync();
    const db = root.EM_DB;
    if (db && typeof db.setSettings === "function") {
      await db.setSettings({
        semesters: nextState.semesters,
        activeSemesterId: nextState.activeSemesterId,
        workspaceProfile: nextState.profile,
        semestre_start: active?.startDate || DEFAULT_START_DATE,
        workspaceSetupComplete: Boolean(nextState.setupComplete),
      });
    }
  }

  async function initServerSemesterDir(libraryDir, folders = []) {
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) return { ok: true, cloud: true };
    if (typeof fetch !== "function") return { ok: false, skipped: true };
    if (typeof location !== "undefined" && location.protocol && !/^https?:$/.test(location.protocol)) {
      return { ok: false, skipped: true };
    }
    try {
      const res = await fetch("/api/semesters/init-dir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ libraryDir, folders }),
      });
      if (!res.ok) return { ok: false };
      return await res.json().catch(() => ({ ok: true }));
    } catch (_) {
      return { ok: false };
    }
  }

  async function fetchServerLibraryForSemester(semester) {
    if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) return null;
    if (typeof fetch !== "function") return null;
    if (typeof location !== "undefined" && location.protocol && !/^https?:$/.test(location.protocol)) {
      return null;
    }
    try {
      const params = new URLSearchParams({
        semester: semester.id,
        libraryDir: semester.libraryDir,
      });
      const res = await fetch(`/api/library?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  async function createSemester({
    code,
    label,
    cycle = "",
    academicYear = "",
    startDate = "",
    endDate = "",
    libraryDir = "",
    archivePrevious = false,
    copySubjectsFromSemesterId = null,
    initialSubjects = null,
    activate = true,
  } = {}) {
    const st = deepClone(await ensureInitialized());
    const cleanCode = String(code || "").trim();
    const cleanLabel = String(label || cleanCode).trim();
    if (!cleanCode && !cleanLabel) {
      throw new Error("Indique au moins un code ou un libellé pour la période.");
    }
    const baseCode = cleanCode || cleanLabel;
    const baseId = slugifyStr(`${baseCode}-${academicYear || ""}`) || `sem-${Date.now().toString(36)}`;
    let semId = baseId;
    const existingIds = new Set(st.semesters.map((s) => s.id));
    let n = 2;
    while (existingIds.has(semId)) semId = `${baseId}-${n++}`;

    let effLibDir = String(libraryDir || "").trim() || suggestLibraryDir(baseCode, academicYear);
    if (!isSafeLibraryDir(effLibDir)) {
      throw new Error(`Nom de dossier local invalide : "${effLibDir}"`);
    }
    const existingDirs = new Set(st.semesters.map((s) => s.libraryDir.toLowerCase()));
    if (existingDirs.has(effLibDir.toLowerCase())) {
      let idx = 2;
      while (existingDirs.has(`${effLibDir}-${idx}`.toLowerCase())) idx += 1;
      effLibDir = `${effLibDir}-${idx}`;
    }

    const newSem = normalizeSemester({
      id: semId,
      code: baseCode,
      label: cleanLabel || baseCode,
      cycle: String(cycle || "").trim(),
      academicYear: String(academicYear || "").trim(),
      startDate: String(startDate || new Date().toISOString().slice(0, 10)).trim(),
      endDate: String(endDate || "").trim(),
      libraryDir: effLibDir,
      archived: false,
      isLegacyDefault: false,
    });

    if (archivePrevious) {
      for (const s of st.semesters) {
        if (s.id === st.activeSemesterId) s.archived = true;
      }
    }
    st.semesters.push(newSem);
    if (activate) {
      st.activeSemesterId = newSem.id;
    }

    await persistState(st);

    const db = root.EM_DB;
    const createdSubjects = [];
    if (db && typeof db.DB?.getAll === "function") {
      const allExisting = await db.DB.getAll("subjects");
      const usedSlugs = new Set(allExisting.map((s) => s.slug));
      let templates = [];

      if (copySubjectsFromSemesterId) {
        const srcSubjects = allExisting.filter(
          (s) => (s.semesterId || DEFAULT_SEMESTER_ID) === copySubjectsFromSemesterId
        );
        templates = srcSubjects.map((s) => ({
          slug: s.slug,
          name: s.name,
          shortName: s.shortName || s.name,
          prof: s.prof || "",
          color: s.color || "#4f6df5",
        }));
      } else if (Array.isArray(initialSubjects) && initialSubjects.length) {
        templates = initialSubjects
          .map((item) => typeof item === "string"
            ? { name: item.trim(), shortName: item.trim(), prof: "", color: "" }
            : item)
          .filter((item) => item && (item.name || item.shortName));
      }

      const palette = [
        "#4f6df5", "#e11d48", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4",
        "#f97316", "#ec4899", "#84cc16", "#0ea5e9", "#dc2626", "#14b8a6",
        "#a855f7", "#eab308", "#2563eb", "#22c55e", "#d946ef", "#fb7185",
        "#0891b2", "#ca8a04", "#6366f1", "#059669", "#c026d3", "#64748b",
      ];
      const batchChanges = [];
      templates.forEach((tpl, idx) => {
        const slug = makeSemesterSubjectSlug(tpl.slug || tpl.shortName || tpl.name, newSem.id, usedSlugs);
        usedSlugs.add(slug);
        const subj = {
          slug,
          semesterId: newSem.id,
          name: String(tpl.name || tpl.shortName).trim(),
          shortName: String(tpl.shortName || tpl.name).trim(),
          prof: String(tpl.prof || "").trim(),
          color: String(tpl.color || palette[idx % palette.length]).trim(),
          order: idx,
          exam: null,
          rattrapage: null,
          courses: [],
        };
        createdSubjects.push(subj);
        batchChanges.push({ store: "subjects", value: subj });
      });
      if (batchChanges.length) {
        await db.DB.batch(batchChanges);
      }
    }

    const folderNames = createdSubjects.map((s) => s.shortName || s.name || s.slug);
    await initServerSemesterDir(newSem.libraryDir, folderNames);

    if (activate) {
      await switchSemester(newSem.id, { syncLibrary: true });
    } else {
      emitWorkspaceChange("em:workspacechange", { semester: getActiveSemesterSync(), profile: st.profile });
    }
    return { semester: newSem, createdSubjects };
  }

  async function updateSemester(semesterId, patch = {}) {
    const st = deepClone(await ensureInitialized());
    const target = st.semesters.find((s) => s.id === semesterId);
    if (!target) throw new Error("Semestre introuvable.");
    if (patch.libraryDir !== undefined) {
      const nextDir = String(patch.libraryDir || "").trim();
      if (!isSafeLibraryDir(nextDir)) throw new Error(`Dossier local invalide : "${nextDir}"`);
      const clash = st.semesters.find((s) => s.id !== semesterId && s.libraryDir.toLowerCase() === nextDir.toLowerCase());
      if (clash) throw new Error(`Le dossier "${nextDir}" est déjà utilisé par ${clash.label}.`);
      target.libraryDir = nextDir;
    }
    if (patch.code !== undefined && String(patch.code).trim()) target.code = String(patch.code).trim();
    if (patch.label !== undefined && String(patch.label).trim()) target.label = String(patch.label).trim();
    if (patch.cycle !== undefined) target.cycle = String(patch.cycle || "").trim();
    if (patch.academicYear !== undefined) target.academicYear = String(patch.academicYear || "").trim();
    if (patch.startDate !== undefined && String(patch.startDate).trim()) target.startDate = String(patch.startDate).trim();
    if (patch.endDate !== undefined) target.endDate = String(patch.endDate || "").trim();
    if (patch.archived !== undefined) target.archived = Boolean(patch.archived);

    await persistState(st);
    emitWorkspaceChange("em:workspacechange", { semester: getActiveSemesterSync(), profile: st.profile });
    return deepClone(target);
  }

  async function setSemesterArchived(semesterId, archived) {
    return updateSemester(semesterId, { archived: Boolean(archived) });
  }

  async function deleteSemester(semesterId) {
    const st = deepClone(await ensureInitialized());
    if (st.semesters.length <= 1) {
      throw new Error("Impossible de supprimer le dernier semestre restant.");
    }
    const idx = st.semesters.findIndex((s) => s.id === semesterId);
    if (idx === -1) throw new Error("Semestre introuvable.");
    const removed = st.semesters[idx];
    st.semesters.splice(idx, 1);

    const db = root.EM_DB;
    if (db && typeof db.DB?.getAll === "function") {
      const subjects = await db.DB.getAll("subjects");
      const semSubjects = subjects.filter((s) => (s.semesterId || DEFAULT_SEMESTER_ID) === semesterId);
      const semSlugs = new Set(semSubjects.map((s) => s.slug));
      const changes = semSubjects.map((s) => ({ store: "subjects", key: s.slug, delete: true }));
      for (const store of ["progress", "tds", "tests", "attempts", "chat"]) {
        const rows = await db.DB.getAll(store);
        const keyField = store === "progress" ? "key" : "id";
        for (const r of rows) {
          if (semSlugs.has(r.slug) || semSlugs.has(r.subjectSlug)) {
            changes.push({ store, key: r[keyField], delete: true });
          }
        }
      }
      changes.push({ store: "schedule", key: scheduleRecordId(semesterId), delete: true });
      changes.push({ store: "settings", key: deletedSlugsSettingKey(semesterId), delete: true });
      if (changes.length) await db.DB.batch(changes);
    }

    const activeChanged = st.activeSemesterId === semesterId;
    if (activeChanged) {
      st.activeSemesterId = (st.semesters.find((s) => !s.archived) || st.semesters[0]).id;
    }
    await persistState(st);
    if (activeChanged) {
      await switchSemester(st.activeSemesterId, { syncLibrary: true });
    } else {
      emitWorkspaceChange("em:workspacechange", { semester: getActiveSemesterSync(), profile: st.profile });
    }
    return deepClone(removed);
  }

  async function switchSemester(semesterId, { syncLibrary = true } = {}) {
    const st = deepClone(await ensureInitialized());
    const target = st.semesters.find((s) => s.id === semesterId);
    if (!target) throw new Error(`Semestre introuvable : ${semesterId}`);
    st.activeSemesterId = target.id;
    await persistState(st);

    const db = root.EM_DB;
    if (db && typeof db.resetSemesterCaches === "function") {
      db.resetSemesterCaches(target.id, target.libraryDir);
    }
    if (syncLibrary) {
      const payload = await fetchServerLibraryForSemester(target);
      if (payload && payload.ok) {
        root.COURSE_LIBRARY_DIR = payload.libraryDir || target.libraryDir;
        if (db && typeof db.syncLibrary === "function") {
          await db.syncLibrary(payload.library || {});
        } else {
          root.COURSE_LIBRARY = payload.library || {};
        }
      } else if (db && typeof db.syncLibrary === "function" && root.COURSE_LIBRARY_DIR && root.COURSE_LIBRARY_DIR !== target.libraryDir) {
        root.COURSE_LIBRARY_DIR = target.libraryDir;
        await db.syncLibrary({});
      }
    }

    emitWorkspaceChange("em:semesterchange", { semester: deepClone(target), profile: st.profile });
    emitWorkspaceChange("em:workspacechange", { semester: deepClone(target), profile: st.profile });
    return deepClone(target);
  }

  async function saveProfile(patch = {}) {
    const st = deepClone(await ensureInitialized());
    const nextProfile = normalizeProfile({ ...st.profile, ...patch }, patch.id || st.profile.id);
    st.profile = nextProfile;
    await persistState(st);
    emitWorkspaceChange("em:workspacechange", { semester: getActiveSemesterSync(), profile: deepClone(nextProfile) });
    return deepClone(nextProfile);
  }

  async function applyPreset(presetId, { keepStudentName = true, createSubjectsIfEmpty = false } = {}) {
    const preset = BUILTIN_PROFILE_PRESETS[presetId];
    if (!preset) throw new Error(`Modèle de profil inconnu : ${presetId}`);
    const st = deepClone(await ensureInitialized());
    const nextProfile = normalizeProfile({
      ...deepClone(preset),
      studentName: keepStudentName ? (st.profile?.studentName || "") : "",
    }, presetId);
    st.profile = nextProfile;
    await persistState(st);

    if (createSubjectsIfEmpty && Array.isArray(nextProfile.defaultSubjects) && nextProfile.defaultSubjects.length) {
      const db = root.EM_DB;
      if (db && typeof db.getAllSubjects === "function") {
        const existing = await db.getAllSubjects();
        if (!existing.length) {
          const activeSem = getActiveSemesterSync();
          const allExisting = await db.DB.getAll("subjects");
          const used = new Set(allExisting.map((s) => s.slug));
          const palette = [
            "#4f6df5", "#e11d48", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4",
            "#f97316", "#ec4899", "#84cc16", "#0ea5e9", "#dc2626", "#14b8a6",
            "#a855f7", "#eab308", "#2563eb", "#22c55e", "#d946ef", "#fb7185",
            "#0891b2", "#ca8a04", "#6366f1", "#059669", "#c026d3", "#64748b",
          ];
          const changes = nextProfile.defaultSubjects.map((tpl, idx) => {
            const slug = makeSemesterSubjectSlug(tpl.slug || tpl.shortName || tpl.name, activeSem.id, used);
            used.add(slug);
            return {
              store: "subjects",
              value: {
                slug,
                semesterId: activeSem.id,
                name: tpl.name,
                shortName: tpl.shortName || tpl.name,
                prof: tpl.prof || "",
                color: String(tpl.color || "").trim() || palette[idx % palette.length],
                order: idx,
                exam: null,
                rattrapage: null,
                courses: [],
              },
            };
          });
          if (changes.length) await db.DB.batch(changes);
          await initServerSemesterDir(activeSem.libraryDir, changes.map((c) => c.value.shortName || c.value.name));
        }
      }
    }

    emitWorkspaceChange("em:workspacechange", { semester: getActiveSemesterSync(), profile: deepClone(nextProfile) });
    return deepClone(nextProfile);
  }

  async function exportProfilePack({ includeActiveSemesterTemplate = true } = {}) {
    const st = await ensureInitialized();
    const profile = deepClone(st.profile);
    // Sécurité : jamais de données personnelles ni de clés API dans un pack partageable.
    delete profile.studentName;
    const cleanProfile = {
      id: profile.id,
      label: profile.label,
      appName: profile.appName,
      institution: profile.institution,
      institutionShort: profile.institutionShort,
      level: profile.level,
      track: profile.track,
      domainLabel: profile.domainLabel,
      aiPersona: profile.aiPersona,
      edtAdapter: profile.edtAdapter,
      useLegacyEccSeed: false,
      highlightKeywords: deepClone(profile.highlightKeywords || []),
      electiveFilter: deepClone(profile.electiveFilter || { enabled: false }),
      groupFilters: (profile.groupFilters || []).map((g) => ({
        id: g.id,
        label: g.label,
        settingKey: g.settingKey,
        pattern: g.pattern,
        options: deepClone(g.options || []),
        defaultValue: "",
      })),
      subjectPatterns: deepClone(profile.subjectPatterns || {}),
    };

    let semesterTemplate = null;
    if (includeActiveSemesterTemplate) {
      const sem = getActiveSemesterSync();
      const db = root.EM_DB;
      const subjects = db && typeof db.getAllSubjects === "function" ? await db.getAllSubjects() : [];
      semesterTemplate = {
        code: sem.code,
        label: sem.label,
        cycle: sem.cycle,
        academicYear: sem.academicYear,
        libraryDir: sem.libraryDir,
        subjects: subjects.map((s) => ({
          slug: s.slug,
          name: s.name,
          shortName: s.shortName || s.name,
          prof: s.prof || "",
          color: s.color || "#4f6df5",
        })),
      };
    }

    return {
      _format: PROFILE_PACK_FORMAT,
      _version: 1,
      exportedAt: new Date().toISOString(),
      profile: cleanProfile,
      semesterTemplate,
    };
  }

  async function importProfilePack(rawPack, { createSemester: shouldCreateSem = false, semesterOverrides = {} } = {}) {
    if (!rawPack || typeof rawPack !== "object") {
      throw new Error("Pack de profil invalide.");
    }
    const packProfile = rawPack._format === PROFILE_PACK_FORMAT ? rawPack.profile : (rawPack.profile || rawPack);
    if (!packProfile || typeof packProfile !== "object" || (!packProfile.institution && !packProfile.label && !packProfile.appName)) {
      throw new Error("Format de pack de profil non reconnu.");
    }
    const st = deepClone(await ensureInitialized());
    const sanitized = { ...packProfile };
    delete sanitized.studentName;
    for (const secretKey of ["apiKey", "claude_api_key", "gemini_api_key", "mistral_api_key", "nvidia_api_key", "groq_api_key"]) {
      delete sanitized[secretKey];
    }

    const templateSubjects = Array.isArray(rawPack.semesterTemplate?.subjects)
      ? rawPack.semesterTemplate.subjects
      : (Array.isArray(sanitized.defaultSubjects) ? sanitized.defaultSubjects : []);

    const nextProfile = normalizeProfile({
      ...sanitized,
      studentName: st.profile?.studentName || "",
      defaultSubjects: templateSubjects,
    }, sanitized.id || "generique");

    st.profile = nextProfile;
    await persistState(st);

    let createdSemester = null;
    if (shouldCreateSem && rawPack.semesterTemplate) {
      const tpl = rawPack.semesterTemplate;
      const res = await createSemester({
        code: semesterOverrides.code || tpl.code || "S1",
        label: semesterOverrides.label || tpl.label || "Nouveau semestre",
        cycle: semesterOverrides.cycle ?? tpl.cycle ?? nextProfile.level,
        academicYear: semesterOverrides.academicYear ?? tpl.academicYear ?? "",
        startDate: semesterOverrides.startDate || new Date().toISOString().slice(0, 10),
        libraryDir: semesterOverrides.libraryDir || "",
        initialSubjects: templateSubjects,
        activate: semesterOverrides.activate !== false,
      });
      createdSemester = res.semester;
    }

    emitWorkspaceChange("em:workspacechange", { semester: getActiveSemesterSync(), profile: deepClone(nextProfile) });
    return { profile: deepClone(nextProfile), createdSemester };
  }

  /* ---------- Filtrage dynamique EDT & contexte IA ---------- */

  async function getGroupFilterValues(profile = null) {
    const prof = profile || getProfileSync();
    const values = {};
    const db = root.EM_DB;
    for (const f of prof.groupFilters || []) {
      const key = f.settingKey || `group_filter::${f.id}`;
      values[f.id] = db && typeof db.getSetting === "function"
        ? String((await db.getSetting(key, f.defaultValue ?? "")) ?? "")
        : String(f.defaultValue ?? "");
    }
    return values;
  }

  function filterScheduleEntries(entries, activeValues = {}, profile = null) {
    const list = Array.isArray(entries) ? entries : [];
    const prof = profile || getProfileSync();
    const filters = Array.isArray(prof?.groupFilters) ? prof.groupFilters : [];
    if (!filters.length) return list;

    const compiled = [];
    for (const f of filters) {
      if (!f || !f.pattern) continue;
      try {
        compiled.push({
          id: f.id,
          rx: new RegExp(f.pattern, "i"),
          selected: activeValues && activeValues[f.id] !== undefined ? String(activeValues[f.id]).trim() : "",
        });
      } catch (_) { /* regex invalide ignorée */ }
    }

    return list.filter((raw) => {
      const trimmed = String(raw || "").trim();
      for (const item of compiled) {
        const m = item.rx.exec(trimmed);
        if (m) {
          if (!item.selected) return true;
          const captured = (m[1] !== undefined ? m[1] : m[0]).trim();
          return captured.toLowerCase() === item.selected.toLowerCase();
        }
      }
      return true;
    });
  }

  function isHighlightedScheduleEntry(text, profile = null) {
    const prof = profile || getProfileSync();
    const keywords = Array.isArray(prof?.highlightKeywords) ? prof.highlightKeywords : [];
    if (!keywords.length) return false;
    const low = String(text || "").toLowerCase();
    return keywords.some((kw) => kw && low.includes(String(kw).toLowerCase()));
  }

  function buildAiSystemIntro(role, { profile = null, semester = null, subjects = null } = {}) {
    const prof = profile || getProfileSync();
    const sem = semester || getActiveSemesterSync();
    const periodParts = [sem.label || sem.code, sem.cycle, sem.academicYear].filter(Boolean);
    const contextParts = [
      prof.level,
      prof.track,
      prof.institution,
      periodParts.join(" · "),
    ].filter(Boolean);
    const learnerDesc = prof.aiPersona || "un apprenant";
    const contextSuffix = contextParts.length ? ` (${contextParts.join(", ")})` : "";
    const subjectNames = Array.isArray(subjects) && subjects.length
      ? subjects.map((s) => s.name || s.shortName).filter(Boolean).join(", ")
      : "";

    switch (role) {
      case "assistant":
        return `Tu es un tuteur pédagogique pour ${learnerDesc}${contextSuffix}` +
          (subjectNames ? `, spécialisé dans les matières suivantes : ${subjectNames}. ` : ". ");
      case "planning":
        return `Tu es un assistant pédagogique pour ${learnerDesc}${contextSuffix}` +
          (prof.track ? ` (spécialité : ${prof.track}). ` : ". ");
      case "note-format":
        return `Tu aides ${learnerDesc}${contextSuffix} à restructurer et mettre en forme une note de cours existante (pouvant mêler passages issus de plusieurs dictées audio brutes, prises de notes rapides et Markdown/LaTeX partiel). `;
      case "note-dictation":
        return `Tu aides ${learnerDesc}${contextSuffix} à transformer une transcription orale brute d'une dictée en note de cours propre. `;
      case "resume":
        return `Tu es un enseignant qui aide ${learnerDesc}${contextSuffix} à réviser. `;
      case "td-correction":
        return `Tu es un enseignant qui corrige un travail dirigé ou exercice pour ${learnerDesc}${contextSuffix}. `;
      case "quiz":
        return `niveau ${prof.level || "supérieur"}${prof.institution ? ` (${prof.institution})` : ""}${sem.code ? `, ${sem.code}` : ""}`;
      case "context-chat":
      default:
        return `Tu es un assistant pédagogique pour ${learnerDesc}${contextSuffix}. `;
    }
  }

  const api = {
    DEFAULT_SEMESTER_ID,
    DEFAULT_LIBRARY_DIR,
    DEFAULT_START_DATE,
    PROFILE_PACK_FORMAT,
    BUILTIN_PROFILE_PRESETS,
    isSafeLibraryDir,
    suggestLibraryDir,
    extractLibraryDirFromPath,
    extractSubjectFolderFromPath,
    isSafeLibraryPath,
    makeSemesterSubjectSlug,
    scheduleRecordId,
    deletedSlugsSettingKey,
    weekPlanSettingKey,
    normalizeSemester,
    normalizeProfile,
    ensureInitialized,
    getSemesters,
    getSemestersSync,
    getActiveSemester,
    getActiveSemesterSync,
    getProfile,
    getProfileSync,
    isInitialSetupComplete,
    completeInitialSetup,
    getAllLibraryDirsSync,
    createSemester,
    updateSemester,
    setSemesterArchived,
    deleteSemester,
    switchSemester,
    saveProfile,
    applyPreset,
    exportProfilePack,
    importProfilePack,
    getGroupFilterValues,
    filterScheduleEntries,
    isHighlightedScheduleEntry,
    buildAiSystemIntro,
    _resetForTests() {
      _memState = null;
      _initPromise = null;
      try { if (typeof localStorage !== "undefined") localStorage.removeItem(CACHE_STORAGE_KEY); } catch (_) {}
    },
  };

  root.EM_WORKSPACE = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
