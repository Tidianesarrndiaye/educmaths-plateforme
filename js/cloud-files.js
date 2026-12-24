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

    return root.EM_CLOUD.registerLibraryFile({
      semesterId: safeSem,
      subjectSlug: subjectSlug || null,
      courseId: courseId || null,
      relPath,
      r2Key,
      mimeType,
      sizeBytes: file.size,
      category,
    });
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
        root.location.reload();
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
              <div style="display:flex;gap:6px;flex-shrink:0;">
                ${openControl}
                <button type="button" class="btn sm danger" data-cf-uni-del="${idx}" title="Retirer ce fichier">🗑</button>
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
        uploadBtn.addEventListener("click", () => input.click());
        input.addEventListener("change", async () => {
          const selected = Array.from(input.files || []);
          if (!selected.length) return;
          uploadBtn.disabled = true;
          uploadBtn.textContent = "Envoi…";
          try {
            for (const f of selected) {
              await uploadCourseFile({ semesterId, subjectSlug, courseId, file: f });
            }
            notify("Fichier(s) ajouté(s) ✅");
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
    readerUrlForRow,
    openCourseFile,
    deleteCourseFile,
    renderAccountCard,
    renderCourseFilesPanel,
    autoMount,
  };
})(typeof window !== "undefined" ? window : globalThis);
