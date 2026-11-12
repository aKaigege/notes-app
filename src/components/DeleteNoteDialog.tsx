import type { Note } from "../types/notes";
import { useI18n } from "../i18n";
type Props = {
  note: Note | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
};
export function DeleteNoteDialog({ note, busy, onClose, onConfirm }: Props) {
  const { t } = useI18n();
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
          {t("deleteNoteTitle", { name: note.title || t("untitled") })}
        </h2>
        <p>
          {t("deleteNoteMessage")}
        </p>
        <div className="dialog-actions">
          <button disabled={busy} onClick={onClose}>
            {t("cancel")}
          </button>
          <button disabled={busy} className="destructive" onClick={onConfirm}>
            {busy ? t("deleting") : t("deletePermanently")}
          </button>
        </div>
      </section>
    </div>
  );
}
