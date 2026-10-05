/* ============================================================
   EducMaths — sélecteur de fournisseur IA (Claude / Gemini / Mistral / NVIDIA)

   Chaque fournisseur (js/claude-api.js, js/ai-gemini.js, js/ai-mistral.js, js/ai-nvidia.js)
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

window.EM_AI = { callAI, getAIProvider, setAIProvider, PROVIDERS: AI_PROVIDERS, DEFAULT_PROVIDER: DEFAULT_AI_PROVIDER };
