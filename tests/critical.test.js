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

// 2) Critical date logic must be computed consistently
const dateCtx = loadScript('js/date-utils.js').window;
assert.equal(dateCtx.EM_DATE.addDays('2026-09-02', 3), '2026-09-05');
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

  console.log('critical tests passed');
})();
