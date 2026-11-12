import { FolderInput, Pin, PinOff, RotateCcw, Trash2, StickyNote } from "lucide-react";
import type { Folder, Note } from "../types/notes";
import { useI18n } from "../i18n";

type Props = {
  note: Note;
  folders: Folder[];
  trash: boolean;
  x: number;
  y: number;
  onPin: () => void;
  onMove: (folderId: string | null) => void;
  onSticky: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onAfterClick?: () => void;
};
export function NoteContextMenu({
  note,
  folders,
  trash,
  x,
  y,
  onPin,
  onMove,
  onSticky,
  onTrash,
  onRestore,
  onDelete,
  onAfterClick,
}: Props) {
  const { t } = useI18n();
  const left = Math.min(x, window.innerWidth - 220),
    top = Math.min(y, window.innerHeight - 260);
  return (
    <div
      className="note-context"
      role="menu"
      style={{ left, top }}
      onClick={(e) => {
        e.stopPropagation();
        onAfterClick?.();
      }}
    >
      {trash ? (
        <>
          <button role="menuitem" onClick={onRestore}>
            <RotateCcw />
            {t("restore")}
          </button>
          <hr />
          <button className="danger" role="menuitem" onClick={onDelete}>
            <Trash2 />
            {t("deletePermanently")}…
          </button>
        </>
      ) : (
        <>
          <button role="menuitem" onClick={onSticky}>
            <StickyNote />
            {t("openAsSticky")}
          </button>
          <button role="menuitem" onClick={onPin}>
            {note.isPinned ? (
              <>
                <PinOff />
                {t("unpin")}
              </>
            ) : (
              <>
                <Pin />
                {t("pinNote")}
              </>
            )}
          </button>
          <label>
            <FolderInput />
            {t("moveTo")}
            <select
              aria-label={t("moveNoteFolder")}
              value={note.folderId || ""}
              onChange={(e) => onMove(e.target.value || null)}
            >
              <option value="">{t("allNotes")}</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <hr />
          <button className="danger" role="menuitem" onClick={onTrash}>
            <Trash2 />
            {t("moveToDeleted")}
          </button>
        </>
      )}
    </div>
  );
}
