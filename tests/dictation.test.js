const { fs, assert, loadScript } = require('./helpers');

async function run() {
  const common = loadScript('js/common.js').window;
  // Lecteur dictée (façon YouTube) : horodatage, migration v1->v2, réconciliation SpeechRecognition, recherche et export
  const dictCtx = loadScript('js/dictation-transcript.js').window.EM_DICTATION;
  assert.equal(dictCtx.formatDuration(0), '0:00');
  assert.equal(dictCtx.formatDuration(5), '0:05');
  assert.equal(dictCtx.formatDuration(281), '4:41');
  assert.equal(dictCtx.formatDuration(3725), '1:02:05');

  const migrated = dictCtx.migrateDraftPayload({
    text: 'Première phrase. Deuxième phrase.',
    savedAt: 1700000000000,
  });
  assert.equal(migrated.version, 2);
  assert.equal(migrated.hasUninsertedChanges, true);
  assert.deepStrictEqual(Array.from(migrated.segments.map((s) => s.text)), ['Première phrase.', 'Deuxième phrase.']);
  assert.equal(migrated.segments[0].offsetSec, 0);

  const store = dictCtx.createSessionStore(null);
  store.beginRun('2026-12-14T10:00:00.000Z');
  const srResult = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
  // Résultat provisoire à 12s
  store.onResult([srResult('Théorème de', false)], 12, '2026-12-14T10:00:12.000Z');
  assert.equal(store.getSegments().length, 0);
  assert.equal(store.getInterim().text, 'Théorème de');
  assert.equal(store.getInterim().offsetSec, 12);
  // Validation finale à 18s (le chrono initial 12s de ce slot est conservé) + nouvelle phrase provisoire
  store.onResult(
    [srResult('Théorème de convergence monotone.', true), srResult('Soit une suite', false)],
    18,
    '2026-12-14T10:00:18.000Z'
  );
  assert.equal(store.getSegments().length, 1);
  assert.equal(store.getSegments()[0].offsetSec, 12);
  // Ré-émission par Chrome du résultat déjà finalisé : aucun doublon
  store.onResult(
    [srResult('Théorème de convergence monotone.', true), srResult('Soit une suite croissante', false)],
    22,
    '2026-12-14T10:00:22.000Z'
  );
  assert.equal(store.getSegments().length, 1);
  // Coupure onend : le provisoire en cours est validé sans perte
  store.flushInterimOnEnd(23, '2026-12-14T10:00:23.000Z');
  assert.equal(store.getSegments().length, 2);
  assert.equal(store.getSegments()[1].text, 'Soit une suite croissante');
  assert.equal(store.getSegments()[1].offsetSec, 18);
  // Reprise après coupure : les segments existants restent intacts et les nouveaux s'ajoutent après
  store.beginRun('2026-12-14T10:00:25.000Z');
  store.onResult([srResult('Et majorée.', true)], 28, '2026-12-14T10:00:28.000Z');
  assert.equal(store.getSegments().length, 3);
  const seg0Id = store.getSegments()[0].id;
  const seg1Id = store.getSegments()[1].id;
  const seg2Id = store.getSegments()[2].id;
  assert.equal(store.updateSegmentText(seg0Id, 'Théorème de convergence monotone (corrigé).'), true);
  assert.equal(store.deleteSegment(seg1Id), true);
  assert.deepStrictEqual(
    Array.from(store.getSegments().map((s) => s.text)),
    ['Théorème de convergence monotone (corrigé).', 'Et majorée.']
  );

  // Recherche insensible aux accents + protection XSS
  assert.equal(
    dictCtx.highlightMatchHtml('Théorème de convergence', 'theoreme', common.EM_COMMON.escapeHtml),
    '<mark class="yt-transcript-mark">Théorème</mark> de convergence'
  );
  const xssHighlight = dictCtx.highlightMatchHtml(
    '<img src=x onerror=alert(1)> test',
    '<img',
    common.EM_COMMON.escapeHtml
  );
  assert.doesNotMatch(xssHighlight, /<img/);
  assert.match(xssHighlight, /^<mark class="yt-transcript-mark">&lt;img<\/mark>/);

  // Export complet vs sélection, avec et sans horodatages
  const exportSegs = store.getSegments();
  assert.equal(
    dictCtx.buildExportText(exportSegs, { includeTimestamps: false }),
    'Théorème de convergence monotone (corrigé).\n\nEt majorée.'
  );
  assert.equal(
    dictCtx.buildExportText(exportSegs, { selectedIds: new Set([seg2Id]), includeTimestamps: true }),
    '- **[0:28]** Et majorée.'
  );


  // Édition pendant un run actif : la ré-émission onResult ne doit pas écraser la correction manuelle
  const liveStore = dictCtx.createSessionStore(null);
  liveStore.beginRun('2026-12-14T11:00:00.000Z');
  liveStore.onResult([srResult('Phrase brute erronée.', true)], 5, '2026-12-14T11:00:05.000Z');
  const liveSeg0Id = liveStore.getSegments()[0].id;
  assert.equal(liveStore.updateSegmentText(liveSeg0Id, 'Phrase corrigée en direct.'), true);
  liveStore.onResult(
    [srResult('Phrase brute erronée.', true), srResult('Deuxième phrase.', true)],
    10,
    '2026-12-14T11:00:10.000Z'
  );
  assert.deepStrictEqual(
    Array.from(liveStore.getSegments().map((s) => s.text)),
    ['Phrase corrigée en direct.', 'Deuxième phrase.']
  );

  // Insertion incrémentale sans doublons : onlyUninserted n'exporte que les nouveaux passages
  const liveSeg1Id = liveStore.getSegments()[1].id;
  liveStore.markSegmentsInserted([liveSeg0Id, liveSeg1Id]);
  assert.equal(liveStore.hasUninsertedChanges(), false);
  assert.equal(dictCtx.buildExportText(liveStore.getSegments(), { onlyUninserted: true }), '');
  liveStore.onResult(
    [srResult('Phrase brute erronée.', true), srResult('Deuxième phrase.', true), srResult('Troisième phrase ajoutée.', true)],
    16,
    '2026-12-14T11:00:16.000Z'
  );
  assert.equal(liveStore.hasUninsertedChanges(), true);
  assert.equal(
    dictCtx.buildExportText(liveStore.getSegments(), { onlyUninserted: true }),
    'Troisième phrase ajoutée.'
  );
  // Une sélection explicite permet tout de même de réinsérer un passage déjà inséré
  assert.equal(
    dictCtx.buildExportText(liveStore.getSegments(), { selectedIds: new Set([liveSeg0Id]), onlyUninserted: true }),
    'Phrase corrigée en direct.'
  );

  // Encodage WAV PCM 16 kHz mono + ajout direct de segments IA
  const wavBuf = dictCtx.encodeWavFromPcm16(new Float32Array([0, 0.5, -0.5]), 16000);
  const wavBytes = new Uint8Array(wavBuf);
  assert.equal(wavBuf.byteLength, 44 + 3 * 2);
  assert.equal(String.fromCharCode(...wavBytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wavBytes.slice(8, 12)), 'WAVE');
  const aiAdded = liveStore.addCommittedSegment('ln(x + 2) * 45\nax + b', 42, '2026-12-14T11:00:42.000Z');
  assert.equal(aiAdded.length, 2);
  assert.equal(aiAdded[0].offsetSec, 42);
  assert.equal(aiAdded[1].text, 'ax + b');

  // Transcription audio Gemini (inlineData) et NVIDIA NIM (/api/nvidia/audio multipart)
  let geminiAudioReq = null;
  const geminiAudioCtx = loadScript('js/ai-gemini.js', {
    EM_DB: {
      getSetting: async (key, fallback = null) => (key === 'gemini_api_key' ? 'AIza-test' : fallback),
      setSetting: async () => {},
    },
    fetch: async (_url, opts) => {
      geminiAudioReq = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'ln(x + 2) * 45' }] } }] }),
      };
    },
  }).window.EM_GEMINI;
  const geminiTr = await geminiAudioCtx.transcribeAudio({ base64: 'UklGRg==', mimeType: 'audio/wav', language: 'fr-FR' });
  assert.equal(geminiTr.text, 'ln(x + 2) * 45');
  assert.equal(geminiAudioReq.contents[0].parts[0].inlineData.mimeType, 'audio/wav');
  assert.equal(geminiAudioReq.contents[0].parts[0].inlineData.data, 'UklGRg==');

  let nvidiaAudioFetch = null;
  const nvidiaAudioCtx = loadScript('js/ai-nvidia.js', {
    EM_DB: {
      getSetting: async (key, fallback = null) => (key === 'nvidia_api_key' ? 'nvapi-test' : fallback),
      setSetting: async () => {},
    },
    fetch: async (url, opts) => {
      nvidiaAudioFetch = { url, opts, body: JSON.parse(opts.body) };
      return { ok: true, json: async () => ({ text: 'fonction linéaire ax + b' }) };
    },
  }).window.EM_NVIDIA;
  const nvidiaTr = await nvidiaAudioCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
  assert.equal(nvidiaTr.text, 'fonction linéaire ax + b');
  assert.equal(nvidiaAudioFetch.url, '/api/nvidia/audio');
  assert.equal(nvidiaAudioFetch.opts.headers.authorization, 'Bearer nvapi-test');
  assert.equal(nvidiaAudioFetch.body.model, 'openai/whisper-large-v3');
  assert.equal(nvidiaAudioFetch.body.language, 'fr-FR');
  assert.equal(nvidiaAudioFetch.body.audioBase64, 'UklGRg==');

  // Détection de niveau RMS (silence vs parole)
  assert.equal(dictCtx.computePcmRms(new Float32Array([0, 0, 0, 0])), 0);
  assert.ok(dictCtx.computePcmRms(new Float32Array([0.2, -0.2, 0.2, -0.2])) > 0.1);


  // Gemini Live Transcribe : PCM 16 kHz streaming + store interim/final + client WebSocket
  const dictLiveCtx = loadScript('js/dictation-transcript.js').window.EM_DICTATION;
  const src48k = new Float32Array(480);
  for (let i = 0; i < src48k.length; i++) src48k[i] = i % 2 === 0 ? 0.25 : -0.25;
  const pcmPacket = dictLiveCtx.float32ToPcm16Base64(src48k, 48000);
  assert.equal(pcmPacket.sampleCount, 160);
  assert.ok(pcmPacket.rms > 0.05);
  assert.equal(Buffer.from(pcmPacket.base64, 'base64').length, 320);

  const liveStreamStore = dictLiveCtx.createSessionStore(null);
  const firstInterim = liveStreamStore.setInterim('Voici une phrase', 14, '2026-12-15T08:35:00.000Z');
  assert.equal(firstInterim.offsetSec, 14);
  const updatedInterim = liveStreamStore.setInterim('Voici une phrase complète', 17, '2026-12-15T08:35:03.000Z');
  assert.equal(updatedInterim.offsetSec, 14);
  const committedLive = liveStreamStore.commitLiveFinal('Voici une phrase complète.', 18, '2026-12-15T08:35:04.000Z');
  assert.equal(committedLive.length, 1);
  assert.equal(committedLive[0].offsetSec, 14);
  assert.equal(liveStreamStore.getInterim(), null);

  const cloneJson = (v) => JSON.parse(JSON.stringify(v));
  const liveGeminiCtx = loadScript('js/ai-gemini.js', {
    EM_DB: {
      getSetting: async (key, fallback = null) => (key === 'gemini_api_key' ? 'AIza-live-test' : fallback),
    },
  }).window.EM_GEMINI;

  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveTranscribeSetupMessage({ model: 'gemini-transcribe-live-1', mode: 'verbatim' })),
    {
      setup: {
        model: 'models/gemini-transcribe-live-1',
        generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: { mode: 'verbatim' },
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
            endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
            prefixPaddingMs: 300,
            silenceDurationMs: 600,
          },
        },
      },
    }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveTranscribeSetupMessage({ model: 'gemini-transcribe-live-1', mode: 'smart', includeVadConfig: false })),
    {
      setup: {
        model: 'models/gemini-transcribe-live-1',
        generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: { mode: 'smart' },
      },
    }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveAudioChunkMessage('AAAA', 16000)),
    { realtimeInput: { audio: { data: 'AAAA', mimeType: 'audio/pcm;rate=16000' } } }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.buildLiveAudioStreamEndMessage()),
    { realtimeInput: { audioStreamEnd: true } }
  );
  assert.deepStrictEqual(cloneJson(liveGeminiCtx.parseLiveTranscribeMessage({ setupComplete: {} })), { type: 'setupComplete' });
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.parseLiveTranscribeMessage(JSON.stringify({
      serverContent: { interimInputTranscription: { text: 'bonjour' }, inputTranscription: { text: 'Bonjour.' }, turnComplete: true },
    }))),
    { type: 'content', interimText: 'bonjour', finalText: 'Bonjour.', modelText: '', turnComplete: true }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.parseLiveTranscribeMessage({
      serverContent: { modelTurn: { parts: [{ thought: true, text: 'x' }, { text: 'fallback' }] }, turnComplete: false },
    })),
    { type: 'content', interimText: '', finalText: '', modelText: 'fallback', turnComplete: false }
  );
  assert.deepStrictEqual(
    cloneJson(liveGeminiCtx.parseLiveTranscribeMessage({ goAway: { timeLeft: '45s' } })),
    { type: 'goAway', timeLeft: '45s' }
  );

  const liveEvents = [];
  let createdWs = null;
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      createdWs = this;
    }
    send(msg) { this.sent.push(JSON.parse(msg)); }
    close(code = 1000, reason = '') {
      this.readyState = 3;
      this.onclose?.({ code, reason });
    }
  }
  const liveSessionCtrl = await liveGeminiCtx.openLiveTranscribeSession({
    WebSocketImpl: FakeWebSocket,
    onSetupComplete: (info) => liveEvents.push({ type: 'setup', info }),
    onInterim: (text) => liveEvents.push({ type: 'interim', text }),
    onFinal: (text, parsed) => liveEvents.push({ type: 'final', text, turnComplete: parsed.turnComplete }),
    onGoAway: (info) => liveEvents.push({ type: 'goAway', info }),
    onError: (err) => liveEvents.push({ type: 'error', msg: err.message }),
    onClose: (info) => liveEvents.push({ type: 'close', info }),
  });
  assert.ok(createdWs.url.includes('v1beta.GenerativeService.BidiGenerateContent?key=AIza-live-test'));
  assert.equal(liveSessionCtrl.isReady(), false);
  // Paquet envoyé avant setupComplete -> mis en file puis vidé après setupComplete
  liveSessionCtrl.sendPcmBase64('PREBUF==', 16000);
  createdWs.readyState = 1;
  createdWs.onopen();
  assert.equal(createdWs.sent[0].setup.model, 'models/gemini-transcribe-live-1');
  await createdWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  assert.equal(liveSessionCtrl.isReady(), true);
  assert.equal(createdWs.sent[1].realtimeInput.audio.data, 'PREBUF==');
  await createdWs.onmessage({ data: { text: async () => JSON.stringify({ serverContent: { interimInputTranscription: { text: 'intégrale de' } } }) } });
  await createdWs.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: 'Intégrale de Riemann.' }, turnComplete: true } }) });
  await createdWs.onmessage({ data: JSON.stringify({ goAway: { timeLeft: '30s' } }) });
  assert.equal(liveSessionCtrl.sendAudioStreamEnd(), true);
  assert.equal(createdWs.sent.at(-1).realtimeInput.audioStreamEnd, true);
  liveSessionCtrl.close();
  assert.equal(liveEvents.some((e) => e.type === 'setup'), true);
  assert.equal(liveEvents.some((e) => e.type === 'interim' && e.text === 'intégrale de'), true);
  assert.equal(liveEvents.some((e) => e.type === 'final' && e.text === 'Intégrale de Riemann.' && e.turnComplete), true);
  assert.equal(liveEvents.some((e) => e.type === 'goAway' && e.info.timeLeft === '30s'), true);

  // Déduplication du flux cumulatif Gemini Live (extractLiveDelta)
  const ev1 = 'Bismillah, testons ce modèle qui semble être vraiment très bon.';
  const ev2 = `${ev1} Ah oui, et en plus c'est live, vite fait. Waw, vraiment, si le prof utilise ça, vraiment, on ne peut pas avoir mieux.`;
  const ev3 = `${ev2} Mais regarde, il fait tout très correctement et waw.`;
  assert.deepStrictEqual(cloneJson(dictLiveCtx.extractLiveDelta('', ev1)), { delta: ev1, matchedPrefix: false });
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(ev1, ev2)),
    { delta: "Ah oui, et en plus c'est live, vite fait. Waw, vraiment, si le prof utilise ça, vraiment, on ne peut pas avoir mieux.", matchedPrefix: true }
  );
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(ev2, ev3)),
    { delta: 'Mais regarde, il fait tout très correctement et waw.', matchedPrefix: true }
  );
  // Retouche smart (casse/ponctuation) sur le préfixe validé
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta('Bismillah testons ce modele tres bon.', 'Bismillah, testons ce modèle très bon ! Suite du cours.')),
    { delta: 'Suite du cours.', matchedPrefix: true }
  );
  // Événement identique ou plus court -> delta vide
  assert.deepStrictEqual(cloneJson(dictLiveCtx.extractLiveDelta(ev1, ev1)), { delta: '', matchedPrefix: true });
  assert.deepStrictEqual(cloneJson(dictLiveCtx.extractLiveDelta(ev1, 'Bismillah, testons ce modèle')), { delta: '', matchedPrefix: true });
  // Flux non-cumulatif (delta uniquement) -> texte conservé intégralement
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(ev1, 'Maintenant passons au théorème suivant.')),
    { delta: 'Maintenant passons au théorème suivant.', matchedPrefix: false }
  );

  // Clôture de session ("⏹ Arrêter") : état ended persistant et réinitialisable
  const stopStore = dictLiveCtx.createSessionStore(null);
  assert.equal(stopStore.isEnded(), false);
  stopStore.addCommittedSegment('Premier théorème.', 5, '2026-12-15T09:05:00.000Z');
  stopStore.markEnded();
  assert.equal(stopStore.isEnded(), true);
  assert.equal(stopStore.getSegments().length, 1);
  const restoredEnded = dictLiveCtx.createSessionStore(cloneJson(stopStore.toPersistedObject()));
  assert.equal(restoredEnded.isEnded(), true);
  assert.equal(restoredEnded.getSegments().length, 1);
  restoredEnded.clear();
  assert.equal(restoredEnded.isEnded(), false);
  assert.equal(restoredEnded.getSegments().length, 0);

  // Un chunk IA ou une trame Live tardive après "⏹ Arrêter" ne doit PAS rouvrir la session
  // (sinon les boutons "Reprendre" et "Arrêter" réapparaissent après l'insertion).
  const lateStore = dictLiveCtx.createSessionStore(null);
  lateStore.addCommittedSegment('Segment initial.', 5, '2026-12-23T09:00:00.000Z');
  lateStore.markEnded();
  assert.equal(lateStore.isEnded(), true);
  lateStore.addCommittedSegment('Chunk tardif final.', 10, '2026-12-23T09:00:10.000Z');
  assert.equal(lateStore.isEnded(), true, 'addCommittedSegment ne doit pas rouvrir une session terminée');
  lateStore.upsertLiveSegment(null, 'Trame live tardive.', 12, '2026-12-23T09:00:12.000Z');
  assert.equal(lateStore.isEnded(), true, 'upsertLiveSegment ne doit pas rouvrir une session terminée');
  lateStore.markSegmentsInserted(null);
  assert.equal(lateStore.isEnded(), true, 'markSegmentsInserted doit préserver l’état terminé');
  lateStore.beginRun('2026-12-23T09:01:00.000Z');
  assert.equal(lateStore.isEnded(), false, 'beginRun doit réouvrir la session pour une nouvelle dictée');

  // Rétrogradation Gemini Live (classification des coupures WebSocket + sélection du secours)
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1008, 'Resource exhausted: 429 rate limit'), 'quota');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1008, 'Session closed due to client inactivity.'), 'inactivity');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1011, '503 High demand overloaded'), 'overloaded');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1008, 'Model not found'), 'unavailable');
  assert.equal(liveGeminiCtx.classifyLiveCloseReason(1006, ''), 'transient');
  assert.equal(
    liveGeminiCtx.pickNextLiveFallbackModel('gemini-transcribe-live-1', []),
    'gemini-3.5-transcribe-live'
  );
  assert.equal(
    liveGeminiCtx.pickNextLiveFallbackModel('gemini-3.5-transcribe-live', ['gemini-transcribe-live-1']),
    null
  );
  assert.equal(
    liveGeminiCtx.pickNextLiveFallbackModel('gemini-3.5-transcribe-live', []),
    'gemini-transcribe-live-1'
  );

  // Batch de réglages : setSettings doit regrouper les clés en un seul DB.batch (un seul POST /api/state)
  {
    const batchCalls = [];
    const batchCtx = loadScript('js/db.js', {
      fetch: async () => ({ ok: false }),
    }).window;
    batchCtx.EM_DB.DB.batch = async (changes) => {
      batchCalls.push(cloneJson(changes));
    };
    await batchCtx.EM_DB.setSettings({
      ai_provider: 'gemini',
      gemini_model: 'gemini-flash-lite-latest',
      gemini_heavy_model: 'gemini-3.6-flash',
    });
    assert.equal(batchCalls.length, 1);
    assert.deepStrictEqual(batchCalls[0], [
      { store: 'settings', value: { key: 'ai_provider', value: 'gemini' } },
      { store: 'settings', value: { key: 'gemini_model', value: 'gemini-flash-lite-latest' } },
      { store: 'settings', value: { key: 'gemini_heavy_model', value: 'gemini-3.6-flash' } },
    ]);
    const assistantSrc = fs.readFileSync('js/app-assistant.js', 'utf8');
    assert.match(assistantSrc, /await EM_DB\.setSettings\(entries\)/);
    assert.doesNotMatch(assistantSrc, /for \(const m of all\) await EM_DB\.DB\.delete\("chat"/);
  }

  // Protection contre l'effacement de segments sur onResult (SpeechRecognition monotone)
  {
    const srItem = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
    const monoStore = dictLiveCtx.createSessionStore(null);
    monoStore.beginRun('2026-12-15T14:45:00.000Z');
    monoStore.onResult([srItem('Première phrase validée.', true)], 4, '2026-12-15T14:45:04.000Z');
    assert.deepStrictEqual(Array.from(monoStore.getSegments().map((s) => s.text)), ['Première phrase validée.']);
    // Cas 1 : le navigateur rebascule le slot 0 en provisoire (isFinal: false)
    monoStore.onResult([srItem('Nouveau vocal instantané', false)], 8, '2026-12-15T14:45:08.000Z');
    assert.deepStrictEqual(Array.from(monoStore.getSegments().map((s) => s.text)), ['Première phrase validée.']);
    assert.equal(monoStore.getInterim().text, 'Nouveau vocal instantané');
    // Cas 2 : le navigateur raccourcit ou réinitialise e.results avant finalisation du nouveau vocal
    monoStore.onResult([srItem('Nouveau vocal instantané terminé.', true)], 11, '2026-12-15T14:45:11.000Z');
    assert.deepStrictEqual(
      Array.from(monoStore.getSegments().map((s) => s.text)),
      ['Première phrase validée.', 'Nouveau vocal instantané terminé.']
    );
  }

  // Ancrage par suffixe extractLiveDelta quand le mode smart reformule plusieurs mots en amont
  assert.deepStrictEqual(
    cloneJson(dictLiveCtx.extractLiveDelta(
      'Donc on commence par poser le système matriciel et calculer son déterminant exact.',
      'Nous allons donc poser dabord ce système matriciel et calculer son déterminant exact. Ensuite on diagonalise la matrice.'
    )),
    { delta: 'Ensuite on diagonalise la matrice.', matchedPrefix: true }
  );

  // Tampon WebSocket pré-setupComplete >= 30 trames (évite les trous audio au démarrage)
  {
    let bufWs = null;
    class BufferedWs {
      constructor(url) { this.url = url; this.readyState = 0; this.sent = []; bufWs = this; }
      send(msg) { this.sent.push(JSON.parse(msg)); }
      close(code = 1000, reason = '') { this.readyState = 3; this.onclose?.({ code, reason }); }
    }
    const ctrl = await liveGeminiCtx.openLiveTranscribeSession({ WebSocketImpl: BufferedWs });
    for (let i = 0; i < 30; i++) {
      ctrl.sendPcmBase64(`PKT${i}==`, 16000);
    }
    bufWs.readyState = 1;
    bufWs.onopen();
    await bufWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
    // 1 setup + 30 paquets PCM envoyés sans perte
    assert.equal(bufWs.sent.length, 31);
    assert.equal(bufWs.sent[1].realtimeInput.audio.data, 'PKT0==');
    assert.equal(bufWs.sent[30].realtimeInput.audio.data, 'PKT29==');
    ctrl.close();
  }

  // Bloc global unique Gemini Live (mergeLiveTranscriptText + upsertLiveSegment + anti-modelTurn)
  {
    const g1 = 'Bismillah testons ce modèle très performant pour le cours d analyse numérique.';
    const g2 = 'Bismillah, testons ce modèle très performant pour le cours d’analyse numérique. Ensuite on étudie la convergence.';
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText(g1, g2)),
      { text: g2, mode: 'replace' }
    );
    // Recouvrement lexical > 60 % même si le début a été fortement reformulé
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText(
        'Aujourd hui nous allons etudier les equations differentielles lineaires du second ordre.',
        'Aujourd’hui on va étudier ces équations différentielles linéaires d ordre deux. Et voici le théorème.'
      )),
      {
        text: 'Aujourd’hui on va étudier ces équations différentielles linéaires d ordre deux. Et voici le théorème.',
        mode: 'replace',
      }
    );
    // Auto-correction sur place ("3" -> "des proies", correction plus courte, phrase courte)
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Il y a 3 dans la forêt', 'Il y a des proies dans la forêt')),
      { text: 'Il y a des proies dans la forêt', mode: 'replace' }
    );
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Il y a trois quatre dans la forêt', 'Il y a proies dans la forêt')),
      { text: 'Il y a proies dans la forêt', mode: 'replace' }
    );
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Les 3', 'Les proies')),
      { text: 'Les proies', mode: 'replace' }
    );
    // Trame plus courte obsolète conservée intacte
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText(g2, g1)),
      { text: g2, mode: 'keep' }
    );
    // Flux purement incrémental sans recouvrement -> concaténation propre
    assert.deepStrictEqual(
      cloneJson(dictLiveCtx.mergeLiveTranscriptText('Première partie.', 'Deuxième partie.')),
      { text: 'Première partie. Deuxième partie.', mode: 'append' }
    );

    const globalStore = dictLiveCtx.createSessionStore(null);
    const s1 = globalStore.upsertLiveSegment(null, g1, 3, '2026-12-15T14:50:00.000Z');
    const s2 = globalStore.upsertLiveSegment(s1.id, g2, 19, '2026-12-15T14:50:19.000Z');
    assert.equal(s2.id, s1.id);
    assert.equal(globalStore.getSegments().length, 1);
    assert.equal(globalStore.getSegments()[0].offsetSec, 3);
    assert.equal(globalStore.getSegments()[0].text, g2);

    // Une session ayant déjà émis inputTranscription ignore modelTurn en double
    let dedupWs = null;
    const seenFinals = [];
    class DedupWs {
      constructor(url) { this.url = url; this.readyState = 1; dedupWs = this; }
      send() {}
      close() { this.readyState = 3; }
    }
    const dedupCtrl = await liveGeminiCtx.openLiveTranscribeSession({
      WebSocketImpl: DedupWs,
      onFinal: (t) => { if (t) seenFinals.push(t); },
    });
    dedupWs.onopen();
    await dedupWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
    await dedupWs.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: 'Phrase officielle.' }, turnComplete: false } }) });
    await dedupWs.onmessage({ data: JSON.stringify({ serverContent: { modelTurn: { parts: [{ text: 'Phrase officielle.' }] }, turnComplete: true } }) });
    assert.deepStrictEqual(seenFinals, ['Phrase officielle.']);
    dedupCtrl.close();

    // Traitement strictement ordonné des trames Blob asynchrones (1 lente puis 2 rapide)
    let orderWs = null;
    const orderedEvents = [];
    class OrderedWs {
      constructor(url) { this.url = url; this.readyState = 1; orderWs = this; }
      send() {}
      close() { this.readyState = 3; }
    }
    const orderCtrl = await liveGeminiCtx.openLiveTranscribeSession({
      WebSocketImpl: OrderedWs,
      onFinal: (t) => { if (t) orderedEvents.push(t); },
    });
    orderWs.onopen();
    await orderWs.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
    const p1 = orderWs.onmessage({
      data: {
        text: () => new Promise((resolve) => setTimeout(
          () => resolve(JSON.stringify({ serverContent: { inputTranscription: { text: '1-premier' } } })),
          20
        )),
      },
    });
    const p2 = orderWs.onmessage({
      data: {
        text: async () => JSON.stringify({ serverContent: { inputTranscription: { text: '2-second' } } }),
      },
    });
    await Promise.all([p1, p2]);
    assert.deepStrictEqual(orderedEvents, ['1-premier', '2-second']);
    orderCtrl.close();

    // Capture micro : echoCancellation et noiseSuppression désactivés pour ne pas couper les cours
    const enginesSrc = fs.readFileSync('js/cours-dictation-engines.js', 'utf8');
    assert.match(enginesSrc, /echoCancellation:\s*false,\s*noiseSuppression:\s*false,\s*autoGainControl:\s*true/);
  }

  // NVIDIA ASR : reprise sur 502 (réveil worker NVCF) et bascule auto vers nvidia/canary-1b-asr
  {
    const nvidiaAsrCalls = [];
    let nextNvidiaResponses = [];
    const nvidiaFallbackCtx = loadScript('js/ai-nvidia.js', {
      setTimeout: (fn) => { fn(); return 0; },
      EM_COMMON: { toast() {} },
      EM_DB: {
        getSetting: async (key, fallback = null) => (key === 'nvidia_api_key' ? 'nvapi-fb' : fallback),
        setSetting: async () => {},
      },
      fetch: async (_url, opts) => {
        const body = JSON.parse(opts.body);
        nvidiaAsrCalls.push(body.model);
        const next = nextNvidiaResponses.length ? nextNvidiaResponses.shift() : { status: 200, text: `ok:${body.model}` };
        if (next.status !== 200) {
          return {
            ok: false,
            status: next.status,
            text: async () => JSON.stringify({ error: { message: next.detail || `Err ${next.status}` } }),
          };
        }
        return { ok: true, json: async () => ({ text: next.text }) };
      },
    }).window.EM_NVIDIA;

    // 1) 502 ("failed to establish link to worker") -> 1 retry réussi sur openai/whisper-large-v3
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [
      { status: 502, detail: 'reason:"failed to establish link to worker"' },
      { status: 200, text: 'reprise OK' },
    ];
    const retryOk = await nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
    assert.equal(retryOk.text, 'reprise OK');
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3', 'openai/whisper-large-v3']);

    // 2) Double 502 sur openai/whisper-large-v3 -> bascule auto sur nvidia/canary-1b-asr
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [
      { status: 502, detail: 'failed to establish link to worker' },
      { status: 502, detail: 'failed to establish link to worker' },
      { status: 200, text: 'via canary' },
    ];
    const fallbackOk = await nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
    assert.equal(fallbackOk.text, 'via canary');
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3', 'openai/whisper-large-v3', 'nvidia/canary-1b-asr']);

    // 3) 429 sur openai/whisper-large-v3 -> bascule immédiate sur nvidia/canary-1b-asr sans retry
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [
      { status: 429, detail: 'rate limit' },
      { status: 200, text: 'canary direct' },
    ];
    const after429 = await nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==', language: 'fr-FR' });
    assert.equal(after429.text, 'canary direct');
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3', 'nvidia/canary-1b-asr']);

    // 4) 401 / 501 -> échec immédiat sans retry ni bascule
    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [{ status: 401, detail: 'invalid key' }];
    await assert.rejects(() => nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==' }), /clé API NVIDIA/i);
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3']);

    nvidiaAsrCalls.length = 0;
    nextNvidiaResponses = [{ status: 501, detail: 'nvidia-riva-client absent' }];
    await assert.rejects(() => nvidiaFallbackCtx.transcribeAudio({ base64: 'UklGRg==' }), /nvidia-riva-client/);
    assert.deepStrictEqual(nvidiaAsrCalls, ['openai/whisper-large-v3']);
  }

  // Non-régression modularisation : stopAiAudioRecording() et stopGeminiLiveRecording()
  // doivent pouvoir programmer et annuler stopFallbackTimer sans ReferenceError (sinon
  // l'interface reste bloquée sur "Finalisation de l'audio…" et le chrono continue de tourner).
  {
    let isRecording = false;
    let recordingShouldContinue = false;
    let recordingEngineMode = 'gemini';
    let stopFallbackTimer = null;
    let finishCalls = 0;
    let trackStopped = 0;
    const scheduled = [];
    const cleared = [];
    let mockRecorder = null;

    class MockMediaRecorder {
      constructor() {
        this.state = 'inactive';
        this.mimeType = 'audio/webm';
        this.ondataavailable = null;
        this.onstop = null;
        mockRecorder = this;
      }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; /* volontairement pas d'onstop pour tester le fallback timer */ }
    }

    const engCtx = loadScript('js/cours-dictation-engines.js', {
      document: { hidden: true },
      MediaRecorder: MockMediaRecorder,
      setTimeout: (fn, ms) => {
        const id = scheduled.length + 1;
        scheduled.push({ id, fn, ms });
        return id;
      },
      clearTimeout: (id) => { if (id) cleared.push(id); },
      clearInterval: () => {},
      setInterval: () => 1,
      navigator: {
        mediaDevices: {
          getUserMedia: async () => ({
            getTracks: () => [{ stop: () => { trackStopped += 1; } }],
          }),
        },
      },
      EM_GEMINI: { geminiApiKey: async () => 'fake-gem-key' },
      EM_NVIDIA: { nvidiaApiKey: async () => null },
      EM_GROQ: { groqApiKey: async () => null },
      EM_COMMON: { toast: () => {} },
    });

    const engines = engCtx.window.EM_COURS_DICTATION_ENGINES.createEngines({
      getSubject: () => ({ slug: 'ro' }),
      getCourse: () => ({ id: 'cm5' }),
      statusEl: { textContent: '', classList: { add() {}, remove() {} } },
      toggleBtn: { textContent: '' },
      langSelect: { value: 'en-US', disabled: false },
      engineSelect: { disabled: false },
      ENGINE_LABELS: { gemini: 'Gemini Audio', 'gemini-live': 'Gemini Live' },
      AI_TIMER_TICK_MS: 1000,
      setCollapsed: () => {},
      updateTimerUi: () => {},
      renderTranscriptSegments: () => {},
      persistTranscriptSession: () => {},
      acquireWakeLock: () => {},
      finishRecordingUi: () => {
        finishCalls += 1;
        isRecording = false;
        stopFallbackTimer = null;
      },
      currentElapsedSec: () => 12,
      unsupportedEngineMessage: () => '',
      getSessionStore: () => ({
        getElapsedMs: () => 0,
        setInterim() {},
        getSegments: () => [],
        hasUninsertedChanges: () => false,
        findSegmentById: () => null,
      }),
      getSessionGeneration: () => 1,
      getIsRecording: () => isRecording,
      setIsRecording: (v) => { isRecording = v; },
      getRecordingShouldContinue: () => recordingShouldContinue,
      setRecordingShouldContinue: (v) => { recordingShouldContinue = v; },
      getRecordingEngineMode: () => recordingEngineMode,
      setRecordingEngineMode: (v) => { recordingEngineMode = v; },
      getActiveRunCourseKey: () => 'ro::cm5',
      setActiveRunCourseKey: () => {},
      setRunStartedAtMs: () => {},
      setBaseElapsedMs: () => {},
      setEditingSegmentId: () => {},
      getTimerInterval: () => null,
      setTimerInterval: () => {},
      getStopFallbackTimer: () => stopFallbackTimer,
      setStopFallbackTimer: (v) => { stopFallbackTimer = v; },
    });

    await engines.startAiAudioRecording('gemini');
    assert.equal(isRecording, true);
    assert.ok(mockRecorder && mockRecorder.state === 'recording');

    engines.stopAiAudioRecording();
    assert.equal(recordingShouldContinue, false);
    const fallback = scheduled.find((s) => s.ms === 250);
    assert.ok(fallback, 'stopAiAudioRecording doit programmer le timer de repli de 250 ms');
    fallback.fn();
    assert.equal(finishCalls, 1, 'le timer de repli doit finaliser l’interface même si onstop ne se déclenche pas');
    assert.equal(isRecording, false);
    assert.ok(trackStopped >= 1, 'les pistes micro doivent être arrêtées à la fermeture');

    // Vérifie aussi que stopGeminiLiveRecording utilise le même timer de repli (300 ms) sans erreur
    recordingEngineMode = 'gemini-live';
    engines.stopGeminiLiveRecording();
    const liveFallback = scheduled.find((s) => s.ms === 300);
    assert.ok(liveFallback, 'stopGeminiLiveRecording doit programmer le timer de repli de 300 ms');
    liveFallback.fn();
    assert.equal(finishCalls, 2);

    // Vérifie la fenêtre 30-60 s et l'absence de coupure forcée au retour d'arrière-plan
    const engSrc = fs.readFileSync('js/cours-dictation-engines.js', 'utf8');
    assert.match(engSrc, /AI_AUDIO_MIN_MS\s*=\s*30000;/);
    assert.match(engSrc, /AI_AUDIO_MAX_MS\s*=\s*60000;/);
    assert.match(engSrc, /AI_AUDIO_FALLBACK_MS\s*=\s*55000;/);
    const onExitBlock = engSrc.slice(engSrc.indexOf('const onExitBackground ='));
    const onExitCode = onExitBlock.slice(0, onExitBlock.indexOf('return {')).replace(/\/\/.*/g, '');
    assert.doesNotMatch(onExitCode, /aiRecorder\.stop\(\)/);
    assert.match(engSrc, /\/api\/dictation\/chunks\/save/);
    assert.match(engSrc, /\/api\/dictation\/chunks\/delete/);
  }

  // findMatchRanges (sélection de l'occurrence recherchée + navigation Tab en mode édition)
  {
    const sample = 'Le modèle est un Modèle : chaque modele compte.';
    const ranges = dictLiveCtx.findMatchRanges(sample, 'modele');
    assert.deepStrictEqual(
      Array.from(ranges, ([s, e]) => sample.slice(s, e)),
      ['modèle', 'Modèle', 'modele'],
    );
    assert.deepStrictEqual(Array.from(dictLiveCtx.findMatchRanges(sample, '')), []);
    const uiSrc = fs.readFileSync('js/cours-dictation.js', 'utf8');
    assert.match(uiSrc, /findMatchRanges\(editField\.value, searchQuery\)/);
    assert.match(uiSrc, /e\.key === "Tab" && searchQuery/);
    // Anti-TDZ : lastFormattedTranscriptHash, isFormattingTranscript et exportSelectionOrAll
    // doivent être déclarés AVANT le premier appel à renderTranscriptSegments().
    const idxHash = uiSrc.indexOf('let lastFormattedTranscriptHash');
    const idxFlag = uiSrc.indexOf('let isFormattingTranscript');
    const idxExport = uiSrc.indexOf('const exportSelectionOrAll');
    const idxRender = uiSrc.indexOf('const renderTranscriptSegments');
    assert.ok(idxHash > -1 && idxHash < idxRender, 'lastFormattedTranscriptHash doit précéder renderTranscriptSegments');
    assert.ok(idxFlag > -1 && idxFlag < idxRender, 'isFormattingTranscript doit précéder renderTranscriptSegments');
    assert.ok(idxExport > -1 && idxExport < idxRender, 'exportSelectionOrAll doit précéder renderTranscriptSegments');
  }


}

if (require.main === module) {
  run().then(() => console.log('dictation tests passed'));
}
module.exports = { run };
