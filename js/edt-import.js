/* ============================================================
   EducMaths — reconstruction de l'emploi du temps à partir des
   feuilles brutes lues par xlsx-lite.js, et mise à jour des
   matières connues (dates des cours détectés par mots-clés).

   C'est la version JavaScript (exécutée dans le navigateur) du
   script outils/regenerer_donnees.py — même logique, pour que tu
   puisses importer un nouvel EDT directement depuis l'appli sans
   Python ni terminal.
   ============================================================ */

(function (root) {
  "use strict";

  const DAY_RE = /^(lun|mar|mer|jeu|ven|sam|dim)/i;
  const TIME_RE = /\d{1,2}h\d{0,2}/;
  const SKIP_TEXT = new Set(["pause", "déjeuner", "dejeuner"]);
  const DAY_OFFSET = { Lun: 0, Mar: 1, Mer: 2, Jeu: 3, Ven: 4 };
  const MAX_ROW = 40;
  const MAX_COL = 14;

  function normText(s) {
    return String(s).replace(/\r\n|\r|\n/g, " ").trim();
  }

  function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  }

  /* ---------------- Étape 1 : reconstruire la grille "semaines" ---------------- */

  function buildWeeksFromSheets(sheets) {
    const weeks = [];
    for (const sheet of sheets) {
      if (/^feuil/i.test(sheet.name.trim())) continue;
      const grid = sheet.grid;

      let headerRow = null;
      let dayCols = {}; // col -> "Lun"/"Mar"/...
      for (let r = 1; r <= MAX_ROW; r++) {
        const row = grid[r];
        if (!row) continue;
        const found = {};
        for (let c = 1; c <= MAX_COL; c++) {
          const v = row[c];
          if (typeof v === "string" && DAY_RE.test(v.trim())) {
            found[c] = capitalize(v.trim());
          }
        }
        if (Object.keys(found).length >= 3) { headerRow = r; dayCols = found; break; }
      }
      if (headerRow === null) continue;

      const dateRow = headerRow + 1;
      const dates = {};
      const sortedDayCols = Object.entries(dayCols).map(([c, d]) => [Number(c), d]).sort((a, b) => a[0] - b[0]);
      for (const [c, day] of sortedDayCols) {
        const v = grid[dateRow] && grid[dateRow][c];
        dates[day] = v ? normText(v) : null;
      }

      function colToDay(c) {
        let best = null;
        for (const [dc, dname] of sortedDayCols) {
          if (dc <= c) best = dname; else break;
        }
        return best;
      }

      const blocks = [];
      for (let r = dateRow + 1; r <= MAX_ROW; r++) {
        const v = grid[r] && grid[r][1];
        if (typeof v === "string" && TIME_RE.test(v)) {
          blocks.push({ row: r, label: normText(v) });
        }
      }

      const slots = [];
      for (let i = 0; i < blocks.length; i++) {
        const startR = blocks[i].row;
        const endR = i + 1 < blocks.length ? blocks[i + 1].row - 1 : MAX_ROW;
        const entries = {};
        for (let r = startR; r <= endR; r++) {
          const row = grid[r];
          if (!row) continue;
          for (let c = 2; c <= MAX_COL; c++) {
            const raw = row[c];
            if (!raw) continue;
            const val = normText(raw);
            if (!val || SKIP_TEXT.has(val.toLowerCase())) continue;
            const day = colToDay(c);
            if (!day) continue;
            if (!entries[day]) entries[day] = [];
            entries[day].push(val);
          }
        }
        // dédoublonnage (cellules fusionnées qui répètent la même valeur)
        for (const d of Object.keys(entries)) {
          const seen = [];
          for (const t of entries[d]) if (!seen.includes(t)) seen.push(t);
          entries[d] = seen;
        }
        slots.push({ time: blocks[i].label, entries });
      }

      weeks.push({ sheet: sheet.name.trim(), header_row: headerRow, dates, slots });
    }
    weeks.forEach((w, i) => { w.week_index = i; });
    return weeks;
  }

  /* ---------------- Étape 2 : détecter les séances des matières connues ---------------- */

  // Mêmes matières/motifs que dans outils/regenerer_donnees.py — à garder synchronisés
  // si tu changes l'un des deux fichiers.
  const SUBJECT_PATTERNS = {
    bifurcation: /bifurcation/i,
    edp: /(aux\s+d[ée]riv[ée]es\s+partielles|\bEDP\b)/i,
    "optim-stochastique": /optimisation\s+stochastique/i,
    ro: /recherche\s+opérationnelle/i,
    "data-analysis": /data\s+analysis|data\s+driven\s+decision\s+making|dddm/i,
    "modelisation-sd": /modélisation\s+et\s+simulation/i,
  };

  function parseTimeRange(t) {
    const cleaned = t.replace(/\s+/g, " ").trim();
    const parts = cleaned.split(" à ");
    return parts.length === 2 ? `${parts[0].trim()}-${parts[1].trim()}` : cleaned;
  }

  function extractRoom(text) {
    const m = text.trim().match(/(Amphi\d|Gymnase|[A-Z]\d{3}|[A-Z]\d{2})\s*$/);
    return m ? m[1] : null;
  }

  /** Renvoie { [slug]: { courses: [{num, week_index, day_offset, time, room}], exam, rattrapage } } */
  function detectSubjectSessions(weeks) {
    const result = {};
    for (const slug of Object.keys(SUBJECT_PATTERNS)) {
      result[slug] = { cmByNum: new Map(), exam: null, rattrapage: null };
    }
    for (const week of weeks) {
      for (const slot of week.slots) {
        for (const [day, entries] of Object.entries(slot.entries)) {
          for (const text of entries) {
            for (const [slug, rx] of Object.entries(SUBJECT_PATTERNS)) {
              if (!rx.test(text)) continue;
              const low = text.toLowerCase();
              const room = extractRoom(text);
              const time = parseTimeRange(slot.time);
              const dayOffset = DAY_OFFSET[day] ?? 0;
              if (low.includes("rattrapage")) {
                result[slug].rattrapage = { week_index: week.week_index, day_offset: dayOffset, time, room, text };
              } else if (low.includes("examen")) {
                result[slug].exam = { week_index: week.week_index, day_offset: dayOffset, time, room, text };
              } else {
                const cmMatch = text.match(/\bCM\s*(\d+)/i);
                const tdMatch = text.match(/\bTD\s*(\d+)/i);
                const tpMatch = text.match(/\bTP\s*(\d+)/i);
                
                if (cmMatch) {
                  const num = parseInt(cmMatch[1], 10);
                  if (!result[slug].cmByNum.has(num)) {
                    result[slug].cmByNum.set(num, { num, week_index: week.week_index, day_offset: dayOffset, time, room });
                  }
                } else if (tdMatch) {
                  const num = parseInt(tdMatch[1], 10);
                  const id = `td${num}`;
                  if (!result[slug].tdByNum) result[slug].tdByNum = new Map();
                  if (!result[slug].tdByNum.has(num)) {
                    result[slug].tdByNum.set(num, { num, week_index: week.week_index, day_offset: dayOffset, time, room });
                  }
                } else if (tpMatch) {
                  // Traiter TP comme TD
                  const num = parseInt(tpMatch[1], 10);
                  const id = `td${num}`;
                  if (!result[slug].tdByNum) result[slug].tdByNum = new Map();
                  if (!result[slug].tdByNum.has(num)) {
                    result[slug].tdByNum.set(num, { num, week_index: week.week_index, day_offset: dayOffset, time, room });
                  }
                }
              }
            }
          }
        }
      }
    }
    return result;
  }

  /* ---------------- Étape 3 : fusionner dans les matières existantes ---------------- */

  /**
   * Met à jour (sans rien supprimer) les matières déjà présentes dans la base
   * (bifurcation/edp/optim-stochastique) avec les nouvelles dates détectées,
   * et ajoute les nouvelles séances CM si le nouvel EDT en contient davantage.
   * Ne touche pas aux notes/résumés/TDs/tests (stockés séparément, par id de cours).
   */
  async function syncDetectedSubjects(weeks) {
    const detected = detectSubjectSessions(weeks);
    const updatedSlugs = [];
    for (const slug of Object.keys(SUBJECT_PATTERNS)) {
      const info = detected[slug];
      const subject = await EM_DB.getSubject(slug);
      if (!subject) continue; // matière pas (encore) créée : on ne la crée pas automatiquement ici

      const existingIds = new Set(subject.courses.map((c) => c.id));
      let changed = false;

      for (const [num, sess] of info.cmByNum.entries()) {
        const id = `cm${num}`;
        const idx = subject.courses.findIndex((c) => c.id === id);
        if (idx >= 0) {
          Object.assign(subject.courses[idx], {
            week_index: sess.week_index, day_offset: sess.day_offset, time: sess.time, room: sess.room,
          });
          changed = true;
        } else {
          subject.courses.push({
            id, title: `Cours ${num}`, type: "cours",
            week_index: sess.week_index, day_offset: sess.day_offset, time: sess.time, room: sess.room,
          });
          changed = true;
        }
      }
      
      // Gérer les TD (y compris TP convertis en TD)
      if (info.tdByNum) {
        for (const [num, sess] of info.tdByNum.entries()) {
          const id = `td${num}`;
          const idx = subject.courses.findIndex((c) => c.id === id);
          if (idx >= 0) {
            Object.assign(subject.courses[idx], {
              week_index: sess.week_index, day_offset: sess.day_offset, time: sess.time, room: sess.room,
            });
            changed = true;
          } else {
            subject.courses.push({
              id, title: `TD ${num}`, type: "cours",
              week_index: sess.week_index, day_offset: sess.day_offset, time: sess.time, room: sess.room,
            });
            changed = true;
          }
        }
      }
      
      subject.courses.sort((a, b) => {
        const an = parseInt((a.id.match(/\d+/) || [0])[0], 10);
        const bn = parseInt((b.id.match(/\d+/) || [0])[0], 10);
        return an - bn;
      });

      if (info.exam) { subject.exam = info.exam; changed = true; }
      if (info.rattrapage) { subject.rattrapage = info.rattrapage; changed = true; }

      if (changed) {
        await EM_DB.saveSubject(subject);
        updatedSlugs.push(slug);
      }
    }
    return updatedSlugs;
  }

  /* ---------------- Fonction d'entrée unique ---------------- */

  /**
   * Importe un fichier .xlsx (File) : parse, reconstruit l'EDT, met à jour les
   * matières connues, et enregistre le tout dans IndexedDB.
   * Renvoie { weeks, updatedSlugs }.
   */
  async function importEdtFile(file) {
    const buf = await file.arrayBuffer();
    const sheets = await XLSX_LITE.parseXlsxToSheets(buf);
    const weeks = buildWeeksFromSheets(sheets);
    if (!weeks.length) {
      throw new Error("Aucune semaine reconnue dans ce fichier (structure inattendue).");
    }
    await EM_DB.setScheduleWeeks(weeks, { importedAt: new Date().toISOString(), fileName: file.name });
    const { updatedSlugs } = await syncAllSubjectsWithEdt(weeks);
    return { weeks, updatedSlugs };
  }

  /**
   * Synchronisation complète qui gère aussi les matières non dans SUBJECT_PATTERNS
   * Version étendue de syncDetectedSubjects qui détecte automatiquement les nouvelles matières
   */
  async function syncAllSubjectsWithEdt(weeks) {
    // D'abord, synchroniser les matières connues avec patterns
    const detected = detectSubjectSessions(weeks);
    const updatedSlugs = [];
    
    for (const slug of Object.keys(SUBJECT_PATTERNS)) {
      const info = detected[slug];
      const subject = await EM_DB.getSubject(slug);
      if (!subject) continue;
      
      const existingIds = new Set(subject.courses.map((c) => c.id));
      let changed = false;
      
      for (const [num, sess] of info.cmByNum.entries()) {
        const id = `cm${num}`;
        const idx = subject.courses.findIndex((c) => c.id === id);
        if (idx >= 0) {
          Object.assign(subject.courses[idx], {
            week_index: sess.week_index, day_offset: sess.day_offset, time: sess.time, room: sess.room,
          });
          changed = true;
        } else {
          subject.courses.push({
            id, title: `Cours ${num}`, type: "cours",
            week_index: sess.week_index, day_offset: sess.day_offset, time: sess.time, room: sess.room,
          });
          changed = true;
        }
      }
      subject.courses.sort((a, b) => {
        const an = parseInt((a.id.match(/\d+/) || [0])[0], 10);
        const bn = parseInt((b.id.match(/\d+/) || [0])[0], 10);
        return an - bn;
      });
      
      if (info.exam) { subject.exam = info.exam; changed = true; }
      if (info.rattrapage) { subject.rattrapage = info.rattrapage; changed = true; }
      
      if (changed) {
        await EM_DB.saveSubject(subject);
        updatedSlugs.push(slug);
      }
    }
    
    // Ensuite, détecter les matières existantes non mappées et les associer automatiquement
    await autoMapUnmappedSubjects(weeks);
    
    return { weeks, updatedSlugs };
  }

  /**
   * Détecte automatiquement les matières non dans SUBJECT_PATTERNS mais existantes dans la base
   * et tente de les associer aux entrées EDT correspondantes
   */
  async function autoMapUnmappedSubjects(weeks) {
    const allSubjects = await EM_DB.getAllSubjects();
    const patternSlugs = new Set(Object.keys(SUBJECT_PATTERNS));
    
    for (const subject of allSubjects) {
      if (patternSlugs.has(subject.slug)) continue;
      
      // Chercher des correspondances dans l'EDT
      const matches = findPotentialMatchesForSubject(subject, weeks);
      
      if (matches.courses.length > 0 || matches.exam || matches.rattrapage) {
        // Appliquer le mapping
        await applyMappingToSubject(subject, matches);
      }
    }
  }

  /**
   * Trouve les entrées EDT pour une matière spécifique
   */
  function findPotentialMatchesForSubject(subject, weeks) {
    const matches = { courses: [], exam: null, rattrapage: null };
    const subjectName = subject.name.toLowerCase();
    const subjectShort = (subject.shortName || subject.name).toLowerCase();
    
    for (const week of weeks) {
      for (const slot of week.slots) {
        for (const [day, entries] of Object.entries(slot.entries)) {
          for (const text of entries) {
            const low = text.toLowerCase();
            const nameMatch = low.includes(subjectName) || low.includes(subjectShort);
            
            if (nameMatch) {
              const dayOffset = DAY_OFFSET[day] ?? 0;
              const room = extractRoom(text);
              const time = parseTimeRange(slot.time);
              const entry = { text, week_index: week.week_index, day_offset: dayOffset, time, room };
              
              if (EXAM_KEYWORDS.some(kw => low.includes(kw))) {
                if (!matches.exam) matches.exam = entry;
              } else if (RATTROPAGE_KEYWORDS.some(kw => low.includes(kw))) {
                if (!matches.rattrapage) matches.rattrapage = entry;
              } else {
                const cmMatch = text.match(CM_PATTERN);
                const tdMatch = text.match(TD_PATTERN);
                
                if (cmMatch) {
                  const num = parseInt(cmMatch[1], 10);
                  matches.courses.push({ ...entry, num, type: "cm" });
                } else if (tdMatch) {
                  const num = parseInt(tdMatch[1], 10);
                  matches.courses.push({ ...entry, num, type: "td" });
                } else {
                  matches.courses.push({ ...entry, type: "cours" });
                }
              }
            }
          }
        }
      }
    }
    
    return matches;
  }

  /**
   * Applique le mapping à une matière
   */
  async function applyMappingToSubject(subject, mapping) {
    const subjectData = await EM_DB.getSubject(subject.slug);
    if (!subjectData) return false;
    
    let changed = false;
    
    if (mapping.exam) {
      subjectData.exam = mapping.exam;
      changed = true;
    }
    if (mapping.rattrapage) {
      subjectData.rattrapage = mapping.rattrapage;
      changed = true;
    }
    
    if (!subjectData.courses) subjectData.courses = [];
    
    for (const course of mapping.courses) {
      const id = course.type === "cm" ? `cm${course.num || 1}` : `td${course.num || 1}`;
      const existingIdx = subjectData.courses.findIndex(c => c.id === id);
      
      if (existingIdx >= 0) {
        Object.assign(subjectData.courses[existingIdx], {
          week_index: course.week_index,
          day_offset: course.day_offset,
          time: course.time,
          room: course.room,
        });
        changed = true;
      } else {
        subjectData.courses.push({
          id,
          title: `${course.type.toUpperCase()} ${course.num || 1}`,
          type: "cours",
          week_index: course.week_index,
          day_offset: course.day_offset,
          time: course.time,
          room: course.room,
        });
        changed = true;
      }
    }
    
    if (changed) {
      await EM_DB.saveSubject(subjectData);
      return true;
    }
    
    return false;
  }

  // Constantes pour la détection
  const EXAM_KEYWORDS = ["examen", "exam"];
  const RATTROPAGE_KEYWORDS = ["rattrapage", "rattrapages"];

  root.EM_EDT_IMPORT = { buildWeeksFromSheets, detectSubjectSessions, syncDetectedSubjects, importEdtFile };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { buildWeeksFromSheets, detectSubjectSessions, syncDetectedSubjects, importEdtFile };
  }
})(typeof window !== "undefined" ? window : globalThis);
