/* ============================================================
   EducMaths — Persistance du brouillon de dictée et mise en forme IA
   Module extrait de js/app-cours.js (window.EM_COURS_DICTATION_FORMAT).
   ============================================================ */

(function (global) {
/* ---------------- Filet de sécurité : session de dictée sauvegardée en local ----------------
   Les segments horodatés vivent dans localStorage par matière+cours : un rechargement de
   page ne fait perdre ni le texte, ni les repères temporels. */
function transcriptDraftStorageKey(subject, course) {
  return `em_transcript_draft:${subject.slug}:${course.id}`;
}

function persistTranscriptSession(sessionStore, { removeIfEmpty = false, subject, course } = {}) {
  try {
    const key = transcriptDraftStorageKey(subject, course);
    const segments = sessionStore.getSegments();
    if (segments.length) {
      localStorage.setItem(key, JSON.stringify(sessionStore.toPersistedObject()));
    } else if (removeIfEmpty) {
      localStorage.removeItem(key);
    }
  } catch (_) { /* localStorage indisponible (navigation privée...) : tant pis, pas de filet */ }
}

function clearPersistedTranscriptDraft(subject, course) {
  try { localStorage.removeItem(transcriptDraftStorageKey(subject, course)); } catch (_) { /* ignore */ }
}

function readPersistedTranscriptDraft(subject, course) {
  try {
    const raw = localStorage.getItem(transcriptDraftStorageKey(subject, course));
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
}

const STYLE_EXAMPLE_MAX_CHARS = 2500;
const STYLE_EXAMPLES_TOTAL_MAX_CHARS = 5000;

function trimStyleExampleText(raw, maxChars = STYLE_EXAMPLE_MAX_CHARS) {
  const clean = String(raw || "").trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const cutAt = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("\n"), slice.lastIndexOf(" "));
  const end = cutAt > Math.floor(maxChars * 0.6) ? cutAt : maxChars;
  return `${slice.slice(0, end).trim()}\n[… extrait tronqué pour l'exemple de style]`;
}

// Sélectionne quelques notes existantes de la matière (autres que celle en cours
// d'édition) comme exemples de style pour l'IA — les plus récentes d'abord,
// plafonnées en taille pour ne jamais saturer le prompt du premier bloc.
async function getStyleExampleNotes(
  maxCount = 3,
  { excludeNoteName = null, subject = null, course = null } = {},
) {
  const candidates = [];
  if (!subject || !Array.isArray(subject.courses)) return candidates;
  for (const subjCourse of subject.courses) {
    let notes;
    try { notes = await EM_DB.listCourseNotes(subject.slug, subjCourse.id); } catch (_) { continue; }
    for (const n of notes) {
      if (course && subjCourse.id === course.id && n.name === excludeNoteName) continue;
      candidates.push({ ...n, courseId: subjCourse.id, courseTitle: subjCourse.title });
    }
  }
  candidates.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  const blocks = [];
  let totalChars = 0;
  for (const candidate of candidates.slice(0, maxCount)) {
    const remainingBudget = STYLE_EXAMPLES_TOTAL_MAX_CHARS - totalChars;
    if (remainingBudget < 300) break;
    try {
      const note = await EM_DB.readCourseNote(subject.slug, candidate.courseId, candidate.name);
      if (note.text && note.text.trim()) {
        const excerpt = trimStyleExampleText(note.text, Math.min(STYLE_EXAMPLE_MAX_CHARS, remainingBudget));
        totalChars += excerpt.length;
        blocks.push({
          type: "text",
          text: `Exemple de note existante de l'étudiant (style à reproduire), cours "${candidate.courseTitle}" — "${note.title}" :\n\n${excerpt}`,
        });
      }
    } catch (_) { /* note illisible : on l'ignore simplement */ }
  }
  return blocks;
}

const TRANSCRIPT_FORMAT_CHUNK_SIZE = 10000;

function hasTimestampMarkers(text) {
  return /\[\d{1,2}:\d{2}(?::\d{2})?\]/.test(String(text || ""));
}

function findSafeSplitBoundary(text, maxChars) {
  const window = text.slice(0, maxChars + 1);
  // Évite de couper à l'intérieur d'un bloc clôturé (```mermaid, ```code, etc.).
  const fenceMatches = window.match(/(^|\n)\s*```/g);
  const insideFence = Boolean(fenceMatches && fenceMatches.length % 2 === 1);
  if (insideFence) {
    const lastOpen = Math.max(window.lastIndexOf("\n```"), window.startsWith("```") ? 0 : -1);
    const closeAfter = text.indexOf("\n```", maxChars);
    if (lastOpen > Math.floor(maxChars * 0.25)) return lastOpen;
    if (closeAfter > maxChars) {
      const endOfCloseLine = text.indexOf("\n", closeAfter + 1);
      return endOfCloseLine > closeAfter ? endOfCloseLine : text.length;
    }
  }
  const boundary = Math.max(
    window.lastIndexOf("\n\n"),
    window.lastIndexOf(". "),
    window.lastIndexOf("! "),
    window.lastIndexOf("? "),
    window.lastIndexOf(" "),
  );
  return boundary > Math.floor(maxChars * 0.6) ? boundary : maxChars;
}

function splitTranscriptForFormatting(text, maxChars = TRANSCRIPT_FORMAT_CHUNK_SIZE) {
  const chunks = [];
  let remaining = text.trim();
  while (remaining) {
    if (remaining.length <= maxChars) {
      chunks.push(remaining);
      break;
    }

    // Coupe de préférence entre deux phrases ou deux mots pour ne pas perdre
    // une formule, un bloc diagramme ou une idée au milieu d'un bloc.
    const cutAt = findSafeSplitBoundary(remaining, maxChars);
    chunks.push(remaining.slice(0, cutAt).trim());
    remaining = remaining.slice(cutAt).trim();
  }
  return chunks;
}

function formatAiUsageSuffix(meta) {
  if (!meta || !Array.isArray(meta.models) || !meta.models.length) return "";
  const list = meta.models.join(" → ");
  return meta.didFallback ? ` (bascule auto : ${list})` : ` (${list})`;
}

async function formatTranscriptWithAI(
  rawText,
  {
    subject,
    course,
    includeTimestamps = false,
    includeDiagrams = true,
    sourceType = "transcript",
    excludeNoteName = null,
    meta = null,
    onChunkProgress = null,
  } = {},
) {
  const isNoteSource = sourceType === "note";
  const subjectSnapshot = subject;
  const courseSnapshot = course;
  const chunks = splitTranscriptForFormatting(rawText);
  const exampleBlocks = await getStyleExampleNotes(3, {
    excludeNoteName,
    subject: subjectSnapshot,
    course: courseSnapshot,
  });
  const formattedChunks = [];
  const usedModels = [];
  let didFallback = false;
  let stickyProviderId = null;
  let stickyGeminiModel = null;
  const keepTimestamps = includeTimestamps || (isNoteSource && hasTimestampMarkers(rawText));
  const timestampInstruction = keepTimestamps
    ? ` Des repères temporels [M:SS] (ou [H:MM:SS]) sont présents : conserve des repères temporels [M:SS] en début de section ou de puce clé pour situer les moments importants.`
    : "";
  const sourceLabel = isNoteSource ? "La note originale" : "La transcription originale";

  const ws = typeof global !== "undefined" ? global.EM_WORKSPACE : null;
  const roleIntro = ws?.buildAiSystemIntro
    ? ws.buildAiSystemIntro(isNoteSource ? "note-format" : "note-dictation")
    : (isNoteSource
      ? "Tu aides un étudiant à restructurer et mettre en forme une note de cours existante (pouvant mêler passages issus de plusieurs dictées audio brutes, prises de notes rapides et Markdown/LaTeX partiel). "
      : "Tu aides un étudiant à transformer une transcription orale brute d'une dictée en note de cours propre. ");
  const sourceRules = isNoteSource
    ? `Corrige la ponctuation et l'orthographe, supprime les hésitations et répétitions orales, unifie et hiérarchise les sections, et convertis les formules mathématiques dites à voix haute ou écrites en texte brut (ex. "x au carré", "intégrale de zéro à l'infini de f de x dx") en notation LaTeX standard, tout en préservant les formules LaTeX déjà correctes. `
    : `La transcription vient d'une reconnaissance vocale : ponctuation quasi absente, hésitations et répétitions orales, formules mathématiques dites à voix haute (ex. "x au carré", "intégrale de zéro à l'infini de f de x dx") à convertir en notation standard. `;
  const userLabel = isNoteSource ? "Note de cours à mettre en forme" : "Transcription brute à mettre en forme";

  async function formatChunk(chunkText, { label, contextBlocks, depth = 0 }) {
    const exampleChars = contextBlocks.reduce((acc, b) => acc + (b.text ? b.text.length : 0), 0);
    console.info(
      `[EducMaths IA] Mise en forme bloc ${label} ` +
      `(${chunkText.length} car.${exampleChars ? ` + ${exampleChars} car. d'exemples` : ""})…`
    );
    const styleInstruction = contextBlocks.length
      ? `Reproduis fidèlement le style, le niveau de détail et la mise en forme des exemples de notes de l'étudiant fournis ci-dessous (titres, listes, mise en gras, usage du LaTeX).`
      : `Utilise une mise en forme claire et standard pour des notes de cours de maths ("## " pour les titres, "- " pour les listes, "**mot**" pour les termes clés).`;

    const diagramInstruction = includeDiagrams && EM_COMMON.DIAGRAM_FORMAT_INSTRUCTION
      ? ` ${EM_COMMON.DIAGRAM_FORMAT_INSTRUCTION}`
      : "";
    const fidelityRule = includeDiagrams
      ? ` N'invente et n'ajoute AUCUN fait, résultat ou explication qui n'est pas dans le texte source : reformule et structure uniquement ce qui s'y trouve déjà (un schéma UML ne doit illustrer que des éléments présents dans la source). `
      : ` N'invente et n'ajoute AUCUN contenu, résultat ou explication qui n'est pas dans le texte source : reformule et structure uniquement ce qui s'y trouve déjà. `;

    const result = await EM_AI.callAI({
      system:
        roleIntro +
        `Matière : ${subjectSnapshot.name}. Cours : "${courseSnapshot.title}". ` +
        sourceRules +
        styleInstruction +
        timestampInstruction +
        fidelityRule +
        `Préserve intégralement les éventuels blocs \`\`\`mermaid, images Markdown ![...](...) et tableaux Markdown déjà écrits par l'étudiant. ` +
        diagramInstruction +
        ` Réponds dans la langue du texte (français, anglais ou arabe ; si plusieurs, garde la langue dominante et ne traduis rien), uniquement avec la note reformulée, sans commentaire ni préambule. ` +
        EM_COMMON.LATEX_INSTRUCTION,
      messages: [{
        role: "user",
        content: [
          ...contextBlocks,
          { type: "text", text: `${userLabel}${label ? ` (partie ${label})` : ""} :\n\n${chunkText}` },
        ],
      }],
      maxTokens: 8000,
      task: "heavy",
      ...(stickyProviderId ? { preferredProvider: stickyProviderId } : {}),
      ...(stickyGeminiModel && !stickyProviderId ? { preferredModel: stickyGeminiModel } : {}),
    });

    const providerLabel = result.providerLabel || result.provider || "";
    if (result.fallbackFromModel) {
      didFallback = true;
      const fromLbl = providerLabel ? `${providerLabel} · ${result.fallbackFromModel}` : result.fallbackFromModel;
      if (!usedModels.includes(fromLbl)) usedModels.push(fromLbl);
      if ((!result.provider || result.provider === "gemini") && result.model) {
        stickyGeminiModel = result.model;
      }
    }
    if (result.fallbackFrom) {
      didFallback = true;
      if (result.provider && result.provider !== "gemini") {
        stickyProviderId = result.provider;
        stickyGeminiModel = null;
      }
    }
    const usedLabel = providerLabel && result.model
      ? `${providerLabel} · ${result.model}`
      : (result.model || providerLabel);
    if (usedLabel && !usedModels.includes(usedLabel)) usedModels.push(usedLabel);

    if (result.truncated) {
      if (depth < 2 && chunkText.length > 1500) {
        const subChunks = splitTranscriptForFormatting(chunkText, Math.ceil(chunkText.length / 2));
        if (subChunks.length > 1) {
          console.warn(
            `[EducMaths IA] ↻ Bloc ${label} tronqué (${chunkText.length} car.) — découpe auto en ${subChunks.length} sous-blocs.`
          );
          const subResults = [];
          for (let j = 0; j < subChunks.length; j++) {
            subResults.push(await formatChunk(subChunks[j], {
              label: `${label}.${j + 1}`,
              contextBlocks: j === 0 ? contextBlocks : [],
              depth: depth + 1,
            }));
          }
          return subResults.join("\n\n");
        }
      }
      const error = new Error(
        `La réponse de l'IA a été tronquée. ${sourceLabel} a été conservée ; ` +
        "réessaie avec un texte plus court."
      );
      error.code = "TRANSCRIPT_FORMAT_TRUNCATED";
      throw error;
    }
    const formatted = (result.text || "").trim();
    if (!formatted) {
      throw new Error(`L'IA n'a renvoyé aucun contenu. ${sourceLabel} a été conservée.`);
    }
    return formatted;
  }

  for (let i = 0; i < chunks.length; i++) {
    if (typeof onChunkProgress === "function") onChunkProgress(i + 1, chunks.length);
    const contextBlocks = i === 0 ? exampleBlocks : [];
    const label = chunks.length > 1 ? `${i + 1}/${chunks.length}` : "";
    formattedChunks.push(await formatChunk(chunks[i], { label, contextBlocks, depth: 0 }));
  }

  if (meta && typeof meta === "object") {
    meta.models = usedModels;
    meta.didFallback = didFallback;
  }
  return formattedChunks.join("\n\n");
}

global.EM_COURS_DICTATION_FORMAT = {
  STYLE_EXAMPLE_MAX_CHARS,
  STYLE_EXAMPLES_TOTAL_MAX_CHARS,
  TRANSCRIPT_FORMAT_CHUNK_SIZE,
  transcriptDraftStorageKey,
  persistTranscriptSession,
  clearPersistedTranscriptDraft,
  readPersistedTranscriptDraft,
  trimStyleExampleText,
  getStyleExampleNotes,
  hasTimestampMarkers,
  findSafeSplitBoundary,
  splitTranscriptForFormatting,
  formatAiUsageSuffix,
  formatTranscriptWithAI,
};
})(window);
