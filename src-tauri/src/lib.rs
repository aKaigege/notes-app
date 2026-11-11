mod notes;

use notes::Database;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            app.manage(Database::open(data_dir.join("notes.sqlite3"))?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            notes::bootstrap,
            notes::list_notes,
            notes::get_note,
            notes::create_note,
            notes::update_note,
            notes::trash_note,
            notes::restore_note,
            notes::delete_note_permanently,
            notes::create_folder,
            notes::rename_folder,
            notes::delete_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running notes application");
}
