CREATE TABLE IF NOT EXISTS ai_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  data_json TEXT NOT NULL CHECK(json_valid(data_json))
);
