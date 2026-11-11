import { FolderInput, Pin, PinOff, RotateCcw, Trash2, StickyNote } from "lucide-react";
import type { Folder, Note } from "../types/notes";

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
            Restore
          </button>
          <hr />
          <button className="danger" role="menuitem" onClick={onDelete}>
            <Trash2 />
            Delete Permanently…
          </button>
        </>
      ) : (
        <>
          <button role="menuitem" onClick={onSticky}>
            <StickyNote />
            Open as Sticky
          </button>
          <button role="menuitem" onClick={onPin}>
            {note.isPinned ? (
              <>
                <PinOff />
                Unpin
              </>
            ) : (
              <>
                <Pin />
                Pin Note
              </>
            )}
          </button>
          <label>
            <FolderInput />
            Move to
            <select
              aria-label="Move note to folder"
              value={note.folderId || ""}
              onChange={(e) => onMove(e.target.value || null)}
            >
              <option value="">All Notes</option>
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
            Move to Recently Deleted
          </button>
        </>
      )}
    </div>
  );
}
