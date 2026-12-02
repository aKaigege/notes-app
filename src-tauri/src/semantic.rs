use crate::{
    ai::{self, Provider},
    notes::Database,
};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
pub const MODEL: &str = "gemini-embedding-2";
pub const DIMENSIONS: usize = 768;
pub const PIPELINE: i64 = 1;
#[derive(Default)]
pub struct SemanticState {
    busy: AtomicBool,
    cancelled: AtomicBool,
}
struct Guard<'a>(&'a AtomicBool);
impl Drop for Guard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}
#[derive(Clone)]
struct Source {
    id: String,
    title: String,
    text: String,
    nv: i64,
    mv: i64,
    fields: Value,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    model: &'static str,
    dimensions: usize,
    eligible: usize,
    indexed: usize,
    entries: usize,
    stale: usize,
    busy: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    done: usize,
    total: usize,
    failed: usize,
    cancelled: bool,
    error: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub(crate) note_id: String,
    pub(crate) title: String,
    pub(crate) preview: String,
    pub(crate) score: f32,
    matched_text: String,
}
fn sources(app: &AppHandle) -> Result<Vec<Source>, String> {
    let db = app.state::<Database>();
    let c = db.0.lock().map_err(|e| e.to_string())?;
    let mut stmt=c.prepare("SELECT n.id,n.title,n.plain_text,n.version,COALESCE(m.version,0),COALESCE(m.data_json,'{}') FROM notes n LEFT JOIN note_metadata m ON m.note_id=n.id WHERE n.deleted_at IS NULL AND trim(n.plain_text)<>'' AND COALESCE(json_extract(m.data_json,'$.searchEnabled'),1)=1 ORDER BY n.id").map_err(|e|e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, String>(5)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    rows.map(|row| {
        let (id, title, text, nv, mv, raw) = row.map_err(|e| e.to_string())?;
        Ok(Source {
            id,
            title,
            text,
            nv,
            mv,
            fields: serde_json::from_str(&raw).map_err(|_| "Invalid Metadata")?,
        })
    })
    .collect()
}
fn entries(source: &Source) -> Vec<(String, String, String)> {
    let mut result = vec![("title".into(), "intent".into(), source.title.clone())];
    if let Some(questions) = source.fields["triggerQuestions"].as_array() {
        for (i, q) in questions
            .iter()
            .filter_map(Value::as_str)
            .filter(|q| !q.trim().is_empty())
            .enumerate()
        {
            result.push((format!("q{i}"), "intent".into(), q.into()));
        }
    }
    // Bound input size without silently dropping the tail of long answers.
    let chars: Vec<char> = source.text.chars().collect();
    for (i, start) in (0..chars.len()).step_by(1000).enumerate() {
        let text: String = chars[start..(start + 1200).min(chars.len())]
            .iter()
            .collect();
        result.push((format!("a{i}"), "answer".into(), text));
    }
    result
}
fn normalize(values: Vec<f32>) -> Result<Vec<f32>, String> {
    if values.len() != DIMENSIONS || values.iter().any(|v| !v.is_finite()) {
        return Err("Invalid embedding dimensions or values".into());
    }
    let norm = values.iter().map(|v| v * v).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return Err("Invalid embedding norm".into());
    }
    Ok(values.into_iter().map(|v| v / norm).collect())
}
fn encode(values: &[f32]) -> Vec<u8> {
    values.iter().flat_map(|v| v.to_le_bytes()).collect()
}
fn decode(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() != DIMENSIONS * 4 {
        return Err("Invalid embedding data".into());
    }
    normalize(
        bytes
            .chunks_exact(4)
            .map(|v| f32::from_le_bytes(v.try_into().unwrap()))
            .collect(),
    )
}
async fn embed(client: &reqwest::Client, key: &str, text: &str) -> Result<Vec<f32>, String> {
    let response=client.post(format!("https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:embedContent")).header("x-goog-api-key",key).json(&json!({"model":format!("models/{MODEL}"),"content":{"parts":[{"text":text}]},"outputDimensionality":DIMENSIONS})).send().await.map_err(|_|"Cannot connect to Google Embedding")?;
    if !response.status().is_success() {
        return Err(format!(
            "Google Embedding HTTP {}. Check model access, quota and Key.",
            response.status().as_u16()
        ));
    }
    let value: Value = response
        .json()
        .await
        .map_err(|_| "Invalid embedding response")?;
    normalize(
        serde_json::from_value(value["embedding"]["values"].clone())
            .map_err(|_| "Invalid embedding values")?,
    )
}
fn client() -> Result<reqwest::Client, String> {
    client_with_timeout(Duration::from_secs(60))
}

fn client_with_timeout(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(timeout)
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Cannot initialize HTTPS client".into())
}
fn authorized(app: &AppHandle) -> Result<String, String> {
    if !ai::config(app)?.google_embedding_consent {
        return Err("Allow Google Embedding in AI settings first.".into());
    }
    ai::read_key(app, Provider::Google)?.ok_or("Save a Google API Key first.".into())
}
fn is_current(app: &AppHandle, s: &Source) -> Result<bool, String> {
    let db = app.state::<Database>();
    let c = db.0.lock().map_err(|e| e.to_string())?;
    let count:i64=c.query_row("SELECT COUNT(*) FROM semantic_entries WHERE note_id=?1 AND note_version=?2 AND metadata_version=?3 AND model=?4 AND dimensions=?5 AND pipeline_version=?6",params![s.id,s.nv,s.mv,MODEL,DIMENSIONS,PIPELINE],|r|r.get(0)).map_err(|e|e.to_string())?;
    Ok(count as usize == entries(s).len())
}
#[tauri::command]
pub fn get_semantic_index_status(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<IndexStatus, String> {
    ai::ensure_main(&window)?;
    let sources = sources(&app)?;
    let mut indexed = 0;
    let mut count = 0;
    for s in &sources {
        if is_current(&app, s)? {
            indexed += 1;
            count += entries(s).len();
        }
    }
    Ok(IndexStatus {
        model: MODEL,
        dimensions: DIMENSIONS,
        eligible: sources.len(),
        indexed,
        entries: count,
        stale: sources.len() - indexed,
        busy: app.state::<SemanticState>().busy.load(Ordering::SeqCst),
    })
}
#[tauri::command]
pub fn cancel_semantic_index(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ai::ensure_main(&window)?;
    app.state::<SemanticState>()
        .cancelled
        .store(true, Ordering::SeqCst);
    Ok(())
}
#[tauri::command]
pub async fn rebuild_semantic_index(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<IndexStatus, String> {
    ai::ensure_main(&window)?;
    let key = authorized(&app)?;
    let state = app.state::<SemanticState>();
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("An index build is already running".into());
    }
    let guard = Guard(&state.busy);
    state.cancelled.store(false, Ordering::SeqCst);
    let client = client()?;
    let all = sources(&app)?;
    let mut progress = Progress {
        done: 0,
        total: all.len(),
        failed: 0,
        cancelled: false,
        error: None,
    };
    for source in all {
        if state.cancelled.load(Ordering::SeqCst) {
            progress.cancelled = true;
            break;
        }
        if !ai::config(&app)?.google_embedding_consent {
            return Err("Google Embedding consent was revoked".into());
        }
        if !is_current(&app, &source)? {
            let mut rows = Vec::new();
            let mut failed = false;
            for (entry_key, kind, text) in entries(&source) {
                if state.cancelled.load(Ordering::SeqCst) {
                    progress.cancelled = true;
                    failed = true;
                    break;
                }
                match embed(
                    &client,
                    &key,
                    &format!("title: {} | text: {}", source.title, text),
                )
                .await
                {
                    Ok(vector) => rows.push((entry_key, kind, text, encode(&vector))),
                    Err(error) => {
                        progress.error = Some(error);
                        progress.failed += 1;
                        failed = true;
                        break;
                    }
                }
            }
            if !failed {
                let db = app.state::<Database>();
                let mut c = db.0.lock().map_err(|e| e.to_string())?;
                let tx = c.transaction().map_err(|e| e.to_string())?;
                let current:Option<(i64,i64)>=tx.query_row("SELECT n.version,COALESCE(m.version,0) FROM notes n LEFT JOIN note_metadata m ON m.note_id=n.id WHERE n.id=?1 AND n.deleted_at IS NULL AND COALESCE(json_extract(m.data_json,'$.searchEnabled'),1)=1",[&source.id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(|e|e.to_string())?;
                if current == Some((source.nv, source.mv)) {
                    tx.execute(
                        "DELETE FROM semantic_entries WHERE note_id=?1",
                        [&source.id],
                    )
                    .map_err(|e| e.to_string())?;
                    for (entry_key, kind, text, vector) in rows {
                        tx.execute("INSERT INTO semantic_entries VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",params![source.id,entry_key,kind,text,vector,source.nv,source.mv,MODEL,DIMENSIONS,PIPELINE,chrono::Utc::now().to_rfc3339()]).map_err(|e|e.to_string())?;
                    }
                }
                tx.commit().map_err(|e| e.to_string())?;
            }
        }
        progress.done += 1;
        let _ = app.emit("semantic:progress", &progress);
        if progress.error.is_some() {
            break;
        }
    }
    let _ = app.emit("semantic:progress", &progress);
    drop(guard);
    get_semantic_index_status(app.clone(), window)
}
const SEARCH_SQL: &str = "SELECT e.note_id,n.title,n.plain_text,e.kind,e.entry_text,e.embedding FROM semantic_entries e JOIN notes n ON n.id=e.note_id LEFT JOIN note_metadata m ON m.note_id=n.id WHERE n.deleted_at IS NULL AND COALESCE(json_extract(m.data_json,'$.searchEnabled'),1)=1 AND e.note_version=n.version AND e.metadata_version=COALESCE(m.version,0) AND e.model=?1 AND e.dimensions=?2 AND e.pipeline_version=?3";
#[derive(Serialize)]
pub(crate) struct CareerExcerpt {
    pub(crate) title: String,
    text: String,
}

fn select_career_excerpts(
    connection: &rusqlite::Connection,
    folders: &[String],
    vector: &[f32],
) -> Result<Vec<CareerExcerpt>, String> {
    let sql = format!("{SEARCH_SQL} AND e.kind='answer' AND n.folder_id IN (SELECT value FROM json_each(?4))");
    let scope = serde_json::to_string(folders).map_err(|error| error.to_string())?;
    let mut statement = connection.prepare(&sql).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![MODEL, DIMENSIONS, PIPELINE, scope], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(4)?, row.get::<_, Vec<u8>>(5)?))
        }).map_err(|error| error.to_string())?;
    let mut best_by_note: HashMap<String, (f32, CareerExcerpt)> = HashMap::new();
    for row in rows {
        let (id, title, text, blob) = row.map_err(|error| error.to_string())?;
        let score = vector.iter().zip(decode(&blob)?).map(|(a,b)| a*b).sum::<f32>();
        if score < 0.74 || text.trim().is_empty() { continue; }
        if best_by_note.get(&id).is_none_or(|(best, _)| score > *best) {
            best_by_note.insert(id, (score, CareerExcerpt { title, text: text.chars().take(1200).collect() }));
        }
    }
    let mut hits: Vec<_> = best_by_note.into_iter().collect();
    hits.sort_by(|a,b| b.1.0.total_cmp(&a.1.0).then_with(|| a.0.cmp(&b.0)));
    Ok(hits.into_iter().take(2).map(|(_, (_, excerpt))| excerpt).collect())
}

pub(crate) async fn career_sources(app: &AppHandle, key: &str, question: &str) -> Result<Vec<CareerExcerpt>, String> {
    let config = ai::config(app)?;
    if !config.live_gemini_consent || !config.career_gemini_consent || !config.google_embedding_consent || config.career_folder_ids.is_empty() {
        return Ok(Vec::new());
    }
    let vector = embed(&client_with_timeout(Duration::from_secs(4))?, key,
        &format!("task: question answering | query: {question}")).await?;
    // Re-read scope after the network operation so revocation takes effect before sending snippets.
    let latest = ai::config(app)?;
    if !latest.live_gemini_consent || !latest.career_gemini_consent || !latest.google_embedding_consent {
        return Ok(Vec::new());
    }
    let db = app.state::<Database>();
    let connection = db.0.lock().map_err(|error| error.to_string())?;
    select_career_excerpts(&connection, &latest.career_folder_ids, &vector)
}

fn combine_scores(intent: Option<f32>, answer: Option<f32>) -> f32 {
    match (intent, answer) {
        (Some(i), Some(a)) => 0.8 * i + 0.2 * a,
        (Some(i), None) => i,
        (None, Some(a)) => a,
        _ => 0.0,
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchReport {
    hits: Vec<Hit>,
    embedding_ms: f64,
    local_ms: f64,
    total_ms: f64,
    valid_entries: usize,
}
#[tauri::command]
pub async fn search_semantic_index(
    app: AppHandle,
    window: WebviewWindow,
    query: String,
) -> Result<Vec<Hit>, String> {
    Ok(search_semantic_index_detailed(app, window, query)
        .await?
        .hits)
}
#[tauri::command]
pub async fn search_semantic_index_detailed(
    app: AppHandle,
    window: WebviewWindow,
    query: String,
) -> Result<SearchReport, String> {
    ai::ensure_main(&window)?;
    search_index(&app, query).await
}

pub(crate) async fn search_for_interview(app: &AppHandle, query: String) -> Result<Vec<Hit>, String> {
    if !ai::config(app)?.google_embedding_consent {
        return Ok(Vec::new());
    }
    let has_entries = {
        let db = app.state::<Database>();
        let connection = db.0.lock().map_err(|error| error.to_string())?;
        connection.query_row(&format!("SELECT EXISTS ({SEARCH_SQL})"), params![MODEL, DIMENSIONS, PIPELINE], |row| row.get::<_, bool>(0))
            .map_err(|error| error.to_string())?
    };
    if !has_entries {
        return Ok(Vec::new());
    }
    Ok(search_index(app, query).await?.hits)
}

async fn search_index(app: &AppHandle, query: String) -> Result<SearchReport, String> {
    let total_start = Instant::now();
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 2000 {
        return Err("Enter a question of 1–2000 characters".into());
    }
    let key = authorized(app)?;
    let embedding_start = Instant::now();
    let vector = embed(
        &client()?,
        &key,
        &format!("task: question answering | query: {query}"),
    )
    .await?;
    let embedding_ms = embedding_start.elapsed().as_secs_f64() * 1000.0;
    let local_start = Instant::now();
    let mut valid_entries = 0;
    let db = app.state::<Database>();
    let c = db.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = c.prepare(SEARCH_SQL).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![MODEL, DIMENSIONS, PIPELINE], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, Vec<u8>>(5)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut grouped: HashMap<String, (Hit, Option<f32>, Option<f32>)> = HashMap::new();
    for row in rows {
        valid_entries += 1;
        let (id, title, text, kind, matched, blob) = row.map_err(|e| e.to_string())?;
        let values = decode(&blob)?;
        let score = vector.iter().zip(values).map(|(a, b)| a * b).sum::<f32>();
        let item = grouped.entry(id.clone()).or_insert((
            Hit {
                note_id: id,
                title,
                preview: text.chars().take(180).collect(),
                score: f32::NEG_INFINITY,
                matched_text: String::new(),
            },
            None,
            None,
        ));
        if score > item.0.score {
            item.0.score = score;
            item.0.matched_text = matched;
        }
        let target = if kind == "intent" {
            &mut item.1
        } else {
            &mut item.2
        };
        *target = Some(target.unwrap_or(f32::NEG_INFINITY).max(score));
    }
    let mut hits: Vec<Hit> = grouped
        .into_values()
        .map(|(mut hit, intent, answer)| {
            hit.score = combine_scores(intent, answer);
            hit
        })
        .collect();
    hits.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| a.note_id.cmp(&b.note_id))
    });
    hits.truncate(3);
    Ok(SearchReport {
        hits,
        embedding_ms,
        local_ms: local_start.elapsed().as_secs_f64() * 1000.0,
        total_ms: total_start.elapsed().as_secs_f64() * 1000.0,
        valid_entries,
    })
}
#[cfg(test)]
mod tests {
    #[test]
    fn career_scope_uses_only_current_answer_chunks_from_selected_folders() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../migrations/001_notes.sql")).unwrap();
        c.execute_batch(include_str!("../migrations/003_note_metadata.sql")).unwrap();
        c.execute_batch(include_str!("../migrations/006_semantic_index.sql")).unwrap();
        c.execute("INSERT INTO folders VALUES ('selected','Selected',0,'now','now'),('other','Other',0,'now','now')", []).unwrap();
        let mut vector = vec![0.0; DIMENSIONS];
        vector[0] = 1.0;
        let blob = encode(&vector);
        for (id, folder, kind, version, deleted, enabled) in [
            ("valid1", "selected", "answer", 1, None, true),
            ("valid2", "selected", "answer", 1, None, true),
            ("valid3", "selected", "answer", 1, None, true),
            ("outside", "other", "answer", 1, None, true),
            ("stale", "selected", "answer", 0, None, true),
            ("deleted", "selected", "answer", 1, Some("now"), true),
            ("disabled", "selected", "answer", 1, None, false),
            ("intent", "selected", "intent", 1, None, true),
        ] {
            c.execute("INSERT INTO notes(id,folder_id,title,content_json,plain_text,created_at,updated_at,version,deleted_at)
                       VALUES(?1,?2,?1,'{}','body','now','now',1,?3)", params![id,folder,deleted]).unwrap();
            c.execute("INSERT INTO note_metadata VALUES(?1,?2,1,'now')", params![id, json!({"searchEnabled":enabled}).to_string()]).unwrap();
            c.execute("INSERT INTO semantic_entries VALUES(?1,'chunk',?2,'indexed excerpt',?3,?4,1,?5,?6,?7,'now')",
                params![id,kind,blob,version,MODEL,DIMENSIONS,PIPELINE]).unwrap();
        }
        let results = select_career_excerpts(&c, &["selected".into()], &vector).unwrap();
        assert_eq!(results.iter().map(|entry| entry.title.as_str()).collect::<Vec<_>>(), ["valid1", "valid2"]);
        assert_eq!(results[0].text, "indexed excerpt");
        assert!(select_career_excerpts(&c, &[], &vector).unwrap().is_empty());
    }

    use super::*;
    #[test]
    fn search_excludes_stale_deleted_disabled_or_wrong_model_entries() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../migrations/001_notes.sql"))
            .unwrap();
        c.execute_batch(include_str!("../migrations/003_note_metadata.sql"))
            .unwrap();
        c.execute_batch(include_str!("../migrations/006_semantic_index.sql"))
            .unwrap();
        for id in ["valid", "stale", "disabled", "deleted", "wrong"] {
            c.execute("INSERT INTO notes(id,title,content_json,plain_text,created_at,updated_at,version) VALUES(?1,'T','{}','body','now','now',1)",[id]).unwrap();
            c.execute(
                "INSERT INTO note_metadata VALUES(?1,?2,1,'now')",
                params![id, json!({"searchEnabled":id!="disabled"}).to_string()],
            )
            .unwrap();
            c.execute("INSERT INTO semantic_entries VALUES(?1,'a','answer','body',?2,?3,1,?4,?5,?6,'now')",params![id,vec![0u8;DIMENSIONS*4],if id=="stale"{0}else{1},if id=="wrong"{"old-model"}else{MODEL},DIMENSIONS,PIPELINE]).unwrap();
        }
        c.execute("UPDATE notes SET deleted_at='now' WHERE id='deleted'", [])
            .unwrap();
        let mut stmt = c.prepare(SEARCH_SQL).unwrap();
        let ids: Vec<String> = stmt
            .query_map(params![MODEL, DIMENSIONS, PIPELINE], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(ids, vec!["valid"]);
    }

    #[test]
    fn vectors_require_matching_dimensions_and_finite_values() {
        assert!(normalize(vec![1.0]).is_err());
        assert!(normalize(vec![f32::NAN; DIMENSIONS]).is_err());
        let mut v = vec![0.0; DIMENSIONS];
        v[0] = 2.0;
        assert_eq!(decode(&encode(&normalize(v).unwrap())).unwrap()[0], 1.0);
    }
    #[test]
    fn long_notes_are_chunked_without_dropping_tail() {
        let s = Source {
            id: "n".into(),
            title: "Title".into(),
            text: format!("{}END", "文".repeat(2500)),
            nv: 1,
            mv: 1,
            fields: json!({"triggerQuestions":["Why?"]}),
        };
        let e = entries(&s);
        assert_eq!(e.len(), 5);
        assert!(e.last().unwrap().2.ends_with("END"));
    }
}
