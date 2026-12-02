use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::notes::Database;

const STICKY_WIDTH: f64 = 260.0;
const STICKY_HEIGHT: f64 = 180.0;
const STICKY_GROUP_WIDTH: f64 = 284.0;
const STICKY_GAP: f64 = 8.0;
const PROMPTER_WIDTH: f64 = 360.0;
const PROMPTER_HEIGHT: f64 = 240.0;
static MAIN_CAPTURE_PROTECTED: AtomicBool = AtomicBool::new(false);
static STICKY_CAPTURE_PROTECTED: AtomicBool = AtomicBool::new(true);
static PROMPTER_CAPTURE_PROTECTED: AtomicBool = AtomicBool::new(true);

pub(crate) fn prompter_capture_protected() -> bool {
    PROMPTER_CAPTURE_PROTECTED.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn set_capture_protection(
    target: String,
    protected: bool,
    app: AppHandle,
) -> Result<(), String> {
    match target.as_str() {
        "main" => {
            MAIN_CAPTURE_PROTECTED.store(protected, Ordering::Relaxed);
        }
        "sticky" => {
            STICKY_CAPTURE_PROTECTED.store(protected, Ordering::Relaxed);
        }
        "prompter" => {
            PROMPTER_CAPTURE_PROTECTED.store(protected, Ordering::Relaxed);
        }
        _ => return Err("Invalid capture-protection target".into()),
    }
    for (label, window) in app.webview_windows() {
        let matches = match target.as_str() {
            "main" => label == "main",
            "sticky" => label.starts_with("sticky-"),
            "prompter" => label.starts_with("teleprompter-"),
            _ => false,
        };
        if matches {
            window.set_content_protected(protected).map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    if target == "prompter" {
        crate::macos_teleprompter::set_content_protected(protected);
    }
    Ok(())
}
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

// Keep new windows on the requested monitor. Once its slots are occupied,
// wrap around and overlap instead of drifting into another display.
fn sticky_slot(
    origin: PhysicalPosition<i32>, size: PhysicalSize<u32>, scale: f64,
    window: LogicalSize<f64>, index: usize, vertical: bool,
) -> PhysicalPosition<i32> {
    let width = size.width as f64 / scale;
    let height = size.height as f64 / scale;
    let columns = ((width - 32.0 + STICKY_GAP) / (window.width + STICKY_GAP)).floor().max(1.0) as usize;
    let rows = if vertical {
        ((height - 96.0 + STICKY_GAP) / (window.height + STICKY_GAP)).floor().max(1.0) as usize
    } else { 1 };
    let slot = index % (columns * rows);
    let x = (16.0 + (slot / rows) as f64 * (window.width + STICKY_GAP))
        .min((width - window.width).max(0.0));
    let y = (48.0 + (slot % rows) as f64 * (window.height + STICKY_GAP))
        .min((height - window.height).max(0.0));
    PhysicalPosition::new(origin.x + (x * scale).round() as i32, origin.y + (y * scale).round() as i32)
}

fn sticky_count_on_monitor(app: &AppHandle, monitor: &tauri::Monitor, groups: bool) -> usize {
    let origin = monitor.position();
    let size = monitor.size();
    app.webview_windows().into_iter().filter(|(label, window)| {
        let matches = if groups { label.starts_with("sticky-group-") }
            else { label.starts_with("sticky-") && !label.starts_with("sticky-group-") && !label.starts_with("sticky-drag-") };
        matches && window.outer_position().is_ok_and(|p| {
            p.x >= origin.x && p.y >= origin.y
                && (p.x as i64) < origin.x as i64 + size.width as i64
                && (p.y as i64) < origin.y as i64 + size.height as i64
        })
    }).count()
}

#[tauri::command]
pub fn open_sticky_group(
    folder_id: String,
    _note_ids: Vec<String>,
    app: AppHandle,
) -> Result<(), String> {
    let group_label = format!("sticky-group-{folder_id}");
    // Locate the existing folder first, even if Notes has since moved screens.
    if let Some(group) = app.get_webview_window(&group_label) {
        group.show().map_err(|e| e.to_string())?;
        group.unminimize().map_err(|e| e.to_string())?;
        group.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }
    let main = app.get_webview_window("main").ok_or("Main window not found")?;
    let monitor = main.current_monitor().map_err(|e| e.to_string())?.ok_or("Monitor not found")?;
    let scale = monitor.scale_factor();
    let group_height = (monitor.size().height as f64 / scale - 64.0).max(180.0);
    let position = sticky_slot(*monitor.position(), *monitor.size(), scale,
        LogicalSize::new(STICKY_GROUP_WIDTH, group_height), sticky_count_on_monitor(&app, &monitor, true), false);
    let group =
        WebviewWindowBuilder::new(
            &app,
            &group_label,
            WebviewUrl::App(format!("index.html?view=sticky-group&folderId={folder_id}").into()),
        )
        .title("Sticky Group")
        .accept_first_mouse(true)
        .inner_size(STICKY_GROUP_WIDTH, group_height)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .content_protected(STICKY_CAPTURE_PROTECTED.load(Ordering::Relaxed))
        .always_on_top(false)
        .resizable(false)
        .shadow(true)
        .build()
        .map_err(|e| e.to_string())?;
    group.set_position(position).map_err(|e| e.to_string())?;
    group.show().map_err(|e| e.to_string())?;
    group.set_focus().map_err(|e| e.to_string())?;

    Ok(())
}

// Only the calling group can resize itself. Transparent space must not cover
// windows beneath a short or collapsed group.
#[tauri::command]
pub fn resize_sticky_group(height: f64, window: WebviewWindow) -> Result<(), String> {
    if !window.label().starts_with("sticky-group-") || !height.is_finite() {
        return Err("Invalid sticky group size".into());
    }
    let monitor = window.current_monitor().map_err(|e| e.to_string())?
        .ok_or("Monitor not found")?;
    let max_height = (monitor.size().height as f64 / monitor.scale_factor() - 64.0).max(44.0);
    window.set_size(LogicalSize::new(STICKY_GROUP_WIDTH, height.clamp(44.0, max_height)))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn layout_sticky_group(
    folder_id: String,
    note_ids: Vec<String>,
    scroll_offset: f64,
    mini: bool,
    app: AppHandle,
) -> Result<(), String> {
    let group = app
        .get_webview_window(&format!("sticky-group-{folder_id}"))
        .ok_or("Sticky group not found")?;
    let origin = group.outer_position().map_err(|e| e.to_string())?;
    let size = group.outer_size().map_err(|e| e.to_string())?;
    let scale = group.scale_factor().map_err(|e| e.to_string())?;
    let spacing = if mini { 44.0 + STICKY_GAP } else { STICKY_HEIGHT + STICKY_GAP };
    for (index, note_id) in note_ids.into_iter().enumerate() {
        if let Some(window) = app.get_webview_window(&format!("sticky-{note_id}")) {
            let logical_y = 50.0 + index as f64 * spacing - scroll_offset;
            let sticky_height = if mini { 44.0 } else { STICKY_HEIGHT };
            let visible = logical_y >= 44.0
                && logical_y + sticky_height <= size.height as f64 / scale;
            if visible {
                window.set_position(PhysicalPosition::new(
                    origin.x + (((STICKY_GROUP_WIDTH - STICKY_WIDTH) / 2.0) * scale).round() as i32,
                    origin.y + (logical_y * scale).round() as i32,
                )).map_err(|e| e.to_string())?;
                if !window.is_visible().map_err(|e| e.to_string())? {
                    window.show().map_err(|e| e.to_string())?;
                }
            } else {
                window.hide().map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn reconcile_sticky_group(
    note_id: String,
    current_group: Option<String>,
    app: AppHandle,
) -> Result<Option<String>, String> {
    let sticky = app
        .get_webview_window(&format!("sticky-{note_id}"))
        .ok_or("Sticky not found")?;
    let position = sticky.outer_position().map_err(|e| e.to_string())?;
    let size = sticky.outer_size().map_err(|e| e.to_string())?;
    let center_x = position.x + size.width as i32 / 2;
    let center_y = position.y + 22;
    let target = app.webview_windows().into_iter().find_map(|(label, group)| {
        if !label.starts_with("sticky-group-") { return None; }
        let p = group.outer_position().ok()?;
        let s = group.outer_size().ok()?;
        (center_x >= p.x && center_x < p.x + s.width as i32
            && center_y >= p.y && center_y < p.y + s.height as i32)
            .then(|| label.trim_start_matches("sticky-group-").to_string())
    });
    if target != current_group {
        let script = if let Some(group) = &target {
            format!("localStorage.setItem('sticky.group.{note_id}','{group}')")
        } else {
            format!("localStorage.removeItem('sticky.group.{note_id}')")
        };
        sticky.eval(&script).map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        {
            if let Ok(child) = sticky.ns_window() {
                let child = child as usize;
                if let Some(previous) = &current_group {
                    if let Some(parent) = app.get_webview_window(&format!("sticky-group-{previous}")) {
                        if let Ok(parent) = parent.ns_window() {
                            let parent = parent as usize;
                            let _ = app.run_on_main_thread(move || unsafe {
                                crate::macos_drag::detach_child_window(parent, child);
                            });
                        }
                    }
                }
                if let Some(next) = &target {
                    if let Some(parent) = app.get_webview_window(&format!("sticky-group-{next}")) {
                        if let Ok(parent) = parent.ns_window() {
                            let parent = parent as usize;
                            let _ = app.run_on_main_thread(move || unsafe {
                                crate::macos_drag::attach_child_window(parent, child);
                            });
                        }
                    }
                }
            }
        }
    }
    Ok(target)
}

#[tauri::command]
pub fn close_sticky_group(
    folder_id: String,
    note_ids: Vec<String>,
    app: AppHandle,
) -> Result<(), String> {
    for note_id in note_ids {
        if let Some(window) = app.get_webview_window(&format!("sticky-{note_id}")) {
            window.close().map_err(|e| e.to_string())?;
        }
    }
    if let Some(group) = app.get_webview_window(&format!("sticky-group-{folder_id}")) {
        group.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_sticky_group_mode(
    folder_id: String,
    note_ids: Vec<String>,
    mode: String,
    app: AppHandle,
) -> Result<(), String> {
    if !matches!(mode.as_str(), "mini" | "expanded" | "collapse" | "show") {
        return Err("Invalid sticky group mode".into());
    }
    let group = app.get_webview_window(&format!("sticky-group-{folder_id}"));
    let (group_position, scale) = if let Some(group) = &group {
        let scale = group.scale_factor().map_err(|e| e.to_string())?;
        (Some(group.outer_position().map_err(|e| e.to_string())?), scale)
    } else {
        (None, 1.0)
    };
    for (index, note_id) in note_ids.into_iter().enumerate() {
        if let Some(window) = app.get_webview_window(&format!("sticky-{note_id}")) {
            match mode.as_str() {
                "collapse" => window.hide().map_err(|e| e.to_string())?,
                "show" => window.show().map_err(|e| e.to_string())?,
                _ => window
                    .eval(&format!(
                        "window.dispatchEvent(new CustomEvent('sticky-group-mode',{{detail:'{}'}}))",
                        mode
                    ))
                    .map_err(|e| e.to_string())?,
            }
            if let Some(origin) = group_position {
                if mode == "mini" || mode == "expanded" {
                    let spacing = if mode == "mini" { 44.0 + STICKY_GAP } else { STICKY_HEIGHT + STICKY_GAP };
                    window
                        .set_position(PhysicalPosition::new(
                            origin.x + (((STICKY_GROUP_WIDTH - STICKY_WIDTH) / 2.0) * scale).round() as i32,
                            origin.y + ((50.0 + index as f64 * spacing) * scale).round() as i32,
                        ))
                        .map_err(|e| e.to_string())?;
                }
            }
        }
    }
    Ok(())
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
        window.unminimize().map_err(|e| e.to_string())?;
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

    let main = app.get_webview_window("main").ok_or("Main window not found")?;
    let monitor = main.current_monitor().map_err(|e| e.to_string())?.ok_or("Monitor not found")?;
    let position = drop_position.unwrap_or_else(|| sticky_slot(
        *monitor.position(), *monitor.size(), monitor.scale_factor(),
        LogicalSize::new(STICKY_WIDTH, STICKY_HEIGHT), sticky_count_on_monitor(&app, &monitor, false), true,
    ));
    let window = WebviewWindowBuilder::new(
        &app,
        label,
        WebviewUrl::App(format!("index.html?view=sticky&noteId={note_id}").into()),
    )
    .title("Sticky Note")
    .accept_first_mouse(true)
    .inner_size(STICKY_WIDTH, STICKY_HEIGHT)
    .min_inner_size(220.0, 140.0)
    .decorations(false)
    .transparent(true)
    .content_protected(STICKY_CAPTURE_PROTECTED.load(Ordering::Relaxed))
    .always_on_top(false)
    .resizable(true)
    .shadow(true)
    .visible(false)
    .prevent_overflow_with_margin(LogicalSize::new(12.0, 12.0))
    .build()
    .map_err(|e| e.to_string())?;
    window.set_position(position).map_err(|e| e.to_string())?;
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
    .accept_first_mouse(true)
    .inner_size(STICKY_WIDTH, STICKY_HEIGHT)
    .min_inner_size(220.0, 140.0)
    .decorations(false)
    .transparent(true)
    .content_protected(STICKY_CAPTURE_PROTECTED.load(Ordering::Relaxed))
    .always_on_top(false)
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
    opacity: Option<f64>,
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
            opacity.unwrap_or(0.86).clamp(0.55, 1.0),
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
            PROMPTER_CAPTURE_PROTECTED.load(Ordering::Relaxed),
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
    .content_protected(PROMPTER_CAPTURE_PROTECTED.load(Ordering::Relaxed))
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

const CAPTION_DEFAULT_WIDTH: f64 = 560.0;
const CAPTION_DEFAULT_HEIGHT: f64 = 72.0;
const CAPTION_MIN_WIDTH: f64 = 260.0;
const CAPTION_MIN_HEIGHT: f64 = 56.0;

fn caption_window_size(
    initial_size: Option<(f64, f64)>,
    monitor_logical_width: f64,
    monitor_logical_height: f64,
) -> (f64, f64) {
    let max_width = monitor_logical_width.max(CAPTION_MIN_WIDTH);
    let max_height = (monitor_logical_height * 0.6).max(CAPTION_MIN_HEIGHT);
    let (desired_width, desired_height) =
        initial_size.unwrap_or((CAPTION_DEFAULT_WIDTH, CAPTION_DEFAULT_HEIGHT));
    (
        desired_width.clamp(CAPTION_MIN_WIDTH, max_width),
        desired_height.clamp(CAPTION_MIN_HEIGHT, max_height),
    )
}

pub(crate) fn open_interview_overlay(
    app: &AppHandle,
    source: &WebviewWindow,
    view: crate::interview_overlays::Overlay,
    initial_size: Option<(f64, f64)>,
) -> Result<WebviewWindow, String> {
    use crate::interview_overlays::Overlay;
    let monitor = source
        .current_monitor()
        .map_err(|error| error.to_string())?
        .or(app.primary_monitor().map_err(|error| error.to_string())?)
        .ok_or("No display is available")?;
    let scale = monitor.scale_factor();
    let logical_width = f64::from(monitor.size().width) / scale;
    let logical_height = f64::from(monitor.size().height) / scale;
    let (width, height) = match view {
        Overlay::Caption => caption_window_size(initial_size, logical_width, logical_height),
        Overlay::Choices => (288.0_f64.min(logical_width), 376.0),
        Overlay::Script => (440.0_f64.min(logical_width), 220.0),
    };
    let origin = monitor.position();
    let safe_top = macos_notch_geometry(app, monitor.name().cloned()).safe_top;
    let top = safe_top.max(28.0 * scale) + 6.0 * scale;
    let x = origin.x + ((f64::from(monitor.size().width) - width * scale) / 2.0).round() as i32;
    let y = if view == Overlay::Caption {
        origin.y + top.round() as i32
    } else {
        let gap = (10.0 * scale).round() as i32;
        app.get_webview_window(&Overlay::Caption.label())
            .filter(|caption| caption.is_visible().unwrap_or(false))
            .and_then(|caption| Some((caption.outer_position().ok()?, caption.outer_size().ok()?)))
            .filter(|(position, size)| {
                position.x < x + (width * scale).round() as i32
                    && position.x + size.width as i32 > x
                    && position.y >= origin.y
                    && position.y < origin.y + (top + 80.0 * scale).round() as i32
            })
            .map_or(origin.y + top.round() as i32, |(position, size)| position.y + size.height as i32 + gap)
    };
    let position = PhysicalPosition::new(x, y);
    let mut builder = WebviewWindowBuilder::new(
        app, view.label(), WebviewUrl::App(format!("index.html?view=interview-overlay&kind={}", view.name()).into()),
    ).title(match view { Overlay::Caption => "Live Captions", Overlay::Choices => "Interview Answers", Overlay::Script => "Interview Teleprompter" })
        .accept_first_mouse(true)
        .inner_size(width, height)
        .decorations(false)
        .transparent(true)
        .resizable(view == Overlay::Caption)
        .shadow(false)
        .always_on_top(true)
        .focused(false)
        .content_protected(PROMPTER_CAPTURE_PROTECTED.load(Ordering::Relaxed))
        .visible(false);
    if view == Overlay::Caption {
        builder = builder.min_inner_size(CAPTION_MIN_WIDTH, CAPTION_MIN_HEIGHT);
    }
    let window = builder.build().map_err(|error| error.to_string())?;
    window.set_position(position).map_err(|error| error.to_string())?;
    Ok(window)
}

#[cfg(test)]
mod placement_tests {
    use super::*;
    #[test]
    fn folders_wrap_on_the_same_monitor() {
        let origin = PhysicalPosition::new(-1920, 0);
        let size = PhysicalSize::new(1920, 1080);
        let window = LogicalSize::new(284.0, 1016.0);
        let first = sticky_slot(origin, size, 1.0, window, 0, false);
        assert_eq!(sticky_slot(origin, size, 1.0, window, 6, false), first);
        for index in 0..100 {
            let p = sticky_slot(origin, size, 1.0, window, index, false);
            assert!(p.x >= -1920 && p.x + 284 <= 0);
            assert!(p.y >= 0 && p.y + 1016 <= 1080);
        }
    }
    #[test]
    fn mixed_dpi_uses_the_target_monitors_physical_origin() {
        let p = sticky_slot(PhysicalPosition::new(1920, -600), PhysicalSize::new(3024, 1964),
            2.0, LogicalSize::new(284.0, 918.0), 1, false);
        assert_eq!(p, PhysicalPosition::new(2536, -504));
    }
    #[test]
    fn standalone_notes_wrap_and_small_screens_remain_reachable() {
        let origin = PhysicalPosition::new(0, 0);
        let size = PhysicalSize::new(800, 600);
        let window = LogicalSize::new(260.0, 180.0);
        assert_eq!(sticky_slot(origin, size, 1.0, window, 0, true),
            sticky_slot(origin, size, 1.0, window, 4, true));
        assert_eq!(sticky_slot(origin, PhysicalSize::new(200, 120), 1.0, window, 100, true), origin);
    }
    #[test]
    fn caption_window_size_respects_minimums_and_monitor_bounds() {
        assert_eq!(caption_window_size(None, 1440.0, 900.0), (560.0, 72.0));
        assert_eq!(caption_window_size(Some((120.0, 20.0)), 1440.0, 900.0), (260.0, 56.0));
        assert_eq!(caption_window_size(Some((900.0, 800.0)), 800.0, 600.0), (800.0, 360.0));
    }
}
