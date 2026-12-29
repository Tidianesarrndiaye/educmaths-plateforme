/* ============================================================
   EducMaths — logique de la page Emploi du temps
   ============================================================ */

(function () {
const DAY_NAMES = ["Lun", "Mar", "Mer", "Jeu", "Ven"];
let CURRENT_WEEK_IDX = 0;
let ACTIVE_PROFILE = null;
let ACTIVE_GROUP_VALUES = {};
let MOUNT_SEQ = 0;
let WORKSPACE_HANDLER = null;

function filterEntriesForMyGroup(entries) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.filterScheduleEntries) {
    return window.EM_WORKSPACE.filterScheduleEntries(entries, ACTIVE_GROUP_VALUES, ACTIVE_PROFILE);
  }
  return entries;
}

function weekPlanKey(idx) {
  if (typeof window !== "undefined" && window.EM_WORKSPACE?.weekPlanSettingKey) {
    return window.EM_WORKSPACE.weekPlanSettingKey(idx);
  }
  return `weekplan::${idx}`;
}

async function populateWeekSelect() {
  const weeks = await EM_DB.getScheduleWeeks();
  const sel = document.getElementById("week-select");
  if (!weeks.length) {
    sel.innerHTML = '<option value="0">Aucune semaine</option>';
    return;
  }
  sel.innerHTML = weeks.map((w, i) => `<option value="${i}">Semaine ${i + 1}</option>`).join("");
}

async function renderImportInfo() {
  const meta = await EM_DB.getScheduleMeta();
  const weeks = await EM_DB.getScheduleWeeks();
  const box = document.getElementById("import-info");
  if (meta.importedAt) {
    box.textContent = `Dernier EDT importé : "${meta.fileName}" le ${new Date(meta.importedAt).toLocaleString("fr-FR")}.`;
  } else if (weeks.length) {
    box.textContent = "Trame par défaut affichée — importe ton fichier (.xlsx, .csv ou .ics) pour la remplacer.";
  } else {
    box.textContent = "Aucun emploi du temps importé pour cette période — choisis un fichier (.xlsx, .csv ou .ics).";
  }
}

async function renderWeek(idx) {
  const weeks = await EM_DB.getScheduleWeeks();
  const table = document.getElementById("edt-table");
  const rangeEl = document.getElementById("week-range");
  if (!weeks.length) {
    CURRENT_WEEK_IDX = 0;
    rangeEl.textContent = "Aucun emploi du temps chargé pour ce semestre";
    table.innerHTML = '<tbody><tr><td style="padding:20px; color:var(--muted); text-align:center;">Importe un emploi du temps (.xlsx, .csv ou .ics) ci-dessus pour afficher la grille hebdomadaire.</td></tr></tbody>';
    await loadSavedPlan(0);
    return;
  }
  CURRENT_WEEK_IDX = Math.max(0, Math.min(idx, weeks.length - 1));
  document.getElementById("week-select").value = String(CURRENT_WEEK_IDX);

  const week = weeks[CURRENT_WEEK_IDX];
  const start = await EM_DATE.getWeekGridStart();
  const dates = DAY_NAMES.map((_, d) => EM_DATE.addDays(start, CURRENT_WEEK_IDX * 7 + d));
  rangeEl.textContent = `Semaine ${CURRENT_WEEK_IDX + 1} — du ${EM_COMMON.fmtDate(dates[0])} au ${EM_COMMON.fmtDate(dates[4])}`;

  const todayIso = new Date().toISOString().slice(0, 10);
  const todayIdx = dates.indexOf(todayIso);

  let html = "<thead><tr><th>Horaire</th>" +
    DAY_NAMES.map((d, i) => `<th class="${i === todayIdx ? "today-col" : ""}">${d}<br>${EM_COMMON.fmtDate(dates[i])}</th>`).join("") +
    "</tr></thead><tbody>";
  for (const slot of week.slots) {
    html += `<tr><td class="time-col">${slot.time.replace(/ à /g, "\nà\n")}</td>`;
    DAY_NAMES.forEach((day, i) => {
      let entries = (slot.entries[day] || []).filter((t) => t.trim().toLowerCase() !== "pause");
      entries = filterEntriesForMyGroup(entries);
      html += `<td class="${i === todayIdx ? "today-col" : ""}">` +
        entries.map((e) => `<div class="edt-entry">${EM_COMMON.escapeHtml(e)}</div>`).join("") + "</td>";
    });
    html += "</tr>";
  }
  html += "</tbody>";
  table.innerHTML = html;

  await loadSavedPlan(CURRENT_WEEK_IDX);
}

function syncPlanBtnState(saved) {
  const btn = document.getElementById("gen-plan-btn");
  if (!btn || btn.disabled) return;
  const hasPlan = Boolean(saved && saved.text && String(saved.text).trim());
  const when = EM_COMMON.formatAiDate?.(saved?.generatedAt) || "";
  EM_COMMON.setAiActionButtonState?.(btn, {
    state: hasPlan ? "done" : "idle",
    label: hasPlan ? "✓ Planning généré · Mettre à jour" : "🤖 Générer le planning",
    stateNote: hasPlan
      ? (when ? `Déjà généré le ${when}` : "Un planning existe déjà pour cette semaine")
      : "",
  });
}

async function loadSavedPlan(idx) {
  const saved = await EM_DB.getSetting(weekPlanKey(idx), null);
  const box = document.getElementById("plan-box");
  if (saved) {
    box.innerHTML = `<div style="color:var(--muted); font-size:12px; margin-bottom:8px;">Généré le ${new Date(saved.generatedAt).toLocaleString("fr-FR")}</div><div class="markdown-body" id="plan-text"></div>`;
    EM_COMMON.renderAiText(document.getElementById("plan-text"), saved.text);
  } else {
    box.innerHTML = `<span style="color:var(--muted)">Pas encore de planning généré pour cette semaine. Clique sur "Générer".</span>`;
  }
  syncPlanBtnState(saved);
}

async function generatePlan({ skipConfirm = false } = {}) {
  const btn = document.getElementById("gen-plan-btn");
  if (!btn || btn.disabled) return;
  const existingPlan = await EM_DB.getSetting(weekPlanKey(CURRENT_WEEK_IDX), null);
  if (!skipConfirm && existingPlan && existingPlan.text && String(existingPlan.text).trim()) {
    const when = EM_COMMON.formatAiDate?.(existingPlan.generatedAt);
    const whenTxt = when ? ` le ${when}` : "";
    if (!EM_COMMON.confirmAiRerun?.(`Un planning a déjà été généré pour cette semaine${whenTxt}.\nLe régénérer avec l’IA consommera des tokens. Continuer ?`)) {
      return;
    }
  }
  btn.disabled = true;
  btn.textContent = "Génération en cours...";
  try {
    const weeks = await EM_DB.getScheduleWeeks();
    if (!weeks.length) throw new Error("Importe d'abord un emploi du temps ou ajoute des matières.");
    const week = weeks[CURRENT_WEEK_IDX];
    const start = await EM_DATE.getWeekGridStart();
    const dates = DAY_NAMES.map((_, d) => EM_DATE.addDays(start, CURRENT_WEEK_IDX * 7 + d));

    // résumé texte de l'EDT de la semaine
    let scheduleText = `Semaine ${CURRENT_WEEK_IDX + 1} (${dates[0]} au ${dates[4]}) :\n`;
    for (const slot of week.slots) {
      for (const day of DAY_NAMES) {
        let entries = (slot.entries[day] || []).filter((t) => t.trim().toLowerCase() !== "pause");
        entries = filterEntriesForMyGroup(entries);
        if (entries.length) scheduleText += `- ${day} ${slot.time} : ${entries.join(" | ")}\n`;
      }
    }

    const overall = await EM_STATS.computeOverallStats();
    let statsText = "État d'avancement actuel :\n";
    for (const s of overall.perSubject) {
      statsText += `- ${s.subject.shortName} : ${s.completionPct}% des cours terminés, niveau ${s.level.label}` +
        (s.avgTestScore !== null ? `, moyenne tests ${s.avgTestScore}%` : ", pas encore de test") + "\n";
    }

    const intro = window.EM_WORKSPACE?.buildAiSystemIntro
      ? window.EM_WORKSPACE.buildAiSystemIntro("planning", {
          profile: ACTIVE_PROFILE,
          semester: window.EM_WORKSPACE.getActiveSemesterSync(),
          subjects: overall.perSubject.map((p) => p.subject),
        })
      : "Tu es un assistant pédagogique. ";

    const { text } = await EM_AI.callAI({
      system:
        intro +
        "Tu proposes des plannings de travail personnel réalistes, concis, avec des créneaux concrets (jour + heure) qui tiennent " +
        "compte des cours déjà présents à l'emploi du temps (ne propose rien pendant les créneaux occupés). " +
        "Réponds en français, de façon structurée, style clair et direct. " +
        (EM_COMMON.READER_FORMAT_INSTRUCTION || EM_COMMON.LATEX_INSTRUCTION),
      messages: [
        {
          role: "user",
          content:
            `Voici mon emploi du temps de la semaine :\n${scheduleText}\n\n${statsText}\n\n` +
            `Propose-moi un planning de travail personnel pour cette semaine (révisions, TD à refaire, résumés à lire, tests de maîtrise à passer) ` +
            `en te basant sur mes créneaux libres et en donnant la priorité aux matières où mon niveau est le plus faible ou où un examen approche.`,
        },
      ],
      maxTokens: 1200,
    });

    await EM_DB.setSetting(weekPlanKey(CURRENT_WEEK_IDX), { text, generatedAt: new Date().toISOString() });
    await loadSavedPlan(CURRENT_WEEK_IDX);
    EM_COMMON.toast("Planning généré ✅");
  } catch (err) {
    document.getElementById("plan-box").innerHTML = `
      <div class="error-banner">
        <div class="error-banner-text">⚠️ Échec de la génération : ${EM_COMMON.escapeHtml(err.message)}</div>
        <button class="retry-action-btn" id="retry-plan-btn">🔄 Réessayer la génération</button>
      </div>
    `;
    document.getElementById("retry-plan-btn")?.addEventListener("click", () => {
      generatePlan({ skipConfirm: true });
    });
  } finally {
    btn.disabled = false;
    const saved = await EM_DB.getSetting(weekPlanKey(CURRENT_WEEK_IDX), null).catch(() => null);
    syncPlanBtnState(saved);
  }
}

async function handleImportFile(file) {
  const btn = document.getElementById("import-edt-btn");
  const label = document.getElementById("import-edt-label");
  btn.disabled = true;
  label.textContent = "Lecture du fichier...";
  try {
    const { weeks, updatedSlugs, detectedStartDate } = await EM_EDT_IMPORT.importEdtFile(file);
    if (detectedStartDate && window.EM_WORKSPACE) {
      const activeSem = await window.EM_WORKSPACE.getActiveSemester();
      if (activeSem && !activeSem.isLegacyDefault && !activeSem.endDate) {
        await window.EM_WORKSPACE.updateSemester(activeSem.id, { startDate: detectedStartDate });
      }
    }
    await populateWeekSelect();
    await renderImportInfo();
    await renderWeek(0);
    const msg = updatedSlugs.length
      ? `EDT importé ✅ (${weeks.length} semaines) — matières mises à jour : ${updatedSlugs.join(", ")}`
      : `EDT importé ✅ (${weeks.length} semaines)`;
    EM_COMMON.toast(msg, 5000);
  } catch (err) {
    EM_COMMON.toast("Erreur d'import : " + err.message, 6000);
  } finally {
    btn.disabled = false;
    label.textContent = "Choisir un fichier (.xlsx, .csv, .ics)";
  }
}

async function renderDynamicGroupFilters(seq) {
  const container = document.getElementById("edt-group-filters");
  if (!container) return;
  const filters = Array.isArray(ACTIVE_PROFILE?.groupFilters) ? ACTIVE_PROFILE.groupFilters : [];
  if (!filters.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = filters.map((f, idx) => {
    const selectId = f.domId || `group-filter-select-${f.id || idx}`;
    const opts = [
      '<option value="">Tous</option>',
      ...(f.options || []).map((o) => `<option value="${EM_COMMON.escapeHtml(o.value)}">${EM_COMMON.escapeHtml(o.label || o.value)}</option>`),
    ].join("");
    return `<label>${EM_COMMON.escapeHtml(f.label)} <select id="${EM_COMMON.escapeHtml(selectId)}" data-group-filter-id="${EM_COMMON.escapeHtml(f.id)}">${opts}</select></label>`;
  }).join("");

  if (seq !== MOUNT_SEQ) return;
  for (const f of filters) {
    const selectId = f.domId || `group-filter-select-${f.id}`;
    const sel = document.getElementById(selectId);
    if (!sel) continue;
    const key = f.settingKey || `group_filter::${f.id}`;
    const val = ACTIVE_GROUP_VALUES[f.id] ?? "";
    sel.value = val;
    sel.addEventListener("change", async (e) => {
      ACTIVE_GROUP_VALUES[f.id] = e.target.value;
      await EM_DB.setSetting(key, ACTIVE_GROUP_VALUES[f.id]);
      await renderWeek(CURRENT_WEEK_IDX);
    });
  }
}

async function mount() {
  const seq = ++MOUNT_SEQ;
  EM_COMMON.ensureSidebar("planning");
  if (window.EM_WORKSPACE) {
    await window.EM_WORKSPACE.ensureInitialized();
    ACTIVE_PROFILE = await window.EM_WORKSPACE.getProfile();
    ACTIVE_GROUP_VALUES = await window.EM_WORKSPACE.getGroupFilterValues(ACTIVE_PROFILE);
  }
  if (seq !== MOUNT_SEQ) return;
  await renderDynamicGroupFilters(seq);
  if (seq !== MOUNT_SEQ) return;
  await populateWeekSelect();
  if (seq !== MOUNT_SEQ) return;
  await renderImportInfo();
  if (seq !== MOUNT_SEQ) return;

  const weeks = await EM_DB.getScheduleWeeks();
  const defaultIdx = weeks.length ? await EM_DATE.currentWeekIndex(weeks.length - 1) : 0;
  if (seq !== MOUNT_SEQ) return;
  await renderWeek(defaultIdx);
  if (seq !== MOUNT_SEQ) return;

  document.getElementById("week-select").onchange = (e) => renderWeek(Number(e.target.value));
  document.getElementById("prev-week").onclick = () => renderWeek(CURRENT_WEEK_IDX - 1);
  document.getElementById("next-week").onclick = () => renderWeek(CURRENT_WEEK_IDX + 1);
  document.getElementById("gen-plan-btn").onclick = generatePlan;

  document.getElementById("import-edt-input").onchange = (e) => {
    const file = e.target.files[0];
    if (file) handleImportFile(file);
    e.target.value = "";
  };
  EM_COMMON.renderArchiveBanner?.();
  if (!WORKSPACE_HANDLER) {
    WORKSPACE_HANDLER = () => {
      if (document.getElementById("edt-table")) {
        mount();
      }
    };
    document.addEventListener("em:semesterchange", WORKSPACE_HANDLER);
    document.addEventListener("em:workspacechange", WORKSPACE_HANDLER);
  }
}

function unmount() {
  MOUNT_SEQ++;
  if (WORKSPACE_HANDLER) {
    document.removeEventListener("em:semesterchange", WORKSPACE_HANDLER);
    document.removeEventListener("em:workspacechange", WORKSPACE_HANDLER);
    WORKSPACE_HANDLER = null;
  }
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("planning.html", { mount, unmount });
} else {
  mount();
}
})();
