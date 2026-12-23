const assert = require("assert");
const path = require("path");
const fs = require("fs");
const vm = require("vm");

// 1. Test du générateur d'URL signées Cloudflare R2 (api/r2-presign.js)
const r2Presign = require("../api/r2-presign");

const fixedNow = new Date("2026-12-23T16:00:00.000Z");
const signedUrl = r2Presign.buildPresignedR2Url({
  accountId: "acc123",
  bucket: "educmaths-library",
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "SECRETEXAMPLE",
  objectKey: "users/user-1/s7-2026-2027/RO/Cours 1.pdf",
  method: "GET",
  expiresIn: 900,
  now: fixedNow,
});

assert.ok(signedUrl.startsWith("https://acc123.r2.cloudflarestorage.com/educmaths-library/users/user-1/s7-2026-2027/RO/Cours%201.pdf?"), "URL R2 doit cibler le bon host et encoder les espaces");
assert.ok(signedUrl.includes("X-Amz-Algorithm=AWS4-HMAC-SHA256"), "Algorithme SigV4 requis");
assert.ok(signedUrl.includes("X-Amz-Expires=900"), "Expiration attendue");
assert.ok(signedUrl.includes("X-Amz-Signature="), "Signature requise");
assert.strictEqual(r2Presign.sanitizeKey("../secret.txt"), null, "Path traversal bloqué");
assert.strictEqual(r2Presign.sanitizeKey("/users/u1/a.pdf"), "users/u1/a.pdf", "Slash initial normalisé");

// 1b. Test du quota de 500 Mo par utilisateur et limite 50 Mo/fichier
const QUOTA_500 = 500 * 1024 * 1024;
const okQuota = r2Presign.checkQuotaAllowed({
  usedBytes: 200 * 1024 * 1024,
  incomingBytes: 10 * 1024 * 1024,
  quotaBytes: QUOTA_500,
});
assert.strictEqual(okQuota.ok, true, "Upload sous quota doit être autorisé");
assert.strictEqual(okQuota.remainingBytes, 290 * 1024 * 1024, "Espace restant exact");

const overQuota = r2Presign.checkQuotaAllowed({
  usedBytes: 495 * 1024 * 1024,
  incomingBytes: 10 * 1024 * 1024,
  quotaBytes: QUOTA_500,
});
assert.strictEqual(overQuota.ok, false, "Upload dépassant 500 Mo doit être refusé");
assert.strictEqual(overQuota.status, 413, "HTTP 413 attendu sur quota dépassé");

const tooBigFile = r2Presign.checkQuotaAllowed({
  usedBytes: 0,
  incomingBytes: 51 * 1024 * 1024,
  quotaBytes: QUOTA_500,
});
assert.strictEqual(tooBigFile.ok, false, "Fichier > 50 Mo doit être refusé");
assert.strictEqual(tooBigFile.status, 413, "HTTP 413 attendu sur fichier > 50 Mo");

const delUrl = r2Presign.buildPresignedR2Url({
  accountId: "acc123",
  bucket: "educmaths-library",
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "SECRETEXAMPLE",
  objectKey: "users/user-1/s7-2026-2027/courses/ro/cm1/note.md",
  method: "DELETE",
  expiresIn: 600,
  now: fixedNow,
});
assert.ok(delUrl.includes("X-Amz-Signature="), "URL signée DELETE valide");

// 2. Test du mapping stores <-> app_records dans js/cloud-adapter.js
const adapterPath = path.join(__dirname, "..", "js", "cloud-adapter.js");
const code = fs.readFileSync(adapterPath, "utf8");
const sandbox = {
  console,
  Date,
  Math,
  JSON,
  Object,
  Array,
  String,
  Number,
  Boolean,
  Promise,
  encodeURIComponent,
  localStorage: {
    _data: new Map(),
    getItem(k) { return this._data.get(k) || null; },
    setItem(k, v) { this._data.set(k, v); },
    removeItem(k) { this._data.delete(k); },
  },
  location: { hostname: "127.0.0.1", protocol: "http:" },
};
sandbox.window = sandbox;
vm.runInNewContext(code, sandbox, { filename: "cloud-adapter.js" });

const EM_CLOUD = sandbox.EM_CLOUD;
assert.ok(EM_CLOUD, "EM_CLOUD doit être exposé");

const sampleState = {
  stores: {
    subjects: [{ slug: "ro", name: "Recherche Opérationnelle" }],
    progress: [{ key: "ro::cm1", done: true }],
    settings: [{ key: "theme", value: "dark" }],
    flashcards: [{ id: "fc-1", front: "Q", back: "R" }],
  },
};

const rows = EM_CLOUD.stateToRecordRows(sampleState, "uuid-42");
assert.strictEqual(rows.length, 4, "4 lignes app_records attendues");
assert.strictEqual(rows[0].user_id, "uuid-42");
assert.strictEqual(rows[0].store, "subjects");
assert.strictEqual(rows[0].record_key, "ro");

const restored = EM_CLOUD.recordsRowsToState(rows);
assert.strictEqual(restored._app, "educmaths", "_app='educmaths' requis par importAllData()");
assert.strictEqual(restored._version, 3, "_version=3 attendu");
assert.strictEqual(restored.stores.subjects[0].name, "Recherche Opérationnelle");
assert.strictEqual(restored.stores.progress[0].key, "ro::cm1");
assert.strictEqual(restored.stores.flashcards[0].id, "fc-1");

console.log("cloud-adapter.test.js: OK");
