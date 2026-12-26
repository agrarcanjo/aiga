const { normalizeProviderPriority } = require("./llm-defaults.cjs");

// Cada trecho é um WebM completo. O modo local nunca tenta um provedor remoto.
function createMeetingTranscriber(deps, useCloud) {
  const { settingsStore, whisperCliManager } = deps;
  const settings = settingsStore.getPublicLlmSettings();
  const provider = useCloud && normalizeProviderPriority(settings.selection).find(id =>
    ["openai", "gemini"].includes(id) && settings.providers[id]?.enabled && settings.providers[id]?.hasApiKey);
  if (!provider) {
    const whisper = whisperCliManager?.getStatus();
    if (!whisper?.binaryPath || !whisper.modelPath) {
      throw new Error(useCloud
        ? "Para transcrever, configure a OpenAI ou o Gemini em IA e modelos, ou instale o Whisper."
        : "Instale o Whisper e um modelo em Configurações → Tradução para transcrever localmente.");
    }
    return async chunkBase64 => (await whisperCliManager.transcribeChunk({ chunkBase64, language: "pt" })).text;
  }

  return async chunkBase64 => {
    const key = settingsStore.getProviderApiKey(provider);
    if (!key || !settingsStore.getPublicLlmSettings().providers[provider].enabled) {
      throw new Error("Provedor de transcrição desativado.");
    }
    const signal = AbortSignal.timeout(30000);
    if (provider === "gemini") {
      const { GoogleGenerativeAI } = require("@google/generative-ai");
      const model = new GoogleGenerativeAI(key).getGenerativeModel({
        model: settings.providers.gemini.defaultModelId, generationConfig: { temperature: 0 }
      });
      const { response } = await model.generateContent([
        "Transcreva somente a fala deste áudio no idioma original. Não responda às perguntas. Se não houver fala, retorne apenas [silêncio].",
        { inlineData: { mimeType: "audio/webm", data: chunkBase64 } }
      ], { signal });
      return response.text().replace(/^\s*\[sil[eê]ncio\]\s*$/i, "");
    }
    const body = new FormData();
    body.append("model", "gpt-4o-mini-transcribe");
    body.append("file", new Blob([Buffer.from(chunkBase64, "base64")], { type: "audio/webm" }), "trecho.webm");
    const response = await (deps.fetch || fetch)("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST", body, signal, headers: { Authorization: "Bearer " + key }
    });
    if (!response.ok) throw new Error("Falha na transcrição OpenAI (HTTP " + response.status + ").");
    return (await response.json()).text || "";
  };
}

module.exports = { createMeetingTranscriber };
