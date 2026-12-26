import { useSyncExternalStore } from "react";
import { systemOutput } from "../lib/systemAudioCapture";

export function OutputNotice() {
  const { phase } = useSyncExternalStore(systemOutput.subscribe, systemOutput.snapshot);
  if (phase === "reconnecting") return <span role="status">Reconectando a saída do computador…</span>;
  if (phase !== "unavailable") return null;
  return <div role="alert" style={{ display: "flex", alignItems: "center", gap: 8 }}>
    Saída do computador indisponível.
    <button type="button" onClick={systemOutput.reconnect}>Reconectar</button>
  </div>;
}
