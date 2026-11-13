import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Pause, Play, RotateCcw, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { tauriNoteRepository as repo } from "../../repositories/noteRepository";
import type { Note } from "../../types/notes";
import { useUIStore } from "../../stores/uiStore";
import "./teleprompter.css";

export function TeleprompterApp() {
  const params = new URLSearchParams(location.search);
  const id = params.get("noteId");
  const notched = params.get("notch") === "1";
  const safeTop = Number(params.get("safeTop") || 0);
  const notchWidth = Number(params.get("notchWidth") || 0);
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const settings = useUIStore();
  const [speed, setSpeed] = useState(settings.prompterSpeed);
  const [closing, setClosing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const endMarkerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number | null>(null);
  const scrollPositionRef = useRef(0);
  const manualScrollRef = useRef(false);
  const manualInputRef = useRef(false);
  const manualInputTimerRef = useRef<number | null>(null);
  const closingRef = useRef(false);

  document.documentElement.dataset.notch = String(notched);
  document.documentElement.style.setProperty("--notch-safe-top", `${safeTop}px`);
  document.documentElement.style.setProperty("--notch-width", `${notchWidth || 180}px`);

  useEffect(() => {
    if (!id) {
      setError("Missing note id");
      return;
    }
    repo.getById(id).then((value) => value ? setNote(value) : setError("Note not found")).catch((reason) => setError(String(reason)));
  }, [id]);

  useEffect(() => {
    if (!note) return;
    setExpanded(true);
    setPlaying(true);
  }, [note]);

  const closeWithNotchAnimation = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setPlaying(false);
    setClosing(true);
    setExpanded(false);
    window.setTimeout(() => void getCurrentWindow().close(), notched ? 340 : 150);
  };

  useEffect(() => {
    if (!playing || hovered) {
      lastTimeRef.current = null;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      return;
    }
    const tick = (time: number) => {
      const element = scrollRef.current;
      const last = lastTimeRef.current;
      lastTimeRef.current = time;
      if (element && last === null) scrollPositionRef.current = element.scrollTop;
      if (element && last !== null) {
        scrollPositionRef.current += ((time - last) * speed) / 1000;
        const scale = window.devicePixelRatio || 1;
        element.scrollTop = Math.round(scrollPositionRef.current * scale) / scale;
        let articleFinished = false;
        if (endMarkerRef.current) {
          articleFinished = endMarkerRef.current.getBoundingClientRect().bottom <=
            element.getBoundingClientRect().top;
        }
        if (articleFinished) {
          if (!manualScrollRef.current && settings.prompterAutoClose) closeWithNotchAnimation();
        }
      }
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, [playing, hovered, speed, notched, settings.prompterAutoClose]);

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        event.preventDefault();
        setPlaying((value) => !value);
      } else if (event.key === "ArrowUp") {
        setSpeed((value) => Math.min(100, value + 4));
      } else if (event.key === "ArrowDown") {
        setSpeed((value) => Math.max(8, value - 4));
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, []);

  const reset = () => {
    closingRef.current = false;
    setPlaying(false);
    manualScrollRef.current = false;
    scrollPositionRef.current = 0;
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };
  const markManualScroll = () => {
    manualInputRef.current = true;
    if (manualInputTimerRef.current !== null) window.clearTimeout(manualInputTimerRef.current);
    manualInputTimerRef.current = window.setTimeout(() => {
      manualInputRef.current = false;
    }, 300);
  };
  const detectManualEnd = () => {
    const element = scrollRef.current;
    if (
      manualInputRef.current &&
      element &&
      element.scrollTop + element.clientHeight >= element.scrollHeight - 1
    ) {
      manualScrollRef.current = true;
      setPlaying(false);
    }
  };
  const drag = (event: React.MouseEvent) => {
    if (!notched && event.button === 0) void getCurrentWindow().startDragging();
  };

  if (error) return <main className="prompter-state">{error}</main>;
  if (!note) return <main className="prompter-state"><LoaderCircle /> Loading…</main>;
  const prompterText = note.plainText.split(/\r?\n/).slice(1).join("\n").trim();

  return (
    <main
      className={`prompter-shell ${expanded ? "is-expanded" : ""} ${closing ? "is-closing" : ""}`}
      style={{ "--prompter-line-height": settings.prompterLineHeight, "--prompter-font-size": `${settings.prompterFontSize}px`, "--prompter-opacity": settings.prompterOpacity } as React.CSSProperties}
      onMouseEnter={() => settings.prompterHoverPause && setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {!notched && <div className="prompter-top-drag" onMouseDown={drag} aria-hidden="true" />}
      <div
        className="prompter-scroll"
        ref={scrollRef}
        tabIndex={0}
        onClick={() => setPlaying(true)}
        onWheel={markManualScroll}
        onScroll={detectManualEnd}
      >
        <article ref={articleRef} style={{ textAlign: settings.prompterAlignment, textAlignLast: "left" }}>{prompterText || "No additional content."}</article>
        <div className="prompter-end-marker" ref={endMarkerRef} aria-hidden="true" />
        <div className="prompter-tail" />
      </div>
      <footer className={`prompter-bar ${notched ? "is-fixed" : ""}`} onMouseDown={drag}>
        <strong>{note.title || "Untitled"}</strong>
        <div className="prompter-controls" onMouseDown={(event) => event.stopPropagation()}>
          <button onClick={() => setPlaying((value) => !value)} aria-label={playing && !hovered ? "Pause" : "Play"}>
            {playing && !hovered ? <Pause /> : <Play />}
          </button>
          <button onClick={reset} aria-label="Reset"><RotateCcw /></button>
          <button onClick={closeWithNotchAnimation} aria-label="Close"><X /></button>
        </div>
      </footer>
    </main>
  );
}
