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

console.log('critical tests passed');
