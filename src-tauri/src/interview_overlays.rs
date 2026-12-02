use crate::{
    ai,
    notes::{Database, teleprompter_content},
    windows,
};
use serde::Deserialize;
use serde_json::{Value, json};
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

fn initial_caption_size(view: Overlay, value: &Value) -> Option<(f64, f64)> {
    if view != Overlay::Caption {
        return None;
    }
    let width = value.get("width").and_then(Value::as_f64)?;
    let height = value.get("height").and_then(Value::as_f64)?;
    (width.is_finite() && height.is_finite()).then_some((width, height))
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
            None => windows::open_interview_overlay(
                app,
                source,
                view,
                initial_caption_size(view, &value),
            )?,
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

fn clear_all(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<InterviewOverlays>();
    state
        .data
        .lock()
        .map_err(|error| error.to_string())?
        .clear();
    for view in [Overlay::Caption, Overlay::Choices, Overlay::Script] {
        if let Some(overlay) = app.get_webview_window(&view.label()) {
            overlay.hide().map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

pub async fn stop_from_caption(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<InterviewOverlays>();
    let _update = state.updates.lock().await;
    crate::live_interview::cancel_generation();
    #[cfg(target_os = "macos")]
    crate::macos_teleprompter::set_streaming(false);
    crate::live_interview::stop_capture(app);
    clear_all(app)?;
    let _ = app.emit_to(
        EventTarget::webview_window("main"),
        "live-interview:stopped",
        (),
    );
    Ok(())
}

#[tauri::command]
pub async fn close_live_caption(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != Overlay::Caption.label() && window.label() != "main" {
        return Err("Close captions from the caption window or Notes window".into());
    }
    stop_from_caption(&app).await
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
    crate::live_interview::cancel_generation();
    #[cfg(target_os = "macos")]
    crate::macos_teleprompter::set_streaming(false);
    present(&app, &window, Overlay::Script, None)?;
    present(&app, &window, Overlay::Choices, None)
}

#[tauri::command]
pub async fn cancel_live_interview_from_overlay(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<(), String> {
    if window.label() != Overlay::Choices.label() && window.label() != "main" {
        return Err("Cancel Gemini from the overlay or Notes window".into());
    }
    let state = app.state::<InterviewOverlays>();
    let _update = state.updates.lock().await;
    crate::live_interview::cancel_generation();
    #[cfg(target_os = "macos")]
    crate::macos_teleprompter::set_streaming(false);
    let next_choices = current(&app, Overlay::Choices)?.and_then(|mut choices| {
        let now = chrono::Utc::now().timestamp_millis();
        let has_candidates = choices["candidates"]
            .as_array()
            .is_some_and(|items| !items.is_empty());
        let unexpired = choices["expiresAt"]
            .as_i64()
            .is_some_and(|expires| expires > now);
        if has_candidates && unexpired {
            if let Some(object) = choices.as_object_mut() {
                object.remove("pending");
            }
            Some(choices)
        } else {
            None
        }
    });
    present(&app, &window, Overlay::Choices, next_choices)?;
    let _ = app.emit_to(
        EventTarget::webview_window("main"),
        "live-interview:answer-cancelled",
        (),
    );
    Ok(())
}

#[tauri::command]
pub async fn open_gemini_teleprompter(
    app: AppHandle,
    window: WebviewWindow,
    options: TeleprompterOptions,
) -> Result<(), String> {
    if window.label() != Overlay::Choices.label() {
        return Err("Open the Gemini answer from the overlay window".into());
    }
    let state = app.state::<InterviewOverlays>();
    let _update = state.updates.lock().await;
    let choices = current(&app, Overlay::Choices)?.ok_or("No Gemini answer is available")?;
    let pending = choices
        .get("pending")
        .filter(|value| !value.is_null())
        .ok_or("No Gemini answer is available")?;
    let text = pending["text"]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or("Gemini answer is not ready yet")?
        .to_owned();
    let title = pending["title"]
        .as_str()
        .unwrap_or("Gemini draft")
        .to_owned();
    let streaming = pending["streaming"].as_bool().unwrap_or(false);

    #[cfg(target_os = "macos")]
    {
        let monitor = window
            .current_monitor()
            .map_err(|error| error.to_string())?
            .or(app.primary_monitor().map_err(|error| error.to_string())?)
            .ok_or("No display is available")?;
        let screen_name = monitor.name().cloned().unwrap_or_default();
        let alignment = match options.alignment.as_str() {
            "center" => 1,
            "justify" => 2,
            _ => 0,
        };
        let shown = crate::macos_teleprompter::show(
            &title,
            &format!("{title}\n{text}"),
            &screen_name,
            options.font_size,
            options.line_height,
            options.window_scale,
            options.opacity.clamp(0.55, 1.0),
            alignment,
            options.speed,
            options.voice_follow,
            &options.speech_locale,
            options.hover_pause,
            options.auto_close,
            windows::prompter_capture_protected(),
        )?;
        if shown {
            crate::macos_teleprompter::set_streaming(streaming);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (options, streaming);
        present(
            &app,
            &window,
            Overlay::Script,
            Some(json!({ "title": title, "text": text })),
        )?;
    }

    let next_choices = {
        let mut updated = choices;
        let now = chrono::Utc::now().timestamp_millis();
        let has_candidates = updated["candidates"]
            .as_array()
            .is_some_and(|items| !items.is_empty());
        let unexpired = updated["expiresAt"]
            .as_i64()
            .is_some_and(|expires| expires > now);
        if has_candidates && unexpired {
            if let Some(object) = updated.as_object_mut() {
                object.remove("pending");
            }
            Some(updated)
        } else {
            None
        }
    };
    present(&app, &window, Overlay::Choices, next_choices)?;
    let _ = app.emit_to(
        EventTarget::webview_window("main"),
        "live-interview:gemini-opened",
        (),
    );
    Ok(())
}

#[tauri::command]
pub async fn present_live_teleprompter(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
    text: String,
    options: TeleprompterOptions,
    open: bool,
    done: bool,
) -> Result<bool, String> {
    ai::ensure_main(&window)?;
    #[cfg(target_os = "macos")]
    {
        if done {
            crate::macos_teleprompter::set_streaming(false);
            return Ok(true);
        }
        if open {
            let monitor = window
                .current_monitor()
                .map_err(|error| error.to_string())?
                .or(app.primary_monitor().map_err(|error| error.to_string())?)
                .ok_or("No display is available")?;
            let screen_name = monitor.name().cloned().unwrap_or_default();
            let alignment = match options.alignment.as_str() {
                "center" => 1,
                "justify" => 2,
                _ => 0,
            };
            let shown = crate::macos_teleprompter::show(
                &title,
                &format!("{title}\n{text}"),
                &screen_name,
                options.font_size,
                options.line_height,
                options.window_scale,
                options.opacity.clamp(0.55, 1.0),
                alignment,
                options.speed,
                false,
                &options.speech_locale,
                options.hover_pause,
                options.auto_close,
                windows::prompter_capture_protected(),
            )?;
            if shown {
                crate::macos_teleprompter::set_streaming(true);
                return Ok(true);
            }
        } else {
            let updated = crate::macos_teleprompter::update(&text)?;
            if !updated {
                crate::live_interview::cancel_generation();
                crate::macos_teleprompter::set_streaming(false);
            }
            return Ok(updated);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (options, open);
    if !done {
        let state = app.state::<InterviewOverlays>();
        let _update = state.updates.lock().await;
        present(&app, &window, Overlay::Script, Some(json!({ "title": title, "text": text })))?;
    }
    Ok(true)
}
