/* ============================================================
   EducMaths — EV-11 : Gestion des fichiers de cours (Cloud R2
   avec quota 500 Mo par utilisateur + mode local via EM_DB /
   data/attachments/).
   ============================================================ */
(function (root) {
  "use strict";

  const DEFAULT_QUOTA_BYTES = 500 * 1024 * 1024; // 500 Mo (mode cloud)
  const MAX_FILE_BYTES = 50 * 1024 * 1024;       // 50 Mo par fichier
  const ALLOWED_EXTS = [".pdf", ".md", ".txt", ".png", ".jpg", ".jpeg", ".webp", ".svg"];

  function formatBytes(bytes) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024) return `${n} o`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
    return `${(n / (1024 * 1024)).toFixed(2)} Mo`;
  }

  function safeSegment(value, fallback = "general") {
    const cleaned = String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80);
    return cleaned || fallback;
  }

  function getFileExt(name) {
    const base = String(name || "");
    const idx = base.lastIndexOf(".");
    return idx < 0 ? "" : base.slice(idx).toLowerCase();
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function notify(msg) {
    if (typeof root.toast === "function") root.toast(msg);
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const commaIdx = result.indexOf(",");
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error("Lecture du fichier impossible."));
      reader.readAsDataURL(file);
    });
  }

  async function isCloudMode() {
    if (!root.EM_CLOUD?.detectConfig) return false;
    const cfg = await root.EM_CLOUD.detectConfig();
    return Boolean(cfg?.enabled && cfg?.r2Enabled);
  }

  async function getQuota() {
    const usage = await root.EM_CLOUD.getMyStorageUsage();
    const usedBytes = Number(usage?.used_bytes) || 0;
    const quotaBytes = Number(usage?.quota_bytes) || DEFAULT_QUOTA_BYTES;
    const remainingBytes = Math.max(0, quotaBytes - usedBytes);
    const pct = Math.min(100, Math.round((usedBytes / quotaBytes) * 1000) / 10);
    return {
      usedBytes,
      quotaBytes,
      remainingBytes,
      fileCount: Number(usage?.file_count) || 0,
      pct,
    };
  }

  /* ---------- Backend LOCAL (EM_DB -> data/attachments/) ---------- */

  async function listLocalCourseFiles(subjectSlug, courseId) {
    if (!root.EM_DB?.DB) return [];
    const key = `${subjectSlug}::${courseId}`;
    const prog = await root.EM_DB.DB.get("progress", key);
    const list = prog?.content?.attachments;
    return Array.isArray(list) ? list : [];
  }

  async function uploadLocalCourseFile({ subjectSlug, courseId, file }) {
    if (!root.EM_DB?.DB) throw new Error("Base locale indisponible.");
    const ext = getFileExt(file.name);
    if (!ALLOWED_EXTS.includes(ext)) {
      throw new Error(`Format non supporté (${ext || "inconnu"}). Utilise PDF, MD, TXT ou image.`);
    }
    if (file.size > MAX_FILE_BYTES) {
      throw new Error("Fichier trop volumineux (max 50 Mo par fichier).");
    }
    const key = `${subjectSlug}::${courseId}`;
    const existing = (await root.EM_DB.DB.get("progress", key)) || {
      key,
      slug: subjectSlug,
      courseId,
      content: { attachments: [] },
    };
    const content = existing.content && typeof existing.content === "object"
      ? { ...existing.content }
      : {};
    const attachments = Array.isArray(content.attachments) ? [...content.attachments] : [];
    const b64 = await fileToBase64(file);
    attachments.push({
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      mime: file.type || "application/octet-stream",
      size: file.size,
      data: b64,
      addedAt: new Date().toISOString(),
    });
    content.attachments = attachments;
    await root.EM_DB.DB.put("progress", { ...existing, content });
    return attachments[attachments.length - 1];
  }

  async function deleteLocalCourseFile({ subjectSlug, courseId, index }) {
    if (!root.EM_DB?.DB) throw new Error("Base locale indisponible.");
    const key = `${subjectSlug}::${courseId}`;
    const existing = await root.EM_DB.DB.get("progress", key);
    if (!existing?.content?.attachments) return false;
    const attachments = existing.content.attachments.filter((_, i) => i !== index);
    await root.EM_DB.DB.put("progress", {
      ...existing,
      content: { ...existing.content, attachments },
    });
    return true;
  }

  async function openLocalCourseFile(att) {
    if (!att) return;
    if (att.file && typeof att.file === "string") {
      if (root.EM_COMMON?.openLibraryFile) {
        root.EM_COMMON.openLibraryFile(att.file, att.name || undefined);
        return;
      }
      const clean = `/${att.file.replace(/^\/+/, "")}`;
      const win = root.open(clean, "_blank");
      if (win) {
        try { win.opener = null; } catch (_) { /* ignore */ }
      }
      return;
    }
    if (att.data) {
      const name = att.name || "Document";
      const mime = att.mime || "application/octet-stream";
      const kind = mime.startsWith("image/")
        ? "image"
        : mime === "application/pdf"
          ? "pdf"
          : (root.EM_COMMON?.fileKindFromExt?.(name) || "other");
      if (root.EM_DB?.putViewerTransfer) {
        const id = await root.EM_DB.putViewerTransfer({ name, mime, data: att.data });
        const readerUrl = `lecteur.html?${new URLSearchParams({ transferId: id, kind, name }).toString()}`;
        if (root.EM_COMMON?.openInNewTabOrReader) {
          root.EM_COMMON.openInNewTabOrReader(readerUrl, readerUrl);
        } else {
          const win = root.open(readerUrl, "_blank");
          if (win) {
            try { win.opener = null; } catch (_) { /* ignore */ }
          }
        }
        return;
      }
      root.open(`data:${mime};base64,${att.data}`, "_blank", "noopener,noreferrer");
    }
  }

  /* ---------- Backend CLOUD (Cloudflare R2 + Supabase library_files) ---------- */

  /* ---------- Indexation RAG côté client (MD / TXT / PDF) ---------- */

  async function hashChunkText(str) {
    const text = String(str || "");
    if (typeof crypto !== "undefined" && crypto.subtle?.digest && typeof TextEncoder !== "undefined") {
      try {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
      } catch (_) { /* repli */ }
    }
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
  }

  function inferDocKind(courseId, fileName) {
    const cid = String(courseId || "").toLowerCase();
    const base = String(fileName || "").toLowerCase();
    if (/corr/.test(cid) || /corrig|correction/.test(base)) return "correction";
    if (cid.startsWith("td") || /(^|[^a-z])(td|tp)([^a-z]|$)/.test(base)) return "td";
    if (cid.startsWith("complement") || /complement|annexe/.test(base)) return "complement";
    return "cours";
  }

  function splitIntoOverlappingChunks(rawText, { chunkSize = 1400, overlap = 180 } = {}) {
    const text = String(rawText || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!text) return [];
    if (text.length <= chunkSize) return [text];
    const out = [];
    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + chunkSize);
      if (end < text.length) {
        const windowStart = Math.max(start + Math.floor(chunkSize * 0.55), start + 1);
        const paraBreak = text.lastIndexOf("\n\n", end);
        const lineBreak = text.lastIndexOf("\n", end);
        const spaceBreak = text.lastIndexOf(" ", end);
        if (paraBreak >= windowStart) end = paraBreak;
        else if (lineBreak >= windowStart) end = lineBreak;
        else if (spaceBreak >= windowStart) end = spaceBreak;
      }
      const slice = text.slice(start, end).trim();
      if (slice) out.push(slice);
      if (end >= text.length) break;
      const nextStart = Math.max(start + 1, end - overlap);
      start = nextStart;
    }
    return out;
  }

  async function buildRagChunksFromText(rawText, {
    isMarkdown = false,
    page = null,
    startIndex = 0,
    chunkSize = 1400,
    overlap = 180,
    maxChunks = 200,
  } = {}) {
    const normalized = String(rawText || "").replace(/\r\n/g, "\n").trim();
    if (!normalized) return [];
    const sections = [];
    if (isMarkdown) {
      const lines = normalized.split("\n");
      let currentHeading = "";
      let buffer = [];
      const flush = () => {
        const body = buffer.join("\n").trim();
        if (body) sections.push({ heading: currentHeading, body });
        buffer = [];
      };
      for (const line of lines) {
        const m = line.match(/^(#{1,4})\s+(.+?)\s*$/);
        if (m) {
          flush();
          currentHeading = m[2].trim();
          buffer.push(line);
        } else {
          buffer.push(line);
        }
      }
      flush();
    } else {
      sections.push({ heading: "", body: normalized });
    }

    const chunks = [];
    let idx = startIndex;
    for (const sec of sections) {
      const parts = splitIntoOverlappingChunks(sec.body, { chunkSize, overlap });
      for (const part of parts) {
        if (chunks.length >= maxChunks) return chunks;
        chunks.push({
          chunkIndex: idx++,
          page,
          heading: sec.heading || "",
          content: part,
          contentHash: await hashChunkText(part),
        });
      }
    }
    return chunks;
  }

  function decodePdfLiteralString(raw) {
    let out = "";
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === "\\" && i + 1 < raw.length) {
        const next = raw[++i];
        if (next === "n") out += "\n";
        else if (next === "r") out += "\r";
        else if (next === "t") out += "\t";
        else if (next === "b") out += "\b";
        else if (next === "f") out += "\f";
        else if (next === "(" || next === ")" || next === "\\") out += next;
        else if (next >= "0" && next <= "7") {
          let oct = next;
          if (i + 1 < raw.length && raw[i + 1] >= "0" && raw[i + 1] <= "7") oct += raw[++i];
          if (i + 1 < raw.length && raw[i + 1] >= "0" && raw[i + 1] <= "7") oct += raw[++i];
          out += String.fromCharCode(parseInt(oct, 8));
        } else if (next === "\n" || next === "\r") {
          if (next === "\r" && raw[i + 1] === "\n") i++;
        } else {
          out += next;
        }
      } else {
        out += ch;
      }
    }
    return out;
  }

  function decodePdfHexString(hex) {
    const clean = String(hex || "").replace(/[^0-9a-fA-F]/g, "");
    if (!clean) return "";
    const padded = clean.length % 2 === 1 ? clean + "0" : clean;
    const bytes = new Uint8Array(padded.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
    }
    // UTF-16BE BOM (0xFE 0xFF)
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      let s = "";
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      }
      return s;
    }
    let s = "";
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] >= 0x20 || bytes[i] === 0x0a || bytes[i] === 0x09) {
        s += String.fromCharCode(bytes[i]);
      }
    }
    return s;
  }

  function extractTextFromPdfStreamContent(content) {
    const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
    const parts = [];
    let btMatch;
    while ((btMatch = btRe.exec(content))) {
      const block = btMatch[1];
      const pieces = [];
      let i = 0;
      while (i < block.length) {
        const ch = block[i];
        if (ch === "(") {
          let depth = 1;
          let j = i + 1;
          while (j < block.length && depth > 0) {
            if (block[j] === "\\") { j += 2; continue; }
            if (block[j] === "(") depth++;
            else if (block[j] === ")") depth--;
            j++;
          }
          const rawLit = block.slice(i + 1, Math.max(i + 1, j - 1));
          pieces.push(decodePdfLiteralString(rawLit));
          i = j;
          continue;
        }
        if (ch === "<" && block[i + 1] !== "<") {
          const end = block.indexOf(">", i + 1);
          if (end > i) {
            pieces.push(decodePdfHexString(block.slice(i + 1, end)));
            i = end + 1;
            continue;
          }
        }
        if (block[i] === "T" && (block[i + 1] === "*" || block[i + 1] === "d" || block[i + 1] === "D")) {
          pieces.push("\n");
          i += 2;
          continue;
        }
        i++;
      }
      const line = pieces.join(" ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
      if (line) parts.push(line);
    }
    return parts.join("\n").trim();
  }

  async function inflateDeflateBytes(bytes) {
    if (typeof DecompressionStream !== "function") return null;
    for (const fmt of ["deflate", "deflate-raw"]) {
      try {
        const ds = new DecompressionStream(fmt);
        const writer = ds.writable.getWriter();
        writer.write(bytes);
        writer.close();
        const reader = ds.readable.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          total += value.byteLength;
          if (total > 8 * 1024 * 1024) break;
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        return merged;
      } catch (_) { /* tente l'autre format */ }
    }
    return null;
  }

  function bytesToLatin1(bytes) {
    let out = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + step, bytes.length)));
    }
    return out;
  }

  async function extractPdfPagesText(arrayBuffer, { maxPages = 250 } = {}) {
    if (!arrayBuffer || arrayBuffer.byteLength > 20 * 1024 * 1024) return [];
    const bytes = new Uint8Array(arrayBuffer);
    const latin = bytesToLatin1(bytes);
    const streamRe = /<<([\s\S]*?)>>\s*stream\r?\n/g;
    const pages = [];
    let pageNum = 0;
    let m;
    while ((m = streamRe.exec(latin)) && pageNum < maxPages) {
      const dict = m[1];
      const dataStart = m.index + m[0].length;
      const endStreamIdx = latin.indexOf("endstream", dataStart);
      if (endStreamIdx < 0) break;
      let dataEnd = endStreamIdx;
      if (latin[dataEnd - 1] === "\n") dataEnd--;
      if (latin[dataEnd - 1] === "\r") dataEnd--;
      if (dataEnd <= dataStart) continue;
      // Ignore les flux purement images/polices/métadonnées
      if (/\/Subtype\s*\/Image\b|\/Type\s*\/XRef\b|\/Type\s*\/Font/i.test(dict)) continue;

      const rawSlice = bytes.subarray(dataStart, dataEnd);
      let streamStr = "";
      if (/\/FlateDecode\b/i.test(dict)) {
        const inflated = await inflateDeflateBytes(rawSlice);
        if (!inflated) continue;
        streamStr = bytesToLatin1(inflated);
      } else {
        streamStr = bytesToLatin1(rawSlice);
      }

      if (!streamStr.includes("BT") || !streamStr.includes("ET")) continue;
      const text = extractTextFromPdfStreamContent(streamStr);
      if (text && text.length >= 2) {
        pageNum++;
        pages.push({ page: pageNum, text });
      }
      streamRe.lastIndex = endStreamIdx + 9;
    }
    return pages;
  }

  function buildNoteRelPath(subjectSlug, courseId, noteName) {
    const safeSub = safeSegment(subjectSlug || "general", "general");
    const safeCourse = safeSegment(courseId || "commun", "commun");
    const safeNote = safeSegment(noteName || "note.md", "note.md");
    return `notes/${safeSub}/${safeCourse}/${safeNote}`;
  }

  function buildResumeRelPath(subjectSlug, courseId) {
    const safeSub = safeSegment(subjectSlug || "general", "general");
    const safeCourse = safeSegment(courseId || "commun", "commun");
    return `resumes/${safeSub}/${safeCourse}/resume.md`;
  }

  async function maybeAttachGeminiEmbeddings(chunks, { title = "", subjectName = "", apiKey = null } = {}) {
    if (!Array.isArray(chunks) || !chunks.length) return chunks;
    if (!root.EM_RAG?.embedGeminiDocuments) return chunks;
    let key = String(apiKey || "").trim();
    if (!key) {
      try {
        if (root.EM_GEMINI && typeof root.EM_GEMINI.geminiApiKey === "function") {
          key = String((await root.EM_GEMINI.geminiApiKey()) || "").trim();
        }
      } catch (_) { /* optionnel */ }
    }
    if (!key) return chunks;
    const model = root.EM_RAG.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
    try {
      const inputs = chunks.map((c) => {
        const header = subjectName && title ? `${subjectName} — ${title}` : (title || subjectName || "");
        return [header, c.heading || "", c.content || ""].filter(Boolean).join("\n").trim();
      });
      const vectors = await root.EM_RAG.embedGeminiDocuments(inputs, key, { waitForMinute: false });
      return chunks.map((c, idx) => (
        Array.isArray(vectors[idx]) && vectors[idx].length === 768
          ? { ...c, embedding: vectors[idx], embeddingModel: model }
          : c
      ));
    } catch (err) {
      console.warn("EducMaths RAG cloud : embeddings Gemini ignorés à l’indexation :", err?.message || err);
      return chunks;
    }
  }

  async function indexCloudNote({
    semesterId = null,
    subjectSlug = "",
    courseId = "",
    noteName = "",
    title = "",
    text = "",
    skipEmbeddings = false,
  } = {}) {
    if (!root.EM_CLOUD?.upsertRagChunks || !noteName) return 0;
    const sem = semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    const relPath = buildNoteRelPath(subjectSlug, courseId, noteName);
    const cleanText = String(text || "").trim();
    const cleanTitle = String(title || "").trim() || noteName.replace(/\.md$/i, "") || "Note";
    if (!cleanText) {
      await root.EM_CLOUD.deleteRagChunksForFile?.({ semesterId: sem, relPath });
      root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
      return 0;
    }
    let chunks = await buildRagChunksFromText(cleanText, { isMarkdown: true, page: null });
    if (!chunks.length) {
      await root.EM_CLOUD.deleteRagChunksForFile?.({ semesterId: sem, relPath });
      root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
      return 0;
    }
    let subjectName = "";
    try {
      const subj = subjectSlug && root.EM_DB?.getSubject ? await root.EM_DB.getSubject(subjectSlug) : null;
      subjectName = subj?.name || "";
    } catch (_) { /* optionnel */ }
    if (!skipEmbeddings) {
      chunks = await maybeAttachGeminiEmbeddings(chunks, { title: cleanTitle, subjectName });
    }
    const count = await root.EM_CLOUD.upsertRagChunks({
      semesterId: sem,
      subjectSlug: subjectSlug || "",
      subjectName,
      docKind: "note",
      title: cleanTitle,
      relPath,
      chunks,
    });
    root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
    scheduleAutoCloudEmbeddings({ semesterId: sem, delayMs: 1200 });
    return count;
  }

  async function deleteCloudNoteFromRag({ semesterId = null, subjectSlug = "", courseId = "", noteName = "" } = {}) {
    if (!root.EM_CLOUD?.deleteRagChunksForFile || !noteName) return false;
    const sem = semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    const relPath = buildNoteRelPath(subjectSlug, courseId, noteName);
    const ok = await root.EM_CLOUD.deleteRagChunksForFile({ semesterId: sem, relPath });
    root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
    return ok;
  }

  async function indexCloudResume({
    semesterId = null,
    subjectSlug = "",
    courseId = "",
    courseTitle = "",
    text = "",
    skipEmbeddings = false,
  } = {}) {
    if (!root.EM_CLOUD?.upsertRagChunks || !courseId) return 0;
    const sem = semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    const relPath = buildResumeRelPath(subjectSlug, courseId);
    const cleanText = String(text || "").trim();
    if (!cleanText) {
      await root.EM_CLOUD.deleteRagChunksForFile?.({ semesterId: sem, relPath });
      root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
      return 0;
    }
    let chunks = await buildRagChunksFromText(cleanText, { isMarkdown: true, page: null });
    if (!chunks.length) {
      await root.EM_CLOUD.deleteRagChunksForFile?.({ semesterId: sem, relPath });
      root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
      return 0;
    }
    let subjectName = "";
    let effCourseTitle = String(courseTitle || "").trim();
    try {
      const subj = subjectSlug && root.EM_DB?.getSubject ? await root.EM_DB.getSubject(subjectSlug) : null;
      subjectName = subj?.name || "";
      if (!effCourseTitle && subj?.courses) {
        effCourseTitle = subj.courses.find((c) => c.id === courseId)?.title || "";
      }
    } catch (_) { /* optionnel */ }
    const title = effCourseTitle ? `Résumé — ${effCourseTitle}` : "Résumé";
    if (!skipEmbeddings) {
      chunks = await maybeAttachGeminiEmbeddings(chunks, { title, subjectName });
    }
    const count = await root.EM_CLOUD.upsertRagChunks({
      semesterId: sem,
      subjectSlug: subjectSlug || "",
      subjectName,
      docKind: "resume",
      title,
      relPath,
      chunks,
    });
    root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
    scheduleAutoCloudEmbeddings({ semesterId: sem, delayMs: 1200 });
    return count;
  }

  async function computeMissingCloudEmbeddings({
    semesterId = null,
    apiKey = null,
    maxChunks = null,
    onProgress = null,
  } = {}) {
    if (!(await isCloudMode()) && !root.EM_CLOUD?.isEnabled?.()) {
      throw new Error("Vectorisation cloud réservée au mode cloud.");
    }
    if (!root.EM_CLOUD?.listRagChunksMissingEmbedding || !root.EM_CLOUD?.updateRagChunkEmbedding) {
      throw new Error("Adaptateur cloud incomplet pour la vectorisation RAG.");
    }
    if (!root.EM_RAG?.embedGeminiDocuments) {
      throw new Error("Module d’embeddings Gemini indisponible.");
    }
    const sem = semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    const model = root.EM_RAG.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
    let key = String(apiKey || "").trim();
    if (!key && root.EM_GEMINI?.geminiApiKey) {
      key = String((await root.EM_GEMINI.geminiApiKey()) || "").trim();
    }
    if (!key) {
      throw new Error("Configure d’abord une clé API Gemini dans les Réglages pour vectoriser sur le cloud.");
    }

    let quotaStatus = null;
    if (typeof root.EM_RAG.syncQuotaFromSettings === "function") {
      quotaStatus = await root.EM_RAG.syncQuotaFromSettings();
    } else if (typeof root.EM_RAG.getGeminiEmbedQuotaStatus === "function") {
      quotaStatus = root.EM_RAG.getGeminiEmbedQuotaStatus();
    }

    const initialStats = root.EM_CLOUD.getRagEmbeddingModelStats
      ? await root.EM_CLOUD.getRagEmbeddingModelStats(sem, model).catch(() => null)
      : null;
    const dailyCap = quotaStatus ? quotaStatus.dailyRemaining : Infinity;
    const rawTarget = maxChunks !== null && maxChunks !== undefined
      ? Math.min(Number(maxChunks), initialStats?.pendingCount || Number(maxChunks))
      : (initialStats?.pendingCount || 0);
    const totalEstimate = Number.isFinite(dailyCap) ? Math.min(rawTarget, dailyCap) : rawTarget;

    let computed = 0;
    let failed = 0;
    let afterId = 0;
    let errorMsg = null;
    let stoppedByQuota = false;
    let stoppedByTransient = false;
    let quotaReason = null;
    const PAGE_SIZE = 25;

    if (!acquireEmbedLock()) {
      return {
        cloud: true,
        model,
        computed: 0,
        failed: 0,
        remaining: initialStats?.pendingCount ?? 0,
        alreadyRunning: true,
        stoppedByQuota: false,
        stoppedByTransient: false,
        quotaReason: null,
        quota: quotaStatus,
      };
    }

    try {

    if (quotaStatus && quotaStatus.dailyRemaining <= 0) {
      return {
        cloud: true,
        model,
        computed: 0,
        failed: 0,
        remaining: initialStats?.pendingCount ?? 0,
        stoppedByQuota: true,
        quotaReason: "daily",
        quota: quotaStatus,
        error: `Limite quotidienne Gemini atteinte (${quotaStatus.used}/${quotaStatus.dailyLimit} embeddings aujourd’hui). Reprends demain ou via le backend.`,
      };
    }

    while (true) {
      if (root.EM_RAG.getGeminiEmbedQuotaStatus) {
        const curQ = root.EM_RAG.getGeminiEmbedQuotaStatus();
        if (curQ.dailyRemaining <= 0) {
          stoppedByQuota = true;
          quotaReason = "daily";
          errorMsg = `Limite quotidienne Gemini atteinte (${curQ.used}/${curQ.dailyLimit} embeddings aujourd’hui). Reprise automatique demain.`;
          break;
        }
      }
      if (maxChunks !== null && maxChunks !== undefined && computed >= Number(maxChunks)) break;
      const curQuota = root.EM_RAG.getGeminiEmbedQuotaStatus ? root.EM_RAG.getGeminiEmbedQuotaStatus() : null;
      if (curQuota && curQuota.dailyRemaining <= 0) {
        stoppedByQuota = true;
        quotaReason = "daily";
        errorMsg = `Limite quotidienne Gemini atteinte (${curQuota.used}/${curQuota.dailyLimit} embeddings aujourd’hui). Reprends demain ou via le backend.`;
        break;
      }
      let limit = PAGE_SIZE;
      if (maxChunks !== null && maxChunks !== undefined) {
        limit = Math.min(limit, Math.max(1, Number(maxChunks) - computed));
      }
      if (curQuota) {
        limit = Math.min(limit, curQuota.dailyRemaining);
      }
      const rows = await root.EM_CLOUD.listRagChunksMissingEmbedding({
        semesterId: sem,
        model,
        afterId,
        limit,
      });
      if (!rows.length) break;
      afterId = Number(rows[rows.length - 1]?.id) || afterId;

      const texts = rows.map((r) => {
        const header = r.subject_name && r.title ? `${r.subject_name} — ${r.title}` : (r.title || r.subject_name || "");
        return [header, r.heading || "", r.content || ""].filter(Boolean).join("\n").trim();
      });

      let vectors;
      try {
        vectors = await root.EM_RAG.embedGeminiDocuments(texts, key, {
          waitForMinute: true,
          onWait: ({ waitMs, minuteUsed, minuteLimit, dailyUsed, dailyLimit }) => {
            if (typeof onProgress === "function") {
              onProgress({
                phase: "wait",
                waitMs,
                minuteUsed,
                minuteLimit,
                dailyUsed,
                dailyLimit,
                done: computed + failed,
                total: totalEstimate || computed + failed,
                computed,
                failed,
                model,
              });
            }
          },
        });
      } catch (err) {
        errorMsg = err?.message || String(err);
        if (err?.code === "GEMINI_TRANSIENT_ERROR" || err?.status === 503 || err?.status === 500 || err?.status === 502 || err?.status === 504) {
          stoppedByTransient = true;
        } else if (err?.status === 429 || err?.code === "GEMINI_DAILY_QUOTA" || err?.code === "GEMINI_RATE_LIMIT") {
          stoppedByQuota = true;
          quotaReason = err?.code === "GEMINI_DAILY_QUOTA" ? "daily" : "rate_limit";
        }
        break;
      }

      // 1 seul upsert atomique vers Supabase pour tout le lot de 25 (évite de perdre des vecteurs déjà calculés par Gemini)
      const upsertRows = [];
      for (let i = 0; i < rows.length; i++) {
        const vec = vectors[i];
        if (rows[i]?.id && Array.isArray(vec) && vec.length === 768) {
          upsertRows.push({
            chunk_id: rows[i].id,
            semester_id: sem,
            content_hash: String(rows[i].content_hash || ""),
            model,
            dim: 768,
            embedding: vec,
          });
        }
      }

      let savedCount = 0;
      if (upsertRows.length) {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            if (typeof root.EM_CLOUD.upsertRagEmbeddings === "function") {
              savedCount = await root.EM_CLOUD.upsertRagEmbeddings(upsertRows);
            } else {
              const results = await Promise.allSettled(
                upsertRows.map((r) => root.EM_CLOUD.updateRagChunkEmbedding({
                  id: r.chunk_id,
                  contentHash: r.content_hash,
                  semesterId: r.semester_id,
                  embedding: r.embedding,
                  embeddingModel: r.model,
                }))
              );
              savedCount = results.filter((r) => r.status === "fulfilled" && r.value).length;
            }
            break;
          } catch (saveErr) {
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            } else {
              errorMsg = saveErr?.message || String(saveErr);
              stoppedByTransient = true;
            }
          }
        }
      }
      computed += savedCount;
      failed += Math.max(0, rows.length - savedCount);
      renewEmbedLock();

      const postQuota = root.EM_RAG.getGeminiEmbedQuotaStatus ? root.EM_RAG.getGeminiEmbedQuotaStatus() : null;
      if (typeof onProgress === "function") {
        onProgress({
          phase: "progress",
          done: computed + failed,
          total: totalEstimate || computed + failed,
          computed,
          failed,
          dailyUsed: postQuota?.used,
          dailyLimit: postQuota?.dailyLimit,
          model,
        });
      }
      if (stoppedByTransient) break;
    }

    } finally {
      releaseEmbedLock();
    }

    root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
    const finalStats = root.EM_CLOUD.getRagEmbeddingModelStats
      ? await root.EM_CLOUD.getRagEmbeddingModelStats(sem, model).catch(() => null)
      : null;
    const finalQuota = root.EM_RAG.getGeminiEmbedQuotaStatus ? root.EM_RAG.getGeminiEmbedQuotaStatus() : null;

    return {
      cloud: true,
      model,
      computed,
      failed,
      remaining: finalStats?.pendingCount ?? 0,
      stoppedByQuota,
      stoppedByTransient,
      quotaReason,
      quota: finalQuota,
      ...(errorMsg ? { error: errorMsg } : {}),
    };
  }

  /* ---------- Worker automatique d'embeddings Gemini en arrière-plan (Cloud) ---------- */
  const AUTO_EMBED_SETTING_KEY = "em_rag_auto_embed_enabled";
  const EMBED_LOCK_KEY = "em_rag_embed_lock_v1";
  const EMBED_LOCK_TTL_MS = 90 * 1000;
  const _embedTabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  let _autoEmbedTimer = null;
  let _autoEmbedRunning = false;
  let _autoEmbedLastEvent = null;
  let _autoEmbedStopFlag = false;
  let _autoEmbedConsecutiveRateLimits = 0;
  let _autoEmbedConsecutiveTransient = 0;

  function acquireEmbedLock() {
    const now = Date.now();
    try {
      const raw = root.localStorage?.getItem(EMBED_LOCK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.owner !== _embedTabId && (Number(parsed.expiresAt) || 0) > now) {
          return false;
        }
      }
      root.localStorage?.setItem(EMBED_LOCK_KEY, JSON.stringify({
        owner: _embedTabId,
        expiresAt: now + EMBED_LOCK_TTL_MS,
      }));
      // Relecture immédiate pour limiter la fenêtre de course entre 2 onglets
      const check = JSON.parse(root.localStorage?.getItem(EMBED_LOCK_KEY) || "{}");
      return check.owner === _embedTabId;
    } catch (_) {
      return true;
    }
  }

  function renewEmbedLock() {
    try {
      const raw = root.localStorage?.getItem(EMBED_LOCK_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.owner === _embedTabId) {
        root.localStorage?.setItem(EMBED_LOCK_KEY, JSON.stringify({
          owner: _embedTabId,
          expiresAt: Date.now() + EMBED_LOCK_TTL_MS,
        }));
      }
    } catch (_) { /* ignore */ }
  }

  function releaseEmbedLock() {
    try {
      const raw = root.localStorage?.getItem(EMBED_LOCK_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.owner === _embedTabId) {
        root.localStorage?.removeItem(EMBED_LOCK_KEY);
      }
    } catch (_) { /* ignore */ }
  }

  function emitRagEmbedProgress(detail) {
    _autoEmbedLastEvent = detail ? { ...detail, ts: Date.now() } : null;
    if (typeof document === "undefined" || typeof document.dispatchEvent !== "function") return;
    try {
      document.dispatchEvent(new CustomEvent("em:rag-embed-progress", { detail: _autoEmbedLastEvent }));
    } catch (_) { /* ignore */ }
  }

  function isAutoEmbedEnabled() {
    try {
      const raw = root.localStorage?.getItem(AUTO_EMBED_SETTING_KEY);
      if (raw === "0" || raw === "false") return false;
      if (raw === "1" || raw === "true") return true;
    } catch (_) { /* ignore */ }
    return true;
  }

  function setAutoEmbedEnabled(enabled) {
    const val = Boolean(enabled);
    try {
      root.localStorage?.setItem(AUTO_EMBED_SETTING_KEY, val ? "1" : "0");
    } catch (_) { /* ignore */ }
    if (!val) {
      stopAutoCloudEmbeddings();
    } else {
      scheduleAutoCloudEmbeddings({ delayMs: 800 });
    }
    return val;
  }

  function getAutoEmbedState() {
    return {
      enabled: isAutoEmbedEnabled(),
      running: _autoEmbedRunning,
      lastEvent: _autoEmbedLastEvent,
    };
  }

  function stopAutoCloudEmbeddings() {
    _autoEmbedStopFlag = true;
    if (_autoEmbedTimer) {
      clearTimeout(_autoEmbedTimer);
      _autoEmbedTimer = null;
    }
    if (!_autoEmbedRunning) {
      emitRagEmbedProgress({ running: false, phase: "idle" });
    }
  }

  function scheduleAutoCloudEmbeddings({ semesterId = null, delayMs = 2500 } = {}) {
    if (!isAutoEmbedEnabled()) return;
    if (_autoEmbedRunning) return;
    if (_autoEmbedTimer) clearTimeout(_autoEmbedTimer);
    _autoEmbedTimer = setTimeout(() => {
      _autoEmbedTimer = null;
      startAutoCloudEmbeddings({ semesterId }).catch(() => {});
    }, Math.max(200, Number(delayMs) || 2500));
  }

  async function startAutoCloudEmbeddings({ semesterId = null, force = false } = {}) {
    if (_autoEmbedRunning) return { skipped: true, reason: "already_running" };
    if (!force && !isAutoEmbedEnabled()) return { skipped: true, reason: "disabled" };
    if (!(await isCloudMode()) && !root.EM_CLOUD?.isEnabled?.()) {
      return { skipped: true, reason: "local_mode" };
    }
    if (!root.EM_CLOUD?.getSession?.()?.access_token) {
      return { skipped: true, reason: "not_authenticated" };
    }
    let key = "";
    try {
      if (root.EM_GEMINI?.geminiApiKey) key = String((await root.EM_GEMINI.geminiApiKey()) || "").trim();
    } catch (_) { /* ignore */ }
    if (!key) return { skipped: true, reason: "no_api_key" };

    const sem = semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    const model = root.EM_RAG?.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
    const quota = root.EM_RAG?.syncQuotaFromSettings
      ? await root.EM_RAG.syncQuotaFromSettings()
      : root.EM_RAG?.getGeminiEmbedQuotaStatus?.();
    if (quota && (quota.exhausted || quota.dailyRemaining <= 0)) {
      emitRagEmbedProgress({
        running: false,
        phase: "daily_exhausted",
        dailyUsed: quota.used,
        dailyLimit: quota.dailyLimit,
        model,
      });
      return { skipped: true, reason: "daily_quota", quota };
    }

    const stats = root.EM_CLOUD?.getRagEmbeddingModelStats
      ? await root.EM_CLOUD.getRagEmbeddingModelStats(sem, model).catch(() => null)
      : null;
    if (!stats || !(Number(stats.pendingCount) > 0)) {
      emitRagEmbedProgress({ running: false, phase: "complete", remaining: 0, model });
      return { skipped: true, reason: "nothing_pending" };
    }

    _autoEmbedRunning = true;
    _autoEmbedStopFlag = false;
    let totalComputed = 0;
    let totalFailed = 0;
    try {
      while (!_autoEmbedStopFlag) {
        const curQuota = root.EM_RAG?.getGeminiEmbedQuotaStatus?.();
        if (curQuota && (curQuota.exhausted || curQuota.dailyRemaining <= 0)) {
          emitRagEmbedProgress({
            running: false,
            phase: "daily_exhausted",
            computed: totalComputed,
            failed: totalFailed,
            dailyUsed: curQuota.used,
            dailyLimit: curQuota.dailyLimit,
            model,
          });
          break;
        }
        const batchRes = await computeMissingCloudEmbeddings({
          semesterId: sem,
          apiKey: key,
          maxChunks: 100,
          onProgress: (info) => {
            emitRagEmbedProgress({
              running: true,
              ...info,
              computed: totalComputed + (Number(info.computed) || 0),
              failed: totalFailed + (Number(info.failed) || 0),
            });
          },
        });
        totalComputed += Number(batchRes.computed) || 0;
        totalFailed += Number(batchRes.failed) || 0;

        if (batchRes.alreadyRunning) {
          emitRagEmbedProgress({ running: false, phase: "idle" });
          break;
        }

        if (batchRes.stoppedByTransient) {
          // 503 / 500 / réseau : NON comptabilisé dans le quota jour, simple pause courte puis reprise
          _autoEmbedConsecutiveTransient++;
          if (_autoEmbedConsecutiveTransient >= 5) {
            emitRagEmbedProgress({
              running: false,
              phase: "error",
              computed: totalComputed,
              failed: totalFailed,
              remaining: batchRes.remaining,
              dailyUsed: batchRes.quota?.used,
              dailyLimit: batchRes.quota?.dailyLimit,
              error: batchRes.error || "Service Gemini temporairement indisponible (503).",
              model,
            });
            break;
          }
          const waitMs = Math.min(60000, 15000 * _autoEmbedConsecutiveTransient);
          emitRagEmbedProgress({
            running: true,
            phase: "wait",
            waitMs,
            computed: totalComputed,
            failed: totalFailed,
            dailyUsed: batchRes.quota?.used,
            dailyLimit: batchRes.quota?.dailyLimit,
            minuteUsed: batchRes.quota?.minuteUsed,
            minuteLimit: batchRes.quota?.minuteLimit,
            model,
          });
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        _autoEmbedConsecutiveTransient = 0;

        if (batchRes.stoppedByQuota) {
          if (batchRes.quotaReason === "daily") {
            root.EM_RAG?.markGeminiDailyQuotaExhausted?.("daily");
            emitRagEmbedProgress({
              running: false,
              phase: "daily_exhausted",
              computed: totalComputed,
              failed: totalFailed,
              remaining: batchRes.remaining,
              dailyUsed: batchRes.quota?.used,
              dailyLimit: batchRes.quota?.dailyLimit,
              error: batchRes.error,
              model,
            });
            break;
          }
          // 429 RPM/TPM : pause de 65s sans bloquer la journée entière
          _autoEmbedConsecutiveRateLimits++;
          const waitMs = _autoEmbedConsecutiveRateLimits >= 3 ? 180000 : 65000;
          emitRagEmbedProgress({
            running: true,
            phase: "wait",
            waitMs,
            computed: totalComputed,
            failed: totalFailed,
            dailyUsed: batchRes.quota?.used,
            dailyLimit: batchRes.quota?.dailyLimit,
            minuteUsed: batchRes.quota?.minuteUsed,
            minuteLimit: batchRes.quota?.minuteLimit,
            model,
          });
          await new Promise((r) => setTimeout(r, waitMs));
          if (_autoEmbedConsecutiveRateLimits >= 5) {
            emitRagEmbedProgress({
              running: false,
              phase: "error",
              computed: totalComputed,
              failed: totalFailed,
              remaining: batchRes.remaining,
              dailyUsed: batchRes.quota?.used,
              dailyLimit: batchRes.quota?.dailyLimit,
              error: "Quota Gemini RPM/TPM saturé — pause temporaire.",
              model,
            });
            break;
          }
          continue;
        }

        _autoEmbedConsecutiveRateLimits = 0;
        if (batchRes.error || !(Number(batchRes.remaining) > 0)) {
          emitRagEmbedProgress({
            running: false,
            phase: batchRes.error ? "error" : "complete",
            computed: totalComputed,
            failed: totalFailed,
            remaining: batchRes.remaining,
            dailyUsed: batchRes.quota?.used,
            dailyLimit: batchRes.quota?.dailyLimit,
            error: batchRes.error || "",
            model,
          });
          break;
        }
        // Petite respiration entre séries de 100
        await new Promise((r) => setTimeout(r, 800));
      }
      return { ok: true, computed: totalComputed, failed: totalFailed };
    } finally {
      _autoEmbedRunning = false;
    }
  }

  async function indexUploadedFileIntoRag({ semesterId, subjectSlug, courseId, relPath, file }) {
    if (!root.EM_CLOUD?.upsertRagChunks || !file) return 0;
    const ext = getFileExt(file.name);
    if (![".md", ".txt", ".pdf"].includes(ext)) return 0;

    let chunks = [];
    if (ext === ".md" || ext === ".txt") {
      const text = await file.text();
      chunks = await buildRagChunksFromText(text, { isMarkdown: ext === ".md", page: null });
    } else if (ext === ".pdf") {
      const buf = await file.arrayBuffer();
      const pages = await extractPdfPagesText(buf);
      let idx = 0;
      for (const p of pages) {
        if (chunks.length >= 200) break;
        const pageChunks = await buildRagChunksFromText(p.text, {
          isMarkdown: false,
          page: p.page,
          startIndex: idx,
          maxChunks: 200 - chunks.length,
        });
        chunks.push(...pageChunks);
        idx += pageChunks.length;
      }
    }

    if (!chunks.length) return 0;

    let subjectName = "";
    try {
      const subj = subjectSlug && root.EM_DB?.getSubject ? await root.EM_DB.getSubject(subjectSlug) : null;
      subjectName = subj?.name || "";
    } catch (_) { /* optionnel */ }

    const title = String(file.name || relPath.split("/").pop() || "").replace(/\.[^.]+$/, "") || file.name;
    chunks = await maybeAttachGeminiEmbeddings(chunks, { title, subjectName });
    const count = await root.EM_CLOUD.upsertRagChunks({
      semesterId,
      subjectSlug: subjectSlug || "",
      subjectName,
      docKind: inferDocKind(courseId, file.name),
      title,
      relPath,
      chunks,
    });
    root.EM_RAG?.invalidateCloudEmbeddingStats?.(semesterId);
    scheduleAutoCloudEmbeddings({ semesterId, delayMs: 1200 });
    return count;
  }

  async function reindexAllCloudFiles({ semesterId = null, force = false, onProgress = null } = {}) {
    if (!(await isCloudMode())) {
      throw new Error("Réindexation navigateur réservée au mode cloud.");
    }
    const sem = semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    const allFiles = await root.EM_CLOUD.listLibraryFiles(sem);
    const indexable = (Array.isArray(allFiles) ? allFiles : []).filter((row) => {
      const ext = getFileExt(row?.rel_path || row?.r2_key || "");
      return [".md", ".txt", ".pdf"].includes(ext) && row?.r2_key && row?.rel_path;
    });
    const existingPaths = !force && root.EM_CLOUD.listIndexedRagPaths
      ? await root.EM_CLOUD.listIndexedRagPaths(sem).catch(() => new Set())
      : new Set();
    // Normalise les chemins déjà indexés (les chunks migrés depuis le local portent
    // parfois le préfixe du dossier du semestre, ex. "S7-2026-2027/RO/notes/foo.md"
    // alors que library_files stocke "RO/notes/foo.md").
    const libDir = String(root.EM_WORKSPACE?.getActiveSemesterSync?.()?.libraryDir || "").replace(/^\/+|\/+$/g, "");
    const normalizeRel = (p) => {
      const clean = String(p || "").replace(/^\/+/, "").replace(/\\/g, "/");
      if (libDir && clean.toLowerCase().startsWith(libDir.toLowerCase() + "/")) {
        return clean.slice(libDir.length + 1).toLowerCase();
      }
      return clean.toLowerCase();
    };
    const existingNormalized = new Set();
    for (const p of existingPaths) {
      existingNormalized.add(String(p || "").toLowerCase());
      existingNormalized.add(normalizeRel(p));
    }

    let indexed = 0;
    let skipped = 0;
    let failed = 0;
    let notesIndexed = 0;
    let resumesIndexed = 0;
    let totalChunks = 0;
    const total = indexable.length;

    for (let i = 0; i < total; i++) {
      const row = indexable[i];
      const fileName = String(row.rel_path || "").split("/").pop() || row.rel_path;
      const rowNorm = normalizeRel(row.rel_path);
      if (!force && (existingPaths.has(row.rel_path) || existingNormalized.has(rowNorm))) {
        skipped++;
        if (typeof onProgress === "function") {
          onProgress({ done: i + 1, total, fileName, indexed, skipped, failed, totalChunks });
        }
        continue;
      }
      if (typeof onProgress === "function") {
        onProgress({ done: i, total, fileName, indexed, skipped, failed, totalChunks });
      }
      try {
        const getUrl = await root.EM_CLOUD.getSignedR2Url(row.r2_key, "get");
        const fetchRes = await fetch(getUrl);
        if (!fetchRes.ok) throw new Error(`HTTP ${fetchRes.status}`);
        const blob = await fetchRes.blob();
        const fileObj = {
          name: fileName,
          size: blob.size,
          type: blob.type || row.mime_type || "application/octet-stream",
          text: () => blob.text(),
          arrayBuffer: () => blob.arrayBuffer(),
        };
        const count = await indexUploadedFileIntoRag({
          semesterId: row.semester_id || sem,
          subjectSlug: row.subject_slug || "",
          courseId: row.course_id || "",
          relPath: row.rel_path,
          file: fileObj,
        });
        if (count > 0) {
          indexed++;
          totalChunks += count;
        } else {
          skipped++;
        }
      } catch (err) {
        failed++;
        console.warn(`EducMaths RAG cloud : échec sur ${row.rel_path}`, err?.message || err);
      }
      if (typeof onProgress === "function") {
        onProgress({ done: i + 1, total, fileName, indexed, skipped, failed, totalChunks });
      }
    }

    // Indexe aussi les notes cloud (progress.cloudNotes) et résumés (progress.resume.text)
    if (root.EM_DB?.DB?.getAll) {
      try {
        const [allProgress, semSubjects] = await Promise.all([
          root.EM_DB.DB.getAll("progress").catch(() => []),
          root.EM_DB.getAllSubjects?.().catch(() => []) || Promise.resolve([]),
        ]);
        const subjectMap = new Map(
          (Array.isArray(semSubjects) ? semSubjects : [])
            .filter((s) => s?.slug)
            .map((s) => [s.slug, s])
        );
        for (const rec of Array.isArray(allProgress) ? allProgress : []) {
          const slug = rec?.slug || "";
          const courseId = rec?.courseId || "";
          if (!slug || !courseId) continue;
          if (subjectMap.size > 0 && !subjectMap.has(slug)) continue;
          const subj = subjectMap.get(slug);
          const courseTitle = subj?.courses?.find((c) => c.id === courseId)?.title || "";

          if (Array.isArray(rec?.cloudNotes)) {
            for (const note of rec.cloudNotes) {
              if (!note?.name || !String(note.text || "").trim()) continue;
              const noteRel = buildNoteRelPath(slug, courseId, note.name);
              if (!force && (existingPaths.has(noteRel) || existingNormalized.has(normalizeRel(noteRel)))) {
                skipped++;
                continue;
              }
              try {
                const count = await indexCloudNote({
                  semesterId: sem,
                  subjectSlug: slug,
                  courseId,
                  noteName: note.name,
                  title: note.title || "",
                  text: note.text,
                });
                if (count > 0) {
                  notesIndexed++;
                  indexed++;
                  totalChunks += count;
                }
              } catch (err) {
                failed++;
                console.warn(`EducMaths RAG cloud : échec note ${noteRel}`, err?.message || err);
              }
            }
          }

          const resumeText = typeof rec?.resume?.text === "string" ? rec.resume.text.trim() : "";
          if (resumeText) {
            const resRel = buildResumeRelPath(slug, courseId);
            if (!force && (existingPaths.has(resRel) || existingNormalized.has(normalizeRel(resRel)))) {
              skipped++;
            } else {
              try {
                const count = await indexCloudResume({
                  semesterId: sem,
                  subjectSlug: slug,
                  courseId,
                  courseTitle,
                  text: resumeText,
                });
                if (count > 0) {
                  resumesIndexed++;
                  indexed++;
                  totalChunks += count;
                }
              } catch (err) {
                failed++;
                console.warn(`EducMaths RAG cloud : échec résumé ${resRel}`, err?.message || err);
              }
            }
          }
        }
      } catch (err) {
        console.warn("EducMaths RAG cloud : scan notes/résumés ignoré :", err?.message || err);
      }
    }

    root.EM_RAG?.invalidateCloudEmbeddingStats?.(sem);
    scheduleAutoCloudEmbeddings({ semesterId: sem, delayMs: 1200 });
    return {
      cloud: true,
      sync: { indexed, skipped, failed, notesIndexed, resumesIndexed, totalChunks, totalFiles: total },
    };
  }

  async function uploadCourseFile({ semesterId, subjectSlug, courseId, file, category = "library" }) {
    if (!(await isCloudMode())) {
      return uploadLocalCourseFile({ subjectSlug, courseId, file });
    }
    const session = root.EM_CLOUD.getSession();
    if (!session?.user?.id) throw new Error("Session cloud requise.");
    if (!file) throw new Error("Aucun fichier sélectionné.");

    const ext = getFileExt(file.name);
    if (!ALLOWED_EXTS.includes(ext)) {
      throw new Error(`Format non supporté (${ext || "inconnu"}). Utilise PDF, MD, TXT ou image.`);
    }
    if (file.size > MAX_FILE_BYTES) {
      throw new Error("Fichier trop volumineux (max 50 Mo par fichier).");
    }

    const quota = await getQuota();
    if (quota.usedBytes + file.size > quota.quotaBytes) {
      throw new Error(
        `Espace insuffisant (${formatBytes(quota.remainingBytes)} restants sur ${formatBytes(quota.quotaBytes)}).`
      );
    }

    const safeSem = safeSegment(semesterId || "s7-2026-2027", "s7-2026-2027");
    const safeSub = safeSegment(subjectSlug || "general", "general");
    const safeCourse = safeSegment(courseId || "commun", "commun");
    const safeName = safeSegment(file.name, "fichier" + ext);
    const relPath = `courses/${safeSub}/${safeCourse}/${safeName}`;
    const r2Key = `users/${session.user.id}/${safeSem}/${relPath}`;
    const mimeType = file.type || "application/octet-stream";

    const putUrl = await root.EM_CLOUD.getSignedR2Url(r2Key, "put", {
      sizeBytes: file.size,
      mimeType,
    });

    const putRes = await fetch(putUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(`Upload R2 refusé (HTTP ${putRes.status}).`);
    }

    const row = await root.EM_CLOUD.registerLibraryFile({
      semesterId: safeSem,
      subjectSlug: subjectSlug || null,
      courseId: courseId || null,
      relPath,
      r2Key,
      mimeType,
      sizeBytes: file.size,
      category,
    });

    // Indexation RAG automatique (best-effort : ne bloque jamais l'upload en cas d'erreur)
    let indexedChunks = 0;
    try {
      indexedChunks = await indexUploadedFileIntoRag({
        semesterId: safeSem,
        subjectSlug: subjectSlug || "",
        courseId: courseId || "",
        relPath,
        file,
      });
    } catch (ragErr) {
      console.warn("EducMaths RAG auto-indexation ignorée :", ragErr?.message || ragErr);
    }

    return row && typeof row === "object" ? { ...row, indexedChunks } : row;
  }

  async function replaceSourceFile({
    r2Key = "",
    relPath = "",
    semesterId = "",
    subjectSlug = "",
    courseId = "",
    file,
    oldSizeBytes = 0,
    category = "library",
  }) {
    if (!(await isCloudMode())) {
      throw new Error("Remplacement cloud indisponible hors mode cloud.");
    }
    const session = root.EM_CLOUD.getSession();
    if (!session?.user?.id) throw new Error("Session cloud requise.");
    if (!file) throw new Error("Aucun fichier sélectionné.");

    const targetPath = String(relPath || r2Key || "").trim();
    const targetExt = getFileExt(targetPath);
    const newExt = getFileExt(file.name);
    const equiv = (e) => (e === ".jpg" ? ".jpeg" : e);
    if (targetExt && newExt && equiv(newExt) !== equiv(targetExt)) {
      throw new Error(`Extension incompatible : attendu « ${targetExt} », reçu « ${newExt} ».`);
    }
    if (!ALLOWED_EXTS.includes(targetExt || newExt)) {
      throw new Error(`Format non supporté (${newExt || targetExt || "inconnu"}).`);
    }
    if (file.size === 0) {
      throw new Error("Le fichier de remplacement est vide.");
    }
    if (file.size > MAX_FILE_BYTES) {
      throw new Error("Fichier trop volumineux (max 50 Mo par fichier).");
    }

    const safeSem = safeSegment(semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027", "s7-2026-2027");
    let effRel = String(relPath || "").replace(/^\/+/, "").replace(/\\/g, "/");
    let effR2Key = String(r2Key || "").trim();
    if (effR2Key) {
      const m = effR2Key.match(/^users\/[^/]+\/([^/]+)\/(.+)$/);
      if (m && !effRel) effRel = m[2];
    } else if (effRel) {
      effR2Key = `users/${session.user.id}/${safeSem}/${effRel}`;
    }
    if (!effR2Key || !effRel) {
      throw new Error("Emplacement source cloud introuvable.");
    }

    const delta = Math.max(0, file.size - Math.max(0, Number(oldSizeBytes) || 0));
    if (delta > 0) {
      const quota = await getQuota();
      if (delta > quota.remainingBytes) {
        throw new Error(
          `Espace insuffisant (${formatBytes(quota.remainingBytes)} restants sur ${formatBytes(quota.quotaBytes)}).`
        );
      }
    }

    const mimeType = file.type || (targetExt === ".pdf" ? "application/pdf" : "application/octet-stream");
    const putUrl = await root.EM_CLOUD.getSignedR2Url(effR2Key, "put", {
      sizeBytes: file.size,
      mimeType,
    });
    const putRes = await fetch(putUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(`Upload R2 refusé (HTTP ${putRes.status}).`);
    }
    _signedGetCache.delete(effR2Key);

    let row = null;
    if (typeof root.EM_CLOUD?.updateLibraryFileMetadata === "function") {
      row = await root.EM_CLOUD.updateLibraryFileMetadata({
        r2Key: effR2Key,
        mimeType,
        sizeBytes: file.size,
      });
    }
    if (!row) {
      row = await root.EM_CLOUD.registerLibraryFile({
        semesterId: safeSem,
        subjectSlug: subjectSlug || null,
        courseId: courseId || null,
        relPath: effRel,
        r2Key: effR2Key,
        mimeType,
        sizeBytes: file.size,
        category,
      });
    }

    if (root.EM_READER_CACHE?.putFile) {
      const cacheKey = root.EM_READER_CACHE.buildDocKey({ r2Key: effR2Key });
      const version = root.EM_READER_CACHE.buildVersionTag(row || { size_bytes: file.size });
      root.EM_READER_CACHE.putFile(cacheKey, { blob: file, mimeType, version }).catch(() => {});
    }

    const effSubjectSlug = row?.subject_slug || subjectSlug || "";
    const effCourseId = row?.course_id || courseId || "";
    let indexedChunks = 0;
    let ragError = null;
    const isIndexable = [".md", ".txt", ".pdf"].includes(targetExt || newExt);
    if (isIndexable) {
      try {
        indexedChunks = await indexUploadedFileIntoRag({
          semesterId: safeSem,
          subjectSlug: effSubjectSlug,
          courseId: effCourseId,
          relPath: effRel,
          file,
        });
      } catch (ragErr) {
        ragError = ragErr?.message || String(ragErr);
        console.warn("EducMaths RAG réindexation cloud ignorée :", ragError);
      }
    }

    return {
      ok: true,
      file: effRel,
      r2Key: effR2Key,
      size: file.size,
      oldSize: Number(oldSizeBytes) || 0,
      row,
      rag: {
        supported: isIndexable,
        indexed: isIndexable && !ragError && indexedChunks > 0,
        chunkCount: indexedChunks,
        ...(ragError ? { error: ragError } : {}),
      },
    };
  }

  function promptReplaceSourceFile({
    relPath = "",
    r2Key = "",
    semesterId = "",
    subjectSlug = "",
    courseId = "",
    label = "",
    oldSizeBytes = 0,
    onDone = null,
    buttonEl = null,
  } = {}) {
    if (typeof document === "undefined") return;
    const targetName = String(label || relPath || r2Key || "").trim();
    const ext = getFileExt(targetName || relPath || r2Key);
    const input = document.createElement("input");
    input.type = "file";
    input.style.display = "none";
    if (ext) input.accept = ext;
    document.body.appendChild(input);

    const cleanup = () => {
      try { input.remove(); } catch (_) { /* ignore */ }
    };

    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      cleanup();
      if (!file) return;
      const newExt = getFileExt(file.name);
      const equiv = (e) => (e === ".jpg" ? ".jpeg" : e);
      if (ext && newExt && equiv(newExt) !== equiv(ext)) {
        notify(`⚠️ Extension incompatible : attendu ${ext}, reçu ${newExt}.`);
        return;
      }
      if (file.size === 0) {
        notify("⚠️ Le fichier sélectionné est vide.");
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        notify("⚠️ Fichier trop volumineux (max 50 Mo).");
        return;
      }
      const sizeInfo = oldSizeBytes > 0
        ? `\nTaille : ${formatBytes(oldSizeBytes)} → ${formatBytes(file.size)}`
        : `\nTaille : ${formatBytes(file.size)}`;
      if (!confirm(
        `Remplacer « ${targetName || relPath || r2Key} » par « ${file.name} » ?${sizeInfo}\n\n` +
        `Le fichier d’origine sera écrasé de façon atomique et réindexé automatiquement dans le RAG et la recherche.`
      )) {
        return;
      }
      const prevHtml = buttonEl ? buttonEl.innerHTML : "";
      if (buttonEl) {
        buttonEl.disabled = true;
        buttonEl.textContent = "…";
      }
      try {
        const res = await root.EM_DB.replaceSourceFile({
          relPath,
          r2Key,
          semesterId,
          slug: subjectSlug,
          courseId,
          file,
          oldSizeBytes,
        });
        const rag = res?.rag;
        if (rag?.error) {
          notify(`Source remplacée ⚠️ (erreur RAG : ${rag.error})`);
        } else if (rag?.indexed) {
          const embNote = rag.embeddingStarted ? ", vectorisation en cours" : "";
          notify(`Source remplacée et réindexée ✅ (${rag.chunkCount} extrait${rag.chunkCount > 1 ? "s" : ""}${embNote})`);
        } else {
          notify("Source remplacée et réindexée ✅");
        }
        if (typeof onDone === "function") await onDone(res);
      } catch (err) {
        notify(`⚠️ ${err?.message || "Remplacement impossible."}`);
      } finally {
        if (buttonEl) {
          buttonEl.disabled = false;
          buttonEl.innerHTML = prevHtml || "🔄";
        }
      }
    });
    input.addEventListener("cancel", cleanup);
    input.click();
  }

  /* ---------- Images de notes directement sur R2 (EV-28 : zéro base64 en Postgres) ---------- */
  const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".svg"];
  const _signedGetCache = new Map(); // r2Key -> { url, expiresAt }

  function guessImageExtFromMime(mime) {
    const m = String(mime || "").toLowerCase();
    if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
    if (m.includes("webp")) return ".webp";
    if (m.includes("svg")) return ".svg";
    return ".png";
  }

  async function uploadNoteImage({ semesterId, subjectSlug, courseId, file }) {
    const session = root.EM_CLOUD?.getSession?.();
    if (!session?.user?.id) throw new Error("Session cloud requise.");
    if (!file) throw new Error("Aucune image sélectionnée.");

    const origName = String(file.name || `image${guessImageExtFromMime(file.type)}`);
    let ext = getFileExt(origName);
    if (!IMAGE_EXTS.includes(ext)) {
      if (String(file.type || "").startsWith("image/")) {
        ext = guessImageExtFromMime(file.type);
      } else {
        throw new Error(`Format d’image non supporté (${ext || "inconnu"}). Utilise PNG, JPG, WEBP ou SVG.`);
      }
    }
    const basePart = origName.replace(/\.[^.]+$/, "");
    const uniqueName = `${safeSegment(basePart, "image")}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}${ext}`;
    const safeSem = safeSegment(semesterId || "s7-2026-2027", "s7-2026-2027");
    const safeSub = safeSegment(subjectSlug || "general", "general");
    const safeCourse = safeSegment(courseId || "commun", "commun");
    const relPath = `courses/${safeSub}/${safeCourse}/assets/${uniqueName}`;
    const r2Key = `users/${session.user.id}/${safeSem}/${relPath}`;
    const mimeType = file.type || (ext === ".jpg" ? "image/jpeg" : ext === ".svg" ? "image/svg+xml" : `image/${ext.slice(1)}`);

    if (file.size > MAX_FILE_BYTES) {
      throw new Error("Image trop volumineuse (max 50 Mo).");
    }
    const quota = await getQuota();
    if (quota.usedBytes + file.size > quota.quotaBytes) {
      throw new Error(
        `Espace insuffisant (${formatBytes(quota.remainingBytes)} restants sur ${formatBytes(quota.quotaBytes)}).`
      );
    }

    const putUrl = await root.EM_CLOUD.getSignedR2Url(r2Key, "put", {
      sizeBytes: file.size,
      mimeType,
    });
    const putRes = await fetch(putUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(`Upload image R2 refusé (HTTP ${putRes.status}).`);
    }

    await root.EM_CLOUD.registerLibraryFile({
      semesterId: safeSem,
      subjectSlug: subjectSlug || null,
      courseId: courseId || null,
      relPath,
      r2Key,
      mimeType,
      sizeBytes: file.size,
      category: "note",
    });

    return {
      ok: true,
      url: `r2://${r2Key}`,
      r2Key,
      relPath,
      name: uniqueName,
      size: file.size,
    };
  }

  async function resolveSignedR2GetUrl(r2Key) {
    if (!r2Key || !root.EM_CLOUD?.getSignedR2Url) return "";
    const cached = _signedGetCache.get(r2Key);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
    const url = await root.EM_CLOUD.getSignedR2Url(r2Key, "get");
    if (url) {
      _signedGetCache.set(r2Key, { url, expiresAt: Date.now() + 20 * 60 * 1000 });
    }
    return url;
  }

  function hydrateR2Images(container) {
    if (!container || typeof container.querySelectorAll !== "function") return;
    if (!root.EM_CLOUD?.isEnabled?.()) return;
    const imgs = container.querySelectorAll("img[data-r2-key]");
    imgs.forEach((img) => {
      const r2Key = img.getAttribute("data-r2-key");
      if (!r2Key || img.dataset.r2Hydrated === "1") return;
      img.dataset.r2Hydrated = "1";
      resolveSignedR2GetUrl(r2Key)
        .then((url) => { if (url) img.src = url; })
        .catch(() => { img.alt = `${img.alt || "Image"} (indisponible)`; });
    });
  }

  function dataUrlToFile(dataUrl, fallbackBase = "image") {
    const m = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!m) return null;
    const mime = m[1].toLowerCase();
    const b64 = m[2].replace(/\s+/g, "");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const ext = guessImageExtFromMime(mime);
    const blob = new Blob([bytes], { type: mime });
    return typeof File === "function"
      ? new File([blob], `${fallbackBase}${ext}`, { type: mime })
      : Object.assign(blob, { name: `${fallbackBase}${ext}` });
  }

  async function migrateBase64NoteImagesToR2({ semesterId = null, onProgress = null } = {}) {
    if (!(await isCloudMode())) {
      throw new Error("Disponible uniquement en mode cloud (R2 activé).");
    }
    const sem = semesterId || root.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    const allProgress = await root.EM_DB.DB.getAll("progress");
    const dataImgRe = /!\[([^\]]*)\]\((data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+)\)/g;
    let migratedImages = 0;
    let updatedRecords = 0;

    for (const rec of allProgress || []) {
      let changed = false;
      const slug = rec?.slug || "general";
      const courseId = rec?.courseId || "commun";

      const replaceInText = async (text) => {
        if (typeof text !== "string" || !text.includes("data:image/")) return text;
        const matches = [...text.matchAll(dataImgRe)];
        if (!matches.length) return text;
        let next = text;
        for (const m of matches) {
          const file = dataUrlToFile(m[2], safeSegment(m[1] || "note-img", "note-img"));
          if (!file) continue;
          const uploaded = await uploadNoteImage({ semesterId: sem, subjectSlug: slug, courseId, file });
          next = next.replace(m[0], `![${m[1]}](${uploaded.url})`);
          migratedImages++;
          changed = true;
          if (typeof onProgress === "function") onProgress({ migratedImages, updatedRecords });
        }
        return next;
      };

      if (typeof rec?.notes === "string") {
        rec.notes = await replaceInText(rec.notes);
      }
      if (Array.isArray(rec?.cloudNotes)) {
        for (const n of rec.cloudNotes) {
          if (typeof n?.text === "string") {
            n.text = await replaceInText(n.text);
          }
        }
      }
      if (changed) {
        await root.EM_DB.DB.put("progress", rec);
        updatedRecords++;
      }
    }
    return { migratedImages, updatedRecords };
  }

  function readerUrlForRow(row) {
    if (!row) return "";
    if (row.kind === "library") {
      return root.EM_COMMON?.resolveLibraryOpenUrl
        ? root.EM_COMMON.resolveLibraryOpenUrl(row.filePath, row.label)
        : row.filePath;
    }
    const r2Key = row.kind === "official-r2" ? row.r2_key : row.raw?.r2_key;
    if (r2Key) {
      const name = String(row.raw?.rel_path || row.label || "").split("/").pop() || "Document";
      const ext = getFileExt(name);
      const kind = ext === ".pdf"
        ? "pdf"
        : [".png", ".jpg", ".jpeg", ".webp", ".svg"].includes(ext)
          ? "image"
          : [".md", ".txt"].includes(ext)
            ? "text"
            : "other";
      if (root.EM_COMMON?.buildReaderUrlForR2Key) {
        return root.EM_COMMON.buildReaderUrlForR2Key(r2Key, {
          kind,
          name,
          slug: row.raw?.subject_slug || "",
          courseId: row.raw?.course_id || "",
        });
      }
      const params = new URLSearchParams({ r2: r2Key, kind, name });
      if (row.raw?.subject_slug) params.set("slug", row.raw.subject_slug);
      if (row.raw?.course_id) params.set("cid", row.raw.course_id);
      return `lecteur.html?${params.toString()}`;
    }
    if (row.raw?.file && typeof row.raw.file === "string") {
      return root.EM_COMMON?.resolveLibraryOpenUrl
        ? root.EM_COMMON.resolveLibraryOpenUrl(row.raw.file, row.label)
        : `/${row.raw.file.replace(/^\/+/, "")}`;
    }
    return "";
  }

  async function openCourseFile(fileRow) {
    if (!fileRow?.r2_key) {
      await openLocalCourseFile(fileRow);
      return;
    }
    const readerUrl = readerUrlForRow({ kind: "cloud", raw: fileRow });
    if (root.EM_COMMON?.openInNewTabOrReader) {
      root.EM_COMMON.openInNewTabOrReader(readerUrl, readerUrl);
      return;
    }
    const win = root.open(readerUrl, "_blank");
    if (win) {
      try { win.opener = null; } catch (_) { /* ignore */ }
    }
  }

  async function deleteCourseFile(fileRow) {
    if (!fileRow?.id || !fileRow?.r2_key) throw new Error("Fichier invalide.");
    const delUrl = await root.EM_CLOUD.getSignedR2Url(fileRow.r2_key, "delete");
    const delRes = await fetch(delUrl, { method: "DELETE" });
    if (!delRes.ok && delRes.status !== 404) {
      throw new Error(`Suppression R2 échouée (HTTP ${delRes.status}).`);
    }
    await root.EM_CLOUD.deleteLibraryFileRow(fileRow.id);
    if (root.EM_READER_CACHE?.deleteFile && fileRow.r2_key) {
      const cacheKey = root.EM_READER_CACHE.buildDocKey({ r2Key: fileRow.r2_key });
      root.EM_READER_CACHE.deleteFile(cacheKey).catch(() => {});
      root.EM_READER_CACHE.clearPosition?.(cacheKey);
    }
    if (fileRow.rel_path && root.EM_CLOUD.deleteRagChunksForFile) {
      try {
        await root.EM_CLOUD.deleteRagChunksForFile({
          semesterId: fileRow.semester_id || null,
          relPath: fileRow.rel_path,
        });
      } catch (_) { /* best-effort */ }
    }
    return true;
  }

  function renderQuotaBarHtml(quota) {
    const color = quota.pct >= 90 ? "#ef4444" : quota.pct >= 75 ? "#f59e0b" : "#2563eb";
    return `
      <div style="margin-top:8px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:4px;">
          <span>${formatBytes(quota.usedBytes)} / ${formatBytes(quota.quotaBytes)} (${quota.fileCount} fichier${quota.fileCount > 1 ? "s" : ""})</span>
          <span>${quota.pct} %</span>
        </div>
        <div style="height:8px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden;">
          <div style="height:100%;width:${quota.pct}%;background:${color};transition:width .25s ease;"></div>
        </div>
      </div>
    `;
  }

  async function renderAccountCard(container) {
    if (!container || !root.EM_CLOUD) return;
    const cfg = await root.EM_CLOUD.detectConfig();
    if (!cfg?.enabled) {
      container.style.display = "none";
      return;
    }
    const user = root.EM_CLOUD.getUser();
    const quota = await getQuota().catch(() => ({
      usedBytes: 0,
      quotaBytes: DEFAULT_QUOTA_BYTES,
      remainingBytes: DEFAULT_QUOTA_BYTES,
      fileCount: 0,
      pct: 0,
    }));
    container.style.display = "";
    container.innerHTML = `
      <div class="card" style="margin-bottom:20px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <div style="font-weight:600;font-size:14px;">☁️ Compte Cloud — ${escapeHtml(user?.email || "Connecté")}</div>
            <div style="font-size:12px;color:var(--muted);margin-top:2px;">Tes clés API IA, cours et fichiers sont isolés sur ton profil personnel (limite : 500 Mo).</div>
          </div>
          <button type="button" class="btn sm ghost" id="em-cloud-logout-btn">Se déconnecter</button>
        </div>
        ${renderQuotaBarHtml(quota)}
      </div>
    `;
    const logoutBtn = container.querySelector("#em-cloud-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        await root.EM_CLOUD.signOut();
        root.location.href = "presentation.html";
      });
    }
  }

  let _coursePanelSeq = 0;

  async function renderCourseFilesPanel(container, { subjectSlug, courseId, semesterId }) {
    if (!container) return;
    const seq = ++_coursePanelSeq;
    container.dataset.cfSlug = subjectSlug || "";
    container.dataset.cfCourseId = courseId || "";
    // Efface immédiatement l'affichage du cours précédent pour éviter tout flash/mélange
    container.innerHTML = "";
    const cloud = await isCloudMode();
    if (seq !== _coursePanelSeq) return;
    container.style.display = "";

    const refresh = async () => {
      if (seq !== _coursePanelSeq) return;
      const [files, quota, subject] = await Promise.all([
        cloud
          ? root.EM_CLOUD.listCourseFiles(subjectSlug, courseId).catch(() => [])
          : listLocalCourseFiles(subjectSlug, courseId).catch(() => []),
        cloud
          ? getQuota().catch(() => ({
              usedBytes: 0,
              quotaBytes: DEFAULT_QUOTA_BYTES,
              remainingBytes: DEFAULT_QUOTA_BYTES,
              fileCount: 0,
              pct: 0,
            }))
          : null,
        root.EM_DB?.getSubject?.(subjectSlug).catch(() => null),
      ]);
      if (seq !== _coursePanelSeq) return;

      const courseObj = (subject?.courses || []).find((c) => c.id === courseId) || null;
      const officialFile = courseObj?.libraryFile || null;
      const officialR2Key = courseObj?.officialR2Key || null;

      // En mode cloud, tous les fichiers du cours (migrés ou ajoutés) s'affichent
      // dans une seule liste uniforme, sans distinction "officiel / non officiel".
      if (cloud && typeof document !== "undefined") {
        const legacyCard = document.getElementById("library-content-card");
        if (legacyCard && (officialFile || officialR2Key)) {
          legacyCard.style.display = "none";
        }
      }

      const saveCoursePatch = async (patch) => {
        const freshSubj = await root.EM_DB?.getSubject?.(subjectSlug);
        if (!freshSubj) return;
        const target = (freshSubj.courses || []).find((c) => c.id === courseId);
        if (!target) return;
        Object.assign(target, patch);
        for (const [k, v] of Object.entries(patch)) {
          if (v === undefined) delete target[k];
        }
        await root.EM_DB.saveSubject(freshSubj);
      };

      // Construit la liste unifiée (évite les doublons si officialR2Key est déjà dans files)
      const unifiedRows = [];
      if (cloud && officialFile) {
        unifiedRows.push({
          kind: "library",
          label: officialFile.split("/").pop(),
          size: null,
          filePath: officialFile,
        });
      }
      if (cloud && officialR2Key && !files.some((f) => f.r2_key === officialR2Key)) {
        unifiedRows.push({
          kind: "official-r2",
          label: officialR2Key.split("/").pop(),
          size: null,
          r2_key: officialR2Key,
        });
      }
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        unifiedRows.push({
          kind: cloud ? "cloud" : "local",
          label: cloud
            ? (String(f.rel_path || "").split("/").pop() || "fichier")
            : (f.name || String(f.file || "").split("/").pop() || "fichier"),
          size: cloud ? f.size_bytes : f.size,
          raw: f,
          localIndex: i,
        });
      }

      const rowsHtml = unifiedRows.length
        ? unifiedRows.map((row, idx) => {
            const href = row.kind === "library"
              ? (root.EM_COMMON?.resolveLibraryOpenUrl
                  ? root.EM_COMMON.resolveLibraryOpenUrl(row.filePath, courseObj?.title, { slug: subjectSlug, courseId })
                  : row.filePath)
              : row.kind === "official-r2"
                ? readerUrlForRow({ kind: "official-r2", label: row.label, r2_key: row.r2_key, raw: { subject_slug: subjectSlug, course_id: courseId } })
                : readerUrlForRow(row);
            const openControl = href
              ? `<a class="btn sm ghost" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" data-no-spa="true">▶ Lire</a>`
              : `<button type="button" class="btn sm ghost" data-cf-uni-open="${idx}">▶ Lire</button>`;
            const titleHtml = href
              ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" data-no-spa="true" style="color:inherit;text-decoration:none;display:block;font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(row.label)}</a>`
              : `<div style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(row.label)}</div>`;
            return `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid rgba(148,163,184,0.18);flex-wrap:wrap;">
              <div style="min-width:0;flex:1;">
                ${titleHtml}
                ${row.size != null ? `<div style="font-size:11.5px;color:var(--muted);">${formatBytes(row.size)}</div>` : ""}
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;align-items:center;">
                ${openControl}
                <button type="button" class="btn sm ghost" data-cf-uni-replace="${idx}" title="Remplacer ce fichier et réindexer" aria-label="Remplacer ${escapeHtml(row.label)}">🔄</button>
                <button type="button" class="btn sm danger" data-cf-uni-del="${idx}" title="Retirer ce fichier" aria-label="Retirer ${escapeHtml(row.label)}">🗑</button>
              </div>
            </div>
          `;
          }).join("")
        : `<div style="font-size:12.5px;color:var(--muted);margin-top:8px;">Aucun fichier associé à ce cours.</div>`;

      const title = cloud ? "☁️ Fichiers du cours (Cloud R2)" : "📁 Fichiers associés au cours";
      const subtitle = cloud
        ? "PDF, Markdown, TXT ou images (max 50 Mo/fichier, 500 Mo/compte)"
        : "PDF, Markdown, TXT ou images (enregistrés localement dans data/attachments/)";

      container.innerHTML = `
        <div class="card" style="margin-bottom:16px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <div>
              <label class="field-label" style="margin:0;">${title}</label>
              <div style="font-size:11.5px;color:var(--muted);">${subtitle}</div>
            </div>
            <div>
              <input type="file" id="em-cloud-file-input" accept=".pdf,.md,.txt,.png,.jpg,.jpeg,.webp,.svg" multiple style="display:none;" />
              <button type="button" class="btn primary sm" id="em-cloud-upload-btn">⬆ Ajouter des fichiers</button>
            </div>
          </div>
          ${quota ? renderQuotaBarHtml(quota) : ""}
          <div id="em-cloud-files-list" style="margin-top:8px;">${rowsHtml}</div>
        </div>
      `;

      container.querySelectorAll("[data-cf-uni-open]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const row = unifiedRows[Number(btn.getAttribute("data-cf-uni-open"))];
          if (!row) return;
          try {
            if (row.kind === "library") {
              root.EM_COMMON?.openLibraryFile?.(row.filePath, courseObj?.title, { slug: subjectSlug, courseId });
            } else if (row.kind === "official-r2") {
              await openCourseFile({ r2_key: row.r2_key, rel_path: row.label, subject_slug: subjectSlug, course_id: courseId });
            } else {
              await openCourseFile(row.raw);
            }
          } catch (err) {
            notify(`⚠️ ${err?.message || "Ouverture impossible."}`);
          }
        });
      });

      container.querySelectorAll("[data-cf-uni-replace]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const row = unifiedRows[Number(btn.getAttribute("data-cf-uni-replace"))];
          if (!row) return;
          if (row.kind === "library") {
            promptReplaceSourceFile({
              relPath: row.filePath,
              semesterId,
              subjectSlug,
              courseId,
              label: row.label,
              oldSizeBytes: row.size || 0,
              buttonEl: btn,
              onDone: refresh,
            });
          } else if (row.kind === "official-r2") {
            promptReplaceSourceFile({
              r2Key: row.r2_key,
              relPath: row.label,
              semesterId,
              subjectSlug,
              courseId,
              label: row.label,
              oldSizeBytes: row.size || 0,
              buttonEl: btn,
              onDone: refresh,
            });
          } else if (cloud && row.raw) {
            promptReplaceSourceFile({
              r2Key: row.raw.r2_key || "",
              relPath: row.raw.rel_path || row.label,
              semesterId: row.raw.semester_id || semesterId,
              subjectSlug: row.raw.subject_slug || subjectSlug,
              courseId: row.raw.course_id || courseId,
              label: row.label,
              oldSizeBytes: row.raw.size_bytes || 0,
              buttonEl: btn,
              onDone: refresh,
            });
          } else if (!cloud && row.raw?.file) {
            promptReplaceSourceFile({
              relPath: row.raw.file,
              subjectSlug,
              courseId,
              label: row.label,
              oldSizeBytes: row.raw.size || 0,
              buttonEl: btn,
              onDone: refresh,
            });
          } else if (!cloud) {
            // Pièce jointe locale stockée en base64 dans IndexedDB
            const input = document.createElement("input");
            input.type = "file";
            input.style.display = "none";
            const ext = getFileExt(row.label);
            if (ext) input.accept = ext;
            document.body.appendChild(input);
            input.addEventListener("change", async () => {
              const file = input.files?.[0];
              try { input.remove(); } catch (_) { /* ignore */ }
              if (!file || !root.EM_DB?.DB) return;
              try {
                const key = `${subjectSlug}::${courseId}`;
                const existing = await root.EM_DB.DB.get("progress", key);
                if (!existing?.content?.attachments?.[row.localIndex]) return;
                const b64 = await fileToBase64(file);
                const attachments = [...existing.content.attachments];
                attachments[row.localIndex] = {
                  ...attachments[row.localIndex],
                  name: file.name || row.label,
                  mime: file.type || attachments[row.localIndex].mime,
                  size: file.size,
                  data: b64,
                  updatedAt: new Date().toISOString(),
                };
                await root.EM_DB.DB.put("progress", { ...existing, content: { ...existing.content, attachments } });
                notify("Fichier remplacé ✅");
                await refresh();
              } catch (err) {
                notify(`⚠️ ${err?.message || "Remplacement impossible."}`);
              }
            });
            input.click();
          }
        });
      });

      container.querySelectorAll("[data-cf-uni-del]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const row = unifiedRows[Number(btn.getAttribute("data-cf-uni-del"))];
          if (!row) return;
          if (!confirm(`Retirer « ${row.label} » de ce cours ? Le cours, tes notes, résumés et QCM seront conservés.`)) return;
          btn.disabled = true;
          try {
            if (row.kind === "library") {
              await saveCoursePatch({ libraryFile: undefined });
            } else if (row.kind === "official-r2") {
              await saveCoursePatch({ officialR2Key: undefined });
            } else if (cloud) {
              if (officialR2Key && row.raw?.r2_key === officialR2Key) {
                await saveCoursePatch({ officialR2Key: undefined });
              }
              await deleteCourseFile(row.raw);
            } else {
              await deleteLocalCourseFile({ subjectSlug, courseId, index: row.localIndex });
            }
            notify("Fichier retiré 🗑");
          } catch (err) {
            notify(`⚠️ ${err?.message || "Suppression impossible."}`);
          } finally {
            await refresh();
          }
        });
      });

      const input = container.querySelector("#em-cloud-file-input");
      const uploadBtn = container.querySelector("#em-cloud-upload-btn");
      if (uploadBtn && input) {
        const cardEl = uploadBtn.closest(".card");
        if (cardEl) root.EM_COMMON?.bindDropTarget?.(cardEl, input);
        uploadBtn.addEventListener("click", () => input.click());
        input.addEventListener("change", async () => {
          const selected = Array.from(input.files || []);
          if (!selected.length) return;
          uploadBtn.disabled = true;
          uploadBtn.textContent = "Envoi…";
          try {
            let totalChunks = 0;
            for (const f of selected) {
              const res = await uploadCourseFile({ semesterId, subjectSlug, courseId, file: f });
              totalChunks += Number(res?.indexedChunks) || 0;
            }
            notify(
              totalChunks > 0
                ? `Fichier(s) ajouté(s) · ${totalChunks} extrait${totalChunks > 1 ? "s" : ""} RAG indexé${totalChunks > 1 ? "s" : ""} ✅`
                : "Fichier(s) ajouté(s) ✅"
            );
          } catch (err) {
            notify(`⚠️ ${err?.message || "Échec de l'ajout."}`);
          } finally {
            input.value = "";
            await refresh();
          }
        });
      }

      container.querySelectorAll("[data-cf-open]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const row = files[Number(btn.getAttribute("data-cf-open"))];
          try {
            await openCourseFile(row);
          } catch (err) {
            notify(`⚠️ ${err?.message || "Ouverture impossible."}`);
          }
        });
      });

      container.querySelectorAll("[data-cf-del]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const idx = Number(btn.getAttribute("data-cf-del"));
          const row = files[idx];
          if (!row) return;
          btn.disabled = true;
          try {
            if (cloud) {
              await deleteCourseFile(row);
            } else {
              await deleteLocalCourseFile({ subjectSlug, courseId, index: idx });
            }
            notify("Fichier supprimé 🗑");
          } catch (err) {
            notify(`⚠️ ${err?.message || "Suppression impossible."}`);
          } finally {
            await refresh();
          }
        });
      });
    };

    await refresh();
  }

  async function applyCloudVisibility() {
    if (typeof document === "undefined" || !root.EM_CLOUD?.detectConfig) return;
    const cfg = await root.EM_CLOUD.detectConfig();
    if (!cfg?.enabled) return;
    document.querySelectorAll('[data-local-only="true"]').forEach((el) => {
      el.style.display = "none";
    });
    document.querySelectorAll('[data-cloud-only="true"]').forEach((el) => {
      el.style.display = "";
    });
  }

  function mountCoursePanel(subjectSlug, courseId) {
    if (typeof document === "undefined") return;
    const courseEl = document.getElementById("cloud-course-files-mount");
    if (!courseEl) return;
    const params = new URLSearchParams(root.location?.search || "");
    const slug = subjectSlug || params.get("slug") || params.get("subject") || "";
    const cid = courseId || params.get("course") || params.get("id") || "";
    if (!slug || !cid) {
      courseEl.innerHTML = "";
      return;
    }
    const sem = root.EM_WORKSPACE?.getActiveSemesterSync?.();
    renderCourseFilesPanel(courseEl, {
      subjectSlug: slug,
      courseId: cid,
      semesterId: sem?.id || "s7-2026-2027",
    }).catch(() => {});
  }

  function autoMount() {
    if (typeof document === "undefined") return;
    applyCloudVisibility().catch(() => {});
    const accountEl = document.getElementById("cloud-account-mount");
    if (accountEl) {
      renderAccountCard(accountEl).catch(() => {});
    }
    mountCoursePanel();
    scheduleAutoCloudEmbeddings({ delayMs: 2500 });
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", autoMount);
    } else {
      autoMount();
    }
    document.addEventListener("em:serverstatus", (ev) => {
      if (ev?.detail?.state === "online") {
        autoMount();
      }
    });
    document.addEventListener("em:pagechange", autoMount);
    document.addEventListener("em:coursechange", (ev) => {
      mountCoursePanel(ev?.detail?.slug, ev?.detail?.courseId);
    });
    document.addEventListener("em:subjectchange", () => {
      applyCloudVisibility().catch(() => {});
    });
    document.addEventListener("em:semesterchange", autoMount);
  }

  root.EM_CLOUD_FILES = {
    DEFAULT_QUOTA_BYTES,
    MAX_FILE_BYTES,
    ALLOWED_EXTS,
    formatBytes,
    safeSegment,
    isCloudMode,
    getQuota,
    listLocalCourseFiles,
    uploadLocalCourseFile,
    deleteLocalCourseFile,
    openLocalCourseFile,
    uploadCourseFile,
    replaceSourceFile,
    promptReplaceSourceFile,
    uploadNoteImage,
    resolveSignedR2GetUrl,
    hydrateR2Images,
    migrateBase64NoteImagesToR2,
    readerUrlForRow,
    openCourseFile,
    deleteCourseFile,
    buildRagChunksFromText,
    extractPdfPagesText,
    buildNoteRelPath,
    buildResumeRelPath,
    indexCloudNote,
    deleteCloudNoteFromRag,
    indexCloudResume,
    computeMissingCloudEmbeddings,
    isAutoEmbedEnabled,
    setAutoEmbedEnabled,
    getAutoEmbedState,
    scheduleAutoCloudEmbeddings,
    startAutoCloudEmbeddings,
    stopAutoCloudEmbeddings,
    indexUploadedFileIntoRag,
    reindexAllCloudFiles,
    renderAccountCard,
    renderCourseFilesPanel,
    autoMount,
  };
})(typeof window !== "undefined" ? window : globalThis);
