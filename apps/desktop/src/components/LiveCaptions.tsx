import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LiveSource, TranslationLineEvent, TranslationPartialEvent } from "@clone-perssua/shared-types";
import "./live.css";

interface Caption {
  id: string;
  session: string;
  source?: LiveSource;
  original: string;
  translation?: string;
  final: boolean;
  insight?: string;
}

export function useCaptions(limit?: number, insights = false) {
  const [rows, setRows] = useState<Caption[]>([]);
  useEffect(() => {
    function receive(event: TranslationLineEvent | TranslationPartialEvent) {
      const final = "originalText" in event;
      const id = event.itemId ?? event.emittedAtIso;
      const row = {
        id, session: event.sessionId, source: event.source, final,
        original: final ? event.originalText : event.text,
        translation: event.translatedText,
      };
      setRows(previous => {
        const current = previous[0]?.session === row.session ? previous : [];
        const index = current.findIndex(item => item.id === id);
        if (index < 0) return row.original ? [...current, row].slice(limit ? -limit : 0) : current;
        if (current[index].final) return current;
        return row.original ? current.map((item, i) => i === index ? row : item)
          : current.filter(item => item.id !== id);
      });
    }
    const partial = window.desktopApi.onTranslationPartial(receive);
    const line = window.desktopApi.onTranslationLine(receive);
    const unsubscribe = insights ? window.desktopApi.onLiveInsight(event => {
      setRows(previous => {
        if (previous.length && previous[0].session !== event.sessionId) return previous;
        const id = "insight:" + event.itemId;
        if (previous.some(row => row.id === id)) return previous;
        return [...previous, {
          id, session: event.sessionId, source: event.source, final: true,
          original: event.question, insight: event.answer,
        }];
      });
    }) : undefined;
    return () => { partial(); line(); unsubscribe?.(); };
  }, [limit, insights]);
  return { rows, clear: () => setRows([]) };
}

const speaker = (row: Caption) => row.source === "microphone" ? "Você" : "Computador";

export function transcript(rows: Caption[]) {
  return rows.filter(row => !row.insight).map(row => [speaker(row) + " · " + row.original, row.translation].filter(Boolean).join("\n")).join("\n\n");
}

export function LiveCaptions({ rows, fontSize, ended }: { rows: Caption[]; fontSize: number; ended?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [visible, setVisible] = useState(120);
  useEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows]);
  return <div className="live-captions" ref={list} style={{ fontSize }}
    onScroll={({ currentTarget: el }) => { follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24; }}>
    {!rows.length && <p>{ended ? "Nenhuma fala detectada." : "Aguardando fala…"}</p>}
    {rows.length > visible && <button onClick={() => setVisible(n => n + 120)}>Ver falas anteriores</button>}
    {rows.slice(-visible).map(row => row.insight ?
      <article className="live-insight" key={row.session + row.id} aria-label="Resposta da IA">
        <strong><Sparkles size={13} /> IA · Tecnologia</strong>
        <small>{speaker(row)} · {row.original}</small>
        <div>{row.insight}</div>
      </article> :
      <article key={row.session + row.id} className={row.source}>
      <strong>{speaker(row)}</strong>
      <div style={{ opacity: row.final ? 1 : 0.8 }}>{row.original}</div>
      {row.translation && <div className="live-translation">{row.translation}</div>}
    </article>)}
  </div>;
}
