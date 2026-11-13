#[cfg(target_os = "macos")]
mod macos_drag;
#[cfg(target_os = "macos")]
mod macos_teleprompter;
mod notes;
mod windows;

use notes::Database;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            macos_drag::install_no_snap_back().map_err(|error| std::io::Error::other(error))?;
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            app.manage(Database::open(data_dir.join("notes.sqlite3"))?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            notes::bootstrap,
            notes::list_notes,
            notes::reorder_notes,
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
            windows::set_sticky_group_mode,
            windows::layout_sticky_group,
            windows::reconcile_sticky_group,
            windows::close_sticky_group,
            windows::prepare_sticky,
            windows::capture_sticky_drop,
            windows::drop_sticky,
            windows::open_teleprompter,
        ])
        .run(tauri::generate_context!())
        .expect("error while running notes application");
}
