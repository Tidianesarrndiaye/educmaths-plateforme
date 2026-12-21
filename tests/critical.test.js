const fs = require('fs');
const assert = require('assert');
const vm = require('vm');

function loadScript(filePath, sandboxOverrides = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const sandbox = {
    console,
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {},
    },
    indexedDB: {
      open() {
        return {
          result: {
            objectStoreNames: { contains() { return false; } },
            createObjectStore() {},
            transaction() {
              return {
                objectStore() {
                  return {
                    get() { return { onsuccess: null, onerror: null, result: null }; },
                    getAll() { return { onsuccess: null, onerror: null, result: [] }; },
                    put() { return { onsuccess: null, onerror: null, result: null }; },
                    add() { return { onsuccess: null, onerror: null, result: null }; },
                    delete() { return { onsuccess: null, onerror: null, result: null }; },
                    clear() { return { onsuccess: null, onerror: null, result: null }; },
                  };
                },
              };
            },
          },
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
        };
      },
    },
    URLSearchParams,
    Blob,
    FileReader: function FileReader() {
      this.readAsText = () => {};
      this.readAsDataURL = () => {};
    },
    atob: (value) => Buffer.from(value, 'base64').toString('binary'),
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    setTimeout,
    clearTimeout,
    document: {
      getElementById() { return null; },
      createElement() { return { style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {}, focus() {} }; },
      querySelectorAll() { return []; },
      body: { appendChild() {} },
    },
    window: null,
    SUBJECTS_SEED: { subjects: [] },
    EDT_WEEKS: [],
    EM_DB: {},
    EM_COMMON: {},
    EM_DATE: {},
    EM_STATS: {},
    EM_CLAUDE: {},
    ...sandboxOverrides,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox, { filename: filePath });
  return sandbox;
}

// EV-03) Plan de révision ciblé
{
  const st = loadScript('js/stats.js').window.EM_STATS;
  assert.equal(st.revisionPriority({ completed: false, lastScore: null, daysToExam: -1 }), 0);
  assert.equal(st.revisionPriority({ completed: false, lastScore: null, daysToExam: null }), 0);
  assert.equal(st.revisionPriority({ completed: true, lastScore: 95, daysToExam: 1 }), 0);
  assert.ok(st.revisionPriority({ completed: false, lastScore: 20, daysToExam: 3 }) > st.revisionPriority({ completed: false, lastScore: 20, daysToExam: 50 }));
  assert.ok(st.revisionPriority({ completed: false, lastScore: 20, daysToExam: 10 }) > st.revisionPriority({ completed: false, lastScore: 80, daysToExam: 10 }));
  const subjects = [
    { slug: 'a', name: 'A', color: '#000', courses: [{ id: 1, title: 'Ch1' }, { id: 2, title: 'Ch2' }], progress: { 2: { completed: true } }, lastScores: { 2: 90 }, daysToExam: 5 },
    { slug: 'b', name: 'B', color: '#111', courses: [{ id: 3, title: 'Ch3' }], progress: {}, lastScores: {}, daysToExam: 40 },
  ];
  const plan = st.buildRevisionPlan(subjects, { limit: 5 });
  assert.deepEqual(plan.map((p) => p.courseId), [1, 3]);
  assert.equal(plan[0].reminder, true);
  assert.equal(plan[1].reminder, false);
  assert.equal(st.buildRevisionPlan(subjects, { limit: 1 }).length, 1);
  assert.deepEqual(st.buildRevisionPlan([], {}), []);
  const withCards = st.buildRevisionPlan([{ slug: 'a', name: 'A', color: '#000', courses: [{ id: 1, title: 'Ch1', dueCards: 4 }], progress: {}, lastScores: { 1: 95 }, daysToExam: 10 }], { limit: 5 });
  assert.equal(withCards.length, 1);
  assert.match(withCards[0].reason, /4 carte\(s\) à réviser/);
}

// 1) Slugification and HTML escaping must stay safe
const common = loadScript('js/common.js').window;
assert.equal(common.EM_COMMON.slugify('École Centrale'), 'ecole-centrale');
assert.equal(common.EM_COMMON.escapeHtml('<script>hi</script> & "quotes"'), '&lt;script&gt;hi&lt;/script&gt; &amp; &quot;quotes&quot;');
assert.equal(common.EM_COMMON.firstUnusedColor(['#4f6df5', '#0ea5a3'], ['#4F6DF5']), '#0ea5a3');
assert.equal(common.EM_COMMON.firstUnusedColor(['#4f6df5', '#0ea5a3'], ['#4F6DF5', '#0EA5A3']), '#4f6df5');
assert.equal(common.EM_COMMON.firstUnusedColor(['#4f6df5', '#0ea5a3'], ['#4F6DF5', '#4F6DF5', '#0EA5A3']), '#0ea5a3');

// 1b) Aperçu des notes : l'italique *...* ne doit jamais être confondu avec le produit "*",
// les macros LaTeX que l'éditeur insère hors $...$ (->) doivent être rendues, et le bloc $$ multi-lignes aussi
const md = common.EM_COMMON.renderMarkdown;
assert.strictEqual(md('Un *mot important* ici, **gras** et ***les deux***'), '<p>Un <em>mot important</em> ici, <strong>gras</strong> et <strong><em>les deux</em></strong></p>');
assert.strictEqual(md('2 * 3 * 4, a*b*c et 3*x + 2*y'), '<p>2 * 3 * 4, a*b*c et 3*x + 2*y</p>');
assert.strictEqual(md('*Rappel* : $f*g$ et \\(a*b*c\\)'), '<p><em>Rappel</em> : $f*g$ et \\(a*b*c\\)</p>');
assert.strictEqual(md('* item avec *italique*'), '<ul><li>item avec <em>italique</em></li></ul>');
assert.strictEqual(
  md('1. Premier\n   - sous-point\n\n2. Deuxième\n   - autre\n\n4. Quatrième'),
  '<ol><li>Premier<ul><li>sous-point</li></ul></li></ol><ol start="2"><li>Deuxième<ul><li>autre</li></ul></li></ol><ol start="4"><li>Quatrième</li></ol>'
);
assert.strictEqual(md('Si x \\rightarrow 0 puis \\alpha_1 \\leq \\infty^{2}, \\mathbb{R}'), '<p>Si x $\\rightarrow$ 0 puis $\\alpha_1$ $\\leq$ $\\infty^{2}$, $\\mathbb{R}$</p>');
assert.strictEqual(md('$x \\rightarrow 0$ et `\\rightarrow` et \\int f, x \\in A'), '<p>$x \\rightarrow 0$ et <code>\\rightarrow</code> et $\\int$ f, x $\\in$ A</p>');
assert.strictEqual(md('C:\\Users\\moi et \\newline'), '<p>C:\\Users\\moi et \\newline</p>'); // macros inconnues : laissées telles quelles
assert.strictEqual(md('avant\n$$\nf * g = \\int f*g *x*\n$$\naprès *ok*'), '<p>avant</p><div class="math-block">$$\nf * g = \\int f*g *x*\n$$</div><p>après <em>ok</em></p>');
assert.strictEqual(md('$$ orphelin'), '<p>$$ orphelin</p>');
assert.match(common.EM_COMMON.renderMarkdown('> Une séance réussie est une question mieux outillée.'), /<blockquote>[\s\S]*Une séance réussie[\s\S]*<\/blockquote>/);
assert.match(common.EM_COMMON.renderMarkdown('[Documentation](https://example.com)'), /<a href="https:\/\/example\.com"[^>]*>Documentation<\/a>/);
assert.doesNotMatch(common.EM_COMMON.renderMarkdown('[Lien dangereux](javascript:alert(1))'), /href=/i);

// Les corrigés restent liés à la tentative, même si le questionnaire est remplacé.
const quizHistory = loadScript('js/quiz-history.js', { EM_COMMON: common.EM_COMMON }).window.EM_QUIZ;
const originalQuiz = { questions: [
  { question: 'Combien vaut $2 + 2$ ?', options: ['$4$', '$5$'], correctIndex: 0, explanation: '$2 + 2 = 4$.' },
  { question: 'Quelle est la dérivée de $x^2$ ?', options: ['$x$', '$2x$'], correctIndex: 1, explanation: 'Appliquer la règle des puissances.' },
  { question: '<img src=x onerror=alert(1)>', options: ['<script>alert(1)</script>', 'Autre'], correctIndex: 0, explanation: '<b>Texte brut</b>' },
] };
const originalAnswers = [0, 0, null];
const archivedAttempt = quizHistory.createAttempt('analyse', 'derivees', originalQuiz, originalAnswers);
assert.equal(archivedAttempt.slug, 'analyse');
assert.equal(archivedAttempt.courseId, 'derivees');
assert.equal(archivedAttempt.score, 1);
assert.equal(archivedAttempt.total, 3);
assert.ok(Number.isFinite(Date.parse(archivedAttempt.date)));
assert.deepStrictEqual(Array.from(archivedAttempt.answers), [0, 0, null]);
originalQuiz.questions[0].question = 'Question remplacée';
originalQuiz.questions[0].options[0] = 'Nouvelle option';
originalQuiz.questions[0].correctIndex = 1;
originalQuiz.questions[0].explanation = 'Autre explication';
originalAnswers[0] = 1;
// Même format JSON que la sauvegarde serveur et l'export/import des données.
const restoredAttempt = JSON.parse(JSON.stringify(archivedAttempt));
assert.equal(restoredAttempt.questions[0].question, 'Combien vaut $2 + 2$ ?');
assert.equal(restoredAttempt.questions[0].options[0], '$4$');
assert.equal(restoredAttempt.questions[0].correctIndex, 0);
assert.equal(restoredAttempt.questions[0].explanation, '$2 + 2 = 4$.');
assert.equal(restoredAttempt.answers[0], 0);
assert.ok(quizHistory.hasReview(restoredAttempt));
const review = quizHistory.reviewHtml(restoredAttempt);
assert.match(review, /Réponse correcte/);
assert.match(review, /Réponse incorrecte/);
assert.match(review, /Sans réponse/);
assert.match(review, /Ta réponse · Bonne réponse/);
assert.match(review, /Ta réponse · Incorrecte/);
assert.match(review, /Appliquer la règle des puissances/);
assert.match(review, /\$2 \+ 2 = 4\$/);
assert.match(review, /&lt;img/);
assert.match(review, /&lt;script&gt;/);
assert.match(review, /&lt;b&gt;Texte brut/);
assert.doesNotMatch(review, /<input|<script|<img|Question remplacée|Nouvelle option/);
const legacyAttempt = { score: 1, total: 3, answers: [0, 0, null] };
assert.equal(quizHistory.hasReview(legacyAttempt), false);
assert.match(quizHistory.reviewHtml(legacyAttempt), /corrigé ne peut pas être reconstitué avec certitude/);
assert.equal(quizHistory.hasReview({ ...restoredAttempt, questions: [] }), false);
assert.equal(quizHistory.hasReview({ ...restoredAttempt, answers: [] }), false);
const unansweredAttempt = quizHistory.createAttempt('analyse', 'derivees', originalQuiz, [undefined, -1, 99]);
assert.deepStrictEqual(Array.from(unansweredAttempt.answers), [null, null, null]);
assert.equal(unansweredAttempt.score, 0);

// Le JSON des QCM peut contenir du LaTeX mal échappé, des clôtures Markdown
// ou des virgules finales. On répare la syntaxe sans perdre les mathématiques.
const quizGenerator = loadScript('js/quiz-generator.js').window.EM_QUIZ_GENERATOR;
const validGeneratedQuiz = { questions: [{
  question: 'Calculer $\\frac{1}{2} + \\alpha$ et $\\theta$.',
  options: ['$\\frac{1}{2}$', '$\\alpha$', '$\\theta$', '$\\nabla f$'],
  correctIndex: 0, explanation: 'Une ligne\nPuis "une citation", une virgule, } et un antislash \\.',
}] };
const validGeneratedJson = JSON.stringify(validGeneratedQuiz);
const plain = (value) => JSON.parse(JSON.stringify(value));
assert.deepStrictEqual(plain(quizGenerator.parse(validGeneratedJson)), validGeneratedQuiz);
assert.deepStrictEqual(plain(quizGenerator.parse('Voici le test :\n```json\n' + validGeneratedJson + '\n```\nBon travail !')), validGeneratedQuiz);
assert.deepStrictEqual(plain(quizGenerator.parse('<think>Un brouillon {invalide}.</think>\n' + validGeneratedJson)), validGeneratedQuiz);
assert.deepStrictEqual(plain(quizGenerator.parse('Préambule {invalide}\n' + validGeneratedJson + '\nFin {commentaire}')), validGeneratedQuiz);
assert.deepStrictEqual(plain(quizGenerator.parse(JSON.stringify(validGeneratedQuiz.questions))), validGeneratedQuiz);
const rawLatexJson = String.raw`{"questions":[{"question":"Calculer $\frac{1}{2} + \alpha$ et $\theta$.","options":["$\frac{1}{2}$","$\alpha$","$\theta$","$\nabla f$",],"correctIndex":"0","explanation":"Une formule : $\begin{pmatrix}1\end{pmatrix}$.",},]}`;
const repairedLatex = quizGenerator.parse(rawLatexJson);
assert.equal(repairedLatex.questions[0].question, validGeneratedQuiz.questions[0].question);
assert.deepStrictEqual(Array.from(repairedLatex.questions[0].options), validGeneratedQuiz.questions[0].options);
assert.equal(repairedLatex.questions[0].correctIndex, 0);
assert.equal(repairedLatex.questions[0].explanation, 'Une formule : $\\begin{pmatrix}1\\end{pmatrix}$.');
// Un JSON syntaxiquement valide peut déjà abîmer \frac (\f), \theta (\t), etc.
const silentlyBroken = String.raw`{"questions":[{"question":"$\frac{1}{2} + \theta + \nabla f + \rho$","options":["A","B"],"correctIndex":0}]}`;
assert.doesNotThrow(() => JSON.parse(silentlyBroken));
assert.equal(quizGenerator.parse(silentlyBroken).questions[0].question, '$\\frac{1}{2} + \\theta + \\nabla f + \\rho$');
assert.equal(quizGenerator.parse(silentlyBroken.replace('\\frac', '\\tfrac')).questions[0].question, '$\\tfrac{1}{2} + \\theta + \\nabla f + \\rho$');
const literalNewline = validGeneratedJson.replace('Une ligne\\nPuis', 'Une ligne\nPuis');
assert.deepStrictEqual(plain(quizGenerator.parse(literalNewline)), validGeneratedQuiz);
assert.throws(() => quizGenerator.parse(validGeneratedJson.slice(0, -2)), /format/);
assert.throws(() => quizGenerator.parse('Ce texte ne contient pas de test.'), /format/);
assert.throws(() => quizGenerator.parse(''), /aucun test/);
assert.throws(() => quizGenerator.parse('{"questions":[]}'), /aucune question/);
for (const invalidQuestion of [
  { ...validGeneratedQuiz.questions[0], question: ' ' },
  { ...validGeneratedQuiz.questions[0], options: ['A', ''] },
  { ...validGeneratedQuiz.questions[0], correctIndex: null },
  { ...validGeneratedQuiz.questions[0], correctIndex: 4 },
  { ...validGeneratedQuiz.questions[0], correctIndex: 0.5 },
  { ...validGeneratedQuiz.questions[0], explanation: {} },
]) {
  assert.throws(() => quizGenerator.parse(JSON.stringify({ questions: [invalidQuestion] })), /question 1/);
}

// 2) Critical date logic must be computed consistently
const dateCtx = loadScript('js/date-utils.js').window;
assert.equal(dateCtx.EM_DATE.addDays('2026-09-02', 3), '2026-09-05');
const nowLocal = new Date();
const expectedLocalToday = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
assert.equal(dateCtx.EM_DATE.todayLocalIso(), expectedLocalToday);
const target = new Date('2026-09-02T12:00:00Z');
const today = new Date();
const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
const targetUtc = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
const expected = Math.round((targetUtc - todayUtc) / 86400000);
assert.equal(dateCtx.EM_DATE.daysUntil('2026-09-02'), expected);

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
// EV-15) Cartes mémoire / répétition espacée SM-2
{
  const fc = loadScript('js/flashcards.js').window.EM_FLASHCARDS;
  const now = new Date('2026-12-19T12:00:00.000Z');
  let card = fc.normalizeCard({
    front: 'Question', back: 'Réponse', dueAt: '2020-01-01T00:00:00.000Z',
  }, { slug: 'edp', courseId: 'c1' });
  assert.equal(card.interval, 0);
  assert.equal(fc.isDue(card, now), true);
  card = fc.scheduleCard(card, 4, now);
  assert.equal(card.interval, 1);
  assert.equal(fc.isDue(card, now), false);
  card = fc.scheduleCard(card, 5, new Date(now.getTime() + 86400000));
  assert.equal(card.interval, 6);
  card = fc.scheduleCard(card, 1, new Date(now.getTime() + 7 * 86400000));
  assert.equal(card.interval, 1);
  assert.equal(card.repetitions, 0);
  const parsed = fc.parse('```json\n{"cards":[{"front":"Q?","back":"R"}]}\n```');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].front, 'Q?');
  (async () => {
    const genCtx = loadScript('js/flashcards.js', {
      EM_AI: { callAI: async () => ({ text: '{"cards":[{"question":"Q generating","answer":"R generating"}]}' }) },
    }).window.EM_FLASHCARDS;
    const generated = await genCtx.generateFromContext({
      slug: 'edp', courseId: 'c2', contextText: 'Contenu de test', count: 3,
    });
    assert.equal(generated.length, 1);
    assert.equal(generated[0].front, 'Q generating');
    assert.equal(generated[0].source, 'ai');
    assert.equal(generated[0].slug, 'edp');
  })().catch((err) => { console.error(err); process.exitCode = 1; });
  const dbSrc = fs.readFileSync('js/db.js', 'utf8');
  assert.match(dbSrc, /flashcards: "id"/);
  assert.match(fs.readFileSync('outils/state_store.py', 'utf8'), /"flashcards": "id"/);
  const coursSrc = fs.readFileSync('cours.html', 'utf8');
  assert.match(coursSrc, /data-tab="cartes"/);
  assert.match(coursSrc, /id="panel-cartes"/);
  assert.match(coursSrc, /id="flashcards-deck"/);
  assert.match(coursSrc, /gen-flashcards-btn/);
  assert.ok(coursSrc.indexOf('id="panel-cartes"') > coursSrc.indexOf('id="panel-resume"'), 'flashcards should be in its own panel outside resume');
  const indexSrc = fs.readFileSync('index.html', 'utf8');
  assert.match(indexSrc, /flashcards-review-btn/);
  assert.ok(
    indexSrc.indexOf('id="deadlines-box"') < indexSrc.indexOf('id="subjects-grid"'),
    'overview block should appear above Mes matières'
  );
  const dashSrc = fs.readFileSync('js/app-dashboard.js', 'utf8');
  assert.match(dashSrc, /const VISIBLE = 3;/);
  assert.match(dashSrc, /computeRevisionPlan\(\{ limit: 3 \}\)/);
  assert.match(dashSrc, /deadlines-modal/);
  assert.match(dashSrc, /deadlines-all-btn/);
  assert.match(dashSrc, /flashcards-picker-modal/);
  assert.match(dashSrc, /EM_DB\.getAllSubjects/);
  assert.doesNotMatch(dashSrc, /EM_DB\.getSubjects\(/);
  assert.match(dashSrc, /tab=cartes/);
  const appCoursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
  assert.match(appCoursSrc, /renderFlashcardText/);
  assert.match(appCoursSrc, /EM_COMMON\.renderMath/);
  assert.match(appCoursSrc, /fc-card/);
}

(async () => {
  // Une seule correction IA si nécessaire ; pas de relance sur erreur réseau,
  // réponse vide ou tronquée, et pas de renvoi du PDF dans la correction.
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
  await providerCtx.EM_AI.setAIProvider('gemini');
  assert.strictEqual((await providerCtx.EM_AI.callAI({ messages: [] })).text, 'gemini');
  await providerCtx.EM_AI.setAIProvider('mistral');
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

  // Document PDF : Gemini (429) → Mistral (prioritaire car supporte les PDF)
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

  // Import EDT : les séances CM déjà datées sont recalées sur le nouvel EDT, sans rien créer ni supprimer,
  // et le cours optionnel "CR1-Applications de la physique statique aux SHS" n'est pas pris pour la matière.
  const stored = {
    slug: 'physique-statistique', prof: 'P. Dufourcq',
    courses: [
      { id: 'cm1', title: 'Cours 1', week_index: 8, day_offset: 3, time: '8h30-10h15', room: 'B1' },
      { id: 'doc-poly', title: 'Poly', libraryFile: 'S7/poly.pdf' },
    ],
  };
  const saved = [];
  const edtCtx = loadScript('js/edt-import.js', {
    EM_DB: { getSubject: async (slug) => (slug === 'physique-statistique' ? stored : null), saveSubject: async (s) => saved.push(s) },
  }).window;
  const extractedWeeks = edtCtx.EM_EDT_IMPORT.buildWeeksFromSheets([{
    name: 'Semaine 1',
    grid: {
      1: [null, null, 'Lun', 'Mar', 'Mer'],
      2: [null, null, '01/09', '02/09', '03/09'],
      3: [null, '8h00 à 9h45',
        'DI-3-Nouvelles technologies pour la mobilité terrestre - Salle G117',
        'DI-3-Ville et Village de demain - J. Surcin',
        'CR1-Applications de la physique statique aux SHS'],
      4: [null, '10h00 à 11h45', 'Cours de mathématiques', 'DR2-Cours optionnel', 'DI-2-Réseaux télécoms'],
    },
  }]);
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(extractedWeeks[0].slots.map((item) => item.entries))),
    [
      { Lun: ['DI-3-Nouvelles technologies pour la mobilité terrestre - Salle G117'] },
      { Lun: ['Cours de mathématiques'] },
    ],
  );
  const slot = (time, entries) => ({ time, entries });
  const updated = await edtCtx.EM_EDT_IMPORT.syncDetectedSubjects([{
    week_index: 3,
    slots: [
      slot('14h00 à 15h45', { Lun: ['Physique statique -CM1 P. Dufourcq Amphi1'] }),
      slot('16h00 à 17h45', { Lun: ['CR1-Applications de la physique statique aux SHS- examen (1h45) - Amphi2'], Mar: ['Physique statique -CM2 P. Dufourcq Amphi1'] }),
    ],
  }]);
  assert.deepStrictEqual(Array.from(updated), ['physique-statistique']);
  assert.deepStrictEqual(
    { w: stored.courses[0].week_index, d: stored.courses[0].day_offset, t: stored.courses[0].time, r: stored.courses[0].room },
    { w: 3, d: 0, t: '14h00-15h45', r: 'Amphi1' },
  );
  assert.strictEqual(stored.courses.length, 2); // pas de "cm2" créé, "doc-poly" intact
  assert.strictEqual(stored.courses[1].week_index, undefined);
  assert.strictEqual(stored.exam || null, null); // l'examen de CR1 n'est pas celui de la matière

  // Matières créées par l'utilisateur (ACSP...) : examens/rattrapages reconnus via le nom long.
  {
    const subs = {
      'acsp-x': { slug: 'acsp-x', name: 'Analyse et conception des systèmes de production', shortName: 'ACSP', courses: [] },
      'penser-x': { slug: 'penser-x', name: "Penser la complexité à travers l'histoire", shortName: 'penser la complexité', courses: [] },
      'smart-x': { slug: 'smart-x', name: 'Smart Materials & Devices', shortName: 'Smart Materials & Devices', courses: [] },
      'anglais-x': { slug: 'anglais-x', name: 'Anglais', shortName: 'Anglais', courses: [] },
    };
    const savedSubs = [];
    const ctx = loadScript('js/edt-import.js', {
      EM_DB: {
        getAllSubjects: async () => Object.values(subs),
        getSubject: async (slug) => subs[slug] || null,
        saveSubject: async (s) => savedSubs.push(s.slug),
      },
    }).window;
    const upd = await ctx.EM_EDT_IMPORT.syncDetectedSubjects([
      { week_index: 16, slots: [
        slot('10h30 à 12h15', { Jeu: ['Examen Analyse et conception'] }),
        slot('14h00 à 15h45', { Lun: ['GRTD1-Analyse et conception des systèmes de production TD1 - A. Touil - F103'] }),
      ] },
      { week_index: 19, slots: [
        slot('14h00 à 15h45', { Mer: ['Rattrapage Smart Devices'] }),
        slot('16h00 à 17h45', { Mar: ['Examen Penser la complexité à travers l\'histoire  30 min F101'] }),
      ] },
      { week_index: 20, slots: [slot('14h00 à 15h45', { Mar: ['Rattrapage Analyse et conception'] })] },
    ]);
    assert.deepStrictEqual(Array.from(upd).sort(), ['acsp-x', 'penser-x', 'smart-x']);
    assert.deepStrictEqual({ w: subs['acsp-x'].exam.week_index, d: subs['acsp-x'].exam.day_offset }, { w: 16, d: 3 });
    assert.strictEqual(subs['acsp-x'].rattrapage.week_index, 20);
    assert.strictEqual(subs['smart-x'].rattrapage.week_index, 19);
    assert.strictEqual(subs['penser-x'].exam.week_index, 19);
    assert.strictEqual(subs['anglais-x'].exam || null, null);
  }

  // Import réel de bibliothèque avec stockage en mémoire : aucune donnée personnelle.
  const clone = (value) => value == null ? null : JSON.parse(JSON.stringify(value));
  const keys = { subjects: 'slug', progress: 'key', settings: 'key', tds: 'id', tests: 'id', attempts: 'id', chat: 'id', viewer_transfer: 'id' };
  const memory = Object.fromEntries(Object.keys(keys).map((store) => [store, new Map()]));
  const syncCtx = loadScript('js/db.js', {
    fetch: async () => ({ ok: false }),
    SUBJECTS_SEED: { subjects: [{ slug: 'optim', name: 'Optimisation', courses: [] }] },
  }).window;
  const storage = syncCtx.EM_DB.DB;
  storage.get = async (store, key) => clone(memory[store]?.get(key));
  storage.getAll = async (store) => [...(memory[store]?.values() || [])].map(clone);
  storage.put = async (store, value) => memory[store].set(value[keys[store]], clone(value));
  storage.delete = async (store, key) => memory[store].delete(key);
  storage.batch = async (changes) => {
    for (const change of changes) {
      if (change.delete) await storage.delete(change.store, change.key);
      else await storage.put(change.store, change.value);
    }
  };
  await storage.put('subjects', { slug: 'optim', name: 'Optimisation', sourceFolder: 'ancien',
    courses: [{ id: 'cm1', title: 'Chapitre 1' }, { id: 'cm2', title: 'Notes seules' }] });
  await storage.put('subjects', { slug: 'optim-abcd', name: 'Optimisation', sourceFolder: 'nouveau',
    prof: 'Professeur', excludedTdFiles: ['exclu.pdf'],
    courses: [{ id: 'cm1', title: 'Chapitre 1' }, { id: 'cm2', title: 'Notes seules' }] });
  await storage.put('progress', { key: 'optim::cm1', slug: 'optim', courseId: 'cm1',
    content: { text: 'Notes originales' }, tds: [{ statement: 'dépôt personnel' }] });
  await storage.put('progress', { key: 'optim-abcd::cm1', slug: 'optim-abcd', courseId: 'cm1',
    content: { text: 'Autres notes' }, completed: true });
  for (const store of ['tds', 'tests', 'attempts', 'chat', 'viewer_transfer']) {
    await storage.put(store, { id: 1, slug: 'optim-abcd', courseId: 'cm1', text: 'À conserver' });
  }
  const library = {
    'optim-dossier': { subjectMeta: { name: 'Optimisation', sourceFolder: 'ancien' }, sourceFolders: ['ancien', 'nouveau'],
      tdStatements: [{ label: 'TD', number: 1, file: 'td1.pdf', kind: 'pdf' },
        { label: 'TP', number: 1, file: 'tp1.pdf', kind: 'pdf' },
        { label: 'TP', number: null, file: 'atelier.pdf', kind: 'pdf' },
        { label: 'TD', number: 2, file: 'exclu.pdf', kind: 'pdf' }],
      correctionStatements: [{ file: 'correction.pdf' }], complements: [{ file: 'annexe.pdf' }] },
    vide: { subjectMeta: { name: 'Matière vide' }, chapters: [] },
  };
  await syncCtx.EM_DB.syncLibrary(library);
  assert.equal(memory.subjects.size, 2);
  assert.equal(syncCtx.EM_DB.resolveSubjectSlug('optim-abcd'), 'optim');
  assert.equal(syncCtx.EM_DB.resolveSubjectSlug('optim-dossier'), 'optim');
  assert.equal(syncCtx.EM_DB.getSubjectLibrary('optim').correctionStatements.length, 1);
  const migratedId = syncCtx.EM_DB.resolveCourseId('optim-abcd', 'cm1');
  assert.notEqual(migratedId, 'cm1');
  assert.notEqual(syncCtx.EM_DB.resolveCourseId('optim-abcd', 'cm2'), 'cm2'); // notes sur disque sans progression
  assert.equal(memory.progress.get(`optim::${migratedId}`).content.text, 'Autres notes');
  assert.equal(memory.progress.get('optim::cm1').content.text, 'Notes originales');
  assert.equal(memory.progress.get('optim::cm1').tds[0].statement, 'dépôt personnel');
  assert.deepStrictEqual(memory.progress.get('optim::cm1').tds.slice(1).map((td) => td.statementLibraryFile), ['td1.pdf', 'tp1.pdf']);
  assert.equal(memory.subjects.get('optim').courses.find((course) => course.id === migratedId).sourceFolder, 'nouveau');
  assert.equal(memory.subjects.get('optim').courses.find((course) => course.id === 'cm1').sourceFolder, 'ancien');
  for (const store of ['tds', 'tests', 'attempts', 'chat', 'viewer_transfer']) {
    assert.equal(memory[store].get(1).slug, 'optim');
    assert.equal(memory[store].get(1).courseId, migratedId);
  }
  const beforeRepeat = JSON.stringify([...memory.subjects.values()]);
  await syncCtx.EM_DB.syncLibrary(library);
  assert.equal(JSON.stringify([...memory.subjects.values()]), beforeRepeat);
  assert.equal(memory.progress.get('optim::cm1').tds.length, 3);
  assert.equal(memory.progress.has('optim-abcd::cm1'), false);
  await storage.put('subjects', { slug: 'optim-pieces', name: 'Optimisation', sourceFolder: 'ancien',
    courses: [{ id: 'cm1', title: 'Chapitre 1' }] });
  await storage.put('progress', { key: 'optim-pieces::cm1', slug: 'optim-pieces', courseId: 'cm1',
    content: { text: '', attachments: [{ name: 'copie.pdf', base64: 'cGRm' }] } });
  await syncCtx.EM_DB.syncLibrary(library);
  const attachmentCourse = syncCtx.EM_DB.resolveCourseId('optim-pieces', 'cm1');
  assert.notEqual(attachmentCourse, 'cm1');
  assert.equal(memory.progress.get(`optim::${attachmentCourse}`).content.attachments[0].name, 'copie.pdf');
  const withIllustration = memory.progress.get('optim::cm1');
  withIllustration.tds.push({ statementLibraryFile: 'S7-2026-2027/ancien/TP3/sources/img/figure.png',
    statementLibraryKind: 'image', answer: { text: 'Ma réponse à conserver' } });
  await storage.put('progress', withIllustration);
  await syncCtx.EM_DB.syncLibrary(library);
  const cleanedSlot = memory.progress.get('optim::cm1').tds.at(-1);
  assert.equal(cleanedSlot.statementLibraryFile, undefined);
  assert.equal(cleanedSlot.statementLibraryKind, undefined);
  assert.equal(cleanedSlot.answer.text, 'Ma réponse à conserver');

  // Le bouton doit resynchroniser même sans nouveau fichier, puis recharger.
  const timers = [];
  let imported = null;
  let reloaded = false;
  const button = { disabled: false, innerHTML: 'Importer', setAttribute() {}, removeAttribute() {} };
  const importCtx = loadScript('js/common.js', {
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, files: 4, added: [], library }) }),
    EM_DB: { syncLibrary: async (value) => { imported = value; } },
    location: { reload() { reloaded = true; } },
    setTimeout: (callback, ms) => { timers.push({ callback, ms }); },
  });
  await importCtx.importLibraryFiles(button);
  assert.strictEqual(imported, library);
  timers.find((timer) => timer.ms === 900).callback();
  assert.equal(reloaded, true);
  const failedButton = { ...button, disabled: false };
  importCtx.fetch = async () => { throw new Error('Serveur indisponible'); };
  await importCtx.importLibraryFiles(failedButton);
  assert.equal(failedButton.disabled, false);
  assert.equal(failedButton.innerHTML, 'Importer');

  // L'assistant contextuel utilise le cours actif et la semaine affichée filtrée.
  const controls = { 'week-select': { value: '1' }, 'my-group-select': { value: '2' }, 'my-lang-group-select': { value: '12' } };
  const chatCtx = loadScript('js/context-chat.js', {
    location: { pathname: '/cours.html', search: '?slug=ro&id=c5' },
    document: { readyState: 'loading', addEventListener() {}, getElementById(id) { return controls[id]; } },
    EM_DB: {
      getSubject: async () => ({ name: 'Recherche opérationnelle', shortName: 'RO', courses: [{ id: 'c5', title: 'Heuristique' }] }),
      getProgress: async () => ({ resume: { text: 'Résumé heuristique' }, content: { text: 'Contenu local', attachments: [] } }),
      listCourseNotes: async () => [{ name: 'note.md' }],
      readCourseNote: async () => ({ title: 'Note', text: 'Détail du chapitre' }),
      getScheduleWeeks: async () => [{ slots: [] }, { slots: [{ time: '8h', entries: { Lun: ['CM commun', 'GRPTD2 - RO', 'GRPTD3 - RO', 'G12 ANG : Anglais', 'G1 ANG : Anglais', 'Pause'] } }] }],
    },
    EM_DATE: { getWeekGridStart: async () => '2026-09-07', addDays: (start, days) => `${start}+${days}` },
    EM_COMMON: {},
  });
  const courseContext = await chatCtx.EM_CONTEXT_CHAT.context();
  assert.equal(courseContext.key, 'cours::ro::c5');
  assert.match(courseContext.blocks.map((b) => b.text).join('\n'), /Heuristique[\s\S]*Résumé heuristique[\s\S]*Détail du chapitre/);
  chatCtx.location = { pathname: '/planning.html', search: '' };
  const scheduleContext = await chatCtx.EM_CONTEXT_CHAT.context();
  assert.equal(scheduleContext.key, 'planning::1::2::12');
  assert.match(scheduleContext.blocks[0].text, /CM commun.*GRPTD2.*G12 ANG/);
  assert.doesNotMatch(scheduleContext.blocks[0].text, /GRPTD3|G1 ANG|Pause/);

  // La dictée conserve le texte déjà saisi, les résultats provisoires et les reprises.
  let recognizer;
  chatCtx.SpeechRecognition = function () {
    recognizer = this;
    this.start = () => this.onstart();
    this.stop = () => this.onend();
  };
  chatCtx.Event = function (type) { this.type = type; };
  const listeners = {};
  const voiceInput = { value: 'Question existante', dispatchEvent() {} };
  const mic = { setAttribute() {}, addEventListener(type, fn) { listeners[type] = fn; } };
  const language = { value: 'fr-FR', options: [{ value: 'fr-FR' }, { value: 'en-US' }], addEventListener() {} };
  const voiceStatus = { textContent: '' };
  const voice = chatCtx.EM_CONTEXT_CHAT.createDictation(voiceInput, mic, language, voiceStatus);
  listeners.click();
  assert.equal(voice.isActive(), true);
  recognizer.onresult({ results: [[{ transcript: 'explique cette formule' }]] });
  assert.equal(voiceInput.value, 'Question existante explique cette formule');
  voice.stop();
  assert.equal(voice.isActive(), false);
  assert.equal(voiceInput.readOnly, false);
  assert.equal(voiceStatus.textContent, '');
  listeners.click();
  recognizer.onresult({ results: [[{ transcript: 'avec un exemple' }]] });
  voice.stop({ immediate: true, silent: true });
  assert.equal(voice.isActive(), false);
  assert.equal(voiceStatus.textContent, '');
  assert.equal(voiceInput.value, 'Question existante explique cette formule avec un exemple');

  // Modèle de sessions et clustering des discussions
  const chatSessionsStore = {};
  chatCtx.EM_DB.getSetting = async (key, fallback) => (key in chatSessionsStore ? chatSessionsStore[key] : fallback);
  chatCtx.EM_DB.setSetting = async (key, val) => { chatSessionsStore[key] = val; };
  const s1 = await chatCtx.EM_CONTEXT_CHAT.createNewSession({ key: 'cours::ro::c5', label: 'RO · Heuristique' }, false);
  assert.equal(s1.status, 'active');
  s1.messages.push({ role: 'user', text: 'Première question', timestamp: Date.now() });
  const s2 = await chatCtx.EM_CONTEXT_CHAT.createNewSession({ key: 'cours::ro::c5', label: 'RO · Heuristique' }, true);
  assert.equal(s1.status, 'closed'); // s1 a été clôturée
  assert.equal(s2.status, 'active'); // s2 est active
  const loadedSessions = await chatCtx.EM_CONTEXT_CHAT.loadAllSessions();
  assert.equal(loadedSessions.length, 2);
  assert.equal(loadedSessions[1].messages[0].text, 'Première question'); // les messages restent conservés

  // Lecteur dictée (façon YouTube) : horodatage, migration v1->v2, réconciliation SpeechRecognition, recherche et export
  const dictCtx = loadScript('js/dictation-transcript.js').window.EM_DICTATION;
  assert.equal(dictCtx.formatDuration(0), '0:00');
  assert.equal(dictCtx.formatDuration(5), '0:05');
  assert.equal(dictCtx.formatDuration(281), '4:41');
  assert.equal(dictCtx.formatDuration(3725), '1:02:05');

  const migrated = dictCtx.migrateDraftPayload({
    text: 'Première phrase. Deuxième phrase.',
    savedAt: 1700000000000,
  });
  assert.equal(migrated.version, 2);
  assert.equal(migrated.hasUninsertedChanges, true);
  assert.deepStrictEqual(Array.from(migrated.segments.map((s) => s.text)), ['Première phrase.', 'Deuxième phrase.']);
  assert.equal(migrated.segments[0].offsetSec, 0);

  const store = dictCtx.createSessionStore(null);
  store.beginRun('2026-12-14T10:00:00.000Z');
  const srResult = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
  // Résultat provisoire à 12s
  store.onResult([srResult('Théorème de', false)], 12, '2026-12-14T10:00:12.000Z');
  assert.equal(store.getSegments().length, 0);
  assert.equal(store.getInterim().text, 'Théorème de');
  assert.equal(store.getInterim().offsetSec, 12);
  // Validation finale à 18s (le chrono initial 12s de ce slot est conservé) + nouvelle phrase provisoire
  store.onResult(
    [srResult('Théorème de convergence monotone.', true), srResult('Soit une suite', false)],
    18,
    '2026-12-14T10:00:18.000Z'
  );
  assert.equal(store.getSegments().length, 1);
  assert.equal(store.getSegments()[0].offsetSec, 12);
  // Ré-émission par Chrome du résultat déjà finalisé : aucun doublon
  store.onResult(
    [srResult('Théorème de convergence monotone.', true), srResult('Soit une suite croissante', false)],
    22,
    '2026-12-14T10:00:22.000Z'
  );
  assert.equal(store.getSegments().length, 1);
  // Coupure onend : le provisoire en cours est validé sans perte
  store.flushInterimOnEnd(23, '2026-12-14T10:00:23.000Z');
  assert.equal(store.getSegments().length, 2);
  assert.equal(store.getSegments()[1].text, 'Soit une suite croissante');
  assert.equal(store.getSegments()[1].offsetSec, 18);
  // Reprise après coupure : les segments existants restent intacts et les nouveaux s'ajoutent après
  store.beginRun('2026-12-14T10:00:25.000Z');
  store.onResult([srResult('Et majorée.', true)], 28, '2026-12-14T10:00:28.000Z');
  assert.equal(store.getSegments().length, 3);
  const seg0Id = store.getSegments()[0].id;
  const seg1Id = store.getSegments()[1].id;
  const seg2Id = store.getSegments()[2].id;
  assert.equal(store.updateSegmentText(seg0Id, 'Théorème de convergence monotone (corrigé).'), true);
  assert.equal(store.deleteSegment(seg1Id), true);
  assert.deepStrictEqual(
    Array.from(store.getSegments().map((s) => s.text)),
    ['Théorème de convergence monotone (corrigé).', 'Et majorée.']
  );

  // Recherche insensible aux accents + protection XSS
  assert.equal(
    dictCtx.highlightMatchHtml('Théorème de convergence', 'theoreme', common.EM_COMMON.escapeHtml),
    '<mark class="yt-transcript-mark">Théorème</mark> de convergence'
  );
  const xssHighlight = dictCtx.highlightMatchHtml(
    '<img src=x onerror=alert(1)> test',
    '<img',
    common.EM_COMMON.escapeHtml
  );
  assert.doesNotMatch(xssHighlight, /<img/);
  assert.match(xssHighlight, /^<mark class="yt-transcript-mark">&lt;img<\/mark>/);

  // Export complet vs sélection, avec et sans horodatages
  const exportSegs = store.getSegments();
  assert.equal(
    dictCtx.buildExportText(exportSegs, { includeTimestamps: false }),
    'Théorème de convergence monotone (corrigé).\n\nEt majorée.'
  );
  assert.equal(
    dictCtx.buildExportText(exportSegs, { selectedIds: new Set([seg2Id]), includeTimestamps: true }),
    '- **[0:28]** Et majorée.'
  );

  // Navigation client-side par barre latérale & onglets sur matiere.html (sans rechargement complet)
  const makeStubEl = (id = '', dataset = {}) => {
    const classes = new Set();
    const attrs = {};
    const listeners = {};
    return {
      id,
      dataset: { ...dataset },
      style: {},
      value: '',
      scrollTop: 0,
      offsetTop: 0,
      clientHeight: 100,
      hidden: false,
      innerHTML: '',
      classList: {
        add(...names) { names.forEach((n) => classes.add(n)); },
        remove(...names) { names.forEach((n) => classes.delete(n)); },
        toggle(name, force) {
          const on = force === undefined ? !classes.has(name) : Boolean(force);
          if (on) classes.add(name);
          else classes.delete(name);
          return on;
        },
        contains(name) { return classes.has(name); },
      },
      setAttribute(name, val) { attrs[name] = String(val); },
      getAttribute(name) { return attrs[name] ?? null; },
      removeAttribute(name) { delete attrs[name]; },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      removeEventListener(type, fn) {
        listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
      },
      resetListeners() { Object.keys(listeners).forEach((k) => { delete listeners[k]; }); },
      dispatch(type, event) { (listeners[type] || []).forEach((fn) => fn(event)); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    };
  };

  const tabBtns = ['cours', 'tds', 'corrections', 'complements'].map((tab) => {
    const btn = makeStubEl(`tab-${tab}`, { tab });
    if (tab === 'cours') btn.classList.add('active');
    return btn;
  });
  const tabPanels = ['cours', 'tds', 'corrections', 'complements'].map((tab) => {
    const panel = makeStubEl(`panel-${tab}`);
    if (tab === 'cours') panel.classList.add('active');
    return panel;
  });
  const tabListEl = makeStubEl('section-tabs');

  const mountEl = makeStubEl('sidebar-mount');
  const themeToggleEl = makeStubEl('theme-toggle');
  const importBtnEl = makeStubEl('import-library-btn');
  const panelsEl = makeStubEl('navigation-panels');
  const topbarToggleEl = makeStubEl('topbar-toggle');
  const sidebarToggleEl = makeStubEl('sidebar-toggle');
  const backdropEl = makeStubEl('sidebar-backdrop');
  const searchInputEl = makeStubEl('subject-search');
  const subjectsNavEl = makeStubEl('subjects-nav');
  const subjectSidebarEl = makeStubEl('subject-sidebar');
  Object.defineProperty(mountEl, 'innerHTML', {
    get() { return this._html || ''; },
    set(v) {
      this._html = String(v);
      [themeToggleEl, importBtnEl, topbarToggleEl, sidebarToggleEl, backdropEl, searchInputEl, subjectsNavEl, subjectSidebarEl]
        .forEach((el) => el.resetListeners());
    },
  });

  const extractAttrLinks = (html, attrName, datasetKey) => {
    const items = [];
    const re = new RegExp(`class="([^"]*)"[^>]*${attrName}="([^"]+)"`, 'g');
    let m;
    while ((m = re.exec(html))) {
      const el = makeStubEl('', { [datasetKey]: m[2] });
      if (/\bactive\b/.test(m[1])) el.classList.add('active');
      items.push(el);
    }
    return items;
  };
  let sectionLinkStubs = [];
  let courseLinkStubs = [];
  Object.defineProperty(subjectSidebarEl, 'innerHTML', {
    get() { return this._html || ''; },
    set(v) {
      this._html = String(v);
      sectionLinkStubs = extractAttrLinks(this._html, 'data-subject-section', 'subjectSection');
      courseLinkStubs = extractAttrLinks(this._html, 'data-course-id', 'courseId');
    },
  });
  mountEl.querySelectorAll = (sel) => {
    if (sel === '[data-subject-section]') return sectionLinkStubs;
    if (sel === '[data-course-id]') return courseLinkStubs;
    return [];
  };

  const navElementsById = {
    'sidebar-mount': mountEl,
    'theme-toggle': themeToggleEl,
    'import-library-btn': importBtnEl,
    'navigation-panels': panelsEl,
    'topbar-toggle': topbarToggleEl,
    'sidebar-toggle': sidebarToggleEl,
    'sidebar-backdrop': backdropEl,
    'subject-search': searchInputEl,
    'subjects-nav': subjectsNavEl,
    'subject-sidebar': subjectSidebarEl,
    'panel-cours': tabPanels[0],
    'panel-tds': tabPanels[1],
    'panel-corrections': tabPanels[2],
    'panel-complements': tabPanels[3],
  };

  const docListeners = {};
  const dispatchedEvents = [];
  const historyCalls = [];
  const navLocation = {
    href: 'http://localhost:8743/matiere.html?slug=acsp',
    search: '?slug=acsp',
  };
  const stubSubjects = [
    { slug: 'acsp', name: 'ACSP Full', shortName: 'ACSP', prof: 'F. Riane', color: '#4f6df5', courses: [{ id: 'c1', title: 'Cours 1' }] },
    { slug: 'edp', name: 'Équations aux dérivées partielles', shortName: 'EDP', prof: 'A. Prof', color: '#0ea5a3', courses: [{ id: 'e1', title: 'Intro EDP' }, { id: 'e2', title: 'Laplacien' }] },
  ];

  const navCtx = loadScript('js/common.js', {
    URL,
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    location: navLocation,
    history: {
      state: null,
      replaceState(state, title, url) {
        const nextUrl = String(url);
        historyCalls.push(nextUrl);
        navLocation.href = nextUrl;
        navLocation.search = new URL(nextUrl).search;
      },
    },
    EM_DB: {
      getAllSubjects: async () => stubSubjects,
      resolveSubjectSlug: (slug) => slug,
      getSubjectLibrary: () => ({ tdStatements: [], correctionStatements: [], complements: [] }),
    },
    document: {
      documentElement: { getAttribute() { return 'dark'; }, setAttribute() {} },
      getElementById(id) { return navElementsById[id] || null; },
      querySelectorAll(sel) {
        if (sel === '.section-tabs button[data-tab]') return tabBtns;
        if (sel === '.tab-panel') return tabPanels;
        if (sel === '.section-tabs') return [tabListEl];
        return [];
      },
      addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
      removeEventListener(type, fn) {
        docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn);
      },
      dispatchEvent(ev) {
        dispatchedEvents.push(ev);
        (docListeners[ev.type] || []).forEach((fn) => fn(ev));
      },
      createElement() { return makeStubEl(); },
      body: { appendChild() {} },
    },
  }).window;

  navCtx.EM_COMMON.initTabs();
  assert.equal(navCtx.EM_COMMON.activateTab('corrections', { updateUrl: true }), true);
  assert.equal(tabBtns[2].classList.contains('active'), true);
  assert.equal(tabBtns[2].getAttribute('aria-selected'), 'true');
  assert.equal(tabBtns[0].classList.contains('active'), false);
  assert.equal(tabPanels[2].classList.contains('active'), true);
  assert.equal(tabPanels[0].classList.contains('active'), false);
  assert.match(historyCalls.at(-1), /slug=acsp&tab=corrections/);
  assert.equal(dispatchedEvents.at(-1).type, 'em:sectionchange');
  assert.equal(dispatchedEvents.at(-1).detail.tab, 'corrections');

  const selectedSections = [];
  const selectedSubjects = [];
  const sidebarCtrl = navCtx.EM_COMMON.renderSidebar('matiere', {
    onSectionSelect: (sec) => selectedSections.push(sec),
    onSubjectSelect: (slug) => selectedSubjects.push(slug),
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(subjectsNavEl.innerHTML, /data-subject-slug="acsp"/);
  assert.match(subjectsNavEl.innerHTML, /data-subject-slug="edp"/);
  assert.match(subjectSidebarEl.innerHTML, /<h2>ACSP<\/h2>/);
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'corrections').classList.contains('active'), true);

  // Clic gauche simple sur une section : intercepté, pas de rechargement
  let prevented = false;
  subjectSidebarEl.dispatch('click', {
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() { prevented = true; },
    target: { closest: (sel) => (sel === 'a.section-link[data-subject-section]' ? { dataset: { subjectSection: 'corrections' } } : null) },
  });
  assert.equal(prevented, true);
  assert.deepStrictEqual(selectedSections, ['corrections']);

  // Clic gauche simple sur une matière : intercepté, pas de rechargement
  prevented = false;
  subjectsNavEl.dispatch('click', {
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() { prevented = true; },
    target: { closest: (sel) => (sel === 'a.subject-link-main[data-subject-slug]' ? { dataset: { subjectSlug: 'edp' } } : null) },
  });
  assert.equal(prevented, true);
  assert.deepStrictEqual(selectedSubjects, ['edp']);

  // Ctrl+clic ou clic molette : laisse le navigateur ouvrir normalement
  for (const modEvent of [
    { button: 0, ctrlKey: true },
    { button: 1, ctrlKey: false },
  ]) {
    let modPrevented = false;
    subjectsNavEl.dispatch('click', {
      ...modEvent,
      defaultPrevented: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault() { modPrevented = true; },
      target: { closest: () => ({ dataset: { subjectSlug: 'edp' } }) },
    });
    assert.equal(modPrevented, false);
    assert.deepStrictEqual(selectedSubjects, ['edp']);
  }

  // syncSubject met à jour le panneau de droite et la section active sans recharger les matières
  await sidebarCtrl.syncSubject('edp', 'tds', { reloadSubjects: false });
  assert.match(subjectSidebarEl.innerHTML, /<h2>EDP<\/h2>/);
  assert.match(subjectSidebarEl.innerHTML, /Intro EDP/);
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'tds').classList.contains('active'), true);

  // Les liens de chapitres portent data-course-id et data-course-slug, et ne sont pas interceptés sur matiere.html (sans onCourseSelect)
  assert.match(subjectSidebarEl.innerHTML, /data-course-id="e1" data-course-slug="edp"/);
  let courseOnMatierePrevented = false;
  subjectSidebarEl.dispatch('click', {
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() { courseOnMatierePrevented = true; },
    target: { closest: (sel) => (sel === 'a.course-link[data-course-id]' ? { dataset: { courseId: 'e1', courseSlug: 'edp' } } : null) },
  });
  assert.equal(courseOnMatierePrevented, false);

  // Sur cours.html (avec onCourseSelect), les clics simples sur CHAPITRES basculent sur place sans rechargement
  navLocation.href = 'http://localhost:8743/cours.html?slug=edp&id=e1';
  navLocation.search = '?slug=edp&id=e1';
  const selectedCourses = [];
  const courseSidebarCtrl = navCtx.EM_COMMON.renderSidebar('matiere', {
    onCourseSelect: (courseId, slug) => selectedCourses.push({ courseId, slug }),
  });
  await new Promise((resolve) => setImmediate(resolve));

  let coursePrevented = false;
  subjectSidebarEl.dispatch('click', {
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() { coursePrevented = true; },
    target: { closest: (sel) => (sel === 'a.course-link[data-course-id]' ? { dataset: { courseId: 'e2', courseSlug: 'edp' } } : null) },
  });
  assert.equal(coursePrevented, true);
  assert.deepStrictEqual(selectedCourses, [{ courseId: 'e2', slug: 'edp' }]);

  // Ctrl+clic ou clic molette sur un chapitre : laisse le navigateur ouvrir normalement
  for (const modEvent of [
    { button: 0, ctrlKey: true },
    { button: 1, ctrlKey: false },
  ]) {
    let modCoursePrevented = false;
    subjectSidebarEl.dispatch('click', {
      ...modEvent,
      defaultPrevented: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault() { modCoursePrevented = true; },
      target: { closest: (sel) => (sel === 'a.course-link[data-course-id]' ? { dataset: { courseId: 'e2', courseSlug: 'edp' } } : null) },
    });
    assert.equal(modCoursePrevented, false);
    assert.deepStrictEqual(selectedCourses, [{ courseId: 'e2', slug: 'edp' }]);
  }

  // updateCourse met à jour l'état actif sur place sans reconstruire subjectSidebarEl.innerHTML
  const htmlBeforeUpdateCourse = subjectSidebarEl.innerHTML;
  courseSidebarCtrl.updateCourse('e2');
  assert.equal(subjectSidebarEl.innerHTML, htmlBeforeUpdateCourse);
  assert.equal(courseLinkStubs.find((c) => c.dataset.courseId === 'e1').classList.contains('active'), false);
  assert.equal(courseLinkStubs.find((c) => c.dataset.courseId === 'e2').classList.contains('active'), true);
  assert.equal(courseLinkStubs.find((c) => c.dataset.courseId === 'e2').getAttribute('aria-current'), 'page');

  // syncCourse bascule le panneau sur une autre matière et marque le chapitre cible actif
  await courseSidebarCtrl.syncCourse('acsp', 'c1', { reloadSubjects: false });
  assert.match(subjectSidebarEl.innerHTML, /<h2>ACSP<\/h2>/);
  assert.equal(courseLinkStubs.find((c) => c.dataset.courseId === 'c1').classList.contains('active'), true);

  // Sans callbacks, renderSidebar n'intercepte aucun clic
  navCtx.EM_COMMON.renderSidebar('matiere');
  await new Promise((resolve) => setImmediate(resolve));
  let passthroughPrevented = false;
  subjectSidebarEl.dispatch('click', {
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() { passthroughPrevented = true; },
    target: { closest: () => ({ dataset: { subjectSection: 'tds', courseId: 'c1', courseSlug: 'acsp' } }) },
  });
  assert.equal(passthroughPrevented, false);

  // 13) EV-01 : ensureSidebar préserve le champ de recherche et réutilise le DOM sans dupliquer d'écouteurs
  navLocation.href = 'http://localhost:8743/matiere.html?slug=edp';
  navLocation.search = '?slug=edp';
  const persistentSidebar = navCtx.EM_COMMON.ensureSidebar('matiere', {
    onSubjectSelect: (slug) => selectedSubjects.push(`ensured:${slug}`),
  });
  await new Promise((resolve) => setImmediate(resolve));
  const sidebarSearchInput = navElementsById['subject-search'];
  sidebarSearchInput.value = 'edp';
  const sidebarHtmlBeforeRouteChange = mountEl.innerHTML;

  // Passage vers planning.html : le DOM de la sidebar n'est pas reconstruit, la recherche reste, le panneau matière se masque
  navLocation.href = 'http://localhost:8743/planning.html';
  navLocation.search = '';
  const reusedSidebar = navCtx.EM_COMMON.ensureSidebar('planning');
  assert.strictEqual(reusedSidebar, persistentSidebar);
  assert.equal(mountEl.innerHTML, sidebarHtmlBeforeRouteChange);
  assert.equal(sidebarSearchInput.value, 'edp');
  assert.equal(subjectSidebarEl.hidden, true);
  assert.equal(mountEl.classList.contains('has-subject-panel'), false);

  // 14) EV-01 : routeur léger (canInterceptLink, cycle de vie mount/unmount/beforeLeave, popstate, clics modifiés)
  const routerLocation = {
    protocol: 'http:',
    origin: 'http://localhost:8743',
    pathname: '/index.html',
    search: '',
    hash: '',
    href: 'http://localhost:8743/index.html',
  };
  const routerHistoryCalls = [];
  const routerWindowListeners = {};
  const routerDocListeners = {};
  const routerDispatched = [];
  let faviconResetCount = 0;
  let scrollTopCalls = 0;

  const makeDomNode = (tag, attrs = {}) => {
    const node = {
      tagName: tag.toUpperCase(),
      attrs: { ...attrs },
      children: [],
      parentNode: null,
      focused: false,
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); },
      focus() { this.focused = true; },
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
          this.parentNode = null;
        }
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        child.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      replaceChild(next, prev) {
        const idx = this.children.indexOf(prev);
        if (idx >= 0) {
          prev.parentNode = null;
          next.parentNode = this;
          this.children[idx] = next;
        }
        return prev;
      },
    };
    return node;
  };

  const routerShell = makeDomNode('div');
  const initialMain = makeDomNode('main', { 'data-page': 'index' });
  routerShell.appendChild(initialMain);
  const routerBody = makeDomNode('body');
  routerBody.appendChild(routerShell);
  const chatRootNode = makeDomNode('div', { class: 'context-chat-root' });
  routerBody.appendChild(chatRootNode);

  const fetchedPages = [];
  const routerDoc = {
    title: 'EducMaths — Accueil',
    body: routerBody,
    addEventListener(type, fn) { (routerDocListeners[type] ||= []).push(fn); },
    dispatchEvent(ev) { routerDispatched.push(ev); },
    querySelector(sel) {
      if (sel === 'main') return routerShell.children.find((c) => c.tagName === 'MAIN') || null;
      if (sel === '.context-chat-root') return chatRootNode;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'script[src]') return [];
      if (sel === '[data-page-modal]') return routerBody.children.filter((c) => c.hasAttribute('data-page-modal'));
      return [];
    },
    importNode(node) {
      return makeDomNode(node.tagName.toLowerCase(), { ...node.attrs });
    },
    createElement(tag) {
      return makeDomNode(tag);
    },
  };

  const routerSandbox = loadScript('js/router.js', {
    URL,
    CustomEvent: function CustomEvent(type, init = {}) { this.type = type; this.detail = init.detail; },
    location: routerLocation,
    history: {
      pushState(state, title, url) {
        const u = new URL(String(url), routerLocation.href);
        routerLocation.href = u.href;
        routerLocation.pathname = u.pathname;
        routerLocation.search = u.search;
        routerLocation.hash = u.hash;
        routerHistoryCalls.push({ op: 'push', href: u.href });
      },
      replaceState(state, title, url) {
        const u = new URL(String(url), routerLocation.href);
        routerLocation.href = u.href;
        routerLocation.pathname = u.pathname;
        routerLocation.search = u.search;
        routerLocation.hash = u.hash;
        routerHistoryCalls.push({ op: 'replace', href: u.href });
      },
    },
    fetch: async (pageName) => {
      fetchedPages.push(pageName);
      return { ok: true, status: 200, text: async () => `<html><title>Page ${pageName}</title></html>` };
    },
    DOMParser: function DOMParser() {
      this.parseFromString = (html) => {
        const pageMatch = html.match(/Page ([^<]+)/);
        const page = pageMatch ? pageMatch[1] : 'unknown';
        const parsedMain = makeDomNode('main', { 'data-page': page });
        const parsedModals = page === 'matiere.html' ? [makeDomNode('div', { id: 'course-modal', 'data-page-modal': '' })] : [];
        return {
          title: `EducMaths — ${page}`,
          querySelector: (sel) => (sel === 'main' ? parsedMain : null),
          querySelectorAll: (sel) => (sel === '[data-page-modal]' ? parsedModals : []),
        };
      };
    },
    EM_COMMON: {
      isPlainPrimaryClick: common.EM_COMMON.isPlainPrimaryClick,
      resetFavicon() { faviconResetCount++; },
    },
    matchMedia: () => ({ matches: false }),
    scrollTo() { scrollTopCalls++; },
    addEventListener(type, fn) { (routerWindowListeners[type] ||= []).push(fn); },
    document: routerDoc,
  }).window;

  const makeAnchor = (attrs) => makeDomNode('a', attrs);
  const plainClick = { button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

  // Liens internes autorisés
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'matiere.html?slug=edp' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'cours.html?slug=edp&id=e1' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'assistant.html' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'matiere-nouvelle.html' }), plainClick));

  // Clics modifiés, liens externes, _blank, download, data-no-spa, lecteur.html : jamais interceptés
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), { ...plainClick, ctrlKey: true }), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), { ...plainClick, button: 1 }), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html', target: '_blank' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html', download: '' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html', 'data-no-spa': '' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'lecteur.html?src=foo.pdf' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'https://example.com/page' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: '#section' }), plainClick), null);

  // Protocole file:// : dégradation gracieuse sans interception
  routerLocation.protocol = 'file:';
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), plainClick), null);
  routerLocation.protocol = 'http:';

  // Cycle de vie complet : index.html -> matiere.html -> même page -> retour popstate
  const lifecycleEvents = [];
  let allowLeaveIndex = true;
  routerSandbox.EM_ROUTER.registerPage('index.html', {
    mount() { lifecycleEvents.push('index:mount'); },
    beforeLeave() { lifecycleEvents.push('index:beforeLeave'); return allowLeaveIndex; },
    unmount() { lifecycleEvents.push('index:unmount'); },
  });
  routerSandbox.EM_ROUTER.registerPage('matiere.html', {
    mount() { lifecycleEvents.push('matiere:mount'); },
    onSamePageNavigate(url, { historyMode }) { lifecycleEvents.push(`matiere:same:${url.search}:${historyMode}`); },
    unmount() { lifecycleEvents.push('matiere:unmount'); },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(lifecycleEvents, ['index:mount']);

  // Blocage par beforeLeave
  allowLeaveIndex = false;
  const blocked = await routerSandbox.EM_ROUTER.navigate('matiere.html?slug=edp');
  assert.equal(blocked, false);
  assert.equal(routerSandbox.EM_ROUTER.getCurrentPage(), 'index.html');
  assert.deepStrictEqual(fetchedPages, []);

  // Navigation inter-page autorisée : unmount, swap DOM + modales, resetFavicon, mount, em:pagechange, focus
  allowLeaveIndex = true;
  const navigated = await routerSandbox.EM_ROUTER.navigate('matiere.html?slug=edp');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(navigated, true);
  assert.equal(routerSandbox.EM_ROUTER.getCurrentPage(), 'matiere.html');
  assert.equal(routerDoc.querySelector('main').getAttribute('data-page'), 'matiere.html');
  assert.equal(routerDoc.querySelector('main').focused, true);
  assert.equal(routerDoc.querySelectorAll('[data-page-modal]').length, 1);
  assert.equal(faviconResetCount, 1);
  assert.equal(scrollTopCalls, 1);
  assert.equal(routerDispatched.at(-1).type, 'em:pagechange');
  assert.equal(routerDispatched.at(-1).detail.page, 'matiere.html');
  assert.deepStrictEqual(routerHistoryCalls.at(-1), { op: 'push', href: 'http://localhost:8743/matiere.html?slug=edp' });

  // Navigation intra-page déléguée à onSamePageNavigate (sans refetch ni unmount)
  await routerSandbox.EM_ROUTER.navigate('matiere.html?slug=acsp&tab=tds');
  assert.equal(lifecycleEvents.at(-1), 'matiere:same:?slug=acsp&tab=tds:push');
  assert.deepStrictEqual(fetchedPages, ['matiere.html']);

  // Retour navigateur (popstate) vers index.html : historyMode "none" (pas de pushState supplémentaire), modales nettoyées
  const historyCountBeforePop = routerHistoryCalls.length;
  routerLocation.href = 'http://localhost:8743/index.html';
  routerLocation.pathname = '/index.html';
  routerLocation.search = '';
  routerWindowListeners.popstate.forEach((fn) => fn());
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(routerSandbox.EM_ROUTER.getCurrentPage(), 'index.html');
  assert.equal(routerHistoryCalls.length, historyCountBeforePop);
  assert.equal(routerDoc.querySelectorAll('[data-page-modal]').length, 0);
  assert.equal(lifecycleEvents.includes('matiere:unmount'), true);

  // Édition pendant un run actif : la ré-émission onResult ne doit pas écraser la correction manuelle
  const liveStore = dictCtx.createSessionStore(null);
  liveStore.beginRun('2026-12-14T11:00:00.000Z');
  liveStore.onResult([srResult('Phrase brute erronée.', true)], 5, '2026-12-14T11:00:05.000Z');
  const liveSeg0Id = liveStore.getSegments()[0].id;
  assert.equal(liveStore.updateSegmentText(liveSeg0Id, 'Phrase corrigée en direct.'), true);
  liveStore.onResult(
    [srResult('Phrase brute erronée.', true), srResult('Deuxième phrase.', true)],
    10,
    '2026-12-14T11:00:10.000Z'
  );
  assert.deepStrictEqual(
    Array.from(liveStore.getSegments().map((s) => s.text)),
    ['Phrase corrigée en direct.', 'Deuxième phrase.']
  );

  // Insertion incrémentale sans doublons : onlyUninserted n'exporte que les nouveaux passages
  const liveSeg1Id = liveStore.getSegments()[1].id;
  liveStore.markSegmentsInserted([liveSeg0Id, liveSeg1Id]);
  assert.equal(liveStore.hasUninsertedChanges(), false);
  assert.equal(dictCtx.buildExportText(liveStore.getSegments(), { onlyUninserted: true }), '');
  liveStore.onResult(
    [srResult('Phrase brute erronée.', true), srResult('Deuxième phrase.', true), srResult('Troisième phrase ajoutée.', true)],
    16,
    '2026-12-14T11:00:16.000Z'
  );
  assert.equal(liveStore.hasUninsertedChanges(), true);
  assert.equal(
    dictCtx.buildExportText(liveStore.getSegments(), { onlyUninserted: true }),
    'Troisième phrase ajoutée.'
  );
  // Une sélection explicite permet tout de même de réinsérer un passage déjà inséré
  assert.equal(
    dictCtx.buildExportText(liveStore.getSegments(), { selectedIds: new Set([liveSeg0Id]), onlyUninserted: true }),
    'Phrase corrigée en direct.'
  );

  // Encodage WAV PCM 16 kHz mono + ajout direct de segments IA
  const wavBuf = dictCtx.encodeWavFromPcm16(new Float32Array([0, 0.5, -0.5]), 16000);
  const wavBytes = new Uint8Array(wavBuf);
  assert.equal(wavBuf.byteLength, 44 + 3 * 2);
  assert.equal(String.fromCharCode(...wavBytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wavBytes.slice(8, 12)), 'WAVE');
  const aiAdded = liveStore.addCommittedSegment('ln(x + 2) * 45\nax + b', 42, '2026-12-14T11:00:42.000Z');
  assert.equal(aiAdded.length, 2);
  assert.equal(aiAdded[0].offsetSec, 42);
  assert.equal(aiAdded[1].text, 'ax + b');

  // Transcription audio Gemini (inlineData) et NVIDIA NIM (/api/nvidia/audio multipart)
  let geminiAudioReq = null;
  const geminiAudioCtx = loadScript('js/ai-gemini.js', {
    EM_DB: {
      getSetting: async (key, fallback = null) => (key === 'gemini_api_key' ? 'AIza-test' : fallback),
      setSetting: async () => {},
    },
    fetch: async (_url, opts) => {
      geminiAudioReq = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'ln(x + 2) * 45' }] } }] }),
      };
    },
  }).window.EM_GEMINI;
  const geminiTr = await geminiAudioCtx.transcribeAudio({ base64: 'UklGRg==', mimeType: 'audio/wav', language: 'fr-FR' });
  assert.equal(geminiTr.text, 'ln(x + 2) * 45');
  assert.equal(geminiAudioReq.contents[0].parts[0].inlineData.mimeType, 'audio/wav');
  assert.equal(geminiAudioReq.contents[0].parts[0].inlineData.data, 'UklGRg==');

  let nvidiaAudioFetch = null;
  const nvidiaAudioCtx = loadScript('js/ai-nvidia.js', {
    EM_DB: {
      getSetting: async (key, fallback = null) => (key === 'nvidia_api_key' ? 'nvapi-test' : fallback),
      setSetting: async () => {},
    },
    fetch: async (url, opts) => {
      nvidiaAudioFetch = { url, opts, body: JSON.parse(opts.body) };
      return { ok: true, json: async () => ({ text: 'fonction linéaire ax + b' }) };
    },
  }).window.EM_NVIDIA;
  const nvidiaTr = await nvidiaAudioCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
  assert.equal(nvidiaTr.text, 'fonction linéaire ax + b');
  assert.equal(nvidiaAudioFetch.url, '/api/nvidia/audio');
  assert.equal(nvidiaAudioFetch.opts.headers.authorization, 'Bearer nvapi-test');
  assert.equal(nvidiaAudioFetch.body.model, 'openai/whisper-large-v3');
  assert.equal(nvidiaAudioFetch.body.language, 'fr-FR');
  assert.equal(nvidiaAudioFetch.body.audioBase64, 'UklGRg==');

  // Détection de niveau RMS (silence vs parole)
  assert.equal(dictCtx.computePcmRms(new Float32Array([0, 0, 0, 0])), 0);
  assert.ok(dictCtx.computePcmRms(new Float32Array([0.2, -0.2, 0.2, -0.2])) > 0.1);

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

  // 429 sur gemini-3.6-flash -> bascule immédiate sur gemini-3.5-flash-lite (sans retry sur 3.6)
  geminiTaskCalls.length = 0;
  nextGeminiStatuses = [429, 200];
  const after429 = await geminiRoutingCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }], task: 'heavy' });
  assert.equal(after429.text, 'ok:gemini-3.5-flash-lite');
  assert.deepStrictEqual(geminiTaskCalls, ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);

  // 503 sur gemini-3.6-flash -> 1 retry sur le même modèle, puis bascule sur gemini-3.5-flash-lite
  geminiTaskCalls.length = 0;
  nextGeminiStatuses = [503, 503, 200];
  const after503 = await geminiRoutingCtx.callGemini({ messages: [{ role: 'user', content: 'hi' }], task: 'heavy' });
  assert.equal(after503.text, 'ok:gemini-3.5-flash-lite');
  assert.deepStrictEqual(geminiTaskCalls, ['gemini-3.6-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']);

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

  // Gemini Live Transcribe : PCM 16 kHz streaming + store interim/final + client WebSocket
  const dictLiveCtx = loadScript('js/dictation-transcript.js').window.EM_DICTATION;
  const src48k = new Float32Array(480);
  for (let i = 0; i < src48k.length; i++) src48k[i] = i % 2 === 0 ? 0.25 : -0.25;
  const pcmPacket = dictLiveCtx.float32ToPcm16Base64(src48k, 48000);
  assert.equal(pcmPacket.sampleCount, 160);
  assert.ok(pcmPacket.rms > 0.05);
  assert.equal(Buffer.from(pcmPacket.base64, 'base64').length, 320);

  const liveStreamStore = dictLiveCtx.createSessionStore(null);
  const firstInterim = liveStreamStore.setInterim('Voici une phrase', 14, '2026-12-15T08:35:00.000Z');
  assert.equal(firstInterim.offsetSec, 14);
  const updatedInterim = liveStreamStore.setInterim('Voici une phrase complète', 17, '2026-12-15T08:35:03.000Z');
  assert.equal(updatedInterim.offsetSec, 14);
  const committedLive = liveStreamStore.commitLiveFinal('Voici une phrase complète.', 18, '2026-12-15T08:35:04.000Z');
  assert.equal(committedLive.length, 1);
  assert.equal(committedLive[0].offsetSec, 14);
  assert.equal(liveStreamStore.getInterim(), null);

  const cloneJson = (v) => JSON.parse(JSON.stringify(v));
  const liveGeminiCtx = loadScript('js/ai-gemini.js', {
    EM_DB: {
      getSetting: async (key, fallback = null) => (key === 'gemini_api_key' ? 'AIza-live-test' : fallback),
    },
  }).window.EM_GEMINI;

  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveTranscribeSetupMessage({ model: 'gemini-transcribe-live-1', mode: 'verbatim' })),
    {
      setup: {
        model: 'models/gemini-transcribe-live-1',
        generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: { mode: 'verbatim' },
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
            endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
            prefixPaddingMs: 300,
            silenceDurationMs: 600,
          },
        },
      },
    }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveTranscribeSetupMessage({ model: 'gemini-transcribe-live-1', mode: 'smart', includeVadConfig: false })),
    {
      setup: {
        model: 'models/gemini-transcribe-live-1',
        generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: { mode: 'smart' },
      },
    }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveAudioChunkMessage('AAAA', 16000)),
    { realtimeInput: { audio: { data: 'AAAA', mimeType: 'audio/pcm;rate=16000' } } }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveAudioStreamEndMessage()),
    { realtimeInput: { audioStreamEnd: true } }
  );
  assert.deepStrictEqual(cloneJson(liveGeminiCtx.parseLiveTranscribeMessage({ setupComplete: {} })), { type: 'setupComplete' });
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.parseLiveTranscribeMessage(JSON.stringify({
      serverContent: { interimInputTranscription: { text: 'bonjour' }, inputTranscription: { text: 'Bonjour.' }, turnComplete: true },
    }))),
    { type: 'content', interimText: 'bonjour', finalText: 'Bonjour.', modelText: '', turnComplete: true }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.parseLiveTranscribeMessage({
      serverContent: { modelTurn: { parts: [{ thought: true, text: 'x' }, { text: 'fallback' }] }, turnComplete: false },
    })),
    { type: 'content', interimText: '', finalText: '', modelText: 'fallback', turnComplete: false }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.parseLiveTranscribeMessage({ goAway: { timeLeft: '45s' } })),
    { type: 'goAway', timeLeft: '45s' }
  );

  const liveEvents = [];
  let createdWs = null;
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      createdWs = this;
    }
    send(msg) { this.sent.push(JSON.parse(msg)); }
    close(code = 1000, reason = '') {
      this.readyState = 3;
      this.onclose?.({ code, reason });
    }
  }
  const liveSessionCtrl = await liveGeminiCtx.openLiveTranscribeSession({
    WebSocketImpl: FakeWebSocket,
    onSetupComplete: (info) => liveEvents.push({ type: 'setup', info }),
    onInterim: (text) => liveEvents.push({ type: 'interim', text }),
    onFinal: (text, parsed) => liveEvents.push({ type: 'final', text, turnComplete: parsed.turnComplete }),
    onGoAway: (info) => liveEvents.push({ type: 'goAway', info }),
    onError: (err) => liveEvents.push({ type: 'error', msg: err.message }),
    onClose: (info) => liveEvents.push({ type: 'close', info }),
  });
  assert.ok(createdWs.url.includes('v1beta.GenerativeService.BidiGenerateContent?key=AIza-live-test'));
  assert.equal(liveSessionCtrl.isReady(), false);
  // Paquet envoyé avant setupComplete -> mis en file puis vidé après setupComplete
  liveSessionCtrl.sendPcmBase64('PREBUF==', 16000);
  createdWs.readyState = 1;
  createdWs.onopen();
  assert.equal(createdWs.sent[0].setup.model, 'models/gemini-transcribe-live-1');
  await createdWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  assert.equal(liveSessionCtrl.isReady(), true);
  assert.equal(createdWs.sent[1].realtimeInput.audio.data, 'PREBUF==');
  await createdWs.onmessage({ data: { text: async () => JSON.stringify({ serverContent: { interimInputTranscription: { text: 'intégrale de' } } }) } });
  await createdWs.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: 'Intégrale de Riemann.' }, turnComplete: true } }) });
  await createdWs.onmessage({ data: JSON.stringify({ goAway: { timeLeft: '30s' } }) });
  assert.equal(liveSessionCtrl.sendAudioStreamEnd(), true);
  assert.equal(createdWs.sent.at(-1).realtimeInput.audioStreamEnd, true);
  liveSessionCtrl.close();
  assert.equal(liveEvents.some((e) => e.type === 'setup'), true);
  assert.equal(liveEvents.some((e) => e.type === 'interim' && e.text === 'intégrale de'), true);
  assert.equal(liveEvents.some((e) => e.type === 'final' && e.text === 'Intégrale de Riemann.' && e.turnComplete), true);
  assert.equal(liveEvents.some((e) => e.type === 'goAway' && e.info.timeLeft === '30s'), true);

  // Déduplication du flux cumulatif Gemini Live (extractLiveDelta)
  const ev1 = 'Bismillah, testons ce modèle qui semble être vraiment très bon.';
  const ev2 = `${ev1} Ah oui, et en plus c'est live, vite fait. Waw, vraiment, si le prof utilise ça, vraiment, on ne peut pas avoir mieux.`;
  const ev3 = `${ev2} Mais regarde, il fait tout très correctement et waw.`;
  assert.deepStrictEqual(cloneJson(dictLiveCtx.extractLiveDelta('', ev1)), { delta: ev1, matchedPrefix: false });
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(ev1, ev2)),
    { delta: "Ah oui, et en plus c'est live, vite fait. Waw, vraiment, si le prof utilise ça, vraiment, on ne peut pas avoir mieux.", matchedPrefix: true }
  );
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(ev2, ev3)),
    { delta: 'Mais regarde, il fait tout très correctement et waw.', matchedPrefix: true }
  );
  // Retouche smart (casse/ponctuation) sur le préfixe validé
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta('Bismillah testons ce modele tres bon.', 'Bismillah, testons ce modèle très bon ! Suite du cours.')),
    { delta: 'Suite du cours.', matchedPrefix: true }
  );
  // Événement identique ou plus court -> delta vide
  assert.deepStrictEqual(cloneJson(dictLiveCtx.extractLiveDelta(ev1, ev1)), { delta: '', matchedPrefix: true });
  assert.deepStrictEqual(cloneJson(dictLiveCtx.extractLiveDelta(ev1, 'Bismillah, testons ce modèle')), { delta: '', matchedPrefix: true });
  // Flux non-cumulatif (delta uniquement) -> texte conservé intégralement
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(ev1, 'Maintenant passons au théorème suivant.')),
    { delta: 'Maintenant passons au théorème suivant.', matchedPrefix: false }
  );

  // Clôture de session ("⏹ Arrêter") : état ended persistant et réinitialisable
  const stopStore = dictLiveCtx.createSessionStore(null);
  assert.equal(stopStore.isEnded(), false);
  stopStore.addCommittedSegment('Premier théorème.', 5, '2026-12-15T09:05:00.000Z');
  stopStore.markEnded();
  assert.equal(stopStore.isEnded(), true);
  assert.equal(stopStore.getSegments().length, 1);
  const restoredEnded = dictLiveCtx.createSessionStore(cloneJson(stopStore.toPersistedObject()));
  assert.equal(restoredEnded.isEnded(), true);
  assert.equal(restoredEnded.getSegments().length, 1);
  restoredEnded.clear();
  assert.equal(restoredEnded.isEnded(), false);
  assert.equal(restoredEnded.getSegments().length, 0);

  // Rétrogradation Gemini Live (classification des coupures WebSocket + sélection du secours)
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1008, 'Resource exhausted: 429 rate limit'), 'quota');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1008, 'Session closed due to client inactivity.'), 'inactivity');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1011, '503 High demand overloaded'), 'overloaded');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1008, 'Model not found'), 'unavailable');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1006, ''), 'transient');
  assert.equal(
    liveGeminiCtx.pickNextLiveFallbackModel('gemini-transcribe-live-1', []),
    'gemini-3.5-transcribe-live'
  );
  assert.equal(
    liveGeminiCtx.pickNextLiveFallbackModel('gemini-3.5-transcribe-live', ['gemini-transcribe-live-1']),
    null
  );
  assert.equal(
    liveGeminiCtx.pickNextLiveFallbackModel('gemini-3.5-transcribe-live', []),
    'gemini-transcribe-live-1'
  );

  // Batch de réglages : setSettings doit regrouper les clés en un seul DB.batch (un seul POST /api/state)
  {
    const batchCalls = [];
    const batchCtx = loadScript('js/db.js', {
      fetch: async () => ({ ok: false }),
    }).window;
    batchCtx.EM_DB.DB.batch = async (changes) => {
      batchCalls.push(cloneJson(changes));
    };
    await batchCtx.EM_DB.setSettings({
      ai_provider: 'gemini',
      gemini_model: 'gemini-flash-lite-latest',
      gemini_heavy_model: 'gemini-3.6-flash',
    });
    assert.equal(batchCalls.length, 1);
    assert.deepStrictEqual(batchCalls[0], [
      { store: 'settings', value: { key: 'ai_provider', value: 'gemini' } },
      { store: 'settings', value: { key: 'gemini_model', value: 'gemini-flash-lite-latest' } },
      { store: 'settings', value: { key: 'gemini_heavy_model', value: 'gemini-3.6-flash' } },
    ]);
    const assistantSrc = fs.readFileSync('js/app-assistant.js', 'utf8');
    assert.match(assistantSrc, /await EM_DB\.setSettings\(entries\)/);
    assert.doesNotMatch(assistantSrc, /for \(const m of all\) await EM_DB\.DB\.delete\("chat"/);
  }

  // Protection contre l'effacement de segments sur onResult (SpeechRecognition monotone)
  {
    const srItem = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
    const monoStore = dictLiveCtx.createSessionStore(null);
    monoStore.beginRun('2026-12-15T14:45:00.000Z');
    monoStore.onResult([srItem('Première phrase validée.', true)], 4, '2026-12-15T14:45:04.000Z');
    assert.deepStrictEqual(Array.from(monoStore.getSegments().map((s) => s.text)), ['Première phrase validée.']);
    // Cas 1 : le navigateur rebascule le slot 0 en provisoire (isFinal: false)
    monoStore.onResult([srItem('Nouveau vocal instantané', false)], 8, '2026-12-15T14:45:08.000Z');
    assert.deepStrictEqual(Array.from(monoStore.getSegments().map((s) => s.text)), ['Première phrase validée.']);
    assert.equal(monoStore.getInterim().text, 'Nouveau vocal instantané');
    // Cas 2 : le navigateur raccourcit ou réinitialise e.results avant finalisation du nouveau vocal
    monoStore.onResult([srItem('Nouveau vocal instantané terminé.', true)], 11, '2026-12-15T14:45:11.000Z');
    assert.deepStrictEqual(
      Array.from(monoStore.getSegments().map((s) => s.text)),
      ['Première phrase validée.', 'Nouveau vocal instantané terminé.']
    );
  }

  // Ancrage par suffixe extractLiveDelta quand le mode smart reformule plusieurs mots en amont
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(
      'Donc on commence par poser le système matriciel et calculer son déterminant exact.',
      'Nous allons donc poser dabord ce système matriciel et calculer son déterminant exact. Ensuite on diagonalise la matrice.'
    )),
    { delta: 'Ensuite on diagonalise la matrice.', matchedPrefix: true }
  );

  // Tampon WebSocket pré-setupComplete >= 30 trames (évite les trous audio au démarrage)
  {
    let bufWs = null;
    class BufferedWs {
      constructor(url) { this.url = url; this.readyState = 0; this.sent = []; bufWs = this; }
      send(msg) { this.sent.push(JSON.parse(msg)); }
      close(code = 1000, reason = '') { this.readyState = 3; this.onclose?.({ code, reason }); }
    }
    const ctrl = await liveGeminiCtx.openLiveTranscribeSession({ WebSocketImpl: BufferedWs });
    for (let i = 0; i < 30; i++) {
      ctrl.sendPcmBase64(`PKT${i}==`, 16000);
    }
    bufWs.readyState = 1;
    bufWs.onopen();
    await bufWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
    // 1 setup + 30 paquets PCM envoyés sans perte
    assert.equal(bufWs.sent.length, 31);
    assert.equal(bufWs.sent[1].realtimeInput.audio.data, 'PKT0==');
    assert.equal(bufWs.sent[30].realtimeInput.audio.data, 'PKT29==');
    ctrl.close();
  }

  // Bloc global unique Gemini Live (mergeLiveTranscriptText + upsertLiveSegment + anti-modelTurn)
  {
    const g1 = 'Bismillah testons ce modèle très performant pour le cours d analyse numérique.';
    const g2 = 'Bismillah, testons ce modèle très performant pour le cours d’analyse numérique. Ensuite on étudie la convergence.';
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText(g1, g2)),
      { text: g2, mode: 'replace' }
    );
    // Recouvrement lexical > 60 % même si le début a été fortement reformulé
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText(
        'Aujourd hui nous allons etudier les equations differentielles lineaires du second ordre.',
        'Aujourd’hui on va étudier ces équations différentielles linéaires d ordre deux. Et voici le théorème.'
      )),
      {
        text: 'Aujourd’hui on va étudier ces équations différentielles linéaires d ordre deux. Et voici le théorème.',
        mode: 'replace',
      }
    );
    // Auto-correction sur place ("3" -> "des proies", correction plus courte, phrase courte)
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Il y a 3 dans la forêt', 'Il y a des proies dans la forêt')),
      { text: 'Il y a des proies dans la forêt', mode: 'replace' }
    );
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Il y a trois quatre dans la forêt', 'Il y a proies dans la forêt')),
      { text: 'Il y a proies dans la forêt', mode: 'replace' }
    );
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Les 3', 'Les proies')),
      { text: 'Les proies', mode: 'replace' }
    );
    // Trame plus courte obsolète conservée intacte
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText(g2, g1)),
      { text: g2, mode: 'keep' }
    );
    // Flux purement incrémental sans recouvrement -> concaténation propre
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Première partie.', 'Deuxième partie.')),
      { text: 'Première partie. Deuxième partie.', mode: 'append' }
    );

    const globalStore = dictLiveCtx.createSessionStore(null);
    const s1 = globalStore.upsertLiveSegment(null, g1, 3, '2026-12-15T14:50:00.000Z');
    const s2 = globalStore.upsertLiveSegment(s1.id, g2, 19, '2026-12-15T14:50:19.000Z');
    assert.equal(s2.id, s1.id);
    assert.equal(globalStore.getSegments().length, 1);
    assert.equal(globalStore.getSegments()[0].offsetSec, 3);
    assert.equal(globalStore.getSegments()[0].text, g2);

    // Une session ayant déjà émis inputTranscription ignore modelTurn en double
    let dedupWs = null;
    const seenFinals = [];
    class DedupWs {
      constructor(url) { this.url = url; this.readyState = 1; dedupWs = this; }
      send() {}
      close() { this.readyState = 3; }
    }
    const dedupCtrl = await liveGeminiCtx.openLiveTranscribeSession({
      WebSocketImpl: DedupWs,
      onFinal: (t) => { if (t) seenFinals.push(t); },
    });
    dedupWs.onopen();
    await dedupWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
    await dedupWs.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: 'Phrase officielle.' }, turnComplete: false } }) });
    await dedupWs.onmessage({ data: JSON.stringify({ serverContent: { modelTurn: { parts: [{ text: 'Phrase officielle.' }] }, turnComplete: true } }) });
    assert.deepStrictEqual(seenFinals, ['Phrase officielle.']);
    dedupCtrl.close();

    // Traitement strictement ordonné des trames Blob asynchrones (1 lente puis 2 rapide)
    let orderWs = null;
    const orderedEvents = [];
    class OrderedWs {
      constructor(url) { this.url = url; this.readyState = 1; orderWs = this; }
      send() {}
      close() { this.readyState = 3; }
    }
    const orderCtrl = await liveGeminiCtx.openLiveTranscribeSession({
      WebSocketImpl: OrderedWs,
      onFinal: (t) => { if (t) orderedEvents.push(t); },
    });
    orderWs.onopen();
    await orderWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
    const p1 = orderWs.onmessage({
      data: {
        text: () => new Promise((resolve) => setTimeout(
          () => resolve(JSON.stringify({ serverContent: { inputTranscription: { text: '1-premier' } } })),
          20
        )),
      },
    });
    const p2 = orderWs.onmessage({
      data: {
        text: async () => JSON.stringify({ serverContent: { inputTranscription: { text: '2-second' } } }),
      },
    });
    await Promise.all([p1, p2]);
    assert.deepStrictEqual(orderedEvents, ['1-premier', '2-second']);
    orderCtrl.close();

    // Capture micro : echoCancellation et noiseSuppression désactivés pour ne pas couper les cours
    const appCoursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
    assert.match(appCoursSrc, /echoCancellation:\s*false,\s*noiseSuppression:\s*false,\s*autoGainControl:\s*true/);
  }

  // NVIDIA ASR : reprise sur 502 (réveil worker NVCF) et bascule auto vers nvidia/canary-1b-asr
  {
    const nvidiaAsrCalls = [];
    let nextNvidiaResponses = [];
    const nvidiaFallbackCtx = loadScript('js/ai-nvidia.js', {
      setTimeout: (fn) => { fn(); return 0; },
      EM_COMMON: { toast() {} },
      EM_DB: {
        getSetting: async (key, fallback = null) => (key === 'nvidia_api_key' ? 'nvapi-fb' : fallback),
        setSetting: async () => {},
      },
      fetch: async (_url, opts) => {
        const body = JSON.parse(opts.body);
        nvidiaAsrCalls.push(body.model);
        const next = nextNvidiaResponses.length ? nextNvidiaResponses.shift() : { status: 200, text: `ok:${body.model}` };
        if (next.status !== 200) {
          return {
            ok: false,
            status: next.status,
            text: async () => JSON.stringify({ error: { message: next.detail || `Err ${next.status}` } }),
          };
        }
        return { ok: true, json: async () => ({ text: next.text }) };
      },
    }).window.EM_NVIDIA;

    // 1) 502 ("failed to establish link to worker") -> 1 retry réussi sur openai/whisper-large-v3
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [
      { status: 502, detail: 'reason:"failed to establish link to worker"' },
      { status: 200, text: 'reprise OK' },
    ];
    const retryOk = await nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
    assert.equal(retryOk.text, 'reprise OK');
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3', 'openai/whisper-large-v3']);

    // 2) Double 502 sur openai/whisper-large-v3 -> bascule auto sur nvidia/canary-1b-asr
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [
      { status: 502, detail: 'failed to establish link to worker' },
      { status: 502, detail: 'failed to establish link to worker' },
      { status: 200, text: 'via canary' },
    ];
    const fallbackOk = await nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
    assert.equal(fallbackOk.text, 'via canary');
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3', 'openai/whisper-large-v3', 'nvidia/canary-1b-asr']);

    // 3) 429 sur openai/whisper-large-v3 -> bascule immédiate sur nvidia/canary-1b-asr sans retry
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [
      { status: 429, detail: 'rate limit' },
      { status: 200, text: 'canary direct' },
    ];
    const after429 = await nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
    assert.equal(after429.text, 'canary direct');
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3', 'nvidia/canary-1b-asr']);

    // 4) 401 / 501 -> échec immédiat sans retry ni bascule
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [{ status: 401, detail: 'invalid key' }];
    await assert.rejects(() => nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==' }), /clé API NVIDIA/i);
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3']);

    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [{ status: 501, detail: 'nvidia-riva-client absent' }];
    await assert.rejects(() => nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==' }), /nvidia-riva-client/);
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3']);
  }

  // Mise en forme IA directement sur n'importe quelle note active (cours.html + js/app-cours.js)
  {
    const coursHtml = fs.readFileSync('cours.html', 'utf8');
    const noteEditorSection = coursHtml.slice(
      coursHtml.indexOf('id="note-editor"'),
      coursHtml.indexOf('class="course-side-col"'),
    );
    assert.match(noteEditorSection, /id="format-note-btn"/);
    assert.match(noteEditorSection, /id="undo-format-note-btn"/);

    const appCoursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
    assert.match(appCoursSrc, /sourceType\s*=\s*"transcript"/);
    assert.match(appCoursSrc, /excludeNoteName\s*=\s*currentNoteName/);
    assert.match(appCoursSrc, /sourceType:\s*"note"/);
    assert.match(appCoursSrc, /clearNoteFormatUndoFn/);
    assert.match(appCoursSrc, /getElementById\("format-note-btn"\)/);
    assert.match(appCoursSrc, /getElementById\("undo-format-note-btn"\)/);
    assert.match(appCoursSrc, /\(mise en forme IA\)/);

    // Vérifie le comportement réel de hasTimestampMarkers() extrait de app-cours.js
    const tsFnMatch = appCoursSrc.match(/function hasTimestampMarkers\(text\)\s*\{[\s\S]*?\n\}/);
    assert.ok(tsFnMatch, 'hasTimestampMarkers doit exister dans js/app-cours.js');
    const tsSandbox = {};
    vm.runInNewContext(`${tsFnMatch[0]}; this.hasTimestampMarkers = hasTimestampMarkers;`, tsSandbox);
    assert.strictEqual(tsSandbox.hasTimestampMarkers('- **[0:12]** Introduction'), true);
    assert.strictEqual(tsSandbox.hasTimestampMarkers('[1:02:05] Théorème'), true);
    assert.strictEqual(tsSandbox.hasTimestampMarkers('Note écrite sans horodatage ni crochet [42]'), false);
    assert.strictEqual(tsSandbox.hasTimestampMarkers(''), false);
  }

  // Assistant flottant : pas de double montage après navigation SPA + contexte léger à l'ouverture
  {
    const routerSrc = fs.readFileSync('js/router.js', 'utf8');
    assert.match(routerSrc, /async function ensureScriptsLoaded\(scriptSrcs\)\s*\{\s*indexExistingScripts\(\);/);
    const chatSrc = fs.readFileSync('js/context-chat.js', 'utf8');
    assert.match(chatSrc, /root\.className = "context-chat context-chat-root";/);
    assert.match(chatSrc, /if \(document\.querySelector\("\.context-chat-root, \.context-chat"\)\) return;/);

    let notesCalls = 0;
    let fileCalls = 0;
    const lightCtxWin = loadScript('js/context-chat.js', {
      document: { readyState: 'loading', addEventListener() {} },
      location: { pathname: '/cours.html', search: '?slug=info&id=cm3' },
      EM_DB: {
        getSubject: async () => ({ slug: 'info', name: 'Théorie de l’information', shortName: 'Info', courses: [{ id: 'cm3', title: 'CM 3 et 4', libraryFile: 'S7-2026-2027/Info/cm3.pdf', libraryKind: 'pdf' }] }),
        getProgress: async () => ({ resume: { text: 'R' }, content: { text: 'C', attachments: [] } }),
        listCourseNotes: async () => { notesCalls++; return []; },
        getScheduleWeeks: async () => [],
      },
      EM_COMMON: {
        fetchLibraryFileBlock: async () => { fileCalls++; return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AA==' } }; },
      },
      EM_DATE: { buildFullScheduleContext: async () => 'EDT' },
    }).window;
    const light = await lightCtxWin.EM_CONTEXT_CHAT.context({ includeBlocks: false });
    assert.equal(light.key, 'cours::info::cm3');
    assert.equal(light.label, 'Info · CM 3 et 4');
    assert.equal(light.blocks, null);
    assert.equal(notesCalls, 0);
    assert.equal(fileCalls, 0);
    const full = await lightCtxWin.EM_CONTEXT_CHAT.context();
    assert.equal(Array.isArray(full.blocks), true);
    assert.equal(notesCalls, 1);
    assert.equal(fileCalls, 1);

    // L'emploi du temps n'est injecté sur une page de cours que si la question le demande.
    assert.equal(lightCtxWin.EM_CONTEXT_CHAT.needsScheduleContext('La gestion de la pointe, explique-moi mieux cette notion.'), false);
    assert.equal(lightCtxWin.EM_CONTEXT_CHAT.needsScheduleContext("Qu'est-ce que j'ai demain matin ?"), true);
    assert.equal(lightCtxWin.EM_CONTEXT_CHAT.needsScheduleContext('Quand est mon examen ?'), true);
    const noSchedule = await lightCtxWin.EM_CONTEXT_CHAT.context({ includeBlocks: true, includeSchedule: false });
    assert.equal(noSchedule.blocks.some((b) => b.text === 'EDT'), false);
    assert.equal(full.blocks.some((b) => b.text === 'EDT'), true);
    assert.match(chatSrc, /pas de « Bonjour »/);
    assert.match(chatSrc, /context-chat-message-meta/);
  }

  // Client RAG local (js/rag-client.js) et câblage des portées dans les deux assistants
  {
    const ragWin = loadScript('js/rag-client.js', {
      EM_GEMINI: { geminiApiKey: async () => 'AIza-rag-test' },
      fetch: async (url, opts) => {
        if (url === '/api/rag/search') {
          const body = JSON.parse(opts.body);
          assert.equal(opts.headers['X-Gemini-Api-Key'], 'AIza-rag-test');
          assert.equal(body.scope, 'subject');
          assert.equal(body.slug, 'edp');
          return {
            ok: true,
            json: async () => ({
              mode: 'hybrid',
              results: [{
                sourceLabel: 'EDP — TD1_Sobolev (p. 2)',
                relPath: 'S7-2026-2027/EDP/TD1_Sobolev.pdf',
                subjectSlug: 'edp',
                docKind: 'td',
                page: 2,
                text: 'Inégalité de Poincaré.',
              }],
            }),
          };
        }
        return { ok: true, json: async () => ({ ready: true, indexedFiles: 10, totalChunks: 50, embeddedChunks: 50 }) };
      },
    }).window;

    const ragRes = await ragWin.EM_RAG.search({ query: 'Poincaré', scope: 'subject', slug: 'edp', topK: 5 });
    assert.equal(ragRes.mode, 'hybrid');
    assert.equal(ragRes.results.length, 1);
    const block = ragWin.EM_RAG.buildRagContextBlock(ragRes.results, 'EDP', ragRes.mode);
    assert.equal(block.type, 'text');
    assert.match(block.text, /\[Source 1\] EDP — TD1_Sobolev \(p\. 2\)/);
    assert.match(block.text, /Inégalité de Poincaré/);
    const compact = ragWin.EM_RAG.compactSources(ragRes.results);
    assert.equal(compact[0].index, 1);
    assert.equal(ragWin.EM_RAG.buildSourceHref(compact[0]), 'S7-2026-2027/EDP/TD1_Sobolev.pdf#page=2');

    const ctxChatSrc = fs.readFileSync('js/context-chat.js', 'utf8');
    assert.match(ctxChatSrc, /context-chat-rag-scope/);
    assert.match(ctxChatSrc, /window\.EM_RAG\.search/);
    const appAsstSrc = fs.readFileSync('js/app-assistant.js', 'utf8');
    assert.match(appAsstSrc, /ctx-rag-scope/);
    assert.match(appAsstSrc, /rag-embed-btn/);
  }

  // Assistant complet (micro + pièces jointes), tableaux Markdown et images locales cliquables dans les notes
  {
    const commonWin = loadScript('js/common.js').window;
    const imgHtml = commonWin.EM_COMMON.renderMarkdown('![Exo 1](S7-2026-2027/EDP/notes/assets/exo%201.png)');
    assert.match(imgHtml, /href="S7-2026-2027\/EDP\/notes\/assets\/exo%201\.png"/);
    assert.match(imgHtml, /<img class="md-inline-img" src="S7-2026-2027\/EDP\/notes\/assets\/exo%201\.png"/);
    const linkHtml = commonWin.EM_COMMON.renderMarkdown('[Sujet TD1](S7-2026-2027/EDP/TD1.pdf)');
    assert.match(linkHtml, /href="S7-2026-2027\/EDP\/TD1\.pdf"/);
    const badHtml = commonWin.EM_COMMON.renderMarkdown('![Bad](../secret.png)');
    assert.doesNotMatch(badHtml, /<img/);

    const asstHtml = fs.readFileSync('assistant.html', 'utf8');
    assert.match(asstHtml, /id="assistant-mic-btn"/);
    assert.match(asstHtml, /id="assistant-attach-btn"/);
    assert.match(asstHtml, /<script src="js\/context-chat\.js"><\/script>\s*<script src="js\/app-assistant\.js"><\/script>/);

    const editorSrc = fs.readFileSync('js/editor-enhanced.js', 'utf8');
    assert.match(editorSrc, /data-cmd="table"/);
    assert.match(editorSrc, /insertTable\(view\)/);
    assert.match(editorSrc, /uploadAndInsertImage\(view, file\)/);
  }

  // EV-02 : Recherche globale transversale (groupement, surlignage, exclusions et repli hors ligne)
  {
    const mockSubjects = [
      {
        slug: 'edp',
        name: 'Équations aux Dérivées Partielles',
        shortName: 'EDP',
        prof: 'Prof. Martin',
        color: '#4f6df5',
        excludedLibraryIds: ['cm-exclu'],
        excludedTdFiles: ['S7-2026-2027/EDP/TD/TD_exclu.pdf'],
        excludedCorrectionFiles: ['S7-2026-2027/EDP/Corr/Corr_exclu.pdf'],
        excludedComplementFiles: ['S7-2026-2027/EDP/Comp/Comp_exclu.pdf'],
        courses: [
          { id: 'cm1', title: 'Formulation variationnelle', type: 'cours', libraryFile: 'S7-2026-2027/EDP/Cours1_Variationnel.pdf' },
        ],
      },
      {
        slug: 'ro',
        name: 'Recherche Opérationnelle',
        shortName: 'RO',
        color: '#16a34a',
        courses: [{ id: 'c1', title: 'Dualité et Simplexe', type: 'cours' }],
      },
    ];
    const mockProgress = [
      { key: 'edp::cm1', slug: 'edp', courseId: 'cm1', resume: { text: 'Théorème de Lax-Milgram et lemme de Céa.' } },
    ];
    const mockLibrary = {
      edp: {
        tdStatements: [
          { label: 'TD 1 — Sobolev', file: 'S7-2026-2027/EDP/TD/TD1_Sobolev.pdf', kind: 'pdf' },
          { label: 'TD Exclu — Sobolev', file: 'S7-2026-2027/EDP/TD/TD_exclu.pdf', kind: 'pdf' },
        ],
        correctionStatements: [
          { label: 'Correction Sobolev', file: 'S7-2026-2027/EDP/Corr/Corr1_Sobolev.pdf', kind: 'pdf' },
          { label: 'Correction exclue Sobolev', file: 'S7-2026-2027/EDP/Corr/Corr_exclu.pdf', kind: 'pdf' },
        ],
        complements: [
          { label: 'Complément Sobolev', file: 'S7-2026-2027/EDP/Comp/Comp1_Sobolev.pdf', kind: 'pdf' },
          { label: 'Complément exclu Sobolev', file: 'S7-2026-2027/EDP/Comp/Comp_exclu.pdf', kind: 'pdf' },
        ],
      },
    };

    const searchWin = loadScript('js/global-search.js', {
      location: { protocol: 'http:', search: '' },
      EM_COMMON: {
        escapeHtml: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        fileKindFromExt: (p) => (p.endsWith('.pdf') ? 'pdf' : 'other'),
      },
      EM_DB: {
        getAllSubjects: async () => mockSubjects,
        getSubjectLibrary: (slug) => mockLibrary[slug] || {},
        DB: { getAll: async () => mockProgress },
      },
      fetch: async () => { throw new Error('offline'); },
    }).window;

    // Surlignage insensible aux accents + échappement XSS + mots vides ignorés + début de mot uniquement
    const hi = searchWin.EM_SEARCH.highlightText('Théorème <script> de Lax-Milgram', 'theoreme lax');
    assert.match(hi, /<mark class="gs-mark">Théorème<\/mark>/);
    assert.match(hi, /<mark class="gs-mark">Lax<\/mark>/);
    assert.match(hi, /&lt;script&gt;/);

    const hiStop = searchWin.EM_SEARCH.highlightText('2.Modèles de probabilités : Fonction de densité f(x)', 'fonction de densité');
    assert.match(hiStop, /2\.Modèles de probabilités/); // ni "dè" dans Modèles ni "de" isolé ne sont surlignés
    assert.match(hiStop, /<mark class="gs-mark">Fonction de densité<\/mark>/); // l'expression complète est surlignée d'un seul bloc

    const gsSrc = fs.readFileSync('js/global-search.js', 'utf8');
    assert.match(gsSrc, /id="gs-close"/);
    assert.match(gsSrc, /new AbortController\(\)/);

    // Groupement par matière puis par type (subject < course < note < resume < support)
    const grouped = searchWin.EM_SEARCH.groupResultsBySubject([
      { subjectSlug: 'edp', subjectName: 'EDP', type: 'support', title: 'TD1', score: 20 },
      { subjectSlug: 'ro', subjectName: 'RO', type: 'course', title: 'Simplexe', score: 90 },
      { subjectSlug: 'edp', subjectName: 'EDP', type: 'note', title: 'Note 1', score: 50 },
      { subjectSlug: 'edp', subjectName: 'EDP', type: 'course', title: 'Cours 1', score: 40 },
    ]);
    assert.equal(grouped.length, 2);
    assert.equal(grouped[0].subjectSlug, 'ro');
    assert.deepEqual(grouped[1].items.map((i) => i.type), ['course', 'note', 'support']);

    // Repli hors ligne + respect strict des exclusions de bibliothèque
    const sobolevRes = await searchWin.EM_SEARCH.search('sobolev');
    assert.equal(sobolevRes.offline, true);
    assert.deepEqual(
      sobolevRes.results.map((r) => r.file).sort(),
      [
        'S7-2026-2027/EDP/Comp/Comp1_Sobolev.pdf',
        'S7-2026-2027/EDP/Corr/Corr1_Sobolev.pdf',
        'S7-2026-2027/EDP/TD/TD1_Sobolev.pdf',
      ]
    );

    const resumeRes = await searchWin.EM_SEARCH.search('lemme de cea');
    assert.equal(resumeRes.total, 1);
    assert.equal(resumeRes.results[0].type, 'resume');
    assert.equal(resumeRes.results[0].url, 'cours.html?slug=edp&id=cm1&tab=resume');

    // Vérification de l'intégration sur les 6 pages principales et app-cours.js
    for (const page of ['index.html', 'matiere.html', 'cours.html', 'planning.html', 'assistant.html', 'matiere-nouvelle.html']) {
      const html = fs.readFileSync(page, 'utf8');
      assert.match(html, /<script src="js\/global-search\.js"><\/script>/, `${page} doit charger js/global-search.js`);
    }
    const commonSrc = fs.readFileSync('js/common.js', 'utf8');
    assert.match(commonSrc, /id="global-search-trigger"/);
    const appCoursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
    assert.match(appCoursSrc, /preferredNoteName/);
    assert.match(appCoursSrc, /url\.searchParams\.get\("note"\)/);
  }

  // EV-05 : Indicateur d'état du serveur local (connexion / hors ligne / reprise synchro)
  {
    let serverUp = false;
    let pushedCount = 0;
    const emittedEvents = [];
    const statusCtx = loadScript('js/db.js', {
      CustomEvent: function CustomEvent(type, init) {
        this.type = type;
        this.detail = init?.detail;
      },
      document: {
        dispatchEvent: (ev) => { emittedEvents.push(ev); },
      },
      fetch: async (url, opts = {}) => {
        if (!serverUp) throw new Error('ECONNREFUSED');
        if (opts.method === 'POST' && url === '/api/state') {
          pushedCount++;
          return { ok: true, status: 204 };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    }).window;

    // 1. Démarrage hors ligne : ne bloque pas, passe en état offline
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(statusCtx.EM_DB.getServerStatus().state, 'offline');
    assert.equal(statusCtx.EM_DB.getServerStatus().pendingSync, false);

    // 2. Écriture locale alors que le serveur est arrêté : réussit en IndexedDB + marque pendingSync
    await statusCtx.EM_DB.DB.put('settings', { key: 'theme', value: 'dark' });
    const afterOfflineWrite = statusCtx.EM_DB.getServerStatus();
    assert.equal(afterOfflineWrite.state, 'offline');
    assert.equal(afterOfflineWrite.pendingSync, true);

    // 3. Retour du serveur : checkServerConnection repasse online et resynchronise les données en attente
    serverUp = true;
    const reconnected = await statusCtx.EM_DB.checkServerConnection({ syncIfPending: true });
    assert.equal(reconnected, true);
    assert.equal(pushedCount, 1);
    const afterReconnect = statusCtx.EM_DB.getServerStatus();
    assert.equal(afterReconnect.state, 'online');
    assert.equal(afterReconnect.pendingSync, false);
    assert.ok(emittedEvents.some((e) => e.type === 'em:serverstatus' && e.detail.state === 'offline'));
    assert.ok(emittedEvents.some((e) => e.type === 'em:serverstatus' && e.detail.state === 'online'));

    // 4. Vérification UI et CSS (indicateur discret + lisibilité fenêtre étroite)
    const commonSrc = fs.readFileSync('js/common.js', 'utf8');
    assert.match(commonSrc, /id="server-status-pill"/);
    assert.match(commonSrc, /em:serverstatus/);
    assert.match(commonSrc, /removeEventListener\("em:serverstatus"/);
    assert.match(commonSrc, /aria-label="\$\{item\.label\}" title="\$\{item\.label\}"/);
    const readCssBundle = (entryPath = 'css/style.css') => {
      const entry = fs.readFileSync(entryPath, 'utf8');
      const imports = [...entry.matchAll(/@import\s+url\(["']([^"']+)["']\);/g)].map((m) => m[1]);
      return [entry, ...imports.map((rel) => fs.readFileSync(path.join(path.dirname(entryPath), rel), 'utf8'))].join('\n');
    };
    const cssSrc = readCssBundle('css/style.css');
    assert.match(cssSrc, /\.server-status-pill\.is-offline/);
    assert.match(cssSrc, /@media \(max-width: 760px\)/);
    assert.match(commonSrc, /id="sidebar-semester-switcher"/);
    assert.match(cssSrc, /@media \(max-width: 540px\) \{[\s\S]*?\.app-topbar > \.semester-switcher \{\s*display: none;[\s\S]*?\.sidebar-semester-row \{[\s\S]*?display: flex;[\s\S]*?\.app-shell \{\s*padding-top: 56px;/);
    assert.match(cssSrc, /\.edt-scroll-wrap \{[\s\S]*?overflow-x:\s*auto;/);
    assert.match(cssSrc, /table\.edt \{[\s\S]*?min-width:\s*720px;/);
    assert.match(cssSrc, /\.edt-entry \{[\s\S]*?overflow-wrap:\s*anywhere;/);
    const planningHtml = fs.readFileSync('planning.html', 'utf8');
    assert.match(planningHtml, /id="week-range"[\s\S]*?<div class="edt-scroll-wrap">\s*<table class="edt" id="edt-table"><\/table>/);
    // Vérifie que les états repliés desktop ne laissent pas un décalage horizontal fantôme sous 980px
    const mobileBlockMatch = cssSrc.match(/@media \(max-width: 980px\) \{[\s\S]*?#sidebar-mount\.has-subject-panel\.subject-panel-collapsed[\s\S]*?width:\s*0;/);
    assert.ok(mobileBlockMatch, 'le bloc @media (max-width: 980px) doit remettre #sidebar-mount à width: 0 même avec subject-panel-collapsed');
    const desktopCollapsedMatch = cssSrc.match(/@media \(min-width: 981px\) \{[\s\S]*?\.subject-panel-collapsed \.subject-sidebar \{ display: none !important; \}/);
    assert.ok(desktopCollapsedMatch, 'subject-panel-collapsed ne doit masquer .subject-sidebar que sur desktop (>= 981px)');
  }

  // TECH-01 : Synchronisation granulaire SQLite (/api/state/item, /delete, /batch) & uploadAttachment
  {
    const calls = [];
    const granCtx = loadScript('js/db.js', {
      fetch: async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
        if (url === '/api/state' && (!opts.method || opts.method === 'GET')) {
          return { ok: true, status: 200, json: async () => ({}) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    }).window;

    await granCtx.EM_DB.DB.put('settings', { key: 'k1', value: 'v1' });
    await granCtx.EM_DB.DB.delete('settings', 'k1');
    await granCtx.EM_DB.DB.batch([{ store: 'settings', value: { key: 'k2', value: 'v2' } }]);

    const postUrls = calls.filter((c) => c.method === 'POST').map((c) => c.url);
    assert.deepEqual(postUrls, ['/api/state/item', '/api/state/delete', '/api/state/batch']);
    assert.equal(typeof granCtx.EM_DB.uploadAttachment, 'function');
  }

  // EV-04 : Export imprimable / PDF & Markdown autonome des notes et résumés avec KaTeX
  {
    const printListeners = new Map();
    let printCalled = 0;
    let clickedAnchor = null;
    let revokedUrl = null;
    const fakeDoc = {
      title: 'EducMaths — Cours',
      body: {
        dataset: {},
        appendChild: (el) => { clickedAnchor = el; },
      },
      createElement: () => ({
        style: {},
        click() { this.clicked = true; },
        remove() { this.removed = true; },
      }),
    };
    const exportCtx = loadScript('js/export-doc.js', {
      document: fakeDoc,
      Blob: class FakeBlob {
        constructor(parts, opts) { this.parts = parts; this.opts = opts; }
      },
      URL: {
        createObjectURL: () => 'blob:mock-md',
        revokeObjectURL: (u) => { revokedUrl = u; },
      },
      setTimeout: (fn) => { fn(); return 1; },
      print: () => { printCalled += 1; },
      addEventListener: (ev, fn) => { printListeners.set(ev, fn); },
      removeEventListener: (ev, fn) => { if (printListeners.get(ev) === fn) printListeners.delete(ev); },
    }).window;

    // 1. Noms de fichiers sécurisés
    assert.equal(
      exportCtx.EM_EXPORT.buildExportFilename({
        subjectName: 'Analyse / EDP',
        courseTitle: 'Chapitre 1: Convergence?',
        docTitle: 'Théorème <central>',
        kind: 'note',
        ext: 'md',
      }),
      'Analyse EDP - Chapitre 1 Convergence - Théorème central.md'
    );
    assert.equal(
      exportCtx.EM_EXPORT.buildExportFilename({
        subjectName: 'Probabilités',
        courseTitle: 'Martingales',
        kind: 'resume',
        ext: 'md',
      }),
      'Probabilités - Martingales - Résumé.md'
    );
    assert.equal(
      exportCtx.EM_EXPORT.buildExportFilename({
        subjectName: 'Algèbre',
        courseTitle: 'Réduction',
        docTitle: 'Réduction',
        kind: 'note',
        ext: '',
      }),
      'Algèbre - Réduction'
    );

    // 2. Markdown autonome avec formules KaTeX intactes
    const md = exportCtx.EM_EXPORT.buildStandaloneMarkdown({
      kind: 'resume',
      subjectName: 'Analyse',
      courseTitle: 'Séries de Fourier',
      content: '## Formule\n\n$$c_n(f) = \\frac{1}{2\\pi} \\int_0^{2\\pi} f(t)e^{-int}\\,dt$$',
      exportedAt: '2026-12-17T12:00:00Z',
    });
    assert.match(md, /^# Résumé — Séries de Fourier\n/);
    assert.match(md, /\*\*Matière :\*\* Analyse/);
    assert.match(md, /\$\$c_n\(f\)/);

    // 3. Échappement HTML de l'en-tête d'impression
    const headerHtml = exportCtx.EM_EXPORT.buildPrintHeaderHtml({
      kind: 'note',
      subjectName: '<Maths & Co>',
      courseTitle: 'Cours "1"',
      docTitle: '<script>x</script>',
      exportedAt: '2026-12-17T12:00:00Z',
    });
    assert.ok(!headerHtml.includes('<script>'));
    assert.match(headerHtml, /&lt;script&gt;x&lt;\/script&gt;/);
    assert.match(headerHtml, /Note de cours/);

    // 4. Téléchargement .md autonome
    const dl = exportCtx.EM_EXPORT.downloadMarkdown({ filename: 'test.md', markdown: md });
    assert.equal(dl.downloaded, true);
    assert.equal(clickedAnchor.download, 'test.md');
    assert.equal(clickedAnchor.clicked, true);
    assert.equal(clickedAnchor.removed, true);
    assert.equal(revokedUrl, 'blob:mock-md');

    // 5. Refus d'imprimer un contenu vide
    const emptyRes = exportCtx.EM_EXPORT.triggerPrint({ target: 'note', markdown: '   ' });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.reason, 'empty');
    assert.equal(printCalled, 0);

    // 6. Impression complète + restauration après afterprint
    let previewCalled = 0;
    let editRestored = 0;
    const headerEl = { innerHTML: '' };
    const session = exportCtx.EM_EXPORT.triggerPrint({
      target: 'resume',
      headerEl,
      markdown: 'Théorème : $\\int_a^b f(x)\\,dx$.',
      subjectName: 'Analyse',
      courseTitle: 'Intégration',
      ensurePreview: () => { previewCalled += 1; },
      restoreEdit: () => { editRestored += 1; },
    });
    assert.equal(session.ok, true);
    assert.equal(previewCalled, 1);
    assert.equal(printCalled, 1);
    assert.equal(fakeDoc.body.dataset.printTarget, 'resume');
    assert.equal(fakeDoc.title, 'Analyse - Intégration - Résumé');
    assert.match(headerEl.innerHTML, /Résumé de cours/);
    assert.equal(editRestored, 0);

    // Simuler afterprint -> restauration complète
    const afterPrintFn = printListeners.get('afterprint');
    assert.equal(typeof afterPrintFn, 'function');
    afterPrintFn();
    assert.equal(fakeDoc.body.dataset.printTarget, undefined);
    assert.equal(fakeDoc.title, 'EducMaths — Cours');
    assert.equal(editRestored, 1);

    // 7. Vérification intégration HTML / CSS / JS
    const coursHtml = fs.readFileSync('cours.html', 'utf8');
    assert.match(coursHtml, /src="js\/export-doc\.js"/);
    assert.match(coursHtml, /id="print-note-btn"/);
    assert.match(coursHtml, /id="export-note-md-btn"/);
    assert.match(coursHtml, /id="print-resume-btn"/);
    assert.match(coursHtml, /id="export-resume-md-btn"/);
    assert.match(coursHtml, /id="note-print-header"/);
    assert.match(coursHtml, /id="resume-print-header"/);

    const readCssBundle = (entryPath = 'css/style.css') => {
      const entry = fs.readFileSync(entryPath, 'utf8');
      const imports = [...entry.matchAll(/@import\s+url\(["']([^"']+)["']\);/g)].map((m) => m[1]);
      return [entry, ...imports.map((rel) => fs.readFileSync(path.join(path.dirname(entryPath), rel), 'utf8'))].join('\n');
    };
    const cssSrc = readCssBundle('css/style.css');
    assert.match(cssSrc, /@media print/);
    assert.match(cssSrc, /color-scheme:\s*light !important/);
    assert.match(cssSrc, /body\[data-print-target="note"\]/);
    assert.match(cssSrc, /body\[data-print-target="resume"\]/);
    assert.match(cssSrc, /\.markdown-body \.katex-display/);
  }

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
    assert.match(appCoursSrc, /function initAiModelTooltips\(/);
    assert.match(appCoursSrc, /Modèle actif :/);
    assert.match(appCoursSrc, /STYLE_EXAMPLE_MAX_CHARS\s*=\s*2500/);
    assert.match(appCoursSrc, /STYLE_EXAMPLES_TOTAL_MAX_CHARS\s*=\s*5000/);
    assert.match(appCoursSrc, /\[EducMaths IA\] Mise en forme bloc/);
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

  // EV-09 : Architecture multi-semestres et gestion des cycles / années (S7 -> S8...)
  {
    const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
    const storeKeys = {
      subjects: 'slug', progress: 'key', settings: 'key',
      tds: 'id', tests: 'id', attempts: 'id', chat: 'id', schedule: 'id', viewer_transfer: 'id',
    };
    const memory = Object.fromEntries(Object.keys(storeKeys).map((s) => [s, new Map()]));
    memory.settings.set('semestre_start', { key: 'semestre_start', value: '2026-09-10' });
    memory.subjects.set('edp', { slug: 'edp', name: 'EDP S7', shortName: 'EDP', courses: [{ id: 'cm1', title: 'Cours 1' }] });
    memory.schedule.set('current', { id: 'current', weeks: [{ week_index: 0, slots: [{ time: '8h30 à 10h15', entries: { Lun: ['EDP CM1'] } }] }] });

    const sandbox = loadScript('js/db.js', {
      fetch: async () => ({ ok: false }),
      SUBJECTS_SEED: { subjects: [{ slug: 'edp', name: 'EDP S7', courses: [] }, { slug: 'bifurcation', name: 'Bifurcation', courses: [] }] },
      EDT_WEEKS: [{ week_index: 0, slots: [] }],
    });
    const db = sandbox.EM_DB.DB;
    db.get = async (store, key) => clone(memory[store]?.get(key) || null);
    db.getAll = async (store) => [...(memory[store]?.values() || [])].map(clone);
    db.put = async (store, value) => memory[store].set(value[storeKeys[store]], clone(value));
    db.delete = async (store, key) => memory[store].delete(key);
    db.batch = async (changes) => {
      for (const c of changes) {
        if (c.delete) await db.delete(c.store, c.key);
        else await db.put(c.store, c.value);
      }
    };
    vm.runInNewContext(fs.readFileSync('js/workspace-config.js', 'utf8'), sandbox, { filename: 'js/workspace-config.js' });

    await sandbox.EM_WORKSPACE.ensureInitialized();
    const sems0 = await sandbox.EM_WORKSPACE.getSemesters();
    assert.equal(sems0.length, 1);
    assert.equal(sems0[0].id, 's7-2026-2027');
    assert.equal(sems0[0].startDate, '2026-09-10');

    // Création de S8 en archivant S7, avec matière initiale dont le nom de base collisionnerait sinon
    const created = await sandbox.EM_WORKSPACE.createSemester({
      code: 'S8',
      label: 'Semestre 8',
      cycle: '2A',
      academicYear: '2026-2027',
      startDate: '2027-01-20',
      libraryDir: 'S8-2026-2027',
      archivePrevious: true,
      initialSubjects: [{ slug: 'edp', name: 'EDP Avancées S8', shortName: 'EDP S8', color: '#0ea5a3' }],
      activate: true,
    });
    assert.equal(created.semester.code, 'S8');
    assert.equal(created.semester.libraryDir, 'S8-2026-2027');
    assert.equal(created.createdSubjects.length, 1);
    assert.notEqual(created.createdSubjects[0].slug, 'edp');

    // Isolation stricte : S8 ne voit ni SUBJECTS_SEED (bifurcation) ni l'EDT S7
    const s8Subjects = await sandbox.EM_DB.getAllSubjects();
    assert.deepStrictEqual(s8Subjects.map((s) => s.name), ['EDP Avancées S8']);
    const s8Weeks = await sandbox.EM_DB.getScheduleWeeks();
    assert.deepStrictEqual(s8Weeks, []);

    // Retour sur l'archive S7 : les données et l'EDT historiques sont intacts
    await sandbox.EM_WORKSPACE.switchSemester('s7-2026-2027', { syncLibrary: false });
    const s7Active = await sandbox.EM_WORKSPACE.getActiveSemester();
    assert.equal(s7Active.archived, true);
    const s7Subjects = await sandbox.EM_DB.getAllSubjects();
    assert.ok(s7Subjects.some((s) => s.slug === 'edp' && s.name === 'EDP S7'));
    const s7Weeks = await sandbox.EM_DB.getScheduleWeeks();
    assert.equal(s7Weeks.length, 1);
  }

  // Un nouveau poste ne doit ni hériter du profil ECC ni charger S7 avant sa configuration.
  {
    const storedSettings = {};
    const setupCtx = loadScript('js/workspace-config.js', {
      EM_DB: {
        getSetting: async (key, fallback) => Object.prototype.hasOwnProperty.call(storedSettings, key)
          ? storedSettings[key]
          : fallback,
        setSettings: async (entries) => Object.assign(storedSettings, entries),
      },
    });
    await setupCtx.EM_WORKSPACE.ensureInitialized();
    const semester = await setupCtx.EM_WORKSPACE.getActiveSemester();
    const profile = await setupCtx.EM_WORKSPACE.getProfile();
    assert.equal(semester.id, 'workspace-a-configurer');
    assert.equal(semester.libraryDir, 'Cours');
    assert.equal(profile.id, 'generique');
    assert.equal(await setupCtx.EM_WORKSPACE.isInitialSetupComplete(), false);
    await setupCtx.EM_WORKSPACE.completeInitialSetup();
    assert.equal(await setupCtx.EM_WORKSPACE.isInitialSetupComplete(), true);
    assert.equal(storedSettings.workspaceSetupComplete, true);
  }

  // EV-10 : Plateforme modulaire multi-niveaux & multi-établissements (profils, packs, EDT CSV/ICS)
  {
    const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
    const storeKeys = {
      subjects: 'slug', progress: 'key', settings: 'key',
      tds: 'id', tests: 'id', attempts: 'id', chat: 'id', schedule: 'id', viewer_transfer: 'id',
    };
    const memory = Object.fromEntries(Object.keys(storeKeys).map((s) => [s, new Map()]));
    const sandbox = loadScript('js/db.js', {
      fetch: async () => ({ ok: false }),
      SUBJECTS_SEED: { subjects: [{ slug: 'bifurcation', name: 'Bifurcation ECC', courses: [] }] },
    });
    const db = sandbox.EM_DB.DB;
    db.get = async (store, key) => clone(memory[store]?.get(key) || null);
    db.getAll = async (store) => [...(memory[store]?.values() || [])].map(clone);
    db.put = async (store, value) => memory[store].set(value[storeKeys[store]], clone(value));
    db.delete = async (store, key) => memory[store].delete(key);
    db.batch = async (changes) => {
      for (const c of changes) {
        if (c.delete) await db.delete(c.store, c.key);
        else await db.put(c.store, c.value);
      }
    };
    vm.runInNewContext(fs.readFileSync('js/workspace-config.js', 'utf8'), sandbox, { filename: 'js/workspace-config.js' });
    vm.runInNewContext(fs.readFileSync('js/edt-import.js', 'utf8'), sandbox, { filename: 'js/edt-import.js' });

    await sandbox.EM_WORKSPACE.applyPreset('universite-licence-master', { createSubjectsIfEmpty: true });
    await sandbox.EM_WORKSPACE.saveProfile({
      studentName: 'Utilisateur Privé',
      institution: 'Université de Lyon',
      institutionShort: 'Lyon 1',
      level: 'Licence 3',
      track: 'Mathématiques',
    });

    // Prompt IA dynamique : aucune mention codée en dur d'un autre établissement ou de S7
    const prof = await sandbox.EM_WORKSPACE.getProfile();
    const sem = await sandbox.EM_WORKSPACE.getActiveSemester();
    const intro = sandbox.EM_WORKSPACE.buildAiSystemIntro('assistant', {
      profile: prof,
      semester: { ...sem, code: 'L3-S5', label: 'Semestre 5' },
      subjects: [{ name: 'Topologie' }],
    });
    assert.ok(intro.includes('Université de Lyon'));
    assert.ok(!/Centrale|Casablanca|\bS7\b/i.test(intro));

    // Export pack : zéro donnée personnelle ni clé API
    const pack = await sandbox.EM_WORKSPACE.exportProfilePack({ includeActiveSemesterTemplate: true });
    assert.equal(pack._format, 'educmaths-profile-pack');
    assert.equal(pack.profile.studentName, undefined);
    const packJson = JSON.stringify(pack);
    assert.ok(!packJson.includes('Utilisateur Privé'));
    assert.ok(!packJson.includes('api_key'));

    // Réimport d'un pack contenant par erreur un champ sensible -> assaini
    const dirtyPack = clone(pack);
    dirtyPack.profile.studentName = 'FUITE';
    dirtyPack.profile.gemini_api_key = 'AIzaSECRET';
    const imported = await sandbox.EM_WORKSPACE.importProfilePack(dirtyPack);
    assert.notEqual(imported.profile.studentName, 'FUITE');
    assert.equal(imported.profile.gemini_api_key, undefined);

    // Filtrage EDT dynamique par groupe
    const filteredTd = sandbox.EM_WORKSPACE.filterScheduleEntries(
      ['CM Analyse', 'TD A - Topologie', 'TD B - Topologie'],
      { td: 'B' },
      prof,
    );
    assert.deepStrictEqual(filteredTd, ['CM Analyse', 'TD B - Topologie']);

    // Parseurs EDT modulaires : CSV + ICS + mode générique conservant CR1/DR2
    const csvRes = sandbox.EM_EDT_IMPORT.parseCsvToWeeks(
      'Date;Debut;Fin;Matiere;Salle;Groupe\n2027-02-01;08:30;10:30;Topologie CM1;Amphi A;\n2027-02-02;14:00;16:00;Algebre TD;B12;TD B',
      { profile: prof },
    );
    assert.equal(csvRes.weeks.length, 1);
    assert.equal(csvRes.detectedStartDate, '2027-02-01');
    assert.ok(csvRes.weeks[0].slots[0].entries.Lun[0].includes('Topologie CM1'));

    const icsRes = sandbox.EM_EDT_IMPORT.parseIcsToWeeks(
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20270203T090000\r\nDTEND:20270203T110000\r\nSUMMARY:CR1 - Probabilités\r\n avancées\r\nLOCATION:Salle 204\r\nEND:VEVENT\r\nEND:VCALENDAR',
      { profile: prof },
    );
    assert.equal(icsRes.weeks.length, 1);
    assert.ok(icsRes.weeks[0].slots[0].entries.Mer[0].includes('CR1 - Probabilités avancées'));

    const genericSheetWeeks = sandbox.EM_EDT_IMPORT.buildWeeksFromSheets([
      {
        name: 'Semaine 1',
        grid: {
          1: { 2: 'Lundi', 3: 'Mardi', 4: 'Mercredi' },
          2: { 2: '01/02', 3: '02/02', 4: '03/02' },
          3: { 1: '8h30 à 10h30', 2: 'CR1 - Cours générique', 3: 'DR2 - Séminaire' },
        },
      },
    ], { profile: prof });
    assert.deepStrictEqual(genericSheetWeeks[0].slots[0].entries.Lun, ['CR1 - Cours générique']);
    assert.deepStrictEqual(genericSheetWeeks[0].slots[0].entries.Mar, ['DR2 - Séminaire']);

    // Validation des chemins multi-semestres dans common.js (lecteur natif en priorité, lecteur.html en repli)
    const commonWin = loadScript('js/common.js').window;
    assert.ok(commonWin.EM_COMMON.renderMarkdown('[Cours S8](S8-2026-2027/Algebre/cours.pdf)').includes('href="S8-2026-2027/Algebre/cours.pdf"'));
    assert.ok(commonWin.EM_COMMON.renderMarkdown('![Schema](S7-2026-2027/EDP/notes/assets/fig%201.png)').includes('href="S7-2026-2027/EDP/notes/assets/fig%201.png"'));
    assert.ok(commonWin.EM_COMMON.renderMarkdown('[Doc](S8-2026-2027/Algebre/fiche.docx)').includes('lecteur.html?src=S8-2026-2027%2FAlgebre%2Ffiche.docx'));
    assert.doesNotMatch(commonWin.EM_COMMON.renderMarkdown('![Bad](data/state.json)'), /<img/);
    assert.doesNotMatch(commonWin.EM_COMMON.renderMarkdown('![Bad](js/db.js)'), /<img/);
    assert.ok(commonWin.EM_COMMON.renderMarkdown('[Ext](https://example.com/cours.pdf)').includes('href="https://example.com/cours.pdf"'));
  }

  // Gestion des fichiers officiels supprimés du disque : détachement + détection + remplacement / acquittement
  {
    const dbSrc = fs.readFileSync('js/db.js', 'utf8');
    const missingCtx = loadScript('js/db.js', {
      COURSE_LIBRARY: {
        bifurcation: {
          name: 'Bifurcation',
          chapters: [],
        },
      },
      fetch: async (url, opts = {}) => {
        if (url === '/api/state' && (!opts.method || opts.method === 'GET')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              subjects: [
                {
                  slug: 'bifurcation',
                  name: 'Bifurcation',
                  shortName: 'Bifurcation',
                  sourceFolder: 'bifurcation',
                  courses: [
                    {
                      id: 'doc-flambage',
                      title: 'Flambage par Abaqus',
                      type: 'cours',
                      libraryFile: 'S7-2026-2027/bifurcation/Flambage_par_Abaqus_ECC_S7_2025.pdf',
                      libraryKind: 'pdf',
                    },
                  ],
                },
              ],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    }).window;

    await missingCtx.EM_DB.syncLibrary();
    const afterMissing = await missingCtx.EM_DB.getSubject('bifurcation');
    const c1 = afterMissing.courses.find((c) => c.id === 'doc-flambage');
    assert.equal(c1.libraryFile, undefined);
    assert.equal(c1.missingLibraryFile, 'S7-2026-2027/bifurcation/Flambage_par_Abaqus_ECC_S7_2025.pdf');
    assert.equal((await missingCtx.EM_DB.listMissingLibraryCourses()).length, 1);

    await missingCtx.EM_DB.replaceCourseLibraryFile('bifurcation', 'doc-flambage', {
      file: 'data/attachments/bifurcation/doc-flambage/nouveau.pdf',
      kind: 'pdf',
    });
    assert.equal((await missingCtx.EM_DB.listMissingLibraryCourses()).length, 0);
    const afterReplace = await missingCtx.EM_DB.getSubject('bifurcation');
    assert.equal(afterReplace.courses[0].libraryFile, 'data/attachments/bifurcation/doc-flambage/nouveau.pdf');

    // Vérifie que dismissMissingLibraryFile nettoie l'avertissement
    afterReplace.courses[0].missingLibraryFile = 'S7-2026-2027/bifurcation/ancien.pdf';
    delete afterReplace.courses[0].libraryFile;
    await missingCtx.EM_DB.saveSubject(afterReplace);
    assert.equal((await missingCtx.EM_DB.listMissingLibraryCourses()).length, 1);
    await missingCtx.EM_DB.dismissMissingLibraryFile('bifurcation', 'doc-flambage');
    assert.equal((await missingCtx.EM_DB.listMissingLibraryCourses()).length, 0);
    assert.match(dbSrc, /course\.missingLibraryFile = course\.libraryFile/);
  }

  // Vérifie que fetchLibraryFileBlock rejette les erreurs HTTP / réponses HTML
  {
    const commonSrc = fs.readFileSync('js/common.js', 'utf8');
    const coursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
    assert.match(commonSrc, /if \(!res\.ok\) return null;/);
    assert.match(commonSrc, /text\\\/html/);
    assert.match(coursSrc, /if \(!res\.ok\) return null;/);
    assert.match(coursSrc, /text\\\/html/);
    const geminiSrc = fs.readFileSync('js/ai-gemini.js', 'utf8');
    assert.match(geminiSrc, /empty, corrupted, or malformed/);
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

  // Test migration d'une sauvegarde legacy (main) vers l'espace multi-semestres actif
  {
    const dbWin = loadScript('js/db.js').window;
    const existingSettings = new Map([
      ['semesters', { key: 'semesters', value: [{ id: 'workspace-a-configurer', code: 'S7' }] }],
      ['activeSemesterId', { key: 'activeSemesterId', value: 'workspace-a-configurer' }],
      ['workspaceProfile', { key: 'workspaceProfile', value: { id: 'ecc-ingenieur' } }],
      ['workspaceSetupComplete', { key: 'workspaceSetupComplete', value: true }],
    ]);
    const legacyDump = {
      _app: 'educmaths',
      _version: 4,
      exportedAt: '2026-12-20T06:21:55.990Z',
      stores: {
        subjects: [{ slug: 'edp', name: 'EDP', color: '#0ea5a3', courses: [] }],
        schedule: [{ id: 'current', weeks: [{ week: 1 }] }],
        settings: [{ key: 'mon_groupe_td', value: '2' }],
      },
    };
    const migrated = dbWin.EM_DB.normalizeBackupDumpForWorkspace(legacyDump, existingSettings, 'workspace-a-configurer');
    assert.equal(migrated.stores.subjects[0].semesterId, 'workspace-a-configurer');
    assert.equal(migrated.stores.schedule[0].id, 'semester::workspace-a-configurer');
    assert.equal(migrated.stores.schedule[0].semesterId, 'workspace-a-configurer');
    const migratedKeys = new Set(migrated.stores.settings.map((s) => s.key));
    assert.ok(migratedKeys.has('semesters'));
    assert.ok(migratedKeys.has('activeSemesterId'));
    assert.ok(migratedKeys.has('workspaceProfile'));
    assert.ok(migratedKeys.has('workspaceSetupComplete'));
    assert.ok(migratedKeys.has('mon_groupe_td'));
  }

  console.log('critical tests passed');
})();
