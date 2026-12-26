import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Activity, Check, ExternalLink, FolderOpen, Mic, MonitorSpeaker, Radio, RotateCcw, Square, Volume2 } from "lucide-react";
import { AudioCaptureHud, useMicrophoneLevel } from "./AudioCaptureHud";
import { openCaptureStream, systemOutput } from "../lib/systemAudioCapture";
import { OutputNotice } from "./OutputNotice";
import "./audioCapture.css";

type Mode = "microphone" | "system_loopback";
type Input = Awaited<ReturnType<typeof openCaptureStream>>;
type Reading = { source: Mode; stream: MediaStream; timed: boolean };
type Result = { ok: boolean; message: string };
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const api = window.desktopApi;

function Meter({ reading, onResult }: { reading: Reading; onResult: (result: Result) => void }) {
  const mic = reading.source === "microphone";
  const level = useMicrophoneLevel(reading.stream, true, {
    mode: reading.source, label: mic ? "Microfone" : "Computador",
  });
  const peak = useRef(-90);
  useEffect(() => {
    peak.current = Math.max(peak.current, level?.peakDbFs ?? -90);
  }, [level]);

  useEffect(() => {
    if (!reading.timed) return;
    const timer = setTimeout(() => {
      const ok = peak.current > -60;
      onResult({ ok, message: ok ? "Sinal detectado · pico de " + peak.current + " dB"
        : mic ? "Sem sinal. Confira o dispositivo na aba Microfone."
          : "Sem sinal. Reproduza um áudio e confira se o aplicativo usa a saída padrão do Windows." });
    }, 3000);
    return () => clearTimeout(timer);
  }, [reading, onResult, mic]);

  return <>
    <AudioCaptureHud level={level} compact/>
    <p>{mic ? "Fale ao microfone." : "Reproduza um vídeo ou o áudio da reunião."}</p>
  </>;
}

export function AudioCaptureSettings() {
  const [mode, setMode] = useState<Mode>("system_loopback");
  const [mic, setMic] = useState({ id: "", label: "" });
  const [windows, setWindows] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [record, setRecord] = useState(false);
  const [folder, setFolder] = useState("");
  const savedFolder = useRef("");
  const [defaultPath, setDefaultPath] = useState("");
  const [result, setResult] = useState<Result>();
  const [opening, setOpening] = useState(false);
  const [reading, setReading] = useState<Reading>();
  const capture = useRef<Input>();
  const request = useRef(0);
  const output = useSyncExternalStore(systemOutput.subscribe, systemOutput.snapshot);

  const release = useCallback(() => {
    request.current++;
    capture.current?.close();
    capture.current = undefined;
  }, []);

  const stop = useCallback((final?: Result) => {
    release();
    setReading(undefined);
    setOpening(false);
    setResult(final);
  }, [release]);

  useEffect(() => {
    let disposed = false;
    void Promise.all([api.getSettings(), api.getAudioRecordingsDefaults(), api.listAudioSources()])
      .then(([{ settings }, defaults, sources]) => {
        if (disposed) return;
        const ac = settings.audioCapture;
        setMode(ac?.mode === "microphone" ? "microphone" : "system_loopback");
        setWindows(sources.platformSupported !== false);
        setMic({ id: settings.selectedAudioInputDeviceId || "", label: settings.selectedAudioInputDeviceLabel || "Microfone padrão" });
        setRecord(ac?.saveRecordings ?? defaults.saveRecordings);
        setDefaultPath(defaults.defaultPath);
        savedFolder.current = ac?.recordingsPath || defaults.recordingsPath || defaults.defaultPath;
        setFolder(savedFolder.current);
        setReady(true);
      }).catch(e => setError(errorText(e)));
    return () => {
      disposed = true;
      release();
    };
  }, [release]);

  useEffect(() => {
    setResult(undefined);
  }, [output.label]);

  async function save(patch: Parameters<typeof api.saveAudioCapture>[0]) {
    setError("");
    setSaving(true);
    setSaved(false);
    try {
      const { audioCapture } = await api.saveAudioCapture(patch);
      if (audioCapture) {
        setMode(audioCapture.mode === "microphone" ? "microphone" : "system_loopback");
        setRecord(!!audioCapture.saveRecordings);
        savedFolder.current = audioCapture.recordingsPath || defaultPath;
        setFolder(savedFolder.current);
      }
      setSaved(true);
    } catch (e) {
      setError(errorText(e));
    } finally { setSaving(false); }
  }

  async function monitor(source: Mode, timed: boolean) {
    stop();
    const id = request.current;
    setOpening(true);
    try {
      const input = await openCaptureStream(source, mic.id);
      if (id !== request.current) { input.close(); return; }
      capture.current = input;
      if (source === "microphone") input.audioStream.getAudioTracks()[0].onended = () =>
        stop({ ok: false, message: "Microfone desconectado." });
      setReading({ source, stream: input.audioStream, timed });
      setOpening(false);
    } catch (e) {
      if (id === request.current) stop({ ok: false, message: errorText(e) });
    }
  }

  async function pickFolder() {
    try {
      const selection = await api.pickAudioRecordingsFolder();
      if (!selection.canceled && selection.path) await save({ recordingsPath: selection.path });
    } catch (e) { setError(errorText(e)); }
  }

  const computer = mode === "system_loopback";
  const disabled = !ready || saving;
  const active = reading || opening;
  const testSource = (source: Mode) => <div className="audio-actions">
    {active ? <>
      <button type="button" onClick={() => stop()}><Square size={13}/>Parar {opening ? "abertura" : reading?.timed ? "teste" : "medidor"}</button>
      {reading?.source === "system_loopback" && !reading.timed && output.phase === "ready" &&
        <button type="button" onClick={systemOutput.reconnect}><RotateCcw size={15}/>Reconectar saída</button>}
    </> :
      <>
        <button type="button" className="audio-primary" onClick={() => monitor(source, true)}><Activity size={15}/>Testar por 3 s</button>
        <button type="button" onClick={() => monitor(source, false)}><Radio size={15}/>Medidor ao vivo</button>
        {computer && <button type="button" onClick={() => monitor("microphone", true)}><Mic size={15}/>Testar microfone</button>}
      </>}
  </div>;

  return <section className="audio-settings">
    <div className="audio-heading"><strong>Fontes da reunião</strong>
      {saving ? <small>Salvando…</small> : saved && <small role="status"><Check size={13}/>Salvo</small>}
    </div>
    <div className="audio-modes">
      {(["system_loopback", "microphone"] as const).map(option => <button key={option} type="button"
        disabled={disabled || (!windows && option !== "microphone")} aria-pressed={mode === option}
        onClick={() => {
          if (mode === option) return;
          stop();
          void save({ mode: option, deviceId: option === "system_loopback" ? "default" : "" });
        }}>
        {option === "microphone" ? <><Mic size={18}/>Só microfone</> : <><MonitorSpeaker size={18}/>Computador + microfone</>}
      </button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {ready && <div className="audio-preview">
      <div className="audio-device">
        {computer ? <Volume2 size={20}/> : <Mic size={20}/>}
        <div><small>{computer ? "Saída padrão do Windows" : "Entrada selecionada"}</small>
          <strong>{computer ? output.label || "Automática" : mic.label}</strong>
        </div>
        {computer && windows && <button type="button" onClick={() => void api.openWindowsSoundSettings().catch(e => setError(errorText(e)))}>
          Som do Windows <ExternalLink size={13}/></button>}
      </div>
      {computer && <p>{windows ? "O AIGA acompanha a troca entre fones e alto-falantes nas reuniões e no Live." :
        "A captura do computador está disponível no Windows."}</p>}
      {(!computer || windows) && testSource(mode)}
      {computer && <OutputNotice/>}
      {reading && (reading.source === "microphone" || output.phase === "ready") && <Meter reading={reading} onResult={stop}/>}
      {result && <p role="status" className={result.ok ? "audio-ok" : "audio-warn"}>{result.message}</p>}
    </div>}
    <div className="audio-recordings">
      <label><input type="checkbox" checked={record} disabled={disabled}
        onChange={e => void save({ saveRecordings: e.target.checked })}/>Salvar áudio das reuniões</label>
      {record && <>
        <p>Pasta de gravações</p>
        <div className="audio-actions">
          <input type="text" aria-label="Pasta de gravações" value={folder} disabled={disabled}
            onChange={e => { setFolder(e.target.value); setSaved(false); }}
            onBlur={() => {
              if (folder !== savedFolder.current) {
                void save({ recordingsPath: folder.trim() === defaultPath ? "" : folder.trim() });
              }
            }}
            onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}/>
          <button type="button" disabled={disabled} onMouseDown={e => e.preventDefault()} onClick={pickFolder}><FolderOpen size={15}/>Escolher</button>
          <button type="button" aria-label="Restaurar pasta padrão" data-tip="Restaurar pasta padrão"
            disabled={disabled || folder === defaultPath} onMouseDown={e => e.preventDefault()}
            onClick={() => void save({ recordingsPath: "" })}><RotateCcw size={15}/></button>
        </div>
      </>}
    </div>
  </section>;
}
