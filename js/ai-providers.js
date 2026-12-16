/* ============================================================
   EducMaths — sélecteur de fournisseur IA (Claude / Gemini / Mistral / NVIDIA / Groq)

   Chaque fournisseur (js/claude-api.js, js/ai-gemini.js, js/ai-mistral.js, js/ai-nvidia.js, js/ai-groq.js)
   expose une fonction call*() avec la même signature :
   ({ system, messages, maxTokens }) -> { text, raw }, où `messages` utilise
   toujours le même format de blocs de contenu (text/image/document en base64) —
   c'est ce fichier qui choisit lequel appeler, et chaque module traduit ce
   format commun vers celui de son API. Changer de fournisseur dans les
   Réglages ne nécessite donc aucun changement ailleurs dans le site.
   ============================================================ */

const AI_PROVIDERS = {
  claude: { label: "Claude (Anthropic)", call: (opts) => EM_CLAUDE.callClaude(opts) },
  gemini: { label: "Gemini (Google)", call: (opts) => EM_GEMINI.callGemini(opts) },
  mistral: { label: "Mistral", call: (opts) => EM_MISTRAL.callMistral(opts) },
  nvidia: { label: "NVIDIA NIM", call: (opts) => EM_NVIDIA.callNvidia(opts) },
  groq: { label: "Groq (Meta Llama)", call: (opts) => EM_GROQ.callGroq(opts) },
};
const DEFAULT_AI_PROVIDER = "gemini";

async function getAIProvider() {
  return EM_DB.getSetting("ai_provider", DEFAULT_AI_PROVIDER);
}
async function setAIProvider(id) {
  return EM_DB.setSetting("ai_provider", id);
}

async function callAI(opts) {
  const providerId = await getAIProvider();
  const provider = AI_PROVIDERS[providerId] || AI_PROVIDERS[DEFAULT_AI_PROVIDER];
  return provider.call(opts);
}

async function generateSuggestions({ blocks = [], history = [], existing = [], count = 5, cacheKey = "ai-suggestions" } = {}) {
  const cleanedHistory = history
    .filter((item) => item && typeof item.text === "string" && item.text.trim())
    .slice(-10)
    .map((item) => item.text.trim());
  const prompt = `Retourne uniquement un tableau JSON de ${count} chaînes courtes, utiles et variées.
Chaque suggestion doit être une question en français directement applicable au contexte fourni.
Privilégie les questions sur les prochains cours, examens, TD, langues, vacances et révisions.
Ne reprends pas exactement les suggestions actuelles, évite les questions déjà posées et ne répète pas les mêmes formulations.
Suggestions actuelles : ${JSON.stringify(existing)}
Dernières questions demandées : ${JSON.stringify(cleanedHistory)}
Le tableau ne doit contenir aucune explication ni aucun bloc Markdown.`;
  const result = await callAI({
    system: "Tu génères des suggestions de questions pour un assistant pédagogique étudiant. Tu réponds uniquement en JSON.",
    messages: [{ role: "user", content: [...blocks, { type: "text", text: prompt }] }],
    maxTokens: 600,
    cacheKey,
  });
  const match = result.text.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    return parsed.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()).slice(0, count);
  } catch (_) {
    return [];
  }
}

window.EM_AI = { callAI, generateSuggestions, getAIProvider, setAIProvider, PROVIDERS: AI_PROVIDERS, DEFAULT_PROVIDER: DEFAULT_AI_PROVIDER };
