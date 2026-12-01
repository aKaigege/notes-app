-- Idempotent upgrade: remove obsolete configurable language and prompt fields.
BEGIN;
UPDATE note_metadata SET data_json=json_remove(data_json,'$.language'), version=version+1
WHERE json_type(data_json,'$.language') IS NOT NULL;
UPDATE ai_settings SET data_json=json_remove(data_json,'$.prompt')
WHERE json_type(data_json,'$.prompt') IS NOT NULL;
COMMIT;
