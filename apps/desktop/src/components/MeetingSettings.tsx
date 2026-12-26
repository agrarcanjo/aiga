import { useEffect, useState } from "react";
import { FolderKanban, Users, Settings2, ShieldCheck, Save } from "lucide-react";
import type { LlmSettingsPublic, MeetingPrefs } from "@clone-perssua/shared-types";
import { ContextProfilesSettings } from "./ContextProfilesSettings";
import { TeamMemoryPanel } from "./TeamMemoryPanel";
import { MeetingModes, MeetingProjects } from "./MeetingProjects";

interface MeetingSettingsProps {
  inputStyle: React.CSSProperties;
  primaryBtn: React.CSSProperties;
  secondaryBtn: React.CSSProperties;
  purge: () => Promise<void>;
  prepareMeeting?: (id: string) => void;
  purgeStatus: string;
}

const tabs = [
  { label: "Projetos", Icon: FolderKanban },
  { label: "Preferências", Icon: Settings2 },
  { label: "Perfis", Icon: Users }
];

export function MeetingSettings({ purge, purgeStatus, prepareMeeting, ...styles }: MeetingSettingsProps) {
  const [tab, setTab] = useState(0);
  const [project, setProject] = useState("");
  const [editing, setEditing] = useState(false);
  const [privacy, setPrivacy] = useState<LlmSettingsPublic["privacy"]>();
  const [prefs, setPrefs] = useState<MeetingPrefs>({ defaultMode: "passive", userAliases: [], questionOnlyMode: false });
  const [aliases, setAliases] = useState("");
  const [days, setDays] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    void Promise.all([window.desktopApi.getLlmSettings(), window.desktopApi.getSettings()])
      .then(([{ llm }, { settings }]) => {
        setPrivacy(llm.privacy);
        setDays(String(llm.privacy.retentionDays));
        if (settings.meetingPrefs) {
          setPrefs(settings.meetingPrefs);
          setAliases(settings.meetingPrefs.userAliases.join(", "));
        }
      }).catch(e => setError(e.message));
  }, []);

  async function save() {
    if (!privacy) return;
    setError("");
    setStatus("");
    try {
      await window.desktopApi.saveSettings({ meetingPrefs: {
        ...prefs, userAliases: aliases.split(/[,;]+/).map(s => s.trim()).filter(Boolean)
      } });
      await window.desktopApi.saveLlmSettings({ privacy: { ...privacy, retentionDays: Number(days) } });
      setStatus("Preferências salvas");
    } catch (e) { setError(e instanceof Error ? e.message : "Falha ao salvar."); }
  }

  return <div className="meet-ui meet-stack meet-settings">
    <div className="meeting-modes">
      {tabs.map(({ label, Icon }, i) => <button type="button" key={label} aria-pressed={tab === i}
        disabled={editing && tab !== i} onClick={() => setTab(i)}><Icon size={16}/>{label}</button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {tab === 0 && <>
      {!editing && <strong>Projeto e contexto</strong>}
      <MeetingProjects value={project} onChange={setProject} onEditing={setEditing} preview/>
      {!editing && <>
        <div className="meet-row meet-wrap"><strong>Atas e insights</strong>
          {prepareMeeting && <button type="button" className="meet-primary meet-end" onClick={() => prepareMeeting(project)}>
            Nova reunião</button>}
        </div>
        <TeamMemoryPanel key={project} projectId={project}/>
      </>}
    </>}
    {tab === 1 && privacy && <div className="meet-stack" onChange={() => setStatus("")}>
      <strong>Modo padrão</strong>
      <MeetingModes value={prefs.defaultMode} onChange={defaultMode => { setStatus(""); setPrefs({ ...prefs, defaultMode }); }}/>
      <label>Seus apelidos<input value={aliases} onChange={e => setAliases(e.target.value)} placeholder="Ex. João, Jota"/></label>
      <label className="meet-check"><input type="checkbox" checked={prefs.questionOnlyMode}
        onChange={e => setPrefs({ ...prefs, questionOnlyMode: e.target.checked })}/>Detectar perguntas somente por regras locais</label>
      <div className="meet-section meet-stack">
        <strong className="meet-row"><ShieldCheck size={16}/>Privacidade</strong>
        <label className="meet-check"><input type="checkbox" checked={privacy.allowCloudProcessingForMeetings}
          onChange={e => setPrivacy({ ...privacy, allowCloudProcessingForMeetings: e.target.checked })}/>
          Permitir processamento na nuvem em reuniões e no Live</label>
        <details>
          <summary>Retenção de arquivos temporários</summary>
          <div className="meet-row meet-wrap">
            <label>Dias de retenção<input type="number" min={1} max={90} value={days} onChange={e => setDays(e.target.value)}/></label>
            <button type="button" onClick={purge}>Limpar arquivos vencidos</button>
          </div>
          <p>As atas ficam no histórico até você excluí-las.</p>
          {purgeStatus && <p role="status">{purgeStatus}</p>}
        </details>
      </div>
      <div className="meet-row"><button className="meet-primary" disabled={!Number.isInteger(+days) || +days < 1 || +days > 90} onClick={save}>
        <Save size={15}/>Salvar preferências</button><span role="status">{status}</span></div>
    </div>}
    {tab === 2 && <ContextProfilesSettings {...styles}/>}
  </div>;
}
