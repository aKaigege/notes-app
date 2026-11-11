PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY,name TEXT NOT NULL CHECK(length(trim(name))>0),sort_order INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,title TEXT NOT NULL DEFAULT '',content_json TEXT NOT NULL,plain_text TEXT NOT NULL DEFAULT '',content_schema_version INTEGER NOT NULL DEFAULT 1,is_pinned INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT,version INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notes_folder_updated ON notes(folder_id,deleted_at,is_pinned,updated_at DESC);
INSERT OR IGNORE INTO folders(id,name,sort_order,created_at,updated_at) VALUES('personal','Personal',1,datetime('now'),datetime('now')),('work','Work',2,datetime('now'),datetime('now'));
