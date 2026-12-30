const { fs, assert, loadScript } = require('./helpers');

async function run() {
// 3) API layer must expose a clearer fallback message and the DB layer must allow a full reset before import
const dbCtx = loadScript('js/db.js').window;
assert.strictEqual(typeof dbCtx.EM_DB.clearAllData, 'function');

const claudeCtx = loadScript('js/claude-api.js', {
  EM_DB: {
    getSetting(key, fallback = null) { return fallback; },
    fileToBase64() { return 'Zm9v'; },
    fileToText() { return 'hello'; },
  },
  fetch: async () => { throw new Error('network offline'); },
}).window;
assert.strictEqual(typeof claudeCtx.EM_CLAUDE.friendlyFallbackMessage, 'function');
assert.match(claudeCtx.EM_CLAUDE.friendlyFallbackMessage('401'), /clé API|réessaie|connexion/i);

// 4) Les fournisseurs IA alternatifs (Gemini, Mistral) doivent exposer la même
// interface que Claude, et le sélecteur doit dispatcher vers le bon fournisseur.
const fakeDb = {
  _settings: {},
  getSetting(key, fallback = null) { return key in this._settings ? this._settings[key] : fallback; },
  setSetting(key, value) { this._settings[key] = value; },
  fileToBase64() { return 'Zm9v'; },
  fileToText() { return 'hello'; },
};

const geminiCtx = loadScript('js/ai-gemini.js', { EM_DB: fakeDb, fetch: async () => { throw new Error('network offline'); } }).window;
assert.strictEqual(typeof geminiCtx.EM_GEMINI.callGemini, 'function');
assert.match(geminiCtx.EM_GEMINI.friendlyFallbackMessage('network offline'), /joignable|réessaie|connexion/i);
assert.strictEqual(geminiCtx.EM_GEMINI.DEFAULT_MODEL, 'gemini-flash-lite-latest');
assert.ok(Array.isArray(geminiCtx.EM_GEMINI.AVAILABLE_MODELS));
assert.ok(geminiCtx.EM_GEMINI.AVAILABLE_MODELS.some(m => m.id === 'gemini-flash-lite-latest'));
assert.ok(geminiCtx.EM_GEMINI.AVAILABLE_MODELS.some(m => m.id === 'gemini-3.5-flash-lite'));

const mistralCtx = loadScript('js/ai-mistral.js', { EM_DB: fakeDb, fetch: async () => { throw new Error('network offline'); } }).window;
assert.strictEqual(typeof mistralCtx.EM_MISTRAL.callMistral, 'function');
assert.match(mistralCtx.EM_MISTRAL.friendlyFallbackMessage('network offline'), /joignable|réessaie|connexion/i);

const groqFetchCalls = [];
const groqFakeDb = {
  _settings: { groq_api_key: 'gsk_test_key' },
  getSetting(key, fallback = null) { return key in this._settings ? this._settings[key] : fallback; },
  setSetting(key, value) { this._settings[key] = value; },
};
const groqCtx = loadScript('js/ai-groq.js', {
  EM_DB: groqFakeDb,
  fetch: async (url, init) => {
    groqFetchCalls.push({ url, init });
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'ok-groq' }, finish_reason: 'stop' }] }),
    };
  },
}).window;
assert.strictEqual(typeof groqCtx.EM_GROQ.callGroq, 'function');
assert.strictEqual(typeof groqCtx.EM_GROQ.transcribeAudio, 'function');
assert.strictEqual(groqCtx.EM_GROQ.DEFAULT_MODEL, 'openai/gpt-oss-120b');
assert.strictEqual(groqCtx.EM_GROQ.DEFAULT_ASR_MODEL, 'whisper-large-v3-turbo');
assert.match(groqCtx.EM_GROQ.friendlyFallbackMessage('network offline'), /joignable|réessaie|connexion/i);

const providerCtx = loadScript('js/ai-providers.js', {
  EM_DB: fakeDb,
  EM_CLAUDE: { callClaude: async () => ({ text: 'claude' }) },
  EM_GEMINI: { callGemini: async () => ({ text: 'gemini' }) },
  EM_MISTRAL: { callMistral: async () => ({ text: 'mistral' }) },
  EM_NVIDIA: { callNvidia: async () => ({ text: 'nvidia' }) },
  EM_GROQ: { callGroq: async () => ({ text: 'groq' }) },
}).window;

  // Une seule correction IA si nécessaire ; pas de relance sur erreur réseau,
  // réponse vide ou tronquée, et pas de renvoi du PDF dans la correction.
  const validGeneratedQuiz = { questions: [{
    question: 'Calculer $\\frac{1}{2} + \\alpha$ et $\\theta$.',
    options: ['$\\frac{1}{2}$', '$\\alpha$', '$\\theta$', '$\\nabla f$'],
    correctIndex: 0, explanation: 'Une ligne\nPuis "une citation", une virgule, } et un antislash \\.',
  }] };
  const validGeneratedJson = JSON.stringify(validGeneratedQuiz);
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const rawLatexJson = String.raw`{"questions":[{"question":"Calculer $\frac{1}{2} + \alpha$ et $\theta$.","options":["$\frac{1}{2}$","$\alpha$","$\theta$","$\nabla f$",],"correctIndex":"0","explanation":"Une formule : $\begin{pmatrix}1\end{pmatrix}$.",},]}`;
  const requests = [];
  let responses = [];
  let repairNotices = 0;
  const generationCtx = loadScript('js/quiz-generator.js', {
    EM_AI: { callAI: async (request) => {
      requests.push(request);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    } },
  }).window.EM_QUIZ_GENERATOR;
  const generateOptions = {
    system: 'Préparer un test de mathématiques.',
    messages: [{ role: 'user', content: [{ type: 'document', source: { data: 'PDF_FICTIF' } }] }],
    onRepair: () => { repairNotices++; },
  };
  responses = [{ text: rawLatexJson }];
  assert.equal((await generationCtx.generate(generateOptions)).questions[0].correctIndex, 0);
  assert.equal(requests.length, 1);
  assert.equal(repairNotices, 0);
  assert.ok(requests[0].system.includes(JSON.stringify({ question: 'Calculer $\\frac{1}{2} + \\alpha$.' })));
  requests.length = 0;
  responses = [{ text: 'Format illisible' }, { text: validGeneratedJson }];
  assert.deepStrictEqual(plain(await generationCtx.generate(generateOptions)), validGeneratedQuiz);
  assert.equal(requests.length, 2);
  assert.equal(repairNotices, 1);
  assert.doesNotMatch(JSON.stringify(requests[1]), /PDF_FICTIF/);
  requests.length = 0;
  responses = [{ text: 'Format illisible' }, { text: 'Toujours illisible' }];
  await assert.rejects(() => generationCtx.generate(generateOptions), /après correction automatique/);
  assert.equal(requests.length, 2);
  for (const response of [{ text: '' }, { text: validGeneratedJson, truncated: true }, new Error('Quota atteint')]) {
    requests.length = 0;
    responses = [response];
    await assert.rejects(() => generationCtx.generate(generateOptions));
    assert.equal(requests.length, 1);
  }

  assert.strictEqual((await providerCtx.EM_AI.callAI({ messages: [] })).text, 'gemini'); // fournisseur par défaut
  // Par défaut, mistral et claude sont désactivés : sélectionner mistral bascule vers un fournisseur activé
  assert.strictEqual(await providerCtx.EM_AI.isProviderEnabled('gemini'), true);
  assert.strictEqual(await providerCtx.EM_AI.isProviderEnabled('groq'), true);
  assert.strictEqual(await providerCtx.EM_AI.isProviderEnabled('nvidia'), true);
  assert.strictEqual(await providerCtx.EM_AI.isProviderEnabled('mistral'), false);
  assert.strictEqual(await providerCtx.EM_AI.isProviderEnabled('claude'), false);
  await providerCtx.EM_AI.setAIProvider('mistral');
  assert.strictEqual((await providerCtx.EM_AI.callAI({ messages: [] })).text, 'gemini');
  await providerCtx.EM_AI.setProviderEnabled('mistral', true);
  assert.strictEqual((await providerCtx.EM_AI.callAI({ messages: [] })).text, 'mistral');
  await providerCtx.EM_AI.setAIProvider('groq');
  assert.strictEqual((await providerCtx.EM_AI.callAI({ messages: [] })).text, 'groq');
  const groqRes = await groqCtx.EM_GROQ.callGroq({
    system: 'Sys',
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'Analyse' },
        { type: 'image', source: { media_type: 'image/png', data: 'QUJD' } },
        { type: 'document', source: { media_type: 'application/pdf', data: 'UERGAQ==' } },
      ],
    }],
    maxTokens: 512,
  });
  assert.strictEqual(groqRes.text, 'ok-groq');
  assert.strictEqual(groqFetchCalls.length, 1);
  assert.strictEqual(groqFetchCalls[0].url, '/api/groq');
  assert.strictEqual(groqFetchCalls[0].init.headers.authorization, 'Bearer gsk_test_key');
  const groqBody = JSON.parse(groqFetchCalls[0].init.body);
  assert.strictEqual(groqBody.model, 'openai/gpt-oss-120b');
  assert.strictEqual(groqBody.messages[1].content[1].type, 'image_url');
  assert.match(groqBody.messages[1].content[2].text, /PDF ne sont pas pris en charge par Groq/i);

  // Bascule intra-Groq chat (429 sur gpt-oss-120b → qwen/qwen3.8-27b) et audio (turbo 429 → whisper-large-v3)
  const groqFbModels = [];
  const groqFbCtx = loadScript('js/ai-groq.js', {
    EM_DB: groqFakeDb,
    fetch: async (url, init) => {
      const payload = JSON.parse(init.body);
      groqFbModels.push({ url, model: payload.model });
      if (url === '/api/groq' && payload.model === 'openai/gpt-oss-120b') {
        return { ok: false, status: 429, text: async () => '{"error":{"message":"rate limit"}}' };
      }
      if (url === '/api/groq/audio' && payload.model === 'whisper-large-v3-turbo') {
        return { ok: false, status: 429, text: async () => '{"error":{"message":"rate limit"}}' };
      }
      if (url === '/api/groq/audio') {
        return { ok: true, json: async () => ({ text: 'transcription groq v3' }) };
      }
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'fallback-qwen' }, finish_reason: 'stop' }] }) };
    },
  }).window.EM_GROQ;
  const groqFbChat = await groqFbCtx.callGroq({ messages: [{ role: 'user', content: 'Salut' }] });
  assert.strictEqual(groqFbChat.text, 'fallback-qwen');
  assert.strictEqual(groqFbChat.model, 'qwen/qwen3.8-27b');
  const groqFbAudio = await groqFbCtx.transcribeAudio({
    base64: 'GkXfoQ==',
    mimeType: 'audio/webm;codecs=opus',
    language: 'fr-FR',
  });
  assert.strictEqual(groqFbAudio.text, 'transcription groq v3');
  assert.strictEqual(groqFbAudio.model, 'whisper-large-v3');

  // Groq audio : envoie le mimeType normalisé (audio/webm sans ;codecs=...)
  const groqAudioPayloads = [];
  const groqMimeCtx = loadScript('js/ai-groq.js', {
    EM_DB: groqFakeDb,
    fetch: async (url, init) => {
      groqAudioPayloads.push({ url, body: JSON.parse(init.body) });
      return { ok: true, json: async () => ({ text: 'ok-webm' }) };
    },
  }).window.EM_GROQ;
  const groqMimeRes = await groqMimeCtx.transcribeAudio({
    base64: 'GkXfoQ==',
    mimeType: 'audio/webm;codecs=opus',
    language: 'fr-FR',
  });
  assert.strictEqual(groqMimeRes.text, 'ok-webm');
  assert.strictEqual(groqAudioPayloads[0].url, '/api/groq/audio');
  assert.strictEqual(groqAudioPayloads[0].body.mimeType, 'audio/webm');

  // Chaîne de secours inter-IA globale (texte, PDF et audio)
  const chainDb = {
    _settings: { ai_provider: 'gemini', ai_auto_fallback: true },
    getSetting(key, fallback = null) { return key in this._settings ? this._settings[key] : fallback; },
    setSetting(key, value) { this._settings[key] = value; },
  };
  const chainCalls = [];
  const chainCtx = loadScript('js/ai-providers.js', {
    EM_DB: chainDb,
    EM_GEMINI: {
      geminiApiKey: async () => 'AIza_key',
      callGemini: async () => { chainCalls.push('gemini'); const e = new Error('Quota 429'); e.status = 429; throw e; },
      transcribeAudio: async () => { chainCalls.push('audio:gemini'); const e = new Error('503'); e.status = 503; throw e; },
    },
    EM_GROQ: {
      groqApiKey: async () => 'gsk_key',
      callGroq: async () => { chainCalls.push('groq'); return { text: 'ok-from-groq' }; },
      transcribeAudio: async () => { chainCalls.push('audio:groq'); return { text: 'dictée groq' }; },
    },
    EM_MISTRAL: {
      mistralApiKey: async () => 'mistral_key',
      callMistral: async () => { chainCalls.push('mistral'); return { text: 'ok-pdf-mistral' }; },
    },
    EM_NVIDIA: {
      nvidiaApiKey: async () => '',
      callNvidia: async () => { chainCalls.push('nvidia'); return { text: 'nvidia' }; },
      transcribeAudio: async () => { chainCalls.push('audio:nvidia'); return { text: 'dictée nvidia' }; },
    },
    EM_CLAUDE: {
      claudeApiKey: async () => '',
      callClaude: async () => { chainCalls.push('claude'); return { text: 'claude' }; },
    },
  }).window.EM_AI;

  // Texte standard : Gemini (429) → Groq (succès)
  const crossText = await chainCtx.callAI({ messages: [{ role: 'user', content: 'Explique Stokes' }] });
  assert.strictEqual(crossText.text, 'ok-from-groq');
  assert.strictEqual(crossText.provider, 'groq');
  assert.strictEqual(crossText.fallbackFrom, 'gemini');

  // Document PDF : si Mistral est désactivé (défaut), la bascule le saute ; une fois activé, il est prioritaire
  chainCalls.length = 0;
  const crossPdfSkipped = await chainCtx.callAI({
    messages: [{ role: 'user', content: [{ type: 'document', source: { media_type: 'application/pdf', data: 'UERGAQ==' } }] }],
  });
  assert.strictEqual(crossPdfSkipped.provider, 'groq');
  assert.deepStrictEqual(chainCalls, ['gemini', 'groq']);

  await chainCtx.setProviderEnabled('mistral', true);
  chainCalls.length = 0;
  const crossPdf = await chainCtx.callAI({
    messages: [{ role: 'user', content: [{ type: 'document', source: { media_type: 'application/pdf', data: 'UERGAQ==' } }] }],
  });
  assert.strictEqual(crossPdf.text, 'ok-pdf-mistral');
  assert.strictEqual(crossPdf.provider, 'mistral');
  assert.deepStrictEqual(chainCalls, ['gemini', 'mistral']);

  // Audio : Gemini Audio (503) → Groq Whisper (succès)
  chainCalls.length = 0;
  const crossAudio = await chainCtx.transcribeAudioWithFallback({ engine: 'gemini', base64: 'UklGRg==', language: 'fr-FR' });
  assert.strictEqual(crossAudio.text, 'dictée groq');
  assert.strictEqual(crossAudio.engine, 'groq');
  assert.strictEqual(crossAudio.fallbackFrom, 'gemini');

  // Audio paresseux : ne convertit en WAV (nvidia) que lors d'une bascule effective vers nvidia
  const lazyRequested = [];
  const lazyReceived = [];
  const lazyChainCtx = loadScript('js/ai-providers.js', {
    EM_DB: {
      _settings: { ai_auto_fallback: true },
      getSetting(key, fallback = null) { return key in this._settings ? this._settings[key] : fallback; },
      setSetting(key, value) { this._settings[key] = value; },
    },
    EM_GROQ: {
      groqApiKey: async () => 'gsk_key',
      transcribeAudio: async (p) => { lazyReceived.push(['groq', p.mimeType]); return { text: 'ok-opus' }; },
    },
    EM_GEMINI: {
      geminiApiKey: async () => '',
      transcribeAudio: async (p) => { lazyReceived.push(['gemini', p.mimeType]); return { text: 'ok-gemini' }; },
    },
    EM_NVIDIA: {
      nvidiaApiKey: async () => 'nv_key',
      transcribeAudio: async (p) => { lazyReceived.push(['nvidia', p.mimeType]); return { text: 'ok-wav' }; },
    },
  }).window.EM_AI;
  const lazyOk = await lazyChainCtx.transcribeAudioWithFallback({
    engine: 'groq',
    mimeType: 'audio/webm;codecs=opus',
    getAudioPayload: async (engineId) => {
      lazyRequested.push(engineId);
      return engineId === 'nvidia'
        ? { base64: 'V0FW', mimeType: 'audio/wav' }
        : { base64: 'T1BVUw==', mimeType: 'audio/webm;codecs=opus' };
    },
    language: 'fr-FR',
  });
  assert.strictEqual(lazyOk.text, 'ok-opus');
  assert.deepStrictEqual(lazyRequested, ['groq']);
  assert.deepStrictEqual(lazyReceived, [['groq', 'audio/webm']]);

  // Si Groq échoue en 429, nvidia reçoit bien le payload WAV converti paresseusement
  const lazyFallbackRequested = [];
  const lazyFallbackReceived = [];
  const lazyFallbackCtx = loadScript('js/ai-providers.js', {
    EM_DB: {
      _settings: { ai_auto_fallback: true },
      getSetting(key, fallback = null) { return key in this._settings ? this._settings[key] : fallback; },
      setSetting(key, value) { this._settings[key] = value; },
    },
    EM_GROQ: {
      groqApiKey: async () => 'gsk_key',
      transcribeAudio: async () => { const e = new Error('429'); e.status = 429; throw e; },
    },
    EM_GEMINI: {
      geminiApiKey: async () => '',
      transcribeAudio: async () => ({ text: '' }),
    },
    EM_NVIDIA: {
      nvidiaApiKey: async () => 'nv_key',
      transcribeAudio: async (p) => { lazyFallbackReceived.push([p.mimeType, p.base64]); return { text: 'ok-nv-wav' }; },
    },
  }).window.EM_AI;
  const lazyFbRes = await lazyFallbackCtx.transcribeAudioWithFallback({
    engine: 'groq',
    mimeType: 'audio/webm;codecs=opus',
    getAudioPayload: async (engineId) => {
      lazyFallbackRequested.push(engineId);
      return engineId === 'nvidia'
        ? { base64: 'V0FW', mimeType: 'audio/wav' }
        : { base64: 'T1BVUw==', mimeType: 'audio/webm;codecs=opus' };
    },
    language: 'fr-FR',
  });
  assert.strictEqual(lazyFbRes.text, 'ok-nv-wav');
  assert.strictEqual(lazyFbRes.engine, 'nvidia');
  assert.deepStrictEqual(lazyFallbackRequested, ['groq', 'nvidia']);
  assert.deepStrictEqual(lazyFallbackReceived, [['audio/wav', 'V0FW']]);

  // Si ai_auto_fallback est désactivé, aucune bascule inter-IA ne doit avoir lieu
  await chainCtx.setAutoFallbackEnabled(false);
  await assert.rejects(() => chainCtx.callAI({ messages: [{ role: 'user', content: 'Test' }] }), /429/);


  // Routage Gemini par tâche + bascule auto sur 429 et 503
  const geminiTaskCalls = [];
  const geminiTaskSettings = {
    gemini_api_key: 'AIza-task',
    gemini_model: 'gemini-flash-lite-latest',
    gemini_audio_model: 'gemini-3.1-flash-lite',
    gemini_heavy_model: 'gemini-3.6-flash',
    gemini_auto_fallback: true,
  };
  let nextGeminiStatuses = [];
  const geminiRoutingCtx = loadScript('js/ai-gemini.js', {
    setTimeout: (fn) => { fn(); return 0; },
    EM_COMMON: { toast() {} },
    EM_DB: {
      getSetting: async (key, fallback = null) => (key in geminiTaskSettings ? geminiTaskSettings[key] : fallback),
      setSetting: async (key, val) => { geminiTaskSettings[key] = val; },
    },
    fetch: async (url) => {
      const m = url.match(/models\/([^:]+):generateContent/);
      const modelUsed = m ? decodeURIComponent(m[1]) : '';
      geminiTaskCalls.push(modelUsed);
      const status = nextGeminiStatuses.length ? nextGeminiStatuses.shift() : 200;
      if (status !== 200) {
        return { ok: false, status, text: async () => JSON.stringify({ error: { message: `Err ${status}` } }) };
      }
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: `ok:${modelUsed}` }] } }] }) };
    },
  }).window.EM_GEMINI;

  assert.equal((await geminiRoutingCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }], task: 'audio' })).text, 'ok:gemini-3.1-flash-lite');
  assert.equal((await geminiRoutingCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }], task: 'heavy' })).text, 'ok:gemini-3.6-flash');

  // 429 sur gemini-3.6-flash (task heavy) -> bascule immédiate sur gemini-3.5-flash-lite + cooldown 429
  geminiTaskCalls.length = 0;
  nextGeminiStatuses = [429, 200];
  const after429 = await geminiRoutingCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }], task: 'heavy' });
  assert.equal(after429.text, 'ok:gemini-3.5-flash-lite');
  assert.equal(after429.fallbackFromModel, 'gemini-3.6-flash');
  assert.deepStrictEqual(geminiTaskCalls, ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
  assert.equal(geminiRoutingCtx.isModelInCooldown('gemini-3.6-flash'), true);
  geminiRoutingCtx.clearModelCooldowns();

  // 503 sur gemini-3.6-flash (modèle de raisonnement / heavy) -> bascule immédiate sur gemini-3.5-flash-lite (sans double 503)
  geminiTaskCalls.length = 0;
  nextGeminiStatuses = [503, 200];
  const after503 = await geminiRoutingCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }], task: 'heavy' });
  assert.equal(after503.text, 'ok:gemini-3.5-flash-lite');
  assert.equal(after503.fallbackFromModel, 'gemini-3.6-flash');
  assert.deepStrictEqual(geminiTaskCalls, ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);

  // Disjoncteur (cooldown 503) : l'appel suivant saute immédiatement gemini-3.6-flash
  assert.equal(geminiRoutingCtx.isModelInCooldown('gemini-3.6-flash'), true);
  geminiTaskCalls.length = 0;
  nextGeminiStatuses = [200];
  const duringCooldown = await geminiRoutingCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }], task: 'heavy' });
  assert.equal(duringCooldown.text, 'ok:gemini-3.5-flash-lite');
  assert.equal(duringCooldown.fallbackFromModel, 'gemini-3.6-flash');
  assert.deepStrictEqual(geminiTaskCalls, ['gemini-3.5-flash-lite']);
  geminiRoutingCtx.clearModelCooldowns();
  assert.equal(geminiRoutingCtx.isModelInCooldown('gemini-3.6-flash'), false);

  // Vérifie le budget maxOutputTokens (32768 sur modèles de raisonnement, 16384 en heavy) et l'absence de retour sur hydrogen
  const longRunBodies = [];
  const longRunSettings = {
    gemini_api_key: 'AIza-long',
    gemini_heavy_model: 'gemini-4-hydrogen',
    gemini_auto_fallback: true,
    ai_provider: 'gemini',
    ai_auto_fallback: true,
  };
  const longRunGemini = loadScript('js/ai-gemini.js', {
    setTimeout: (fn) => { fn(); return 0; },
    EM_COMMON: { toast() {} },
    EM_DB: {
      getSetting: async (key, fallback = null) => (key in longRunSettings ? longRunSettings[key] : fallback),
      setSetting: async (key, val) => { longRunSettings[key] = val; },
    },
    fetch: async (url, init) => {
      const m = url.match(/models\/([^:]+):generateContent/);
      const modelUsed = m ? decodeURIComponent(m[1]) : '';
      const body = JSON.parse(init.body || '{}');
      longRunBodies.push({ modelUsed, maxOutputTokens: body.generationConfig?.maxOutputTokens });
      if (modelUsed === 'gemini-4-hydrogen') {
        return { ok: false, status: 503, text: async () => JSON.stringify({ error: { message: 'High demand' } }) };
      }
      // Simule une troncature sur le bloc 2/4 ET une expiration du cooldown en plein milieu de la note
      const promptText = body.contents?.[0]?.parts?.map((p) => p.text || '').join('') || '';
      const isTruncatedTest = promptText.includes('(partie 2/4)') && modelUsed === 'gemini-3.5-flash-lite';
      if (isTruncatedTest) longRunGemini.clearModelCooldowns();
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: { parts: [{ text: `## Bloc formaté (${modelUsed})\n\nContenu propre.` }] },
            finishReason: isTruncatedTest ? 'MAX_TOKENS' : 'STOP',
          }],
        }),
      };
    },
  }).window.EM_GEMINI;
  const longRunAI = loadScript('js/ai-providers.js', {
    EM_DB: {
      getSetting: async (key, fallback = null) => (key in longRunSettings ? longRunSettings[key] : fallback),
      setSetting: async (key, val) => { longRunSettings[key] = val; },
    },
    EM_GEMINI: longRunGemini,
    EM_COMMON: { toast() {} },
  }).window.EM_AI;
  const longFormatCtx = loadScript('js/cours-dictation-format.js', {
    EM_AI: longRunAI,
    EM_DB: { listCourseNotes: async () => [], readCourseNote: async () => ({ text: '' }) },
    EM_COMMON: { LATEX_INSTRUCTION: '', DIAGRAM_FORMAT_INSTRUCTION: '' },
  }).window.EM_COURS_DICTATION_FORMAT;

  const longRawNote = Array.from({ length: 4 }, (_, i) => `Section ${i + 1} ` + 'analyse intégrale théorème de Stokes '.repeat(260)).join('\n\n');
  assert.ok(longRawNote.length > 32000);
  const longMeta = {};
  const longFormatted = await longFormatCtx.formatTranscriptWithAI(longRawNote, {
    subject: { name: 'Maths', slug: 'maths', courses: [] },
    course: { id: 'c1', title: 'Analyse' },
    sourceType: 'note',
    includeDiagrams: false,
    meta: longMeta,
  });
  assert.ok(longFormatted.includes('gemini-3.5-flash-lite'));
  // Hydrogen tenté UNE seule fois au tout début, avec 32768 tokens ; repli 3.5-flash-lite avec 16384 tokens
  assert.equal(longRunBodies[0].modelUsed, 'gemini-4-hydrogen');
  assert.equal(longRunBodies[0].maxOutputTokens, 32768);
  assert.equal(longRunBodies[1].modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(longRunBodies[1].maxOutputTokens, 16384);
  assert.equal(longRunBodies.filter((b) => b.modelUsed === 'gemini-4-hydrogen').length, 1);
  // Même si le cooldown avait expiré entre deux blocs, stickyGeminiModel garde 3.5-flash-lite
  assert.equal(longMeta.didFallback, true);
  assert.deepStrictEqual(Array.from(longMeta.models), ['Gemini (Google) · gemini-4-hydrogen', 'Gemini (Google) · gemini-3.5-flash-lite']);

  // Timeout adaptatif : 30 s pour modèles légers interactifs, 90 s pour heavy/reasoning
  assert.equal(geminiRoutingCtx.resolveTimeoutMs('gemini-3.1-flash-lite', 'chat'), 30000);
  assert.equal(geminiRoutingCtx.resolveTimeoutMs('gemini-3.6-flash', 'heavy'), 90000);
  assert.equal(geminiRoutingCtx.resolveTimeoutMs('gemini-4-hydrogen', 'chat'), 90000);
  assert.equal(geminiRoutingCtx.resolveTimeoutMs('gemini-3.1-flash-lite', 'chat', 12000), 12000);

  // Réponse Gemini : filtre les parts `thought: true` et rejette une réponse textuelle vide (ex. MAX_TOKENS)
  let nextGeminiRawPayload = null;
  const geminiEmptyGuardCtx = loadScript('js/ai-gemini.js', {
    setTimeout: (fn) => { fn(); return 0; },
    EM_COMMON: { toast() {} },
    EM_DB: {
      getSetting: async (key, fallback = null) => (key === 'gemini_api_key' ? 'AIza-test' : fallback),
    },
    fetch: async () => ({ ok: true, json: async () => nextGeminiRawPayload }),
  }).window.EM_GEMINI;

  nextGeminiRawPayload = {
    candidates: [{
      content: { parts: [{ thought: true, text: 'brouillon interne' }, { text: 'Résumé final' }] },
      finishReason: 'STOP',
    }],
  };
  const withThought = await geminiEmptyGuardCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(withThought.text, 'Résumé final');

  nextGeminiRawPayload = {
    candidates: [{
      content: { parts: [{ thought: true, text: 'raisonnement coupé' }] },
      finishReason: 'MAX_TOKENS',
    }],
  };
  await assert.rejects(
    () => geminiEmptyGuardCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }] }),
    /limite de tokens/i
  );

  // Google Search Grounding : extraction sécurisée, envoi `tools: [{ googleSearch: {} }]` et bascule vers gemini-3.5-flash-lite
  const groundingCalls = [];
  const geminiGroundingCtx = loadScript('js/ai-gemini.js', {
    setTimeout: (fn) => { fn(); return 0; },
    EM_COMMON: { toast() {} },
    EM_DB: {
      getSetting: async (key, fallback = null) => {
        if (key === 'gemini_api_key') return 'AIza-test';
        if (key === 'gemini_model') return 'gemini-3.1-flash-lite';
        return fallback;
      },
    },
    fetch: async (url, init) => {
      const m = url.match(/models\/([^:]+):generateContent/);
      const modelUsed = m ? decodeURIComponent(m[1]) : '';
      const body = JSON.parse(init.body || '{}');
      groundingCalls.push({ modelUsed, hasSearchTool: Boolean(body.tools?.some((t) => t.googleSearch !== undefined)) });
      if (modelUsed === 'gemini-3.1-flash-lite' && body.tools) {
        return { ok: false, status: 429, text: async () => JSON.stringify({ error: { message: 'Quota exceeded for googleSearch grounding' } }) };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: { parts: [{ text: 'Réponse enrichie via Google.' }] },
            groundingMetadata: {
              webSearchQueries: ['théorème lax milgram'],
              groundingChunks: [
                { web: { title: 'Wikipédia', uri: 'https://fr.wikipedia.org/wiki/Lax-Milgram' } },
                { web: { title: 'Doublon', uri: 'https://fr.wikipedia.org/wiki/Lax-Milgram' } },
                { web: { title: 'Invalide', uri: 'javascript:alert(1)' } },
              ],
            },
          }],
        }),
      };
    },
  }).window.EM_GEMINI;

  const groundedRes = await geminiGroundingCtx.callGemini({
    messages: [{ role: 'user', content: 'Détaille Lax-Milgram' }],
    useSearchGrounding: true,
  });
  assert.equal(groundedRes.model, 'gemini-3.5-flash-lite');
  assert.deepStrictEqual(groundingCalls, [
    { modelUsed: 'gemini-3.1-flash-lite', hasSearchTool: true },
    { modelUsed: 'gemini-3.5-flash-lite', hasSearchTool: true },
  ]);
  assert.equal(groundedRes.webSources.length, 1);
  assert.equal(groundedRes.webSources[0].uri, 'https://fr.wikipedia.org/wiki/Lax-Milgram');
  assert.deepStrictEqual(groundedRes.searchQueries, ['théorème lax milgram']);

  // NVIDIA NIM : migration auto des modèles EOL (410) et bascule intra-NVIDIA
  const nvidiaCalls = [];
  const nvidiaDb = {
    _settings: { nvidia_api_key: 'nvapi_test', nvidia_model: 'nvidia/nemotron-3-super-120b-a12b' },
    getSetting: async (k, def) => (k in nvidiaDb._settings ? nvidiaDb._settings[k] : def),
    setSetting: async (k, v) => { nvidiaDb._settings[k] = v; },
  };
  const nvidiaCtx = loadScript('js/ai-nvidia.js', {
    EM_DB: nvidiaDb,
    EM_COMMON: { toast() {} },
    fetch: async (_url, init) => {
      const payload = JSON.parse(init.body);
      nvidiaCalls.push(payload.model);
      if (payload.model === 'nvidia/nemotron-3.5-super-vl-120b-a12b') {
        return { ok: false, status: 503, text: async () => '{"error":{"message":"unavailable"}}' };
      }
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'ok-laguna' }, finish_reason: 'stop' }] }) };
    },
  }).window.EM_NVIDIA;
  assert.equal(nvidiaCtx.DEFAULT_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(await nvidiaCtx.nvidiaModel(), 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  const nvRes = await nvidiaCtx.callNvidia({ messages: [{ role: 'user', content: 'Salut' }] });
  assert.equal(nvRes.text, 'ok-laguna');
  assert.equal(nvRes.model, 'poolside/laguna-xs-2.1');
  assert.deepStrictEqual(nvidiaCalls, ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'poolside/laguna-xs-2.1']);


  // Infobulle modèle actif & notification détaillée de bascule auto (EM_AI.describeActiveModel / callAI)
  {
    const toasts = [];
    const settings = { ai_provider: 'gemini', ai_auto_fallback: true };
    const aiInfoCtx = loadScript('js/ai-providers.js', {
      EM_DB: {
        getSetting: async (k, def) => (k in settings ? settings[k] : def),
        setSetting: async (k, v) => { settings[k] = v; },
      },
      EM_COMMON: { toast: (msg) => toasts.push(msg) },
      EM_GEMINI: {
        geminiApiKey: async () => 'g-key',
        geminiModelForTask: async (task) => (task === 'heavy' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite'),
        callGemini: async () => { const e = new Error('quota'); e.status = 429; throw e; },
      },
      EM_NVIDIA: {
        nvidiaApiKey: async () => 'n-key',
        nvidiaModel: async () => 'meta/llama-4-maverick',
        callNvidia: async () => ({ text: 'ok', model: 'meta/llama-4-maverick' }),
      },
      EM_GROQ: { groqApiKey: async () => '' },
      EM_MISTRAL: { mistralApiKey: async () => '' },
      EM_CLAUDE: { claudeApiKey: async () => '' },
    }).window;

    const heavyInfo = await aiInfoCtx.EM_AI.describeActiveModel('heavy');
    assert.equal(heavyInfo.providerId, 'gemini');
    assert.equal(heavyInfo.model, 'gemini-4-hydrogen');
    assert.equal(heavyInfo.label, 'Gemini (Google) · gemini-4-hydrogen');

    const chatInfo = await aiInfoCtx.EM_AI.describeActiveModel('chat');
    assert.equal(chatInfo.model, 'gemini-3.1-flash-lite');

    const res = await aiInfoCtx.EM_AI.callAI({ messages: [{ role: 'user', content: 'hi' }], task: 'heavy' });
    assert.equal(res.provider, 'nvidia');
    assert.equal(res.providerLabel, 'NVIDIA NIM');
    assert.equal(res.fallbackFrom, 'gemini');
    assert.ok(toasts.some((m) => m.includes('NVIDIA NIM') && m.includes('meta/llama-4-maverick')),
      'le toast de bascule doit indiquer le fournisseur et le modèle exact');

    const appCoursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
    const formatSrc = fs.readFileSync('js/cours-dictation-format.js', 'utf8');
    assert.match(appCoursSrc, /function initAiModelTooltips\(/);
    assert.match(appCoursSrc, /Modèle actif :/);
    assert.match(formatSrc, /STYLE_EXAMPLE_MAX_CHARS\s*=\s*2500/);
    assert.match(formatSrc, /STYLE_EXAMPLES_TOTAL_MAX_CHARS\s*=\s*5000/);
    assert.match(formatSrc, /\[EducMaths IA\] Mise en forme bloc/);
  }

  // Timeout AbortController Gemini (408) -> déclenche la bascule auto au lieu de bloquer indéfiniment
  {
    const calledModels = [];
    const geminiTimeoutCtx = loadScript('js/ai-gemini.js', {
      EM_DB: {
        getSetting: async (k, def) => {
          if (k === 'gemini_api_key') return 'fake-key';
          if (k === 'gemini_heavy_model') return 'gemini-4-hydrogen';
          if (k === 'gemini_auto_fallback') return true;
          return def;
        },
      },
      EM_COMMON: { toast: () => {} },
      fetch: async (url, opts) => {
        const m = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
        calledModels.push(m);
        if (calledModels.length === 1) {
          assert.ok(opts.signal, 'fetch Gemini doit recevoir un AbortSignal');
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: 'Formaté OK' }] }, finishReason: 'STOP' }] }),
        };
      },
    }).window;

    const timeoutRes = await geminiTimeoutCtx.EM_GEMINI.callGemini({
      messages: [{ role: 'user', content: 'Test' }],
      task: 'heavy',
      timeoutMs: 5000,
    });
    assert.equal(timeoutRes.text, 'Formaté OK');
    assert.equal(calledModels.length, 2);
    assert.equal(calledModels[0], 'gemini-4-hydrogen');
  }


  // Synchronisation bidirectionnelle des clés API avec js/config.local.js
  {
    const assistantSrc = fs.readFileSync('js/app-assistant.js', 'utf8');
    const syncWin = loadScript('js/common.js', {
      window: { EM_DEFAULT_KEYS: { gemini: 'AIza-old-1234', claude: '', mistral: '', nvidia: '', groq: '' } },
      fetch: async (url, opts) => {
        if (url === '/api/config/keys' && (!opts || !opts.method || opts.method === 'GET')) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              exists: true,
              keys: { claude: '', gemini: 'AIza-file-9999', mistral: 'mis-12345678', nvidia: '', groq: '' },
            }),
          };
        }
        if (url === '/api/config/keys' && opts?.method === 'POST') {
          const parsed = JSON.parse(opts.body);
          return {
            ok: true,
            json: async () => ({
              ok: true,
              keys: { claude: '', gemini: parsed.keys.gemini, mistral: '', nvidia: '', groq: '' },
              updated: ['gemini'],
            }),
          };
        }
        throw new Error('unexpected url: ' + url);
      },
    }).window;

    assert.equal(syncWin.EM_COMMON.maskApiKey(''), '(vide)');
    assert.equal(syncWin.EM_COMMON.maskApiKey('short'), '••••');
    assert.equal(syncWin.EM_COMMON.maskApiKey('AIza1234567890wxyz'), 'AIza••••wxyz');

    const diffs = syncWin.EM_COMMON.computeApiKeyDiffs(
      { claude: '  sk-ant-1234  ', gemini: 'AIza-file', mistral: 'same-key', nvidia: '', groq: '' },
      { claude: '', gemini: 'AIza-browser', mistral: ' same-key ', nvidia: 'nvapi-only', groq: '' },
    );
    assert.equal(diffs.length, 3);
    assert.equal(diffs.find((d) => d.provider === 'claude').status, 'only_config');
    assert.equal(diffs.find((d) => d.provider === 'gemini').status, 'different');
    assert.equal(diffs.find((d) => d.provider === 'nvidia').status, 'only_browser');

    const loaded = await syncWin.EM_COMMON.fetchConfigLocalKeys();
    assert.equal(loaded.ok, true);
    assert.equal(loaded.keys.gemini, 'AIza-file-9999');
    assert.equal(syncWin.EM_DEFAULT_KEYS.gemini, 'AIza-file-9999');

    const saved = await syncWin.EM_COMMON.saveConfigLocalKeys({ gemini: '  AIza-new-5555  ' });
    assert.equal(saved.ok, true);
    assert.equal(saved.keys.gemini, 'AIza-new-5555');
    assert.equal(syncWin.EM_DEFAULT_KEYS.gemini, 'AIza-new-5555');

    assert.match(assistantSrc, /saveConfigLocalKeys/);
    assert.match(assistantSrc, /fetchConfigLocalKeys/);
    assert.match(assistantSrc, /em:apikeyschange/);
  }

  // Mode Cloud (Option A) : Groq direct HTTPS, NVIDIA chat via /api/nvidia avec JWT Supabase + x-nvidia-api-key,
  // et désactivation propre des API locales (local LLM/ASR, NVIDIA Audio Riva).
  {
    const cloudGroqCalls = [];
    const cloudGroqCtx = loadScript('js/ai-groq.js', {
      EM_CLOUD: { isEnabled: () => true },
      EM_DB: {
        getSetting: async (k, def) => (k === 'groq_api_key' ? 'gsk_cloud_test' : def),
      },
      FormData,
      Blob,
      atob,
      fetch: async (url, init) => {
        cloudGroqCalls.push({ url, init });
        if (String(url).includes('/audio/transcriptions')) {
          return { ok: true, json: async () => ({ text: 'ok-cloud-whisper' }) };
        }
        return { ok: true, json: async () => ({ choices: [{ message: { content: 'ok-cloud-groq' }, finish_reason: 'stop' }] }) };
      },
    }).window.EM_GROQ;

    const cgChat = await cloudGroqCtx.callGroq({ messages: [{ role: 'user', content: 'Ping' }] });
    assert.equal(cgChat.text, 'ok-cloud-groq');
    assert.equal(cloudGroqCalls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(cloudGroqCalls[0].init.headers.authorization, 'Bearer gsk_cloud_test');

    const cgAudio = await cloudGroqCtx.transcribeAudio({ base64: 'GkXfoQ==', mimeType: 'audio/webm;codecs=opus', language: 'fr-FR' });
    assert.equal(cgAudio.text, 'ok-cloud-whisper');
    assert.equal(cloudGroqCalls[1].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.ok(cloudGroqCalls[1].init.body instanceof FormData);

    const cloudNvCalls = [];
    const cloudNvCtx = loadScript('js/ai-nvidia.js', {
      EM_CLOUD: {
        isEnabled: () => true,
        refreshSessionIfNeeded: async () => ({ access_token: 'sb_jwt_123' }),
      },
      EM_DB: { getSetting: async (k, def) => (k === 'nvidia_api_key' ? 'nvapi_cloud' : def) },
      fetch: async (url, init) => {
        cloudNvCalls.push({ url, init });
        return { ok: true, json: async () => ({ choices: [{ message: { content: 'ok-cloud-nv' }, finish_reason: 'stop' }] }) };
      },
    }).window.EM_NVIDIA;

    const cnvRes = await cloudNvCtx.callNvidia({ messages: [{ role: 'user', content: 'Ping' }] });
    assert.equal(cnvRes.text, 'ok-cloud-nv');
    assert.equal(cloudNvCalls[0].url, '/api/nvidia');
    assert.equal(cloudNvCalls[0].init.headers.authorization, 'Bearer sb_jwt_123');
    assert.equal(cloudNvCalls[0].init.headers['x-nvidia-api-key'], 'nvapi_cloud');
    await assert.rejects(() => cloudNvCtx.transcribeAudio({ base64: 'UklGRg==' }), /local/i);

    const cloudLocalCtx = loadScript('js/ai-local.js', {
      EM_CLOUD: { isEnabled: () => true },
      EM_DB: { getSetting: async (k, def) => (k === 'local_ai_model' ? 'qwen3:8b' : (k === 'local_ai_enabled' || k === 'local_asr_enabled' ? true : def)) },
      fetch: async () => { throw new Error('ne doit jamais appeler le réseau local'); },
    }).window.EM_LOCAL;
    assert.equal(await cloudLocalCtx.isLocalConfigured(), false);
    assert.equal(await cloudLocalCtx.isLocalAsrEnabled(), false);
    await assert.rejects(() => cloudLocalCtx.callLocal({ messages: [] }), /cloud/i);

    const cloudProvCtx = loadScript('js/ai-providers.js', {
      EM_CLOUD: { isEnabled: () => true },
      EM_NVIDIA: { nvidiaApiKey: async () => 'nvapi_cloud' },
      EM_LOCAL: cloudLocalCtx,
      EM_DB: { getSetting: async (k, def) => def },
    }).window.EM_AI;
    assert.equal((await cloudProvCtx.getEnabledProviders()).local, false);
    assert.equal(await cloudProvCtx.AUDIO_ENGINES.nvidia.hasKey(), false);
    assert.equal(await cloudProvCtx.AUDIO_ENGINES.local.hasKey(), false);
    assert.equal(await cloudProvCtx.PROVIDERS.local.hasKey(), false);

    // Vérifie le handler serverless Vercel api/nvidia.js
    const nvHandler = require('../api/nvidia');
    const makeMockRes = () => {
      const r = { statusCode: 200, headers: {}, body: null };
      r.setHeader = (k, v) => { r.headers[k] = v; };
      r.status = (code) => { r.statusCode = code; return r; };
      r.json = (obj) => { r.body = obj; return r; };
      r.send = (txt) => { r.body = txt; return r; };
      return r;
    };
    const r405 = makeMockRes();
    await nvHandler({ method: 'GET', headers: {} }, r405);
    assert.equal(r405.statusCode, 405);

    const origFetch = global.fetch;
    const origEnv = { ...process.env };
    try {
      process.env.EDUC_MATHS_CLOUD_MODE = 'true';
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon_key';
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      delete process.env.ALLOWED_EMAILS;
      const r401 = makeMockRes();
      await nvHandler({ method: 'POST', headers: {}, body: {} }, r401);
      assert.equal(r401.statusCode, 401);

      global.fetch = async (url, init) => {
        if (String(url).includes('/auth/v1/user')) {
          return { ok: true, json: async () => ({ id: 'u1', email: 'user@example.com' }) };
        }
        assert.equal(url, 'https://integrate.api.nvidia.com/v1/chat/completions');
        assert.equal(init.headers.authorization, 'Bearer nvapi_secret');
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () => '{"choices":[{"message":{"content":"ok"}}]}',
        };
      };
      const r400 = makeMockRes();
      await nvHandler({ method: 'POST', headers: { authorization: 'Bearer jwt_ok' }, body: { model: 'm', messages: [] } }, r400);
      assert.equal(r400.statusCode, 400);

      const r200 = makeMockRes();
      await nvHandler({
        method: 'POST',
        headers: { authorization: 'Bearer jwt_ok', 'x-nvidia-api-key': 'nvapi_secret' },
        body: { model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', messages: [{ role: 'user', content: 'Hi' }], max_tokens: 32 },
      }, r200);
      assert.equal(r200.statusCode, 200);
      assert.match(String(r200.body), /"ok"/);
    } finally {
      global.fetch = origFetch;
      process.env = origEnv;
    }
  }


}

if (require.main === module) {
  run().then(() => console.log('ai-providers tests passed'));
}
module.exports = { run };
