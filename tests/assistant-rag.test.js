const { fs, assert, vm, loadScript } = require('./helpers');

async function run() {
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
    const formatSrc = fs.readFileSync('js/cours-dictation-format.js', 'utf8');
    const notesSrc = fs.readFileSync('js/cours-notes.js', 'utf8');
    assert.match(formatSrc, /sourceType\s*=\s*"transcript"/);
    assert.match(appCoursSrc, /excludeNoteName\s*=\s*EM_COURS_NOTES\.getCurrentNoteName\(\)/);
    assert.match(notesSrc, /sourceType:\s*"note"/);
    assert.match(notesSrc, /clearNoteFormatUndoFn/);
    assert.match(notesSrc, /getElementById\("format-note-btn"\)/);
    assert.match(notesSrc, /getElementById\("undo-format-note-btn"\)/);
    assert.match(notesSrc, /\(mise en forme IA\)/);

    // Vérifie le comportement réel de hasTimestampMarkers() extrait de cours-dictation-format.js
    const tsFnMatch = formatSrc.match(/function hasTimestampMarkers\(text\)\s*\{[\s\S]*?\n\}/);
    assert.ok(tsFnMatch, 'hasTimestampMarkers doit exister dans js/cours-dictation-format.js');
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
    assert.match(asstHtml, /id="ctx-tree"/);
    assert.match(asstHtml, /id="ctx-tree-search"/);
    assert.match(asstHtml, /id="ctx-tree-toggle-all"/);
    assert.match(asstHtml, /id="ctx-tree-clear"/);
    assert.match(asstHtml, /<option value="auto" selected>/);
    assert.match(asstHtml, /class="two-col assistant-layout"/);
    assert.match(asstHtml, /<script src="js\/context-chat\.js"><\/script>\s*<script src="js\/app-assistant\.js"><\/script>/);

    const appAsstSrc = fs.readFileSync('js/app-assistant.js', 'utf8');
    assert.match(appAsstSrc, /em_assistant_ctx_selection/);
    assert.match(appAsstSrc, /data-ctx-subject/);
    assert.match(appAsstSrc, /data-ctx-course-key/);
    assert.match(appAsstSrc, /cb\.indeterminate = !isWhole && checkedCount > 0/);
    assert.match(appAsstSrc, /ragParams\.scope = "selection"/);
    assert.match(appAsstSrc, /resolveEffectiveCtxMode\(sel, ragScope\)/);

    // Vérifie le comportement réel du switch intelligent RAG / pièces jointes
    const switchFnMatch = appAsstSrc.match(/function resolveEffectiveCtxMode\(summary, selectedMode = "auto"\)\s*\{[\s\S]*?\n\}/);
    assert.ok(switchFnMatch, 'resolveEffectiveCtxMode doit exister dans js/app-assistant.js');
    const switchSandbox = {};
    vm.runInNewContext(`${switchFnMatch[0]}; this.resolveEffectiveCtxMode = resolveEffectiveCtxMode;`, switchSandbox);
    const resolve = switchSandbox.resolveEffectiveCtxMode;

    // 0 sélection en auto -> none
    assert.equal(resolve({ hasSelection: false, allSelectedCourses: [], wholeSubjects: [], ragSlugs: [], ragRelPaths: [] }, 'auto').mode, 'none');
    // 1 seul fichier (cours individuel avec PDF) -> direct (pièce jointe)
    const onePdf = {
      hasSelection: true,
      wholeSubjects: [],
      ragSlugs: [],
      ragRelPaths: ['S7-2026-2027/ACSP/cm1.pdf'],
      allSelectedCourses: [{ course: { id: 'cm1', libraryFile: 'S7-2026-2027/ACSP/cm1.pdf' } }],
    };
    assert.deepEqual(resolve(onePdf, 'auto').mode, 'direct');
    // 1 matière entière ne contenant qu'1 seul cours (ex. Anglais) -> direct (pièce jointe)
    const oneCourseSubject = {
      hasSelection: true,
      wholeSubjects: [{ slug: 'anglais', courses: [{ id: 'c1', libraryFile: 'S7-2026-2027/Anglais/c1.pdf' }] }],
      ragSlugs: ['anglais'],
      ragRelPaths: [],
      allSelectedCourses: [{ course: { id: 'c1', libraryFile: 'S7-2026-2027/Anglais/c1.pdf' } }],
    };
    assert.equal(resolve(oneCourseSubject, 'auto').mode, 'direct');
    // 1 matière entière large (ex. ACSP avec 6 supports) -> RAG automatique sur la sélection
    const acspCourses = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, libraryFile: `S7-2026-2027/ACSP/c${i}.pdf` }));
    const acspSubject = {
      hasSelection: true,
      wholeSubjects: [{ slug: 'acsp', courses: acspCourses }],
      ragSlugs: ['acsp'],
      ragRelPaths: [],
      allSelectedCourses: acspCourses.map((course) => ({ course })),
    };
    const acspAuto = resolve(acspSubject, 'auto');
    assert.equal(acspAuto.mode, 'rag');
    assert.equal(acspAuto.ragScope, 'selection');
    assert.equal(acspAuto.isAuto, true);
    // 1 matière entière sans liste de cours -> RAG sur la sélection
    assert.equal(resolve({
      hasSelection: true,
      wholeSubjects: [{ slug: 'divers', courses: [] }],
      ragSlugs: ['divers'],
      ragRelPaths: [],
      allSelectedCourses: [],
    }, 'auto').mode, 'rag');
    // 2 cours individuels avec PDF -> RAG automatique
    const twoPdfs = {
      hasSelection: true,
      wholeSubjects: [],
      ragSlugs: [],
      ragRelPaths: ['a.pdf', 'b.pdf'],
      allSelectedCourses: [
        { course: { id: 'a', libraryFile: 'a.pdf' } },
        { course: { id: 'b', libraryFile: 'b.pdf' } },
      ],
    };
    assert.equal(resolve(twoPdfs, 'auto').mode, 'rag');
    // 1 PDF + 1 cours notes uniquement -> direct (1 seul fichier)
    const onePdfPlusNote = {
      hasSelection: true,
      wholeSubjects: [],
      ragSlugs: [],
      ragRelPaths: ['a.pdf'],
      allSelectedCourses: [
        { course: { id: 'a', libraryFile: 'a.pdf' } },
        { course: { id: 'b' } },
      ],
    };
    assert.equal(resolve(onePdfPlusNote, 'auto').mode, 'direct');
    // 2 cours notes uniquement (aucun PDF) -> direct
    const twoNotesOnly = {
      hasSelection: true,
      wholeSubjects: [],
      ragSlugs: [],
      ragRelPaths: [],
      allSelectedCourses: [{ course: { id: 'a' } }, { course: { id: 'b' } }],
    };
    assert.equal(resolve(twoNotesOnly, 'auto').mode, 'direct');
    // Surcharges manuelles respectées
    assert.equal(resolve(acspSubject, 'none').mode, 'direct');
    assert.equal(resolve(onePdf, 'subject').mode, 'rag');
    assert.equal(resolve(onePdf, 'subject').ragScope, 'selection');
    assert.equal(resolve({ hasSelection: false, allSelectedCourses: [], wholeSubjects: [], ragSlugs: [], ragRelPaths: [] }, 'subject').ragScope, 'all');
    assert.equal(resolve(onePdf, 'all').ragScope, 'all');

    // Vérifie que EM_RAG.search transmet bien slugs et relPaths pour une sélection mixte
    let capturedBody = null;
    const multiRagWin = loadScript('js/rag-client.js', {
      fetch: async (_url, opts) => {
        capturedBody = JSON.parse(opts.body);
        return { ok: true, json: async () => ({ mode: 'bm25', results: [] }) };
      },
    }).window;
    await multiRagWin.EM_RAG.search({
      query: 'flux stock',
      scope: 'selection',
      slugs: ['edp', 'ro'],
      relPaths: ['S7-2026-2027/Bifurcation/cours1.pdf'],
      topK: 10,
    });
    assert.equal(capturedBody.scope, 'selection');
    assert.deepEqual(capturedBody.slugs, ['edp', 'ro']);
    assert.deepEqual(capturedBody.relPaths, ['S7-2026-2027/Bifurcation/cours1.pdf']);

    // Vérifie les garde-fous CSS contre le débordement des diagrammes dans l'assistant
    const compCss = fs.readFileSync('css/components.css', 'utf8');
    assert.match(compCss, /\.two-col\s*\{[^}]*minmax\(0,\s*1fr\)/);
    assert.match(compCss, /\.two-col\s*>\s*\*\s*\{\s*min-width:\s*0;/);
    const mdCss = fs.readFileSync('css/markdown.css', 'utf8');
    assert.match(mdCss, /\.em-diagram\s*\{[^}]*max-width:\s*100%/);
    assert.match(mdCss, /\.em-diagram-head\s*\{[^}]*flex-wrap:\s*wrap/);

    const editorSrc = fs.readFileSync('js/editor-enhanced.js', 'utf8');
    assert.match(editorSrc, /data-cmd="table"/);
    assert.match(editorSrc, /insertTable\(view\)/);
    assert.match(editorSrc, /uploadAndInsertImage\(view, file\)/);
  }

  // Persistance par sessions partagée (context-chat.js, app-item.js, app-assistant.js)
  {
    const settingsStore = new Map();
    const localStore = new Map();
    let simulateQuotaOnce = false;
    const sharedWin = loadScript('js/context-chat.js', {
      EM_DB: {
        getSetting: async (k, fallback) => (settingsStore.has(k) ? settingsStore.get(k) : fallback),
        setSetting: async (k, v) => { settingsStore.set(k, v); },
      },
      localStorage: {
        getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
        setItem: (k, v) => {
          if (simulateQuotaOnce) {
            simulateQuotaOnce = false;
            throw new Error('QuotaExceededError');
          }
          localStore.set(k, String(v));
        },
        removeItem: (k) => { localStore.delete(k); },
      },
      fetch: async () => ({ ok: false, json: async () => ({}) }),
    }).window;

    const cc = sharedWin.EM_CONTEXT_CHAT;
    assert.equal(typeof cc.createSessionForContext, 'function');
    assert.equal(typeof cc.createInlineSessionsUI, 'function');
    assert.equal(cc.autoTitleFromText('   Comment   résoudre l’exercice 1 ?  '), 'Comment résoudre l’exercice 1 ?');
    assert.match(cc.autoTitleFromText('A'.repeat(60)), /…$/);

    await cc.loadAllSessions();
    const s1 = await cc.createSessionForContext({ contextKey: 'item::edp::td::td1', contextLabel: 'EDP · TD1' });
    s1.messages.push({ role: 'user', text: 'Exo 1', timestamp: Date.now() });
    await cc.upsertSession(s1);

    // Créer une nouvelle session pour le même contexte clôture la précédente si elle contient des messages
    const s2 = await cc.createSessionForContext({ contextKey: 'item::edp::td::td1', contextLabel: 'EDP · TD1', closePrevious: true });
    assert.equal(cc.getSessionById(s1.id).status, 'closed');
    assert.equal(cc.getActiveSession('item::edp::td::td1').id, s2.id);

    // Les sessions d'un autre contexte (assistant général) coexistent dans le même store
    const g1 = await cc.createSessionForContext({ contextKey: 'assistant::general', contextLabel: 'Assistant IA général' });
    g1.messages.push({ role: 'user', text: 'Image test', timestamp: Date.now(), attachments: [{ name: 'a.png', mime: 'image/png', data: 'BASE64_HUGE' }] });
    simulateQuotaOnce = true;
    await cc.upsertSession(g1);
    assert.equal(cc.getSessionsForContext('item::edp::td::td1').length, 2);
    assert.equal(cc.getSessionsForContext('assistant::general').length, 1);
    const savedBackup = JSON.parse(localStore.get('em_context_chat_sessions_backup'));
    const backupGen = savedBackup.sessions.find((s) => s.id === g1.id);
    assert.equal(backupGen.messages[0].attachments[0].name, 'a.png');
    assert.equal(backupGen.messages[0].attachments[0].data, undefined, 'localStorage fallback must strip heavy base64 data');

    // Clôture et suppression
    await cc.closeSession(g1.id);
    assert.equal(cc.getSessionById(g1.id).status, 'closed');
    assert.equal(cc.getActiveSession('assistant::general'), null);
    await cc.deleteSessionById(s2.id);
    assert.equal(cc.getSessionById(s2.id), null);
    assert.equal(settingsStore.get('context_chat_sessions').length, 2);

    // Contrats HTML / JS pour item.html et assistant.html + non-régression du bug undefined / [object Object]
    const itemHtml = fs.readFileSync('item.html', 'utf8');
    assert.match(itemHtml, /id="item-ai-sessions-mount"/);
    assert.match(itemHtml, /id="item-ai-closed-notice"/);
    assert.match(itemHtml, /<script src="js\/context-chat\.js"><\/script>\s*<script src="js\/app-item\.js"><\/script>/);

    const appItemSrc = fs.readFileSync('js/app-item.js', 'utf8');
    assert.match(appItemSrc, /EM_COMMON\.renderAiText\(body, content\)/);
    assert.doesNotMatch(appItemSrc, /EM_COMMON\.renderAiText\(msg\.content\)/);
    assert.match(appItemSrc, /typeof reply === "string" \? reply : \(reply\?\.text \?\? ""\)/);
    assert.match(appItemSrc, /itemChatMigrated/);
    assert.match(appItemSrc, /createInlineSessionsUI/);

    const asstHtml = fs.readFileSync('assistant.html', 'utf8');
    assert.match(asstHtml, /id="assistant-sessions-mount"/);
    assert.match(asstHtml, /id="assistant-closed-notice"/);

    const appAsstSrc = fs.readFileSync('js/app-assistant.js', 'utf8');
    assert.match(appAsstSrc, /ASSISTANT_CONTEXT_KEY = "assistant::general"/);
    assert.match(appAsstSrc, /assistant_chat_migrated_v1/);
    assert.match(appAsstSrc, /createInlineSessionsUI/);
    assert.match(appAsstSrc, /clear-chat-btn/);
  }

  // Quota Gemini embeddings : remboursement sur 429/503, distinction RPM/TPM vs PerDay, et cache requête
  {
    const memStorage = new Map();
    const fakeLocalStorage = {
      getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
      setItem: (k, v) => memStorage.set(k, String(v)),
      removeItem: (k) => memStorage.delete(k),
    };
    let nextResp = {
      ok: false,
      status: 429,
      text: async () => '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details."}}',
    };
    const ragCtx = loadScript('js/rag-client.js', {
      localStorage: fakeLocalStorage,
      fetch: async () => nextResp,
    }).window.EM_RAG;
    ragCtx.resetGeminiEmbedQuotaForTests();

    // 429 générique (TPM/RPM) -> remboursé, NON bloqué pour toute la journée
    let caught = null;
    try { await ragCtx.embedGeminiDocuments(['extrait 1'], 'fake-key', { waitForMinute: false }); } catch (err) { caught = err; }
    assert.equal(caught?.code, 'GEMINI_RATE_LIMIT');
    assert.equal(ragCtx.getGeminiEmbedQuotaStatus().used, 0);
    assert.equal(ragCtx.getGeminiEmbedQuotaStatus().exhausted, false);

    // 503 -> remboursé, classé transitoire, NON bloqué
    nextResp = { ok: false, status: 503, text: async () => 'Service unavailable' };
    caught = null;
    try { await ragCtx.embedGeminiDocuments(['extrait 2'], 'fake-key', { waitForMinute: false }); } catch (err) { caught = err; }
    assert.equal(caught?.code, 'GEMINI_TRANSIENT_ERROR');
    assert.equal(ragCtx.getGeminiEmbedQuotaStatus().used, 0);
    assert.equal(ragCtx.getGeminiEmbedQuotaStatus().exhausted, false);

    // 429 explicitement journalier (PerDay) -> marque la journée épuisée
    nextResp = { ok: false, status: 429, text: async () => 'Quota exceeded for metric: GenerateRequestsPerDayPerProjectPerModel' };
    caught = null;
    try { await ragCtx.embedGeminiDocuments(['extrait 3'], 'fake-key', { waitForMinute: false }); } catch (err) { caught = err; }
    assert.equal(caught?.code, 'GEMINI_DAILY_QUOTA');
    assert.equal(ragCtx.getGeminiEmbedQuotaStatus().exhausted, true);
    assert.equal(ragCtx.getGeminiEmbedQuotaStatus().dailyRemaining, 0);

    // Contrats UI barres & toggle auto-vectorisation cloud
    const reglagesHtml = fs.readFileSync('reglages.html', 'utf8');
    assert.match(reglagesHtml, /id="rag-progress-bars"/);
    assert.match(reglagesHtml, /id="rag-auto-embed-toggle"/);
    const cloudFilesSrc = fs.readFileSync('js/cloud-files.js', 'utf8');
    assert.match(cloudFilesSrc, /scheduleAutoCloudEmbeddings/);
    assert.match(cloudFilesSrc, /acquireEmbedLock/);
    assert.match(cloudFilesSrc, /upsertRagEmbeddings/);
    assert.match(cloudFilesSrc, /em:rag-embed-progress/);
  }

  // Mobile Back button & backdrop pour l'assistant contextuel flottant
  {
    const ctxSrc = fs.readFileSync('js/context-chat.js', 'utf8');
    const ctxCss = fs.readFileSync('css/context-chat.css', 'utf8');
    assert.match(ctxSrc, /class="context-chat-backdrop"/);
    assert.match(ctxSrc, /emContextChat:\s*"open"/);
    assert.match(ctxSrc, /window\.addEventListener\("popstate",\s*\(event\)\s*=>\s*\{[\s\S]*?\},\s*true\)/);
    assert.match(ctxSrc, /event\.stopImmediatePropagation\?\.\(\)/);
    assert.match(ctxSrc, /body\?\.classList\?\.add\("em-context-chat-open"\)/);
    assert.match(ctxSrc, /body\?\.classList\?\.remove\("em-context-chat-open"\)/);
    assert.match(ctxSrc, /backdrop\.addEventListener\("click"/);
    assert.match(ctxCss, /body\.em-context-chat-open\s*\{\s*overflow:\s*hidden;\s*\}/);
    assert.match(ctxCss, /\.context-chat-backdrop:not\(\[hidden\]\)/);
  }

}

if (require.main === module) {
  run().then(() => console.log('assistant-rag tests passed'));
}
module.exports = { run };
