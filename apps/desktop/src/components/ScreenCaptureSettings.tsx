import { useEffect, useState } from "react";
import { Check, Crop, Monitor, RefreshCw, SquareDashedMousePointer } from "lucide-react";
import type {
  DisplayInfo, ScreenCaptureSettings as CaptureSettings,
} from "@clone-perssua/shared-types";
import "./screenCapture.css";

const full = { x: 0, y: 0, width: 1, height: 1 };
const choices = [
  { id: "full", label: "Tela inteira", Icon: Monitor },
  { id: "fixed", label: "Região fixa", Icon: Crop },
  { id: "area", label: "A cada captura", Icon: SquareDashedMousePointer },
] as const;

export function ScreenCaptureSettings(): JSX.Element {
  const [config, setConfig] = useState<CaptureSettings>({ mode: "primary" });
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível configurar a captura.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    const [settings, list] = await Promise.all([
      window.desktopApi.getSettings(), window.desktopApi.listDisplays()
    ]);
    setConfig(settings.settings.screenCapture ?? { mode: "primary" });
    setDisplays(list.displays);
  }

  useEffect(() => { void run(refresh); }, []);

  const all = config.mode === "all_displays";
  const displayId = config.mode === "specific_display" || config.mode === "area" ? config.displayId || "" : "";
  const display = displays.find(d => displayId ? d.id === displayId : d.isPrimary);
  const mode = config.mode === "area" ? "area" : config.cropEnabled ? "fixed" : "full";
  const region = config.cropRegion ?? full;
  const hasRegion = region.width < 1 || region.height < 1;
  const targetMode = all ? "all_displays" : displayId ? "specific_display" : "primary";

  async function save(change: Partial<CaptureSettings>) {
    const result = await window.desktopApi.saveScreenCapture(change);
    setConfig(result.screenCapture);
    setSaved(true);
  }

  async function selectArea(edit = false) {
    const selected = await window.desktopApi.selectScreenRegion({
      displayId, initial: edit && hasRegion ? region : undefined,
    });
    if (selected) await save({ mode: targetMode, displayId, cropEnabled: true, cropRegion: selected });
  }

  async function changeMode(id: typeof choices[number]["id"]) {
    if (id === mode) return;
    if (id === "fixed" && !hasRegion) return selectArea();
    await save({ mode: id === "area" ? "area" : targetMode, displayId, cropEnabled: id === "fixed" });
  }

  function changeScreen(value: string) {
    if (value === "all") return save({ mode: "all_displays", displayId: "" });
    return save({
      mode: mode === "area" ? "area" : value ? "specific_display" : "primary",
      displayId: value,
    });
  }

  return <section className="screen-capture">
    <fieldset disabled={busy}>
      <div className="screen-row">
        <label htmlFor="capture-monitor">Monitor</label>
        {saved && <small role="status"><Check size={13} /> Salvo</small>}
      </div>
      <div className="screen-row">
        <select id="capture-monitor" value={all ? "all" : displayId}
          onChange={e => { const value = e.target.value; void run(() => changeScreen(value)); }}>
          <option value="">Somente tela principal</option>
          <optgroup label="Tela específica">
            {displayId && !display && <option disabled value={displayId}>Tela desconectada</option>}
            {displays.map(d => <option key={d.id} value={d.id}>{d.label} · {d.size.width} × {d.size.height}</option>)}
          </optgroup>
          <option value="all" disabled={mode === "area"}>Todas as telas</option>
        </select>
        <button aria-label="Atualizar telas" onClick={() => void run(refresh)}><RefreshCw size={15} /></button>
      </div>
      <div className="screen-row screen-heading">Área do print</div>
      <div className="screen-choices">
        {choices.map(({ id, label, Icon }) => <button key={id} aria-pressed={mode === id}
          disabled={id === "area" && all} onClick={() => void run(() => changeMode(id))}>
          <Icon size={20} />{label}
        </button>)}
      </div>
      {mode === "area" ? <p>O botão e o atalho abrem o seletor em um monitor por vez.</p> :
        <div className="screen-preview">
          {display && <div className="monitor-map" aria-hidden="true" style={{ aspectRatio: display.size.width / display.size.height, width: Math.min(100, 98 * display.size.width / display.size.height) }}>
            <div style={mode === "fixed" ? {
              left: region.x * 100 + "%", top: region.y * 100 + "%",
              width: region.width * 100 + "%", height: region.height * 100 + "%",
            } : { inset: 0 }} />
          </div>}
          <div>
            <strong>{mode === "fixed" ? "Região salva" : all ? "Uma imagem por monitor" : "Monitor inteiro"}</strong>
            {mode === "fixed" && display && !all && <p>
              {Math.round(display.size.width * display.scaleFactor * region.width)} × {Math.round(display.size.height * display.scaleFactor * region.height)} px
            </p>}
            {all && <p>A região fixa usa a mesma proporção em todas as telas.</p>}
          </div>
          <button className="screen-primary" disabled={!display} onClick={() => void run(() => selectArea(mode === "fixed"))}>
            <SquareDashedMousePointer size={16} />{mode === "fixed" ? "Ajustar área" : "Selecionar área"}
          </button>
        </div>}
      {mode !== "area" && <div className="screen-extras">
        <button onClick={() => void run(() => save({ cropEnabled: true, cropRegion: { x: 0, y: 0.08, width: 1, height: 0.87 } }))}>
          Remover barras
        </button>
        {hasRegion && <button onClick={() => void run(() => save({ cropEnabled: false, cropRegion: full }))}>Limpar região</button>}
      </div>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </section>;
}
