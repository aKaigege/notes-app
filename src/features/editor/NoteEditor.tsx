import { MetadataDialog } from "../metadata/MetadataDialog";
import { useI18n } from "../../i18n";
import { useCallback, useEffect, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  ListChecks,
  Link as LinkIcon,
  Trash2,
  RotateCcw,
  FolderInput,
  Rows3,
  ALargeSmall,
  MonitorPlay,
  Palette,
  Tags,
} from "lucide-react";
import type { Folder, Note } from "../../types/notes";
import { documentJson, NoteService, noteTitle } from "../../services/noteService";
import { useAutoSave } from "../../hooks/useAutoSave";
import { readStickyNoteColor, saveStickyNoteColor, useUIStore, type StickyColor } from "../../stores/uiStore";

const stickyColors: StickyColor[] = ["yellow", "blue", "green", "pink", "purple", "gray"];
type Props = {
  note: Note;
  service: NoteService;
  folders: Folder[];
  trash: boolean;
  onSaved: (n: Note) => void;
  onError: (s: string) => void;
  onTrash: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onTeleprompter: () => void;
  onWindowDrag: (event: React.MouseEvent<HTMLElement>) => void;
};
export function NoteEditor({
  note,
  service,
  folders,
  trash,
  onSaved,
  onError,
  onTrash,
  onRestore,
  onDelete,
  onTeleprompter,
  onWindowDrag,
}: Props) {
  const { fontSize, setFontSize, lineHeight, setLineHeight, stickyColor } = useUIStore();
  const { t } = useI18n();
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [colorPalette, setColorPalette] = useState(false);
  const [stickyNoteColor, setStickyNoteColor] = useState(() => readStickyNoteColor(note.id, stickyColor));
  const saved = useCallback(onSaved, [onSaved]),
    failed = useCallback(onError, [onError]);
  const auto = useAutoSave(note, service, saved, failed);
  const editor = useEditor({
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: false }),
    ],
    content: documentJson(note),
    editable: !trash,
    editorProps: {
      attributes: {
        class: "prose",
        role: "textbox",
        "aria-label": "Note content",
      },
    },
    onUpdate: ({ editor }) =>
      auto.schedule(editor.getJSON(), editor.getText({ blockSeparator: "\n" })),
  });
  useEffect(
    () => () => {
      void auto.flush();
    },
    [auto.flush],
  );
  useEffect(() => {
    const runCommand = (event: Event) => {
      if (!editor || trash) return;
      const command = (event as CustomEvent<string>).detail;
      if (command === "bold") editor.chain().focus().toggleBold().run();
      if (command === "italic") editor.chain().focus().toggleItalic().run();
      if (command === "bullet_list") editor.chain().focus().toggleBulletList().run();
      if (command === "ordered_list") editor.chain().focus().toggleOrderedList().run();
      if (command === "checklist") editor.chain().focus().toggleTaskList().run();
      if (command === "link") {
        const url = prompt("Link URL", editor.getAttributes("link").href || "https://");
        if (url === null) return;
        if (url) editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
        else editor.chain().focus().unsetLink().run();
      }
    };
    addEventListener("editor:command", runCommand);
    return () => removeEventListener("editor:command", runCommand);
  }, [editor, trash]);
  if (!editor) return null;
  const property = async (p: Partial<Pick<Note, "folderId" | "isPinned">>) => {
    try {
      const latest = await auto.flush();
      if (!latest) return;
      onSaved(
        await service.save(
          latest,
          editor.getJSON(),
          editor.getText({ blockSeparator: "\n" }),
          p,
        ),
      );
    } catch (e) {
      onError(String(e));
    }
  };
  const link = () => {
    const url = prompt(
      "Link URL",
      editor.getAttributes("link").href || "https://",
    );
    if (url === null) return;
    url
      ? editor
          .chain()
          .focus()
          .extendMarkRange("link")
          .setLink({ href: url })
          .run()
      : editor.chain().focus().unsetLink().run();
  };
  const chooseStickyColor = (color: StickyColor) => {
    saveStickyNoteColor(note.id, color);
    setStickyNoteColor(color);
    setColorPalette(false);
    void emit("sticky:color-changed", { noteId: note.id, color });
  };
  return (
    <>
      <header className="editor-header window-drag-region" onMouseDown={onWindowDrag}>
        <div className="toolbar" aria-label="Formatting">
          <button
            className={editor.isActive("bold") ? "on" : ""}
            onClick={() => editor.chain().focus().toggleBold().run()}
            aria-label="Bold"
          >
            <Bold />
          </button>
          <button
            className={editor.isActive("italic") ? "on" : ""}
            onClick={() => editor.chain().focus().toggleItalic().run()}
            aria-label="Italic"
          >
            <Italic />
          </button>
          <i />
          <button
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            aria-label="Bulleted list"
          >
            <List />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            aria-label="Numbered list"
          >
            <ListOrdered />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleTaskList().run()}
            aria-label="Checklist"
          >
            <ListChecks />
          </button>
          <button onClick={link} aria-label="Link">
            <LinkIcon />
          </button>
          <label className="line-height" title="Font size">
            <ALargeSmall />
            <select
              aria-label="Font size"
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
            >
              <option value="15">Small</option>
              <option value="17">Default</option>
              <option value="20">Large</option>
            </select>
          </label>
          <label className="line-height" title="Line spacing">
            <Rows3 />
            <select
              aria-label="Line spacing"
              value={lineHeight}
              onChange={(e) => setLineHeight(Number(e.target.value))}
            >
              <option value="0.65">Ultra Compact</option>
              <option value="1.35">Compact</option>
              <option value="1.55">Default</option>
              <option value="1.75">Relaxed</option>
              <option value="2">Double</option>
            </select>
          </label>
        </div>
        <div className="editor-actions">
          <button title={t("metadata")} aria-label={t("metadata")} onClick={() => setMetadataOpen(true)}><Tags /></button>
          {trash ? (
            <>
              <button onClick={onRestore}>
                <RotateCcw />
                Restore
              </button>
              <button className="danger" onClick={onDelete}>
                <Trash2 />
                Delete
              </button>
            </>
          ) : (
            <>
              <div className="note-sticky-color-control">
                <button
                  onClick={() => setColorPalette((visible) => !visible)}
                  title="Sticky color"
                  aria-label="Sticky color"
                  aria-expanded={colorPalette}
                >
                  <Palette />
                  <span className="note-sticky-color" data-color={stickyNoteColor} />
                </button>
                {colorPalette && <div className="note-sticky-palette" role="menu" aria-label="Sticky color">
                  {stickyColors.map((color) => <button key={color} type="button" role="menuitem" className={color === stickyNoteColor ? "selected" : ""} data-color={color} aria-label={color} onClick={() => chooseStickyColor(color)} />)}
                </div>}
              </div>
              {note.plainText.split(/\r?\n/).length > 1 && (
                <button
                  onClick={async () => {
                    await auto.flush();
                    onTeleprompter();
                  }}
                  title="Open teleprompter"
                  aria-label="Open teleprompter"
                >
                  <MonitorPlay />
                </button>
              )}
              <label className="folder-select">
                <FolderInput />
                <select
                  value={note.folderId || ""}
                  onChange={(e) =>
                    void property({ folderId: e.target.value || null })
                  }
                >
                  <option value="">No Folder</option>
                  {folders.map((f) => (
                    <option value={f.id} key={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              {/* <button
                className={note.isPinned ? "active-action" : ""}
                onClick={() => void property({ isPinned: !note.isPinned })}
              >
                <Pin />
                Pin
              </button> */}
              <button onClick={onTrash}>
                <Trash2 />
              </button>
            </>
          )}
        </div>
      </header>
      <div
        className="editor-scroll"
        style={
          {
            "--editor-line-height": lineHeight,
            "--editor-font-size": `${fontSize}px`,
          } as React.CSSProperties
        }
      >
        <div className="editor-meta">
          Edited {new Date(note.updatedAt).toLocaleString()}
        </div>
        <EditorContent editor={editor} />
      </div>
      {metadataOpen && <MetadataDialog noteId={note.id} title={note.title} readOnly={trash} getSource={() => { const text = editor.getText({ blockSeparator: "\n" }); return { title: noteTitle(text), text }; }} onClose={() => setMetadataOpen(false)} />}
    </>
  );
}
