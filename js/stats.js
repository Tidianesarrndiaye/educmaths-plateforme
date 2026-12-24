/* ============================================================
   EducMaths — calcul des statistiques de maîtrise
   ============================================================ */

function levelFromScore(score) {
  // score: 0-100, combinaison de la progression et des résultats de tests
  if (score >= 85) return { key: "maitrise", label: "Maîtrisé", color: "#16a34a" };
  if (score >= 60) return { key: "avance", label: "Avancé", color: "#4f6df5" };
  if (score >= 30) return { key: "intermediaire", label: "Intermédiaire", color: "#d97706" };
  return { key: "debutant", label: "Débutant", color: "#dc2626" };
}

async function computeSubjectStats(slug) {
  const subject = await EM_DB.getSubject(slug);
  if (!subject) return null;
  const courses = subject.courses || [];
  const total = courses.length;

  const progresses = await EM_DB.getAllProgressForSubject(slug);
  const progressByCourse = Object.fromEntries(progresses.map((p) => [p.courseId, p]));

  let completedCount = 0;
  for (const c of courses) {
    const p = progressByCourse[c.id];
    if (p && p.completed) completedCount++;
  }
  const completionPct = total ? Math.round((completedCount / total) * 100) : 0;

  // dernière tentative de test QCM par cours (EV-17 : exclut les tentatives orales)
  const allAttempts = await EM_DB.DB.getAll("attempts");
  const attemptsForSubject = allAttempts.filter((a) => a.slug === slug);
  const quizAttemptsForSubject = attemptsForSubject.filter((a) => a.type !== "oral");
  const oralAttemptsForSubject = attemptsForSubject.filter((a) => a.type === "oral");
  const latestByCourseId = {};
  for (const a of quizAttemptsForSubject) {
    const prev = latestByCourseId[a.courseId];
    if (!prev || new Date(a.date) > new Date(prev.date)) latestByCourseId[a.courseId] = a;
  }
  const latestAttempts = Object.values(latestByCourseId);
  const avgTestScore = latestAttempts.length
    ? Math.round(latestAttempts.reduce((s, a) => s + (a.total ? (a.score / a.total) * 100 : 0), 0) / latestAttempts.length)
    : null;

  // niveau général : 60% progression, 40% résultats de tests (si dispo)
  const globalScore =
    avgTestScore !== null ? completionPct * 0.6 + avgTestScore * 0.4 : completionPct;

  return {
    slug,
    subject,
    total,
    completedCount,
    completionPct,
    avgTestScore,
    testCount: latestAttempts.length,
    oralCount: oralAttemptsForSubject.length,
    allAttempts: attemptsForSubject.sort((a, b) => new Date(b.date) - new Date(a.date)),
    quizAttempts: quizAttemptsForSubject.sort((a, b) => new Date(b.date) - new Date(a.date)),
    oralAttempts: oralAttemptsForSubject.sort((a, b) => new Date(b.date) - new Date(a.date)),
    level: levelFromScore(globalScore),
    globalScore: Math.round(globalScore),
  };
}

async function computeOverallStats() {
  const subjects = await EM_DB.getAllSubjects();
  const perSubject = [];
  for (const s of subjects) {
    perSubject.push(await computeSubjectStats(s.slug));
  }
  const withData = perSubject.filter(Boolean);
  const avgGlobal = withData.length
    ? Math.round(withData.reduce((s, x) => s + x.globalScore, 0) / withData.length)
    : 0;
  const totalCourses = withData.reduce((s, x) => s + x.total, 0);
  const totalCompleted = withData.reduce((s, x) => s + x.completedCount, 0);
  const testsDone = withData.reduce((s, x) => s + x.testCount, 0);

  return {
    perSubject: withData,
    avgGlobal,
    level: levelFromScore(avgGlobal),
    totalCourses,
    totalCompleted,
    testsDone,
  };
}

/* ------------------------------------------------------------
   EV-03 — Plan de révision ciblé
   Priorité (0-100) = écart de maîtrise × (0,3 + 0,7 × urgence de l'examen).
   Fonctions pures : aucune donnée existante n'est modifiée.
   ------------------------------------------------------------ */
const REVISION_HORIZON_DAYS = 60;
const REVISION_REMINDER_DAYS = 14;

function revisionPriority({ completed, lastScore, daysToExam, dueCards = 0 }) {
  if (daysToExam === null || daysToExam === undefined || daysToExam < 0) return 0;
  const hasScore = typeof lastScore === "number" && !isNaN(lastScore);
  const gap = hasScore ? (100 - lastScore) / 100 : completed ? 0.35 : 1;
  if (gap < 0.15 && dueCards <= 0) return 0; // déjà maîtrisé
  const urgency = Math.max(0, Math.min(1, 1 - daysToExam / REVISION_HORIZON_DAYS));
  const base = Math.round(100 * gap * (0.3 + 0.7 * urgency));
  // EV-15 : une carte arrivée à échéance remonte le cours dans le plan de révision.
  return dueCards > 0 ? Math.min(100, base + Math.min(20, dueCards * 3)) : base;
}

// subjects: [{ slug, name, color, courses:[{id,title}], progress:{courseId:{completed}},
//              lastScores:{courseId:0-100}, daysToExam:number|null, examLabel }]
function buildRevisionPlan(subjects, { limit = 5 } = {}) {
  const items = [];
  for (const s of subjects || []) {
    for (const c of s.courses || []) {
      const completed = !!(s.progress && s.progress[c.id] && s.progress[c.id].completed);
      const lastScore = s.lastScores && s.lastScores[c.id] !== undefined ? s.lastScores[c.id] : null;
      const dueCards = c.dueCards || 0;
      const priority = revisionPriority({ completed, lastScore, daysToExam: s.daysToExam, dueCards });
      if (priority <= 0) continue;
      items.push({
        slug: s.slug, subjectName: s.name, color: s.color,
        courseId: c.id, courseTitle: c.title,
        priority, daysToExam: s.daysToExam, examLabel: s.examLabel || "Examen",
        lastScore, completed, examIso: s.examIso || null, dueCards,
        reminder: s.daysToExam <= REVISION_REMINDER_DAYS,
        reason: (lastScore !== null ? `Dernier test : ${Math.round(lastScore)}%` : completed ? "Terminé, jamais testé" : "Non travaillé")
          + (dueCards > 0 ? ` · ${dueCards} carte(s) à réviser` : ""),
      });
    }
  }
  items.sort((a, b) => b.priority - a.priority || a.daysToExam - b.daysToExam || a.courseTitle.localeCompare(b.courseTitle));
  return items.slice(0, limit);
}

async function computeRevisionPlan(options = {}) {
  const subjects = await EM_DB.getAllSubjects();
  const allAttempts = await EM_DB.DB.getAll("attempts");
  let dueFlashcards = {};
  try {
    if (typeof EM_DB.getAllFlashcards === "function" && typeof EM_FLASHCARDS !== "undefined") {
      const cards = await EM_DB.getAllFlashcards();
      for (const card of cards) {
        if (!EM_FLASHCARDS.isDue(card)) continue;
        const key = `${card.slug}::${card.courseId}`;
        dueFlashcards[key] = (dueFlashcards[key] || 0) + 1;
      }
    }
  } catch (_) { /* cartes mémoire indisponibles : plan inchangé */ }
  const input = [];
  for (const sub of subjects) {
    const full = (await EM_DB.getSubject(sub.slug)) || sub;
    let best = null;
    for (const key of ["exam", "rattrapage"]) {
      const ev = full[key];
      if (!ev) continue;
      const iso = await EM_DATE.realDateFor(ev.week_index, ev.day_offset);
      const diff = EM_DATE.daysUntil(iso);
      if (diff >= 0 && (!best || diff < best.diff)) best = { diff, key, iso };
    }
    if (!best) continue;
    const progresses = await EM_DB.getAllProgressForSubject(sub.slug);
    const latest = {};
    for (const a of allAttempts) {
      if (a.slug !== sub.slug || a.type === "oral") continue;
      if (!latest[a.courseId] || new Date(a.date) > new Date(latest[a.courseId].date)) latest[a.courseId] = a;
    }
    const lastScores = {};
    for (const [id, a] of Object.entries(latest)) lastScores[id] = a.total ? (a.score / a.total) * 100 : 0;
    input.push({
      slug: sub.slug, name: full.shortName || full.name, color: full.color,
      courses: (full.courses || []).map((c) => ({
        ...c,
        dueCards: dueFlashcards[`${sub.slug}::${c.id}`] || 0,
      })),
      progress: Object.fromEntries(progresses.map((p) => [p.courseId, p])),
      lastScores, daysToExam: best.diff, examIso: best.iso,
      examLabel: best.key === "exam" ? "Examen" : "Rattrapage",
    });
  }
  return buildRevisionPlan(input, options);
}

/* ------------------------------------------------------------
   EV-16 — Diagnostic des erreurs de QCM et confusions récurrentes
   Fonctions pures : aucune modification des scores ni des données.
   ------------------------------------------------------------ */
function normalizeDiagnosticLabel(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isReviewableQuizAttempt(attempt) {
  if (!attempt || attempt.type === "oral") return false;
  return Array.isArray(attempt.questions) &&
    attempt.questions.length > 0 &&
    Array.isArray(attempt.answers) &&
    attempt.answers.length === attempt.questions.length;
}

function collectMistakes(attempts, { slug = null, courseId = null } = {}) {
  const byKey = new Map();
  const list = Array.isArray(attempts) ? attempts : [];
  for (const attempt of list) {
    if (!isReviewableQuizAttempt(attempt)) continue;
    if (slug !== null && String(attempt.slug || "") !== String(slug)) continue;
    if (courseId !== null && String(attempt.courseId || "") !== String(courseId)) continue;
    const attemptDate = attempt.date || "";
    const attemptTs = Date.parse(attemptDate) || 0;

    attempt.questions.forEach((q, qi) => {
      if (!q || typeof q.question !== "string" || !Array.isArray(q.options)) return;
      const correctIdx = q.correctIndex;
      if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= q.options.length) return;
      const chosen = attempt.answers[qi];
      const answered = Number.isInteger(chosen) && chosen >= 0 && chosen < q.options.length;
      if (answered && chosen === correctIdx) return;

      const normQ = normalizeDiagnosticLabel(q.question);
      const normCorrect = normalizeDiagnosticLabel(q.options[correctIdx]);
      const key = `${attempt.slug || ""}::${attempt.courseId || ""}::${normQ}::${normCorrect}`;

      let entry = byKey.get(key);
      if (!entry) {
        entry = {
          key,
          slug: String(attempt.slug || ""),
          courseId: String(attempt.courseId || ""),
          question: q.question.trim(),
          options: [...q.options],
          correctIndex: correctIdx,
          correctOption: String(q.options[correctIdx] || "").trim(),
          explanation: String(q.explanation || "").trim(),
          count: 0,
          unansweredCount: 0,
          chosenCounts: {},
          lastDate: attemptDate,
          _lastTs: attemptTs,
          lastChosenOption: null,
        };
        byKey.set(key, entry);
      }

      entry.count += 1;
      const chosenLabel = answered ? String(q.options[chosen] || "").trim() : "";
      if (answered && chosenLabel) {
        const optKey = normalizeDiagnosticLabel(chosenLabel);
        if (!entry.chosenCounts[optKey]) {
          entry.chosenCounts[optKey] = { label: chosenLabel, count: 0 };
        }
        entry.chosenCounts[optKey].count += 1;
      } else {
        entry.unansweredCount += 1;
      }
      if (attemptTs >= entry._lastTs) {
        entry._lastTs = attemptTs;
        entry.lastDate = attemptDate;
        entry.lastChosenOption = answered ? chosenLabel : null;
        if (q.explanation && !entry.explanation) entry.explanation = String(q.explanation).trim();
      }
    });
  }

  return [...byKey.values()]
    .map((entry) => {
      const topWrong = Object.values(entry.chosenCounts).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
      const { _lastTs, ...clean } = entry;
      return {
        ...clean,
        topWrongOption: topWrong[0] ? topWrong[0].label : null,
        topWrongCount: topWrong[0] ? topWrong[0].count : 0,
        wrongOptions: topWrong,
        confusionLabel: topWrong[0]
          ? `${topWrong[0].label} vs ${entry.correctOption}`
          : `Sans réponse (attendu : ${entry.correctOption})`,
        lastTs: _lastTs,
      };
    })
    .sort((a, b) => b.count - a.count || b.lastTs - a.lastTs || a.question.localeCompare(b.question));
}

function findRecurringConfusions(attempts, { minCount = 2, limit = 12, slug = null, courseId = null } = {}) {
  const threshold = Math.max(1, Number(minCount) || 2);
  return collectMistakes(attempts, { slug, courseId })
    .filter((item) => item.count >= threshold)
    .slice(0, Math.max(1, Number(limit) || 12));
}

async function computeDiagnosticSummary({ minCount = 2, limit = 10, slug = null, courseId = null } = {}) {
  const allAttempts = await EM_DB.DB.getAll("attempts");
  const mistakes = collectMistakes(allAttempts, { slug, courseId });
  const recurring = mistakes.filter((m) => m.count >= minCount).slice(0, limit);
  const recent = mistakes.slice(0, limit);
  return {
    totalMistakes: mistakes.reduce((sum, m) => sum + m.count, 0),
    uniqueMistakes: mistakes.length,
    recurringCount: mistakes.filter((m) => m.count >= minCount).length,
    recurring,
    recent,
  };
}

window.EM_STATS = {
  computeSubjectStats,
  computeOverallStats,
  levelFromScore,
  revisionPriority,
  buildRevisionPlan,
  computeRevisionPlan,
  normalizeDiagnosticLabel,
  collectMistakes,
  findRecurringConfusions,
  computeDiagnosticSummary,
};
