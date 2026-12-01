use crate::{
    ai,
    notes::{Database, teleprompter_content},
    windows,
};
use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, sync::Mutex};
use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewWindow};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Overlay {
    Caption,
    Choices,
    Script,
}

impl Overlay {
    pub fn name(self) -> &'static str {
        match self {
            Self::Caption => "caption",
            Self::Choices => "choices",
            Self::Script => "script",
        }
    }

    pub fn label(self) -> String {
        format!("teleprompter-interview-{}", self.name())
    }
}

#[derive(Default)]
pub struct InterviewOverlays {
    data: Mutex<HashMap<Overlay, Value>>,
    updates: tauri::async_runtime::Mutex<()>,
}

fn current(app: &AppHandle, view: Overlay) -> Result<Option<Value>, String> {
    let state = app.state::<InterviewOverlays>();
    Ok(state
        .data
        .lock()
        .map_err(|error| error.to_string())?
        .get(&view)
        .cloned())
}

fn present(
    app: &AppHandle,
    source: &WebviewWindow,
    view: Overlay,
    data: Option<Value>,
) -> Result<(), String> {
    let label = view.label();
    let state = app.state::<InterviewOverlays>();
    if let Some(value) = data {
        state
            .data
            .lock()
            .map_err(|error| error.to_string())?
            .insert(view, value.clone());
        let overlay = match app.get_webview_window(&label) {
            Some(overlay) => overlay,
            None => windows::open_interview_overlay(app, source, view)?,
        };
        app.emit_to(
            EventTarget::webview_window(label),
            "interview:overlay",
            value,
        )
        .map_err(|error| error.to_string())?;
        overlay.show().map_err(|error| error.to_string())?;
    } else {
        state
            .data
            .lock()
            .map_err(|error| error.to_string())?
            .remove(&view);
        if let Some(overlay) = app.get_webview_window(&label) {
            overlay.hide().map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn present_interview_overlay(
    app: AppHandle,
    window: WebviewWindow,
    view: Overlay,
    data: Option<Value>,
) -> Result<(), String> {
    ai::ensure_main(&window)?;
    let state = app.state::<InterviewOverlays>();
    let _update = state.updates.lock().await;
    present(&app, &window, view, data)
}

#[tauri::command]
pub fn get_interview_overlay(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<Value>, String> {
    let view = [Overlay::Caption, Overlay::Choices, Overlay::Script]
        .into_iter()
        .find(|view| view.label() == window.label())
        .ok_or("Unknown interview overlay")?;
    current(&app, view)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeleprompterOptions {
    font_size: f64,
    line_height: f64,
    window_scale: f64,
    opacity: f64,
    alignment: String,
    speed: f64,
    voice_follow: bool,
    speech_locale: String,
    hover_pause: bool,
    auto_close: bool,
}

#[tauri::command]
pub async fn choose_interview_answer(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    options: TeleprompterOptions,
) -> Result<(), String> {
    if window.label() != Overlay::Choices.label() {
        return Err("Choose an answer from the interview candidates window".into());
    }
    let state = app.state::<InterviewOverlays>();
    let _update = state.updates.lock().await;
    let choices =
        current(&app, Overlay::Choices)?.ok_or("These candidates are no longer available")?;
    if choices["expiresAt"]
        .as_i64()
        .is_none_or(|expires| expires <= chrono::Utc::now().timestamp_millis())
    {
        return Err("These candidates have expired".into());
    }
    if !choices["candidates"].as_array().is_some_and(|choices| {
        choices
            .iter()
            .any(|choice| choice["id"].as_str() == Some(&id))
    }) {
        return Err("That candidate is no longer available".into());
    }
    let db = app.state::<Database>();
    if teleprompter_content(&db, &id)?.is_none() {
        return Err("Note is no longer available".into());
    }
    windows::open_teleprompter(
        id,
        Some(options.font_size),
        Some(options.line_height),
        Some(options.window_scale),
        Some(options.opacity),
        Some(options.alignment),
        Some(options.speed),
        Some(options.voice_follow),
        Some(options.speech_locale),
        Some(options.hover_pause),
        Some(options.auto_close),
        window.clone(),
        app.clone(),
        db,
    )?;
    present(&app, &window, Overlay::Script, None)?;
    present(&app, &window, Overlay::Choices, None)
}
