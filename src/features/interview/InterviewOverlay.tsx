import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { liveInterviewRepository as repo, type InterviewOverlayData } from "../../repositories/liveInterviewRepository";
import { useI18n } from "../../i18n";
import { readTeleprompterOptions } from "../../stores/uiStore";
import "../stickies/sticky.css";
import "./live-interview.css";

export function InterviewOverlay() {
  const { t, locale } = useI18n();
  const kind = new URLSearchParams(location.search).get("kind") as keyof InterviewOverlayData;
  const [data, setData] = useState<InterviewOverlayData[typeof kind] | null>(null);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(5);
  const caption = useRef<HTMLDivElement>(null);
  const script = useRef<HTMLElement>(null);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let received = false;
    const fail = (reason: unknown) => { if (!disposed) setError(String(reason)); };
    getCurrentWebviewWindow().listen<InterviewOverlayData[typeof kind]>("interview:overlay", ({ payload }) => {
      if (disposed) return;
      received = true;
      setData(payload);
      setError("");
    }).then((unsubscribe) => {
      if (disposed) { unsubscribe(); return; }
      unlisten = unsubscribe;
      return repo.overlay().then((initial) => {
        if (!disposed && !received) setData(initial);
      });
    }).catch(fail);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  const title = data && "title" in data ? data.title : undefined;
  useLayoutEffect(() => {
    if (caption.current) caption.current.scrollTop = caption.current.scrollHeight;
  }, [data]);
  useLayoutEffect(() => {
    if (script.current) script.current.scrollTop = 0;
  }, [title]);

  const expiresAt = data && "expiresAt" in data ? data.expiresAt : null;
  useLayoutEffect(() => {
    if (expiresAt === null) return;
    const update = () => setSeconds(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 100);
    return () => clearInterval(timer);
  }, [expiresAt]);

  if (kind === "caption" && data && "interim" in data) {
    return <div className="live-caption" ref={caption} aria-label={t("liveCaption")} data-tauri-drag-region>
      {data.interim || <span role="status" data-tauri-drag-region>{data.final || data.empty}</span>}
    </div>;
  }

  if (kind === "choices" && data && "candidates" in data && seconds > 0) {
    return <div className="live-choice-list" role="group" aria-label={t("liveChoose")}>
      {data.candidates.map((candidate) => <button type="button" key={candidate.id}
        title={candidate.title} aria-label={candidate.title}
        className="sticky-shell live-choice"
        onClick={() => void repo.choose(candidate.id, readTeleprompterOptions(locale)).catch((reason) => setError(String(reason)))}>
        <span className="sticky-bar">
          <span className="sticky-heading"><strong>{candidate.title}</strong></span>
          <span className="live-choice-countdown" aria-hidden="true">{seconds}s</span>
        </span>
        <span className="live-choice-preview">{candidate.preview}</span>
      </button>)}
      {error && <small className="live-overlay-error" role="alert">{error}</small>}
    </div>;
  }

  if (kind === "script" && data && "text" in data) {
    return <section className="live-script" ref={script} tabIndex={0} aria-label={t("liveScript")}>
      <header data-tauri-drag-region>
        <h1 data-tauri-drag-region>{data.title}</h1>
        <button type="button" aria-label={t("liveClose")} onClick={() => void getCurrentWindow().close()}>×</button>
      </header>
      <p>{data.text}</p>
    </section>;
  }

  return error ? <small className="live-overlay-error" role="alert">{error}</small> : null;
}
