const test = require("node:test");
const assert = require("node:assert/strict");
const { createLlmProviderRegistry } = require("./llm-provider-registry.cjs");

function createRegistry(options = {}) {
  const calls = [];
  const settings = {
    providers: {
      openai: { enabled: true, hasApiKey: true, defaultModelId: "gpt-5.6-terra" },
      gemini: {
        enabled: options.geminiEnabled !== false,
        hasApiKey: true,
        defaultModelId: "gemini-3.5-flash-lite"
      },
      anthropic: { enabled: false, hasApiKey: false, defaultModelId: "claude-3-5-haiku-latest" }
    },
    routing: {
      ask: { providerId: "gemini", modelId: "gemini-3.5-flash" },
      translation: { providerId: "gemini", modelId: "gemini-3.5-flash-lite" }
    },
    selection: {
      profile: "auto",
      providerPriority: options.priority || ["gemini", "openai"],
      allowFallback: options.allowFallback !== false,
      customMode: "model",
      customRoute: { providerId: "openai", modelId: "gpt-5.6-terra" },
      customTaskKind: "translation"
    }
  };

  const registry = createLlmProviderRegistry({
    logger: { info() {}, warn() {}, error() {} },
    firstTextTimeoutMs: { standard: 20, high: 20 },
    settingsStore: {
      getPublicLlmSettings: () => settings,
      getProviderApiKey: (id) => (id === "anthropic" ? "" : `key-${id}`)
    },
    geminiProvider: {
      streamAskResponse: async (input) => {
        calls.push("gemini");
        if (options.hangGemini) {
          return options.hangGemini(input);
        }
        if (options.failGemini) {
          throw new Error(options.failGeminiMessage || "Gemini 402 Payment Required");
        }
        return { ok: true, provider: "gemini" };
      }
    },
    openaiProvider: {
      streamAskResponse: async () => {
        calls.push("openai");
        return { ok: true, provider: "openai" };
      }
    },
    anthropicProvider: {
      streamAskResponse: async () => {
        calls.push("anthropic");
        return { ok: true, provider: "anthropic" };
      }
    },
    localProvider: {
      isAvailable: () => false,
      streamAskResponse: async () => {
        calls.push("local");
        return { ok: true, provider: "local" };
      }
    },
    tokenUsageTracker: {
      shouldBlockCloud: () => false,
      setSessionCloud() {},
      recordUsage() {}
    }
  });

  return { registry, calls, settings };
}

test("translation resolveRoute respeita prioridade OpenAI acima do routing.gemini", () => {
  const { registry } = createRegistry({ priority: ["openai", "gemini"] });
  const route = registry.resolveRoute("translation", { ask: "traduza" });
  assert.equal(route.providerId, "openai");
});

test("translation faz fallback para OpenAI quando Gemini falha", async () => {
  const { registry, calls } = createRegistry({
    priority: ["gemini", "openai"],
    failGemini: true,
    allowFallback: true
  });
  const result = await registry.streamForFeature({
    feature: "translation",
    requestId: "t1",
    sessionId: "s1",
    ask: "hello",
    onEvent: () => {}
  });
  assert.equal(result.provider, "openai");
  assert.deepEqual(calls, ["gemini", "openai"]);
});

test("sem allowFallback nao tenta o proximo provedor", async () => {
  const { registry, calls } = createRegistry({
    priority: ["gemini", "openai"],
    failGemini: true,
    allowFallback: false
  });
  await assert.rejects(
    () =>
      registry.streamForFeature({
        feature: "translation",
        requestId: "t2",
        sessionId: "s2",
        ask: "hello",
        onEvent: () => {}
      }),
    /402 Payment Required/
  );
  assert.deepEqual(calls, ["gemini"]);
});

test("429 de cota vira mensagem curta, sem despejar o erro cru do provedor", async () => {
  const { registry, calls } = createRegistry({
    priority: ["gemini", "openai"],
    failGemini: true,
    allowFallback: false,
    failGeminiMessage:
      "[GoogleGenerativeAI Error]: [429 Too Many Requests] You exceeded your current quota " +
      "generate_content_free_tier_requests, model gemini-3.8-flash, retry in 17h35m " +
      '[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","quotaValue":"20"}]'
  });
  await assert.rejects(
    () =>
      registry.streamForFeature({
        feature: "translation",
        requestId: "t429",
        sessionId: "s429",
        ask: "hello",
        onEvent: () => {}
      }),
    (error) => {
      assert.match(error.message, /Cota excedida \(429\)/);
      assert.ok(!error.message.includes("generate_content_free_tier_requests"));
      assert.ok(!error.message.includes("google.rpc"));
      assert.ok(error.message.length < 300);
      return true;
    }
  );
  assert.deepEqual(calls, ["gemini"]);
});

test("404 de modelo indisponivel vira mensagem curta", async () => {
  const { registry } = createRegistry({
    priority: ["gemini", "openai"],
    failGemini: true,
    allowFallback: false,
    failGeminiMessage:
      "[404 Not Found] This model models/gemini-2.5-flash is no longer available to new users."
  });
  await assert.rejects(
    () =>
      registry.streamForFeature({
        feature: "translation",
        requestId: "t404",
        sessionId: "s404",
        ask: "hello",
        onEvent: () => {}
      }),
    /indisponivel \(404\)/
  );
});

const chatInput = (registry, onEvent = () => {}) => ({
  requestId: "c1",
  sessionId: "sc1",
  ask: "oi",
  routeOverride: registry.resolveRoute("ask", { ask: "oi" }),
  fallbackRoutes: registry.listCandidateRoutes("ask", { ask: "oi" }).slice(1),
  onEvent
});

test("chat com rota escolhida passa para a OpenAI quando o Gemini devolve 503", async () => {
  const { registry, calls } = createRegistry({
    failGemini: true,
    failGeminiMessage: "[503 Service Unavailable] high demand"
  });
  const result = await registry.streamAskResponse(chatInput(registry));
  assert.equal(result.provider, "openai");
  assert.deepEqual(calls, ["gemini", "openai"]);
});

test("Gemini sem resposta no prazo é cancelado e seus eventos atrasados são ignorados", async () => {
  let late;
  const events = [];
  const { registry, calls } = createRegistry({
    hangGemini: (input) => {
      late = input;
      return new Promise(() => {});
    }
  });
  const result = await registry.streamAskResponse(chatInput(registry, (event) => events.push(event)));
  assert.equal(result.provider, "openai");
  assert.deepEqual(calls, ["gemini", "openai"]);
  assert.equal(late.signal.aborted, true);
  late.onEvent({ status: "chunk", fullText: "atrasado" });
  assert.equal(events.length, 0);
});

test("resposta que já começou não é interrompida pelo prazo", async () => {
  const { registry, calls } = createRegistry({
    hangGemini: async (input) => {
      input.onEvent({ status: "chunk", fullText: "início" });
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { provider: "gemini" };
    }
  });
  const result = await registry.streamAskResponse(chatInput(registry));
  assert.equal(result.provider, "gemini");
  assert.deepEqual(calls, ["gemini"]);
});

test("sem outro provedor, espera a resposta lenta em vez de desistir", async () => {
  const { registry } = createRegistry({
    allowFallback: false,
    hangGemini: async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { provider: "gemini" };
    }
  });
  const result = await registry.streamAskResponse(chatInput(registry));
  assert.equal(result.provider, "gemini");
});

test("Gemini desabilitado e pulado na prioridade", async () => {
  const { registry, calls } = createRegistry({
    priority: ["gemini", "openai"],
    geminiEnabled: false,
    failGemini: true
  });
  const result = await registry.streamForFeature({
    feature: "translation",
    requestId: "t3",
    sessionId: "s3",
    ask: "hello",
    onEvent: () => {}
  });
  assert.equal(result.provider, "openai");
  assert.deepEqual(calls, ["openai"]);
});
