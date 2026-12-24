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

// 3. Ouverture des fichiers cloud : nouvel onglet via lecteur.html (URL propre, sans URL R2 brute)
{
  const opened = [];
  let redirectedTo = null;
  let blockPopup = false;
  let lastOpenedWin = null;
  let signedUrlCalls = 0;

  const commonCode = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
  const cloudFilesCode = fs.readFileSync(path.join(__dirname, "..", "js", "cloud-files.js"), "utf8");

  const docStub = {
    readyState: "complete",
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
    body: { appendChild() {} },
    addEventListener() {},
    getElementById() { return null; },
    createElement() { return { style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {}, remove() {} }; },
    querySelectorAll() { return []; },
  };
  const winCtx = {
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
    Set,
    Map,
    URLSearchParams,
    RegExp,
    encodeURI,
    encodeURIComponent,
    decodeURI,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {},
    },
    location: {
      hostname: "educmaths.example.com",
      protocol: "https:",
      search: "",
      get href() { return redirectedTo || "https://educmaths.example.com/cours.html"; },
      set href(v) { redirectedTo = v; },
    },
    open(url, target, features) {
      opened.push({ url, target, features });
      if (blockPopup) return null;
      lastOpenedWin = { opener: winCtx, closed: false, location: { replace() {} } };
      return lastOpenedWin;
    },
    document: docStub,
    EM_CLOUD: {
      isEnabled: () => true,
      getSession: () => ({ user: { id: "user-uuid-99" } }),
      getSignedR2Url: async () => { signedUrlCalls++; return "https://acc.r2.cloudflarestorage.com/bucket/signed?X-Amz-Signature=deadbeef"; },
    },
    EM_WORKSPACE: {
      getActiveSemesterSync: () => ({ id: "s7-2026-2027", libraryDir: "S7-2026-2027" }),
    },
  };
  winCtx.window = winCtx;
  winCtx.globalThis = winCtx;
  vm.runInNewContext(commonCode, winCtx, { filename: "common.js" });
  vm.runInNewContext(cloudFilesCode, winCtx, { filename: "cloud-files.js" });

  // 3a. buildReaderUrlForR2Key génère une URL interne propre sans UUID ni signature R2
  const cleanUrl = winCtx.EM_COMMON.buildReaderUrlForR2Key(
    "users/user-uuid-99/s7-2026-2027/courses/projet/rb/Rapport.PDF",
    { kind: "pdf", name: "Rapport.PDF", slug: "projet", courseId: "rb" }
  );
  assert.ok(cleanUrl.startsWith("lecteur.html?"), "Doit pointer vers lecteur.html");
  assert.ok(!cleanUrl.includes("r2.cloudflarestorage.com"), "Ne doit jamais exposer r2.cloudflarestorage.com");
  assert.ok(!cleanUrl.includes("X-Amz-Signature"), "Ne doit jamais exposer de signature R2");
  assert.ok(!cleanUrl.includes("user-uuid-99"), "Ne doit pas exposer l'UUID utilisateur dans l'URL");
  const cleanParams = new URLSearchParams(cleanUrl.split("?")[1]);
  assert.strictEqual(cleanParams.get("src"), "courses/projet/rb/Rapport.PDF");
  assert.strictEqual(cleanParams.get("sem"), null, "sem omis pour le semestre actif");
  assert.strictEqual(cleanParams.get("kind"), "pdf");
  assert.strictEqual(cleanParams.get("name"), "Rapport.PDF");

  // 3b. Autre semestre : conserve ?sem=...
  const otherSemUrl = winCtx.EM_COMMON.buildReaderUrlForR2Key(
    "users/user-uuid-99/s8-2026-2027/Algebre/CM1.pdf",
    { kind: "pdf", name: "CM1.pdf" }
  );
  assert.strictEqual(new URLSearchParams(otherSemUrl.split("?")[1]).get("sem"), "s8-2026-2027");

  // 3c. openLibraryFile en cloud : ouvre un nouvel onglet sur lecteur.html sans noopener en 3e arg
  winCtx.EM_COMMON.openLibraryFile("S7-2026-2027/RO/Cours1.pdf", "Cours 1", { slug: "ro", courseId: "c1" });
  assert.strictEqual(opened.length, 1);
  assert.strictEqual(opened[0].target, "_blank");
  assert.strictEqual(opened[0].features, undefined, "Ne doit pas passer noopener qui force window.open à retourner null");
  assert.strictEqual(lastOpenedWin.opener, null, "opener doit être remis à null après ouverture");
  assert.ok(opened[0].url.startsWith("lecteur.html?src=RO%2FCours1.pdf"));
  assert.strictEqual(signedUrlCalls, 0, "openLibraryFile ne doit pas rediriger vers une URL R2 signée");
  assert.strictEqual(redirectedTo, null, "Ne doit pas modifier l'onglet courant quand le nouvel onglet s'ouvre");

  // 3d. Repli si le navigateur bloque le nouvel onglet : NE remplace JAMAIS l'onglet courant
  blockPopup = true;
  winCtx.EM_COMMON.openLibraryFile("S7-2026-2027/RO/Cours2.pdf", "Cours 2", { slug: "ro", courseId: "c2" });
  assert.strictEqual(redirectedTo, null, "Ne doit JAMAIS remplacer l'onglet courant quand window.open est bloqué");
  assert.strictEqual(signedUrlCalls, 0);

  // 3d-bis. resolveLibraryOpenUrl fournit directement l'URL propre pour les liens <a target="_blank">
  const resolvedUrl = winCtx.EM_COMMON.resolveLibraryOpenUrl("S7-2026-2027/RO/Cours2.pdf", "Cours 2", { slug: "ro", courseId: "c2" });
  assert.ok(resolvedUrl.startsWith("lecteur.html?src=RO%2FCours2.pdf"));
  assert.ok(!resolvedUrl.includes("r2.cloudflarestorage.com"));

  // 3e. openCourseFile (EM_CLOUD_FILES) suit exactement le même comportement
  (async () => {
    blockPopup = false;
    redirectedTo = null;
    opened.length = 0;
    await winCtx.EM_CLOUD_FILES.openCourseFile({
      r2_key: "users/user-uuid-99/s7-2026-2027/courses/projet/rb/Recherche_bibliographique_Groupe28_v2_1_.PDF",
      rel_path: "courses/projet/rb/Recherche_bibliographique_Groupe28_v2_1_.PDF",
      subject_slug: "projet",
      course_id: "rb",
    });
    assert.strictEqual(opened.length, 1);
    assert.strictEqual(opened[0].target, "_blank");
    assert.ok(opened[0].url.startsWith("lecteur.html?src="));
    assert.ok(!opened[0].url.includes("r2.cloudflarestorage.com"));
    assert.ok(!opened[0].url.includes("X-Amz-"));
    assert.strictEqual(signedUrlCalls, 0, "openCourseFile ne doit plus rediriger directement vers R2");

    blockPopup = true;
    await winCtx.EM_CLOUD_FILES.openCourseFile({
      r2_key: "users/user-uuid-99/s7-2026-2027/courses/projet/rb/TD1.pdf",
      rel_path: "courses/projet/rb/TD1.pdf",
    });
    assert.strictEqual(redirectedTo, null, "openCourseFile ne doit JAMAIS remplacer l'onglet courant");

    // 3e-bis. readerUrlForRow génère un vrai href propre pour <a target="_blank">
    const rowHref = winCtx.EM_CLOUD_FILES.readerUrlForRow({
      kind: "cloud",
      raw: {
        r2_key: "users/user-uuid-99/s7-2026-2027/courses/projet/rb/TD1.pdf",
        rel_path: "courses/projet/rb/TD1.pdf",
      },
    });
    assert.ok(rowHref.startsWith("lecteur.html?src=courses%2Fprojet%2Frb%2FTD1.pdf"));

    // 3f. Liens markdown en mode cloud : restent sur le même onglet, via lecteur.html (pas de 404 sur Vercel)
    const mdHtml = winCtx.EM_COMMON.renderMarkdown("[TD 1](S7-2026-2027/RO/TD1.pdf)");
    assert.ok(mdHtml.includes('href="lecteur.html?src=S7-2026-2027%2FRO%2FTD1.pdf'));
    assert.ok(!mdHtml.includes('target="_blank"'), "Les liens Markdown restent sur le même onglet");
    assert.ok(mdHtml.includes('data-no-spa="true"'));

    // 3g. Sources RAG en mode cloud : ouvrent lecteur.html à la page citée
    const ragCode = fs.readFileSync(path.join(__dirname, "..", "js", "rag-client.js"), "utf8");
    vm.runInNewContext(ragCode, winCtx, { filename: "rag-client.js" });
    const ragHref = winCtx.EM_RAG.buildSourceHref({
      relPath: "RO/Cours1.pdf",
      subjectSlug: "ro",
      page: 7,
    });
    assert.ok(ragHref.startsWith("lecteur.html?"), "Source RAG cloud doit pointer vers lecteur.html");
    const ragParams = new URLSearchParams(ragHref.split("?")[1]);
    assert.strictEqual(ragParams.get("src"), "RO/Cours1.pdf");
    assert.strictEqual(ragParams.get("page"), "7", "Source RAG doit transmettre le numéro de page");
    assert.strictEqual(ragParams.get("slug"), "ro");

    console.log("cloud-adapter.test.js: OK");
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
