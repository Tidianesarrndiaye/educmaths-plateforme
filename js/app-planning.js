/* ============================================================
   EducMaths — logique de la page Emploi du temps
   ============================================================ */

(function () {
const DAY_NAMES = ["Lun", "Mar", "Mer", "Jeu", "Ven"];
let CURRENT_WEEK_IDX = 0;
let MY_GROUP = "";
let MY_LANG_GROUP = "";
let MOUNT_SEQ = 0;

// Une ligne d'EDT propre à un groupe TD/TP commence par "GRPTD<n>" (parfois "GRPTD3EDP..."
// sans tiret, ou "GRPTD2 -..." avec un espace). Les cours de langues utilisent un tout autre
// système, indépendant, numéroté 1 à 12 : "G1 ANG : ...", "G12  FR :...". Les CM/examens/
// rattrapages n'ont aucun de ces préfixes et concernent tout le monde : toujours affichés.
const GRPTD_RE = /^GRPTD\s*(\d)/i;
const GLANG_RE = /^G\s*(\d{1,2})\s*(?:ANG|FR)\b/i;

function filterEntriesForMyGroup(entries) {
  return entries.filter((t) => {
    const trimmed = t.trim();
    const mTd = GRPTD_RE.exec(trimmed);
    if (mTd) return !MY_GROUP || mTd[1] === MY_GROUP;
    const mLang = GLANG_RE.exec(trimmed);
    if (mLang) return !MY_LANG_GROUP || mLang[1] === MY_LANG_GROUP;
    return true;
  });
}

async function populateWeekSelect() {
  const weeks = await EM_DB.getScheduleWeeks();
  const sel = document.getElementById("week-select");
  // Le détail des dates de la semaine est déjà affiché juste en-dessous (#week-range) :
  // ici on garde le texte court pour que toute la barre d'outils tienne sur une ligne.
  sel.innerHTML = weeks.map((w, i) => `<option value="${i}">Semaine ${i + 1}</option>`).join("");
}

async function renderImportInfo() {
  const meta = await EM_DB.getScheduleMeta();
  const box = document.getElementById("import-info");
  if (meta.importedAt) {
    box.textContent = `Dernier EDT importé : "${meta.fileName}" le ${new Date(meta.importedAt).toLocaleString("fr-FR")}.`;
  } else {
    box.textContent = "Aucun EDT importé pour l'instant — le site affiche encore la trame du fichier exemple de l'année dernière.";
  }
}

async function renderWeek(idx) {
  const weeks = await EM_DB.getScheduleWeeks();
  CURRENT_WEEK_IDX = Math.max(0, Math.min(idx, weeks.length - 1));
  document.getElementById("week-select").value = String(CURRENT_WEEK_IDX);

  const week = weeks[CURRENT_WEEK_IDX];
  const start = await EM_DATE.getWeekGridStart();
  const dates = DAY_NAMES.map((_, d) => EM_DATE.addDays(start, CURRENT_WEEK_IDX * 7 + d));
  document.getElementById("week-range").textContent =
    `Semaine ${CURRENT_WEEK_IDX + 1} — du ${EM_COMMON.fmtDate(dates[0])} au ${EM_COMMON.fmtDate(dates[4])}`;

  const todayIso = new Date().toISOString().slice(0, 10);
  const todayIdx = dates.indexOf(todayIso);

  const table = document.getElementById("edt-table");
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

async function loadSavedPlan(idx) {
  const saved = await EM_DB.getSetting(`weekplan::${idx}`, null);
  const box = document.getElementById("plan-box");
  if (saved) {
    box.innerHTML = `<div style="color:var(--muted); font-size:12px; margin-bottom:8px;">Généré le ${new Date(saved.generatedAt).toLocaleString("fr-FR")}</div><div class="markdown-body" id="plan-text"></div>`;
    EM_COMMON.renderAiText(document.getElementById("plan-text"), saved.text);
  } else {
    box.innerHTML = `<span style="color:var(--muted)">Pas encore de planning généré pour cette semaine. Clique sur "Générer".</span>`;
  }
}

async function generatePlan() {
  const btn = document.getElementById("gen-plan-btn");
  btn.disabled = true;
  btn.textContent = "Génération en cours...";
  try {
    const weeks = await EM_DB.getScheduleWeeks();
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
    let statsText = "État d'avancement actuel en mathématiques :\n";
    for (const s of overall.perSubject) {
      statsText += `- ${s.subject.shortName} : ${s.completionPct}% des cours terminés, niveau ${s.level.label}` +
        (s.avgTestScore !== null ? `, moyenne tests ${s.avgTestScore}%` : ", pas encore de test") + "\n";
    }

    const { text } = await EM_AI.callAI({
      system:
        "Tu es un assistant pédagogique pour un étudiant ingénieur en cycle Centrale (S7), spécialisé en mathématiques appliquées " +
        "(bifurcation de structures, équations aux dérivées partielles, optimisation stochastique). " +
        "Tu proposes des plannings de travail personnel réalistes, concis, avec des créneaux concrets (jour + heure) qui tiennent " +
        "compte des cours déjà présents à l'emploi du temps (ne propose rien pendant les créneaux occupés). " +
        "Réponds en français, de façon structurée, style clair et direct. " +
        "Formatage : \"## \" pour les titres de section, \"- \" pour les listes, \"**mot**\" pour les termes clés. " +
        EM_COMMON.LATEX_INSTRUCTION,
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

    await EM_DB.setSetting(`weekplan::${CURRENT_WEEK_IDX}`, { text, generatedAt: new Date().toISOString() });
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
      document.getElementById("gen-plan-btn").click();
    });
  } finally {
    btn.disabled = false;
    btn.textContent = "Générer / mettre à jour le planning";
  }
}

async function handleImportFile(file) {
  const btn = document.getElementById("import-edt-btn");
  const label = document.getElementById("import-edt-label");
  btn.disabled = true;
  label.textContent = "Lecture du fichier...";
  try {
    const { weeks, updatedSlugs } = await EM_EDT_IMPORT.importEdtFile(file);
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
    label.textContent = "Choisir un fichier .xlsx";
  }
}

async function mount() {
  const seq = ++MOUNT_SEQ;
  EM_COMMON.ensureSidebar("planning");
  await populateWeekSelect();
  if (seq !== MOUNT_SEQ) return;
  await renderImportInfo();
  if (seq !== MOUNT_SEQ) return;

  MY_GROUP = await EM_DB.getSetting("mon_groupe_td", "2");
  if (seq !== MOUNT_SEQ) return;
  document.getElementById("my-group-select").value = MY_GROUP;

  const langSelect = document.getElementById("my-lang-group-select");
  langSelect.innerHTML = '<option value="">Tous</option>' +
    Array.from({ length: 12 }, (_, i) => i + 1).map((n) => `<option value="${n}">Groupe ${n}</option>`).join("");
  MY_LANG_GROUP = await EM_DB.getSetting("mon_groupe_langue", "12");
  if (seq !== MOUNT_SEQ) return;
  langSelect.value = MY_LANG_GROUP;

  const weeks = await EM_DB.getScheduleWeeks();
  const defaultIdx = await EM_DATE.currentWeekIndex(weeks.length - 1);
  if (seq !== MOUNT_SEQ) return;
  await renderWeek(defaultIdx);
  if (seq !== MOUNT_SEQ) return;

  document.getElementById("week-select").addEventListener("change", (e) => renderWeek(Number(e.target.value)));
  document.getElementById("prev-week").addEventListener("click", () => renderWeek(CURRENT_WEEK_IDX - 1));
  document.getElementById("next-week").addEventListener("click", () => renderWeek(CURRENT_WEEK_IDX + 1));
  document.getElementById("gen-plan-btn").addEventListener("click", generatePlan);
  document.getElementById("my-group-select").addEventListener("change", async (e) => {
    MY_GROUP = e.target.value;
    await EM_DB.setSetting("mon_groupe_td", MY_GROUP);
    await renderWeek(CURRENT_WEEK_IDX);
  });
  document.getElementById("my-lang-group-select").addEventListener("change", async (e) => {
    MY_LANG_GROUP = e.target.value;
    await EM_DB.setSetting("mon_groupe_langue", MY_LANG_GROUP);
    await renderWeek(CURRENT_WEEK_IDX);
  });

  document.getElementById("import-edt-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) handleImportFile(file);
    e.target.value = "";
  });
}

function unmount() {
  MOUNT_SEQ++;
}

if (window.EM_ROUTER) {
  EM_ROUTER.registerPage("planning.html", { mount, unmount });
} else {
  mount();
}
})();
