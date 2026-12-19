/* ============================================================
   EducMaths — cartes mémoire (flashcards) + répétition espacée (SM-2)
   ============================================================ */

window.EM_FLASHCARDS = (() => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const DEFAULT_EASE = 2.5;
  const MIN_EASE = 1.3;

  function uid() {
    return "fc_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  // SM-2 : quality 0-5 (0 = oubli total, 3 = difficile mais juste, 4 = bon, 5 = parfait)
  function scheduleCard(card, quality, now = new Date()) {
    const q = Math.max(0, Math.min(5, Math.round(Number(quality))));
    const next = { ...card };
    next.ease = Number.isFinite(next.ease) ? next.ease : DEFAULT_EASE;
    next.interval = Number.isFinite(next.interval) ? next.interval : 0;
    next.repetitions = Number.isFinite(next.repetitions) ? next.repetitions : 0;
    next.lastQuality = q;
    next.lastReviewedAt = now.toISOString();
    next.reviews = (next.reviews || 0) + 1;

    if (q < 3) {
      next.repetitions = 0;
      next.interval = 1;
    } else {
      if (next.repetitions === 0) next.interval = 1;
      else if (next.repetitions === 1) next.interval = 6;
      else next.interval = Math.max(1, Math.round(next.interval * next.ease));
      next.repetitions += 1;
      // mise à jour du facteur d'aisance (SM-2)
      next.ease = next.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
      if (next.ease < MIN_EASE) next.ease = MIN_EASE;
    }

    next.dueAt = new Date(now.getTime() + next.interval * DAY_MS).toISOString();
    next.updatedAt = next.lastReviewedAt;
    return next;
  }

  function isDue(card, now = new Date()) {
    if (!card) return false;
    if (!card.dueAt) return true;
    const t = Date.parse(card.dueAt);
    if (Number.isNaN(t)) return true;
    return t <= now.getTime();
  }

  function dueCount(cards, now = new Date()) {
    return (cards || []).filter((c) => isDue(c, now)).length;
  }

  function sortForReview(cards, now = new Date()) {
    return (cards || [])
      .map((c) => ({ c, due: isDue(c, now), dueMs: Date.parse(c.dueAt || 0) || 0 }))
      .sort((a, b) => {
        if (a.due !== b.due) return a.due ? -1 : 1;
        if (a.dueMs !== b.dueMs) return a.dueMs - b.dueMs;
        return (a.c.updatedAt || "").localeCompare(b.c.updatedAt || "");
      })
      .map((x) => x.c);
  }

  function normalizeCard(input, { slug, courseId, source } = {}) {
    const front = String(input?.front ?? input?.question ?? "").trim();
    const back = String(input?.back ?? input?.answer ?? input?.reponse ?? "").trim();
    if (!front || !back) return null;
    return {
      id: String(input?.id || uid()),
      slug: String(input?.slug || slug || "").trim(),
      courseId: String(input?.courseId || courseId || "").trim(),
      front,
      back,
      source: input?.source || source || "manual",
      ease: Number.isFinite(Number(input?.ease)) ? Number(input.ease) : DEFAULT_EASE,
      interval: Number.isFinite(Number(input?.interval)) ? Number(input.interval) : 0,
      repetitions: Number.isFinite(Number(input?.repetitions)) ? Number(input.repetitions) : 0,
      reviews: Number.isFinite(Number(input?.reviews)) ? Number(input.reviews) : 0,
      dueAt: input?.dueAt || nowIso(),
      createdAt: input?.createdAt || nowIso(),
      updatedAt: input?.updatedAt || nowIso(),
      lastReviewedAt: input?.lastReviewedAt || null,
      lastQuality: Number.isFinite(Number(input?.lastQuality)) ? Number(input.lastQuality) : null,
    };
  }

  function normalizeCards(raw, ctx) {
    const items = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.cards) ? raw.cards : []);
    const out = [];
    const seen = new Set();
    for (const it of items) {
      const card = normalizeCard(it, ctx);
      if (!card) continue;
      const key = (card.front + "\n" + card.back).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(card);
    }
    return out;
  }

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

  function parse(raw) {
    if (typeof raw !== "string" || !raw.trim()) throw new Error("L'IA n'a renvoyé aucune carte.");
    const source = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
    const fenced = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
    const candidates = [...new Set([...fenced, source, ...jsonBlocks(source)])];
    for (const candidate of candidates) {
      try {
        const value = JSON.parse(candidate);
        const cards = normalizeCards(value);
        if (cards.length) return cards;
      } catch (_) { /* try next */ }
    }
    throw new Error("Le format des cartes renvoyé par l'IA est invalide.");
  }

  async function generateFromContext({ slug, courseId, subjectName, courseTitle, contextText, count = 6 }) {
    const n = Math.max(3, Math.min(12, Math.round(Number(count) || 6)));
    const safeContext = String(contextText || "").trim().slice(0, 12000);
    if (!safeContext) throw new Error("Aucun contenu disponible pour générer des cartes.");
    const system = "Tu es un professeur exigeant qui crée des cartes mémoire pour réviser un cours. " +
      "Chaque carte doit cibler UNE notion précise (définition, formule, piège, méthode, comparaison). " +
      "La réponse doit être courte, exacte et autonome. Utilise LaTeX entre $...$ si utile. " +
      `Réponds UNIQUEMENT avec un JSON valide de la forme {"cards":[{"front":"question","back":"réponse"}]} avec exactement ${n} cartes. ` +
      "Aucun texte avant ou après.";
    const user = `Matière : ${subjectName || ""}\nCours : ${courseTitle || ""}\n\nContenu de référence :\n${safeContext}`;
    const res = await EM_AI.callAI({
      system,
      messages: [{ role: "user", content: user }],
      maxTokens: 2000,
      cacheKey: `flashcards:${slug}:${courseId}:${n}`,
      task: "heavy",
    });
    const cards = parse(res?.text || "")
      .map((c) => normalizeCard({ ...c, source: "ai" }, { slug, courseId, source: "ai" }))
      .filter(Boolean);
    if (!cards.length) throw new Error("Aucune carte valide n'a été générée.");
    return cards;
  }

  return {
    DEFAULT_EASE,
    uid,
    nowIso,
    scheduleCard,
    isDue,
    dueCount,
    sortForReview,
    normalizeCard,
    normalizeCards,
    parse,
    generateFromContext,
  };
})();
