// Routes LLM requests to gemini | openai | anthropic | local by feature,
// respecting providerPriority + allowFallback.
const { resolveSmartRoute, listCandidateRoutes, tierForTask } = require("./smart-model-router.cjs");
const { listModelCatalog } = require("./model-catalog.cjs");

// Tarefas complexas raciocinam mais antes de emitir o primeiro texto.
const FIRST_TEXT_TIMEOUT_MS = { standard: 20_000, high: 45_000 };

function createLlmProviderRegistry(dependencies) {
  const logger = dependencies.logger;
  const settingsStore = dependencies.settingsStore;
  const geminiProvider = dependencies.geminiProvider;
  const openaiProvider = dependencies.openaiProvider;
  const anthropicProvider = dependencies.anthropicProvider;
  const localProvider = dependencies.localProvider;
  const tokenUsageTracker = dependencies.tokenUsageTracker;
  const firstTextTimeoutMs = dependencies.firstTextTimeoutMs || FIRST_TEXT_TIMEOUT_MS;

  function resolveRoute(feature, input = {}) {
    if (input.routeOverride) {
      return input.routeOverride;
    }
    const settings = settingsStore.getPublicLlmSettings();
    const routeInput = {
      ...input,
      feature,
      localAvailable: localProvider?.isAvailable?.() !== false
    };
    // ASK e demais features (tradução, reunião) usam a mesma prioridade global.
    return resolveSmartRoute(settings, routeInput);
  }

  function getApiKey(providerId) {
    return settingsStore.getProviderApiKey(providerId);
  }

  async function streamOnce(route, input) {
    const requestId = input.requestId;
    const sessionId = input.sessionId || requestId;

    if (route.providerId === "local") {
      if (!localProvider.isAvailable()) {
        throw new Error("LOCAL_PROVIDER_UNAVAILABLE: runtime local indisponivel.");
      }
      return localProvider.streamAskResponse(input);
    }

    const apiKey = getApiKey(route.providerId);
    if (!apiKey) {
      throw new Error(
        `API key nao configurada para ${route.providerId}. Abra Configuracoes > IA e modelos.`
      );
    }

    if (tokenUsageTracker?.shouldBlockCloud(sessionId)) {
      throw new Error("TOKEN_BUDGET_EXCEEDED: limite de tokens da sessao atingido.");
    }

    if (tokenUsageTracker) {
      tokenUsageTracker.setSessionCloud(sessionId, true);
    }

    const onUsage = (usage) => {
      if (tokenUsageTracker) {
        tokenUsageTracker.recordUsage(sessionId, {
          ...usage,
          estimated: usage.estimated !== false
        });
      }
    };

    const providerInput = {
      ...input,
      apiKey,
      modelId: route.modelId,
      onUsage,
      onEvent: (event) =>
        input.onEvent({
          ...event,
          providerId: route.providerId,
          modelId: route.modelId,
          selectionProfile: route.profile || input.selectionProfile,
          taskKind: route.taskKind || input.taskKind
        })
    };

    logger.info("LlmProviderRegistry route", {
      requestId,
      feature: input.feature || "ask",
      providerId: route.providerId,
      modelId: route.modelId,
      reason: route.reason
    });

    if (route.providerId === "openai") {
      return openaiProvider.streamAskResponse(providerInput);
    }
    if (route.providerId === "anthropic") {
      return anthropicProvider.streamAskResponse(providerInput);
    }
    return geminiProvider.streamAskResponse(providerInput);
  }

  /**
   * Executa uma rota e registra a latência até o primeiro texto. Com timeoutMs, desiste
   * se nada chegar no prazo e ignora eventos atrasados, para o próximo provedor assumir.
   */
  async function streamWithDeadline(route, input, timeoutMs) {
    const controller = new AbortController();
    const startedAt = Date.now();
    let abandoned = false;
    let gotText = false;
    let timer = null;
    const deadline = new Promise((_resolve, reject) => {
      if (!timeoutMs) return;
      timer = setTimeout(() => {
        abandoned = true;
        reject(new Error(`TIMEOUT: ${route.modelId} nao respondeu em ${timeoutMs} ms.`));
        controller.abort();
      }, timeoutMs);
    });
    const onEvent = (event) => {
      if (abandoned) return;
      if (!gotText && event.fullText) {
        gotText = true;
        clearTimeout(timer);
        logger.info("LlmProviderRegistry first text", {
          requestId: input.requestId,
          providerId: route.providerId,
          modelId: route.modelId,
          latencyMs: Date.now() - startedAt
        });
      }
      input.onEvent(event);
    };
    try {
      return await Promise.race([
        streamOnce(route, { ...input, onEvent, signal: controller.signal }),
        deadline
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function streamForFeature(input) {
    const feature = input.feature || "ask";
    const settings = settingsStore.getPublicLlmSettings();
    const allowFallback = settings.selection?.allowFallback !== false;

    let candidates;
    if (input.routeOverride) {
      candidates = [input.routeOverride, ...(input.fallbackRoutes || [])];
    } else {
      candidates = listCandidateRoutes(settings, {
        ...input,
        feature,
        localAvailable: localProvider?.isAvailable?.() !== false
      });
    }

    // A tradução local usa o llama-server diretamente. O provider local simulado
    // não pode produzir uma legenda nem servir como fallback de tradução.
    if (feature === "translation" || feature === "liveInsights") {
      candidates = candidates.filter(route => route.providerId !== "local");
    }
    if (!candidates.length) {
      throw new Error(
        "Nenhum provedor LLM disponivel. Configure uma API key em Configuracoes > IA e modelos."
      );
    }

    if (!allowFallback) {
      candidates = candidates.slice(0, 1);
    }

    let lastError = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const route = candidates[i];
      try {
        // Sem próximo provedor não há por que desistir: uma resposta lenta é melhor que nenhuma.
        const limit =
          tierForTask(route.taskKind) === "high" ? firstTextTimeoutMs.high : firstTextTimeoutMs.standard;
        return await streamWithDeadline(
          route,
          { ...input, feature },
          i < candidates.length - 1 ? limit : 0
        );
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        const hasNext = i < candidates.length - 1 && allowFallback;
        logger.warn("LlmProviderRegistry provider failed", {
          feature,
          providerId: route.providerId,
          modelId: route.modelId,
          message,
          willFallback: hasNext
        });
        if (!hasNext) {
          throw new Error(friendlyProviderError(error, route.providerId, route.modelId));
        }
      }
    }

    throw lastError || new Error("Falha em todos os provedores LLM da prioridade.");
  }

  async function streamAskResponse(input) {
    return streamForFeature({ ...input, feature: "ask" });
  }

  async function streamMeetingSummary(input) {
    return streamForFeature({ ...input, feature: "meetingSummary" });
  }

  async function testProvider(providerId, modelId, candidateApiKey) {
    const apiKey = candidateApiKey?.trim() || getApiKey(providerId);
    if (!apiKey) {
      throw new Error("API key ausente.");
    }
    if (providerId === "openai") {
      return openaiProvider.testConnection(apiKey, modelId);
    }
    if (providerId === "anthropic") {
      return anthropicProvider.testConnection(apiKey, modelId);
    }
    return geminiProvider.testConnection(apiKey, modelId);
  }

  function providerFor(providerId) {
    if (providerId === "openai") return openaiProvider;
    if (providerId === "anthropic") return anthropicProvider;
    return geminiProvider;
  }

  async function listProviderModels(providerId, candidateApiKey) {
    const apiKey = candidateApiKey?.trim() || getApiKey(providerId);
    if (!apiKey) throw new Error("API key ausente.");
    const provider = providerFor(providerId);
    if (typeof provider?.listModels === "function") {
      return provider.listModels(apiKey);
    }
    return listModelCatalog()
      .filter((model) => model.providerId === providerId)
      .map((model) => model.modelId);
  }

  /**
   * Resumo curto e em portugues para erros crus dos providers. Sem isto, um 429
   * do Gemini volta com o JSON inteiro da Google (quota/resets/violations).
   */
  function friendlyProviderError(error, providerId, modelId) {
    const raw = error instanceof Error ? error.message : String(error);
    const subject = providerId ? ` em ${providerId}` : "";
    const modelPart = modelId ? ` (${modelId})` : "";
    if (/\b429\b|too many requests|quota|resource_exhausted|rate.?limit/i.test(raw)) {
      return `Cota excedida (429)${subject}${modelPart}. Aguarde o reset da cota ou use outro provedor/modelo na prioridade.`;
    }
    if (/\b404\b|no longer available|model not found|not_found/i.test(raw)) {
      return `Modelo ${modelId || "padrao"} indisponivel (404)${subject}. Atualize os modelos em Configuracoes > IA e modelos.`;
    }
    return raw.slice(0, 300);
  }

  /**
   * Valida a chave listando os modelos da conta e confere se o modelo
   * escolhido esta na lista. Nao gera conteudo: gerar um "ping" consumiria
   * a cota diaria de geracao (ex.: 20 req/dia no tier gratuito do Gemini),
   * e este teste roda sozinho ao abrir as configuracoes.
   * Chave válida + modelo fora da lista não invalida a chave.
   */
  async function checkProvider(providerId, modelId, candidateApiKey) {
    const apiKey = candidateApiKey?.trim() || getApiKey(providerId);
    if (!apiKey) {
      return { ok: false, keyValid: false, modelOk: false, message: "API key ausente." };
    }
    let modelIds;
    try {
      modelIds = await listProviderModels(providerId, apiKey);
    } catch (error) {
      return {
        ok: false,
        keyValid: false,
        modelOk: false,
        message: `Chave inválida: ${friendlyProviderError(error, providerId, modelId)}`
      };
    }
    const normalize = (id) => String(id || "").trim().replace(/^models\//i, "").toLowerCase();
    const wanted = normalize(modelId);
    if (!wanted) {
      return { ok: true, keyValid: true, modelOk: true, message: "Conexão OK." };
    }
    if (!(modelIds || []).some((id) => normalize(id) === wanted)) {
      return {
        ok: false,
        keyValid: true,
        modelOk: false,
        message: `Chave válida, mas o modelo ${modelId} nao esta disponivel para esta chave. Atualize os modelos ou escolha outro modelo padrao.`
      };
    }
    return { ok: true, keyValid: true, modelOk: true, message: "Conexão OK." };
  }

  return {
    streamAskResponse,
    streamMeetingSummary,
    streamForFeature,
    testProvider,
    checkProvider,
    resolveRoute,
    listProviderModels,
    listCandidateRoutes: (feature, input = {}) =>
      listCandidateRoutes(settingsStore.getPublicLlmSettings(), {
        ...input,
        feature,
        localAvailable: localProvider?.isAvailable?.() !== false
      })
  };
}

module.exports = { createLlmProviderRegistry };
