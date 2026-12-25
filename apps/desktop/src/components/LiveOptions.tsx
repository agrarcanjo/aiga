import type { TranslationLanguageCode, TranslationPrefs, LiveCapture } from "@clone-perssua/shared-types";
import "./live.css";

const SOURCE_OPTIONS: { value: TranslationLanguageCode; label: string }[] = [
  { value: "en", label: "Inglês" },
  { value: "pt", label: "Português" },
  { value: "es", label: "Espanhol" },
  { value: "fr", label: "Francês" },
  { value: "de", label: "Alemão" },
  { value: "it", label: "Italiano" },
  { value: "auto", label: "Automático" },
];

const TARGET_OPTIONS = SOURCE_OPTIONS.filter((option) => option.value !== "auto");

export function LiveOptions({ prefs, onChange }: {
  prefs: TranslationPrefs;
  onChange: (prefs: TranslationPrefs) => void;
}) {
  const model = prefs.transcriptionModel || "gpt-live-transcribe";
  const capture = prefs.liveCapture ?? "system_loopback";
  const update = (change: Partial<TranslationPrefs>) => onChange({ ...prefs, ...change });
  function language(key: "sourceLanguage" | "microphoneLanguage", label: string) {
    return <label>{label}
      <select value={prefs[key] ?? "auto"} onChange={e => update({ [key]: e.target.value })}>
        {SOURCE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>;
  }

  return <>
    <div className="live-modes" role="group" aria-label="Modo do Live">
      <button type="button" aria-pressed={!prefs.liveInsights} onClick={() => update({ liveInsights: false })}>
        Legendas
      </button>
      <button type="button" aria-pressed={!!prefs.liveInsights}
        onClick={() => !prefs.liveInsights && update({ liveInsights: true, liveCapture: "both" })}>
        Live dinâmico · IA
      </button>
    </div>
    <div className="live-options" onMouseDown={e => e.stopPropagation()}>
      <label>Capturar
        <select value={capture} onChange={e => update({ liveCapture: e.target.value as LiveCapture })}>
          <option value="system_loopback">Computador</option>
          <option value="microphone">Microfone</option>
          <option value="both">Ambos</option>
        </select>
      </label>
      <label>Transcrever com
        <select value={prefs.liveEngine === "whisper" ? "whisper" : model}
          onChange={e => update(e.target.value === "whisper" ? { liveEngine: "whisper" } :
            { liveEngine: "realtime", transcriptionModel: e.target.value })}>
          <option value="gpt-live-transcribe">OpenAI contínuo</option>
          <option value="gpt-4o-mini-transcribe">OpenAI por fala</option>
          {!["gpt-live-transcribe", "gpt-4o-mini-transcribe"].includes(model) && <option value={model}>{model}</option>}
          <option value="whisper">Whisper local</option>
        </select>
      </label>
      <label>Traduzir para
        <select value={prefs.translateLive ? prefs.targetLanguage : "off"}
          onChange={e => update(e.target.value === "off" ? { translateLive: false } :
            { translateLive: true, targetLanguage: e.target.value as TranslationLanguageCode })}>
          <option value="off">Só original</option>
          {TARGET_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {capture !== "microphone" && language("sourceLanguage", "Idioma do computador")}
      {capture !== "system_loopback" && language("microphoneLanguage", "Idioma do microfone")}
      {(prefs.translateLive || prefs.liveInsights) && <label>{prefs.liveInsights ? "IA para texto" : "Tradução"}
        <select value={prefs.liveTranslator ?? "cloud"} onChange={e => update({ liveTranslator: e.target.value === "llama" ? "llama" : "cloud" })}>
          <option value="cloud">IA na nuvem</option>
          <option value="llama">Llama local</option>
        </select>
      </label>}
    </div>
  </>;
}
