import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Eye, EyeOff, Folder, GripVertical, MonitorPlay, Palette, X } from "lucide-react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import { tauriNoteRepository as repo } from "../../repositories/noteRepository";
import { NoteService, documentJson } from "../../services/noteService";
import { useAutoSave } from "../../hooks/useAutoSave";
import { readPrompterPreferences, readStickyNoteColor, saveStickyNoteColor, useUIStore, type StickyColor } from "../../stores/uiStore";
import { useI18n } from "../../i18n";
import type { Note } from "../../types/notes";
import { Reorder, useDragControls } from "motion/react";
import { emit, listen } from "@tauri-apps/api/event";
import "./sticky-group.css";

const service = new NoteService(repo);
const stickyColors: StickyColor[] = ["yellow", "blue", "green", "pink", "purple", "gray"];

function GroupStickyCard({ note, mini, color, onMini, onColor, onClose, onSaved }: {
  note: Note; mini: boolean; color: StickyColor; onMini: () => void;
  onColor: (color: StickyColor) => void; onClose: () => void; onSaved: (note: Note) => void;
}) {
  const dragControls = useDragControls();
  const settings = useUIStore();
  const { locale } = useI18n();
  const [palette, setPalette] = useState(false);
  const saved = useCallback(onSaved, [onSaved]);
  const failed = useCallback((reason: string) => console.error(reason), []);
  const auto = useAutoSave(note, service, saved, failed);
  const openTeleprompter = () => {
    const current = readPrompterPreferences();
    return repo.openTeleprompter(note.id, {
      fontSize: current.fontSize, lineHeight: current.lineHeight, windowScale: current.windowScale,
      opacity: current.opacity, alignment: current.alignment, speed: current.speed,
      voiceFollow: current.scrollMode === "voice",
      speechLocale: current.speechLanguage === "app" ? locale : current.speechLanguage,
      hoverPause: current.hoverPause, autoClose: current.autoClose,
    });
  };
  const editor = useEditor({
    extensions: [StarterKit, TaskList, TaskItem.configure({ nested: true }), Link.configure({ openOnClick: false })],
    content: documentJson(note), editable: !mini,
    editorProps: { attributes: { class: "group-sticky-prose", "aria-label": note.title || "Sticky note" } },
    onUpdate: ({ editor }) => auto.schedule(editor.getJSON(), editor.getText({ blockSeparator: "\n" })),
  });
  useEffect(() => () => { void auto.flush(); }, [auto.flush]);
  return <Reorder.Item as="article" value={note} dragListener={false} dragControls={dragControls} layout="position" transition={{ type: "spring", stiffness: 430, damping: 38 }} className={`group-sticky-card ${mini ? "mini" : ""}`} data-color={color} style={{
    "--group-sticky-opacity": `${Math.round(settings.stickyOpacity * 100)}%`,
    "--group-sticky-line-height": settings.lineHeight,
    "--group-sticky-font-size": `${Math.max(14, settings.fontSize - 1)}px`,
  } as React.CSSProperties}>
    <header onPointerDown={(event) => { if (!(event.target as HTMLElement).closest("button")) dragControls.start(event); }}>
      <GripVertical /><strong>{note.title || "Untitled"}</strong>
      <div className="group-card-controls" onPointerDown={(event) => event.stopPropagation()}>
        <div className="group-card-palette-wrap"><button onClick={() => setPalette((value) => !value)} title="Background color"><Palette /></button>{palette && <div className="group-card-palette">{stickyColors.map((item) => <button key={item} className={item === color ? "selected" : ""} data-color={item} aria-label={item} onClick={() => { onColor(item); setPalette(false); }} />)}</div>}</div>
        {note.plainText.split(/\r?\n/).length > 1 && <button title="Open teleprompter" onClick={() => void openTeleprompter()}><MonitorPlay /></button>}
        <button onClick={onMini} title={mini ? "Expand" : "Minimize"}>{mini ? <ChevronDown /> : <ChevronUp />}</button>
        <button onClick={onClose} title="Close for this session"><X /></button>
      </div>
    </header>
    {!mini && <div className="group-sticky-editor"><div className="group-sticky-scroll"><EditorContent editor={editor} /></div></div>}
  </Reorder.Item>;
}

export function StickyGroupApp() {
  const folderId = new URLSearchParams(location.search).get("folderId") ?? "";
  const { t } = useI18n();
  const defaultStickyColor = useUIStore((state) => state.stickyColor);
  const [name, setName] = useState("Stickies");
  const [notes, setNotes] = useState<Note[]>([]);
  const [miniNotes, setMiniNotes] = useState<Set<string>>(new Set());
  const [closedNotes, setClosedNotes] = useState<Set<string>>(new Set());
  const [colors, setColors] = useState<Record<string, StickyColor>>({});
  const [collapsed, setCollapsed] = useState(false);
  const [error, setError] = useState("");
  const reorderTimer = useRef(0);
  const expandedHeight = useRef(640);

  useEffect(() => {
    Promise.all([repo.bootstrap(), repo.list({ folderId, trash: false, sort: "manual" })])
      .then(([data, folderNotes]) => {
        setName(data.folders.find((folder) => folder.id === folderId)?.name ?? "Stickies");
        setNotes(folderNotes);
      }).catch((reason) => setError(String(reason)));
  }, [folderId]);

  useEffect(() => {
    const wheel = (event: WheelEvent) => {
      const path = event.composedPath();
      const editorRoot = path.find((node) => node instanceof HTMLElement && node.classList.contains("group-sticky-editor")) as HTMLElement | undefined;
      if (!editorRoot) return;
      const scroller = editorRoot.querySelector<HTMLElement>(".group-sticky-scroll");
      if (!scroller) return;
      const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const canScrollUp = event.deltaY < 0 && scroller.scrollTop > 0.5;
      const canScrollDown = event.deltaY > 0 && scroller.scrollTop < maxScrollTop - 0.5;
      if (!canScrollUp && !canScrollDown) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      scroller.scrollTop = Math.max(0, Math.min(maxScrollTop, scroller.scrollTop + event.deltaY));
    };
    document.addEventListener("wheel", wheel, { passive: false, capture: true });
    return () => document.removeEventListener("wheel", wheel, { capture: true });
  }, []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    void listen<{ noteId: string; color: StickyColor }>("sticky:color-changed", ({ payload }) => {
      if (stickyColors.includes(payload.color)) setColors((current) => ({ ...current, [payload.noteId]: payload.color }));
    }).then((unlisten) => { stop = unlisten; });
    return () => stop?.();
  }, []);

  const reorder = (next: Note[]) => {
    const visibleIds = new Set(next.map((note) => note.id));
    const iterator = next[Symbol.iterator]();
    const merged = notes.map((note) => visibleIds.has(note.id) ? iterator.next().value as Note : note);
    setNotes(merged);
    window.clearTimeout(reorderTimer.current);
    reorderTimer.current = window.setTimeout(() => {
      void repo.reorderNotes(folderId, merged.map((note) => note.id))
        .then(() => emit("notes:reordered", { folderId }))
        .catch((reason) => setError(String(reason)));
    }, 220);
  };
  const visibleNotes = notes.filter((note) => !closedNotes.has(note.id));
  const allMini = visibleNotes.length > 0 && visibleNotes.every((note) => miniNotes.has(note.id));
  const toggleGroup = async () => {
    try {
      const window = getCurrentWindow();
      const scale = await window.scaleFactor();
      const size = (await window.innerSize()).toLogical(scale);
      await window.setResizable(true);
      if (!collapsed) {
        expandedHeight.current = Math.max(180, size.height);
        await window.setSize(new LogicalSize(size.width, 44));
        setCollapsed(true);
      } else {
        await window.setSize(new LogicalSize(size.width, expandedHeight.current));
        setCollapsed(false);
      }
      await window.setResizable(false);
    } catch (reason) {
      void getCurrentWindow().setResizable(false);
      setError(String(reason));
    }
  };

  return <main className={`sticky-group-shell ${collapsed ? "collapsed" : ""}`}>
    <header onMouseDown={(event) => {
      if (event.button === 0 && !(event.target as HTMLElement).closest("button")) void getCurrentWindow().startDragging();
    }}>
      <div className="sticky-group-name"><Folder /><strong>{name}</strong><span>{visibleNotes.length}</span></div>
      <div className="sticky-group-controls">
        <button onClick={() => setMiniNotes(allMini ? new Set() : new Set(visibleNotes.map((note) => note.id)))} disabled={!visibleNotes.length} title={allMini ? t("expandAllStickies") : t("minimizeAllStickies")}><span className="sr-only">{allMini ? t("expandAllStickies") : t("minimizeAllStickies")}</span>{allMini ? <ChevronDown /> : <ChevronUp />}</button>
        <button onClick={() => void toggleGroup()} disabled={!notes.length} title={collapsed ? t("showGroup") : t("minimizeGroup")}><span className="sr-only">{collapsed ? t("showGroup") : t("minimizeGroup")}</span>{collapsed ? <Eye /> : <EyeOff />}</button>
        <button onClick={() => void getCurrentWindow().close()} title={t("closeGroup")}><span className="sr-only">{t("closeGroup")}</span><X /></button>
      </div>
      {error && <div className="sticky-group-error" title={error}>!</div>}
    </header>
    {!collapsed && <div className="sticky-group-scroll">
      <Reorder.Group axis="y" values={visibleNotes} onReorder={reorder} className="sticky-group-stack">
        {visibleNotes.map((note) => <GroupStickyCard key={note.id} note={note} mini={miniNotes.has(note.id)} color={colors[note.id] ?? readStickyNoteColor(note.id, defaultStickyColor)} onMini={() => setMiniNotes((current) => { const next = new Set(current); next.has(note.id) ? next.delete(note.id) : next.add(note.id); return next; })} onColor={(color) => { saveStickyNoteColor(note.id, color); setColors((current) => ({ ...current, [note.id]: color })); void emit("sticky:color-changed", { noteId: note.id, color }); }} onClose={() => setClosedNotes((current) => new Set(current).add(note.id))} onSaved={(saved) => setNotes((current) => current.map((item) => item.id === saved.id ? saved : item))} />)}
      </Reorder.Group>
    </div>}
  </main>;
}
