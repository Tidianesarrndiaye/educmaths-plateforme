/* ============================================================
   EducMaths — couche de stockage local (IndexedDB + localStorage)
   Tout reste sur ta machine, rien n'est envoyé nulle part
   (sauf les appels que TU déclenches explicitement vers l'API Claude).
   ============================================================ */

const DB_NAME = "educmaths";
const DB_VERSION = 2;

const STORES = {
  subjects: "slug",          // matières + cours (bootstrap depuis SUBJECTS_SEED puis modifiable)
  progress: "key",           // avancement par cours: `${slug}::${courseId}`
  tds: "id",                 // TD uploadés + corrections (autoIncrement)
  tests: "id",               // tests de maîtrise générés (autoIncrement, un par cours en général)
  attempts: "id",            // tentatives de test (autoIncrement)
  chat: "id",                // historique de chat avec l'assistant (autoIncrement)
  settings: "key",           // clé API, modèle, thème, préférences
  schedule: "id",            // emploi du temps courant (1 seul enregistrement, id='current')
};

let _dbPromise = null;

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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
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
    const os = await tx(store, "readwrite");
    return new Promise((resolve, reject) => {
      const r = os.put(value);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  },
  async add(store, value) {
    const os = await tx(store, "readwrite");
    return new Promise((resolve, reject) => {
      const r = os.add(value);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  },
  async delete(store, key) {
    const os = await tx(store, "readwrite");
    return new Promise((resolve, reject) => {
      const r = os.delete(key);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
  },
  async getByIndexAll(store, predicate) {
    const all = await this.getAll(store);
    return all.filter(predicate);
  },
};

/* ---------- Bootstrap: copie SUBJECTS_SEED dans IndexedDB au 1er lancement ---------- */

let _bootstrapPromise = null;

// Mémoïsé : plusieurs appels concurrents (sidebar + page) au tout premier
// chargement ne doivent lancer qu'UN SEUL bootstrap, sinon un appel qui lit
// la base pendant qu'un autre est encore en train d'écrire la voit "déjà
// remplie" après une seule matière et n'ajoute jamais les suivantes.
function ensureSubjectsBootstrapped() {
  if (_bootstrapPromise) return _bootstrapPromise;
  _bootstrapPromise = (async () => {
    const existing = await DB.getAll("subjects");
    if (existing.length > 0) return existing;
    const seed = (window.SUBJECTS_SEED && window.SUBJECTS_SEED.subjects) || [];
    for (const s of seed) {
      await DB.put("subjects", s);
    }
    return DB.getAll("subjects");
  })();
  return _bootstrapPromise;
}

async function getAllSubjects() {
  const subs = await ensureSubjectsBootstrapped();
  return subs.sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name));
}

async function getSubject(slug) {
  await ensureSubjectsBootstrapped();
  return DB.get("subjects", slug);
}

/* ---------- Emploi du temps (bootstrap depuis data-schedule.js puis remplaçable) ---------- */

let _scheduleBootstrapPromise = null;

function ensureScheduleBootstrapped() {
  if (_scheduleBootstrapPromise) return _scheduleBootstrapPromise;
  _scheduleBootstrapPromise = (async () => {
    const existing = await DB.get("schedule", "current");
    if (existing) return existing;
    const seedWeeks = window.EDT_WEEKS || [];
    const record = { id: "current", weeks: seedWeeks, importedAt: null, fileName: null };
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
  const record = { id: "current", weeks, importedAt: meta.importedAt || new Date().toISOString(), fileName: meta.fileName || null };
  await DB.put("schedule", record);
  _scheduleBootstrapPromise = Promise.resolve(record); // garde le cache à jour sans re-déclencher le bootstrap
  return record;
}

async function saveSubject(subject) {
  return DB.put("subjects", subject);
}

/* ---------- Progress helpers ---------- */

function progressKey(slug, courseId) {
  return `${slug}::${courseId}`;
}

async function getProgress(slug, courseId) {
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
  const all = await DB.getAll("progress");
  return all.filter((p) => p.slug === slug);
}

/* ---------- Settings ---------- */

async function getSetting(key, fallback = null) {
  const row = await DB.get("settings", key);
  return row ? row.value : fallback;
}
async function setSetting(key, value) {
  return DB.put("settings", { key, value });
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
  for (const [store, rows] of Object.entries(dump.stores)) {
    if (!STORES[store]) continue;
    for (const row of rows) {
      await DB.put(store, row);
    }
  }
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

window.EM_DB = {
  DB, getAllSubjects, getSubject, saveSubject,
  getProgress, saveProgress, getAllProgressForSubject, progressKey,
  getSetting, setSetting, fileToBase64, fileToText,
  exportAllData, importAllData, clearAllData,
  getScheduleWeeks, getScheduleMeta, setScheduleWeeks,
};
