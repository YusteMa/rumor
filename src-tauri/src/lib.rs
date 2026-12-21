//! Rumor: real-time noise generator that lives in the Windows tray.
//!
//! All state lives here in Rust; the panel is only a remote control
//! (see `CLAUDE.md`). Modules are filled in phase by phase (`ROADMAP.md`).

mod ambients;
pub mod audio;
mod commands;
mod ear_break;
mod i18n;
mod mini;
mod panel;
mod settings;
mod settings_window;
mod shortcut;
mod state;
mod stats_window;
mod study;
mod taskbar;
mod timer;
mod tray;
mod tray_glyph;
mod update;

use tauri::RunEvent;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // Must be first, so a second launch exits before doing anything else.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            state::second_instance(app, &args);
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                // Our own debug lines (timings, second-instance args) in dev builds.
                .level_for(
                    "rumor_lib",
                    if cfg!(debug_assertions) {
                        log::LevelFilter::Debug
                    } else {
                        log::LevelFilter::Info
                    },
                )
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(shortcut::plugin())
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::toggle,
            commands::set_playing,
            commands::set_color,
            commands::set_ambient,
            commands::set_volume,
            commands::set_timer,
            commands::study_toggle,
            commands::study_finish,
            commands::study_set_mode,
            commands::study_set_tag,
            commands::study_resolve_idle,
            commands::study_set_linked,
            commands::study_set_paper,
            commands::study_totals,
            commands::tags_list,
            commands::tags_upsert,
            commands::tags_delete,
            commands::hide_panel,
            commands::panel_ready,
            commands::mini_ready,
            commands::mini_set_shown,
            commands::mini_dismiss,
            commands::mini_open_panel,
            commands::panel_painted,
            commands::open_settings,
            commands::get_settings,
            commands::settings_ready,
            commands::update_settings,
            commands::set_shortcut,
            commands::list_outputs,
            commands::export_settings,
            commands::import_settings,
            commands::reset_settings,
            commands::open_logs,
            commands::update_check,
            commands::open_stats,
            commands::stats_ready,
            commands::stats_context,
            commands::stats_week,
            commands::stats_month,
            commands::stats_sessions,
            commands::session_update,
            commands::session_add,
            commands::session_delete,
            commands::session_restore,
            commands::stats_export_csv,
            commands::update_install,
            commands::quit,
        ])
        .setup(|app| state::setup(app.handle()))
        .build(tauri::generate_context!());

    match app {
        // A tray app has no windows to close; only "Quit" ends it.
        Ok(app) => app.run(|_, event| {
            if let RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
            }
        }),
        Err(err) => {
            eprintln!("rumor: failed to start: {err}");
            std::process::exit(1);
        }
    }
}
