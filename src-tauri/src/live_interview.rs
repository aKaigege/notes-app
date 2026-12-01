use crate::ai::{self, Provider};
use serde::Serialize;
use serde_json::{Value, json};
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, WebviewWindow, ipc::Channel};

type AbortGeneration = Box<dyn FnOnce() + Send>;
static ACTIVE_GENERATION: Mutex<Option<AbortGeneration>> = Mutex::new(None);

const MIN_MATCH: f32 = 0.56;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    id: String,
    title: String,
    preview: String,
    score: f32,
}

#[derive(Serialize)]
pub struct Matches {
    candidates: Vec<Candidate>,
    matched: bool,
}

#[tauri::command]
pub async fn match_live_interview(
    app: AppHandle,
    window: WebviewWindow,
    transcript: String,
) -> Result<Matches, String> {
    ai::ensure_main(&window)?;
    check_transcript(&transcript)?;
    let candidates: Vec<_> = crate::semantic::search_for_interview(&app, transcript)
        .await?
        .into_iter()
        .map(|hit| Candidate {
            id: hit.note_id,
            title: hit.title,
            preview: hit.preview,
            score: hit.score,
        })
        .collect();
    let matched = candidates
        .first()
        .is_some_and(|candidate| candidate.score >= MIN_MATCH);
    Ok(Matches {
        candidates,
        matched,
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

#[tauri::command]
pub async fn stream_live_interview_answer(
    app: AppHandle,
    window: WebviewWindow,
    transcript: String,
    cloud_consent: bool,
    on_delta: Channel<String>,
) -> Result<bool, String> {
    ai::ensure_main(&window)?;
    check_transcript(&transcript)?;
    if !cloud_consent {
        return Err("Allow sending the final transcript to Gemini for this session first".into());
    }
    let model = ai::config(&app)?.google_model;
    if !model.starts_with("gemini-")
        || model.len() > 120
        || !model
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    {
        return Err("Select a Google text model in AI settings".into());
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
            let analysis = crate::interview::classify_live(&model, &key, &transcript).await?;
            let questions: Vec<_> = analysis.questions().collect();
            if questions.is_empty() {
                return Ok(false);
            }
            generate(&model, &key, &transcript, &questions, on_delta).await?;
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
    on_delta: Channel<String>,
) -> Result<(), String> {
    let mut generation = json!({"maxOutputTokens": 1024});
    if ["gemini-4-hydrogen", "gemini-4-neon"].contains(&model) {
        generation["thinkingConfig"] = json!({"thinkingLevel": "LOW"});
    }
    let mut response = reqwest::Client::builder().timeout(Duration::from_secs(40))
        .connect_timeout(Duration::from_secs(5)).redirect(reqwest::redirect::Policy::none())
        .build().map_err(|_| "Cannot initialize Gemini HTTPS client")?
        .post(format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse"))
        .header("x-goog-api-key", key)
        .json(&json!({
            "systemInstruction": {"parts": [{"text": include_str!("interview_answer_prompt.txt")}]},
            "contents": [{"role":"user","parts":[{"text":json!({"transcript":transcript,"questions":questions}).to_string()}]}],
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
}

#[derive(Clone, Serialize)]
pub struct CaptionEvent {
    pub(crate) kind: &'static str,
    pub(crate) text: String,
}

#[tauri::command]
pub fn start_live_interview_capture(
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
    if !audio_consent {
        return Err(
            "Allow sending the selected audio source to Google Cloud Speech-to-Text V2 for this session.".into(),
        );
    }
    let project = project_id.trim();
    if project.is_empty()
        || project.len() > 63
        || !project
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        return Err("Enter a valid Google Cloud project ID.".into());
    }
    #[cfg(target_os = "macos")]
    return crate::google_speech::start(
        app,
        project.to_owned(),
        locale,
        microphone_test,
        on_caption,
    );
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, microphone_test, on_caption);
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
