use serde::Serialize;
use std::time::Duration;
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::notes::Database;

const STICKY_WIDTH: f64 = 300.0;
const STICKY_HEIGHT: f64 = 320.0;
const STICKY_GAP: f64 = 12.0;
const PROMPTER_WIDTH: f64 = 360.0;
const PROMPTER_HEIGHT: f64 = 240.0;
fn sticky_cursor_anchor(app: &AppHandle) -> Result<PhysicalPosition<i32>, String> {
    let cursor = app.cursor_position().map_err(|e| e.to_string())?;
    sticky_anchor_for_cursor(app, cursor)
}

fn sticky_anchor_for_cursor(
    app: &AppHandle,
    cursor: PhysicalPosition<f64>,
) -> Result<PhysicalPosition<i32>, String> {
    let scale = app
        .available_monitors()
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|monitor| {
            let origin = monitor.position();
            let size = monitor.size();
            cursor.x >= origin.x as f64
                && cursor.x < origin.x as f64 + size.width as f64
                && cursor.y >= origin.y as f64
                && cursor.y < origin.y as f64 + size.height as f64
        })
        .map(|monitor| monitor.scale_factor())
        .unwrap_or(1.0);
    Ok(PhysicalPosition::new(
        (cursor.x - STICKY_WIDTH * scale / 2.0).round() as i32,
        cursor.y.round() as i32,
    ))
}

fn released_cursor_position(app: &AppHandle) -> Result<PhysicalPosition<f64>, String> {
    #[cfg(target_os = "macos")]
    if let Some(native) = crate::macos_drag::take_native_drag_end() {
        let monitors = app.available_monitors().map_err(|e| e.to_string())?;
        let monitor = monitors
            .iter()
            .find(|monitor| monitor.name() == Some(&native.screen_name))
            .or_else(|| {
                monitors.iter().find(|monitor| {
                    (monitor.size().width as f64 - native.pixel_width).abs() < 2.0
                        && (monitor.size().height as f64 - native.pixel_height).abs() < 2.0
                })
            });
        if let Some(monitor) = monitor {
            let origin = monitor.position();
            return Ok(PhysicalPosition::new(
                origin.x as f64 + native.offset_x,
                origin.y as f64 + native.offset_y,
            ));
        }
    }
    app.cursor_position().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_sticky(note_id: String, at_cursor: bool, app: AppHandle) -> Result<(), String> {
    let drop_position = if at_cursor {
        Some(sticky_cursor_anchor(&app)?)
    } else {
        None
    };
    open_sticky_at_position(note_id, drop_position, app)
}

fn open_sticky_at_position(
    note_id: String,
    drop_position: Option<PhysicalPosition<i32>>,
    app: AppHandle,
) -> Result<(), String> {
    let label = format!("sticky-{}", note_id);
    if let Some(window) = app.get_webview_window(&label) {
        if let Some(position) = drop_position {
            window.set_position(position).map_err(|e| e.to_string())?;
        }
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        if drop_position.is_some() {
            let _ = window.eval("const e=document.querySelector('.sticky-shell');if(e){e.style.animation='none';void e.offsetWidth;e.style.animation=''}" );
            let delayed_window = window.clone();
            let delayed_app = app.clone();
            let delayed_position = drop_position;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(32));
                let _ = delayed_app.run_on_main_thread(move || {
                    if let Some(position) = delayed_position {
                        let _ = delayed_window.set_position(position);
                    }
                    let _ = delayed_window.show();
                    let _ = delayed_window.set_focus();
                });
            });
        }
        return Ok(());
    }

    let index = app
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("sticky-"))
        .filter(|label| !label.starts_with("sticky-drag-"))
        .count() as f64;
    let (mut x, mut y) = (24.0, 48.0 + index * (STICKY_HEIGHT + STICKY_GAP));
    if let Some(main) = app.get_webview_window("main") {
        if let Ok(Some(monitor)) = main.current_monitor() {
            let scale = monitor.scale_factor();
            let origin = monitor.position().to_logical::<f64>(scale);
            let size = monitor.size().to_logical::<f64>(scale);
            let rows = ((size.height - 72.0) / (STICKY_HEIGHT + STICKY_GAP))
                .floor()
                .max(1.0);
            let column = (index / rows).floor();
            let row = index % rows;
            x = origin.x + size.width - STICKY_WIDTH - 24.0 - column * (STICKY_WIDTH + STICKY_GAP);
            y = origin.y + 48.0 + row * (STICKY_HEIGHT + STICKY_GAP);
        }
    }
    let window = WebviewWindowBuilder::new(
        &app,
        label,
        WebviewUrl::App(format!("index.html?view=sticky&noteId={note_id}").into()),
    )
    .title("Sticky Note")
    .inner_size(STICKY_WIDTH, STICKY_HEIGHT)
    .min_inner_size(260.0, 180.0)
    .position(x, y)
    .decorations(false)
    .always_on_top(true)
    .resizable(true)
    .shadow(true)
    .visible(false)
    .prevent_overflow_with_margin(LogicalSize::new(12.0, 12.0))
    .build()
    .map_err(|e| e.to_string())?;
    if let Some(position) = drop_position {
        window.set_position(position).map_err(|e| e.to_string())?;
    }
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    if drop_position.is_some() {
        let delayed_window = window.clone();
        let delayed_app = app.clone();
        let delayed_position = drop_position;
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(32));
            let _ = delayed_app.run_on_main_thread(move || {
                if let Some(position) = delayed_position {
                    let _ = delayed_window.set_position(position);
                }
                let _ = delayed_window.show();
                let _ = delayed_window.set_focus();
            });
        });
    }
    Ok(())
}

#[tauri::command]
pub fn prepare_sticky(note_id: String, app: AppHandle) -> Result<(), String> {
    let label = format!("sticky-{note_id}");
    if app.get_webview_window(&label).is_some() {
        return Ok(());
    }
    WebviewWindowBuilder::new(
        &app,
        label,
        WebviewUrl::App(format!("index.html?view=sticky&noteId={note_id}").into()),
    )
    .title("Sticky Note")
    .inner_size(STICKY_WIDTH, STICKY_HEIGHT)
    .min_inner_size(260.0, 180.0)
    .decorations(false)
    .always_on_top(true)
    .resizable(true)
    .shadow(true)
    .visible(false)
    .prevent_overflow_with_margin(LogicalSize::new(12.0, 12.0))
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StickyDropPosition {
    x: i32,
    y: i32,
}

#[tauri::command]
pub fn capture_sticky_drop(app: AppHandle) -> Result<Option<StickyDropPosition>, String> {
    let cursor = released_cursor_position(&app)?;
    let outside_main = if let Some(main) = app.get_webview_window("main") {
        let origin = main.outer_position().map_err(|e| e.to_string())?;
        let size = main.outer_size().map_err(|e| e.to_string())?;
        cursor.x < origin.x as f64
            || cursor.x >= origin.x as f64 + size.width as f64
            || cursor.y < origin.y as f64
            || cursor.y >= origin.y as f64 + size.height as f64
    } else {
        true
    };
    if !outside_main {
        return Ok(None);
    }
    let position = sticky_anchor_for_cursor(&app, cursor)?;
    Ok(Some(StickyDropPosition {
        x: position.x,
        y: position.y,
    }))
}

#[tauri::command]
pub fn drop_sticky(note_id: String, x: i32, y: i32, app: AppHandle) -> Result<(), String> {
    open_sticky_at_position(note_id, Some(PhysicalPosition::new(x, y)), app)?;
    Ok(())
}

#[derive(Clone, Copy, Default)]
struct MacosNotchGeometry {
    safe_top: f64,
    width: f64,
}

#[cfg(target_os = "macos")]
fn pin_teleprompter_to_macos_screen(
    app: &AppHandle,
    prompter: &WebviewWindow,
    screen_name: String,
) {
    if let Ok(native_window) = prompter.ns_window() {
        let native_window = native_window as usize;
        let _ = app.run_on_main_thread(move || unsafe {
            crate::macos_drag::configure_teleprompter_window(
                native_window,
                &screen_name,
                PROMPTER_WIDTH,
            );
        });
    }
}

#[cfg(target_os = "macos")]
fn macos_notch_geometry(app: &AppHandle, screen_name: Option<String>) -> MacosNotchGeometry {
    let Some(screen_name) = screen_name else {
        return MacosNotchGeometry::default();
    };
    if crate::macos_drag::is_main_thread() {
        let value = crate::macos_drag::notch_geometry_for_screen(&screen_name);
        return MacosNotchGeometry {
            safe_top: value.safe_top,
            width: value.width,
        };
    }
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    if app
        .run_on_main_thread(move || {
            let value = crate::macos_drag::notch_geometry_for_screen(&screen_name);
            let _ = sender.send(MacosNotchGeometry {
                safe_top: value.safe_top,
                width: value.width,
            });
        })
        .is_err()
    {
        return MacosNotchGeometry::default();
    }
    receiver
        .recv_timeout(Duration::from_millis(200))
        .unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
fn macos_notch_geometry(_app: &AppHandle, _screen_name: Option<String>) -> MacosNotchGeometry {
    MacosNotchGeometry::default()
}

#[tauri::command]
pub fn open_teleprompter(
    note_id: String,
    font_size: Option<f64>,
    line_height: Option<f64>,
    window_scale: Option<f64>,
    alignment: Option<String>,
    speed: Option<f64>,
    voice_follow: Option<bool>,
    speech_locale: Option<String>,
    hover_pause: Option<bool>,
    auto_close: Option<bool>,
    window: WebviewWindow,
    app: AppHandle,
    db: State<Database>,
) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(app.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or_else(|| "No display is available".to_string())?;
    let scale = monitor.scale_factor();
    let origin = monitor.position();
    let size = monitor.size();
    let window_scale = window_scale.unwrap_or(1.0).clamp(0.8, 1.3);
    let prompter_width = PROMPTER_WIDTH * window_scale;
    let prompter_height = PROMPTER_HEIGHT * window_scale;
    let physical_width = prompter_width * scale;
    let notch = macos_notch_geometry(&app, monitor.name().cloned());
    let screen_name = monitor.name().cloned().unwrap_or_default();
    let has_notch = notch.safe_top > 0.5 && notch.width > 0.5;
    #[cfg(target_os = "macos")]
    {
        let (title, text) = crate::notes::teleprompter_content(db.inner(), &note_id)?
            .ok_or_else(|| "Note not found".to_string())?;
        if crate::macos_teleprompter::show(
            &title,
            &text,
            &screen_name,
            font_size.unwrap_or(25.0),
            line_height.unwrap_or(1.3),
            window_scale,
            match alignment.as_deref() {
                Some("center") => 1,
                Some("justify") => 2,
                _ => 0,
            },
            speed.unwrap_or(32.0),
            voice_follow.unwrap_or(false),
            speech_locale.as_deref().unwrap_or("en"),
            hover_pause.unwrap_or(true),
            auto_close.unwrap_or(true),
        )? {
            return Ok(());
        }
    }
    let position = PhysicalPosition::new(
        (origin.x as f64 + (size.width as f64 - physical_width) / 2.0).round() as i32,
        if has_notch {
            origin.y
        } else {
            (origin.y as f64 + 10.0 * scale).round() as i32
        },
    );
    let label = format!("teleprompter-{note_id}");
    if let Some(prompter) = app.get_webview_window(&label) {
        prompter
            .set_size(LogicalSize::new(prompter_width, prompter_height))
            .map_err(|e| e.to_string())?;
        if has_notch {
            prompter.set_resizable(false).map_err(|e| e.to_string())?;
        } else {
            prompter.set_position(position).map_err(|e| e.to_string())?;
        }
        let _ = prompter.eval(&format!(
            "document.documentElement.dataset.notch='{}';document.documentElement.style.setProperty('--notch-safe-top','{}px');document.documentElement.style.setProperty('--notch-width','{}px')",
            if has_notch { "true" } else { "false" },
            notch.safe_top / scale,
            notch.width / scale
        ));
        prompter.show().map_err(|e| e.to_string())?;
        prompter.set_focus().map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        if has_notch {
            pin_teleprompter_to_macos_screen(&app, &prompter, screen_name);
        }
        return Ok(());
    }
    let prompter = WebviewWindowBuilder::new(
        &app,
        label,
        WebviewUrl::App(
            format!(
                "index.html?view=teleprompter&noteId={note_id}&notch={}&safeTop={}&notchWidth={}",
                if has_notch { "1" } else { "0" },
                notch.safe_top / scale,
                notch.width / scale
            )
            .into(),
        ),
    )
    .title("Teleprompter")
    .inner_size(prompter_width, prompter_height)
    .min_inner_size(320.0, 160.0)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .resizable(!has_notch)
    .shadow(false)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    if !has_notch {
        prompter.set_position(position).map_err(|e| e.to_string())?;
    }
    prompter.show().map_err(|e| e.to_string())?;
    prompter.set_focus().map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    if has_notch {
        pin_teleprompter_to_macos_screen(&app, &prompter, screen_name);
    }
    Ok(())
}
