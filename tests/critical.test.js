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

// 1) Slugification and HTML escaping must stay safe
const common = loadScript('js/common.js').window;
assert.equal(common.EM_COMMON.slugify('École Centrale'), 'ecole-centrale');
assert.equal(common.EM_COMMON.escapeHtml('<script>hi</script> & "quotes"'), '&lt;script&gt;hi&lt;/script&gt; &amp; &quot;quotes&quot;');
assert.equal(common.EM_COMMON.firstUnusedColor(['#4f6df5', '#0ea5a3'], ['#4F6DF5']), '#0ea5a3');
assert.equal(common.EM_COMMON.firstUnusedColor(['#4f6df5', '#0ea5a3'], ['#4F6DF5', '#0EA5A3']), '#4f6df5');

// 1b) Aperçu des notes : l'italique *...* ne doit jamais être confondu avec le produit "*",
// les macros LaTeX que l'éditeur insère hors $...$ (->) doivent être rendues, et le bloc $$ multi-lignes aussi
const md = common.EM_COMMON.renderMarkdown;
assert.strictEqual(md('Un *mot important* ici, **gras** et ***les deux***'), '<p>Un <em>mot important</em> ici, <strong>gras</strong> et <strong><em>les deux</em></strong></p>');
assert.strictEqual(md('2 * 3 * 4, a*b*c et 3*x + 2*y'), '<p>2 * 3 * 4, a*b*c et 3*x + 2*y</p>');
assert.strictEqual(md('*Rappel* : $f*g$ et \\(a*b*c\\)'), '<p><em>Rappel</em> : $f*g$ et \\(a*b*c\\)</p>');
assert.strictEqual(md('* item avec *italique*'), '<ul><li>item avec <em>italique</em></li></ul>');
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

const providerCtx = loadScript('js/ai-providers.js', {
  EM_DB: fakeDb,
  EM_CLAUDE: { callClaude: async () => ({ text: 'claude' }) },
  EM_GEMINI: { callGemini: async () => ({ text: 'gemini' }) },
  EM_MISTRAL: { callMistral: async () => ({ text: 'mistral' }) },
}).window;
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
  listeners.click();
  recognizer.onresult({ results: [[{ transcript: 'avec un exemple' }]] });
  voice.stop();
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

  console.log('critical tests passed');
})();
