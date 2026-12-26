const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { once, EventEmitter } = require("node:events");
const { createContextStore } = require("./context-store.cjs");
const { createMeetingSessionOrchestrator } = require("./meeting-session-orchestrator.cjs");
const { createTokenUsageTracker } = require("./token-usage-tracker.cjs");
const { createMeetingTranscriber } = require("./meeting-transcriber.cjs");

function setup(t, overrides = {}) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "aiga-meeting-"));
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const reopen = () => createContextStore({ baseDir, logger });
  const store = reopen();
  const profileId = store.listProfiles()[0].id;
  const project = store.saveProject({ name: "Checkout", context: "Pagamentos por Pix", useHistory: true });
  const prompts = [];
  const events = new EventEmitter();
  const deps = {
    logger, contextStore: store, tokenUsageTracker: createTokenUsageTracker({ logger }),
    settingsStore: { getPublicLlmSettings: () => ({ privacy: { allowCloudProcessingForMeetings: true } }) },
    emitRendererEvent: (key, data) => events.emit(key, data),
    createTranscriber: () => async chunk => chunk,
    llmProviderRegistry: { streamForFeature: async input => {
      prompts.push(input.ask);
      input.onEvent({ fullText: input.feature === "meetingActiveClassifier"
        ? '{"directedToUser":true,"confidence":0.9,"questionText":"Qual o prazo?"}' : "Entrega na sexta." });
    } },
    detectionDelayMs: 1, hybridIntervalMs: 20, ...overrides
  };
  const meeting = createMeetingSessionOrchestrator(deps);
  const start = extra => meeting.startSession({
    projectId: project.id, profileId, consentAccepted: true, useCloud: true, ...extra
  });
  const listen = name => once(events, name, { signal: AbortSignal.timeout(2000) });
  return { store, reopen, meeting, start, project, prompts, listen };
}

test("projetos e histórico persistem entre aberturas, inclusive após renomear", async t => {
  const { store, reopen, meeting, start, project, prompts } = setup(t);
  assert.throws(() => store.saveProject({ name: " checkout ", context: "" }), /único/);
  const other = store.saveProject({ name: "Infra", context: "Kubernetes" });
  store.appendTeamMemory({ fullSummary: "Ata antiga sem projeto" });
  for (const fullSummary of ["Primeira ata", "Segunda ata", "Terceira ata"]) {
    store.appendTeamMemory({ projectId: project.id, fullSummary });
  }
  store.appendTeamMemory({ projectId: other.id, fullSummary: "Segredo da infraestrutura" });
  const session = await start({ templateId: "daily", customPrompt: "Priorize dependências." });
  const id = session.sessionId;
  meeting.appendTranscript(id, "[Você] Vamos publicar na sexta.");
  assert.equal(prompts.length, 0);
  await meeting.stopSession(session);
  assert.match(prompts[0], /Pagamentos por Pix/);
  assert.match(prompts[0], /Segunda ata[\s\S]*Terceira ata/);
  assert.match(prompts[0], /Priorize dependências/);
  assert.match(prompts[0], /Daily/);
  assert.doesNotMatch(prompts[0], /Primeira ata|infraestrutura|antiga sem projeto/);
  store.saveProject({ ...project, name: "Pagamento", useHistory: false });
  assert.equal(reopen().listProjects()[0].name, "Pagamento");
  const entry = reopen().listTeamMemory().at(-1);
  assert.equal(entry.projectId, project.id);
  assert.equal(entry.fullSummary, "Entrega na sexta.");
  assert.match(entry.transcript, /publicar na sexta/);
  const next = await start();
  meeting.appendTranscript(next.sessionId, "Acompanhamento");
  await meeting.stopSession(next);
  assert.doesNotMatch(prompts[1], /Entrega na sexta|Terceira ata/);
});

test("consentimento, projeto válido e privacidade são verificados antes de capturar", async t => {
  const { start, meeting, store } = setup(t, { getEffectiveFlags: () => ({ forceLocalOnly: true }) });
  await assert.rejects(start({ consentAccepted: false }), /Confirme/);
  await assert.rejects(start({ projectId: "inexistente" }), /Projeto/);
  await assert.rejects(start(), /nuvem/);
  const s = await start({ useCloud: false });
  await assert.rejects(start({ useCloud: false }), /andamento/);
  meeting.cancelSession(s);
  assert.deepEqual(store.listTeamMemory(), []);
});

test("o encerramento aguarda as duas fontes, mantém a ordem e associa o áudio ao projeto", async t => {
  const chunks = [];
  const { meeting, start, store, project } = setup(t, {
    meetingAudioArchive: { saveChunk(data) { chunks.push(data); return { saved: true, dir: "dir" }; } },
    createTranscriber: () => async data => {
      if (data === "um") await new Promise(resolve => setTimeout(resolve, 30));
      return data;
    }
  });
  const session = await start();
  await Promise.all([
    meeting.processAudio({ ...session, source: "system", chunkBase64: "um" }),
    meeting.processAudio({ ...session, source: "microphone", chunkBase64: "dois" }),
    meeting.stopSession(session)
  ]);
  assert.deepEqual(chunks.map(c => c.projectId), [project.id, project.id]);
  const record = store.listTeamMemory()[0];
  assert.equal(record.transcript, "[Reunião] um\n[Você] dois\n");
  assert.equal(record.recordingDir, "dir");
});

test("alertas do modo ativo consideram o projeto e o prompt e ficam na ata correta", async t => {
  const { start, meeting, listen, prompts, store } = setup(t);
  const session = await start({ mode: "active", customPrompt: "Foco no cronograma" });
  const alert = listen("meeting:active:alert");
  meeting.appendTranscript(session.sessionId, "[Reunião] Qual o prazo?");
  const [card] = await alert;
  assert.equal(card.suggestedResponse, "Entrega na sexta.");
  await meeting.stopSession(session);
  assert.equal(store.listTeamMemory()[0].insights.length, 1);
  for (const prompt of prompts) {
    assert.match(prompt, /Pagamentos por Pix/);
    assert.match(prompt, /Foco no cronograma/);
  }
});

test("modo híbrido gera um resumo automático por mudança e respeita o contexto", async t => {
  const { start, meeting, listen, prompts } = setup(t);
  const session = await start({ mode: "hybrid", questionOnlyMode: true });
  const summary = listen("meeting:mid-summary");
  meeting.appendTranscript(session.sessionId, "[Você] Publicação confirmada.");
  await summary;
  await new Promise(resolve => setTimeout(resolve, 50));
  meeting.cancelSession(session);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Pagamentos por Pix/);
});

test("falha na geração preserva transcrição e o modo local não usa a nuvem", async t => {
  const { start, meeting, prompts, store } = setup(t);
  const session = await start({ useCloud: false });
  meeting.appendTranscript(session.sessionId, "Pauta importante.");
  await meeting.stopSession(session);
  const item = store.listTeamMemory()[0];
  assert.equal(item.transcript, "Pauta importante.");
  assert.match(item.fullSummary, /Llama/);
  assert.equal(prompts.length, 0);
});

test("transcrição de reunião usa o áudio no multipart e respeita a seleção local", async () => {
  const deps = {
    settingsStore: {
      getPublicLlmSettings: () => ({ providers: { openai: { enabled: true, hasApiKey: true } } }),
      getProviderApiKey: () => "test"
    },
    fetch: async (url, options) => {
      assert.match(url, /audio\/transcriptions$/);
      assert.equal(await options.body.get("file").text(), "áudio");
      return { ok: true, json: async () => ({ text: "Fala" }) };
    },
    whisperCliManager: { getStatus: () => ({ binaryPath: "cli", modelPath: "model" }),
      transcribeChunk: async () => ({ text: "Local" }) }
  };
  assert.equal(await createMeetingTranscriber(deps, true)(Buffer.from("áudio").toString("base64")), "Fala");
  assert.equal(await createMeetingTranscriber(deps, false)("abc"), "Local");
});

test("perguntas manuais usam o projeto e ficam fora da transcrição factual", async t => {
  const { start, meeting, prompts, store } = setup(t);
  const passive = await start();
  await assert.rejects(meeting.askQuestion({ ...passive, question: "Que riscos existem?" }), /ativas/);
  meeting.cancelSession(passive);
  const session = await start({ mode: "active" });
  meeting.appendTranscript(session.sessionId, "[Reunião] A entrega está em teste.");
  await meeting.askQuestion({ ...session, question: "Que riscos existem?" });
  await meeting.stopSession(session);
  assert.match(prompts[0], /Pagamentos por Pix/);
  assert.match(prompts[0], /está em teste/);
  assert.match(prompts[0], /Que riscos existem/);
  const item = store.listTeamMemory().at(-1);
  assert.equal(item.insights[0].source, "manual");
  assert.doesNotMatch(item.transcript, /riscos/);
  assert.doesNotMatch(prompts.at(-1), /Que riscos existem/);
});
