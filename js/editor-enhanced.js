/* ============================================================
   EducMaths — Éditeur de notes enrichi avec assistance mathématique
   ============================================================ */

class EnhancedMathEditor {
  constructor(container, options = {}) {
    this.container = container;
    this.options = {
      placeholder: options.placeholder || "Commencez à écrire...",
      onChange: options.onChange || (() => {}),
      onSave: options.onSave || (() => {}),
      initialContent: options.initialContent || "",
      readOnly: options.readOnly || false,
    };

    this.editor = null;
    this.toolbar = null;
    this.tocContainer = null;
    this.focusMode = false;
    this.lastContent = "";
    this.snippetTabStops = null;
    this.init();
  }

  init() {
    this.createStructure();
    this.setupEventListeners();
    this.setupKeyboardShortcuts();
    this.setupAutoFormatting();
    this.setupSnippets();
    this.updateToc();
    this.setContent(this.options.initialContent);
  }

  createStructure() {
    // Créer la structure HTML de l'éditeur
    this.container.innerHTML = `
      <div class="enhanced-editor-wrapper">
        <div class="editor-toolbar" style="display:flex; gap:6px; padding:6px 0; border-bottom:1px solid var(--border); flex-wrap:wrap;">
          <button type="button" class="editor-btn" title="Gras (Ctrl+B)" data-cmd="bold">🞃</button>
          <button type="button" class="editor-btn" title="Italique (Ctrl+I)" data-cmd="italic">🞄</button>
          <button type="button" class="editor-btn" title="Titre 1 (Ctrl+1)" data-cmd="h1">H1</button>
          <button type="button" class="editor-btn" title="Titre 2 (Ctrl+2)" data-cmd="h2">H2</button>
          <button type="button" class="editor-btn" title="Titre 3 (Ctrl+3)" data-cmd="h3">H3</button>
          <button type="button" class="editor-btn" title="Liste à puces" data-cmd="bulletList">• List</button>
          <button type="button" class="editor-btn" title="Liste numérotée" data-cmd="numberList">1. List</button>
          <button type="button" class="editor-btn" title="Lien" data-cmd="link">🔗</button>
          <button type="button" class="editor-btn" title="Image" data-cmd="image">📷</button>
          <button type="button" class="editor-btn" title="Formule mathématique (Ctrl+M)" data-cmd="math">$...$</button>
          <button type="button" class="editor-btn" title="Formule en bloc (Ctrl+Shift+M)" data-cmd="mathBlock">$$...$$</button>
          <button type="button" class="editor-btn" title="Matrice" data-cmd="matrix">Matrix</button>
          <button type="button" class="editor-btn" title="Mode focus (Ctrl+Shift+F)" data-cmd="focus">🎯</button>
          <button type="button" class="editor-btn" title="TOC" data-cmd="toc">📑 TOC</button>
        </div>
        <div class="editor-toc" style="display:none; margin:10px 0; padding:10px; background:var(--bg-secondary); border-radius:6px; max-height:200px; overflow-y:auto;"></div>
        <div 
          class="enhanced-editor" 
          contenteditable="${!this.options.readOnly}"
          spellcheck="true"
          style="min-height:250px; outline:none; padding:12px; background:var(--bg); color:var(--text); border:1px solid var(--border); border-radius:4px;"
          data-placeholder="${this.options.placeholder}"
        ></div>
        <div class="editor-status" style="margin-top:6px; font-size:11px; color:var(--muted);"></div>
      </div>
    `;

    this.editor = this.container.querySelector('.enhanced-editor');
    this.toolbar = this.container.querySelector('.editor-toolbar');
    this.tocContainer = this.container.querySelector('.editor-toc');
    this.statusBar = this.container.querySelector('.editor-status');

    // Gestion du placeholder
    this.editor.addEventListener('input', () => this.updatePlaceholder());
    this.editor.addEventListener('blur', () => this.updatePlaceholder());
    this.editor.addEventListener('focus', () => this.updatePlaceholder());
  }

  updatePlaceholder() {
    const isEmpty = !this.editor.textContent.trim();
    this.editor.classList.toggle('has-placeholder', isEmpty);
  }

  setupEventListeners() {
    // Événements de la toolbar
    this.toolbar.querySelectorAll('.editor-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.cmd;
        this.executeCommand(cmd);
      });
    });

    // Détection des changements
    this.editor.addEventListener('input', () => {
      this.applyAutoFormatting();
      this.updateToc();
      this.debounceChange();
    });

    // Gestion du clic pour positionner le curseur
    this.editor.addEventListener('click', () => {
      this.updateFocusLine();
    });

    this.editor.addEventListener('keydown', (e) => {
      this.updateFocusLine();
    });

    this.editor.addEventListener('keyup', () => {
      this.updateToc();
      this.debounceChange();
    });

    // Pasting intelligent
    this.editor.addEventListener('paste', (e) => this.handlePaste(e));
  }

  debounceChange() {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => {
      const content = this.getContent();
      if (content !== this.lastContent) {
        this.lastContent = content;
        this.options.onChange(content);
      }
    }, 300);
  }

  setupKeyboardShortcuts() {
    this.editor.addEventListener('keydown', (e) => {
      // Ignorer si on est dans un input ou textarea
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      // Raccourcis de style
      if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        switch (e.key) {
          case 'b': e.preventDefault(); this.executeCommand('bold'); break;
          case 'i': e.preventDefault(); this.executeCommand('italic'); break;
          case '1': e.preventDefault(); this.executeCommand('h1'); break;
          case '2': e.preventDefault(); this.executeCommand('h2'); break;
          case '3': e.preventDefault(); this.executeCommand('h3'); break;
          case 'm': e.preventDefault(); this.executeCommand('math'); break;
        }
      }

      if (e.ctrlKey && e.shiftKey && !e.altKey) {
        switch (e.key) {
          case 'M': e.preventDefault(); this.executeCommand('mathBlock'); break;
          case 'D': e.preventDefault(); this.duplicateLine(); break;
          case 'K': e.preventDefault(); this.deleteLine(); break;
          case 'F': e.preventDefault(); this.toggleFocusMode(); break;
        }
      }

      // Déplacement de lignes avec Alt+Up/Down
      if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        switch (e.key) {
          case 'ArrowUp': e.preventDefault(); this.moveLine('up'); break;
          case 'ArrowDown': e.preventDefault(); this.moveLine('down'); break;
        }
      }

      // Tab pour les snippets
      if (e.key === 'Tab') {
        e.preventDefault();
        this.handleTabKey();
      }

      if (e.key === '$' && !e.ctrlKey && !e.altKey) {
        this.handleDollarKey(e);
      }

      // Entrée pour les listes intelligentes
      if (e.key === 'Enter') {
        this.handleEnterKey(e);
      }

      // Auto-fermeture des blocs mathématiques
      if (e.key === '$' && e.ctrlKey) {
        e.preventDefault();
        this.insertMathBlock();
      }
    });
  }

  setupAutoFormatting() {
    // Formatage automatique des symboles mathématiques
    this.autoFormatMap = {
      '->': '\\rightarrow ',
      '<-': '\\leftarrow ',
      '<->': '\\leftrightarrow ',
      '!=': '\\neq ',
      '>=': '\\geq ',
      '<=': '\\leq ',
      '=>': '\\Rightarrow ',
      '<=>': '\\Leftrightarrow ',
      'inf': '\\infty ',
      'Inf': '\\infty ',
      'INF': '\\infty ',
      'alpha': '\\alpha ',
      'beta': '\\beta ',
      'gamma': '\\gamma ',
      'delta': '\\delta ',
      'Delta': '\\Delta ',
      'epsilon': '\\epsilon ',
      'zeta': '\\zeta ',
      'eta': '\\eta ',
      'theta': '\\theta ',
      'Theta': '\\Theta ',
      'lambda': '\\lambda ',
      'Lambda': '\\Lambda ',
      'mu': '\\mu ',
      'pi': '\\pi ',
      'Pi': '\\Pi ',
      'rho': '\\rho ',
      'sigma': '\\sigma ',
      'Sigma': '\\Sigma ',
      'tau': '\\tau ',
      'phi': '\\phi ',
      'Phi': '\\Phi ',
      'chi': '\\chi ',
      'psi': '\\psi ',
      'Psi': '\\Psi ',
      'omega': '\\omega ',
      'Omega': '\\Omega ',
      'sum': '\\sum ',
      'Sum': '\\sum ',
      'prod': '\\prod ',
      'Prod': '\\prod ',
      'int': '\\int ',
      'Int': '\\int ',
      'iint': '\\iint ',
      'iiint': '\\iiint ',
      'oint': '\\oint ',
      'lim': '\\lim ',
      'Lim': '\\lim ',
      'max': '\\max ',
      'min': '\\min ',
      'sin': '\\sin ',
      'cos': '\\cos ',
      'tan': '\\tan ',
      'log': '\\log ',
      'ln': '\\ln ',
      'exp': '\\exp ',
      'sqrt': '\\sqrt{}',
      'Sqrt': '\\sqrt{}',
      'vec': '\vec{}',
      'hat': '\hat{}',
      'bar': '\bar{}',
      'dot': '\dot{}',
      'ddot': '\ddot{}',
      'pm': '\pm ',
      'mp': '\mp ',
      'times': '\times ',
      'div': '\div ',
      'cdot': '\cdot ',
      'forall': '\forall ',
      'exists': '\exists ',
      'in': '\in ',
      'notin': '\notin ',
      'subset': '\subset ',
      'subseteq': '\subseteq ',
      'union': '\cup ',
      'inter': '\cap ',
      'emptyset': '\emptyset ',
      'RR': '\mathbb{R}',
      'NN': '\mathbb{N}',
      'ZZ': '\mathbb{Z}',
      'QQ': '\mathbb{Q}',
      'CC': '\mathbb{C}',
      'PP': '\mathbb{P}',
      'EE': '\mathbb{E}',
      'Var': '\mathrm{Var}',
      'Cov': '\mathrm{Cov}',
    };
  }

  setupSnippets() {
    // Snippets disponibles
    this.snippets = {
      'frac': '\\frac{1}{2}',
      'sqrt': '\\sqrt{}',
      'sum': '\\sum_{}^{}',
      'int': '\\int_{}^{}',
      'iint': '\\iint_{}^{}',
      'prod': '\\prod_{}^{}',
      'lim': '\\lim_{} ',
      'matrix': '\\begin{bmatrix} & \\ \\ & \\ \end{bmatrix}',
      'pmatrix': '\\begin{pmatrix} & \\ \\ & \\ \end{pmatrix}',
      'cases': '\\begin{cases} \\ \\ \end{cases}',
      'align': '\\begin{align*} \\ \end{align*}',
      'vec': '\\vec{}',
      'hat': '\\hat{}',
      'bar': '\\bar{}',
      'dot': '\\dot{}',
      'ddot': '\\ddot{}',
      'tilde': '\\tilde{}',
      'textbf': '\\textbf{}',
      'textit': '\\textit{}',
      'mathbf': '\\mathbf{}',
    };
  }

  executeCommand(cmd) {
    switch (cmd) {
      case 'bold': this.wrapSelection('**', '**'); break;
      case 'italic': this.wrapSelection('*', '*'); break;
      case 'h1': this.wrapSelection('# ', '\n'); break;
      case 'h2': this.wrapSelection('## ', '\n'); break;
      case 'h3': this.wrapSelection('### ', '\n'); break;
      case 'bulletList': this.wrapSelection('- ', '\n'); break;
      case 'numberList': this.wrapSelection('1. ', '\n'); break;
      case 'link': this.insertLink(); break;
      case 'image': this.insertImage(); break;
      case 'math': this.wrapSelection('$', '$'); break;
      case 'mathBlock': this.insertMathBlock(); break;
      case 'matrix': this.insertMatrix(); break;
      case 'focus': this.toggleFocusMode(); break;
      case 'toc': this.toggleToc(); break;
    }
    this.editor.focus();
  }

  wrapSelection(prefix, suffix) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const selectedText = range.toString();

    if (selectedText) {
      // Remplacer la sélection
      const newText = prefix + selectedText + suffix;
      range.deleteContents();
      range.insertNode(document.createTextNode(newText));
    } else {
      // Insérer à la position du curseur
      const textNode = document.createTextNode(prefix + suffix);
      range.insertNode(textNode);
      
      // Positionner le curseur entre prefix et suffix
      const newRange = document.createRange();
      newRange.setStart(textNode, prefix.length);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
    }
    this.updateToc();
    this.debounceChange();
  }

  insertMathBlock() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const selectedText = range.toString();

    if (selectedText) {
      const newText = '$$\n' + selectedText + '\n$$';
      range.deleteContents();
      range.insertNode(document.createTextNode(newText));
    } else {
      const textNode = document.createTextNode('$$\n\n$$');
      range.insertNode(textNode);
      
      // Positionner le curseur au milieu
      const newRange = document.createRange();
      newRange.setStart(textNode, 3);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
    }
    this.updateToc();
    this.debounceChange();
  }

  insertMatrix() {
    // Demander le nombre de lignes et colonnes
    const rows = prompt("Nombre de lignes :", "2");
    if (!rows) return;
    const cols = prompt("Nombre de colonnes :", "2");
    if (!cols) return;

    const r = parseInt(rows);
    const c = parseInt(cols);

    if (isNaN(r) || isNaN(c) || r < 1 || c < 1) {
      alert("Veuillez entrer des nombres valides.");
      return;
    }

    // Générer la matrice
    let matrix = '\\begin{bmatrix}';
    for (let i = 0; i < r; i++) {
      for (let j = 0; j < c; j++) {
        matrix += j > 0 ? ' & ' : '';
        matrix += i === 0 && j === 0 ? '' : '';
      }
      matrix += i < r - 1 ? ' \\\\ ' : '';
    }
    matrix += '\\end{bmatrix}';

    // Insérer la matrice
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const textNode = document.createTextNode(matrix);
    range.deleteContents();
    range.insertNode(textNode);

    // Positionner le curseur dans la première cellule.
    const newRange = document.createRange();
    newRange.setStart(textNode, matrix.indexOf('bmatrix}') + 8);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);

    this.updateToc();
    this.debounceChange();
  }

  insertLink() {
    const url = prompt("URL du lien :", "https://");
    if (!url) return;

    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const selectedText = range.toString();

    if (selectedText) {
      const newText = `[${selectedText}](${url})`;
      range.deleteContents();
      range.insertNode(document.createTextNode(newText));
    } else {
      const linkText = prompt("Texte du lien :", "Lien");
      if (!linkText) return;
      const newText = `[${linkText}](${url})`;
      range.insertNode(document.createTextNode(newText));
    }

    this.updateToc();
    this.debounceChange();
  }

  insertImage() {
    const url = prompt("URL de l'image :", "https://");
    if (!url) return;

    const alt = prompt("Texte alternatif (optionnel) :", "");

    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const newText = alt ? `![${alt}](${url})` : `![](${url})`;
    range.insertNode(document.createTextNode(newText));

    this.updateToc();
    this.debounceChange();
  }

  handleTabKey() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    if (this.snippetTabStops) {
      const stop = this.snippetTabStops.shift();
      if (stop && stop.node.parentNode) {
        const nextRange = document.createRange();
        nextRange.setStart(stop.node, stop.offset);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        if (!this.snippetTabStops.length) this.snippetTabStops = null;
        return;
      }
      this.snippetTabStops = null;
    }

    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    const offset = range.startOffset;

    // Récupérer le texte avant le curseur sur la même ligne
    const lineText = this.getCurrentLineText();
    
    // Vérifier si on est à la fin d'un mot-clé de snippet
    for (const [keyword, snippet] of Object.entries(this.snippets)) {
      if (lineText.endsWith(keyword)) {
        // Supprimer le keyword
        const newRange = document.createRange();
        newRange.setStart(node, offset - keyword.length);
        newRange.setEnd(node, offset);
        newRange.deleteContents();
        
        // Insérer le snippet
        const textNode = document.createTextNode(snippet);
        newRange.insertNode(textNode);
        
        const tabStops = [];
        const bracePattern = /\{([^{}]*)\}/g;
        let braceMatch;
        while ((braceMatch = bracePattern.exec(snippet))) {
          tabStops.push({ node: textNode, offset: braceMatch.index + 1 });
        }
        if (tabStops.length) {
          this.snippetTabStops = tabStops;
          const firstStop = this.snippetTabStops.shift();
          const newRange2 = document.createRange();
          newRange2.setStart(firstStop.node, firstStop.offset);
          newRange2.collapse(true);
          sel.removeAllRanges();
          sel.addRange(newRange2);
          if (!this.snippetTabStops.length) this.snippetTabStops = null;
        } else if (snippet.startsWith('$$')) {
          // Positionner après $$ et avant \n
          const newRange2 = document.createRange();
          newRange2.setStart(textNode, 2);
          newRange2.collapse(true);
          sel.removeAllRanges();
          sel.addRange(newRange2);
        } else {
          // Positionner après l'insertion
          const newRange2 = document.createRange();
          newRange2.setStart(textNode, snippet.length);
          newRange2.collapse(true);
          sel.removeAllRanges();
          sel.addRange(newRange2);
        }
        
        this.updateToc();
        this.debounceChange();
        return;
      }
    }

    // Si pas de snippet trouvé, insérer une tabulation normale
    const textNode = document.createTextNode('    ');
    range.insertNode(textNode);
    
    const newRange = document.createRange();
    newRange.setStart(textNode, 4);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);
  }

  handleEnterKey(e) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const textBeforeCaret = this.getTextBeforeCaret();
    const lineStart = textBeforeCaret.lastIndexOf('\n') + 1;
    const lineText = textBeforeCaret.slice(lineStart);

    // Incrémentation intelligente des listes
    const bulletMatch = lineText.match(/^(\s*)([-*])\s/);
    if (bulletMatch) {
      // Liste à puces
      e.preventDefault();
      if (!lineText.slice(bulletMatch[0].length).trim()) {
        this.exitList(bulletMatch[0].length);
        return;
      }
      this.insertAtCaret('\n' + bulletMatch[1] + bulletMatch[2] + ' ');
      return;
    }

    const numberedMatch = lineText.match(/^(\s*)(\d+)([.)])(?:\s+|$)/);
    if (numberedMatch) {
      // Liste numérotée
      e.preventDefault();
      const indent = numberedMatch[1];
      const currentNumber = parseInt(numberedMatch[2]);
      if (!lineText.slice(numberedMatch[0].length).trim()) {
        this.exitList(numberedMatch[0].length);
        return;
      }
      const newNumber = currentNumber + 1;
      const punctuation = numberedMatch[3] + ' ';
      this.insertAtCaret('\n' + indent + newNumber + punctuation);
      return;
    }

    // Auto-fermeture des blocs $$ si on est sur une ligne avec $$ d'ouverture
    if (lineText.trim() === '$$') {
      e.preventDefault();
      const newLine = '\n\n$$';
      range.insertNode(document.createTextNode(newLine));
      
      const newRange = document.createRange();
      newRange.setStart(range.startContainer, range.startOffset + newLine.length);
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
      return;
    }

    // Ligne normale (pas liste, pas bloc $$) : on empêche le comportement par défaut du
    // navigateur, qui insérerait un <div> pour la nouvelle ligne au lieu d'un simple retour
    // à la ligne. Tout le reste de l'éditeur (getContent/getEditorText/positionnement du
    // curseur) suppose un texte "plat" séparé par de vrais \n — un <div> y introduit un
    // saut de ligne en trop à chaque pression sur Entrée (l'espace qui grandit au fil de
    // l'édition) et peut faire atterrir le curseur hors d'un nœud texte, ce qui empêche le
    // formatage automatique de fonctionner sur la ligne suivante.
    e.preventDefault();
    this.insertAtCaret('\n');
  }

  insertAtCaret(text) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    // On délègue à execCommand plutôt que de manipuler les nœuds texte/Range à la main :
    // insérer/fusionner un nœud puis repositionner le curseur "à la main" ne suit pas le
    // même chemin interne que la frappe native, et le navigateur peut ensuite mal replacer
    // le curseur pour les caractères tapés juste après (en particulier après un "\n" en
    // toute fin de nœud). execCommand réutilise le même mécanisme que taper au clavier,
    // donc le curseur se retrouve toujours au bon endroit pour la suite de la frappe.
    // Un retour à la ligne doit passer par 'insertLineBreak' (pas 'insertText' avec un
    // "\n" littéral, que Chrome convertit en un nouveau <div> — exactement ce qu'on veut
    // éviter) : tous les appels ici commencent par "\n" pour "nouvelle ligne [+ texte]".
    if (text.startsWith('\n')) {
      document.execCommand('insertLineBreak');
      const rest = text.slice(1);
      if (rest) document.execCommand('insertText', false, rest);
    } else {
      document.execCommand('insertText', false, text);
    }
    this.updateToc();
    this.debounceChange();
  }

  exitList(markerLength) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const caretOffset = this.getCaretTextOffset();
    const range = document.createRange();
    const start = this.getBoundaryAtTextOffset(Math.max(0, caretOffset - markerLength));
    const end = this.getBoundaryAtTextOffset(caretOffset);
    if (!start || !end) return;
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    range.deleteContents();
    sel.removeAllRanges();
    sel.addRange(range);
    this.insertAtCaret('\n');
  }

  handleDollarKey(e) {
    const lineText = this.getCurrentLineText();
    if (!lineText.endsWith('$$')) return;

    e.preventDefault();
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const block = '$$\n\n$$';
    range.setStart(range.startContainer, Math.max(0, range.startOffset - 2));
    range.deleteContents();
    const textNode = document.createTextNode(block);
    range.insertNode(textNode);
    const nextRange = document.createRange();
    nextRange.setStart(textNode, 3);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    this.updateToc();
    this.debounceChange();
  }

  handlePaste(e) {
    // Pasting intelligent pour les URLs
    const clipboardData = e.clipboardData || window.clipboardData;
    const text = clipboardData.getData('text/plain');

    if (text && this.isUrl(text)) {
      const sel = window.getSelection();
      if (sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const selectedText = range.toString();
        
        if (selectedText) {
          // Remplacer le texte sélectionné par un lien
          e.preventDefault();
          const newText = `[${selectedText}](${text})`;
          range.deleteContents();
          range.insertNode(document.createTextNode(newText));
          this.debounceChange();
          return;
        }
      }
      
      // Sinon, demander si on veut créer un lien
      if (confirm("Coller comme lien ?")) {
        e.preventDefault();
        const linkText = prompt("Texte du lien :", text);
        if (linkText) {
          const sel = window.getSelection();
          if (sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            const newText = `[${linkText}](${text})`;
            range.insertNode(document.createTextNode(newText));
            this.debounceChange();
          }
        }
      }
    }

    // Pasting intelligent pour les images
    const files = clipboardData.files || [];
    if (files.length > 0) {
      const imageFile = Array.from(files).find(f => f.type.startsWith('image/'));
      if (imageFile) {
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = (event) => {
          const base64 = event.target.result;
          const sel = window.getSelection();
          if (sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            const newText = `![${imageFile.name}](${base64})`;
            range.insertNode(document.createTextNode(newText));
            this.debounceChange();
          }
        };
        reader.readAsDataURL(imageFile);
      }
    }
  }

  isUrl(text) {
    try {
      new URL(text);
      return true;
    } catch {
      return false;
    }
  }

  moveLine(direction) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const lineText = this.getCurrentLineText();
    const allText = this.getContent();
    const lines = allText.split('\n');
    const currentLineIndex = this.getCurrentLineIndex();

    if (currentLineIndex === -1 || currentLineIndex >= lines.length) return;

    if (direction === 'up' && currentLineIndex > 0) {
      // Déplacer la ligne vers le haut
      const currentLine = lines[currentLineIndex];
      lines.splice(currentLineIndex, 1);
      lines.splice(currentLineIndex - 1, 0, currentLine);
      this.setContent(lines.join('\n'));
      
      // Positionner le curseur sur la ligne déplacée
      this.setCursorPosition(this.getLineStartPosition(currentLineIndex - 1));
    } else if (direction === 'down' && currentLineIndex < lines.length - 1) {
      // Déplacer la ligne vers le bas
      const currentLine = lines[currentLineIndex];
      lines.splice(currentLineIndex, 1);
      lines.splice(currentLineIndex + 1, 0, currentLine);
      this.setContent(lines.join('\n'));
      
      // Positionner le curseur sur la ligne déplacée
      this.setCursorPosition(this.getLineStartPosition(currentLineIndex + 1));
    }

    this.updateToc();
    this.debounceChange();
  }

  duplicateLine() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const allText = this.getContent();
    const lines = allText.split('\n');
    const currentLineIndex = this.getCurrentLineIndex();

    if (currentLineIndex === -1 || currentLineIndex >= lines.length) return;

    const currentLine = lines[currentLineIndex];
    lines.splice(currentLineIndex + 1, 0, currentLine);
    this.setContent(lines.join('\n'));
    
    // Positionner le curseur sur la nouvelle ligne
    this.setCursorPosition(this.getLineStartPosition(currentLineIndex + 1));

    this.updateToc();
    this.debounceChange();
  }

  deleteLine() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const allText = this.getContent();
    const lines = allText.split('\n');
    const currentLineIndex = this.getCurrentLineIndex();

    if (currentLineIndex === -1 || currentLineIndex >= lines.length) return;

    lines.splice(currentLineIndex, 1);
    this.setContent(lines.join('\n'));
    
    // Positionner le curseur sur la ligne précédente ou suivante
    const newLineIndex = Math.min(currentLineIndex, lines.length - 1);
    if (newLineIndex >= 0) {
      this.setCursorPosition(this.getLineStartPosition(newLineIndex));
    }

    this.updateToc();
    this.debounceChange();
  }

  getCurrentLineText() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return "";

    const beforeCursor = this.getTextBeforeCaret();
    const currentLineStart = beforeCursor.lastIndexOf('\n') + 1;
    const afterCursor = this.getTextAfterCaret();
    const nextLineBreak = afterCursor.indexOf('\n');
    const currentLineEnd = nextLineBreak === -1 ? afterCursor.length : nextLineBreak;
    return beforeCursor.slice(currentLineStart) + afterCursor.slice(0, currentLineEnd);
  }

  getCurrentLineIndex() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return -1;

    return (this.getTextBeforeCaret().match(/\n/g) || []).length;
  }

  getTextBeforeCaret() {
    const offset = this.getCaretTextOffset();
    return this.getEditorText().slice(0, offset);
  }

  getTextAfterCaret() {
    const offset = this.getCaretTextOffset();
    return this.getEditorText().slice(offset);
  }

  getEditorText() {
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') return '\n';
      const content = Array.from(node.childNodes || []).map(walk).join('');
      if (node !== this.editor && (node.tagName === 'DIV' || node.tagName === 'P')) return content + '\n';
      return content;
    };
    return walk(this.editor);
  }

  getCaretTextOffset() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return 0;
    const range = sel.getRangeAt(0);
    let offset = 0;
    let reachedCaret = false;

    const visit = (node) => {
      if (node === range.startContainer) {
        if (node.nodeType === Node.TEXT_NODE) offset += range.startOffset;
        else {
          for (let i = 0; i < range.startOffset; i++) offset += this.getNodeTextLength(node.childNodes[i]);
        }
        reachedCaret = true;
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        offset += node.nodeValue.length;
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
        offset += 1;
        return;
      }
      for (const child of Array.from(node.childNodes || [])) {
        if (reachedCaret) return;
        visit(child);
      }
    };

    visit(this.editor);
    return offset;
  }

  getNodeTextLength(node) {
    if (!node) return 0;
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue.length;
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') return 1;
    const length = Array.from(node.childNodes || []).reduce((total, child) => total + this.getNodeTextLength(child), 0);
    if (node !== this.editor && (node.tagName === 'DIV' || node.tagName === 'P')) return length + 1;
    return length;
  }

  getBoundaryAtTextOffset(targetOffset) {
    let consumed = 0;
    let boundary = null;
    const visit = (node) => {
      if (boundary) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const length = node.nodeValue.length;
        if (targetOffset <= consumed + length) {
          boundary = { node, offset: Math.max(0, targetOffset - consumed) };
          return;
        }
        consumed += length;
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
        consumed += 1;
        return;
      }
      for (const child of Array.from(node.childNodes || [])) visit(child);
    };
    visit(this.editor);
    return boundary;
  }

  getLineStartPosition(lineIndex) {
    const allText = this.getContent();
    const lines = allText.split('\n');
    let position = 0;
    
    for (let i = 0; i < lineIndex; i++) {
      position += lines[i].length + 1; // +1 pour le saut de ligne
    }
    
    return position;
  }

  setCursorPosition(position) {
    const range = document.createRange();
    const sel = window.getSelection();
    
    let offset = 0;
    let node = this.editor.firstChild;
    
    while (node && offset + node.textContent.length < position) {
      offset += node.textContent.length;
      node = node.nextSibling;
    }
    
    if (node) {
      range.setStart(node, position - offset);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  toggleFocusMode() {
    this.focusMode = !this.focusMode;
    this.editor.classList.toggle('focus-mode', this.focusMode);
    
    if (this.focusMode) {
      this.updateFocusLine();
      this.statusBar.textContent = "Mode focus activé (Ctrl+Shift+F pour désactiver)";
    } else {
      this.statusBar.textContent = "";
    }
  }

  updateFocusLine() {
    if (!this.focusMode) return;

    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    const offset = range.startOffset;

    // Si le curseur est déjà dans la ligne actuellement surlignée, ne rien faire : déplacer
    // le nœud texte dans le DOM (même pour le remettre au même endroit) fait perdre au
    // navigateur la position exacte du curseur, qui retombe alors au tout début de la ligne
    // — ce qui rendait la frappe impossible en mode focus (chaque caractère s'insérait au
    // début au lieu de continuer où on écrivait).
    const alreadyActive = this.editor.querySelector('.focus-line-active');
    if (alreadyActive && node.nodeType === Node.TEXT_NODE && alreadyActive.contains(node)) {
      return;
    }

    const currentLineIndex = this.getCurrentLineIndex();

    // Réinitialiser l’ancienne ligne en conservant son nœud texte.
    this.editor.querySelectorAll('.focus-line-active').forEach(el => {
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.remove();
    });

    // Marquer la ligne actuelle sans modifier le texte sauvegardé, puis restaurer
    // explicitement la position du curseur : déplacer le nœud dans le DOM peut faire perdre
    // la sélection du navigateur (elle retomberait sinon au début de la ligne).
    if (currentLineIndex >= 0 && node.nodeType === Node.TEXT_NODE) {
      let lineElement = node.parentElement;
      if (lineElement === this.editor) {
        lineElement = document.createElement('span');
        lineElement.className = 'focus-line-active';
        node.parentNode.replaceChild(lineElement, node);
        lineElement.appendChild(node);
      } else {
        lineElement.classList.add('focus-line-active');
      }
      const newRange = document.createRange();
      newRange.setStart(node, Math.min(offset, node.textContent.length));
      newRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(newRange);
    }
  }

  toggleToc() {
    const isVisible = this.tocContainer.style.display !== 'none';
    this.tocContainer.style.display = isVisible ? 'none' : 'block';
  }

  updateToc() {
    const content = this.getContent();
    const lines = content.split('\n');
    const headings = [];

    lines.forEach((line, index) => {
      const match = line.match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        const level = match[1].length;
        const title = match[2];
        const id = `heading-${index}`;
        headings.push({ level, title, id, lineIndex: index });
      }
    });

    if (headings.length === 0) {
      this.tocContainer.innerHTML = "<span style='color:var(--muted);'>Aucun titre trouvé.</span>";
      return;
    }

    let html = "<ul style='margin:0; padding-left:20px; list-style-type:disc;'>";
    headings.forEach(h => {
      const indent = h.level - 1;
      html += `<li style='margin:4px 0; padding-left:${indent * 15}px;'><a href='#${h.id}' style='color:var(--text); text-decoration:none;' data-line-index='${h.lineIndex}'>${this.escapeHtml(h.title)}</a></li>`;
    });
    html += "</ul>";

    this.tocContainer.innerHTML = html;

    // Ajouter des événements de clic pour la navigation
    this.tocContainer.querySelectorAll('a').forEach(a => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const lineIndex = parseInt(a.dataset.lineIndex);
        this.setCursorPosition(this.getLineStartPosition(lineIndex));
        this.editor.focus();
      });
    });
  }

  getContent() {
    // Remplacer les sauts de ligne visuels par des vrais sauts de ligne
    let text = this.editor.innerHTML;
    
    // Remplacer <br> par \n
    text = text.replace(/<br\s*\/?>/gi, '\n');
    
    // Remplacer <div> et <p> par \n (un seul saut de ligne par bloc, comme getEditorText() :
    // avec preventDefault() sur Entrée ci-dessus, ces balises ne devraient normalement plus
    // apparaître, mais on reste cohérent en cas de <div> introduit autrement, ex. collage).
    text = text.replace(/<\/div>/gi, '\n');
    text = text.replace(/<\/p>/gi, '\n');
    text = text.replace(/<div[^>]*>/gi, '');
    text = text.replace(/<p[^>]*>/gi, '');
    
    // Supprimer les balises restantes
    text = text.replace(/<[^>]+>/g, '');
    
    // Remplacer &nbsp; par un espace normal
    text = text.replace(/&nbsp;/g, ' ');
    
    // Remplacer les entités HTML
    text = this.unescapeHtml(text);
    
    return text;
  }

  setContent(text) {
    if (!text) {
      this.editor.innerHTML = "";
      this.updatePlaceholder();
      return;
    }

    // Échapper le HTML
    text = this.escapeHtml(text);
    
    // Remplacer les sauts de ligne par <br>
    text = text.replace(/\n/g, '<br>');
    
    // Remplacer les espaces consécutifs par &nbsp; pour préserver l'indentation
    text = text.replace(/  /g, ' &nbsp;');
    
    this.editor.innerHTML = text;
    this.updatePlaceholder();
    this.updateToc();
    this.lastContent = this.getContent();
  }

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  unescapeHtml(text) {
    const div = document.createElement('div');
    div.innerHTML = text;
    return div.textContent;
  }

  applyAutoFormatting() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    
    if (node.nodeType === Node.TEXT_NODE) {
      const beforeCursor = node.textContent.slice(0, range.startOffset);
      const match = beforeCursor.match(/(?:^|\s)([A-Za-z]+|<=>|<->|->|<-|!=|>=|<=|=>) $/);
      if (match && !beforeCursor.slice(0, -match[0].length).endsWith('\\')) {
        const replacement = this.autoFormatMap[match[1]];
        if (!replacement) return;
        const start = range.startOffset - match[0].length + (match[0].startsWith(' ') ? 1 : 0);
        node.textContent = node.textContent.slice(0, start) + replacement + node.textContent.slice(range.startOffset);
        const newRange = document.createRange();
        newRange.setStart(node, start + replacement.length);
        newRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(newRange);
        this.debounceChange();
      }
    }
  }

  formatMathSymbols(text) {
    // Appliquer le formatage automatique
    for (const [key, value] of Object.entries(this.autoFormatMap)) {
      text = text.replace(new RegExp(key, 'g'), value);
    }
    return text;
  }
}

// Initialisation globale
window.EnhancedMathEditor = EnhancedMathEditor;
