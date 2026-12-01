CREATE TABLE IF NOT EXISTS note_metadata (
  note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  data_json TEXT NOT NULL CHECK(json_valid(data_json)),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
