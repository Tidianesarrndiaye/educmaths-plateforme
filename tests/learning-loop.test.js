const { fs, assert, loadScript } = require('./helpers');

async function run() {
  // ---- EV-16 : Diagnostic des erreurs de QCM & micro-leçons ----
  const stats = loadScript('js/stats.js').window.EM_STATS;
  const attempts = [
    {
      slug: 'phys',
      courseId: 'c1',
      date: '2026-12-20T10:00:00Z',
      score: 1,
      total: 3,
      answers: [1, 0, 2],
      questions: [
        { question: 'Quelle est la période du quantum ?', options: ['h/e', 'h/2e', '2h/e'], correctIndex: 0, explanation: 'Effet Josephson : h/2e pour paires de Cooper.' },
        { question: 'Longueur cohérente ?', options: ['L_phi', 'l_e'], correctIndex: 0 },
        { question: 'Question sans erreur ?', options: ['A', 'B', 'C'], correctIndex: 2 },
      ],
    },
    {
      slug: 'phys',
      courseId: 'c1',
      date: '2026-12-21T10:00:00Z',
      score: 1,
      total: 3,
      answers: [1, 1, 2],
      questions: [
        { question: 'Quelle est la période du quantum ?', options: ['h/e', 'h/2e', '2h/e'], correctIndex: 0 },
        { question: 'Longueur cohérente ?', options: ['L_phi', 'l_e'], correctIndex: 0 },
        { question: 'Question sans erreur ?', options: ['A', 'B', 'C'], correctIndex: 2 },
      ],
    },
    // Tentative orale : ne doit PAS polluer le diagnostic QCM ni le score QCM
    {
      type: 'oral',
      slug: 'phys',
      courseId: 'c1',
      date: '2026-12-22T10:00:00Z',
      score: 18,
      total: 20,
      question: 'Explique la cohérence de phase.',
      transcript: 'La longueur L_phi mesure la cohérence.',
    },
    // Ancienne tentative sans questions archivées : ignorée sans erreur
    { slug: 'phys', courseId: 'c1', date: '2026-12-19T10:00:00Z', score: 0, total: 3, answers: [0, 0, 0] },
  ];

  const mistakes = stats.collectMistakes(attempts, { slug: 'phys', courseId: 'c1' });
  assert.equal(mistakes.length, 2);
  assert.equal(mistakes[0].count, 2);
  assert.equal(mistakes[0].topWrongOption, 'h/2e');
  assert.equal(mistakes[0].correctOption, 'h/e');
  assert.match(mistakes[0].confusionLabel, /h\/2e vs h\/e/);

  const recurring = stats.findRecurringConfusions(attempts, { minCount: 2 });
  assert.equal(recurring.length, 1);
  assert.equal(recurring[0].count, 2);

  // Micro-leçon parser & prompt
  const diag = loadScript('js/quiz-diagnostic.js', {
    EM_AI: {
      callAI: async () => ({
        provider: 'local',
        model: 'qwen3:8b',
        text: '```json\n{"title":"Quantum de flux","summary":"Distinction h/e vs h/2e.","keyPoints":["Paires de Cooper : h/2e"],"contrast":[{"wrong":"h/2e","right":"h/e","tip":"Charge e vs 2e"}],"cards":[{"front":"Quantum normal ?","back":"$h/e$"}]}\n```',
      }),
    },
    EM_FLASHCARDS: loadScript('js/flashcards.js').window.EM_FLASHCARDS,
  }).window.EM_QUIZ_DIAGNOSTIC;

  const lesson = await diag.generateMicroLesson({
    slug: 'phys',
    courseId: 'c1',
    subjectName: 'Physique',
    courseTitle: 'Transport quantique',
    confusions: recurring,
  });
  assert.equal(lesson.title, 'Quantum de flux');
  assert.equal(lesson.cards.length, 1);
  assert.match(lesson.markdown, /Confusions à lever/);
  assert.match(lesson.markdown, /ne remplace pas le résumé principal/);

  // Vérifie que la sauvegarde micro-leçon ne touche pas au résumé principal ni aux QCM
  const savedCards = [];
  const savedNotes = [];
  const prog = { slug: 'phys', courseId: 'c1', resume: { text: 'Résumé intact' } };
  const diagSave = loadScript('js/quiz-diagnostic.js', {
    EM_FLASHCARDS: loadScript('js/flashcards.js').window.EM_FLASHCARDS,
    EM_DB: {
      saveFlashcard: async (c) => { savedCards.push(c); },
      saveCourseNote: async (slug, courseId, _n, title, text) => { savedNotes.push({ slug, courseId, title, text }); return { name: 'micro.md' }; },
      saveProgress: async () => {},
    },
  }).window.EM_QUIZ_DIAGNOSTIC;
  const saveRes = await diagSave.saveMicroLessonAndCards({ slug: 'phys', courseId: 'c1', lesson, progress: prog });
  assert.equal(prog.resume.text, 'Résumé intact');
  assert.equal(saveRes.savedCards.length, 1);
  assert.equal(saveRes.savedCards[0].source, 'diagnostic');
  assert.equal(savedNotes.length, 1);
  assert.equal(prog.microLessons.length, 1);

  // ---- EV-17 : Tentative orale + Modèles locaux + TTS + S2S ----
  const common = loadScript('js/common.js').window;
  const quiz = loadScript('js/quiz-history.js', { EM_COMMON: common.EM_COMMON }).window.EM_QUIZ;
  const oralAttempt = quiz.createOralAttempt({
    slug: 'edp',
    courseId: 'c1',
    question: 'Énonce Lax-Milgram.',
    transcript: 'Forme bilinéaire continue et coercive sur un Hilbert.',
    feedback: 'Bonne définition, précise la forme linéaire continue.',
    missingPoints: ['Forme linéaire continue L'],
    modelAnswer: 'Existence et unicité pour a(u,v)=L(v).',
    score: 16.5,
    mode: 'qa',
    ttsEngine: 'local',
    asrEngine: 'local',
  });
  assert.equal(oralAttempt.type, 'oral');
  assert.equal(quiz.isOralAttempt(oralAttempt), true);
  assert.equal(quiz.hasReview(oralAttempt), false);
  const oralHtml = quiz.reviewHtml(oralAttempt);
  assert.match(oralHtml, /Lax-Milgram/);
  assert.match(oralHtml, /Forme linéaire continue L/);
  assert.match(oralHtml, /TTS : local/);

  // Client IA local (Ollama / LM Studio) + ASR local
  const localCalls = [];
  const localDb = {
    _settings: { local_ai_url: 'http://127.0.0.1:11434/v1', local_ai_model: 'qwen3:8b', local_ai_enabled: true, local_asr_enabled: true },
    getSetting: async function (k, fb = null) { return k in this._settings ? this._settings[k] : fb; },
    setSetting: async function (k, v) { this._settings[k] = v; },
  };
  const localCtx = loadScript('js/ai-local.js', {
    EM_DB: localDb,
    fetch: async (url, init) => {
      localCalls.push({ url, init });
      if (url.startsWith('/api/local/models')) {
        return { ok: true, json: async () => ({ ok: true, models: [{ id: 'qwen3:8b', label: 'qwen3:8b' }] }) };
      }
      if (url === '/api/asr/local') {
        return { ok: true, json: async () => ({ ok: true, text: 'bonjour local', engine: 'faster-whisper', model: 'base' }) };
      }
      return { ok: true, json: async () => ({ choices: [{ message: { content: '<think>brouillon</think>Réponse locale.' }, finish_reason: 'stop' }] }) };
    },
  }).window.EM_LOCAL;

  const models = await localCtx.listModels();
  assert.equal(models[0].id, 'qwen3:8b');
  const localReply = await localCtx.callLocal({ system: 'Sys', messages: [{ role: 'user', content: 'Test' }] });
  assert.equal(localReply.text, 'Réponse locale.');
  assert.equal(localCalls[1].url, '/api/local/chat');
  const asrLocal = await localCtx.transcribeAudioLocal({ base64: 'UklGRg==', language: 'fr-FR' });
  assert.equal(asrLocal.text, 'bonjour local');

  // Enregistrement du provider local dans ai-providers.js
  const provCtx = loadScript('js/ai-providers.js', {
    EM_DB: {
      _settings: { ai_provider: 'local', local_ai_enabled: true, ai_auto_fallback: false },
      getSetting: async function (k, fb = null) { return k in this._settings ? this._settings[k] : fb; },
      setSetting: async function (k, v) { this._settings[k] = v; },
    },
    EM_LOCAL: localCtx,
  }).window.EM_AI;
  assert.ok(provCtx.PROVIDERS.local);
  assert.ok(provCtx.AUDIO_ENGINES.local);
  assert.equal((await provCtx.callAI({ messages: [{ role: 'user', content: 'Ping' }] })).provider, 'local');

  // Moteurs TTS / S2S (js/voice-engines.js)
  const voiceCtx = loadScript('js/voice-engines.js', {
    EM_DB: {
      _settings: { tts_provider: 'browser' },
      getSetting: async function (k, fb = null) { return k in this._settings ? this._settings[k] : fb; },
    },
    EM_AI: {
      transcribeAudioWithFallback: async () => ({ text: 'Ma question orale' }),
      callAI: async () => ({ text: 'Excellente réponse !', provider: 'local', model: 'qwen3:8b' }),
    },
  }).window.EM_VOICE;

  assert.equal(voiceCtx.stripMarkdownForSpeech('**Théorème** : $\\frac{1}{2} + \\alpha$'), 'Théorème : 1 sur 2 + alpha');
  const wavB64 = voiceCtx.pcm16Base64ToWavBase64(Buffer.alloc(480).toString('base64'), 24000, 1);
  assert.equal(Buffer.from(wavB64, 'base64').slice(0, 4).toString('ascii'), 'RIFF');
  const s2sSetup = voiceCtx.buildGeminiS2SSetupMessage({ model: 'gemini-2.5-flash-native-audio-preview-12-2025', voiceName: 'Aoede' });
  assert.deepEqual(Array.from(s2sSetup.setup.generationConfig.responseModalities), ['AUDIO']);
  assert.equal(s2sSetup.setup.tools, undefined);
  const s2sSetupSearch = voiceCtx.buildGeminiS2SSetupMessage({ model: 'gemini-4-live', voiceName: 'Aoede', enableGoogleSearch: true, language: 'fr-FR' });
  assert.deepEqual(s2sSetupSearch.setup.tools, [{ googleSearch: {} }]);
  assert.deepEqual(s2sSetupSearch.setup.inputAudioTranscription.languageCodes, ['fr-FR']);
  const s2sSetupLegacy = voiceCtx.buildGeminiS2SSetupMessage({ model: 'gemini-2.5-flash-native-audio-preview-12-2025', voiceName: 'Aoede', language: 'fr-FR' });
  assert.equal(s2sSetupLegacy.setup.inputAudioTranscription.languageCodes, undefined);
  const s2sEvents = voiceCtx.extractGeminiS2SEvents({
    serverContent: {
      inputTranscription: { text: 'Bonjour' },
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }] },
      groundingMetadata: {
        webSearchQueries: ['exemple cours'],
        groundingChunks: [{ web: { title: 'Source test', uri: 'https://example.org/cours' } }],
      },
      turnComplete: true,
    },
  });
  assert.equal(s2sEvents.length, 4);
  assert.equal(s2sEvents[1].type, 'groundingSources');
  assert.equal(s2sEvents[1].webSources[0].uri, 'https://example.org/cours');
  assert.equal(s2sEvents[2].type, 'assistantAudio');
  // Repli sans speechSynthesis
  const noTts = await voiceCtx.speak({ text: 'Test', provider: 'browser' });
  assert.equal(noTts.ok, false);
  const skipped = await voiceCtx.speak({ text: 'Test', provider: 'none' });
  assert.equal(skipped.skipped, true);
  assert.ok(voiceCtx.TTS_PROVIDERS.some((p) => p.id === 'local-openai'));
  assert.equal(voiceCtx.DEFAULT_LOCAL_TTS_HTTP_URL, 'http://127.0.0.1:8765/v1');
  assert.equal(voiceCtx.DEFAULT_LOCAL_TTS_HTTP_MODEL, 'mimvox');

  // Parseurs interrogation orale (js/cours-oral.js)
  const oral = loadScript('js/cours-oral.js').window.EM_COURS_ORAL;
  const qParsed = oral.parseOralQuestion('```json\n{"question":"Définis coercivité.","referenceAnswer":"a(u,u)>=alpha||u||^2","hints":["Positivité"]}\n```');
  assert.equal(qParsed.question, 'Définis coercivité.');
  assert.equal(qParsed.hints.length, 1);
  const multiParsed = oral.parseOralQuestions('```json\n{"questions":[{"question":"Q1 ?","referenceAnswer":"R1","hints":["H1"]},{"question":"Q2 ?","referenceAnswer":"R2","hints":[]},{"question":"q1 ?","referenceAnswer":"dup"}]}\n```');
  assert.equal(multiParsed.length, 2);
  assert.equal(multiParsed[0].question, 'Q1 ?');
  assert.equal(multiParsed[1].question, 'Q2 ?');
  // LaTeX non échappé dans le JSON (\Omega, \frac, \nabla) ne doit plus casser le parseur
  const latexParsed = oral.parseOralQuestions('```json\n{"questions":[{"question":"Énonce Poincaré sur $H^1_0(\\Omega)$ avec \\frac{1}{2} et \\nabla u ?","referenceAnswer":"\\|u\\| \\le C \\|\\nabla u\\|","hints":["Borné"]}]}\n```');
  assert.equal(latexParsed.length, 1);
  assert.ok(latexParsed[0].question.includes('\\Omega'));
  assert.ok(latexParsed[0].question.includes('\\frac{1}{2}'));
  assert.ok(latexParsed[0].question.includes('\\nabla'));
  const qPrompt = oral.buildOralQuestionPrompt({ subjectName: 'Maths', courseTitle: 'EDP', count: 3, existingQuestions: ['Ancienne Q ?'] });
  assert.match(qPrompt.system, /exactement 3 questions/);
  assert.match(qPrompt.user, /Ancienne Q \?/);
  const normalizedQueue = oral.normalizeOralQueue(Array.from({ length: 35 }, (_, i) => ({
    question: `Question ${i + 1} ?`,
    lastScore: i === 0 ? 25 : 14.5,
  })));
  assert.equal(normalizedQueue.length, oral.MAX_ORAL_QUEUE);
  assert.equal(normalizedQueue[0].lastScore, 14.5);

  const evParsed = oral.parseOralEvaluation('{"score":25,"feedback":"Très bien","missingPoints":["Hypothèse"],"modelAnswer":"Formule complète"}');
  assert.equal(evParsed.score, 20); // borné à 20
  assert.equal(evParsed.missingPoints[0], 'Hypothèse');

  // Classement des voix navigateur, découpage en phrases, filtrage d'annulation & ordre callback S2S
  const longSpeech = 'Première phrase assez longue sur les espaces de Hilbert. '.repeat(6);
  const speechChunks = voiceCtx.splitSpeechChunks(longSpeech, 220);
  assert.ok(speechChunks.length >= 2);
  assert.ok(speechChunks.every((c) => c.length <= 220));
  assert.equal(voiceCtx.isCancelledSpeechError({ error: 'canceled' }), true);
  assert.equal(voiceCtx.isCancelledSpeechError({ error: 'interrupted' }), true);
  assert.equal(voiceCtx.isCancelledSpeechError({ error: 'audio-hardware' }), false);

  const voiceOrder = [];
  const rankedVoiceCtx = loadScript('js/voice-engines.js', {
    EM_DB: {
      _settings: { tts_provider: 'browser' },
      getSetting: async function (k, fb = null) { return k in this._settings ? this._settings[k] : fb; },
    },
    EM_AI: {
      callAI: async () => ({ text: 'Réponse immédiate', provider: 'local', model: 'qwen3:8b' }),
    },
    speechSynthesis: {
      getVoices: () => [
        { name: 'Microsoft Hortense Desktop - French', lang: 'fr-FR', localService: true },
        { name: 'Microsoft Denise Online (Natural) - French (France)', lang: 'fr-FR', localService: false },
        { name: 'Google français', lang: 'fr-FR', localService: false },
      ],
      cancel: () => {},
      speak: (u) => {
        voiceOrder.push('speak');
        if (u.onerror) u.onerror({ error: 'canceled' });
      },
    },
    SpeechSynthesisUtterance: function (t) { this.text = t; },
  }).window.EM_VOICE;
  const frVoices = rankedVoiceCtx.listBrowserVoices('fr-FR');
  assert.match(frVoices[0].name, /Natural/);
  assert.match(frVoices[frVoices.length - 1].name, /Desktop/);
  let errorFiredOnCancel = false;
  const cancelledRes = await rankedVoiceCtx.speak({
    text: 'Test arrêt volontaire',
    provider: 'browser',
    onError: () => { errorFiredOnCancel = true; },
  });
  assert.equal(cancelledRes.canceled, true);
  assert.equal(errorFiredOnCancel, false);

  const s2sTurnEvents = [];
  await rankedVoiceCtx.runPipelineS2STurn({
    transcript: 'Bonjour',
    ttsProvider: 'browser',
    onReplyText: (txt) => { s2sTurnEvents.push(`text:${txt}`); },
    onStage: (st) => { s2sTurnEvents.push(`stage:${st}`); },
  });
  assert.ok(s2sTurnEvents.indexOf('text:Réponse immédiate') < s2sTurnEvents.indexOf('stage:tts'));

  // ---- EV-18 : Graphe de connaissances & chemin topologique ----
  const graphLib = loadScript('js/knowledge-graph.js', { EM_STATS: stats }).window.EM_GRAPH;
  const sampleGraph = {
    nodes: [
      { id: 'n1', label: 'Espace de Hilbert', subjectSlug: 'edp', subjectName: 'EDP', docKind: 'cours', orderIndex: 1, sourceLabel: 'EDP — Ch1' },
      { id: 'n2', label: 'Lax-Milgram', subjectSlug: 'edp', subjectName: 'EDP', docKind: 'cours', orderIndex: 2, sourceLabel: 'EDP — Ch2' },
      { id: 'n3', label: 'TD1 Éléments finis', subjectSlug: 'edp', subjectName: 'EDP', docKind: 'td', orderIndex: 3, sourceLabel: 'EDP — TD1' },
    ],
    edges: [
      { source: 'n1', target: 'n2', kind: 'prerequisite', weight: 0.8 },
      { source: 'n2', target: 'n3', kind: 'prerequisite', weight: 0.75 },
    ],
  };
  const enriched = graphLib.enrichGraphWithMastery(sampleGraph, [{ slug: 'edp', avgTestScore: 40 }], []);
  assert.equal(enriched.nodes[0].masteryLevel, 'weak');
  const path = graphLib.computeStudyPath(enriched);
  assert.deepEqual(Array.from(path.map((n) => n.id)), ['n1', 'n2', 'n3']);
  const layout = graphLib.layoutGraph(enriched, { width: 800, height: 300 });
  assert.equal(layout.nodes.length, 3);
  assert.equal(layout.edges.length, 2);

  // Vérifications d'intégration HTML
  const coursHtml = fs.readFileSync('cours.html', 'utf8');
  assert.match(coursHtml, /data-tab="oral"/);
  assert.match(coursHtml, /id="panel-oral"/);
  assert.match(coursHtml, /id="oral-speak-toggle-btn"/);
  assert.doesNotMatch(coursHtml, /id="oral-stop-speak-btn"/);
  assert.match(coursHtml, /id="oral-browser-voice-select"/);
  assert.match(coursHtml, /option value="local-openai"/);
  assert.match(coursHtml, /id="oral-queue-bar"/);
  assert.match(coursHtml, /id="oral-count-select"/);
  assert.match(coursHtml, /id="oral-s2s-mic-btn"/);
  assert.match(coursHtml, /id="oral-s2s-live-state"/);
  assert.match(coursHtml, /id="quiz-diagnostic-box"/);
  assert.match(coursHtml, /js\/voice-engines\.js/);
  assert.match(coursHtml, /js\/ai-local\.js/);

  const reglagesHtml = fs.readFileSync('reglages.html', 'utf8');
  assert.match(reglagesHtml, /value="local"/);
  assert.match(reglagesHtml, /id="s-tts-provider"/);
  assert.match(reglagesHtml, /id="s-s2s-provider"/);
  assert.match(reglagesHtml, /id="s-local-asr-model"/);

  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.match(indexHtml, /id="knowledge-graph-card"/);
  assert.match(indexHtml, /id="dashboard-diagnostic-card"/);
  assert.match(indexHtml, /js\/knowledge-graph\.js/);
}

if (require.main === module) {
  run().then(() => console.log('learning-loop tests passed'));
}
module.exports = { run };
