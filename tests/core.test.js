const { fs, assert, loadScript } = require('./helpers');

async function run() {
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

// Blocs pliables : images autonomes et tableaux Markdown
const imgBlockHtml = md('![Schéma Shannon](S7-2026-2027/EDP/notes/assets/shannon.png)');
assert.match(imgBlockHtml, /<details class="md-collapsible md-collapsible-image" open>/);
assert.match(imgBlockHtml, /Image · Schéma Shannon/);
assert.match(imgBlockHtml, /<img class="md-inline-img" src="S7-2026-2027\/EDP\/notes\/assets\/shannon\.png"/);
assert.doesNotMatch(md('![Bad](../secret.png)'), /md-collapsible-image/);
const tableBlockHtml = md('| Col A | Col B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |');
assert.match(tableBlockHtml, /<details class="md-collapsible md-collapsible-table" open>/);
assert.match(tableBlockHtml, /Tableau · 2 col\. × 2 lignes/);
assert.match(tableBlockHtml, /<table><thead><tr><th>Col A<\/th><th>Col B<\/th><\/tr><\/thead>/);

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
  const fcSrc = fs.readFileSync('js/cours-flashcards.js', 'utf8');
  assert.match(fcSrc, /renderFlashcardText/);
  assert.match(fcSrc, /EM_COMMON\.renderMath/);
  assert.match(fcSrc, /fc-card/);
  assert.match(fcSrc, /e\.stopPropagation\(\); toggleFlip\(\);/);
  assert.match(fcSrc, /if \(e\.defaultPrevented\) return;/);
}

// EV-24) Diagrammes UML / Mermaid (local, sans CDN, repli sûr et saisie manuelle)
{
  const diagWin = loadScript('js/diagram-renderer.js').window;
  const diag = diagWin.EM_DIAGRAMS;
  assert.equal(diag.isDiagramLang('mermaid'), true);
  assert.equal(diag.isDiagramLang(' MERMAID '), true);
  assert.equal(diag.isDiagramLang('javascript'), false);
  assert.equal(diag.detectDiagramLabel('classDiagram\n  class A'), 'UML · Classes');
  assert.equal(diag.detectDiagramLabel('sequenceDiagram\n  A->>B: Hi'), 'UML · Séquence');
  assert.equal(diag.detectDiagramLabel('stateDiagram-v2\n  [*] --> A'), 'UML · États');
  assert.equal(diag.detectDiagramLabel('flowchart TD\n  A-->B'), 'Schéma / Flux');
  assert.equal(diag.detectDiagramLabel('erDiagram\n  A ||--o{ B : r'), 'Modèle ER');
  assert.equal(diag.detectDiagramLabel('usecase\n  User --> (Login)'), 'UML · Cas d’utilisation');
  assert.equal(diag.detectDiagramLabel('xychart-beta\n  x-axis [a, b]\n  bar [1, 2]'), 'Graphique XY');
  assert.equal(diag.detectDiagramLabel('quadrantChart\n  title Q'), 'Quadrant');
  assert.equal(diag.detectDiagramLabel('radar-beta\n  title R'), 'Radar');
  assert.equal(diag.detectDiagramLabel('venn-beta\n  set A'), 'Diagramme de Venn');
  assert.equal(diag.detectDiagramLabel('sankey-beta\n  A,B,1'), 'Flux (Sankey)');
  assert.equal(diag.detectDiagramLabel('block-beta\n  A B'), 'Schéma blocs');
  assert.equal(diag.detectDiagramLabel('treemap-beta\n  "A"\n    "B": 1'), 'Treemap');
  assert.equal(diag.detectDiagramLabel('packet-beta\n  0-7: "H"'), 'Paquet');
  assert.equal(diag.sanitizeMermaidSource('').ok, false);
  assert.equal(diag.sanitizeMermaidSource('%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\n A-->B').ok, false);
  assert.equal(diag.sanitizeMermaidSource('flowchart TD\n  A-->B').ok, true);
  assert.equal(diag.sanitizeMermaidSource('A'.repeat(30001)).ok, false);
  const pipeLabel = diag.sanitizeMermaidSource(
    'flowchart LR\n    A["Arrivées (8568 t sur H h)" | "Débit : 8568 / H"] -->|flux| B["Stock (Fosse)" | "Accumulation : I_max"]'
  );
  assert.equal(pipeLabel.ok, true);
  assert.match(pipeLabel.source, /A\["Arrivées \(8568 t sur H h\) — Débit : 8568 \/ H"\] -->\|flux\| B\["Stock \(Fosse\) — Accumulation : I_max"\]/);
  const ph = diag.buildPlaceholderHtml('mermaid', 'flowchart TD\n  A-->B');
  assert.match(ph, /data-diagram-action="toggle-collapse"/);
  assert.ok(ph.indexOf('data-diagram-source') < ph.indexOf('data-diagram-stage'), 'source block must sit directly under header above diagram stage');
  assert.equal(
    diag.formatCopyText('mermaid', 'xychart-beta\n  x-axis [a, b]\n  line [1, 2]\n'),
    '```mermaid\nxychart-beta\n  x-axis [a, b]\n  line [1, 2]\n```'
  );
  assert.equal(diag.formatCopyText('mermaid', ''), '');
  assert.match(fs.readFileSync('js/diagram-renderer.js', 'utf8'), /formatCopyText\(lang,\s*figure\.getAttribute\("data-diagram-code"\)/);

  const commonWithDiag = loadScript('js/common.js', { EM_DIAGRAMS: diag }).window;
  const renderedDiag = commonWithDiag.EM_COMMON.renderMarkdown(
    '```mermaid\nclassDiagram\n  class A\n  note "<script>alert(1)</script>"\n```'
  );
  assert.match(renderedDiag, /class="em-diagram em-diagram-pending"/);
  assert.match(renderedDiag, /data-diagram-lang="mermaid"/);
  assert.match(renderedDiag, /UML · Classes/);
  assert.doesNotMatch(renderedDiag, /<script>/);
  assert.match(renderedDiag, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const regularCode = commonWithDiag.EM_COMMON.renderMarkdown('```python\nprint(1)\n```');
  assert.match(regularCode, /<pre><code class="language-python">print\(1\)<\/code><\/pre>/);
  assert.doesNotMatch(regularCode, /em-diagram/);

  // Tableaux Markdown avec barres verticales dans LaTeX, échappées ou en code inline
  const mathTable = commonWithDiag.EM_COMMON.renderMarkdown(
    '| Fonction | Formule | Code |\n|---|---|---|\n| Valeur absolue | $f(x) = |x|$ | `a | b` |\n| Norme | $\\|u\\|_2$ | x \\| y |'
  );
  assert.match(mathTable, /Tableau · 3 col\. × 2 lignes/);
  assert.match(mathTable, /<td>\$f\(x\) = \|x\|\$<\/td>/);
  assert.match(mathTable, /<td><code>a \| b<\/code><\/td>/);
  assert.match(mathTable, /<td>\$\\\|u\\\|_2\$<\/td>/);
  assert.match(mathTable, /<td>x \| y<\/td>/);

  // Images locales avec parenthèses (ex. doublons "fig (2).png" créés par serveur.py)
  const parenImg = commonWithDiag.EM_COMMON.renderMarkdown(
    '![Figure 2](S7-2026-2027/EDP/notes/assets/fig%20(2).png)'
  );
  assert.match(parenImg, /class="md-collapsible md-collapsible-image"/);
  assert.match(parenImg, /<img class="md-inline-img" src="S7-2026-2027\/EDP\/notes\/assets\/fig%20\(2\)\.png"/);
  const inlineParenImg = commonWithDiag.EM_COMMON.renderMarkdown(
    'Voir ![Figure 2](S7-2026-2027/EDP/notes/assets/fig%20(2).png) ici.'
  );
  assert.match(inlineParenImg, /<img class="md-inline-img" src="S7-2026-2027\/EDP\/notes\/assets\/fig%20\(2\)\.png"/);
  assert.doesNotMatch(commonWithDiag.EM_COMMON.renderMarkdown('![Bad](../secret(2).png)'), /<img/);

  assert.match(commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION, /```mermaid/);
  assert.match(commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION, /%%\{init/);
  assert.match(commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION, /xychart-beta/);
  assert.match(commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION, /nom de couleur/i);
  assert.match(fs.readFileSync('js/diagram-renderer.js', 'utf8'), /plotColorPalette/);

  // toggleTheme() : premier clic depuis un thème système sombre -> bascule directement vers "light"
  {
    const makeThemeEnv = (prefersDark) => {
      let attr = null;
      const events = [];
      const store = new Map();
      const doc = {
        documentElement: {
          getAttribute: (k) => (k === 'data-theme' ? attr : null),
          setAttribute: (k, v) => { if (k === 'data-theme') attr = v; },
        },
        getElementById() { return null; },
        createElement() { return { style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {}, focus() {} }; },
        querySelectorAll() { return []; },
        dispatchEvent: (ev) => events.push(ev),
        body: { appendChild() {} },
      };
      const env = loadScript('js/common.js', {
        document: doc,
        CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
        matchMedia: () => ({ matches: prefersDark }),
        localStorage: {
          getItem: (k) => (store.has(k) ? store.get(k) : null),
          setItem: (k, v) => store.set(k, String(v)),
        },
      });
      return { toggleTheme: env.window.EM_COMMON.toggleTheme, getAttr: () => attr, store, events };
    };
    const darkSys = makeThemeEnv(true);
    darkSys.toggleTheme();
    assert.equal(darkSys.getAttr(), 'light', 'first toggle from unset dark system theme must switch to light');
    assert.equal(darkSys.store.get('em_theme'), 'light');
    darkSys.toggleTheme();
    assert.equal(darkSys.getAttr(), 'dark', 'second toggle must switch back to dark');

    const lightSys = makeThemeEnv(false);
    lightSys.toggleTheme();
    assert.equal(lightSys.getAttr(), 'dark', 'first toggle from unset light system theme must switch to dark');
  }
  assert.match(commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION, /tableaux importants/i);
  assert.match(commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION, /jamais systématiquement/i);
  assert.match(commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION, /ne confonds jamais € avec \\in/i);
  assert.equal(commonWithDiag.EM_COMMON.DIAGRAM_INSTRUCTION, commonWithDiag.EM_COMMON.READER_FORMAT_INSTRUCTION);
  assert.match(commonWithDiag.EM_COMMON.DIAGRAM_FORMAT_INSTRUCTION, /à vérifier/i);
  assert.match(commonWithDiag.EM_COMMON.DIAGRAM_FORMAT_INSTRUCTION, /tableau Markdown/i);
  assert.match(commonWithDiag.EM_COMMON.LATEX_INSTRUCTION, /ne confonds jamais € avec \\in/i);
  assert.match(fs.readFileSync('css/layout.css', 'utf8'), /\.main\s*\{[\s\S]*?padding:\s*28px 34px 96px 34px;/);

  assert.ok(fs.existsSync('vendor/mermaid/mermaid.min.js'), 'vendor/mermaid/mermaid.min.js must exist');
  assert.ok(fs.existsSync('vendor/mermaid/LICENSE'), 'vendor/mermaid/LICENSE must exist');
  assert.ok(fs.existsSync('vendor/mermaid/BUILD.md'), 'vendor/mermaid/BUILD.md must exist');

  const coursSrc = fs.readFileSync('cours.html', 'utf8');
  assert.match(coursSrc, /id="transcript-include-diagrams"/);
  assert.match(coursSrc, /src="js\/diagram-renderer\.js"/);

  const lecteurSrc = fs.readFileSync('lecteur.html', 'utf8');
  assert.match(lecteurSrc, /src="js\/diagram-renderer\.js"[\s\S]*src="js\/common\.js"/);
  const appLecteurSrc = fs.readFileSync('js/app-lecteur.js', 'utf8');
  assert.match(appLecteurSrc, /closest\("code, pre, \.katex, \.em-diagram, button, a, \.rag-sources"\)/);

  const editorSrc = fs.readFileSync('js/editor-enhanced.js', 'utf8');
  assert.match(editorSrc, /data-cmd="diagram"/);
  assert.match(editorSrc, /insertDiagramTemplate/);
  assert.match(editorSrc, /replace\(\/\\\(\/g, "%28"\)/);
  for (const tplId of ['class', 'sequence', 'state', 'flowchart', 'er', 'usecase', 'xychart', 'pie', 'gantt', 'mindmap', 'timeline', 'gitgraph', 'quadrant', 'radar', 'venn', 'sankey', 'block', 'treemap', 'packet']) {
    assert.match(editorSrc, new RegExp(`id:\\s*"${tplId}"`), `DIAGRAM_TEMPLATES missing ${tplId}`);
  }
  assert.match(fs.readFileSync('css/pages.css', 'utf8'), /\.editor-diagram-menu\s*\{[^}]*overflow-y:\s*auto/);

  const itemHtmlSrc = fs.readFileSync('item.html', 'utf8');
  assert.match(itemHtmlSrc, /src="vendor\/codemirror\/codemirror\.bundle\.js"/);
  assert.match(itemHtmlSrc, /src="js\/editor-enhanced\.js"/);
  assert.match(itemHtmlSrc, /src="js\/note-tools\.js"/);
  assert.match(itemHtmlSrc, /src="js\/cours-dictation\.js"/);
  assert.match(itemHtmlSrc, /src="js\/cours-notes\.js"/);
  assert.match(itemHtmlSrc, /id="note-transcribe-panel"/);
  assert.match(itemHtmlSrc, /id="notes-list"/);
  assert.match(itemHtmlSrc, /id="note-editor-surface"/);
  assert.match(itemHtmlSrc, /id="note-search-bar"/);
  assert.match(itemHtmlSrc, /id="note-search-input"/);
  assert.match(itemHtmlSrc, /id="note-search-prev-btn"/);
  assert.match(itemHtmlSrc, /id="note-search-next-btn"/);
  assert.match(itemHtmlSrc, /id="item-ai-suggestions"/);
  assert.match(itemHtmlSrc, /id="item-ai-suggestions-toggle"/);
  assert.match(itemHtmlSrc, /id="item-ai-suggestions-refine"/);
  assert.match(itemHtmlSrc, /id="item-ai-include-files"/);
  assert.match(itemHtmlSrc, /<textarea id="note-text" hidden aria-hidden="true"/);

  const appItemSrc = fs.readFileSync('js/app-item.js', 'utf8');
  assert.match(appItemSrc, /EM_COURS_NOTES\.initContentTab\(/);
  assert.match(appItemSrc, /EM_COURS_DICTATION\.initTranscription\(/);
  assert.match(appItemSrc, /migrateLegacySingleNote/);
  assert.match(appItemSrc, /collectItemNotesContext/);
  assert.match(appItemSrc, /collectItemFileBlocks/);
  assert.match(appItemSrc, /autoResizeItemAiInput/);
  assert.match(appItemSrc, /refineItemSuggestions/);

  const ctxChatBarSrc = fs.readFileSync('js/context-chat.js', 'utf8');
  assert.match(ctxChatBarSrc, /id="context-chat-quick-session-bar"/);
  assert.match(ctxChatBarSrc, /id="context-chat-bar-close-session"/);
  assert.match(ctxChatBarSrc, /id="context-chat-bar-new-session"/);

  const appLecteurSrcCheck = fs.readFileSync('js/app-lecteur.js', 'utf8');
  assert.match(appLecteurSrcCheck, /document\.referrer/);

  const coursHtmlSrc = fs.readFileSync('cours.html', 'utf8');
  assert.match(coursHtmlSrc, /src="js\/note-tools\.js"/);
  assert.match(coursHtmlSrc, /id="note-search-bar"/);
  assert.match(coursHtmlSrc, /id="resume-search-bar"/);

  const noteTools = require('../js/note-tools.js');
  const sampleMd = [
    '# Introduction',
    '',
    'Texte de la section A avec dérivation et dérivée.',
    '',
    '## Section B : Théorème de **Stokes**',
    '',
    'On applique le théorème sur le domaine Omega.',
    '',
    '```python',
    '# Faux titre dans code',
    '```',
    '',
    '## Section C : Applications',
    'Encore un théorème de Stokes ici.',
  ].join('\n');

  // Vérification recherche insensible aux accents et à la casse
  const matches = noteTools.findMatchRanges(sampleMd, 'derivation');
  assert.equal(matches.length, 1);
  assert.equal(sampleMd.slice(matches[0][0], matches[0][1]), 'dérivation');
  const stokesMatches = noteTools.findMatchRanges(sampleMd, 'stokes');
  assert.equal(stokesMatches.length, 2);

  // Vérification parsing des titres (ignore les faux titres dans les blocs de code)
  const headings = noteTools.parseMarkdownHeadings(sampleMd);
  assert.equal(headings.length, 3);
  assert.equal(headings[1].normTitle, 'section b theoreme de stokes');

  // Vérification résolution d'ancre Aperçu -> Éditeur (reste sur Section B)
  const resolvedHeading = noteTools.resolveEditorLineForAnchor(sampleMd, {
    heading: { level: 2, normTitle: 'section b theoreme de stokes', headingIndex: 1 },
    ratio: 0.1,
  });
  assert.equal(resolvedHeading.lineIndex, 4);
  assert.equal(resolvedHeading.matchType, 'heading');

  const resolvedSnippet = noteTools.resolveEditorLineForAnchor(sampleMd, {
    heading: null,
    headingAbove: { level: 2, normTitle: 'section b theoreme de stokes', headingIndex: 1 },
    textSnippet: 'on applique le theoreme sur le domaine',
    ratio: 0.1,
  });
  assert.equal(resolvedSnippet.lineIndex, 6);
  assert.equal(resolvedSnippet.matchType, 'snippet');

  // Vérification sanitisation KaTeX : commande d'espacement suivie de ^ ou _
  const commonSrc = fs.readFileSync('js/common.js', 'utf8');
  assert.match(commonSrc, /function sanitizeLatexForKatex\(/);
  assert.match(commonSrc, /preProcess:\s*sanitizeLatexForKatex/);
  const katex = require('../vendor/katex/katex.min.js');
  const sanitizeMatch = commonSrc.match(/function sanitizeLatexForKatex\(math\)\s*\{[\s\S]*?\n\}/);
  assert.ok(sanitizeMatch, 'sanitizeLatexForKatex doit exister dans js/common.js');
  const sanitizeFn = new Function(`${sanitizeMatch[0]}; return sanitizeLatexForKatex;`)();
  for (const broken of ['20 \\, ^\\circ\\text{C}', '95 \\,^\\circ\\text{C}', 'a \\; _1', 'x \\quad ^2']) {
    const fixed = sanitizeFn(broken);
    assert.doesNotThrow(() => katex.renderToString(fixed), `KaTeX doit rendre "${fixed}"`);
  }
  assert.equal(sanitizeFn('a \\\\ ^b'), 'a \\\\ ^b');

  const dbSrc = fs.readFileSync('js/db.js', 'utf8');
  assert.match(dbSrc, /async function isCloudBackendActive\(\)/);
  assert.match(dbSrc, /progress\.cloudNotes/);
  assert.match(dbSrc, /async function saveCourseResume[\s\S]{0,120}isCloudBackendActive/);
  assert.match(dbSrc, /async function saveCourseNote[\s\S]{0,120}isCloudBackendActive/);
  assert.match(dbSrc, /async function uploadCourseNoteImage[\s\S]{0,120}isCloudBackendActive/);

  const coursNotesSrc = fs.readFileSync('js/cours-notes.js', 'utf8');
  assert.match(coursNotesSrc, /addEventListener\("pagehide", onPageLeave\)/);
  assert.match(coursNotesSrc, /addEventListener\("visibilitychange", onVisibilityChange\)/);

  const appCoursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
  assert.match(appCoursSrc, /addEventListener\("pagehide", onResumePageLeave\)/);
  const formatSrc = fs.readFileSync('js/cours-dictation-format.js', 'utf8');
  const dictationSrc = fs.readFileSync('js/cours-dictation.js', 'utf8');
  assert.match(formatSrc, /findSafeSplitBoundary/);
  assert.match(formatSrc, /includeDiagrams/);
  assert.match(appCoursSrc, /READER_FORMAT_INSTRUCTION/);
  assert.match(appCoursSrc, /Conserve les tableaux importants du cours/);
  assert.match(formatSrc, /images Markdown !\[\.\.\.\]\(\.\.\.\) et tableaux Markdown/);
  assert.match(appCoursSrc, /La génération du résumé a atteint la limite de sortie/);
  assert.match(appCoursSrc, /function persistTranscriptSession\(sessionStore, \{ removeIfEmpty = false \} = \{\}\)/);
  assert.match(formatSrc, /else if \(removeIfEmpty\)/);
  assert.match(dictationSrc, /persistTranscriptSession\(sessionStore, \{ removeIfEmpty: true \}\)/);
  const notesSrc = fs.readFileSync('js/cours-notes.js', 'utf8');
  assert.match(notesSrc, /const NOTE_AUTOSAVE_DELAY_MS = 15000;/);
  assert.match(appCoursSrc, /const RESUME_AUTOSAVE_DELAY_MS = 15000;/);

  const assistantSrc = fs.readFileSync('js/app-assistant.js', 'utf8');
  assert.match(assistantSrc, /READER_FORMAT_INSTRUCTION/);
  assert.doesNotMatch(assistantSrc, /DIAGRAM_INSTRUCTION/);
  assert.doesNotMatch(assistantSrc, /att\.file && !att\.data/);
  const ctxChatSrc = fs.readFileSync('js/context-chat.js', 'utf8');
  assert.match(ctxChatSrc, /READER_FORMAT_INSTRUCTION/);
  assert.doesNotMatch(ctxChatSrc, /DIAGRAM_INSTRUCTION/);
  assert.doesNotMatch(ctxChatSrc, /attachment\.file && !attachment\.data/);

  // export-doc.js : sans diagramme -> synchrone ; avec diagramme -> attend prepareForPrint.
  let printed = 0;
  let prepared = 0;
  const exportCtx = loadScript('js/export-doc.js', {
    EM_DIAGRAMS: {
      prepareForPrint: () => { prepared++; return Promise.resolve(); },
      restoreAfterPrint: () => Promise.resolve(),
    },
  }).window;
  exportCtx.print = () => { printed++; };
  exportCtx.EM_EXPORT.triggerPrint({
    target: 'note',
    markdown: '# Simple',
    renderEl: { querySelector: () => null, style: {} },
  });
  assert.equal(printed, 1);
  assert.equal(prepared, 0);

  exportCtx.EM_EXPORT.triggerPrint({
    target: 'note',
    markdown: '```mermaid\nflowchart TD\nA-->B\n```',
    renderEl: { querySelector: (sel) => (sel === '.em-diagram' ? {} : null), style: {} },
  });
  assert.equal(prepared, 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(printed, 2);

  // Vérification que diagram-renderer ne charge PAS Mermaid si aucun bloc n'est présent.
  let scriptAppended = false;
  const lazyWin = loadScript('js/diagram-renderer.js', {
    document: {
      documentElement: { getAttribute: () => 'light' },
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: () => {},
      head: { appendChild: () => { scriptAppended = true; } },
      createElement: () => ({}),
    },
  }).window;
  await lazyWin.EM_DIAGRAMS.enhance(lazyWin.document);
  assert.equal(scriptAppended, false, 'Mermaid must not load when no diagram exists');
}

  const reglagesSrc = fs.readFileSync('reglages.html', 'utf8');
  assert.match(reglagesSrc, /<form id="settings-form" autocomplete="off"/);
  const formStart = reglagesSrc.indexOf('<form id="settings-form"');
  const formEnd = reglagesSrc.indexOf('</form>', formStart);
  assert.ok(formStart !== -1 && formEnd > formStart, 'settings-form must be properly closed');
  const formSlice = reglagesSrc.slice(formStart, formEnd);
  const pwdOutside = (reglagesSrc.match(/type="password"/g) || []).length - (formSlice.match(/type="password"/g) || []).length;
  assert.equal(pwdOutside, 0, 'all password inputs in reglages.html must be inside settings-form');
  assert.equal((formSlice.match(/type="password"/g) || []).length, 6);
  assert.match(formSlice, /id="save-settings-btn" type="button"/);
}

if (require.main === module) {
  run().then(() => console.log('core tests passed'));
}
module.exports = { run };
