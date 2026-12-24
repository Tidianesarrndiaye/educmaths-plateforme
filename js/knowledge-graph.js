/* ============================================================
   EducMaths — EV-18 : Graphe de connaissances & prérequis (SVG local, sans CDN)
   ============================================================ */

(function (global) {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const STAGE_ORDER = { cours: 0, resume: 1, complement: 1, note: 2, td: 3, correction: 4 };

  const MASTERY_COLORS = {
    weak: "#dc2626",
    medium: "#d97706",
    strong: "#16a34a",
    unknown: "#64748b",
  };

  function masteryLevelFromScore(score) {
    if (score === null || score === undefined || Number.isNaN(Number(score))) return "unknown";
    const s = Number(score);
    if (s < 55) return "weak";
    if (s < 80) return "medium";
    return "strong";
  }

  function enrichGraphWithMastery(graph, statsPerSubject = [], attempts = []) {
    const subjScore = new Map();
    for (const s of statsPerSubject || []) {
      if (!s || !s.slug) continue;
      const val = s.avgTestScore !== null && s.avgTestScore !== undefined ? s.avgTestScore : s.globalScore;
      subjScore.set(s.slug, typeof val === "number" ? val : null);
    }

    // Repère les erreurs QCM par matière pour signaler les sujets fragiles
    const mistakesBySubject = new Map();
    if (global.EM_STATS?.collectMistakes) {
      for (const m of global.EM_STATS.collectMistakes(attempts || [])) {
        mistakesBySubject.set(m.slug, (mistakesBySubject.get(m.slug) || 0) + m.count);
      }
    }

    const nodes = (graph?.nodes || []).map((n) => {
      const score = subjScore.has(n.subjectSlug) ? subjScore.get(n.subjectSlug) : null;
      const errCount = mistakesBySubject.get(n.subjectSlug) || 0;
      const adjusted = score !== null && errCount >= 3 ? Math.max(0, score - 10) : score;
      const masteryLevel = masteryLevelFromScore(adjusted);
      return {
        ...n,
        masteryScore: score !== null ? Math.round(score) : null,
        masteryLevel,
        mistakeCount: errCount,
      };
    });

    return {
      ...graph,
      nodes,
      edges: Array.isArray(graph?.edges) ? [...graph.edges] : [],
    };
  }

  /**
   * Calcule un chemin de révision ordonné (tri topologique sur les arcs `prerequisite`)
   * en priorisant les prérequis des nœuds faibles ou non encore évalués.
   */
  function computeStudyPath(graph, { maxItems = 8 } = {}) {
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const edges = Array.isArray(graph?.edges) ? graph.edges : [];
    if (!nodes.length) return [];

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const inDeg = new Map(nodes.map((n) => [n.id, 0]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    const revAdj = new Map(nodes.map((n) => [n.id, []]));

    for (const e of edges) {
      if (e.kind !== "prerequisite") continue;
      if (!byId.has(e.source) || !byId.has(e.target) || e.source === e.target) continue;
      adj.get(e.source).push(e.target);
      revAdj.get(e.target).push(e.source);
      inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
    }

    // Identifie les nœuds faibles et tous leurs ancêtres prérequis
    const weakIds = new Set(nodes.filter((n) => n.masteryLevel === "weak").map((n) => n.id));
    const needed = new Set(weakIds);
    const stack = [...weakIds];
    while (stack.length) {
      const cur = stack.pop();
      for (const prev of revAdj.get(cur) || []) {
        if (!needed.has(prev)) {
          needed.add(prev);
          stack.push(prev);
        }
      }
    }

    // Si aucun nœud faible, priorise les nœuds moyens puis ceux ayant des prérequis sortants
    const scopeSet = needed.size
      ? needed
      : new Set(nodes.filter((n) => n.masteryLevel !== "strong").map((n) => n.id));
    const effective = scopeSet.size ? scopeSet : new Set(nodes.map((n) => n.id));

    const queue = nodes
      .filter((n) => effective.has(n.id) && (inDeg.get(n.id) || 0) === 0)
      .sort((a, b) => (STAGE_ORDER[a.docKind] ?? 2) - (STAGE_ORDER[b.docKind] ?? 2) || (a.orderIndex || 0) - (b.orderIndex || 0));

    const ordered = [];
    const visited = new Set();
    while (queue.length && ordered.length < maxItems) {
      const cur = queue.shift();
      if (visited.has(cur.id)) continue;
      visited.add(cur.id);
      ordered.push({
        ...cur,
        isWeakTarget: weakIds.has(cur.id),
      });
      for (const nxtId of adj.get(cur.id) || []) {
        if (!effective.has(nxtId)) continue;
        const deg = (inDeg.get(nxtId) || 1) - 1;
        inDeg.set(nxtId, deg);
        if (deg <= 0 && !visited.has(nxtId)) {
          queue.push(byId.get(nxtId));
          queue.sort((a, b) => (STAGE_ORDER[a.docKind] ?? 2) - (STAGE_ORDER[b.docKind] ?? 2) || (a.orderIndex || 0) - (b.orderIndex || 0));
        }
      }
    }

    // Complète si un cycle ou des nœuds restants de `effective` n'ont pas été couverts
    if (ordered.length < maxItems) {
      for (const n of nodes) {
        if (ordered.length >= maxItems) break;
        if (!effective.has(n.id) || visited.has(n.id)) continue;
        ordered.push({ ...n, isWeakTarget: weakIds.has(n.id) });
      }
    }

    return ordered;
  }

  function layoutGraph(graph, { width = 920, height = 420 } = {}) {
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const edges = Array.isArray(graph?.edges) ? graph.edges : [];
    if (!nodes.length) return { nodes: [], edges: [], width, height };

    const subjects = [...new Set(nodes.map((n) => n.subjectSlug))];
    const padX = 95;
    const padY = 48;
    const groups = new Map();

    if (subjects.length > 1) {
      for (const n of nodes) {
        const key = n.subjectSlug;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(n);
      }
    } else {
      // Une seule matière : colonnes par étape pédagogique (Cours -> Résumé -> Note -> TD -> Correction)
      for (const n of nodes) {
        const stage = STAGE_ORDER[n.docKind] ?? 2;
        if (!groups.has(stage)) groups.set(stage, []);
        groups.get(stage).push(n);
      }
    }

    const colKeys = [...groups.keys()].sort((a, b) => {
      if (typeof a === "number" && typeof b === "number") return a - b;
      return String(a).localeCompare(String(b));
    });

    const maxRows = Math.max(...colKeys.map((k) => groups.get(k).length));
    const effWidth = Math.max(width, colKeys.length * 190);
    const effHeight = Math.max(height, maxRows * 68 + padY * 2);
    const colStep = colKeys.length > 1 ? (effWidth - padX * 2) / (colKeys.length - 1) : 0;

    const positioned = [];
    const posById = new Map();
    colKeys.forEach((key, ci) => {
      const colNodes = groups.get(key).sort((a, b) => (STAGE_ORDER[a.docKind] ?? 2) - (STAGE_ORDER[b.docKind] ?? 2) || (a.orderIndex || 0) - (b.orderIndex || 0));
      const x = colKeys.length > 1 ? padX + ci * colStep : effWidth / 2;
      const rowStep = colNodes.length > 1 ? (effHeight - padY * 2) / (colNodes.length - 1) : 0;
      colNodes.forEach((n, ri) => {
        const y = colNodes.length > 1 ? padY + ri * rowStep : effHeight / 2;
        const p = { ...n, x: Math.round(x), y: Math.round(y), colKey: key };
        positioned.push(p);
        posById.set(n.id, p);
      });
    });

    const posEdges = edges
      .filter((e) => posById.has(e.source) && posById.has(e.target))
      .map((e) => ({
        ...e,
        x1: posById.get(e.source).x,
        y1: posById.get(e.source).y,
        x2: posById.get(e.target).x,
        y2: posById.get(e.target).y,
      }));

    return { nodes: positioned, edges: posEdges, width: effWidth, height: effHeight };
  }

  function truncateLabel(text, max = 26) {
    const s = String(text || "").trim();
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function renderGraphSvg(containerSvg, layout, { selectedNodeId = null, onSelectNode = null } = {}) {
    if (!containerSvg || typeof document === "undefined") return;
    while (containerSvg.firstChild) containerSvg.removeChild(containerSvg.firstChild);
    containerSvg.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);
    containerSvg.setAttribute("width", String(layout.width));
    containerSvg.setAttribute("height", String(layout.height));

    const defs = svgEl("defs");
    const marker = svgEl("marker", {
      id: "kg-arrow",
      viewBox: "0 0 10 10",
      refX: "19",
      refY: "5",
      markerWidth: "6",
      markerHeight: "6",
      orient: "auto-start-reverse",
    });
    marker.appendChild(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: "currentColor", class: "kg-arrow-path" }));
    defs.appendChild(marker);
    containerSvg.appendChild(defs);

    const connected = new Set();
    if (selectedNodeId) {
      connected.add(selectedNodeId);
      for (const e of layout.edges) {
        if (e.source === selectedNodeId) connected.add(e.target);
        if (e.target === selectedNodeId) connected.add(e.source);
      }
    }

    const edgeGroup = svgEl("g", { class: "kg-edges" });
    for (const e of layout.edges) {
      const isActive = !selectedNodeId || e.source === selectedNodeId || e.target === selectedNodeId;
      const line = svgEl("line", {
        x1: e.x1,
        y1: e.y1,
        x2: e.x2,
        y2: e.y2,
        class: `kg-edge kg-edge-${e.kind}${isActive ? "" : " is-dim"}`,
        "stroke-width": e.kind === "prerequisite" ? "1.8" : "1.2",
        "stroke-dasharray": e.kind === "prerequisite" ? "none" : "4 4",
        opacity: isActive ? "0.75" : "0.18",
      });
      if (e.kind === "prerequisite") line.setAttribute("marker-end", "url(#kg-arrow)");
      const title = svgEl("title");
      title.textContent = e.reason || e.kind;
      line.appendChild(title);
      edgeGroup.appendChild(line);
    }
    containerSvg.appendChild(edgeGroup);

    const nodeGroup = svgEl("g", { class: "kg-nodes" });
    for (const n of layout.nodes) {
      const isSelected = n.id === selectedNodeId;
      const isActive = !selectedNodeId || connected.has(n.id);
      const fill = MASTERY_COLORS[n.masteryLevel] || MASTERY_COLORS.unknown;
      const g = svgEl("g", {
        class: `kg-node${isSelected ? " is-selected" : ""}${isActive ? "" : " is-dim"}`,
        transform: `translate(${n.x}, ${n.y})`,
        tabindex: "0",
        role: "button",
        "aria-label": `${n.label} (${n.subjectName})`,
        opacity: isActive ? "1" : "0.35",
      });
      g.appendChild(svgEl("circle", {
        r: isSelected ? "14" : "11",
        fill,
        stroke: isSelected ? "#4f6df5" : "#ffffff",
        "stroke-width": isSelected ? "3" : "2",
      }));
      const lbl = svgEl("text", {
        y: "26",
        "text-anchor": "middle",
        class: "kg-node-label",
      });
      lbl.textContent = truncateLabel(n.label, 24);
      g.appendChild(lbl);
      const t = svgEl("title");
      t.textContent = `${n.label} — ${n.subjectName}${n.masteryScore !== null ? ` (${n.masteryScore}%)` : ""}`;
      g.appendChild(t);
      if (typeof onSelectNode === "function") {
        g.addEventListener("click", () => onSelectNode(n));
        g.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onSelectNode(n); }
        });
      }
      nodeGroup.appendChild(g);
    }
    containerSvg.appendChild(nodeGroup);
    ensureZoomControls(containerSvg, layout);
  }

  function ensureZoomControls(svg, layout) {
    if (!svg || !svg.parentElement || typeof document === "undefined") return;
    const host = svg.parentElement;
    if (getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }
    const baseW = Number(layout?.width) || 900;
    const baseH = Number(layout?.height) || 380;
    let zoom = Number(svg.dataset.kgZoom || "1") || 1;
    const applyZoom = (next) => {
      zoom = Math.max(0.4, Math.min(2.5, Math.round(next * 100) / 100));
      svg.dataset.kgZoom = String(zoom);
      svg.style.width = `${Math.round(baseW * zoom)}px`;
      svg.style.height = `${Math.round(baseH * zoom)}px`;
      svg.style.maxWidth = "none";
      const pct = bar.querySelector("[data-kg-zoom-pct]");
      if (pct) pct.textContent = `${Math.round(zoom * 100)}%`;
    };

    let bar = host.querySelector(".kg-zoom-controls");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "kg-zoom-controls";
      bar.style.cssText = "position:sticky;top:8px;float:right;z-index:5;display:inline-flex;align-items:center;gap:4px;margin:8px 8px 0 0;padding:4px 6px;border-radius:999px;background:rgba(15,23,42,0.82);border:1px solid rgba(148,163,184,0.28);backdrop-filter:blur(6px);";
      bar.innerHTML = `
        <button type="button" class="btn sm ghost" data-kg-zoom="out" title="Dézoomer" aria-label="Dézoomer" style="padding:2px 8px;min-height:24px;">−</button>
        <span data-kg-zoom-pct style="font-size:11.5px;min-width:38px;text-align:center;color:var(--text);">100%</span>
        <button type="button" class="btn sm ghost" data-kg-zoom="in" title="Zoomer" aria-label="Zoomer" style="padding:2px 8px;min-height:24px;">＋</button>
        <button type="button" class="btn sm ghost" data-kg-zoom="reset" title="Réinitialiser le zoom" aria-label="Réinitialiser le zoom" style="padding:2px 7px;min-height:24px;">↺</button>
      `;
      host.insertBefore(bar, host.firstChild);
      bar.addEventListener("click", (ev) => {
        const btn = ev.target.closest("[data-kg-zoom]");
        if (!btn) return;
        const action = btn.getAttribute("data-kg-zoom");
        const cur = Number(svg.dataset.kgZoom || "1") || 1;
        if (action === "in") applyZoom(cur + 0.2);
        else if (action === "out") applyZoom(cur - 0.2);
        else applyZoom(1);
      });
      host.addEventListener("wheel", (ev) => {
        if (!ev.ctrlKey && !ev.metaKey) return;
        ev.preventDefault();
        const cur = Number(svg.dataset.kgZoom || "1") || 1;
        applyZoom(cur + (ev.deltaY < 0 ? 0.15 : -0.15));
      }, { passive: false });
    }
    applyZoom(zoom);
  }

  global.EM_GRAPH = {
    MASTERY_COLORS,
    masteryLevelFromScore,
    enrichGraphWithMastery,
    computeStudyPath,
    layoutGraph,
    renderGraphSvg,
  };
})(window);
