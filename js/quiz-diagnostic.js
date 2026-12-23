/* ============================================================
   EducMaths — EV-16 : Diagnostic des erreurs de QCM & micro-leçons ciblées
   Génère une micro-leçon courte et des cartes mémoire ciblées à partir
   des confusions récurrentes, sans jamais écraser le QCM ni le résumé.
   ============================================================ */

(function (global) {
  function jsonBlocks(source) {
    const blocks = [];
    let start = -1;
    let depth = 0;
    let inString = false;
    for (let i = 0; i < source.length; i++) {
      const char = source[i];
      if (start < 0) {
        if (char !== "{" && char !== "[") continue;
        start = i;
      }
      if (inString) {
        if (char === "\\") i++;
        else if (char === '"') inString = false;
      } else if (char === '"') {
        inString = true;
      } else if (char === "{" || char === "[") {
        depth++;
      } else if (char === "}" || char === "]") {
        if (--depth === 0) {
          blocks.push(source.slice(start, i + 1));
          start = -1;
        }
      }
    }
    return blocks;
  }

  function normalizeLesson(value) {
    if (!value || typeof value !== "object") return null;
    const title = String(value.title || value.titre || "Micro-leçon corrective").trim();
    const summary = String(value.summary || value.resume || value.explanation || "").trim();
    const keyPoints = Array.isArray(value.keyPoints)
      ? value.keyPoints.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
    const contrast = Array.isArray(value.contrast)
      ? value.contrast
          .filter((c) => c && typeof c === "object")
          .map((c) => ({
            wrong: String(c.wrong || c.confusion || "").trim(),
            right: String(c.right || c.correct || "").trim(),
            tip: String(c.tip || c.astuce || "").trim(),
          }))
          .filter((c) => c.wrong || c.right)
      : [];
    const rawCards = Array.isArray(value.cards) ? value.cards : [];
    const cards = rawCards
      .map((c) => ({
        front: String(c?.front || c?.question || "").trim(),
        back: String(c?.back || c?.answer || c?.reponse || "").trim(),
      }))
      .filter((c) => c.front && c.back)
      .slice(0, 6);

    if (!summary && !keyPoints.length && !contrast.length && !cards.length) return null;
    return { title, summary, keyPoints, contrast, cards };
  }

  function parseMicroLesson(raw) {
    if (typeof raw !== "string" || !raw.trim()) {
      throw new Error("L'IA n'a renvoyé aucune micro-leçon.");
    }
    const source = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    const fenced = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
    const candidates = [...new Set([...fenced, source, ...jsonBlocks(source)])];
    for (const candidate of candidates) {
      try {
        const cleaned = candidate.replace(/,\s*([}\]])/g, "$1");
        const parsed = JSON.parse(cleaned);
        const lesson = normalizeLesson(parsed);
        if (lesson) return lesson;
      } catch (_) { /* essaie le bloc suivant */ }
    }
    throw new Error("Le format de la micro-leçon renvoyée par l'IA est invalide.");
  }

  function buildMicroLessonPrompt({ subjectName, courseTitle, confusions }) {
    const items = (Array.isArray(confusions) ? confusions : []).slice(0, 6);
    const lines = items.map((c, idx) => [
      `${idx + 1}. Question (${c.count} erreur(s)) : ${c.question}`,
      c.topWrongOption ? `   Réponse erronée choisie : ${c.topWrongOption}` : "   Réponse erronée : non répondue",
      `   Bonne réponse : ${c.correctOption}`,
      c.explanation ? `   Explication du corrigé : ${c.explanation}` : "",
    ].filter(Boolean).join("\n"));

    const system =
      "Tu es un professeur exigeant qui rédige une micro-leçon corrective très ciblée en français. " +
      "Appuie-toi uniquement sur les confusions listées. Utilise LaTeX entre $...$ si utile. " +
      "Réponds UNIQUEMENT avec un objet JSON valide de la forme : " +
      '{"title":"...","summary":"...","keyPoints":["..."],"contrast":[{"wrong":"...","right":"...","tip":"..."}],"cards":[{"front":"...","back":"..."}]}. ' +
      "Propose 2 à 4 cartes mémoire courtes et précises ciblant exactement ces confusions. Aucun texte hors du JSON.";

    const user = [
      `Matière : ${subjectName || ""}`,
      `Cours : ${courseTitle || ""}`,
      "",
      "Erreurs / confusions observées dans les QCM :",
      lines.join("\n\n"),
    ].join("\n");

    return { system, user };
  }

  function formatMicroLessonMarkdown(lesson, confusions = [], createdAt = new Date().toISOString()) {
    const dateLabel = new Date(createdAt).toLocaleString("fr-FR");
    const lines = [
      `# 🩺 ${lesson.title}`,
      "",
      `> Micro-leçon corrective générée le ${dateLabel} (ne remplace pas le résumé principal).`,
      "",
    ];
    if (lesson.summary) {
      lines.push("## L'essentiel", "", lesson.summary, "");
    }
    if (lesson.contrast?.length) {
      lines.push("## Confusions à lever", "", "| Erreur fréquente | Ce qu'il faut retenir | Astuce |", "|---|---|---|");
      for (const c of lesson.contrast) {
        const w = c.wrong.replace(/\|/g, "\\|");
        const r = c.right.replace(/\|/g, "\\|");
        const t = c.tip.replace(/\|/g, "\\|");
        lines.push(`| ${w} | ${r} | ${t} |`);
      }
      lines.push("");
    }
    if (lesson.keyPoints?.length) {
      lines.push("## Points clés", "");
      for (const kp of lesson.keyPoints) lines.push(`- ${kp}`);
      lines.push("");
    }
    if (lesson.cards?.length) {
      lines.push("## Cartes mémoire ciblées", "");
      for (const card of lesson.cards) {
        lines.push(`- **Q :** ${card.front}`, `  **R :** ${card.back}`);
      }
      lines.push("");
    }
    if (confusions.length) {
      lines.push("## Erreurs sources", "");
      for (const err of confusions.slice(0, 6)) {
        lines.push(`- (${err.count}×) ${err.confusionLabel}`);
      }
      lines.push("");
    }
    return lines.join("\n").trim() + "\n";
  }

  async function generateMicroLesson({ slug, courseId, subjectName, courseTitle, confusions }) {
    const list = Array.isArray(confusions) ? confusions.slice(0, 6) : [];
    if (!list.length) throw new Error("Aucune erreur exploitable pour générer une micro-leçon.");
    const { system, user } = buildMicroLessonPrompt({ subjectName, courseTitle, confusions: list });
    const res = await global.EM_AI.callAI({
      system,
      messages: [{ role: "user", content: user }],
      maxTokens: 2500,
      cacheKey: `diagnostic:${slug}:${courseId}:${list.map((c) => c.key).join("|").slice(0, 80)}`,
      task: "heavy",
    });
    const lesson = parseMicroLesson(res?.text || "");
    const createdAt = new Date().toISOString();
    return {
      ...lesson,
      id: `ml_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      slug,
      courseId,
      createdAt,
      provider: res?.provider || "",
      model: res?.model || "",
      markdown: formatMicroLessonMarkdown(lesson, list, createdAt),
      sourceKeys: list.map((c) => c.key),
    };
  }

  async function saveMicroLessonAndCards({ slug, courseId, lesson, progress }) {
    const savedCards = [];
    if (Array.isArray(lesson.cards) && lesson.cards.length && global.EM_FLASHCARDS && global.EM_DB?.saveFlashcard) {
      for (const raw of lesson.cards) {
        const card = global.EM_FLASHCARDS.normalizeCard(
          { ...raw, source: "diagnostic" },
          { slug, courseId, source: "diagnostic" },
        );
        if (!card) continue;
        await global.EM_DB.saveFlashcard(card);
        savedCards.push(card);
      }
    }

    let noteName = null;
    if (typeof global.EM_DB?.saveCourseNote === "function") {
      try {
        const safeSuffix = new Date(lesson.createdAt || Date.now()).toISOString().slice(0, 10);
        const noteRes = await global.EM_DB.saveCourseNote(
          slug,
          courseId,
          "",
          `Micro-leçon — ${lesson.title} (${safeSuffix})`,
          lesson.markdown,
        );
        noteName = noteRes?.name || null;
      } catch (_) {
        // Hors ligne : conservé dans progress.microLessons
      }
    }

    if (progress) {
      if (!Array.isArray(progress.microLessons)) progress.microLessons = [];
      progress.microLessons.unshift({
        id: lesson.id,
        title: lesson.title,
        markdown: lesson.markdown,
        createdAt: lesson.createdAt,
        noteName,
        cardCount: savedCards.length,
        sourceKeys: lesson.sourceKeys || [],
      });
      progress.microLessons = progress.microLessons.slice(0, 15);
      if (typeof global.EM_DB?.saveProgress === "function") {
        await global.EM_DB.saveProgress(progress);
      }
    }

    return { savedCards, noteName };
  }

  global.EM_QUIZ_DIAGNOSTIC = {
    parseMicroLesson,
    buildMicroLessonPrompt,
    formatMicroLessonMarkdown,
    generateMicroLesson,
    saveMicroLessonAndCards,
  };
})(window);
