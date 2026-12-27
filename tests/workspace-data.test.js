const { fs, assert, loadScript } = require('./helpers');

async function run() {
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

    // Validation des chemins multi-semestres dans common.js (PDF via lecteur.html par défaut, images/texte natifs, autres en repli)
    const commonWin = loadScript('js/common.js').window;
    assert.ok(commonWin.EM_COMMON.renderMarkdown('[Cours S8](S8-2026-2027/Algebre/cours.pdf)').includes('href="lecteur.html?src=S8-2026-2027%2FAlgebre%2Fcours.pdf'));
    assert.ok(commonWin.EM_COMMON.renderMarkdown('![Schema](S7-2026-2027/EDP/notes/assets/fig%201.png)').includes('href="S7-2026-2027/EDP/notes/assets/fig%201.png"'));
    assert.ok(commonWin.EM_COMMON.renderMarkdown('[Doc](S8-2026-2027/Algebre/fiche.docx)').includes('lecteur.html?src=S8-2026-2027%2FAlgebre%2Ffiche.docx'));
    assert.doesNotMatch(commonWin.EM_COMMON.renderMarkdown('![Bad](data/state.json)'), /<img/);
    assert.doesNotMatch(commonWin.EM_COMMON.renderMarkdown('![Bad](js/db.js)'), /<img/);
    assert.ok(commonWin.EM_COMMON.renderMarkdown('[Ext](https://example.com/cours.pdf)').includes('href="https://example.com/cours.pdf"'));
    // Les PDF s'ouvrent par défaut dans lecteur.html (toolbar Remplacer la source + chat contextuel)
    assert.ok(commonWin.EM_COMMON.resolveLibraryOpenUrl('S7-2026-2027/EDP/Cours1.pdf', 'Cours 1', { slug: 'edp', courseId: 'c1' }).startsWith('lecteur.html?src=S7-2026-2027%2FEDP%2FCours1.pdf'));
    assert.strictEqual(commonWin.EM_COMMON.resolveLibraryOpenUrl('S7-2026-2027/EDP/fig.png', 'Fig'), 'S7-2026-2027/EDP/fig.png');
    const lecteurHtml = fs.readFileSync('lecteur.html', 'utf8');
    assert.ok(lecteurHtml.includes('id="replace-source-btn"'));
    assert.ok(lecteurHtml.includes('id="replace-source-modal"'));
    assert.ok(lecteurHtml.includes('id="reader-dropzone"'));
    assert.ok(lecteurHtml.includes('src="js/pdf-annotator.js"'));
    assert.ok(fs.existsSync('vendor/pdfjs/pdf.min.js'));
    assert.ok(fs.existsSync('vendor/pdfjs/pdf.worker.min.js'));
    assert.ok(fs.existsSync('vendor/pdf-lib/pdf-lib.min.js'));
    // Vérifie le bouton Remplacer dupliqué sur les lignes de fichiers (cloud-files, app-item, app-matiere)
    assert.ok(fs.readFileSync('js/cloud-files.js', 'utf8').includes('data-cf-uni-replace'));
    assert.ok(fs.readFileSync('js/app-item.js', 'utf8').includes('data-up-replace'));
    assert.ok(fs.readFileSync('js/app-matiere.js', 'utf8').includes('data-exam-lib-replace'));
    // Tests unitaires des helpers géométriques & écriture PDF /Highlight via vendor/pdf-lib
    const annotWin = loadScript('js/pdf-annotator.js').window;
    const mergedRects = annotWin.EM_PDF_ANNOTATOR.mergeLineRects([
      [10, 100, 50, 112],
      [52, 100, 90, 112],
      [10, 80, 60, 92],
    ]);
    assert.strictEqual(mergedRects.length, 2);
    assert.deepStrictEqual(mergedRects[0], [10, 100, 90, 112]);
    const quads = annotWin.EM_PDF_ANNOTATOR.rectsToQuadPoints(mergedRects);
    assert.strictEqual(quads.length, 16);
    assert.deepStrictEqual(annotWin.EM_PDF_ANNOTATOR.quadPointsToRects(quads), mergedRects);
    // pdf.js renvoie Uint8ClampedArray pour a.color : ne doit jamais retomber sur jaune !
    const normGreen = annotWin.EM_PDF_ANNOTATOR.normalizePdfColor(new Uint8ClampedArray([74, 222, 128]));
    assert.strictEqual(normGreen.css, 'rgba(74, 222, 128, 0.38)');
    const pdfLibCtx = loadScript('vendor/pdf-lib/pdf-lib.min.js').window;
    const createdDoc = await pdfLibCtx.PDFLib.PDFDocument.create();
    const pg = createdDoc.addPage([400, 600]);
    annotWin.EM_PDF_ANNOTATOR.applyHighlightAnnotationsToPdfLib(pdfLibCtx.PDFLib, createdDoc, {
      newAnnotations: [{ pageNum: 1, rectsPdf: [[50, 500, 180, 514]], rgb: [0.29, 0.87, 0.50], contents: '' }],
      deletedExisting: [],
    });
    const outBytes = await createdDoc.save();
    const reloaded = await pdfLibCtx.PDFLib.PDFDocument.load(outBytes);
    const annotsArr = reloaded.getPages()[0].node.Annots();
    assert.ok(annotsArr && annotsArr.size() === 1, 'Doit enregistrer 1 annotation /Highlight dans le PDF');
    const savedAnnotDict = reloaded.context.lookup(annotsArr.get(0));
    assert.strictEqual(savedAnnotDict.get(pdfLibCtx.PDFLib.PDFName.of('Contents')), undefined, 'Un surlignage pur ne doit pas créer de bulle /Contents dans Edge');
    // Suppression de l'annotation existante via bbox
    annotWin.EM_PDF_ANNOTATOR.applyHighlightAnnotationsToPdfLib(pdfLibCtx.PDFLib, reloaded, {
      newAnnotations: [],
      deletedExisting: [{ pageNum: 1, bbox: [49.5, 499.5, 180.5, 514.5] }],
    });
    assert.strictEqual(reloaded.getPages()[0].node.Annots().size(), 0, 'Doit supprimer l’annotation ciblée');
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

  // Vérifie que fetchLibraryFileBlock (source unique dans common.js) rejette les erreurs HTTP / réponses HTML
  {
    const commonSrc = fs.readFileSync('js/common.js', 'utf8');
    const coursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
    assert.match(commonSrc, /if \(!res\.ok\) return null;/);
    assert.match(commonSrc, /text\\\/html/);
    assert.match(coursSrc, /EM_COMMON\.fetchLibraryFileBlock\(/);
    assert.doesNotMatch(coursSrc, /async function fetchLibraryFileBlock\(/);
    const geminiSrc = fs.readFileSync('js/ai-gemini.js', 'utf8');
    assert.match(geminiSrc, /empty, corrupted, or malformed/);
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

}

if (require.main === module) {
  run().then(() => console.log('workspace-data tests passed'));
}
module.exports = { run };
