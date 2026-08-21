/* ============================================================
   EducMaths — lecteur .xlsx minimal, 100% local, sans dépendance externe.

   Un fichier .xlsx est un ZIP contenant des fichiers XML. Ce module :
   1) lit la structure ZIP (répertoire central + en-têtes locaux) à la main,
   2) décompresse chaque entrée avec l'API navigateur native DecompressionStream
      (format 'deflate-raw' — supporté par Chrome/Edge/Firefox/Safari récents),
   3) extrait le texte des cellules utiles (chaînes partagées, cellules texte)
      avec de petites expressions régulières adaptées au format OOXML — pas de
      DOMParser, pas de librairie tierce, donc ça marche pareil dans un
      navigateur et dans Node (pratique pour les tests).

   On ne s'intéresse ici qu'au TEXTE des cellules (les libellés de cours,
   les horaires, les jours) : les cellules numériques/dates ne sont pas
   nécessaires (l'appli recalcule les vraies dates depuis la rentrée réglée),
   donc on les ignore volontairement — ça simplifie beaucoup le parseur.
   ============================================================ */

(function (root) {
  "use strict";

  /* ---------------- Lecture ZIP (répertoire central) ---------------- */

  function readUint32LE(view, offset) { return view.getUint32(offset, true); }
  function readUint16LE(view, offset) { return view.getUint16(offset, true); }

  function findEndOfCentralDirectory(bytes, view) {
    // Signature EOCD : 0x06054b50, dans les ~64 derniers Ko (commentaire max 65535 octets)
    const sig = 0x06054b50;
    const minPos = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minPos; i--) {
      if (readUint32LE(view, i) === sig) return i;
    }
    throw new Error("Fichier .xlsx invalide (fin de répertoire ZIP introuvable).");
  }

  function listZipEntries(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const eocd = findEndOfCentralDirectory(bytes, view);
    const entryCount = readUint16LE(view, eocd + 10);
    let cdOffset = readUint32LE(view, eocd + 16);

    const entries = [];
    const decoder = new TextDecoder("utf-8");
    for (let i = 0; i < entryCount; i++) {
      const sig = readUint32LE(view, cdOffset);
      if (sig !== 0x02014b50) break; // signature "central directory file header"
      const method = readUint16LE(view, cdOffset + 10);
      const compSize = readUint32LE(view, cdOffset + 20);
      const nameLen = readUint16LE(view, cdOffset + 28);
      const extraLen = readUint16LE(view, cdOffset + 30);
      const commentLen = readUint16LE(view, cdOffset + 32);
      const localHeaderOffset = readUint32LE(view, cdOffset + 42);
      const nameBytes = bytes.slice(cdOffset + 46, cdOffset + 46 + nameLen);
      const name = decoder.decode(nameBytes);
      entries.push({ name, method, compSize, localHeaderOffset });
      cdOffset += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  function getCompressedSlice(arrayBuffer, entry) {
    const view = new DataView(arrayBuffer);
    const off = entry.localHeaderOffset;
    const sig = readUint32LE(view, off);
    if (sig !== 0x04034b50) throw new Error("En-tête local ZIP invalide pour " + entry.name);
    const nameLen = readUint16LE(view, off + 26);
    const extraLen = readUint16LE(view, off + 28);
    const dataStart = off + 30 + nameLen + extraLen;
    return new Uint8Array(arrayBuffer, dataStart, entry.compSize);
  }

  async function inflateEntry(arrayBuffer, entry) {
    const compressed = getCompressedSlice(arrayBuffer, entry);
    if (entry.method === 0) return compressed; // stocké, pas compressé
    if (entry.method !== 8) throw new Error("Méthode de compression non supportée (" + entry.method + ") pour " + entry.name);
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([compressed]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function readZipTextFile(arrayBuffer, entries, path) {
    const entry = entries.find((e) => e.name === path);
    if (!entry) return null;
    const bytes = await inflateEntry(arrayBuffer, entry);
    return new TextDecoder("utf-8").decode(bytes);
  }

  /* ---------------- Décodage XML minimal (regex) ---------------- */

  const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  function unescapeXml(s) {
    return s.replace(/&(amp|lt|gt|quot|apos|#x?[0-9a-fA-F]+);/g, (m, ent) => {
      if (XML_ENTITIES[ent]) return XML_ENTITIES[ent];
      if (ent[0] === "#") {
        const code = ent[1] === "x" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return m;
    });
  }

  function parseSharedStrings(xml) {
    if (!xml) return [];
    const strings = [];
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(xml))) {
      const block = m[1];
      let text = "";
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g;
      let tm;
      let found = false;
      while ((tm = tRe.exec(block))) {
        found = true;
        text += tm[1] ? unescapeXml(tm[1]) : "";
      }
      strings.push(found ? text : "");
    }
    return strings;
  }

  function colLettersToIndex(letters) {
    let n = 0;
    for (let i = 0; i < letters.length; i++) {
      n = n * 26 + (letters.charCodeAt(i) - 64);
    }
    return n; // A=1, B=2, ...
  }

  function parseCellRef(ref) {
    const m = ref.match(/^([A-Z]+)(\d+)$/);
    if (!m) return null;
    return { col: colLettersToIndex(m[1]), row: parseInt(m[2], 10) };
  }

  /**
   * Quand des cellules sont fusionnées (ex. K26:K27), Excel n'affiche que la
   * cellule en haut à gauche — mais le XML brut peut garder un contenu
   * "fantôme" oublié dans les autres cellules du bloc (résidu d'une ancienne
   * saisie avant la fusion). openpyxl/Excel les ignorent ; on fait pareil en
   * répertoriant ici toutes les cellules d'un bloc fusionné SAUF l'ancre.
   */
  function parseMergeSuppressedSet(xml) {
    const suppressed = new Set();
    const mcRe = /<mergeCell\b[^>]*\bref="([A-Z]+\d+):([A-Z]+\d+)"[^>]*\/?>/g;
    let m;
    while ((m = mcRe.exec(xml))) {
      const a = parseCellRef(m[1]);
      const b = parseCellRef(m[2]);
      if (!a || !b) continue;
      for (let r = a.row; r <= b.row; r++) {
        for (let c = a.col; c <= b.col; c++) {
          if (r === a.row && c === a.col) continue; // ancre : on la garde
          suppressed.add(r + "," + c);
        }
      }
    }
    return suppressed;
  }

  function parseSheetGrid(xml, sharedStrings) {
    // grille[row][col] = texte (uniquement les cellules texte : chaînes partagées,
    // texte inline, ou résultat "str" ; les nombres/dates sont ignorés).
    const grid = {};
    const suppressed = parseMergeSuppressedSet(xml);
    const rowRe = /<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(xml))) {
      const rowNum = parseInt(rm[1], 10);
      const rowXml = rm[2];
      // Deux alternatives avec attributs "paresseux" (lazy) : la 1ère ne matche que les
      // balises auto-fermantes <c .../>, la 2de les balises ouvrantes+fermantes <c ...>...</c>.
      // (Un groupe d'attributs "gourmand" (greedy) unique casserait sur les balises
      // auto-fermantes : il avale le "/" de fermeture et confond la balise suivante.)
      const cellRe = /<c\b([^>]*?)\/>|<c\b([^>]*?)>([\s\S]*?)<\/c>/g;
      let cm;
      while ((cm = cellRe.exec(rowXml))) {
        const attrs = cm[1] !== undefined ? cm[1] : cm[2];
        const inner = cm[3] || "";
        const refMatch = attrs.match(/\br="([A-Z]+)(\d+)"/);
        if (!refMatch) continue;
        const col = colLettersToIndex(refMatch[1]);
        if (suppressed.has(rowNum + "," + col)) continue; // cellule fantôme d'une fusion

        const typeMatch = attrs.match(/\bt="([a-zA-Z]+)"/);
        const type = typeMatch ? typeMatch[1] : null;

        let text = null;
        if (type === "s") {
          const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
          if (vMatch) {
            const idx = parseInt(vMatch[1], 10);
            text = sharedStrings[idx] ?? null;
          }
        } else if (type === "inlineStr") {
          const tMatch = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
          if (tMatch) text = unescapeXml(tMatch[1]);
        } else if (type === "str") {
          const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
          if (vMatch) text = unescapeXml(vMatch[1]);
        }
        // autres types (nombres, dates, booléens) : ignorés volontairement.

        if (text !== null && text.trim() !== "") {
          if (!grid[rowNum]) grid[rowNum] = {};
          grid[rowNum][col] = text;
        }
      }
    }
    return grid;
  }

  /* ---------------- API principale ---------------- */

  /**
   * Lit un fichier .xlsx (ArrayBuffer) et renvoie la liste des feuilles dans
   * l'ordre du classeur : [{ name, grid }], où grid = { [rowNum]: { [colNum]: texte } }.
   */
  async function parseXlsxToSheets(arrayBuffer) {
    const entries = listZipEntries(arrayBuffer);

    const workbookXml = await readZipTextFile(arrayBuffer, entries, "xl/workbook.xml");
    const relsXml = await readZipTextFile(arrayBuffer, entries, "xl/_rels/workbook.xml.rels");
    const sharedStringsXml = await readZipTextFile(arrayBuffer, entries, "xl/sharedStrings.xml");
    if (!workbookXml) throw new Error("Fichier .xlsx invalide (xl/workbook.xml manquant).");

    const sharedStrings = parseSharedStrings(sharedStringsXml);

    // rId -> chemin réel du fichier de feuille
    const relMap = {};
    if (relsXml) {
      const relRe = /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"[^>]*\/?>/g;
      let m;
      while ((m = relRe.exec(relsXml))) {
        let target = m[2];
        if (!target.startsWith("/") && !target.startsWith("xl/")) target = "xl/" + target;
        relMap[m[1]] = target.replace(/^\/+/, "");
      }
    }

    // liste ordonnée des feuilles déclarées dans workbook.xml
    const sheetDefs = [];
    const sheetRe = /<sheet\b([^>]*)\/>/g;
    let sm;
    while ((sm = sheetRe.exec(workbookXml))) {
      const attrs = sm[1];
      const nameMatch = attrs.match(/\bname="([^"]*)"/);
      const ridMatch = attrs.match(/\br:id="([^"]*)"/);
      if (nameMatch && ridMatch) {
        sheetDefs.push({ name: unescapeXml(nameMatch[1]), rid: ridMatch[1] });
      }
    }

    const sheets = [];
    for (const def of sheetDefs) {
      const path = relMap[def.rid];
      if (!path) continue;
      const xml = await readZipTextFile(arrayBuffer, entries, path);
      if (!xml) continue;
      const grid = parseSheetGrid(xml, sharedStrings);
      sheets.push({ name: def.name, grid });
    }
    return sheets;
  }

  root.XLSX_LITE = { parseXlsxToSheets };

  // Export CommonJS pour les tests en Node
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseXlsxToSheets };
  }
})(typeof window !== "undefined" ? window : globalThis);
