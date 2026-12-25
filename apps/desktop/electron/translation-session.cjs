const { createLiveInsights } = require("./live-insights.cjs");
const { createLiveWhisper } = require("./live-whisper.cjs");
const { createLocalTranslator } = require("./live-llama.cjs");
const { createRealtimeSttClient, DEFAULT_MODEL } = require("./realtime-stt-client.cjs");

const DEFAULT_SOURCE_LANGUAGE = "en";
const STT_PROVIDER = "openai-realtime";
const LANGUAGE_CODES = ["auto", "pt", "en", "es", "fr", "de", "it"];
const MAX_CONCURRENT_TRANSLATIONS = 2;
const CONTEXT_LINES = 2;
// Frase que nunca recebeu resultado final não pode travar as seguintes para sempre.
const ORDER_SKIP_AFTER_MS = 8000;

const LANG_LABELS = {
  pt: "português",
  en: "inglês",
  es: "espanhol",
  fr: "francês",
  de: "alemão",
  it: "italiano"
};

function normalizeLanguage(code, fallback) {
  return LANGUAGE_CODES.includes(code) ? code : fallback;
}

function buildTranslatePrompt(sourceLang, targetLang, text, recentOriginals) {
  const src =
    !sourceLang || sourceLang === "auto" ? "o idioma original" : LANG_LABELS[sourceLang] || sourceLang;
  const tgt = LANG_LABELS[targetLang] || targetLang;
  const context =
    recentOriginals && recentOriginals.length
      ? `Contexto das frases anteriores (NAO traduza de novo, use so para coerencia):\n${recentOriginals
          .map((t, i) => `${i + 1}. ${t}`)
          .join("\n")}\n\n`
      : "";
  return (
    `${context}Traduza o texto abaixo de ${src} para ${tgt}.\n` +
    "Responda APENAS com a traducao, sem aspas nem explicacao.\n\n" +
    text
  );
}

/** Remove sobreposição inicial com a frase anterior. */
function dedupeAgainstPrevious(previous, next) {
  const prev = (previous || "").trim().toLowerCase();
  const curr = (next || "").trim();
  if (!prev || !curr) {
    return curr;
  }
  if (prev === curr.toLowerCase()) {
    return "";
  }
  const prevWords = prev.split(/\s+/).filter(Boolean);
  const currWords = curr.split(/\s+/).filter(Boolean);
  const maxOverlap = Math.min(12, prevWords.length, currWords.length);
  for (let n = maxOverlap; n >= 3; n -= 1) {
    const tail = prevWords.slice(-n).join(" ");
    const head = currWords.slice(0, n).join(" ").toLowerCase();
    if (tail === head) {
      return currWords.slice(n).join(" ").trim();
    }
  }
  return curr;
}

function average(list) {
  if (!list.length) {
    return 0;
  }
  return Math.round(list.reduce((a, b) => a + b, 0) / list.length);
}

function pushMetric(list, value, max = 30) {
  list.push(value);
  if (list.length > max) {
    list.shift();
  }
}

function createChannel(dependencies) {
  const logger = dependencies.logger;
  const llmRegistry = dependencies.llmProviderRegistry;
  const settingsStore = dependencies.settingsStore;
  const tokenUsageTracker = dependencies.tokenUsageTracker;
  const emitRendererEvent = dependencies.emitRendererEvent;
  const getEffectiveFlags = dependencies.getEffectiveFlags;
  const getOpenAiApiKey = dependencies.getOpenAiApiKey;
  const localTranslate = dependencies.localTranslate;
  const translationOverlayWindow = dependencies.translationOverlayWindow;
  const consentAuditStore = dependencies.consentAuditStore;
  const audioCaptureMeter = dependencies.audioCaptureMeter;
  const createSttClient = dependencies.createSttClient || createRealtimeSttClient;
  const now = dependencies.now || (() => Date.now());
  const schedule = dependencies.schedule || ((fn, ms) => setTimeout(fn, ms));

  let session = null;
  let sttClient = null;
  const lastErrorEmitAt = new Map();

  function emitError(code, message, sessionId) {
    const at = now();
    const last = lastErrorEmitAt.get(code) ?? -Infinity;
    if (at - last < 15000) {
      return;
    }
    lastErrorEmitAt.set(code, at);
    emitRendererEvent("translation:error", {
      sessionId: sessionId || session?.id || "",
      code,
      message,
      emittedAtIso: new Date().toISOString()
    });
  }

  function emitPartial(current, itemId, text, translatedText) {
    emitRendererEvent("translation:partial", {
      sessionId: current.id,
      itemId,
      text,
      translatedText,
      emittedAtIso: new Date().toISOString()
    });
  }

  async function collectLlmText(input, onChunk) {
    let fullText = "";
    await llmRegistry.streamForFeature({
      ...input,
      screenshots: [],
      audioItems: [],
      onEvent: (ev) => {
        if (ev.fullText) {
          fullText = ev.fullText;
          if (ev.status === "chunk") onChunk(fullText);
        }
      }
    });
    return fullText.trim();
  }

  async function translate(current, job) {
    const prompt = buildTranslatePrompt(
      current.sourceLanguage,
      current.targetLanguage,
      job.text,
      job.context
    );
    if (localTranslate) return localTranslate(prompt);
    const flags = getEffectiveFlags ? getEffectiveFlags() : {};
    if (flags.forceLocalOnly || settingsStore.getPublicLlmSettings?.()?.privacy?.allowCloudProcessingForMeetings === false) {
      throw new Error("Processamento em nuvem desativado.");
    }
    if (!tokenUsageTracker.shouldBlockCloud(current.id)) {
      return collectLlmText({
        feature: "translation",
        requestId: require("node:crypto").randomUUID(),
        sessionId: current.id,
        apiKey: "",
        effectiveFlags: flags,
        ask: prompt
      }, text => {
        if (session === current) emitPartial(current, job.itemId, job.text, text);
      });
    }
    throw new Error("Orçamento de tokens da nuvem esgotado.");
  }

  function itemState(current, itemId, seq) {
    let item = current.items.get(itemId);
    if (!item) {
      item = { seq, speechStartedAt: null, firstPartialAt: null, done: false };
      current.items.set(itemId, item);
    }
    return item;
  }

  /** Emite as linhas prontas na ordem das frases. */
  function flushOrdered(current) {
    if (session !== current) {
      return;
    }
    for (;;) {
      if (current.results.has(current.nextEmitSeq)) {
        const line = current.results.get(current.nextEmitSeq);
        current.readyAt.delete(current.nextEmitSeq);
        current.results.delete(current.nextEmitSeq);
        current.nextEmitSeq += 1;
        if (line) {
          emitRendererEvent("translation:line", line);
        }
        continue;
      }
      const readySeqs = [...current.results.keys()];
      if (!readySeqs.length) {
        return;
      }
      const oldestReadyAt = Math.min(
        ...readySeqs.map((seq) => current.readyAt.get(seq) || now())
      );
      if (now() - oldestReadyAt >= ORDER_SKIP_AFTER_MS) {
        current.nextEmitSeq += 1;
        continue;
      }
      if (!current.flushTimer) {
        current.flushTimer = true;
        schedule(() => {
          current.flushTimer = false;
          flushOrdered(current);
        }, ORDER_SKIP_AFTER_MS);
      }
      return;
    }
  }

  function settle(current, seq, line) {
    if (seq < current.nextEmitSeq) {
      if (line) {
        emitRendererEvent("translation:line", line);
      }
      return;
    }
    current.results.set(seq, line);
    current.readyAt.set(seq, now());
    flushOrdered(current);
  }

  function pumpTranslations(current) {
    while (
      session === current &&
      current.inFlight < MAX_CONCURRENT_TRANSLATIONS &&
      current.translationQueue.length
    ) {
      const job = current.translationQueue.shift();
      current.inFlight += 1;
      void runTranslation(current, job).finally(() => {
        current.inFlight -= 1;
        pumpTranslations(current);
      });
    }
  }

  async function runTranslation(current, job) {
    const llmStarted = now();
    let translatedText = "";
    try {
      translatedText = await translate(current, job);
      if (!translatedText) throw new Error("O modelo não retornou uma tradução.");
    } catch (error) {
      if (session !== current) return;
      const message = error instanceof Error ? error.message : String(error);
      logger.warn("Live translation failed", { message });
      const modelGone = /no longer available|model not found|not found for api version/i.test(message);
      emitError(
        modelGone ? "TRANSLATION_MODEL_UNAVAILABLE" : "TRANSLATION_CLOUD_FAILED",
        modelGone
          ? "Modelo de traducao indisponivel. Ajuste a prioridade/modelos em Configuracoes > IA e modelos."
          : `Falha na traducao: ${message}`,
        current.id
      );
    }
    if (session !== current) {
      return;
    }
    const llmMs = Math.max(0, now() - llmStarted);
    pushMetric(current.llmSamples, llmMs);
    finishLine(current, job, translatedText, llmMs);
  }

  function finishLine(current, job, translatedText, llmMs) {
    const latencyMs = now() - job.startedAt;
    pushMetric(current.latencySamples, latencyMs);
    current.linesEmitted += 1;
    settle(current, job.seq, {
      sessionId: current.id,
      itemId: job.itemId,
      originalText: job.text,
      translatedText: translatedText.trim(),
      sourceLanguage: current.sourceLanguage,
      targetLanguage: current.targetLanguage,
      latencyMs,
      sttMs: job.sttFinalMs,
      llmMs,
      emittedAtIso: new Date().toISOString()
    });
  }

  function handleSpeechStarted(current, itemId, seq, startedAt = now()) {
    const item = itemState(current, itemId, seq);
    if (item.speechStartedAt === null) {
      item.speechStartedAt = startedAt;
    }
  }

  function handlePartial(current, itemId, text, seq) {
    const item = itemState(current, itemId, seq);
    const at = now();
    if (item.speechStartedAt === null) {
      item.speechStartedAt = at;
    }
    if (item.firstPartialAt === null) {
      item.firstPartialAt = at;
      pushMetric(current.firstPartialSamples, at - item.speechStartedAt);
    }
    emitPartial(current, itemId, text);
  }

  function handleFinal(current, itemId, rawText, seq) {
    const item = itemState(current, itemId, seq);
    item.done = true;
    current.items.delete(itemId);
    const at = now();
    const sttFinalMs = Math.max(0, at - (item.speechStartedAt ?? at));

    // Cada item do Realtime ou janela do Whisper contém fala distinta.
    const text = rawText.trim();
    if (!text) {
      emitPartial(current, itemId, "");
      settle(current, seq, null);
      return;
    }

    pushMetric(current.sttFinalSamples, sttFinalMs);
    dependencies.onTranscript?.(itemId, text);
    const job = { itemId, seq, text, sttFinalMs, startedAt: item.speechStartedAt ?? at,
      context: current.recentOriginals.slice(-CONTEXT_LINES) };
    if (!current.translate) {
      finishLine(current, job, "", 0);
      return;
    }
    current.recentOriginals.push(text);
    if (current.recentOriginals.length > CONTEXT_LINES + 2) {
      current.recentOriginals.shift();
    }
    // Mantém o original visível durante a tradução.
    emitPartial(current, itemId, text);
    if (current.translationQueue.length >= 8) {
      emitError("TRANSLATION_BACKLOG", "Tradução atrasada. Mantendo apenas o original dos trechos pendentes.", current.id);
      finishLine(current, current.translationQueue.shift(), "", 0);
    }
    current.translationQueue.push(job);
    pumpTranslations(current);
  }

  function handleStatus(current, state) {
    current.connection = state;
    if (state === "reconnecting") {
      // Frases abertas no socket anterior não vão receber resultado final.
      for (const [itemId, item] of current.items) {
        if (!item.done) {
          emitPartial(current, itemId, "");
          settle(current, item.seq, null);
        }
      }
      current.items.clear();
    }
  }

  function start(payload) {
    if (session) {
      throw new Error("Sessao de traducao ja ativa.");
    }
    if (!payload.consentAccepted) {
      throw new Error("CONSENT_REQUIRED: confirme o aviso legal antes de iniciar traducao.");
    }

    const prefs = settingsStore?.getTranslationPrefs ? settingsStore.getTranslationPrefs() : {};
    const sourceLanguage = normalizeLanguage(
      payload.sourceLanguage || prefs.sourceLanguage,
      DEFAULT_SOURCE_LANGUAGE
    );
    const targetLanguage = normalizeLanguage(payload.targetLanguage || prefs.targetLanguage, "pt");
    const local = payload.liveEngine === "whisper";
    const translate = payload.translateLive !== false && sourceLanguage !== targetLanguage;
    if (targetLanguage === "auto") {
      throw new Error("Origem e destino precisam ser idiomas diferentes. Ajuste em Configuracoes > Traducao.");
    }

    const flags = getEffectiveFlags ? getEffectiveFlags() : {};
    const privacy = settingsStore?.getPublicLlmSettings?.()?.privacy;
    if (payload.useCloud && (flags.forceLocalOnly || privacy?.allowCloudProcessingForMeetings === false)) {
      throw new Error(
        "Legendas ao vivo exigem processamento em nuvem. Ative em Configuracoes > IA e modelos."
      );
    }
    if (!local && !getOpenAiApiKey?.()) {
      throw new Error(
        "Legendas ao vivo usam a transcricao em streaming da OpenAI. Configure a chave OpenAI em Configuracoes > IA e modelos."
      );
    }

    const audioProfile = { mode: payload.liveCapture };
    const current = {
      id: payload.sessionId,
      translate,
      useCloud: payload.useCloud,
      sourceLanguage,
      targetLanguage,
      audioProfile,
      startedAtIso: new Date().toISOString(),
      connection: "connecting",
      items: new Map(),
      results: new Map(),
      readyAt: new Map(),
      nextEmitSeq: 0,
      flushTimer: false,
      translationQueue: [],
      inFlight: 0,
      recentOriginals: [],
      firstPartialSamples: [],
      sttFinalSamples: [],
      llmSamples: [],
      latencySamples: [],
      linesEmitted: 0
    };
    session = current;

    if (consentAuditStore) {
      consentAuditStore.recordConsent({
        sessionId: current.id,
        sessionType: "translation",
        consentAccepted: true,
        consentTextVersion: payload.consentTextVersion,
        useCloud: current.useCloud,
        sttProvider: local ? "whisper" : STT_PROVIDER
      });
    }
    if (dependencies.primary) tokenUsageTracker.setSessionCloud(current.id, current.useCloud);

    const clientOptions = {
      logger,
      language: sourceLanguage,
      model: prefs.transcriptionModel || DEFAULT_MODEL,
      now,
      getApiKey: getOpenAiApiKey,
      onStatus: (state) => {
        if (session === current) handleStatus(current, state);
      },
      onSpeechStarted: (itemId, seq, startedAt) => {
        if (session === current) handleSpeechStarted(current, itemId, seq, startedAt);
      },
      onPartial: (itemId, text, seq) => {
        if (session === current) handlePartial(current, itemId, text, seq);
      },
      onFinal: (itemId, text, seq) => {
        if (session === current) handleFinal(current, itemId, text, seq);
      },
      onError: (error) => {
        if (session !== current) return;
        logger.warn("Realtime STT error", { message: error.message });
        emitError("TRANSLATION_STT_STREAM", error.message, current.id);
      }
    };
    sttClient = local ? createLiveWhisper(dependencies.whisperCliManager, clientOptions)
      : createSttClient(clientOptions);
    sttClient.start();

    if (audioCaptureMeter?.start) {
      audioCaptureMeter.start({
        mode: audioProfile.mode || "system_loopback",
        deviceId: audioProfile.deviceId || "default",
        source: "translation",
        label: audioProfile.mode === "microphone" ? "Microfone" : "Saída do sistema"
      });
    }

    logger.info("Translation session started", {
      sessionId: current.id,
      source: sourceLanguage,
      target: targetLanguage,
      captureMode: audioProfile.mode,
      sttProvider: local ? "whisper" : STT_PROVIDER
    });

    return {
      sessionId: current.id,
      startedAtIso: current.startedAtIso,
      captureMode: audioProfile.mode
    };
  }

  function stop() {
    const current = session;
    session = null;
    if (sttClient) {
      sttClient.stop();
      sttClient = null;
    }
    if (audioCaptureMeter?.stop) {
      audioCaptureMeter.stop();
    }
    if (translationOverlayWindow) {
      translationOverlayWindow.hide();
    }
    if (current && dependencies.primary) {
      tokenUsageTracker.clearSession(current.id);
    }
    logger.info("Translation session stopped", { sessionId: current?.id });
    return { sessionId: current?.id, status: "stopped" };
  }

  function getStatus() {
    if (!session) {
      return { active: false };
    }
    return {
      active: true,
      sessionId: session.id,
      sourceLanguage: session.sourceLanguage,
      targetLanguage: session.targetLanguage,
      captureMode: session.audioProfile.mode,
      connection: session.connection,
      firstPartialMs: average(session.firstPartialSamples),
      sttFinalMs: average(session.sttFinalSamples),
      llmMs: average(session.llmSamples),
      avgLatencyMs: average(session.latencySamples),
      maxLatencyMs: session.latencySamples.length ? Math.max(...session.latencySamples) : 0,
      linesEmitted: session.linesEmitted,
      useCloud: session.useCloud,
      overlayVisible: Boolean(translationOverlayWindow?.isVisible?.())
    };
  }

  /** PCM16 mono de 16 ou 24 kHz vindo do renderer. */
  function ingestAudioFrame(pcm) {
    if (!session || !sttClient) {
      return false;
    }
    return sttClient.sendAudio(pcm);
  }

  return {
    start,
    stop,
    getStatus,
    ingestAudioFrame,
    async flush() {
      const current = session;
      let timer;
      try {
        await Promise.race([
          sttClient?.flush?.(),
          new Promise(resolve => { timer = setTimeout(resolve, 15000); })
        ]);
      } finally {
        clearTimeout(timer);
      }
      const deadline = Date.now() + (localTranslate ? 15000 : 4000);
      while (session === current && (current.items.size || current.inFlight || current.translationQueue.length) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if (session === current && (current.items.size || current.inFlight || current.translationQueue.length)) {
        emitError("LIVE_TIMEOUT", "Tempo esgotado ao finalizar. Alguns trechos podem estar incompletos.", current.id);
      }
    }
  };
}

// Um canal por fonte mantém voz, contexto, sequência e detecção de pausas independentes.
function createTranslationSession(dependencies) {
  const channels = new Map();
  let sessionId;
  let captureMode;
  let insights;

  function start(payload) {
    if (channels.size) throw new Error("Live já ativo.");
    const prefs = dependencies.settingsStore.getTranslationPrefs?.() || {};
    const options = { ...prefs, ...payload };
    captureMode = options.liveCapture || dependencies.settingsStore.getAudioCapture?.()?.mode || "system_loopback";
    const sources = captureMode === "both" ? ["system_loopback", "microphone"] : [captureMode];
    sessionId = require("node:crypto").randomUUID();
    if (options.liveEngine === "whisper") {
      const runtime = dependencies.whisperCliManager?.getStatus();
      if (!runtime?.binaryPath || !runtime.modelPath) {
        throw new Error("Instale o Whisper e um modelo em Configurações → Tradução.");
      }
    }
    const languageFor = source => source === "microphone"
      ? options.microphoneLanguage || options.sourceLanguage : options.sourceLanguage;
    const needsTranslation = options.translateLive !== false &&
      sources.some(source => normalizeLanguage(languageFor(source), DEFAULT_SOURCE_LANGUAGE) !== (options.targetLanguage || "pt"));
    const needsTextAI = needsTranslation || options.liveInsights === true;
    const localTranslate = needsTextAI && options.liveTranslator === "llama"
      ? createLocalTranslator(dependencies.llamaServerManager) : undefined;
    const useCloud = options.liveEngine !== "whisper" || (needsTextAI && !localTranslate);
    insights = options.liveInsights ? createLiveInsights(dependencies, sessionId, localTranslate) : undefined;
    let started;
    try {
      for (const source of sources) {
        const scopedId = id => sources.length > 1 && id ? source + ":" + id : id;
        const channel = createChannel({
          onTranscript: (id, text) => insights?.observe(source, scopedId(id), text),
          ...dependencies,
          localTranslate,
          primary: !started,
          consentAuditStore: started ? undefined : dependencies.consentAuditStore,
          audioCaptureMeter: started ? undefined : dependencies.audioCaptureMeter,
          translationOverlayWindow: started ? undefined : dependencies.translationOverlayWindow,
          emitRendererEvent(event, data) {
            const itemId = scopedId(data.itemId);
            dependencies.emitRendererEvent(event, { ...data, source, itemId });
          }
        });
        channels.set(source, channel);
        started = channel.start({ ...options, liveCapture: source, sourceLanguage: languageFor(source), sessionId, useCloud });
      }
      return { ...started, captureMode };
    } catch (error) {
      stop();
      throw error;
    }
  }

  function stop() {
    insights?.stop();
    insights = undefined;
    for (const channel of channels.values()) channel.stop();
    channels.clear();
    return { sessionId, status: "stopped" };
  }

  function getStatus() {
    const states = [...channels.values()].map(channel => channel.getStatus());
    if (!states.length) return { active: false };
    const connection = states.find(state => state.connection !== "live")?.connection || "live";
    const result = { ...states[0], captureMode, connection,
      linesEmitted: states.reduce((sum, state) => sum + state.linesEmitted, 0),
      useCloud: states.some(state => state.useCloud) };
    for (const key of ["firstPartialMs", "sttFinalMs", "llmMs", "avgLatencyMs"]) {
      result[key] = average(states.map(state => state[key]).filter(Boolean));
    }
    result.maxLatencyMs = Math.max(...states.map(state => state.maxLatencyMs));
    return result;
  }

  return {
    start, stop, getStatus,
    async finish() {
      const id = sessionId;
      try {
        await Promise.all([...channels.values()].map(channel => channel.flush()));
        if (id === sessionId) await insights?.drain();
      } finally {
        if (id === sessionId) stop();
      }
      return { sessionId: id, status: "stopped" };
    },
    isActive: () => channels.size > 0,
    ingestAudioFrame(pcm, source = captureMode, id = sessionId) {
      if (id !== sessionId) return false;
      return channels.get(source)?.ingestAudioFrame(pcm) ?? false;
    }
  };
}

module.exports = { createTranslationSession, buildTranslatePrompt, dedupeAgainstPrevious };
