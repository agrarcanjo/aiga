import { useEffect, useState } from "react";
import { Check, FolderKanban, Pencil, Plus, X, Eye, MessageCircleMore, Layers3 } from "lucide-react";
import type { MeetingProject, MeetingSessionMode } from "@clone-perssua/shared-types";
import "./MeetingWizard.css";

const modes = [
  { id: "passive", label: "Observador", Icon: Eye, hint: "Ata e insights ao encerrar." },
  { id: "active", label: "Ativo", Icon: MessageCircleMore, hint: "Alertas e respostas durante a conversa, com ata ao final." },
  { id: "hybrid", label: "Híbrido", Icon: Layers3, hint: "Modo ativo com resumo parcial automático a cada 5 min." },
] as const;

export function MeetingModes({ value, onChange }: {
  value: MeetingSessionMode;
  onChange: (mode: MeetingSessionMode) => void;
}) {
  return <div>
    <div className="meeting-modes" role="group" aria-label="Modo da sessão">
      {modes.map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={id === value}
        onClick={() => onChange(id)}><Icon size={15} />{label}</button>)}
    </div>
    <p className="meet-hint">{modes.find(m => m.id === value)?.hint}</p>
  </div>;
}

type Draft = Omit<MeetingProject, "id"> & { id?: string };
interface ProjectProps {
  value: string;
  onChange: (id: string) => void;
  onEditing?: (editing: boolean) => void;
  preview?: boolean;
}

export function MeetingProjects({ value, onChange, onEditing, preview }: ProjectProps) {
  const [projects, setProjects] = useState<MeetingProject[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const selected = projects.find(p => p.id === value);

  useEffect(() => {
    void window.desktopApi.listMeetingProjects().then(setProjects).catch(e => setError(e.message));
  }, []);

  function edit(next?: Draft) {
    setError("");
    setDraft(next);
    onEditing?.(!!next);
  }

  async function save() {
    if (!draft || saving || !draft.name.trim()) return;
    setSaving(true);
    try {
      const saved = await window.desktopApi.saveMeetingProject(draft);
      setProjects(previous => [...previous.filter(p => p.id !== saved.id), saved]);
      onChange(saved.id);
      edit();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar o projeto.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="meet-project">
    {draft ? <div className="meet-stack">
      <div className="meet-row"><FolderKanban size={16}/><strong>{draft.id ? "Editar projeto" : "Novo projeto"}</strong>
        <button type="button" className="meet-end" disabled={saving} onClick={() => edit()} aria-label="Cancelar edição"><X size={14}/></button>
      </div>
      <input autoFocus aria-label="Nome do projeto" maxLength={100} placeholder="Nome do projeto" value={draft.name}
        onChange={e => setDraft({ ...draft, name: e.target.value })} />
      <textarea aria-label="Contexto do projeto" rows={3} maxLength={8000} value={draft.context}
        placeholder="Contexto do projeto, equipe, objetivos e termos importantes"
        onChange={e => setDraft({ ...draft, context: e.target.value })} />
      <label className="meet-check"><input type="checkbox" checked={draft.useHistory}
        onChange={e => setDraft({ ...draft, useHistory: e.target.checked })} />Usar as duas últimas atas deste projeto como contexto da IA</label>
      <button type="button" className="meet-primary" disabled={saving || !draft.name.trim()} onClick={save}>
        <Check size={15}/>{draft.id ? "Salvar projeto" : "Criar e selecionar"}</button>
    </div> : <>
      <div className="meet-row">
        <select aria-label="Projeto" value={value} onChange={e => onChange(e.target.value)}>
          <option value="">Sem projeto</option>
          {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {selected && <button type="button" aria-label="Editar projeto" data-tip="Editar projeto"
          onClick={() => edit(selected)}><Pencil size={14}/></button>}
        <button type="button" aria-label="Novo projeto" data-tip="Novo projeto"
          onClick={() => edit({ name: "", context: "", useHistory: false })}><Plus size={15}/>{preview && "Novo"}</button>
      </div>
      {preview && selected && <p className="meet-hint">{selected.context || "Sem contexto adicional."}
        {selected.useHistory && " A IA também usa as duas últimas atas."}</p>}
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
