//! Pure command logic + IPC DTOs for the 18 Tauri commands.
//!
//! Every command's logic lives in a `*_inner` function operating on
//! `&mut VaultState` plus plain input types — with no Tauri types — so the
//! integration tests can drive the full setup→unlock→create→lock round-trip
//! against a mock clipboard without spinning up a webview. `lib.rs` contains
//! the thin `#[tauri::command]` wrappers that pull `tauri::State` and
//! `AppHandle`, delegate here, then emit the three `vault://` events.
//!
//! Portability commands (`export_vault`, `import_vault`, `switch_to_backup`,
//! `list_backups`) are stubs that return [`VaultError::Stub`]; Unit 4 replaces
//! them with real implementations (design file-changes table: `format.rs`).

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use tauri::Emitter;

use crate::clipboard::guarded_copy;
use crate::crypto::{self, Argon2Params, PasswordGenOptions};
use crate::db::{self, ItemDetail, VaultMeta};
use crate::format;
use crate::pipe_server;
use crate::session::{
    config_from_meta, now_unix_secs, params_from_meta, AppSession, LockKind, LockSessionKind,
    VaultError, VaultState, MAX_CLIPBOARD_CLEAR_SEC, MIN_CLIPBOARD_CLEAR_SEC, MIN_MASTER_PW_LEN,
    MIN_TIMEOUT_SEC,
};

// ===========================================================================
// IPC DTOs
// ===========================================================================

/// Result of `setup_vault`: the vault's DB path.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetupResult {
    pub db_path: String,
}

/// Snapshot of session state returned by `session_status` and `unlock_vault`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionStatus {
    /// `true` when the vault is currently locked (no DEK in memory).
    pub locked: bool,
    pub lock_kind: LockKind,
    /// `true` when a vault database exists on this device.
    pub setup: bool,
    pub quick_pin_configured: bool,
    /// Current idle-timeout setting (seconds).
    pub timeout_secs: u32,
    /// Current clipboard auto-clear setting (seconds).
    pub clipboard_clear_secs: u32,
    /// Whether inactivity locks are enabled for this vault.
    pub idle_lock_enabled: bool,
}

/// Per-category list/search result. Title is decrypted in session; non-title
/// sensitive fields are NOT included here (per the item-management spec).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemSummary {
    pub id: String,
    pub category: String,
    pub title: String,
    pub favorite: bool,
    pub created_at: i64,
    pub updated_at: i64,
    /// First 6 digits of the card number (BIN — non-sensitive, issuer-only)
    /// so the frontend can render the card-brand icon. Always `None` for
    /// non-card items.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub card_first6: Option<String>,
}

/// Full item detail with every field decrypted in session, ordered by
/// `field_order`. Returned by `get_item`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemDetailDto {
    pub id: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub icon_key: Option<String>,
    /// Field name → decrypted value.
    #[serde(default)]
    pub fields: HashMap<String, String>,
}

/// Backup slot descriptor returned by `list_backups` (stub for now).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupInfo {
    pub id: String,
    pub path: String,
}

/// Payload emitted periodically by the idle watcher on `vault://idling` so the
/// frontend can show an inactivity countdown.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdlingPayload {
    pub idle_secs: u64,
    pub timeout_secs: u32,
}

/// A login item suggestion returned by `search_logins_by_hostname`.
/// Includes decrypted title and match_rules for the content script.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginSuggestion {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
}

/// Decrypted field values returned by `get_login_fields_by_id`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FieldValues {
    pub fields: HashMap<String, String>,
}

/// Outcome of [`copy_field_inner`]: the shared clipboard-ownership handle plus
/// the auto-clear delay, so the command wrapper can spawn an asynchronous
/// auto-clear timer without holding the `VaultState` lock.
#[derive(Clone)]
pub struct CopyOutcome {
    /// Shared handle to the bytes the vault just placed on the clipboard.
    pub owner: std::sync::Arc<std::sync::Mutex<Option<Vec<u8>>>>,
    /// Seconds to wait before guarded-clearing the clipboard.
    pub clear_after_secs: u32,
}

// ===========================================================================
// Session commands
// ===========================================================================

/// Validate the master password length against the spec minimum (vault-setup).
fn validate_master_pw(pw: &str) -> Result<(), VaultError> {
    if pw.len() < MIN_MASTER_PW_LEN {
        return Err(VaultError::MasterTooShort {
            min: MIN_MASTER_PW_LEN,
            got: pw.len(),
        });
    }
    Ok(())
}

fn validate_quick_pin(pin: &str) -> Result<(), VaultError> {
    if !(4..=6).contains(&pin.len()) || !pin.bytes().all(|b| b.is_ascii_digit()) {
        return Err(VaultError::InvalidConfig(
            "quick PIN must be 4-6 ASCII digits".into(),
        ));
    }
    Ok(())
}

/// `setup_vault` at production default Argon2id parameters.
pub fn setup_vault_inner(
    state: &mut VaultState,
    master_password: &str,
) -> Result<SetupResult, VaultError> {
    setup_vault_with_params_and_quick_pin(state, master_password, None, &Argon2Params::default())
}

/// First-run vault setup with explicit Argon2id parameters. Tests pass reduced
/// `params` so the integration suite runs in seconds; production always uses
/// [`Argon2Params::default`].
///
/// Steps: validate password, ensure no existing vault, gen salt + DEK, derive
/// the master-password KEK, wrap the DEK once, write `vault_meta`, open the
/// session. Validates the vault-setup spec scenarios.
pub fn setup_vault_with_params(
    state: &mut VaultState,
    master_password: &str,
    params: &Argon2Params,
) -> Result<SetupResult, VaultError> {
    setup_vault_with_params_and_quick_pin(state, master_password, None, params)
}

pub fn setup_vault_with_params_and_quick_pin(
    state: &mut VaultState,
    master_password: &str,
    quick_pin: Option<&str>,
    params: &Argon2Params,
) -> Result<SetupResult, VaultError> {
    validate_master_pw(master_password)?;
    if let Some(pin) = quick_pin {
        validate_quick_pin(pin)?;
    }
    state.ensure_vault_dir()?;
    let active = state.active_db_path();
    if active.exists() {
        return Err(VaultError::AlreadySetup);
    }
    let conn = db::open(&active)?;

    let pw_salt = crypto::generate_salt();
    let dek = crypto::generate_dek();

    let pw_kek = crypto::derive_key(master_password.as_bytes(), &pw_salt, params)?;
    let pw_wrap = crypto::wrap_dek(dek.as_slice(), pw_kek.as_slice())?;

    let now = now_unix_secs() as i64;
    let meta = VaultMeta {
        db_id: db::gen_uuid_v4(),
        pw_salt: pw_salt.to_vec(),
        mnem_salt: Vec::new(),
        argon2_m: params.m_cost,
        argon2_t: params.t_cost,
        argon2_p: params.p_cost,
        pw_wrap,
        mnem_wrap: Vec::new(),
        mnemonic_ack: false,
        created_at: now,
        fmt_version: db::FMT_VERSION,
        session_timeout_sec: state.config.timeout_sec,
        clipboard_clear_sec: state.config.clipboard_clear_sec,
        idle_lock_enabled: state.config.idle_lock_enabled,
        quick_wrap: Vec::new(),
        quick_salt: Vec::new(),
    };
    db::write_vault_meta(&conn, &meta)?;
    // Register the freshly-created active vault in the slot registry. Without
    // this entry, the Unit 4 portability commands (`switch_to_backup`,
    // `list_backups`, and the `demote_current_to_backup` leg of
    // `import_vault`) would raise `NoActiveVault` even though `active.db`
    // exists on disk — registry and file are tracked independently on
    // purpose, so setup is responsible for keeping them in sync.
    db::set_active(&state.vault_dir, active.clone(), meta.db_id.clone())?;

    let now_u = now_unix_secs();
    let mut session = AppSession::new(dek, now_u);
    if let Some(pin) = quick_pin {
        mint_quick_wrap(&mut session, pin)?;
        if let Some(quick_wrap) = session.quick_wrap.as_ref() {
            db::update_quick_unlock_config(
                &conn,
                Some(quick_wrap.as_slice()),
                Some(&session.quick_salt),
            )?;
        }
    }
    state.session = Some(session);
    state.conn = Some(conn);
    state.failure.reset();

    Ok(SetupResult {
        db_path: active.to_string_lossy().to_string(),
    })
}

/// Open the active DB connection into `state.conn` if not already open.
fn open_active_conn(state: &mut VaultState) -> Result<(), VaultError> {
    if state.conn.is_none() {
        let path = state.active_db_path();
        if !path.exists() {
            return Err(VaultError::NotSetup);
        }
        state.conn = Some(db::open(&path)?);
    }
    Ok(())
}

/// Read persisted vault meta, refreshing `state.config` from disk.
fn load_meta_and_config(state: &mut VaultState) -> Result<VaultMeta, VaultError> {
    open_active_conn(state)?;
    let conn = state
        .conn
        .as_ref()
        .expect("conn open after open_active_conn");
    let meta = db::read_vault_meta(conn).map_err(|e| match e {
        db::DbError::VaultNotInitialized => VaultError::NotSetup,
        other => VaultError::Db(other),
    })?;
    state.config = config_from_meta(&meta);
    Ok(meta)
}

fn apply_persisted_quick_unlock(session: &mut AppSession, meta: &VaultMeta) {
    if meta.quick_wrap.is_empty() || meta.quick_salt.len() != crypto::ARGON2_SALT_LEN {
        session.quick_wrap = None;
        session.quick_salt = [0; 32];
        return;
    }

    let mut quick_salt = [0u8; crypto::ARGON2_SALT_LEN];
    quick_salt.copy_from_slice(&meta.quick_salt);
    session.quick_wrap = Some(meta.quick_wrap.clone().into());
    session.quick_salt = quick_salt;
}

/// Build a [`SessionStatus`] snapshot from current state.
pub fn session_status_inner(state: &mut VaultState) -> Result<SessionStatus, VaultError> {
    let setup = state.is_setup();
    // Refresh `state.config` from disk first, then snapshot. The previous
    // version copied the in-memory config before calling
    // `load_meta_and_config`, which mutates `state.config` from the
    // persisted metadata — returning a stale snapshot of values that no
    // longer matched the authoritative source.
    let quick_pin_configured = if setup {
        let meta = load_meta_and_config(state)?;
        !meta.quick_wrap.is_empty() && meta.quick_salt.len() == crypto::ARGON2_SALT_LEN
    } else {
        false
    };
    let config = state.config;
    Ok(SessionStatus {
        locked: state.lock_kind() != LockKind::Unlocked,
        lock_kind: state.lock_kind(),
        setup,
        quick_pin_configured,
        timeout_secs: config.timeout_sec,
        clipboard_clear_secs: config.clipboard_clear_sec,
        idle_lock_enabled: config.idle_lock_enabled,
    })
}

/// Unlock the vault with the master password. On wrong password, increments the
/// rate-limit counter and returns [`VaultError::RateLimited`] carrying the
/// delay to apply before another attempt (vault-session spec).
pub fn unlock_vault_inner(
    state: &mut VaultState,
    master_password: &str,
) -> Result<SessionStatus, VaultError> {
    let meta = load_meta_and_config(state)?;
    let params = params_from_meta(&meta);
    let pw_kek = crypto::derive_key(master_password.as_bytes(), &meta.pw_salt, &params)?;
    match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) {
        Ok(dek) => {
            let mut session = AppSession::new(dek, now_unix_secs());
            apply_persisted_quick_unlock(&mut session, &meta);
            state.session = Some(session);
            state.idle_locked = None;
            hydrate_extension_authorization_cache_best_effort(state);
            state.failure.reset();
            Ok(SessionStatus {
                locked: false,
                lock_kind: LockKind::Unlocked,
                setup: true,
                quick_pin_configured: !meta.quick_wrap.is_empty()
                    && meta.quick_salt.len() == crypto::ARGON2_SALT_LEN,
                timeout_secs: state.config.timeout_sec,
                clipboard_clear_secs: state.config.clipboard_clear_sec,
                idle_lock_enabled: state.config.idle_lock_enabled,
            })
        }
        Err(_) => {
            let delay = state.failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}

fn mint_quick_wrap(session: &mut AppSession, pin: &str) -> Result<(), VaultError> {
    validate_quick_pin(pin)?;
    let quick_salt = crypto::generate_salt();
    let quick_kek = crypto::derive_quick_kek(pin.as_bytes(), &quick_salt)?;
    session.quick_wrap =
        Some(crypto::wrap_dek(session.dek.as_slice(), quick_kek.as_slice())?.into());
    session.quick_salt = quick_salt;
    Ok(())
}

/// Resume an idle-locked session with the in-memory quick-wrap. This never
/// touches the persisted password wrap; after a full lock there is no retained
/// quick material and the command is rejected.
pub fn unlock_quick_inner(state: &mut VaultState, pin: &str) -> Result<SessionStatus, VaultError> {
    if state.idle_locked.is_none() {
        return Err(VaultError::Locked);
    }
    validate_quick_pin(pin)?;

    let (quick_wrap, quick_salt) = {
        let idle = state.idle_locked.as_ref().expect("checked idle_locked");
        (idle.quick_wrap.clone(), idle.quick_salt)
    };
    let quick_kek = crypto::derive_quick_kek(pin.as_bytes(), &quick_salt)?;
    match crypto::unwrap_dek(quick_wrap.as_slice(), quick_kek.as_slice()) {
        Ok(dek) => {
            let refreshed_wrap = crypto::wrap_dek(dek.as_slice(), quick_kek.as_slice())?;
            let mut session = AppSession::new(dek, now_unix_secs());
            session.quick_wrap = Some(refreshed_wrap.into());
            session.quick_salt = quick_salt;
            state.session = Some(session);
            state.idle_locked = None;
            hydrate_extension_authorization_cache_best_effort(state);
            state.quick_failure.reset();
            Ok(SessionStatus {
                locked: false,
                lock_kind: LockKind::Unlocked,
                setup: true,
                quick_pin_configured: state
                    .session
                    .as_ref()
                    .and_then(|s| s.quick_wrap.as_ref())
                    .is_some(),
                timeout_secs: state.config.timeout_sec,
                clipboard_clear_secs: state.config.clipboard_clear_sec,
                idle_lock_enabled: state.config.idle_lock_enabled,
            })
        }
        Err(_) => {
            let delay = state.quick_failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}

/// Manual lock. Manual locks are full locks: zeroize the DEK, drop any retained
/// quick-unlock material, and guarded-clear the vault-owned clipboard. Returns
/// whether the clipboard was cleared (for shared event-emission logic).
pub fn lock_vault_inner(state: &mut VaultState) -> Result<bool, VaultError> {
    crate::session::lock_session(state, LockSessionKind::Full)
}

/// Apply the idle-watcher tick. Locks the session if the inactivity timeout has
/// elapsed.
pub fn idle_tick_inner(
    state: &mut VaultState,
    now: u64,
) -> Result<crate::session::IdleActionResult, VaultError> {
    crate::session::check_idle_and_lock(state, now)
}

/// `set_session_config`. Validates ranges (clipboard clear within 10-30s per
/// the clipboard-security spec) and persists to `vault_meta` so the values
/// survive a lock/unlock cycle. A locked session still accepts config changes.
///
/// Persistence-safe: validates first, persists to disk (if setup), then
/// applies the supplied values to `state.config`. If either validation or
/// persistence fails, `state.config` is left untouched — the in-memory
/// snapshot never reports a value that the persisted layer rejected.
pub fn set_session_config_inner(
    state: &mut VaultState,
    timeout_secs: Option<u32>,
    clipboard_clear_secs: Option<u32>,
    idle_lock_enabled: Option<bool>,
) -> Result<(), VaultError> {
    // 1. Validate first — no in-memory side effects on failure.
    if let Some(t) = timeout_secs {
        if t < MIN_TIMEOUT_SEC {
            return Err(VaultError::InvalidConfig(format!(
                "timeout must be at least {MIN_TIMEOUT_SEC} seconds"
            )));
        }
    }
    if let Some(c) = clipboard_clear_secs {
        if !(MIN_CLIPBOARD_CLEAR_SEC..=MAX_CLIPBOARD_CLEAR_SEC).contains(&c) {
            return Err(VaultError::InvalidConfig(format!(
                "clipboard clear must be in {MIN_CLIPBOARD_CLEAR_SEC}..={MAX_CLIPBOARD_CLEAR_SEC} seconds"
            )));
        }
    }
    // 2. Persist to disk first (if setup) — if this fails, the in-memory
    // config stays aligned with what the persisted layer actually holds.
    if state.is_setup() {
        open_active_conn(state)?;
        let conn = state
            .conn
            .as_ref()
            .expect("conn open after open_active_conn");
        db::update_session_config(conn, timeout_secs, clipboard_clear_secs, idle_lock_enabled)?;
    }
    // 3. Only after a successful persistence, apply to the in-memory cache.
    if let Some(t) = timeout_secs {
        state.config.timeout_sec = t;
    }
    if let Some(c) = clipboard_clear_secs {
        state.config.clipboard_clear_sec = c;
    }
    if let Some(enabled) = idle_lock_enabled {
        state.config.idle_lock_enabled = enabled;
    }
    Ok(())
}

// ===========================================================================
// Item + generator commands
// ===========================================================================

fn map_summary(meta: db::ItemMeta, card_first6: Option<String>) -> ItemSummary {
    ItemSummary {
        id: meta.id,
        category: meta.category,
        title: meta.title,
        favorite: meta.favorite,
        created_at: meta.created_at,
        updated_at: meta.updated_at,
        card_first6,
    }
}

fn map_detail(d: ItemDetail) -> ItemDetailDto {
    let fields = d.fields.into_iter().collect();
    ItemDetailDto {
        id: d.id,
        category: d.category,
        created_at: d.created_at,
        updated_at: d.updated_at,
        icon_key: d.icon_key,
        fields,
    }
}

/// Record user activity on the active session (bumps the idle timer).
fn bump_activity(state: &VaultState, now: u64) {
    if let Some(sess) = &state.session {
        sess.bump_activity(now);
    }
}

/// `list_items`. `category = None` unions all three fixed categories.
pub fn list_items_inner(
    state: &mut VaultState,
    category: Option<String>,
) -> Result<Vec<ItemSummary>, VaultError> {
    let now = now_unix_secs();
    // Disjoint borrow of two struct fields at once: `session` and `conn`.
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let mut out = Vec::new();
    match &category {
        Some(c) => out.extend(db::list_items(conn, dek, c)?),
        None => {
            for c in [db::CATEGORY_LOGIN, db::CATEGORY_CARD, db::CATEGORY_NOTE] {
                out.extend(db::list_items(conn, dek, c)?);
            }
        }
    }
    bump_activity(state, now);
    Ok(out
        .into_iter()
        .map(|meta| {
            let c6 = if meta.category == db::CATEGORY_CARD {
                db::decrypt_card_first6(conn, dek, &meta.id).unwrap_or_default()
            } else {
                None
            };
            map_summary(meta, c6)
        })
        .collect())
}

/// `search_items`. Title-only match within a category (or across all three
/// when `category` is `None`). Non-title sensitive fields are never decrypted
/// for search (item-management spec).
pub fn search_items_inner(
    state: &mut VaultState,
    category: Option<String>,
    query: String,
) -> Result<Vec<ItemSummary>, VaultError> {
    let now = now_unix_secs();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let mut out = Vec::new();
    match &category {
        Some(c) => out.extend(db::search_items(conn, &dek, c, &query)?),
        None => {
            for c in [db::CATEGORY_LOGIN, db::CATEGORY_CARD, db::CATEGORY_NOTE] {
                out.extend(db::search_items(conn, &dek, c, &query)?);
            }
        }
    }
    bump_activity(state, now);
    Ok(out
        .into_iter()
        .map(|meta| {
            let c6 = if meta.category == db::CATEGORY_CARD {
                db::decrypt_card_first6(conn, &dek, &meta.id).unwrap_or_default()
            } else {
                None
            };
            map_summary(meta, c6)
        })
        .collect())
}

/// `get_item`. Decrypts ALL fields in session for display.
pub fn get_item_inner(state: &mut VaultState, id: String) -> Result<ItemDetailDto, VaultError> {
    let now = now_unix_secs();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let detail = db::get_item(conn, &dek, &id)?;
    bump_activity(state, now);
    Ok(map_detail(detail))
}

/// `set_favorite`. Updates an item's favorite flag; list queries apply the sort.
pub fn set_favorite_inner(
    state: &mut VaultState,
    id: &str,
    favorite: bool,
) -> Result<(), VaultError> {
    let now = now_unix_secs();
    state.session.as_ref().ok_or(VaultError::Locked)?;
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    db::set_favorite(conn, id, favorite)?;
    bump_activity(state, now);
    Ok(())
}

/// `set_note_shortcut`. Assigns or replaces a plaintext note hotkey binding.
/// The DB `UNIQUE(hotkey)` constraint validates conflicts across items.
pub fn set_note_shortcut_inner(
    state: &mut VaultState,
    item_id: &str,
    hotkey: &str,
) -> Result<(), VaultError> {
    let now = now_unix_secs();
    state.session.as_ref().ok_or(VaultError::Locked)?;
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    db::set_note_shortcut(conn, item_id, hotkey)?;
    bump_activity(state, now);
    Ok(())
}

/// `clear_note_shortcut`. Idempotently removes a note hotkey binding.
pub fn clear_note_shortcut_inner(state: &mut VaultState, item_id: &str) -> Result<(), VaultError> {
    let now = now_unix_secs();
    state.session.as_ref().ok_or(VaultError::Locked)?;
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    db::clear_note_shortcut(conn, item_id)?;
    bump_activity(state, now);
    Ok(())
}

/// Convert a `HashMap<String, String>` to a sorted `(name, value)` slice for
/// deterministic `field_order`.
fn fields_vec(fields: &HashMap<String, String>) -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = fields
        .iter()
        .map(|(k, val)| (k.clone(), val.clone()))
        .collect();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

/// `create_item`. Per-field encrypts every value under the session DEK.
/// Returns the new item's UUID id.
pub fn create_item_inner(
    state: &mut VaultState,
    category: String,
    fields: HashMap<String, String>,
) -> Result<String, VaultError> {
    // Validate match_rules if provided
    validate_match_rules_in_fields(&fields).map_err(VaultError::InvalidConfig)?;
    let now = now_unix_secs();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let pairs = fields_vec(&fields);
    let id = db::create_item(conn, &dek, &category, &pairs, None)?;
    bump_activity(state, now);
    Ok(id)
}

/// `update_item`. Partial upsert of the supplied fields; other fields keep
/// their existing ciphertext. `updated_at` is bumped.
pub fn update_item_inner(
    state: &mut VaultState,
    id: String,
    fields: HashMap<String, String>,
) -> Result<(), VaultError> {
    // Validate match_rules if provided
    validate_match_rules_in_fields(&fields).map_err(VaultError::InvalidConfig)?;
    let now = now_unix_secs();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let pairs = fields_vec(&fields);
    db::update_item(conn, &dek, &id, &pairs)?;
    bump_activity(state, now);
    Ok(())
}

/// `delete_item`. Cascade removes the item's encrypted fields. Although the
/// DB call needs no DEK, the session MUST be unlocked — items are only mutable
/// while the vault is open.
pub fn delete_item_inner(state: &mut VaultState, id: String) -> Result<(), VaultError> {
    if state.session.is_none() {
        return Err(VaultError::Locked);
    }
    let now = now_unix_secs();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    db::delete_item(conn, &id)?;
    bump_activity(state, now);
    Ok(())
}

/// `generate_password`. Stateless — works whether the vault is locked or not;
/// the spec uses it when creating/updating login items but generation itself
/// needs no session key.
pub fn generate_password_inner(options: PasswordGenOptions) -> Result<String, VaultError> {
    Ok(crypto::generate_password(&options)?)
}

/// `copy_field`. Decrypts the requested field in session and places the value
/// on the clipboard via the vault's [`ClipboardBackend`], recording ownership
/// in the session so a later guarded clear can verify it.
///
/// Returns a [`CopyOutcome`] so the command wrapper can asynchronously clear
/// the clipboard after the configured delay WITHOUT holding the `VaultState`
/// lock across the delay.
pub fn copy_field_inner(
    state: &mut VaultState,
    item_id: String,
    field_name: String,
) -> Result<CopyOutcome, VaultError> {
    let now = now_unix_secs();
    // Disjoint borrow: session (dek + owner) and conn.
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let detail = db::get_item(conn, &dek, &item_id)?;
    let value = detail
        .fields
        .into_iter()
        .find(|(name, _)| name == &field_name)
        .map(|(_, v)| v)
        .ok_or_else(|| VaultError::ItemNotFound {
            id: format!("{item_id}::{field_name}"),
        })?;
    guarded_copy(state.clipboard.as_ref(), &sess.clipboard_owner, &value)?;
    let outcome = CopyOutcome {
        owner: sess.clipboard_owner.clone(),
        clear_after_secs: state.config.clipboard_clear_sec,
    };
    bump_activity(state, now);
    Ok(outcome)
}

// ===========================================================================
// Portability commands (Unit 4 — tasks 4.3, 4.4, 4.5)
// ===========================================================================

/// `export_vault`. Requires an unlocked session AND the live master password
/// (the data-portability spec wants explicit consent + proof-of-knowledge to
/// produce a decryptable file). The envelope KEK is re-derived from the
/// master password and the persisted `pw_salt` (it is NOT the in-app DEK),
/// so the file is decryptable on a fresh machine with only the master
/// password. Per-field ciphertext and the source `pw_wrap` are shipped so the
/// imported vault keeps the same DEK and remains recoverable by master password
/// only; legacy mnemonic fields are intentionally emitted empty, and quick-PIN
/// material is intentionally NOT exported so portable files do not gain a
/// low-entropy alternate unwrap path.
pub fn export_vault_inner(
    state: &mut VaultState,
    path: String,
    master_password: String,
) -> Result<(), VaultError> {
    // Spec: the session MUST be unlocked before export is permitted. (We need
    // both the unlocked-session precondition and a master password re-entry;
    // the master pw re-derives the envelope KEK, decrypting the DB itself is
    // not required for export because per-field ciphertext is shipped raw.)
    if state.session.is_none() {
        return Err(VaultError::Locked);
    }
    let meta = load_meta_and_config(state)?;
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let raw_items = db::list_all_items_raw(conn)?;

    // Build the Borsh V1 payload. The legacy mnemonic wrap field is retained in
    // the struct for compatibility, but new exports write it empty.
    let payload = format::VaultPayloadV1 {
        db_id: meta.db_id.clone(),
        created_at: meta.created_at,
        items: raw_items
            .iter()
            .map(|it| format::ItemDtoV1 {
                id: it.id.clone(),
                category: it.category.clone(),
                created_at: it.created_at,
                updated_at: it.updated_at,
                icon_key: it.icon_key.clone(),
                favorite: it.favorite,
                fields: it
                    .fields
                    .iter()
                    .map(|f| format::FieldDto {
                        field_name: f.name.clone(),
                        ciphertext: f.ciphertext.clone(),
                        field_order: f.field_order,
                    })
                    .collect(),
            })
            .collect(),
        argon2_m: meta.argon2_m,
        argon2_t: meta.argon2_t,
        argon2_p: meta.argon2_p,
        pw_wrap: meta.pw_wrap.clone(),
        mnem_wrap: vec![],
        mnemonic_ack: false,
        session_timeout_sec: meta.session_timeout_sec,
        clipboard_clear_sec: meta.clipboard_clear_sec,
    };

    let mut pw_salt = [0u8; crypto::ARGON2_SALT_LEN];
    pw_salt.copy_from_slice(&meta.pw_salt);
    let mut mnem_salt = [0u8; crypto::ARGON2_SALT_LEN];
    if meta.mnem_salt.len() == crypto::ARGON2_SALT_LEN {
        mnem_salt.copy_from_slice(&meta.mnem_salt);
    }
    let params = params_from_meta(&meta);

    let bytes =
        format::export_vault_to_bytes(&master_password, &pw_salt, &mnem_salt, &params, &payload)?;
    std::fs::write(&path, bytes)?;
    bump_activity(state, now_unix_secs());
    Ok(())
}

/// `import_vault`. Parses + decrypts the `.vault` envelope with the supplied
/// master password (the file is self-contained — its own Argon2id salt + params
/// ride in the header). Then either:
/// - writes the imported vault as the new `active.db` if no active exists
///   (import-into-empty scenario), OR
/// - demotes the current `active.db` to `backup.db` first, enforcing the
///   one-backup-max rule (discard any existing backup), then writes the new
///   active (import-creates-backup + import-discards-old-backup scenarios).
///
/// After a successful import the session is auto-unlocked with the master
/// password that just decrypted the file — the imported vault is left in the
/// usable "active" state the spec scenario describes ("loaded as the active
/// vault"). Reusing the imported pw is free: we already have it, the new salts
/// and `pw_wrap` are sitting in the freshly-written `vault_meta`, and forcing a
/// separate `unlock_vault` round-trip would teach the user nothing.
pub fn import_vault_inner(
    state: &mut VaultState,
    path: String,
    master_password: String,
) -> Result<SessionStatus, VaultError> {
    let bytes = std::fs::read(&path)?;
    // Parse the header twice here (once for the salts, once inside
    // `import_vault_from_bytes` for the payload). Header parsing is cheap and
    // decoupling keeps the format layer free of any state-shaped surface.
    let parsed = format::decode(&bytes)?;
    let payload = format::import_vault_from_bytes(&bytes, &master_password)?.into_v1_compatible();

    // We are about to overwrite/rename `active.db` — release any held SQLite
    // handle first so Windows does not refuse the rename with a sharing
    // violation. The connection is reopened against the newly-imported DB
    // below.
    state.conn = None;
    // The imported master-pw KEK derivation may have already left some
    // session; do not silently keep a stale session against a soon-to-be-
    // replaced vault. Lock first.
    if state.session.is_some() || state.idle_locked.is_some() {
        let _ = crate::session::lock_session(state, LockSessionKind::Full);
    }

    state.ensure_vault_dir()?;
    let dir = state.vault_dir.clone();
    let active_path = state.active_db_path();

    if active_path.exists() {
        // Demote the current active to backup, enforcing one-backup-max
        // (discards any existing backup first).
        let reg = db::demote_current_to_backup(&dir)?;
        debug_assert!(reg.active.is_none());
    }

    // Write the freshly imported active DB.
    // `db::open` creates the file if missing and initialises the schema +
    // verifies the format version. We then overwrite vault_meta and replay the
    // items with their original per-field ciphertext (no re-seal).
    let conn = db::open(&active_path)?;
    let pw_salt = parsed.pw_salt;

    let meta = VaultMeta {
        db_id: payload.db_id.clone(),
        pw_salt: pw_salt.to_vec(),
        mnem_salt: Vec::new(),
        argon2_m: payload.argon2_m,
        argon2_t: payload.argon2_t,
        argon2_p: payload.argon2_p,
        pw_wrap: payload.pw_wrap.clone(),
        mnem_wrap: vec![],
        mnemonic_ack: false,
        created_at: payload.created_at,
        fmt_version: db::FMT_VERSION,
        session_timeout_sec: payload.session_timeout_sec,
        clipboard_clear_sec: payload.clipboard_clear_sec,
        idle_lock_enabled: db::DEFAULT_IDLE_LOCK_ENABLED,
        quick_wrap: vec![],
        quick_salt: vec![],
    };
    db::write_vault_meta(&conn, &meta)?;
    for item in &payload.items {
        let raw = db::RawItem {
            id: item.id.clone(),
            category: item.category.clone(),
            created_at: item.created_at,
            updated_at: item.updated_at,
            icon_key: item.icon_key.clone(),
            favorite: item.favorite,
            fields: item
                .fields
                .iter()
                .map(|f| db::RawField {
                    name: f.field_name.clone(),
                    ciphertext: f.ciphertext.clone(),
                    field_order: f.field_order,
                })
                .collect(),
        };
        db::import_item_raw(&conn, &raw)?;
    }

    db::set_active(&dir, active_path.clone(), payload.db_id.clone())?;

    state.conn = Some(conn);
    state.config = config_from_meta(&meta);

    // Auto-unlock the freshly-imported vault with the master password that
    // just decrypted the file. We reopen via the live conn so the rate-limit
    // counter never sees a failure.
    let status = unlock_vault_inner(state, &master_password)?;
    Ok(status)
}

/// `switch_to_backup`. Swaps the active and backup DB files via the
/// one-backup-max swap primitive in `db.rs` (Unit 2), reloads the vault meta
/// and config off the now-active (former backup) DB, and locks the session —
/// the swapped-in vault may have a different DEK, so the user must re-unlock
/// it with its own master password.
pub fn switch_to_backup_inner(state: &mut VaultState) -> Result<(), VaultError> {
    // Release any held SQLite handle before the file swap; on Windows a held
    // handle would block the rename with a sharing violation.
    state.conn = None;
    if state.session.is_some() || state.idle_locked.is_some() {
        let _ = crate::session::lock_session(state, LockSessionKind::Full);
    }
    let dir = state.vault_dir.clone();
    // One-backup-max swap primitive (Unit 2). The slot DB ids move: old backup
    // becomes active, old active becomes backup.
    let _ = db::switch_to_backup(&dir)?;
    // Reopen the now-active (former backup) DB. Leave the session locked — the
    // swapped-in vault's DEK differs from the swapped-out one, so the user
    // must unlock it with that vault's own master password. The next unlock
    // call refreshes `state.config` from the reopened vault_meta via
    // `load_meta_and_config`.
    open_active_conn(state)?;
    Ok(())
}

/// `list_backups`. Returns the backup slot descriptor (zero or one entry —
/// the one-backup-max invariant permits at most one backup).
pub fn list_backups_inner(state: &mut VaultState) -> Result<Vec<BackupInfo>, VaultError> {
    let dir = state.vault_dir.clone();
    let reg = db::read_registry(&dir)?;
    let out = match reg.backup {
        Some(slot) => vec![BackupInfo {
            id: slot.db_id,
            path: slot.path.to_string_lossy().to_string(),
        }],
        None => Vec::new(),
    };
    Ok(out)
}

// ===========================================================================
// Quick-PIN management (Slice G — AD-03)
// ===========================================================================

pub fn set_quick_pin_inner(
    state: &mut VaultState,
    new_pin: &str,
    master_password: &str,
) -> Result<(), VaultError> {
    // step 1 — unlocked-session-only precondition (releases borrow immediately
    // so step 3's load_meta_and_config(state) can take &mut VaultState cleanly).
    state.session.as_ref().ok_or(VaultError::Locked)?;
    // step 2 — PIN shape BEFORE touching the master password (cheap rejection).
    validate_quick_pin(new_pin)?;
    // step 3 — Verify master password against persisted pw_wrap.
    let meta = load_meta_and_config(state)?;
    let params = params_from_meta(&meta);
    let pw_kek = crypto::derive_key(master_password.as_bytes(), &meta.pw_salt, &params)?;
    match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) {
        Ok(_dek) => {
            // step 4 — Master verified; re-mint the quick wrap.
            let session = state.session.as_mut().expect("checked above");
            mint_quick_wrap(session, new_pin)?;
            let quick_wrap = session
                .quick_wrap
                .as_ref()
                .expect("mint_quick_wrap must populate quick_wrap")
                .to_vec();
            let quick_salt = session.quick_salt;
            let _ = session;
            let conn = state.conn().map_err(VaultError::from)?;
            db::update_quick_unlock_config(conn, Some(quick_wrap.as_slice()), Some(&quick_salt))?;
            Ok(())
        }
        Err(_) => {
            // Wrong master — rate-limit, NO mutation of quick_wrap/quick_salt.
            let delay = state.failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}

pub fn clear_quick_wrap_inner(
    state: &mut VaultState,
    master_password: &str,
) -> Result<(), VaultError> {
    // step 1 — unlocked-session-only precondition.
    state.session.as_ref().ok_or(VaultError::Locked)?;
    // step 3 — Verify master password against persisted pw_wrap.
    let meta = load_meta_and_config(state)?;
    let params = params_from_meta(&meta);
    let pw_kek = crypto::derive_key(master_password.as_bytes(), &meta.pw_salt, &params)?;
    match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) {
        Ok(_dek) => {
            // step 4 — Master verified; zeroize quick_wrap and clear quick_salt.
            let session = state.session.as_mut().expect("checked above");
            session.quick_wrap = None;
            session.quick_salt = [0u8; 32];
            let conn = state.conn().map_err(VaultError::from)?;
            db::update_quick_unlock_config(conn, None, None)?;
            Ok(())
        }
        Err(_) => {
            let delay = state.failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}

// ===========================================================================
// Match rules validation (Slice C)
// ===========================================================================

/// Valid selector kinds for match rules.
const VALID_SELECTOR_KINDS: &[&str] = &["name", "id", "class", "autocomplete", "placeholder", "type"];

/// Valid field keys in match rules.
const VALID_FIELD_KEYS: &[&str] = &["username", "password"];

/// Validate a match_rules JSON string. Returns `Ok(())` on success or an error
/// message string on failure. Error messages are in Spanish.
pub fn validate_match_rules(json: &str) -> Result<(), String> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("JSON inválido: {e}"))?;

    let obj = value
        .as_object()
        .ok_or_else(|| "match_rules debe ser un objeto JSON".to_string())?;

    // Validate field keys
    for key in obj.keys() {
        if !VALID_FIELD_KEYS.contains(&key.as_str()) {
            return Err(format!(
                "Campo no reconocido: {key}. Solo 'username' y 'password' son válidos."
            ));
        }
    }

    // Validate each field's selectors
    for key in VALID_FIELD_KEYS {
        if let Some(field_val) = obj.get(*key) {
            let field_obj = field_val
                .as_object()
                .ok_or_else(|| format!("El valor de '{key}' debe ser un objeto"))?;

            let selectors = field_obj
                .get("selectors")
                .and_then(|v| v.as_array())
                .ok_or_else(|| format!("'{key}' debe contener un array 'selectors'"))?;

            if selectors.is_empty() {
                return Err(format!("'{key}' debe tener al menos un selector"));
            }

            for (i, sel) in selectors.iter().enumerate() {
                let sel_obj = sel
                    .as_object()
                    .ok_or_else(|| format!("El selector {i} debe ser un objeto"))?;

                let kind = sel_obj
                    .get("kind")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        format!("El selector {i} debe tener un campo 'kind' de tipo string")
                    })?;

                if !VALID_SELECTOR_KINDS.contains(&kind) {
                    return Err(format!("Tipo de selector no válido: {kind}"));
                }

                let value = sel_obj
                    .get("value")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        format!("El selector {i} debe tener un campo 'value' de tipo string")
                    })?;

                if value.trim().is_empty() {
                    return Err("El valor del selector no puede estar vacío".to_string());
                }
            }
        }
    }

    Ok(())
}

/// Call `validate_match_rules` if `fields` contains a "match_rules" entry.
/// Returns `Ok(())` if no match_rules field is present.
pub fn validate_match_rules_in_fields(fields: &HashMap<String, String>) -> Result<(), String> {
    if let Some(mr) = fields.get("match_rules") {
        if !mr.is_empty() {
            validate_match_rules(mr)?;
        }
    }
    Ok(())
}

// ===========================================================================
// Extension registry registration (Slice H.5)
// ===========================================================================

/// Register the NM host with the browser via Windows registry keys and
/// NM host manifest JSON. This is the fallback path for when the installer
/// post-install script fails or the user reinstalls the extension.
///
/// On Windows:
/// 1. Writes `com.vault.app.json` manifest to the vault app data directory
/// 2. Writes Chrome registry key: `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app`
/// 3. Writes Firefox registry key: `HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app`
///
/// On non-Windows: returns an error (NM host is Windows-only in Phase 1).
pub fn register_extension_browser_inner(
    state: &VaultState,
    extension_id: &str,
) -> Result<String, VaultError> {
    #[cfg(not(windows))]
    {
        return Err(VaultError::InvalidConfig(
            "El registro de la extensión solo es compatible con Windows.".into(),
        ));
    }

    #[cfg(windows)]
    {
        let extension_id = sanitize_chrome_extension_id(extension_id)?;

        // 1. Determine NM host binary path
        let nm_host_path = resolve_nm_host_path()?;

        // 2. Write NM host manifest JSON to vault dir
        let manifest_path = state.vault_dir.join("com.vault.app.json");
        write_nm_host_manifest(&manifest_path, &nm_host_path, &extension_id)
            .map_err(|e| VaultError::Io(format!("no se pudo escribir el manifiesto: {e}")))?;

        // 3. Write registry keys
        let manifest_str = manifest_path.to_string_lossy().to_string();

        // Chrome
        run_reg_add(
            r"HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app",
            &manifest_str,
        )
        .map_err(|e| VaultError::Io(format!("no se pudo registrar en Chrome: {e}")))?;

        // Firefox
        run_reg_add(
            r"HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app",
            &manifest_str,
        )
        .map_err(|e| VaultError::Io(format!("no se pudo registrar en Firefox: {e}")))?;

        Ok(format!(
            "Extensión registrada. Manifiesto: {}",
            manifest_str
        ))
    }
}

fn sanitize_chrome_extension_id(extension_id: &str) -> Result<String, VaultError> {
    let normalized = extension_id.trim().to_ascii_lowercase();
    if normalized.is_empty() {
        return Err(VaultError::InvalidConfig(
            "Ingresá el ID de extensión de Chrome antes de registrar.".into(),
        ));
    }
    if normalized.len() != 32 || !normalized.bytes().all(|b| (b'a'..=b'p').contains(&b)) {
        return Err(VaultError::InvalidConfig(
            "El ID de extensión no es válido. Debe tener 32 letras entre a y p.".into(),
        ));
    }
    Ok(normalized)
}

#[cfg(windows)]
fn resolve_nm_host_path() -> Result<std::path::PathBuf, VaultError> {
    // Try to find the NM host binary. Priority:
    // 1. Same directory as the current executable (Tauri install dir)
    // 2. Development location: src-tauri/native-host/target/release/

    let current_exe = std::env::current_exe()
        .map_err(|e| VaultError::Io(format!("no se pudo determinar ruta del ejecutable: {e}")))?;

    let exe_dir = current_exe.parent().unwrap_or(std::path::Path::new("."));

    let candidates = [
        exe_dir.join("vault-nm-host.exe"),
        exe_dir
            .join("binaries")
            .join("vault-nm-host-x86_64-pc-windows-msvc.exe"),
        std::path::PathBuf::from(r"C:\Program Files\Vault\vault-nm-host.exe"),
        std::path::PathBuf::from(format!(
            "{}\\Programs\\Vault\\vault-nm-host.exe",
            std::env::var("LOCALAPPDATA").unwrap_or_default()
        )),
    ];

    for candidate in &candidates {
        if candidate.exists() {
            return Ok(candidate.clone());
        }
    }

    Err(VaultError::Io(
        "No se encontró vault-nm-host.exe. Compilá el NM host con 'cargo build -p vault-nm-host --release'.".into(),
    ))
}

#[cfg(windows)]
pub fn write_nm_host_manifest(
    manifest_path: &std::path::Path,
    nm_host_path: &std::path::Path,
    extension_id: &str,
) -> Result<(), String> {
    use std::io::Write;

    let manifest = serde_json::json!({
        "name": "com.vault.app",
        "description": "Vault Native Messaging Host — puente seguro al administrador de contraseñas Vault",
        "path": nm_host_path.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [
            format!("chrome-extension://{extension_id}/")
        ],
        "allowed_extensions": [
            "vault@vault.local"
        ]
    });

    let json_str =
        serde_json::to_string_pretty(&manifest).map_err(|e| format!("JSON error: {e}"))?;

    // Ensure parent directory exists
    if let Some(parent) = manifest_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("no se pudo crear directorio: {e}"))?;
    }

    let mut file = std::fs::File::create(manifest_path)
        .map_err(|e| format!("no se pudo crear archivo: {e}"))?;
    file.write_all(json_str.as_bytes())
        .map_err(|e| format!("no se pudo escribir archivo: {e}"))?;

    Ok(())
}

#[cfg(windows)]
fn run_reg_add(key_path: &str, value: &str) -> Result<(), String> {
    use std::process::Command;

    let output = Command::new("reg.exe")
        .args(["add", key_path, "/ve", "/d", value, "/f"])
        .output()
        .map_err(|e| format!("no se pudo ejecutar reg.exe: {e}"))?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("reg.exe error: {stderr}"))
    }
}

// ===========================================================================
// Extension services (Slice G — PIN-per-domain authorization)
// ===========================================================================

fn hydrate_extension_authorization_cache(state: &mut VaultState) -> Result<(), VaultError> {
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let hosts = db::hydrate_extension_authorizations(conn, &dek)?;
    state.auth_tokens.clear();
    let now = std::time::Instant::now();
    for host in hosts {
        state.auth_tokens.insert(host, now);
    }
    Ok(())
}

fn hydrate_extension_authorization_cache_best_effort(state: &mut VaultState) {
    if let Err(err) = hydrate_extension_authorization_cache(state) {
        state.auth_tokens.clear();
        eprintln!("extension authorization hydration failed; continuing unlock: {err}");
    }
}

fn persist_authorized_host(state: &mut VaultState, hostname: &str) -> Result<(), VaultError> {
    let host = hostname.trim().trim_end_matches('.').to_ascii_lowercase();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    db::persist_extension_authorization(conn, &dek, &host)?;
    state.auth_tokens.insert(host, std::time::Instant::now());
    Ok(())
}

pub fn list_authorized_extension_sites_inner(
    state: &mut VaultState,
) -> Result<Vec<String>, VaultError> {
    let mut sites: Vec<String> = state.auth_tokens.keys().cloned().collect();
    sites.sort();
    Ok(sites)
}

pub fn revoke_extension_site_inner(
    state: &mut VaultState,
    hostname: &str,
) -> Result<bool, VaultError> {
    let host = hostname.trim().trim_end_matches('.').to_ascii_lowercase();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let removed = db::revoke_extension_authorization(conn, &dek, &host)?;
    state.auth_tokens.remove(&host);
    Ok(removed)
}

pub fn get_authorized_login_fields_inner(
    state: &mut VaultState,
    item_id: &str,
    fields: Vec<String>,
    current_url: &str,
) -> Result<FieldValues, VaultError> {
    let now = now_unix_secs();
    let normalized = db::normalize_login_url(current_url).ok_or_else(|| {
        VaultError::InvalidConfig("current URL is required to release credential fields".into())
    })?;
    if !state.auth_tokens.contains_key(&normalized.host) {
        return Err(VaultError::InvalidConfig("site is not authorized".into()));
    }

    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    if !db::login_item_matches_url(conn, &dek, item_id, current_url)? {
        return Err(VaultError::InvalidConfig(
            "credential item does not match the requesting site".into(),
        ));
    }

    let result = db::get_login_fields(conn, &dek, item_id, &fields)?;
    bump_activity(state, now);
    Ok(FieldValues { fields: result })
}

/// `authorize_extension_domain`. Uses the quick-PIN when configured; otherwise
/// falls back to master-password verification. Wrong credentials reuse the same
/// backend rate-limit semantics as unlock/quick-unlock so extension auth cannot
/// become a faster online guessing path. On success, inserts
/// `(hostname, Instant::now())` into `auth_tokens` and returns `true`.
pub fn authorize_extension_domain_inner(
    state: &mut VaultState,
    hostname: &str,
    credential: &str,
) -> Result<bool, VaultError> {
    // Session must be unlocked
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;

    if let Some(quick_wrap) = &sess.quick_wrap {
        if credential.len() < 4
            || credential.len() > 6
            || !credential.bytes().all(|b| b.is_ascii_digit())
        {
            return Ok(false);
        }

        let quick_kek = crypto::derive_quick_kek(credential.as_bytes(), &sess.quick_salt)?;
        return match crypto::unwrap_dek(quick_wrap.as_slice(), quick_kek.as_slice()) {
            Ok(_) => {
                persist_authorized_host(state, hostname)?;
                state.quick_failure.reset();
                Ok(true)
            }
            Err(_) => {
                let delay = state.quick_failure.record_failure();
                Err(VaultError::RateLimited { delay_ms: delay })
            }
        };
    }

    let _ = sess;
    let meta = load_meta_and_config(state)?;
    let params = params_from_meta(&meta);
    let pw_kek = crypto::derive_key(credential.as_bytes(), &meta.pw_salt, &params)?;
    match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) {
        Ok(_) => {
            persist_authorized_host(state, hostname)?;
            state.failure.reset();
            Ok(true)
        }
        Err(_) => {
            let delay = state.failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}

// ===========================================================================
// Extension services (Slice D — search + get_fields commands)
// ===========================================================================

/// `search_logins_by_hostname`. Requires an unlocked session (needs DEK to
/// decrypt the url field). Scans all login items and returns matching
/// suggestions with decrypted titles and match_rules.
pub fn search_logins_by_hostname_inner(
    state: &mut VaultState,
    hostname: &str,
) -> Result<Vec<LoginSuggestion>, VaultError> {
    search_logins_by_url_inner(state, hostname)
}

pub fn search_logins_by_url_inner(
    state: &mut VaultState,
    current_url: &str,
) -> Result<Vec<LoginSuggestion>, VaultError> {
    let now = now_unix_secs();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let items = db::search_by_url(conn, &dek, current_url)?;
    bump_activity(state, now);
    Ok(items
        .into_iter()
        .map(|item| LoginSuggestion {
            id: item.id,
            title: item.title,
            match_rules: item.match_rules,
        })
        .collect())
}

/// `get_login_fields_by_id`. Decrypts only the requested fields for a single
/// item and returns them as a `FieldValues` map. Requires unlocked session.
pub fn get_login_fields_inner(
    state: &mut VaultState,
    item_id: &str,
    fields: Vec<String>,
) -> Result<FieldValues, VaultError> {
    let now = now_unix_secs();
    let sess = state.session.as_ref().ok_or(VaultError::Locked)?;
    let dek = sess.dek.as_slice().to_vec();
    let conn = state.conn.as_ref().ok_or(VaultError::Locked)?;
    let result = db::get_login_fields(conn, &dek, item_id, &fields)?;
    bump_activity(state, now);
    Ok(FieldValues { fields: result })
}

// ===========================================================================
// Extension services (Slice B — pipe server + NM host lifecycle)
// ===========================================================================

/// Start the named pipe server for NM host communication.
///
/// Called after a successful vault unlock. Reads (or generates) the NM token,
/// creates the named pipe server with a dispatch closure that captures
/// `Arc<Mutex<VaultState>>`, and stores the handle in `VaultState`.
///
/// The `app_handle` is captured so the dispatch closure can emit Tauri events
/// (e.g., `vault://external-auth-request` for the PIN-per-domain auth flow).
pub fn start_pipe_server(
    state: &mut VaultState,
    vault_arc: std::sync::Arc<std::sync::Mutex<crate::session::VaultState>>,
    app_handle: tauri::AppHandle,
) -> Result<(), VaultError> {
    use crate::pipe_server::{BridgeRequest, BridgeResponse, DispatchFn, LoginSuggestion};

    let token = pipe_server::ensure_nm_token(&state.vault_dir)
        .map_err(|e| VaultError::Io(e.to_string()))?;

    let dispatch: DispatchFn =
        std::sync::Arc::new(move |request: BridgeRequest| -> BridgeResponse {
            let s = vault_arc.lock().unwrap_or_else(|p| p.into_inner());
            match request {
                BridgeRequest::Ping => BridgeResponse::Pong,
                BridgeRequest::Query { hostname } => {
                    let current_host = match crate::db::normalize_login_url(&hostname) {
                        Some(url) => url.host,
                        None => hostname.trim().trim_end_matches('.').to_ascii_lowercase(),
                    };
                    // Require unlocked session (DEK is needed to decrypt url field)
                    let sess = match s.session.as_ref() {
                        Some(sess) => sess,
                        None => {
                            return BridgeResponse::Error {
                                message: "Vault locked".into(),
                            };
                        }
                    };
                    let dek = sess.dek.as_slice().to_vec();
                    let conn = match s.conn.as_ref() {
                        Some(c) => c,
                        None => {
                            return BridgeResponse::Error {
                                message: "No database connection".into(),
                            };
                        }
                    };
                    match crate::db::search_by_url(conn, &dek, &hostname) {
                        Ok(items) => {
                            // --- Slice G: PIN-per-domain auth check ---
                            // If we found matching items but the hostname is not
                            // authorized, emit the auth-request event and return
                            // AuthResult instead of QueryResult.
                            if !items.is_empty() && !s.auth_tokens.contains_key(&current_host) {
                                // Drop the lock before emitting event (event emission
                                // shouldn't hold the mutex)
                                let item_title = items[0].title.clone();
                                drop(s);

                                let _ = app_handle.emit(
                                    crate::EVENT_EXTERNAL_AUTH_REQUEST,
                                    crate::ExternalAuthRequestPayload {
                                        hostname: current_host.clone(),
                                        item_title,
                                    },
                                );

                                return BridgeResponse::AuthResult { authorized: false };
                            }

                            let suggestions: Vec<LoginSuggestion> = items
                                .into_iter()
                                .map(|item| LoginSuggestion {
                                    id: item.id,
                                    title: item.title,
                                    match_rules: item.match_rules,
                                })
                                .collect();
                            BridgeResponse::QueryResult { items: suggestions }
                        }
                        Err(e) => BridgeResponse::Error {
                            message: format!("query error: {e}"),
                        },
                    }
                }
                BridgeRequest::GetFields {
                    item_id,
                    fields: requested_fields,
                    current_url,
                } => {
                    drop(s);
                    let mut s2 = vault_arc.lock().unwrap_or_else(|p| p.into_inner());
                    match get_authorized_login_fields_inner(
                        &mut s2,
                        &item_id,
                        requested_fields,
                        &current_url,
                    ) {
                        Ok(values) => BridgeResponse::FieldValues {
                            fields: values.fields,
                        },
                        Err(e) => BridgeResponse::Error {
                            message: format!("get_fields error: {e}"),
                        },
                    }
                }
                BridgeRequest::Authorize { hostname, pin } => {
                    // Pipe-level authorize: extension can send PIN directly through
                    // the NM host bridge for authorization.
                    let sess = match s.session.as_ref() {
                        Some(sess) => sess,
                        None => {
                            return BridgeResponse::Error {
                                message: "Vault locked".into(),
                            };
                        }
                    };

                    let quick_wrap = match &sess.quick_wrap {
                        Some(w) => w,
                        None => {
                            return BridgeResponse::Error {
                                message:
                                    "Configurar PIN rápido en la app antes de usar la extensión."
                                        .into(),
                            };
                        }
                    };

                    let quick_salt = sess.quick_salt;
                    // Drop the session borrow before derive_quick_kek (which needs &[u8])
                    let wrap_bytes = quick_wrap.clone();
                    let _ = sess;
                    // We need to re-lock for mutation. Use the vault_arc.
                    drop(s);

                    let authorized =
                        match crate::crypto::derive_quick_kek(pin.as_bytes(), &quick_salt) {
                            Ok(quick_kek) => crate::crypto::unwrap_dek(
                                wrap_bytes.as_slice(),
                                quick_kek.as_slice(),
                            )
                            .is_ok(),
                            Err(_) => false,
                        };

                    // Re-lock to mutate state
                    {
                        let mut s2 = vault_arc.lock().unwrap_or_else(|p| p.into_inner());
                        if authorized {
                            if let Err(e) = persist_authorized_host(&mut s2, &hostname) {
                                return BridgeResponse::Error {
                                    message: format!("authorization persistence error: {e}"),
                                };
                            }
                            s2.quick_failure.reset();

                            let _ = app_handle.emit(
                                crate::EVENT_EXTERNAL_AUTHORIZED,
                                crate::ExternalAuthRequestPayload {
                                    hostname: hostname.clone(),
                                    item_title: String::new(),
                                },
                            );
                        } else {
                            s2.quick_failure.record_failure();
                        }
                    }

                    BridgeResponse::AuthResult { authorized }
                }
            }
        });

    let handle = pipe_server::create_pipe_server(pipe_server::DEFAULT_PIPE_NAME, token, dispatch)
        .map_err(|e| VaultError::Io(e.to_string()))?;
    state.pipe_server = Some(handle);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clipboard::{ClipboardBackend, ClipboardError};
    use crate::crypto::Argon2Params;
    use crate::session::LockKind;
    use rusqlite::Connection;
    use std::sync::Arc;
    struct TestDir(std::path::PathBuf);

    impl TestDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("vault-cmds-{}", db::gen_uuid_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> &std::path::Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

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

    fn fast_params() -> Argon2Params {
        Argon2Params {
            m_cost: 8 * 1024,
            t_cost: 1,
            p_cost: 1,
        }
    }

    /// Set up a fully-unlocked vault with a quick-PIN already minted, returning
    /// the state and a clone of the initial quick_wrap for before/after comparison.
    fn setup_unlocked_with_quick_pin(pin: &str) -> (VaultState, Vec<u8>, [u8; 32]) {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        // Setup vault with a known master password AND a quick-PIN.
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some(pin),
            &fast_params(),
        )
        .unwrap();
        let initial_wrap = state
            .session
            .as_ref()
            .unwrap()
            .quick_wrap
            .clone()
            .map(|w| w.to_vec())
            .unwrap_or_default();
        let initial_salt = state.session.as_ref().unwrap().quick_salt;
        (state, initial_wrap, initial_salt)
    }

    // ---------------------------------------------------------------
    // G.1 — set_quick_pin_inner: wrong master leaves wrap unchanged
    // ---------------------------------------------------------------

    #[test]
    fn set_quick_pin_wrong_master_leaves_quick_wrap_unchanged() {
        let (mut state, initial_wrap, initial_salt) = setup_unlocked_with_quick_pin("1234");

        let result = set_quick_pin_inner(&mut state, "5678", "wrong master password xxxx");

        assert!(result.is_err(), "wrong master must be rejected");
        let err = result.unwrap_err();
        assert!(
            matches!(&err, VaultError::RateLimited { delay_ms } if *delay_ms >= 250),
            "wrong master must yield RateLimited with delay, got {err:?}"
        );
        assert_eq!(state.failure.consecutive_failures, 1);

        // quick_wrap must be byte-for-byte identical
        let current_wrap = state
            .session
            .as_ref()
            .unwrap()
            .quick_wrap
            .as_ref()
            .map(|w| w.to_vec());
        assert_eq!(
            current_wrap,
            Some(initial_wrap),
            "quick_wrap must not change after wrong master"
        );
        assert_eq!(
            state.session.as_ref().unwrap().quick_salt,
            initial_salt,
            "quick_salt must not change after wrong master"
        );
    }

    // ---------------------------------------------------------------
    // G.2 — set_quick_pin_inner: remaining rejection + happy paths
    // ---------------------------------------------------------------

    #[test]
    fn set_quick_pin_malformed_pin_rejects_before_master_check() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some("1234"),
            &fast_params(),
        )
        .unwrap();

        let result = set_quick_pin_inner(&mut state, "abc", "correct horse battery staple");

        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            matches!(&err, VaultError::InvalidConfig(_)),
            "malformed PIN must be rejected before master check, got {err:?}"
        );
        // Failure counter must NOT be incremented — no master derivation was attempted.
        assert_eq!(
            state.failure.consecutive_failures, 0,
            "malformed PIN must not increment master failure counter (cheap rejection)"
        );
    }

    #[test]
    fn set_quick_pin_requires_unlocked_session_idle_locked_rejected() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some("1234"),
            &fast_params(),
        )
        .unwrap();
        // Idle-lock the session.
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Idle).unwrap();
        assert_eq!(state.lock_kind(), LockKind::IdleLocked);

        let result = set_quick_pin_inner(&mut state, "5678", "correct horse battery staple");

        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            matches!(&err, VaultError::Locked),
            "idle-locked must be rejected with Locked, got {err:?}"
        );
        // quick_wrap in idle_locked must remain intact.
        assert!(
            state.idle_locked.as_ref().is_some(),
            "idle_locked state must survive attempted set_quick_pin"
        );
    }

    #[test]
    fn set_quick_pin_requires_unlocked_session_fully_locked_rejected() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some("1234"),
            &fast_params(),
        )
        .unwrap();
        // Full-lock the session.
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Full).unwrap();
        assert_eq!(state.lock_kind(), LockKind::FullyLocked);

        let result = set_quick_pin_inner(&mut state, "5678", "correct horse battery staple");

        assert!(result.is_err());
        assert!(
            matches!(&result.unwrap_err(), VaultError::Locked),
            "fully-locked must be rejected with Locked"
        );
    }

    #[test]
    fn set_quick_pin_valid_master_re_mints_and_previous_pin_fails_resume() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some("1234"),
            &fast_params(),
        )
        .unwrap();

        // Record the initial quick_wrap bytes.
        let initial_wrap_bytes = state
            .session
            .as_ref()
            .unwrap()
            .quick_wrap
            .as_ref()
            .map(|w| w.to_vec());

        // Re-mint with a new PIN.
        let result = set_quick_pin_inner(&mut state, "5678", "correct horse battery staple");
        assert!(result.is_ok(), "valid set_quick_pin must succeed");

        // The quick_wrap must now be different from the original.
        let new_wrap_bytes = state
            .session
            .as_ref()
            .unwrap()
            .quick_wrap
            .as_ref()
            .map(|w| w.to_vec());
        assert_ne!(
            new_wrap_bytes, initial_wrap_bytes,
            "quick_wrap must change after re-mint"
        );

        // Idle-lock the session and verify the NEW PIN works.
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Idle).unwrap();
        assert_eq!(state.lock_kind(), LockKind::IdleLocked);

        // Old PIN must fail.
        let old_resume = unlock_quick_inner(&mut state, "1234");
        assert!(old_resume.is_err(), "old PIN must fail after re-mint");
        assert!(
            matches!(&old_resume.unwrap_err(), VaultError::RateLimited { .. }),
            "old PIN after re-mint must yield RateLimited"
        );

        // New PIN must succeed. State is still idle-locked (old PIN didn't consume it).
        assert_eq!(state.lock_kind(), LockKind::IdleLocked);
        let new_resume = unlock_quick_inner(&mut state, "5678");
        assert!(
            new_resume.is_ok(),
            "new PIN must succeed after re-mint + idle lock"
        );
        assert_eq!(state.lock_kind(), LockKind::Unlocked);
    }

    // ---------------------------------------------------------------
    // G.3 — clear_quick_wrap_inner tests
    // ---------------------------------------------------------------

    #[test]
    fn clear_quick_wrap_wrong_master_leaves_quick_wrap_unchanged() {
        let (mut state, initial_wrap, initial_salt) = setup_unlocked_with_quick_pin("1234");

        let result = clear_quick_wrap_inner(&mut state, "wrong master password xxxx");

        assert!(result.is_err(), "wrong master must be rejected");
        let err = result.unwrap_err();
        assert!(
            matches!(&err, VaultError::RateLimited { delay_ms } if *delay_ms >= 250),
            "wrong master must yield RateLimited with delay, got {err:?}"
        );
        assert_eq!(state.failure.consecutive_failures, 1);

        let current_wrap = state
            .session
            .as_ref()
            .unwrap()
            .quick_wrap
            .as_ref()
            .map(|w| w.to_vec());
        assert_eq!(
            current_wrap,
            Some(initial_wrap),
            "quick_wrap must not change after wrong master"
        );
        assert_eq!(
            state.session.as_ref().unwrap().quick_salt,
            initial_salt,
            "quick_salt must not change after wrong master"
        );
    }

    #[test]
    fn clear_quick_wrap_valid_master_zeroizes_and_unlock_quick_rejects() {
        let (mut state, _initial_wrap, _initial_salt) = setup_unlocked_with_quick_pin("1234");

        let result = clear_quick_wrap_inner(&mut state, "correct horse battery staple");
        assert!(result.is_ok(), "valid clear must succeed");

        // quick_wrap must be None, quick_salt zeroized.
        assert!(
            state.session.as_ref().unwrap().quick_wrap.is_none(),
            "quick_wrap must be None after clear"
        );
        assert_eq!(
            state.session.as_ref().unwrap().quick_salt,
            [0u8; 32],
            "quick_salt must be zeroized after clear"
        );

        // Idle-lock after clear: quick_wrap is None, so lock_session(Idle) maps
        // None → None → lock_kind() = FullyLocked (not IdleLocked).
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Idle).unwrap();
        assert_eq!(
            state.lock_kind(),
            LockKind::FullyLocked,
            "clear + idle lock must behave as FULL lock (no quick_wrap to retain)"
        );

        // unlock_quick must be rejected (no quick_wrap anywhere).
        let resume = unlock_quick_inner(&mut state, "1234");
        assert!(
            resume.as_ref().is_err(),
            "unlock_quick must be rejected after clear + idle"
        );
        assert!(
            matches!(resume.unwrap_err(), VaultError::Locked),
            "clear + idle lock must yield Locked (no quick_wrap)"
        );
    }

    #[test]
    fn clear_quick_wrap_requires_unlocked_session_idle_locked_rejected() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some("1234"),
            &fast_params(),
        )
        .unwrap();
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Idle).unwrap();

        let result = clear_quick_wrap_inner(&mut state, "correct horse battery staple");
        assert!(result.is_err(), "clear on idle-locked must be rejected");
        assert!(
            matches!(&result.unwrap_err(), VaultError::Locked),
            "idle-locked clear must yield Locked"
        );
        // Idle_locked state must survive.
        assert!(state.idle_locked.as_ref().is_some());
    }

    #[test]
    fn clear_quick_wrap_requires_unlocked_session_fully_locked_rejected() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some("1234"),
            &fast_params(),
        )
        .unwrap();
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Full).unwrap();

        let result = clear_quick_wrap_inner(&mut state, "correct horse battery staple");
        assert!(result.is_err(), "clear on fully-locked must be rejected");
        assert!(
            matches!(&result.unwrap_err(), VaultError::Locked),
            "fully-locked clear must yield Locked"
        );
    }

    // =========================================================================
    // Slice C: Match rules field tests (RED — must fail before implementation)
    // =========================================================================

    const MATCH_RULES_JSON: &str = r#"{"username":{"selectors":[{"kind":"name","value":"email"}]},"password":{"selectors":[{"kind":"type","value":"password"}]}}"#;

    /// Helper: create a login item with optional match_rules field.
    fn create_login_with_fields(state: &mut VaultState, extra_fields: Vec<(&str, &str)>) -> String {
        let mut fields: HashMap<String, String> = [
            ("title".to_string(), "GitHub".to_string()),
            ("url".to_string(), "https://github.com".to_string()),
            ("username".to_string(), "alice".to_string()),
            ("password".to_string(), "s3cret".to_string()),
        ]
        .into_iter()
        .collect();
        for (k, v) in extra_fields {
            fields.insert(k.to_string(), v.to_string());
        }
        create_item_inner(state, "login".to_string(), fields).unwrap()
    }

    #[test]
    fn test_create_login_with_match_rules() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params(&mut state, "correct horse battery staple", &fast_params())
            .unwrap();

        let id = create_login_with_fields(&mut state, vec![("match_rules", MATCH_RULES_JSON)]);

        let detail = get_item_inner(&mut state, id).unwrap();
        let mr = detail.fields.get("match_rules");
        assert!(
            mr.is_some(),
            "match_rules must be present in decrypted fields"
        );
        assert_eq!(
            mr.unwrap(),
            MATCH_RULES_JSON,
            "match_rules JSON must round-trip intact"
        );
    }

    #[test]
    fn test_login_without_match_rules_is_null() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params(&mut state, "correct horse battery staple", &fast_params())
            .unwrap();

        let id = create_login_with_fields(&mut state, vec![]);

        let detail = get_item_inner(&mut state, id).unwrap();
        assert!(
            !detail.fields.contains_key("match_rules"),
            "match_rules key must be absent when not provided"
        );
    }

    #[test]
    fn test_match_rules_survives_lock_unlock() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        let pw = "correct horse battery staple";
        setup_vault_with_params(&mut state, pw, &fast_params()).unwrap();

        let id = create_login_with_fields(&mut state, vec![("match_rules", MATCH_RULES_JSON)]);

        // Lock
        lock_vault_inner(&mut state).unwrap();
        assert_eq!(state.lock_kind(), LockKind::FullyLocked);

        // Unlock
        unlock_vault_inner(&mut state, pw).unwrap();
        assert_eq!(state.lock_kind(), LockKind::Unlocked);

        // Verify match_rules survived
        let detail = get_item_inner(&mut state, id).unwrap();
        let mr = detail.fields.get("match_rules");
        assert!(mr.is_some(), "match_rules must survive lock/unlock");
        assert_eq!(
            mr.unwrap(),
            MATCH_RULES_JSON,
            "match_rules JSON must survive lock/unlock"
        );
    }

    #[test]
    fn test_match_rules_survives_export_import() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        let pw = "correct horse battery staple";
        setup_vault_with_params(&mut state, pw, &fast_params()).unwrap();

        let _id = create_login_with_fields(&mut state, vec![("match_rules", MATCH_RULES_JSON)]);

        // Export to a temp path
        let export_path = dir.path().join("export.vault");
        let export_path_str = export_path.to_string_lossy().to_string();
        export_vault_inner(&mut state, export_path_str, pw.to_string()).unwrap();

        // Create a second vault state for import
        let import_dir = TestDir::new();
        let mut import_state =
            VaultState::new(import_dir.path().to_path_buf(), Arc::new(TestClipboard));

        // Import
        import_vault_inner(
            &mut import_state,
            export_path.to_string_lossy().to_string(),
            pw.to_string(),
        )
        .unwrap();

        // The imported vault has a different UUID, so we need to search for the item by title
        let items = list_items_inner(&mut import_state, Some("login".to_string())).unwrap();
        let imported = items
            .iter()
            .find(|i| i.title == "GitHub")
            .expect("imported item must exist");

        let detail = get_item_inner(&mut import_state, imported.id.clone()).unwrap();
        let mr = detail.fields.get("match_rules");
        assert!(mr.is_some(), "match_rules must survive export/import");
        assert_eq!(
            mr.unwrap(),
            MATCH_RULES_JSON,
            "match_rules JSON must survive export/import"
        );
    }

    // =========================================================================
    // Slice G: PIN-per-Domain Authorization tests (RED)
    // =========================================================================

    /// Helper: set up an unlocked vault with a known quick-PIN, then create
    /// a login item at a given URL. Returns the state + the login item id.
    fn setup_unlocked_with_login(quick_pin: &str, url: &str) -> (VaultState, String) {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some(quick_pin),
            &fast_params(),
        )
        .unwrap();
        let fields: HashMap<String, String> = [
            ("title".to_string(), "GitHub Personal".to_string()),
            ("url".to_string(), url.to_string()),
            ("username".to_string(), "alice".to_string()),
            ("password".to_string(), "s3cret".to_string()),
        ]
        .into_iter()
        .collect();
        let item_id = create_item_inner(&mut state, "login".to_string(), fields).unwrap();
        (state, item_id)
    }

    #[test]
    fn test_authorize_domain_with_valid_pin() {
        let (mut state, _item_id) = setup_unlocked_with_login("123456", "https://github.com");

        assert!(state.auth_tokens.is_empty(), "auth_tokens must start empty");

        let result = authorize_extension_domain_inner(&mut state, "github.com", "123456");
        assert!(result.is_ok(), "valid PIN must authorize domain");
        assert!(result.unwrap(), "authorization must return true");

        assert!(
            state.auth_tokens.contains_key("github.com"),
            "auth_tokens must contain authorized hostname"
        );
        assert!(state.auth_tokens.len() == 1);
    }

    #[test]
    fn test_authorize_domain_with_wrong_pin() {
        let (mut state, _item_id) = setup_unlocked_with_login("123456", "https://github.com");

        assert!(state.auth_tokens.is_empty());

        let result = authorize_extension_domain_inner(&mut state, "github.com", "999999");
        assert!(result.is_err(), "wrong PIN must be rate-limited");
        assert!(matches!(
            result.unwrap_err(),
            VaultError::RateLimited { delay_ms: 250 }
        ));

        assert!(
            state.auth_tokens.is_empty(),
            "auth_tokens must remain empty after wrong PIN"
        );
        // Quick-pin rate-limit should have incremented
        assert_eq!(state.quick_failure.consecutive_failures, 1);
    }

    #[test]
    fn test_authorize_domain_falls_back_to_master_when_no_quick_pin_set() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params(&mut state, "correct horse battery staple", &fast_params())
            .unwrap();

        let ok = authorize_extension_domain_inner(
            &mut state,
            "github.com",
            "correct horse battery staple",
        )
        .unwrap();
        assert!(
            ok,
            "master password must authorize when no quick PIN is configured"
        );
        assert!(state.auth_tokens.contains_key("github.com"));

        let wrong = authorize_extension_domain_inner(&mut state, "gitlab.com", "wrong-password")
            .unwrap_err();
        assert!(matches!(wrong, VaultError::RateLimited { delay_ms: 250 }));
        assert!(!state.auth_tokens.contains_key("gitlab.com"));
        assert_eq!(state.failure.consecutive_failures, 1);
    }

    #[test]
    fn test_authorize_domain_requires_unlocked_session() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state,
            "correct horse battery staple",
            Some("123456"),
            &fast_params(),
        )
        .unwrap();
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Full).unwrap();

        let result = authorize_extension_domain_inner(&mut state, "github.com", "123456");
        assert!(result.is_err(), "must reject when locked");
        assert!(matches!(result.unwrap_err(), VaultError::Locked));
    }

    #[test]
    fn test_auth_tokens_cleared_on_lock_with_domain_authorized() {
        let (mut state, _item_id) = setup_unlocked_with_login("123456", "https://github.com");

        // Authorize domain first
        authorize_extension_domain_inner(&mut state, "github.com", "123456").unwrap();
        assert!(state.auth_tokens.contains_key("github.com"));

        // Full lock
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Full).unwrap();
        assert!(
            state.auth_tokens.is_empty(),
            "auth_tokens must be cleared on full lock"
        );
    }

    #[test]
    fn test_authorized_domain_hydrates_after_unlock() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        let master_password = "correct horse battery staple";
        setup_vault_with_params_and_quick_pin(
            &mut state,
            master_password,
            Some("123456"),
            &fast_params(),
        )
        .unwrap();

        authorize_extension_domain_inner(&mut state, "github.com", "123456").unwrap();
        assert!(state.auth_tokens.contains_key("github.com"));

        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Full).unwrap();
        assert!(state.auth_tokens.is_empty());

        unlock_vault_inner(&mut state, master_password).unwrap();
        assert!(
            state.auth_tokens.contains_key("github.com"),
            "persistent authorization must hydrate only after unlock restores the DEK"
        );
    }

    #[test]
    fn test_unlock_succeeds_with_legacy_extension_authorized_sites_schema() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        let master_password = "correct horse battery staple";
        setup_vault_with_params_and_quick_pin(
            &mut state,
            master_password,
            Some("123456"),
            &fast_params(),
        )
        .unwrap();

        let active = state.active_db_path();
        drop(state.conn.take());
        state.session = None;
        state.auth_tokens.clear();

        {
            let conn = Connection::open(&active).unwrap();
            conn.execute_batch(
                "DROP TABLE extension_authorized_sites;
                 CREATE TABLE extension_authorized_sites (
                   id TEXT PRIMARY KEY,
                   hostname_ciphertext BLOB NOT NULL,
                   authorized_at INTEGER NOT NULL
                 );
                 INSERT INTO extension_authorized_sites (id, hostname_ciphertext, authorized_at)
                 VALUES ('legacy-row', x'010203', 1700000000);",
            )
            .unwrap();
        }

        let status = unlock_vault_inner(&mut state, master_password).unwrap();
        assert!(
            !status.locked,
            "legacy extension auth table must not block unlock"
        );
        assert!(
            state.auth_tokens.is_empty(),
            "unreadable legacy extension authorizations must not hydrate"
        );

        let conn = state.conn.as_ref().unwrap();
        let columns: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT name FROM pragma_table_info('extension_authorized_sites')")
                .unwrap();
            stmt.query_map([], |row| row.get::<_, String>(0))
                .unwrap()
                .collect::<Result<Vec<_>, _>>()
                .unwrap()
        };
        assert_eq!(columns, vec!["site_key", "ciphertext", "created_at"]);
    }

    #[test]
    fn test_get_authorized_login_fields_denies_wrong_or_missing_site_context() {
        let (mut state, item_id) = setup_unlocked_with_login("123456", "https://github.com/login");
        authorize_extension_domain_inner(&mut state, "github.com", "123456").unwrap();

        let wrong = get_authorized_login_fields_inner(
            &mut state,
            &item_id,
            vec!["username".to_string(), "password".to_string()],
            "https://gitlab.com/login",
        );
        assert!(wrong.is_err(), "wrong host must not decrypt fields");

        let wrong_path = get_authorized_login_fields_inner(
            &mut state,
            &item_id,
            vec!["username".to_string(), "password".to_string()],
            "https://github.com/settings",
        );
        assert!(wrong_path.is_err(), "wrong path must not decrypt fields");

        let missing = get_authorized_login_fields_inner(
            &mut state,
            &item_id,
            vec!["username".to_string()],
            "",
        );
        assert!(missing.is_err(), "missing URL context must fail closed");
    }

    #[test]
    fn test_get_authorized_login_fields_allows_matching_authorized_url() {
        let (mut state, item_id) = setup_unlocked_with_login("123456", "https://github.com/login");
        authorize_extension_domain_inner(&mut state, "github.com", "123456").unwrap();

        let fields = get_authorized_login_fields_inner(
            &mut state,
            &item_id,
            vec!["username".to_string(), "password".to_string()],
            "https://github.com/login?return=/settings#top",
        )
        .unwrap();

        assert_eq!(
            fields.fields.get("username").map(String::as_str),
            Some("alice")
        );
        assert_eq!(
            fields.fields.get("password").map(String::as_str),
            Some("s3cret")
        );
    }

    #[test]
    fn test_revoke_authorized_site_removes_cache_and_requires_auth_again() {
        let (mut state, item_id) = setup_unlocked_with_login("123456", "https://github.com/login");
        authorize_extension_domain_inner(&mut state, "github.com", "123456").unwrap();
        assert_eq!(
            list_authorized_extension_sites_inner(&mut state).unwrap(),
            vec!["github.com"]
        );

        assert!(revoke_extension_site_inner(&mut state, "github.com").unwrap());
        assert!(list_authorized_extension_sites_inner(&mut state)
            .unwrap()
            .is_empty());

        let result = get_authorized_login_fields_inner(
            &mut state,
            &item_id,
            vec!["username".to_string()],
            "https://github.com/login",
        );
        assert!(
            result.is_err(),
            "revoked site must require authorization again"
        );
    }

    #[test]
    fn test_quick_unlock_hydrates_authorized_domains() {
        let (mut state, _item_id) = setup_unlocked_with_login("123456", "https://github.com/login");
        authorize_extension_domain_inner(&mut state, "github.com", "123456").unwrap();
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Idle).unwrap();
        assert!(state.auth_tokens.is_empty());

        unlock_quick_inner(&mut state, "123456").unwrap();
        assert!(state.auth_tokens.contains_key("github.com"));
    }

    // =========================================================================
    // Slice C: Match rules validation tests (RED)
    // =========================================================================

    #[test]
    fn test_match_rules_validation_valid() {
        // Valid JSON should pass validation
        let valid = r#"{"username":{"selectors":[{"kind":"name","value":"email"}]},"password":{"selectors":[{"kind":"type","value":"password"}]}}"#;
        assert!(
            validate_match_rules(valid).is_ok(),
            "valid match_rules must pass"
        );
    }

    #[test]
    fn test_match_rules_validation_invalid_kind() {
        let invalid = r#"{"username":{"selectors":[{"kind":"css","value":"email"}]}}"#;
        let err = validate_match_rules(invalid).unwrap_err();
        assert!(
            err.contains("Tipo de selector no válido"),
            "should reject invalid kind"
        );
    }

    #[test]
    fn test_match_rules_validation_empty_selectors() {
        let empty = r#"{"username":{"selectors":[]}}"#;
        let err = validate_match_rules(empty).unwrap_err();
        assert!(
            err.contains("al menos un selector"),
            "should reject empty selectors: {err}"
        );
    }

    #[test]
    fn test_match_rules_validation_unknown_field() {
        let unknown = r#"{"email":{"selectors":[{"kind":"name","value":"email"}]}}"#;
        let err = validate_match_rules(unknown).unwrap_err();
        assert!(
            err.contains("Campo no reconocido"),
            "should reject unknown field key"
        );
    }

    #[test]
    fn test_match_rules_validation_empty_value() {
        let empty_val = r#"{"username":{"selectors":[{"kind":"name","value":""}]}}"#;
        let err = validate_match_rules(empty_val).unwrap_err();
        assert!(err.contains("vacío"), "should reject empty selector value");
    }

    #[test]
    fn test_match_rules_validation_malformed_json() {
        let malformed = "not-json-at-all";
        let err = validate_match_rules(malformed).unwrap_err();
        assert!(err.contains("JSON"), "should reject malformed JSON");
    }
}
