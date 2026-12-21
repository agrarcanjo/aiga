import { useEffect, useState } from "react";
import type { TranslationLanguageCode, TranslationPrefs } from "@clone-perssua/shared-types";
import { buildModelOptions, isRealtimeSessionModel, isTranscriptionModel } from "../lib/modelOptions";
import { ModelCombobox } from "./ModelCombobox";
import { TranscriptionPacksSettings } from "./TranscriptionPacksSettings";

const C = {
  text: "#e5e5e5",
  textMuted: "#888",
  success: "#22c55e",
  border: "#2e2e2e",
};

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

interface TranslationSettingsProps {
  inputStyle: React.CSSProperties;
  primaryBtn: React.CSSProperties;
  secondaryBtn: React.CSSProperties;
}

export function TranslationSettings({
  inputStyle,
  primaryBtn,
  secondaryBtn,
}: TranslationSettingsProps): JSX.Element {
  const [prefs, setPrefs] = useState<TranslationPrefs>({
    sourceLanguage: "en",
    targetLanguage: "pt",
    overlayFontSize: 14,
    overlayOpacity: 0.92,
    historyLines: 8,
    realtimeModel: "gpt-realtime-1.5",
    transcriptionModel: "gpt-4o-mini-transcribe",
    overlayEnabled: false,
  });
  const [status, setStatus] = useState("");
  const [openaiModels, setOpenaiModels] = useState<string[] | undefined>();
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsStatus, setModelsStatus] = useState("");

  useEffect(() => {
    void window.desktopApi.getSettings().then((r) => {
      if (r.settings.translationPrefs) {
        setPrefs(r.settings.translationPrefs);
      }
    });
    void refreshModels();
  }, []);

  async function refreshModels(): Promise<void> {
    setLoadingModels(true);
    setModelsStatus("");
    try {
      const result = await window.desktopApi.getLlmSettings();
      if (!result.llm.providers.openai.hasApiKey) {
        setModelsStatus("Salve a chave da API da OpenAI em IA e modelos.");
        return;
      }
      const listed = await window.desktopApi.listLlmProviderModels("openai");
      if (listed.ok === false) throw new Error(listed.message || "Falha na consulta à OpenAI.");
      setOpenaiModels(listed.modelIds);
      const realtimeCount = listed.modelIds.filter(isRealtimeSessionModel).length;
      const transcriptionCount = listed.modelIds.filter(isTranscriptionModel).length;
      setModelsStatus(`Opções da conta: ${realtimeCount} para Realtime e ${transcriptionCount} para transcrição.`);
    } catch (error) {
      setModelsStatus(error instanceof Error ? error.message : "Falha ao atualizar modelos.");
    } finally {
      setLoadingModels(false);
    }
  }

  async function save(): Promise<void> {
    await window.desktopApi.saveSettings({
      translationPrefs: { ...prefs, overlayEnabled: false },
    });
    setStatus("Preferências de tradução salvas.");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <label style={{ color: C.textMuted, fontSize: 12 }}>Idioma origem</label>
      <select
        value={prefs.sourceLanguage || "en"}
        onChange={(e) =>
          setPrefs({ ...prefs, sourceLanguage: e.target.value as TranslationLanguageCode })
        }
        onMouseDown={(e) => e.stopPropagation()}
        style={{ ...inputStyle, userSelect: "auto", WebkitUserSelect: "auto" } as React.CSSProperties}
      >
        {SOURCE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <label style={{ color: C.textMuted, fontSize: 12 }}>Idioma destino</label>
      <select
        value={prefs.targetLanguage}
        onChange={(e) =>
          setPrefs({ ...prefs, targetLanguage: e.target.value as TranslationLanguageCode })
        }
        onMouseDown={(e) => e.stopPropagation()}
        style={{ ...inputStyle, userSelect: "auto", WebkitUserSelect: "auto" } as React.CSSProperties}
      >
        {TARGET_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <button type="button" style={secondaryBtn} disabled={loadingModels} onClick={() => void refreshModels()}>
        {loadingModels ? "Consultando OpenAI…" : "Atualizar modelos da OpenAI"}
      </button>
      {modelsStatus && <span role="status" style={{ color: C.textMuted, fontSize: 12 }}>{modelsStatus}</span>}
      <label style={{ color: C.textMuted, fontSize: 12 }}>Modelo da sessão Realtime</label>
      <p style={{ color: C.textMuted, fontSize: 11, margin: 0, lineHeight: 1.45 }}>
        Modelo usado para abrir a conexão de áudio ao vivo. Se o modelo desejado não aparecer,
        digite o ID oficial e escolha “Usar”.
      </p>
      <ModelCombobox
        ariaLabel="Modelo da sessão Realtime"
        value={prefs.realtimeModel || "gpt-realtime-1.5"}
        loading={loadingModels}
        options={buildModelOptions(
          ["gpt-realtime-1.5"],
          openaiModels,
          prefs.realtimeModel || "gpt-realtime-1.5",
          isRealtimeSessionModel
        )}
        onChange={(realtimeModel) => setPrefs({ ...prefs, realtimeModel })}
      />
      <label style={{ color: C.textMuted, fontSize: 12 }}>Modelo de transcrição</label>
      <p style={{ color: C.textMuted, fontSize: 11, margin: 0, lineHeight: 1.45 }}>
        Use um modelo de transcrição compatível com a sessão Realtime. A disponibilidade na conta
        é confirmada ao iniciar as legendas.
      </p>
      <ModelCombobox
        ariaLabel="Modelo de transcrição"
        value={prefs.transcriptionModel || "gpt-4o-mini-transcribe"}
        loading={loadingModels}
        options={buildModelOptions(
          ["gpt-4o-mini-transcribe"],
          openaiModels,
          prefs.transcriptionModel || "gpt-4o-mini-transcribe",
          isTranscriptionModel
        )}
        onChange={(transcriptionModel) => setPrefs({ ...prefs, transcriptionModel })}
      />
      <label style={{ color: C.textMuted, fontSize: 12 }}>
        Tamanho da fonte no overlay flutuante: {prefs.overlayFontSize}px
      </label>
      <input
        type="range"
        min={12}
        max={24}
        value={prefs.overlayFontSize}
        onChange={(e) => setPrefs({ ...prefs, overlayFontSize: Number(e.target.value) })}
      />
      <label style={{ color: C.textMuted, fontSize: 12 }}>
        Opacidade do painel de legendas: {Math.round((prefs.overlayOpacity || 0.92) * 100)}%
      </label>
      <input
        type="range"
        min={0.5}
        max={1}
        step={0.02}
        value={prefs.overlayOpacity}
        onChange={(e) => setPrefs({ ...prefs, overlayOpacity: Number(e.target.value) })}
      />
      <label style={{ color: C.textMuted, fontSize: 12 }}>
        Linhas de histórico na UI: {prefs.historyLines}
      </label>
      <input
        type="range"
        min={4}
        max={20}
        value={prefs.historyLines}
        onChange={(e) => setPrefs({ ...prefs, historyLines: Number(e.target.value) })}
      />
      <button type="button" style={primaryBtn} onClick={() => void save()}>
        Salvar tradução
      </button>
      {status && <span style={{ color: C.success, fontSize: 12 }}>{status}</span>}

      <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 16, marginTop: 8 }}>
        <p style={{ color: C.textMuted, fontSize: 12, margin: "0 0 12px", lineHeight: 1.5 }}>
          Os pacotes Whisper abaixo são usados na transcrição de reuniões gravadas (local, sem
          tempo real), não nas legendas ao vivo.
        </p>
        <TranscriptionPacksSettings
          inputStyle={inputStyle}
          primaryBtn={primaryBtn}
          secondaryBtn={secondaryBtn}
        />
      </div>
    </div>
  );
}
