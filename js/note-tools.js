/* ============================================================
   EducMaths — Outils partagés pour les notes (recherche type PDF
   + préservation de la position de lecture entre Aperçu et Modifier)
   Exposé via window.EM_NOTE_TOOLS (et module.exports pour les tests Node).
   ============================================================ */

(function (global) {
  const BLOCK_SELECTOR = "h1, h2, h3, h4, h5, h6, p, li, blockquote, pre, td, th";
  const SKIP_ANCESTOR_SELECTOR = "script, style, textarea, input, select, svg, .katex-mathml, .em-diagram-toolbar";

  function normalizeForSearch(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function normalizeForMatch(str) {
    return normalizeForSearch(str)
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function stripInlineMarkdown(str) {
    return String(str || "")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/_([^_]+)_/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/\$\$([\s\S]*?)\$\$/g, " ")
      .replace(/\$([^$]+)\$/g, " ")
      .replace(/\\[a-zA-Z]+/g, " ")
      .replace(/[{}^_#]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function findMatchRanges(text, query) {
    const source = String(text ?? "");
    const normQuery = normalizeForSearch(query).trim();
    if (!normQuery) return [];

    let normSource = "";
    const normToOrigStart = [];
    const normToOrigEnd = [];
    for (let i = 0; i < source.length;) {
      const cp = source.codePointAt(i);
      const charLen = cp > 0xffff ? 2 : 1;
      const ch = source.slice(i, i + charLen);
      const normCh = normalizeForSearch(ch);
      for (let k = 0; k < normCh.length; k++) {
        normSource += normCh[k];
        normToOrigStart.push(i);
        normToOrigEnd.push(i + charLen);
      }
      i += charLen;
    }
    if (!normSource) return [];

    const ranges = [];
    let searchFrom = 0;
    while (searchFrom <= normSource.length - normQuery.length) {
      const idx = normSource.indexOf(normQuery, searchFrom);
      if (idx === -1) break;
      const origStart = normToOrigStart[idx];
      const origEnd = normToOrigEnd[idx + normQuery.length - 1];
      if (!ranges.length || origStart >= ranges[ranges.length - 1][1]) {
        ranges.push([origStart, origEnd]);
      } else {
        ranges[ranges.length - 1][1] = Math.max(ranges[ranges.length - 1][1], origEnd);
      }
      searchFrom = idx + normQuery.length;
    }
    return ranges;
  }

  /* ---------------- Synchronisation Aperçu ↔ Modifier ---------------- */

  function parseMarkdownHeadings(markdown) {
    const lines = String(markdown || "").split(/\r?\n/);
    const headings = [];
    let fenceChar = null;
    let fenceLen = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const ch = fenceMatch[1][0];
        const len = fenceMatch[1].length;
        if (!fenceChar) {
          fenceChar = ch;
          fenceLen = len;
        } else if (ch === fenceChar && len >= fenceLen) {
          fenceChar = null;
          fenceLen = 0;
        }
        continue;
      }
      if (fenceChar) continue;
      const m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (m) {
        const rawTitle = m[2].trim();
        headings.push({
          lineIndex: i,
          level: m[1].length,
          rawTitle,
          normTitle: normalizeForMatch(stripInlineMarkdown(rawTitle)) || normalizeForMatch(rawTitle),
        });
      }
    }
    return headings;
  }

  function extractPlainSegmentsWithoutMath(el) {
    if (!el) return [];
    if (typeof el.cloneNode !== "function") {
      return [String(el.textContent || "").trim()].filter(Boolean);
    }
    const clone = el.cloneNode(true);
    clone.querySelectorAll?.(".katex, .katex-mathml, .katex-html, svg, script, style, .em-diagram-toolbar")?.forEach((n) => {
      const sep = clone.ownerDocument ? clone.ownerDocument.createTextNode(" | ") : null;
      if (sep && n.parentNode) n.parentNode.replaceChild(sep, n);
      else n.remove();
    });
    return String(clone.textContent || "")
      .split("|")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  }

  function extractPlainTextWithoutMath(el) {
    return extractPlainSegmentsWithoutMath(el).join(" ").trim();
  }

  function extractBestSnippetFromSegments(segments, maxWords = 8) {
    let best = "";
    for (const seg of segments) {
      const norm = normalizeForMatch(seg);
      if (!norm) continue;
      if (norm.length > best.length) best = norm;
    }
    if (!best) return "";
    const words = best.split(" ").filter(Boolean);
    return words.slice(0, maxWords).join(" ");
  }

  function extractBestMarkdownSnippet(lineText, maxWords = 8) {
    const parts = String(lineText || "")
      .split(/\$\$[\s\S]*?\$\$|\$[^$]+\$/)
      .map((s) => normalizeForMatch(stripInlineMarkdown(s)))
      .filter(Boolean);
    return extractBestSnippetFromSegments(parts, maxWords);
  }

  function tokenOverlapScore(queryNorm, candidateNorm) {
    if (!queryNorm || !candidateNorm) return 0;
    if (queryNorm === candidateNorm) return 1;
    if (candidateNorm.includes(queryNorm) || queryNorm.includes(candidateNorm)) {
      const shorter = Math.min(queryNorm.length, candidateNorm.length);
      const longer = Math.max(queryNorm.length, candidateNorm.length);
      return shorter / longer >= 0.4 ? 0.85 : 0.65;
    }
    const qTokens = queryNorm.split(" ").filter((t) => t.length >= 2);
    const cSet = new Set(candidateNorm.split(" ").filter((t) => t.length >= 2));
    if (!qTokens.length || !cSet.size) return 0;
    let hits = 0;
    for (const t of qTokens) {
      if (cSet.has(t)) hits++;
    }
    return hits / qTokens.length;
  }

  function findBestHeadingIndex(targetHeading, candidates) {
    if (!targetHeading || !candidates.length) return -1;
    const tNorm = targetHeading.normTitle || "";
    const tIdx = typeof targetHeading.headingIndex === "number" ? targetHeading.headingIndex : -1;

    // 1. Correspondance exacte (en privilégiant le même index si doublon)
    if (tNorm) {
      const exactMatches = [];
      for (let i = 0; i < candidates.length; i++) {
        if (candidates[i].normTitle === tNorm) exactMatches.push(i);
      }
      if (exactMatches.length === 1) return exactMatches[0];
      if (exactMatches.length > 1) {
        if (tIdx >= 0) {
          exactMatches.sort((a, b) => Math.abs(a - tIdx) - Math.abs(b - tIdx));
        }
        return exactMatches[0];
      }
    }

    // 2. Correspondance floue (formules LaTeX ou markdown inline dans le titre)
    if (tNorm) {
      let bestIdx = -1;
      let bestScore = 0;
      for (let i = 0; i < candidates.length; i++) {
        let score = tokenOverlapScore(tNorm, candidates[i].normTitle);
        if (candidates[i].level === targetHeading.level) score += 0.05;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestScore >= 0.65) return bestIdx;
    }

    // 3. Même rang si même niveau et même nombre de titres
    if (tIdx >= 0 && tIdx < candidates.length && candidates[tIdx].level === targetHeading.level) {
      return tIdx;
    }
    return -1;
  }

  function resolveEditorLineForAnchor(markdown, anchor) {
    const lines = String(markdown || "").split(/\r?\n/);
    if (!lines.length || !anchor) return { lineIndex: 0, matchType: "top" };

    const headings = parseMarkdownHeadings(markdown);

    if (anchor.heading) {
      const hIdx = findBestHeadingIndex(anchor.heading, headings);
      if (hIdx >= 0) {
        return { lineIndex: headings[hIdx].lineIndex, matchType: "heading" };
      }
    }

    let searchStartLine = 0;
    if (anchor.headingAbove) {
      const hIdx = findBestHeadingIndex(anchor.headingAbove, headings);
      if (hIdx >= 0) {
        searchStartLine = headings[hIdx].lineIndex;
      }
    }

    const snippet = anchor.textSnippet || "";
    if (snippet && snippet.length >= 4) {
      const words = snippet.split(" ").filter((w) => w.length >= 2);
      const shortProbe = words.slice(0, Math.min(4, words.length)).join(" ");
      let bestLine = -1;
      let bestScore = 0;

      const scanRange = (start, end) => {
        for (let i = start; i < end; i++) {
          const lineNorm = normalizeForMatch(stripInlineMarkdown(lines[i]));
          if (!lineNorm) continue;
          if (lineNorm.includes(snippet) || (shortProbe.length >= 6 && lineNorm.includes(shortProbe))) {
            return { lineIndex: i, score: 1 };
          }
          const score = tokenOverlapScore(snippet, lineNorm);
          if (score > bestScore) {
            bestScore = score;
            bestLine = i;
          }
        }
        return null;
      };

      const exactAfterHeading = scanRange(searchStartLine, lines.length);
      if (exactAfterHeading) {
        return { lineIndex: exactAfterHeading.lineIndex, matchType: "snippet" };
      }
      if (searchStartLine > 0) {
        const exactBefore = scanRange(0, searchStartLine);
        if (exactBefore) {
          return { lineIndex: exactBefore.lineIndex, matchType: "snippet" };
        }
      }
      if (bestLine >= 0 && bestScore >= 0.6) {
        return { lineIndex: bestLine, matchType: "snippet-fuzzy" };
      }
      if (anchor.headingAbove) {
        const hIdx = findBestHeadingIndex(anchor.headingAbove, headings);
        if (hIdx >= 0) {
          return { lineIndex: headings[hIdx].lineIndex, matchType: "heading-above" };
        }
      }
    }

    if (anchor.headingAbove) {
      const hAboveIdx = findBestHeadingIndex(anchor.headingAbove, headings);
      if (hAboveIdx >= 0) {
        if (typeof anchor.sectionFraction === "number" && anchor.sectionFraction > 0.05) {
          const startLine = headings[hAboveIdx].lineIndex;
          const endLine = hAboveIdx + 1 < headings.length
            ? headings[hAboveIdx + 1].lineIndex
            : lines.length - 1;
          const interpLine = Math.round(startLine + Math.max(0, Math.min(1, anchor.sectionFraction)) * Math.max(0, endLine - startLine));
          return { lineIndex: Math.max(0, Math.min(lines.length - 1, interpLine)), matchType: "section-fraction" };
        }
        return { lineIndex: headings[hAboveIdx].lineIndex, matchType: "heading-above" };
      }
    }

    const ratio = Math.max(0, Math.min(1, Number(anchor.ratio) || 0));
    return {
      lineIndex: Math.min(lines.length - 1, Math.round(ratio * Math.max(0, lines.length - 1))),
      matchType: "ratio",
    };
  }

  function clampOffsetPx(offsetPx, containerHeight) {
    const maxOff = Math.min(180, Math.max(60, Math.floor((containerHeight || 400) * 0.45)));
    return Math.max(0, Math.min(maxOff, Math.round(Number(offsetPx) || 0)));
  }

  function capturePreviewAnchor(renderEl) {
    if (!renderEl) return null;
    const maxScroll = Math.max(0, renderEl.scrollHeight - renderEl.clientHeight);
    const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, renderEl.scrollTop / maxScroll)) : 0;
    const windowScrollY = typeof window !== "undefined" ? (window.scrollY || window.pageYOffset || 0) : 0;
    const containerRect = renderEl.getBoundingClientRect ? renderEl.getBoundingClientRect() : { top: 0, height: 400 };
    const containerHeight = renderEl.clientHeight || containerRect.height || 400;

    // Si tout en haut de la note, on reste tout en haut sans chercher d'ancre
    if (renderEl.scrollTop <= 4) {
      return {
        ratio: 0,
        scrollTop: 0,
        windowScrollY,
        blockOffsetPx: 0,
        heading: null,
        headingAbove: null,
        sectionFraction: 0,
        textSnippet: "",
      };
    }

    const allHeadings = Array.from(renderEl.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((el, idx) => ({
      el,
      level: Number(el.tagName[1]) || 1,
      normTitle: normalizeForMatch(extractPlainTextWithoutMath(el)) || normalizeForMatch(el.textContent),
      headingIndex: idx,
      rect: el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0, bottom: 0, height: 0 },
    }));

    // 1. Priorité absolue : un titre visible dans le tiers supérieur de la zone de lecture
    const headingWindowBottom = containerRect.top + Math.min(150, Math.floor(containerHeight * 0.4));
    for (const h of allHeadings) {
      if (h.rect.height === 0 && h.rect.width === 0) continue;
      if (h.rect.top >= containerRect.top - 4 && h.rect.top <= headingWindowBottom) {
        return {
          ratio,
          scrollTop: renderEl.scrollTop,
          windowScrollY,
          blockOffsetPx: clampOffsetPx(h.rect.top - containerRect.top, containerHeight),
          heading: { level: h.level, normTitle: h.normTitle, headingIndex: h.headingIndex },
          headingAbove: null,
          sectionFraction: 0,
          textSnippet: h.normTitle,
        };
      }
    }

    // 2. Sinon : premier bloc non rogné (ignore une fin de ligne coupée juste au bord haut)
    const blocks = Array.from(renderEl.querySelectorAll(BLOCK_SELECTOR)).filter((el) => {
      if (el.closest("svg, .katex, .em-diagram-toolbar")) return false;
      if (el.querySelector && el.querySelector(BLOCK_SELECTOR)) return false;
      return true;
    });

    let topBlock = null;
    const thresholdTop = containerRect.top + 20;
    for (const el of blocks) {
      const rect = el.getBoundingClientRect();
      if (rect.height === 0 && rect.width === 0) continue;
      if (rect.bottom > thresholdTop) {
        topBlock = el;
        break;
      }
    }

    if (!topBlock) {
      return {
        ratio,
        scrollTop: renderEl.scrollTop,
        windowScrollY,
        blockOffsetPx: 0,
        heading: null,
        headingAbove: null,
        sectionFraction: 0,
        textSnippet: "",
      };
    }

    const topBlockRect = topBlock.getBoundingClientRect();
    const blockOffsetPx = clampOffsetPx(topBlockRect.top - containerRect.top, containerHeight);

    const hMatch = allHeadings.find((h) => h.el === topBlock);
    if (hMatch) {
      return {
        ratio,
        scrollTop: renderEl.scrollTop,
        windowScrollY,
        blockOffsetPx,
        heading: { level: hMatch.level, normTitle: hMatch.normTitle, headingIndex: hMatch.headingIndex },
        headingAbove: null,
        sectionFraction: 0,
        textSnippet: hMatch.normTitle,
      };
    }

    // Trouve les titres encadrants pour pouvoir interpoler si le texte ne matche pas
    let headingAboveIdx = -1;
    for (let i = 0; i < allHeadings.length; i++) {
      const pos = allHeadings[i].el.compareDocumentPosition(topBlock);
      if (pos & 4) headingAboveIdx = i;
      else break;
    }
    const headingAbove = headingAboveIdx >= 0
      ? { level: allHeadings[headingAboveIdx].level, normTitle: allHeadings[headingAboveIdx].normTitle, headingIndex: headingAboveIdx }
      : null;
    let sectionFraction = 0;
    if (headingAboveIdx >= 0) {
      const startY = allHeadings[headingAboveIdx].rect.top;
      const endY = headingAboveIdx + 1 < allHeadings.length
        ? allHeadings[headingAboveIdx + 1].rect.top
        : containerRect.top + (renderEl.scrollHeight - renderEl.scrollTop);
      if (endY > startY + 10) {
        sectionFraction = Math.max(0, Math.min(1, (containerRect.top - startY) / (endY - startY)));
      }
    }

    const segments = extractPlainSegmentsWithoutMath(topBlock);
    return {
      ratio,
      scrollTop: renderEl.scrollTop,
      windowScrollY,
      blockOffsetPx,
      heading: null,
      headingAbove,
      sectionFraction,
      textSnippet: extractBestSnippetFromSegments(segments, 8),
    };
  }

  function captureEditorAnchor(markdown, topLineIndex, ratio, windowScrollY, blockOffsetPx = 0) {
    const lines = String(markdown || "").split(/\r?\n/);
    const totalLines = Math.max(1, lines.length);
    const safeLineIdx = Math.max(0, Math.min(totalLines - 1, Number(topLineIndex) || 0));
    const lineRatio = totalLines > 1 ? safeLineIdx / (totalLines - 1) : 0;
    const headings = parseMarkdownHeadings(markdown);

    let heading = null;
    let headingAboveIdx = -1;
    for (let i = 0; i < headings.length; i++) {
      if (headings[i].lineIndex === safeLineIdx) {
        heading = {
          level: headings[i].level,
          normTitle: headings[i].normTitle,
          headingIndex: i,
        };
        break;
      }
      if (headings[i].lineIndex < safeLineIdx) {
        headingAboveIdx = i;
      }
    }

    const headingAbove = headingAboveIdx >= 0
      ? { level: headings[headingAboveIdx].level, normTitle: headings[headingAboveIdx].normTitle, headingIndex: headingAboveIdx }
      : null;
    let sectionFraction = 0;
    if (!heading && headingAboveIdx >= 0) {
      const startLine = headings[headingAboveIdx].lineIndex;
      const endLine = headingAboveIdx + 1 < headings.length
        ? headings[headingAboveIdx + 1].lineIndex
        : totalLines - 1;
      if (endLine > startLine) {
        sectionFraction = Math.max(0, Math.min(1, (safeLineIdx - startLine) / (endLine - startLine)));
      }
    }

    // Cherche un extrait texte exploitable (segment hors LaTeX le plus long)
    let textSnippet = "";
    if (heading) {
      textSnippet = heading.normTitle;
    } else {
      for (let i = safeLineIdx; i < Math.min(lines.length, safeLineIdx + 6); i++) {
        if (/^(`{3,}|~{3,})/.test(lines[i].trim())) continue;
        const candidate = extractBestMarkdownSnippet(lines[i], 8);
        if (candidate.length >= 6) {
          textSnippet = candidate;
          break;
        }
      }
    }

    return {
      ratio: Math.max(0, Math.min(1, Number(ratio) || 0)),
      lineRatio,
      topLineIndex: safeLineIdx,
      blockOffsetPx,
      windowScrollY: typeof windowScrollY === "number" ? windowScrollY : (typeof window !== "undefined" ? window.scrollY || 0 : 0),
      heading,
      headingAbove,
      sectionFraction,
      textSnippet,
    };
  }

  function captureCodeMirrorAnchor(editor) {
    if (!editor?.view?.scrollDOM) return null;
    const view = editor.view;
    const scroller = view.scrollDOM;
    const markdown = editor.getContent ? editor.getContent() : view.state.doc.toString();
    const clientHeight = scroller.clientHeight || 400;
    const maxScroll = Math.max(0, scroller.scrollHeight - clientHeight);
    const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, scroller.scrollTop / maxScroll)) : 0;
    const windowScrollY = typeof window !== "undefined" ? (window.scrollY || window.pageYOffset || 0) : 0;

    if (scroller.scrollTop <= 4) {
      return captureEditorAnchor(markdown, 0, 0, windowScrollY, 0);
    }

    try {
      // 1. Priorité absolue : un titre Markdown visible dans le tiers supérieur de l'éditeur
      const headings = parseMarkdownHeadings(markdown);
      const headingWindowBottom = scroller.scrollTop + Math.min(155, Math.floor(clientHeight * 0.4));
      for (let i = 0; i < headings.length; i++) {
        const lineNum = Math.min(view.state.doc.lines, headings[i].lineIndex + 1);
        const line = view.state.doc.line(lineNum);
        const block = view.lineBlockAt(line.from);
        if (block.top >= scroller.scrollTop - 4 && block.top <= headingWindowBottom) {
          return {
            ratio,
            lineRatio: view.state.doc.lines > 1 ? headings[i].lineIndex / (view.state.doc.lines - 1) : 0,
            topLineIndex: headings[i].lineIndex,
            blockOffsetPx: clampOffsetPx(block.top - scroller.scrollTop, clientHeight),
            windowScrollY,
            heading: {
              level: headings[i].level,
              normTitle: headings[i].normTitle,
              headingIndex: i,
            },
            headingAbove: null,
            sectionFraction: 0,
            textSnippet: headings[i].normTitle,
          };
        }
      }

      // 2. Sinon : ligne visible vers +24px (évite une ligne à moitié rognée au bord supérieur)
      const probeY = scroller.scrollTop + 24;
      const lineBlock = view.lineBlockAtHeight(probeY);
      const line = view.state.doc.lineAt(lineBlock.from);
      const offsetPx = clampOffsetPx(lineBlock.top - scroller.scrollTop, clientHeight);
      return captureEditorAnchor(markdown, line.number - 1, ratio, windowScrollY, offsetPx);
    } catch (_) {
      return captureEditorAnchor(markdown, Math.round(ratio * Math.max(0, view.state.doc.lines - 1)), ratio, windowScrollY, 0);
    }
  }

  function captureTextareaAnchor(textarea) {
    if (!textarea) return null;
    const markdown = textarea.value || "";
    const maxScroll = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
    const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, textarea.scrollTop / maxScroll)) : 0;
    const lines = markdown.split(/\r?\n/);
    const approxLine = Math.round(ratio * Math.max(0, lines.length - 1));
    const windowScrollY = typeof window !== "undefined" ? (window.scrollY || window.pageYOffset || 0) : 0;
    return captureEditorAnchor(markdown, approxLine, ratio, windowScrollY, 0);
  }

  function resolvePreviewElementForAnchor(renderEl, anchor) {
    if (!renderEl || !anchor) return null;
    const allHeadings = Array.from(renderEl.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((el, idx) => ({
      el,
      level: Number(el.tagName[1]) || 1,
      normTitle: normalizeForMatch(extractPlainTextWithoutMath(el)) || normalizeForMatch(el.textContent),
      headingIndex: idx,
    }));

    if (anchor.heading) {
      const hIdx = findBestHeadingIndex(anchor.heading, allHeadings);
      if (hIdx >= 0) return allHeadings[hIdx].el;
    }

    const blocks = Array.from(renderEl.querySelectorAll(BLOCK_SELECTOR)).filter((el) => {
      if (el.closest("svg, .katex, .em-diagram-toolbar")) return false;
      if (el.querySelector && el.querySelector(BLOCK_SELECTOR)) return false;
      return true;
    });

    let startBlockIdx = 0;
    let headingAboveEl = null;
    if (anchor.headingAbove) {
      const hIdx = findBestHeadingIndex(anchor.headingAbove, allHeadings);
      if (hIdx >= 0) {
        headingAboveEl = allHeadings[hIdx].el;
        const found = blocks.findIndex((b) => b === headingAboveEl || (headingAboveEl.compareDocumentPosition(b) & 4));
        if (found >= 0) startBlockIdx = found;
      }
    }

    if (anchor.textSnippet && anchor.textSnippet.length >= 4) {
      const words = anchor.textSnippet.split(" ").filter((w) => w.length >= 2);
      const shortProbe = words.slice(0, Math.min(4, words.length)).join(" ");
      let bestEl = null;
      let bestScore = 0;

      const scan = (from, to) => {
        for (let i = from; i < to; i++) {
          const el = blocks[i];
          const norm = normalizeForMatch(extractPlainTextWithoutMath(el));
          if (!norm) continue;
          if (norm.includes(anchor.textSnippet) || (shortProbe.length >= 6 && norm.includes(shortProbe))) {
            return el;
          }
          const score = tokenOverlapScore(anchor.textSnippet, norm);
          if (score > bestScore) {
            bestScore = score;
            bestEl = el;
          }
        }
        return null;
      };

      const exactAfter = scan(startBlockIdx, blocks.length);
      if (exactAfter) return exactAfter;
      if (startBlockIdx > 0) {
        const exactBefore = scan(0, startBlockIdx);
        if (exactBefore) return exactBefore;
      }
      if (bestEl && bestScore >= 0.6) return bestEl;
    }

    if (headingAboveEl) {
      if (typeof anchor.sectionFraction === "number" && anchor.sectionFraction > 0.05) {
        const hIdx = allHeadings.findIndex((h) => h.el === headingAboveEl);
        const startY = headingAboveEl.getBoundingClientRect?.().top ?? 0;
        const endY = hIdx >= 0 && hIdx + 1 < allHeadings.length
          ? (allHeadings[hIdx + 1].el.getBoundingClientRect?.().top ?? startY)
          : startY + Math.max(0, renderEl.scrollHeight - (renderEl.scrollTop + (startY - (renderEl.getBoundingClientRect?.().top ?? 0))));
        if (endY > startY + 20) {
          return {
            _interpolatedTop: (startY - (renderEl.getBoundingClientRect?.().top ?? 0)) + renderEl.scrollTop + anchor.sectionFraction * (endY - startY),
          };
        }
      }
      return headingAboveEl;
    }
    return null;
  }

  function restoreWindowScroll(anchor) {
    if (typeof window === "undefined" || !anchor || typeof anchor.windowScrollY !== "number") return;
    if (Math.abs((window.scrollY || 0) - anchor.windowScrollY) > 2) {
      window.scrollTo({ top: anchor.windowScrollY, behavior: "auto" });
    }
  }

  function scheduleTwoFrames(fn) {
    if (typeof requestAnimationFrame !== "function") {
      fn();
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(fn));
  }

  function applyScrollToEditor(editor, anchor, { flash = true } = {}) {
    if (!editor?.view?.scrollDOM || !anchor) return;
    editor.view.requestMeasure?.();
    let attempts = 0;
    const doApply = () => {
      const view = editor.view;
      if (!view) return;
      const scroller = view.scrollDOM;
      // Attend que CodeMirror ait réellement mesuré un conteneur qui vient de sortir de display:none
      const needsMeasure = (scroller.clientHeight === 0 || (view.state.doc.lines > 25 && scroller.scrollHeight <= scroller.clientHeight + 2));
      if (needsMeasure && attempts < 6 && typeof requestAnimationFrame === "function") {
        attempts++;
        view.requestMeasure?.();
        requestAnimationFrame(doApply);
        return;
      }
      const markdown = editor.getContent ? editor.getContent() : view.state.doc.toString();
      const target = resolveEditorLineForAnchor(markdown, anchor);
      const clientHeight = scroller.clientHeight || 400;
      const maxScroll = Math.max(0, scroller.scrollHeight - clientHeight);
      if (anchor.ratio <= 0 && !anchor.heading && !anchor.textSnippet) {
        scroller.scrollTop = 0;
        restoreWindowScroll(anchor);
        return;
      }
      if (target.matchType === "ratio") {
        scroller.scrollTop = Math.max(0, Math.min(maxScroll, Math.round((anchor.ratio || 0) * maxScroll)));
      } else {
        try {
          const lineNum = Math.max(1, Math.min(view.state.doc.lines, target.lineIndex + 1));
          const line = view.state.doc.line(lineNum);
          const block = view.lineBlockAt(line.from);
          const offsetPx = target.matchType === "section-fraction"
            ? 8
            : clampOffsetPx(anchor.blockOffsetPx, clientHeight);
          const targetScrollTop = Math.max(0, Math.min(maxScroll, Math.round(block.top - offsetPx)));
          scroller.scrollTop = targetScrollTop;
          view.dispatch({ selection: { anchor: line.from } });
          scroller.scrollTop = targetScrollTop;
          if (flash && typeof editor.flashLine === "function") {
            editor.flashLine(lineNum);
          }
        } catch (_) {
          scroller.scrollTop = Math.max(0, Math.min(maxScroll, Math.round((anchor.ratio || 0) * maxScroll)));
        }
      }
      restoreWindowScroll(anchor);
    };
    scheduleTwoFrames(doApply);
  }

  function applyScrollToTextarea(textarea, anchor) {
    if (!textarea || !anchor) return;
    const doApply = () => {
      const markdown = textarea.value || "";
      const target = resolveEditorLineForAnchor(markdown, anchor);
      const lines = markdown.split(/\r?\n/);
      const maxScroll = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
      const ratio = target.matchType === "ratio"
        ? (anchor.ratio || 0)
        : (lines.length > 1 ? target.lineIndex / (lines.length - 1) : 0);
      textarea.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(ratio * maxScroll)));
      restoreWindowScroll(anchor);
    };
    scheduleTwoFrames(doApply);
  }

  function applyScrollToPreview(renderEl, anchor) {
    if (!renderEl || !anchor) return;
    const doApply = () => {
      const clientHeight = renderEl.clientHeight || 400;
      const maxScroll = Math.max(0, renderEl.scrollHeight - clientHeight);
      if (anchor.ratio <= 0 && !anchor.heading && !anchor.textSnippet) {
        renderEl.scrollTop = 0;
        restoreWindowScroll(anchor);
        return;
      }
      const match = resolvePreviewElementForAnchor(renderEl, anchor);
      if (match && typeof match._interpolatedTop === "number") {
        renderEl.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(match._interpolatedTop - 8)));
      } else if (match && match.getBoundingClientRect && renderEl.getBoundingClientRect) {
        const containerTop = renderEl.getBoundingClientRect().top;
        const elTop = match.getBoundingClientRect().top;
        const desiredOffset = clampOffsetPx(anchor.blockOffsetPx, clientHeight);
        const targetScrollTop = renderEl.scrollTop + (elTop - containerTop) - desiredOffset;
        renderEl.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(targetScrollTop)));
      } else {
        const fallbackRatio = typeof anchor.lineRatio === "number" ? anchor.lineRatio : (anchor.ratio || 0);
        renderEl.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(fallbackRatio * maxScroll)));
      }
      restoreWindowScroll(anchor);
    };
    scheduleTwoFrames(doApply);
  }

  /* ---------------- Recherche & surlignage dans l'aperçu ---------------- */

  function clearPreviewHighlights(rootEl) {
    if (!rootEl || typeof rootEl.querySelectorAll !== "function") return;
    const marks = Array.from(rootEl.querySelectorAll("mark.note-search-mark"));
    if (!marks.length) return;
    const parents = new Set();
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parents.add(parent);
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    }
    for (const parent of parents) {
      parent.normalize?.();
    }
  }

  function collectTextNodesForBlock(blockEl) {
    const nodes = [];
    if (!blockEl || typeof document === "undefined" || typeof document.createTreeWalker !== "function") {
      return nodes;
    }
    const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest(SKIP_ANCESTOR_SELECTOR)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let current;
    while ((current = walker.nextNode())) {
      // Évite de compter deux fois un nœud déjà géré par un sous-bloc
      let closestBlock = current.parentElement?.closest(BLOCK_SELECTOR);
      if (closestBlock && closestBlock !== blockEl) continue;
      nodes.push(current);
    }
    return nodes;
  }

  function highlightPreviewMatches(rootEl, query) {
    clearPreviewHighlights(rootEl);
    const normQuery = normalizeForSearch(query).trim();
    if (!rootEl || !normQuery) return [];

    // Blocs indépendants (chaque bloc gère ses propres text nodes sans doublon)
    const blocks = Array.from(rootEl.querySelectorAll(BLOCK_SELECTOR)).filter(
      (el) => !el.closest(SKIP_ANCESTOR_SELECTOR)
    );
    const targets = blocks.length ? blocks : [rootEl];
    const matches = [];

    for (const block of targets) {
      const textNodes = collectTextNodesForBlock(block);
      if (!textNodes.length) continue;

      let combined = "";
      const spans = [];
      for (const node of textNodes) {
        const start = combined.length;
        combined += node.nodeValue;
        spans.push({ node, start, end: combined.length });
      }

      const ranges = findMatchRanges(combined, normQuery);
      if (!ranges.length) continue;

      // Découpe par nœud en ordre inverse pour ne pas invalider les offsets
      const opsByNode = new Map();
      ranges.forEach(([rStart, rEnd]) => {
        const matchIdx = matches.length;
        matches.push({ idx: matchIdx, el: null });
        for (const sp of spans) {
          if (sp.end <= rStart || sp.start >= rEnd) continue;
          const localStart = Math.max(0, rStart - sp.start);
          const localEnd = Math.min(sp.node.nodeValue.length, rEnd - sp.start);
          if (localEnd <= localStart) continue;
          if (!opsByNode.has(sp.node)) opsByNode.set(sp.node, []);
          opsByNode.get(sp.node).push({ start: localStart, end: localEnd, matchIdx });
        }
      });

      for (const [node, ops] of opsByNode.entries()) {
        ops.sort((a, b) => b.start - a.start);
        const doc = node.ownerDocument || document;
        let working = node;
        for (const op of ops) {
          const val = working.nodeValue;
          if (op.end < val.length) {
            working.splitText(op.end);
          }
          const matchedNode = op.start > 0 ? working.splitText(op.start) : working;
          const mark = doc.createElement("mark");
          mark.className = "note-search-mark";
          mark.dataset.matchIdx = String(op.matchIdx);
          matchedNode.parentNode.insertBefore(mark, matchedNode);
          mark.appendChild(matchedNode);
          if (!matches[op.matchIdx].el) {
            matches[op.matchIdx].el = mark;
          }
        }
      }
    }

    return matches.filter((m) => Boolean(m.el));
  }

  function setActivePreviewMatch(rootEl, matches, activeIndex, scrollContainer = rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll("mark.note-search-mark.is-active").forEach((m) => m.classList.remove("is-active"));
    if (!matches || !matches.length || activeIndex < 0 || activeIndex >= matches.length) return;

    const targetIdx = matches[activeIndex].idx;
    const activeMarks = rootEl.querySelectorAll(`mark.note-search-mark[data-match-idx="${targetIdx}"]`);
    activeMarks.forEach((m) => m.classList.add("is-active"));
    const firstMark = activeMarks[0] || matches[activeIndex].el;
    if (!firstMark || !scrollContainer) return;

    if (scrollContainer.getBoundingClientRect && firstMark.getBoundingClientRect) {
      const cRect = scrollContainer.getBoundingClientRect();
      const mRect = firstMark.getBoundingClientRect();
      if (scrollContainer.scrollHeight > scrollContainer.clientHeight + 2) {
        const markOffset = (mRect.top - cRect.top) + scrollContainer.scrollTop;
        const targetTop = markOffset - Math.max(0, (scrollContainer.clientHeight - mRect.height) / 2);
        scrollContainer.scrollTop = Math.max(0, Math.min(scrollContainer.scrollHeight - scrollContainer.clientHeight, targetTop));
      } else {
        firstMark.scrollIntoView?.({ block: "center", behavior: "smooth" });
      }
    }
  }

  /* ---------------- Contrôleur réutilisable de barre de recherche ---------------- */

  function createNoteSearch(config) {
    const {
      inputEl,
      countEl,
      prevBtn,
      nextBtn,
      clearBtn,
      scopeEl,
      getMode, // () => "preview" | "edit"
      getPreviewEl,
      getEditor,
      getTextarea,
      getRawText,
      isVisible = () => true,
    } = config;

    let query = "";
    let previewMatches = [];
    let editRanges = [];
    let activeIndex = -1;
    let lastPointerInsideScope = false;

    const currentMatchesLength = () => (getMode() === "preview" ? previewMatches.length : editRanges.length);

    const updateBarUi = () => {
      const total = currentMatchesLength();
      const hasQuery = Boolean(normalizeForSearch(query).trim());
      if (clearBtn) clearBtn.hidden = !query;
      if (prevBtn) {
        prevBtn.hidden = !hasQuery;
        prevBtn.disabled = !total;
      }
      if (nextBtn) {
        nextBtn.hidden = !hasQuery;
        nextBtn.disabled = !total;
      }
      if (countEl) {
        countEl.hidden = !hasQuery;
        if (!hasQuery) {
          countEl.textContent = "";
          countEl.classList.remove("is-empty");
        } else if (total === 0) {
          countEl.textContent = "0 / 0";
          countEl.classList.add("is-empty");
        } else {
          countEl.textContent = `${activeIndex + 1} / ${total}`;
          countEl.classList.remove("is-empty");
        }
      }
    };

    const applyActive = ({ scroll = true } = {}) => {
      const mode = getMode();
      if (mode === "preview") {
        const previewEl = getPreviewEl?.();
        if (scroll) setActivePreviewMatch(previewEl, previewMatches, activeIndex, previewEl);
        else if (previewEl) {
          previewEl.querySelectorAll("mark.note-search-mark.is-active").forEach((m) => m.classList.remove("is-active"));
          if (previewMatches[activeIndex]) {
            previewEl.querySelectorAll(`mark.note-search-mark[data-match-idx="${previewMatches[activeIndex].idx}"]`).forEach((m) => m.classList.add("is-active"));
          }
        }
      } else {
        const editor = getEditor?.();
        if (editor && typeof editor.setSearchHighlights === "function") {
          editor.setSearchHighlights(editRanges, activeIndex);
          if (scroll && editRanges[activeIndex] && typeof editor.scrollToRange === "function") {
            editor.scrollToRange(editRanges[activeIndex][0], editRanges[activeIndex][1]);
          }
        } else {
          const ta = getTextarea?.();
          if (ta && scroll && editRanges[activeIndex]) {
            const textBefore = (ta.value || "").slice(0, editRanges[activeIndex][0]);
            const linesBefore = textBefore.split(/\r?\n/).length - 1;
            const totalLines = Math.max(1, (ta.value || "").split(/\r?\n/).length - 1);
            const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
            ta.scrollTop = Math.max(0, Math.min(maxScroll, (linesBefore / totalLines) * maxScroll));
          }
        }
      }
      updateBarUi();
    };

    const refresh = ({ scroll = false, preserveIndex = true, preferredRatio = null } = {}) => {
      const mode = getMode();
      const normQ = normalizeForSearch(query).trim();
      const previewEl = getPreviewEl?.();
      const editor = getEditor?.();

      if (!normQ) {
        previewMatches = [];
        editRanges = [];
        activeIndex = -1;
        clearPreviewHighlights(previewEl);
        editor?.clearSearchHighlights?.();
        updateBarUi();
        return;
      }

      if (mode === "preview") {
        editor?.clearSearchHighlights?.();
        previewMatches = highlightPreviewMatches(previewEl, query);
        if (!previewMatches.length) {
          activeIndex = -1;
        } else if (typeof preferredRatio === "number") {
          activeIndex = Math.max(0, Math.min(previewMatches.length - 1, Math.round(preferredRatio * (previewMatches.length - 1))));
        } else if (preserveIndex && activeIndex >= 0) {
          activeIndex = Math.min(activeIndex, previewMatches.length - 1);
        } else {
          activeIndex = 0;
        }
      } else {
        clearPreviewHighlights(previewEl);
        const text = typeof getRawText === "function" ? getRawText() : (editor?.getContent?.() || getTextarea?.()?.value || "");
        editRanges = findMatchRanges(text, query);
        if (!editRanges.length) {
          activeIndex = -1;
        } else if (typeof preferredRatio === "number") {
          activeIndex = Math.max(0, Math.min(editRanges.length - 1, Math.round(preferredRatio * (editRanges.length - 1))));
        } else if (preserveIndex && activeIndex >= 0) {
          activeIndex = Math.min(activeIndex, editRanges.length - 1);
        } else {
          activeIndex = 0;
        }
      }
      applyActive({ scroll });
    };

    const step = (delta) => {
      const total = currentMatchesLength();
      if (!total) return;
      activeIndex = (activeIndex + delta + total) % total;
      applyActive({ scroll: true });
    };

    const next = () => step(1);
    const prev = () => step(-1);

    const clear = () => {
      query = "";
      if (inputEl) inputEl.value = "";
      previewMatches = [];
      editRanges = [];
      activeIndex = -1;
      clearPreviewHighlights(getPreviewEl?.());
      getEditor?.()?.clearSearchHighlights?.();
      updateBarUi();
    };

    const focus = () => {
      if (!inputEl) return;
      inputEl.focus();
      inputEl.select?.();
    };

    const onInput = () => {
      query = inputEl.value;
      refresh({ scroll: true, preserveIndex: false });
    };

    const onKeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) prev(); else next();
      } else if (e.key === "Escape") {
        if (query) {
          e.preventDefault();
          clear();
        } else {
          inputEl.blur();
        }
      }
    };

    const onPointerDown = (e) => {
      lastPointerInsideScope = Boolean(scopeEl && e.target && scopeEl.contains(e.target));
    };

    const onGlobalKeydown = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      if (!isVisible()) return;
      const active = document.activeElement;
      const activeInScope = Boolean(scopeEl && active && scopeEl.contains(active));
      const bodyFocused = !active || active === document.body || active === document.documentElement;
      if (activeInScope || (lastPointerInsideScope && bodyFocused)) {
        e.preventDefault();
        focus();
      }
    };

    inputEl?.addEventListener("input", onInput);
    inputEl?.addEventListener("keydown", onKeydown);
    prevBtn?.addEventListener("click", prev);
    nextBtn?.addEventListener("click", next);
    clearBtn?.addEventListener("click", () => { clear(); inputEl?.focus(); });
    if (typeof document !== "undefined") {
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onGlobalKeydown);
    }

    updateBarUi();

    return {
      refresh,
      next,
      prev,
      clear,
      focus,
      getQuery: () => query,
      getMatchCount: () => currentMatchesLength(),
      getActiveIndex: () => activeIndex,
      getActiveRatio: () => {
        const len = currentMatchesLength();
        if (len <= 1 || activeIndex < 0) return null;
        return activeIndex / (len - 1);
      },
      destroy: () => {
        inputEl?.removeEventListener("input", onInput);
        inputEl?.removeEventListener("keydown", onKeydown);
        prevBtn?.removeEventListener("click", prev);
        nextBtn?.removeEventListener("click", next);
        if (typeof document !== "undefined") {
          document.removeEventListener("pointerdown", onPointerDown, true);
          document.removeEventListener("keydown", onGlobalKeydown);
        }
        clearPreviewHighlights(getPreviewEl?.());
        getEditor?.()?.clearSearchHighlights?.();
      },
    };
  }

  const api = {
    normalizeForSearch,
    normalizeForMatch,
    stripInlineMarkdown,
    findMatchRanges,
    parseMarkdownHeadings,
    resolveEditorLineForAnchor,
    capturePreviewAnchor,
    captureEditorAnchor,
    captureCodeMirrorAnchor,
    captureTextareaAnchor,
    resolvePreviewElementForAnchor,
    applyScrollToEditor,
    applyScrollToTextarea,
    applyScrollToPreview,
    clearPreviewHighlights,
    highlightPreviewMatches,
    setActivePreviewMatch,
    createNoteSearch,
  };

  if (typeof global !== "undefined") {
    global.EM_NOTE_TOOLS = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
