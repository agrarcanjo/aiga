/**
 * Traduz erros técnicos em mensagens acionáveis para o usuário final.
 */
function toActionableChatError(error) {
  const rawMessage = error instanceof Error ? error.message : "Erro desconhecido";
  const message = rawMessage.toLowerCase();

  if (message.includes("api key") || message.includes("unauth") || message.includes("401")) {
    return {
      errorCode: "AUTH_INVALID_API_KEY",
      errorMessage: rawMessage,
      actionableMessage: "Valide a API key do provedor em Configurações > IA e modelos e tente novamente.",
      retryable: false
    };
  }

  if (message.includes("no longer available") || message.includes("model not found") || (message.includes("404") && message.includes("model"))) {
    return {
      errorCode: "MODEL_NOT_AVAILABLE",
      errorMessage: rawMessage,
      actionableMessage: "Modelo indisponível. Escolha outro em Configurações > IA e modelos.",
      retryable: false
    };
  }

  if (message.includes("429") || message.includes("quota") || message.includes("rate limit") || message.includes("resource_exhausted")) {
    return {
      errorCode: "RATE_LIMIT",
      errorMessage: rawMessage,
      actionableMessage: "Limite de requisições do modelo atingido. Aguarde ou escolha outro modelo.",
      retryable: true
    };
  }

  // Antes de NETWORK: o SDK do Gemini prefixa todo erro HTTP com "Error fetching from <url>".
  if (/\b5(?:00|02|03|04|29)\b|service unavailable|overloaded|high demand|internal server error/.test(message)) {
    return {
      errorCode: "SERVER",
      errorMessage: rawMessage,
      actionableMessage: "O modelo está sobrecarregado ou instável no provedor (não é a sua internet). Tente novamente ou escolha outro modelo.",
      retryable: true
    };
  }

  if (message.includes("timeout") || message.includes("timed out") || message.includes("deadline")) {
    return {
      errorCode: "TIMEOUT",
      errorMessage: rawMessage,
      actionableMessage: "O modelo demorou demais para responder. Tente novamente ou escolha um modelo mais rápido.",
      retryable: true
    };
  }

  if (/network|fetch failed|failed to fetch|enotfound|econnre|eai_again/.test(message)) {
    return {
      errorCode: "NETWORK",
      errorMessage: rawMessage,
      actionableMessage: "Falha de rede. Verifique conexão com a internet e tente novamente.",
      retryable: true
    };
  }

  if (message.includes("local_only_privacy_mode_active") || message.includes("fallback cloud bloqueado")) {
    return {
      errorCode: "LOCAL_ONLY_PRIVACY_MODE_ACTIVE",
      errorMessage: rawMessage,
      actionableMessage: "Modo local-only ativo. Ajuste runtime local (modelo/binario) ou desative force local-only nas Feature flags.",
      retryable: false
    };
  }

  return {
    errorCode: "UNKNOWN",
    errorMessage: rawMessage,
    actionableMessage: "Erro inesperado. Revise Settings e tente novamente.",
    retryable: true
  };
}

module.exports = { toActionableChatError };
