/* ============================================================
   EducMaths — couche de stockage local (IndexedDB + localStorage)
   Tout reste sur ta machine, rien n'est envoyé nulle part
   (sauf les appels que TU déclenches explicitement vers les API ).
   ============================================================ */

const DB_NAME = "educmaths";
const DB_VERSION = 4;

const STORES = {
  subjects: "slug",          // matières + cours (bootstrap depuis SUBJECTS_SEED puis modifiable)
  progress: "key",           // avancement par cours: `${slug}::${courseId}`
  tds: "id",                 // TD uploadés + corrections (autoIncrement)
  tests: "id",               // tests de maîtrise générés (autoIncrement, un par cours en général)
  attempts: "id",            // tentatives de test (autoIncrement)
  chat: "id",                // historique de chat avec l'assistant (autoIncrement)
  settings: "key",           // clé API, modèle, thème, préférences
  schedule: "id",            // emploi du temps courant (1 seul enregistrement, id='current')
  viewer_transfer: "id",     // transfert éphémère d'une pièce jointe vers l'onglet lecteur.html
  flashcards: "id",          // cartes mémoire (SM-2)
};

let _dbPromise = null;

/* ---------- Synchro avec le serveur local (outils/serveur.py) ----------
   IndexedDB reste un cache local rapide, mais data/state.json (dans le dossier du
   projet, servi via /api/state) est la source de vérité : elle ne dépend d'aucun
   navigateur/profil précis et survit à un "Effacer les données de navigation".
   Au chargement, on importe l'état serveur AVANT tout bootstrap/lecture ; après
   chaque écriture, on repousse l'état complet vers le serveur — et DB.put/add/delete
   attendent que ce push soit bien parti avant de rendre la main à l'appelant (ex:
   deleteCourseData, removeLibraryCourse), pour qu'une suppression ne soit JAMAIS
   perdue si l'utilisateur navigue vers une autre page juste après (ce site est
   multi-pages, pas une SPA : chaque navigation recharge db.js et re-tire l'état
   depuis le serveur — un push resté en attente au moment de la navigation serait
   sinon écrasé par l'ancien état, et la suppression semblerait "revenir"). Les push
   successifs sont chaînés (jamais deux requêtes concurrentes) plutôt que debounced,
   pour rester corrects même en rafale ; sur un serveur local, le coût est négligeable.
   Si le serveur n'est pas lancé (ex: site ouvert en double-clic sur index.html), tout
   continue de fonctionner avec IndexedDB seul — c'est juste alors de nouveau propre
   au navigateur, comme avant. */
const SYNC_ENDPOINT = "/api/state";
let _isApplyingServerState = false;
let _pushChain = Promise.resolve();

/* ---------- État de connexion au serveur local (EV-05) ---------- */
const _serverStatus = {
  state: "checking", // "checking" | "online" | "offline"
  lastOkAt: null,
  lastError: null,
  pendingSync: false,
};

function getServerStatus() {
  return { ..._serverStatus };
}

function emitServerStatus() {
  if (typeof document === "undefined" || typeof document.dispatchEvent !== "function") return;
  try {
    const EventCtor = typeof CustomEvent === "function" ? CustomEvent : null;
    if (EventCtor) {
      document.dispatchEvent(new EventCtor("em:serverstatus", { detail: getServerStatus() }));
    }
  } catch (_) { /* environnement de test minimal sans CustomEvent */ }
}

function reportServerStatus(nextState, { error = null, pendingSync = null } = {}) {
  const normalized = nextState === "online" || nextState === "offline" ? nextState : "checking";
  const prevSnapshot = `${_serverStatus.state}|${_serverStatus.pendingSync}|${_serverStatus.lastError || ""}`;
  _serverStatus.state = normalized;
  if (normalized === "online") {
    _serverStatus.lastOkAt = new Date().toISOString();
    _serverStatus.lastError = null;
    if (pendingSync === false) _serverStatus.pendingSync = false;
  } else if (normalized === "offline") {
    _serverStatus.lastError = error ? String(error) : (_serverStatus.lastError || "Serveur local injoignable");
    if (pendingSync === true) _serverStatus.pendingSync = true;
  }
  const nextSnapshot = `${_serverStatus.state}|${_serverStatus.pendingSync}|${_serverStatus.lastError || ""}`;
  if (nextSnapshot !== prevSnapshot || normalized === "online") {
    emitServerStatus();
  }
  return getServerStatus();
}

async function fetchLocalServer(url, options) {
  if (typeof fetch !== "function") {
    reportServerStatus("offline", { error: "fetch indisponible" });
    throw new Error("Serveur local indisponible");
  }
  try {
    const res = await fetch(url, options);
    if (res && res.status >= 500) {
      reportServerStatus("offline", { error: `HTTP ${res.status}` });
    } else if (res) {
      reportServerStatus("online");
    }
    return res;
  } catch (err) {
    reportServerStatus("offline", { error: err?.message || "Serveur local injoignable" });
    throw err;
  }
}

async function checkServerConnection({ syncIfPending = true } = {}) {
  if (typeof window !== "undefined" && window.EM_CLOUD?.detectConfig) {
    try {
      const cloudCfg = await window.EM_CLOUD.detectConfig();
      if (cloudCfg?.enabled) {
        const session = window.EM_CLOUD.getSession?.();
        if (!session?.access_token) {
          reportServerStatus("offline", { error: "Session cloud requise" });
          return false;
        }
        const hadPending = _serverStatus.pendingSync;
        const dump = await window.EM_CLOUD.pullState();
        if (dump && dump.stores && Object.keys(dump.stores).length) {
          _isApplyingServerState = true;
          await importAllData(dump);
          _isApplyingServerState = false;
        }
        reportServerStatus("online", { pendingSync: false });
        if (hadPending && syncIfPending) {
          await scheduleServerPush();
        }
        return true;
      }
    } catch (err) {
      reportServerStatus("offline", { error: err?.message || "Cloud inaccessible" });
      return false;
    }
  }
  if (typeof fetch !== "function") {
    reportServerStatus("offline", { error: "fetch indisponible" });
    return false;
  }
  try {
    const res = await fetch(SYNC_ENDPOINT, { cache: "no-store" });
    if (!res || !res.ok) {
      reportServerStatus("offline", { error: res ? `HTTP ${res.status}` : "Réponse vide" });
      return false;
    }
    const hadPending = _serverStatus.pendingSync;
    reportServerStatus("online");
    if (hadPending && syncIfPending) {
      await scheduleServerPush();
    }
    return true;
  } catch (err) {
    reportServerStatus("offline", { error: err?.message || "Serveur local injoignable" });
    return false;
  }
}

async function _postFullStateDump() {
  if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
    const dump = await exportAllData();
    await window.EM_CLOUD.pushStateBatch(dump);
    reportServerStatus("online", { pendingSync: false });
    return;
  }
  if (typeof fetch !== "function") return;
  const dump = await exportAllData();
  const body = JSON.stringify(dump);
  let res = await fetch(SYNC_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (res && !res.ok && res.status >= 500) {
    await new Promise((r) => setTimeout(r, 300));
    res = await fetch(SYNC_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }
  if (res && !res.ok) {
    console.warn(`EducMaths : le serveur local a refusé la sauvegarde (HTTP ${res.status}).`);
    reportServerStatus("offline", { error: `HTTP ${res.status}`, pendingSync: true });
  } else if (res && res.ok) {
    reportServerStatus("online", { pendingSync: false });
  }
}

function scheduleServerPush() {
  if (_isApplyingServerState) return _pushChain;
  _pushChain = _pushChain.then(async () => {
    try {
      await _postFullStateDump();
    } catch (e) {
      console.warn("EducMaths : échec de la sauvegarde vers le serveur local (educmaths.sqlite).", e);
      reportServerStatus("offline", { error: e?.message || "Serveur local injoignable", pendingSync: true });
    }
  });
  return _pushChain;
}

function scheduleServerMutation(endpoint, payload) {
  if (_isApplyingServerState) return _pushChain;
  _pushChain = _pushChain.then(async () => {
    try {
      if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.()) {
        if (endpoint === "/api/state/item" && payload?.store && payload?.value) {
          await window.EM_CLOUD.pushRecord(payload.store, payload.value);
        } else if (endpoint === "/api/state/delete" && payload?.store) {
          await window.EM_CLOUD.deleteRecord(payload.store, payload.key);
        } else if (endpoint === "/api/state/batch" && Array.isArray(payload?.changes)) {
          for (const change of payload.changes) {
            if (!change?.store) continue;
            if (change.delete) {
              await window.EM_CLOUD.deleteRecord(change.store, change.key);
            } else if (change.value) {
              await window.EM_CLOUD.pushRecord(change.store, change.value);
            }
          }
        } else {
          await _postFullStateDump();
        }
        reportServerStatus("online", { pendingSync: false });
        return;
      }
      if (typeof fetch !== "function") return;
      const body = JSON.stringify(payload);
      let res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (res && res.status === 404) {
        // Rétrocompatibilité avec un ancien serveur sans endpoints granulaires
        await _postFullStateDump();
        return;
      }
      if (res && !res.ok && res.status >= 500) {
        await new Promise((r) => setTimeout(r, 250));
        res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
      }
      if (res && !res.ok) {
        console.warn(`EducMaths : le serveur local a refusé la mise à jour (HTTP ${res.status}).`);
        reportServerStatus("offline", { error: `HTTP ${res.status}`, pendingSync: true });
      } else if (res && res.ok) {
        reportServerStatus("online");
      }
    } catch (e) {
      console.warn("EducMaths : échec de la mise à jour vers le serveur local.", e);
      reportServerStatus("offline", { error: e?.message || "Serveur local injoignable", pendingSync: true });
    }
  });
  return _pushChain;
}

async function pullFromServer() {
  try {
    if (typeof window !== "undefined" && window.EM_CLOUD?.detectConfig) {
      const cloudCfg = await window.EM_CLOUD.detectConfig();
      if (cloudCfg?.enabled) {
        const session = await window.EM_CLOUD.ensureAuthenticated();
        if (!session) {
          reportServerStatus("offline", { error: "Connexion requise" });
          return false;
        }
        const dump = await window.EM_CLOUD.pullState();
        if (dump && dump.stores && Object.keys(dump.stores).length) {
          _isApplyingServerState = true;
          await importAllData(dump);
          _isApplyingServerState = false;
        }
        if (typeof window.COURSE_LIBRARY === "object" && window.COURSE_LIBRARY) {
          const libDir = window.COURSE_LIBRARY_DIR || DEFAULT_LIBRARY_DIR;
          for (const [slug, lib] of Object.entries(window.COURSE_LIBRARY)) {
            _subjectLibraries.set(slug, lib);
          }
          _activeLibraryDirCache = libDir;
        }
        reportServerStatus("online", { pendingSync: false });
        return true;
      }
    }
    if (typeof fetch !== "function") {
      reportServerStatus("offline", { error: "fetch indisponible" });
      return false;
    }
    const res = await fetch(SYNC_ENDPOINT, { cache: "no-store" });
    if (!res.ok) {
      reportServerStatus("offline", { error: `HTTP ${res.status}` });
      return false;
    }
    const dump = await res.json();
    if (dump && dump.stores && Object.keys(dump.stores).length) {
      _isApplyingServerState = true;
      await importAllData(dump);
      _isApplyingServerState = false;
    }
    reportServerStatus("online", { pendingSync: false });
    return true;
  } catch (e) {
    console.warn("EducMaths : serveur local (outils/serveur.py) injoignable au démarrage — utilisation d'IndexedDB seul pour cette session.", e);
    reportServerStatus("offline", { error: e?.message || "Serveur local injoignable" });
    return false;
  }
}

// Démarré immédiatement au chargement du script, avant tout bootstrap : les fonctions
// qui lisent les données (ensureSubjectsBootstrapped, ensureScheduleBootstrapped,
// getSetting...) l'attendent en premier pour ne jamais lire un IndexedDB pas encore
// à jour avec l'état serveur. Ne JAMAIS attendre cette promesse depuis l'intérieur de
// pullFromServer/importAllData/DB.put (elle ne serait alors jamais résolue).
const _initialSyncPromise = pullFromServer();

// Si le site est ouvert dans plusieurs onglets à la fois, une mise à jour de version
// (ex: ajout d'un nouveau store) ne peut aboutir tant qu'un autre onglet garde une
// connexion à l'ancienne version ouverte — sans ça, la requête reste bloquée
// indéfiniment et TOUTES les opérations (y compris enregistrer un réglage) semblent
// ne jamais rien sauvegarder. onversionchange fait qu'un onglet libère sa connexion
// dès qu'une mise à jour est en attente ailleurs, pour ne jamais bloquer les autres ;
// onblocked prévient si ça arrive quand même (ex: onglet avec un très vieux script en cache).
function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const autoIncrement = ["tds", "tests", "attempts", "chat"].includes(name);
          db.createObjectStore(name, autoIncrement ? { keyPath, autoIncrement: true } : { keyPath });
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        _dbPromise = null; // permet une reconnexion propre (avec la nouvelle version) au prochain appel
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      console.warn(
        "EducMaths : mise à jour de la base de données bloquée par un autre onglet du site. " +
        "Ferme les autres onglets EducMaths puis recharge cette page."
      );
    };
  });
  return _dbPromise;
}

function tx(storeName, mode = "readonly") {
  return openDB().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

const DB = {
  async get(store, key) {
    const os = await tx(store);
    return new Promise((resolve, reject) => {
      const r = os.get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  },
  async getAll(store) {
    const os = await tx(store);
    return new Promise((resolve, reject) => {
      const r = os.getAll();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => reject(r.error);
    });
  },
  async put(store, value) {
    if (!_isApplyingServerState) await _initialSyncPromise;
    const os = await tx(store, "readwrite");
    const result = await new Promise((resolve, reject) => {
      const r = os.put(value);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const keyPath = STORES[store];
    const key = keyPath && value && value[keyPath] !== undefined ? value[keyPath] : result;
    await scheduleServerMutation("/api/state/item", { store, key, value });
    return result;
  },
  async add(store, value, { awaitServerSync = true } = {}) {
    if (!_isApplyingServerState) await _initialSyncPromise;
    const os = await tx(store, "readwrite");
    const result = await new Promise((resolve, reject) => {
      const r = os.add(value);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const keyPath = STORES[store];
    const savedValue = keyPath && value && value[keyPath] === undefined ? { ...value, [keyPath]: result } : value;
    const sync = scheduleServerMutation("/api/state/item", { store, key: result, value: savedValue });
    if (awaitServerSync) await sync;
    return result;
  },
  async delete(store, key) {
    if (!_isApplyingServerState) await _initialSyncPromise;
    const os = await tx(store, "readwrite");
    await new Promise((resolve, reject) => {
      const r = os.delete(key);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
    await scheduleServerMutation("/api/state/delete", { store, key });
  },
  async getByIndexAll(store, predicate) {
    const all = await this.getAll(store);
    return all.filter(predicate);
  },
  async batch(changes) {
    if (!changes.length) return;
    if (!_isApplyingServerState) await _initialSyncPromise;
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction([...new Set(changes.map((change) => change.store))], "readwrite");
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || new Error("La synchronisation n'a pas pu être enregistrée."));
      transaction.onerror = () => reject(transaction.error);
      for (const change of changes) {
        const store = transaction.objectStore(change.store);
        if (change.delete) store.delete(change.key);
        else store.put(change.value);
      }
    });
    await scheduleServerMutation("/api/state/batch", { changes });
  },
};

/* ---------- Contexte multi-semestres & profils (EV-09 / EV-10) ---------- */
const DEFAULT_SEMESTER_ID = "s7-2026-2027";
const DEFAULT_LIBRARY_DIR = "S7-2026-2027";
let _activeSemesterIdCache = null;
let _activeLibraryDirCache = null;

function _resolveActiveContextSync() {
  if (typeof window !== "undefined" && window.EM_WORKSPACE && typeof window.EM_WORKSPACE.getActiveSemesterSync === "function") {
    const sem = window.EM_WORKSPACE.getActiveSemesterSync();
    if (sem && sem.id) {
      return {
        semesterId: sem.id,
        libraryDir: sem.libraryDir || DEFAULT_LIBRARY_DIR,
      };
    }
  }
  return {
    semesterId: _activeSemesterIdCache || DEFAULT_SEMESTER_ID,
    libraryDir: _activeLibraryDirCache || (typeof window !== "undefined" && window.COURSE_LIBRARY_DIR) || DEFAULT_LIBRARY_DIR,
  };
}

function getActiveSemesterId() {
  return _resolveActiveContextSync().semesterId;
}

function getActiveLibraryDir() {
  return _resolveActiveContextSync().libraryDir;
}

async function _loadActiveContextFromDB() {
  await _initialSyncPromise;
  if (typeof window !== "undefined" && window.EM_WORKSPACE && typeof window.EM_WORKSPACE.ensureInitialized === "function") {
    await window.EM_WORKSPACE.ensureInitialized();
  }
  const activeIdRow = await DB.get("settings", "activeSemesterId");
  const semestersRow = await DB.get("settings", "semesters");
  const profileRow = await DB.get("settings", "workspaceProfile");
  const semesters = Array.isArray(semestersRow?.value) ? semestersRow.value : null;
  let semesterId = (activeIdRow && activeIdRow.value) || null;
  if (!semesterId && semesters && semesters.length) {
    semesterId = (semesters.find((s) => !s.archived) || semesters[0]).id;
  }
  semesterId = semesterId || DEFAULT_SEMESTER_ID;
  const semObj = semesters ? semesters.find((s) => s.id === semesterId) : null;
  const libraryDir = (semObj && semObj.libraryDir)
    || (semesterId === DEFAULT_SEMESTER_ID ? DEFAULT_LIBRARY_DIR : ((typeof window !== "undefined" && window.COURSE_LIBRARY_DIR) || DEFAULT_LIBRARY_DIR));
  _activeSemesterIdCache = semesterId;
  _activeLibraryDirCache = libraryDir;
  const profile = (profileRow && profileRow.value) || (typeof window !== "undefined" && window.EM_WORKSPACE?.getProfileSync?.()) || null;
  const useLegacyEccSeed = (!profile || profile.useLegacyEccSeed !== false) && semesterId === DEFAULT_SEMESTER_ID;
  return { semesterId, libraryDir, semesters, profile, useLegacyEccSeed };
}

function subjectBelongsToSemester(subject, semesterId = getActiveSemesterId()) {
  if (!subject) return false;
  return (subject.semesterId || DEFAULT_SEMESTER_ID) === semesterId;
}

function _makeSubjectSlugForSemester(baseSlug, semesterId, existingSlugs) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.makeSemesterSubjectSlug) {
    return window.EM_WORKSPACE.makeSemesterSubjectSlug(baseSlug, semesterId, existingSlugs);
  }
  const clean = String(baseSlug || "matiere").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/(^-|-$)/g, "") || "matiere";
  const existing = existingSlugs instanceof Set ? existingSlugs : new Set(existingSlugs || []);
  let candidate = semesterId === DEFAULT_SEMESTER_ID ? clean : `${semesterId.split("-")[0]}-${clean}`;
  if (!existing.has(candidate)) return candidate;
  let n = 2;
  while (existing.has(`${candidate}-${n}`)) n += 1;
  return `${candidate}-${n}`;
}

function resetSemesterCaches(nextSemesterId = null, nextLibraryDir = null) {
  if (nextSemesterId) _activeSemesterIdCache = nextSemesterId;
  if (nextLibraryDir) _activeLibraryDirCache = nextLibraryDir;
  _bootstrapPromise = null;
  _librarySyncPromise = null;
  _scheduleBootstrapPromise = null;
  _subjectAliases = new Map();
  _courseAliases = new Map();
  _subjectLibraries = new Map();
}

/* ---------- Bootstrap: copie SUBJECTS_SEED dans IndexedDB au 1er lancement ---------- */

let _bootstrapPromise = null;

// Mémoïsé : plusieurs appels concurrents (sidebar + page) au tout premier
// chargement ne doivent lancer qu'UN SEUL bootstrap, sinon un appel qui lit
// la base pendant qu'un autre est encore en train d'écrire la voit "déjà
// remplie" après une seule matière et n'ajoute jamais les suivantes.
function ensureSubjectsBootstrapped() {
  if (_bootstrapPromise) return _bootstrapPromise;
  _bootstrapPromise = (async () => {
    const ctx = await _loadActiveContextFromDB();
    const existingAll = await DB.getAll("subjects");
    if (!ctx.useLegacyEccSeed) {
      return existingAll.filter((subject) => subjectBelongsToSemester(subject, ctx.semesterId));
    }
    const existingForSem = existingAll.filter((subject) => subjectBelongsToSemester(subject, ctx.semesterId));
    const seed = (window.SUBJECTS_SEED && window.SUBJECTS_SEED.subjects) || [];
    const existingSlugs = new Set(existingAll.map((subject) => subject.slug));
    const missing = seed.filter((subject) => !existingSlugs.has(subject.slug) && !existingForSem.some((e) => e.slug === subject.slug));
    if (missing.length) {
      await DB.batch(missing.map((subject) => ({
        store: "subjects",
        value: subject.semesterId ? subject : { ...subject, semesterId: DEFAULT_SEMESTER_ID },
      })));
    }
    const updatedAll = await DB.getAll("subjects");
    return updatedAll.filter((subject) => subjectBelongsToSemester(subject, ctx.semesterId));
  })();
  return _bootstrapPromise;
}

async function getAllSubjects({ allSemesters = false } = {}) {
  await ensureLibrarySynced();
  await ensureSubjectsBootstrapped();
  const activeSemId = getActiveSemesterId();
  // Relit la base directement (plutôt que de réutiliser le tableau mémoïsé par
  // ensureSubjectsBootstrapped) : ensureLibrarySynced peut avoir ajouté une toute
  // nouvelle matière juste avant, qui doit apparaître dès ce chargement de page.
  const allSubs = await DB.getAll("subjects");
  const subs = allSemesters ? allSubs : allSubs.filter((s) => subjectBelongsToSemester(s, activeSemId));
  return subs.sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name));
}

async function getSubject(slug) {
  await ensureLibrarySynced();
  await ensureSubjectsBootstrapped();
  return DB.get("subjects", resolveSubjectSlug(slug));
}

/* ---------- Bibliothèque de cours (bootstrap + resynchro depuis un dossier local) ----------
   window.COURSE_LIBRARY est régénéré par outils/importer_cours.py à partir d'un dossier
   local (ex: S7*) : { [slug]: { subjectMeta, chapters: [{ id, title, file, kind, order }] } }.
   À chaque chargement, on fusionne les chapitres détectés dans les matières existantes
   (ajout des nouveaux, mise à jour du fichier lié pour les existants), sans jamais toucher
   aux notes/résumés/TDs/tests déjà enregistrés par ailleurs. */

let _librarySyncPromise = null;

function normalizedSubjectLabel(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function subjectMatchScore(subject) {
  return (subject.prof ? 4 : 0) + (subject.exam ? 2 : 0) +
    (subject.rattrapage ? 2 : 0) + ((subject.courses || []).some((course) => !course.libraryFile) ? 1 : 0);
}

function isGenericCourseTitle(title) {
  return /^slide\s*\d+$/i.test(String(title || "").trim());
}

function generatedTitleFromLibraryFile(filePath) {
  const filename = String(filePath || "").split("/").pop() || "";
  return filename.replace(/\.[^.]+$/, "").replace(/[_-]/g, " ").replace(/\s+/g, " ").trim();
}

function isAutoGeneratedCourseTitle(title, chapter) {
  return isGenericCourseTitle(title) ||
    normalizedSubjectLabel(title) === normalizedSubjectLabel(generatedTitleFromLibraryFile(chapter.file));
}

let _subjectAliases = new Map();
let _courseAliases = new Map();
let _subjectLibraries = new Map();
let _libraryRefreshChain = Promise.resolve();

function resolveSubjectSlug(slug) {
  return _subjectAliases.get(slug) || slug;
}

function resolveCourseId(slug, courseId) {
  return _courseAliases.get(progressKey(slug, courseId)) || courseId;
}

function getSubjectLibrary(slug) {
  return _subjectLibraries.get(resolveSubjectSlug(slug)) || window.COURSE_LIBRARY?.[slug] || {};
}

function libraryFolder(file) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.extractSubjectFolderFromPath) {
    return window.EM_WORKSPACE.extractSubjectFolderFromPath(file);
  }
  const str = String(file || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = str.split("/");
  if (parts.length >= 3 && parts[0] && !parts[0].startsWith(".") && parts[0] !== "..") {
    return parts[1] || null;
  }
  return null;
}

function subjectFolders(subject) {
  return [...new Set([
    subject.sourceFolder, ...(subject.sourceFolders || []),
    ...(subject.courses || []).map((course) => course.sourceFolder || libraryFolder(course.libraryFile)),
  ].filter(Boolean))];
}

function _deletedSlugsKey(semesterId = getActiveSemesterId()) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.deletedSlugsSettingKey) {
    return window.EM_WORKSPACE.deletedSlugsSettingKey(semesterId);
  }
  return semesterId === DEFAULT_SEMESTER_ID ? "deletedSubjectSlugs" : `deletedSubjectSlugs::${semesterId}`;
}

async function getDeletedSubjectSlugs(semesterId = getActiveSemesterId()) {
  const value = await getSetting(_deletedSlugsKey(semesterId), []);
  return new Set(Array.isArray(value) ? value : []);
}

function mergeLibraryEntries(first, next) {
  const merged = { ...first, subjectMeta: { ...next.subjectMeta, ...first.subjectMeta } };
  merged.sourceFolders = [...new Set([...(first.sourceFolders || []), ...(next.sourceFolders || [])])];
  for (const section of ["chapters", "tdStatements", "correctionStatements", "complements"]) {
    const files = new Map((first[section] || []).map((item) => [item.file, item]));
    for (const item of next[section] || []) if (!files.has(item.file)) files.set(item.file, item);
    merged[section] = [...files.values()];
  }
  return merged;
}

function hasProgressContent(progress) {
  if (!progress) return false;
  return !!(progress.completed || progress.content?.text || progress.resume?.text ||
    progress.content?.attachments?.length || progress.attachments?.length || progress.notes?.length ||
    (progress.tds || []).some((td) => Object.entries(td).some(([key, value]) =>
      !["statementLibraryFile", "statementLibraryKind"].includes(key) && value)));
}

// Une seule opération atomique conserve les cours et toutes leurs données lors du
// regroupement de deux matières. Un conflit de notes conserve un cours distinct.
function ensureLibrarySynced() {
  if (_librarySyncPromise) return _librarySyncPromise;
  _librarySyncPromise = (async () => {
    const ctx = await _loadActiveContextFromDB();
    const activeSemId = ctx.semesterId;
    const activeLibDir = ctx.libraryDir;
    const activeLibPrefix = `${activeLibDir}/`;
    const libDirOnWindow = (typeof window !== "undefined" && window.COURSE_LIBRARY_DIR) || DEFAULT_LIBRARY_DIR;
    const canApplyWindowLibrary = !window.COURSE_LIBRARY_DIR || libDirOnWindow === activeLibDir;

    await ensureSubjectsBootstrapped();
    const deletedSlugs = await getDeletedSubjectSlugs(activeSemId);
    const storeNames = ["subjects", "progress", "tds", "tests", "attempts", "chat", "viewer_transfer"];
    const rows = {};
    const originals = {};
    for (const store of storeNames) {
      rows[store] = new Map((await DB.getAll(store)).map((row) => [row[STORES[store]], JSON.parse(JSON.stringify(row))]));
      originals[store] = new Map([...rows[store]].map(([key, row]) => [key, JSON.stringify(row)]));
    }
    const allSubjectsMap = rows.subjects;
    const subjects = new Map(
      [...allSubjectsMap.entries()].filter(([, sub]) => subjectBelongsToSemester(sub, activeSemId))
    );
    for (const slug of deletedSlugs) {
      subjects.delete(slug);
      allSubjectsMap.delete(slug);
    }
    const seedSlugs = ctx.useLegacyEccSeed
      ? new Set((window.SUBJECTS_SEED?.subjects || []).map((subject) => subject.slug))
      : new Set();
    const allExistingSlugs = new Set(allSubjectsMap.keys());
    const aliases = new Map();
    const courseAliases = new Map();
    const libraries = new Map();
    for (const subject of subjects.values()) {
      for (const alias of subject.libraryAliases || []) aliases.set(alias, subject.slug);
      for (const [key, value] of Object.entries(subject.libraryCourseAliases || {})) courseAliases.set(key, value);
    }
    const activeLibraryEntries = canApplyWindowLibrary ? Object.entries(window.COURSE_LIBRARY || {}) : [];
    for (const [slug, entry] of activeLibraryEntries) {
      if (deletedSlugs.has(slug)) continue;
      const meta = entry.subjectMeta || {};
      const labels = new Set([meta.name, meta.shortName].map(normalizedSubjectLabel).filter(Boolean));
      const folders = new Set([meta.sourceFolder, ...(entry.sourceFolders || [])].filter(Boolean));
      const candidates = [...subjects.values()].filter((candidate) => candidate.slug === slug ||
        (candidate.libraryAliases || []).includes(slug) ||
        [candidate.name, candidate.shortName].some((label) => labels.has(normalizedSubjectLabel(label))) ||
        subjectFolders(candidate).some((folder) => folders.has(folder)));
      candidates.sort((a, b) => Number(seedSlugs.has(b.slug)) - Number(seedSlugs.has(a.slug)) ||
        subjectMatchScore(b) - subjectMatchScore(a) || Number(b.slug === slug) - Number(a.slug === slug));
      let newSlug = slug;
      if (!candidates[0] && allExistingSlugs.has(slug)) {
        newSlug = _makeSubjectSlugForSemester(slug, activeSemId, allExistingSlugs);
      }
      const subject = candidates[0] || {
        slug: newSlug, semesterId: activeSemId, name: meta.name || slug, shortName: meta.shortName || meta.name || slug,
        prof: meta.prof || "", color: meta.color || "#4f6df5", exam: null, rattrapage: null, courses: [],
      };
      allExistingSlugs.add(subject.slug);
      subject.courses ||= [];
      const targetSlug = subject.slug;
      const ownFolders = subjectFolders(subject);
      // Mémoriser avant de modifier les chemins : les notes sont sur disque.
      subject.sourceFolder ||= ownFolders[0] || meta.sourceFolder;
      for (const course of subject.courses) course.sourceFolder ||= libraryFolder(course.libraryFile) || subject.sourceFolder;
      subject.libraryAliases = [...new Set([...(subject.libraryAliases || []), slug].filter((alias) => alias !== targetSlug))];
      subject.libraryCourseAliases ||= {};
      for (const duplicate of candidates.slice(1)) {
        const duplicateFolder = subjectFolders(duplicate)[0];
        const mapping = new Map();
        const ids = new Set((duplicate.courses || []).map((course) => course.id));
        for (const store of storeNames.slice(1)) {
          for (const record of rows[store].values()) {
            if ((record.slug === duplicate.slug || record.subjectSlug === duplicate.slug) && record.courseId) ids.add(record.courseId);
          }
        }
        for (const id of ids) {
          const course = (duplicate.courses || []).find((item) => item.id === id);
          const existing = subject.courses.find((item) => item.id === id);
          const oldProgress = rows.progress.get(progressKey(duplicate.slug, id));
          const newProgress = rows.progress.get(progressKey(targetSlug, id));
          const sameLibraryFile = Boolean(existing && course && existing.libraryFile && course.libraryFile === existing.libraryFile);
          const differentCourse = existing && course && (
            (existing.libraryFile || course.libraryFile) ? existing.libraryFile !== course.libraryFile : existing.title !== course.title);
          const duplicateNotesFolder = course?.sourceFolder || libraryFolder(course?.libraryFile) || duplicateFolder;
          const differentNotesFolder = existing && duplicateNotesFolder && existing.sourceFolder &&
            duplicateNotesFolder !== existing.sourceFolder && !sameLibraryFile;
          const conflictingNotes = !sameLibraryFile && hasProgressContent(oldProgress) && hasProgressContent(newProgress) &&
            JSON.stringify({ ...oldProgress, key: null, slug: null }) !== JSON.stringify({ ...newProgress, key: null, slug: null });
          let targetId = id;
          if (differentCourse || differentNotesFolder || conflictingNotes) {
            const suffix = normalizedSubjectLabel(duplicate.slug).replace(/ /g, "-") || "importe";
            targetId = `${id}-${suffix}`;
            let n = 2;
            while (subject.courses.some((item) => item.id === targetId) || rows.progress.has(progressKey(targetSlug, targetId))) targetId = `${id}-${suffix}-${n++}`;
          }
          mapping.set(id, targetId);
          subject.libraryCourseAliases[progressKey(duplicate.slug, id)] = targetId;
          if (course && (!existing || targetId !== id)) {
            subject.courses.push({ ...course, id: targetId, sourceFolder: course.sourceFolder || libraryFolder(course.libraryFile) || duplicateFolder });
          } else if (conflictingNotes && !course) {
            subject.courses.push({ id: targetId, title: id, type: "cours", sourceFolder: duplicateFolder });
          }
        }
        for (const store of storeNames.slice(1)) {
          for (const [key, record] of [...rows[store]]) {
            if (record.slug !== duplicate.slug && record.subjectSlug !== duplicate.slug) continue;
            if (record.slug === duplicate.slug) record.slug = targetSlug;
            if (record.subjectSlug === duplicate.slug) record.subjectSlug = targetSlug;
            if (record.courseId) record.courseId = mapping.get(record.courseId) || record.courseId;
            if (store === "progress") {
              rows.progress.delete(key);
              record.key = progressKey(targetSlug, record.courseId);
              const existing = rows.progress.get(record.key);
              if (!existing || (!hasProgressContent(existing) && hasProgressContent(record))) {
                rows.progress.set(record.key, record);
              } else if (existing && hasProgressContent(record)) {
                const mergedCompleted = Boolean(existing.completed || record.completed);
                const existingText = String(existing.content?.text || "").trim();
                const incomingText = String(record.content?.text || "").trim();
                const existingResume = String(existing.resume?.text || "").trim();
                const incomingResume = String(record.resume?.text || "").trim();
                existing.completed = mergedCompleted;
                if (!existing.completedAt && record.completedAt) existing.completedAt = record.completedAt;
                if (!existingText && incomingText) existing.content = { ...(existing.content || {}), text: record.content.text };
                else if (existingText && incomingText && incomingText !== existingText) {
                  existing.content = { ...(existing.content || {}), text: `${existing.content.text}\n\n---\n\n${record.content.text}` };
                }
                if (!existingResume && incomingResume) existing.resume = { ...(existing.resume || {}), text: record.resume.text };
                rows.progress.set(record.key, existing);
              }
            } else rows[store].set(key, record);
          }
        }
        for (const field of ["prof", "exam", "rattrapage"]) if (!subject[field] && duplicate[field]) subject[field] = duplicate[field];
        for (const field of ["excludedLibraryIds", "excludedTdFiles", "excludedCorrectionFiles", "excludedComplementFiles", "seededQuizIds"]) {
          if (duplicate[field]?.length) subject[field] = [...new Set([...(subject[field] || []), ...duplicate[field]])];
        }
        subject.sourceFolders = [...new Set([...(subject.sourceFolders || []), ...subjectFolders(duplicate)])];
        subject.libraryAliases.push(duplicate.slug, ...(duplicate.libraryAliases || []));
        for (const [key, value] of Object.entries(duplicate.libraryCourseAliases || {})) {
          subject.libraryCourseAliases[key] = mapping.get(value) || value;
        }
        subjects.delete(duplicate.slug);
        allSubjectsMap.delete(duplicate.slug);
      }
      subject.libraryAliases = [...new Set(subject.libraryAliases)].filter((alias) => alias !== targetSlug);
      subject.sourceFolders = [...new Set([subject.sourceFolder, ...ownFolders, ...(subject.sourceFolders || []), ...folders].filter(Boolean))];
      const excluded = new Set(subject.excludedLibraryIds || []);
      const chapterFiles = new Set((entry.chapters || []).map((chapter) => chapter.file).filter(Boolean));
      for (const chapter of entry.chapters || []) {
        if (excluded.has(chapter.id)) continue;
        const existing = subject.courses.find((course) => course.id === chapter.id);
        if (!existing) {
          subject.courses.push({
            id: chapter.id, title: chapter.title, type: "cours", libraryFile: chapter.file,
            libraryKind: chapter.kind, libraryOrder: chapter.order, sourceFolder: libraryFolder(chapter.file) || subject.sourceFolder
          });
        } else {
          if (isAutoGeneratedCourseTitle(existing.title, chapter)) existing.title = chapter.title;
          existing.libraryFile = chapter.file;
          existing.libraryKind = chapter.kind;
          existing.libraryOrder = chapter.order;
          delete existing.missingLibraryFile;
          delete existing.missingLibraryDetectedAt;
        }
      }
      // Si un fichier officiel du dossier local (S7-2026-2027/) a été supprimé du disque,
      // on conserve le cours mais on détache le lien cassé et on mémorise l'ancien chemin
      // pour afficher un avertissement et permettre à l'étudiant de garder, remplacer ou supprimer.
      for (const course of subject.courses || []) {
        if (course.libraryFile && course.libraryFile.startsWith("S7-2026-2027/") && !chapterFiles.has(course.libraryFile)) {
          course.missingLibraryFile = course.libraryFile;
          course.missingLibraryDetectedAt = course.missingLibraryDetectedAt || new Date().toISOString();
          delete course.libraryFile;
          delete course.libraryKind;
          delete course.libraryOrder;
        }
      }
      subjects.set(targetSlug, subject);
      allSubjectsMap.set(targetSlug, subject);
      for (const alias of subject.libraryAliases) aliases.set(alias, targetSlug);
      for (const [key, value] of Object.entries(subject.libraryCourseAliases)) courseAliases.set(key, value);
      libraries.set(targetSlug, mergeLibraryEntries(libraries.get(targetSlug) || {}, entry));
    }
    // Tous les énoncés TD et TP de même numéro coexistent, sans remplacer un dépôt personnel.
    for (const [slug, entry] of libraries) {
      const subject = subjects.get(slug);
      const excluded = new Set(subject.excludedTdFiles || []);
      const statementFiles = new Set((entry.tdStatements || []).map((td) => td.file).filter((file) => !excluded.has(file)));
      // Retirer les références automatiques désormais absentes du catalogue (par
      // exemple les illustrations importées par erreur), en conservant les dépôts,
      // réponses et corrections personnelles ainsi que la position des emplacements.
      for (const progress of rows.progress.values()) {
        if (progress.slug !== slug) continue;
        for (const slot of progress.tds || []) {
          if (slot.statementLibraryFile?.startsWith(activeLibPrefix) && !statementFiles.has(slot.statementLibraryFile)) {
            delete slot.statementLibraryFile;
            delete slot.statementLibraryKind;
          }
        }
      }
      for (const td of entry.tdStatements || []) {
        if (excluded.has(td.file) || !Number.isInteger(td.number) || td.number < 1) continue;
        const courseId = `cm${td.number}`;
        if (!subject.courses.some((course) => course.id === courseId)) continue;
        const key = progressKey(slug, courseId);
        const progress = rows.progress.get(key) || {
          key, slug, courseId, completed: false, completedAt: null,
          content: { text: "", updatedAt: null }, resume: { text: "", generatedAt: null },
          tdSlotCount: Number(await getSetting("default_td_slots", 3)) || 3, tds: [],
        };
        progress.tds ||= [];
        let slot = progress.tds.find((item) => item.statementLibraryFile === td.file);
        if (!slot) {
          slot = progress.tds.find((item) => !item.statement && !item.statementLibraryFile && !Object.values(item).some(Boolean));
          if (!slot) { slot = {}; progress.tds.push(slot); }
        }
        if (!slot.statement) {
          slot.statementLibraryFile = td.file;
          slot.statementLibraryKind = td.kind;
        }
        progress.tdSlotCount = Math.max(progress.tdSlotCount || 3, progress.tds.length);
        rows.progress.set(key, progress);
      }
    }
    const changes = [];
    for (const store of storeNames) {
      for (const [key, record] of rows[store]) {
        if (JSON.stringify(record) !== originals[store].get(key)) changes.push({ store, value: record });
      }
      for (const key of originals[store].keys()) if (!rows[store].has(key)) changes.push({ store, key, delete: true });
    }
    await DB.batch(changes);
    _subjectAliases = aliases;
    _courseAliases = courseAliases;
    _subjectLibraries = libraries;
    if (ctx.useLegacyEccSeed) {
      await ensureQuizzesSeeded();
    }
  })().catch((error) => { _librarySyncPromise = null; throw error; });
  return _librarySyncPromise;
}

function syncLibrary(library) {
  _libraryRefreshChain = _libraryRefreshChain.catch(() => { }).then(async () => {
    await _initialSyncPromise;
    if (_librarySyncPromise) await _librarySyncPromise;
    window.COURSE_LIBRARY = library || {};
    _librarySyncPromise = null;
    await ensureLibrarySynced();
  });
  return _libraryRefreshChain;
}

// Tests fournis avec la plateforme (js/data-quizzes.js) : crée le cours s'il n'existe pas
// et y enregistre le test, une seule fois. `seededQuizIds` mémorise ce qui a déjà été
// semé pour qu'un cours supprimé (ou un test remplacé) ne revienne jamais.
async function ensureQuizzesSeeded() {
  // Cours semés par erreur dans une ancienne version de data-quizzes.js : retirés une fois.
  for (const [slug, ids] of Object.entries(window.COURSE_QUIZZES_REMOVED || {})) {
    const subject = await DB.get("subjects", slug);
    if (!subject) continue;
    for (const id of ids) {
      if (!(subject.seededQuizIds || []).includes(id)) continue;
      await deleteCourseData(slug, id);
      const fresh = await DB.get("subjects", slug);
      fresh.seededQuizIds = (fresh.seededQuizIds || []).filter((x) => x !== id);
      await DB.put("subjects", fresh);
    }
  }
  const quizzes = window.COURSE_QUIZZES || {};
  for (const [slug, list] of Object.entries(quizzes)) {
    const subject = await DB.get("subjects", slug);
    if (!subject) continue;
    if (!subject.courses) subject.courses = [];
    const seeded = new Set(subject.seededQuizIds || []);
    let changed = false;
    for (const q of list) {
      const version = q.version || 1;
      const mine = (await DB.getAll("tests"))
        .filter((t) => t.slug === slug && t.courseId === q.courseId)
        .sort((a, b) => (b.id || 0) - (a.id || 0));
      if (!seeded.has(q.courseId)) {
        if (!subject.courses.some((c) => c.id === q.courseId)) {
          subject.courses.push({ id: q.courseId, title: q.title, type: "cours" });
        }
        if (!mine.length) {
          await DB.add("tests", {
            slug, courseId: q.courseId, questions: q.questions,
            createdAt: new Date().toISOString(), seeded: true, version,
          });
        }
        seeded.add(q.courseId);
        changed = true;
      } else if (mine.length && mine[0].seeded && (mine[0].version || 1) < version) {
        // Nouvelle version du test fourni : remplace l'ancienne (jamais un test généré par l'utilisateur).
        await DB.put("tests", { ...mine[0], questions: q.questions, version, createdAt: new Date().toISOString() });
      }
    }
    if (changed) {
      subject.seededQuizIds = Array.from(seeded);
      await DB.put("subjects", subject);
    }
  }
}

async function getLatestTest(slug, courseId) {
  await _initialSyncPromise;
  const all = (await DB.getAll("tests")).filter((t) => t.slug === slug && t.courseId === courseId);
  all.sort((a, b) => (b.id || 0) - (a.id || 0));
  return all[0] || null;
}

async function saveTest(slug, courseId, questions) {
  return DB.add("tests", { slug, courseId, questions, createdAt: new Date().toISOString() });
}

/* ---------- Cartes mémoire (flashcards, EV-15) ---------- */

async function getAllFlashcards() {
  return DB.getAll("flashcards");
}

async function getFlashcardsForCourse(slug, courseId) {
  const all = await getAllFlashcards();
  return all.filter((c) => c && c.slug === slug && String(c.courseId) === String(courseId));
}

async function getFlashcardsForSubject(slug) {
  const all = await getAllFlashcards();
  return all.filter((c) => c && c.slug === slug);
}

async function saveFlashcard(card) {
  const now = new Date().toISOString();
  const value = { ...card, createdAt: card?.createdAt || now, updatedAt: now };
  await DB.put("flashcards", value);
  return value;
}

async function deleteFlashcard(id) {
  await DB.delete("flashcards", id);
}

// Détache l'énoncé de TD connecté depuis le dossier local d'un slot (l'algo a associé le
// mauvais cours, ou l'étudiant préfère uploader le sien). exclude=true empêche toute
// reconnexion future pour ce fichier ; exclude=false le laisse réapparaître si le dossier
// est resynchronisé.
async function removeTdStatementLink(slug, courseId, tdIndex, { exclude = false } = {}) {
  const key = progressKey(slug, courseId);
  const progress = await DB.get("progress", key);
  if (!progress || !progress.tds || !progress.tds[tdIndex]) return;
  const filePath = progress.tds[tdIndex].statementLibraryFile;
  delete progress.tds[tdIndex].statementLibraryFile;
  delete progress.tds[tdIndex].statementLibraryKind;
  await DB.put("progress", progress);

  if (exclude && filePath) {
    const subject = await DB.get("subjects", slug);
    if (subject) {
      subject.excludedTdFiles = Array.from(new Set([...(subject.excludedTdFiles || []), filePath]));
      await DB.put("subjects", subject);
    }
  }
}

// Supprime un cours (quel qu'il soit — séance programmée, cours ajouté à la main, ou
// chapitre connecté depuis un dossier local) et purge tout ce qui lui est rattaché
// (avancement, pièces jointes, TDs, tentatives de test), pour qu'il n'influence plus
// jamais les statistiques de la matière une fois supprimé.
async function deleteCourseData(slug, courseId) {
  const subject = await DB.get("subjects", slug);
  if (!subject) return null;
  subject.courses = (subject.courses || []).filter((c) => c.id !== courseId);
  await DB.put("subjects", subject);

  await DB.delete("progress", progressKey(slug, courseId));
  const attempts = await DB.getAll("attempts");
  for (const a of attempts) {
    if (a.slug === slug && a.courseId === courseId) await DB.delete("attempts", a.id);
  }
  const tests = await DB.getAll("tests");
  for (const t of tests) {
    if (t.slug === slug && t.courseId === courseId) await DB.delete("tests", t.id);
  }
  const flashcards = await DB.getAll("flashcards");
  for (const c of flashcards) {
    if (c.slug === slug && String(c.courseId) === String(courseId)) await DB.delete("flashcards", c.id);
  }
  // En mode cloud, supprime aussi les fichiers R2 + index library_files rattachés au cours
  if (typeof window !== "undefined" && window.EM_CLOUD?.isEnabled?.() && window.EM_CLOUD_FILES?.deleteCourseFile) {
    try {
      const files = await window.EM_CLOUD.listCourseFiles(slug, courseId);
      for (const f of files || []) {
        await window.EM_CLOUD_FILES.deleteCourseFile(f);
      }
    } catch (_) { /* ignore si déjà absent */ }
  }
  return subject;
}

async function deleteSubjectData(slug) {
  const subject = await DB.get("subjects", slug);
  if (!subject) return null;

  const semId = subject.semesterId || getActiveSemesterId();
  const deleted = await getDeletedSubjectSlugs(semId);
  deleted.add(slug);
  await setSetting(_deletedSlugsKey(semId), [...deleted]);

  const changes = [{ store: "subjects", key: slug, delete: true }];
  const courseIds = new Set((subject.courses || []).map((course) => course.id));
  for (const store of ["progress", "tds", "tests", "attempts", "chat", "flashcards"]) {
    for (const record of await DB.getAll(store)) {
      if (record.slug === slug || record.subjectSlug === slug ||
        (record.key && record.key.startsWith(slug + "::")) ||
        (courseIds.size && record.courseId && courseIds.has(record.courseId))) {
        changes.push({ store, key: record[STORES[store]], delete: true });
      }
    }
  }
  await DB.batch(changes);
  return subject;
}

// Retire spécifiquement un cours connecté depuis la bibliothèque (dossier local).
// exclude=false : retrait ponctuel, peut être reconnecté par une future synchronisation.
// exclude=true  : retrait définitif, jamais reconnecté même si le dossier local est rescanné.
async function removeLibraryCourse(slug, courseId, { exclude = false } = {}) {
  const subject = await deleteCourseData(slug, courseId);
  if (subject && exclude) {
    subject.excludedLibraryIds = Array.from(new Set([...(subject.excludedLibraryIds || []), courseId]));
    await DB.put("subjects", subject);
  }
}

// Exclut définitivement un fichier de la bibliothèque locale d'une liste affichée telle
// quelle depuis window.COURSE_LIBRARY (énoncés de TD, compléments...) : contrairement aux
// chapitres/cours, ces fichiers ne sont pas des enregistrements en base, donc "l'exclusion"
// se fait en gardant leur chemin dans `subject[field]`, un filtre que le rendu applique à
// chaque affichage. `field` est par ex. "excludedTdFiles" ou "excludedComplementFiles".
async function excludeLibraryFile(slug, field, file) {
  const subject = await DB.get("subjects", slug);
  if (!subject) return;
  subject[field] = Array.from(new Set([...(subject[field] || []), file]));
  await DB.put("subjects", subject);
}

// Liste tous les cours dont le fichier officiel local (S7-2026-2027/...) a disparu du disque
// et qui n'ont pas encore été traités (gardés sans fichier, remplacés ou supprimés).
async function listMissingLibraryCourses() {
  const subjects = await DB.getAll("subjects");
  const missing = [];
  for (const subject of subjects || []) {
    for (const course of subject.courses || []) {
      if (course.missingLibraryFile && !course.libraryFile) {
        missing.push({
          slug: subject.slug,
          subjectName: subject.shortName || subject.name || subject.slug,
          subjectColor: subject.color || "",
          courseId: course.id,
          title: course.title || course.id,
          missingFile: course.missingLibraryFile,
          detectedAt: course.missingLibraryDetectedAt || null,
        });
      }
    }
  }
  return missing;
}

// Retire l'avertissement de fichier manquant (l'utilisateur choisit de garder le cours sans fichier).
async function dismissMissingLibraryFile(slug, courseId) {
  const subject = await DB.get("subjects", slug);
  if (!subject) return;
  const course = (subject.courses || []).find((item) => item.id === courseId);
  if (!course) return;
  delete course.missingLibraryFile;
  delete course.missingLibraryDetectedAt;
  await DB.put("subjects", subject);
}

// Associe un nouveau fichier local (ex. uploadé sous data/attachments/...) comme contenu officiel du cours.
async function replaceCourseLibraryFile(slug, courseId, { file, kind }) {
  const subject = await DB.get("subjects", slug);
  if (!subject) return null;
  const course = (subject.courses || []).find((item) => item.id === courseId);
  if (!course) return null;
  course.libraryFile = file;
  course.libraryKind = kind || "pdf";
  delete course.missingLibraryFile;
  delete course.missingLibraryDetectedAt;
  await DB.put("subjects", subject);
  return course;
}

/* ---------- Emploi du temps (bootstrap depuis data-schedule.js puis remplaçable) ---------- */

let _scheduleBootstrapPromise = null;

function _scheduleRecordId(semesterId = getActiveSemesterId()) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.scheduleRecordId) {
    return window.EM_WORKSPACE.scheduleRecordId(semesterId);
  }
  return semesterId === DEFAULT_SEMESTER_ID ? "current" : `semester::${semesterId}`;
}

function ensureScheduleBootstrapped() {
  if (_scheduleBootstrapPromise) return _scheduleBootstrapPromise;
  _scheduleBootstrapPromise = (async () => {
    const ctx = await _loadActiveContextFromDB();
    const recordId = _scheduleRecordId(ctx.semesterId);
    const existing = await DB.get("schedule", recordId);
    if (existing) return existing;
    const seedWeeks = ctx.useLegacyEccSeed ? (window.EDT_WEEKS || []) : [];
    const record = { id: recordId, semesterId: ctx.semesterId, weeks: seedWeeks, importedAt: null, fileName: null };
    await DB.put("schedule", record);
    return record;
  })();
  return _scheduleBootstrapPromise;
}

async function getScheduleWeeks() {
  const record = await ensureScheduleBootstrapped();
  return record.weeks || [];
}

async function getScheduleMeta() {
  const record = await ensureScheduleBootstrapped();
  return { importedAt: record.importedAt, fileName: record.fileName };
}

async function setScheduleWeeks(weeks, meta = {}) {
  const ctx = await _loadActiveContextFromDB();
  const recordId = _scheduleRecordId(ctx.semesterId);
  const record = { id: recordId, semesterId: ctx.semesterId, weeks, importedAt: meta.importedAt || new Date().toISOString(), fileName: meta.fileName || null };
  await DB.put("schedule", record);
  _scheduleBootstrapPromise = Promise.resolve(record); // garde le cache à jour sans re-déclencher le bootstrap
  return record;
}

async function saveSubject(subject) {
  if (subject && !subject.semesterId) {
    const activeSemId = getActiveSemesterId();
    if (activeSemId && activeSemId !== DEFAULT_SEMESTER_ID) {
      subject = { ...subject, semesterId: activeSemId };
    }
  }
  return DB.put("subjects", subject);
}

/* ---------- Progress helpers ---------- */

function progressKey(slug, courseId) {
  return `${slug}::${courseId}`;
}

async function getProgress(slug, courseId) {
  await _initialSyncPromise;
  const key = progressKey(slug, courseId);
  const existing = await DB.get("progress", key);
  if (existing) return existing;
  const defaultSlots = await getSetting("default_td_slots", 3);
  return {
    key,
    slug,
    courseId,
    completed: false,
    completedAt: null,
    content: { text: "", updatedAt: null },
    resume: { text: "", generatedAt: null },
    tdSlotCount: Number(defaultSlots) || 3,
  };
}

async function saveProgress(progress) {
  return DB.put("progress", progress);
}

async function getAllProgressForSubject(slug) {
  await _initialSyncPromise;
  const all = await DB.getAll("progress");
  return all.filter((p) => p.slug === slug);
}

/* ---------- Settings ---------- */

async function getSetting(key, fallback = null) {
  await _initialSyncPromise;
  const row = await DB.get("settings", key);
  return row ? row.value : fallback;
}
async function setSetting(key, value) {
  return DB.put("settings", { key, value });
}
async function setSettings(entries) {
  const pairs = Array.isArray(entries) ? entries : Object.entries(entries || {});
  const changes = pairs.map(([key, value]) => ({ store: "settings", value: { key, value } }));
  if (!changes.length) return;
  return DB.batch(changes);
}

/* ---------- File helpers ---------- */

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]); // strip data: prefix
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function fileToText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(file);
  });
}

/* ---------- Transfert vers l'onglet lecteur.html ----------
   lecteur.html s'ouvre dans un nouvel onglet indépendant. Pour une pièce jointe stockée
   en base64 dans IndexedDB, on ne peut pas la passer par l'URL (trop volumineux) : on la
   dépose ici temporairement, le lecteur la relit une fois par son id puis la supprime. */

async function putViewerTransfer(payload) {
  const id = "viewer-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  await DB.put("viewer_transfer", { id, ...payload, createdAt: new Date().toISOString() });
  return id;
}
async function getViewerTransfer(id) {
  return DB.get("viewer_transfer", id);
}
async function deleteViewerTransfer(id) {
  return DB.delete("viewer_transfer", id);
}

/* ---------- Export / import (sauvegarde complète) ---------- */

async function exportAllData() {
  const dump = { _app: "educmaths", _version: DB_VERSION, exportedAt: new Date().toISOString(), stores: {} };
  for (const store of Object.keys(STORES)) {
    dump.stores[store] = await DB.getAll(store);
  }
  return dump;
}

async function importAllData(dump) {
  if (!dump || dump._app !== "educmaths" || !dump.stores) {
    throw new Error("Fichier de sauvegarde invalide.");
  }
  const changes = [];
  for (const [store, rows] of Object.entries(dump.stores)) {
    if (!STORES[store] || !Array.isArray(rows)) continue;
    for (const row of rows) {
      changes.push({ store, value: row });
    }
  }
  if (!changes.length) return;
  if (_isApplyingServerState) {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction([...new Set(changes.map((change) => change.store))], "readwrite");
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || new Error("Impossible d'appliquer l'état serveur."));
      transaction.onerror = () => reject(transaction.error);
      for (const change of changes) {
        transaction.objectStore(change.store).put(change.value);
      }
    });
    return;
  }
  await DB.batch(changes);
}

const WORKSPACE_SETTING_KEYS = ["semesters", "activeSemesterId", "workspaceProfile", "workspaceSetupComplete"];

function normalizeBackupDumpForWorkspace(dump, existingSettingsMap = new Map(), activeSemId = DEFAULT_SEMESTER_ID) {
  if (!dump || dump._app !== "educmaths" || !dump.stores || typeof dump.stores !== "object") {
    throw new Error("Fichier de sauvegarde invalide.");
  }
  const stores = {};
  for (const [store, rows] of Object.entries(dump.stores)) {
    if (!STORES[store] || !Array.isArray(rows)) continue;
    stores[store] = rows.map((row) => (row && typeof row === "object" ? { ...row } : row));
  }
  const importedSettings = Array.isArray(stores.settings) ? stores.settings : [];
  const importedSettingKeys = new Set(
    importedSettings.map((item) => item?.key).filter((k) => typeof k === "string"),
  );
  const isLegacySingleSemester = !importedSettingKeys.has("semesters");

  if (isLegacySingleSemester) {
    const targetSemId = existingSettingsMap.get("activeSemesterId")?.value || activeSemId || DEFAULT_SEMESTER_ID;
    for (const key of WORKSPACE_SETTING_KEYS) {
      if (!importedSettingKeys.has(key) && existingSettingsMap.has(key)) {
        importedSettings.push(existingSettingsMap.get(key));
        importedSettingKeys.add(key);
      }
    }
    stores.settings = importedSettings;

    if (Array.isArray(stores.subjects)) {
      stores.subjects = stores.subjects.map((subject) => (
        subject && typeof subject === "object" && !subject.semesterId
          ? { ...subject, semesterId: targetSemId }
          : subject
      ));
    }

    if (Array.isArray(stores.schedule) && targetSemId !== DEFAULT_SEMESTER_ID) {
      const targetRecordId = _scheduleRecordId(targetSemId);
      const hasTargetRecord = stores.schedule.some((rec) => rec?.id === targetRecordId);
      if (!hasTargetRecord) {
        stores.schedule = stores.schedule.map((rec) => (
          rec && rec.id === "current" && !rec.semesterId
            ? { ...rec, id: targetRecordId, semesterId: targetSemId }
            : rec
        ));
      }
    }
  }

  return {
    _app: "educmaths",
    _version: dump._version || DB_VERSION,
    exportedAt: dump.exportedAt || new Date().toISOString(),
    stores,
  };
}

async function replaceAllData(dump) {
  if (!dump || dump._app !== "educmaths" || !dump.stores || typeof dump.stores !== "object") {
    throw new Error("Fichier de sauvegarde invalide.");
  }
  const existingSettingsRows = await DB.getAll("settings").catch(() => []);
  const existingSettingsMap = new Map(
    existingSettingsRows.filter((r) => r && typeof r.key === "string").map((r) => [r.key, r]),
  );
  const normalized = normalizeBackupDumpForWorkspace(dump, existingSettingsMap, getActiveSemesterId());

  const changes = [];
  for (const [store, rows] of Object.entries(normalized.stores)) {
    if (!STORES[store] || !Array.isArray(rows)) continue;
    for (const row of rows) {
      changes.push({ store, value: row });
    }
  }

  await clearAllData();
  if (changes.length) {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction([...new Set(changes.map((c) => c.store))], "readwrite");
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || new Error("Impossible d'écrire la sauvegarde localement."));
      transaction.onerror = () => reject(transaction.error);
      for (const change of changes) {
        transaction.objectStore(change.store).put(change.value);
      }
    });
  }

  // Remplacement atomique côté serveur (POST /api/state) et attente effective avant reload
  if (!_isApplyingServerState) {
    await scheduleServerPush();
  }
  resetSemesterCaches();
  return normalized;
}

async function clearAllData() {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(Object.keys(STORES), "readwrite");
    let pending = Object.keys(STORES).length;
    let hadError = false;
    for (const storeName of Object.keys(STORES)) {
      const store = tx.objectStore(storeName);
      const req = store.clear();
      req.onsuccess = () => {
        pending -= 1;
        if (!pending && !hadError) resolve();
      };
      req.onerror = () => {
        hadError = true;
        reject(req.error || new Error(`Erreur lors du vidage du store ${storeName}`));
      };
    }
  });
}

/* ---------- Notes de cours : fichiers .md réels sur le disque (data/notes/<slug>/<courseId>/),
   servis par outils/serveur.py en local — ou stockés dans progress.cloudNotes (Supabase
   app_records) en mode cloud pour éviter tout appel au serveur local. ---------- */
async function isCloudBackendActive() {
  if (typeof window === "undefined") return false;
  if (window.EM_CLOUD?.isEnabled?.()) return true;
  if (window.EM_CLOUD?.detectConfig) {
    try {
      const cfg = await window.EM_CLOUD.detectConfig();
      return Boolean(cfg?.enabled);
    } catch (_) {
      return false;
    }
  }
  return false;
}
function _makeCloudNoteName() {
  return `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.md`;
}
function _sortNotesDesc(notes) {
  return [...notes].sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}
async function listCourseNotes(slug, courseId) {
  if (await isCloudBackendActive()) {
    const progress = await getProgress(slug, courseId);
    const notes = Array.isArray(progress?.cloudNotes) ? progress.cloudNotes : [];
    return _sortNotesDesc(notes).map((n) => ({
      name: n.name,
      title: n.title || "Note sans titre",
      updatedAt: n.updatedAt || new Date().toISOString(),
      size: String(n.text || "").length,
    }));
  }
  const res = await fetchLocalServer(`/api/notes?slug=${encodeURIComponent(slug)}&course=${encodeURIComponent(courseId)}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Impossible de lister les notes (serveur local indisponible ?)");
  return res.json();
}
async function readCourseNote(slug, courseId, name) {
  if (await isCloudBackendActive()) {
    const progress = await getProgress(slug, courseId);
    const notes = Array.isArray(progress?.cloudNotes) ? progress.cloudNotes : [];
    const found = notes.find((n) => n.name === name);
    if (!found) throw new Error("Note introuvable");
    return {
      name: found.name,
      title: found.title || "Note sans titre",
      text: found.text || "",
      updatedAt: found.updatedAt || new Date().toISOString(),
    };
  }
  const res = await fetchLocalServer(`/api/notes/read?slug=${encodeURIComponent(slug)}&course=${encodeURIComponent(courseId)}&name=${encodeURIComponent(name)}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Note introuvable");
  return res.json();
}
async function saveCourseNote(slug, courseId, name, title, text) {
  if (await isCloudBackendActive()) {
    const progress = await getProgress(slug, courseId);
    const notes = Array.isArray(progress?.cloudNotes) ? [...progress.cloudNotes] : [];
    const cleanTitle = String(title || "").trim() || "Note sans titre";
    const noteName = name ? String(name) : _makeCloudNoteName();
    const updatedAt = new Date().toISOString();
    const nextEntry = { name: noteName, title: cleanTitle, text: String(text ?? ""), updatedAt };
    const idx = notes.findIndex((n) => n.name === noteName);
    if (idx >= 0) notes[idx] = nextEntry;
    else notes.push(nextEntry);
    progress.cloudNotes = notes;
    await saveProgress(progress);
    if (typeof window !== "undefined" && typeof window.EM_CLOUD_FILES?.indexCloudNote === "function") {
      try {
        await window.EM_CLOUD_FILES.indexCloudNote({
          semesterId: getActiveSemesterId() || DEFAULT_SEMESTER_ID,
          subjectSlug: slug,
          courseId,
          noteName,
          title: cleanTitle,
          text: nextEntry.text,
        });
      } catch (ragErr) {
        console.warn("EducMaths RAG cloud : indexation de la note ignorée :", ragErr?.message || ragErr);
      }
    }
    return nextEntry;
  }
  const res = await fetchLocalServer("/api/notes/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug, course: courseId, name: name || "", title, text }),
  });
  if (!res.ok) throw new Error("Échec de l'enregistrement de la note (serveur local indisponible ?)");
  return res.json();
}
async function deleteCourseNote(slug, courseId, name) {
  if (await isCloudBackendActive()) {
    const progress = await getProgress(slug, courseId);
    const notes = Array.isArray(progress?.cloudNotes) ? progress.cloudNotes : [];
    progress.cloudNotes = notes.filter((n) => n.name !== name);
    await saveProgress(progress);
    if (typeof window !== "undefined" && typeof window.EM_CLOUD_FILES?.deleteCloudNoteFromRag === "function") {
      try {
        await window.EM_CLOUD_FILES.deleteCloudNoteFromRag({
          semesterId: getActiveSemesterId() || DEFAULT_SEMESTER_ID,
          subjectSlug: slug,
          courseId,
          noteName: name,
        });
      } catch (ragErr) {
        console.warn("EducMaths RAG cloud : suppression RAG de la note ignorée :", ragErr?.message || ragErr);
      }
    }
    return { ok: true };
  }
  const res = await fetchLocalServer("/api/notes/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug, course: courseId, name }),
  });
  if (!res.ok) throw new Error("Échec de la suppression de la note");
}
async function uploadCourseNoteImage(slug, courseId, file) {
  if (await isCloudBackendActive()) {
    if (typeof window !== "undefined" && typeof window.EM_CLOUD_FILES?.uploadNoteImage === "function") {
      const semId = getActiveSemesterId() || DEFAULT_SEMESTER_ID;
      return window.EM_CLOUD_FILES.uploadNoteImage({
        semesterId: semId,
        subjectSlug: slug,
        courseId,
        file,
      });
    }
    throw new Error("Stockage Cloudflare R2 requis pour ajouter des images dans les notes cloud.");
  }
  const dataBase64 = await fileToBase64(file);
  const res = await fetchLocalServer("/api/notes/upload-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      slug,
      course: courseId,
      filename: file.name || "image.png",
      mime: file.type || "image/png",
      dataBase64,
    }),
  });
  if (!res.ok) throw new Error("Échec de l'envoi de l'image (serveur local indisponible ?)");
  return res.json();
}

/* ---------- Résumés sur disque : S7-2026-2027/<Matière>/resumes/<Titre>.md ---------- */
async function readCourseResume(slug, courseId) {
  if (await isCloudBackendActive()) {
    return { text: "", exists: false, cloud: true };
  }
  const res = await fetchLocalServer(`/api/resumes/read?slug=${encodeURIComponent(slug)}&course=${encodeURIComponent(courseId)}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Impossible de lire le résumé sur disque (serveur local indisponible ?)");
  return res.json();
}
async function saveCourseResume(slug, courseId, text) {
  if (await isCloudBackendActive()) {
    if (typeof window !== "undefined" && typeof window.EM_CLOUD_FILES?.indexCloudResume === "function") {
      try {
        await window.EM_CLOUD_FILES.indexCloudResume({
          semesterId: getActiveSemesterId() || DEFAULT_SEMESTER_ID,
          subjectSlug: slug,
          courseId,
          text: String(text ?? ""),
        });
      } catch (ragErr) {
        console.warn("EducMaths RAG cloud : indexation du résumé ignorée :", ragErr?.message || ragErr);
      }
    }
    return { ok: true, cloud: true };
  }
  const res = await fetchLocalServer("/api/resumes/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug, course: courseId, text }),
  });
  if (!res.ok) throw new Error("Échec de l'enregistrement du résumé sur disque (serveur local indisponible ?)");
  return res.json();
}

async function uploadAttachment(slug, courseId, file) {
  if (await isCloudBackendActive()) {
    throw new Error("En mode cloud, utilise l'ajout de fichiers cloud (R2).");
  }
  const dataBase64 = await fileToBase64(file);
  const res = await fetchLocalServer("/api/attachments/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      slug: slug || "general",
      course: courseId || "commun",
      filename: file.name || "piece_jointe",
      mime: file.type || "application/octet-stream",
      dataBase64,
    }),
  });
  if (!res.ok) throw new Error("Échec de l'enregistrement de la pièce jointe sur disque");
  return res.json();
}

async function replaceSourceFile({
  relPath,
  file,
  r2Key = "",
  semesterId = "",
  slug = "",
  courseId = "",
  oldSizeBytes = 0,
} = {}) {
  if (!file) throw new Error("Aucun fichier sélectionné.");
  if (await isCloudBackendActive()) {
    if (typeof window !== "undefined" && typeof window.EM_CLOUD_FILES?.replaceSourceFile === "function") {
      return window.EM_CLOUD_FILES.replaceSourceFile({
        r2Key,
        relPath,
        semesterId: semesterId || getActiveSemesterId() || DEFAULT_SEMESTER_ID,
        subjectSlug: slug,
        courseId,
        file,
        oldSizeBytes,
      });
    }
    throw new Error("Module cloud indisponible pour remplacer ce fichier.");
  }
  if (!relPath) throw new Error("Chemin source manquant.");
  const dataBase64 = await fileToBase64(file);
  const res = await fetchLocalServer("/api/files/replace-source", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      relPath,
      filename: file.name || "",
      mime: file.type || "application/octet-stream",
      dataBase64,
    }),
  });
  let payload = null;
  try { payload = await res.json(); } catch (_) { payload = null; }
  if (!res.ok || !payload?.ok) {
    throw new Error(payload?.error || `Échec du remplacement de la source (HTTP ${res.status}).`);
  }
  return payload;
}

window.EM_DB = {
  DB, getAllSubjects, getSubject, saveSubject,
  getProgress, saveProgress, getAllProgressForSubject, progressKey,
  getSetting, setSetting, setSettings, fileToBase64, fileToText,
  exportAllData, importAllData, replaceAllData, clearAllData, normalizeBackupDumpForWorkspace,
  getScheduleWeeks, getScheduleMeta, setScheduleWeeks,
  ensureLibrarySynced, syncLibrary, getSubjectLibrary, resolveSubjectSlug, resolveCourseId, removeLibraryCourse, deleteCourseData, deleteSubjectData, removeTdStatementLink, excludeLibraryFile,
  listMissingLibraryCourses, dismissMissingLibraryFile, replaceCourseLibraryFile,
  putViewerTransfer, getViewerTransfer, deleteViewerTransfer,
  getLatestTest, saveTest,
  getAllFlashcards, getFlashcardsForCourse, getFlashcardsForSubject, saveFlashcard, deleteFlashcard,
  listCourseNotes, readCourseNote, saveCourseNote, deleteCourseNote, uploadCourseNoteImage,
  readCourseResume, saveCourseResume,
  uploadAttachment,
  replaceSourceFile,
  getActiveSemesterId, getActiveLibraryDir, resetSemesterCaches, getDeletedSubjectSlugs, subjectBelongsToSemester,
  getServerStatus, reportServerStatus, checkServerConnection,
};
