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

// 1c. Test du kill-switch EDUC_MATHS_CLOUD_MODE (api/public-config.js et api/r2-presign.js)
const publicConfig = require("../api/public-config");
{
  const savedEnv = { ...process.env };
  function callHandler(handler, req) {
    let statusCode = 200;
    let payload = null;
    const res = {
      status(code) { statusCode = code; return this; },
      json(body) { payload = body; return this; },
    };
    const maybePromise = handler(req, res);
    return Promise.resolve(maybePromise).then(() => ({ statusCode, payload }));
  }

  process.env.SUPABASE_URL = "https://supa.example.com/";
  process.env.SUPABASE_ANON_KEY = "anon-key";
  process.env.R2_ACCOUNT_ID = "acc123";
  process.env.R2_ACCESS_KEY_ID = "key";
  process.env.R2_SECRET_ACCESS_KEY = "secret";
  process.env.R2_BUCKET_NAME = "bucket";

  (async () => {
    try {
      for (const offValue of ["false", "FALSE", "0", "off", "no"]) {
        process.env.EDUC_MATHS_CLOUD_MODE = offValue;
        const cfgOff = await callHandler(publicConfig, { method: "GET" });
        assert.strictEqual(cfgOff.statusCode, 200);
        assert.strictEqual(cfgOff.payload.enabled, false, `EDUC_MATHS_CLOUD_MODE=${offValue} doit désactiver le mode cloud même si SUPABASE_* est défini`);
        assert.strictEqual(cfgOff.payload.supabaseUrl, "", "Ne doit pas exposer supabaseUrl quand désactivé");
        assert.strictEqual(cfgOff.payload.supabaseAnonKey, "", "Ne doit pas exposer supabaseAnonKey quand désactivé");
        assert.strictEqual(cfgOff.payload.r2Enabled, false, "r2Enabled doit être false quand le mode cloud est désactivé");

        const presignOff = await callHandler(r2Presign, { method: "POST", headers: {}, body: { key: "users/u/a.pdf", operation: "get" } });
        assert.strictEqual(presignOff.statusCode, 503, `r2-presign doit refuser avec 503 quand EDUC_MATHS_CLOUD_MODE=${offValue}`);
      }

      process.env.EDUC_MATHS_CLOUD_MODE = "true";
      const cfgOn = await callHandler(publicConfig, { method: "GET" });
      assert.strictEqual(cfgOn.payload.enabled, true, "EDUC_MATHS_CLOUD_MODE=true doit activer le mode cloud");
      assert.strictEqual(cfgOn.payload.supabaseUrl, "https://supa.example.com");
      assert.strictEqual(cfgOn.payload.r2Enabled, true);

      delete process.env.EDUC_MATHS_CLOUD_MODE;
      const cfgDefault = await callHandler(publicConfig, { method: "GET" });
      assert.strictEqual(cfgDefault.payload.enabled, true, "Sans EDUC_MATHS_CLOUD_MODE, SUPABASE_* présent conserve l'activation par défaut");
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) delete process.env[key];
      }
      Object.assign(process.env, savedEnv);
    }
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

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

    // 3f-bis. Images locales encodées (%20, accents) en mode cloud : hydratées via data-r2-key sans src local cassé
    const localImgHtml = winCtx.EM_COMMON.renderMarkdown(
      "![356502](S7-2026-2027/Ing%C3%A9nieurie%20Syst%C3%A8me/notes/assets/356502.png)"
    );
    assert.ok(
      localImgHtml.includes('data-r2-key="users/user-uuid-99/s7-2026-2027/Ingénieurie Système/notes/assets/356502.png"'),
      "Une image locale de la bibliothèque doit devenir data-r2-key en mode cloud"
    );
    assert.ok(!localImgHtml.includes('src="S7-2026-2027/'), "Pas de src local relatif cassé en mode cloud");
    assert.ok(
      localImgHtml.includes("lecteur.html?src=Ing%C3%A9nieurie+Syst%C3%A8me%2Fnotes%2Fassets%2F356502.png"),
      "Le lien de l'image locale doit ouvrir lecteur.html avec le chemin R2 relatif"
    );

    // 3f-bis2. Image standalone r2:// : aussi rendue dans <details> avec data-r2-key
    const r2StandaloneHtml = winCtx.EM_COMMON.renderMarkdown(
      "![Schema](r2://users/user-uuid-99/s7-2026-2027/courses/projet/rb/fig.png)"
    );
    assert.ok(r2StandaloneHtml.includes("md-collapsible-image"));
    assert.ok(r2StandaloneHtml.includes('data-r2-key="users/user-uuid-99/s7-2026-2027/courses/projet/rb/fig.png"'));

    // 3f-ter. Liens r2:// dans le Markdown en mode cloud
    const r2LinkHtml = winCtx.EM_COMMON.renderMarkdown(
      "[Fiche](r2://users/user-uuid-99/s7-2026-2027/courses/projet/rb/TD1.pdf)"
    );
    assert.ok(r2LinkHtml.includes('href="lecteur.html?src=courses%2Fprojet%2Frb%2FTD1.pdf&amp;kind=pdf&amp;name=Fiche"'));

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

    // 3h. Migration 0007 : supprime la signature à 7 args et filtre par p_rel_paths
    const mig0007 = fs.readFileSync(
      path.join(__dirname, "..", "supabase", "migrations", "0007_ev11_rag_rel_paths.sql"),
      "utf8"
    );
    assert.ok(mig0007.includes("drop function if exists public.match_rag_chunks(text, vector, text, text, text[], int, int);"));
    assert.ok(mig0007.includes("p_rel_paths text[] default null"));
    assert.ok(mig0007.includes("c.rel_path = any(p_rel_paths)"));

    // 3i. EM_RAG.search transmet p_rel_paths à match_rag_chunks en mode cloud
    let capturedRpcBodies = [];
    let simulateLegacyRpc = false;
    winCtx.EM_CLOUD.detectConfig = async () => ({ enabled: true, supabaseUrl: "https://supa.example.com", supabaseAnonKey: "anon", r2Enabled: true });
    winCtx.EM_CLOUD.getSession = () => ({ access_token: "tok", user: { id: "user-uuid-99" } });
    winCtx.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      capturedRpcBodies.push(body);
      if (simulateLegacyRpc && Object.prototype.hasOwnProperty.call(body, "p_rel_paths")) {
        return {
          ok: false,
          status: 404,
          clone() { return { text: async () => "Could not find the function public.match_rag_chunks with p_rel_paths" }; },
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          { rel_path: "courses/projet/rb/Rapport.pdf", subject_slug: "projet", subject_name: "Projet", doc_kind: "cours", title: "Rapport", page: 2, heading: "", content: "Phase 1 limites", score: 0.9, mode: "bm25" },
          { rel_path: "courses/projet/autre/Autre.pdf", subject_slug: "projet", subject_name: "Projet", doc_kind: "cours", title: "Autre", page: 1, heading: "", content: "Hors sujet", score: 0.2, mode: "bm25" },
        ],
      };
    };
    const ragSearchRes = await winCtx.EM_RAG.search({
      query: "phase 1 limites",
      scope: "selection",
      relPaths: ["courses/projet/rb/Rapport.pdf"],
      topK: 5,
    });
    assert.deepStrictEqual(capturedRpcBodies[0].p_rel_paths, ["courses/projet/rb/Rapport.pdf"]);
    assert.strictEqual(ragSearchRes.results.length, 1, "Filtre client garantit uniquement le rel_path demandé");
    assert.strictEqual(ragSearchRes.results[0].relPath, "courses/projet/rb/Rapport.pdf");

    // Repli automatique si la migration 0007 n'est pas encore appliquée sur Supabase
    capturedRpcBodies = [];
    simulateLegacyRpc = true;
    const legacyRes = await winCtx.EM_RAG.search({
      query: "phase 1",
      scope: "selection",
      relPaths: ["courses/projet/rb/Rapport.pdf"],
    });
    assert.strictEqual(capturedRpcBodies.length, 2, "Doit retenter sans p_rel_paths");
    assert.strictEqual(Object.prototype.hasOwnProperty.call(capturedRpcBodies[1], "p_rel_paths"), false);
    assert.strictEqual(legacyRes.results.length, 1);

    // 3j. Découpage Markdown en chunks RAG avec headings conservés
    const mdSample = "# Introduction\nContexte du projet scientifique.\n\n## Limites\n" + "Analyse detaillee de la phase 1. ".repeat(60);
    const mdChunks = await winCtx.EM_CLOUD_FILES.buildRagChunksFromText(mdSample, { isMarkdown: true, chunkSize: 500, overlap: 60 });
    assert.ok(mdChunks.length >= 3, "Doit découper les longs contenus Markdown");
    assert.strictEqual(mdChunks[0].heading, "Introduction");
    assert.strictEqual(mdChunks[1].heading, "Limites");
    assert.strictEqual(mdChunks[0].chunkIndex, 0);
    assert.ok(mdChunks[0].contentHash.length >= 16);

    // 3k. Extraction de texte PDF non compressé (2 pages) pour l'indexation cloud
    const minimalPdf =
      "%PDF-1.4\n" +
      "1 0 obj\n<< /Length 44 >>\nstream\nBT /F1 12 Tf (Bonjour Phase 1) Tj ET\nendstream\nendobj\n" +
      "2 0 obj\n<< /Length 46 >>\nstream\nBT /F1 12 Tf (Criteres \\(selection\\)) Tj ET\nendstream\nendobj\n" +
      "%%EOF";
    const pdfBytes = Buffer.from(minimalPdf, "latin1");
    const pdfPages = await winCtx.EM_CLOUD_FILES.extractPdfPagesText(
      pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength)
    );
    assert.strictEqual(pdfPages.length, 2, "Doit extraire les 2 pages du PDF");
    assert.strictEqual(pdfPages[0].page, 1);
    assert.ok(pdfPages[0].text.includes("Bonjour Phase 1"));
    assert.strictEqual(pdfPages[1].page, 2);
    assert.ok(pdfPages[1].text.includes("Criteres (selection)"));

    // 3l. Réindexation cloud complète depuis le navigateur (EM_CLOUD_FILES.reindexAllCloudFiles)
    const upsertedBatches = [];
    winCtx.EM_CLOUD.listLibraryFiles = async () => [
      { id: 1, semester_id: "s7-2026-2027", subject_slug: "projet", course_id: "rb", rel_path: "courses/projet/rb/notes.md", r2_key: "users/u/s7/courses/projet/rb/notes.md", mime_type: "text/markdown" },
      { id: 2, semester_id: "s7-2026-2027", subject_slug: "projet", course_id: "rb", rel_path: "courses/projet/rb/deja.md", r2_key: "users/u/s7/courses/projet/rb/deja.md", mime_type: "text/markdown" },
      { id: 3, semester_id: "s7-2026-2027", subject_slug: "projet", course_id: "rb", rel_path: "courses/projet/rb/img.png", r2_key: "users/u/s7/courses/projet/rb/img.png", mime_type: "image/png" },
    ];
    winCtx.EM_CLOUD.listIndexedRagPaths = async () => new Set(["courses/projet/rb/deja.md"]);
    winCtx.EM_CLOUD.getSignedR2Url = async () => "https://r2.example.com/notes.md";
    winCtx.EM_CLOUD.upsertRagChunks = async (payload) => {
      upsertedBatches.push(payload);
      return payload.chunks.length;
    };
    winCtx.fetch = async () => ({
      ok: true,
      status: 200,
      blob: async () => ({
        size: 64,
        type: "text/markdown",
        text: async () => "# Resume\nContenu indexe depuis le navigateur.",
        arrayBuffer: async () => new ArrayBuffer(0),
      }),
    });
    const reindexOut = await winCtx.EM_CLOUD_FILES.reindexAllCloudFiles({ semesterId: "s7-2026-2027", force: false });
    assert.strictEqual(reindexOut.sync.indexed, 1, "Seul notes.md devait être indexé");
    assert.strictEqual(reindexOut.sync.skipped, 1, "deja.md devait être ignoré");
    assert.strictEqual(reindexOut.sync.failed, 0);
    assert.strictEqual(upsertedBatches.length, 1);
    assert.strictEqual(upsertedBatches[0].relPath, "courses/projet/rb/notes.md");

    // 4. EV-28 : migration halfvec(768) + purge RPC + images notes R2 + archive .zip
    const mig0008 = fs.readFileSync(
      path.join(__dirname, "..", "supabase", "migrations", "0008_ev28_halfvec_and_archive.sql"),
      "utf8"
    );
    assert.match(mig0008, /alter column embedding type halfvec\(768\)/i);
    assert.match(mig0008, /halfvec_cosine_ops/i);
    assert.match(mig0008, /p_query_embedding halfvec\(768\)/i);
    assert.match(mig0008, /create or replace function public\.purge_rag_chunks_for_semester/i);

    const commonSrc = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
    assert.ok(commonSrc.includes('r2:\\/\\/(users\\/[^()\\s]+)'), "common.js doit supporter les images r2://");
    assert.match(commonSrc, /hydrateR2Images/);

    const dbSrc = fs.readFileSync(path.join(__dirname, "..", "js", "db.js"), "utf8");
    assert.doesNotMatch(dbSrc, /data:\$\{mime\};base64/, "db.js ne doit plus stocker d'images base64 en mode cloud");
    assert.match(dbSrc, /uploadNoteImage/);

    // 4b. Test uploadNoteImage (retourne r2:// et enregistre category="note")
    const registeredRows = [];
    winCtx.EM_CLOUD.getSession = () => ({ user: { id: "user-ev28" }, access_token: "tok" });
    winCtx.EM_CLOUD.getMyStorageUsage = async () => ({ used_bytes: 0, quota_bytes: QUOTA_500, file_count: 0 });
    winCtx.EM_CLOUD.getSignedR2Url = async (key, op) => `https://r2.example.com/${op}/${key}`;
    winCtx.EM_CLOUD.registerLibraryFile = async (row) => { registeredRows.push(row); return row; };
    winCtx.fetch = async () => ({ ok: true, status: 200 });
    const imgFile = { name: "schema.png", size: 1234, type: "image/png" };
    const upImg = await winCtx.EM_CLOUD_FILES.uploadNoteImage({
      semesterId: "s7-2026-2027",
      subjectSlug: "acsp",
      courseId: "c1",
      file: imgFile,
    });
    assert.ok(upImg.url.startsWith("r2://users/user-ev28/s7-2026-2027/courses/acsp/c1/assets/"));
    assert.strictEqual(registeredRows[0].category, "note");

    // 4c. Test module archive .zip (zero-CDN STORE + UTF-8 + arborescence lisible)
    const archiveSrc = fs.readFileSync(path.join(__dirname, "..", "js", "semester-archive.js"), "utf8");
    vm.runInContext(archiveSrc, winCtx);
    const subjMap = new Map([
      ["acsp", {
        slug: "acsp",
        shortName: "ACSP",
        courses: [{ id: "c1", title: "Cours 1" }],
        tdItems: [{ id: "td-1", title: "TD 1" }],
        examItems: [{ id: "ex-1", title: "Partiel 2026" }],
        complementItems: [{ id: "cmp-1", title: "Polycopié" }],
      }],
    ]);
    assert.strictEqual(
      winCtx.EM_ARCHIVE.resolveReadableFilePath("S7-2026-2027", subjMap, {
        subject_slug: "acsp", course_id: "c1", rel_path: "courses/acsp/c1/slides.pdf",
      }),
      "S7-2026-2027/ACSP/cours/Cours 1/supports/slides.pdf"
    );
    assert.strictEqual(
      winCtx.EM_ARCHIVE.resolveReadableFilePath("S7-2026-2027", subjMap, {
        subject_slug: "acsp", course_id: "c1", rel_path: "courses/acsp/c1/assets/fig.png",
      }),
      "S7-2026-2027/ACSP/cours/Cours 1/notes/assets/fig.png"
    );
    assert.strictEqual(
      winCtx.EM_ARCHIVE.resolveReadableFilePath("S7-2026-2027", subjMap, {
        subject_slug: "acsp", course_id: "__item_td_td-1_primary__", rel_path: "enonce.pdf",
      }),
      "S7-2026-2027/ACSP/td-tp/TD 1/enonces/enonce.pdf"
    );
    assert.strictEqual(
      winCtx.EM_ARCHIVE.resolveReadableFilePath("S7-2026-2027", subjMap, {
        subject_slug: "acsp", course_id: "__item_exam_ex-1_correction__", rel_path: "corr.pdf",
      }),
      "S7-2026-2027/ACSP/examens/Partiel 2026/corriges/corr.pdf"
    );

    const zipBytes = winCtx.EM_ARCHIVE.buildZipBytes([
      { path: "S7-2026-2027/archive-manifest.json", data: '{"ok":true}' },
      { path: "S7-2026-2027/ACSP/cours/Cours 1/notes/Résumé éàü.md", data: "# Bonjour $\\alpha$" },
    ]);
    const extracted = await winCtx.EM_ARCHIVE.readZipEntries(zipBytes);
    assert.strictEqual(extracted.size, 2);
    assert.strictEqual(Buffer.from(extracted.get("S7-2026-2027/archive-manifest.json")).toString("utf8"), '{"ok":true}');
    assert.strictEqual(Buffer.from(extracted.get("S7-2026-2027/ACSP/cours/Cours 1/notes/Résumé éàü.md")).toString("utf8"), "# Bonjour $\\alpha$");

    // 5. EV-29/EV-30 : Indexation auto des notes/résumés cloud + recherche hybride Gemini + garde-fou modèle
    const mig0010Filter = fs.readFileSync(
      path.join(__dirname, "..", "supabase", "migrations", "0010_ev30_rag_embeddings_table.sql"),
      "utf8"
    );
    assert.match(mig0010Filter, /p_embedding_model text default null/i);
    assert.match(mig0010Filter, /e\.model = coalesce\(nullif\(btrim\(p_embedding_model\), ''\), 'gemini-embedding-001'\)/i);
    assert.match(mig0010Filter, /geminiEmbeddedCount/);
    assert.match(mig0010Filter, /otherEmbeddedCount/);
    const mig0011 = fs.readFileSync(
      path.join(__dirname, "..", "supabase", "migrations", "0011_ev30_drop_legacy_rag_columns.sql"),
      "utf8"
    );
    assert.match(mig0011, /drop index if exists public\.idx_rag_chunks_embedding_hnsw/i);
    assert.match(mig0011, /drop column if exists embedding;/i);
    assert.match(mig0011, /drop column if exists embedding_model;/i);

    assert.match(dbSrc, /indexCloudNote/);
    assert.match(dbSrc, /deleteCloudNoteFromRag/);
    assert.match(dbSrc, /indexCloudResume/);

    // 5a. Liens directs buildSourceHref pour les notes et résumés cloud
    assert.strictEqual(
      winCtx.EM_RAG.buildSourceHref({ relPath: "notes/ro/cm1/note-123.md", subjectSlug: "ro", docKind: "note" }),
      "cours.html?slug=ro&id=cm1&tab=contenu&note=note-123.md"
    );
    assert.strictEqual(
      winCtx.EM_RAG.buildSourceHref({ relPath: "resumes/ro/cm1/resume.md", subjectSlug: "ro", docKind: "resume" }),
      "cours.html?slug=ro&id=cm1&tab=resume"
    );

    // 5b. Normalisation L2 et arrondi à 6 décimales des vecteurs 768 dims
    const rawVec = new Array(768).fill(0);
    rawVec[0] = 3;
    rawVec[1] = 4;
    const normVec = winCtx.EM_RAG.normalizeAndRoundVector(rawVec);
    assert.strictEqual(normVec.length, 768);
    assert.strictEqual(normVec[0], 0.6);
    assert.strictEqual(normVec[1], 0.8);
    assert.strictEqual(winCtx.EM_RAG.normalizeAndRoundVector([1, 2, 3]), null, "Dimension != 768 refusée");

    // 5c. indexCloudNote & indexCloudResume (avec embedding Gemini auto) + suppression sur texte vide
    const unitVec = new Array(768).fill(0);
    unitVec[0] = 1;
    const ragOps = [];
    const deletedOps = [];
    winCtx.EM_GEMINI = { geminiApiKey: async () => "AIza-cloud-test" };
    winCtx.EM_DB = {
      getSubject: async () => ({ slug: "ro", name: "Recherche Opérationnelle", courses: [{ id: "cm1", title: "Simplexe" }] }),
      getAllSubjects: async () => [{ slug: "ro", name: "Recherche Opérationnelle", courses: [{ id: "cm1", title: "Simplexe" }] }],
      DB: {
        getAll: async () => [
          {
            slug: "ro",
            courseId: "cm1",
            cloudNotes: [{ name: "note-a.md", title: "Pivot", text: "# Pivot\nRègle de Bland." }],
            resume: { text: "# Synthèse\nThéorème fondamental du simplexe." },
          },
        ],
      },
    };
    winCtx.EM_CLOUD.upsertRagChunks = async (payload) => { ragOps.push(payload); return payload.chunks.length; };
    winCtx.EM_CLOUD.deleteRagChunksForFile = async (payload) => { deletedOps.push(payload); return true; };
    winCtx.fetch = async (url, opts) => {
      if (String(url).includes(":batchEmbedContents")) {
        const body = JSON.parse(opts.body);
        assert.strictEqual(body.requests[0].outputDimensionality, 768);
        assert.strictEqual(body.requests[0].taskType, "RETRIEVAL_DOCUMENT");
        return {
          ok: true,
          status: 200,
          json: async () => ({ embeddings: body.requests.map(() => ({ values: unitVec })) }),
        };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const noteCount = await winCtx.EM_CLOUD_FILES.indexCloudNote({
      semesterId: "s7-2026-2027",
      subjectSlug: "ro",
      courseId: "cm1",
      noteName: "note-123.md",
      title: "Algorithme du simplexe",
      text: "# Dualité\nThéorème faible et fort de la dualité.",
    });
    assert.strictEqual(noteCount, 1);
    assert.strictEqual(ragOps[0].relPath, "notes/ro/cm1/note-123.md");
    assert.strictEqual(ragOps[0].docKind, "note");
    assert.strictEqual(ragOps[0].chunks[0].heading, "Dualité");
    assert.strictEqual(ragOps[0].chunks[0].embeddingModel, "gemini-embedding-001");
    assert.strictEqual(ragOps[0].chunks[0].embedding.length, 768);

    await winCtx.EM_CLOUD_FILES.indexCloudNote({
      semesterId: "s7-2026-2027",
      subjectSlug: "ro",
      courseId: "cm1",
      noteName: "note-123.md",
      title: "Vide",
      text: "   ",
    });
    assert.strictEqual(deletedOps.length, 1);
    assert.strictEqual(deletedOps[0].relPath, "notes/ro/cm1/note-123.md");

    await winCtx.EM_CLOUD_FILES.deleteCloudNoteFromRag({
      semesterId: "s7-2026-2027",
      subjectSlug: "ro",
      courseId: "cm1",
      noteName: "note-123.md",
    });
    assert.strictEqual(deletedOps.length, 2);

    const resumeCount = await winCtx.EM_CLOUD_FILES.indexCloudResume({
      semesterId: "s7-2026-2027",
      subjectSlug: "ro",
      courseId: "cm1",
      text: "# Résumé\nConditions KKT.",
    });
    assert.strictEqual(resumeCount, 1);
    assert.strictEqual(ragOps[1].relPath, "resumes/ro/cm1/resume.md");
    assert.strictEqual(ragOps[1].docKind, "resume");
    assert.strictEqual(ragOps[1].title, "Résumé — Simplexe");
    assert.strictEqual(ragOps[1].chunks[0].embeddingModel, "gemini-embedding-001");

    // 5d. reindexAllCloudFiles inclut désormais les notes cloud et résumés manquants
    ragOps.length = 0;
    winCtx.EM_CLOUD.listLibraryFiles = async () => [];
    winCtx.EM_CLOUD.listIndexedRagPaths = async () => new Set();
    const fullReindex = await winCtx.EM_CLOUD_FILES.reindexAllCloudFiles({ semesterId: "s7-2026-2027", force: false });
    assert.strictEqual(fullReindex.sync.notesIndexed, 1);
    assert.strictEqual(fullReindex.sync.resumesIndexed, 1);
    assert.strictEqual(fullReindex.sync.indexed, 2);
    assert.strictEqual(ragOps[0].relPath, "notes/ro/cm1/note-a.md");
    assert.strictEqual(ragOps[1].relPath, "resumes/ro/cm1/resume.md");

    // 5e. Recherche hybride cloud : pure Gemini -> p_query_embedding envoyé sans filtre modèle
    let searchBodies = [];
    winCtx.EM_RAG.invalidateCloudEmbeddingStats();
    winCtx.EM_CLOUD.getRagEmbeddingModelStats = async () => ({
      model: "gemini-embedding-001", geminiCount: 10, otherCount: 0, pendingCount: 0, hasTargetModel: true, hasOtherModel: false,
    });
    winCtx.fetch = async (url, opts) => {
      if (String(url).includes(":embedContent")) {
        const body = JSON.parse(opts.body);
        assert.strictEqual(body.taskType, "RETRIEVAL_QUERY");
        return { ok: true, status: 200, json: async () => ({ embedding: { values: unitVec } }) };
      }
      searchBodies.push(JSON.parse(opts.body));
      return {
        ok: true,
        status: 200,
        json: async () => [{ rel_path: "notes/ro/cm1/note-a.md", subject_slug: "ro", subject_name: "RO", doc_kind: "note", title: "Pivot", page: null, heading: "Pivot", content: "Règle de Bland", score: 0.03, mode: "hybrid" }],
      };
    };
    const hybridRes = await winCtx.EM_RAG.search({ query: "règle de Bland", scope: "subject", slug: "ro" });
    assert.strictEqual(hybridRes.mode, "hybrid");
    assert.strictEqual(searchBodies[0].p_query_embedding.length, 768);
    assert.strictEqual(searchBodies[0].p_embedding_model, undefined);

    // 5f. Garde-fou : vecteurs Ollama seuls -> jamais de p_query_embedding Gemini envoyé
    searchBodies = [];
    winCtx.EM_RAG.invalidateCloudEmbeddingStats();
    winCtx.EM_CLOUD.getRagEmbeddingModelStats = async () => ({
      model: "gemini-embedding-001", geminiCount: 0, otherCount: 7280, pendingCount: 7280, hasTargetModel: false, hasOtherModel: true,
    });
    await winCtx.EM_RAG.search({ query: "règle de Bland", scope: "subject", slug: "ro" });
    assert.strictEqual(searchBodies[0].p_query_embedding, null, "Ne doit jamais comparer Gemini vs Ollama");

    // 5g. Vecteurs mixtes : envoie p_embedding_model, et replie en BM25 si migration 0009 absente
    searchBodies = [];
    winCtx.EM_RAG.invalidateCloudEmbeddingStats();
    winCtx.EM_CLOUD.getRagEmbeddingModelStats = async () => ({
      model: "gemini-embedding-001", geminiCount: 2, otherCount: 7280, pendingCount: 7280, hasTargetModel: true, hasOtherModel: true,
    });
    winCtx.fetch = async (url, opts) => {
      if (String(url).includes(":embedContent")) {
        return { ok: true, status: 200, json: async () => ({ embedding: { values: unitVec } }) };
      }
      const b = JSON.parse(opts.body);
      searchBodies.push(b);
      if (b.p_embedding_model) {
        return { ok: false, status: 404, clone() { return { text: async () => "p_embedding_model not found" }; } };
      }
      return { ok: true, status: 200, json: async () => [] };
    };
    const safeFallback = await winCtx.EM_RAG.search({ query: "règle de Bland", scope: "subject", slug: "ro" });
    assert.strictEqual(searchBodies.length, 2);
    assert.strictEqual(searchBodies[0].p_embedding_model, "gemini-embedding-001");
    assert.strictEqual(searchBodies[1].p_query_embedding, null, "Doit replier en BM25 si migration 0009 absente");
    assert.strictEqual(safeFallback.mode, "bm25");

    // 5h. computeMissingCloudEmbeddings met à jour les chunks manquants par lots
    const patched = [];
    let listCalls = 0;
    winCtx.EM_CLOUD.getRagEmbeddingModelStats = async () => ({
      model: "gemini-embedding-001", geminiCount: 0, otherCount: 0, pendingCount: 2, hasTargetModel: false, hasOtherModel: false,
    });
    winCtx.EM_CLOUD.listRagChunksMissingEmbedding = async () => {
      listCalls++;
      if (listCalls === 1) {
        return [
          { id: 10, title: "CM1", subject_name: "RO", heading: "Intro", content: "Texte 1" },
          { id: 11, title: "CM1", subject_name: "RO", heading: "Suite", content: "Texte 2" },
        ];
      }
      return [];
    };
    winCtx.EM_CLOUD.updateRagChunkEmbedding = async (row) => { patched.push(row); return true; };
    winCtx.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ embeddings: body.requests.map(() => ({ values: unitVec })) }) };
    };
    const vecOut = await winCtx.EM_CLOUD_FILES.computeMissingCloudEmbeddings({ semesterId: "s7-2026-2027", apiKey: "AIza-cloud-test" });
    assert.strictEqual(vecOut.computed, 2);
    assert.strictEqual(vecOut.failed, 0);
    assert.strictEqual(patched.length, 2);
    assert.strictEqual(patched[0].embeddingModel, "gemini-embedding-001");
    assert.strictEqual(patched[0].embedding.length, 768);

    // 5i. replaceSourceFile en mode cloud : réutilise r2Key, préserve subject_slug/course_id/category et réindexe RAG
    {
      const putCalls = [];
      let patchedMeta = null;
      let registerCalls = 0;
      let upsertedRag = null;
      winCtx.EM_CLOUD.getSession = () => ({ access_token: "tok", user: { id: "user-uuid-99" } });
      winCtx.EM_CLOUD.getMyStorageUsage = async () => ({
        used_bytes: 490 * 1024 * 1024,
        quota_bytes: 500 * 1024 * 1024,
        file_count: 10,
      });
      winCtx.EM_CLOUD.getSignedR2Url = async (key, op, extra) => {
        putCalls.push({ key, op, extra });
        return `https://r2.example/${key}`;
      };
      winCtx.EM_CLOUD.updateLibraryFileMetadata = async (args) => {
        patchedMeta = args;
        return {
          id: "row-1",
          r2_key: args.r2Key,
          subject_slug: "edp",
          course_id: "cm1",
          category: "attachment",
          size_bytes: args.sizeBytes,
        };
      };
      winCtx.EM_CLOUD.registerLibraryFile = async () => { registerCalls++; return null; };
      winCtx.EM_CLOUD.upsertRagChunks = async (args) => { upsertedRag = args; return args.chunks.length; };
      winCtx.fetch = async (url, opts) => {
        if (opts?.method === "PUT") return { ok: true, status: 200 };
        return { ok: true, status: 200, json: async () => ({}) };
      };
      const fakePdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Length 42 >>\nstream\nBT /F1 12 Tf (Surligne Cloud) Tj ET\nendstream\nendobj\n%%EOF", "latin1");
      const fakeFile = {
        name: "Cours1_surligne.pdf",
        type: "application/pdf",
        size: 12 * 1024 * 1024,
        arrayBuffer: async () => fakePdfBytes.buffer.slice(fakePdfBytes.byteOffset, fakePdfBytes.byteOffset + fakePdfBytes.byteLength),
      };
      const r2Key = "users/user-uuid-99/s7-2026-2027/EDP/Cours/Cours1.pdf";
      const replOut = await winCtx.EM_CLOUD_FILES.replaceSourceFile({
        r2Key,
        relPath: "EDP/Cours/Cours1.pdf",
        semesterId: "s7-2026-2027",
        file: fakeFile,
        oldSizeBytes: 11 * 1024 * 1024,
      });
      assert.strictEqual(replOut.ok, true);
      assert.strictEqual(putCalls.length, 1);
      assert.strictEqual(putCalls[0].key, r2Key);
      assert.strictEqual(putCalls[0].op, "put");
      assert.strictEqual(patchedMeta.r2Key, r2Key);
      assert.strictEqual(registerCalls, 0, "Ne doit pas écraser subject_slug/course_id/category via upsert si la ligne existe");
      assert.strictEqual(upsertedRag.subjectSlug, "edp", "Doit réindexer avec le subject_slug préservé");
      assert.strictEqual(upsertedRag.relPath, "EDP/Cours/Cours1.pdf");
      assert.strictEqual(replOut.rag.indexed, true);
    }

    // 5j. api/r2-presign.js : soustrait la taille existante lors du remplacement d'une clé R2 près du quota
    {
      const savedEnv = { ...process.env };
      const savedFetch = global.fetch;
      try {
        process.env.EDUC_MATHS_CLOUD_MODE = "true";
        process.env.R2_ACCOUNT_ID = "acc123";
        process.env.R2_ACCESS_KEY_ID = "key123";
        process.env.R2_SECRET_ACCESS_KEY = "sec123";
        process.env.R2_BUCKET_NAME = "bucket123";
        process.env.SUPABASE_URL = "https://supa.example";
        process.env.SUPABASE_ANON_KEY = "anon123";
        global.fetch = async (url) => {
          const u = String(url);
          if (u.includes("/auth/v1/user")) {
            return { ok: true, status: 200, json: async () => ({ id: "user-1", email: "ok@example.com" }) };
          }
          if (u.includes("/rest/v1/rpc/get_my_storage_usage")) {
            return { ok: true, status: 200, json: async () => ({ used_bytes: 490 * 1024 * 1024, quota_bytes: 500 * 1024 * 1024 }) };
          }
          if (u.includes("/rest/v1/library_files?r2_key=")) {
            return { ok: true, status: 200, json: async () => [{ size_bytes: 40 * 1024 * 1024 }] };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        };
        const r2Handler = require("../api/r2-presign.js");
        let statusCode = 0;
        let jsonBody = null;
        const fakeRes = {
          status(c) { statusCode = c; return this; },
          json(b) { jsonBody = b; return this; },
        };
        await r2Handler({
          method: "POST",
          headers: { authorization: "Bearer valid-jwt" },
          body: { key: "users/user-1/s7-2026-2027/EDP/Cours1.pdf", operation: "put", sizeBytes: 42 * 1024 * 1024 },
        }, fakeRes);
        assert.strictEqual(statusCode, 200, "Remplacement 40 Mo -> 42 Mo doit passer avec 10 Mo restants");
        assert.strictEqual(jsonBody.method, "PUT");
      } finally {
        global.fetch = savedFetch;
        for (const k of Object.keys(process.env)) {
          if (!(k in savedEnv)) delete process.env[k];
        }
        Object.assign(process.env, savedEnv);
      }
    }

    // 6. EV-30 : Table séparée public.rag_embeddings + limiteur Gemini (100/min, 1000/jour)
    const mig0010 = fs.readFileSync(
      path.join(__dirname, "..", "supabase", "migrations", "0010_ev30_rag_embeddings_table.sql"),
      "utf8"
    );
    assert.match(mig0010, /create table if not exists public\.rag_embeddings/i);
    assert.match(mig0010, /unique\s*\(chunk_id,\s*model\)/i);
    assert.match(mig0010, /on delete cascade/i);
    assert.match(mig0010, /create or replace function public\.list_rag_chunks_missing_embedding/i);
    assert.match(mig0010, /join public\.rag_embeddings e/i);
    assert.match(mig0010, /'separateEmbeddings',\s*true/i);
    assert.match(mig0010, /on conflict \(chunk_id, model\) do nothing/i);

    assert.strictEqual(winCtx.EM_RAG.GEMINI_EMBED_RPM_LIMIT, 100);
    assert.strictEqual(winCtx.EM_RAG.GEMINI_EMBED_RPD_LIMIT, 1000);

    // 6a. Test de la fenêtre glissante 100/min (attente automatique + rejet immédiat si waitForMinute=false)
    winCtx.EM_RAG.resetGeminiEmbedQuotaForTests();
    let fakeNow = Date.UTC(2026, 11, 27, 15, 0, 0);
    const waited = [];
    const fakeSleep = async (ms) => { waited.push(ms); fakeNow += ms; };
    await winCtx.EM_RAG.reserveGeminiEmbedQuota(80, { nowFn: () => fakeNow, sleepFn: fakeSleep });
    await winCtx.EM_RAG.reserveGeminiEmbedQuota(20, { nowFn: () => fakeNow, sleepFn: fakeSleep });
    assert.strictEqual(waited.length, 0, "100/min exact doit passer sans pause");

    let minuteBlocked = false;
    try {
      await winCtx.EM_RAG.reserveGeminiEmbedQuota(1, { waitForMinute: false, nowFn: () => fakeNow });
    } catch (err) {
      minuteBlocked = err.code === "GEMINI_MINUTE_QUOTA" && err.status === 429;
    }
    assert.strictEqual(minuteBlocked, true, "Le 101e embedding dans la minute doit être refusé en mode non-bloquant");

    await winCtx.EM_RAG.reserveGeminiEmbedQuota(25, {
      waitForMinute: true,
      nowFn: () => fakeNow,
      sleepFn: fakeSleep,
      onWait: (w) => { assert.ok(w.waitMs >= 500); },
    });
    assert.strictEqual(waited.length, 1, "Le mode batch doit patienter le temps nécessaire pour respecter 100/min");

    // 6b. Test de la limite quotidienne 1000/jour + réinitialisation le lendemain UTC
    let remainingBudget = 1000 - 125;
    while (remainingBudget > 0) {
      const step = Math.min(100, remainingBudget);
      fakeNow += 61000;
      await winCtx.EM_RAG.reserveGeminiEmbedQuota(step, { nowFn: () => fakeNow, sleepFn: fakeSleep });
      remainingBudget -= step;
    }
    assert.strictEqual(winCtx.EM_RAG.getGeminiEmbedQuotaStatus(fakeNow).dailyRemaining, 0);

    let dailyBlocked = false;
    try {
      await winCtx.EM_RAG.reserveGeminiEmbedQuota(1, { waitForMinute: true, nowFn: () => fakeNow, sleepFn: fakeSleep });
    } catch (err) {
      dailyBlocked = err.code === "GEMINI_DAILY_QUOTA" && err.status === 429;
    }
    assert.strictEqual(dailyBlocked, true, "Le 1001e embedding du jour doit être bloqué proprement");

    // 6c. computeMissingCloudEmbeddings s'arrête sans appel réseau quand le quota jour est épuisé
    let fetchCallsWhenExhausted = 0;
    winCtx.fetch = async () => { fetchCallsWhenExhausted++; return { ok: true, status: 200, json: async () => ({}) }; };
    const origNow = Date.now;
    Date.now = () => fakeNow;
    try {
      const exhaustedRes = await winCtx.EM_CLOUD_FILES.computeMissingCloudEmbeddings({
        semesterId: "s7-2026-2027",
        apiKey: "AIza-cloud-test",
      });
      assert.strictEqual(exhaustedRes.stoppedByQuota, true);
      assert.strictEqual(exhaustedRes.quotaReason, "daily");
      assert.strictEqual(exhaustedRes.computed, 0);
      assert.strictEqual(fetchCallsWhenExhausted, 0, "Aucun appel réseau ne doit partir quand le quota jour est épuisé");
    } finally {
      Date.now = origNow;
    }

    // Lendemain UTC -> quota remis à 0
    const nextDay = fakeNow + 24 * 60 * 60 * 1000;
    assert.strictEqual(winCtx.EM_RAG.getGeminiEmbedQuotaStatus(nextDay).used, 0);
    assert.strictEqual(winCtx.EM_RAG.getGeminiEmbedQuotaStatus(nextDay).dailyRemaining, 1000);
    winCtx.EM_RAG.resetGeminiEmbedQuotaForTests();

    console.log("cloud-adapter.test.js: OK");
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
