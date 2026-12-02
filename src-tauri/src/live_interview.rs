use crate::{
    ai::{self, Provider},
    notes::Database,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::HashSet, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow, ipc::Channel};

type AbortGeneration = Box<dyn FnOnce() + Send>;
static ACTIVE_GENERATION: Mutex<Option<AbortGeneration>> = Mutex::new(None);

const MIN_LOCAL_MATCH: f32 = 0.66;
const GEMINI_FALLBACK_BELOW: f32 = 0.80;
const LIVE_GEMINI_MODEL: &str = "gemini-3.5-flash-lite";
const PROJECT_ID_KEYRING_USER: &str = "live.google_cloud_project";

pub(crate) fn validate_project_id(project_id: &str) -> Result<&str, String> {
    let project = project_id.trim();
    if project.is_empty()
        || project.len() > 63
        || !project
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        return Err("Enter a valid Google Cloud project ID.".into());
    }
    Ok(project)
}

fn project_id_entry(app: &AppHandle) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, PROJECT_ID_KEYRING_USER)
        .map_err(|_| "Cannot open system credential store.".into())
}

fn read_saved_project_id(app: &AppHandle) -> Result<Option<String>, String> {
    match project_id_entry(app)?.get_password() {
        Ok(value) => {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_owned()))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Cannot read system credential store. Check system permissions.".into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveInterviewSetup {
    project_id: Option<String>,
    audio_consent: bool,
    gemini_consent: bool,
}

#[tauri::command]
pub async fn get_live_interview_setup(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<LiveInterviewSetup, String> {
    ai::ensure_main(&window)?;
    let config = ai::config(&app)?;
    let project_id = tauri::async_runtime::spawn_blocking(move || read_saved_project_id(&app))
        .await
        .map_err(|_| "Unable to load Google Cloud project ID".to_string())??;
    Ok(LiveInterviewSetup {
        project_id,
        audio_consent: config.live_stt_consent,
        gemini_consent: config.live_gemini_consent,
    })
}

#[tauri::command]
pub async fn get_live_interview_project_id(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<String>, String> {
    ai::ensure_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || read_saved_project_id(&app))
        .await
        .map_err(|_| "Unable to load Google Cloud project ID".to_string())?
}

#[tauri::command]
pub async fn save_live_interview_project_id(
    app: AppHandle,
    window: WebviewWindow,
    project_id: String,
) -> Result<String, String> {
    ai::ensure_main(&window)?;
    let validated = validate_project_id(&project_id)?.to_owned();
    let saved = validated.clone();
    tauri::async_runtime::spawn_blocking(move || {
        project_id_entry(&app)?
            .set_password(&validated)
            .map_err(|_| {
                "Could not save the Google Cloud project ID to the system credential store."
                    .to_string()
            })
    })
    .await
    .map_err(|_| "Unable to save Google Cloud project ID".to_string())??;
    Ok(saved)
}

#[tauri::command]
pub async fn remove_live_interview_project_id(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<(), String> {
    ai::ensure_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        match project_id_entry(&app)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not remove the saved Google Cloud project ID.".into()),
        }
    })
    .await
    .map_err(|_| "Unable to update system credential store".to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    id: String,
    title: String,
    preview: String,
    score: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    question: Option<String>,
}

#[derive(Serialize)]
pub struct Matches {
    candidates: Vec<Candidate>,
    matched: bool,
    fallback: bool,
}

fn should_fallback(candidates: &[Candidate]) -> bool {
    candidates
        .first()
        .is_none_or(|candidate| candidate.score < GEMINI_FALLBACK_BELOW)
}

fn normalize(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

fn bigrams(text: &str) -> HashSet<(char, char)> {
    text.chars().zip(text.chars().skip(1)).collect()
}

fn local_score(query: &str, query_grams: &HashSet<(char, char)>, phrase: &str) -> f32 {
    let phrase = normalize(phrase);
    let length = phrase.chars().count();
    if length < 2 {
        return 0.0;
    }
    if query == phrase {
        return 1.0;
    }
    if length >= 4 && query.contains(&phrase) {
        return 0.93;
    }

    let phrase_grams = bigrams(&phrase);
    let shared = query_grams.intersection(&phrase_grams).count();
    if shared < 3 {
        return 0.0;
    }
    2.0 * shared as f32 / (query_grams.len() + phrase_grams.len()) as f32
}

fn search_local_titles(
    connection: &rusqlite::Connection,
    transcript: &str,
) -> Result<Vec<Candidate>, String> {
    let query = normalize(transcript);
    let query_grams = bigrams(&query);
    let mut statement = connection
        .prepare(
            "SELECT n.id, n.title, substr(n.plain_text, 1, 180), COALESCE(m.data_json, '{}')
         FROM notes n LEFT JOIN note_metadata m ON m.note_id = n.id
         WHERE n.deleted_at IS NULL AND trim(n.plain_text) <> ''
         AND COALESCE(json_extract(m.data_json, '$.searchEnabled'), 1) = 1",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|error| error.to_string())?;
    let mut candidates = Vec::new();
    for row in rows {
        let (id, title, preview, metadata) = row.map_err(|error| error.to_string())?;
        let metadata: Value = serde_json::from_str(&metadata).map_err(|error| error.to_string())?;
        let score = std::iter::once(title.as_str())
            .chain(
                metadata["triggerQuestions"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str),
            )
            .map(|phrase| local_score(&query, &query_grams, phrase))
            .fold(0.0, f32::max);
        if score >= MIN_LOCAL_MATCH {
            candidates.push(Candidate {
                id,
                title,
                preview,
                score,
                question: None,
            });
        }
    }
    candidates.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.id.cmp(&b.id)));
    candidates.truncate(3);
    Ok(candidates)
}

#[tauri::command]
pub async fn match_live_interview(
    app: AppHandle,
    window: WebviewWindow,
    transcript: String,
) -> Result<Matches, String> {
    ai::ensure_main(&window)?;
    check_transcript(&transcript)?;
    retrieve_live_question(&app, transcript).await
}

async fn retrieve_live_question(app: &AppHandle, transcript: String) -> Result<Matches, String> {
    let local = {
        let database = app.state::<Database>();
        let connection = database.0.lock().map_err(|error| error.to_string())?;
        search_local_titles(&connection, &transcript)?
    };
    if !local.is_empty() {
        let fallback = should_fallback(&local);
        return Ok(Matches {
            candidates: local,
            matched: true,
            fallback,
        });
    }
    let candidates: Vec<_> = crate::semantic::search_for_interview(app, transcript)
        .await?
        .into_iter()
        .map(|hit| Candidate {
            id: hit.note_id,
            title: hit.title,
            preview: hit.preview,
            score: hit.score,
            question: None,
        })
        .collect();
    let matched = !candidates.is_empty();
    let fallback = should_fallback(&candidates);
    Ok(Matches {
        candidates,
        matched,
        fallback,
    })
}

fn check_transcript(transcript: &str) -> Result<(), String> {
    if transcript.trim().is_empty() || transcript.chars().count() > 2000 {
        return Err("Enter 1–2000 characters of final transcript".into());
    }
    Ok(())
}

fn stream_line(line: &[u8]) -> Result<Option<(String, Option<String>)>, String> {
    let Some(data) = line.strip_prefix(b"data:") else {
        return Ok(None);
    };
    let value: Value = serde_json::from_slice(data).map_err(|_| "Invalid Gemini stream event")?;
    if !value["error"].is_null() || !value["promptFeedback"]["blockReason"].is_null() {
        return Err("Gemini blocked or failed to generate an answer".into());
    }
    let candidate = &value["candidates"][0];
    let text = candidate["content"]["parts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|part| part["thought"] != true)
        .filter_map(|part| part["text"].as_str())
        .collect();
    Ok(Some((
        text,
        candidate["finishReason"].as_str().map(str::to_owned),
    )))
}

fn asks_for_experience(question: &str) -> bool {
    let text = question.to_lowercase();
    [
        "経験",
        "実績",
        "担当",
        "取り組",
        "してき",
        "使っています",
        "利用しています",
        "利用している",
        "使っている",
        "活用している",
        "活用しています",
        "用意しています",
        "実際に",
        "普段",
        "ご自身",
        "失敗した",
        "你的经历",
        "做过",
        "遇到过",
        "负责过",
        "项目经验",
        "你是怎么",
        "你平时",
        "your experience",
        "your project",
        "have you",
        "tell me about a time",
        "did you",
        "how do you use",
        "how do you handle",
        "what you built",
        "your role",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

fn normalize_stt_term(question: &str, transcript: &str) -> String {
    if normalize(transcript).contains("aiの活用") {
        question
            .replace("Air エージェント", "AIエージェント")
            .replace("Airエージェント", "AIエージェント")
    } else {
        question.to_owned()
    }
}

#[tauri::command]
pub async fn stream_live_interview_answer(
    app: AppHandle,
    window: WebviewWindow,
    transcript: String,
    cloud_consent: bool,
    on_delta: Channel<String>,
    on_sources: Channel<Vec<String>>,
    on_candidates: Channel<Vec<Candidate>>,
) -> Result<bool, String> {
    ai::ensure_main(&window)?;
    check_transcript(&transcript)?;
    let config = ai::config(&app)?;
    if !cloud_consent || !config.live_gemini_consent {
        return Err(
            "Allow sending low-match final transcripts to Gemini in AI settings first".into(),
        );
    }
    let key = ai::read_key(&app, Provider::Google)?.ok_or("Save a Google API key first")?;
    let generation = {
        let mut active = ACTIVE_GENERATION
            .lock()
            .map_err(|error| error.to_string())?;
        if let Some(abort) = active.take() {
            abort();
        }
        let generation = tauri::async_runtime::spawn(async move {
            let analysis =
                crate::interview::classify_live(LIVE_GEMINI_MODEL, &key, &transcript).await?;
            let questions: Vec<_> = analysis
                .questions()
                .map(|question| normalize_stt_term(question, &transcript))
                .collect();
            if questions.is_empty() {
                return Ok(false);
            }
            let mut remaining = Vec::new();
            let mut candidates: Vec<Candidate> = Vec::new();
            let mut searched = HashSet::new();
            for question in questions {
                let normalized = normalize(&question);
                if normalized.is_empty() || !searched.insert(normalized) {
                    continue;
                }
                match retrieve_live_question(&app, question.to_owned()).await {
                    Ok(recheck) => {
                        let needs_answer = recheck.fallback;
                        for mut candidate in recheck.candidates {
                            candidate.question = Some(question.clone());
                            if let Some(existing) = candidates
                                .iter_mut()
                                .find(|existing| existing.id == candidate.id)
                            {
                                if candidate.score > existing.score {
                                    *existing = candidate;
                                }
                            } else {
                                candidates.push(candidate);
                            }
                        }
                        if needs_answer {
                            remaining.push(question);
                        }
                    }
                    Err(_) => remaining.push(question),
                }
            }
            // Stable sorting keeps the first question's top results first on tied scores.
            candidates.sort_by(|a, b| b.score.total_cmp(&a.score));
            candidates.truncate(3);
            on_candidates
                .send(candidates)
                .map_err(|_| "Teleprompter closed")?;
            if remaining.is_empty() {
                return Ok(false);
            }
            let sources = if let Some(question) = remaining
                .iter()
                .find(|question| asks_for_experience(question))
            {
                crate::semantic::career_sources(&app, &key, question)
                    .await
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            if !ai::config(&app)?.live_gemini_consent {
                return Ok(false);
            }
            if !sources.is_empty() {
                on_sources
                    .send(sources.iter().map(|source| source.title.clone()).collect())
                    .map_err(|_| "Teleprompter closed")?;
            }
            generate(
                LIVE_GEMINI_MODEL,
                &key,
                &transcript,
                &remaining.iter().map(String::as_str).collect::<Vec<_>>(),
                &sources,
                on_delta,
            )
            .await?;
            Ok(true)
        });
        let abort_handle = generation.inner().abort_handle();
        *active = Some(Box::new(move || abort_handle.abort()));
        generation
    };
    generation
        .await
        .map_err(|_| "Gemini generation was stopped")?
}

pub fn cancel_generation() {
    if let Ok(mut active) = ACTIVE_GENERATION.lock() {
        if let Some(abort) = active.take() {
            abort();
        }
    }
}

#[tauri::command]
pub fn cancel_live_interview_answer(window: WebviewWindow) -> Result<(), String> {
    ai::ensure_main(&window)?;
    cancel_generation();
    Ok(())
}

async fn generate(
    model: &str,
    key: &str,
    transcript: &str,
    questions: &[&str],
    career_sources: &[crate::semantic::CareerExcerpt],
    on_delta: Channel<String>,
) -> Result<(), String> {
    let mut generation = json!({"maxOutputTokens": 1024});
    if ["gemini-4-hydrogen", "gemini-4-neon"].contains(&model) {
        generation["thinkingConfig"] = json!({"thinkingLevel": "LOW"});
    } else if model.starts_with("gemini-2.5-flash") {
        generation["thinkingConfig"] = json!({"thinkingBudget": 0});
    }
    let mut response = reqwest::Client::builder().timeout(Duration::from_secs(40))
        .connect_timeout(Duration::from_secs(5)).redirect(reqwest::redirect::Policy::none())
        .build().map_err(|_| "Cannot initialize Gemini HTTPS client")?
        .post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse"))
        .header("x-goog-api-key", key)
        .json(&json!({
            "systemInstruction": {"parts": [{"text": include_str!("interview_answer_prompt.txt")}]},
            "contents": [{"role":"user","parts":[{"text":json!({"transcript":transcript,"questions":questions,"careerSources":career_sources}).to_string()}]}],
            "generationConfig": generation
        })).send().await.map_err(|_| "Could not connect to Gemini")?;
    if !response.status().is_success() {
        return Err(format!("Gemini HTTP {}", response.status().as_u16()));
    }

    let mut pending = Vec::new();
    let mut finish = None;
    let mut received_text = false;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Gemini stream disconnected")?
    {
        pending.extend_from_slice(&chunk);
        let consumed = pending
            .iter()
            .rposition(|byte| *byte == b'\n')
            .map_or(0, |i| i + 1);
        for line in pending[..consumed].split(|byte| *byte == b'\n') {
            if let Some((text, reason)) = stream_line(line)? {
                finish = reason.or(finish);
                if !text.is_empty() {
                    received_text = true;
                    on_delta.send(text).map_err(|_| "Teleprompter closed")?;
                }
            }
        }
        pending.drain(..consumed);
        if pending.len() > 1024 * 1024 {
            return Err("Gemini stream event is too large".into());
        }
    }
    match (received_text, finish.as_deref()) {
        (true, Some("STOP")) => Ok(()),
        (_, Some(reason)) => Err(format!("Gemini ended the answer ({reason})")),
        _ => Err("Gemini ended before completing an answer".into()),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_normalizes_air_agent_with_explicit_ai_context() {
        assert_eq!(
            normalize_stt_term(
                "Air エージェントをどう使っていますか？",
                "AIの活用について、Air エージェントをどう使いますか"
            ),
            "AIエージェントをどう使っていますか？"
        );
        assert_eq!(
            normalize_stt_term("Air エージェントについて", "製品の話です"),
            "Air エージェントについて"
        );
    }

    #[test]
    fn only_experience_questions_request_career_sources() {
        assert!(asks_for_experience("AIを使って失敗した経験はありますか？"));
        assert!(asks_for_experience("プロジェクトで何を担当しましたか？"));
        assert!(!asks_for_experience(
            "依存性注入を利用するメリットは何ですか？"
        ));
    }

    #[test]
    fn searches_local_question_bank_without_embeddings_and_respects_search_settings() {
        let connection = rusqlite::Connection::open_in_memory().unwrap();
        connection
            .execute_batch(include_str!("../migrations/001_notes.sql"))
            .unwrap();
        connection
            .execute_batch(include_str!("../migrations/003_note_metadata.sql"))
            .unwrap();
        for (id, title, deleted) in [
            ("visible", "転職理由", None),
            ("trigger", "働き方", None),
            ("hidden", "転職理由", None),
            ("deleted", "転職理由", Some("now")),
        ] {
            connection.execute(
                "INSERT INTO notes (id,title,content_json,plain_text,created_at,updated_at,deleted_at)
                 VALUES (?1,?2,'{}','answer','now','now',?3)",
                rusqlite::params![id, title, deleted],
            ).unwrap();
        }
        for (id, metadata) in [
            (
                "trigger",
                json!({"triggerQuestions":["転職理由を教えてください"]}),
            ),
            ("hidden", json!({"searchEnabled":false})),
        ] {
            connection
                .execute(
                    "INSERT INTO note_metadata VALUES (?1,?2,1,'now')",
                    rusqlite::params![id, metadata.to_string()],
                )
                .unwrap();
        }
        let candidates = search_local_titles(&connection, "転職理由を教えてください。").unwrap();
        assert_eq!(
            candidates
                .iter()
                .map(|candidate| candidate.id.as_str())
                .collect::<Vec<_>>(),
            ["trigger", "visible"]
        );
        assert!(
            search_local_titles(&connection, "もしもし")
                .unwrap()
                .is_empty()
        );
    }

    use super::*;

    #[test]
    fn parses_text_deltas_without_thoughts() {
        let event = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"thought\":true,\"text\":\"hidden\"},{\"text\":\"回答\"}]},\"finishReason\":\"STOP\"}]}\r";
        assert_eq!(
            stream_line(event.as_bytes()).unwrap(),
            Some(("回答".into(), Some("STOP".into())))
        );
        assert!(stream_line(b": keepalive").unwrap().is_none());
    }
    #[test]
    fn triggers_gemini_fallback_when_top_score_is_below_0_80() {
        let candidate = |score| Candidate {
            id: "1".into(),
            title: "Title".into(),
            preview: "Preview".into(),
            score,
            question: None,
        };
        assert!(should_fallback(&[]));
        assert!(should_fallback(&[candidate(0.79)]));
        assert!(!should_fallback(&[candidate(0.80)]));
        assert!(!should_fallback(&[candidate(0.93)]));
    }

    #[test]
    fn validates_google_cloud_project_ids() {
        assert_eq!(
            validate_project_id("  demo-project-123 ").unwrap(),
            "demo-project-123"
        );
        assert!(validate_project_id("").is_err());
        assert!(validate_project_id("   ").is_err());
        assert!(validate_project_id("Demo-Project").is_err());
        assert!(validate_project_id("demo/project").is_err());
        assert!(validate_project_id(&"a".repeat(64)).is_err());
    }
}

#[derive(Clone, Serialize)]
pub struct CaptionEvent {
    pub(crate) kind: &'static str,
    pub(crate) text: String,
}

#[tauri::command]
pub async fn start_live_interview_capture(
    app: AppHandle,
    window: WebviewWindow,
    locale: String,
    project_id: String,
    audio_consent: bool,
    microphone_test: bool,
    on_caption: Channel<CaptionEvent>,
) -> Result<(), String> {
    ai::ensure_main(&window)?;
    if !["ja-JP", "en-US", "cmn-Hans-CN"].contains(&locale.as_str()) {
        return Err("Unsupported caption language".into());
    }
    let config = ai::config(&app)?;
    if !audio_consent || !config.live_stt_consent {
        return Err("Configure Google Cloud Speech-to-Text consent in AI settings first.".into());
    }
    let project = if project_id.trim().is_empty() {
        let lookup_app = app.clone();
        let saved =
            tauri::async_runtime::spawn_blocking(move || read_saved_project_id(&lookup_app))
                .await
                .map_err(|_| "Unable to load Google Cloud project ID".to_string())??
                .unwrap_or_default();
        validate_project_id(&saved)?.to_owned()
    } else {
        let validated = validate_project_id(&project_id)?.to_owned();
        let save_app = app.clone();
        let to_save = validated.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            let _ = project_id_entry(&save_app).and_then(|entry| {
                entry
                    .set_password(&to_save)
                    .map_err(|error| error.to_string())
            });
        })
        .await;
        validated
    };
    #[cfg(target_os = "macos")]
    return crate::google_speech::start(app, project, locale, microphone_test, on_caption);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, project, microphone_test, on_caption);
        Err("Live system audio captions are available on macOS".into())
    }
}

#[tauri::command]
pub fn stop_live_interview_capture(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ai::ensure_main(&window)?;
    cancel_generation();
    stop_capture(&app);
    Ok(())
}

pub fn stop_capture(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(crate::google_speech::stop);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
