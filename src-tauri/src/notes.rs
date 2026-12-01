use chrono::Utc;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex};
use tauri::State;
use uuid::Uuid;

pub struct Database(pub(crate) Mutex<Connection>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    id: String,
    name: String,
    sort_order: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    id: String,
    folder_id: Option<String>,
    title: String,
    content_json: String,
    plain_text: String,
    is_pinned: bool,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
    version: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    folders: Vec<Folder>,
    notes: Vec<Note>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListQuery {
    folder_id: Option<String>,
    search: Option<String>,
    trash: Option<bool>,
    sort: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotePatch {
    title: String,
    content_json: String,
    plain_text: String,
    folder_id: Option<String>,
    is_pinned: bool,
    version: i64,
}

impl Database {
    pub fn open(path: PathBuf) -> Result<Self, Box<dyn std::error::Error>> {
        let connection = Connection::open(path)?;
        connection.execute_batch(include_str!("../migrations/001_notes.sql"))?;
        connection.execute_batch(include_str!("../migrations/002_note_order.sql"))?;
        connection.execute_batch(include_str!("../migrations/003_note_metadata.sql"))?;
        connection.execute_batch(include_str!("../migrations/004_ai_settings.sql"))?;
        connection.execute_batch(include_str!("../migrations/005_metadata_contract.sql"))?;
        connection.execute_batch(include_str!("../migrations/006_semantic_index.sql"))?;
        Ok(Self(Mutex::new(connection)))
    }
}

pub(crate) fn teleprompter_content(
    db: &Database,
    id: &str,
) -> Result<Option<(String, String)>, String> {
    let connection = db.0.lock().map_err(|error| error.to_string())?;
    connection
        .query_row(
            "SELECT title, plain_text FROM notes WHERE id=?1 AND deleted_at IS NULL",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())
}

fn map_note(row: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        title: row.get(2)?,
        content_json: row.get(3)?,
        plain_text: row.get(4)?,
        is_pinned: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        deleted_at: row.get(8)?,
        version: row.get(9)?,
    })
}

fn all_folders(conn: &Connection) -> Result<Vec<Folder>, String> {
    let mut stmt = conn
        .prepare("SELECT id,name,sort_order FROM folders ORDER BY sort_order,name COLLATE NOCASE")
        .map_err(|e| e.to_string())?;
    stmt.query_map([], |r| {
        Ok(Folder {
            id: r.get(0)?,
            name: r.get(1)?,
            sort_order: r.get(2)?,
        })
    })
    .map_err(|e| e.to_string())?
    .collect::<Result<_, _>>()
    .map_err(|e| e.to_string())
}

fn query_notes(conn: &Connection, q: &ListQuery) -> Result<Vec<Note>, String> {
    let trash = q.trash.unwrap_or(false);
    let folder = q.folder_id.as_deref().unwrap_or("");
    let search = format!(
        "%{}%",
        q.search.as_deref().unwrap_or("").replace('%', "\\%")
    );
    let order = match q.sort.as_deref() {
        Some("created") => "created_at DESC",
        Some("title") => "title COLLATE NOCASE ASC",
        Some("manual") => "COALESCE((SELECT position FROM note_order WHERE note_id=notes.id), 2147483647) ASC, updated_at DESC",
        _ => "updated_at DESC",
    };
    let sql = format!(
        "SELECT id,folder_id,title,content_json,plain_text,is_pinned,created_at,updated_at,deleted_at,version FROM notes WHERE (deleted_at IS NOT NULL)=?1 AND (?2='' OR folder_id=?2) AND (?3='%%' OR title LIKE ?3 ESCAPE '\\' OR plain_text LIKE ?3 ESCAPE '\\') ORDER BY is_pinned DESC, {order}"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    stmt.query_map(params![trash, folder, search], map_note)
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn bootstrap(db: State<Database>) -> Result<Bootstrap, String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    Ok(Bootstrap {
        folders: all_folders(&c)?,
        notes: query_notes(
            &c,
            &ListQuery {
                folder_id: None,
                search: None,
                trash: Some(false),
                sort: None,
            },
        )?,
    })
}

#[tauri::command]
pub fn list_notes(query: ListQuery, db: State<Database>) -> Result<Vec<Note>, String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    query_notes(&c, &query)
}

#[tauri::command]
pub fn reorder_notes(folder_id: String, note_ids: Vec<String>, db: State<Database>) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    reorder_notes_inner(&mut connection, &folder_id, &note_ids)
}

fn reorder_notes_inner(connection: &mut Connection, folder_id: &str, note_ids: &[String]) -> Result<(), String> {
    if note_ids.iter().collect::<std::collections::HashSet<_>>().len() != note_ids.len() {
        return Err("Duplicate note IDs".into());
    }
    let transaction = connection.transaction().map_err(|e| e.to_string())?;
    for (position, note_id) in note_ids.iter().enumerate() {
        let changed = transaction.execute(
            "INSERT INTO note_order(note_id,folder_id,position) SELECT id,COALESCE(folder_id,''),?2 FROM notes WHERE id=?1 AND deleted_at IS NULL AND (?3='' OR folder_id=?3) ON CONFLICT(note_id) DO UPDATE SET folder_id=excluded.folder_id,position=excluded.position",
            params![note_id, position as i64, folder_id],
        ).map_err(|e| e.to_string())?;
        if changed != 1 { return Err("Note list changed. Reload and try again.".into()); }
    }
    transaction.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reorder_folders(folder_ids: Vec<String>, db: State<Database>) -> Result<(), String> {
    let mut connection = db.0.lock().map_err(|e| e.to_string())?;
    reorder_folders_inner(&mut connection, &folder_ids)
}

fn reorder_folders_inner(connection: &mut Connection, ids: &[String]) -> Result<(), String> {
    let transaction = connection.transaction().map_err(|e| e.to_string())?;
    let existing = all_folders(&transaction)?;
    let unique: std::collections::HashSet<_> = ids.iter().collect();
    if unique.len() != ids.len() || existing.len() != ids.len()
        || existing.iter().any(|f| !unique.contains(&f.id)) {
        return Err("Folder list changed. Reload and try again.".into());
    }
    for (position, id) in ids.iter().enumerate() {
        transaction.execute("UPDATE folders SET sort_order=?1 WHERE id=?2", params![position as i64, id])
            .map_err(|e| e.to_string())?;
    }
    transaction.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_note(id: String, db: State<Database>) -> Result<Option<Note>, String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    c.query_row("SELECT id,folder_id,title,content_json,plain_text,is_pinned,created_at,updated_at,deleted_at,version FROM notes WHERE id=?",[id],map_note).optional().map_err(|e|e.to_string())
}

#[tauri::command]
pub fn create_note(folder_id: Option<String>, db: State<Database>) -> Result<Note, String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    c.execute("INSERT INTO notes(id,folder_id,title,content_json,plain_text,created_at,updated_at) VALUES(?1,?2,'Untitled','{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\"}]}','',?3,?3)",params![id,folder_id,now]).map_err(|e|e.to_string())?;
    drop(c);
    get_note(id, db)?.ok_or("Unable to create note".into())
}

#[tauri::command]
pub fn update_note(id: String, patch: NotePatch, db: State<Database>) -> Result<Note, String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let changed=c.execute("UPDATE notes SET title=?1,content_json=?2,plain_text=?3,folder_id=?4,is_pinned=?5,updated_at=?6,version=version+1 WHERE id=?7 AND version=?8",params![patch.title,patch.content_json,patch.plain_text,patch.folder_id,patch.is_pinned,now,id,patch.version]).map_err(|e|e.to_string())?;
    if changed == 0 {
        return Err("This note changed in another window. Reload before saving again.".into());
    }
    drop(c);
    get_note(id, db)?.ok_or("Note not found".into())
}

#[tauri::command]
pub fn trash_note(id: String, db: State<Database>) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    db.0.lock()
        .map_err(|e| e.to_string())?
        .execute(
            "UPDATE notes SET deleted_at=?1,updated_at=?1,version=version+1 WHERE id=?2",
            params![now, id],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn restore_note(id: String, db: State<Database>) -> Result<(), String> {
    db.0.lock()
        .map_err(|e| e.to_string())?
        .execute(
            "UPDATE notes SET deleted_at=NULL,updated_at=?1,version=version+1 WHERE id=?2",
            params![Utc::now().to_rfc3339(), id],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn delete_note_permanently(id: String, db: State<Database>) -> Result<(), String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    delete_note_permanently_inner(&c, &id)
}
#[tauri::command]
pub fn create_folder(name: String, db: State<Database>) -> Result<Folder, String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    create_folder_inner(&c, &name)
}
#[tauri::command]
pub fn rename_folder(id: String, name: String, db: State<Database>) -> Result<(), String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    rename_folder_inner(&c, &id, &name)
}
#[tauri::command]
pub fn delete_folder(id: String, db: State<Database>) -> Result<(), String> {
    let mut c = db.0.lock().map_err(|e| e.to_string())?;
    delete_folder_inner(&mut c, &id)
}

fn create_folder_inner(c: &Connection, name: &str) -> Result<Folder, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Folder name cannot be empty".into());
    }
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    c.execute("INSERT INTO folders(id,name,sort_order,created_at,updated_at) VALUES(?1,?2,(SELECT COALESCE(MAX(sort_order),0)+1 FROM folders),?3,?3)",params![id,name,now]).map_err(|e|e.to_string())?;
    let sort_order = c
        .query_row("SELECT sort_order FROM folders WHERE id=?", [&id], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    Ok(Folder {
        id,
        name: name.into(),
        sort_order,
    })
}
fn rename_folder_inner(c: &Connection, id: &str, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Folder name cannot be empty".into());
    }
    let changed = c
        .execute(
            "UPDATE folders SET name=?1,updated_at=?2 WHERE id=?3",
            params![name, Utc::now().to_rfc3339(), id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Folder not found".into());
    }
    Ok(())
}
fn delete_folder_inner(c: &mut Connection, id: &str) -> Result<(), String> {
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    tx.execute("UPDATE notes SET deleted_at=?1,updated_at=?1,version=version+1 WHERE folder_id=?2 AND deleted_at IS NULL",params![now,id]).map_err(|e|e.to_string())?;
    let changed = tx
        .execute("DELETE FROM folders WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Folder not found".into());
    }
    tx.commit().map_err(|e| e.to_string())
}
fn delete_note_permanently_inner(c: &Connection, id: &str) -> Result<(), String> {
    let changed = c
        .execute(
            "DELETE FROM notes WHERE id=?1 AND deleted_at IS NOT NULL",
            [id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Deleted note not found".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn note_reorder_upserts_and_rolls_back_invalid_input() {
        let db = Database::open(PathBuf::from(":memory:")).unwrap();
        let mut c = db.0.lock().unwrap();
        for id in ["order-a", "order-b"] {
            c.execute("INSERT INTO notes(id,title,content_json,plain_text,created_at,updated_at) VALUES(?1,?1,'{}','',datetime('now'),datetime('now'))", [id]).unwrap();
        }
        let order = vec!["order-b".into(), "order-a".into()];
        reorder_notes_inner(&mut c, "", &order).unwrap();
        reorder_notes_inner(&mut c, "", &order).unwrap();
        assert!(reorder_notes_inner(&mut c, "", &["order-a".into(), "missing".into()]).is_err());
        assert!(reorder_notes_inner(&mut c, "", &["order-a".into(), "order-a".into()]).is_err());
        let results = query_notes(&c, &ListQuery { folder_id: None, search: Some("order-".into()), trash: Some(false), sort: Some("manual".into()) }).unwrap();
        assert_eq!(results.into_iter().map(|n| n.id).collect::<Vec<_>>(), order);
    }
    #[test]
    fn folder_order_persists_and_rejects_stale_lists() {
        let db = Database::open(PathBuf::from(":memory:")).unwrap();
        let mut c = db.0.lock().unwrap();
        let ids: Vec<String> = all_folders(&c).unwrap().into_iter().rev().map(|f| f.id).collect();
        reorder_folders_inner(&mut c, &ids).unwrap();
        assert_eq!(all_folders(&c).unwrap().into_iter().map(|f| f.id).collect::<Vec<_>>(), ids);
        assert!(reorder_folders_inner(&mut c, &[ids[0].clone(), ids[0].clone()]).is_err());
        assert!(reorder_folders_inner(&mut c, &[]).is_err());
        assert_eq!(all_folders(&c).unwrap().into_iter().map(|f| f.id).collect::<Vec<_>>(), ids);
    }
    #[test]
    fn opens_and_migrates() {
        let db = Database::open(PathBuf::from(":memory:")).unwrap();
        let c = db.0.lock().unwrap();
        assert_eq!(
            c.query_row("SELECT COUNT(*) FROM folders", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
    }
    #[test]
    fn folder_lifecycle() {
        let db = Database::open(PathBuf::from(":memory:")).unwrap();
        let mut c = db.0.lock().unwrap();
        let folder = create_folder_inner(&c, "  Projects  ").unwrap();
        assert_eq!(folder.name, "Projects");
        rename_folder_inner(&c, &folder.id, "Archive").unwrap();
        assert_eq!(
            c.query_row("SELECT name FROM folders WHERE id=?", [&folder.id], |r| {
                r.get::<_, String>(0)
            })
            .unwrap(),
            "Archive"
        );
        c.execute("INSERT INTO notes(id,folder_id,title,content_json,plain_text,created_at,updated_at) VALUES('note-1',?1,'Test','{}','',datetime('now'),datetime('now'))",[&folder.id]).unwrap();
        delete_folder_inner(&mut c, &folder.id).unwrap();
        assert_eq!(
            c.query_row(
                "SELECT COUNT(*) FROM folders WHERE id=?",
                [&folder.id],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        let (folder_id, deleted_at): (Option<String>, Option<String>) = c
            .query_row(
                "SELECT folder_id,deleted_at FROM notes WHERE id='note-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert!(folder_id.is_none());
        assert!(deleted_at.is_some());
        let active = query_notes(
            &c,
            &ListQuery {
                folder_id: None,
                search: None,
                trash: Some(false),
                sort: None,
            },
        )
        .unwrap();
        let deleted = query_notes(
            &c,
            &ListQuery {
                folder_id: None,
                search: None,
                trash: Some(true),
                sort: None,
            },
        )
        .unwrap();
        assert!(active.iter().all(|n| n.id != "note-1"));
        assert!(deleted.iter().any(|n| n.id == "note-1"));
    }
    #[test]
    fn permanently_deletes_only_trashed_notes() {
        let db = Database::open(PathBuf::from(":memory:")).unwrap();
        let c = db.0.lock().unwrap();
        c.execute("INSERT INTO notes(id,title,content_json,plain_text,created_at,updated_at,deleted_at) VALUES('trashed','Test','{}','',datetime('now'),datetime('now'),datetime('now'))",[]).unwrap();
        delete_note_permanently_inner(&c, "trashed").unwrap();
        assert_eq!(
            c.query_row("SELECT COUNT(*) FROM notes WHERE id='trashed'", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            0
        );
    }
}
