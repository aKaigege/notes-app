CREATE TABLE IF NOT EXISTS note_order (
  note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_note_order_folder_position ON note_order(folder_id, position);
