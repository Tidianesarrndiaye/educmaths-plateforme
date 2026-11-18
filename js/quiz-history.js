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

  function hasReview(attempt) {
    return Array.isArray(attempt.questions) && attempt.questions.length > 0 &&
      attempt.questions.length === attempt.total && Array.isArray(attempt.answers) &&
      attempt.answers.length === attempt.total && attempt.questions.every((q) =>
        q && typeof q.question === "string" && Array.isArray(q.options) &&
        Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < q.options.length);
  }

  function reviewHtml(attempt) {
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

  return { createAttempt, hasReview, reviewHtml };
})();
