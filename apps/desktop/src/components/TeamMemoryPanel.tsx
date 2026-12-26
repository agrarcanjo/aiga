import { useEffect, useState } from "react";
import { Copy, Download, FileText, Pencil, Trash2 } from "lucide-react";
import type { TeamMemoryItem } from "@clone-perssua/shared-types";

export function MinutesActions({ text, id }: { text: string; id: string }) {
  const [copied, setCopied] = useState(false);
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    link.download = "ata-" + id + ".md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return <>
    <button type="button" onClick={async () => {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }}><Copy size={13}/>{copied ? "Copiada" : "Copiar"}</button>
    <button type="button" onClick={download}><Download size={13}/>Baixar .md</button>
  </>;
}

export function TeamMemoryPanel({ projectId }: { projectId: string }) {
  const [items, setItems] = useState<TeamMemoryItem[]>();
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<TeamMemoryItem>();
  useEffect(() => {
    void window.desktopApi.listTeamMemory({ projectId }).then(r => setItems(r.items)).catch(e => setError(e.message));
  }, [projectId]);

  async function change(item: TeamMemoryItem, remove = false) {
    if (remove && !confirm("Excluir a ata, a transcrição e os insights deste registro? Os arquivos de áudio serão mantidos.")) return;
    try {
      const next = remove ? await window.desktopApi.deleteTeamMemoryItem({ itemId: item.id })
        : await window.desktopApi.updateTeamMemoryItem({ itemId: item.id, fullSummary: item.fullSummary, excerpt: item.excerpt });
      setItems(next.items);
      setEdit(undefined);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível atualizar o histórico.");
    }
  }

  const visible = items?.filter(i => (i.projectId || "") === projectId).reverse();
  return <div className="meet-stack">
    {error && <p role="alert">{error}</p>}
    {!items && !error && <p>Carregando atas…</p>}
    {visible?.length === 0 && <div className="meet-empty"><FileText size={22}/>Nenhuma reunião salva {projectId ? "neste projeto" : "sem projeto"}.</div>}
    {visible?.map(item => {
      const minutes = item.fullSummary || item.excerpt || "";
      return <details className="meet-entry" key={item.id}>
        <summary><b>{new Date(item.startedAtIso || item.createdAtIso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</b>
          {" · "}{item.objective || item.projectName || "Reunião"}</summary>
        {edit?.id === item.id ? <div className="meet-stack">
          <label>Descrição curta<textarea value={edit.excerpt || ""} onChange={e => setEdit({ ...edit, excerpt: e.target.value })}/></label>
          <label>Ata<textarea rows={8} value={edit.fullSummary || ""} onChange={e => setEdit({ ...edit, fullSummary: e.target.value })}/></label>
          <div className="meet-row"><button type="button" onClick={() => setEdit(undefined)}>Cancelar</button>
            <button type="button" className="meet-primary" onClick={() => change(edit)}>Salvar ata</button></div>
        </div> : <>
          {item.excerpt && !minutes.startsWith(item.excerpt) && <p className="meet-hint">{item.excerpt}</p>}
          <div className="meet-text">{minutes}</div>
          <div className="meet-row meet-wrap">
            <MinutesActions text={minutes} id={item.id}/>
            <button type="button" aria-label="Editar ata" onClick={() => setEdit(item)}><Pencil size={14}/></button>
            <button type="button" aria-label="Excluir ata" onClick={() => change(item, true)}><Trash2 size={14}/></button>
          </div>
        </>}
        {!!item.insights?.length && <details><summary>Sugestões da IA ({item.insights.length})</summary>
          {item.insights.map((i, index) => <p key={index}><b>{i.questionText}</b><br/>{i.suggestedResponse}</p>)}</details>}
        {item.transcript && <details><summary>Transcrição</summary><div className="meet-text">{item.transcript}</div></details>}
        {item.recordingDir && <p className="meet-hint">Pasta de áudio · {item.recordingDir}</p>}
      </details>;
    })}
  </div>;
}
