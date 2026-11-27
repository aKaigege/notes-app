import { useEffect, useRef, useState } from "react";
import { Pin, PinOff } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./sticky-top.css";
import { useI18n } from "../../i18n";

export function StickyTopButton() {
  const { t } = useI18n();
  const [top, setTop] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const changing = useRef(false);
  useEffect(() => {
    let active = true;
    getCurrentWindow().isAlwaysOnTop()
      .then((value) => { if (active) setTop(value); })
      .catch((reason) => { if (active) setError(String(reason)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  const toggle = async () => {
    if (changing.current) return;
    changing.current = true;
    setBusy(true);
    try {
      const window = getCurrentWindow();
      const next = !(await window.isAlwaysOnTop());
      await window.setAlwaysOnTop(next);
      setTop(next);
      setError("");
    } catch (reason) { setError(String(reason)); }
    finally { changing.current = false; setBusy(false); }
  };
  return <>
    <button className="sticky-top-toggle" aria-label={t("stickyKeepOnTop")} aria-pressed={top}
      title={top ? t("stickyUnpinHint") : t("stickyPinHint")} disabled={busy} onClick={() => void toggle()}>
      {top ? <Pin /> : <PinOff />}
    </button>
    {error && <span className="sticky-top-error" role="alert" title={error}>{t("stickyTopError")}</span>}
  </>;
}
