CREATE TABLE IF NOT EXISTS semantic_entries (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  entry_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('intent','answer')),
  entry_text TEXT NOT NULL,
  embedding BLOB NOT NULL,
  note_version INTEGER NOT NULL,
  metadata_version INTEGER NOT NULL,
  model TEXT NOT NULL,
  dimensions INTEGER NOT NULL,
  pipeline_version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(note_id,entry_key)
);
CREATE INDEX IF NOT EXISTS semantic_entries_model ON semantic_entries(model,pipeline_version);
