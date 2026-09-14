/* ============================================================
   EducMaths — Système de mapping automatique matière ↔ EDT
   
   Ce module permet de :
   1. Détecter les matières existantes non associées à l'EDT
   2. Proposer un appariement automatique avec les entrées EDT
   3. Sauvegarder les associations pour les futurs imports
   ============================================================ */

(function (root) {
  "use strict";

  const DAY_OFFSET = { Lun: 0, Mar: 1, Mer: 2, Jeu: 3, Ven: 4 };
  const EXAM_KEYWORDS = ["examen", "exam"];
  const RATTROPAGE_KEYWORDS = ["rattrapage", "rattrapages"];
  const CM_PATTERN = /\bCM\s*(\d+)/i;
  const TD_PATTERN = /\bTD\s*(\d+)/i;
  const TP_PATTERN = /\bTP\s*(\d+)/i;

  /* ---------------- Storage pour les patterns personnalisés ---------------- */
  const CUSTOM_PATTERNS_KEY = "em_custom_subject_patterns";

  async function getCustomPatterns() {
    try {
      const stored = localStorage.getItem(CUSTOM_PATTERNS_KEY);
      return stored ? JSON.parse(stored) : {};
    } catch (e) {
      return {};
    }
  }

  async function saveCustomPatterns(patterns) {
    localStorage.setItem(CUSTOM_PATTERNS_KEY, JSON.stringify(patterns));
  }

  /* ---------------- Fusion des patterns (built-in + custom) ---------------- */
  function getAllPatterns() {
    const builtIn = {
      bifurcation: /bifurcation/i,
      edp: /(aux\s+d[ée]riv[ée]es\s+partielles|\bEDP\b)/i,
      "optim-stochastique": /optimisation\s+stochastique/i,
      ro: /recherche\s+opérationnelle/i,
      "data-analysis": /data\s+analysis|data\s+driven\s+decision\s+making|dddm/i,
      "modelisation-sd": /modélisation\s+et\s+simulation\s+des\s+syst[èe]mes/i,
    };
    return builtIn;
  }

  function normalizeSearchText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function getSubjectPattern(subject) {
    const subjectText = normalizeSearchText(`${subject.name || ""} ${subject.shortName || ""}`);
    if (subject.slug === "modelisation-sd" || subjectText.includes("modelisation et simulation")) {
      return /modélisation\s+et\s+simulation/i;
    }
    return getAllPatterns()[subject.slug] || null;
  }

  function getSubjectAliases(subject) {
    const aliases = {
      "modelisation-sd": ["modelisation et simulation des systemes industriels"],
      edp: ["equations aux derivees partielles"],
      ro: ["recherche operationnelle et optimisation combinatoire"],
      "optim-stochastique": ["optimisation stochastique"],
      bifurcation: ["instabilite et bifurcation", "bifurcation"],
      "data-analysis": ["data analysis", "data driven decision making"],
    };
    return (aliases[subject.slug] || []).map(normalizeSearchText);
  }

  /* ---------------- Détection des matières non mappées ---------------- */

  /**
   * Trouve les matières qui existent dans la base mais n'ont pas de séances EDT associées
   */
  async function findUnmappedSubjects(weeks) {
    const allSubjects = await EM_DB.getAllSubjects();
    const allPatterns = getAllPatterns();
    const customPatterns = await getCustomPatterns();
    const allKnownPatterns = { ...allPatterns, ...customPatterns };
    
    const mappedSlugs = new Set(Object.keys(allKnownPatterns));
    const unmapped = [];
    
    for (const subject of allSubjects) {
      const hasKnownPattern = mappedSlugs.has(subject.slug) || getSubjectPattern(subject);
      if (!hasKnownPattern) {
        // Vérifier si la matière a déjà des cours (donc peut-être déjà mappée manuellement)
        if (subject.courses && subject.courses.length > 0) {
          const hasSchedules = subject.courses.some(c => c.week_index != null);
          if (!hasSchedules) {
            unmapped.push(subject);
          }
        } else {
          unmapped.push(subject);
        }
      }
    }
    
    return unmapped;
  }

  /* ---------------- Proposition d'appariement automatique ---------------- */

  /**
   * Pour une matière non mappée, trouve les entrées EDT potentielles
   */
  function findPotentialMatches(subject, weeks) {
    const matches = { courses: [], exam: null, rattrapage: null };
    const subjectName = normalizeSearchText(subject.name);
    const subjectShort = normalizeSearchText(subject.shortName || subject.name);
    const subjectPattern = getSubjectPattern(subject);
    const aliases = getSubjectAliases(subject);
    
    for (const week of weeks) {
      for (const slot of week.slots) {
        for (const [day, entries] of Object.entries(slot.entries)) {
          for (const text of entries) {
            const low = normalizeSearchText(text);
            
            // Vérifier si le texte contient le nom de la matière
            const nameMatch = low.includes(subjectName) || low.includes(subjectShort) ||
              aliases.some((alias) => low.includes(alias)) ||
              (subjectPattern && subjectPattern.test(text));
            
            if (nameMatch) {
              const dayOffset = DAY_OFFSET[day] ?? 0;
              const room = extractRoom(text);
              const time = parseTimeRange(slot.time);
              const entry = { text, week_index: week.week_index, day_offset: dayOffset, time, room };
              
              // Détecter examen/rattrapage
              if (EXAM_KEYWORDS.some(kw => low.includes(kw))) {
                if (!matches.exam) matches.exam = entry;
              } else if (RATTROPAGE_KEYWORDS.some(kw => low.includes(kw))) {
                if (!matches.rattrapage) matches.rattrapage = entry;
              } else {
                // Détecter CM
                const cmMatch = text.match(CM_PATTERN);
                const tdMatch = text.match(TD_PATTERN);
                const tpMatch = text.match(TP_PATTERN);
                
                if (cmMatch) {
                  const num = parseInt(cmMatch[1], 10);
                  matches.courses.push({ ...entry, num, type: "cm" });
                } else if (tdMatch) {
                  const num = parseInt(tdMatch[1], 10);
                  matches.courses.push({ ...entry, num, type: "td" });
                } else if (tpMatch) {
                  const num = parseInt(tpMatch[1], 10);
                  matches.courses.push({ ...entry, num, type: "tp" });
                } else {
                  // Entrée générale (sans numéro)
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

  function parseTimeRange(t) {
    const cleaned = t.replace(/\s+/g, " ").trim();
    const parts = cleaned.split(" à ");
    return parts.length === 2 ? `${parts[0].trim()}-${parts[1].trim()}` : cleaned;
  }

  function extractRoom(text) {
    const m = text.trim().match(/(Amphi\d|Gymnase|[A-Z]\d{3}|[A-Z]\d{2})\s*$/);
    return m ? m[1] : null;
  }

  /* ---------------- Application du mapping ---------------- */

  async function applyMappingToSubject(subject, mapping) {
    const subjectData = await EM_DB.getSubject(subject.slug);
    if (!subjectData) return false;
    
    let changed = false;
    
    // Mettre à jour exam/rattrapage
    if (mapping.exam) {
      subjectData.exam = mapping.exam;
      changed = true;
    }
    if (mapping.rattrapage) {
      subjectData.rattrapage = mapping.rattrapage;
      changed = true;
    }
    
    // Mettre à jour les cours
    if (!subjectData.courses) subjectData.courses = [];
    
    for (const course of mapping.courses) {
      // Traiter TP comme TD
      const effectiveType = course.type === "tp" ? "td" : course.type;
      const id = `${effectiveType}${course.num || 1}`;
      const existingIdx = subjectData.courses.findIndex(c => c.id === id);
      
      if (existingIdx >= 0) {
        Object.assign(subjectData.courses[existingIdx], {
          week_index: course.week_index,
          day_offset: course.day_offset,
          time: course.time,
          room: course.room,
          type: effectiveType,
        });
        changed = true;
      } else {
        subjectData.courses.push({
          id,
          title: `${effectiveType.toUpperCase()} ${course.num || 1}`,
          type: effectiveType,
          week_index: course.week_index,
          day_offset: course.day_offset,
          time: course.time,
          room: course.room,
        });
        changed = true;
      }
    }
    
    // Sauvegarder le pattern personnalisé
    if (changed) {
      const customPatterns = await getCustomPatterns();
      // Générer un pattern automatique basé sur le nom
      const patternSource = subject.name || subject.shortName;
      const pattern = createPatternFromName(patternSource);
      customPatterns[subject.slug] = pattern;
      await saveCustomPatterns(customPatterns);
      
      await EM_DB.saveSubject(subjectData);
      return true;
    }
    
    return false;
  }

  /* ---------------- Création automatique de pattern ---------------- */

  function createPatternFromName(name) {
    // Nettoyer et créer un pattern robuste
    let pattern = name
      .replace(/[^a-zA-Z0-9\s]/g, " ")  // Supprimer la ponctuation
      .replace(/\s+/g, " ")             // Normaliser les espaces
      .trim();
    
    // Échapper les caractères spéciaux pour regex
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    
    // Créer un pattern qui match le nom complet ou des parties
    const parts = escaped.split(" ").filter(p => p.length > 2);
    
    if (parts.length === 0) {
      return new RegExp(escaped, "i");
    }
    
    // Pattern flexible : match n'importe quelle partie du nom
    return new RegExp(parts.join("|"), "i");
  }

  /* ---------------- Détection et mapping complet ---------------- */

  /**
   * Fonction principale : détecte les matières non mappées et propose des associations
   * Renvoie : { unmappedSubjects, mappings } où mappings[slug] = { courses, exam, rattrapage }
   */
  async function detectAndSuggestMappings(weeks) {
    const unmapped = await findUnmappedSubjects(weeks);
    const mappings = {};
    
    for (const subject of unmapped) {
      mappings[subject.slug] = findPotentialMatches(subject, weeks);
    }
    
    return { unmappedSubjects: unmapped, mappings };
  }

  /**
   * Applique tous les mappings pour les matières non mappées
   */
  async function applyAllMappings(unmappedSubjects, mappings) {
    const updatedSlugs = [];
    
    for (const subject of unmappedSubjects) {
      const mapping = mappings[subject.slug];
      if (mapping && (mapping.courses.length > 0 || mapping.exam || mapping.rattrapage)) {
        const success = await applyMappingToSubject(subject, mapping);
        if (success) {
          updatedSlugs.push(subject.slug);
        }
      }
    }
    
    return updatedSlugs;
  }

  /* ---------------- Synchronisation complète avec nouvelles matières ---------------- */

  /**
   * Version améliorée de syncDetectedSubjects qui gère aussi les matières non mappées
   */
  async function syncAllSubjectsWithEdt(weeks) {
    // D'abord, synchroniser les matières connues
    const detected = detectSubjectSessions(weeks);
    const updatedSlugs = [];
    
    const allPatterns = getAllPatterns();
    const customPatterns = await getCustomPatterns();
    const allKnownPatterns = { ...allPatterns, ...customPatterns };
    
    // Synchroniser les matières avec patterns connus
    for (const slug of Object.keys(allKnownPatterns)) {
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
    
    // Ensuite, détecter et mapper les matières non encore associées
    const { unmappedSubjects, mappings } = await detectAndSuggestMappings(weeks);
    const autoMappedSlugs = await applyAllMappings(unmappedSubjects, mappings);
    
    return { weeks, updatedSlugs: [...updatedSlugs, ...autoMappedSlugs] };
  }

  /* ---------------- Fonction pour vérifier si une matière a besoin de mapping ---------------- */

  async function checkForUnmappedSubjects() {
    const weeks = await EM_DB.getScheduleWeeks();
    if (!weeks || weeks.length === 0) return { hasUnmapped: false };
    
    const { unmappedSubjects } = await detectAndSuggestMappings(weeks);
    return { hasUnmapped: unmappedSubjects.length > 0, subjects: unmappedSubjects };
  }

  /* ---------------- Génération de pattern pour une matière ---------------- */

  function suggestPatternForSubject(subject) {
    const pattern = createPatternFromName(subject.name || subject.shortName);
    const regexStr = pattern.toString();
    return {
      slug: subject.slug,
      pattern: regexStr,
      test: (text) => pattern.test(text)
    };
  }

  /* ---------------- Export public ---------------- */

  root.EM_EDT_MAPPING = {
    getAllPatterns,
    getCustomPatterns,
    saveCustomPatterns,
    findUnmappedSubjects,
    findPotentialMatches,
    applyMappingToSubject,
    detectAndSuggestMappings,
    applyAllMappings,
    syncAllSubjectsWithEdt,
    checkForUnmappedSubjects,
    suggestPatternForSubject,
    createPatternFromName,
    parseTimeRange,
    extractRoom,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      getAllPatterns,
      getCustomPatterns,
      saveCustomPatterns,
      findUnmappedSubjects,
      findPotentialMatches,
      applyMappingToSubject,
      detectAndSuggestMappings,
      applyAllMappings,
      syncAllSubjectsWithEdt,
      checkForUnmappedSubjects,
      suggestPatternForSubject,
      createPatternFromName,
    };
  }

})(typeof window !== "undefined" ? window : globalThis);
