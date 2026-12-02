import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LoaderCircle, X } from "lucide-react";
import { liveInterviewRepository as repo, type InterviewOverlayData } from "../../repositories/liveInterviewRepository";
import { useI18n } from "../../i18n";
import { readLiveCaptionFontSize, readTeleprompterOptions, saveLiveCaptionSize } from "../../stores/uiStore";
import "../stickies/sticky.css";
import "./live-interview.css";

export function InterviewOverlay() {
  const { t, locale } = useI18n();
  const kind = new URLSearchParams(location.search).get("kind") as keyof InterviewOverlayData;
  const [data, setData] = useState<InterviewOverlayData[typeof kind] | null>(null);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [captionFontSize, setCaptionFontSize] = useState(() => readLiveCaptionFontSize());
  const caption = useRef<HTMLDivElement>(null);
  const script = useRef<HTMLElement>(null);
  const pendingPreview = useRef<HTMLSpanElement>(null);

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

  useEffect(() => {
    if (kind !== "caption") return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<number>("appearance:live-caption-font-size", ({ payload }) => {
      if (!disposed && Number.isFinite(payload) && payload >= 12 && payload <= 40) {
        setCaptionFontSize(payload);
      }
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    }).catch(() => {});
    return () => {
      disposed = true;
      stop?.();
    };
  }, [kind]);

  useEffect(() => {
    if (kind !== "caption") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const saveSize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => saveLiveCaptionSize(window.innerWidth, window.innerHeight), 150);
    };
    window.addEventListener("resize", saveSize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", saveSize);
    };
  }, [kind]);

  const title = data && "title" in data ? data.title : undefined;
  const pendingText = data && "pending" in data ? data.pending?.text : undefined;
  useLayoutEffect(() => {
    if (caption.current) caption.current.scrollTop = caption.current.scrollHeight;
  }, [data]);
  useLayoutEffect(() => {
    if (pendingPreview.current) pendingPreview.current.scrollTop = pendingPreview.current.scrollHeight;
  }, [pendingText]);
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
    return <div
      className="live-caption-shell"
      style={{ "--live-caption-font-size": `${captionFontSize}px` } as CSSProperties}
      aria-label={t("liveCaption")}
    >
      <div className="live-caption" ref={caption} data-tauri-drag-region>
        {data.interim || <span role="status" data-tauri-drag-region>{data.final || data.empty}</span>}
      </div>
      <button
        type="button"
        className="live-caption-close"
        aria-label={t("liveClose")}
        title={t("liveClose")}
        onClick={() => void repo.closeCaption().catch((reason) => setError(String(reason)))}
      >
        <X />
      </button>
      <div
        className="live-caption-resize"
        aria-hidden="true"
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          void getCurrentWindow().startResizeDragging("SouthEast").catch(() => {});
        }}
      />
      {error && <small className="live-overlay-error" role="alert">{error}</small>}
    </div>;
  }

  if (kind === "choices" && data && "candidates" in data) {
    const showCandidates = data.candidates.length > 0 && data.expiresAt !== null && seconds > 0;
    const pending = data.pending ?? null;
    if (!showCandidates && !pending) {
      return error ? <small className="live-overlay-error" role="alert">{error}</small> : null;
    }
    return <div className="live-choice-list" role="group" aria-label={t("liveChoose")}>
      {pending && (pending.text?.trim() ? <div className="live-pending live-pending-reply" role="region" aria-label={pending.title || t("liveGeminiAnswer")}>
        <button
          type="button"
          className="live-pending-open"
          aria-label={pending.title || t("liveGeminiAnswer")}
          onClick={() => void repo.openGeminiTeleprompter(readTeleprompterOptions(locale)).catch((reason) => setError(String(reason)))}
        >
          <span className="live-pending-header">
            {pending.streaming && <LoaderCircle className="live-pending-spinner" aria-hidden="true" />}
            <strong>{pending.title || t("liveGeminiAnswer")}</strong>
          </span>
          <span className="live-pending-preview" ref={pendingPreview}>{pending.text}</span>
          {!!pending.sources?.length && <span className="live-pending-sources">
            {t("careerSourceLabel")} · {pending.sources.join(" / ")}
          </span>}
        </button>
        <button
          type="button"
          className="live-pending-cancel"
          aria-label={pending.streaming ? t("cancel") : t("liveClose")}
          onClick={() => void repo.cancelFromOverlay().catch((reason) => setError(String(reason)))}
        >
          {pending.streaming ? t("cancel") : <X />}
        </button>
      </div> : <div className="live-pending" role="status">
        <LoaderCircle className="live-pending-spinner" aria-hidden="true" />
        <span className="live-pending-text">{pending.status}</span>
        <button
          type="button"
          className="live-pending-cancel"
          onClick={() => void repo.cancelFromOverlay().catch((reason) => setError(String(reason)))}
        >
          {t("cancel")}
        </button>
      </div>)}
      {showCandidates && data.candidates.map((candidate) => <button type="button" key={candidate.id}
        title={candidate.question ? `${candidate.title} · ${candidate.question}` : candidate.title} aria-label={candidate.title}
        className="sticky-shell live-choice"
        onClick={() => void repo.choose(candidate.id, readTeleprompterOptions(locale)).catch((reason) => setError(String(reason)))}>
        <span className="sticky-bar">
          <span className="sticky-heading"><strong>{candidate.title}</strong></span>
          <span className="live-choice-countdown" aria-hidden="true">{seconds}s</span>
        </span>
        {candidate.question && <span className="live-choice-question">{candidate.question}</span>}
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
