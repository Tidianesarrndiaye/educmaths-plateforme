/* ============================================================
   EducMaths — Modèle et utilitaires du lecteur dictée (façon YouTube)
   Gère les segments horodatés, la recherche avec surlignage sûr,
   la migration des anciens brouillons et la réconciliation SpeechRecognition.
   ============================================================ */

(function (global) {
  function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, "0");
  }

  function formatDuration(totalSeconds) {
    const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(secs / 3600);
    const minutes = Math.floor((secs % 3600) / 60);
    const remSeconds = secs % 60;
    if (hours > 0) {
      return `${hours}:${pad2(minutes)}:${pad2(remSeconds)}`;
    }
    return `${minutes}:${pad2(remSeconds)}`;
  }

  function formatClockTime(isoString) {
    if (!isoString) return "";
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return "";
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatSessionHeader(isoString) {
    if (!isoString) return "Aucune session active";
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return "Session de dictée";
    const day = pad2(d.getDate());
    const month = pad2(d.getMonth() + 1);
    const year = d.getFullYear();
    const hour = pad2(d.getHours());
    const min = pad2(d.getMinutes());
    return `Session du ${day}/${month}/${year} à ${hour}:${min}`;
  }

  function normalizeForSearch(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function defaultEscapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));
  }

  function highlightMatchHtml(text, query, escapeHtmlFn) {
    const esc = typeof escapeHtmlFn === "function" ? escapeHtmlFn : defaultEscapeHtml;
    const source = String(text ?? "");
    const normQuery = normalizeForSearch(query).trim();
    if (!normQuery) return esc(source);

    // Construit une correspondance caractère par caractère entre la chaîne normalisée
    // (sans accents, minuscules) et les indices exacts dans la chaîne source.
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

    if (!normSource) return esc(source);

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

    if (!ranges.length) return esc(source);

    let out = "";
    let cursor = 0;
    for (const [start, end] of ranges) {
      if (start > cursor) out += esc(source.slice(cursor, start));
      out += `<mark class="yt-transcript-mark">${esc(source.slice(start, end))}</mark>`;
      cursor = end;
    }
    if (cursor < source.length) out += esc(source.slice(cursor));
    return out;
  }

  function makeSegmentId(seq) {
    return `seg-${Date.now().toString(36)}-${seq}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function migrateDraftPayload(rawPayload) {
    if (!rawPayload || typeof rawPayload !== "object") {
      return {
        version: 2,
        sessionStartedAt: null,
        elapsedMs: 0,
        hasUninsertedChanges: false,
        segments: [],
      };
    }

    if (Array.isArray(rawPayload.segments)) {
      const cleaned = [];
      let seq = 1;
      for (const item of rawPayload.segments) {
        if (!item || typeof item !== "object") continue;
        const text = String(item.text || "").trim();
        if (!text) continue;
        const offsetSec = Math.max(0, Math.floor(Number(item.offsetSec) || 0));
        const createdAt = item.createdAt && !isNaN(Date.parse(item.createdAt))
          ? new Date(item.createdAt).toISOString()
          : new Date(rawPayload.savedAt || Date.now()).toISOString();
        cleaned.push({
          id: String(item.id || makeSegmentId(seq++)),
          offsetSec,
          createdAt,
          text,
          inserted: Boolean(item.inserted),
        });
      }
      const sessionStartedAt = rawPayload.sessionStartedAt && !isNaN(Date.parse(rawPayload.sessionStartedAt))
        ? new Date(rawPayload.sessionStartedAt).toISOString()
        : (cleaned[0] ? cleaned[0].createdAt : null);
      const elapsedMs = Math.max(0, Number(rawPayload.elapsedMs) || 0);
      const hasUninsertedChanges = cleaned.some((seg) => !seg.inserted) && rawPayload.hasUninsertedChanges !== false;
      return {
        version: 2,
        sessionStartedAt,
        elapsedMs,
        hasUninsertedChanges,
        segments: cleaned,
      };
    }

    // Rétrocompatibilité avec l'ancien format v1 : { text: "...", savedAt: ... }
    const legacyText = String(rawPayload.text || "").trim();
    if (!legacyText) {
      return {
        version: 2,
        sessionStartedAt: null,
        elapsedMs: 0,
        hasUninsertedChanges: false,
        segments: [],
      };
    }

    const baseIso = new Date(rawPayload.savedAt || Date.now()).toISOString();
    let parts = legacyText.split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);
    if (parts.length === 1) {
      parts = parts[0].split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
    }
    const segments = parts.map((part, index) => ({
      id: makeSegmentId(index + 1),
      offsetSec: 0,
      createdAt: baseIso,
      text: part,
      inserted: false,
    }));
    return {
      version: 2,
      sessionStartedAt: baseIso,
      elapsedMs: 0,
      hasUninsertedChanges: segments.length > 0,
      segments,
    };
  }

  function buildExportText(segments, options = {}) {
    const list = Array.isArray(segments) ? segments : [];
    const { selectedIds = null, includeTimestamps = false, onlyUninserted = false } = options;
    let chosen = list;
    if (selectedIds) {
      const idSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
      if (idSet.size > 0) {
        chosen = list.filter((seg) => idSet.has(seg.id));
      } else if (onlyUninserted) {
        chosen = list.filter((seg) => !seg.inserted);
      }
    } else if (onlyUninserted) {
      chosen = list.filter((seg) => !seg.inserted);
    }
    const clean = chosen.filter((seg) => seg && String(seg.text || "").trim());
    if (!clean.length) return "";
    if (!includeTimestamps) {
      return clean.map((seg) => String(seg.text).trim()).join("\n\n");
    }
    return clean
      .map((seg) => `- **[${formatDuration(seg.offsetSec)}]** ${String(seg.text).trim()}`)
      .join("\n");
  }

  function createSessionStore(initialPayload) {
    const state = migrateDraftPayload(initialPayload);
    let seqCounter = state.segments.length + 1;
    let runBaseIndex = state.segments.length;
    let runSlotMeta = new Map();
    const deletedIds = new Set();
    const editedTexts = new Map();
    const insertedIds = new Set(state.segments.filter((s) => s.inserted).map((s) => s.id));
    let interim = null;

    const ensureSessionStarted = (nowIso) => {
      if (!state.sessionStartedAt) {
        state.sessionStartedAt = nowIso || new Date().toISOString();
      }
    };

    return {
      getSegments() {
        return state.segments.slice();
      },
      getUninsertedSegments() {
        return state.segments.filter((seg) => !seg.inserted);
      },
      getInterim() {
        return interim ? { ...interim } : null;
      },
      getSessionStartedAt() {
        return state.sessionStartedAt;
      },
      getElapsedMs() {
        return state.elapsedMs;
      },
      setElapsedMs(ms) {
        const val = Math.max(0, Number(ms) || 0);
        if (val > state.elapsedMs) state.elapsedMs = val;
      },
      hasUninsertedChanges() {
        return state.hasUninsertedChanges && state.segments.length > 0;
      },
      beginRun(nowIso) {
        ensureSessionStarted(nowIso);
        runBaseIndex = state.segments.length;
        runSlotMeta = new Map();
        interim = null;
      },
      onResult(results, currentElapsedSec, nowIso) {
        const timestampIso = nowIso || new Date().toISOString();
        ensureSessionStarted(timestampIso);
        const elapsedSec = Math.max(0, Math.floor(Number(currentElapsedSec) || 0));
        if (elapsedSec * 1000 > state.elapsedMs) {
          state.elapsedMs = elapsedSec * 1000;
        }

        const runFinalSegments = [];
        let interimText = "";
        let interimOffset = elapsedSec;
        let hasInterim = false;

        const len = results && typeof results.length === "number" ? results.length : 0;
        for (let i = 0; i < len; i++) {
          const entry = results[i];
          const alt = entry && entry[0];
          const text = String((alt && alt.transcript) || "").trim();
          if (!text) continue;

          if (!runSlotMeta.has(i)) {
            runSlotMeta.set(i, {
              id: makeSegmentId(seqCounter++),
              offsetSec: elapsedSec,
              createdAt: timestampIso,
            });
          }
          const meta = runSlotMeta.get(i);
          if (deletedIds.has(meta.id)) continue;

          if (entry.isFinal) {
            runFinalSegments.push({
              id: meta.id,
              offsetSec: meta.offsetSec,
              createdAt: meta.createdAt,
              text: editedTexts.has(meta.id) ? editedTexts.get(meta.id) : text,
              inserted: insertedIds.has(meta.id),
            });
          } else {
            if (!hasInterim) {
              interimOffset = meta.offsetSec;
              hasInterim = true;
            }
            interimText += (interimText ? " " : "") + text;
          }
        }

        const prefix = state.segments.slice(0, runBaseIndex);
        const prevRunJson = JSON.stringify(state.segments.slice(runBaseIndex));
        const nextRunJson = JSON.stringify(runFinalSegments);
        if (prevRunJson !== nextRunJson) {
          state.segments = prefix.concat(runFinalSegments);
          if (runFinalSegments.some((s) => !s.inserted)) state.hasUninsertedChanges = true;
        }
        interim = interimText ? { offsetSec: interimOffset, text: interimText } : null;
      },
      flushInterimOnEnd(currentElapsedSec, nowIso) {
        const timestampIso = nowIso || new Date().toISOString();
        if (interim && interim.text && interim.text.trim()) {
          ensureSessionStarted(timestampIso);
          state.segments.push({
            id: makeSegmentId(seqCounter++),
            offsetSec: Math.max(0, Math.floor(Number(interim.offsetSec ?? currentElapsedSec) || 0)),
            createdAt: timestampIso,
            text: interim.text.trim(),
            inserted: false,
          });
          state.hasUninsertedChanges = true;
        }
        interim = null;
        runBaseIndex = state.segments.length;
        runSlotMeta = new Map();
      },
      updateSegmentText(id, newText) {
        const trimmed = String(newText || "").trim();
        if (!trimmed) return this.deleteSegment(id);
        const seg = state.segments.find((item) => item.id === id);
        if (!seg) return false;
        if (seg.text !== trimmed) {
          seg.text = trimmed;
          seg.inserted = false;
          editedTexts.set(id, trimmed);
          insertedIds.delete(id);
          state.hasUninsertedChanges = true;
        }
        return true;
      },
      deleteSegment(id) {
        const idx = state.segments.findIndex((item) => item.id === id);
        if (idx === -1) return false;
        state.segments.splice(idx, 1);
        deletedIds.add(id);
        editedTexts.delete(id);
        insertedIds.delete(id);
        if (idx < runBaseIndex) {
          runBaseIndex = Math.max(0, runBaseIndex - 1);
        }
        state.hasUninsertedChanges = state.segments.some((seg) => !seg.inserted);
        return true;
      },
      markSegmentsInserted(ids = null) {
        const idSet = ids == null ? null : (ids instanceof Set ? ids : new Set(ids));
        for (const seg of state.segments) {
          if (idSet === null || idSet.has(seg.id)) {
            seg.inserted = true;
            insertedIds.add(seg.id);
          }
        }
        state.hasUninsertedChanges = state.segments.some((seg) => !seg.inserted);
      },
      markInserted() {
        this.markSegmentsInserted(null);
      },
      addCommittedSegment(text, offsetSec, nowIso) {
        const raw = String(text || "").trim();
        if (!raw) return [];
        const timestampIso = nowIso || new Date().toISOString();
        ensureSessionStarted(timestampIso);
        const sec = Math.max(0, Math.floor(Number(offsetSec) || 0));
        if (sec * 1000 > state.elapsedMs) state.elapsedMs = sec * 1000;
        const lines = raw.split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);
        const added = [];
        for (const line of lines) {
          const seg = {
            id: makeSegmentId(seqCounter++),
            offsetSec: sec,
            createdAt: timestampIso,
            text: line,
            inserted: false,
          };
          state.segments.push(seg);
          added.push(seg);
        }
        if (added.length) state.hasUninsertedChanges = true;
        runBaseIndex = state.segments.length;
        runSlotMeta = new Map();
        return added;
      },
      clear() {
        state.sessionStartedAt = null;
        state.elapsedMs = 0;
        state.hasUninsertedChanges = false;
        state.segments = [];
        runBaseIndex = 0;
        runSlotMeta = new Map();
        deletedIds.clear();
        editedTexts.clear();
        insertedIds.clear();
        interim = null;
      },
      toPersistedObject(savedAt = Date.now()) {
        return {
          version: 2,
          sessionStartedAt: state.sessionStartedAt,
          elapsedMs: state.elapsedMs,
          hasUninsertedChanges: state.hasUninsertedChanges,
          segments: state.segments.map((seg) => ({ ...seg })),
          savedAt,
        };
      },
    };
  }

  function downsampleTo16k(float32Samples, inputSampleRate) {
    const targetRate = 16000;
    if (!inputSampleRate || inputSampleRate === targetRate) {
      return float32Samples instanceof Float32Array ? float32Samples : new Float32Array(float32Samples);
    }
    const ratio = inputSampleRate / targetRate;
    const outLength = Math.max(1, Math.round(float32Samples.length / ratio));
    const output = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = float32Samples[idx] || 0;
      const s1 = idx + 1 < float32Samples.length ? float32Samples[idx + 1] : s0;
      output[i] = s0 + (s1 - s0) * frac;
    }
    return output;
  }

  function encodeWavFromPcm16(float32Samples, sampleRate = 16000) {
    const len = float32Samples.length;
    const buffer = new ArrayBuffer(44 + len * 2);
    const view = new DataView(buffer);
    const writeString = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeString(0, "RIFF");
    view.setUint32(4, 36 + len * 2, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, len * 2, true);

    let offset = 44;
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, float32Samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
    return buffer;
  }

  function computePcmRms(float32Samples) {
    if (!float32Samples || !float32Samples.length) return 0;
    let sumSq = 0;
    for (let i = 0; i < float32Samples.length; i++) {
      const v = float32Samples[i];
      sumSq += v * v;
    }
    return Math.sqrt(sumSq / float32Samples.length);
  }

  async function prepareAudioChunk(blob) {
    if (!blob) return { wavBlob: null, rms: null };
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return { wavBlob: blob, rms: null };
    const ctx = new AudioCtx();
    try {
      const arrayBuffer = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      const channels = decoded.numberOfChannels || 1;
      const frames = decoded.length;
      const mono = new Float32Array(frames);
      for (let c = 0; c < channels; c++) {
        const ch = decoded.getChannelData(c);
        for (let i = 0; i < frames; i++) mono[i] += ch[i] / channels;
      }
      const resampled = downsampleTo16k(mono, decoded.sampleRate);
      const rms = computePcmRms(resampled);
      const wavBuffer = encodeWavFromPcm16(resampled, 16000);
      return { wavBlob: new Blob([wavBuffer], { type: "audio/wav" }), rms };
    } catch (_) {
      return { wavBlob: blob, rms: null };
    } finally {
      try { await ctx.close(); } catch (_) { /* ignore */ }
    }
  }

  async function blobToWavBlob(blob) {
    const { wavBlob } = await prepareAudioChunk(blob);
    return wavBlob;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const idx = result.indexOf(",");
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error("Lecture audio impossible"));
      reader.readAsDataURL(blob);
    });
  }

  global.EM_DICTATION = {
    formatDuration,
    formatClockTime,
    formatSessionHeader,
    normalizeForSearch,
    highlightMatchHtml,
    migrateDraftPayload,
    buildExportText,
    createSessionStore,
    downsampleTo16k,
    encodeWavFromPcm16,
    computePcmRms,
    prepareAudioChunk,
    blobToWavBlob,
    blobToBase64,
  };
})(window);
