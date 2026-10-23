/* ============================================================
   EducMaths — couche de stockage local (IndexedDB + localStorage)
   Tout reste sur ta machine, rien n'est envoyé nulle part
   (sauf les appels que TU déclenches explicitement vers l'API Claude).
   ============================================================ */

const DB_NAME = "educmaths";
const DB_VERSION = 3;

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

function scheduleServerPush() {
  if (_isApplyingServerState) return _pushChain;
  _pushChain = _pushChain.then(async () => {
    try {
      const dump = await exportAllData();
      await fetch(SYNC_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dump),
      });
    } catch (e) {
      console.warn("EducMaths : échec de la sauvegarde vers le serveur local (data/state.json).", e);
    }
  });
  return _pushChain;
}

async function pullFromServer() {
  try {
    const res = await fetch(SYNC_ENDPOINT, { cache: "no-store" });
    if (!res.ok) return false;
    const dump = await res.json();
    if (dump && dump.stores && Object.keys(dump.stores).length) {
      _isApplyingServerState = true;
      await importAllData(dump);
      _isApplyingServerState = false;
    }
    return true;
  } catch (e) {
    console.warn("EducMaths : serveur local (outils/serveur.py) injoignable au démarrage — utilisation d'IndexedDB seul pour cette session.", e);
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
    await scheduleServerPush();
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
    const sync = scheduleServerPush();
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
    await scheduleServerPush();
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
    await _initialSyncPromise;
    const existing = await DB.getAll("subjects");
    const seed = (window.SUBJECTS_SEED && window.SUBJECTS_SEED.subjects) || [];
    const existingSlugs = new Set(existing.map((subject) => subject.slug));
    for (const subject of seed) {
      if (!existingSlugs.has(subject.slug)) {
        await DB.put("subjects", subject);
      }
    }
    return DB.getAll("subjects");
  })();
  return _bootstrapPromise;
}

async function getAllSubjects() {
  await ensureLibrarySynced();
  await ensureSubjectsBootstrapped();
  // Relit la base directement (plutôt que de réutiliser le tableau mémoïsé par
  // ensureSubjectsBootstrapped) : ensureLibrarySynced peut avoir ajouté une toute
  // nouvelle matière juste avant, qui doit apparaître dès ce chargement de page.
  const subs = await DB.getAll("subjects");
  return subs.sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name));
}

async function getSubject(slug) {
  await ensureLibrarySynced();
  await ensureSubjectsBootstrapped();
  return DB.get("subjects", slug);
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

function ensureLibrarySynced() {
  if (_librarySyncPromise) return _librarySyncPromise;
  _librarySyncPromise = (async () => {
    await ensureSubjectsBootstrapped();
    const library = window.COURSE_LIBRARY || {};
    for (const [slug, entry] of Object.entries(library)) {
      const chapters = entry.chapters || [];
      const tdStatements = entry.tdStatements || [];
      let targetSlug = slug;
      let duplicateSubject = null;
      let subject = await DB.get("subjects", slug);
      if (entry.subjectMeta && entry.subjectMeta.name) {
        const expectedLabels = new Set([
          normalizedSubjectLabel(entry.subjectMeta.name),
          normalizedSubjectLabel(entry.subjectMeta.shortName),
        ].filter(Boolean));
        const sameName = (await DB.getAll("subjects")).filter((candidate) =>
          [candidate.name, candidate.shortName].some((label) => expectedLabels.has(normalizedSubjectLabel(label)))
        );
        const seedSlugs = new Set((window.SUBJECTS_SEED?.subjects || []).map((seedSubject) => seedSubject.slug));
        const canonicalSubject = sameName
          .slice()
          .sort((a, b) => {
            const seedScore = (seedSlugs.has(b.slug) ? 100 : 0) - (seedSlugs.has(a.slug) ? 100 : 0);
            return seedScore || subjectMatchScore(b) - subjectMatchScore(a);
          })[0];
        if (canonicalSubject && canonicalSubject.slug !== slug && (!subject || subjectMatchScore(canonicalSubject) >= subjectMatchScore(subject))) {
          targetSlug = canonicalSubject.slug;
          duplicateSubject = subject;
          subject = canonicalSubject;
        } else if (!subject && sameName.length) {
          targetSlug = sameName[0].slug;
          subject = sameName[0];
        }
      }
      // Une matière déjà connue de l'utilisateur mais sans nouveau contenu à fusionner
      // n'a rien à faire ici ; en revanche une matière tout à fait nouvelle (créée via
      // outils/importer_cours.py, même sans fichier pour l'instant) doit être créée
      // pour apparaître sur tous les navigateurs, pas seulement celui où on l'a ajoutée.
      const alreadyExists = !!subject;
      if (!chapters.length && !tdStatements.length && alreadyExists && !duplicateSubject) continue;

      let isNew = false;
      if (!subject) {
        const meta = entry.subjectMeta || {};
        subject = {
          slug,
          name: meta.name || slug,
          shortName: meta.shortName || meta.name || slug,
          prof: meta.prof || "",
          color: meta.color || "#4f6df5",
          exam: null,
          rattrapage: null,
          courses: [],
        };
        isNew = true;
      }
      if (!subject.courses) subject.courses = [];
      if (duplicateSubject) {
        for (const course of duplicateSubject.courses || []) {
          if (!subject.courses.some((existingCourse) => existingCourse.id === course.id)) {
            subject.courses.push(course);
          }
        }
      }
      const excluded = new Set(subject.excludedLibraryIds || []);

      let changed = isNew;
      for (const ch of chapters) {
        if (excluded.has(ch.id)) continue; // retiré définitivement par l'utilisateur : on ne le reconnecte jamais
        const existing = subject.courses.find((c) => c.id === ch.id);
        if (!existing) {
          subject.courses.push({
            id: ch.id, title: ch.title, type: "cours",
            libraryFile: ch.file, libraryKind: ch.kind, libraryOrder: ch.order,
          });
          changed = true;
        } else if (isAutoGeneratedCourseTitle(existing.title, ch) && existing.title !== ch.title) {
          existing.title = ch.title;
          changed = true;
        } else if (existing.libraryFile !== ch.file || existing.libraryKind !== ch.kind || existing.libraryOrder !== ch.order) {
          existing.libraryFile = ch.file;
          existing.libraryKind = ch.kind;
          existing.libraryOrder = ch.order;
          changed = true;
        }
      }
      if (changed) await DB.put("subjects", subject);

      // Énoncés de TD (ex: "TD1-Gradient.pdf") : pré-remplis dans le slot 1 de l'onglet
      // TDs du cours "cmN" du même numéro, quand ce cours existe. On ne touche jamais un
      // énoncé déjà uploadé à la main, et on respecte les exclusions définitives.
      const excludedTdFiles = new Set(subject.excludedTdFiles || []);
      for (const td of tdStatements) {
        if (excludedTdFiles.has(td.file)) continue;
        const targetCourseId = `cm${td.number}`;
        if (!subject.courses.some((c) => c.id === targetCourseId)) continue;

        const key = progressKey(targetSlug, targetCourseId);
        let progress = await DB.get("progress", key);
        if (!progress) {
          const defaultSlots = await getSetting("default_td_slots", 3);
          progress = {
            key, slug: targetSlug, courseId: targetCourseId, completed: false, completedAt: null,
            content: { text: "", updatedAt: null }, resume: { text: "", generatedAt: null },
            tdSlotCount: Number(defaultSlots) || 3, tds: [],
          };
        }
        if (!progress.tds) progress.tds = [];
        if (!progress.tds.length) progress.tds.push({});
        const slot = progress.tds[0];
        if (!slot.statement && (slot.statementLibraryFile !== td.file || slot.statementLibraryKind !== td.kind)) {
          slot.statementLibraryFile = td.file;
          slot.statementLibraryKind = td.kind;
          await DB.put("progress", progress);
        }
      }
      if (duplicateSubject) {
        await DB.put("subjects", subject);
        await DB.delete("subjects", slug);
      }
    }
    await ensureQuizzesSeeded();
  })();
  return _librarySyncPromise;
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

/* ---------- Emploi du temps (bootstrap depuis data-schedule.js puis remplaçable) ---------- */

let _scheduleBootstrapPromise = null;

function ensureScheduleBootstrapped() {
  if (_scheduleBootstrapPromise) return _scheduleBootstrapPromise;
  _scheduleBootstrapPromise = (async () => {
    await _initialSyncPromise;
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

/* ---------- Notes de cours : fichiers .md réels sur le disque (data/notes/<slug>/<courseId>/),
   servis par outils/serveur.py — pas IndexedDB. Un cours peut avoir plusieurs notes, et un
   fichier .md ajouté à la main dans ce dossier (hors de la plateforme) apparaît lui aussi
   dans la liste au prochain chargement. Nécessite le serveur local (voir SYNC_ENDPOINT
   plus haut) ; sans lui, ces fonctions échouent et l'appelant doit gérer l'absence. ---------- */
async function listCourseNotes(slug, courseId) {
  const res = await fetch(`/api/notes?slug=${encodeURIComponent(slug)}&course=${encodeURIComponent(courseId)}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Impossible de lister les notes (serveur local indisponible ?)");
  return res.json();
}
async function readCourseNote(slug, courseId, name) {
  const res = await fetch(`/api/notes/read?slug=${encodeURIComponent(slug)}&course=${encodeURIComponent(courseId)}&name=${encodeURIComponent(name)}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Note introuvable");
  return res.json();
}
async function saveCourseNote(slug, courseId, name, title, text) {
  const res = await fetch("/api/notes/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug, course: courseId, name: name || "", title, text }),
  });
  if (!res.ok) throw new Error("Échec de l'enregistrement de la note (serveur local indisponible ?)");
  return res.json();
}
async function deleteCourseNote(slug, courseId, name) {
  const res = await fetch("/api/notes/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug, course: courseId, name }),
  });
  if (!res.ok) throw new Error("Échec de la suppression de la note");
}

window.EM_DB = {
  DB, getAllSubjects, getSubject, saveSubject,
  getProgress, saveProgress, getAllProgressForSubject, progressKey,
  getSetting, setSetting, fileToBase64, fileToText,
  exportAllData, importAllData, clearAllData,
  getScheduleWeeks, getScheduleMeta, setScheduleWeeks,
  ensureLibrarySynced, removeLibraryCourse, deleteCourseData, removeTdStatementLink, excludeLibraryFile,
  putViewerTransfer, getViewerTransfer, deleteViewerTransfer,
  getLatestTest, saveTest,
  listCourseNotes, readCourseNote, saveCourseNote, deleteCourseNote,
};
