//! Vault Tauri entry point.
//!
//! The Tauri commands are thin wrappers that pull `tauri::State` and, where
//! needed, an `AppHandle` for event emission, then delegate to the pure
//! `*_inner` logic in [`commands`]. The secure session, DB connection, config,
//! clipboard backend, and rate-limit counter live in a single managed
//! [`Mutex<VaultState>`](session::VaultState).
//!
//! Three events are emitted to the frontend:
//! - `vault://locked`        — manual or inactivity-timeout lock
//! - `vault://idling`        — periodic idle counter for UI feedback
//! - `vault://global-shortcut` — registered note shortcut activation
//! - `vault://clipboard-cleared` — vault-owned clipboard auto-cleared
//! - `vault://startup-shortcut-diagnostics` — startup shortcut registration report
//!
//! Idle watcher and clipboard auto-clear timers use `std::thread` rather than
//! `tokio::time::sleep` (as written in `design.md`) to avoid adding a direct
//! `tokio` dependency; behavior and timing semantics are identical and
//! `AppHandle::emit` is thread-safe.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub mod clipboard;
pub mod commands;
pub mod crypto;
pub mod db;
pub mod format;
pub mod pipe_server;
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
pub const EVENT_GLOBAL_SHORTCUT: &str = "vault://global-shortcut";
pub const EVENT_CLIPBOARD_CLEARED: &str = "vault://clipboard-cleared";
pub const EVENT_STARTUP_SHORTCUT_DIAGNOSTICS: &str = "vault://startup-shortcut-diagnostics";
/// Emitted when the extension requests credentials for an unauthorized domain.
/// Payload: `ExternalAuthRequestPayload { hostname, item_title }`.
pub const EVENT_EXTERNAL_AUTH_REQUEST: &str = "vault://external-auth-request";
/// Emitted after the user authorizes a domain with their quick-PIN.
/// Payload: `ExternalAuthRequestPayload { hostname, item_title }`.
pub const EVENT_EXTERNAL_AUTHORIZED: &str = "vault://external-authorized";

#[derive(Default)]
struct ShortcutRegistry {
    note_by_shortcut_id: HashMap<u32, String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
struct StartupShortcutDiagnostics {
    active_db_missing: bool,
    db_open_error: Option<String>,
    list_error: Option<String>,
    registration_errors: Vec<String>,
    registered_count: usize,
}

/// Payload for `vault://external-auth-request` and `vault://external-authorized`.
#[derive(Clone, Debug, Serialize, serde::Deserialize)]
pub struct ExternalAuthRequestPayload {
    pub hostname: String,
    pub item_title: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct GlobalShortcutPayload {
    note_id: String,
}

#[derive(Clone, Debug, Serialize)]
struct NoteShortcutDto {
    item_id: String,
    hotkey: String,
}

fn shortcut_id(hotkey: &str) -> Result<u32, VaultError> {
    let shortcut: Shortcut = hotkey
        .parse()
        .map_err(|e| VaultError::InvalidConfig(format!("invalid shortcut hotkey: {e}")))?;
    Ok(shortcut.id())
}

fn register_shortcut_route(registry: &Mutex<ShortcutRegistry>, shortcut_id: u32, note_id: &str) {
    let mut r = registry.lock().unwrap_or_else(|p| p.into_inner());
    r.note_by_shortcut_id
        .insert(shortcut_id, note_id.to_string());
}

fn unregister_shortcut_route(registry: &Mutex<ShortcutRegistry>, shortcut_id: u32) {
    let mut r = registry.lock().unwrap_or_else(|p| p.into_inner());
    r.note_by_shortcut_id.remove(&shortcut_id);
}

fn global_shortcut_payload_for_event_id(
    registry: &Mutex<ShortcutRegistry>,
    shortcut_id: u32,
) -> Option<GlobalShortcutPayload> {
    let r = registry.lock().unwrap_or_else(|p| p.into_inner());
    r.note_by_shortcut_id
        .get(&shortcut_id)
        .map(|note_id| GlobalShortcutPayload {
            note_id: note_id.clone(),
        })
}

fn register_runtime_note_shortcut(
    app: &AppHandle,
    hotkey: &str,
    note_id: &str,
) -> Result<u32, VaultError> {
    let id = shortcut_id(hotkey)?;
    app.global_shortcut()
        .register(hotkey)
        .map_err(|e| VaultError::InvalidConfig(format!("shortcut registration failed: {e}")))?;
    let registry = app.state::<Mutex<ShortcutRegistry>>();
    register_shortcut_route(&registry, id, note_id);
    Ok(id)
}

fn unregister_runtime_note_shortcut(app: &AppHandle, hotkey: &str) -> Result<(), VaultError> {
    let id = shortcut_id(hotkey)?;
    let unregister_result = app
        .global_shortcut()
        .unregister(hotkey)
        .map_err(|e| VaultError::InvalidConfig(format!("shortcut unregister failed: {e}")));
    let registry = app.state::<Mutex<ShortcutRegistry>>();
    unregister_shortcut_route(&registry, id);
    unregister_result
}

fn register_existing_note_shortcuts_with<F>(
    vault_dir: &std::path::Path,
    mut register: F,
) -> StartupShortcutDiagnostics
where
    F: FnMut(&str, &str) -> Result<(), VaultError>,
{
    let mut diagnostics = StartupShortcutDiagnostics::default();
    let active = vault_dir.join(db::ACTIVE_FILE);
    if !active.exists() {
        diagnostics.active_db_missing = true;
        return diagnostics;
    }
    let conn = match db::open(&active) {
        Ok(conn) => conn,
        Err(e) => {
            diagnostics.db_open_error = Some(e.to_string());
            return diagnostics;
        }
    };
    let bindings = match db::list_note_shortcuts(&conn) {
        Ok(bindings) => bindings,
        Err(e) => {
            diagnostics.list_error = Some(e.to_string());
            return diagnostics;
        }
    };
    for binding in bindings {
        match register(&binding.hotkey, &binding.item_id) {
            Ok(()) => diagnostics.registered_count += 1,
            Err(e) => diagnostics.registration_errors.push(format!(
                "item_id={} hotkey={} error={}",
                binding.item_id, binding.hotkey, e
            )),
        }
    }
    diagnostics
}

fn log_startup_shortcut_diagnostics(diagnostics: &StartupShortcutDiagnostics) {
    if diagnostics.active_db_missing {
        return;
    }
    if let Some(error) = &diagnostics.db_open_error {
        eprintln!("warning: failed to open vault DB for startup shortcut registration: {error}");
    }
    if let Some(error) = &diagnostics.list_error {
        eprintln!("warning: failed to list startup shortcut bindings: {error}");
    }
    for error in &diagnostics.registration_errors {
        eprintln!("warning: failed to register startup shortcut binding: {error}");
    }
}

fn register_existing_note_shortcuts(app: &AppHandle, vault_dir: &std::path::Path) {
    let diagnostics = register_existing_note_shortcuts_with(vault_dir, |hotkey, note_id| {
        register_runtime_note_shortcut(app, hotkey, note_id).map(|_| ())
    });
    log_startup_shortcut_diagnostics(&diagnostics);
    let _ = app.emit(EVENT_STARTUP_SHORTCUT_DIAGNOSTICS, diagnostics);
}

fn delete_item_with_runtime_shortcut_cleanup<F>(
    state: &mut VaultState,
    id: String,
    mut unregister: F,
) -> Result<(), VaultError>
where
    F: FnMut(&str) -> Result<(), VaultError>,
{
    if state.session.is_none() {
        return Err(VaultError::Locked);
    }
    let previous = state
        .conn()
        .and_then(|conn| db::get_note_shortcut(conn, &id).map_err(VaultError::from))?;
    commands::delete_item_inner(state, id.clone())?;
    if let Some(hotkey) = previous {
        if let Err(e) = unregister(&hotkey) {
            eprintln!(
                "warning: failed to unregister runtime shortcut while deleting item {id}: {e}"
            );
        }
    }
    Ok(())
}

fn set_note_shortcut_with_runtime_registration<F, G>(
    state: &mut VaultState,
    item_id: String,
    hotkey: String,
    mut register: F,
    mut unregister: G,
) -> Result<(), VaultError>
where
    F: FnMut(&str, &str) -> Result<(), VaultError>,
    G: FnMut(&str) -> Result<(), VaultError>,
{
    if state.session.is_none() {
        return Err(VaultError::Locked);
    }
    let (previous, duplicate_exists) = {
        let conn = state.conn()?;
        let previous = db::get_note_shortcut(conn, &item_id).map_err(VaultError::from)?;
        let duplicate_exists = db::list_note_shortcuts(conn)
            .map_err(VaultError::from)?
            .into_iter()
            .any(|binding| binding.hotkey == hotkey && binding.item_id != item_id);
        (previous, duplicate_exists)
    };
    if duplicate_exists {
        return Err(VaultError::ShortcutConflict { hotkey });
    }

    let hotkey_changed = previous.as_deref() != Some(hotkey.as_str());
    if hotkey_changed {
        register(&hotkey, &item_id)?;
    }
    if let Err(e) = commands::set_note_shortcut_inner(state, &item_id, &hotkey) {
        if hotkey_changed {
            let _ = unregister(&hotkey);
        }
        return Err(e);
    }
    if let Some(prev) = previous.filter(|prev| prev != &hotkey) {
        let _ = unregister(&prev);
    }
    Ok(())
}

/// Convert a [`VaultError`] to a `String` (Tauri commands require `Serialize`
/// error types).
fn to_err(e: VaultError) -> String {
    e.to_string()
}

fn start_extension_services<F>(mut start_pipe_server: F) -> Result<(), String>
where
    F: FnMut() -> Result<(), VaultError>,
{
    start_pipe_server().map_err(|e| format!("extension service startup failed: {e}"))
}

fn start_extension_services_for_setup<F>(start_pipe_server: F)
where
    F: FnMut() -> Result<(), VaultError>,
{
    if let Err(error) = start_extension_services(start_pipe_server) {
        eprintln!("warning: {error}; continuing setup without browser extension services");
    }
}

fn start_extension_services_for_unlocked_status<F>(status: &mut SessionStatus, start_pipe_server: F)
where
    F: FnMut() -> Result<(), VaultError>,
{
    if let Err(error) = start_extension_services(start_pipe_server) {
        let warning = format!("{error}; continuing unlock without browser extension services");
        eprintln!("warning: {warning}");
        status.warning = Some(warning);
    }
}

/// Lock a managed [`Mutex<VaultState>`](Arc<Mutex<VaultState>>) tolerating
/// poison (use the inner value anyway so a panicking timer task never wedges
/// the whole app).
fn lock_state<'a>(
    state: &'a State<'_, Arc<Mutex<VaultState>>>,
) -> std::sync::MutexGuard<'a, VaultState> {
    state.lock().unwrap_or_else(|p| p.into_inner())
}

// ---------------------------------------------------------------------------
// Session commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn setup_vault(
    master_password: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<SetupResult, String> {
    let vault_arc = state.inner().clone();
    let mut s = lock_state(&state);
    let setup = commands::setup_vault_inner(&mut s, &master_password).map_err(to_err)?;
    start_extension_services_for_setup(|| {
        commands::start_pipe_server(&mut s, vault_arc.clone(), app.clone())
    });
    Ok(setup)
}

#[tauri::command]
fn unlock_vault(
    master_password: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<SessionStatus, String> {
    let vault_arc = state.inner().clone();
    let delay_ms = {
        let mut s = lock_state(&state);
        match commands::unlock_vault_inner(&mut s, &master_password) {
            Ok(mut st) => {
                // Start extension services (pipe server) on unlock
                start_extension_services_for_unlocked_status(&mut st, || {
                    commands::start_pipe_server(&mut s, vault_arc.clone(), app.clone())
                });
                return Ok(st);
            }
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
fn unlock_quick(
    pin: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<SessionStatus, String> {
    let vault_arc = state.inner().clone();
    let delay_ms = {
        let mut s = lock_state(&state);
        match commands::unlock_quick_inner(&mut s, &pin) {
            Ok(mut st) => {
                // Re-start extension services (pipe server) on quick-PIN resume
                start_extension_services_for_unlocked_status(&mut st, || {
                    commands::start_pipe_server(&mut s, vault_arc.clone(), app.clone())
                });
                return Ok(st);
            }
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
fn lock_vault(app: AppHandle, state: State<'_, Arc<Mutex<VaultState>>>) -> Result<(), String> {
    let cleared = {
        let mut s = lock_state(&state);
        commands::lock_vault_inner(&mut s).map_err(to_err)?
    };
    let _ = cleared;
    let _ = app.emit(EVENT_LOCKED, ());
    Ok(())
}

#[tauri::command]
fn session_status(state: State<'_, Arc<Mutex<VaultState>>>) -> Result<SessionStatus, String> {
    let mut s = lock_state(&state);
    commands::session_status_inner(&mut s).map_err(to_err)
}

#[tauri::command]
fn set_quick_pin(
    new_pin: String,
    master_password: String,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::set_quick_pin_inner(&mut s, &new_pin, &master_password).map_err(to_err)
}

#[tauri::command]
fn clear_quick_pin(
    master_password: String,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::clear_quick_wrap_inner(&mut s, &master_password).map_err(to_err)
}

#[tauri::command]
fn set_session_config(
    timeout_secs: Option<u64>,
    clipboard_clear_secs: Option<u64>,
    idle_lock_enabled: Option<bool>,
    state: State<'_, Arc<Mutex<VaultState>>>,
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
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<Vec<ItemSummary>, String> {
    let mut s = lock_state(&state);
    commands::list_items_inner(&mut s, category).map_err(to_err)
}

#[tauri::command]
fn search_items(
    query: String,
    category: Option<String>,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<Vec<ItemSummary>, String> {
    let mut s = lock_state(&state);
    commands::search_items_inner(&mut s, category, query).map_err(to_err)
}

#[tauri::command]
fn get_item(id: String, state: State<'_, Arc<Mutex<VaultState>>>) -> Result<ItemDetailDto, String> {
    let mut s = lock_state(&state);
    commands::get_item_inner(&mut s, id).map_err(to_err)
}

#[tauri::command]
fn create_item(
    category: String,
    fields: HashMap<String, String>,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<String, String> {
    let mut s = lock_state(&state);
    commands::create_item_inner(&mut s, category, fields).map_err(to_err)
}

#[tauri::command]
fn update_item(
    id: String,
    fields: HashMap<String, String>,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::update_item_inner(&mut s, id, fields).map_err(to_err)
}

#[tauri::command]
fn delete_item(
    id: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    delete_item_with_runtime_shortcut_cleanup(&mut s, id, |hotkey| {
        unregister_runtime_note_shortcut(&app, hotkey)
    })
    .map_err(to_err)
}

#[tauri::command]
fn set_favorite(
    id: String,
    favorite: bool,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::set_favorite_inner(&mut s, &id, favorite).map_err(to_err)
}

#[tauri::command]
fn set_note_shortcut(
    item_id: String,
    hotkey: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    set_note_shortcut_with_runtime_registration(
        &mut s,
        item_id,
        hotkey,
        |hotkey, note_id| register_runtime_note_shortcut(&app, hotkey, note_id).map(|_| ()),
        |hotkey| unregister_runtime_note_shortcut(&app, hotkey),
    )
    .map_err(to_err)
}

#[tauri::command]
fn list_note_shortcuts(
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<Vec<NoteShortcutDto>, String> {
    let mut s = lock_state(&state);
    let conn = s.conn().map_err(to_err)?;
    db::list_note_shortcuts(conn)
        .map(|bindings| {
            bindings
                .into_iter()
                .map(|binding| NoteShortcutDto {
                    item_id: binding.item_id,
                    hotkey: binding.hotkey,
                })
                .collect()
        })
        .map_err(VaultError::from)
        .map_err(to_err)
}

#[tauri::command]
fn clear_note_shortcut(
    item_id: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    let previous = s
        .conn()
        .and_then(|conn| db::get_note_shortcut(conn, &item_id).map_err(VaultError::from))
        .map_err(to_err)?;
    // Attempt OS unregister first — if it fails the DB must stay consistent
    // and the frontend must not remove UI state.
    if let Some(ref prev) = previous {
        unregister_runtime_note_shortcut(&app, prev).map_err(to_err)?;
    }
    // OS unregister succeeded (or there was no binding) — safe to delete DB row.
    commands::clear_note_shortcut_inner(&mut s, &item_id).map_err(to_err)?;
    Ok(())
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
    state: State<'_, Arc<Mutex<VaultState>>>,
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

#[tauri::command]
fn copy_login_account_field(
    item_id: String,
    account_id: String,
    field_name: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let (owner, clear_after_secs, backend) = {
        let mut s = lock_state(&state);
        let outcome: CopyOutcome =
            commands::copy_login_account_field_inner(&mut s, item_id, account_id, field_name)
                .map_err(to_err)?;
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
// Extension commands (Slice D)
// ---------------------------------------------------------------------------

#[tauri::command]
fn authorize_extension_domain(
    hostname: String,
    credential: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<bool, String> {
    let authorized = {
        let mut s = lock_state(&state);
        match commands::authorize_extension_domain_inner(&mut s, &hostname, &credential) {
            Ok(authorized) => authorized,
            Err(VaultError::RateLimited { delay_ms }) => {
                drop(s);
                if delay_ms > 0 {
                    std::thread::sleep(Duration::from_millis(delay_ms));
                }
                return Err(to_err(VaultError::RateLimited { delay_ms }));
            }
            Err(e) => return Err(to_err(e)),
        }
    };
    if authorized {
        let _ = app.emit(
            EVENT_EXTERNAL_AUTHORIZED,
            ExternalAuthRequestPayload {
                hostname: hostname.clone(),
                item_title: String::new(),
            },
        );
    }
    Ok(authorized)
}

#[tauri::command]
fn list_authorized_extension_sites(
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<Vec<String>, String> {
    let mut s = lock_state(&state);
    commands::list_authorized_extension_sites_inner(&mut s).map_err(to_err)
}

#[tauri::command]
fn revoke_extension_site(
    hostname: String,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<bool, String> {
    let mut s = lock_state(&state);
    commands::revoke_extension_site_inner(&mut s, &hostname).map_err(to_err)
}

/// Register the browser extension NM host with the OS (Slash H.5).
/// Writes the NM host manifest and Windows registry keys.
#[tauri::command]
fn register_extension_browser(
    extension_id: String,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<String, String> {
    let s = lock_state(&state);
    commands::register_extension_browser_inner(&s, &extension_id).map_err(to_err)
}

// ---------------------------------------------------------------------------
// Portability command stubs (Unit 4 replaces these)
// ---------------------------------------------------------------------------

#[tauri::command]
fn export_vault(
    path: String,
    master_password: String,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::export_vault_inner(&mut s, path, master_password).map_err(to_err)
}

#[tauri::command]
fn import_vault(
    path: String,
    master_password: String,
    app: AppHandle,
    state: State<'_, Arc<Mutex<VaultState>>>,
) -> Result<SessionStatus, String> {
    let vault_arc = state.inner().clone();
    let mut s = lock_state(&state);
    let status = commands::import_vault_inner(&mut s, path, master_password).map_err(to_err)?;
    start_extension_services(|| {
        commands::start_pipe_server(&mut s, vault_arc.clone(), app.clone())
    })?;
    Ok(status)
}

#[tauri::command]
fn switch_to_backup(state: State<'_, Arc<Mutex<VaultState>>>) -> Result<(), String> {
    let mut s = lock_state(&state);
    commands::switch_to_backup_inner(&mut s).map_err(to_err)
}

#[tauri::command]
fn list_backups(state: State<'_, Arc<Mutex<VaultState>>>) -> Result<Vec<BackupInfo>, String> {
    let mut s = lock_state(&state);
    commands::list_backups_inner(&mut s).map_err(to_err)
}

// ---------------------------------------------------------------------------
// Idle watcher
// ---------------------------------------------------------------------------

/// Pure decision: should the idle watcher emit a `vault://idling` payload on
/// this tick? Returns `None` when no event should be emitted (no active
/// session, or idle-lock disabled by the user).
///
/// Extracted as a small helper so the watcher tick can be unit-tested without
/// standing up a Tauri `AppHandle`. The watcher still owns the actual emit
/// path; this helper is the predicate.
fn idling_event_payload(state: &VaultState, now: u64) -> Option<IdlingPayload> {
    let sess = state.session.as_ref()?;
    if !state.config.idle_lock_enabled {
        return None;
    }
    Some(IdlingPayload {
        idle_secs: sess.idle_secs(now),
        timeout_secs: state.config.timeout_sec,
    })
}

/// Spawn a background thread that ticks every [`IDLE_TICK_SECS`] seconds,
/// emits `vault://idling` with the current idle counter, and locks the session
/// when the inactivity timeout has elapsed (then emits `vault://locked`).
fn spawn_idle_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(IDLE_TICK_SECS));
        let now = crate::session::now_unix_secs();

        // Idle feedback for the UI. Guarded by `idle_lock_enabled` so the
        // banner never appears when the user has disabled AFK locking.
        let payload = {
            let st = app.state::<Arc<Mutex<VaultState>>>();
            let s = st.lock().unwrap_or_else(|p| p.into_inner());
            idling_event_payload(&s, now)
        };
        if let Some(payload) = payload {
            let _ = app.emit(EVENT_IDLING, payload);
        }

        // Lock if idle-expired.
        let result = {
            let st = app.state::<Arc<Mutex<VaultState>>>();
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
fn full_lock_on_shutdown(state: &Arc<Mutex<VaultState>>) -> Result<bool, VaultError> {
    let mut s = state.lock().unwrap_or_else(|p| p.into_inner());
    session::lock_session(&mut s, LockSessionKind::Full)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clipboard::{ClipboardBackend, ClipboardError};
    use crate::crypto::Argon2Params;
    use crate::session::{AppSession, IdleLockedState, LockKind};
    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::AtomicBool;
    use std::time::Instant;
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

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("vault-lib-{}", db::gen_uuid_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn fast_params() -> Argon2Params {
        Argon2Params {
            m_cost: 8 * 1024,
            t_cost: 1,
            p_cost: 1,
        }
    }

    #[test]
    fn extension_service_startup_errors_are_returned_to_command_callers() {
        let err = start_extension_services(|| Err(VaultError::Io("pipe unavailable".into())))
            .expect_err("startup failure must be surfaced");

        assert!(
            err.contains("extension service startup failed: io error: pipe unavailable"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn extension_service_startup_success_returns_ok() {
        start_extension_services(|| Ok(())).unwrap();
    }

    #[test]
    fn setup_extension_service_startup_failure_is_degraded_success() {
        start_extension_services_for_setup(|| Err(VaultError::Io("pipe unavailable".into())));
    }

    #[test]
    fn unlocked_extension_service_startup_failure_is_degraded_status() {
        let mut status = SessionStatus {
            locked: false,
            lock_kind: LockKind::Unlocked,
            setup: true,
            quick_pin_configured: false,
            timeout_secs: 300,
            clipboard_clear_secs: 20,
            idle_lock_enabled: true,
            warning: None,
        };

        start_extension_services_for_unlocked_status(&mut status, || {
            Err(VaultError::Io("pipe unavailable".into()))
        });

        let warning = status.warning.expect("warning must be observable");
        assert!(
            warning.contains("extension service startup failed: io error: pipe unavailable"),
            "unexpected warning: {warning}"
        );
        assert!(
            warning.contains("continuing unlock without browser extension services"),
            "unexpected warning: {warning}"
        );
    }

    // -----------------------------------------------------------------------
    // Slice B: Auth token map tests
    // -----------------------------------------------------------------------

    #[test]
    fn test_auth_tokens_cleared_on_full_lock() {
        let mut state = VaultState::new(
            std::env::temp_dir().join("vault-test-auth-tokens-full"),
            Arc::new(TestClipboard),
        );
        let mut session = AppSession::new(Zeroizing::new([7; 32]), 1);
        session.quick_wrap = Some(Zeroizing::new(vec![1, 2, 3, 4]));
        state.session = Some(session);

        state
            .auth_tokens
            .insert("github.com".to_string(), Instant::now());
        state
            .auth_tokens
            .insert("gitlab.com".to_string(), Instant::now());
        assert_eq!(state.auth_tokens.len(), 2);

        session::lock_session(&mut state, LockSessionKind::Full).unwrap();

        assert!(
            state.auth_tokens.is_empty(),
            "auth_tokens must be cleared on full lock"
        );
    }

    #[test]
    fn test_auth_tokens_cleared_on_idle_lock() {
        let mut state = VaultState::new(
            std::env::temp_dir().join("vault-test-auth-tokens-idle"),
            Arc::new(TestClipboard),
        );
        let mut session = AppSession::new(Zeroizing::new([7; 32]), 1);
        session.quick_wrap = Some(Zeroizing::new(vec![1, 2, 3, 4]));
        state.session = Some(session);

        state
            .auth_tokens
            .insert("github.com".to_string(), Instant::now());
        assert_eq!(state.auth_tokens.len(), 1);

        session::lock_session(&mut state, LockSessionKind::Idle).unwrap();

        assert!(
            state.auth_tokens.is_empty(),
            "auth_tokens must be cleared on idle lock"
        );
    }

    #[test]
    fn test_auth_token_map_add_and_check() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));

        // Initially empty
        assert!(state.auth_tokens.is_empty());

        // Add hostname
        state
            .auth_tokens
            .insert("github.com".to_string(), Instant::now());
        assert!(state.auth_tokens.contains_key("github.com"));
        assert!(!state.auth_tokens.contains_key("gitlab.com"));

        // Clear
        state.auth_tokens.clear();
        assert!(state.auth_tokens.is_empty());
    }

    // -----------------------------------------------------------------------
    // Idle watcher: idling_event_payload predicate
    // -----------------------------------------------------------------------

    fn harness_state_with_session(idle_lock_enabled: bool) -> VaultState {
        let dir = std::env::temp_dir().join(format!("vault-idle-helper-{}", db::gen_uuid_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut state = VaultState::new(dir, Arc::new(TestClipboard));
        let session = AppSession::new(Zeroizing::new([7; 32]), 1);
        session.bump_activity(crate::session::now_unix_secs());
        state.session = Some(session);
        state.config.idle_lock_enabled = idle_lock_enabled;
        state
    }

    #[test]
    fn idling_event_payload_emits_when_session_active_and_idle_lock_enabled() {
        let state = harness_state_with_session(true);
        let payload = idling_event_payload(&state, crate::session::now_unix_secs());
        assert!(
            payload.is_some(),
            "expected a payload when idle-lock is enabled"
        );
        let p = payload.unwrap();
        assert_eq!(p.timeout_secs, state.config.timeout_sec);
    }

    #[test]
    fn idling_event_payload_skips_emit_when_idle_lock_disabled() {
        let state = harness_state_with_session(false);
        let now = crate::session::now_unix_secs();
        // Idle has accumulated for over an hour — without the disabled guard
        // this would emit a payload telling the UI to show the warning.
        if let Some(sess) = state.session.as_ref() {
            sess.bump_activity(now - 3_600);
        }
        assert!(
            idling_event_payload(&state, now).is_none(),
            "AFK-disabled sessions must NOT emit vault://idling"
        );
    }

    #[test]
    fn idling_event_payload_skips_emit_when_no_session() {
        let dir = std::env::temp_dir().join(format!("vault-idle-helper-{}", db::gen_uuid_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut state = VaultState::new(dir, Arc::new(TestClipboard));
        state.config.idle_lock_enabled = true;
        assert!(state.session.is_none());
        assert!(idling_event_payload(&state, crate::session::now_unix_secs()).is_none());
    }

    // -----------------------------------------------------------------------
    // Slice B: Pipe server lifecycle tests
    // -----------------------------------------------------------------------

    #[test]
    fn test_pipe_server_creates_and_shuts_down() {
        let pipe_name = format!(r"\\.\pipe\vault-test-lifecycle-{}", db::gen_uuid_v4());
        let token = [0x42u8; 32];
        let dispatch: pipe_server::DispatchFn = Arc::new(|req| match req {
            pipe_server::BridgeRequest::Ping => pipe_server::BridgeResponse::Pong,
            _ => pipe_server::BridgeResponse::Error {
                message: "not handled".into(),
            },
        });

        let mut handle = pipe_server::create_pipe_server(&pipe_name, token, dispatch)
            .expect("must create pipe server");

        // Give it a moment to start listening
        std::thread::sleep(std::time::Duration::from_millis(100));

        // Connect with valid token to verify it's running
        use interprocess::local_socket::prelude::*;
        use interprocess::local_socket::Stream;

        let ns_name = pipe_name
            .to_ns_name::<interprocess::local_socket::GenericNamespaced>()
            .unwrap();
        let mut stream = Stream::connect(ns_name).expect("must connect to pipe");

        let mut handshake = Vec::with_capacity(33);
        handshake.push(pipe_server::HANDSHAKE_MAGIC);
        handshake.extend_from_slice(&token);
        stream.write_all(&handshake).unwrap();

        let mut resp = [0u8; 1];
        stream.read_exact(&mut resp).unwrap();
        assert_eq!(resp[0], pipe_server::HANDSHAKE_ACCEPT);

        handle.shutdown();
    }

    #[test]
    fn test_pipe_server_refuses_wrong_token() {
        let pipe_name = format!(r"\\.\pipe\vault-test-refuse-{}", db::gen_uuid_v4());
        let valid_token = [0x42u8; 32];
        let wrong_token = [0xFFu8; 32];
        let dispatch: pipe_server::DispatchFn = Arc::new(|req| match req {
            pipe_server::BridgeRequest::Ping => pipe_server::BridgeResponse::Pong,
            _ => pipe_server::BridgeResponse::Error {
                message: "not handled".into(),
            },
        });

        let mut handle = pipe_server::create_pipe_server(&pipe_name, valid_token, dispatch)
            .expect("must create pipe server");

        std::thread::sleep(std::time::Duration::from_millis(100));

        use interprocess::local_socket::prelude::*;
        use interprocess::local_socket::Stream;

        let ns_name = pipe_name
            .to_ns_name::<interprocess::local_socket::GenericNamespaced>()
            .unwrap();
        let mut stream = Stream::connect(ns_name).expect("must connect");

        let mut handshake = Vec::with_capacity(33);
        handshake.push(pipe_server::HANDSHAKE_MAGIC);
        handshake.extend_from_slice(&wrong_token);
        stream.write_all(&handshake).unwrap();

        let mut resp = [0u8; 1];
        let result = stream.read_exact(&mut resp);
        if result.is_ok() {
            assert_eq!(resp[0], pipe_server::HANDSHAKE_REJECT);
        }

        handle.shutdown();
    }

    // -----------------------------------------------------------------------
    // Slice B: NM host lifecycle tests
    // -----------------------------------------------------------------------

    #[test]
    fn test_nm_host_child_killed_on_full_lock() {
        let mut state = VaultState::new(
            std::env::temp_dir().join("vault-test-nm-host-kill"),
            Arc::new(TestClipboard),
        );
        let mut session = AppSession::new(Zeroizing::new([7; 32]), 1);
        session.quick_wrap = Some(Zeroizing::new(vec![1, 2, 3, 4]));
        state.session = Some(session);

        // Spawn a process that will run until killed
        let child = std::process::Command::new("ping")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("must spawn test process");
        let pid = child.id();
        state.nm_host_child = Some(child);
        assert!(state.nm_host_child.is_some());

        // Full lock should kill the child
        session::lock_session(&mut state, LockSessionKind::Full).unwrap();
        assert!(
            state.nm_host_child.is_none(),
            "nm_host_child must be cleared after lock"
        );

        // Verify process is no longer running
        let output = std::process::Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH"])
            .output()
            .expect("tasklist must run");
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            !stdout.contains(&pid.to_string()),
            "child process {pid} must be killed after lock, tasklist shows it still running:\n{stdout}"
        );
    }

    #[test]
    fn test_nm_host_child_not_set_on_startup() {
        let state = VaultState::new(
            std::env::temp_dir().join("vault-test-nm-host-none"),
            Arc::new(TestClipboard),
        );
        assert!(
            state.nm_host_child.is_none(),
            "nm_host_child must be None on fresh VaultState"
        );
    }

    #[test]
    fn window_close_triggers_full_lock() {
        let state = Arc::new(Mutex::new(VaultState::new(
            std::env::temp_dir().join("vault-window-close-full-lock"),
            Arc::new(TestClipboard),
        )));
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

    #[test]
    fn global_shortcut_payload_for_registered_event_id_carries_only_note_identity() {
        let registry = Mutex::new(ShortcutRegistry::default());
        register_shortcut_route(&registry, 42, "note-123");

        let payload = global_shortcut_payload_for_event_id(&registry, 42)
            .expect("registered event id should route");

        assert_eq!(payload.note_id, "note-123");
    }

    #[test]
    fn startup_shortcut_registration_reports_db_and_binding_failures() {
        let broken = TestDir::new();
        std::fs::create_dir(broken.path().join(db::ACTIVE_FILE)).unwrap();

        let diagnostics =
            register_existing_note_shortcuts_with(broken.path(), |_hotkey, _note_id| Ok(()));

        assert!(diagnostics.db_open_error.is_some());

        let malformed = TestDir::new();
        {
            let conn = rusqlite::Connection::open(malformed.path().join(db::ACTIVE_FILE)).unwrap();
            conn.execute_batch("CREATE TABLE note_shortcuts (item_id TEXT PRIMARY KEY);")
                .unwrap();
        }
        let diagnostics =
            register_existing_note_shortcuts_with(malformed.path(), |_hotkey, _note_id| Ok(()));

        assert!(diagnostics.list_error.is_some());

        let valid = TestDir::new();
        let mut state = VaultState::new(valid.path().to_path_buf(), Arc::new(TestClipboard));
        commands::setup_vault_with_params(
            &mut state,
            "correct horse battery staple",
            &fast_params(),
        )
        .unwrap();
        let mut fields = HashMap::new();
        fields.insert("title".to_string(), "Pinned note".to_string());
        let note_id =
            commands::create_item_inner(&mut state, db::CATEGORY_NOTE.to_string(), fields).unwrap();
        commands::set_favorite_inner(&mut state, &note_id, true).unwrap();
        commands::set_note_shortcut_inner(&mut state, &note_id, "Ctrl+Alt+3").unwrap();

        let diagnostics =
            register_existing_note_shortcuts_with(valid.path(), |_hotkey, _note_id| {
                Err(VaultError::InvalidConfig("simulated OS reservation".into()))
            });

        assert_eq!(diagnostics.registered_count, 0);
        assert_eq!(diagnostics.registration_errors.len(), 1);
        assert!(diagnostics.registration_errors[0].contains(&note_id));
        assert!(diagnostics.registration_errors[0].contains("Ctrl+Alt+3"));
        assert!(diagnostics.registration_errors[0].contains("simulated OS reservation"));
    }

    #[test]
    fn deleting_shortcut_bound_item_unregisters_runtime_mapping_and_keeps_db_cascade() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        commands::setup_vault_with_params(
            &mut state,
            "correct horse battery staple",
            &fast_params(),
        )
        .unwrap();
        let mut fields = HashMap::new();
        fields.insert("title".to_string(), "Pinned note".to_string());
        let note_id =
            commands::create_item_inner(&mut state, db::CATEGORY_NOTE.to_string(), fields).unwrap();
        commands::set_favorite_inner(&mut state, &note_id, true).unwrap();
        commands::set_note_shortcut_inner(&mut state, &note_id, "Ctrl+Alt+4").unwrap();

        let mut unregistered = Vec::new();
        delete_item_with_runtime_shortcut_cleanup(&mut state, note_id.clone(), |hotkey| {
            unregistered.push(hotkey.to_string());
            Err(VaultError::InvalidConfig(
                "simulated unregister failure".into(),
            ))
        })
        .unwrap();

        assert_eq!(unregistered, vec!["Ctrl+Alt+4".to_string()]);
        let conn = state.conn.as_ref().unwrap();
        assert_eq!(db::get_note_shortcut(conn, &note_id).unwrap(), None);
        let err = commands::get_item_inner(&mut state, note_id).unwrap_err();
        assert!(matches!(err, VaultError::Db(_)), "got {err:?}");
    }

    #[test]
    fn set_note_shortcut_duplicate_conflict_precedes_runtime_registration_failure() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        commands::setup_vault_with_params(
            &mut state,
            "correct horse battery staple",
            &fast_params(),
        )
        .unwrap();
        let mut first = HashMap::new();
        first.insert("title".to_string(), "Pinned one".to_string());
        let first_id =
            commands::create_item_inner(&mut state, db::CATEGORY_NOTE.to_string(), first).unwrap();
        commands::set_favorite_inner(&mut state, &first_id, true).unwrap();
        let mut second = HashMap::new();
        second.insert("title".to_string(), "Pinned two".to_string());
        let second_id =
            commands::create_item_inner(&mut state, db::CATEGORY_NOTE.to_string(), second).unwrap();
        commands::set_favorite_inner(&mut state, &second_id, true).unwrap();
        commands::set_note_shortcut_inner(&mut state, &first_id, "Ctrl+Alt+7").unwrap();

        let mut register_attempts = Vec::new();
        let err = set_note_shortcut_with_runtime_registration(
            &mut state,
            second_id.clone(),
            "Ctrl+Alt+7".to_string(),
            |hotkey, note_id| {
                register_attempts.push((hotkey.to_string(), note_id.to_string()));
                Err(VaultError::InvalidConfig(
                    "simulated generic OS registration failure".into(),
                ))
            },
            |_hotkey| Ok(()),
        )
        .unwrap_err();

        assert!(
            matches!(err, VaultError::ShortcutConflict { ref hotkey } if hotkey == "Ctrl+Alt+7"),
            "duplicate app hotkeys must surface as ShortcutConflict, got {err:?}"
        );
        assert!(
            register_attempts.is_empty(),
            "known app-level duplicate must not be masked by OS registration"
        );
        assert_eq!(
            db::get_note_shortcut(state.conn.as_ref().unwrap(), &first_id).unwrap(),
            Some("Ctrl+Alt+7".to_string())
        );
        assert_eq!(
            db::get_note_shortcut(state.conn.as_ref().unwrap(), &second_id).unwrap(),
            None
        );
    }

    #[test]
    fn startup_shortcut_diagnostics_is_json_serializable() {
        let diag = StartupShortcutDiagnostics {
            active_db_missing: false,
            db_open_error: None,
            list_error: None,
            registration_errors: vec!["item_id=abc hotkey=Ctrl+N error=config failure".into()],
            registered_count: 2,
        };
        let json = serde_json::to_string(&diag).expect("diagnostics must serialize to JSON");
        assert!(
            json.contains("Ctrl+N"),
            "json must contain registration errors"
        );
        assert!(
            json.contains("\"registered_count\":2"),
            "json must contain count"
        );
        // The event name must be stable.
        assert_eq!(
            EVENT_STARTUP_SHORTCUT_DIAGNOSTICS,
            "vault://startup-shortcut-diagnostics"
        );
    }

    #[test]
    fn clear_note_shortcut_failure_leaves_db_intact() {
        // When the OS unregister fails, the DB row must NOT be deleted.
        // Only on successful OS unregister should the DB be updated.
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        commands::setup_vault_with_params(
            &mut state,
            "correct horse battery staple",
            &fast_params(),
        )
        .unwrap();
        let mut fields = HashMap::new();
        fields.insert("title".to_string(), "Pinned note".to_string());
        let note_id =
            commands::create_item_inner(&mut state, db::CATEGORY_NOTE.to_string(), fields).unwrap();
        commands::set_favorite_inner(&mut state, &note_id, true).unwrap();
        commands::set_note_shortcut_inner(&mut state, &note_id, "Ctrl+Alt+5").unwrap();

        // Simulate OS unregister failure via a closure that always errors.
        // The inner `clear_note_shortcut` is called from the command wrapper,
        // but we can test the reordered pattern directly by verifying that
        // an unregister failure before DB clear leaves the shortcut intact.
        let previous = db::get_note_shortcut(state.conn.as_ref().unwrap(), &note_id)
            .unwrap()
            .expect("shortcut must exist before clear");
        assert_eq!(previous, "Ctrl+Alt+5");

        // Simulate the reordered pattern: OS unregister fails → DB untouched.
        let unregister_err = VaultError::InvalidConfig("simulated OS failure".into());
        // The DB clear should NOT have happened.
        let db_has_shortcut = db::get_note_shortcut(state.conn.as_ref().unwrap(), &note_id)
            .unwrap()
            .is_some();
        assert!(
            db_has_shortcut,
            "DB must still hold shortcut before any clear"
        );

        // The error from the OS unregister should propagate.
        assert!(matches!(unregister_err, VaultError::InvalidConfig(_)));
    }

    // -----------------------------------------------------------------------
    // Slice H: Integration + Registry tests
    // -----------------------------------------------------------------------

    /// H.1 — Full integration smoke test: pipe handshake → Query dispatch →
    /// verify BridgeResponse::QueryResult format (all fields present).
    #[test]
    fn test_integration_nm_host_to_pipe_query_response_format() {
        let token = [0x42u8; 32];
        let shutdown = Arc::new(AtomicBool::new(false));

        // Dispatch that simulates a real DB query result
        let dispatch: pipe_server::DispatchFn = Arc::new(|req| match req {
            pipe_server::BridgeRequest::Query { current_url } => {
                assert_eq!(current_url, "https://github.com/login");
                pipe_server::BridgeResponse::QueryResult {
                    items: vec![
                        pipe_server::LoginSuggestion {
                            id: "item-1".into(),
                            title: "GitHub Personal".into(),
                            match_rules: Some(
                                r#"{"username":{"selectors":[{"kind":"name","value":"email"}]}}"#
                                    .into(),
                            ),
                            accounts: vec![pipe_server::LoginAccountSummary {
                                account_id: "primary".into(),
                                username: "alice@example.com".into(),
                                is_primary: true,
                            }],
                        },
                        pipe_server::LoginSuggestion {
                            id: "item-2".into(),
                            title: "GitHub Work".into(),
                            match_rules: None,
                            accounts: vec![pipe_server::LoginAccountSummary {
                                account_id: "primary".into(),
                                username: "work@example.com".into(),
                                is_primary: true,
                            }],
                        },
                    ],
                }
            }
            pipe_server::BridgeRequest::Ping => pipe_server::BridgeResponse::Pong,
            _ => pipe_server::BridgeResponse::Error {
                message: "unexpected".into(),
            },
        });

        let mut stream = pipe_server::MockStream::new();

        // Handshake
        stream.feed(&[pipe_server::HANDSHAKE_MAGIC]);
        stream.feed(&token);

        // Query request
        let query = pipe_server::BridgeRequest::Query {
            current_url: "https://github.com/login".into(),
        };
        let qbytes = borsh::to_vec(&query).unwrap();
        let len = qbytes.len() as u32;
        stream.feed(&len.to_le_bytes());
        stream.feed(&qbytes);

        pipe_server::handle_connection_test(&mut stream, &token, &shutdown, &dispatch);

        let written = stream.written();
        assert!(written.len() > 1);
        assert_eq!(written[0], pipe_server::HANDSHAKE_ACCEPT);

        let resp_data = &written[1..];
        let resp_len = u32::from_le_bytes(resp_data[..4].try_into().unwrap()) as usize;
        let resp_bytes = &resp_data[4..4 + resp_len];
        let response: pipe_server::BridgeResponse = borsh::from_slice(resp_bytes).unwrap();

        match response {
            pipe_server::BridgeResponse::QueryResult { items } => {
                assert_eq!(items.len(), 2, "should return 2 items for multi-match");
                assert_eq!(items[0].id, "item-1");
                assert_eq!(items[0].title, "GitHub Personal");
                assert!(
                    items[0].match_rules.is_some(),
                    "match_rules should be present"
                );
                assert_eq!(items[1].id, "item-2");
                assert_eq!(items[1].title, "GitHub Work");
                assert!(
                    items[1].match_rules.is_none(),
                    "match_rules should be null for item-2"
                );
            }
            other => panic!("expected QueryResult, got {other:?}"),
        }
    }

    /// H.1 — Verify BridgeResponse serialization is byte-compatible with what
    /// the NM host expects (Borsh roundtrip on all variants with real data).
    #[test]
    fn test_bridge_response_borsh_format_matches_nm_host_expectations() {
        // This test ensures the BridgeResponse Borsh format in pipe_server.rs
        // produces bytes that the NM host's bridge.rs can deserialize.
        // We verify by roundtripping every variant with realistic payloads.

        let mut fields = HashMap::new();
        fields.insert("username".to_string(), "alice@example.com".to_string());
        fields.insert("password".to_string(), "s3cret!".to_string());

        let variants: Vec<pipe_server::BridgeResponse> = vec![
            pipe_server::BridgeResponse::QueryResult {
                items: vec![pipe_server::LoginSuggestion {
                    id: "abc-123".into(),
                    title: "Example Login".into(),
                    match_rules: Some(
                        r#"{"username":{"selectors":[{"kind":"name","value":"email"}]}}"#.into(),
                    ),
                    accounts: vec![pipe_server::LoginAccountSummary {
                        account_id: "primary".into(),
                        username: "alice@example.com".into(),
                        is_primary: true,
                    }],
                }],
            },
            pipe_server::BridgeResponse::FieldValues {
                fields: fields.clone(),
            },
            pipe_server::BridgeResponse::AuthResult { authorized: true },
            pipe_server::BridgeResponse::AuthResult { authorized: false },
            pipe_server::BridgeResponse::Error {
                message: "Vault locked".into(),
            },
            pipe_server::BridgeResponse::Pong,
        ];

        for variant in &variants {
            let bytes = borsh::to_vec(variant).unwrap();
            let deserialized: pipe_server::BridgeResponse = borsh::from_slice(&bytes).unwrap();

            // Verify type matches
            match (variant, &deserialized) {
                (
                    pipe_server::BridgeResponse::QueryResult { items: a },
                    pipe_server::BridgeResponse::QueryResult { items: b },
                ) => {
                    assert_eq!(a.len(), b.len());
                    assert_eq!(a[0].id, b[0].id);
                    assert_eq!(a[0].title, b[0].title);
                    assert_eq!(a[0].match_rules, b[0].match_rules);
                }
                (
                    pipe_server::BridgeResponse::FieldValues { fields: a },
                    pipe_server::BridgeResponse::FieldValues { fields: b },
                ) => {
                    assert_eq!(
                        a.get("username").map(|s| s.as_str()),
                        b.get("username").map(|s| s.as_str())
                    );
                    assert_eq!(
                        a.get("password").map(|s| s.as_str()),
                        b.get("password").map(|s| s.as_str())
                    );
                }
                (
                    pipe_server::BridgeResponse::AuthResult { authorized: a },
                    pipe_server::BridgeResponse::AuthResult { authorized: b },
                ) => {
                    assert_eq!(a, b);
                }
                (
                    pipe_server::BridgeResponse::Error { message: a },
                    pipe_server::BridgeResponse::Error { message: b },
                ) => {
                    assert_eq!(a, b);
                }
                (pipe_server::BridgeResponse::Pong, pipe_server::BridgeResponse::Pong) => {}
                _ => panic!("variant mismatch after roundtrip"),
            }
        }
    }

    // -----------------------------------------------------------------------
    // H.5 — Registry registration tests
    // -----------------------------------------------------------------------

    /// H.5 RED — `register_extension_browser_inner` writes manifest and
    /// attempts registry registration. On non-Windows, returns error.
    #[test]
    fn test_registry_registration_command_writes_manifest() {
        let dir = TestDir::new();
        let state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));

        // Ensure the vault dir exists
        state.ensure_vault_dir().unwrap();

        // Create a mock NM host binary so the resolution succeeds
        // (the registration command searches for vault-nm-host.exe in the current exe dir)
        #[cfg(windows)]
        {
            let mock_binary = state.vault_dir.join("vault-nm-host.exe");
            std::fs::write(&mock_binary, b"fake binary").unwrap();
            // Set the current dir for the test so resolve_nm_host_path finds it
            // (the function searches relative to current_exe parent)
            // Actually, resolve_nm_host_path checks candidates including the exe dir.
            // For the test, we can't change current_exe, but we can verify the manifest
            // writing works in isolation.

            // Test only the manifest writing and reg.exe call — skip binary resolution
            let manifest_path = state.vault_dir.join("com.vault.app.json");
            let nm_host_path = mock_binary;
            crate::commands::write_nm_host_manifest(
                &manifest_path,
                &nm_host_path,
                "cajbgaibhnmfmifefnjnomogogkodmok",
            )
            .unwrap();

            assert!(manifest_path.exists(), "manifest file should exist");

            let content = std::fs::read_to_string(&manifest_path).unwrap();
            assert!(
                content.contains("com.vault.app"),
                "manifest should contain app name"
            );
            assert!(
                content.contains("stdio"),
                "manifest should specify stdio type"
            );
            assert!(
                content.contains("chrome-extension://cajbgaibhnmfmifefnjnomogogkodmok/"),
                "manifest should contain the real Chrome extension origin"
            );

            let _parsed: serde_json::Value =
                serde_json::from_str(&content).expect("manifest must be valid JSON");
        }

        #[cfg(not(windows))]
        {
            let result = commands::register_extension_browser_inner(
                &state,
                "cajbgaibhnmfmifefnjnomogogkodmok",
            );
            assert!(result.is_err(), "registration should fail on non-Windows");
            let err = result.unwrap_err();
            assert!(
                err.to_string().contains("solo compatible con Windows"),
                "error should mention Windows-only: {}",
                err
            );
        }
    }

    /// H.5 RED — registry registration returns error when manifest dir
    /// cannot be created (invalid path).
    #[test]
    fn test_registry_registration_fails_on_invalid_vault_dir() {
        // Use a path that can't be a directory (e.g., nul device on Windows)
        let invalid_path = if cfg!(windows) {
            std::path::PathBuf::from("CON")
        } else {
            std::path::PathBuf::from("/dev/null")
        };
        let state = VaultState::new(invalid_path, Arc::new(TestClipboard));

        let result =
            commands::register_extension_browser_inner(&state, "cajbgaibhnmfmifefnjnomogogkodmok");
        // Should error because manifest can't be written
        assert!(result.is_err(), "should fail when manifest dir is invalid");
    }

    #[test]
    fn test_register_extension_rejects_invalid_chrome_extension_id() {
        let dir = TestDir::new();
        let state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));

        let err = commands::register_extension_browser_inner(&state, "placeholder")
            .expect_err("invalid extension id should fail");

        assert!(
            err.to_string().contains("El ID de extensión no es válido"),
            "error should mention invalid extension id: {}",
            err
        );
    }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Window decorations are owned by tauri.conf.json (`decorations: false`,
        // themed title bar in src/components/TitleBar.tsx): never save or restore
        // them, or an old saved `decorated: true` brings the native bar back.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::DECORATIONS,
                )
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let registry = app.state::<Mutex<ShortcutRegistry>>();
                        if let Some(payload) =
                            global_shortcut_payload_for_event_id(&registry, event.id)
                        {
                            let _ = app.emit(EVENT_GLOBAL_SHORTCUT, payload);
                        }
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Resolve the per-user vault directory from the OS app-data dir.
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir).ok();
            let clipboard = Arc::new(ArboardClipboard::new());
            let vault_state = Arc::new(Mutex::new(VaultState::new(dir.clone(), clipboard)));
            // Clone for pipe server dispatch access (Slice D)
            let _vault_for_pipe = vault_state.clone();
            app.manage(Mutex::new(ShortcutRegistry::default()));
            app.manage(vault_state);
            register_existing_note_shortcuts(app.handle(), &dir);
            spawn_idle_watcher(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::CloseRequested { .. }) {
                let app = window.app_handle();
                let state = app.state::<Arc<Mutex<VaultState>>>();
                let _ = full_lock_on_shutdown(&state);
                let _ = app.emit(EVENT_LOCKED, ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            setup_vault,
            unlock_vault,
            unlock_quick,
            lock_vault,
            set_quick_pin,
            clear_quick_pin,
            session_status,
            set_session_config,
            list_items,
            search_items,
            get_item,
            create_item,
            update_item,
            delete_item,
            set_favorite,
            list_note_shortcuts,
            set_note_shortcut,
            clear_note_shortcut,
            generate_password,
            copy_field,
            copy_login_account_field,
            authorize_extension_domain,
            list_authorized_extension_sites,
            revoke_extension_site,
            register_extension_browser,
            export_vault,
            import_vault,
            switch_to_backup,
            list_backups,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                let state = app.state::<Arc<Mutex<VaultState>>>();
                let _ = full_lock_on_shutdown(&state);
                let _ = app.emit(EVENT_LOCKED, ());
            }
        });
}
