use crate::{
    metadata::{MetadataFields, normalize_fields},
    notes::Database,
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{AppHandle, Manager, WebviewWindow};

pub const DEFAULT_PROMPT: &str = include_str!("metadata_prompt.txt");

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Apple,
    Google,
    Openai,
    Claude,
    Deepseek,
    Kimi,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AIConfig {
    #[serde(default)]
    pub(crate) google_embedding_consent: bool,
    #[serde(default)]
    pub(crate) live_stt_consent: bool,
    #[serde(default)]
    pub(crate) live_gemini_consent: bool,
    #[serde(default)]
    pub(crate) career_folder_ids: Vec<String>,
    #[serde(default)]
    pub(crate) career_gemini_consent: bool,
    provider: Provider,
    #[serde(default)]
    cloud_consent_providers: Vec<Provider>,
    pub(crate) google_model: String,
    openai_model: String,
    #[serde(default)]
    claude_model: String,
    #[serde(default)]
    deepseek_model: String,
    #[serde(default)]
    kimi_model: String,
}
impl Default for AIConfig {
    fn default() -> Self {
        Self {
            google_embedding_consent: false,
            live_stt_consent: false,
            live_gemini_consent: false,
            career_folder_ids: Vec::new(),
            career_gemini_consent: false,
            provider: Provider::Apple,
            cloud_consent_providers: Vec::new(),
            google_model: String::new(),
            openai_model: String::new(),
            claude_model: String::new(),
            deepseek_model: String::new(),
            kimi_model: String::new(),
        }
    }
}
#[derive(Serialize, Deserialize)]
pub struct Availability {
    available: bool,
    reason: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AISettings {
    config: AIConfig,
    google_key_saved: bool,
    openai_key_saved: bool,
    claude_key_saved: bool,
    deepseek_key_saved: bool,
    kimi_key_saved: bool,
    apple: Availability,
    active_prompt: String,
}
#[derive(Default)]
pub struct AIState {
    busy: Arc<AtomicBool>,
}
struct GenerationGuard(Arc<AtomicBool>);
impl Drop for GenerationGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn entry(app: &AppHandle, provider: Provider) -> Result<keyring::Entry, String> {
    let user = match provider {
        Provider::Google => "ai.google",
        Provider::Openai => "ai.openai",
        Provider::Claude => "ai.claude",
        Provider::Deepseek => "ai.deepseek",
        Provider::Kimi => "ai.kimi",
        Provider::Apple => return Err("Apple Intelligence does not use an API Key.".into()),
    };
    keyring::Entry::new(&app.config().identifier, user)
        .map_err(|_| "Cannot open system credential store.".into())
}
pub(crate) fn read_key(app: &AppHandle, provider: Provider) -> Result<Option<String>, String> {
    match entry(app, provider)?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Cannot read system credential store. Check system permissions.".into()),
    }
}
pub(crate) fn config(app: &AppHandle) -> Result<AIConfig, String> {
    let db = app.state::<Database>();
    let c = db.0.lock().map_err(|e| e.to_string())?;
    let raw = c
        .query_row("SELECT data_json FROM ai_settings WHERE id=1", [], |r| {
            r.get::<_, String>(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(|_| "Invalid AI settings".into()))
        .unwrap_or_else(|| Ok(AIConfig::default()))
}
fn validate(config: &AIConfig) -> Result<(), String> {
    if config.career_folder_ids.iter().any(|id| uuid::Uuid::parse_str(id).is_err()) {
        return Err("Career sources must be existing folder IDs.".into());
    }
    for model in [&config.google_model, &config.openai_model, &config.claude_model, &config.deepseek_model, &config.kimi_model] {
        if model.len() > 120
            || !model
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        {
            return Err(
                "Use a valid model ID (letters, numbers, dots, hyphens or underscores).".into(),
            );
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn notes_ai_availability() -> *mut std::ffi::c_char;
    fn notes_ai_generate(
        instructions: *const std::ffi::c_char,
        note: *const std::ffi::c_char,
    ) -> *mut std::ffi::c_char;
    fn notes_ai_free(value: *mut std::ffi::c_char);
}
#[cfg(target_os = "macos")]
fn native_value(pointer: *mut std::ffi::c_char) -> Result<Value, String> {
    if pointer.is_null() {
        return Err("Apple Intelligence returned no result.".into());
    }
    let raw = unsafe { std::ffi::CStr::from_ptr(pointer) }
        .to_string_lossy()
        .into_owned();
    unsafe {
        notes_ai_free(pointer);
    }
    serde_json::from_str(&raw).map_err(|_| "Apple Intelligence returned invalid data.".into())
}
fn availability() -> Availability {
    #[cfg(target_os = "macos")]
    {
        native_value(unsafe { notes_ai_availability() })
            .and_then(|v| serde_json::from_value(v).map_err(|_| "Invalid Apple status".into()))
            .unwrap_or(Availability {
                available: false,
                reason: "Unable to check Apple Intelligence.".into(),
            })
    }
    #[cfg(not(target_os = "macos"))]
    {
        Availability {
            available: false,
            reason: "Apple Intelligence requires a supported Mac with macOS 26 or later.".into(),
        }
    }
}
fn settings(app: &AppHandle) -> Result<AISettings, String> {
    Ok(AISettings {
        config: config(app)?,
        google_key_saved: read_key(app, Provider::Google)?.is_some(),
        openai_key_saved: read_key(app, Provider::Openai)?.is_some(),
        claude_key_saved: read_key(app, Provider::Claude)?.is_some(),
        deepseek_key_saved: read_key(app, Provider::Deepseek)?.is_some(),
        kimi_key_saved: read_key(app, Provider::Kimi)?.is_some(),
        apple: availability(),
        active_prompt: DEFAULT_PROMPT.into(),
    })
}
pub(crate) fn ensure_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("AI settings and generation are only available in the Notes window.".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn get_ai_settings(app: AppHandle, window: WebviewWindow) -> Result<AISettings, String> {
    ensure_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || settings(&app))
        .await
        .map_err(|_| "Unable to load AI settings".to_string())?
}
#[tauri::command]
pub async fn save_ai_settings(
    app: AppHandle,
    window: WebviewWindow,
    config: AIConfig,
    api_key: Option<String>,
) -> Result<AISettings, String> {
    ensure_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        validate(&config)?;
        if let Some(key) = api_key.filter(|key| !key.trim().is_empty()) {
            if key.len()>4096 || key.chars().any(char::is_control) { return Err("Invalid API Key".into()); }
            entry(&app,config.provider)?.set_password(key.trim()).map_err(|_| "Could not save the API Key to the system credential store.".to_string())?;
        }
        {
            let db = app.state::<Database>(); let c = db.0.lock().map_err(|e| e.to_string())?;
            c.execute("INSERT INTO ai_settings(id,data_json) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json", params![serde_json::to_string(&config).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
        }
        settings(&app)
    }).await.map_err(|_| "Unable to save AI settings".to_string())?
}
#[tauri::command]
pub async fn remove_ai_key(
    app: AppHandle,
    window: WebviewWindow,
    provider: Provider,
) -> Result<(), String> {
    ensure_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || match entry(&app, provider)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the saved API Key.".into()),
    })
    .await
    .map_err(|_| "Unable to update system credential store".to_string())?
}
fn schema() -> Value {
    json!({"type":"object","additionalProperties":false,"properties":{
        "keywords":{"type":"array","items":{"type":"string"}},"triggerQuestions":{"type":"array","items":{"type":"string"}},
        "tags":{"type":"array","items":{"type":"string"}}},
        "required":["keywords","triggerQuestions","tags"]})
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratedMetadata {
    tags: Vec<String>,
    keywords: Vec<String>,
    trigger_questions: Vec<String>,
}
fn parse_metadata(text: &str) -> Result<GeneratedMetadata, String> {
    let fields: GeneratedMetadata = serde_json::from_str(text).map_err(|_| {
        "AI returned invalid Metadata JSON. Your existing fields were not changed.".to_string()
    })?;
    let normalized = normalize_fields(MetadataFields { tags: fields.tags, keywords: fields.keywords,
        trigger_questions: fields.trigger_questions, search_enabled: true })?;
    Ok(GeneratedMetadata { tags: normalized.tags, keywords: normalized.keywords, trigger_questions: normalized.trigger_questions })
}
fn response_text(provider: Provider, value: &Value) -> Result<String, String> {
    match provider {
        Provider::Openai => {
            if value["status"] != "completed" {
                return Err(
                    "OpenAI did not complete the response (refusal or output limit). Try again."
                        .into(),
                );
            }
            let output = value["output"]
                .as_array()
                .ok_or("OpenAI returned no output")?;
            let mut text = String::new();
            for item in output {
                if let Some(parts) = item["content"].as_array() {
                    for part in parts {
                        if part["type"] == "refusal" {
                            return Err("OpenAI declined this request.".into());
                        }
                        if part["type"] == "output_text" {
                            text.push_str(part["text"].as_str().unwrap_or(""));
                        }
                    }
                }
            }
            if text.is_empty() {
                return Err("OpenAI returned no text.".into());
            }
            Ok(text)
        }
        Provider::Google => {
            let candidate = &value["candidates"][0];
            if candidate["finishReason"] != "STOP" {
                return Err("Google did not complete the response (safety filter or output limit). Try again.".into());
            }
            let parts = candidate["content"]["parts"]
                .as_array()
                .ok_or("Google returned no text")?;
            Ok(parts
                .iter()
                .filter(|p| p["thought"] != true)
                .filter_map(|p| p["text"].as_str())
                .collect())
        }
        Provider::Claude => {
            if value["stop_reason"] != "end_turn" { return Err("Claude did not complete the response. Try again.".into()); }
            Ok(value["content"].as_array().ok_or("Claude returned no text")?.iter()
                .filter(|part| part["type"] == "text").filter_map(|part| part["text"].as_str()).collect())
        }
        Provider::Deepseek | Provider::Kimi => {
            let choice = &value["choices"][0];
            if choice["finish_reason"] != "stop" { return Err("AI did not complete the response. Try again.".into()); }
            choice["message"]["content"].as_str().map(str::to_string).ok_or("AI returned no text".into())
        }
        Provider::Apple => Err("Unexpected provider".into()),
    }
}
async fn cloud(app: &AppHandle, config: &AIConfig, note: &str) -> Result<GeneratedMetadata, String> {
    let model = match config.provider {
        Provider::Google => &config.google_model, Provider::Openai => &config.openai_model,
        Provider::Claude => &config.claude_model, Provider::Deepseek => &config.deepseek_model,
        Provider::Kimi => &config.kimi_model, Provider::Apple => return Err("Unexpected provider".into()),
    };
    if model.is_empty() { return Err("Choose an online model in AI settings first.".into()); }
    let key = read_key(app, config.provider)?.ok_or("Save an API Key in AI settings first.")?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(90))
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Unable to initialize HTTPS client")?;
    let request=match config.provider {
        Provider::Openai => client.post("https://api.openai.com/v1/responses").bearer_auth(&key).json(&json!({
            "model":config.openai_model,"store":false,"instructions":DEFAULT_PROMPT,"input":note,"max_output_tokens":4096,
            "text":{"format":{"type":"json_schema","name":"note_metadata","strict":true,"schema":schema()}}})),
        Provider::Google => client.post(format!("https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",config.google_model))
            .header("x-goog-api-key",&key).json(&json!({"systemInstruction":{"parts":[{"text":DEFAULT_PROMPT}]},
                "contents":[{"role":"user","parts":[{"text":note}]}],"generationConfig":{"maxOutputTokens":4096,"responseMimeType":"application/json","responseJsonSchema":schema()}})),
        Provider::Claude => client.post("https://api.anthropic.com/v1/messages")
            .bearer_auth(&key).header("anthropic-version", "2026-10-21")
            .json(&json!({"model":model,"max_tokens":4096,"system":DEFAULT_PROMPT,
                "messages":[{"role":"user","content":note}],
                "output_config":{"format":{"type":"json_schema","schema":schema()}}})),
        Provider::Deepseek | Provider::Kimi => client.post(if config.provider == Provider::Deepseek {
            "https://api.deepseek.com/chat/completions"
        } else { "https://api.moonshot.ai/v1/chat/completions" }).bearer_auth(&key)
            .json(&json!({"model":model,"max_tokens":4096,
                "messages":[{"role":"system","content":format!("{}\nOutput JSON only, using these fields: {}",DEFAULT_PROMPT,schema())},{"role":"user","content":note}],
                "response_format":{"type":"json_object"}})),
        Provider::Apple => return Err("Unexpected provider".into())
    };
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "AI request timed out. Try again."
        } else {
            "Cannot connect to the AI provider. Check your network."
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "AI provider returned HTTP {}. Check your API Key, model access and quota.",
            status.as_u16()
        ));
    }
    if response
        .content_length()
        .is_some_and(|length| length > 1_000_000)
    {
        return Err("AI response was too large.".into());
    }
    let value: Value = response
        .json()
        .await
        .map_err(|_| "AI provider returned invalid JSON")?;
    parse_metadata(&response_text(config.provider, &value)?)
}
fn existing_tags(c: &rusqlite::Connection) -> Result<Vec<String>, String> {
    let mut statement = c.prepare("SELECT DISTINCT trim(j.value) AS tag FROM note_metadata m JOIN notes n ON n.id=m.note_id, json_each(m.data_json,'$.tags') j WHERE n.deleted_at IS NULL AND j.type='text' AND trim(j.value)<>'' ORDER BY tag COLLATE NOCASE, tag").map_err(|e| e.to_string())?;
    statement.query_map([], |row| row.get::<_,String>(0)).map_err(|e| e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn generate_note_metadata(
    app: AppHandle,
    window: WebviewWindow,
    note_id: String,
    title: String,
    text: String,
    expected_provider: Provider,
) -> Result<GeneratedMetadata, String> {
    ensure_main(&window)?;
    let busy = app.state::<AIState>().busy.clone();
    if busy.swap(true, Ordering::SeqCst) {
        return Err("An AI generation is already running. Please wait.".into());
    }
    let guard = GenerationGuard(busy);
    let config = config(&app)?;
    validate(&config)?;
    if config.provider != expected_provider {
        return Err("AI provider changed. Check AI settings before generating again.".into());
    }
    if config.provider != Provider::Apple && !config.cloud_consent_providers.contains(&config.provider) {
        return Err("Allow cloud sharing for this provider in AI settings first.".into());
    }
    let existing_tags = {
        let db = app.state::<Database>();
        let c = db.0.lock().map_err(|e| e.to_string())?;
        let active = c
            .query_row(
                "SELECT COUNT(*) FROM notes WHERE id=?1 AND deleted_at IS NULL",
                [&note_id],
                |r| r.get::<_, i64>(0),
            )
            .map_err(|e| e.to_string())?;
        if active != 1 {
            return Err("Note not found or deleted".into());
        }
        existing_tags(&c)?
    };
    if text.trim().is_empty() {
        return Err("Write some note content before generating Metadata.".into());
    }
    let count = title.chars().count() + text.chars().count() + DEFAULT_PROMPT.chars().count() + existing_tags.iter().map(|tag| tag.chars().count()).sum::<usize>();
    let limit = if config.provider == Provider::Apple {
        6000
    } else {
        60000
    };
    if count > limit {
        return Err(format!(
            "Note and prompt exceed this provider's {limit}-character limit. Shorten the note or use another provider."
        ));
    }
    let note = serde_json::to_string(&json!({"title":title,"content":text,"existingTags":existing_tags}))
        .map_err(|_| "Unable to prepare note")?;
    if config.provider == Provider::Apple {
        return tauri::async_runtime::spawn_blocking(move || {
            let _guard = guard;
            #[cfg(target_os = "macos")]
            {
                let prompt = std::ffi::CString::new(DEFAULT_PROMPT).map_err(|_| "Invalid prompt")?;
                let note = std::ffi::CString::new(note).map_err(|_| "Invalid note")?;
                let value =
                    native_value(unsafe { notes_ai_generate(prompt.as_ptr(), note.as_ptr()) })?;
                if let Some(error) = value["error"].as_str() {
                    return Err(format!("Apple Intelligence: {error}"));
                }
                parse_metadata(&value["metadata"].to_string())
            }
            #[cfg(not(target_os = "macos"))]
            {
                Err("Apple Intelligence requires a supported Mac.".into())
            }
        })
        .await
        .map_err(|_| "Apple Intelligence generation failed".to_string())?;
    }
    cloud(&app, &config, &note).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn valid_model_ids_cannot_override_the_endpoint() {
        let mut config = AIConfig::default();
        validate(&config).unwrap();
        config.google_model = "../other?key=secret".into();
        assert!(validate(&config).is_err());
    }
    #[test]
    fn validates_outputs_and_rejects_refusals_or_truncation() {
        let sample = json!({"keywords":[" Travel ","Travel"],"triggerQuestions":["去哪旅行？"],"tags":[]});
        let result = parse_metadata(&sample.to_string()).unwrap();
        assert_eq!(
            serde_json::to_value(result).unwrap()["keywords"],
            json!(["Travel"])
        );
        assert!(parse_metadata("not json").is_err());
        assert!(
            response_text(
                Provider::Openai,
                &json!({"status":"incomplete","output":[]})
            )
            .is_err()
        );
        let response = json!({"status":"completed","output":[{"content":[{"type":"output_text","text":sample.to_string()}]}]});
        assert_eq!(
            response_text(Provider::Openai, &response).unwrap(),
            sample.to_string()
        );
        assert!(
            response_text(
                Provider::Google,
                &json!({"candidates":[{"finishReason":"MAX_TOKENS"}]})
            )
            .is_err()
        );
        let google = json!({"candidates":[{"finishReason":"STOP","content":{"parts":[{"thought":true,"text":"hidden"},{"text":sample.to_string()}]}}]});
        assert_eq!(
            response_text(Provider::Google, &google).unwrap(),
            sample.to_string()
        );
    }
    #[test]
    fn credentials_cannot_be_serialized_as_regular_settings() {
        let config = AIConfig::default();
        let mut value = serde_json::to_value(&config).unwrap();
        value["apiKey"] = json!("test-only-secret");
        assert!(serde_json::from_value::<AIConfig>(value).is_err());
        assert!(!serde_json::to_string(&config).unwrap().contains("apiKey"));
    }
    #[test]
    fn legacy_settings_load_without_inventing_new_models() {
        let config: AIConfig = serde_json::from_value(json!({"provider":"openai","googleModel":"existing-google","openaiModel":"existing-openai"})).unwrap();
        assert!(config.claude_model.is_empty());
        assert!(config.deepseek_model.is_empty());
        assert!(config.kimi_model.is_empty());
        assert!(!config.live_stt_consent);
        assert!(!config.live_gemini_consent);
        validate(&config).unwrap();
        assert!(AIConfig::default().google_model.is_empty());
    }
    #[test]
    fn new_providers_parse_completed_json_and_reject_truncation() {
        let text = "{\"keywords\":[]}";
        let claude = json!({"stop_reason":"end_turn","content":[{"type":"text","text":text}]});
        assert_eq!(response_text(Provider::Claude, &claude).unwrap(), text);
        for provider in [Provider::Deepseek, Provider::Kimi] {
            assert_eq!(response_text(provider, &json!({"choices":[{"finish_reason":"stop","message":{"content":text}}]})).unwrap(), text);
            assert!(response_text(provider, &json!({"choices":[{"finish_reason":"length","message":{"content":text}}]})).is_err());
        }
    }
    #[test]
    fn existing_tags_are_distinct_and_exclude_deleted_notes() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../migrations/001_notes.sql")).unwrap();
        c.execute_batch(include_str!("../migrations/003_note_metadata.sql")).unwrap();
        for (id, deleted, tags) in [("a",None,r#"["Travel","Work"]"#),("b",None,r#"["Travel","Study"]"#),("c",Some("now"),r#"["Trash"]"#)] {
            c.execute("INSERT INTO notes(id,title,content_json,plain_text,created_at,updated_at,deleted_at) VALUES(?1,'Title','{}','Body','now','now',?2)",params![id,deleted]).unwrap();
            c.execute("INSERT INTO note_metadata(note_id,data_json,version,updated_at) VALUES(?1,?2,1,'now')",params![id,format!(r#"{{"tags":{tags}}}"#)]).unwrap();
        }
        assert_eq!(existing_tags(&c).unwrap(), vec!["Study","Travel","Work"]);
    }
    #[test]
    fn generation_output_has_exactly_three_fields() {
        let fields = parse_metadata(r#"{"tags":[],"keywords":[],"triggerQuestions":[]}"#).unwrap();
        assert_eq!(serde_json::to_value(fields).unwrap().as_object().unwrap().len(), 3);
        assert!(parse_metadata(r#"{"tags":[],"keywords":[],"triggerQuestions":[],"searchEnabled":false}"#).is_err());
        assert!(parse_metadata(r#"{"tags":[],"keywords":[]}"#).is_err());
        assert!(schema()["properties"].get("language").is_none());
    }
    #[test]
    fn consent_defaults_off_and_is_persisted_per_provider() {
        let mut config = AIConfig::default();
        assert!(config.cloud_consent_providers.is_empty());
        config.cloud_consent_providers.push(Provider::Google);
        let config: AIConfig = serde_json::from_str(&serde_json::to_string(&config).unwrap()).unwrap();
        assert!(config.cloud_consent_providers.contains(&Provider::Google));
        assert!(!config.cloud_consent_providers.contains(&Provider::Openai));
    }
    #[test]
    fn generation_guard_releases_on_failure() {
        let state = Arc::new(AtomicBool::new(true));
        {
            let _guard = GenerationGuard(state.clone());
        }
        assert!(!state.load(Ordering::SeqCst));
    }
}
