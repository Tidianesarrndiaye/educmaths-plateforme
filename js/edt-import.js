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
  const DAY_OFFSET = { lun: 0, mar: 1, mer: 2, jeu: 3, ven: 4, sam: 5, dim: 6 };

  // Robuste face au format exact du jour détecté ("Lundi", "Lun", "Lundi 12/09", ...) :
  // on ne se base que sur les 3 premières lettres, comme DAY_RE à la détection.
  function dayNameToOffset(day) {
    if (!day) return 0;
    return DAY_OFFSET[day.trim().slice(0, 3).toLowerCase()] ?? 0;
  }
  const MAX_ROW = 40;
  const MAX_COL = 14;

  function normText(s) {
    return String(s).replace(/\r\n|\r|\n/g, " ").trim();
  }

  function isRelevantElective(text) {
    const match = /^\s*(CR|DR|DI)\s*[-–]?\s*(\d+)/i.exec(text);
    if (!match) return true;
    if (match[1].toUpperCase() !== "DI") return false;
    if (match[2] !== "3") return false;
    const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    return normalized.includes("nouvelles technologies pour la mobilite terrestre");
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
          const m = typeof v === "string" ? DAY_RE.exec(v.trim()) : null;
          if (m) {
            // Ne garde que le préfixe reconnu ("lun"/"mar"/...) : le fichier source
            // écrit parfois "mar.", "mer." (avec point) ou le mot complet ("Lundi").
            found[c] = capitalize(m[1]);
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
            if (!isRelevantElective(val)) continue;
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

  // Mêmes matières/motifs que dans outils/regenerer_donnees.py et data-subjects.js — à garder synchronisés
  // si tu changes l'un des deux fichiers.
  const SUBJECT_PATTERNS = {
    bifurcation: /bifurcation/i,
    edp: /(aux\s+d[ée]riv[ée]es\s+partielles|\bEDP\b)/i,
    "optim-stochastique": /optimisation\s+stochastique/i,
    ro: /recherche\s+op[eé]rationnelle|\bRO\b/i,
    "data-analysis": /data\s+analysis|data\s+driven\s+decision\s+making|dddm/i,
    "modelisation-sd": /modélisation\s+et\s+simulation|^\s*modélisation\s*$/i,
    // L'EDT écrit parfois "statique" ; on exclut le cours optionnel "CR1-Applications de la physique statique aux SHS".
    "physique-statistique": /^(?!\s*CR\d)[\s\S]*physique\s+stat/i,
  };

  // Expression pour extraire un nom de professeur (ex: "N. Damil", "A. Ait El CADI").
  // "\.\s*" (et non "\s+") car le fichier source colle parfois l'initiale au nom : "M.Sbiti".
  const PROF_PATTERN = /\b([A-Z][A-Z]?\.\s*[A-Z][a-zA-Z\s-]+)/;
  const ROOM_SUFFIX_RE = /(Amphi\d|Gymnase|[A-Z]\d{3}|[A-Z]\d{2})\s*$/;

  function parseTimeRange(t) {
    const cleaned = t.replace(/\s+/g, " ").trim();
    const parts = cleaned.split(" à ");
    return parts.length === 2 ? `${parts[0].trim()}-${parts[1].trim()}` : cleaned;
  }

  function extractRoom(text) {
    const m = text.trim().match(ROOM_SUFFIX_RE);
    return m ? m[1] : null;
  }

  /** Renvoie { [slug]: { prof: string|null, courses: [{num, week_index, day_offset, time, room}], exam, rattrapage } } */
  function detectSubjectSessions(weeks) {
    const result = {};
    for (const slug of Object.keys(SUBJECT_PATTERNS)) {
      result[slug] = { prof: null, cmByNum: new Map(), exam: null, rattrapage: null };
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
              const dayOffset = dayNameToOffset(day);
              
              // Détecter le professeur si pas encore trouvé. On retire d'abord la salle
              // ("K. Dahi Amphi1") pour qu'elle ne se retrouve pas collée au nom capturé.
              if (!result[slug].prof) {
                const textForProf = text.replace(ROOM_SUFFIX_RE, "").trim();
                const profMatch = textForProf.match(PROF_PATTERN);
                if (profMatch) {
                  result[slug].prof = profMatch[1].trim();
                }
              }
              
              if (low.includes("rattrapage")) {
                result[slug].rattrapage = { week_index: week.week_index, day_offset: dayOffset, time, room, text };
              } else if (low.includes("examen")) {
                result[slug].exam = { week_index: week.week_index, day_offset: dayOffset, time, room, text };
              } else {
                const m = text.match(/\bCM\s*(\d+)/i);
                if (m) {
                  const num = parseInt(m[1], 10);
                  if (!result[slug].cmByNum.has(num)) {
                    result[slug].cmByNum.set(num, { num, week_index: week.week_index, day_offset: dayOffset, time, room });
                  }
                } else if (!/GRPTD/i.test(text) && text.replace(rx, "").trim() === "") {
                  // Certaines semaines d'examen ne répètent pas le mot "examen" : la cellule
                  // contient juste le nom de la matière ("RO", "EDP", "Data analysis", ...),
                  // le contexte (feuille "Session ... EXM") suffisant pour l'école. Une cellule
                  // qui matche le motif de la matière sans rien d'autre autour (pas de CM ni de
                  // groupe TD) ne peut être que ça.
                  result[slug].exam = { week_index: week.week_index, day_offset: dayOffset, time, room, text };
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
   * Met à jour le prof, l'examen, le rattrapage et les dates des séances CM déjà datées des matières
   * déjà présentes dans la base. NE CRÉE PAS de nouveaux cours et n'en supprime aucun.
   * Ne touche pas aux notes/résumés/TDs/tests (stockés séparément, par id de cours).
   */
  async function syncDetectedSubjects(weeks) {
    const detected = detectSubjectSessions(weeks);
    const updatedSlugs = [];
    for (const slug of Object.keys(SUBJECT_PATTERNS)) {
      const info = detected[slug];
      const subject = await EM_DB.getSubject(slug);
      if (!subject) continue; // matière pas (encore) créée : on ne la crée pas automatiquement ici

      let changed = false;

      // Recale sur ce nouvel EDT les séances CM déjà datées (id "cmN") : elles peuvent venir d'une
      // ancienne trame (ex: le seed de js/data-subjects.js, calqué sur l'EDT de l'année passée).
      // Aucun cours n'est créé ni supprimé ; les cours sans date (documents) ne sont pas touchés.
      for (const [num, sess] of info.cmByNum.entries()) {
        const course = (subject.courses || []).find((c) => c.id === `cm${num}` && c.week_index != null);
        if (!course) continue;
        const next = { week_index: sess.week_index, day_offset: sess.day_offset, time: sess.time, room: sess.room };
        if (Object.keys(next).some((k) => course[k] !== next[k])) {
          Object.assign(course, next);
          changed = true;
        }
      }

      // Mettre à jour le professeur si détecté
      if (info.prof && (!subject.prof || subject.prof === "")) {
        subject.prof = info.prof;
        changed = true;
      }

      // Mettre à jour l'examen si détecté
      if (info.exam) {
        subject.exam = info.exam;
        changed = true;
      }

      // Mettre à jour le rattrapage si détecté
      if (info.rattrapage) {
        subject.rattrapage = info.rattrapage;
        changed = true;
      }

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
   * Synchronisation complète - utilise UNIQUEMENT syncDetectedSubjects
   * qui ne crée pas de cours, seulement met à jour prof/exam/rattrapage
   * pour toutes les matières définies dans SUBJECT_PATTERNS.
   */
  async function syncAllSubjectsWithEdt(weeks) {
    const updatedSlugs = await syncDetectedSubjects(weeks);
    return { weeks, updatedSlugs };
  }

  root.EM_EDT_IMPORT = { buildWeeksFromSheets, detectSubjectSessions, syncDetectedSubjects, importEdtFile };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { buildWeeksFromSheets, detectSubjectSessions, syncDetectedSubjects, importEdtFile };
  }
})(typeof window !== "undefined" ? window : globalThis);
