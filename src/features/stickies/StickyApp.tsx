import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import {
  Check,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  MonitorPlay,
  Palette,
  Pin,
  PinOff,
  X,
} from "lucide-react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { emit, listen } from "@tauri-apps/api/event";
import { tauriNoteRepository as repo } from "../../repositories/noteRepository";
import { NoteService, documentJson } from "../../services/noteService";
import { useAutoSave } from "../../hooks/useAutoSave";
import { readPrompterPreferences, readSavedStickyNoteColor, readStickyNoteColor, saveStickyNoteColor, useUIStore } from "../../stores/uiStore";
import type { Note } from "../../types/notes";
import { useI18n } from "../../i18n";
import "./sticky.css";
import "./sticky-animation.css";

type StickyColor = "yellow" | "blue" | "green" | "pink" | "purple" | "gray";
const colors: StickyColor[] = [
  "yellow",
  "blue",
  "green",
  "pink",
  "purple",
  "gray",
];
const service = new NoteService(repo);

export function StickyApp() {
  const id = new URLSearchParams(location.search).get("noteId");
  const [note, setNote] = useState<Note | null>(null),
    [error, setError] = useState(""),
    [top, setTop] = useState(true);
  useEffect(() => {
    if (!id) {
      setError("Missing note id");
      return;
    }
    repo
      .getById(id)
      .then((n) => (n ? setNote(n) : setError("Note not found")))
      .catch((e) => setError(String(e)));
  }, [id]);
  useEffect(() => {
    const accept = (event: DragEvent) => event.preventDefault();
    document.addEventListener("dragover", accept);
    document.addEventListener("drop", accept);
    return () => {
      document.removeEventListener("dragover", accept);
      document.removeEventListener("drop", accept);
    };
  }, []);
  if (error) return <div className="sticky-error">{error}</div>;
  if (!note)
    return (
      <div className="sticky-loading">
        <LoaderCircle />
        Loading…
      </div>
    );
  return (
    <StickyEditor
      note={note}
      top={top}
      onTop={async () => {
        const next = !top;
        await getCurrentWindow().setAlwaysOnTop(next);
        setTop(next);
      }}
      onSaved={setNote}
    />
  );
}

function StickyEditor({
  note,
  top,
  onTop,
  onSaved,
}: {
  note: Note;
  top: boolean;
  onTop: () => void;
  onSaved: (n: Note) => void;
}) {
  const settings = useUIStore();
  const { locale } = useI18n();
  const [mini, setMini] = useState(false),
    [palette, setPalette] = useState(false);
  useEffect(() => {
    let disposed = false;
    const stops: Array<() => void> = [];
    const retain = (unlisten: () => void) => disposed ? unlisten() : stops.push(unlisten);
    void listen<number>("appearance:sticky-opacity", ({ payload }) => {
      if (Number.isFinite(payload)) useUIStore.setState({ stickyOpacity: payload });
    }).then(retain);
    void listen<StickyColor>("appearance:sticky-color", ({ payload }) => {
      if (colors.includes(payload) && !readSavedStickyNoteColor(note.id)) {
        setColor(payload);
      }
    }).then(retain);
    void listen<{ noteId: string; color: StickyColor }>("sticky:color-changed", ({ payload }) => {
      if (payload.noteId === note.id && colors.includes(payload.color)) setColor(payload.color);
    }).then(retain);
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [note.id]);
  const [color, setColor] = useState<StickyColor>(
    () =>
      readStickyNoteColor(note.id, settings.stickyColor),
  );
  const expandedSize = useRef({ width: 260, height: 240 });
  const saved = useCallback(onSaved, [onSaved]);
  const failed = useCallback((e: string) => console.error(e), []);
  const auto = useAutoSave(note, service, saved, failed);
  const editor = useEditor({
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: false }),
    ],
    content: documentJson(note),
    editable: !mini,
    editorProps: {
      attributes: {
        class: "sticky-prose",
        "aria-label": "Sticky note content",
      },
    },
    onUpdate: ({ editor }) =>
      auto.schedule(editor.getJSON(), editor.getText({ blockSeparator: "\n" })),
  });
  const drag = (e: React.MouseEvent) => {
    if (e.button === 0) void getCurrentWindow().startDragging();
  };
  const chooseColor = (next: StickyColor) => {
    saveStickyNoteColor(note.id, next);
    setColor(next);
    setPalette(false);
    void emit("sticky:color-changed", { noteId: note.id, color: next });
  };
  const toggleMini = async () => {
    const win = getCurrentWindow();
    if (!mini) {
      await auto.flush();
      const scale = await win.scaleFactor();
      const current = (await win.innerSize()).toLogical(scale);
      expandedSize.current = {
        width: current.width,
        height: Math.max(current.height, 180),
      };
      await win.setMinSize(new LogicalSize(220, 44));
      await win.setResizable(false);
      await win.setSize(new LogicalSize(current.width, 44));
      setMini(true);
    } else {
      await win.setSize(
        new LogicalSize(
          expandedSize.current.width,
          expandedSize.current.height,
        ),
      );
      await win.setMinSize(new LogicalSize(220, 140));
      await win.setResizable(true);
      setMini(false);
    }
  };
  useEffect(() => {
    const setGroupMode = (event: Event) => {
      const mode = (event as CustomEvent<string>).detail;
      if ((mode === "mini" && !mini) || (mode === "expanded" && mini)) {
        void toggleMini();
      }
    };
    window.addEventListener("sticky-group-mode", setGroupMode);
    return () => window.removeEventListener("sticky-group-mode", setGroupMode);
  }, [mini]);
  return (
    <main
      className={`sticky-shell ${mini ? "is-mini" : ""}`}
      data-color={color}
      style={
        {
          "--sticky-line-height": settings.lineHeight,
          "--sticky-font-size": `${Math.max(14, settings.fontSize - 1)}px`,
          "--sticky-opacity-percent": `${Math.round(settings.stickyOpacity * 100)}%`,
        } as React.CSSProperties
      }
    >
      <header className="sticky-bar" onMouseDown={drag}>
        <div className="sticky-heading">
          <span className={`sticky-save ${auto.state}`}>
            {auto.state === "saving" ? <LoaderCircle /> : <Check />}
          </span>
          <strong>{note.title || "Untitled"}</strong>
        </div>
        <div
          className="sticky-controls"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {!mini && (
            <div className="palette-wrap">
              <button
                onClick={() => setPalette((v) => !v)}
                title="Background color"
              >
                <Palette />
              </button>
              {palette && (
                <div className="sticky-palette" role="menu">
                  {colors.map((item) => (
                    <button
                      key={item}
                      className={`swatch ${item} ${item === color ? "selected" : ""}`}
                      aria-label={`${item} background`}
                      onClick={() => chooseColor(item)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          {note.plainText.split(/\r?\n/).length > 1 && (
            <button
              onClick={async () => {
                await auto.flush();
                const current = readPrompterPreferences();
                await repo.openTeleprompter(note.id, {
                  fontSize: current.fontSize,
                  lineHeight: current.lineHeight,
                  windowScale: current.windowScale,
                  opacity: current.opacity,
                  alignment: current.alignment,
                  speed: current.speed,
                  voiceFollow: current.scrollMode === "voice",
                  speechLocale: current.speechLanguage === "app" ? locale : current.speechLanguage,
                  hoverPause: current.hoverPause,
                  autoClose: current.autoClose,
                });
              }}
              title="Open teleprompter"
            >
              <MonitorPlay />
            </button>
          )}
          <button
            onClick={() => void toggleMini()}
            title={mini ? "Expand" : "Collapse to title"}
          >
            {mini ? <ChevronDown /> : <ChevronUp />}
          </button>
          {!mini && (
            <button
              onClick={onTop}
              title={top ? "Disable always on top" : "Keep on top"}
            >
              {top ? <Pin /> : <PinOff />}
            </button>
          )}
          <button
            onClick={() => void getCurrentWindow().close()}
            title="Close sticky"
          >
            <X />
          </button>
        </div>
      </header>
      {!mini && <EditorContent editor={editor} />}
    </main>
  );
}
