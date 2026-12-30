const { fs, path, assert, loadScript, readCssBundle } = require('./helpers');

async function run() {
  const common = loadScript('js/common.js').window;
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

  const tabBtns = ['cours', 'tds', 'examens', 'complements'].map((tab) => {
    const btn = makeStubEl(`tab-${tab}`, { tab });
    if (tab === 'cours') btn.classList.add('active');
    return btn;
  });
  const tabPanels = ['cours', 'tds', 'examens', 'complements'].map((tab) => {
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
    'panel-examens': tabPanels[2],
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
    {
      slug: 'acsp',
      name: 'ACSP Full',
      shortName: 'ACSP',
      prof: 'F. Riane',
      color: '#4f6df5',
      courses: [{ id: 'c1', title: 'Cours 1' }],
      tdItems: [{ id: 'td-custom-1', title: 'TD Perso' }],
      examItems: [{ id: 'ex-1', title: 'Partiel 2026' }],
      complementItems: [{ id: 'comp-1', title: 'Formulaire' }],
    },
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
      getSubjectLibrary: (slug) => (slug === 'acsp'
        ? {
            tdStatements: [{ file: 'td1.pdf', number: 1 }, { file: 'td2.pdf', number: 2 }],
            correctionStatements: [{ file: 'corr1.pdf', number: 1 }, { file: 'corr-all.pdf', number: null }],
            examStatements: [{ file: 'annale.pdf' }],
            complements: [{ file: 'annexe.pdf' }],
          }
        : { tdStatements: [], correctionStatements: [], complements: [] }),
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
  assert.equal(navCtx.EM_COMMON.activateTab('examens', { updateUrl: true }), true);
  assert.equal(tabBtns[2].classList.contains('active'), true);
  assert.equal(tabBtns[2].getAttribute('aria-selected'), 'true');
  assert.equal(tabBtns[0].classList.contains('active'), false);
  assert.equal(tabPanels[2].classList.contains('active'), true);
  assert.equal(tabPanels[0].classList.contains('active'), false);
  assert.match(historyCalls.at(-1), /slug=acsp&tab=examens/);
  assert.equal(dispatchedEvents.at(-1).type, 'em:sectionchange');
  assert.equal(dispatchedEvents.at(-1).detail.tab, 'examens');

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
  assert.deepStrictEqual(
    sectionLinkStubs.map((s) => s.dataset.subjectSection),
    ['cours', 'tds', 'examens', 'complements']
  );
  assert.doesNotMatch(subjectSidebarEl.innerHTML, /data-subject-section="corrections"/);
  assert.match(subjectSidebarEl.innerHTML, /data-subject-section="tds"[^>]*>.*?<span>TD \/ TP<\/span><span class="section-count">4<\/span>/);
  assert.match(subjectSidebarEl.innerHTML, /data-subject-section="examens"[^>]*>.*?<span>Examens<\/span><span class="section-count">2<\/span>/);
  assert.match(subjectSidebarEl.innerHTML, /data-subject-section="complements"[^>]*>.*?<span>Compléments<\/span><span class="section-count">2<\/span>/);
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'examens').classList.contains('active'), true);

  // Un événement em:sectionchange pour un onglet interne (ex. notes/fichiers sur item.html)
  // ne doit pas effacer la section active de la matière dans la barre latérale.
  navCtx.document.dispatchEvent(new navCtx.CustomEvent('em:sectionchange', { detail: { tab: 'notes' } }));
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'examens').classList.contains('active'), true);

  // Un ancien lien ?tab=corrections retombe proprement sur la section Cours.
  sidebarCtrl.setRoute('matiere', { slug: 'acsp', tab: 'corrections', courseId: null });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'cours').classList.contains('active'), true);
  sidebarCtrl.setRoute('matiere', { slug: 'acsp', tab: 'examens', courseId: null });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'examens').classList.contains('active'), true);

  // Sur item.html, le paramètre ?id=... désigne l'élément et non un chapitre de cours :
  // courseId: null préserve la surbrillance de la section (tds/examens/complements).
  navLocation.href = 'http://localhost:8743/item.html?type=exam&slug=acsp&id=c1';
  navLocation.search = '?type=exam&slug=acsp&id=c1';
  sidebarCtrl.setRoute('matiere', { slug: 'acsp', tab: 'examens', courseId: null });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'examens').classList.contains('active'), true);
  assert.equal(Boolean(courseLinkStubs.find((c) => c.dataset.courseId === 'c1')?.classList?.contains('active')), false);
  navLocation.href = 'http://localhost:8743/matiere.html?slug=acsp&tab=examens';
  navLocation.search = '?slug=acsp&tab=examens';
  sidebarCtrl.setRoute('matiere', {
    onSectionSelect: (sec) => selectedSections.push(sec),
    onSubjectSelect: (slug) => selectedSubjects.push(slug),
  });
  await new Promise((resolve) => setImmediate(resolve));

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
    target: { closest: (sel) => (sel === 'a.section-link[data-subject-section]' ? { dataset: { subjectSection: 'examens' } } : null) },
  });
  assert.equal(prevented, true);
  assert.deepStrictEqual(selectedSections, ['examens']);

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
  assert.match(subjectSidebarEl.innerHTML, /<span>TD \/ TP<\/span>/);
  assert.doesNotMatch(subjectSidebarEl.innerHTML, /Intro EDP/);
  assert.equal(sectionLinkStubs.find((s) => s.dataset.subjectSection === 'tds').classList.contains('active'), true);

  // Sur l'onglet Cours, les liens de chapitres portent data-course-id et data-course-slug, et ne sont pas interceptés sur matiere.html (sans onCourseSelect)
  await sidebarCtrl.syncSubject('edp', 'cours', { reloadSubjects: false });
  assert.match(subjectSidebarEl.innerHTML, /<span>Chapitres<\/span>/);
  assert.match(subjectSidebarEl.innerHTML, /Intro EDP/);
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

  // 13) EV-01 : ensureSidebar préserve le champ de recherche et réutilise le DOM sans dupliquer d'écouteurs
  navLocation.href = 'http://localhost:8743/matiere.html?slug=edp';
  navLocation.search = '?slug=edp';
  const persistentSidebar = navCtx.EM_COMMON.ensureSidebar('matiere', {
    onSubjectSelect: (slug) => selectedSubjects.push(`ensured:${slug}`),
  });
  await new Promise((resolve) => setImmediate(resolve));
  const sidebarSearchInput = navElementsById['subject-search'];
  sidebarSearchInput.value = 'edp';
  const sidebarHtmlBeforeRouteChange = mountEl.innerHTML;

  // Passage vers planning.html : le DOM de la sidebar n'est pas reconstruit, la recherche reste, le panneau matière se masque
  navLocation.href = 'http://localhost:8743/planning.html';
  navLocation.search = '';
  const reusedSidebar = navCtx.EM_COMMON.ensureSidebar('planning');
  assert.strictEqual(reusedSidebar, persistentSidebar);
  assert.equal(mountEl.innerHTML, sidebarHtmlBeforeRouteChange);
  assert.equal(sidebarSearchInput.value, 'edp');
  assert.equal(subjectSidebarEl.hidden, true);
  assert.equal(mountEl.classList.contains('has-subject-panel'), false);

  // 14) EV-01 : routeur léger (canInterceptLink, cycle de vie mount/unmount/beforeLeave, popstate, clics modifiés)
  const routerLocation = {
    protocol: 'http:',
    origin: 'http://localhost:8743',
    pathname: '/index.html',
    search: '',
    hash: '',
    href: 'http://localhost:8743/index.html',
  };
  const routerHistoryCalls = [];
  const routerWindowListeners = {};
  const routerDocListeners = {};
  const routerDispatched = [];
  let faviconResetCount = 0;
  let scrollTopCalls = 0;

  const makeDomNode = (tag, attrs = {}) => {
    const node = {
      tagName: tag.toUpperCase(),
      attrs: { ...attrs },
      children: [],
      parentNode: null,
      focused: false,
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); },
      focus() { this.focused = true; },
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
          this.parentNode = null;
        }
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        child.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      replaceChild(next, prev) {
        const idx = this.children.indexOf(prev);
        if (idx >= 0) {
          prev.parentNode = null;
          next.parentNode = this;
          this.children[idx] = next;
        }
        return prev;
      },
    };
    return node;
  };

  const routerShell = makeDomNode('div');
  const initialMain = makeDomNode('main', { 'data-page': 'index' });
  routerShell.appendChild(initialMain);
  const routerBody = makeDomNode('body');
  routerBody.appendChild(routerShell);
  const chatRootNode = makeDomNode('div', { class: 'context-chat-root' });
  routerBody.appendChild(chatRootNode);

  const fetchedPages = [];
  const routerDoc = {
    title: 'EducMaths — Accueil',
    body: routerBody,
    addEventListener(type, fn) { (routerDocListeners[type] ||= []).push(fn); },
    dispatchEvent(ev) { routerDispatched.push(ev); },
    querySelector(sel) {
      if (sel === 'main') return routerShell.children.find((c) => c.tagName === 'MAIN') || null;
      if (sel === '.context-chat-root') return chatRootNode;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'script[src]') return [];
      if (sel === '[data-page-modal]') return routerBody.children.filter((c) => c.hasAttribute('data-page-modal'));
      return [];
    },
    importNode(node) {
      return makeDomNode(node.tagName.toLowerCase(), { ...node.attrs });
    },
    createElement(tag) {
      return makeDomNode(tag);
    },
  };

  const routerSandbox = loadScript('js/router.js', {
    URL,
    CustomEvent: function CustomEvent(type, init = {}) { this.type = type; this.detail = init.detail; },
    location: routerLocation,
    history: {
      pushState(state, title, url) {
        const u = new URL(String(url), routerLocation.href);
        routerLocation.href = u.href;
        routerLocation.pathname = u.pathname;
        routerLocation.search = u.search;
        routerLocation.hash = u.hash;
        routerHistoryCalls.push({ op: 'push', href: u.href });
      },
      replaceState(state, title, url) {
        const u = new URL(String(url), routerLocation.href);
        routerLocation.href = u.href;
        routerLocation.pathname = u.pathname;
        routerLocation.search = u.search;
        routerLocation.hash = u.hash;
        routerHistoryCalls.push({ op: 'replace', href: u.href });
      },
    },
    fetch: async (pageName) => {
      fetchedPages.push(pageName);
      return { ok: true, status: 200, text: async () => `<html><title>Page ${pageName}</title></html>` };
    },
    DOMParser: function DOMParser() {
      this.parseFromString = (html) => {
        const pageMatch = html.match(/Page ([^<]+)/);
        const page = pageMatch ? pageMatch[1] : 'unknown';
        const parsedMain = makeDomNode('main', { 'data-page': page });
        const parsedModals = page === 'matiere.html' ? [makeDomNode('div', { id: 'course-modal', 'data-page-modal': '' })] : [];
        return {
          title: `EducMaths — ${page}`,
          querySelector: (sel) => (sel === 'main' ? parsedMain : null),
          querySelectorAll: (sel) => (sel === '[data-page-modal]' ? parsedModals : []),
        };
      };
    },
    EM_COMMON: {
      isPlainPrimaryClick: common.EM_COMMON.isPlainPrimaryClick,
      resetFavicon() { faviconResetCount++; },
    },
    matchMedia: () => ({ matches: false }),
    scrollTo() { scrollTopCalls++; },
    addEventListener(type, fn) { (routerWindowListeners[type] ||= []).push(fn); },
    document: routerDoc,
  }).window;

  const makeAnchor = (attrs) => makeDomNode('a', attrs);
  const plainClick = { button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

  // Liens internes autorisés
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'matiere.html?slug=edp' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'cours.html?slug=edp&id=e1' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'assistant.html' }), plainClick));
  assert.ok(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'matiere-nouvelle.html' }), plainClick));

  // Clics modifiés, liens externes, _blank, download, data-no-spa, lecteur.html : jamais interceptés
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), { ...plainClick, ctrlKey: true }), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), { ...plainClick, button: 1 }), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html', target: '_blank' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html', download: '' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html', 'data-no-spa': '' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'lecteur.html?src=foo.pdf' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'https://example.com/page' }), plainClick), null);
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: '#section' }), plainClick), null);

  // Protocole file:// : dégradation gracieuse sans interception
  routerLocation.protocol = 'file:';
  assert.equal(routerSandbox.EM_ROUTER.canInterceptLink(makeAnchor({ href: 'planning.html' }), plainClick), null);
  routerLocation.protocol = 'http:';

  // Cycle de vie complet : index.html -> matiere.html -> même page -> retour popstate
  const lifecycleEvents = [];
  let allowLeaveIndex = true;
  routerSandbox.EM_ROUTER.registerPage('index.html', {
    mount() { lifecycleEvents.push('index:mount'); },
    beforeLeave() { lifecycleEvents.push('index:beforeLeave'); return allowLeaveIndex; },
    unmount() { lifecycleEvents.push('index:unmount'); },
  });
  routerSandbox.EM_ROUTER.registerPage('matiere.html', {
    mount() { lifecycleEvents.push('matiere:mount'); },
    onSamePageNavigate(url, { historyMode }) { lifecycleEvents.push(`matiere:same:${url.search}:${historyMode}`); },
    unmount() { lifecycleEvents.push('matiere:unmount'); },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(lifecycleEvents, ['index:mount']);

  // Blocage par beforeLeave
  allowLeaveIndex = false;
  const blocked = await routerSandbox.EM_ROUTER.navigate('matiere.html?slug=edp');
  assert.equal(blocked, false);
  assert.equal(routerSandbox.EM_ROUTER.getCurrentPage(), 'index.html');
  assert.deepStrictEqual(fetchedPages, []);

  // Navigation inter-page autorisée : unmount, swap DOM + modales, resetFavicon, mount, em:pagechange, focus
  allowLeaveIndex = true;
  const navigated = await routerSandbox.EM_ROUTER.navigate('matiere.html?slug=edp');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(navigated, true);
  assert.equal(routerSandbox.EM_ROUTER.getCurrentPage(), 'matiere.html');
  assert.equal(routerDoc.querySelector('main').getAttribute('data-page'), 'matiere.html');
  assert.equal(routerDoc.querySelector('main').focused, true);
  assert.equal(routerDoc.querySelectorAll('[data-page-modal]').length, 1);
  assert.equal(faviconResetCount, 1);
  assert.equal(scrollTopCalls, 1);
  assert.equal(routerDispatched.at(-1).type, 'em:pagechange');
  assert.equal(routerDispatched.at(-1).detail.page, 'matiere.html');
  assert.deepStrictEqual(routerHistoryCalls.at(-1), { op: 'push', href: 'http://localhost:8743/matiere.html?slug=edp' });

  // Navigation intra-page déléguée à onSamePageNavigate (sans refetch ni unmount)
  await routerSandbox.EM_ROUTER.navigate('matiere.html?slug=acsp&tab=tds');
  assert.equal(lifecycleEvents.at(-1), 'matiere:same:?slug=acsp&tab=tds:push');
  assert.deepStrictEqual(fetchedPages, ['matiere.html']);

  // Retour navigateur (popstate) vers index.html : historyMode "none" (pas de pushState supplémentaire), modales nettoyées
  const historyCountBeforePop = routerHistoryCalls.length;
  routerLocation.href = 'http://localhost:8743/index.html';
  routerLocation.pathname = '/index.html';
  routerLocation.search = '';
  routerWindowListeners.popstate.forEach((fn) => fn());
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(routerSandbox.EM_ROUTER.getCurrentPage(), 'index.html');
  assert.equal(routerHistoryCalls.length, historyCountBeforePop);
  assert.equal(routerDoc.querySelectorAll('[data-page-modal]').length, 0);
  assert.equal(lifecycleEvents.includes('matiere:unmount'), true);


  // EV-02 : Recherche globale transversale (groupement, surlignage, exclusions et repli hors ligne)
  {
    const mockSubjects = [
      {
        slug: 'edp',
        name: 'Équations aux Dérivées Partielles',
        shortName: 'EDP',
        prof: 'Prof. Martin',
        color: '#4f6df5',
        excludedLibraryIds: ['cm-exclu'],
        excludedTdFiles: ['S7-2026-2027/EDP/TD/TD_exclu.pdf'],
        excludedCorrectionFiles: ['S7-2026-2027/EDP/Corr/Corr_exclu.pdf'],
        excludedComplementFiles: ['S7-2026-2027/EDP/Comp/Comp_exclu.pdf'],
        courses: [
          { id: 'cm1', title: 'Formulation variationnelle', type: 'cours', libraryFile: 'S7-2026-2027/EDP/Cours1_Variationnel.pdf' },
        ],
      },
      {
        slug: 'ro',
        name: 'Recherche Opérationnelle',
        shortName: 'RO',
        color: '#16a34a',
        courses: [{ id: 'c1', title: 'Dualité et Simplexe', type: 'cours' }],
      },
    ];
    const mockProgress = [
      { key: 'edp::cm1', slug: 'edp', courseId: 'cm1', resume: { text: 'Théorème de Lax-Milgram et lemme de Céa.' } },
    ];
    const mockLibrary = {
      edp: {
        tdStatements: [
          { label: 'TD 1 — Sobolev', file: 'S7-2026-2027/EDP/TD/TD1_Sobolev.pdf', kind: 'pdf' },
          { label: 'TD Exclu — Sobolev', file: 'S7-2026-2027/EDP/TD/TD_exclu.pdf', kind: 'pdf' },
        ],
        correctionStatements: [
          { label: 'Correction Sobolev', file: 'S7-2026-2027/EDP/Corr/Corr1_Sobolev.pdf', kind: 'pdf' },
          { label: 'Correction exclue Sobolev', file: 'S7-2026-2027/EDP/Corr/Corr_exclu.pdf', kind: 'pdf' },
        ],
        complements: [
          { label: 'Complément Sobolev', file: 'S7-2026-2027/EDP/Comp/Comp1_Sobolev.pdf', kind: 'pdf' },
          { label: 'Complément exclu Sobolev', file: 'S7-2026-2027/EDP/Comp/Comp_exclu.pdf', kind: 'pdf' },
        ],
      },
    };

    const searchWin = loadScript('js/global-search.js', {
      location: { protocol: 'http:', search: '' },
      EM_COMMON: {
        escapeHtml: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        fileKindFromExt: (p) => (p.endsWith('.pdf') ? 'pdf' : 'other'),
      },
      EM_DB: {
        getAllSubjects: async () => mockSubjects,
        getSubjectLibrary: (slug) => mockLibrary[slug] || {},
        DB: { getAll: async () => mockProgress },
      },
      fetch: async () => { throw new Error('offline'); },
    }).window;

    // Surlignage insensible aux accents + échappement XSS + mots vides ignorés + début de mot uniquement
    const hi = searchWin.EM_SEARCH.highlightText('Théorème <script> de Lax-Milgram', 'theoreme lax');
    assert.match(hi, /<mark class="gs-mark">Théorème<\/mark>/);
    assert.match(hi, /<mark class="gs-mark">Lax<\/mark>/);
    assert.match(hi, /&lt;script&gt;/);

    const hiStop = searchWin.EM_SEARCH.highlightText('2.Modèles de probabilités : Fonction de densité f(x)', 'fonction de densité');
    assert.match(hiStop, /2\.Modèles de probabilités/); // ni "dè" dans Modèles ni "de" isolé ne sont surlignés
    assert.match(hiStop, /<mark class="gs-mark">Fonction de densité<\/mark>/); // l'expression complète est surlignée d'un seul bloc

    const gsSrc = fs.readFileSync('js/global-search.js', 'utf8');
    assert.match(gsSrc, /id="gs-close"/);
    assert.match(gsSrc, /new AbortController\(\)/);

    // Groupement par matière puis par type (subject < course < note < resume < support)
    const grouped = searchWin.EM_SEARCH.groupResultsBySubject([
      { subjectSlug: 'edp', subjectName: 'EDP', type: 'support', title: 'TD1', score: 20 },
      { subjectSlug: 'ro', subjectName: 'RO', type: 'course', title: 'Simplexe', score: 90 },
      { subjectSlug: 'edp', subjectName: 'EDP', type: 'note', title: 'Note 1', score: 50 },
      { subjectSlug: 'edp', subjectName: 'EDP', type: 'course', title: 'Cours 1', score: 40 },
    ]);
    assert.equal(grouped.length, 2);
    assert.equal(grouped[0].subjectSlug, 'ro');
    assert.deepEqual(grouped[1].items.map((i) => i.type), ['course', 'note', 'support']);

    // Repli hors ligne + respect strict des exclusions de bibliothèque
    const sobolevRes = await searchWin.EM_SEARCH.search('sobolev');
    assert.equal(sobolevRes.offline, true);
    assert.deepEqual(
      sobolevRes.results.map((r) => r.file).sort(),
      [
        'S7-2026-2027/EDP/Comp/Comp1_Sobolev.pdf',
        'S7-2026-2027/EDP/Corr/Corr1_Sobolev.pdf',
        'S7-2026-2027/EDP/TD/TD1_Sobolev.pdf',
      ]
    );

    const resumeRes = await searchWin.EM_SEARCH.search('lemme de cea');
    assert.equal(resumeRes.total, 1);
    assert.equal(resumeRes.results[0].type, 'resume');
    assert.equal(resumeRes.results[0].url, 'cours.html?slug=edp&id=cm1&tab=resume');

    // Vérification de l'intégration sur les 6 pages principales et app-cours.js
    for (const page of ['index.html', 'matiere.html', 'cours.html', 'planning.html', 'assistant.html', 'matiere-nouvelle.html']) {
      const html = fs.readFileSync(page, 'utf8');
      assert.match(html, /<script src="js\/global-search\.js"><\/script>/, `${page} doit charger js/global-search.js`);
    }
    const commonSrc = fs.readFileSync('js/common.js', 'utf8');
    assert.match(commonSrc, /id="global-search-trigger"/);
    const appCoursSrc = fs.readFileSync('js/app-cours.js', 'utf8');
    assert.match(appCoursSrc, /preferredNoteName/);
    assert.match(appCoursSrc, /url\.searchParams\.get\("note"\)/);
  }

  // EV-05 : Indicateur d'état du serveur local (connexion / hors ligne / reprise synchro)
  {
    let serverUp = false;
    let pushedCount = 0;
    const emittedEvents = [];
    const statusCtx = loadScript('js/db.js', {
      CustomEvent: function CustomEvent(type, init) {
        this.type = type;
        this.detail = init?.detail;
      },
      document: {
        dispatchEvent: (ev) => { emittedEvents.push(ev); },
      },
      fetch: async (url, opts = {}) => {
        if (!serverUp) throw new Error('ECONNREFUSED');
        if (opts.method === 'POST' && url === '/api/state') {
          pushedCount++;
          return { ok: true, status: 204 };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    }).window;

    // 1. Démarrage hors ligne : ne bloque pas, passe en état offline
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(statusCtx.EM_DB.getServerStatus().state, 'offline');
    assert.equal(statusCtx.EM_DB.getServerStatus().pendingSync, false);

    // 2. Écriture locale alors que le serveur est arrêté : réussit en IndexedDB + marque pendingSync
    await statusCtx.EM_DB.DB.put('settings', { key: 'theme', value: 'dark' });
    const afterOfflineWrite = statusCtx.EM_DB.getServerStatus();
    assert.equal(afterOfflineWrite.state, 'offline');
    assert.equal(afterOfflineWrite.pendingSync, true);

    // 3. Retour du serveur : checkServerConnection repasse online et resynchronise les données en attente
    serverUp = true;
    const reconnected = await statusCtx.EM_DB.checkServerConnection({ syncIfPending: true });
    assert.equal(reconnected, true);
    assert.equal(pushedCount, 1);
    const afterReconnect = statusCtx.EM_DB.getServerStatus();
    assert.equal(afterReconnect.state, 'online');
    assert.equal(afterReconnect.pendingSync, false);
    assert.ok(emittedEvents.some((e) => e.type === 'em:serverstatus' && e.detail.state === 'offline'));
    assert.ok(emittedEvents.some((e) => e.type === 'em:serverstatus' && e.detail.state === 'online'));

    // 4. Vérification UI et CSS (indicateur discret + lisibilité fenêtre étroite)
    const commonSrc = fs.readFileSync('js/common.js', 'utf8');
    const reglagesHtml = fs.readFileSync('reglages.html', 'utf8');
    assert.match(commonSrc, /id="topbar-logout-btn"/);
    assert.match(commonSrc, /location\.href = "presentation\.html"/);
    assert.match(reglagesHtml, /id="server-status-pill"/);
    assert.match(commonSrc, /em:serverstatus/);
    assert.match(commonSrc, /removeEventListener\("em:serverstatus"/);
    assert.match(commonSrc, /aria-label="\$\{item\.label\}" title="\$\{item\.label\}"/);
    const readCssBundle = (entryPath = 'css/style.css') => {
      const entry = fs.readFileSync(entryPath, 'utf8');
      const imports = [...entry.matchAll(/@import\s+url\(["']([^"']+)["']\);/g)].map((m) => m[1]);
      return [entry, ...imports.map((rel) => fs.readFileSync(path.join(path.dirname(entryPath), rel), 'utf8'))].join('\n');
    };
    const cssSrc = readCssBundle('css/style.css');
    assert.match(cssSrc, /\.server-status-pill\.is-offline/);
    assert.match(cssSrc, /@media \(max-width: 760px\)/);
    assert.match(commonSrc, /id="sidebar-semester-switcher"/);
    assert.match(cssSrc, /@media \(max-width: 540px\) \{[\s\S]*?\.app-topbar > \.semester-switcher \{\s*display: none;[\s\S]*?\.sidebar-semester-row \{[\s\S]*?display: flex;[\s\S]*?\.app-shell \{\s*padding-top: 56px;/);
    assert.match(cssSrc, /\.edt-scroll-wrap \{[\s\S]*?overflow-x:\s*auto;/);
    assert.match(cssSrc, /table\.edt \{[\s\S]*?min-width:\s*720px;/);
    assert.match(cssSrc, /\.edt-entry \{[\s\S]*?overflow-wrap:\s*anywhere;/);
    const planningHtml = fs.readFileSync('planning.html', 'utf8');
    assert.match(planningHtml, /id="week-range"[\s\S]*?<div class="edt-scroll-wrap">\s*<table class="edt" id="edt-table"><\/table>/);
    // Vérifie que les états repliés desktop ne laissent pas un décalage horizontal fantôme sous 980px
    const mobileBlockMatch = cssSrc.match(/@media \(max-width: 980px\) \{[\s\S]*?#sidebar-mount\.has-subject-panel\.subject-panel-collapsed[\s\S]*?width:\s*0;/);
    assert.ok(mobileBlockMatch, 'le bloc @media (max-width: 980px) doit remettre #sidebar-mount à width: 0 même avec subject-panel-collapsed');
    const desktopCollapsedMatch = cssSrc.match(/@media \(min-width: 981px\) \{[\s\S]*?\.subject-panel-collapsed \.subject-sidebar \{ display: none !important; \}/);
    assert.ok(desktopCollapsedMatch, 'subject-panel-collapsed ne doit masquer .subject-sidebar que sur desktop (>= 981px)');
  }


  // EV-04 : Export imprimable / PDF & Markdown autonome des notes et résumés avec KaTeX
  {
    const printListeners = new Map();
    let printCalled = 0;
    let clickedAnchor = null;
    let revokedUrl = null;
    const fakeDoc = {
      title: 'EducMaths — Cours',
      body: {
        dataset: {},
        appendChild: (el) => { clickedAnchor = el; },
      },
      createElement: () => ({
        style: {},
        click() { this.clicked = true; },
        remove() { this.removed = true; },
      }),
    };
    const exportCtx = loadScript('js/export-doc.js', {
      document: fakeDoc,
      Blob: class FakeBlob {
        constructor(parts, opts) { this.parts = parts; this.opts = opts; }
      },
      URL: {
        createObjectURL: () => 'blob:mock-md',
        revokeObjectURL: (u) => { revokedUrl = u; },
      },
      setTimeout: (fn) => { fn(); return 1; },
      print: () => { printCalled += 1; },
      addEventListener: (ev, fn) => { printListeners.set(ev, fn); },
      removeEventListener: (ev, fn) => { if (printListeners.get(ev) === fn) printListeners.delete(ev); },
    }).window;

    // 1. Noms de fichiers sécurisés
    assert.equal(
      exportCtx.EM_EXPORT.buildExportFilename({
        subjectName: 'Analyse / EDP',
        courseTitle: 'Chapitre 1: Convergence?',
        docTitle: 'Théorème <central>',
        kind: 'note',
        ext: 'md',
      }),
      'Analyse EDP - Chapitre 1 Convergence - Théorème central.md'
    );
    assert.equal(
      exportCtx.EM_EXPORT.buildExportFilename({
        subjectName: 'Probabilités',
        courseTitle: 'Martingales',
        kind: 'resume',
        ext: 'md',
      }),
      'Probabilités - Martingales - Résumé.md'
    );
    assert.equal(
      exportCtx.EM_EXPORT.buildExportFilename({
        subjectName: 'Algèbre',
        courseTitle: 'Réduction',
        docTitle: 'Réduction',
        kind: 'note',
        ext: '',
      }),
      'Algèbre - Réduction'
    );

    // 2. Markdown autonome avec formules KaTeX intactes
    const md = exportCtx.EM_EXPORT.buildStandaloneMarkdown({
      kind: 'resume',
      subjectName: 'Analyse',
      courseTitle: 'Séries de Fourier',
      content: '## Formule\n\n$$c_n(f) = \\frac{1}{2\\pi} \\int_0^{2\\pi} f(t)e^{-int}\\,dt$$',
      exportedAt: '2026-12-17T12:00:00Z',
    });
    assert.match(md, /^# Résumé — Séries de Fourier\n/);
    assert.match(md, /\*\*Matière :\*\* Analyse/);
    assert.match(md, /\$\$c_n\(f\)/);

    // 3. Échappement HTML de l'en-tête d'impression
    const headerHtml = exportCtx.EM_EXPORT.buildPrintHeaderHtml({
      kind: 'note',
      subjectName: '<Maths & Co>',
      courseTitle: 'Cours "1"',
      docTitle: '<script>x</script>',
      exportedAt: '2026-12-17T12:00:00Z',
    });
    assert.ok(!headerHtml.includes('<script>'));
    assert.match(headerHtml, /&lt;script&gt;x&lt;\/script&gt;/);
    assert.match(headerHtml, /Note de cours/);

    // 4. Téléchargement .md autonome
    const dl = exportCtx.EM_EXPORT.downloadMarkdown({ filename: 'test.md', markdown: md });
    assert.equal(dl.downloaded, true);
    assert.equal(clickedAnchor.download, 'test.md');
    assert.equal(clickedAnchor.clicked, true);
    assert.equal(clickedAnchor.removed, true);
    assert.equal(revokedUrl, 'blob:mock-md');

    // 5. Refus d'imprimer un contenu vide
    const emptyRes = exportCtx.EM_EXPORT.triggerPrint({ target: 'note', markdown: '   ' });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.reason, 'empty');
    assert.equal(printCalled, 0);

    // 6. Impression complète + restauration après afterprint
    let previewCalled = 0;
    let editRestored = 0;
    const headerEl = { innerHTML: '' };
    const session = exportCtx.EM_EXPORT.triggerPrint({
      target: 'resume',
      headerEl,
      markdown: 'Théorème : $\\int_a^b f(x)\\,dx$.',
      subjectName: 'Analyse',
      courseTitle: 'Intégration',
      ensurePreview: () => { previewCalled += 1; },
      restoreEdit: () => { editRestored += 1; },
    });
    assert.equal(session.ok, true);
    assert.equal(previewCalled, 1);
    assert.equal(printCalled, 1);
    assert.equal(fakeDoc.body.dataset.printTarget, 'resume');
    assert.equal(fakeDoc.title, 'Analyse - Intégration - Résumé');
    assert.match(headerEl.innerHTML, /Résumé de cours/);
    assert.equal(editRestored, 0);

    // Simuler afterprint -> restauration complète
    const afterPrintFn = printListeners.get('afterprint');
    assert.equal(typeof afterPrintFn, 'function');
    afterPrintFn();
    assert.equal(fakeDoc.body.dataset.printTarget, undefined);
    assert.equal(fakeDoc.title, 'EducMaths — Cours');
    assert.equal(editRestored, 1);

    // 7. Vérification intégration HTML / CSS / JS
    const coursHtml = fs.readFileSync('cours.html', 'utf8');
    assert.match(coursHtml, /src="js\/export-doc\.js"/);
    assert.match(coursHtml, /id="print-note-btn"/);
    assert.match(coursHtml, /id="export-note-md-btn"/);
    assert.match(coursHtml, /id="print-resume-btn"/);
    assert.match(coursHtml, /id="export-resume-md-btn"/);
    assert.match(coursHtml, /id="note-print-header"/);
    assert.match(coursHtml, /id="resume-print-header"/);

    const readCssBundle = (entryPath = 'css/style.css') => {
      const entry = fs.readFileSync(entryPath, 'utf8');
      const imports = [...entry.matchAll(/@import\s+url\(["']([^"']+)["']\);/g)].map((m) => m[1]);
      return [entry, ...imports.map((rel) => fs.readFileSync(path.join(path.dirname(entryPath), rel), 'utf8'))].join('\n');
    };
    const cssSrc = readCssBundle('css/style.css');
    assert.match(cssSrc, /@media print/);
    assert.match(cssSrc, /color-scheme:\s*light !important/);
    assert.match(cssSrc, /body\[data-print-target="note"\]/);
    assert.match(cssSrc, /body\[data-print-target="resume"\]/);
    assert.match(cssSrc, /\.markdown-body \.katex-display/);
  }

  // Lecteur PDF : lecteur intégré PDF.js par défaut (annotable, desktop + mobile),
  // reprise de page locale (localStorage) + cache binaire local (IndexedDB / LRU)
  {
    const lecteurHtml = fs.readFileSync('lecteur.html', 'utf8');
    const lecteurSrc = fs.readFileSync('js/app-lecteur.js', 'utf8');
    const annotSrc = fs.readFileSync('js/pdf-annotator.js', 'utf8');
    const reglagesHtml = fs.readFileSync('reglages.html', 'utf8');

    assert.match(lecteurHtml, /src="js\/reader-cache\.js"/);
    assert.match(lecteurHtml, /id="reader-refresh-btn"/);
    assert.match(lecteurHtml, /class="lecteur-btn-lbl"/);
    assert.match(lecteurHtml, /@media \(max-width:\s*900px\)[\s\S]*\.lecteur-btn-lbl\s*\{\s*display:\s*none;\s*\}/);
    assert.match(lecteurHtml, /\.pdfa-lbl\s*\{\s*display:\s*inline;/);
    assert.match(lecteurHtml, /@media \(max-width:\s*1039px\)[\s\S]*\.pdfa-lbl\s*\{\s*display:\s*none;\s*\}/);
    assert.match(annotSrc, /class="pdfa-lbl">Sélection<\/span>/);
    assert.match(annotSrc, /class="pdfa-lbl">Surligner<\/span>/);
    assert.match(annotSrc, /class="pdfa-lbl">Zone<\/span>/);
    assert.match(annotSrc, /class="pdfa-lbl">Gomme<\/span>/);
    assert.match(reglagesHtml, /src="js\/reader-cache\.js"/);
    assert.match(reglagesHtml, /id="clear-reader-cache-btn"/);

    // Le lecteur intégré PDF.js est le mode par défaut (plus de bascule Natif/Annoter en barre d'en-tête)
    assert.match(lecteurSrc, /pdfMode:\s*"annotate"/);
    assert.doesNotMatch(lecteurSrc, /\[\{\s*id:\s*"native",\s*label:\s*"Natif"\s*\},\s*\{\s*id:\s*"annotate",\s*label:\s*"Annoter"\s*\}\]/);
    assert.match(lecteurSrc, /updateOpenBtnPageHash\(/);
    assert.match(lecteurSrc, /resolveInitialPdfPosition\(/);
    assert.match(lecteurSrc, /loadCloudFile\(/);
    assert.match(lecteurSrc, /checkCloudFreshnessInBackground\(/);
    assert.match(annotSrc, /onPageChange\s*=\s*null/);
    assert.match(annotSrc, /initialOffsetRatio\s*=\s*0/);
    assert.match(annotSrc, /getCurrentPage:\s*\(\)\s*=>\s*state\.currentPage/);

    // Tests comportementaux directs de js/reader-cache.js
    const readerCache = require('../js/reader-cache.js');
    assert.equal(readerCache.buildDocKey({ r2Key: 'users/u1/s7/EDP/Cours1.pdf' }), 'r2:users/u1/s7/EDP/Cours1.pdf');
    assert.equal(readerCache.buildDocKey({ semId: 's7', relPath: 'EDP\\Cours1.pdf' }), 'local:s7:EDP/Cours1.pdf');
    assert.equal(readerCache.buildDocKey({}), '');

    assert.equal(readerCache.buildVersionTag({ updated_at: '2026-12-30T10:00:00Z', size_bytes: 12345 }), '2026-12-30T10:00:00Z|12345');
    assert.equal(readerCache.buildVersionTag(null), '');

    // Éviction LRU : respecte le plafond de taille et de nombre d'entrées tout en gardant keepKey
    const evictBySize = readerCache.computeEvictionKeys([
      { key: 'a', sizeBytes: 60, lastAccessAt: 100 },
      { key: 'b', sizeBytes: 60, lastAccessAt: 200 },
      { key: 'c', sizeBytes: 60, lastAccessAt: 300 },
    ], 'c', 120, 10);
    assert.deepEqual(evictBySize, ['a']);

    const evictKeepEvenIfOldest = readerCache.computeEvictionKeys([
      { key: 'keep', sizeBytes: 80, lastAccessAt: 10 },
      { key: 'other', sizeBytes: 80, lastAccessAt: 20 },
    ], 'keep', 100, 10);
    assert.deepEqual(evictKeepEvenIfOldest, ['other']);

    const evictByCount = readerCache.computeEvictionKeys([
      { key: 'p1', sizeBytes: 10, lastAccessAt: 1 },
      { key: 'p2', sizeBytes: 10, lastAccessAt: 2 },
      { key: 'p3', sizeBytes: 10, lastAccessAt: 3 },
    ], 'p3', 1000, 2);
    assert.deepEqual(evictByCount, ['p1']);

    // Persistance locale des positions de lecture (page PDF, offset, scroll, feuille Excel)
    const memStore = new Map();
    const fakeStorage = {
      getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
      setItem: (k, v) => memStore.set(k, String(v)),
    };
    const keyA = readerCache.buildDocKey({ r2Key: 'users/u1/s7/Analyse/Poly.pdf' });
    assert.equal(readerCache.getPosition(keyA, fakeStorage), null);
    assert.equal(readerCache.savePosition(keyA, { page: 9, pageOffsetRatio: 0.4216 }, fakeStorage), true);
    const restored = readerCache.getPosition(keyA, fakeStorage);
    assert.equal(restored.page, 9);
    assert.equal(restored.pageOffsetRatio, 0.422);
    assert.ok(restored.updatedAt > 0);

    // Bornage du ratio et sauvegarde de feuille Excel / scroll
    readerCache.savePosition(keyA, { page: 12, pageOffsetRatio: 5, scrollTop: 340.7, sheetIndex: 2 }, fakeStorage);
    const restored2 = readerCache.getPosition(keyA, fakeStorage);
    assert.equal(restored2.page, 12);
    assert.equal(restored2.pageOffsetRatio, 0.95);
    assert.equal(restored2.scrollTop, 341);
    assert.equal(restored2.sheetIndex, 2);

    assert.equal(readerCache.clearPosition(keyA, fakeStorage), true);
    assert.equal(readerCache.getPosition(keyA, fakeStorage), null);

    // Qualité de rendu PDF.js (HiDPI mobile 3x + desktop 1x + plafond mémoire au fort zoom)
    const annotWin = loadScript('js/pdf-annotator.js').window;
    const mobileScale = annotWin.EM_PDF_ANNOTATOR.computeOutputScale(350, 262, { devicePixelRatio: 3, mobile: true });
    assert.ok(mobileScale >= 3, `Mobile 3x DPR devrait rendre à >= 3x (reçu ${mobileScale})`);
    assert.ok(Math.round(350 * mobileScale) >= 1050, 'Largeur physique mobile >= 1050px');
    const desktop1xScale = annotWin.EM_PDF_ANNOTATOR.computeOutputScale(860, 1216, { devicePixelRatio: 1, mobile: false });
    assert.ok(desktop1xScale >= 2, `Desktop 1x devrait suréchantillonner à >= 2x (reçu ${desktop1xScale})`);
    const zoomedMobileScale = annotWin.EM_PDF_ANNOTATOR.computeOutputScale(2000, 2800, { devicePixelRatio: 3, mobile: true });
    assert.ok(2000 * zoomedMobileScale * 2800 * zoomedMobileScale <= 5600001, 'Doit plafonner la surface canvas au fort zoom');
  }

  // Zone drag & drop réutilisable : validation d'extensions, assignation via DataTransfer, export EM_COMMON
  {
    assert.equal(typeof common.formatBytes, 'function');
    assert.equal(typeof common.matchesFileAccept, 'function');
    assert.equal(typeof common.assignFilesToInput, 'function');
    assert.equal(typeof common.bindDropTarget, 'function');
    assert.equal(typeof common.initFileDropzone, 'function');

    assert.equal(common.formatBytes(512), '512 o');
    assert.equal(common.formatBytes(2048), '2,0 Ko');
    assert.equal(common.formatBytes(2 * 1024 * 1024), '2,00 Mo');

    assert.equal(common.matchesFileAccept({ name: 'cours.PDF', type: 'application/pdf' }, '.pdf,.md,image/*'), true);
    assert.equal(common.matchesFileAccept({ name: 'notes.md', type: 'text/markdown' }, '.pdf,.md,image/*'), true);
    assert.equal(common.matchesFileAccept({ name: 'schema.webp', type: 'image/webp' }, '.pdf,.md,image/*'), true);
    assert.equal(common.matchesFileAccept({ name: 'virus.exe', type: 'application/octet-stream' }, '.pdf,.md,image/*'), false);
    assert.equal(common.matchesFileAccept({ name: 'nimporte.zip', type: 'application/zip' }, ''), true);

    const dropzoneCss = readCssBundle('css/style.css');
    assert.match(dropzoneCss, /\.file-dropzone\b/);
    assert.match(dropzoneCss, /\.file-dropzone\.is-dragover\b/);
    assert.match(dropzoneCss, /\.is-drop-target\b/);

    // Vérifier que les modales et sections d'upload branchent bien le drag & drop
    assert.match(fs.readFileSync('js/common.js', 'utf8'), /initFileDropzone\(fileInput\)/);
    assert.match(fs.readFileSync('js/app-matiere.js', 'utf8'), /initFileDropzone\?\.\(fileInput\)/);
    assert.match(fs.readFileSync('js/cours-notes.js', 'utf8'), /initFileDropzone\?\.\(attachInput/);
    assert.match(fs.readFileSync('js/app-cours.js', 'utf8'), /initFileDropzone\?\.\(inp/);
    assert.match(fs.readFileSync('js/app-item.js', 'utf8'), /bindDropTarget\?\.\(cardEl,\s*input\)/);
    assert.match(fs.readFileSync('js/cloud-files.js', 'utf8'), /bindDropTarget\?\.\(cardEl,\s*input\)/);

    // Tester assignFilesToInput avec DataTransfer simulé (single vs multiple et filtrage)
    const dtCalls = [];
    const dtCtx = loadScript('js/common.js', {
      DataTransfer: function DataTransfer() {
        const items = [];
        this.items = { add: (f) => items.push(f) };
        Object.defineProperty(this, 'files', { get: () => items });
      },
      Event: function Event(type, opts) { this.type = type; this.bubbles = Boolean(opts?.bubbles); },
    }).window;
    let changeEvents = 0;
    const singleInput = {
      accept: '.pdf,.md',
      multiple: false,
      files: [],
      dispatchEvent(ev) { dtCalls.push(ev.type); changeEvents += 1; },
    };
    const count1 = dtCtx.EM_COMMON.assignFilesToInput(
      singleInput,
      [
        { name: 'bad.exe', type: 'application/octet-stream' },
        { name: 'ch1.pdf', type: 'application/pdf' },
        { name: 'ch2.md', type: 'text/markdown' },
      ],
      { notify: false }
    );
    assert.equal(count1, 1);
    assert.equal(singleInput.files.length, 1);
    assert.equal(singleInput.files[0].name, 'ch1.pdf');
    assert.equal(changeEvents, 1);

    const multiInput = {
      accept: '.pdf,.md',
      multiple: true,
      files: [],
      dispatchEvent() { changeEvents += 1; },
    };
    const count2 = dtCtx.EM_COMMON.assignFilesToInput(
      multiInput,
      [
        { name: 'bad.exe', type: 'application/octet-stream' },
        { name: 'ch1.pdf', type: 'application/pdf' },
        { name: 'ch2.md', type: 'text/markdown' },
      ],
      { notify: false }
    );
    assert.equal(count2, 2);
    assert.equal(multiInput.files.length, 2);
    assert.equal(changeEvents, 2);

    const countRejected = dtCtx.EM_COMMON.assignFilesToInput(
      multiInput,
      [{ name: 'bad.exe', type: 'application/octet-stream' }],
      { notify: false }
    );
    assert.equal(countRejected, 0);
    assert.equal(changeEvents, 2);
  }

  // Protection anti double-consommation IA : hash, états visuels de boutons et confirmation avant relance
  {
    const aiCtx = createContext();
    let lastConfirmMsg = null;
    let nextConfirmResult = false;
    aiCtx.window.confirm = (msg) => { lastConfirmMsg = msg; return nextConfirmResult; };
    aiCtx.confirm = aiCtx.window.confirm;
    loadScript(aiCtx, 'js/common.js');

    const h1 = aiCtx.EM_COMMON.hashAiText('Bonjour\r\nle monde  ');
    const h2 = aiCtx.EM_COMMON.hashAiText('Bonjour\nle monde');
    const h3 = aiCtx.EM_COMMON.hashAiText('Autre texte');
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);

    const makeBtn = () => {
      const classes = new Set();
      return {
        textContent: '',
        title: '',
        dataset: { baseTitle: 'Action IA', aiModelLabel: 'Gemini · flash-lite' },
        classList: {
          toggle(name, on) {
            if (on) classes.add(name);
            else classes.delete(name);
          },
          contains(name) { return classes.has(name); },
        },
      };
    };

    const btn = makeBtn();
    aiCtx.EM_COMMON.setAiActionButtonState(btn, { state: 'done', label: '✓ Fait · Refaire', stateNote: 'Déjà fait le 29/12' });
    assert.equal(btn.dataset.aiState, 'done');
    assert.equal(btn.textContent, '✓ Fait · Refaire');
    assert.equal(btn.classList.contains('is-ai-done'), true);
    assert.equal(btn.classList.contains('is-ai-modified'), false);
    assert.match(btn.title, /Déjà fait le 29\/12/);
    assert.match(btn.title, /Modèle actif : Gemini · flash-lite/);

    aiCtx.EM_COMMON.setAiActionButtonState(btn, { state: 'modified', label: '↻ Refaire', stateNote: 'Modifié depuis' });
    assert.equal(btn.dataset.aiState, 'modified');
    assert.equal(btn.classList.contains('is-ai-done'), false);
    assert.equal(btn.classList.contains('is-ai-modified'), true);

    aiCtx.EM_COMMON.setAiActionButtonState(btn, { state: 'idle', label: '✨ Lancer', stateNote: '' });
    assert.equal(btn.dataset.aiState, 'idle');
    assert.equal(btn.classList.contains('is-ai-done'), false);
    assert.equal(btn.classList.contains('is-ai-modified'), false);

    nextConfirmResult = false;
    assert.equal(aiCtx.EM_COMMON.confirmAiRerun('Relancer ?'), false);
    assert.equal(lastConfirmMsg, 'Relancer ?');
    nextConfirmResult = true;
    assert.equal(aiCtx.EM_COMMON.confirmAiRerun('Relancer ?'), true);

    // Vérifie que tous les déclencheurs de mise en forme / génération IA passent bien par confirmAiRerun
    for (const file of [
      'js/cours-notes.js',
      'js/cours-dictation.js',
      'js/app-cours.js',
      'js/cours-flashcards.js',
      'js/cours-oral.js',
      'js/app-planning.js',
    ]) {
      const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
      assert.match(src, /confirmAiRerun/, `${file} doit demander confirmation avant relance IA`);
      assert.match(src, /setAiActionButtonState|is-ai-done/, `${file} doit exposer un état visuel après traitement IA`);
    }
  }

}

if (require.main === module) {
  run().then(() => console.log('navigation-ui tests passed'));
}
module.exports = { run };
