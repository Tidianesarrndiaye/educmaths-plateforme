/* ============================================================
   EducMaths — archivage et relecture des tests de maîtrise
   ============================================================ */

window.EM_QUIZ = (() => {
  function createAttempt(slug, courseId, quiz, answers) {
    // Chaque tentative possède son questionnaire : une régénération ou une mise
    // à jour d'un test fourni ne doit jamais modifier un ancien corrigé.
    const questions = quiz.questions.map((q) => ({
      question: q.question,
      options: [...q.options],
      correctIndex: q.correctIndex,
      explanation: q.explanation || "",
    }));
    const savedAnswers = questions.map((q, index) => {
      const answer = answers[index];
      return Number.isInteger(answer) && answer >= 0 && answer < q.options.length ? answer : null;
    });
    return {
      slug, courseId,
      score: questions.filter((q, index) => savedAnswers[index] === q.correctIndex).length,
      total: questions.length,
      date: new Date().toISOString(),
      answers: savedAnswers,
      questions,
    };
  }

  function isOralAttempt(attempt) {
    return Boolean(attempt && attempt.type === "oral");
  }

  function createOralAttempt({
    slug,
    courseId,
    question,
    transcript,
    reference = "",
    feedback = "",
    missingPoints = [],
    modelAnswer = "",
    score = 0,
    total = 20,
    mode = "qa",
    language = "fr-FR",
    ttsEngine = "browser",
    asrEngine = "browser",
  }) {
    const cleanScore = Math.max(0, Math.min(Number(total) || 20, Number(score) || 0));
    return {
      type: "oral",
      mode: mode === "s2s" ? "s2s" : "qa",
      slug: String(slug || ""),
      courseId: String(courseId || ""),
      question: String(question || "").trim(),
      transcript: String(transcript || "").trim(),
      reference: String(reference || "").trim(),
      feedback: String(feedback || "").trim(),
      missingPoints: Array.isArray(missingPoints) ? missingPoints.map((x) => String(x || "").trim()).filter(Boolean) : [],
      modelAnswer: String(modelAnswer || "").trim(),
      score: Math.round(cleanScore * 10) / 10,
      total: Number(total) || 20,
      language: String(language || "fr-FR"),
      ttsEngine: String(ttsEngine || "browser"),
      asrEngine: String(asrEngine || "browser"),
      date: new Date().toISOString(),
    };
  }

  function hasReview(attempt) {
    if (!attempt || isOralAttempt(attempt)) return false;
    return Array.isArray(attempt.questions) && attempt.questions.length > 0 &&
      attempt.questions.length === attempt.total && Array.isArray(attempt.answers) &&
      attempt.answers.length === attempt.total && attempt.questions.every((q) =>
        q && typeof q.question === "string" && Array.isArray(q.options) &&
        Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < q.options.length);
  }

  function oralReviewHtml(attempt) {
    const escape = EM_COMMON.escapeHtml;
    const missing = Array.isArray(attempt.missingPoints) && attempt.missingPoints.length
      ? `<ul class="oral-missing-list">${attempt.missingPoints.map((m) => `<li>${escape(m)}</li>`).join("")}</ul>`
      : "";
    return `<div class="oral-review-block">
      <div class="oral-review-row"><strong>Question posée :</strong> <span>${escape(attempt.question || "")}</span></div>
      <div class="oral-review-row"><strong>Ta réponse orale :</strong> <span>${escape(attempt.transcript || "—")}</span></div>
      ${attempt.feedback ? `<div class="quiz-explanation">🗣️ ${escape(attempt.feedback)}</div>` : ""}
      ${missing ? `<div class="oral-review-row"><strong>Points à compléter :</strong>${missing}</div>` : ""}
      ${attempt.modelAnswer ? `<div class="oral-review-row"><strong>Réponse attendue :</strong> <span>${escape(attempt.modelAnswer)}</span></div>` : ""}
      <div class="oral-review-meta">Mode : ${attempt.mode === "s2s" ? "Speech-to-Speech" : "Interrogation orale"} · TTS : ${escape(attempt.ttsEngine || "browser")} · Micro/ASR : ${escape(attempt.asrEngine || "browser")}</div>
    </div>`;
  }

  function reviewHtml(attempt) {
    if (isOralAttempt(attempt)) return oralReviewHtml(attempt);
    if (!hasReview(attempt)) {
      // Les anciennes réponses sont des indices sans lien fiable vers un test.
      // Ne pas leur associer le questionnaire courant, qui a pu changer depuis.
      return `<p class="quiz-history-notice">Les questions de cette ancienne tentative n'ont pas été archivées avec ses réponses.
        Le score est conservé, mais son corrigé ne peut pas être reconstitué avec certitude.
        Les prochaines tentatives conserveront les questions, tes réponses et les explications.</p>`;
    }
    const escape = EM_COMMON.escapeHtml;
    return attempt.questions.map((q, qi) => {
      const chosen = attempt.answers[qi];
      const answered = Number.isInteger(chosen) && chosen >= 0 && chosen < q.options.length;
      const status = !answered ? "Sans réponse" : chosen === q.correctIndex ? "Réponse correcte" : "Réponse incorrecte";
      return `<div class="quiz-q quiz-review-question">
        <div class="stem">${qi + 1}. ${escape(q.question)}</div>
        <div class="quiz-answer-status">${status}</div>
        <div class="quiz-options">${q.options.map((option, oi) => {
          const selected = answered && chosen === oi;
          const correct = oi === q.correctIndex;
          const label = selected ? (correct ? "Ta réponse · Bonne réponse" : "Ta réponse · Incorrecte") : correct ? "Bonne réponse" : "";
          return `<div class="quiz-opt quiz-review-option${correct ? " correct" : selected ? " incorrect" : ""}">
            <span class="opt-text">${escape(option)}</span>
            ${label ? `<span class="quiz-answer-label">${label}</span>` : ""}
          </div>`;
        }).join("")}</div>
        ${q.explanation ? `<div class="quiz-explanation">💡 ${escape(q.explanation)}</div>` : ""}
      </div>`;
    }).join("");
  }

  return { createAttempt, createOralAttempt, isOralAttempt, hasReview, reviewHtml, oralReviewHtml };
})();
