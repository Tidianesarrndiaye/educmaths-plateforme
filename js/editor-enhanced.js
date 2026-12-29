/* ============================================================
   EducMaths — Éditeur de notes enrichi (CodeMirror 6 + assistance mathématique)
   Repose sur vendor/codemirror/codemirror.bundle.js (voir BUILD.md dans ce dossier),
   un vrai moteur d'édition de texte (undo/redo, sélection multiple, coloration
   syntaxique, champs de saisie de snippets…) plutôt qu'un <div contenteditable>
   piloté à la main : plus robuste sur le positionnement du curseur, la gestion
   des sélections et les raccourcis que l'implémentation DOM/Range précédente.
   ============================================================ */

(() => {
  const CM = window.CM;
  const { state: S, view: V, commands: Cmd, language: Lang, langMarkdown: MD, autocomplete: AC, lezerHighlight: LH } = CM;

  // Pas de V.EditorView.theme(...) ici : cette apparence (padding, couleurs, sélection, focus
  // dans les champs de snippet…) vit en CSS statique dans css/style.css (règles .enhanced-editor
  // .cm-*), chargé normalement via <link>, plutôt que dans une feuille de style injectée par
  // CodeMirror au runtime — pour ne dépendre d'aucun mécanisme d'injection dynamique.

  // Classes de coloration FIXES (au lieu de Lang.HighlightStyle.define, qui génère des noms de
  // classe dynamiques et injecte le CSS correspondant via <style> au moment de l'exécution) :
  // les règles visuelles vivent en CSS statique dans css/style.css (.cm-tok-*), chargé
  // normalement via <link>. Plus robuste face à un navigateur/contexte où l'injection de style
  // au runtime ne prendrait pas effet de façon fiable.
  const highlightStyle = LH.tagHighlighter([
    // Une classe par niveau (pas une classe unique pour tous les "#" à "######") pour que la
    // hiérarchie des titres reste visible en tapant, pas seulement dans l'aperçu.
    { tag: LH.tags.heading1, class: "cm-tok-heading cm-tok-h1" },
    { tag: LH.tags.heading2, class: "cm-tok-heading cm-tok-h2" },
    { tag: LH.tags.heading3, class: "cm-tok-heading cm-tok-h3" },
    { tag: LH.tags.heading4, class: "cm-tok-heading cm-tok-h4" },
    { tag: LH.tags.heading5, class: "cm-tok-heading cm-tok-h5" },
    { tag: LH.tags.heading6, class: "cm-tok-heading cm-tok-h6" },
    { tag: LH.tags.strong, class: "cm-tok-strong" },
    { tag: LH.tags.emphasis, class: "cm-tok-emphasis" },
    { tag: LH.tags.monospace, class: "cm-tok-monospace" },
    { tag: LH.tags.link, class: "cm-tok-link" },
    { tag: LH.tags.url, class: "cm-tok-url" },
    { tag: LH.tags.quote, class: "cm-tok-quote" },
    { tag: LH.tags.processingInstruction, class: "cm-tok-markup" },
    { tag: LH.tags.labelName, class: "cm-tok-muted" },
  ]);

  // ---------- Formatage automatique "mot-clé + espace -> commande LaTeX" ----------
  // (ex: taper "alpha " insère "\alpha "). Repris de l'ancienne autoFormatMap, mais avec des
  // chaînes JS correctement échappées : plusieurs entrées de l'ancienne table utilisaient un
  // seul antislash ('\vec{}', '\bar{}'…) au lieu de deux ('\\vec{}') — en JS, \v/\b/\t/\f sont
  // des séquences d'échappement reconnues (tabulation verticale, retour arrière…), donc ces
  // entrées inséraient des caractères de contrôle invisibles dans les notes au lieu du LaTeX
  // attendu (et les entrées comme '\hat{}', '\mathbb{R}'… perdaient carrément leur antislash).
  // Table d'aide contextuelle (façon VS Code) : ne remplace plus automatiquement les mots
  // en tapant Espace (ce qui transformait "in " en "\in ", "bar " en "\bar{}"...).
  // Les suggestions apparaissent en menu contextuel ; Tab/Entrée ou clic les applique,
  // continuer à taper / Espace / Échap conserve le texte tel quel.
  const LATEX_SUGGESTIONS = [
    { label: "->", symbol: "→", insert: "\\rightarrow ", info: "Flèche droite" },
    { label: "<-", symbol: "←", insert: "\\leftarrow ", info: "Flèche gauche" },
    { label: "<->", symbol: "↔", insert: "\\leftrightarrow ", info: "Double flèche" },
    { label: "=>", symbol: "⇒", insert: "\\Rightarrow ", info: "Implique" },
    { label: "<=>", symbol: "⇔", insert: "\\Leftrightarrow ", info: "Équivalent" },
    { label: "!=", symbol: "≠", insert: "\\neq ", info: "Différent" },
    { label: ">=", symbol: "≥", insert: "\\geq ", info: "Supérieur ou égal" },
    { label: "<=", symbol: "≤", insert: "\\leq ", info: "Inférieur ou égal" },
    { label: "in", symbol: "∈", insert: "\\in ", info: "Appartient à" },
    { label: "notin", symbol: "∉", insert: "\\notin ", info: "N'appartient pas à" },
    { label: "inf", symbol: "∞", insert: "\\infty ", info: "Infini" },
    { label: "int", symbol: "∫", snippet: "\\int_{${1}}^{${2}} ${0}", detail: "\\int_{a}^{b}" },
    { label: "iint", symbol: "∬", snippet: "\\iint_{${1}}^{${2}} ${0}", detail: "\\iint_{a}^{b}" },
    { label: "iiint", symbol: "∭", insert: "\\iiint ", info: "Intégrale triple" },
    { label: "oint", symbol: "∮", insert: "\\oint ", info: "Intégrale curviligne" },
    { label: "sum", symbol: "∑", snippet: "\\sum_{${1}}^{${2}} ${0}", detail: "\\sum_{k}^{n}" },
    { label: "prod", symbol: "∏", snippet: "\\prod_{${1}}^{${2}} ${0}", detail: "\\prod_{k}^{n}" },
    { label: "lim", symbol: "lim", snippet: "\\lim_{${1}} ${0}", detail: "\\lim_{x}" },
    { label: "frac", symbol: "a/b", snippet: "\\frac{${1:1}}{${2:2}}${0}", detail: "\\frac{a}{b}" },
    { label: "sqrt", symbol: "√", snippet: "\\sqrt{${1}}${0}", detail: "\\sqrt{x}" },
    { label: "matrix", symbol: "[ ]", snippet: "\\begin{bmatrix} ${1} & ${2} \\\\ ${3} & ${4} \\end{bmatrix}${0}", detail: "bmatrix 2×2" },
    { label: "pmatrix", symbol: "( )", snippet: "\\begin{pmatrix} ${1} & ${2} \\\\ ${3} & ${4} \\end{pmatrix}${0}", detail: "pmatrix 2×2" },
    { label: "cases", symbol: "{", snippet: "\\begin{cases} ${1} \\\\ ${2} \\end{cases}${0}", detail: "Système / cas" },
    { label: "align", symbol: "align", snippet: "\\begin{align*} ${1} \\end{align*}${0}", detail: "Équations alignées" },
    { label: "alpha", symbol: "α", insert: "\\alpha " },
    { label: "beta", symbol: "β", insert: "\\beta " },
    { label: "gamma", symbol: "γ", insert: "\\gamma " },
    { label: "delta", symbol: "δ", insert: "\\delta " },
    { label: "Delta", symbol: "Δ", insert: "\\Delta " },
    { label: "epsilon", symbol: "ε", insert: "\\epsilon " },
    { label: "zeta", symbol: "ζ", insert: "\\zeta " },
    { label: "eta", symbol: "η", insert: "\\eta " },
    { label: "theta", symbol: "θ", insert: "\\theta " },
    { label: "Theta", symbol: "Θ", insert: "\\Theta " },
    { label: "lambda", symbol: "λ", insert: "\\lambda " },
    { label: "Lambda", symbol: "Λ", insert: "\\Lambda " },
    { label: "mu", symbol: "μ", insert: "\\mu " },
    { label: "pi", symbol: "π", insert: "\\pi " },
    { label: "Pi", symbol: "Π", insert: "\\Pi " },
    { label: "rho", symbol: "ρ", insert: "\\rho " },
    { label: "sigma", symbol: "σ", insert: "\\sigma " },
    { label: "Sigma", symbol: "Σ", insert: "\\Sigma " },
    { label: "tau", symbol: "τ", insert: "\\tau " },
    { label: "phi", symbol: "φ", insert: "\\phi " },
    { label: "Phi", symbol: "Φ", insert: "\\Phi " },
    { label: "chi", symbol: "χ", insert: "\\chi " },
    { label: "psi", symbol: "ψ", insert: "\\psi " },
    { label: "Psi", symbol: "Ψ", insert: "\\Psi " },
    { label: "omega", symbol: "ω", insert: "\\omega " },
    { label: "Omega", symbol: "Ω", insert: "\\Omega " },
    { label: "forall", symbol: "∀", insert: "\\forall ", info: "Pour tout" },
    { label: "exists", symbol: "∃", insert: "\\exists ", info: "Il existe" },
    { label: "subset", symbol: "⊂", insert: "\\subset ", info: "Inclus strictement" },
    { label: "subseteq", symbol: "⊆", insert: "\\subseteq ", info: "Inclus ou égal" },
    { label: "union", symbol: "∪", insert: "\\cup ", info: "Réunion" },
    { label: "inter", symbol: "∩", insert: "\\cap ", info: "Intersection" },
    { label: "emptyset", symbol: "∅", insert: "\\emptyset ", info: "Ensemble vide" },
    { label: "pm", symbol: "±", insert: "\\pm ", info: "Plus ou moins" },
    { label: "mp", symbol: "∓", insert: "\\mp ", info: "Moins ou plus" },
    { label: "times", symbol: "×", insert: "\\times ", info: "Multiplication" },
    { label: "div", symbol: "÷", insert: "\\div ", info: "Division" },
    { label: "cdot", symbol: "·", insert: "\\cdot ", info: "Produit scalaire" },
    { label: "circ", symbol: "°/∘", insert: "\\circ ", info: "Degré / composition" },
    { label: "vec", symbol: "v⃗", snippet: "\\vec{${1}}${0}", detail: "\\vec{x}" },
    { label: "hat", symbol: "x̂", snippet: "\\hat{${1}}${0}", detail: "\\hat{x}" },
    { label: "bar", symbol: "x̄", snippet: "\\bar{${1}}${0}", detail: "\\bar{x}" },
    { label: "dot", symbol: "ẋ", snippet: "\\dot{${1}}${0}", detail: "\\dot{x}" },
    { label: "ddot", symbol: "ẍ", snippet: "\\ddot{${1}}${0}", detail: "\\ddot{x}" },
    { label: "tilde", symbol: "x̃", snippet: "\\tilde{${1}}${0}", detail: "\\tilde{x}" },
    { label: "max", symbol: "max", insert: "\\max " },
    { label: "min", symbol: "min", insert: "\\min " },
    { label: "sin", symbol: "sin", insert: "\\sin " },
    { label: "cos", symbol: "cos", insert: "\\cos " },
    { label: "tan", symbol: "tan", insert: "\\tan " },
    { label: "log", symbol: "log", insert: "\\log " },
    { label: "ln", symbol: "ln", insert: "\\ln " },
    { label: "exp", symbol: "exp", insert: "\\exp " },
    { label: "RR", symbol: "ℝ", insert: "\\mathbb{R}", info: "Réels" },
    { label: "NN", symbol: "ℕ", insert: "\\mathbb{N}", info: "Entiers naturels" },
    { label: "ZZ", symbol: "ℤ", insert: "\\mathbb{Z}", info: "Entiers relatifs" },
    { label: "QQ", symbol: "ℚ", insert: "\\mathbb{Q}", info: "Rationnels" },
    { label: "CC", symbol: "ℂ", insert: "\\mathbb{C}", info: "Complexes" },
    { label: "PP", symbol: "ℙ", insert: "\\mathbb{P}", info: "Probabilité" },
    { label: "EE", symbol: "𝔼", insert: "\\mathbb{E}", info: "Espérance" },
    { label: "Var", symbol: "Var", insert: "\\mathrm{Var}", info: "Variance" },
    { label: "Cov", symbol: "Cov", insert: "\\mathrm{Cov}", info: "Covariance" },
    { label: "textbf", symbol: "B", snippet: "\\textbf{${1}}${0}", detail: "\\textbf{...}" },
    { label: "textit", symbol: "I", snippet: "\\textit{${1}}${0}", detail: "\\textit{...}" },
    { label: "mathbf", symbol: "v", snippet: "\\mathbf{${1}}${0}", detail: "\\mathbf{...}" },
    { label: "text", symbol: "txt", snippet: "\\text{${1}}${0}", detail: "\\text{...}" },
  ];

  const COMPLETION_OPTIONS = LATEX_SUGGESTIONS.map((item) => {
    const detail = `${item.symbol}  ${item.detail || (item.insert || "").trim()}`;
    if (item.snippet) {
      return AC.snippetCompletion(item.snippet, {
        label: item.label,
        detail,
        type: "keyword",
        info: item.info,
      });
    }
    return {
      label: item.label,
      detail,
      type: "keyword",
      info: item.info,
      apply: item.insert,
    };
  });

  function latexCompletionSource(context) {
    // 1. Opérateurs symboliques (->, <-, <->, !=, >=, <=, =>, <=>)
    const symMatch = context.matchBefore(/(<->|<=>|->|<-|!=|>=|<=|=>)$/);
    if (symMatch) {
      const options = COMPLETION_OPTIONS.filter((o) => o.label === symMatch.text);
      if (options.length) {
        return { from: symMatch.from, options, filter: false };
      }
    }
    // 2. Commande commençant par "\" (ex. "\al" -> \alpha, \align)
    const slashMatch = context.matchBefore(/\\[A-Za-z]*$/);
    if (slashMatch) {
      const prefix = slashMatch.text.slice(1).toLowerCase();
      const options = COMPLETION_OPTIONS.filter((o) => o.label.toLowerCase().startsWith(prefix));
      if (options.length) {
        return { from: slashMatch.from, options, filter: false };
      }
    }
    // 3. Mot-clé d'au moins 2 lettres (ou 1 lettre sur Ctrl+Espace)
    const wordMatch = context.matchBefore(/(?:^|[^A-Za-z\\])([A-Za-z]+)$/);
    const word = wordMatch ? wordMatch.text.replace(/^[^A-Za-z]+/, "") : "";
    if (!word && !context.explicit) return null;
    if (word.length < 2 && !context.explicit) return null;
    const lower = word.toLowerCase();
    const matches = COMPLETION_OPTIONS
      .filter((o) => o.label.toLowerCase().startsWith(lower) || (!context.explicit && lower.length >= 3 && o.label.toLowerCase().includes(lower)))
      .sort((a, b) => {
        const aExact = a.label === word ? 0 : (a.label.toLowerCase() === lower ? 1 : (a.label.toLowerCase().startsWith(lower) ? 2 : 3));
        const bExact = b.label === word ? 0 : (b.label.toLowerCase() === lower ? 1 : (b.label.toLowerCase().startsWith(lower) ? 2 : 3));
        return aExact - bExact || a.label.length - b.label.length || a.label.localeCompare(b.label);
      });
    if (!matches.length) return null;
    const from = wordMatch ? wordMatch.to - word.length : context.pos;
    return { from, options: matches.slice(0, 12), filter: false };
  }

  const DIAGRAM_TEMPLATES = [
    {
      id: "class",
      label: "Classes UML",
      code:
        "classDiagram\n" +
        "  class Compte {\n" +
        "    +solde\n" +
        "    +deposer(montant)\n" +
        "  }\n" +
        "  Compte <|-- CompteCourant\n" +
        "  Compte <|-- CompteEpargne",
    },
    {
      id: "sequence",
      label: "Séquence UML",
      code:
        "sequenceDiagram\n" +
        "  participant U as Utilisateur\n" +
        "  participant S as Serveur\n" +
        "  U->>S: Requête\n" +
        "  S-->>U: Réponse",
    },
    {
      id: "state",
      label: "États UML",
      code:
        "stateDiagram-v2\n" +
        "  [*] --> Initial\n" +
        "  Initial --> EnCours : démarrer\n" +
        "  EnCours --> Terminé : valider\n" +
        "  Terminé --> [*]",
    },
    {
      id: "flowchart",
      label: "Organigramme / Flux",
      code:
        "flowchart TD\n" +
        "  A[\"Départ\"] --> B{\"Condition ?\"}\n" +
        "  B -- \"Oui\" --> C[\"Action 1\"]\n" +
        "  B -- \"Non\" --> D[\"Action 2\"]",
    },
    {
      id: "er",
      label: "Modèle ER / MCD",
      code:
        "erDiagram\n" +
        "  ETUDIANT ||--o{ INSCRIPTION : \"effectue\"\n" +
        "  COURS ||--o{ INSCRIPTION : \"concerne\"",
    },
    {
      id: "usecase",
      label: "Cas d’utilisation UML",
      code:
        "usecase-beta\n" +
        "  direction LR\n" +
        "  actor Etudiant[\"Étudiant\"]\n" +
        "  systemBoundary Plateforme[\"Plateforme\"]\n" +
        "    UC1(\"Consulter un cours\")\n" +
        "    UC2(\"Prendre des notes\")\n" +
        "  end\n" +
        "  Etudiant --> UC1\n" +
        "  Etudiant --> UC2",
    },
    {
      id: "xychart",
      label: "Graphique XY",
      code:
        "xychart-beta\n" +
        "  title \"Titre du graphique\"\n" +
        "  x-axis \"x\" [0, 1, 2, 3, 4]\n" +
        "  y-axis \"f(x)\" 0 --> 10\n" +
        "  line \"Courbe\" [1, 4, 3, 7, 9]",
    },
    {
      id: "pie",
      label: "Secteurs (camembert)",
      code:
        "pie title Répartition\n" +
        "  \"Catégorie A\" : 45\n" +
        "  \"Catégorie B\" : 35\n" +
        "  \"Catégorie C\" : 20",
    },
    {
      id: "gantt",
      label: "Diagramme de Gantt",
      code:
        "gantt\n" +
        "  title Planning de révision\n" +
        "  dateFormat YYYY-MM-DD\n" +
        "  section Semaine 1\n" +
        "    Chapitre 1 :a1, 2026-10-01, 3d\n" +
        "    Exercices  :after a1, 2d",
    },
    {
      id: "mindmap",
      label: "Carte mentale",
      code:
        "mindmap\n" +
        "  root((\"Sujet principal\"))\n" +
        "    Branche A\n" +
        "      Idée 1\n" +
        "      Idée 2\n" +
        "    Branche B\n" +
        "      Idée 3",
    },
    {
      id: "timeline",
      label: "Frise chronologique",
      code:
        "timeline\n" +
        "  title Évolution\n" +
        "  2024 : Étape 1\n" +
        "  2025 : Étape 2\n" +
        "  2026 : Étape 3",
    },
    {
      id: "gitgraph",
      label: "Graphe Git",
      code:
        "gitGraph\n" +
        "  commit id: \"init\"\n" +
        "  branch feat\n" +
        "  checkout feat\n" +
        "  commit id: \"ajout\"\n" +
        "  checkout main\n" +
        "  merge feat",
    },
    {
      id: "quadrant",
      label: "Quadrant",
      code:
        "quadrantChart\n" +
        "  title Priorités\n" +
        "  x-axis \"Faible effort\" --> \"Fort effort\"\n" +
        "  y-axis \"Faible impact\" --> \"Fort impact\"\n" +
        "  quadrant-1 Projets majeurs\n" +
        "  quadrant-2 Gains rapides\n" +
        "  quadrant-3 Secondaire\n" +
        "  quadrant-4 À déléguer\n" +
        "  \"Tâche A\": [0.3, 0.8]\n" +
        "  \"Tâche B\": [0.7, 0.4]",
    },
    {
      id: "radar",
      label: "Radar",
      code:
        "radar-beta\n" +
        "  title Compétences\n" +
        "  axis a[\"Maths\"], b[\"Algo\"], c[\"Physique\"], d[\"Réseaux\"], e[\"Anglais\"]\n" +
        "  curve p[\"Profil\"]{4, 3, 5, 3, 4}\n" +
        "  max 5\n" +
        "  min 0",
    },
    {
      id: "venn",
      label: "Diagramme de Venn",
      code:
        "venn-beta\n" +
        "  title Ensembles\n" +
        "  set A[\"Ensemble A\"]: 10\n" +
        "  set B[\"Ensemble B\"]: 10\n" +
        "  union A,B[\"A ∩ B\"]: 3",
    },
    {
      id: "sankey",
      label: "Flux (Sankey)",
      code:
        "sankey-beta\n" +
        "  Source,Branche A,60\n" +
        "  Source,Branche B,40\n" +
        "  Branche A,Sortie,60\n" +
        "  Branche B,Sortie,40",
    },
    {
      id: "block",
      label: "Schéma blocs",
      code:
        "block-beta\n" +
        "  columns 3\n" +
        "  A[\"Entrée\"] B[\"Traitement\"] C[\"Sortie\"]\n" +
        "  A --> B\n" +
        "  B --> C",
    },
    {
      id: "treemap",
      label: "Treemap",
      code:
        "treemap-beta\n" +
        "  \"Budget\"\n" +
        "    \"Fixe\"\n" +
        "      \"Loyer\": 500\n" +
        "      \"Assurance\": 100\n" +
        "    \"Variable\"\n" +
        "      \"Repas\": 250\n" +
        "      \"Loisirs\": 150",
    },
    {
      id: "packet",
      label: "Paquet réseau",
      code:
        "packet-beta\n" +
        "  0-15: \"Port source\"\n" +
        "  16-31: \"Port destination\"\n" +
        "  32-63: \"Numéro de séquence\"",
    },
  ];

  // ---------- Snippets déclenchés par Tab (moteur de champs natif de CodeMirror : Tab/Shift-Tab
  // font circuler le curseur entre les "${}", comme dans un vrai IDE — l'ancienne version se
  // contentait de placer le curseur au premier "{}" trouvé, sans pouvoir atteindre les suivants). ----------
  const SNIPPETS = {
    frac: "\\frac{${1:1}}{${2:2}}${0}",
    sqrt: "\\sqrt{${1}}${0}",
    sum: "\\sum_{${1}}^{${2}} ${0}",
    int: "\\int_{${1}}^{${2}} ${0}",
    iint: "\\iint_{${1}}^{${2}} ${0}",
    prod: "\\prod_{${1}}^{${2}} ${0}",
    lim: "\\lim_{${1}} ${0}",
    matrix: "\\begin{bmatrix} ${1} & ${2} \\\\ ${3} & ${4} \\end{bmatrix}${0}",
    pmatrix: "\\begin{pmatrix} ${1} & ${2} \\\\ ${3} & ${4} \\end{pmatrix}${0}",
    cases: "\\begin{cases} ${1} \\\\ ${2} \\end{cases}${0}",
    align: "\\begin{align*} ${1} \\end{align*}${0}",
    vec: "\\vec{${1}}${0}",
    hat: "\\hat{${1}}${0}",
    bar: "\\bar{${1}}${0}",
    dot: "\\dot{${1}}${0}",
    ddot: "\\ddot{${1}}${0}",
    tilde: "\\tilde{${1}}${0}",
    textbf: "\\textbf{${1}}${0}",
    textit: "\\textit{${1}}${0}",
    mathbf: "\\mathbf{${1}}${0}",
  };

  // ---------- Mode focus : les lignes autres que celle du curseur sont atténuées ----------
  const setFocusMode = S.StateEffect.define();
  const focusModeField = S.StateField.define({
    create: () => false,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setFocusMode)) value = e.value;
      return value;
    },
  });
  const focusDimLine = V.Decoration.line({ attributes: { class: "cm-focus-dim" } });
  function computeFocusDecorations(state) {
    if (!state.field(focusModeField)) return V.Decoration.none;
    const builder = new S.RangeSetBuilder();
    const cursorLine = state.doc.lineAt(state.selection.main.head).number;
    for (let i = 1; i <= state.doc.lines; i++) {
      if (i === cursorLine) continue;
      builder.add(state.doc.line(i).from, state.doc.line(i).from, focusDimLine);
    }
    return builder.finish();
  }
  const focusModePlugin = V.ViewPlugin.fromClass(
    class {
      constructor(view) { this.decorations = computeFocusDecorations(view.state); }
      update(update) {
        if (update.docChanged || update.selectionSet || update.state.field(focusModeField) !== update.startState.field(focusModeField)) {
          this.decorations = computeFocusDecorations(update.state);
        }
      }
    },
    { decorations: (p) => p.decorations }
  );

  // ---------- Surlignage de recherche interne à la note (façon lecteur PDF) ----------
  const setSearchHighlightsEffect = S.StateEffect.define();
  const searchMarkDeco = V.Decoration.mark({ class: "cm-note-search-mark" });
  const searchActiveMarkDeco = V.Decoration.mark({ class: "cm-note-search-mark is-active" });
  const searchHighlightsField = S.StateField.define({
    create: () => V.Decoration.none,
    update(deco, tr) {
      let next = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (e.is(setSearchHighlightsEffect)) {
          const { ranges, activeIndex } = e.value || {};
          if (!Array.isArray(ranges) || !ranges.length) return V.Decoration.none;
          const docLen = tr.state.doc.length;
          const builder = new S.RangeSetBuilder();
          const sorted = ranges
            .map(([from, to], idx) => ({ from, to, idx }))
            .filter((r) => r.from >= 0 && r.to > r.from && r.to <= docLen)
            .sort((a, b) => a.from - b.from || a.to - b.to);
          let lastEnd = 0;
          for (const r of sorted) {
            if (r.from < lastEnd) continue;
            builder.add(r.from, r.to, r.idx === activeIndex ? searchActiveMarkDeco : searchMarkDeco);
            lastEnd = r.to;
          }
          next = builder.finish();
        }
      }
      return next;
    },
    provide: (f) => V.EditorView.decorations.from(f),
  });

  // ---------- Flash visuel discret lors du saut Aperçu -> Modifier ----------
  const setAnchorFlashEffect = S.StateEffect.define();
  const anchorFlashDeco = V.Decoration.line({ attributes: { class: "cm-anchor-flash" } });
  const anchorFlashField = S.StateField.define({
    create: () => V.Decoration.none,
    update(deco, tr) {
      let next = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (e.is(setAnchorFlashEffect)) {
          const lineNum = e.value;
          if (!lineNum || lineNum < 1 || lineNum > tr.state.doc.lines) return V.Decoration.none;
          const line = tr.state.doc.line(lineNum);
          const builder = new S.RangeSetBuilder();
          builder.add(line.from, line.from, anchorFlashDeco);
          next = builder.finish();
        }
      }
      return next;
    },
    provide: (f) => V.EditorView.decorations.from(f),
  });

  class EnhancedMathEditor {
    constructor(container, options = {}) {
      this.container = container;
      this.options = {
        placeholder: options.placeholder || "Commencez à écrire...",
        onChange: options.onChange || (() => {}),
        onSave: options.onSave || (() => {}),
        onUploadImage: options.onUploadImage || null,
        initialContent: options.initialContent || "",
        readOnly: options.readOnly || false,
      };
      this.lastContent = "";
      this.view = null;
      this.init();
    }

    init() {
      this.createStructure();
      this.createEditorView();
      this.wireToolbar();
      this.updateToc();
    }

    createStructure() {
      this.container.innerHTML = `
        <div class="enhanced-editor-wrapper">
          <div class="editor-toolbar">
            <button type="button" class="editor-btn" title="Gras (Ctrl+B)" data-cmd="bold">🞃</button>
            <button type="button" class="editor-btn" title="Italique (Ctrl+I)" data-cmd="italic">🞄</button>
            <button type="button" class="editor-btn" title="Titre 1 (Ctrl+1)" data-cmd="h1">H1</button>
            <button type="button" class="editor-btn" title="Titre 2 (Ctrl+2)" data-cmd="h2">H2</button>
            <button type="button" class="editor-btn" title="Titre 3 (Ctrl+3)" data-cmd="h3">H3</button>
            <button type="button" class="editor-btn" title="Liste à puces" data-cmd="bulletList">• List</button>
            <button type="button" class="editor-btn" title="Liste numérotée" data-cmd="numberList">1. List</button>
            <button type="button" class="editor-btn" title="Lien" data-cmd="link">🔗</button>
            <button type="button" class="editor-btn" title="Image (fichier local ou URL)" data-cmd="image">📷</button>
            <input type="file" class="editor-image-file-input" accept="image/*" style="display:none;" />
            <button type="button" class="editor-btn" title="Tableau Markdown (navigation avec Tab)" data-cmd="table">▦ Tableau</button>
            <div class="editor-diagram-picker">
              <button type="button" class="editor-btn" data-cmd="diagram" aria-haspopup="menu" aria-expanded="false" title="Insérer un diagramme UML / Mermaid">◇ UML ▾</button>
              <div class="editor-diagram-menu" role="menu" hidden>
                ${DIAGRAM_TEMPLATES.map((t) => `<button type="button" class="editor-diagram-item" role="menuitem" data-diagram-tpl="${t.id}">${t.label}</button>`).join("")}
              </div>
            </div>
            <button type="button" class="editor-btn" title="Formule mathématique (Ctrl+M)" data-cmd="math">$...$</button>
            <button type="button" class="editor-btn" title="Formule en bloc (Ctrl+Shift+M)" data-cmd="mathBlock">$$...$$</button>
            <button type="button" class="editor-btn" title="Matrice (les cellules se remplissent avec Tab)" data-cmd="matrix">Matrix</button>
            <button type="button" class="editor-btn" title="Mode focus (Ctrl+Shift+F)" data-cmd="focus">🎯</button>
            <button type="button" class="editor-btn" title="TOC" data-cmd="toc">📑 TOC</button>
          </div>
          <div class="editor-toc"></div>
          <div class="enhanced-editor" data-placeholder="${this.options.placeholder}"></div>
          <div class="editor-status"></div>
        </div>
      `;
      this.toolbar = this.container.querySelector(".editor-toolbar");
      this.diagramMenu = this.container.querySelector(".editor-diagram-menu");
      this.diagramBtn = this.container.querySelector('.editor-btn[data-cmd="diagram"]');
      this.imageFileInput = this.container.querySelector(".editor-image-file-input");
      this.tocContainer = this.container.querySelector(".editor-toc");
      this.editorHost = this.container.querySelector(".enhanced-editor");
      this.statusBar = this.container.querySelector(".editor-status");
    }

    createEditorView() {
      const extensions = [
        MD.markdown({ base: MD.markdownLanguage }),
        Lang.syntaxHighlighting(highlightStyle),
        V.EditorView.lineWrapping,
        Cmd.history(),
        S.Prec.highest(V.keymap.of(this.buildKeymap())),
        V.keymap.of([...Cmd.historyKeymap, ...Cmd.defaultKeymap]),
        V.placeholder(this.options.placeholder),
        V.EditorView.inputHandler.of((view, from, to, text) => this.handleTypedDollar(view, from, to, text)),
        V.EditorView.domEventHandlers({ paste: (event, view) => this.handlePaste(event, view) }),
        V.EditorView.updateListener.of((update) => this.handleUpdate(update)),
        focusModeField,
        focusModePlugin,
        searchHighlightsField,
        anchorFlashField,
        V.EditorView.editable.of(!this.options.readOnly),
        S.EditorState.readOnly.of(!!this.options.readOnly),
        AC.autocompletion({
          override: [latexCompletionSource],
          activateOnTyping: true,
          activateOnTypingDelay: 60,
          selectOnOpen: true,
          defaultKeymap: false,
          maxRenderedOptions: 10,
          icons: false,
        }),
      ];
      const state = S.EditorState.create({ doc: this.options.initialContent, extensions });
      this.view = new V.EditorView({ state, parent: this.editorHost });
      this.lastContent = this.getContent();

      // app-cours.js construit l'éditeur pendant que #note-editor est encore display:none (il ne
      // s'affiche qu'à l'ouverture d'une note) : CodeMirror mesure alors une hauteur nulle et ne se
      // corrige pas forcément tout seul une fois le conteneur affiché. Un ResizeObserver sur le
      // conteneur détecte ce passage de "aucune boîte" à une taille réelle et force une remesure.
      this.resizeObserver = new ResizeObserver(() => { if (this.view) this.view.requestMeasure(); });
      this.resizeObserver.observe(this.container);
    }

    buildKeymap() {
      const cmd = (fn) => (view) => { fn(view); return true; };
      return [
        { key: "Mod-b", run: cmd((v) => this.wrapSelection(v, "**", "**")) },
        { key: "Mod-i", run: cmd((v) => this.wrapSelection(v, "*", "*")) },
        { key: "Mod-1", run: cmd((v) => this.setHeading(v, 1)) },
        { key: "Mod-2", run: cmd((v) => this.setHeading(v, 2)) },
        { key: "Mod-3", run: cmd((v) => this.setHeading(v, 3)) },
        { key: "Mod-m", run: cmd((v) => this.wrapSelection(v, "$", "$")) },
        { key: "Mod-Shift-m", run: cmd((v) => this.insertMathBlock(v)) },
        { key: "Mod-Shift-f", run: cmd(() => this.toggleFocusMode()) },
        { key: "Mod-Shift-d", run: Cmd.copyLineDown },
        { key: "Mod-Space", run: AC.startCompletion },
        { key: "ArrowDown", run: (v) => (AC.completionStatus(v.state) === "active" ? AC.moveCompletionSelection(true)(v) : false) },
        { key: "ArrowUp", run: (v) => (AC.completionStatus(v.state) === "active" ? AC.moveCompletionSelection(false)(v) : false) },
        { key: "Escape", run: (v) => (AC.completionStatus(v.state) === "active" ? AC.closeCompletion(v) : false) },
        { key: "Enter", run: (v) => (AC.completionStatus(v.state) === "active" ? AC.acceptCompletion(v) : this.handleEnter(v)) },
        { key: "Tab", run: (v) => this.handleTab(v) },
        { key: "Shift-Tab", run: (v) => (AC.hasPrevSnippetField(v.state) ? AC.prevSnippetField(v) : false) },
      ];
    }

    wireToolbar() {
      this.toolbar.querySelectorAll(".editor-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          if (btn.dataset.cmd === "diagram") {
            e.stopPropagation();
            this.toggleDiagramMenu();
            return;
          }
          this.closeDiagramMenu();
          this.executeCommand(btn.dataset.cmd);
        });
      });
      this.diagramMenu?.querySelectorAll(".editor-diagram-item").forEach((item) => {
        item.addEventListener("click", (e) => {
          e.stopPropagation();
          this.insertDiagramTemplate(this.view, item.dataset.diagramTpl);
          this.closeDiagramMenu();
          this.view.focus();
        });
      });
      this._onDocClickForMenu = (e) => {
        if (this.diagramMenu && !this.diagramMenu.hidden && !e.target.closest?.(".editor-diagram-picker")) {
          this.closeDiagramMenu();
        }
      };
      document.addEventListener("click", this._onDocClickForMenu);
      this.imageFileInput?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        await this.uploadAndInsertImage(this.view, file);
        this.view.focus();
      });
    }

    executeCommand(cmdName) {
      const view = this.view;
      switch (cmdName) {
        case "bold": this.wrapSelection(view, "**", "**"); break;
        case "italic": this.wrapSelection(view, "*", "*"); break;
        case "h1": this.setHeading(view, 1); break;
        case "h2": this.setHeading(view, 2); break;
        case "h3": this.setHeading(view, 3); break;
        case "bulletList": this.prefixLines(view, "- "); break;
        case "numberList": this.numberLines(view); break;
        case "link": this.insertLink(view); break;
        case "image": this.insertImage(view); break;
        case "table": this.insertTable(view); break;
        case "math": this.wrapSelection(view, "$", "$"); break;
        case "mathBlock": this.insertMathBlock(view); break;
        case "matrix": this.insertMatrix(view); break;
        case "focus": this.toggleFocusMode(); break;
        case "toc": this.toggleToc(); break;
      }
      view.focus();
    }

    // ---------- Édition ----------
    wrapSelection(view, prefix, suffix) {
      const { state } = view;
      const range = state.selection.main;
      if (!range.empty) {
        const selected = state.sliceDoc(range.from, range.to);
        view.dispatch({
          changes: { from: range.from, to: range.to, insert: prefix + selected + suffix },
          selection: { anchor: range.from + prefix.length, head: range.from + prefix.length + selected.length },
          scrollIntoView: true,
        });
      } else {
        view.dispatch({
          changes: { from: range.from, insert: prefix + suffix },
          selection: { anchor: range.from + prefix.length },
          scrollIntoView: true,
        });
      }
    }

    // Sans "selection" explicite dans la transaction, CodeMirror garde par défaut le curseur
    // AVANT une insertion faite exactement à sa position (assoc -1) : le marqueur inséré au début
    // de la ligne se retrouvait donc affiché à droite d'un curseur qui, lui, ne bougeait pas.
    // `state.selection.map(changes, 1)` recalcule la sélection avec le biais inverse (assoc 1),
    // pour que le curseur suive le texte inséré et atterrisse juste après.
    dispatchWithSelectionAfter(view, changes) {
      const { state } = view;
      const changeSet = state.changes(changes);
      view.dispatch({ changes, selection: state.selection.map(changeSet, 1), scrollIntoView: true });
    }

    setHeading(view, level) {
      const marker = "#".repeat(level) + " ";
      const { state } = view;
      const range = state.selection.main;
      const startLine = state.doc.lineAt(range.from).number;
      const endLine = state.doc.lineAt(range.to).number;
      const changes = [];
      for (let n = startLine; n <= endLine; n++) {
        const line = state.doc.line(n);
        const existing = line.text.match(/^(#{1,6})\s+/);
        if (existing && existing[1].length === level) changes.push({ from: line.from, to: line.from + existing[0].length, insert: "" });
        else if (existing) changes.push({ from: line.from, to: line.from + existing[0].length, insert: marker });
        else changes.push({ from: line.from, insert: marker });
      }
      this.dispatchWithSelectionAfter(view, changes);
    }

    prefixLines(view, prefix) {
      const { state } = view;
      const range = state.selection.main;
      const startLine = state.doc.lineAt(range.from).number;
      const endLine = state.doc.lineAt(range.to).number;
      const changes = [];
      for (let n = startLine; n <= endLine; n++) changes.push({ from: state.doc.line(n).from, insert: prefix });
      this.dispatchWithSelectionAfter(view, changes);
    }

    numberLines(view) {
      const { state } = view;
      const range = state.selection.main;
      const startLine = state.doc.lineAt(range.from).number;
      const endLine = state.doc.lineAt(range.to).number;
      const changes = [];
      let n = 1;
      for (let ln = startLine; ln <= endLine; ln++) changes.push({ from: state.doc.line(ln).from, insert: `${n++}. ` });
      this.dispatchWithSelectionAfter(view, changes);
    }

    insertMathBlock(view) {
      const { state } = view;
      const range = state.selection.main;
      if (!range.empty) {
        const selected = state.sliceDoc(range.from, range.to);
        view.dispatch({
          changes: { from: range.from, to: range.to, insert: `$$\n${selected}\n$$` },
          selection: { anchor: range.from + 3 + selected.length + 1 },
          scrollIntoView: true,
        });
      } else {
        view.dispatch({
          changes: { from: range.from, insert: "$$\n\n$$" },
          selection: { anchor: range.from + 3 },
          scrollIntoView: true,
        });
      }
    }

    insertMatrix(view) {
      const rows = parseInt(prompt("Nombre de lignes :", "2"), 10);
      if (!rows) return;
      const cols = parseInt(prompt("Nombre de colonnes :", "2"), 10);
      if (!cols || isNaN(rows) || isNaN(cols) || rows < 1 || cols < 1) {
        alert("Veuillez entrer des nombres valides.");
        return;
      }
      // Chaque cellule doit être un champ NUMÉROTÉ (${1}, ${2}...), pas un "${}" nu : le champ
      // "${0}" final n'est trié en dernier que par comparaison avec des numéros de séquence réels
      // (son seq vaut 1e9 en interne) — face à des champs non numérotés (seq=null, non comparable),
      // il se retrouve trié EN PREMIER à la place, et c'est lui qui reçoit le focus initial au lieu
      // de la première cellule.
      let fieldNum = 1;
      const rowsText = [];
      for (let r = 0; r < rows; r++) rowsText.push(Array.from({ length: cols }, () => `\${${fieldNum++}}`).join(" & "));
      const template = `$$\n\\begin{bmatrix} ${rowsText.join(" \\\\ ")} \\end{bmatrix}\n$$\${0}`;
      const { state } = view;
      const range = state.selection.main;
      AC.snippet(template)(view, null, range.from, range.to);
    }

    insertLink(view) {
      const url = prompt("URL du lien :", "https://");
      if (!url) return;
      const { state } = view;
      const range = state.selection.main;
      const selected = state.sliceDoc(range.from, range.to);
      if (selected) {
        view.dispatch(state.replaceSelection(`[${selected}](${url})`));
        return;
      }
      const linkText = prompt("Texte du lien :", "Lien");
      if (!linkText) return;
      view.dispatch(state.replaceSelection(`[${linkText}](${url})`));
    }

    toggleDiagramMenu() {
      if (!this.diagramMenu) return;
      const open = this.diagramMenu.hidden;
      this.diagramMenu.hidden = !open;
      this.diagramBtn?.setAttribute("aria-expanded", String(open));
    }

    closeDiagramMenu() {
      if (!this.diagramMenu) return;
      this.diagramMenu.hidden = true;
      this.diagramBtn?.setAttribute("aria-expanded", "false");
    }

    insertDiagramTemplate(view, templateId) {
      const tpl = DIAGRAM_TEMPLATES.find((t) => t.id === templateId) || DIAGRAM_TEMPLATES[0];
      const { state } = view;
      const range = state.selection.main;
      const lineBefore = state.doc.lineAt(range.from);
      const leadingNl = lineBefore.text.trim() ? "\n\n" : "";
      const selected = !range.empty ? state.sliceDoc(range.from, range.to).trim() : "";
      const body = selected || tpl.code;
      const block = `${leadingNl}\`\`\`mermaid\n${body}\n\`\`\`\n`;
      const cursorPos = range.from + leadingNl.length + "```mermaid\n".length + body.length;
      view.dispatch({
        changes: { from: range.from, to: range.to, insert: block },
        selection: { anchor: cursorPos },
        scrollIntoView: true,
      });
    }

    insertTable(view) {
      const rows = parseInt(prompt("Nombre de lignes de données :", "2"), 10);
      if (!rows) return;
      const cols = parseInt(prompt("Nombre de colonnes :", "3"), 10);
      if (!cols || isNaN(rows) || isNaN(cols) || rows < 1 || cols < 1 || rows > 30 || cols > 15) {
        alert("Veuillez entrer des nombres valides (lignes 1–30, colonnes 1–15).");
        return;
      }
      let fieldNum = 1;
      const header = "| " + Array.from({ length: cols }, (_, c) => `\${${fieldNum++}:Col ${c + 1}}`).join(" | ") + " |";
      const sep = "| " + Array.from({ length: cols }, () => "---").join(" | ") + " |";
      const bodyRows = [];
      for (let r = 0; r < rows; r++) {
        bodyRows.push("| " + Array.from({ length: cols }, () => `\${${fieldNum++}}`).join(" | ") + " |");
      }
      const { state } = view;
      const range = state.selection.main;
      const lineBefore = state.doc.lineAt(range.from);
      const leadingNl = lineBefore.text.trim() ? "\n\n" : "";
      const template = `${leadingNl}${header}\n${sep}\n${bodyRows.join("\n")}\n\${0}`;
      AC.snippet(template)(view, null, range.from, range.to);
    }

    async uploadAndInsertImage(view, file) {
      if (typeof this.options.onUploadImage === "function") {
        this.statusBar.textContent = "Enregistrement de l'image…";
        try {
          const uploaded = await this.options.onUploadImage(file);
          const safeUrl = encodeURI(uploaded.url).replace(/\(/g, "%28").replace(/\)/g, "%29");
          const alt = (file.name || "image").replace(/\.[^.]+$/, "");
          view.dispatch(view.state.replaceSelection(`![${alt}](${safeUrl})`));
          this.statusBar.textContent = `Image ajoutée : ${uploaded.name}`;
          return;
        } catch (err) {
          this.statusBar.textContent = `⚠️ ${err?.message || "Impossible d'enregistrer l'image."}`;
          return;
        }
      }
      const url = prompt("URL de l'image :", "https://");
      if (!url) return;
      const alt = prompt("Texte alternatif (optionnel) :", "") || "";
      view.dispatch(view.state.replaceSelection(`![${alt}](${url})`));
    }

    insertImage(view) {
      if (typeof this.options.onUploadImage === "function" && this.imageFileInput) {
        this.imageFileInput.click();
        return;
      }
      const url = prompt("URL de l'image :", "https://");
      if (!url) return;
      const alt = prompt("Texte alternatif (optionnel) :", "") || "";
      view.dispatch(view.state.replaceSelection(`![${alt}](${url})`));
    }

    handleEnter(view) {
      const { state } = view;
      const range = state.selection.main;
      if (!range.empty) return false;
      const line = state.doc.lineAt(range.from);
      const lineText = line.text;

      const bulletMatch = lineText.match(/^(\s*)([-*])\s/);
      if (bulletMatch) {
        if (!lineText.slice(bulletMatch[0].length).trim()) {
          view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
          return true;
        }
        view.dispatch(state.replaceSelection("\n" + bulletMatch[1] + bulletMatch[2] + " "));
        return true;
      }

      const numberedMatch = lineText.match(/^(\s*)(\d+)([.)])\s/);
      if (numberedMatch) {
        if (!lineText.slice(numberedMatch[0].length).trim()) {
          view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
          return true;
        }
        const next = parseInt(numberedMatch[2], 10) + 1;
        view.dispatch(state.replaceSelection(`\n${numberedMatch[1]}${next}${numberedMatch[3]} `));
        return true;
      }

      if (lineText.trim() === "$$") {
        view.dispatch(state.replaceSelection("\n\n$$"));
        return true;
      }

      return false;
    }

    handleTab(view) {
      const { state } = view;
      if (AC.completionStatus(state) === "active") return AC.acceptCompletion(view);
      if (AC.hasNextSnippetField(state)) return AC.nextSnippetField(view);

      const range = state.selection.main;
      if (range.empty) {
        const line = state.doc.lineAt(range.from);
        const before = line.text.slice(0, range.from - line.from);
        const word = before.match(/[A-Za-z]+$/);
        if (word && SNIPPETS[word[0]]) {
          const from = range.from - word[0].length;
          AC.snippet(SNIPPETS[word[0]])(view, null, from, range.from);
          return true;
        }
      }
      view.dispatch(state.replaceSelection("    "));
      return true;
    }

    // Convertit un "$$$" tapé en bloc de formule multi-ligne (les deux premiers "$" restent du
    // texte normal ; c'est seulement au 3ᵉ "$" qu'on bascule en bloc), comme dans l'ancienne
    // version. Utilise inputHandler (mécanisme CodeMirror pour intercepter un caractère qui vient
    // d'être tapé), plus fiable qu'un binding clavier sur "$" selon la disposition du clavier.
    handleTypedDollar(view, from, to, text) {
      if (text !== "$") return false;
      const { state } = view;
      const line = state.doc.lineAt(from);
      const before = line.text.slice(0, from - line.from);
      if (!before.endsWith("$$")) return false;
      const start = from - 2;
      view.dispatch({
        changes: { from: start, to, insert: "$$\n\n$$" },
        selection: { anchor: start + 3 },
        scrollIntoView: true,
        userEvent: "input.type",
      });
      return true;
    }

    handlePaste(event, view) {
      const clipboardData = event.clipboardData;
      if (!clipboardData) return false;
      const text = clipboardData.getData("text/plain");

      if (text && this.isUrl(text)) {
        const { state } = view;
        const range = state.selection.main;
        const selected = state.sliceDoc(range.from, range.to);
        if (selected) {
          event.preventDefault();
          view.dispatch(state.replaceSelection(`[${selected}](${text})`));
          return true;
        }
        if (confirm("Coller comme lien ?")) {
          event.preventDefault();
          const linkText = prompt("Texte du lien :", text);
          if (linkText) view.dispatch(view.state.replaceSelection(`[${linkText}](${text})`));
          return true;
        }
      }

      const files = clipboardData.files || [];
      const imageFile = Array.from(files).find((f) => f.type.startsWith("image/"));
      if (imageFile) {
        event.preventDefault();
        if (typeof this.options.onUploadImage === "function") {
          this.uploadAndInsertImage(view, imageFile);
        } else {
          const reader = new FileReader();
          reader.onload = (ev) => {
            view.dispatch(view.state.replaceSelection(`![${imageFile.name}](${ev.target.result})`));
          };
          reader.readAsDataURL(imageFile);
        }
        return true;
      }
      return false;
    }

    isUrl(text) {
      try { new URL(text); return true; } catch { return false; }
    }

    toggleFocusMode() {
      const active = !this.view.state.field(focusModeField);
      this.view.dispatch({ effects: setFocusMode.of(active) });
      this.statusBar.textContent = active ? "Mode focus activé (Ctrl+Shift+F pour désactiver)" : "";
    }

    toggleToc() {
      const isVisible = this.tocContainer.style.display === "block";
      this.tocContainer.style.display = isVisible ? "none" : "block";
    }

    updateToc() {
      const lines = this.getContent().split("\n");
      const headings = [];
      lines.forEach((line, i) => {
        const m = line.match(/^(#{1,6})\s+(.+)$/);
        if (m) headings.push({ level: m[1].length, title: m[2], lineIndex: i });
      });
      if (!headings.length) {
        this.tocContainer.innerHTML = "<span style='color:var(--muted);'>Aucun titre trouvé.</span>";
        return;
      }
      const esc = window.EM_COMMON ? window.EM_COMMON.escapeHtml : (s) => s;
      let html = "<ul style='margin:0; padding-left:20px; list-style-type:disc;'>";
      headings.forEach((h) => {
        html += `<li style='margin:4px 0; padding-left:${(h.level - 1) * 15}px;'><a href="#" data-line-index="${h.lineIndex}" style="color:var(--text); text-decoration:none;">${esc(h.title)}</a></li>`;
      });
      html += "</ul>";
      this.tocContainer.innerHTML = html;
      this.tocContainer.querySelectorAll("a").forEach((a) => {
        a.addEventListener("click", (e) => {
          e.preventDefault();
          const lineIndex = parseInt(a.dataset.lineIndex, 10);
          const line = this.view.state.doc.line(lineIndex + 1);
          this.view.dispatch({ selection: { anchor: line.from }, effects: V.EditorView.scrollIntoView(line.from, { y: "center" }) });
          this.view.focus();
        });
      });
    }

    handleUpdate(update) {
      if (!update.docChanged) return;
      this.updateToc();
      this.debounceChange();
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

    getContent() {
      return this.view ? this.view.state.doc.toString() : "";
    }

    setContent(text) {
      if (!this.view) return;
      const content = text || "";
      this.view.dispatch({
        changes: { from: 0, to: this.view.state.doc.length, insert: content },
        selection: { anchor: 0 },
      });
      this.lastContent = this.getContent();
      this.updateToc();
    }

    setSearchHighlights(ranges, activeIndex = -1) {
      if (!this.view) return;
      this.view.dispatch({
        effects: setSearchHighlightsEffect.of({ ranges: ranges || [], activeIndex }),
      });
    }

    clearSearchHighlights() {
      if (!this.view) return;
      this.view.dispatch({
        effects: setSearchHighlightsEffect.of({ ranges: [], activeIndex: -1 }),
      });
    }

    scrollToRange(from, to) {
      if (!this.view) return;
      const docLen = this.view.state.doc.length;
      const safeFrom = Math.max(0, Math.min(docLen, Number(from) || 0));
      const safeTo = Math.max(safeFrom, Math.min(docLen, Number(to) || safeFrom));
      try {
        const scroller = this.view.scrollDOM;
        const block = this.view.lineBlockAt(safeFrom);
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const targetTop = block.top - Math.max(0, (scroller.clientHeight - block.height) / 2);
        scroller.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(targetTop)));
      } catch (_) {
        this.view.dispatch({
          effects: V.EditorView.scrollIntoView(safeTo, { y: "center" }),
        });
      }
    }

    flashLine(lineNum) {
      if (!this.view) return;
      clearTimeout(this._flashTimer);
      this.view.dispatch({ effects: setAnchorFlashEffect.of(lineNum) });
      this._flashTimer = setTimeout(() => {
        if (this.view) this.view.dispatch({ effects: setAnchorFlashEffect.of(null) });
      }, 1100);
    }

    destroy() {
      clearTimeout(this.changeTimer);
      clearTimeout(this._flashTimer);
      this.changeTimer = null;
      this._flashTimer = null;
      if (this._onDocClickForMenu) {
        document.removeEventListener("click", this._onDocClickForMenu);
        this._onDocClickForMenu = null;
      }
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver = null;
      }
      if (this.view) {
        this.view.destroy();
        this.view = null;
      }
    }
  }

  window.EnhancedMathEditor = EnhancedMathEditor;
})();
