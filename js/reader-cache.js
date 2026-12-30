/* ============================================================
   EducMaths — Cache local du lecteur + mémorisation de lecture
   1. Cache binaire IndexedDB dédié ("educmaths_reader_cache") :
      évite de retélécharger depuis Cloudflare R2 les fichiers déjà
      ouverts dans ce navigateur (éviction LRU plafonnée).
      Séparé de js/db.js pour ne jamais interférer avec la synchro
      d'état (/api/state ou Supabase).
   2. Position de lecture locale dans localStorage :
      mémorise par clé stable (r2Key / chemin relatif) la dernière
      page PDF (+ position dans la page), le scroll texte/Markdown
      ou l'onglet Excel actif.
   ============================================================ */
(function (root) {
  "use strict";

  const CACHE_DB_NAME = "educmaths_reader_cache";
  const CACHE_DB_VERSION = 1;
  const CACHE_STORE = "files";
  const MAX_CACHE_BYTES = 200 * 1024 * 1024; // 200 Mo
  const MAX_CACHE_ENTRIES = 40;
  const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024; // 50 Mo

  const POSITIONS_STORAGE_KEY = "em_reader_positions_v1";
  const MAX_SAVED_POSITIONS = 200;

  let _cacheDbPromise = null;

  function buildDocKey({ r2Key = "", semId = "", relPath = "" } = {}) {
    const cleanR2 = String(r2Key || "").trim();
    if (cleanR2) return `r2:${cleanR2}`;
    const cleanRel = String(relPath || "").trim().replace(/^\/+/, "").replace(/\\/g, "/");
    if (!cleanRel) return "";
    const cleanSem = String(semId || "").trim();
    return cleanSem ? `local:${cleanSem}:${cleanRel}` : `local:${cleanRel}`;
  }

  function buildVersionTag(meta) {
    if (!meta || typeof meta !== "object") return "";
    const updatedAt = String(meta.updated_at || meta.updatedAt || "").trim();
    const size = Number(meta.size_bytes ?? meta.sizeBytes ?? 0);
    if (!updatedAt && !(size > 0)) return "";
    return `${updatedAt}|${Number.isFinite(size) && size > 0 ? size : 0}`;
  }

  /* ---------- 1. Cache binaire IndexedDB (LRU) ---------- */

  function openCacheDb() {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    if (_cacheDbPromise) return _cacheDbPromise;
    _cacheDbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);
        req.onupgradeneeded = (ev) => {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains(CACHE_STORE)) {
            const store = db.createObjectStore(CACHE_STORE, { keyPath: "key" });
            store.createIndex("lastAccessAt", "lastAccessAt", { unique: false });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch (_) { /* ignore */ }
            _cacheDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          _cacheDbPromise = null;
          resolve(null);
        };
      } catch (_) {
        _cacheDbPromise = null;
        resolve(null);
      }
    });
    return _cacheDbPromise;
  }

  function idbReq(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Erreur IndexedDB"));
    });
  }

  async function getFile(key) {
    const k = String(key || "").trim();
    if (!k) return null;
    const db = await openCacheDb();
    if (!db) return null;
    try {
      const tx = db.transaction(CACHE_STORE, "readwrite");
      const store = tx.objectStore(CACHE_STORE);
      const rec = await idbReq(store.get(k));
      if (!rec || !rec.blob) return null;
      const now = Date.now();
      rec.lastAccessAt = now;
      try { store.put(rec); } catch (_) { /* best effort */ }
      return rec;
    } catch (_) {
      return null;
    }
  }

  function computeEvictionKeys(entries, keepKey, maxBytes = MAX_CACHE_BYTES, maxEntries = MAX_CACHE_ENTRIES) {
    const list = (entries || [])
      .filter((e) => e && e.key)
      .sort((a, b) => (Number(a.lastAccessAt) || 0) - (Number(b.lastAccessAt) || 0));
    let totalBytes = list.reduce((sum, e) => sum + (Number(e.sizeBytes) || 0), 0);
    let count = list.length;
    const toDelete = [];
    for (const entry of list) {
      if (count <= maxEntries && totalBytes <= maxBytes) break;
      if (entry.key === keepKey) continue;
      toDelete.push(entry.key);
      totalBytes -= Number(entry.sizeBytes) || 0;
      count -= 1;
    }
    return toDelete;
  }

  async function putFile(key, { blob, mimeType = "", version = "" } = {}) {
    const k = String(key || "").trim();
    if (!k || !blob) return false;
    const sizeBytes = Number(blob.size) || 0;
    if (sizeBytes <= 0 || sizeBytes > MAX_SINGLE_FILE_BYTES) return false;
    const db = await openCacheDb();
    if (!db) return false;
    const now = Date.now();
    const record = {
      key: k,
      blob,
      mimeType: String(mimeType || blob.type || "application/octet-stream"),
      sizeBytes,
      version: String(version || ""),
      cachedAt: now,
      lastAccessAt: now,
    };
    try {
      const tx = db.transaction(CACHE_STORE, "readwrite");
      const store = tx.objectStore(CACHE_STORE);
      await idbReq(store.put(record));
      // Éviction LRU légère sur les métadonnées des entrées existantes
      const all = await idbReq(store.getAll());
      const evictKeys = computeEvictionKeys(
        (all || []).map((r) => ({ key: r.key, sizeBytes: r.sizeBytes, lastAccessAt: r.lastAccessAt })),
        k
      );
      for (const oldKey of evictKeys) {
        store.delete(oldKey);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function updateVersion(key, version) {
    const k = String(key || "").trim();
    if (!k || !version) return false;
    const db = await openCacheDb();
    if (!db) return false;
    try {
      const tx = db.transaction(CACHE_STORE, "readwrite");
      const store = tx.objectStore(CACHE_STORE);
      const rec = await idbReq(store.get(k));
      if (!rec) return false;
      rec.version = String(version);
      await idbReq(store.put(rec));
      return true;
    } catch (_) {
      return false;
    }
  }

  async function deleteFile(key) {
    const k = String(key || "").trim();
    if (!k) return false;
    const db = await openCacheDb();
    if (!db) return false;
    try {
      const tx = db.transaction(CACHE_STORE, "readwrite");
      await idbReq(tx.objectStore(CACHE_STORE).delete(k));
      return true;
    } catch (_) {
      return false;
    }
  }

  async function clearFiles() {
    const db = await openCacheDb();
    if (!db) return false;
    try {
      const tx = db.transaction(CACHE_STORE, "readwrite");
      await idbReq(tx.objectStore(CACHE_STORE).clear());
      return true;
    } catch (_) {
      return false;
    }
  }

  async function getCacheStats() {
    const db = await openCacheDb();
    if (!db) return { count: 0, totalBytes: 0 };
    try {
      const tx = db.transaction(CACHE_STORE, "readonly");
      const all = await idbReq(tx.objectStore(CACHE_STORE).getAll());
      const list = Array.isArray(all) ? all : [];
      const totalBytes = list.reduce((sum, r) => sum + (Number(r?.sizeBytes) || 0), 0);
      return { count: list.length, totalBytes };
    } catch (_) {
      return { count: 0, totalBytes: 0 };
    }
  }

  /* ---------- 2. Position de lecture locale (localStorage) ---------- */

  function readPositionsMap(storage) {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return {};
    try {
      const raw = store.getItem(POSITIONS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writePositionsMap(map, storage) {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return false;
    try {
      const entries = Object.entries(map || {});
      if (entries.length > MAX_SAVED_POSITIONS) {
        entries.sort((a, b) => (Number(b[1]?.updatedAt) || 0) - (Number(a[1]?.updatedAt) || 0));
        const trimmed = Object.fromEntries(entries.slice(0, MAX_SAVED_POSITIONS));
        store.setItem(POSITIONS_STORAGE_KEY, JSON.stringify(trimmed));
      } else {
        store.setItem(POSITIONS_STORAGE_KEY, JSON.stringify(map || {}));
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function getPosition(docKey, storage) {
    const k = String(docKey || "").trim();
    if (!k) return null;
    const map = readPositionsMap(storage);
    const entry = map[k];
    if (!entry || typeof entry !== "object") return null;
    return { ...entry };
  }

  function savePosition(docKey, patch, storage) {
    const k = String(docKey || "").trim();
    if (!k || !patch || typeof patch !== "object") return false;
    const map = readPositionsMap(storage);
    const prev = (map[k] && typeof map[k] === "object") ? map[k] : {};
    const next = { ...prev };

    if (patch.page != null) {
      const p = parseInt(patch.page, 10);
      if (Number.isFinite(p) && p >= 1) next.page = p;
    }
    if (patch.pageOffsetRatio != null) {
      const r = Number(patch.pageOffsetRatio);
      if (Number.isFinite(r)) {
        next.pageOffsetRatio = Math.max(0, Math.min(0.95, Math.round(r * 1000) / 1000));
      }
    }
    if (patch.scrollTop != null) {
      const s = Number(patch.scrollTop);
      if (Number.isFinite(s) && s >= 0) next.scrollTop = Math.round(s);
    }
    if (patch.sheetIndex != null) {
      const idx = parseInt(patch.sheetIndex, 10);
      if (Number.isFinite(idx) && idx >= 0) next.sheetIndex = idx;
    }
    next.updatedAt = Date.now();
    map[k] = next;
    return writePositionsMap(map, storage);
  }

  function clearPosition(docKey, storage) {
    const k = String(docKey || "").trim();
    if (!k) return false;
    const map = readPositionsMap(storage);
    if (!Object.prototype.hasOwnProperty.call(map, k)) return true;
    delete map[k];
    return writePositionsMap(map, storage);
  }

  const api = {
    MAX_CACHE_BYTES,
    MAX_CACHE_ENTRIES,
    MAX_SINGLE_FILE_BYTES,
    POSITIONS_STORAGE_KEY,
    MAX_SAVED_POSITIONS,
    buildDocKey,
    buildVersionTag,
    computeEvictionKeys,
    getFile,
    putFile,
    updateVersion,
    deleteFile,
    clearFiles,
    getCacheStats,
    getPosition,
    savePosition,
    clearPosition,
  };

  root.EM_READER_CACHE = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
