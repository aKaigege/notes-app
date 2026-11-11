import type { Note } from "../types/notes";
type Props = {
  note: Note | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
};
export function DeleteNoteDialog({ note, busy, onClose, onConfirm }: Props) {
  if (!note) return null;
  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-note-title"
      >
        <h2 id="delete-note-title">
          Delete “{note.title || "Untitled"}” permanently?
        </h2>
        <p>
          This note will be removed immediately. This action cannot be undone.
        </p>
        <div className="dialog-actions">
          <button disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy} className="destructive" onClick={onConfirm}>
            {busy ? "Deleting…" : "Delete Permanently"}
          </button>
        </div>
      </section>
    </div>
  );
}
