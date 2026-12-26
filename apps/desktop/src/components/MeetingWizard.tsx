import { useEffect, useState } from "react";
import { CircleDot, FolderKanban, History, SlidersHorizontal } from "lucide-react";
import type { ConsentTextResponse, MeetingSessionMode, MeetingTemplate, MeetingTemplateId, UserProfile } from "@clone-perssua/shared-types";
import { MeetingModes, MeetingProjects } from "./MeetingProjects";
import { TeamMemoryPanel } from "./TeamMemoryPanel";

export interface MeetingWizardValues {
  templateId: MeetingTemplateId | "";
  projectId: string;
  profileId: string;
  objective: string;
  customPrompt: string;
  sessionMode: MeetingSessionMode;
  aliasesText: string;
  questionOnlyMode: boolean;
  useCloud: boolean;
}

interface MeetingWizardProps {
  profiles: UserProfile[];
  values: MeetingWizardValues;
  onChange: (patch: Partial<MeetingWizardValues>) => void;
  captureMode: string;
  cloudAllowed: boolean;
  starting: boolean;
  onStart: (version: string) => void;
}

export function MeetingWizard({ profiles, values, onChange, captureMode, cloudAllowed, starting, onStart }: MeetingWizardProps) {
  const [templates, setTemplates] = useState<MeetingTemplate[]>([]);
  const [consent, setConsent] = useState<ConsentTextResponse>();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    void Promise.all([window.desktopApi.listMeetingTemplates(), window.desktopApi.getMeetingConsentText()])
      .then(([list, notice]) => { setTemplates(list.templates); setConsent(notice); })
      .catch(e => setError(e.message));
  }, []);

  const interview = values.templateId === "interview";
  return <section className="meet-ui meeting-wizard" aria-label="Preparar reunião">
    <div className="meet-body meet-stack">
      {!editing && <div className="meet-row">
        <strong className="meet-row"><FolderKanban size={16}/>{history ? "Atas por projeto" : "Nova reunião"}</strong>
        <button className="meet-end meet-link" onClick={() => setHistory(!history)}>
          <History size={14}/>{history ? "Nova reunião" : "Histórico"}</button>
      </div>}
      <div className={history || editing ? "" : "meet-columns"}>
        <div>{!editing && <span className="meet-label">Projeto</span>}
          <MeetingProjects value={values.projectId} onChange={projectId => onChange({ projectId })} onEditing={setEditing} />
        </div>
        {!history && !editing && <label><span className="meet-label">Tipo de reunião</span>
          <select value={values.templateId} onChange={e => {
            const templateId = e.target.value as MeetingWizardValues["templateId"];
            onChange({ templateId, ...(templateId === "interview" ? { sessionMode: "active" } : {}) });
          }}>
            <option value="">Personalizada</option>
            {templates.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>}
      </div>
      {history && !editing && <TeamMemoryPanel key={values.projectId} projectId={values.projectId}/>}
      {!history && !editing && <>
        {interview ? <p className="meet-hint">Entrevista ativa com sugestões de resposta.</p> :
          <MeetingModes value={values.sessionMode} onChange={sessionMode => onChange({ sessionMode })}/>}
        <div className="meet-row meet-wrap">
          <label className="meet-check"><input type="checkbox" disabled={!cloudAllowed} checked={values.useCloud}
            onChange={e => onChange({ useCloud: e.target.checked })}/>Processar na nuvem</label>
          <span className="meet-end">{interview || captureMode !== "microphone" ? "Computador + microfone" : "Microfone"}</span>
        </div>
        <details>
          <summary><SlidersHorizontal size={13}/> Perfil, objetivo e instruções</summary>
          <div className="meet-stack">
            <label>Perfil<select value={values.profileId} onChange={e => onChange({ profileId: e.target.value })}>
              {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
            <label>Objetivo opcional<textarea maxLength={4000} value={values.objective}
              placeholder={templates.find(t => t.id === values.templateId)?.objective || "Qual é o foco da reunião?"}
              onChange={e => onChange({ objective: e.target.value })}/></label>
            <label>Prompt adicional opcional<textarea maxLength={8000} value={values.customPrompt}
              placeholder="Ex. Destaque riscos de prazo e sugira alternativas."
              onChange={e => onChange({ customPrompt: e.target.value })}/></label>
            {values.sessionMode !== "passive" && <>
              <label>Seus apelidos<input value={values.aliasesText} placeholder="Separe com vírgulas"
                onChange={e => onChange({ aliasesText: e.target.value })}/></label>
              <label className="meet-check"><input type="checkbox" checked={values.questionOnlyMode}
                onChange={e => onChange({ questionOnlyMode: e.target.checked })}/>Detectar perguntas somente por regras locais</label>
            </>}
          </div>
        </details>
        <details><summary>Aviso de captura e privacidade</summary>
          <div className="meet-text">{consent?.text}</div>
          <p>Atas, transcrições e sugestões ficam no histórico local até serem excluídas. O áudio segue a preferência de Captura áudio.</p>
          <p>{values.useCloud ? "Áudio, contexto do projeto e transcrição podem ser enviados aos provedores configurados. O histórico só é enviado se ativado no projeto." :
            "Transcrição com Whisper e análise com Llama no computador."}</p>
        </details>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
    {!editing && !history && <button className="meet-primary" disabled={!consent?.text || !values.profileId || starting}
      onClick={() => consent && onStart(consent.version)}><CircleDot size={14}/>{starting ? "Preparando…" : "Concordo e inicio a reunião"}</button>}
  </section>;
}
