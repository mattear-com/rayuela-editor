// Rayuela Editor Desktop - lib.rs
// Tauri application library

use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, State, Wry};

struct AppState(Mutex<Option<String>>);

/// Holds the native "Open Recent" submenu and the paths backing its items, so a
/// menu click can be resolved back to the on-disk path it represents. The recent
/// list itself is owned by the frontend (localStorage); it pushes updates here
/// via `set_recent_files`, which rebuilds the submenu.
struct RecentMenu {
    submenu: Mutex<Option<Submenu<Wry>>>,
    paths: Mutex<Vec<String>>,
}

#[tauri::command]
fn check_startup_file(state: State<AppState>) -> Option<String> {
    let mut pending = state.0.lock().unwrap();
    pending.take()
}

/// Rebuild the native "Open Recent" submenu from the frontend's recent list.
/// Paths are most-recent-first. Item ids are `recent:<index>` so the menu-event
/// handler can map a click back to a path.
#[tauri::command]
fn set_recent_files(
    app: AppHandle,
    recent: State<RecentMenu>,
    paths: Vec<String>,
) -> Result<(), String> {
    let guard = recent.submenu.lock().unwrap();
    let submenu = match guard.as_ref() {
        Some(s) => s,
        None => return Ok(()), // menu not built (e.g. headless/test) — nothing to do
    };

    // Clear existing items.
    let existing = submenu.items().map_err(|e| e.to_string())?;
    for item in existing {
        submenu.remove(&item).map_err(|e| e.to_string())?;
    }

    if paths.is_empty() {
        let none = MenuItem::with_id(&app, "recent-none", "No Recent Files", false, None::<&str>)
            .map_err(|e| e.to_string())?;
        submenu.append(&none).map_err(|e| e.to_string())?;
    } else {
        for (i, path) in paths.iter().enumerate() {
            let label = std::path::Path::new(path)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| path.clone());
            let item = MenuItem::with_id(&app, format!("recent:{i}"), label, true, None::<&str>)
                .map_err(|e| e.to_string())?;
            submenu.append(&item).map_err(|e| e.to_string())?;
        }
        let sep = PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?;
        submenu.append(&sep).map_err(|e| e.to_string())?;
        let clear = MenuItem::with_id(&app, "recent-clear", "Clear Menu", true, None::<&str>)
            .map_err(|e| e.to_string())?;
        submenu.append(&clear).map_err(|e| e.to_string())?;
    }

    *recent.paths.lock().unwrap() = paths;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState(Mutex::new(None)))
        .manage(RecentMenu {
            submenu: Mutex::new(None),
            paths: Mutex::new(Vec::new()),
        })
        .invoke_handler(tauri::generate_handler![
            check_startup_file,
            set_recent_files
        ])
        .on_menu_event(|app, event| {
            let id = event.id().0.as_str();
            if id == "open" {
                let _ = app.emit("menu-open", ());
            } else if id == "recent-clear" {
                let _ = app.emit("menu-clear-recent", ());
            } else if let Some(idx) = id.strip_prefix("recent:") {
                if let Ok(i) = idx.parse::<usize>() {
                    let path = app.state::<RecentMenu>().paths.lock().unwrap().get(i).cloned();
                    if let Some(p) = path {
                        let _ = app.emit("menu-open-recent", p);
                    }
                }
            }
        })
        .setup(|app| {
            // Only open devtools in debug builds
            #[cfg(debug_assertions)]
            {
                let window = app.get_webview_window("main").unwrap();
                window.open_devtools();
            }

            // Build a File menu with Open + a dynamic "Open Recent" submenu,
            // inserted into the platform default menu (keeps Edit/Window/etc).
            let handle = app.handle().clone();
            let open_item = MenuItem::with_id(&handle, "open", "Open…", true, Some("CmdOrCtrl+O"))?;
            let open_recent = SubmenuBuilder::new(&handle, "Open Recent")
                .item(&MenuItem::with_id(
                    &handle,
                    "recent-none",
                    "No Recent Files",
                    false,
                    None::<&str>,
                )?)
                .build()?;
            let file_menu = SubmenuBuilder::new(&handle, "File")
                .item(&open_item)
                .item(&open_recent)
                .build()?;

            let menu = Menu::default(&handle)?;
            menu.insert(&file_menu, 1)?;
            handle.set_menu(menu)?;

            *handle.state::<RecentMenu>().submenu.lock().unwrap() = Some(open_recent);

            // Check for file arguments (Open with...) on startup
            let args: Vec<String> = std::env::args().collect();
            if args.len() > 1 {
                let possible_file = &args[1];
                // basic heuristic check, or you can check file extension if strict
                if possible_file.to_lowercase().ends_with(".ray") {
                    // Store/Queue the file for the frontend to pick up when ready
                    *app.state::<AppState>().0.lock().unwrap() = Some(possible_file.clone());
                }
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                for url in urls {
                    log::info!("File opened via OS event: {}", url);
                    let file_path = if let Ok(path_buf) = url.to_file_path() {
                        path_buf.to_string_lossy().to_string()
                    } else {
                        url.path().to_string()
                    };

                    // Queue for cold-start retrieval (the webview may not be
                    // listening yet when launched by the file), then emit for
                    // the warm case. The JS side dedupes the two.
                    if file_path.to_lowercase().ends_with(".ray") {
                        *app_handle.state::<AppState>().0.lock().unwrap() = Some(file_path.clone());
                    }
                    let _ = app_handle.emit("open-project-file", file_path);
                }
            }
        });
}
