//! Vault Tauri entry point.
//!
//! The 18 Tauri commands are thin wrappers that pull `tauri::State` and, where
//! needed, an `AppHandle` for event emission, then delegate to the pure
//! `*_inner` logic in [`commands`]. The secure session, DB connection, config,
//! clipboard backend, and rate-limit counter live in a single managed
//! [`Mutex<VaultState>`](session::VaultState).
//!
//! Three events are emitted to the frontend:
//! - `vault://locked`        — manual or inactivity-timeout lock
//! - `vault://idling`        — periodic idle counter for UI feedback
//! - `vault://clipboard-cleared` — vault-owned clipboard auto-cleared
//!
//! Idle watcher and clipboard auto-clear timers use `std::thread` rather than
//! `tokio::time::sleep` (as written in `design.md`) to avoid adding a direct
//! `tokio` dependency; behavior and timing semantics are identical and
//! `AppHandle::emit` is thread-safe.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

pub mod bip39;
pub mod clipboard;
pub mod commands;
pub mod crypto;
pub mod db;
pub mod format;
pub mod session;

use clipboard::ArboardClipboard;
use commands::{
    BackupInfo, CopyOutcome, IdlingPayload, ItemDetailDto, ItemSummary, SessionStatus, SetupResult,
};
use crypto::PasswordGenOptions;
use session::{IdleActionResult, LockSessionKind, VaultError, VaultState, IDLE_TICK_SECS};

use std::collections::HashMap;

// ---------------------------------------------------------------------------
// Event names
// ---------------------------------------------------------------------------

pub const EVENT_LOCKED: &str = "vault://locked";
pub const EVENT_IDLING: &str = "vault://idling";
pub const EVENT_CLIPBOARD_CLEARED: &str = "vault://clipboard-cleared";

/// Convert a [`VaultError`] to a `String` (Tauri commands require `Serialize`
/// error types).
fn to_err(e: VaultError) -> String {
    e.to_string()
}

/// Lock a managed [`Mutex<VaultState>`] tolerating poison (use the inner value
/// anyway so a panicking timer task never wedges the whole app).
fn lock_state<'a>(
    state: &'a State<'_, Mutex<VaultState>>,
) -> std::sync::MutexGuard<'a, VaultState> {
    state.lock().unwrap_or_else(|p| p.into_inner())
}

// ---------------------------------------------------------------------------
// Session commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn setup_vault(
    master_password: String,
    quick_pin: Option<String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<SetupResult, String> {
    let mut s = lock_state(&state);
    commands::setup_vault_inner(&mut s, &master_password, quick_pin.as_deref()).map_err(to_err)
}

#[tauri::command]
fn unlock_vault(
    master_password: String,
    quick_pin: Option<String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<SessionStatus, String> {
    let delay_ms = {
        let mut s = lock_state(&state);
        match commands::unlock_vault_inner(&mut s, &master_password, quick_pin.as_deref()) {
            Ok(st) => return Ok(st),
            Err(VaultError::RateLimited { delay_ms }) => delay_ms,
            Err(e) => return Err(to_err(e)),
        }
    };
    // Enforce the rate-limit delay server-side before returning the rejection
    // (vault-session spec: deliberate delay on wrong password). Bounded ≤ 10s.
    if delay_ms > 0 {
        std::thread::sleep(Duration::from_millis(delay_ms));
    }
    Err(to_err(VaultError::RateLimited { delay_ms }))
}

#[tauri::command]
fn unlock_quick(pin: String, state: State<'_, Mutex<VaultState>>) -> Result<SessionStatus, String> {
    let delay_ms = {
        let mut s = lock_state(&state);
        match commands::unlock_quick_inner(&mut s, &pin) {
            Ok(st) => return Ok(st),
            Err(VaultError::RateLimited { delay_ms }) => delay_ms,
            Err(e) => return Err(to_err(e)),
        }
    };
    if delay_ms > 0 {
        std::thread::sleep(Duration::from_millis(delay_ms));
    }
    Err(to_err(VaultError::RateLimited { delay_ms }))
}

#[tauri::command]
fn recover_with_mnemonic(
    mnemonic: Vec<String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<SessionStatus, String> {
    let mut s = lock_state(&state);
    commands::recover_with_mnemonic_inner(&mut s, &mnemonic).map_err(to_err)
}

#[tauri::command]
fn lock_vault(app: AppHandle, state: State<'_, Mutex<VaultState>>) -> Result<(), String> {
    let cleared = {
        let mut s = lock_state(&state);
        commands::lock_vault_inner(&mut s).map_err(to_err)?
    };
    let _ = cleared;
    let _ = app.emit(EVENT_LOCKED, ());
    Ok(())
}

#[tauri::command]
fn session_status(state: State<'_, Mutex<VaultState>>) -> Result<SessionStatus, String> {
    let mut s = lock_state(&state);
    commands::session_status_inner(&mut s).map_err(to_err)
}

#[tauri::command]
fn set_session_config(
    timeout_secs: Option<u64>,
    clipboard_clear_secs: Option<u64>,
    idle_lock_enabled: Option<bool>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::set_session_config_inner(
        &mut s,
        timeout_secs.map(|v| v as u32),
        clipboard_clear_secs.map(|v| v as u32),
        idle_lock_enabled,
    )
    .map_err(to_err)
}

// ---------------------------------------------------------------------------
// Item + generator commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn list_items(
    category: Option<String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<Vec<ItemSummary>, String> {
    let mut s = lock_state(&state);
    commands::list_items_inner(&mut s, category).map_err(to_err)
}

#[tauri::command]
fn search_items(
    query: String,
    category: Option<String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<Vec<ItemSummary>, String> {
    let mut s = lock_state(&state);
    commands::search_items_inner(&mut s, category, query).map_err(to_err)
}

#[tauri::command]
fn get_item(id: String, state: State<'_, Mutex<VaultState>>) -> Result<ItemDetailDto, String> {
    let mut s = lock_state(&state);
    commands::get_item_inner(&mut s, id).map_err(to_err)
}

#[tauri::command]
fn create_item(
    category: String,
    fields: HashMap<String, String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<String, String> {
    let mut s = lock_state(&state);
    commands::create_item_inner(&mut s, category, fields).map_err(to_err)
}

#[tauri::command]
fn update_item(
    id: String,
    fields: HashMap<String, String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::update_item_inner(&mut s, id, fields).map_err(to_err)
}

#[tauri::command]
fn delete_item(id: String, state: State<'_, Mutex<VaultState>>) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::delete_item_inner(&mut s, id).map_err(to_err)
}

#[tauri::command]
fn set_favorite(
    id: String,
    favorite: bool,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::set_favorite_inner(&mut s, &id, favorite).map_err(to_err)
}

#[tauri::command]
fn generate_password(options: PasswordGenOptions) -> Result<String, String> {
    commands::generate_password_inner(options).map_err(to_err)
}

#[tauri::command]
fn copy_field(
    item_id: String,
    field_name: String,
    app: AppHandle,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let (owner, clear_after_secs, backend) = {
        let mut s = lock_state(&state);
        let outcome: CopyOutcome =
            commands::copy_field_inner(&mut s, item_id, field_name).map_err(to_err)?;
        let backend = s.clipboard.clone();
        (outcome.owner, outcome.clear_after_secs, backend)
    };
    // Spawn the auto-clear timer off the VaultState lock so the session mutex
    // is never held across the delay.
    let app2 = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(clear_after_secs as u64));
        let cleared = crate::clipboard::guarded_clear(backend.as_ref(), &owner).unwrap_or(false);
        if cleared {
            let _ = app2.emit(EVENT_CLIPBOARD_CLEARED, ());
        }
    });
    Ok(())
}

// ---------------------------------------------------------------------------
// Portability command stubs (Unit 4 replaces these)
// ---------------------------------------------------------------------------

#[tauri::command]
fn export_vault(
    path: String,
    master_password: String,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::export_vault_inner(&mut s, path, master_password).map_err(to_err)
}

#[tauri::command]
fn import_vault(
    path: String,
    master_password: String,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::import_vault_inner(&mut s, path, master_password).map_err(to_err)
}

#[tauri::command]
fn switch_to_backup(state: State<'_, Mutex<VaultState>>) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::switch_to_backup_inner(&mut s).map_err(to_err)
}

#[tauri::command]
fn list_backups(state: State<'_, Mutex<VaultState>>) -> Result<Vec<BackupInfo>, String> {
    let mut s = lock_state(&state);
    commands::list_backups_inner(&mut s).map_err(to_err)
}

// ---------------------------------------------------------------------------
// Idle watcher
// ---------------------------------------------------------------------------

/// Spawn a background thread that ticks every [`IDLE_TICK_SECS`] seconds,
/// emits `vault://idling` with the current idle counter, and locks the session
/// when the inactivity timeout has elapsed (then emits `vault://locked`).
fn spawn_idle_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(IDLE_TICK_SECS));
        let now = crate::session::now_unix_secs();

        // Idle feedback for the UI.
        let (idle_secs, timeout_secs, emit_idling) = {
            let st = app.state::<Mutex<VaultState>>();
            let s = st.lock().unwrap_or_else(|p| p.into_inner());
            match &s.session {
                Some(sess) => (sess.idle_secs(now), s.config.timeout_sec, true),
                None => (0, 0, false),
            }
        };
        if emit_idling {
            let _ = app.emit(
                EVENT_IDLING,
                IdlingPayload {
                    idle_secs,
                    timeout_secs,
                },
            );
        }

        // Lock if idle-expired.
        let result = {
            let st = app.state::<Mutex<VaultState>>();
            let mut s = st.lock().unwrap_or_else(|p| p.into_inner());
            commands::idle_tick_inner(&mut s, now)
        };
        if let Ok(IdleActionResult::Locked {
            clipboard_cleared: _,
        }) = result
        {
            let _ = app.emit(EVENT_LOCKED, ());
        }
    });
}

/// Full-lock managed state for OS/window shutdown paths under the same
/// `Mutex<VaultState>` boundary as commands, avoiding torn lock transitions.
fn full_lock_on_shutdown(state: &Mutex<VaultState>) -> Result<bool, VaultError> {
    let mut s = state.lock().unwrap_or_else(|p| p.into_inner());
    session::lock_session(&mut s, LockSessionKind::Full)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clipboard::{ClipboardBackend, ClipboardError};
    use crate::session::{AppSession, IdleLockedState, LockKind};
    use zeroize::Zeroizing;

    #[derive(Default)]
    struct TestClipboard;

    impl ClipboardBackend for TestClipboard {
        fn set_text(&self, _text: &str) -> Result<(), ClipboardError> {
            Ok(())
        }

        fn get_text(&self) -> Result<String, ClipboardError> {
            Ok(String::new())
        }

        fn clear(&self) -> Result<(), ClipboardError> {
            Ok(())
        }
    }

    #[test]
    fn window_close_triggers_full_lock() {
        let state = Mutex::new(VaultState::new(
            std::env::temp_dir().join("vault-window-close-full-lock"),
            Arc::new(TestClipboard),
        ));
        {
            let mut s = state.lock().unwrap();
            let mut session = AppSession::new(Zeroizing::new([7; 32]), 1);
            session.quick_wrap = Some(Zeroizing::new(vec![1, 2, 3, 4]));
            s.session = Some(session);
            s.idle_locked = Some(IdleLockedState {
                quick_wrap: Zeroizing::new(vec![5, 6, 7, 8]),
                quick_salt: [8; 32],
            });
            s.failure.consecutive_failures = 3;
            s.quick_failure.consecutive_failures = 2;
        }

        full_lock_on_shutdown(&state).unwrap();

        let s = state.lock().unwrap();
        assert!(s.session.is_none());
        assert!(s.idle_locked.is_none());
        assert_eq!(s.failure.consecutive_failures, 0);
        assert_eq!(s.quick_failure.consecutive_failures, 0);
        assert_eq!(s.lock_kind(), LockKind::FullyLocked);
    }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Resolve the per-user vault directory from the OS app-data dir.
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir).ok();
            let clipboard = Arc::new(ArboardClipboard::new());
            app.manage(Mutex::new(VaultState::new(dir, clipboard)));
            spawn_idle_watcher(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::CloseRequested { .. }) {
                let app = window.app_handle();
                let state = app.state::<Mutex<VaultState>>();
                let _ = full_lock_on_shutdown(&state);
                let _ = app.emit(EVENT_LOCKED, ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            setup_vault,
            unlock_vault,
            unlock_quick,
            recover_with_mnemonic,
            lock_vault,
            session_status,
            set_session_config,
            list_items,
            search_items,
            get_item,
            create_item,
            update_item,
            delete_item,
            set_favorite,
            generate_password,
            copy_field,
            export_vault,
            import_vault,
            switch_to_backup,
            list_backups,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                let state = app.state::<Mutex<VaultState>>();
                let _ = full_lock_on_shutdown(&state);
                let _ = app.emit(EVENT_LOCKED, ());
            }
        });
}
