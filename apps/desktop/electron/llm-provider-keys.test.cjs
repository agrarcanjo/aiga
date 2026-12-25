const test = require("node:test");
const assert = require("node:assert/strict");
const { createLlmProviderRegistry } = require("./llm-provider-registry.cjs");
const { createGeminiProvider } = require("./gemini-provider.cjs");
const { createOpenAiProvider } = require("./openai-provider.cjs");
const { createAnthropicProvider } = require("./anthropic-provider.cjs");

const logger = { info() {}, warn() {}, error() {} };

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

function createRegistry({ listModels, testConnection, savedKeys = {} }) {
  const provider = { streamAskResponse: async () => ({}), listModels, testConnection };
  return createLlmProviderRegistry({
    logger,
    settingsStore: {
      getPublicLlmSettings: () => ({ providers: {}, selection: {} }),
      getProviderApiKey: (id) => savedKeys[id] || ""
    },
    geminiProvider: provider,
    openaiProvider: provider,
    anthropicProvider: provider,
    localProvider: { isAvailable: () => false }
  });
}

test("chave válida com modelo indisponível continua válida, sem gerar conteúdo", async () => {
  const generation = [];
  const registry = createRegistry({
    listModels: async () => ["gemini-3.8-flash"],
    testConnection: async () => {
      generation.push(1);
      throw new Error("[404 Not Found] This model models/gemini-2.5-flash is no longer available");
    }
  });
  const result = await registry.checkProvider("gemini", "gemini-2.5-flash", "AIza-nova");
  assert.equal(result.ok, false);
  assert.equal(result.keyValid, true);
  assert.equal(result.modelOk, false);
  assert.match(result.message, /Chave válida/);
  assert.match(result.message, /gemini-2\.5-flash/);
  assert.match(result.message, /nao esta disponivel/);
  assert.deepEqual(generation, []);
});

test("validacao nao gera conteudo mesmo com a cota diaria estourada (429)", async () => {
  const generation = [];
  const registry = createRegistry({
    listModels: async () => ["gemini-3.8-flash"],
    testConnection: async () => {
      generation.push(1);
      throw new Error(
        "[429 Too Many Requests] You exceeded your current quota, generate_content_free_tier_requests, retry in 17h35m"
      );
    }
  });
  const result = await registry.checkProvider("gemini", "gemini-3.8-flash", "AIza-nova");
  assert.deepEqual(result, { ok: true, keyValid: true, modelOk: true, message: "Conexão OK." });
  assert.deepEqual(generation, []);
});

test("chave rejeitada pelo provedor é inválida", async () => {
  const generation = [];
  const registry = createRegistry({
    listModels: async () => {
      throw new Error("HTTP 400 ao listar modelos Gemini: API key not valid");
    },
    testConnection: async () => {
      generation.push(1);
      return true;
    }
  });
  const result = await registry.checkProvider("gemini", "gemini-3.8-flash", "chave-errada");
  assert.equal(result.ok, false);
  assert.equal(result.keyValid, false);
  assert.match(result.message, /Chave inválida/);
  assert.deepEqual(generation, []);
});

test("chave e modelo válidos retornam ok, sem gerar conteúdo", async () => {
  const seen = [];
  const registry = createRegistry({
    listModels: async (key) => {
      seen.push(["list", key]);
      return ["gpt-4o-mini"];
    },
    testConnection: async (key, model) => {
      seen.push(["test", key, model]);
      return true;
    }
  });
  const result = await registry.checkProvider("openai", "gpt-4o-mini", " sk-digitada ");
  assert.deepEqual(result, { ok: true, keyValid: true, modelOk: true, message: "Conexão OK." });
  assert.deepEqual(seen, [["list", "sk-digitada"]]);
});

test("sem chave digitada usa a chave salva; sem nenhuma, falha sem chamar a API", async () => {
  let calls = 0;
  const generation = [];
  const registry = createRegistry({
    listModels: async () => {
      calls += 1;
      return ["claude-x"];
    },
    testConnection: async () => {
      generation.push(1);
      return true;
    },
    savedKeys: { anthropic: "sk-ant-salva" }
  });
  assert.equal((await registry.checkProvider("anthropic", "claude-x")).ok, true);
  const missing = await registry.checkProvider("gemini", "gemini-3.8-flash");
  assert.equal(missing.keyValid, false);
  assert.match(missing.message, /ausente/);
  assert.equal(calls, 1);
  assert.deepEqual(generation, []);
});

test("listProviderModels usa a lista real de cada provedor", async () => {
  const registry = createRegistry({
    listModels: async () => ["modelo-da-conta"],
    testConnection: async () => true,
    savedKeys: { gemini: "k", openai: "k", anthropic: "k" }
  });
  for (const id of ["gemini", "openai", "anthropic"]) {
    assert.deepEqual(await registry.listProviderModels(id), ["modelo-da-conta"]);
  }
});

test("Gemini lista só modelos de geração, sem prefixo, com paginação e chave no header", async () => {
  const requests = [];
  const pages = [
    {
      models: [
        { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] }
      ],
      nextPageToken: "p2"
    },
    { models: [{ name: "models/gemini-3.8-pro", supportedGenerationMethods: ["generateContent"] }] }
  ];
  const provider = createGeminiProvider({
    logger,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), key: init.headers["x-goog-api-key"] });
      return jsonResponse(pages[requests.length - 1]);
    }
  });
  assert.deepEqual(await provider.listModels("AIza-test"), ["gemini-3.8-flash", "gemini-3.8-pro"]);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].key, "AIza-test");
  assert.ok(!requests[0].url.includes("AIza-test"));
  assert.match(requests[1].url, /pageToken=p2/);
});

test("Gemini com chave inválida lança erro com o status HTTP", async () => {
  const provider = createGeminiProvider({
    logger,
    fetchImpl: async () => jsonResponse({ error: { message: "API key not valid" } }, 400)
  });
  await assert.rejects(() => provider.listModels("ruim"), /HTTP 400/);
});

test("Anthropic lista modelos com paginação", async () => {
  const requests = [];
  const pages = [
    { data: [{ id: "claude-sonnet-4-20250514" }], has_more: true, last_id: "claude-sonnet-4-20250514" },
    { data: [{ id: "claude-3-5-haiku-latest" }], has_more: false }
  ];
  const provider = createAnthropicProvider({
    logger,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), headers: init.headers });
      return jsonResponse(pages[requests.length - 1]);
    }
  });
  assert.deepEqual(await provider.listModels("sk-ant"), [
    "claude-sonnet-4-20250514",
    "claude-3-5-haiku-latest"
  ]);
  assert.equal(requests[0].headers["x-api-key"], "sk-ant");
  assert.match(requests[1].url, /after_id=claude-sonnet-4-20250514/);
});

test("testConnection do Gemini valida pela lista, sem generateContent", async () => {
  const requests = [];
  const provider = createGeminiProvider({
    logger,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), method: init?.method || "GET" });
      return jsonResponse({
        models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }]
      });
    }
  });
  assert.equal(await provider.testConnection("AIza-test", "gemini-3.8-flash"), true);
  await assert.rejects(() => provider.testConnection("AIza-test", "gemini-2.5-flash"), /nao esta na lista/);
  assert.ok(requests.length >= 2);
  assert.ok(requests.every((request) => request.url.includes("/v1beta/models")));
  assert.ok(requests.every((request) => !request.url.includes("generateContent")));
});

test("testConnection da OpenAI valida pela lista, sem chamar /responses", async () => {
  const requests = [];
  const provider = createOpenAiProvider({
    logger,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), method: init?.method || "GET" });
      return jsonResponse({ data: [{ id: "gpt-4o-mini" }] });
    }
  });
  assert.equal(await provider.testConnection("sk-test", "gpt-4o-mini"), true);
  await assert.rejects(() => provider.testConnection("sk-test", "gpt-indisponivel"), /nao esta na lista/);
  assert.ok(requests.every((request) => request.url === "https://api.openai.com/v1/models"));
  assert.ok(requests.every((request) => request.method === "GET"));
});

test("testConnection da Anthropic valida pela lista, sem chamar /messages", async () => {
  const requests = [];
  const provider = createAnthropicProvider({
    logger,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), method: init?.method || "GET" });
      return jsonResponse({ data: [{ id: "claude-sonnet-4-20250514" }], has_more: false });
    }
  });
  assert.equal(await provider.testConnection("sk-ant", "claude-sonnet-4-20250514"), true);
  await assert.rejects(() => provider.testConnection("sk-ant", "claude-indisponivel"), /nao esta na lista/);
  assert.ok(requests.every((request) => request.url.startsWith("https://api.anthropic.com/v1/models")));
  assert.ok(requests.every((request) => request.method === "GET"));
});
