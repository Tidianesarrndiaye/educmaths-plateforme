/* ============================================================
   EducMaths — logique de la page Emploi du temps
   ============================================================ */

const DAY_NAMES = ["Lun", "Mar", "Mer", "Jeu", "Ven"];
let CURRENT_WEEK_IDX = 0;

function isMathEntryPlanning(text) {
  const low = text.toLowerCase();
  return ["bifurcation", "dérivées partielles", "optimisation stochastique", "edp", "recherche opérationnelle", "data analysis", "modélisation et simulation"].some((k) => low.includes(k));
}

async function populateWeekSelect() {
  const weeks = await EM_DB.getScheduleWeeks();
  const start = await EM_DATE.getSemesterStart();
  const sel = document.getElementById("week-select");
  sel.innerHTML = weeks
    .map((w, i) => {
      const monday = EM_DATE.addDays(start, i * 7);
      const friday = EM_DATE.addDays(start, i * 7 + 4);
      return `<option value="${i}">Semaine ${i + 1} · ${EM_COMMON.fmtDate(monday)} → ${EM_COMMON.fmtDate(friday)}</option>`;
    })
    .join("");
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
  const start = await EM_DATE.getSemesterStart();
  const dates = DAY_NAMES.map((_, d) => EM_DATE.addDays(start, CURRENT_WEEK_IDX * 7 + d));
  document.getElementById("week-range").textContent =
    `Semaine ${CURRENT_WEEK_IDX + 1} — du ${EM_COMMON.fmtDate(dates[0])} au ${EM_COMMON.fmtDate(dates[4])}`;

  const table = document.getElementById("edt-table");
  let html = "<thead><tr><th>Horaire</th>" + DAY_NAMES.map((d, i) => `<th>${d}<br>${EM_COMMON.fmtDate(dates[i])}</th>`).join("") + "</tr></thead><tbody>";
  for (const slot of week.slots) {
    html += `<tr><td class="time-col">${slot.time.replace(/ à /g, "\nà\n")}</td>`;
    for (const day of DAY_NAMES) {
      const entries = (slot.entries[day] || []).filter((t) => t.trim().toLowerCase() !== "pause");
      html += "<td>" + entries.map((e) => `<div class="edt-entry ${isMathEntryPlanning(e) ? "math" : ""}">${EM_COMMON.escapeHtml(e)}</div>`).join("") + "</td>";
    }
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
    const start = await EM_DATE.getSemesterStart();
    const dates = DAY_NAMES.map((_, d) => EM_DATE.addDays(start, CURRENT_WEEK_IDX * 7 + d));

    // résumé texte de l'EDT de la semaine
    let scheduleText = `Semaine ${CURRENT_WEEK_IDX + 1} (${dates[0]} au ${dates[4]}) :\n`;
    for (const slot of week.slots) {
      for (const day of DAY_NAMES) {
        const entries = (slot.entries[day] || []).filter((t) => t.trim().toLowerCase() !== "pause");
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
        "Toute formule ou notation mathématique DOIT être écrite en LaTeX entre $...$ (en ligne) ou $$...$$ (bloc isolé), jamais en texte brut.",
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

(async function init() {
  EM_COMMON.renderSidebar("planning");
  await populateWeekSelect();
  await renderImportInfo();
  const weeks = await EM_DB.getScheduleWeeks();
  const defaultIdx = await EM_DATE.currentWeekIndex(weeks.length - 1);
  await renderWeek(defaultIdx);

  document.getElementById("week-select").addEventListener("change", (e) => renderWeek(Number(e.target.value)));
  document.getElementById("prev-week").addEventListener("click", () => renderWeek(CURRENT_WEEK_IDX - 1));
  document.getElementById("next-week").addEventListener("click", () => renderWeek(CURRENT_WEEK_IDX + 1));
  document.getElementById("gen-plan-btn").addEventListener("click", generatePlan);

  document.getElementById("import-edt-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) handleImportFile(file);
    e.target.value = "";
  });

  // ============== Mapping automatique matière-EDT ==============

  async function checkAndDisplayMappings() {
    const btn = document.getElementById("check-mapping-btn");
    const modal = document.getElementById("mapping-modal");
    const resultsDiv = document.getElementById("mapping-results");
    
    btn.disabled = true;
    btn.textContent = "Recherche en cours...";
    
    try {
      const weeks = await EM_DB.getScheduleWeeks();
      if (!weeks || weeks.length === 0) {
        resultsDiv.innerHTML = `<div style="color:var(--muted);">⚠️ Aucun EDT importé. Importe d'abord un fichier EDT.</div>`;
        modal.style.display = "flex";
        return;
      }
      
      const { unmappedSubjects, mappings } = await EM_EDT_MAPPING.detectAndSuggestMappings(weeks);
      
      if (unmappedSubjects.length === 0) {
        resultsDiv.innerHTML = `<div style="color:var(--success);">✅ Toutes tes matières sont déjà associées à l'EDT !</div>`;
        modal.style.display = "flex";
        return;
      }
      
      // Afficher les résultats
      let html = `<div style="margin-bottom:12px;">
        <strong>${unmappedSubjects.length} matière(s) non associée(s) trouvée(s) :</strong>
      </div>`;
      
      for (const subject of unmappedSubjects) {
        const mapping = mappings[subject.slug];
        const hasMatches = mapping.courses.length > 0 || mapping.exam || mapping.rattrapage;
        
        html += `<div class="card" style="margin-bottom:12px; padding:12px; background:var(--surface-2);">`;
        html += `<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">`;
        html += `<div style="flex:1;">`;
        html += `<div style="font-weight:600; color:${subject.color};">${EM_COMMON.escapeHtml(subject.shortName || subject.name)}</div>`;
        html += `<div style="font-size:12px; color:var(--muted); margin-top:2px;">${EM_COMMON.escapeHtml(subject.prof || "")}</div>`;
        html += `</div>`;
        
        if (hasMatches) {
          html += `<button class="btn sm primary" data-slug="${subject.slug}" data-action="apply-mapping">✅ Appliquer le mapping</button>`;
        } else {
          html += `<button class="btn sm" data-slug="${subject.slug}" data-action="manual-mapping">⚙️ Configurer manuellement</button>`;
        }
        html += `</div>`;
        
        if (hasMatches) {
          html += `<div style="margin-top:10px; font-size:12.5px;">`;
          html += `<div><strong>Séances détectées :</strong></div>`;
          
          if (mapping.exam) {
            html += `<div style="margin-top:4px; padding-left:10px;">📌 <strong>Examen</strong> : ${mapping.exam.time} (${mapping.exam.room || "?"}) - Semaine ${mapping.exam.week_index + 1}</div>`;
          }
          if (mapping.rattrapage) {
            html += `<div style="margin-top:4px; padding-left:10px;">🔄 <strong>Rattrapage</strong> : ${mapping.rattrapage.time} (${mapping.rattrapage.room || "?"}) - Semaine ${mapping.rattrapage.week_index + 1}</div>`;
          }
          if (mapping.courses.length > 0) {
            html += `<div style="margin-top:4px; padding-left:10px;"><strong>${mapping.courses.length} cours</strong> :`;
            for (const course of mapping.courses.slice(0, 5)) {
              html += `<div style="margin-top:2px; padding-left:20px;">• ${course.type.toUpperCase()} ${course.num || ""} - Semaine ${course.week_index + 1}, ${course.day}, ${course.time}</div>`;
            }
            if (mapping.courses.length > 5) {
              html += `<div style="margin-top:2px; padding-left:20px; color:var(--muted);">+ ${mapping.courses.length - 5} autres...</div>`;
            }
            html += `</div>`;
          }
          html += `</div>`;
        } else {
          html += `<div style="margin-top:10px; font-size:12.5px; color:var(--muted);">Aucune correspondance automatique trouvée dans l'EDT</div>`;
        }
        
        html += `</div>`;
      }
      
      resultsDiv.innerHTML = html;
      
      // Ajouter les event listeners
      resultsDiv.querySelectorAll("[data-action='apply-mapping']").forEach(btn => {
        btn.addEventListener("click", async () => {
          const slug = btn.dataset.slug;
          const subject = unmappedSubjects.find(s => s.slug === slug);
          const mapping = mappings[slug];
          
          const success = await EM_EDT_MAPPING.applyMappingToSubject(subject, mapping);
          if (success) {
            EM_COMMON.toast(`✅ Mapping appliqué pour ${subject.shortName}`);
            btn.disabled = true;
            btn.textContent = "✓ Appliqué";
            await renderImportInfo();
          } else {
            EM_COMMON.toast(`⚠️ Aucune modification nécessaire pour ${subject.shortName}`);
          }
        });
      });
      
      resultsDiv.querySelectorAll("[data-action='manual-mapping']").forEach(btn => {
        btn.addEventListener("click", () => {
          showManualMappingForm(unmappedSubjects, mappings, btn.dataset.slug);
        });
      });
      
      modal.style.display = "flex";
      
    } catch (err) {
      resultsDiv.innerHTML = `<div style="color:var(--danger);">❌ Erreur : ${EM_COMMON.escapeHtml(err.message)}</div>`;
      modal.style.display = "flex";
    } finally {
      btn.disabled = false;
      btn.textContent = "Vérifier les correspondances";
    }
  }

  function showManualMappingForm(unmappedSubjects, mappings, subjectSlug) {
    const subject = unmappedSubjects.find(s => s.slug === subjectSlug);
    const manualSection = document.getElementById("manual-mapping-section");
    const formDiv = document.getElementById("manual-mapping-form");
    
    // Cacher la section de résultats
    document.getElementById("mapping-results").style.display = "none";
    
    // Créer le formulaire
    let html = `<div style="margin-bottom:12px;">
      <label class="field-label">Matière : <strong>${EM_COMMON.escapeHtml(subject.shortName || subject.name)}</strong></label>
      <input type="hidden" id="manual-subject-slug" value="${subject.slug}" />
    </div>`;
    
    // Champ pour l'examen
    html += `<div class="field" style="margin-bottom:12px;">
      <label class="field-label">Examen (optionnel)</label>
      <div style="display:flex; gap:8px; align-items:center;">
        <input type="text" id="manual-exam-text" placeholder="Texte de l'examen" style="flex:1;" />
        <input type="text" id="manual-exam-time" placeholder="Heure (ex: 14h00-15h45)" style="width:140px;" />
        <input type="text" id="manual-exam-room" placeholder="Salle (ex: Gymnase)" style="width:120px;" />
        <input type="number" id="manual-exam-week" placeholder="Semaine" min="0" style="width:80px;" />
        <select id="manual-exam-day" style="width:100px;">
          <option value="0">Lundi</option>
          <option value="1">Mardi</option>
          <option value="2">Mercredi</option>
          <option value="3">Jeudi</option>
          <option value="4">Vendredi</option>
        </select>
      </div>
    </div>`;
    
    // Champ pour le rattrapage
    html += `<div class="field" style="margin-bottom:12px;">
      <label class="field-label">Rattrapage (optionnel)</label>
      <div style="display:flex; gap:8px; align-items:center;">
        <input type="text" id="manual-rattrapage-text" placeholder="Texte du rattrapage" style="flex:1;" />
        <input type="text" id="manual-rattrapage-time" placeholder="Heure" style="width:140px;" />
        <input type="text" id="manual-rattrapage-room" placeholder="Salle" style="width:120px;" />
        <input type="number" id="manual-rattrapage-week" placeholder="Semaine" min="0" style="width:80px;" />
        <select id="manual-rattrapage-day" style="width:100px;">
          <option value="0">Lundi</option>
          <option value="1">Mardi</option>
          <option value="2">Mercredi</option>
          <option value="3">Jeudi</option>
          <option value="4">Vendredi</option>
        </select>
      </div>
    </div>`;
    
    // Section pour les cours
    html += `<div class="field" style="margin-bottom:12px;">
      <label class="field-label">Cours (optionnel)</label>
      <div id="manual-courses-container">
        <div class="course-entry" style="display:flex; gap:8px; align-items:center; margin-bottom:8px;">
          <select style="width:100px;">
            <option value="cm">CM</option>
            <option value="td">TD</option>
          </select>
          <input type="number" placeholder="Numéro" min="1" style="width:60px;" />
          <input type="text" placeholder="Heure" style="width:120px;" />
          <input type="text" placeholder="Salle" style="width:100px;" />
          <input type="number" placeholder="Semaine" min="0" style="width:80px;" />
          <select style="width:100px;">
            <option value="0">Lundi</option>
            <option value="1">Mardi</option>
            <option value="2">Mercredi</option>
            <option value="3">Jeudi</option>
            <option value="4">Vendredi</option>
          </select>
          <button class="btn sm danger" onclick="removeCourseEntry(this)">✕</button>
        </div>
      </div>
      <button class="btn sm" onclick="addCourseEntry()" style="margin-top:8px;">＋ Ajouter un cours</button>
    </div>`;
    
    formDiv.innerHTML = html;
    manualSection.style.display = "block";
    
    // Event listener pour la sauvegarde
    document.getElementById("save-mapping-btn").onclick = async () => {
      await saveManualMapping(subject);
    };
  }

  function addCourseEntry() {
    const container = document.getElementById("manual-courses-container");
    const entry = document.createElement("div");
    entry.className = "course-entry";
    entry.style.cssText = "display:flex; gap:8px; align-items:center; margin-bottom:8px;";
    entry.innerHTML = `
      <select style="width:100px;">
        <option value="cm">CM</option>
        <option value="td">TD</option>
      </select>
      <input type="number" placeholder="Numéro" min="1" style="width:60px;" />
      <input type="text" placeholder="Heure" style="width:120px;" />
      <input type="text" placeholder="Salle" style="width:100px;" />
      <input type="number" placeholder="Semaine" min="0" style="width:80px;" />
      <select style="width:100px;">
        <option value="0">Lundi</option>
        <option value="1">Mardi</option>
        <option value="2">Mercredi</option>
        <option value="3">Jeudi</option>
        <option value="4">Vendredi</option>
      </select>
      <button class="btn sm danger" onclick="removeCourseEntry(this)">✕</button>
    `;
    container.appendChild(entry);
  }

  function removeCourseEntry(btn) {
    btn.closest(".course-entry").remove();
  }

  async function saveManualMapping(subject) {
    const slug = document.getElementById("manual-subject-slug").value;
    const subjectData = await EM_DB.getSubject(slug);
    if (!subjectData) {
      EM_COMMON.toast("❌ Matière introuvable");
      return;
    }
    
    let changed = false;
    
    // Sauvegarder l'examen
    const examText = document.getElementById("manual-exam-text").value.trim();
    const examTime = document.getElementById("manual-exam-time").value.trim();
    const examRoom = document.getElementById("manual-exam-room").value.trim();
    const examWeek = parseInt(document.getElementById("manual-exam-week").value) || null;
    const examDay = parseInt(document.getElementById("manual-exam-day").value) || 0;
    
    if (examText || examTime) {
      subjectData.exam = {
        text: examText || subject.name + " Examen",
        time: examTime || null,
        room: examRoom || null,
        week_index: examWeek,
        day_offset: examDay,
      };
      changed = true;
    }
    
    // Sauvegarder le rattrapage
    const rattrapageText = document.getElementById("manual-rattrapage-text").value.trim();
    const rattrapageTime = document.getElementById("manual-rattrapage-time").value.trim();
    const rattrapageRoom = document.getElementById("manual-rattrapage-room").value.trim();
    const rattrapageWeek = parseInt(document.getElementById("manual-rattrapage-week").value) || null;
    const rattrapageDay = parseInt(document.getElementById("manual-rattrapage-day").value) || 0;
    
    if (rattrapageText || rattrapageTime) {
      subjectData.rattrapage = {
        text: rattrapageText || subject.name + " Rattrapage",
        time: rattrapageTime || null,
        room: rattrapageRoom || null,
        week_index: rattrapageWeek,
        day_offset: rattrapageDay,
      };
      changed = true;
    }
    
    // Sauvegarder les cours
    if (!subjectData.courses) subjectData.courses = [];
    
    const courseEntries = document.querySelectorAll("#manual-courses-container .course-entry");
    for (const entry of courseEntries) {
      const inputs = entry.querySelectorAll("input, select");
      const type = inputs[0].value;
      const num = parseInt(inputs[1].value) || 1;
      const time = inputs[2].value.trim();
      const room = inputs[3].value.trim();
      const week = parseInt(inputs[4].value) || null;
      const day = parseInt(inputs[5].value) || 0;
      
      if (week !== null) {
        const id = `${type}${num}`;
        const existingIdx = subjectData.courses.findIndex(c => c.id === id);
        
        const courseData = {
          id,
          title: `${type.toUpperCase()} ${num}`,
          type: "cours",
          time: time || null,
          room: room || null,
        };
        
        if (week != null) {
          courseData.week_index = week;
          courseData.day_offset = day;
        }
        
        if (existingIdx >= 0) {
          Object.assign(subjectData.courses[existingIdx], courseData);
        } else {
          subjectData.courses.push(courseData);
        }
        changed = true;
      }
    }
    
    if (changed) {
      await EM_DB.saveSubject(subjectData);
      EM_COMMON.toast(`✅ Matière "${subject.shortName}" mise à jour avec succès !`);
      
      // Fermer la modale
      document.getElementById("mapping-modal").style.display = "none";
      document.getElementById("manual-mapping-section").style.display = "none";
      document.getElementById("mapping-results").style.display = "block";
      
      // Recharger l'EDT
      const weeks = await EM_DB.getScheduleWeeks();
      const defaultIdx = await EM_DATE.currentWeekIndex(weeks.length - 1);
      await renderWeek(defaultIdx);
      await renderImportInfo();
    } else {
      EM_COMMON.toast("⚠️ Aucune modification à sauvegarder");
    }
  }

  // Fermer la modale
  function initMappingModal() {
    const modal = document.getElementById("mapping-modal");
    document.getElementById("close-mapping-modal").addEventListener("click", () => {
      modal.style.display = "none";
      document.getElementById("manual-mapping-section").style.display = "none";
      document.getElementById("mapping-results").style.display = "block";
    });
    
    document.getElementById("cancel-mapping-btn").addEventListener("click", () => {
      modal.style.display = "none";
      document.getElementById("manual-mapping-section").style.display = "none";
      document.getElementById("mapping-results").style.display = "block";
    });
    
    // Fermer en cliquant hors de la modale
    modal.addEventListener("click", (e) => {
      if (e.target === modal) {
        modal.style.display = "none";
        document.getElementById("manual-mapping-section").style.display = "none";
        document.getElementById("mapping-results").style.display = "block";
      }
    });
  }

  // Initialiser au démarrage
  document.getElementById("check-mapping-btn").addEventListener("click", checkAndDisplayMappings);
  
  document.getElementById("import-edt-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) handleImportFile(file);
    e.target.value = "";
  });

  // Initialiser la modale
  initMappingModal();
})();
