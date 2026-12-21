mod mcp;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager};

const LEGACY_FILE: &str = "note.md";
const NOTES_DIR: &str = "notes";

#[derive(Serialize)]
struct NoteMeta {
    id: String,
    title: String,
    preview: String,
    /// Full text, lowercased — used only for client-side search matching.
    body: String,
    modified: u64,
}

fn app_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

pub(crate) fn notes_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join(NOTES_DIR))
}

/// Resolve `notes/{id}.md`, rejecting anything that isn't a plain alphanumeric id
/// (ids are generated as digit strings, so this also blocks path traversal —
/// including for ids arriving from MCP clients).
pub(crate) fn note_file(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("invalid note id".into());
    }
    Ok(notes_dir(app)?.join(format!("{id}.md")))
}

pub(crate) fn new_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    nanos.to_string()
}

pub(crate) fn modified_millis(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// First non-empty line becomes the title (Markdown heading marks stripped);
/// the following text becomes a short preview.
pub(crate) fn derive(content: &str) -> (String, String) {
    let mut lines = content
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty());

    let title = lines
        .next()
        .unwrap_or("")
        .trim_start_matches('#')
        .trim()
        .to_string();
    let title = if title.is_empty() {
        "Untitled note".to_string()
    } else {
        title
    };

    let preview: String = lines.collect::<Vec<_>>().join(" ");
    let preview: String = preview.chars().take(140).collect();
    (title, preview)
}

/// Strip characters that can't appear in a filename, so an exported note keeps a
/// readable name derived from its title without breaking on `/`, `:`, etc.
fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "note".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Append ` (1)`, ` (2)`, … until the path is free, so exporting twice never
/// silently overwrites a previous export.
fn unique_path(path: PathBuf) -> PathBuf {
    if !path.exists() {
        return path;
    }
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note")
        .to_string();
    let ext = path.extension().and_then(|s| s.to_str()).map(str::to_string);
    let parent = path.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut i = 1;
    loop {
        let name = match &ext {
            Some(e) => format!("{stem} ({i}).{e}"),
            None => format!("{stem} ({i})"),
        };
        let candidate = parent.join(name);
        if !candidate.exists() {
            return candidate;
        }
        i += 1;
    }
}

/// One-time move of the old single `note.md` into `notes/` so upgrades keep data.
pub(crate) fn migrate_legacy(app: &AppHandle) -> Result<(), String> {
    let legacy = app_dir(app)?.join(LEGACY_FILE);
    if !legacy.exists() {
        return Ok(());
    }
    let content = fs::read_to_string(&legacy).unwrap_or_default();
    let dir = notes_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !content.trim().is_empty() {
        let path = dir.join(format!("{}.md", new_id()));
        fs::write(&path, &content).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_file(&legacy);
    Ok(())
}

#[tauri::command]
fn list_notes(app: AppHandle) -> Result<Vec<NoteMeta>, String> {
    migrate_legacy(&app)?;
    let dir = notes_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut notes = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let id = match path.file_stem().and_then(|s| s.to_str()) {
            Some(s) => s.to_string(),
            None => continue,
        };
        let content = fs::read_to_string(&path).unwrap_or_default();
        let (title, preview) = derive(&content);
        notes.push(NoteMeta {
            id,
            title,
            preview,
            body: content.to_lowercase(),
            modified: modified_millis(&path),
        });
    }
    notes.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(notes)
}

#[tauri::command]
fn read_note(app: AppHandle, id: String) -> Result<String, String> {
    let path = note_file(&app, &id)?;
    Ok(fs::read_to_string(path).unwrap_or_default())
}

#[tauri::command]
fn write_note(app: AppHandle, id: String, content: String) -> Result<(), String> {
    let path = note_file(&app, &id)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_note(app: AppHandle) -> Result<String, String> {
    let dir = notes_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let id = new_id();
    fs::write(dir.join(format!("{id}.md")), "").map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
fn delete_note(app: AppHandle, id: String) -> Result<(), String> {
    let path = note_file(&app, &id)?;
    let _ = fs::remove_file(path);
    Ok(())
}

/// Write a copy of the note into the user's Downloads folder as `{title}.md` and
/// reveal it in Finder. Returns the exported path. The frontend flushes the
/// pending save before calling this, so the on-disk note is current.
#[tauri::command]
fn export_note(app: AppHandle, id: String) -> Result<String, String> {
    let src = note_file(&app, &id)?;
    let content = fs::read_to_string(&src).map_err(|e| e.to_string())?;
    let (title, _) = derive(&content);

    let downloads = app.path().download_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&downloads).map_err(|e| e.to_string())?;
    let dest = unique_path(downloads.join(format!("{}.md", sanitize_filename(&title))));
    fs::write(&dest, &content).map_err(|e| e.to_string())?;

    #[cfg(target_os = "macos")]
    {
        // Reveal (not open) so the user sees where it landed without launching an editor.
        let _ = std::process::Command::new("open").arg("-R").arg(&dest).spawn();
    }

    Ok(dest.to_string_lossy().into_owned())
}

/// Open a web/mail link from a rendered note in the default browser/mail app.
/// Restricted to http(s)/mailto so a note can't smuggle a local path or a flag
/// (the scheme check guarantees the argument can't start with `-`) into `open`.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let allowed = url.starts_with("http://")
        || url.starts_with("https://")
        || url.starts_with("mailto:");
    if !allowed {
        return Err("unsupported url scheme".into());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// (Re-)apply the panel's window level and Spaces behavior. macOS silently drops
/// `CanJoinAllSpaces` from a long-lived panel — Spaces created after the panel was
/// configured (every new fullscreen app is one) aren't joined, and sleep/display
/// changes can strip it too — which pins the note to the Desktop Space. So this
/// runs before every show, not just once at setup.
#[cfg(target_os = "macos")]
// `set_collection_behaviour` takes cocoa's `NSWindowCollectionBehavior`, which the
// crate marks deprecated but still requires — scope the allow to this fn only.
#[allow(deprecated)]
fn apply_panel_spaces_behaviour(panel: &tauri_nspanel::Panel) {
    use tauri_nspanel::cocoa::appkit::NSWindowCollectionBehavior;

    // NSMainMenuWindowLevel (24) as a literal, avoiding the deprecated static.
    const NS_MAIN_MENU_WINDOW_LEVEL: i32 = 24;

    // Sit just above the menu bar so it's visible over fullscreen windows.
    panel.set_level(NS_MAIN_MENU_WINDOW_LEVEL + 1);
    panel.set_collection_behaviour(
        NSWindowCollectionBehavior::NSWindowCollectionBehaviorCanJoinAllSpaces
            | NSWindowCollectionBehavior::NSWindowCollectionBehaviorFullScreenAuxiliary
            | NSWindowCollectionBehavior::NSWindowCollectionBehaviorStationary,
    );
}

/// Convert the main window into a non-activating floating panel so it can overlay
/// other apps' fullscreen Spaces (and appear on every Space) the way Raycast does.
#[cfg(target_os = "macos")]
fn make_panel(win: &tauri::WebviewWindow) {
    use tauri_nspanel::WebviewWindowExt;

    // NSWindowStyleMaskNonactivatingPanel — the panel takes key input without
    // activating the app, so showing it never pulls you out of a fullscreen app.
    const NONACTIVATING_PANEL: i32 = 1 << 7;
    // NSWindowStyleMaskResizable — without this bit macOS blocks drag-to-resize,
    // so the resize cursor shows but the window won't actually resize.
    const RESIZABLE: i32 = 1 << 3;

    if let Ok(panel) = win.to_panel() {
        panel.set_style_mask(NONACTIVATING_PANEL | RESIZABLE);
        apply_panel_spaces_behaviour(&panel);
    }
}

/// Pull the window fully onto its screen's work area (the part not covered by
/// the menu bar or Dock): shrink it if it's taller/wider than the screen, then
/// slide it inside. Restored geometry from a bigger or since-unplugged display,
/// or a drag past an edge, otherwise leaves the header or toolbar unreachable.
#[cfg(desktop)]
fn fit_to_work_area(win: &tauri::WebviewWindow) {
    use tauri::{PhysicalPosition, PhysicalSize};
    let Some(monitor) = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
    else {
        return;
    };
    let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) else {
        return;
    };
    let area = monitor.work_area();
    let (ax, ay) = (area.position.x, area.position.y);
    let (aw, ah) = (area.size.width, area.size.height);

    let w = size.width.min(aw);
    let h = size.height.min(ah);
    let x = pos.x.clamp(ax, ax + (aw - w) as i32);
    let y = pos.y.clamp(ay, ay + (ah - h) as i32);

    if (w, h) != (size.width, size.height) {
        let _ = win.set_size(PhysicalSize::new(w, h));
    }
    if (x, y) != (pos.x, pos.y) {
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
}

/// Bring the note to the front and focus it.
#[cfg(desktop)]
pub(crate) fn show_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = app.get_webview_panel("main") {
            if let Some(win) = app.get_webview_window("main") {
                fit_to_work_area(&win);
            }
            apply_panel_spaces_behaviour(&panel);
            panel.show();
            return;
        }
    }
    if let Some(win) = app.get_webview_window("main") {
        fit_to_work_area(&win);
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// Show/hide the floating note. Hide only when it's already visible AND focused,
/// so the hotkey pulls the note to the front if it's behind another window.
#[cfg(desktop)]
fn toggle_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = app.get_webview_panel("main") {
            if panel.is_visible() {
                panel.order_out(None);
            } else {
                if let Some(win) = app.get_webview_window("main") {
                    fit_to_work_area(&win);
                }
                apply_panel_spaces_behaviour(&panel);
                panel.show();
            }
            return;
        }
    }
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = win.hide();
        } else {
            fit_to_work_area(&win);
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

/// Menu bar (tray) icon: left-click toggles the note; the menu offers Show / Quit.
#[cfg(desktop)]
fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "Show Note", true, Some("Alt+."))?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, Some("Cmd+Q"))?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut builder = TrayIconBuilder::new()
        .tooltip("memotepad")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // MCP server handle + pending approvals — the frontend starts/stops it
        // via the start_mcp/stop_mcp commands.
        .manage(mcp::McpState::default());

    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(tauri_nspanel::init());
    }

    #[cfg(desktop)]
    {
        use tauri_plugin_global_shortcut::{
            Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState,
        };
        use tauri_plugin_window_state::StateFlags;

        // In-app updates: `check()` fetches latest.json from R2, and the process
        // plugin provides the relaunch after an update is installed. Both are
        // driven from the frontend (the ⌘K "Check for Updates" action).
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init());

        // Persist only window geometry — not visibility — so the note always
        // starts shown, wherever you last left it.
        builder = builder.plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION)
                .build(),
        );

        // ⌥. (Option+Period) — global show/hide toggle.
        let toggle = Shortcut::new(Some(Modifiers::ALT), Code::Period);

        builder = builder
            .plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(move |app, shortcut, event| {
                        if shortcut == &toggle && event.state() == ShortcutState::Pressed {
                            toggle_window(app);
                        }
                    })
                    .build(),
            )
            .setup(move |app| {
                app.global_shortcut().register(toggle)?;

                // Run as a background agent: no Dock icon, stays alive while hidden.
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);

                // Summon the note onto whichever Space / monitor is active, not just
                // the desktop it was first opened on (Raycast-style).
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_visible_on_all_workspaces(true);
                    // window-state has restored the saved geometry by now.
                    fit_to_work_area(&win);

                    // A regular window activates the app when shown, which yanks macOS out
                    // of another app's fullscreen Space instead of overlaying it. Turning the
                    // window into a *non-activating NSPanel* (like Raycast/Spotlight) lets it
                    // float over fullscreen apps without stealing focus or switching Spaces.
                    #[cfg(target_os = "macos")]
                    make_panel(&win);
                }

                setup_tray(app.handle())?;
                Ok(())
            });
    }

    builder
        .invoke_handler(tauri::generate_handler![
            list_notes,
            read_note,
            write_note,
            create_note,
            delete_note,
            export_note,
            open_external,
            mcp::start_mcp,
            mcp::stop_mcp,
            mcp::mcp_status,
            mcp::respond_mcp_approval
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
