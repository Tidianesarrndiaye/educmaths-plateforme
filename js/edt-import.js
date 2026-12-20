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

  const DAY_RE = /^(lun|mar|mer|jeu|ven|sam|dim|mon|tue|wed|thu|fri|sat|sun)/i;
  const TIME_RE = /\d{1,2}\s*[h:]\s*\d{0,2}/i;
  const SKIP_TEXT = new Set(["pause", "déjeuner", "dejeuner"]);
  const DAY_OFFSET = {
    lun: 0, mar: 1, mer: 2, jeu: 3, ven: 4, sam: 5, dim: 6,
    mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6,
  };
  const EN_TO_FR_DAY = { mon: "Lun", tue: "Mar", wed: "Mer", thu: "Jeu", fri: "Ven", sat: "Sam", sun: "Dim" };
  const DAY_LABELS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

  function resolveAdapterConfig(options) {
    if (options && options.profile) return options.profile;
    if (typeof root !== "undefined" && root.EM_WORKSPACE && typeof root.EM_WORKSPACE.getProfileSync === "function") {
      return root.EM_WORKSPACE.getProfileSync();
    }
    return null;
  }

  // Robuste face au format exact du jour détecté ("Lundi", "Lun", "Monday", ...) :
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

  function isRelevantElective(text, profile = null) {
    if (profile && (profile.edtAdapter === "generic" || profile.electiveFilter?.enabled === false)) {
      return true;
    }
    const cfg = profile?.electiveFilter;
    if (cfg && cfg.enabled && cfg.prefixPattern) {
      try {
        const rx = new RegExp(cfg.prefixPattern, "i");
        const m = rx.exec(text);
        if (!m) return true;
        if (cfg.keepPrefix && (m[1] || "").toUpperCase() !== String(cfg.keepPrefix).toUpperCase()) return false;
        if (cfg.keepNumber && String(m[2] || "") !== String(cfg.keepNumber)) return false;
        const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        if (Array.isArray(cfg.keepKeywords) && cfg.keepKeywords.length) {
          return cfg.keepKeywords.some((kw) => normalized.includes(String(kw).toLowerCase()));
        }
        return true;
      } catch (_) { /* repli ECC standard */ }
    }
    const match = /^\s*(CR|DR|DI)\s*[-–]?\s*(\d+)/i.exec(text);
    if (!match) return true;
    if (match[1].toUpperCase() !== "DI") return false;
    if (match[2] !== "3") return false;
    const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    return normalized.includes("nouvelles technologies pour la mobilite terrestre");
  }

  function capitalize(s) {
    const lower = s.toLowerCase();
    if (EN_TO_FR_DAY[lower]) return EN_TO_FR_DAY[lower];
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  }

  /* ---------------- Agrégateur générique d'événements datés -> weeks ---------------- */

  function toMondayIso(iso) {
    const d = new Date(`${iso}T12:00:00Z`);
    if (isNaN(d)) return null;
    const dow = d.getUTCDay();
    d.setUTCDate(d.getUTCDate() - ((dow + 6) % 7));
    return d.toISOString().slice(0, 10);
  }

  function formatHourToken(hh, mm) {
    return `${Number(hh)}h${String(mm || "00").padStart(2, "0")}`;
  }

  function normalizeDateValue(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
    if (dmy) {
      const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
      return `${y}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    }
    return null;
  }

  function buildWeeksFromEvents(events, options = {}) {
    const profile = resolveAdapterConfig(options);
    const cleanEvents = (events || [])
      .map((ev) => {
        if (!ev || !ev.date || !ev.title) return null;
        const iso = normalizeDateValue(ev.date);
        if (!iso) return null;
        const monday = toMondayIso(iso);
        if (!monday) return null;
        const text = [ev.title, ev.group, ev.prof, ev.room].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
        if (!text || SKIP_TEXT.has(text.toLowerCase())) return null;
        if (!isRelevantElective(text, profile)) return null;
        const d = new Date(`${iso}T12:00:00Z`);
        const dow = (d.getUTCDay() + 6) % 7; // 0=Lun..6=Dim
        const dayLabel = DAY_LABELS[dow] || "Lun";
        const time = String(ev.time || "08h30 à 10h15").trim();
        return { iso, monday, dayLabel, time, text };
      })
      .filter(Boolean);

    if (!cleanEvents.length) return { weeks: [], detectedStartDate: null };

    const mondays = [...new Set(cleanEvents.map((e) => e.monday))].sort();
    const firstMonday = mondays[0];
    const lastMonday = mondays[mondays.length - 1];
    const weekStartMs = Date.parse(`${firstMonday}T12:00:00Z`);
    const lastStartMs = Date.parse(`${lastMonday}T12:00:00Z`);
    const totalWeeks = Math.max(1, Math.round((lastStartMs - weekStartMs) / (7 * 86400000)) + 1);

    const weeksMap = new Map();
    for (let i = 0; i < totalWeeks; i++) {
      const mDate = new Date(weekStartMs + i * 7 * 86400000);
      const mIso = mDate.toISOString().slice(0, 10);
      const dates = {};
      for (let d = 0; d < 5; d++) {
        const dt = new Date(weekStartMs + (i * 7 + d) * 86400000);
        dates[DAY_LABELS[d]] = dt.toISOString().slice(0, 10);
      }
      weeksMap.set(i, {
        sheet: `Semaine ${i + 1}`,
        header_row: 1,
        dates,
        slotsByTime: new Map(),
        week_index: i,
        monday: mIso,
      });
    }

    for (const ev of cleanEvents) {
      const wIdx = Math.round((Date.parse(`${ev.monday}T12:00:00Z`) - weekStartMs) / (7 * 86400000));
      const week = weeksMap.get(wIdx);
      if (!week) continue;
      if (!week.slotsByTime.has(ev.time)) week.slotsByTime.set(ev.time, {});
      const entries = week.slotsByTime.get(ev.time);
      entries[ev.dayLabel] ||= [];
      if (!entries[ev.dayLabel].includes(ev.text)) entries[ev.dayLabel].push(ev.text);
    }

    const weeks = [...weeksMap.values()].map((w) => {
      const slots = [...w.slotsByTime.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([time, entries]) => ({ time, entries }));
      return { sheet: w.sheet, header_row: w.header_row, dates: w.dates, slots, week_index: w.week_index };
    });

    const earliestIso = cleanEvents.map((e) => e.iso).sort()[0] || firstMonday;
    return { weeks, detectedStartDate: earliestIso };
  }

  /* ---------------- Parseur CSV générique ---------------- */

  function splitCsvLine(line, sep) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function normHeaderName(h) {
    return String(h || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/(^_|_$)/g, "");
  }

  function findColIndex(headers, candidates) {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx !== -1) return idx;
    }
    return headers.findIndex((h) => candidates.some((c) => h.includes(c)));
  }

  function parseCsvToWeeks(csvText, options = {}) {
    const clean = String(csvText || "").replace(/^\uFEFF/, "");
    const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return { weeks: [], detectedStartDate: null };

    const first = lines[0];
    const sepCounts = [";", ",", "\t"].map((s) => ({ sep: s, count: (first.match(new RegExp(`\\${s}`, "g")) || []).length }));
    sepCounts.sort((a, b) => b.count - a.count);
    const sep = sepCounts[0].count > 0 ? sepCounts[0].sep : ",";

    const headers = splitCsvLine(first, sep).map(normHeaderName);
    const dateIdx = findColIndex(headers, ["date", "jour_date", "start_date"]);
    const titleIdx = findColIndex(headers, ["cours", "matiere", "titre", "title", "subject", "summary", "intitule", "module"]);
    if (dateIdx === -1 || titleIdx === -1) return { weeks: [], detectedStartDate: null };

    const startIdx = findColIndex(headers, ["debut", "start", "heure_debut", "horaire", "time", "creneau"]);
    const endIdx = findColIndex(headers, ["fin", "end", "heure_fin"]);
    const roomIdx = findColIndex(headers, ["salle", "room", "location", "lieu"]);
    const profIdx = findColIndex(headers, ["prof", "enseignant", "teacher", "intervenant"]);
    const groupIdx = findColIndex(headers, ["groupe", "group", "td", "tp"]);

    const events = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i], sep);
      const dateVal = cols[dateIdx] || "";
      const titleVal = cols[titleIdx] || "";
      if (!dateVal || !titleVal) continue;
      let timeStr = startIdx !== -1 ? (cols[startIdx] || "") : "";
      const endStr = endIdx !== -1 ? (cols[endIdx] || "") : "";
      if (timeStr && endStr && !timeStr.includes("à") && !timeStr.includes("-")) {
        timeStr = `${timeStr} à ${endStr}`;
      }
      timeStr = timeStr.replace(/(\d{1,2}):(\d{2})/g, (_, h, m) => formatHourToken(h, m)).replace(/\s*-\s*/, " à ");
      events.push({
        date: dateVal,
        time: timeStr || "08h30 à 10h15",
        title: titleVal,
        room: roomIdx !== -1 ? cols[roomIdx] : "",
        prof: profIdx !== -1 ? cols[profIdx] : "",
        group: groupIdx !== -1 ? cols[groupIdx] : "",
      });
    }
    return buildWeeksFromEvents(events, options);
  }

  /* ---------------- Parseur iCalendar (.ics) RFC 5545 ---------------- */

  function unescapeIcsValue(val) {
    return String(val || "")
      .replace(/\\n/gi, " ")
      .replace(/\\,/g, ",")
      .replace(/\\;/g, ";")
      .replace(/\\\\/g, "\\")
      .trim();
  }

  function parseIcsDateTime(raw) {
    const clean = String(raw || "").trim();
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i.exec(clean);
    if (!m) return null;
    if (m[7] && m[4] !== undefined) {
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0)));
      return {
        date: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`,
        hour: formatHourToken(dt.getHours(), dt.getMinutes()),
      };
    }
    return {
      date: `${m[1]}-${m[2]}-${m[3]}`,
      hour: m[4] !== undefined ? formatHourToken(m[4], m[5]) : null,
    };
  }

  function parseIcsToWeeks(icsText, options = {}) {
    const unfolded = String(icsText || "").replace(/\r?\n[ \t]/g, "");
    const lines = unfolded.split(/\r?\n/);
    const events = [];
    let current = null;

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === "BEGIN:VEVENT") {
        current = {};
        continue;
      }
      if (trimmed === "END:VEVENT") {
        if (current && current.dtstart && current.summary) {
          const start = parseIcsDateTime(current.dtstart);
          const end = current.dtend ? parseIcsDateTime(current.dtend) : null;
          if (start) {
            const time = start.hour && end?.hour
              ? `${start.hour} à ${end.hour}`
              : (start.hour || "08h30 à 10h15");
            events.push({
              date: start.date,
              time,
              title: current.summary,
              room: current.location || "",
            });
          }
        }
        current = null;
        continue;
      }
      if (!current) continue;
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      const rawKey = trimmed.slice(0, colonIdx).split(";")[0].toUpperCase();
      const val = unescapeIcsValue(trimmed.slice(colonIdx + 1));
      if (rawKey === "DTSTART") current.dtstart = val;
      else if (rawKey === "DTEND") current.dtend = val;
      else if (rawKey === "SUMMARY") current.summary = val;
      else if (rawKey === "LOCATION") current.location = val;
    }

    return buildWeeksFromEvents(events, options);
  }

  /* ---------------- Étape 1 : reconstruire la grille "semaines" ---------------- */

  function tryParseTabularSheet(grid, options) {
    const rows = Object.keys(grid || {}).map(Number).sort((a, b) => a - b);
    if (rows.length < 2) return null;
    const headerRow = grid[rows[0]];
    if (!headerRow) return null;
    const cols = Object.keys(headerRow).map(Number).sort((a, b) => a - b);
    const maxCol = cols.length ? Math.max(...cols) : 0;
    const headers = [];
    for (let c = 1; c <= maxCol; c++) headers[c] = normHeaderName(headerRow[c] || "");
    const dateCol = headers.findIndex((h, idx) => idx >= 1 && ["date", "jour_date", "start_date"].some((k) => h.includes(k)));
    const titleCol = headers.findIndex((h, idx) => idx >= 1 && ["cours", "matiere", "titre", "title", "subject", "summary", "module"].some((k) => h.includes(k)));
    if (dateCol === -1 || titleCol === -1) return null;
    const startCol = headers.findIndex((h, idx) => idx >= 1 && ["debut", "start", "horaire", "time"].some((k) => h.includes(k)));
    const endCol = headers.findIndex((h, idx) => idx >= 1 && ["fin", "end"].some((k) => h.includes(k)));
    const roomCol = headers.findIndex((h, idx) => idx >= 1 && ["salle", "room", "location"].some((k) => h.includes(k)));
    const profCol = headers.findIndex((h, idx) => idx >= 1 && ["prof", "enseignant", "teacher"].some((k) => h.includes(k)));
    const groupCol = headers.findIndex((h, idx) => idx >= 1 && ["groupe", "group"].some((k) => h.includes(k)));

    const events = [];
    for (const r of rows.slice(1)) {
      const row = grid[r];
      if (!row || !row[dateCol] || !row[titleCol]) continue;
      let timeStr = startCol !== -1 ? String(row[startCol] || "") : "";
      const endStr = endCol !== -1 ? String(row[endCol] || "") : "";
      if (timeStr && endStr && !timeStr.includes("à") && !timeStr.includes("-")) timeStr = `${timeStr} à ${endStr}`;
      timeStr = timeStr.replace(/(\d{1,2}):(\d{2})/g, (_, h, m) => formatHourToken(h, m)).replace(/\s*-\s*/, " à ");
      events.push({
        date: row[dateCol],
        time: timeStr || "08h30 à 10h15",
        title: row[titleCol],
        room: roomCol !== -1 ? row[roomCol] : "",
        prof: profCol !== -1 ? row[profCol] : "",
        group: groupCol !== -1 ? row[groupCol] : "",
      });
    }
    return buildWeeksFromEvents(events, options);
  }

  function buildWeeksFromSheets(sheets, options = {}) {
    const profile = resolveAdapterConfig(options);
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
      if (headerRow === null) {
        const tabular = tryParseTabularSheet(grid, options);
        if (tabular && tabular.weeks.length) {
          weeks.push(...tabular.weeks);
        }
        continue;
      }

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
            if (!isRelevantElective(val, profile)) continue;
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

  /* ---- Reconnaissance générique des matières créées par l'utilisateur ----
     Les matières du seed ont un motif dédié (SUBJECT_PATTERNS). Toutes les autres (ACSP,
     Penser la complexité, Smart Materials...) sont reconnues à partir de leur nom long et
     de leur nom court, en tolérant les abréviations de l'EDT ("Analyse et conception"). */
  const STOPWORDS = new Set(["de", "des", "du", "la", "le", "les", "l", "d", "et", "en", "a", "au", "aux", "un", "une", "sur", "pour", "par", "the", "and", "of"]);

  function normTokens(s) {
    return String(s || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ")
      .filter(Boolean)
      .map((t) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t));
  }

  function significantTokens(s) {
    return normTokens(s).filter((t) => !STOPWORDS.has(t) && t.length >= 2);
  }

  function hasPhrase(textTokens, phraseTokens) {
    if (!phraseTokens.length) return false;
    for (let i = 0; i + phraseTokens.length <= textTokens.length; i++) {
      if (phraseTokens.every((t, j) => textTokens[i + j] === t)) return true;
    }
    return false;
  }

  /** Construit un évaluateur text -> score (0 = pas de correspondance) pour une matière. */
  function buildNameMatcher(subject) {
    const nameTokens = significantTokens(subject.name);
    const shortTokens = significantTokens(subject.shortName);
    return function score(text) {
      const tokens = normTokens(text).filter((t) => !STOPWORDS.has(t));
      const pool = new Set(tokens);
      if (nameTokens.length && hasPhrase(tokens, nameTokens)) return 10 + nameTokens.length;
      if (shortTokens.length && shortTokens.join("").length >= 4 && hasPhrase(tokens, shortTokens)) return 8 + shortTokens.length;
      if (nameTokens.length < 2) return 0;
      const hits = nameTokens.filter((t) => pool.has(t)).length;
      if (hits >= 2 && hits / nameTokens.length >= 0.6) return 4 + hits / nameTokens.length;
      // plus longue suite contiguë de mots du nom (ex: "Analyse et conception")
      let run = 0;
      for (let i = 0; i < nameTokens.length; i++) {
        for (let j = i + 2; j <= nameTokens.length; j++) {
          if (hasPhrase(tokens, nameTokens.slice(i, j))) run = Math.max(run, j - i);
        }
      }
      if (run >= 2 && run / nameTokens.length >= 0.5) return 3 + run / nameTokens.length;
      return 0;
    };
  }

  function resolveSubjectPatterns(options = {}) {
    const profile = resolveAdapterConfig(options);
    if (!profile) return SUBJECT_PATTERNS;
    if (profile.subjectPatterns && typeof profile.subjectPatterns === "object") {
      const compiled = {};
      for (const [slug, pat] of Object.entries(profile.subjectPatterns)) {
        if (!pat) continue;
        try {
          compiled[slug] = pat instanceof RegExp ? pat : new RegExp(String(pat), "i");
        } catch (_) { /* motif invalide ignoré */ }
      }
      if (Object.keys(compiled).length || profile.edtAdapter === "generic") {
        return compiled;
      }
    }
    return profile.edtAdapter === "generic" ? {} : SUBJECT_PATTERNS;
  }

  /** Renvoie { [slug]: { prof: string|null, courses: [{num, week_index, day_offset, time, room}], exam, rattrapage } }
   *  `extraSubjects` : [{ slug, name, shortName }] — matières hors seed, reconnues par leur nom. */
  function detectSubjectSessions(weeks, extraSubjects = [], options = {}) {
    const patterns = resolveSubjectPatterns(options);
    const result = {};
    for (const slug of Object.keys(patterns)) {
      result[slug] = { prof: null, cmByNum: new Map(), exam: null, rattrapage: null };
    }
    const matchers = [];
    for (const sub of extraSubjects || []) {
      if (!sub || !sub.slug || patterns[sub.slug]) continue;
      result[sub.slug] = { prof: null, cmByNum: new Map(), exam: null, rattrapage: null };
      matchers.push({ slug: sub.slug, score: buildNameMatcher(sub) });
    }
    for (const week of weeks) {
      for (const slot of week.slots) {
        for (const [day, entries] of Object.entries(slot.entries)) {
          for (const text of entries) {
            // Matières hors seed : une cellule n'est attribuée qu'à la matière la mieux reconnue,
            // et seulement si c'est un examen, un rattrapage ou un CM (jamais un TD / un groupe).
            const lowText = text.toLowerCase();
            const isRattr = lowText.includes("rattrapage");
            const isExam = !isRattr && lowText.includes("examen");
            const isCm = /\bCM\s*\d+/i.test(text);
            if (matchers.length && (isRattr || isExam || isCm) && !/GRPTD|GRTD/i.test(text)) {
              let best = null;
              for (const m of matchers) {
                const sc = m.score(text);
                if (sc > 0 && (!best || sc > best.sc)) best = { slug: m.slug, sc };
              }
              const seedHit = Object.values(patterns).some((rx) => rx.test(text));
              if (best && !seedHit) {
                const info = result[best.slug];
                const room = extractRoom(text);
                const time = parseTimeRange(slot.time);
                const dayOffset = dayNameToOffset(day);
                if (isRattr) info.rattrapage = { week_index: week.week_index, day_offset: dayOffset, time, room, text };
                else if (isExam) info.exam = { week_index: week.week_index, day_offset: dayOffset, time, room, text };
                else {
                  if (!info.prof) {
                    const pm = text.replace(ROOM_SUFFIX_RE, "").trim().match(PROF_PATTERN);
                    if (pm) info.prof = pm[1].trim();
                  }
                }
              }
            }
            for (const [slug, rx] of Object.entries(patterns)) {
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
    let extra = [];
    if (typeof EM_DB.getAllSubjects === "function") {
      try { extra = (await EM_DB.getAllSubjects()) || []; } catch (e) { extra = []; }
    }
    const detected = detectSubjectSessions(weeks, extra);
    const updatedSlugs = [];
    for (const slug of Object.keys(detected)) {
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
   * Importe un fichier d'emploi du temps (.xlsx, .csv, .ics) : parse, reconstruit l'EDT,
   * met à jour les matières connues, et enregistre le tout dans IndexedDB.
   * Renvoie { weeks, updatedSlugs, detectedStartDate, format }.
   */
  async function importEdtFile(file, options = {}) {
    const name = String(file?.name || "").toLowerCase();
    let weeks = [];
    let detectedStartDate = null;
    let format = "xlsx";

    if (name.endsWith(".csv") || name.endsWith(".tsv")) {
      format = "csv";
      const text = await file.text();
      const parsed = parseCsvToWeeks(text, options);
      weeks = parsed.weeks;
      detectedStartDate = parsed.detectedStartDate;
    } else if (name.endsWith(".ics") || name.endsWith(".ical")) {
      format = "ics";
      const text = await file.text();
      const parsed = parseIcsToWeeks(text, options);
      weeks = parsed.weeks;
      detectedStartDate = parsed.detectedStartDate;
    } else {
      const buf = await file.arrayBuffer();
      const sheets = await XLSX_LITE.parseXlsxToSheets(buf);
      weeks = buildWeeksFromSheets(sheets, options);
    }

    if (!weeks.length) {
      throw new Error("Aucune semaine reconnue dans ce fichier (formats pris en charge : .xlsx, .csv, .ics).");
    }
    await EM_DB.setScheduleWeeks(weeks, { importedAt: new Date().toISOString(), fileName: file.name });
    const { updatedSlugs } = await syncAllSubjectsWithEdt(weeks);
    return { weeks, updatedSlugs, detectedStartDate, format };
  }

  /**
   * Synchronisation complète - utilise UNIQUEMENT syncDetectedSubjects
   * qui ne crée pas de cours, seulement met à jour prof/exam/rattrapage
   * pour toutes les matières détectées.
   */
  async function syncAllSubjectsWithEdt(weeks) {
    const updatedSlugs = await syncDetectedSubjects(weeks);
    return { weeks, updatedSlugs };
  }

  /** Re-synchronise les examens à partir de l'EDT déjà enregistré (sans réimport du fichier). */
  async function resyncFromStoredSchedule() {
    const weeks = await EM_DB.getScheduleWeeks();
    if (!weeks || !weeks.length) return [];
    return syncDetectedSubjects(weeks);
  }

  const exported = {
    buildWeeksFromSheets,
    buildWeeksFromEvents,
    parseCsvToWeeks,
    parseIcsToWeeks,
    detectSubjectSessions,
    syncDetectedSubjects,
    importEdtFile,
    resyncFromStoredSchedule,
  };

  root.EM_EDT_IMPORT = exported;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
