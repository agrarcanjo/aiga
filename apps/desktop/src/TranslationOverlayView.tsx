import { useEffect, useState } from "react";
import type { TranslationPrefs } from "@clone-perssua/shared-types";
import { LiveCaptions, useCaptions } from "./components/LiveCaptions";

export function TranslationOverlayView(): JSX.Element {
  const [prefs, setPrefs] = useState<TranslationPrefs>();
  const { rows } = useCaptions(prefs?.historyLines ?? 8);
  useEffect(() => {
    void window.desktopApi.getSettings().then(r => setPrefs(r.settings.translationPrefs));
  }, []);
  return <div className="live-overlay" style={{ background: `rgba(12,12,14,${prefs?.overlayOpacity ?? 0.92})` }}>
    <span>AIGA · Live</span>
    <LiveCaptions rows={rows} fontSize={prefs?.overlayFontSize ?? 16} />
  </div>;
}
