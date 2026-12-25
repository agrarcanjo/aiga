const test = require("node:test");
const assert = require("node:assert/strict");
const { createTranslationSession, dedupeAgainstPrevious } = require("./translation-session.cjs");

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setup(overrides = {}) {
  const events = [];
  const pendingTranslations = [];
  let client = null;
  let clock = 1000;
  const session = createTranslationSession({
    logger: { info() {}, warn() {}, error() {} },
    settingsStore: {
      getTranslationPrefs: () => ({ sourceLanguage: "auto", targetLanguage: "pt" }),
      getPublicLlmSettings: () => ({ privacy: { allowCloudProcessingForMeetings: true } }),
      getAudioCapture: () => ({ mode: "system_loopback" })
    },
    tokenUsageTracker: { shouldBlockCloud: () => false, setSessionCloud() {}, clearSession() {} },
    llmProviderRegistry: {
      streamForFeature: async (input) => {
        const d = deferred();
        pendingTranslations.push({ input, resolve: d.resolve });
        const text = await d.promise;
        input.onEvent({ fullText: text });
      }
    },
    emitRendererEvent: (channel, payload) => events.push([channel, payload]),
    getEffectiveFlags: () => ({}),
    getOpenAiApiKey: () => "sk-test",
    now: () => clock,
    schedule: () => {},
    createSttClient: (options) => {
      client = {
        options,
        started: false,
        frames: [],
        start() {
          this.started = true;
        },
        stop() {
          this.started = false;
        },
        sendAudio(buf) {
          this.frames.push(buf);
          return true;
        }
      };
      return client;
    },
    ...overrides
  });
  return {
    session,
    events,
    pendingTranslations,
    getClient: () => client,
    advance: (ms) => {
      clock += ms;
    }
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("uses the saved source language and defaults to English", () => {
  const { session, getClient } = setup();
  session.start({ targetLanguage: "pt", consentAccepted: true });
  assert.equal(getClient().options.language, "auto");
  assert.equal(getClient().options.sessionModel, undefined);
  assert.equal(getClient().options.model, "gpt-live-transcribe");
  session.stop();

  const spanish = setup({
    settingsStore: {
      getTranslationPrefs: () => ({ sourceLanguage: "es", targetLanguage: "pt" }),
      getPublicLlmSettings: () => ({ privacy: { allowCloudProcessingForMeetings: true } }),
      getAudioCapture: () => ({ mode: "system_loopback" })
    }
  });
  spanish.session.start({ targetLanguage: "pt", consentAccepted: true });
  assert.equal(spanish.getClient().options.language, "es");
  assert.equal(spanish.session.getStatus().sourceLanguage, "es");

  const fallback = setup({
    settingsStore: {
      getTranslationPrefs: () => ({ targetLanguage: "pt" }),
      getPublicLlmSettings: () => ({ privacy: { allowCloudProcessingForMeetings: true } }),
      getAudioCapture: () => ({ mode: "system_loopback" })
    }
  });
  fallback.session.start({ targetLanguage: "pt", consentAccepted: true });
  assert.equal(fallback.getClient().options.language, "en");
});

test("fails clearly without an OpenAI key", () => {
  const { session } = setup({ getOpenAiApiKey: () => "" });
  assert.throws(() => session.start({ targetLanguage: "pt", consentAccepted: true }), /chave OpenAI/);
  assert.equal(session.isActive(), false);
});

test("fails clearly when cloud processing is disabled", () => {
  const { session } = setup({
    settingsStore: {
      getTranslationPrefs: () => ({ targetLanguage: "pt" }),
      getPublicLlmSettings: () => ({ privacy: { allowCloudProcessingForMeetings: false } }),
      getAudioCapture: () => ({ mode: "system_loopback" })
    }
  });
  assert.throws(
    () => session.start({ targetLanguage: "pt", consentAccepted: true }),
    /exigem processamento em nuvem/
  );
});

test("partial is emitted before the final line with the same itemId", async () => {
  const { session, events, pendingTranslations, getClient, advance } = setup();
  session.start({ targetLanguage: "pt", consentAccepted: true });
  const cb = getClient().options;
  cb.onSpeechStarted("a", 0);
  advance(400);
  cb.onPartial("a", "Hello", 0);
  advance(600);
  cb.onFinal("a", "Hello world.", 0);
  assert.equal(pendingTranslations.length, 1);
  pendingTranslations[0].resolve("Olá mundo.");
  await flush();

  const partials = events.filter((e) => e[0] === "translation:partial").map((e) => e[1].text);
  assert.deepEqual(partials, ["Hello", "Hello world."]);
  const line = events.find((e) => e[0] === "translation:line")[1];
  assert.equal(line.itemId, "a");
  assert.equal(line.originalText, "Hello world.");
  assert.equal(line.translatedText, "Olá mundo.");
  assert.equal(line.sttMs, 1000);
  const firstLineIndex = events.findIndex((e) => e[0] === "translation:line");
  const firstPartialIndex = events.findIndex((e) => e[0] === "translation:partial");
  assert.ok(firstPartialIndex < firstLineIndex);
  assert.equal(session.getStatus().firstPartialMs, 400);
});

test("lines are emitted in sentence order even when translations finish out of order", async () => {
  const { session, events, pendingTranslations, getClient } = setup();
  session.start({ targetLanguage: "pt", consentAccepted: true });
  const cb = getClient().options;
  cb.onFinal("a", "First sentence here.", 0);
  cb.onFinal("b", "Second sentence here.", 1);
  assert.equal(pendingTranslations.length, 2);
  pendingTranslations[1].resolve("Segunda frase.");
  await flush();
  assert.equal(events.filter((e) => e[0] === "translation:line").length, 0);
  pendingTranslations[0].resolve("Primeira frase.");
  await flush();
  const lines = events.filter((e) => e[0] === "translation:line").map((e) => e[1].itemId);
  assert.deepEqual(lines, ["a", "b"]);
});

test("at most two translations run at the same time and none are dropped", async () => {
  const { session, events, pendingTranslations, getClient } = setup();
  session.start({ targetLanguage: "pt", consentAccepted: true });
  const cb = getClient().options;
  cb.onFinal("a", "Sentence number one.", 0);
  cb.onFinal("b", "Sentence number two.", 1);
  cb.onFinal("c", "Sentence number three.", 2);
  assert.equal(pendingTranslations.length, 2);
  pendingTranslations[0].resolve("Um.");
  await flush();
  assert.equal(pendingTranslations.length, 3);
  pendingTranslations[1].resolve("Dois.");
  pendingTranslations[2].resolve("Três.");
  await flush();
  await flush();
  const lines = events.filter((e) => e[0] === "translation:line").map((e) => e[1].itemId);
  assert.deepEqual(lines, ["a", "b", "c"]);
});

test("empty final clears the partial and does not block later sentences", async () => {
  const { session, events, pendingTranslations, getClient } = setup();
  session.start({ targetLanguage: "pt", consentAccepted: true });
  const cb = getClient().options;
  cb.onPartial("a", "uh", 0);
  cb.onFinal("a", "", 0);
  cb.onFinal("b", "Real sentence here.", 1);
  pendingTranslations[0].resolve("Frase real.");
  await flush();
  const lines = events.filter((e) => e[0] === "translation:line").map((e) => e[1].itemId);
  assert.deepEqual(lines, ["b"]);
  const cleared = events.find((e) => e[0] === "translation:partial" && e[1].itemId === "a" && e[1].text === "");
  assert.ok(cleared);
});

test("audio frames are forwarded to the streaming client", () => {
  const { session, getClient } = setup();
  assert.equal(session.ingestAudioFrame(Buffer.alloc(4800)), false);
  session.start({ targetLanguage: "pt", consentAccepted: true });
  assert.equal(session.ingestAudioFrame(Buffer.alloc(4800)), true);
  assert.equal(getClient().frames.length, 1);
  session.stop();
  assert.equal(session.ingestAudioFrame(Buffer.alloc(4800)), false);
});

test("dedupe trims overlap with the previous sentence", () => {
  assert.equal(
    dedupeAgainstPrevious("we went to the market today", "the market today and bought apples"),
    "and bought apples"
  );
  assert.equal(dedupeAgainstPrevious("Same text", "same text"), "");
});

test("Live isola canais simultâneos, contexto e idioma mesmo com IDs iguais", async () => {
  const clients = [];
  const { session, events, pendingTranslations } = setup({
    createSttClient(options) {
      const frames = [];
      clients.push({ options, frames });
      return { start() {}, stop() {}, sendAudio(bytes) { frames.push(bytes); return true; } };
    }
  });
  const { sessionId } = session.start({ consentAccepted: true, liveCapture: "both",
    sourceLanguage: "en", microphoneLanguage: "pt", targetLanguage: "pt", translateLive: true });
  assert.deepEqual(clients.map(c => c.options.language), ["en", "pt"]);
  assert.equal(session.ingestAudioFrame(Buffer.from([1, 2]), "microphone", "old"), false);
  assert.equal(session.ingestAudioFrame(Buffer.from([1, 2]), "microphone", sessionId), true);
  assert.deepEqual(clients.map(c => c.frames.length), [0, 1]);
  clients[0].options.onFinal("1", "Yes", 0);
  clients[1].options.onFinal("1", "Sim", 0);
  clients[0].options.onFinal("2", "Yes", 1);
  assert.equal(pendingTranslations.length, 2);
  assert.match(pendingTranslations[0].input.ask, /Yes$/);
  assert.match(pendingTranslations[1].input.ask, /1\. Yes/);
  assert.doesNotMatch(pendingTranslations[1].input.ask, /Sim/);
  assert.equal(session.getStatus().linesEmitted, 1);
  pendingTranslations.forEach(t => t.resolve("Sim"));
  await session.finish();
  const lines = events.filter(([name]) => name === "translation:line").map(([,line]) => line);
  assert.deepEqual(lines.map(line => line.itemId), ["microphone:1", "system_loopback:1", "system_loopback:2"]);
  assert.equal(lines[0].translatedText, "");
  assert.ok(lines.every(line => line.sessionId === sessionId && line.source));
});

test("latência do primeiro parcial independe da tradução lenta (relógio simulado)", async () => {
  const { session, getClient, advance, pendingTranslations, events } = setup();
  session.start({ consentAccepted: true, targetLanguage: "pt" });
  const stt = getClient().options;
  stt.onSpeechStarted("x", 0);
  advance(125);
  stt.onPartial("x", "Go", 0);
  assert.equal(events.at(-1)[1].text, "Go");
  advance(375);
  stt.onFinal("x", "Go!", 0);
  advance(1200);
  pendingTranslations[0].resolve("Vai!");
  await flush();
  const status = session.getStatus();
  assert.deepEqual([status.firstPartialMs, status.sttFinalMs, status.llmMs, status.avgLatencyMs],
    [125, 500, 1200, 1700]);
});

test("falha do LLM preserva a fala original", async () => {
  const { session, getClient, events } = setup({
    llmProviderRegistry: { streamForFeature: async () => { throw new Error("offline"); } }
  });
  session.start({ consentAccepted: true, targetLanguage: "pt" });
  getClient().options.onFinal("x", "Ok", 0);
  await flush();
  assert.ok(events.some(([event]) => event === "translation:error"));
  assert.equal(events.at(-1)[1].originalText, "Ok");
  assert.equal(events.at(-1)[1].translatedText, "");
});

function localRuntime(chunks) {
  return {
    getStatus: () => ({ binaryPath: "whisper-cli", modelPath: "ggml-base.bin" }),
    async transcribeChunk(chunk) { chunks.push(chunk); return { text: "Hello" }; }
  };
}

test("Whisper offline segmenta PCM a 360 ms de silêncio ou 3 s e drena a última fala", async () => {
  const chunks = [];
  const { session, events, pendingTranslations } = setup({
    whisperCliManager: localRuntime(chunks), getOpenAiApiKey: () => "",
    getEffectiveFlags: () => ({ forceLocalOnly: true })
  });
  session.start({ consentAccepted: true, liveEngine: "whisper", translateLive: false, sourceLanguage: "en" });
  assert.equal(session.getStatus().useCloud, false);
  function send(count, byte) {
    for (let i = 0; i < count; i++) session.ingestAudioFrame(Buffer.alloc(1280, byte));
  }
  send(30, 0);
  send(10, 8);
  send(8, 0);
  assert.equal(chunks.length, 0);
  send(1, 0);
  assert.equal(chunks.length, 1);
  const wav = Buffer.from(chunks[0].chunkBase64, "base64");
  assert.equal(chunks[0].language, "en");
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(40), 19 * 1280);
  send(74, 8);
  assert.equal(chunks.length, 1);
  send(2, 8);
  assert.equal(chunks.length, 2);
  await session.finish();
  assert.equal(chunks.length, 3);
  assert.equal(events.filter(([name]) => name === "translation:line").length, 3);
  assert.equal(pendingTranslations.length, 0);
  assert.equal(session.isActive(), false);
});

test("Whisper com tradução em nuvem respeita privacidade mesmo se só o segundo canal traduz", () => {
  const { session } = setup({ whisperCliManager: localRuntime([]), getEffectiveFlags: () => ({ forceLocalOnly: true }) });
  assert.throws(() => session.start({ consentAccepted: true, liveEngine: "whisper", liveCapture: "both",
    translateLive: true, sourceLanguage: "pt", targetLanguage: "pt", microphoneLanguage: "en" }), /nuvem/);
  assert.equal(session.isActive(), false);
});

test("Whisper e llama-server traduzem via HTTP local sem fallback na nuvem", async t => {
  const http = require("node:http");
  let body = "";
  const server = http.createServer((req, res) => {
    assert.equal(req.url, "/v1/chat/completions");
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => res.end(JSON.stringify({ choices: [{ message: { content: "Olá" } }] })));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { session, events, pendingTranslations } = setup({
    whisperCliManager: localRuntime([]), getEffectiveFlags: () => ({ forceLocalOnly: true }),
    llamaServerManager: {
      getStatus: () => ({ binaryPath: "llama-server", modelPath: "local.gguf" }),
      ensureStarted: async () => ({ state: "running", port: server.address().port })
    }
  });
  session.start({ consentAccepted: true, liveEngine: "whisper", liveTranslator: "llama",
    translateLive: true, sourceLanguage: "en", targetLanguage: "pt" });
  session.ingestAudioFrame(Buffer.alloc(1280, 8));
  await session.finish();
  assert.match(JSON.parse(body).messages[0].content, /Hello$/);
  assert.equal(events.at(-1)[1].translatedText, "Olá");
  assert.equal(pendingTranslations.length, 0);
});

test("o primeiro trecho de tradução aparece antes de o LLM terminar", async () => {
  const { session, getClient, events, pendingTranslations } = setup();
  session.start({ consentAccepted: true, targetLanguage: "pt" });
  getClient().options.onFinal("a", "Good morning", 0);
  pendingTranslations[0].input.onEvent({ status: "chunk", fullText: "Bom" });
  assert.equal(events.at(-1)[1].text, "Good morning");
  assert.equal(events.at(-1)[1].translatedText, "Bom");
  pendingTranslations[0].resolve("Bom dia");
  await flush();
  assert.equal(events.at(-1)[1].translatedText, "Bom dia");
});

test("Whisper exibe prévia antes de 3 segundos e ignora a hipótese atrasada", async () => {
  const preview = deferred();
  let calls = 0;
  const manager = localRuntime([]);
  manager.transcribeChunk = async () => {
    calls++;
    if (calls === 2) return preview.promise;
    return { text: calls === 1 ? "Como" : "Como funciona um banco de dados?" };
  };
  const { session, events, advance } = setup({ whisperCliManager: manager });
  session.start({ consentAccepted: true, liveEngine: "whisper", translateLive: false });
  const send = () => {
    for (let i = 0; i < 25; i++) {
      session.ingestAudioFrame(Buffer.alloc(1280, 8));
      advance(40);
    }
  };
  send();
  await flush();
  assert.equal(events[0][0], "translation:partial");
  assert.equal(events[0][1].text, "Como");
  assert.equal(session.getStatus().firstPartialMs, 1000);
  send();
  send();
  await flush();
  preview.resolve({ text: "Obsoleto" });
  await flush();
  assert.equal(events.length, 2);
  assert.equal(events[1][0], "translation:line");
  assert.equal(events[0][1].itemId, events[1][1].itemId);
  session.stop();
});

test("Live dinâmico combina contexto das duas fontes e evita consultas pessoais e repetidas", async () => {
  const clients = [];
  const { session, pendingTranslations: calls, events } = setup({
    createSttClient(options) {
      clients.push(options);
      return { start() {}, stop() {} };
    }
  });
  const { sessionId } = session.start({ consentAccepted: true, liveInsights: true,
    translateLive: false, liveCapture: "both" });
  const [system, mic] = clients;
  system.onFinal("a", "Quantos anos você tem?", 0);
  mic.onFinal("a", "Como você se chama?", 0);
  system.onFinal("b", "Estamos migrando para AWS.", 1);
  mic.onPartial("b", "O que faz um", 1);
  assert.equal(calls.length, 0);
  mic.onFinal("b", "O que faz um load balancer?", 1);
  system.onFinal("c", "O que faz um load balancer?", 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input.feature, "liveInsights");
  assert.match(calls[0].input.ask, /migrando para AWS/);
  assert.doesNotMatch(calls[0].input.ask, /Quantos anos|se chama/);
  system.onFinal("d", "Qual a melhor estratégia para utilizar um Lambda Server?", 3);
  assert.equal(calls.length, 2);
  assert.equal(session.getStatus().linesEmitted, 6);
  calls[0].resolve(JSON.stringify({ tecnica: true, resposta: "Distribui as requisições." }));
  calls[1].resolve(JSON.stringify({ tecnica: true, resposta: "Dimensione a concorrência." }));
  await session.finish();
  const cards = events.filter(([event]) => event === "translation:insight").map(([, card]) => card);
  assert.deepEqual(cards.map(card => card.source), ["microphone", "system_loopback"]);
  assert.equal(cards[0].sessionId, sessionId);
  assert.equal(cards[0].answer, "Distribui as requisições.");
});

test("Live comum não pergunta à IA. Live dinâmico ignora assuntos fora do tema e sessões antigas", async () => {
  const { session, pendingTranslations: calls, events, getClient } = setup();
  const prefs = { consentAccepted: true, translateLive: false };
  session.start(prefs);
  getClient().options.onFinal("x", "O que é uma API Gateway?", 0);
  assert.equal(calls.length, 0);
  session.stop();
  session.start({ ...prefs, liveInsights: true });
  getClient().options.onFinal("a", "Qual a capital da Itália?", 0);
  calls[0].resolve("IGNORAR");
  await flush();
  getClient().options.onFinal("b", "O que é uma API Gateway?", 1);
  session.stop();
  session.start(prefs);
  calls[1].resolve('{"tecnica":true,"resposta":"Resposta atrasada"}');
  await flush();
  assert.ok(!events.some(([type]) => type === "translation:insight"));
  session.stop();
});

test("insights de áudio local não enviam contexto à nuvem se a política bloquear", () => {
  const { session } = setup({ whisperCliManager: localRuntime([]), getEffectiveFlags: () => ({ forceLocalOnly: true }) });
  assert.throws(() => session.start({ consentAccepted: true, liveEngine: "whisper", translateLive: false,
    liveInsights: true, liveTranslator: "cloud" }), /nuvem/);
  assert.equal(session.isActive(), false);
});

test("Live dinâmico só original usa Llama local para a pergunta sem enviar dados à nuvem", async t => {
  const http = require("node:http");
  let body = "";
  const server = http.createServer((req, res) => {
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => res.end(JSON.stringify({
      choices: [{ message: { content: '{"tecnica":true,"resposta":"É um ponto de entrada para APIs."}' } }]
    })));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { session, events, pendingTranslations } = setup({
    getEffectiveFlags: () => ({ forceLocalOnly: true }),
    whisperCliManager: {
      ...localRuntime([]), transcribeChunk: async () => ({ text: "O que é um API Gateway?" })
    },
    llamaServerManager: {
      getStatus: () => ({ binaryPath: "llama-server", modelPath: "local.gguf" }),
      ensureStarted: async () => ({ state: "running", port: server.address().port })
    }
  });
  session.start({ consentAccepted: true, liveEngine: "whisper", liveTranslator: "llama",
    translateLive: false, liveInsights: true });
  assert.equal(session.getStatus().useCloud, false);
  session.ingestAudioFrame(Buffer.alloc(1280, 8));
  await session.finish();
  assert.match(JSON.parse(body).messages[0].content, /API Gateway/);
  assert.equal(events.at(-1)[0], "translation:insight");
  assert.equal(events.at(-1)[1].answer, "É um ponto de entrada para APIs.");
  assert.equal(pendingTranslations.length, 0);
});

test("pergunta dividida usa só contexto recente e falha na IA preserva as legendas", async () => {
  const { session, events, pendingTranslations: calls, getClient, advance } = setup();
  session.start({ consentAccepted: true, translateLive: false, liveInsights: true });
  const { onFinal } = getClient().options;
  onFinal("a", "Estamos usando Azure.", 0);
  advance(46000);
  onFinal("b", "Tenho 27 anos.", 1);
  onFinal("c", "O que faz um", 2);
  assert.equal(calls.length, 0);
  onFinal("d", "API Gateway", 3);
  assert.equal(calls.length, 1);
  assert.match(calls[0].input.ask, /O que faz um/);
  assert.doesNotMatch(calls[0].input.ask, /Azure|27 anos/);
  calls[0].resolve("resposta fora do formato");
  await flush();
  assert.equal(events.at(-1)[1].code, "LIVE_INSIGHTS_FAILED");
  onFinal("e", "Vamos continuar.", 4);
  assert.equal(events.at(-1)[1].originalText, "Vamos continuar.");
  assert.equal(events.some(([event]) => event === "translation:insight"), false);
  session.stop();
});
