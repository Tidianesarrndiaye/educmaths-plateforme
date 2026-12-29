/* ============================================================
   EducMaths — EV-28 : Export / Import d'archive de semestre (.zip)
   100 % autonome (zéro dépendance CDN) : encodeur/décodeur ZIP
   pure JS (STORE + UTF-8 ; lecture STORE + DEFLATE via
   DecompressionStream natif si disponible).
   Organise les fichiers exportés selon une arborescence lisible :
     <Semestre>/<Matière>/
       cours/<Cours>/{supports/, notes/, notes/assets/, resume.md}
       td-tp/<TD>/{enonces/, corriges/, notes.md}
       examens/<Examen>/{sujets/, corriges/, notes.md}
       complements/<Complément>/{fichiers/, notes.md}
   ============================================================ */
(function (root) {
  "use strict";

  const ARCHIVE_FORMAT = "educmaths-semester-archive";
  const ARCHIVE_VERSION = 1;
  const UTF8_ENC = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  const UTF8_DEC = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;

  /* ---------- CRC32 ---------- */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function toUtf8Bytes(str) {
    const s = String(str ?? "");
    if (UTF8_ENC) return UTF8_ENC.encode(s);
    const out = [];
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xFF);
    return new Uint8Array(out);
  }

  function fromUtf8Bytes(bytes) {
    if (UTF8_DEC) return UTF8_DEC.decode(bytes);
    let out = "";
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function toDosDateTime(date = new Date()) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosTime = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
    const dosDate = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
    return { dosTime, dosDate };
  }

  /* ---------- ZIP Writer (STORE, UTF-8) ---------- */
  function buildZipBytes(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const seen = new Set();

    for (const rawEntry of entries || []) {
      if (!rawEntry || !rawEntry.path) continue;
      let path = String(rawEntry.path).replace(/\\/g, "/").replace(/^\/+/, "");
      if (!path || seen.has(path)) continue;
      seen.add(path);

      const data = rawEntry.data instanceof Uint8Array
        ? rawEntry.data
        : (rawEntry.data instanceof ArrayBuffer ? new Uint8Array(rawEntry.data) : toUtf8Bytes(rawEntry.data));
      const nameBytes = toUtf8Bytes(path);
      const crc = crc32(data);
      const { dosTime, dosDate } = toDosDateTime(rawEntry.date);

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true); // UTF-8
      cv.setUint16(10, 0, true);     // STORE
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      localParts.push(localHeader, data);
      centralParts.push(centralHeader);
      offset += localHeader.length + data.length;
    }

    const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, centralParts.length, true);
    ev.setUint16(10, centralParts.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let cursor = 0;
    for (const p of localParts) { out.set(p, cursor); cursor += p.length; }
    for (const p of centralParts) { out.set(p, cursor); cursor += p.length; }
    out.set(eocd, cursor);
    return out;
  }

  /* ---------- ZIP Reader (STORE + DEFLATE) ---------- */
  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("Ce navigateur ne supporte pas la décompression DEFLATE native.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const res = new Response(ds.readable);
    return new Uint8Array(await res.arrayBuffer());
  }

  async function readZipEntries(zipInput) {
    const bytes = zipInput instanceof Uint8Array
      ? zipInput
      : new Uint8Array(zipInput instanceof ArrayBuffer ? zipInput : await zipInput.arrayBuffer());
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    let eocdOffset = -1;
    const minOff = Math.max(0, bytes.length - 65558);
    for (let i = bytes.length - 22; i >= minOff; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error("Archive ZIP invalide (fin de répertoire introuvable).");

    const entryCount = dv.getUint16(eocdOffset + 10, true);
    const cdOffset = dv.getUint32(eocdOffset + 16, true);
    const entries = new Map();

    let ptr = cdOffset;
    for (let i = 0; i < entryCount; i++) {
      if (dv.getUint32(ptr, true) !== 0x02014b50) break;
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const commentLen = dv.getUint16(ptr + 32, true);
      const localHeaderOff = dv.getUint32(ptr + 42, true);
      const name = fromUtf8Bytes(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (!name || name.endsWith("/")) continue;
      if (dv.getUint32(localHeaderOff, true) !== 0x04034b50) continue;
      const lNameLen = dv.getUint16(localHeaderOff + 26, true);
      const lExtraLen = dv.getUint16(localHeaderOff + 28, true);
      const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
      const rawData = bytes.subarray(dataStart, dataStart + compSize);

      if (method === 0) {
        entries.set(name, rawData.slice());
      } else if (method === 8) {
        entries.set(name, await inflateRaw(rawData));
      } else {
        throw new Error(`Méthode de compression ZIP non supportée (${method}) pour ${name}.`);
      }
    }
    return entries;
  }

  /* ---------- Helpers de nommage lisible ---------- */
  function safeName(value, fallback = "sans-nom") {
    const cleaned = String(value || "")
      .replace(/[\\/:*?"<>|\x00]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+|\.+$/g, "")
      .slice(0, 90);
    return cleaned || fallback;
  }

  function ensureUniquePath(used, desiredPath) {
    if (!used.has(desiredPath)) {
      used.add(desiredPath);
      return desiredPath;
    }
    const dot = desiredPath.lastIndexOf(".");
    const slash = desiredPath.lastIndexOf("/");
    const hasExt = dot > slash;
    const base = hasExt ? desiredPath.slice(0, dot) : desiredPath;
    const ext = hasExt ? desiredPath.slice(dot) : "";
    let idx = 2;
    while (used.has(`${base} (${idx})${ext}`)) idx++;
    const finalPath = `${base} (${idx})${ext}`;
    used.add(finalPath);
    return finalPath;
  }

  function base64ToUint8(b64) {
    const bin = atob(String(b64 || "").replace(/\s+/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function parseItemCourseId(courseId) {
    const m = String(courseId || "").match(/^__item_(td|exam|complement)_(.+)_(primary|correction)__$/);
    if (!m) return null;
    return { type: m[1], itemId: m[2], bucket: m[3] };
  }

  function itemBucketFolder(type, bucket) {
    if (type === "td") return bucket === "correction" ? "corriges" : "enonces";
    if (type === "exam") return bucket === "correction" ? "corriges" : "sujets";
    return "fichiers";
  }

  function itemTypeFolder(type) {
    if (type === "td") return "td-tp";
    if (type === "exam") return "examens";
    return "complements";
  }

  function resolveReadableFilePath(rootDir, subjectMap, row) {
    const subj = subjectMap.get(row.subject_slug) || null;
    const subjDir = safeName(subj?.shortName || subj?.name || row.subject_slug || "General", "General");
    const rel = String(row.rel_path || "");
    const fileName = safeName(rel.split("/").pop() || "fichier", "fichier");

    const parsedItem = parseItemCourseId(row.course_id);
    if (parsedItem) {
      const itemsKey = parsedItem.type === "exam" ? "examItems" : parsedItem.type === "complement" ? "complementItems" : "tdItems";
      const itemObj = (subj?.[itemsKey] || []).find((it) => String(it.id) === parsedItem.itemId);
      const itemDir = safeName(itemObj?.title || parsedItem.itemId, parsedItem.itemId);
      return `${rootDir}/${subjDir}/${itemTypeFolder(parsedItem.type)}/${itemDir}/${itemBucketFolder(parsedItem.type, parsedItem.bucket)}/${fileName}`;
    }

    const course = (subj?.courses || []).find((c) => String(c.id) === String(row.course_id));
    if (course) {
      const courseDir = safeName(course.title || course.id, course.id);
      const isNoteAsset = rel.includes("/assets/");
      const sub = isNoteAsset ? "notes/assets" : "supports";
      return `${rootDir}/${subjDir}/cours/${courseDir}/${sub}/${fileName}`;
    }

    if (rel.includes("/assets/")) {
      return `${rootDir}/${subjDir}/notes/assets/${fileName}`;
    }
    return `${rootDir}/${subjDir}/fichiers/${fileName}`;
  }

  function guessMime(name) {
    const ext = (String(name || "").split(".").pop() || "").toLowerCase();
    const map = {
      pdf: "application/pdf",
      md: "text/markdown",
      txt: "text/plain",
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      svg: "image/svg+xml",
    };
    return map[ext] || "application/octet-stream";
  }

  /* ---------- Export d'archive de semestre (.zip) ---------- */
  async function exportSemesterArchive({ semesterId = null, onProgress = null } = {}) {
    await root.EM_WORKSPACE?.ensureInitialized?.();
    const semesters = root.EM_WORKSPACE ? await root.EM_WORKSPACE.getSemesters() : [];
    const activeSem = root.EM_WORKSPACE ? await root.EM_WORKSPACE.getActiveSemester() : null;
    const sem = (semesterId ? semesters.find((s) => s.id === semesterId) : null) || activeSem || {
      id: semesterId || "s7-2026-2027",
      code: "S7",
      label: "Semestre 7",
      libraryDir: "S7-2026-2027",
    };
    const rootDir = safeName(sem.libraryDir || sem.code || sem.id, "semestre");

    const allSubjects = await root.EM_DB.DB.getAll("subjects");
    const subjects = (allSubjects || []).filter((s) => {
      if (typeof root.EM_DB.subjectBelongsToSemester === "function") {
        return root.EM_DB.subjectBelongsToSemester(s, sem.id);
      }
      return (s.semesterId || "s7-2026-2027") === sem.id;
    });
    const subjectMap = new Map(subjects.map((s) => [s.slug, s]));
    const slugSet = new Set(subjects.map((s) => s.slug));

    const [allProgress, allTests, allAttempts, allFlashcards, allTds] = await Promise.all([
      root.EM_DB.DB.getAll("progress"),
      root.EM_DB.DB.getAll("tests"),
      root.EM_DB.DB.getAll("attempts"),
      root.EM_DB.DB.getAll("flashcards"),
      root.EM_DB.DB.getAll("tds"),
    ]);

    const progressList = (allProgress || []).filter((p) => slugSet.has(p.slug));
    const tests = (allTests || []).filter((t) => slugSet.has(t.slug));
    const attempts = (allAttempts || []).filter((a) => slugSet.has(a.slug));
    const flashcards = (allFlashcards || []).filter((f) => slugSet.has(f.slug));
    const tds = (allTds || []).filter((t) => slugSet.has(t.slug));

    const zipEntries = [];
    const usedPaths = new Set();
    const manifestFiles = [];
    const isCloud = Boolean(root.EM_CLOUD?.isEnabled?.());

    // 1. Notes & résumés organisés par matière / cours / TD / examen / complément
    for (const p of progressList) {
      const subj = subjectMap.get(p.slug);
      if (!subj) continue;
      const subjDir = safeName(subj.shortName || subj.name || p.slug, p.slug);

      const itemMatch = String(p.courseId || "").match(/^(td|exam|complement)::(.+)$/);
      if (itemMatch) {
        const [, type, itemId] = itemMatch;
        if (p.notes && p.notes.trim()) {
          const itemsKey = type === "exam" ? "examItems" : type === "complement" ? "complementItems" : "tdItems";
          const itemObj = (subj[itemsKey] || []).find((it) => String(it.id) === itemId);
          const itemDir = safeName(itemObj?.title || itemId, itemId);
          const notePath = ensureUniquePath(usedPaths, `${rootDir}/${subjDir}/${itemTypeFolder(type)}/${itemDir}/notes.md`);
          zipEntries.push({ path: notePath, data: toUtf8Bytes(p.notes) });
        }
        continue;
      }

      const course = (subj.courses || []).find((c) => String(c.id) === String(p.courseId));
      const courseDir = safeName(course?.title || p.courseId, p.courseId);
      if (p.resume?.text && p.resume.text.trim()) {
        const resumePath = ensureUniquePath(usedPaths, `${rootDir}/${subjDir}/cours/${courseDir}/resume.md`);
        zipEntries.push({ path: resumePath, data: toUtf8Bytes(p.resume.text) });
      }
      if (Array.isArray(p.cloudNotes)) {
        for (const n of p.cloudNotes) {
          if (!n || typeof n.text !== "string") continue;
          const noteTitle = safeName(n.title || n.name || "Note", "Note");
          const fileName = noteTitle.toLowerCase().endsWith(".md") ? noteTitle : `${noteTitle}.md`;
          const notePath = ensureUniquePath(usedPaths, `${rootDir}/${subjDir}/cours/${courseDir}/notes/${fileName}`);
          zipEntries.push({ path: notePath, data: toUtf8Bytes(n.text) });
        }
      }
      if (!isCloud && Array.isArray(p.content?.attachments)) {
        for (const att of p.content.attachments) {
          if (!att?.data) continue;
          const fileName = safeName(att.name || "fichier", "fichier");
          const attPath = ensureUniquePath(usedPaths, `${rootDir}/${subjDir}/cours/${courseDir}/supports/${fileName}`);
          zipEntries.push({ path: attPath, data: base64ToUint8(att.data) });
          manifestFiles.push({
            archivePath: attPath,
            subjectSlug: p.slug,
            courseId: p.courseId,
            category: "attachment",
            fileName,
            mimeType: att.mime || guessMime(fileName),
          });
        }
      }
    }

    // 2. Fichiers Cloud R2 du semestre
    if (isCloud && typeof root.EM_CLOUD.listLibraryFiles === "function") {
      const r2Rows = await root.EM_CLOUD.listLibraryFiles(sem.id).catch(() => []);
      const total = r2Rows.length;
      for (let i = 0; i < total; i++) {
        const row = r2Rows[i];
        if (!row?.r2_key) continue;
        if (typeof onProgress === "function") {
          onProgress({ phase: "download", done: i + 1, total, fileName: String(row.rel_path || "").split("/").pop() || "" });
        }
        try {
          const url = await root.EM_CLOUD.getSignedR2Url(row.r2_key, "get");
          const res = await fetch(url);
          if (!res.ok) continue;
          const data = new Uint8Array(await res.arrayBuffer());
          const archivePath = ensureUniquePath(usedPaths, resolveReadableFilePath(rootDir, subjectMap, row));
          zipEntries.push({ path: archivePath, data });
          manifestFiles.push({
            archivePath,
            oldR2Key: row.r2_key,
            oldRelPath: row.rel_path || "",
            subjectSlug: row.subject_slug || null,
            courseId: row.course_id || null,
            category: row.category || "library",
            fileName: String(row.rel_path || "").split("/").pop() || "fichier",
            mimeType: row.mime_type || guessMime(archivePath),
            sizeBytes: data.length,
          });
        } catch (err) {
          console.warn("Archive : fichier R2 ignoré :", row.rel_path, err?.message || err);
        }
      }
    }

    // 3. Manifest complet pour réimport exact
    const manifest = {
      _format: ARCHIVE_FORMAT,
      _version: ARCHIVE_VERSION,
      exportedAt: new Date().toISOString(),
      sourceMode: isCloud ? "cloud" : "local",
      semester: sem,
      stores: {
        subjects,
        progress: progressList,
        tests,
        attempts,
        flashcards,
        tds,
      },
      files: manifestFiles,
    };
    zipEntries.unshift({
      path: `${rootDir}/archive-manifest.json`,
      data: toUtf8Bytes(JSON.stringify(manifest, null, 2)),
    });

    if (typeof onProgress === "function") onProgress({ phase: "zip", done: zipEntries.length, total: zipEntries.length });
    const zipBytes = buildZipBytes(zipEntries);
    const fileName = `educmaths-archive-${safeName(sem.id, "semestre")}-${new Date().toISOString().slice(0, 10)}.zip`;
    if (typeof document !== "undefined" && typeof Blob !== "undefined") {
      const blob = new Blob([zipBytes], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return { fileName, entryCount: zipEntries.length, fileCount: manifestFiles.length, byteLength: zipBytes.length };
  }

  /* ---------- Import d'archive de semestre (.zip) ---------- */
  async function importSemesterArchive(zipInput, { targetSemesterId = null, onProgress = null } = {}) {
    const entries = await readZipEntries(zipInput);
    const manifestEntry = [...entries.entries()].find(([path]) => path.endsWith("/archive-manifest.json") || path === "archive-manifest.json");
    if (!manifestEntry) {
      throw new Error("Archive invalide : archive-manifest.json introuvable.");
    }
    const manifest = JSON.parse(fromUtf8Bytes(manifestEntry[1]));
    if (manifest?._format !== ARCHIVE_FORMAT || !manifest?.stores) {
      throw new Error("Format d’archive EducMaths non reconnu.");
    }

    const sem = manifest.semester || {};
    const destSemId = targetSemesterId || sem.id || `sem-${Date.now()}`;
    const isCloud = Boolean(root.EM_CLOUD?.isEnabled?.() && root.EM_CLOUD_FILES?.uploadCourseFile);

    // 1. Enregistre le semestre si absent
    if (root.EM_WORKSPACE?.getSemesters && root.EM_WORKSPACE?.addSemester) {
      const existing = await root.EM_WORKSPACE.getSemesters();
      if (!existing.some((s) => s.id === destSemId)) {
        await root.EM_WORKSPACE.addSemester({
          id: destSemId,
          code: sem.code || destSemId.toUpperCase(),
          label: sem.label || sem.code || destSemId,
          cycle: sem.cycle || "",
          academicYear: sem.academicYear || "",
          startDate: sem.startDate || "",
          libraryDir: sem.libraryDir || destSemId,
        });
      }
    }

    // 2. Upload des fichiers binaires vers R2 (cloud) et réécriture des clés r2://
    const keyMap = new Map();
    const files = Array.isArray(manifest.files) ? manifest.files : [];
    if (isCloud) {
      for (let i = 0; i < files.length; i++) {
        const meta = files[i];
        const raw = entries.get(meta.archivePath);
        if (!raw) continue;
        if (typeof onProgress === "function") {
          onProgress({ phase: "upload", done: i + 1, total: files.length, fileName: meta.fileName || "" });
        }
        const blob = new Blob([raw], { type: meta.mimeType || guessMime(meta.fileName) });
        const fileObj = typeof File === "function"
          ? new File([blob], meta.fileName || "fichier", { type: meta.mimeType || guessMime(meta.fileName) })
          : Object.assign(blob, { name: meta.fileName || "fichier" });
        const uploaded = meta.category === "note" && root.EM_CLOUD_FILES.uploadNoteImage
          ? await root.EM_CLOUD_FILES.uploadNoteImage({
              semesterId: destSemId,
              subjectSlug: meta.subjectSlug || "general",
              courseId: meta.courseId || "commun",
              file: fileObj,
            })
          : await root.EM_CLOUD_FILES.uploadCourseFile({
              semesterId: destSemId,
              subjectSlug: meta.subjectSlug || "general",
              courseId: meta.courseId || "commun",
              file: fileObj,
              category: meta.category || "library",
            });
        const newKey = uploaded?.r2Key || uploaded?.r2_key || "";
        if (meta.oldR2Key && newKey) keyMap.set(meta.oldR2Key, newKey);
      }
    }

    const rewriteR2Refs = (str) => {
      if (typeof str !== "string" || !keyMap.size || !str.includes("r2://")) return str;
      let out = str;
      for (const [oldKey, newKey] of keyMap.entries()) {
        out = out.split(`r2://${oldKey}`).join(`r2://${newKey}`);
      }
      return out;
    };

    // 3. Batch import des stores dans EM_DB (IndexedDB + Supabase)
    const changes = [];
    for (const store of ["subjects", "progress", "tests", "attempts", "flashcards", "tds"]) {
      const list = Array.isArray(manifest.stores[store]) ? manifest.stores[store] : [];
      for (const rawItem of list) {
        if (!rawItem || typeof rawItem !== "object") continue;
        const item = JSON.parse(JSON.stringify(rawItem));
        if (store === "subjects") item.semesterId = destSemId;
        if (store === "progress") {
          if (typeof item.notes === "string") item.notes = rewriteR2Refs(item.notes);
          if (Array.isArray(item.cloudNotes)) {
            for (const n of item.cloudNotes) {
              if (typeof n?.text === "string") n.text = rewriteR2Refs(n.text);
            }
          }
          if (typeof item.resume?.text === "string") item.resume.text = rewriteR2Refs(item.resume.text);
        }
        changes.push({ store, value: item });
      }
    }
    if (changes.length) {
      await root.EM_DB.DB.batch(changes);
    }

    return {
      semesterId: destSemId,
      recordCount: changes.length,
      uploadedFiles: keyMap.size,
    };
  }

  root.EM_ARCHIVE = {
    ARCHIVE_FORMAT,
    ARCHIVE_VERSION,
    buildZipBytes,
    readZipEntries,
    crc32,
    safeName,
    resolveReadableFilePath,
    exportSemesterArchive,
    importSemesterArchive,
  };
})(typeof window !== "undefined" ? window : globalThis);
