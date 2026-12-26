import { OutputNotice } from "./OutputNotice";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, Copy, Sparkles, X } from "lucide-react";
import type { MeetingActiveAlertEvent, MeetingSessionStatusEvent, UserProfile } from "@clone-perssua/shared-types";
import { MeetingWizard, type MeetingWizardValues } from "./MeetingWizard";
import { MinutesActions } from "./TeamMemoryPanel";
import { AudioCaptureHud, useMicrophoneLevel } from "./AudioCaptureHud";
import { startChunkedCapture, startDualChunkedCapture, type CaptureSource,
  type MeetingCaptureController, type DualCaptureController } from "../lib/systemAudioCapture";

const api = window.desktopApi;
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const initialValues: MeetingWizardValues = {
  templateId: "", profileId: "", projectId: "", objective: "", customPrompt: "",
  sessionMode: "passive", aliasesText: "", questionOnlyMode: false, useCloud: false,
};

export function MeetingModePanel({ stealthEnabled, onBusy, projectId, onProjectChange }: {
  projectId: string; onProjectChange: (id: string) => void;
  stealthEnabled: boolean; onBusy: (busy: boolean) => void;
}) {
  const [projectName, setProjectName] = useState("");
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [wizard, setWizard] = useState({ ...initialValues, projectId });
  const [cloudAllowed, setCloudAllowed] = useState(false);
  const [captureMode, setCaptureMode] = useState("microphone");
  const [deviceId, setDeviceId] = useState("");
  const [phase, setPhase] = useState<"setup" | "starting" | "recording" | "closing" | "done">("setup");
  const [status, setStatus] = useState<MeetingSessionStatusEvent>();
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState("");
  const [summary, setSummary] = useState("");
  const [partial, setPartial] = useState("");
  const [generating, setGenerating] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [writing, setWriting] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const [showAlerts, setShowAlerts] = useState(false);
  const [alerts, setAlerts] = useState<MeetingActiveAlertEvent[]>([]);
  const [mic, setMic] = useState<MediaStream | null>(null);
  const [system, setSystem] = useState<MediaStream | null>(null);
  const capture = useRef<MeetingCaptureController | DualCaptureController>();
  const current = useRef("");
  const closing = useRef(false);
  const recording = phase === "recording";
  const micLevel = useMicrophoneLevel(mic, recording, { mode: "microphone", label: "Você" });
  const systemLevel = useMicrophoneLevel(system, recording, { mode: "system_loopback", label: "Reunião" });

  useEffect(() => {
    void Promise.all([api.listContextProfiles(), api.getSettings(), api.getLlmSettings(), api.getFeatureFlags()])
      .then(([list, { settings }, { llm }, flags]) => {
        const prefs = settings.meetingPrefs;
        const cloud = llm.privacy.allowCloudProcessingForMeetings && !flags.effective?.forceLocalOnly;
        setProfiles(list.profiles);
        setCloudAllowed(cloud);
        setDeviceId(settings.selectedAudioInputDeviceId || "");
        setCaptureMode(settings.audioCapture?.mode || "microphone");
        setWizard(prev => ({ ...prev, useCloud: cloud, profileId: list.profiles[0]?.id || "",
          sessionMode: prefs?.defaultMode || "passive", aliasesText: prefs?.userAliases?.join(", ") || "",
          questionOnlyMode: !!prefs?.questionOnlyMode }));
      }).catch(e => setError(message(e)));
  }, []);

  const finish = useCallback(async () => {
    if (!current.current || closing.current) return;
    closing.current = true;
    setPhase("closing");
    try {
      await capture.current?.finish().catch(e => setError("Falha no último trecho. " + message(e)));
      if (current.current) await api.stopMeetingSession({ sessionId: current.current });
    } catch (e) {
      setError("Falha ao finalizar. " + message(e));
      setPhase("done");
      onBusy(false);
    }
  }, [onBusy]);

  useEffect(() => {
    function release() {
      capture.current?.stop();
      capture.current = undefined;
      setMic(null);
      setSystem(null);
      onBusy(false);
    }
    const unsubscribe = [
      api.onMeetingSessionStatus(s => {
        if (s.sessionId !== current.current) return;
        setStatus(s);
        if (s.status === "processing") {
          capture.current?.stop();
          setPhase("closing");
        }
        if (s.status === "cancelled") {
          release();
          current.current = "";
          setPhase("setup");
        }
      }),
      api.onMeetingSessionCompleted(s => {
        if (s.sessionId !== current.current) return;
        release();
        setSummary(s.summaryMarkdown);
        setPhase("done");
      }),
      api.onMeetingTranscriptDelta(s => {
        if (s.sessionId === current.current) setTranscript(s.fullText);
      }),
      api.onMeetingMidSummary(s => {
        if (s.sessionId === current.current) setPartial(s.summaryMarkdown);
      }),
      api.onMeetingActiveAlert(s => {
        if (s.sessionId !== current.current) return;
        if (s.source === "manual") setShowAlerts(true);
        setAlerts(prev => [s, ...prev].slice(0, 12));
        body.current?.scrollTo(0, 0);
      }),
      api.onMeetingStopRequested(id => {
        if (id === current.current) void finish();
      }),
    ];
    return () => unsubscribe.forEach(fn => fn());
  }, [onBusy, finish]);

  async function start(version: string) {
    if (phase !== "setup") return;
    current.current = "";
    setPhase("starting");
    onBusy(true);
    closing.current = false;
    setError("");
    setSummary("");
    setPartial("");
    setAlerts([]);
    setShowAlerts(false);
    setQuestion("");
    setWriting(false);
    setAsking(false);
    setTranscript("");
    setStatus(undefined);
    try {
      const { sessionId, projectName } = await api.startMeetingSession({
        projectId: wizard.projectId || undefined, profileId: wizard.profileId,
        objective: wizard.objective.trim(), customPrompt: wizard.customPrompt.trim() || undefined,
        mode: wizard.sessionMode, useCloud: wizard.useCloud,
        userAliases: wizard.aliasesText.split(/[,;]+/).map(s => s.trim()).filter(Boolean),
        questionOnlyMode: wizard.questionOnlyMode, templateId: wizard.templateId || undefined,
        consentAccepted: true, consentTextVersion: version,
      });
      current.current = sessionId;
      setProjectName(projectName || "Sem projeto");
      const onChunk = async (chunkBase64: string, source: CaptureSource) => {
        try {
          await api.processMeetingAudio({ sessionId, source, chunkBase64 });
        } catch (e) {
          if (current.current === sessionId) setError("Falha na transcrição. " + message(e));
        }
      };
      const timesliceMs = wizard.sessionMode === "passive" ? 8000 : 4000;
      const controller = captureMode === "microphone" && wizard.templateId !== "interview"
        ? await startChunkedCapture({ mode: "microphone", deviceId, timesliceMs, onChunk: chunk => onChunk(chunk, "microphone") })
        : await startDualChunkedCapture({ deviceId, timesliceMs, onChunk });
      if (current.current !== sessionId || closing.current) { controller.stop(); return; }
      capture.current = controller;
      if ("micStream" in controller) {
        if (controller.micStream && controller.systemStream) {
          controller.micStream.getAudioTracks()[0].onended = () => {
            if (current.current !== sessionId || closing.current) return;
            setMic(null);
            setError("Microfone desconectado. A reunião continua com o áudio do computador.");
          };
        }
        setMic(controller.micStream);
        setSystem(controller.systemStream);
        if (controller.micError) setError("Somente computador. " + controller.micError);
        if (controller.systemError) setError("Somente microfone. " + controller.systemError);
      } else setMic(controller.stream);
      setPhase("recording");
    } catch (e) {
      if (current.current) await api.cancelMeetingSession({ sessionId: current.current }).catch(() => {});
      current.current = "";
      onBusy(false);
      setPhase("setup");
      setError(message(e));
    }
  }

  async function sendQuestion() {
    const sessionId = current.current;
    if (!question.trim() || asking) return;
    setAsking(true);
    try {
      await api.askMeetingQuestion({ sessionId, question: question.trim() });
      if (current.current === sessionId) {
        setWriting(false);
        setQuestion("");
      }
    } catch (e) {
      if (current.current === sessionId) setError(message(e));
    } finally {
      if (current.current === sessionId) setAsking(false);
    }
  }

  async function midSummary() {
    setGenerating(true);
    try {
      const result = await api.requestMeetingMidSummary({ sessionId: current.current });
      if (result.sessionId === current.current) setPartial(result.summaryMarkdown);
    } catch (e) { setError(message(e)); }
    finally { setGenerating(false); }
  }

  const seconds = status?.elapsedSeconds || 0;
  return <div className="meet-ui meeting-panel">
    {(error || status?.aiWarning) && <p role="alert">{error || status?.aiWarning}</p>}
    {phase === "setup" || phase === "starting" ?
      <MeetingWizard profiles={profiles} values={wizard} cloudAllowed={cloudAllowed} starting={phase === "starting"}
        onChange={patch => {
          if (patch.projectId !== undefined && patch.projectId !== wizard.projectId) {
            onProjectChange(patch.projectId);
            setWizard(prev => ({ ...prev, ...patch, objective: "", customPrompt: "" }));
          } else setWizard(prev => ({ ...prev, ...patch }));
        }} captureMode={captureMode} onStart={start} />
      : phase === "done" ? <>
        <div className="meet-row meet-wrap">
          <strong>{summary ? "Ata e insights" : "Reunião"}</strong>
          {summary && <MinutesActions text={summary} id={current.current}/>}
          <button className="meet-primary meet-end" onClick={() => {
            current.current = "";
            setError("");
            setStatus(undefined);
            setWizard(prev => ({ ...prev, customPrompt: "", objective: "" }));
            setPhase("setup");
          }}>Nova reunião</button>
        </div>
        <div className="meet-body">
          <strong>{projectName}</strong>
          <div className="meet-text">{summary}</div>
          {transcript && <details><summary>Transcrição</summary><div className="meet-text">{transcript}</div></details>}
        </div>
      </> : phase === "closing" ? <p role="status">Finalizando a transcrição e preparando a ata…</p> : <>
        <div className="meet-row">
          <strong style={{color:"#ff9d98"}}>● Gravando</strong>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2,"0")}
          <span className="meet-project-name">{projectName}</span>
          <span className="meet-end">{wizard.useCloud ? (status?.estimatedCloudTokens || 0) + " tokens" : "Local"}</span>
          <button className="meet-primary" onClick={finish}>Encerrar e gerar ata</button>
        </div>
        {system && <OutputNotice/>}
        <div className="meet-body meet-stack" ref={body}>
          {status?.tokenBudgetLevel && status.tokenBudgetLevel !== "ok" && <p role="alert">Verifique o limite de tokens da reunião.</p>}
          {stealthEnabled && alerts.length > 0 && <button className="meet-link" onClick={() => setShowAlerts(!showAlerts)}>
            {showAlerts ? "Ocultar sugestões" : "Ver sugestões"} ({alerts.length})</button>}
          {(!stealthEnabled || showAlerts) && alerts.map((a, index) => <article key={a.detectedAtIso} style={{ order: index ? 1 : 0 }} className="meet-entry">
              <div className="meet-row"><Sparkles size={14}/><strong>{a.questionText}</strong>
                <button className="meet-end" aria-label="Copiar sugestão" onClick={() => navigator.clipboard.writeText(a.suggestedResponse)}><Copy size={13}/></button>
                <button aria-label="Dispensar sugestão" onClick={async () => {
                  await api.dismissMeetingActiveAlert({ sessionId: a.sessionId, questionText: a.questionText });
                  setAlerts(prev => prev.filter(alert => alert !== a));
                }}><X size={13}/></button>
              </div>
              <div className="meet-text">{a.suggestedResponse}</div>
            </article>)}
          <div className="meet-levels">
            {mic && <AudioCaptureHud level={micLevel} compact/>}
            {system && <AudioCaptureHud level={systemLevel} compact/>}
          </div>
          {partial && <div className="meet-entry"><strong>Resumo parcial</strong><div className="meet-text">{partial}</div></div>}
          <div className="meet-text">{transcript.slice(-600) || "Aguardando fala…"}</div>
        </div>
        {writing ? <form className="meet-row" onSubmit={e => { e.preventDefault(); void sendQuestion(); }}>
          <input autoFocus aria-label="Pergunta à IA" placeholder="Pergunte sobre a reunião…" maxLength={2000}
            value={question} disabled={asking} onChange={e => setQuestion(e.target.value)}/>
          <button className="meet-primary" disabled={asking || !question.trim()}>{asking ? "Consultando…" : "Enviar"}</button>
          <button type="button" aria-label="Fechar pergunta" onClick={() => setWriting(false)}><X size={14}/></button>
        </form> : <div className="meet-row meet-wrap">
          {wizard.sessionMode !== "passive" && <button onClick={() => setWriting(true)}><Sparkles size={13}/>Perguntar</button>}
          <button disabled={generating} onClick={midSummary}>{generating ? "Gerando…" : "Resumo parcial"}</button>
          <button onClick={() => api.addMeetingBookmark({ sessionId: current.current })}><Bookmark size={14}/>Marcar ({status?.bookmarkCount || 0})</button>
          <button className="meet-end" onClick={() => {
            if (confirm("Cancelar sem gerar a ata? Arquivos de áudio já salvos serão mantidos.")) {
              void api.cancelMeetingSession({ sessionId: current.current }).catch(e => setError(message(e)));
            }
          }}>Cancelar</button>
        </div>}
      </>}
  </div>;
}
