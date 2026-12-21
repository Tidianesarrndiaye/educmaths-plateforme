const fs = require('fs');
const path = require('path');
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
    AbortController: typeof AbortController === 'function' ? AbortController : undefined,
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

function readCssBundle(entryPath = 'css/style.css') {
  const entry = fs.readFileSync(entryPath, 'utf8');
  const imports = [...entry.matchAll(/@import\s+url\(["']([^"']+)["']\);/g)].map((m) => m[1]);
  return [entry, ...imports.map((rel) => fs.readFileSync(path.join(path.dirname(entryPath), rel), 'utf8'))].join('\n');
}

module.exports = { fs, path, assert, vm, loadScript, readCssBundle };
