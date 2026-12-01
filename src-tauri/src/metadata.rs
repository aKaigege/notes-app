use crate::notes::Database;
use chrono::Utc;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MetadataFields {
    pub(crate) keywords: Vec<String>,
    pub(crate) trigger_questions: Vec<String>,
    pub(crate) tags: Vec<String>,
    pub(crate) search_enabled: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMetadata {
    note_id: String,
    fields: MetadataFields,
    version: i64,
    updated_at: Option<String>,
}

fn ensure_note(c: &Connection, id: &str, writable: bool) -> Result<(), String> {
    let deleted = c
        .query_row("SELECT deleted_at FROM notes WHERE id=?1", [id], |r| {
            r.get::<_, Option<String>>(0)
        })
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("Note not found")?;
    if writable && deleted.is_some() {
        return Err("Restore this note before editing metadata.".into());
    }
    Ok(())
}

fn read(c: &Connection, id: &str) -> Result<NoteMetadata, String> {
    ensure_note(c, id, false)?;
    let row = c
        .query_row(
            "SELECT data_json,version,updated_at FROM note_metadata WHERE note_id=?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some((json, version, updated_at)) = row {
        Ok(NoteMetadata {
            note_id: id.into(),
            fields: serde_json::from_str(&json).map_err(|e| format!("Invalid metadata: {e}"))?,
            version,
            updated_at: Some(updated_at),
        })
    } else {
        Ok(NoteMetadata {
            note_id: id.into(),
            fields: MetadataFields {
                search_enabled: true,
                ..Default::default()
            },
            version: 0,
            updated_at: None,
        })
    }
}

fn normalize_list(items: Vec<String>, count: usize, length: usize) -> Result<Vec<String>, String> {
    if items.len() > count {
        return Err(format!("Use at most {count} entries per field."));
    }
    let mut result = Vec::new();
    for item in items {
        let item = item.trim().to_string();
        if item.chars().count() > length {
            return Err(format!("Each entry must be at most {length} characters."));
        }
        if !item.is_empty() && !result.contains(&item) {
            result.push(item);
        }
    }
    Ok(result)
}

pub(crate) fn normalize_fields(mut fields: MetadataFields) -> Result<MetadataFields, String> {
    fields.keywords = normalize_list(fields.keywords, 50, 200)?;
    fields.trigger_questions = normalize_list(fields.trigger_questions, 50, 500)?;
    fields.tags = normalize_list(fields.tags, 30, 80)?;
    Ok(fields)
}

fn save(
    c: &mut Connection,
    id: &str,
    mut fields: MetadataFields,
    version: i64,
) -> Result<NoteMetadata, String> {
    fields = normalize_fields(fields)?;
    let transaction = c.transaction().map_err(|e| e.to_string())?;
    ensure_note(&transaction, id, true)?;
    let current = transaction
        .query_row(
            "SELECT version FROM note_metadata WHERE note_id=?1",
            [id],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(0);
    if current != version {
        return Err("Metadata changed in another window. Reload before saving again.".into());
    }
    let updated_at = Utc::now().to_rfc3339();
    transaction.execute("INSERT INTO note_metadata(note_id,data_json,version,updated_at) VALUES(?1,?2,?3,?4) ON CONFLICT(note_id) DO UPDATE SET data_json=excluded.data_json,version=excluded.version,updated_at=excluded.updated_at",
        params![id, serde_json::to_string(&fields).map_err(|e| e.to_string())?, version + 1, updated_at]).map_err(|e| e.to_string())?;
    transaction.commit().map_err(|e| e.to_string())?;
    Ok(NoteMetadata {
        note_id: id.into(),
        fields,
        version: version + 1,
        updated_at: Some(updated_at),
    })
}

#[tauri::command]
pub fn get_note_metadata(id: String, db: State<Database>) -> Result<NoteMetadata, String> {
    read(&*db.0.lock().map_err(|e| e.to_string())?, &id)
}

#[tauri::command]
pub fn update_note_metadata(
    id: String,
    fields: MetadataFields,
    version: i64,
    db: State<Database>,
) -> Result<NoteMetadata, String> {
    save(
        &mut *db.0.lock().map_err(|e| e.to_string())?,
        &id,
        fields,
        version,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn database() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../migrations/001_notes.sql"))
            .unwrap();
        c.execute_batch("INSERT INTO notes(id,title,content_json,plain_text,created_at,updated_at) VALUES('n','Test','{}','body','now','now');").unwrap();
        c.execute_batch(include_str!("../migrations/003_note_metadata.sql"))
            .unwrap();
        c
    }
    #[test]
    fn metadata_is_separate_versioned_and_idempotently_migrated() {
        let mut c = database();
        c.execute_batch(include_str!("../migrations/003_note_metadata.sql"))
            .unwrap();
        let initial = read(&c, "n").unwrap();
        assert!(initial.fields.search_enabled);
        assert_eq!(initial.version, 0);
        let fields = MetadataFields {
            keywords: vec![" React ".into(), "React".into(), "".into()],
            trigger_questions: vec!["転職理由は？".into()],
            ..initial.fields
        };
        let saved = save(&mut c, "n", fields.clone(), 0).unwrap();
        assert_eq!(saved.fields.keywords, vec!["React"]);
        assert_eq!(read(&c, "n").unwrap().fields, saved.fields);
        assert!(save(&mut c, "n", fields, 0).is_err());
        let (body, version): (String, i64) = c
            .query_row(
                "SELECT plain_text,version FROM notes WHERE id='n'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((body, version), ("body".into(), 0));
        c.execute(
            "UPDATE notes SET plain_text='new body',version=version+1 WHERE id='n'",
            [],
        )
        .unwrap();
        assert_eq!(read(&c, "n").unwrap().version, 1);
        c.execute("DELETE FROM notes WHERE id='n'", []).unwrap();
        assert_eq!(
            c.query_row("SELECT COUNT(*) FROM note_metadata", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn metadata_survives_database_reopen() {
        let path =
            std::env::temp_dir().join(format!("notes-metadata-{}.sqlite3", uuid::Uuid::new_v4()));
        {
            let db = Database::open(path.clone()).unwrap();
            let mut c = db.0.lock().unwrap();
            c.execute("INSERT INTO notes(id,title,content_json,plain_text,created_at,updated_at) VALUES('n','Title','{}','body','now','now')", []).unwrap();
            let fields = MetadataFields {
                trigger_questions: vec!["为什么换工作？".into()],
                search_enabled: false,
                ..Default::default()
            };
            save(&mut c, "n", fields, 0).unwrap();
        }
        {
            let db = Database::open(path.clone()).unwrap();
            let c = db.0.lock().unwrap();
            let metadata = read(&c, "n").unwrap();
            assert_eq!(metadata.fields.trigger_questions, vec!["为什么换工作？"]);
            assert!(!metadata.fields.search_enabled);
            assert_eq!(metadata.version, 1);
        }
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn upgrade_removes_language_and_prompt_without_losing_metadata() {
        let c = database();
        c.execute_batch(include_str!("../migrations/004_ai_settings.sql")).unwrap();
        c.execute("INSERT INTO note_metadata(note_id,data_json,version,updated_at) VALUES('n',?1,7,'now')", [r#"{"tags":["Travel"],"keywords":["Tokyo"],"triggerQuestions":["Where?"],"language":"en","searchEnabled":false}"#]).unwrap();
        c.execute("INSERT INTO ai_settings(id,data_json) VALUES(1,?1)", [r#"{"provider":"google","googleModel":"saved-model","openaiModel":"","prompt":"old prompt"}"#]).unwrap();
        for _ in 0..2 { c.execute_batch(include_str!("../migrations/005_metadata_contract.sql")).unwrap(); }
        let metadata = read(&c,"n").unwrap();
        assert_eq!(metadata.version,8);
        assert_eq!(metadata.fields.tags, vec!["Travel"]);
        assert_eq!(metadata.fields.keywords, vec!["Tokyo"]);
        assert!(!metadata.fields.search_enabled);
        let settings: String = c.query_row("SELECT data_json FROM ai_settings WHERE id=1", [], |row| row.get(0)).unwrap();
        let settings: serde_json::Value = serde_json::from_str(&settings).unwrap();
        assert_eq!(settings["googleModel"], "saved-model");
        assert!(settings.get("prompt").is_none());
    }
    #[test]
    fn rejects_deleted_notes_and_invalid_fields() {
        let mut c = database();
        let mut fields = read(&c, "n").unwrap().fields;
        fields.keywords = vec!["字".repeat(201)];
        assert!(save(&mut c, "n", fields.clone(), 0).is_err());
        fields.keywords.clear();
        c.execute("UPDATE notes SET deleted_at='now' WHERE id='n'", [])
            .unwrap();
        assert!(save(&mut c, "n", fields, 0).is_err());
        assert!(read(&c, "missing").is_err());
    }
}
