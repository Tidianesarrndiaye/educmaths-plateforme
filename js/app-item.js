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

  let SLUG = "";
  let TYPE = "td";
  let ITEM_ID = "";
  let SUBJECT = null;
  let ITEM = null;
  let NOTE_RECORD = null;
  let CONTENT_CTRL = null;
  let TRANSCRIPTION_CTRL = null;
  let ITEM_SESSION = null;
  let ITEM_SESSIONS_UI = null;
  let ITEM_CLEARED_DISPLAY = new Set();
  let ITEM_SUGGESTIONS_BUSY = false;
  let ITEM_UPLOADED_FILES = { primary: [], correction: [], isCloud: false };
  let ITEM_FILE_BLOCKS_CACHE = { key: "", blocks: [] };
  let MOUNT_SEQ = 0;
  let SIDEBAR = null;

  const MAX_ATTACH_BYTES = 18 * 1024 * 1024;

  function listItemSourceDescriptors() {
    const out = [];
    for (const doc of ITEM?.primaryFiles || []) {
      if (doc?.file) {
        out.push({ kind: "lib", roleLabel: "Énoncé / Sujet", title: doc.title || doc.file.split("/").pop(), file: doc.file });
      }
    }
    for (const doc of ITEM?.correctionFiles || []) {
      if (doc?.file) {
        out.push({ kind: "lib", roleLabel: "Corrigé", title: doc.title || doc.file.split("/").pop(), file: doc.file });
      }
    }
    const isCloud = Boolean(ITEM_UPLOADED_FILES?.isCloud);
    for (const [bucket, roleLabel] of [["primary", "Énoncé / Sujet joint"], ["correction", "Corrigé joint"]]) {
      for (const f of ITEM_UPLOADED_FILES?.[bucket] || []) {
        if (isCloud && f?.r2_key) {
          const title = String(f.rel_path || "").split("/").pop() || "fichier";
          out.push({ kind: "r2", roleLabel, title, r2Key: f.r2_key, size: Number(f.size_bytes) || 0 });
        } else if (f?.file) {
          const title = f.name || String(f.file).split("/").pop() || "fichier";
          out.push({ kind: "lib", roleLabel, title, file: f.file, size: Number(f.size) || 0 });
        }
      }
    }
    return out;
  }

  function updateItemFilesCheckboxLabel() {
    const lbl = document.getElementById("item-ai-include-files-label");
    if (!lbl) return;
    const count = listItemSourceDescriptors().length;
    lbl.textContent = count > 0
      ? `Inclure les supports (${count})`
      : "Inclure les supports";
  }

  async function fetchR2FileBlock(r2Key, title, sizeBytes) {
    if (!r2Key || !window.EM_CLOUD?.getSignedR2Url) return null;
    if (sizeBytes > MAX_ATTACH_BYTES) {
      return { type: "text", text: `[Fichier « ${title} » trop volumineux (${Math.round(sizeBytes / 1048576)} Mo) pour être joint intégralement]` };
    }
    try {
      const url = await window.EM_CLOUD.getSignedR2Url(r2Key, "get");
      const res = await fetch(url);
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size === 0 || blob.size > MAX_ATTACH_BYTES) return null;
      const fileKind = EM_COMMON.fileKindFromExt ? EM_COMMON.fileKindFromExt(title || r2Key) : "other";
      if (fileKind === "pdf" || fileKind === "image") {
        if (/^text\/html/i.test(blob.type || "")) return null;
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        if (!base64) return null;
        const mime = fileKind === "pdf" ? "application/pdf" : (blob.type || "image/png");
        return { type: fileKind === "pdf" ? "document" : "image", source: { type: "base64", media_type: mime, data: base64 } };
      }
      const text = await blob.text();
      return text.trim() ? { type: "text", text: `[Document « ${title} »]\n\n${text.slice(0, 40000)}` } : null;
    } catch (_) {
      return null;
    }
  }

  async function collectItemFileBlocks() {
    const descriptors = listItemSourceDescriptors();
    if (!descriptors.length) return [];
    const cacheKey = `${SLUG}::${TYPE}::${ITEM_ID}::${descriptors.map((d) => d.r2Key || d.file).join("|")}`;
    if (ITEM_FILE_BLOCKS_CACHE.key === cacheKey && ITEM_FILE_BLOCKS_CACHE.blocks.length) {
      return ITEM_FILE_BLOCKS_CACHE.blocks;
    }
    const blocks = [];
    for (const d of descriptors) {
      let block = null;
      if (d.kind === "r2") {
        block = await fetchR2FileBlock(d.r2Key, d.title, d.size || 0);
      } else if (d.file && EM_COMMON.fetchLibraryFileBlock) {
        if ((d.size || 0) > MAX_ATTACH_BYTES) {
          block = { type: "text", text: `[Fichier « ${d.title} » trop volumineux pour être joint intégralement]` };
        } else {
          const fileKind = EM_COMMON.fileKindFromExt ? EM_COMMON.fileKindFromExt(d.file) : "other";
          block = await EM_COMMON.fetchLibraryFileBlock(d.file, fileKind, d.title);
        }
      }
      if (block) {
        blocks.push({ type: "text", text: `${d.roleLabel} : « ${d.title} »` });
        blocks.push(block);
      }
    }
    ITEM_FILE_BLOCKS_CACHE = { key: cacheKey, blocks };
    return blocks;
  }

  function itemSuggestionsSettingKey() {
    return `item_ai_suggestions::${itemContextKey()}`;
  }

  function autoResizeItemAiInput(el = document.getElementById("item-ai-input")) {
    if (!el) return;
    el.style.height = "40px";
    const maxH = 150;
    const nextH = Math.min(maxH, Math.max(40, el.scrollHeight || 40));
    el.style.height = `${nextH}px`;
    el.style.overflowY = (el.scrollHeight || 0) > maxH ? "auto" : "hidden";
  }

  function setItemSuggestionsCollapsed(collapsed) {
    const box = document.getElementById("item-ai-suggestions");
    const toggle = document.getElementById("item-ai-suggestions-toggle");
    if (!box || !toggle) return;
    box.classList.toggle("is-collapsed", Boolean(collapsed));
    toggle.textContent = collapsed ? "▸" : "▾";
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.title = collapsed ? "Afficher les suggestions" : "Replier les suggestions";
  }

  function renderItemSuggestions(items) {
    const qpBox = document.getElementById("item-ai-quick-prompts");
    if (!qpBox) return;
    const list = Array.isArray(items) && items.length ? items : meta().quickPrompts;
    qpBox.replaceChildren();
    for (const q of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "context-chat-suggestion";
      btn.textContent = q;
      btn.addEventListener("click", () => {
        setItemSuggestionsCollapsed(true);
        sendAiMessage(q, { allowStartFromClosed: true });
      });
      qpBox.appendChild(btn);
    }
  }

  async function loadItemSuggestions() {
    const stored = window.EM_DB?.getSetting
      ? await EM_DB.getSetting(itemSuggestionsSettingKey(), []).catch(() => [])
      : [];
    renderItemSuggestions(Array.isArray(stored) && stored.length ? stored : meta().quickPrompts);
    const hasMsgs = Boolean(ITEM_SESSION?.messages?.length);
    setItemSuggestionsCollapsed(hasMsgs);
  }

  async function refineItemSuggestions() {
    if (ITEM_SUGGESTIONS_BUSY || !window.EM_AI?.generateSuggestions) return;
    ITEM_SUGGESTIONS_BUSY = true;
    const btn = document.getElementById("item-ai-suggestions-refine");
    if (btn) btn.disabled = true;
    try {
      const settingKey = itemSuggestionsSettingKey();
      const existing = await EM_DB.getSetting(settingKey, []).catch(() => []);
      const notesText = document.getElementById("item-ai-include-notes")?.checked
        ? await collectItemNotesContext()
        : "";
      const recentHistory = (ITEM_SESSION?.messages || [])
        .filter((item) => item.role === "user")
        .slice(-8)
        .map((item) => ({ text: typeof item.text === "string" ? item.text : String(item.content || "") }));
      const fileBlocks = document.getElementById("item-ai-include-files")?.checked
        ? await collectItemFileBlocks()
        : [];
      const blocks = [
        {
          type: "text",
          text: `Matière : ${SUBJECT?.name || SLUG}\nType : ${meta().label}\nTitre : ${ITEM?.title || ITEM_ID}`,
        },
        ...fileBlocks,
        ...(notesText ? [{ type: "text", text: `Notes de l'étudiant :\n${notesText.slice(0, 4000)}` }] : []),
      ];
      const suggestions = await EM_AI.generateSuggestions({
        blocks,
        history: recentHistory,
        existing: Array.isArray(existing) ? existing : meta().quickPrompts,
        count: 5,
        cacheKey: `item-suggestions::${itemContextKey()}`,
      });
      if (Array.isArray(suggestions) && suggestions.length) {
        await EM_DB.setSetting(settingKey, suggestions).catch(() => {});
        renderItemSuggestions(suggestions);
        setItemSuggestionsCollapsed(false);
      }
    } catch (_) {
      /* Optionnel : ne bloque jamais le chat */
    } finally {
      ITEM_SUGGESTIONS_BUSY = false;
      if (btn) btn.disabled = false;
    }
  }

  function itemCourseId() {
    return `${TYPE}::${ITEM_ID}`;
  }

  function itemAsCourseObject() {
    return { id: itemCourseId(), title: ITEM?.title || ITEM_ID };
  }

  function itemContextKey() {
    return `item::${SLUG}::${TYPE}::${ITEM_ID}`;
  }

  function itemContextLabel() {
    return `${SUBJECT?.shortName || SUBJECT?.name || SLUG} · ${ITEM?.title || ITEM_ID}`;
  }

  function hasSessionManager() {
    return Boolean(window.EM_CONTEXT_CHAT?.loadAllSessions && window.EM_CONTEXT_CHAT?.createSessionForContext);
  }

  function normalizeLegacyMsg(msg) {
    const raw = typeof msg?.text === "string"
      ? msg.text
      : (typeof msg?.content === "string" ? msg.content : String(msg?.content?.text ?? ""));
    return {
      role: msg?.role === "user" ? "user" : "assistant",
      text: raw,
      timestamp: msg?.timestamp || Date.now(),
    };
  }

  async function loadItemSessions() {
    const key = itemContextKey();
    if (!hasSessionManager()) {
      const legacy = Array.isArray(NOTE_RECORD?.itemChat) ? NOTE_RECORD.itemChat.map(normalizeLegacyMsg) : [];
      ITEM_SESSION = {
        id: `local_${key}`,
        title: ITEM?.title || itemContextLabel(),
        contextKey: key,
        contextLabel: itemContextLabel(),
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: legacy,
      };
      return;
    }
    await window.EM_CONTEXT_CHAT.loadAllSessions();
    const existingForCtx = window.EM_CONTEXT_CHAT.getSessionsForContext(key);
    const legacy = Array.isArray(NOTE_RECORD?.itemChat) ? NOTE_RECORD.itemChat : [];
    if (!existingForCtx.length && legacy.length && !NOTE_RECORD?.itemChatMigrated) {
      const migrated = {
        id: `cs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: window.EM_CONTEXT_CHAT.autoTitleFromText(
          (legacy.find((m) => m.role === "user")?.text || legacy.find((m) => m.role === "user")?.content || ""),
          itemContextLabel()
        ),
        contextKey: key,
        contextLabel: itemContextLabel(),
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: legacy.map(normalizeLegacyMsg),
      };
      await window.EM_CONTEXT_CHAT.upsertSession(migrated);
      NOTE_RECORD = {
        ...(NOTE_RECORD || {}),
        key: progressKey(SLUG, TYPE, ITEM_ID),
        slug: SLUG,
        courseId: `${TYPE}::${ITEM_ID}`,
        notes: NOTE_RECORD?.notes || "",
        itemChatMigrated: true,
        updatedAt: new Date().toISOString(),
      };
      await EM_DB.DB.put("progress", NOTE_RECORD).catch(() => {});
    }
    ITEM_SESSION = window.EM_CONTEXT_CHAT.getActiveSession(key);
  }

  function updateItemSessionUI() {
    const isClosed = Boolean(ITEM_SESSION && ITEM_SESSION.status === "closed");
    const closedNotice = document.getElementById("item-ai-closed-notice");
    const composerRow = document.getElementById("item-ai-composer-row");
    const clearBtn = document.getElementById("item-ai-clear-btn");
    if (closedNotice) closedNotice.hidden = !isClosed;
    if (composerRow) composerRow.style.display = isClosed ? "none" : "flex";
    if (clearBtn) {
      const hasMsgs = Boolean(ITEM_SESSION?.messages?.length);
      clearBtn.hidden = !hasMsgs;
      const isCleared = Boolean(ITEM_SESSION && ITEM_CLEARED_DISPLAY.has(ITEM_SESSION.id));
      clearBtn.textContent = isCleared ? "↺ Réafficher" : "Effacer";
    }
    ITEM_SESSIONS_UI?.update();
  }

  function mountItemSessionsUI() {
    const mountEl = document.getElementById("item-ai-sessions-mount");
    if (!mountEl || !window.EM_CONTEXT_CHAT?.createInlineSessionsUI) return;
    ITEM_SESSIONS_UI?.destroy?.();
    ITEM_SESSIONS_UI = window.EM_CONTEXT_CHAT.createInlineSessionsUI({
      container: mountEl,
      contextKey: itemContextKey(),
      contextLabel: itemContextLabel(),
      defaultFilter: "current",
      getCurrentSession: () => ITEM_SESSION,
      isViewCleared: (id) => ITEM_CLEARED_DISPLAY.has(id),
      onSelectSession: (session) => {
        ITEM_SESSION = session;
        updateItemSessionUI();
        renderAiMessages();
        setItemSuggestionsCollapsed(Boolean(ITEM_SESSION?.messages?.length));
      },
      onNewSession: async () => {
        if (!hasSessionManager()) return;
        ITEM_SESSION = await window.EM_CONTEXT_CHAT.createSessionForContext({
          contextKey: itemContextKey(),
          contextLabel: itemContextLabel(),
          closePrevious: true,
        });
        ITEM_CLEARED_DISPLAY.delete(ITEM_SESSION.id);
        updateItemSessionUI();
        renderAiMessages();
        setItemSuggestionsCollapsed(false);
        document.getElementById("item-ai-input")?.focus();
      },
      onCloseSession: async (id) => {
        if (!hasSessionManager()) return;
        await window.EM_CONTEXT_CHAT.closeSession(id);
        updateItemSessionUI();
      },
      onDeleteSession: async (id) => {
        if (!hasSessionManager()) return;
        await window.EM_CONTEXT_CHAT.deleteSessionById(id);
        ITEM_CLEARED_DISPLAY.delete(id);
        if (ITEM_SESSION?.id === id) {
          ITEM_SESSION = window.EM_CONTEXT_CHAT.getActiveSession(itemContextKey());
        }
        updateItemSessionUI();
        renderAiMessages();
      },
      onToggleClearView: () => {
        if (!ITEM_SESSION) return;
        if (ITEM_CLEARED_DISPLAY.has(ITEM_SESSION.id)) ITEM_CLEARED_DISPLAY.delete(ITEM_SESSION.id);
        else ITEM_CLEARED_DISPLAY.add(ITEM_SESSION.id);
        updateItemSessionUI();
        renderAiMessages();
      },
    });
  }

  function meta() {
    return TYPE_META[TYPE] || TYPE_META.td;
  }

  function excludedItemFilesForCurrent() {
    const map = SUBJECT?.excludedItemFiles;
    if (!map || typeof map !== "object") return new Set();
    const list = map[`${TYPE}::${ITEM_ID}`];
    return new Set(Array.isArray(list) ? list : []);
  }

  function isCorrectionLinkedToTd(corr, td) {
    if (!corr || !td) return false;
    if (td.group && corr.group) return corr.group === td.group;
    return td.number != null && corr.number === td.number;
  }

  function isCorrectionSharedAcrossTds(filePath) {
    if (!filePath || TYPE !== "td") return false;
    const lib = EM_DB.getSubjectLibrary(SLUG) || {};
    const excludedTd = new Set(SUBJECT?.excludedTdFiles || []);
    const tds = (Array.isArray(lib.tdStatements) ? lib.tdStatements : []).filter((d) => !excludedTd.has(d.file));
    const corrs = Array.isArray(lib.correctionStatements) ? lib.correctionStatements : [];
    const corr = corrs.find((c) => c.file === filePath);
    if (!corr || (corr.number == null && !corr.group)) return false;
    let count = 0;
    for (const td of tds) {
      if (!isCorrectionLinkedToTd(corr, td)) continue;
      const tdKey = `td::${EM_COMMON.slugify(td.title || td.file)}`;
      const hidden = new Set(SUBJECT?.excludedItemFiles?.[tdKey] || []);
      if (!hidden.has(filePath)) count += 1;
    }
    return count > 1;
  }

  function resolveItemFromSubjectAndLibrary() {
    const key = subjectItemsKey(TYPE);
    const list = Array.isArray(SUBJECT?.[key]) ? SUBJECT[key] : [];
    const custom = list.find((it) => String(it.id) === String(ITEM_ID));
    if (custom) return { item: custom, isCustom: true };

    const hiddenForItem = excludedItemFilesForCurrent();
    const titleOverrides = SUBJECT?.itemTitleOverrides && typeof SUBJECT.itemTitleOverrides === "object"
      ? SUBJECT.itemTitleOverrides
      : {};
    const overrideTitle = titleOverrides[`${TYPE}::${ITEM_ID}`];
    const lib = EM_DB.getSubjectLibrary(SLUG) || {};
    if (TYPE === "td") {
      const excludedTd = new Set(SUBJECT?.excludedTdFiles || []);
      const excludedCorr = new Set(SUBJECT?.excludedCorrectionFiles || []);
      const tds = (Array.isArray(lib.tdStatements) ? lib.tdStatements : [])
        .filter((d) => !excludedTd.has(d.file));
      const corrs = (Array.isArray(lib.correctionStatements) ? lib.correctionStatements : [])
        .filter((c) => !excludedCorr.has(c.file) && !hiddenForItem.has(c.file));
      const match = tds.find((d) => EM_COMMON.slugify(d.title || d.file) === ITEM_ID);
      if (match) {
        const linkedCorrs = corrs.filter((c) => isCorrectionLinkedToTd(c, match));
        return {
          isCustom: false,
          item: {
            id: ITEM_ID,
            title: overrideTitle || match.title || (match.number != null ? `${match.label || "TD"} ${match.number}` : match.file.split("/").pop()),
            number: match.number ?? null,
            label: match.label || "TD",
            primaryFiles: hiddenForItem.has(match.file)
              ? []
              : [{ title: match.title || match.file.split("/").pop(), file: match.file }],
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
            title: overrideTitle || "Corrections générales",
            primaryFiles: [],
            correctionFiles: general.map((c) => ({ title: c.title || c.file.split("/").pop(), file: c.file })),
          },
        };
      }
    } else if (TYPE === "complement") {
      const excludedComp = new Set(SUBJECT?.excludedComplementFiles || []);
      const comps = (Array.isArray(lib.complements) ? lib.complements : [])
        .filter((d) => !excludedComp.has(d.file) && !hiddenForItem.has(d.file));
      const match = comps.find((d) => (d.id || EM_COMMON.slugify(d.title || d.file)) === ITEM_ID);
      if (match) {
        return {
          isCustom: false,
          item: {
            id: ITEM_ID,
            title: overrideTitle || match.title || match.file.split("/").pop(),
            primaryFiles: [{ title: match.title || match.file.split("/").pop(), file: match.file }],
            correctionFiles: [],
          },
        };
      }
    }
    return { item: null, isCustom: false };
  }

  async function askSharedFileDeleteChoice(fileLabel) {
    return new Promise((resolve) => {
      const existing = document.getElementById("em-shared-delete-modal");
      if (existing) existing.remove();
      const backdrop = document.createElement("div");
      backdrop.id = "em-shared-delete-modal";
      backdrop.className = "modal-backdrop";
      backdrop.style.display = "flex";
      backdrop.innerHTML = `
        <div class="modal" style="max-width:440px;">
          <h3>Retirer ou supprimer ce corrigé ?</h3>
          <p style="font-size:13px; color:var(--muted); margin:8px 0 16px;">
            <strong>${EM_COMMON.escapeHtml(fileLabel)}</strong> est aussi rattaché à un autre TD/TP portant le même numéro.
          </p>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <button type="button" class="btn primary" data-choice="detach">Retirer uniquement de ce TD/TP</button>
            <button type="button" class="btn danger" data-choice="global">Supprimer définitivement (partout + stockage)</button>
            <button type="button" class="btn ghost" data-choice="cancel">Annuler</button>
          </div>
        </div>
      `;
      const finish = (val) => {
        backdrop.remove();
        resolve(val);
      };
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) finish("cancel");
        const choice = e.target?.closest?.("[data-choice]")?.dataset?.choice;
        if (choice) finish(choice);
      });
      document.body.appendChild(backdrop);
    });
  }

  async function removeLibraryDocument(bucket, doc, { isCloud }) {
    if (!doc?.file) return false;
    const relPath = doc.file;
    const fileLabel = doc.title || relPath.split("/").pop() || relPath;
    const isCorr = bucket === "correction";
    const shared = isCorr && isCorrectionSharedAcrossTds(relPath);

    let mode = "global";
    if (shared) {
      mode = await askSharedFileDeleteChoice(fileLabel);
      if (mode === "cancel") return false;
    } else {
      const ok = confirm(
        `Supprimer « ${fileLabel} » ?\n\nLe fichier sera retiré de la plateforme, exclu de la base et supprimé du stockage s'il y est présent.`
      );
      if (!ok) return false;
    }

    const fresh = await EM_DB.getSubject(SLUG);
    if (!fresh) return false;

    if (mode === "detach") {
      const itemKey = `${TYPE}::${ITEM_ID}`;
      fresh.excludedItemFiles = fresh.excludedItemFiles && typeof fresh.excludedItemFiles === "object"
        ? { ...fresh.excludedItemFiles }
        : {};
      const list = Array.isArray(fresh.excludedItemFiles[itemKey]) ? fresh.excludedItemFiles[itemKey] : [];
      fresh.excludedItemFiles[itemKey] = Array.from(new Set([...list, relPath]));
      await EM_DB.saveSubject(fresh);
      SUBJECT = fresh;
      SIDEBAR?.syncSubject?.(SUBJECT.slug || SLUG, meta().sectionTab, { reloadSubjects: true, itemId: ITEM_ID, courseId: null });
      EM_COMMON.toast("Corrigé retiré de ce TD/TP ✅");
      return true;
    }

    const excludedField = isCorr
      ? "excludedCorrectionFiles"
      : (TYPE === "complement" ? "excludedComplementFiles" : (TYPE === "exam" ? "excludedExamFiles" : "excludedTdFiles"));
    fresh[excludedField] = Array.from(new Set([...(fresh[excludedField] || []), relPath]));
    await EM_DB.saveSubject(fresh);
    SUBJECT = fresh;

    if (isCloud) {
      // Tente aussi de supprimer le fichier correspondant dans R2 / Supabase + RAG
      try {
        const semId = window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
        const cleanRel = String(relPath).replace(/^\/+/, "").replace(/\\/g, "/");
        if (window.EM_CLOUD?.deleteRagChunksForFile) {
          await window.EM_CLOUD.deleteRagChunksForFile({ semesterId: semId, relPath: cleanRel }).catch(() => {});
        }
        if (window.EM_CLOUD?.listLibraryFiles && window.EM_CLOUD_FILES?.deleteCourseFile) {
          const allFiles = await window.EM_CLOUD.listLibraryFiles(semId).catch(() => []);
          const targetRow = (allFiles || []).find((f) => String(f.rel_path || "").replace(/^\/+/, "") === cleanRel);
          if (targetRow) await window.EM_CLOUD_FILES.deleteCourseFile(targetRow).catch(() => {});
        }
      } catch (_) { /* best-effort */ }
    } else {
      try {
        const res = await fetch("/api/files/delete-source", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ relPath }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data?.librarySynced && typeof EM_DB.syncLibrary === "function") {
            const libRes = await fetch("/api/library", { cache: "no-store" }).catch(() => null);
            const libData = libRes?.ok ? await libRes.json().catch(() => null) : null;
            if (libData?.library) await EM_DB.syncLibrary(libData.library).catch(() => {});
          }
        } else {
          console.warn("Suppression disque non effectuée :", res.status);
        }
      } catch (err) {
        console.warn("Serveur local injoignable pour la suppression disque :", err);
      }
    }

    SIDEBAR?.syncSubject?.(SUBJECT.slug || SLUG, meta().sectionTab, { reloadSubjects: true, itemId: ITEM_ID, courseId: null });
    EM_COMMON.toast("Fichier supprimé 🗑");
    return true;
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
    ITEM_UPLOADED_FILES = { primary: primaryUploads || [], correction: secondaryUploads || [], isCloud };
    ITEM_FILE_BLOCKS_CACHE = { key: "", blocks: [] };
    updateItemFilesCheckboxLabel();

    const buildSection = (bucket, title, subtitle, btnLabel, libDocs, uploads) => {
      const libHtml = (libDocs || []).map((doc, idx) => {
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
          <div style="display:flex; gap:6px; flex-shrink:0; align-items:center;">
            <a class="btn primary sm" href="${safeHref}" target="_blank" rel="noopener noreferrer" data-no-spa="true">▶ Lire</a>
            <button type="button" class="btn sm ghost" data-lib-replace="${EM_COMMON.escapeHtml(doc.file)}" data-lib-label="${EM_COMMON.escapeHtml(doc.title || doc.file.split("/").pop())}" title="Remplacer ce fichier source et réindexer" aria-label="Remplacer">🔄</button>
            <button type="button" class="btn sm danger" data-lib-del="${bucket}:${idx}" title="Supprimer ou retirer ce fichier" aria-label="Supprimer">🗑</button>
          </div>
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
            <div style="display:flex; gap:6px; flex-shrink:0; align-items:center;">
              ${readControl}
              <button type="button" class="btn sm ghost" data-up-replace="${bucket}:${idx}" title="Remplacer ce fichier et réindexer" aria-label="Remplacer">🔄</button>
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

    mountEl.querySelectorAll("[data-lib-replace]").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.EM_CLOUD_FILES?.promptReplaceSourceFile?.({
          relPath: btn.dataset.libReplace,
          semesterId: semId,
          subjectSlug: SLUG,
          label: btn.dataset.libLabel || btn.dataset.libReplace,
          buttonEl: btn,
          onDone: () => renderFiles(seq),
        });
      });
    });

    mountEl.querySelectorAll("[data-lib-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const [bucket, idxStr] = btn.dataset.libDel.split(":");
        const idx = Number(idxStr);
        const list = bucket === "correction" ? (ITEM.correctionFiles || []) : (ITEM.primaryFiles || []);
        const doc = list[idx];
        if (!doc) return;
        btn.disabled = true;
        try {
          const removed = await removeLibraryDocument(bucket, doc, { isCloud });
          if (!removed) return;
          const resolved = resolveItemFromSubjectAndLibrary();
          if (!resolved.item) {
            location.href = `matiere.html?slug=${encodeURIComponent(SLUG)}&tab=${m.sectionTab}`;
            return;
          }
          ITEM = resolved.item;
          await renderFiles(seq);
        } catch (err) {
          EM_COMMON.toast(`⚠️ ${err?.message || "Suppression impossible."}`);
        } finally {
          btn.disabled = false;
        }
      });
    });

    mountEl.querySelectorAll("[data-up-replace]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [bucket, idxStr] = btn.dataset.upReplace.split(":");
        const idx = Number(idxStr);
        const row = getBucketArr(bucket)[idx];
        if (!row) return;
        const cid = courseIdForBucket(bucket);
        if (isCloud) {
          window.EM_CLOUD_FILES?.promptReplaceSourceFile?.({
            r2Key: row.r2_key || "",
            relPath: row.rel_path || "",
            semesterId: row.semester_id || semId,
            subjectSlug: row.subject_slug || SLUG,
            courseId: row.course_id || cid,
            label: String(row.rel_path || "").split("/").pop() || "fichier",
            oldSizeBytes: row.size_bytes || 0,
            buttonEl: btn,
            onDone: () => renderFiles(seq),
          });
        } else if (row.file) {
          window.EM_CLOUD_FILES?.promptReplaceSourceFile?.({
            relPath: row.file,
            subjectSlug: SLUG,
            courseId: cid,
            label: row.name || String(row.file).split("/").pop() || "fichier",
            oldSizeBytes: row.size || 0,
            buttonEl: btn,
            onDone: () => renderFiles(seq),
          });
        }
      });
    });

    mountEl.querySelectorAll("[data-up-trigger]").forEach((btn) => {
      const bucket = btn.dataset.upTrigger;
      const input = mountEl.querySelector(`#item-upload-${bucket}`);
      if (!input) return;
      const cardEl = btn.closest(".card");
      if (cardEl) EM_COMMON.bindDropTarget?.(cardEl, input);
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

  async function migrateLegacySingleNote() {
    const legacyText = String(NOTE_RECORD?.notes || "");
    if (!legacyText.trim() || NOTE_RECORD?.notesMigrated) return;
    if (!window.EM_DB?.listCourseNotes || !window.EM_DB?.saveCourseNote) return;
    try {
      const existing = await EM_DB.listCourseNotes(SLUG, itemCourseId());
      if (Array.isArray(existing) && existing.length === 0) {
        await EM_DB.saveCourseNote(SLUG, itemCourseId(), null, "Note principale", legacyText);
      }
      NOTE_RECORD = {
        ...(NOTE_RECORD || {}),
        key: progressKey(SLUG, TYPE, ITEM_ID),
        slug: SLUG,
        courseId: itemCourseId(),
        notesMigrated: true,
        updatedAt: new Date().toISOString(),
      };
      await EM_DB.DB.put("progress", NOTE_RECORD).catch(() => {});
    } catch (_) {
      // Serveur local hors ligne : on retentera au prochain chargement
    }
  }

  async function collectItemNotesContext() {
    const cid = itemCourseId();
    try {
      const list = await EM_DB.listCourseNotes(SLUG, cid);
      if (Array.isArray(list) && list.length) {
        const parts = [];
        for (const n of list) {
          const full = await EM_DB.readCourseNote(SLUG, cid, n.name).catch(() => null);
          if (full?.text?.trim()) {
            parts.push(`### ${full.title || n.title || "Note"}\n${full.text.trim()}`);
          }
        }
        if (parts.length) return parts.join("\n\n").slice(0, 8000);
      }
    } catch (_) {
      // Repli sur la note active / héritée
    }
    const activeText = (document.getElementById("note-text")?.value || "").trim();
    if (activeText) return activeText.slice(0, 8000);
    return String(NOTE_RECORD?.notes || "").trim().slice(0, 8000);
  }

  function initItemNotesAndDictation() {
    TRANSCRIPTION_CTRL?.destroy?.();
    CONTENT_CTRL?.destroy?.();
    TRANSCRIPTION_CTRL = null;
    CONTENT_CTRL = null;

    if (!window.EM_COURS_NOTES?.initContentTab) return;
    const itemLabel = TYPE === "exam" ? "cet examen"
      : (TYPE === "complement" ? "ce complément" : "ce TD/TP");

    CONTENT_CTRL = EM_COURS_NOTES.initContentTab({
      getSubject: () => SUBJECT,
      getCourse: () => itemAsCourseObject(),
      getSlug: () => SLUG,
      getCourseId: () => itemCourseId(),
      getProgress: () => NOTE_RECORD || { key: progressKey(SLUG, TYPE, ITEM_ID), slug: SLUG, courseId: itemCourseId(), content: { attachments: [] } },
      getNavigationSeq: () => MOUNT_SEQ,
      getItemLabel: () => itemLabel,
      qsc: (name) => qs(name) || null,
      openViewerForAttachment: () => {},
      base64ToBlobUrl: () => "",
      fileInputToAttachment: async () => null,
      formatTranscriptWithAI: (rawText, options = {}) => {
        const { excludeNoteName = EM_COURS_NOTES.getCurrentNoteName(), ...rest } = options;
        return EM_COURS_DICTATION_FORMAT.formatTranscriptWithAI(rawText, {
          ...rest,
          subject: SUBJECT,
          course: itemAsCourseObject(),
          excludeNoteName,
        });
      },
      formatAiUsageSuffix: (m) => EM_COURS_DICTATION_FORMAT.formatAiUsageSuffix(m),
      initTranscription: (dictCtx) => {
        if (!window.EM_COURS_DICTATION?.initTranscription) return;
        TRANSCRIPTION_CTRL = EM_COURS_DICTATION.initTranscription({
          getSubject: () => SUBJECT,
          getCourse: () => itemAsCourseObject(),
          ...dictCtx,
        });
      },
    });
  }

  function renderAiMessages() {
    const box = document.getElementById("item-ai-messages");
    if (!box) return;
    if (ITEM_SESSION && ITEM_CLEARED_DISPLAY.has(ITEM_SESSION.id)) {
      const msgCount = ITEM_SESSION.messages?.length || 0;
      box.innerHTML = `
        <div class="context-chat-cleared-banner">
          <div class="context-chat-cleared-icon">🧹</div>
          <div class="context-chat-cleared-title">Affichage effacé</div>
          <div class="context-chat-cleared-text">
            La discussion a été effacée de l’écran.<br>
            L’historique complet (${msgCount} message${msgCount > 1 ? "s" : ""}) reste conservé dans la session.
          </div>
          <button type="button" class="context-chat-btn-restore" id="item-ai-btn-restore">↺ Réafficher la discussion</button>
        </div>
      `;
      box.querySelector("#item-ai-btn-restore")?.addEventListener("click", () => {
        ITEM_CLEARED_DISPLAY.delete(ITEM_SESSION.id);
        updateItemSessionUI();
        renderAiMessages();
      });
      return;
    }
    const msgs = Array.isArray(ITEM_SESSION?.messages) ? ITEM_SESSION.messages : [];
    if (!msgs.length) {
      box.innerHTML = `<div style="font-size:12.5px; color:var(--muted); padding:10px 0;">${ITEM_SESSION?.status === "closed"
        ? "Cette session est terminée et ne contient aucun message."
        : `Démarre une conversation dédiée à ce ${EM_COMMON.escapeHtml(meta().label.toLowerCase())} ou utilise une suggestion ci-dessous.`}</div>`;
      return;
    }
    box.innerHTML = "";
    msgs.forEach((msg) => {
      const isUser = msg.role === "user";
      const bubble = document.createElement("div");
      bubble.className = `item-ai-msg-bubble ${isUser ? "is-user" : "is-assistant"}`;
      bubble.style.cssText = `align-self:${isUser ? "flex-end" : "flex-start"}; max-width:92%; padding:10px 14px; border-radius:12px; background:${isUser ? "var(--primary)" : "var(--surface-2)"}; color:${isUser ? "#fff" : "var(--text)"}; font-size:13.5px; line-height:1.5;`;
      const body = document.createElement("div");
      body.className = "markdown-body";
      body.style.color = "inherit";
      const content = typeof msg.text === "string"
        ? msg.text
        : (typeof msg.content === "string" ? msg.content : String(msg.content?.text ?? ""));
      if (isUser) {
        body.innerHTML = EM_COMMON.escapeHtml(content).replace(/\n/g, "<br>");
      } else if (typeof EM_COMMON.renderAiText === "function") {
        EM_COMMON.renderAiText(body, content);
      } else {
        body.innerHTML = typeof EM_COMMON.renderMarkdown === "function"
          ? EM_COMMON.renderMarkdown(content)
          : EM_COMMON.escapeHtml(content);
        if (typeof EM_COMMON.renderMath === "function") EM_COMMON.renderMath(body);
      }
      bubble.appendChild(body);
      if (!isUser) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "msg-copy-btn";
        copyBtn.title = "Copier la réponse";
        copyBtn.setAttribute("aria-label", "Copier la réponse");
        copyBtn.textContent = "📋";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(content);
            copyBtn.textContent = "✅";
            setTimeout(() => { copyBtn.textContent = "📋"; }, 1200);
          } catch (_) {
            EM_COMMON.toast("Impossible de copier ⚠️");
          }
        });
        bubble.appendChild(copyBtn);
        const metaLabel = msg.modelLabel || [msg.providerLabel, msg.model].filter(Boolean).join(" · ");
        if (metaLabel) {
          const metaEl = document.createElement("div");
          metaEl.className = "context-chat-message-meta";
          metaEl.textContent = msg.fallbackFrom ? `Modèle : ${metaLabel} (bascule auto)` : `Modèle : ${metaLabel}`;
          bubble.appendChild(metaEl);
        }
      }
      box.appendChild(bubble);
    });
    box.scrollTop = box.scrollHeight;
  }

  async function sendAiMessage(text, { allowStartFromClosed = false } = {}) {
    const prompt = String(text || "").trim();
    if (!prompt) return;
    if (ITEM_SESSION && ITEM_SESSION.status === "closed") {
      if (!allowStartFromClosed) {
        EM_COMMON.toast?.("🔒 Cette session est clôturée. Démarre une nouvelle session pour poser une question.");
        return;
      }
      if (hasSessionManager()) {
        ITEM_SESSION = await window.EM_CONTEXT_CHAT.createSessionForContext({
          contextKey: itemContextKey(),
          contextLabel: itemContextLabel(),
          closePrevious: true,
        });
      }
    }
    if (!ITEM_SESSION) {
      if (hasSessionManager()) {
        ITEM_SESSION = await window.EM_CONTEXT_CHAT.createSessionForContext({
          contextKey: itemContextKey(),
          contextLabel: itemContextLabel(),
          closePrevious: false,
        });
      } else {
        ITEM_SESSION = {
          id: `local_${itemContextKey()}`,
          title: itemContextLabel(),
          contextKey: itemContextKey(),
          contextLabel: itemContextLabel(),
          status: "active",
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [],
        };
      }
    }

    const sendBtn = document.getElementById("item-ai-send-btn");
    const input = document.getElementById("item-ai-input");
    const incFiles = document.getElementById("item-ai-include-files")?.checked !== false;
    const incNotes = document.getElementById("item-ai-include-notes")?.checked;
    const notesText = incNotes ? await collectItemNotesContext() : "";
    const fileBlocks = incFiles ? await collectItemFileBlocks() : [];

    if (!ITEM_SESSION.messages.length || ITEM_SESSION.title === itemContextLabel() || ITEM_SESSION.title === "Nouvelle discussion") {
      ITEM_SESSION.title = window.EM_CONTEXT_CHAT?.autoTitleFromText
        ? window.EM_CONTEXT_CHAT.autoTitleFromText(prompt, itemContextLabel())
        : (prompt.length > 40 ? prompt.slice(0, 38) + "…" : prompt);
    }
    ITEM_CLEARED_DISPLAY.delete(ITEM_SESSION.id);
    ITEM_SESSION.messages.push({ role: "user", text: prompt, timestamp: Date.now() });
    ITEM_SESSION.updatedAt = Date.now();
    if (input) {
      input.value = "";
      autoResizeItemAiInput(input);
    }
    setItemSuggestionsCollapsed(true);
    updateItemSessionUI();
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
        fileBlocks.length
          ? `Les documents officiels / fichiers joints de ce ${meta().label.toLowerCase()} sont fournis dans le dernier message de l'étudiant : base ta réponse directement sur leur contenu exact (énoncés, questions, formules, données).`
          : "",
        notesText ? `\nNotes de l'étudiant :\n${notesText.slice(0, 6000)}` : "",
        EM_COMMON.LATEX_INSTRUCTION || "",
      ].filter(Boolean).join("\n");

      const recentMsgs = ITEM_SESSION.messages.slice(-12);
      const messagesForApi = recentMsgs.map((m, idx) => {
        const textContent = typeof m.text === "string" ? m.text : String(m.content || "");
        const isLastUser = m.role === "user" && idx === recentMsgs.length - 1;
        if (isLastUser && fileBlocks.length) {
          return {
            role: "user",
            content: [...fileBlocks, { type: "text", text: textContent }],
          };
        }
        return {
          role: m.role === "user" ? "user" : "assistant",
          content: textContent,
        };
      });
      const reply = await window.EM_AI.callAI({
        system,
        messages: messagesForApi,
        task: "chat",
      });
      const rawText = typeof reply === "string" ? reply : (reply?.text ?? "");
      const formattedText = reply?.truncated
        ? `${rawText}\n\n> La réponse a atteint la limite de sortie. Demande à l'assistant de continuer.`
        : rawText;
      const modelLabel = [reply?.providerLabel, reply?.model].filter(Boolean).join(" · ") || reply?.model || reply?.providerLabel || "";
      const assistantEntry = {
        role: "assistant",
        text: String(formattedText || "").trim() || "(Réponse vide)",
        timestamp: Date.now(),
      };
      if (modelLabel) {
        assistantEntry.model = reply?.model || "";
        assistantEntry.providerLabel = reply?.providerLabel || "";
        assistantEntry.modelLabel = modelLabel;
        if (reply?.fallbackFrom) assistantEntry.fallbackFrom = reply.fallbackFrom;
      }
      ITEM_SESSION.messages.push(assistantEntry);
      ITEM_SESSION.updatedAt = Date.now();
      if (hasSessionManager()) await window.EM_CONTEXT_CHAT.saveAllSessions();
      updateItemSessionUI();
      renderAiMessages();
      // Affine les suggestions en arrière-plan après la réponse (sans rouvrir le panneau)
      if (window.EM_AI?.generateSuggestions && !ITEM_SUGGESTIONS_BUSY) {
        const settingKey = itemSuggestionsSettingKey();
        const prev = await EM_DB.getSetting(settingKey, []).catch(() => []);
        const hist = ITEM_SESSION.messages
          .filter((item) => item.role === "user")
          .slice(-8)
          .map((item) => ({ text: typeof item.text === "string" ? item.text : String(item.content || "") }));
        const blocks = [
          { type: "text", text: `Matière : ${SUBJECT?.name || SLUG}\nType : ${meta().label}\nTitre : ${ITEM?.title || ITEM_ID}` },
          ...(notesText ? [{ type: "text", text: `Notes de l'étudiant :\n${notesText.slice(0, 4000)}` }] : []),
        ];
        EM_AI.generateSuggestions({
          blocks,
          history: hist,
          existing: Array.isArray(prev) ? prev : meta().quickPrompts,
          count: 5,
          cacheKey: `item-suggestions::${itemContextKey()}`,
        }).then(async (nextList) => {
          if (Array.isArray(nextList) && nextList.length) {
            await EM_DB.setSetting(settingKey, nextList).catch(() => {});
            renderItemSuggestions(nextList);
          }
        }).catch(() => {});
      }
    } catch (err) {
      ITEM_SESSION.messages.push({
        role: "assistant",
        text: `⚠️ ${err?.message || "Erreur lors de l'appel IA."}`,
        timestamp: Date.now(),
      });
      ITEM_SESSION.updatedAt = Date.now();
      if (hasSessionManager()) await window.EM_CONTEXT_CHAT.saveAllSessions();
      updateItemSessionUI();
      renderAiMessages();
    } finally {
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = "➔";
      }
    }
  }

  function bindControls() {
    const renameBtn = document.getElementById("item-rename-btn");
    const deleteBtn = document.getElementById("item-delete-btn");
    const key = subjectItemsKey(TYPE);
    const isCustom = Array.isArray(SUBJECT?.[key]) && SUBJECT[key].some((it) => String(it.id) === String(ITEM_ID));

    if (renameBtn) {
      renameBtn.style.display = "";
      renameBtn.onclick = async () => {
        const nextTitle = prompt("Nouveau titre :", ITEM?.title || "");
        if (!nextTitle || !nextTitle.trim()) return;
        const trimmed = nextTitle.trim();
        const fresh = await EM_DB.getSubject(SLUG);
        if (!fresh) return;
        if (isCustom) {
          const list = Array.isArray(fresh[key]) ? fresh[key] : [];
          const target = list.find((it) => String(it.id) === String(ITEM_ID));
          if (!target) return;
          target.title = trimmed;
        } else {
          fresh.itemTitleOverrides = fresh.itemTitleOverrides && typeof fresh.itemTitleOverrides === "object"
            ? { ...fresh.itemTitleOverrides }
            : {};
          fresh.itemTitleOverrides[`${TYPE}::${ITEM_ID}`] = trimmed;
        }
        await EM_DB.saveSubject(fresh);
        SUBJECT = fresh;
        ITEM.title = trimmed;
        document.getElementById("item-title").textContent = `${meta().icon} ${trimmed}`;
        document.getElementById("bc-item").textContent = trimmed;
        document.title = `EducMaths — ${trimmed}`;
        SIDEBAR?.syncSubject?.(SUBJECT.slug || SLUG, meta().sectionTab, { reloadSubjects: true, itemId: ITEM_ID, courseId: null });
        EM_COMMON.toast("Renommé ✅");
      };
    }

    if (deleteBtn) {
      deleteBtn.style.display = "";
      deleteBtn.onclick = async () => {
        if (!confirm(`Supprimer « ${ITEM?.title || ""} » et ses fichiers associés ?`)) return;
        const isCloud = Boolean(window.EM_CLOUD_FILES?.isCloudMode && (await window.EM_CLOUD_FILES.isCloudMode()));
        const fresh = await EM_DB.getSubject(SLUG);
        if (!fresh) return;
        if (isCustom) {
          fresh[key] = (fresh[key] || []).filter((it) => String(it.id) !== String(ITEM_ID));
        } else {
          const excludedField = TYPE === "complement"
            ? "excludedComplementFiles"
            : (TYPE === "exam" ? "excludedExamFiles" : "excludedTdFiles");
          const primaryToDelete = ITEM_ID === "corrections-generales"
            ? []
            : (ITEM?.primaryFiles || []).map((d) => d.file).filter(Boolean);
          const corrsToDelete = (ITEM?.correctionFiles || [])
            .map((d) => d.file)
            .filter((f) => f && (ITEM_ID === "corrections-generales" || !isCorrectionSharedAcrossTds(f)));
          if (primaryToDelete.length) {
            fresh[excludedField] = Array.from(new Set([...(fresh[excludedField] || []), ...primaryToDelete]));
          }
          if (corrsToDelete.length) {
            fresh.excludedCorrectionFiles = Array.from(new Set([...(fresh.excludedCorrectionFiles || []), ...corrsToDelete]));
          }
          const filesToDelete = Array.from(new Set([...primaryToDelete, ...corrsToDelete]));
          if (fresh.itemTitleOverrides && typeof fresh.itemTitleOverrides === "object") {
            delete fresh.itemTitleOverrides[`${TYPE}::${ITEM_ID}`];
          }
          const semId = window.EM_WORKSPACE?.getActiveSemesterSync?.()?.id || "s7-2026-2027";
          const cloudLibRows = isCloud && window.EM_CLOUD?.listLibraryFiles
            ? await window.EM_CLOUD.listLibraryFiles(semId).catch(() => [])
            : [];
          for (const relPath of filesToDelete) {
            if (isCloud) {
              try {
                const cleanRel = String(relPath).replace(/^\/+/, "").replace(/\\/g, "/");
                if (window.EM_CLOUD?.deleteRagChunksForFile) {
                  await window.EM_CLOUD.deleteRagChunksForFile({ semesterId: semId, relPath: cleanRel }).catch(() => {});
                }
                if (window.EM_CLOUD_FILES?.deleteCourseFile) {
                  const targetRow = (cloudLibRows || []).find((f) => String(f.rel_path || "").replace(/^\/+/, "") === cleanRel);
                  if (targetRow) await window.EM_CLOUD_FILES.deleteCourseFile(targetRow).catch(() => {});
                }
              } catch (_) { /* best-effort */ }
            } else {
              await fetch("/api/files/delete-source", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ relPath }),
              }).catch(() => {});
            }
          }
        }
        await EM_DB.saveSubject(fresh);
        await EM_DB.DB.delete("progress", progressKey(SLUG, TYPE, ITEM_ID)).catch(() => {});
        // Nettoie aussi les fichiers uploadés localement dans les buckets primary/correction de cet élément
        for (const bucket of ["primary", "correction"]) {
          await EM_DB.DB.delete("progress", `${SLUG}::${courseIdForBucket(bucket)}`).catch(() => {});
        }
        // Supprime aussi les notes multiples associées à cet élément
        if (window.EM_DB?.listCourseNotes && window.EM_DB?.deleteCourseNote) {
          const cid = itemCourseId();
          const notes = await EM_DB.listCourseNotes(SLUG, cid).catch(() => []);
          for (const n of notes || []) await EM_DB.deleteCourseNote(SLUG, cid, n.name).catch(() => {});
        }
        // Supprime aussi les fichiers cloud rattachés (uploadés dans cet élément)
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

    const sendBtn = document.getElementById("item-ai-send-btn");
    const aiInput = document.getElementById("item-ai-input");
    const clearBtn = document.getElementById("item-ai-clear-btn");
    const newFromClosedBtn = document.getElementById("item-ai-new-from-closed");
    if (sendBtn && aiInput) {
      sendBtn.onclick = () => sendAiMessage(aiInput.value);
      aiInput.oninput = () => autoResizeItemAiInput(aiInput);
      aiInput.onkeydown = (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          sendAiMessage(aiInput.value);
        }
      };
      autoResizeItemAiInput(aiInput);
    }
    const sugToggle = document.getElementById("item-ai-suggestions-toggle");
    const sugRefine = document.getElementById("item-ai-suggestions-refine");
    if (sugToggle) {
      sugToggle.onclick = () => {
        const box = document.getElementById("item-ai-suggestions");
        setItemSuggestionsCollapsed(!box?.classList.contains("is-collapsed"));
      };
    }
    if (sugRefine) {
      sugRefine.onclick = () => refineItemSuggestions();
    }
    if (clearBtn) {
      clearBtn.onclick = () => {
        if (!ITEM_SESSION) return;
        if (ITEM_CLEARED_DISPLAY.has(ITEM_SESSION.id)) ITEM_CLEARED_DISPLAY.delete(ITEM_SESSION.id);
        else ITEM_CLEARED_DISPLAY.add(ITEM_SESSION.id);
        updateItemSessionUI();
        renderAiMessages();
      };
    }
    if (newFromClosedBtn) {
      newFromClosedBtn.onclick = async () => {
        if (!hasSessionManager()) return;
        ITEM_SESSION = await window.EM_CONTEXT_CHAT.createSessionForContext({
          contextKey: itemContextKey(),
          contextLabel: itemContextLabel(),
          closePrevious: true,
        });
        ITEM_CLEARED_DISPLAY.delete(ITEM_SESSION.id);
        updateItemSessionUI();
        renderAiMessages();
        setItemSuggestionsCollapsed(false);
        document.getElementById("item-ai-input")?.focus();
      };
    }
  }

  async function mount() {
    const seq = ++MOUNT_SEQ;
    SLUG = qs("slug");
    TYPE = TYPE_META[qs("type")] ? qs("type") : "td";
    ITEM_ID = qs("id");

    const m = meta();
    SIDEBAR = EM_COMMON.ensureSidebar("matiere", {
      slug: SLUG,
      tab: m.sectionTab,
      courseId: null,
      itemId: ITEM_ID,
    });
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
      location.href = `matiere.html?slug=${encodeURIComponent(SLUG)}&tab=${m.sectionTab}`;
      return;
    }
    SIDEBAR?.syncSubject?.(SUBJECT.slug || SLUG, m.sectionTab, { reloadSubjects: true, itemId: ITEM_ID, courseId: null });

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
    ITEM_UPLOADED_FILES = { primary: [], correction: [], isCloud: false };
    ITEM_FILE_BLOCKS_CACHE = { key: "", blocks: [] };
    updateItemFilesCheckboxLabel();

    NOTE_RECORD = await EM_DB.DB.get("progress", progressKey(SLUG, TYPE, ITEM_ID)).catch(() => null);
    if (seq !== MOUNT_SEQ) return;
    await migrateLegacySingleNote();
    if (seq !== MOUNT_SEQ) return;
    initItemNotesAndDictation();
    ITEM_CLEARED_DISPLAY.clear();
    await loadItemSessions();
    if (seq !== MOUNT_SEQ) return;
    mountItemSessionsUI();
    updateItemSessionUI();
    renderAiMessages();
    await loadItemSuggestions();

    EM_COMMON.initTabs();
    bindControls();
    await renderFiles(seq);
  }

  async function beforeLeave() {
    await CONTENT_CTRL?.flushPendingNoteSave?.();
    TRANSCRIPTION_CTRL?.onBeforeCourseLeave?.();
    return true;
  }

  function unmount() {
    MOUNT_SEQ++;
    CONTENT_CTRL?.flushPendingNoteSave?.();
    TRANSCRIPTION_CTRL?.destroy?.();
    CONTENT_CTRL?.destroy?.();
    TRANSCRIPTION_CTRL = null;
    CONTENT_CTRL = null;
    ITEM_SESSIONS_UI?.destroy?.();
    ITEM_SESSIONS_UI = null;
    ITEM_SESSION = null;
    ITEM_CLEARED_DISPLAY.clear();
    ITEM_UPLOADED_FILES = { primary: [], correction: [], isCloud: false };
    ITEM_FILE_BLOCKS_CACHE = { key: "", blocks: [] };
    SIDEBAR = null;
  }

  if (window.EM_ROUTER) {
    EM_ROUTER.registerPage("item.html", { mount, unmount, beforeLeave });
  } else {
    mount();
  }
})();
