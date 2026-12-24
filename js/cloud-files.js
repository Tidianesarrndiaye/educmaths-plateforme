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

  function openLocalCourseFile(att) {
    if (!att) return;
    if (att.file && typeof att.file === "string") {
      root.open(`/${att.file.replace(/^\/+/, "")}`, "_blank", "noopener,noreferrer");
      return;
    }
    if (att.data) {
      const mime = att.mime || "application/octet-stream";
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

  async function openCourseFile(fileRow) {
    if (!fileRow?.r2_key) {
      openLocalCourseFile(fileRow);
      return;
    }
    const name = String(fileRow.rel_path || "").split("/").pop() || "Document";
    const ext = getFileExt(name);
    const kind = ext === ".pdf"
      ? "pdf"
      : [".png", ".jpg", ".jpeg", ".webp", ".svg"].includes(ext)
        ? "image"
        : [".md", ".txt"].includes(ext)
          ? "text"
          : "other";
    // Formats natifs (PDF, images, texte) : ouverture directe dans le lecteur du navigateur
    if (kind === "pdf" || kind === "image" || kind === "text") {
      const win = root.open("", "_blank");
      if (win) {
        try {
          win.document.title = name;
          win.document.body.innerHTML = "<p style='font-family:system-ui,sans-serif;padding:24px;color:#334155;'>Chargement du fichier…</p>";
        } catch (_) { /* ignore */ }
      }
      try {
        const url = await root.EM_CLOUD.getSignedR2Url(fileRow.r2_key, "get");
        if (win && !win.closed) {
          win.opener = null;
          win.location.replace(url);
        } else {
          root.location.href = url;
        }
      } catch (err) {
        if (win && !win.closed) win.close();
        throw err;
      }
      return;
    }
    // Repli sur lecteur.html uniquement pour les autres formats
    const params = new URLSearchParams({ r2: fileRow.r2_key, kind, name });
    if (fileRow.subject_slug) params.set("slug", fileRow.subject_slug);
    if (fileRow.course_id) params.set("cid", fileRow.course_id);
    root.open(`lecteur.html?${params.toString()}`, "_blank");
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

  async function renderCourseFilesPanel(container, { subjectSlug, courseId, semesterId }) {
    if (!container) return;
    const cloud = await isCloudMode();
    container.style.display = "";

    const refresh = async () => {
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

      const courseObj = (subject?.courses || []).find((c) => c.id === courseId) || null;
      const officialFile = courseObj?.libraryFile || null;
      const officialR2Key = courseObj?.officialR2Key || null;
      const hasOfficial = Boolean(officialFile || officialR2Key);
      const officialName = officialR2Key
        ? officialR2Key.split("/").pop()
        : (officialFile ? officialFile.split("/").pop() : "");

      // En mode cloud, on unifie le bloc "Support officiel" dans cette carte unique
      if (cloud && typeof document !== "undefined") {
        const legacyCard = document.getElementById("library-content-card");
        if (legacyCard && hasOfficial) {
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

      const officialRowHtml = (cloud && hasOfficial)
        ? `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 0;border-top:1px solid rgba(148,163,184,0.18);flex-wrap:wrap;">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(officialName)}</span>
                <span class="chip" style="font-size:10.5px;padding:1px 7px;">Support officiel</span>
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
              <input type="file" id="em-cloud-replace-official-input" accept=".pdf,.md,.txt,.png,.jpg,.jpeg,.webp,.svg" style="display:none;" />
              <button type="button" class="btn primary sm" data-cf-official-open="1">▶ Lire</button>
              <button type="button" class="btn sm ghost" data-cf-official-replace="1" title="Remplacer par un autre fichier">↻ Remplacer</button>
              <button type="button" class="btn sm ghost" data-cf-official-remove="1" title="Retirer du support officiel sans supprimer le cours">✕ Retirer</button>
            </div>
          </div>
        `
        : "";

      const rowsHtml = files.length
        ? files.map((f, idx) => {
            const label = cloud
              ? (String(f.rel_path || "").split("/").pop() || "fichier")
              : (f.name || String(f.file || "").split("/").pop() || "fichier");
            const sz = cloud ? f.size_bytes : f.size;
            const isAlreadyOfficial = cloud && officialR2Key && f.r2_key === officialR2Key;
            return `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid rgba(148,163,184,0.18);flex-wrap:wrap;">
                <div style="min-width:0;flex:1;">
                  <div style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(label)}</div>
                  <div style="font-size:11.5px;color:var(--muted);">${formatBytes(sz)}${isAlreadyOfficial ? " · Officiel" : ""}</div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
                  ${(cloud && !isAlreadyOfficial) ? `<button type="button" class="btn sm ghost" data-cf-make-official="${idx}" title="Définir comme support officiel">⭐ Officiel</button>` : ""}
                  <button type="button" class="btn sm ghost" data-cf-open="${idx}">▶ Lire</button>
                  <button type="button" class="btn sm danger" data-cf-del="${idx}" title="Supprimer">🗑</button>
                </div>
              </div>
            `;
          }).join("")
        : "";

      const emptyHtml = (!officialRowHtml && !rowsHtml)
        ? `<div style="font-size:12.5px;color:var(--muted);margin-top:8px;">Aucun fichier associé à ce cours.</div>`
        : "";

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
          <div id="em-cloud-files-list" style="margin-top:8px;">${officialRowHtml}${rowsHtml}${emptyHtml}</div>
        </div>
      `;

      const officialOpenBtn = container.querySelector("[data-cf-official-open]");
      if (officialOpenBtn && hasOfficial) {
        officialOpenBtn.addEventListener("click", () => {
          if (officialR2Key) {
            openCourseFile({ r2_key: officialR2Key, rel_path: officialName, subject_slug: subjectSlug, course_id: courseId });
          } else {
            root.EM_COMMON?.openLibraryFile?.(officialFile, courseObj?.title, { slug: subjectSlug, courseId });
          }
        });
      }

      const replaceBtn = container.querySelector("[data-cf-official-replace]");
      const replaceInput = container.querySelector("#em-cloud-replace-official-input");
      if (replaceBtn && replaceInput) {
        replaceBtn.addEventListener("click", () => replaceInput.click());
        replaceInput.addEventListener("change", async () => {
          const file = replaceInput.files?.[0];
          if (!file) return;
          replaceBtn.disabled = true;
          replaceBtn.textContent = "Envoi…";
          try {
            const uploaded = await uploadCourseFile({ semesterId, subjectSlug, courseId, file });
            await saveCoursePatch({
              officialR2Key: uploaded.r2_key,
              libraryFile: undefined,
            });
            notify("Support officiel remplacé ✅");
          } catch (err) {
            notify(`⚠️ ${err?.message || "Échec du remplacement."}`);
          } finally {
            replaceInput.value = "";
            await refresh();
          }
        });
      }

      const removeOfficialBtn = container.querySelector("[data-cf-official-remove]");
      if (removeOfficialBtn) {
        removeOfficialBtn.addEventListener("click", async () => {
          if (!confirm("Retirer ce support officiel du cours ? Le cours, tes notes, résumés et QCM seront conservés.")) return;
          removeOfficialBtn.disabled = true;
          try {
            await saveCoursePatch({
              libraryFile: undefined,
              officialR2Key: undefined,
            });
            notify("Support officiel retiré (cours conservé) ✅");
          } catch (err) {
            notify(`⚠️ ${err?.message || "Impossible de retirer le support officiel."}`);
          } finally {
            await refresh();
          }
        });
      }

      container.querySelectorAll("[data-cf-make-official]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const row = files[Number(btn.getAttribute("data-cf-make-official"))];
          if (!row?.r2_key) return;
          btn.disabled = true;
          try {
            await saveCoursePatch({
              officialR2Key: row.r2_key,
              libraryFile: undefined,
            });
            notify("Fichier défini comme support officiel ⭐");
          } catch (err) {
            notify(`⚠️ ${err?.message || "Impossible de définir ce fichier comme officiel."}`);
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

  function autoMount() {
    if (typeof document === "undefined") return;
    applyCloudVisibility().catch(() => {});
    const accountEl = document.getElementById("cloud-account-mount");
    if (accountEl) {
      renderAccountCard(accountEl).catch(() => {});
    }
    const courseEl = document.getElementById("cloud-course-files-mount");
    if (courseEl) {
      const params = new URLSearchParams(root.location?.search || "");
      const subjectSlug = params.get("slug") || params.get("subject") || "";
      const courseId = params.get("course") || params.get("id") || "";
      if (subjectSlug && courseId) {
        const sem = root.EM_WORKSPACE?.getActiveSemesterSync?.();
        renderCourseFilesPanel(courseEl, {
          subjectSlug,
          courseId,
          semesterId: sem?.id || "s7-2026-2027",
        }).catch(() => {});
      }
    }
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
    openCourseFile,
    deleteCourseFile,
    renderAccountCard,
    renderCourseFilesPanel,
    autoMount,
  };
})(typeof window !== "undefined" ? window : globalThis);
