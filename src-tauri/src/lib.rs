#[cfg(target_os = "macos")]
mod macos_drag;
#[cfg(target_os = "macos")]
mod macos_teleprompter;
mod notes;
mod metadata;
mod ai;
mod ai_models;
mod semantic;
mod interview;
mod live_interview;
mod interview_overlays;
#[cfg(target_os = "macos")]
mod google_speech;
mod windows;

use notes::Database;
use tauri::{Emitter, Manager};

#[cfg(target_os = "macos")]
fn build_macos_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, MenuBuilder, MenuItem, SubmenuBuilder};

    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
    let new_note = MenuItem::with_id(app, "new_note", "New Note", true, Some("CmdOrCtrl+N"))?;
    let new_sticky = MenuItem::with_id(app, "new_sticky", "New Sticky", true, Some("CmdOrCtrl+Shift+N"))?;
    let new_folder = MenuItem::with_id(app, "new_folder", "New Folder…", true, None::<&str>)?;
    let find = MenuItem::with_id(app, "find", "Find…", true, Some("CmdOrCtrl+F"))?;
    let show_main = MenuItem::with_id(app, "show_main", "Show Cuepin", true, Some("CmdOrCtrl+0"))?;
    let open_sticky = MenuItem::with_id(app, "open_sticky", "Open Note as Sticky", true, Some("CmdOrCtrl+Shift+S"))?;
    let open_prompter = MenuItem::with_id(app, "open_prompter", "Start Teleprompter", true, Some("CmdOrCtrl+Shift+P"))?;
    let pin_note = MenuItem::with_id(app, "pin_note", "Pin / Unpin Note", true, Some("CmdOrCtrl+Shift+L"))?;
    let trash_note = MenuItem::with_id(app, "trash_note", "Move Note to Recently Deleted", true, Some("CmdOrCtrl+Delete"))?;
    let bold = MenuItem::with_id(app, "format_bold", "Bold", true, Some("CmdOrCtrl+B"))?;
    let italic = MenuItem::with_id(app, "format_italic", "Italic", true, Some("CmdOrCtrl+I"))?;
    let bullet_list = MenuItem::with_id(app, "format_bullet_list", "Bulleted List", true, Some("CmdOrCtrl+Shift+8"))?;
    let ordered_list = MenuItem::with_id(app, "format_ordered_list", "Numbered List", true, Some("CmdOrCtrl+Shift+7"))?;
    let checklist = MenuItem::with_id(app, "format_checklist", "Checklist", true, Some("CmdOrCtrl+Shift+9"))?;
    let add_link = MenuItem::with_id(app, "format_link", "Add Link…", true, Some("CmdOrCtrl+K"))?;
    let screen_names = macos_drag::native_screen_names();
    let mut move_to_display_menu = SubmenuBuilder::new(app, "Move to Display");
    for (index, screen_name) in screen_names.iter().enumerate() {
        let mut label = screen_name.clone();
        if index == 0 {
            label.push_str(" (Main)");
        }
        let item = MenuItem::with_id(
            app,
            format!("move_to_display_{index}"),
            label,
            true,
            None::<&str>,
        )?;
        move_to_display_menu = move_to_display_menu.item(&item);
    }
    let move_to_display_menu = move_to_display_menu.build()?;
    let app_menu = SubmenuBuilder::new(app, "Cuepin")
        .about(Some(AboutMetadata {
            name: Some("Cuepin".into()),
            version: Some(app.package_info().version.to_string()),
            comments: Some("Write it. Pin it. Say it.".into()),
            ..Default::default()
        }))
        .separator()
        .item(&settings)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file_menu = SubmenuBuilder::new(app, "File")
        .item(&new_note)
        .item(&new_sticky)
        .item(&new_folder)
        .separator()
        .item(&show_main)
        .separator()
        .item(&open_sticky)
        .item(&open_prompter)
        .separator()
        .item(&pin_note)
        .item(&trash_note)
        .separator()
        .close_window()
        .build()?;
    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&find)
        .build()?;
    let format_menu = SubmenuBuilder::new(app, "Format")
        .item(&bold)
        .item(&italic)
        .separator()
        .item(&bullet_list)
        .item(&ordered_list)
        .item(&checklist)
        .separator()
        .item(&add_link)
        .build()?;
    let view_menu = SubmenuBuilder::new(app, "View").fullscreen().build()?;
    let window_menu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .item(&move_to_display_menu)
        .separator()
        .bring_all_to_front()
        .build()?;
    MenuBuilder::new(app)
        .items(&[&app_menu, &file_menu, &edit_menu, &format_menu, &view_menu, &window_menu])
        .build()
}

#[cfg(target_os = "macos")]
fn restore_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    let window = match app.get_webview_window("main") {
        Some(window) => window,
        None => {
            // Stickies may keep the process alive after the Notes window was
            // destroyed. Dock reopening must also handle that lifecycle state.
            let config = app.config().app.windows.iter().find(|config| config.label == "main")
                .ok_or("Notes window configuration is missing")?;
            tauri::WebviewWindowBuilder::from_config(app, config)
                .map_err(|error| error.to_string())?
                .build().map_err(|error| error.to_string())?
        }
    };
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
fn show_main_window(app: &tauri::AppHandle) {
    if let Err(error) = restore_main_window(app) {
        eprintln!("Unable to restore the Notes window: {error}");
    }
}

#[cfg(target_os = "macos")]
fn handle_macos_menu(app: &tauri::AppHandle, event: tauri::menu::MenuEvent) {
    if let Some(index) = event.id().0.strip_prefix("move_to_display_")
        .and_then(|value| value.parse::<usize>().ok())
    {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unmaximize();
            if let Ok(native_window) = window.ns_window() {
                unsafe {
                    macos_drag::move_window_to_native_screen(native_window as usize, index);
                }
            }
            let _ = window.show();
            let _ = window.set_focus();
        }
        return;
    }
    match event.id().0.as_str() {
        "new_note" | "new_folder" | "find" | "settings" | "open_sticky"
        | "open_prompter" | "pin_note" | "trash_note" | "format_bold"
        | "format_italic" | "format_bullet_list" | "format_ordered_list"
        | "format_checklist" | "format_link" => {
            show_main_window(app);
            let event_name = match event.id().0.as_str() {
                "new_note" => "menu:new-note",
                "new_folder" => "menu:new-folder",
                "find" => "menu:find",
                "settings" => "menu:settings",
                "open_sticky" => "menu:open-sticky",
                "open_prompter" => "menu:open-prompter",
                "pin_note" => "menu:pin-note",
                "trash_note" => "menu:trash-note",
                command => {
                    let _ = app.emit_to("main", "menu:format", command.trim_start_matches("format_"));
                    return;
                }
            };
            let _ = app.emit_to("main", event_name, ());
        }
        "new_sticky" => { let _ = app.emit_to("main", "menu:new-sticky", ()); }
        "show_main" => {
            show_main_window(app);
        }
        _ => {}
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    // Closing Notes hides it; Cmd+Q still quits the application.
                    // Keep its editor alive while independent Stickies remain open.
                    api.prevent_close();
                    if let Err(error) = window.hide() {
                        eprintln!("Unable to hide the Notes window: {error}");
                    }
                }
            }
            if window.label() == interview_overlays::Overlay::Caption.label() {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let app = window.app_handle().clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = interview_overlays::stop_from_caption(&app).await;
                    });
                }
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                macos_drag::install_no_snap_back().map_err(|error| std::io::Error::other(error))?;
                app.set_menu(build_macos_menu(app.handle())?)?;
                app.on_menu_event(handle_macos_menu);
            }
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            app.manage(Database::open(data_dir.join("notes.sqlite3"))?);
            app.manage(ai::AIState::default());
            app.manage(semantic::SemanticState::default());
            app.manage(interview_overlays::InterviewOverlays::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ai_models::list_ai_models,
            semantic::get_semantic_index_status,
            semantic::rebuild_semantic_index,
            semantic::cancel_semantic_index,
            semantic::search_semantic_index,
            semantic::search_semantic_index_detailed,
            interview::analyze_interview_turn,
            interview_overlays::present_interview_overlay,
            interview_overlays::get_interview_overlay,
            interview_overlays::choose_interview_answer,
            interview_overlays::close_live_caption,
            interview_overlays::cancel_live_interview_from_overlay,
            interview_overlays::open_gemini_teleprompter,
            interview_overlays::present_live_teleprompter,
            live_interview::get_live_interview_setup,
            live_interview::get_live_interview_project_id,
            live_interview::save_live_interview_project_id,
            live_interview::remove_live_interview_project_id,
            live_interview::start_live_interview_capture,
            live_interview::stop_live_interview_capture,
            live_interview::match_live_interview,
            live_interview::stream_live_interview_answer,
            live_interview::cancel_live_interview_answer,
            ai::get_ai_settings,
            ai::save_ai_settings,
            ai::remove_ai_key,
            ai::generate_note_metadata,
            notes::bootstrap,
            metadata::get_note_metadata,
            metadata::update_note_metadata,
            notes::list_notes,
            notes::reorder_notes,
            notes::reorder_folders,
            notes::get_note,
            notes::create_note,
            notes::update_note,
            notes::trash_note,
            notes::restore_note,
            notes::delete_note_permanently,
            notes::create_folder,
            notes::rename_folder,
            notes::delete_folder,
            windows::open_sticky,
            windows::open_sticky_group,
            windows::resize_sticky_group,
            windows::set_sticky_group_mode,
            windows::layout_sticky_group,
            windows::reconcile_sticky_group,
            windows::close_sticky_group,
            windows::prepare_sticky,
            windows::capture_sticky_drop,
            windows::drop_sticky,
            windows::open_teleprompter,
            windows::set_capture_protection,
        ])
        .build(tauri::generate_context!())
        .expect("error while building notes application")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                // has_visible_windows includes Stickies, so it must not gate restoration.
                show_main_window(_app);
            }
        });
}
