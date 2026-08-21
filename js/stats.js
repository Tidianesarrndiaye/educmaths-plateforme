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
  const total = courses.length || 1;

  const progresses = await EM_DB.getAllProgressForSubject(slug);
  const progressByCourse = Object.fromEntries(progresses.map((p) => [p.courseId, p]));

  let completedCount = 0;
  for (const c of courses) {
    const p = progressByCourse[c.id];
    if (p && p.completed) completedCount++;
  }
  const completionPct = Math.round((completedCount / total) * 100);

  // dernière tentative de test par cours
  const allAttempts = await EM_DB.DB.getAll("attempts");
  const attemptsForSubject = allAttempts.filter((a) => a.slug === slug);
  const latestByCourseId = {};
  for (const a of attemptsForSubject) {
    const prev = latestByCourseId[a.courseId];
    if (!prev || new Date(a.date) > new Date(prev.date)) latestByCourseId[a.courseId] = a;
  }
  const latestAttempts = Object.values(latestByCourseId);
  const avgTestScore = latestAttempts.length
    ? Math.round(latestAttempts.reduce((s, a) => s + (a.score / a.total) * 100, 0) / latestAttempts.length)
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
    allAttempts: attemptsForSubject.sort((a, b) => new Date(b.date) - new Date(a.date)),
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

window.EM_STATS = { computeSubjectStats, computeOverallStats, levelFromScore };
