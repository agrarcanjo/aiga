import { OutputNotice } from "./OutputNotice";
import { Copy, Download, PictureInPicture2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ConsentTextResponse, LiveSource, TranslationPrefs, TranslationSessionStatusResponse } from "@clone-perssua/shared-types";
import { startPcmStreamCapture, type ChunkedCaptureController } from "../lib/systemAudioCapture";
import { LiveCaptions, transcript, useCaptions } from "./LiveCaptions";
import { LiveOptions } from "./LiveOptions";

const connectionLabels = {
  connecting: "Conectando…", reconnecting: "Reconectando…", live: "Ao vivo", closed: "Desconectado", error: "Falha na conexão",
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function TranslationModePanel(): JSX.Element {
  const [prefs, setPrefs] = useState<TranslationPrefs>();
  const [consent, setConsent] = useState<ConsentTextResponse>();
  const [phase, setPhase] = useState<"setup" | "starting" | "live" | "closing" | "ended">("setup");
  const [status, setStatus] = useState<TranslationSessionStatusResponse>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const { rows, clear } = useCaptions(undefined, !!prefs?.liveInsights);
  const captures = useRef<ChunkedCaptureController[]>([]);
  const meters = useRef<Partial<Record<LiveSource, HTMLMeterElement | null>>>({});
  const current = useRef<string>();
  const mounted = useRef(false);

  function sendFrame(pcm: ArrayBuffer, source: LiveSource, sessionId: string) {
    const meter = meters.current[source];
    if (meter) {
      const samples = new Int16Array(pcm);
      let energy = 0;
      for (const sample of samples) energy += sample * sample;
      const rms = Math.sqrt(energy / samples.length) / 32768;
      meter.value = Math.max(-60, 20 * Math.log10(rms || 0.0001));
    }
    window.desktopApi.sendTranslationAudioFrame(pcm, source, sessionId);
  }

  function release() {
    captures.current.splice(0).forEach(capture => capture.stop());
  }

  useEffect(() => {
    mounted.current = true;
    void Promise.all([window.desktopApi.getSettings(), window.desktopApi.getTranslationConsentText()])
      .then(([{ settings }, notice]) => {
        setPrefs(settings.translationPrefs);
        setConsent(notice);
      }).catch(e => setError(message(e)));
    const unsubscribe = window.desktopApi.onTranslationError(ev => setError(ev.message));
    return () => {
      mounted.current = false;
      unsubscribe();
      release();
      if (current.current) void window.desktopApi.stopTranslationSession();
      current.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (phase !== "live") return;
    const poll = () => void window.desktopApi.getTranslationSessionStatus().then(next => {
      if (next.sessionId === current.current) setStatus(next);
    }).catch(e => setError(message(e)));
    poll();
    const timer = setInterval(poll, 800);
    return () => clearInterval(timer);
  }, [phase]);

  async function stop() {
    release();
    current.current = undefined;
    setPhase("closing");
    try {
      await window.desktopApi.stopTranslationSession();
    } catch (e) {
      setError(message(e));
    }
    setPhase("ended");
  }

  async function start() {
    if (!prefs || !consent) return;
    setPhase("starting");
    setError("");
    setStatus(undefined);
    clear();
    const options = {
      liveCapture: prefs.liveCapture ?? "system_loopback",
      liveEngine: prefs.liveEngine ?? "realtime",
      translateLive: !!prefs.translateLive,
      liveInsights: !!prefs.liveInsights,
      liveTranslator: prefs.liveTranslator ?? "cloud",
      sourceLanguage: prefs.sourceLanguage,
      microphoneLanguage: prefs.microphoneLanguage ?? "auto",
      targetLanguage: prefs.targetLanguage,
    };
    try {
      const { settings } = await window.desktopApi.saveSettings({
        translationPrefs: { ...options, transcriptionModel: prefs.transcriptionModel || "gpt-live-transcribe" },
      });
      if (!mounted.current) return;
      const { sessionId } = await window.desktopApi.startTranslationSession({
        ...options, consentAccepted: true, consentTextVersion: consent.version,
      });
      if (!mounted.current) {
        await window.desktopApi.stopTranslationSession();
        return;
      }
      current.current = sessionId;
      const sources: LiveSource[] = options.liveCapture === "both" ? ["system_loopback", "microphone"] : [options.liveCapture];
      for (const source of sources) {
        let capture: ChunkedCaptureController;
        try {
          capture = await startPcmStreamCapture({
            mode: source,
            deviceId: settings.selectedAudioInputDeviceId ?? undefined,
            sampleRate: options.liveEngine === "whisper" ? 16000 : 24000,
            onFrame: pcm => sendFrame(pcm, source, sessionId),
          });
        } catch (e) {
          if (source !== "microphone" || !captures.current.length) throw e;
          setError("Só o computador está ativo. Confira a aba Microfone.");
          continue;
        }
        if (current.current !== sessionId) {
          capture.stop();
          return;
        }
        captures.current.push(capture);
        capture.stream.getAudioTracks()[0].onended = () => {
          if (current.current !== sessionId) return;
          if (source === "microphone" && options.liveCapture === "both") {
            capture.stop();
            captures.current = captures.current.filter(c => c !== capture);
            setError("Microfone desconectado. O áudio do computador continua ativo.");
            return;
          }
          setError(source === "microphone" ? "Microfone desconectado." : "Captura do sistema interrompida.");
          void stop();
        };
      }
      setPhase("live");
    } catch (e) {
      release();
      if (current.current) await stop();
      setError(message(e));
      setPhase("setup");
    }
  }

  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([transcript(rows)], { type: "text/plain;charset=utf-8" }));
    link.download = "AIGA-Live-" + Date.now() + ".txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const ended = phase === "ended";
  const local = prefs?.liveEngine === "whisper";
  return <section className="live-panel">
    {error && <div role="alert">{error}</div>}
    {phase === "setup" ? prefs && consent && <>
      <LiveOptions prefs={prefs} onChange={setPrefs} />
      <div className="live-notice">
        {prefs.liveInsights && <div>Cartões no chat para perguntas de tecnologia das fontes selecionadas.</div>}
        {local ? "Áudio local." : "Áudio enviado à OpenAI."}
        {(prefs.translateLive || prefs.liveInsights) && (prefs.liveTranslator === "llama" ? " Texto local." : " Texto e contexto na nuvem.")}
      </div>
      <details><summary>Aviso de captura e privacidade</summary>
        {prefs.liveInsights && <p>A IA recebe a possível pergunta e até quatro falas recentes. As respostas ficam apenas no chat, fora das legendas flutuantes e do arquivo exportado.</p>}
        <div style={{ whiteSpace: "pre-wrap" }}>{consent.text}</div>
      </details>
      <button className="live-primary" onClick={start}>Concordo e inicio o Live</button>
    </> : phase === "starting" ? <span role="status">Abrindo canais de áudio…</span> : <>
      <header>
        <b role="status">{ended ? "Live encerrado" : phase === "closing" ? "Finalizando…" : status?.connection === "live" && prefs?.liveInsights ? "Live dinâmico" : connectionLabels[status?.connection ?? "connecting"]}</b>
        <button disabled={!rows.length} aria-label="Copiar conversa" data-tip="Copiar conversa" onClick={() =>
          void navigator.clipboard.writeText(transcript(rows)).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }).catch(e => setError(message(e)))}>{copied ? "Copiado" : <Copy size={15} />}</button>
        <button disabled={!rows.length} aria-label="Baixar conversa" data-tip="Baixar conversa" onClick={download}><Download size={15} /></button>
        {phase === "live" && <button aria-label="Legendas flutuantes" data-tip="Legendas flutuantes"
          aria-pressed={!!status?.overlayVisible}
          onClick={async () => {
            const { visible } = await window.desktopApi.getTranslationOverlayVisible();
            await window.desktopApi.setTranslationOverlayVisible({ visible: !visible });
          }}><PictureInPicture2 size={15} /></button>}
        {ended ? <button onClick={() => { clear(); setError(""); setPhase("setup"); }}>Novo Live</button> :
          <button disabled={phase !== "live"} onClick={stop}>Encerrar</button>}
      </header>
      {phase === "live" && captures.current.some(c => c.mode === "system_loopback") && <OutputNotice/>}
      <LiveCaptions rows={rows} ended={ended} fontSize={prefs?.overlayFontSize ?? 14} />
      <footer>
        {phase === "live" && captures.current.map(({ mode }) => {
          const source = mode as LiveSource;
          return <label key={mode}>{mode === "microphone" ? "Você" : "Computador"}
            <meter ref={el => { meters.current[source] = el; }} min={-60} max={0} value={-60} />
          </label>;
        })}
        {!!status?.firstPartialMs && <span>Parcial {status.firstPartialMs} ms</span>}
        {!!status?.sttFinalMs && <span>Frase {status.sttFinalMs} ms</span>}
        {!!status?.llmMs && <span>Tradução {status.llmMs} ms</span>}
      </footer>
    </>}
  </section>;
}
