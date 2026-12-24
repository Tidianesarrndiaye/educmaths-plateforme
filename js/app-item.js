/* ============================================================
   EducMaths — item.html : espace dédié pour TD/TP, Examens
   et Compléments (énoncés/sujets, corrigés, notes et IA dédiée).
   Fonctionne en mode Cloud (R2 + Supabase) et en Local (EM_DB).
   ============================================================ */

(function () {
  const TYPE_META = {
    td: {
      label: "TD / TP",
      sectionTab: "tds",
      icon: "🧮",
      primaryTitle: "📄 Énoncés / Sujets de TD·TP",
      primarySub: "Ajoute un ou plusieurs énoncés, données ou consignes.",
      primaryBtn: "⬆ Ajouter un énoncé",
      secondaryTitle: "✅ Corrigés &amp; résolutions",
      secondarySub: "Corrections officielles, scripts ou fiches de résolution.",
      secondaryBtn: "⬆ Ajouter un corrigé",
      aiTitle: "🤖 Assistant IA — TD / TP",
      aiSub: "Aide ciblée pour comprendre, vérifier ou corriger un exercice de ce TD/TP.",
      quickPrompts: [
        "Donne-moi un indice pour démarrer l'exercice 1",
        "Propose une correction détaillée et rigoureuse",
        "Vérifie ma démarche dans mes notes et signale les erreurs",
        "Résume les méthodes clés à retenir de ce TD/TP",
      ],
      systemRole: "Tu es un tuteur expert qui accompagne l'étudiant sur un TD ou TP. Sois structuré, rigoureux, utilise LaTeX pour les formules et privilégie la compréhension étape par étape.",
    },
    exam: {
      label: "Examen",
      sectionTab: "examens",
      icon: "📝",
      primaryTitle: "📝 Sujets d’examen",
      primarySub: "Annales, sujets officiels, partiels ou rattrapages (plusieurs fichiers possibles).",
      primaryBtn: "⬆ Ajouter un sujet",
      secondaryTitle: "✅ Corrigés, barèmes &amp; fiches de résolution",
      secondarySub: "Correction officielle, copie corrigée ou fiche de résolution.",
      secondaryBtn: "⬆ Ajouter un corrigé",
      aiTitle: "🤖 Assistant IA — Examen",
      aiSub: "Pose tes questions sur une partie du sujet, le barème ou la correction.",
      quickPrompts: [
        "Quels sont les points pièges classiques sur ce type d'examen ?",
        "Explique en détail une question difficile de cet examen",
        "Construis une fiche de révision express à partir de mes notes",
        "Donne-moi une correction type avec un barème indicatif",
      ],
      systemRole: "Tu es un tuteur de préparation aux examens. Aide l'étudiant à décortiquer les sujets, comprendre les attentes et le barème, et éviter les pièges fréquents. Utilise LaTeX pour les formules.",
    },
    complement: {
      label: "Complément",
      sectionTab: "complements",
      icon: "📎",
      primaryTitle: "📎 Documents &amp; ressources",
      primarySub: "Livres, fiches outils, polycopiés ou ressources utiles pour le cours et les TP.",
      primaryBtn: "⬆ Ajouter un document",
      secondaryTitle: null,
      aiTitle: "🤖 Assistant IA — Complément",
      aiSub: "Explique ou synthétise cette ressource et relie-la au reste de la matière.",
      quickPrompts: [
        "Résume les notions essentielles de ce document",
        "Comment utiliser cette ressource dans le cours ou les TP ?",
        "Donne-moi un exemple concret d'application",
      ],
      systemRole: "Tu es un tuteur pédagogique. Aide l'étudiant à exploiter efficacement cette ressource complémentaire en lien avec sa matière.",
    },
  };

  function qs(name) {
    return new URLSearchParams(location.search).get(name) || "";
  }

  function progressKey(slug, type, id) {
    return `${slug}::${type}::${id}`;
  }

  function subjectItemsKey(type) {
    if (type === "exam") return "examItems";
    if (type === "complement") return "complementItems";
    return "tdItems";
  }

  const NOTE_AUTOSAVE_DELAY_MS = 15000;

  let SLUG = "";
  let TYPE = "td";
  let ITEM_ID = "";
  let SUBJECT = null;
  let ITEM = null;
  let NOTE_RECORD = null;
  let NOTE_EDITOR = null;
  let NOTE_AUTOSAVE_TIMER = null;
  let NOTE_DIRTY = false;
  let LAST_SAVED_NOTE = "";
  let IS_PREVIEW = false;
  let CHAT_HISTORY = [];
  let MOUNT_SEQ = 0;

  function meta() {
    return TYPE_META[TYPE] || TYPE_META.td;
  }

  function resolveItemFromSubjectAndLibrary() {
    const key = subjectItemsKey(TYPE);
    const list = Array.isArray(SUBJECT?.[key]) ? SUBJECT[key] : [];
    const custom = list.find((it) => String(it.id) === String(ITEM_ID));
    if (custom) return { item: custom, isCustom: true };

    const lib = EM_DB.getSubjectLibrary(SLUG) || {};
    if (TYPE === "td") {
      const tds = Array.isArray(lib.tdStatements) ? lib.tdStatements : [];
      const corrs = Array.isArray(lib.correctionStatements) ? lib.correctionStatements : [];
      const match = tds.find((d) => EM_COMMON.slugify(d.title || d.file) === ITEM_ID);
      if (match) {
        const linkedCorrs = corrs.filter((c) => (
          match.number != null && c.number === match.number
        ));
        return {
          isCustom: false,
          item: {
            id: ITEM_ID,
            title: match.title || (match.number != null ? `${match.label || "TD"} ${match.number}` : match.file.split("/").pop()),
            number: match.number ?? null,
            label: match.label || "TD",
            primaryFiles: [{ title: match.title || match.file.split("/").pop(), file: match.file }],
            correctionFiles: linkedCorrs.map((c) => ({ title: c.title || c.file.split("/").pop(), file: c.file })),
          },
        };
      }
      if (ITEM_ID === "corrections-generales") {
        const general = corrs.filter((c) => c.number == null);
        return {
          isCustom: false,
          item: {
            id: ITEM_ID,
            title: "Corrections générales",
            primaryFiles: [],
            correctionFiles: general.map((c) => ({ title: c.title || c.file.split("/").pop(), file: c.file })),
          },
        };
      }
    } else if (TYPE === "complement") {
      const comps = Array.isArray(lib.complements) ? lib.complements : [];
      const match = comps.find((d) => (d.id || EM_COMMON.slugify(d.title || d.file)) === ITEM_ID);
      if (match) {
        return {
          isCustom: false,
          item: {
            id: ITEM_ID,
            title: match.title || match.file.split("/").pop(),
            primaryFiles: [{ title: match.title || match.file.split("/").pop(), file: match.file }],
            correctionFiles: [],
          },
        };
      }
    }
    return { item: null, isCustom: false };
  }

  function courseIdForBucket(bucket) {
    return `__item_${TYPE}_${ITEM_ID}_${bucket}__`;
  }

  async function renderFiles(seq) {
    const mountEl = document.getElementById("item-files-mount");
    if (!mountEl) return;
    const m = meta();
    const isCloud = Boolean(window.EM_CLOUD_FILES?.isCloudMode && (await window.EM_CLOUD_FILES.isCloudMode()));
    const semId = window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
    if (seq !== MOUNT_SEQ) return;

    const loadBucket = async (bucket) => {
      const cid = courseIdForBucket(bucket);
      return isCloud
        ? window.EM_CLOUD.listCourseFiles(SLUG, cid).catch(() => [])
        : window.EM_CLOUD_FILES?.listLocalCourseFiles?.(SLUG, cid).catch(() => []) || [];
    };

    const [primaryUploads, secondaryUploads] = await Promise.all([
      loadBucket("primary"),
      m.secondaryTitle ? loadBucket("correction") : Promise.resolve([]),
    ]);
    if (seq !== MOUNT_SEQ) return;

    const buildSection = (bucket, title, subtitle, btnLabel, libDocs, uploads) => {
      const libHtml = (libDocs || []).map((doc) => {
        const href = EM_COMMON.resolveLibraryOpenUrl
          ? EM_COMMON.resolveLibraryOpenUrl(doc.file, doc.title, { slug: SLUG })
          : doc.file;
        const safeHref = EM_COMMON.escapeHtml(href);
        return `
        <div class="card doc-row-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <a href="${safeHref}" target="_blank" rel="noopener noreferrer" data-no-spa="true" class="doc-row-link" style="flex:1; min-width:0; text-decoration:none; color:inherit;">
            <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(doc.title || doc.file.split("/").pop())}</div>
            <div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(doc.file.split("/").pop())} · Support officiel</div>
          </a>
          <a class="btn primary sm" href="${safeHref}" target="_blank" rel="noopener noreferrer" data-no-spa="true">▶ Lire</a>
        </div>
      `;
      }).join("");

      const upHtml = (uploads || []).map((f, idx) => {
        const label = isCloud
          ? (String(f.rel_path || "").split("/").pop() || "fichier")
          : (f.name || String(f.file || "").split("/").pop() || "fichier");
        const sz = isCloud ? f.size_bytes : f.size;
        const szText = window.EM_CLOUD_FILES?.formatBytes ? window.EM_CLOUD_FILES.formatBytes(sz) : "";
        const href = window.EM_CLOUD_FILES?.readerUrlForRow
          ? window.EM_CLOUD_FILES.readerUrlForRow({ kind: isCloud ? "cloud" : "local", label, raw: f })
          : "";
        const titleEl = href
          ? `<a href="${EM_COMMON.escapeHtml(href)}" target="_blank" rel="noopener noreferrer" data-no-spa="true" class="doc-row-link" style="flex:1; min-width:0; text-decoration:none; color:inherit;">`
          : `<div role="button" tabindex="0" class="doc-row-link" data-up-open="${bucket}:${idx}" style="flex:1; min-width:0; cursor:pointer;">`;
        const titleClose = href ? `</a>` : `</div>`;
        const readControl = href
          ? `<a class="btn sm ghost" href="${EM_COMMON.escapeHtml(href)}" target="_blank" rel="noopener noreferrer" data-no-spa="true">▶ Lire</a>`
          : `<button type="button" class="btn sm ghost" data-up-open="${bucket}:${idx}">▶ Lire</button>`;
        return `
          <div class="card doc-row-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
            ${titleEl}
              <div style="font-weight:600; font-size:14px;">${EM_COMMON.escapeHtml(label)}</div>
              <div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(szText)}</div>
            ${titleClose}
            <div style="display:flex; gap:6px; flex-shrink:0;">
              ${readControl}
              <button type="button" class="btn sm danger" data-up-del="${bucket}:${idx}" title="Supprimer">🗑</button>
            </div>
          </div>
        `;
      }).join("");

      const empty = !libHtml && !upHtml
        ? `<div class="empty-state" style="padding:18px;">Aucun fichier dans cette section pour l’instant.</div>`
        : "";

      return `
        <div class="card" style="display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <h3 style="font-size:14.5px; margin:0;">${title}</h3>
              <div style="font-size:12px; color:var(--muted); margin-top:2px;">${subtitle}</div>
            </div>
            <div>
              <input type="file" id="item-upload-${bucket}" accept=".pdf,.md,.txt,.png,.jpg,.jpeg,.webp,.svg" multiple style="display:none;" />
              <button type="button" class="btn primary sm" data-up-trigger="${bucket}">${btnLabel}</button>
            </div>
          </div>
          ${libHtml}${upHtml}${empty}
        </div>
      `;
    };

    mountEl.innerHTML =
      buildSection("primary", m.primaryTitle, m.primarySub, m.primaryBtn, ITEM.primaryFiles || [], primaryUploads) +
      (m.secondaryTitle
        ? buildSection("correction", m.secondaryTitle, m.secondarySub, m.secondaryBtn, ITEM.correctionFiles || [], secondaryUploads)
        : "");

    const getBucketArr = (bucket) => (bucket === "correction" ? secondaryUploads : primaryUploads);

    mountEl.querySelectorAll("[data-lib-open]").forEach((el) => {
      el.addEventListener("click", () => EM_COMMON.openLibraryFile(el.dataset.libOpen, undefined, { slug: SLUG }));
    });

    mountEl.querySelectorAll("[data-up-trigger]").forEach((btn) => {
      const bucket = btn.dataset.upTrigger;
      const input = mountEl.querySelector(`#item-upload-${bucket}`);
      if (!input) return;
      btn.addEventListener("click", () => input.click());
      input.addEventListener("change", async () => {
        const selected = Array.from(input.files || []);
        if (!selected.length) return;
        btn.disabled = true;
        btn.textContent = "Envoi…";
        try {
          for (const f of selected) {
            await window.EM_CLOUD_FILES.uploadCourseFile({
              semesterId: semId,
              subjectSlug: SLUG,
              courseId: courseIdForBucket(bucket),
              file: f,
            });
          }
          EM_COMMON.toast("Fichier(s) ajouté(s) ✅");
        } catch (err) {
          EM_COMMON.toast(`⚠️ ${err?.message || "Échec de l'envoi."}`, 5000);
        } finally {
          input.value = "";
          await renderFiles(seq);
        }
      });
    });

    mountEl.querySelectorAll("[data-up-open]").forEach((el) => {
      el.addEventListener("click", async () => {
        const [bucket, idx] = el.dataset.upOpen.split(":");
        const row = getBucketArr(bucket)[Number(idx)];
        if (!row) return;
        try {
          await window.EM_CLOUD_FILES.openCourseFile(row);
        } catch (err) {
          EM_COMMON.toast(`⚠️ ${err?.message || "Ouverture impossible."}`);
        }
      });
    });

    mountEl.querySelectorAll("[data-up-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const [bucket, idxStr] = btn.dataset.upDel.split(":");
        const idx = Number(idxStr);
        const row = getBucketArr(bucket)[idx];
        if (!row) return;
        if (!confirm("Supprimer ce fichier ?")) return;
        btn.disabled = true;
        try {
          if (isCloud) {
            await window.EM_CLOUD_FILES.deleteCourseFile(row);
          } else {
            await window.EM_CLOUD_FILES.deleteLocalCourseFile({
              subjectSlug: SLUG,
              courseId: courseIdForBucket(bucket),
              index: idx,
            });
          }
          EM_COMMON.toast("Fichier supprimé 🗑");
        } catch (err) {
          EM_COMMON.toast(`⚠️ ${err?.message || "Suppression impossible."}`);
        } finally {
          await renderFiles(seq);
        }
      });
    });
  }

  function syncInputFromEditor() {
    const noteInput = document.getElementById("item-note-input");
    if (!noteInput || !NOTE_EDITOR) return;
    const content = NOTE_EDITOR.getContent();
    if (noteInput.value !== content) noteInput.value = content;
  }

  function showNotePreview() {
    const noteInput = document.getElementById("item-note-input");
    const notePreview = document.getElementById("item-note-preview");
    const editorSurface = document.getElementById("item-note-editor-surface");
    const toggleBtn = document.getElementById("item-note-toggle-btn");
    if (!notePreview) return;
    syncInputFromEditor();
    const content = (noteInput?.value || "") || "*Aucune note.*";
    if (typeof EM_COMMON.renderAiText === "function") {
      EM_COMMON.renderAiText(notePreview, content);
    } else {
      notePreview.innerHTML = EM_COMMON.renderMarkdown(content);
      if (EM_COMMON.renderMath) EM_COMMON.renderMath(notePreview);
    }
    notePreview.style.display = "";
    if (editorSurface) editorSurface.style.display = "none";
    if (noteInput && !NOTE_EDITOR) noteInput.hidden = true;
    if (toggleBtn) toggleBtn.textContent = "✏️ Modifier";
    IS_PREVIEW = true;
  }

  function showNoteEdit() {
    const noteInput = document.getElementById("item-note-input");
    const notePreview = document.getElementById("item-note-preview");
    const editorSurface = document.getElementById("item-note-editor-surface");
    const toggleBtn = document.getElementById("item-note-toggle-btn");
    if (notePreview) notePreview.style.display = "none";
    if (NOTE_EDITOR) {
      if (editorSurface) editorSurface.style.display = "";
      if (noteInput) {
        noteInput.hidden = true;
        noteInput.setAttribute("aria-hidden", "true");
      }
    } else if (noteInput) {
      noteInput.hidden = false;
      noteInput.removeAttribute("aria-hidden");
    }
    if (toggleBtn) toggleBtn.textContent = "👁 Aperçu";
    IS_PREVIEW = false;
  }

  function scheduleNoteAutosave() {
    NOTE_DIRTY = true;
    clearTimeout(NOTE_AUTOSAVE_TIMER);
    const status = document.getElementById("item-note-status");
    if (status) status.textContent = "Modifications non enregistrées (auto-save dans 15 s)…";
    const targetKey = progressKey(SLUG, TYPE, ITEM_ID);
    NOTE_AUTOSAVE_TIMER = setTimeout(() => {
      if (progressKey(SLUG, TYPE, ITEM_ID) !== targetKey) return;
      saveNoteState().catch((err) => EM_COMMON.toast?.(`⚠️ ${err?.message || "Erreur d'enregistrement."}`));
    }, NOTE_AUTOSAVE_DELAY_MS);
  }

  function flushPendingNoteSave() {
    syncInputFromEditor();
    const noteInput = document.getElementById("item-note-input");
    const currentText = noteInput ? noteInput.value : LAST_SAVED_NOTE;
    if (!NOTE_DIRTY && !NOTE_AUTOSAVE_TIMER && currentText === LAST_SAVED_NOTE) {
      return Promise.resolve();
    }
    clearTimeout(NOTE_AUTOSAVE_TIMER);
    NOTE_AUTOSAVE_TIMER = null;
    return saveNoteState().catch(() => {});
  }

  function onItemPageLeave() {
    flushPendingNoteSave();
  }

  function onItemVisibilityChange() {
    if (document.visibilityState === "hidden") onItemPageLeave();
  }

  function destroyNoteEditor() {
    window.removeEventListener("pagehide", onItemPageLeave);
    window.removeEventListener("beforeunload", onItemPageLeave);
    document.removeEventListener("visibilitychange", onItemVisibilityChange);
    clearTimeout(NOTE_AUTOSAVE_TIMER);
    NOTE_AUTOSAVE_TIMER = null;
    if (NOTE_EDITOR) {
      NOTE_EDITOR.destroy?.();
      NOTE_EDITOR = null;
    }
  }

  function initNoteEditor(initialContent, isCloudDb) {
    destroyNoteEditor();
    LAST_SAVED_NOTE = initialContent || "";
    NOTE_DIRTY = false;
    const editorSurface = document.getElementById("item-note-editor-surface");
    const noteInput = document.getElementById("item-note-input");
    if (noteInput) noteInput.value = initialContent || "";
    if (!editorSurface || typeof window.EnhancedMathEditor !== "function") {
      if (noteInput) {
        noteInput.hidden = false;
        noteInput.removeAttribute("aria-hidden");
      }
      showNoteEdit();
      window.addEventListener("pagehide", onItemPageLeave);
      window.addEventListener("beforeunload", onItemPageLeave);
      document.addEventListener("visibilitychange", onItemVisibilityChange);
      return;
    }
    const uploadCourseId = `${TYPE}_${ITEM_ID}`;
    NOTE_EDITOR = new window.EnhancedMathEditor(editorSurface, {
      placeholder: "Rédige tes notes, pistes de résolution, questions ou points clés…",
      initialContent: initialContent || "",
      onUploadImage: !isCloudDb && typeof window.EM_DB?.uploadCourseNoteImage === "function"
        ? (file) => window.EM_DB.uploadCourseNoteImage(SLUG, uploadCourseId, file)
        : null,
      onChange: (content) => {
        if (noteInput && noteInput.value === content) return;
        if (noteInput) noteInput.value = content;
        scheduleNoteAutosave();
      },
    });
    showNoteEdit();
    window.addEventListener("pagehide", onItemPageLeave);
    window.addEventListener("beforeunload", onItemPageLeave);
    document.addEventListener("visibilitychange", onItemVisibilityChange);
  }

  async function saveNoteState() {
    clearTimeout(NOTE_AUTOSAVE_TIMER);
    NOTE_AUTOSAVE_TIMER = null;
    syncInputFromEditor();
    const key = progressKey(SLUG, TYPE, ITEM_ID);
    const input = document.getElementById("item-note-input");
    const status = document.getElementById("item-note-status");
    const text = input ? input.value : "";
    const next = {
      ...(NOTE_RECORD || {}),
      key,
      slug: SLUG,
      courseId: `${TYPE}::${ITEM_ID}`,
      notes: text,
      itemChat: CHAT_HISTORY,
      updatedAt: new Date().toISOString(),
    };
    await EM_DB.DB.put("progress", next);
    NOTE_RECORD = next;
    LAST_SAVED_NOTE = text;
    NOTE_DIRTY = false;
    if (status) status.textContent = `Enregistré à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} ✅`;
  }

  function renderAiMessages() {
    const box = document.getElementById("item-ai-messages");
    if (!box) return;
    if (!CHAT_HISTORY.length) {
      box.innerHTML = `<div style="font-size:12.5px; color:var(--muted); padding:10px 0;">Démarre une conversation dédiée à ce ${EM_COMMON.escapeHtml(meta().label.toLowerCase())} ou utilise un raccourci ci-dessus.</div>`;
      return;
    }
    box.innerHTML = CHAT_HISTORY.map((msg) => {
      const isUser = msg.role === "user";
      const html = isUser
        ? EM_COMMON.escapeHtml(msg.content).replace(/\n/g, "<br>")
        : (EM_COMMON.renderAiText ? EM_COMMON.renderAiText(msg.content) : EM_COMMON.escapeHtml(msg.content));
      return `
        <div style="align-self:${isUser ? "flex-end" : "flex-start"}; max-width:92%; padding:10px 14px; border-radius:12px; background:${isUser ? "var(--primary)" : "var(--surface-2)"}; color:${isUser ? "#fff" : "var(--text)"}; font-size:13.5px; line-height:1.5;">
          <div class="markdown-body" style="color:inherit;">${html}</div>
        </div>
      `;
    }).join("");
    if (EM_COMMON.renderMath) EM_COMMON.renderMath(box);
    box.scrollTop = box.scrollHeight;
  }

  async function sendAiMessage(text) {
    const prompt = String(text || "").trim();
    if (!prompt) return;
    const sendBtn = document.getElementById("item-ai-send-btn");
    const input = document.getElementById("item-ai-input");
    const incNotes = document.getElementById("item-ai-include-notes")?.checked;
    if (incNotes) syncInputFromEditor();
    const notesText = incNotes ? (document.getElementById("item-note-input")?.value || "").trim() : "";

    CHAT_HISTORY.push({ role: "user", content: prompt });
    if (input) input.value = "";
    renderAiMessages();
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.textContent = "…";
    }
    try {
      const system = [
        meta().systemRole,
        `Matière : ${SUBJECT?.name || SLUG}.`,
        `Élément (${meta().label}) : ${ITEM?.title || ITEM_ID}.`,
        notesText ? `\nNotes de l'étudiant :\n${notesText.slice(0, 6000)}` : "",
        EM_COMMON.LATEX_INSTRUCTION || "",
      ].filter(Boolean).join("\n");

      const reply = await window.EM_AI.callAI({
        system,
        messages: CHAT_HISTORY.slice(-12),
        task: "chat",
      });
      CHAT_HISTORY.push({ role: "assistant", content: String(reply || "").trim() || "(Réponse vide)" });
      renderAiMessages();
      await saveNoteState();
    } catch (err) {
      CHAT_HISTORY.push({ role: "assistant", content: `⚠️ ${err?.message || "Erreur lors de l'appel IA."}` });
      renderAiMessages();
    } finally {
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = "Envoyer →";
      }
    }
  }

  function bindControls() {
    const renameBtn = document.getElementById("item-rename-btn");
    const deleteBtn = document.getElementById("item-delete-btn");
    const key = subjectItemsKey(TYPE);
    const isCustom = Array.isArray(SUBJECT?.[key]) && SUBJECT[key].some((it) => String(it.id) === String(ITEM_ID));

    if (renameBtn) {
      renameBtn.style.display = isCustom ? "" : "none";
      renameBtn.onclick = async () => {
        const nextTitle = prompt("Nouveau titre :", ITEM?.title || "");
        if (!nextTitle || !nextTitle.trim()) return;
        const fresh = await EM_DB.getSubject(SLUG);
        const list = Array.isArray(fresh?.[key]) ? fresh[key] : [];
        const target = list.find((it) => String(it.id) === String(ITEM_ID));
        if (!target) return;
        target.title = nextTitle.trim();
        await EM_DB.saveSubject(fresh);
        ITEM.title = target.title;
        document.getElementById("item-title").textContent = target.title;
        document.getElementById("bc-item").textContent = target.title;
        document.title = `EducMaths — ${target.title}`;
        EM_COMMON.toast("Renommé ✅");
      };
    }

    if (deleteBtn) {
      deleteBtn.style.display = isCustom ? "" : "none";
      deleteBtn.onclick = async () => {
        if (!confirm(`Supprimer « ${ITEM?.title || ""} » et ses fichiers associés ?`)) return;
        const fresh = await EM_DB.getSubject(SLUG);
        fresh[key] = (fresh[key] || []).filter((it) => String(it.id) !== String(ITEM_ID));
        await EM_DB.saveSubject(fresh);
        await EM_DB.DB.delete("progress", progressKey(SLUG, TYPE, ITEM_ID)).catch(() => {});
        // Supprime aussi les fichiers cloud rattachés
        if (window.EM_CLOUD?.isEnabled?.() && window.EM_CLOUD_FILES?.deleteCourseFile) {
          for (const bucket of ["primary", "correction"]) {
            const files = await window.EM_CLOUD.listCourseFiles(SLUG, courseIdForBucket(bucket)).catch(() => []);
            for (const f of files || []) await window.EM_CLOUD_FILES.deleteCourseFile(f).catch(() => {});
          }
        }
        EM_COMMON.toast("Supprimé 🗑");
        location.href = `matiere.html?slug=${encodeURIComponent(SLUG)}&tab=${meta().sectionTab}`;
      };
    }

    const noteInput = document.getElementById("item-note-input");
    const toggleBtn = document.getElementById("item-note-toggle-btn");
    const saveBtn = document.getElementById("item-note-save-btn");
    if (noteInput) {
      noteInput.oninput = () => scheduleNoteAutosave();
    }
    if (toggleBtn) {
      toggleBtn.onclick = () => {
        if (IS_PREVIEW) showNoteEdit();
        else showNotePreview();
      };
    }
    if (saveBtn) {
      saveBtn.onclick = () => saveNoteState()
        .then(() => {
          EM_COMMON.toast("Notes enregistrées ✅");
          if (!IS_PREVIEW) showNotePreview();
        })
        .catch((err) => EM_COMMON.toast(`⚠️ ${err?.message || "Erreur d'enregistrement."}`));
    }

    const sendBtn = document.getElementById("item-ai-send-btn");
    const aiInput = document.getElementById("item-ai-input");
    const clearBtn = document.getElementById("item-ai-clear-btn");
    if (sendBtn && aiInput) {
      sendBtn.onclick = () => sendAiMessage(aiInput.value);
      aiInput.onkeydown = (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          sendAiMessage(aiInput.value);
        }
      };
    }
    if (clearBtn) {
      clearBtn.onclick = async () => {
        CHAT_HISTORY = [];
        renderAiMessages();
        await saveNoteState();
      };
    }
  }

  async function mount() {
    const seq = ++MOUNT_SEQ;
    SLUG = qs("slug");
    TYPE = TYPE_META[qs("type")] ? qs("type") : "td";
    ITEM_ID = qs("id");

    await EM_COMMON.ensureSidebar("subject", { slug: SLUG });
    await EM_DB.ensureLibrarySynced();
    if (seq !== MOUNT_SEQ) return;

    SUBJECT = await EM_DB.getSubject(SLUG);
    if (!SUBJECT) {
      location.href = "index.html";
      return;
    }

    const resolved = resolveItemFromSubjectAndLibrary();
    ITEM = resolved.item;
    if (!ITEM) {
      location.href = `matiere.html?slug=${encodeURIComponent(SLUG)}&tab=${meta().sectionTab}`;
      return;
    }

    const m = meta();
    document.title = `EducMaths — ${ITEM.title}`;
    document.getElementById("bc-subject").href = `matiere.html?slug=${encodeURIComponent(SLUG)}`;
    document.getElementById("bc-subject-text").textContent = SUBJECT.shortName || SUBJECT.name;
    document.getElementById("bc-subject-dot").style.background = SUBJECT.color || "var(--primary)";
    const bcSec = document.getElementById("bc-section");
    bcSec.href = `matiere.html?slug=${encodeURIComponent(SLUG)}&tab=${m.sectionTab}`;
    bcSec.textContent = m.label;
    document.getElementById("bc-item").textContent = ITEM.title;
    document.getElementById("item-title").textContent = `${m.icon} ${ITEM.title}`;
    document.getElementById("item-meta").textContent = `${SUBJECT.name} · ${m.label}${ITEM.date ? " · " + EM_COMMON.fmtDate(ITEM.date) : ""}`;
    document.getElementById("item-ai-title").textContent = m.aiTitle;
    document.getElementById("item-ai-subtitle").textContent = m.aiSub;

    const qpBox = document.getElementById("item-ai-quick-prompts");
    if (qpBox) {
      qpBox.innerHTML = m.quickPrompts
        .map((q) => `<button type="button" class="btn sm ghost" data-qp="${EM_COMMON.escapeHtml(q)}">${EM_COMMON.escapeHtml(q)}</button>`)
        .join("");
      qpBox.querySelectorAll("[data-qp]").forEach((btn) => {
        btn.addEventListener("click", () => sendAiMessage(btn.dataset.qp));
      });
    }

    NOTE_RECORD = await EM_DB.DB.get("progress", progressKey(SLUG, TYPE, ITEM_ID)).catch(() => null);
    const cloudCfg = window.EM_CLOUD?.detectConfig ? await window.EM_CLOUD.detectConfig().catch(() => null) : null;
    const isCloudDb = Boolean(cloudCfg?.enabled || window.EM_CLOUD?.isEnabled?.());
    if (seq !== MOUNT_SEQ) return;
    initNoteEditor(NOTE_RECORD?.notes || "", isCloudDb);
    CHAT_HISTORY = Array.isArray(NOTE_RECORD?.itemChat) ? [...NOTE_RECORD.itemChat] : [];
    renderAiMessages();

    EM_COMMON.initTabs();
    bindControls();
    await renderFiles(seq);
  }

  async function beforeLeave() {
    await flushPendingNoteSave();
    return true;
  }

  function unmount() {
    MOUNT_SEQ++;
    flushPendingNoteSave();
    destroyNoteEditor();
  }

  if (window.EM_ROUTER) {
    EM_ROUTER.registerPage("item.html", { mount, unmount, beforeLeave });
  } else {
    mount();
  }
})();
