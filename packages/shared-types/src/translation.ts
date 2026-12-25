export type LiveSource = "system_loopback" | "microphone";
export type LiveCapture = LiveSource | "both";
export type LiveEngine = "realtime" | "whisper";

export interface LivePreferences {
  liveCapture?: LiveCapture;
  liveEngine?: LiveEngine;
  translateLive?: boolean;
  liveInsights?: boolean;
  liveTranslator?: "cloud" | "llama";
  microphoneLanguage?: TranslationLanguageCode;
}

export type TranslationLanguageCode =
  | "auto"
  | "pt"
  | "en"
  | "es"
  | "fr"
  | "de"
  | "it";

export interface TranslationSessionStartRequest extends LivePreferences {
  sourceLanguage?: TranslationLanguageCode;
  targetLanguage: TranslationLanguageCode;
  /** Obrigatório para iniciar captura (auditoria §12.7) */
  consentAccepted: boolean;
  consentTextVersion?: string;
}

export interface TranslationSessionStartResponse {
  sessionId: string;
  startedAtIso: string;
}

export interface TranslationSessionStopResponse {
  sessionId: string;
  status: "stopped";
}

export interface LiveInsightEvent {
  sessionId: string;
  itemId: string;
  source: LiveSource;
  question: string;
  answer: string;
}

export interface TranslationLineEvent {
  source?: LiveSource;
  sessionId: string;
  /** Mesmo id do parcial que esta linha substitui. */
  itemId?: string;
  originalText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  /** Do início da fala até a tradução pronta. */
  latencyMs: number;
  /** Do início da fala até a frase final do STT. */
  sttMs?: number;
  llmMs?: number;
  emittedAtIso: string;
}

/** Texto original ainda em transcrição; `text` vazio remove o parcial. */
export interface TranslationPartialEvent {
  source?: LiveSource;
  sessionId: string;
  itemId: string;
  text: string;
  translatedText?: string;
  emittedAtIso: string;
}

export type TranslationConnectionState =
  | "connecting"
  | "live"
  | "reconnecting"
  | "error"
  | "closed";

export interface TranslationPrefs extends LivePreferences {
  sourceLanguage: TranslationLanguageCode;
  targetLanguage: TranslationLanguageCode;
  overlayFontSize: number;
  overlayOpacity: number;
  historyLines: number;
  /** @deprecated Preferência antiga ignorada pelo Live de transcrição. */
  realtimeModel?: string;
  /** Modelo que transcreve o áudio dentro da sessão. */
  transcriptionModel?: string;
  /** @deprecated Overlay agora é sob demanda via ícone; default false */
  overlayEnabled?: boolean;
}

export interface TranslationSessionStatusResponse {
  active: boolean;
  sessionId?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  captureMode?: string;
  connection?: TranslationConnectionState;
  /** Média recente: do início da fala até o primeiro parcial. */
  firstPartialMs?: number;
  /** Média recente: do início da fala até a frase final do STT. */
  sttFinalMs?: number;
  /** Média recente da tradução no LLM. */
  llmMs?: number;
  avgLatencyMs?: number;
  maxLatencyMs?: number;
  linesEmitted?: number;
  useCloud?: boolean;
  overlayVisible?: boolean;
}
