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
import { tauriNoteRepository as repo } from "../../repositories/noteRepository";
import { NoteService, documentJson } from "../../services/noteService";
import { useAutoSave } from "../../hooks/useAutoSave";
import { useUIStore } from "../../stores/uiStore";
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
  const [color, setColor] = useState<StickyColor>(
    () =>
      (localStorage.getItem(`sticky.color.${note.id}`) as StickyColor) ||
      settings.stickyColor,
  );
  const expandedSize = useRef({ width: 300, height: 320 });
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
    localStorage.setItem(`sticky.color.${note.id}`, next);
    setColor(next);
    setPalette(false);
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
      await win.setMinSize(new LogicalSize(260, 44));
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
      await win.setMinSize(new LogicalSize(260, 180));
      await win.setResizable(true);
      setMini(false);
    }
  };
  return (
    <main
      className={`sticky-shell ${mini ? "is-mini" : ""}`}
      data-color={color}
      style={
        {
          "--sticky-line-height": settings.lineHeight,
          "--sticky-font-size": `${Math.max(14, settings.fontSize - 1)}px`,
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
                await repo.openTeleprompter(note.id, {
                  fontSize: settings.prompterFontSize,
                  lineHeight: settings.prompterLineHeight,
                  windowScale: settings.prompterWindowScale,
                  alignment: settings.prompterAlignment,
                  speed: settings.prompterSpeed,
                  voiceFollow: settings.prompterScrollMode === "voice",
                  speechLocale: settings.prompterSpeechLanguage === "app" ? locale : settings.prompterSpeechLanguage,
                  hoverPause: settings.prompterHoverPause,
                  autoClose: settings.prompterAutoClose,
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
