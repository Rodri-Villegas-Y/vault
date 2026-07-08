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

use crate::clipboard::guarded_copy;
use crate::crypto::{self, Argon2Params, PasswordGenOptions};
use crate::db::{self, ItemDetail, VaultMeta};
use crate::format;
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
    quick_pin: Option<&str>,
) -> Result<SetupResult, VaultError> {
    setup_vault_with_params_and_quick_pin(
        state,
        master_password,
        quick_pin,
        &Argon2Params::default(),
    )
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

/// Build a [`SessionStatus`] snapshot from current state.
pub fn session_status_inner(state: &mut VaultState) -> Result<SessionStatus, VaultError> {
    let setup = state.is_setup();
    let config = state.config;
    Ok(SessionStatus {
        locked: state.lock_kind() != LockKind::Unlocked,
        lock_kind: state.lock_kind(),
        setup,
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
    quick_pin: Option<&str>,
) -> Result<SessionStatus, VaultError> {
    let meta = load_meta_and_config(state)?;
    let params = params_from_meta(&meta);
    let pw_kek = crypto::derive_key(master_password.as_bytes(), &meta.pw_salt, &params)?;
    match crypto::unwrap_dek(&meta.pw_wrap, pw_kek.as_slice()) {
        Ok(dek) => {
            let mut session = AppSession::new(dek, now_unix_secs());
            if let Some(pin) = quick_pin {
                mint_quick_wrap(&mut session, pin)?;
            }
            state.session = Some(session);
            state.idle_locked = None;
            state.failure.reset();
            Ok(SessionStatus {
                locked: false,
                lock_kind: LockKind::Unlocked,
                setup: true,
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
            state.quick_failure.reset();
            Ok(SessionStatus {
                locked: false,
                lock_kind: LockKind::Unlocked,
                setup: true,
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
pub fn set_session_config_inner(
    state: &mut VaultState,
    timeout_secs: Option<u32>,
    clipboard_clear_secs: Option<u32>,
    idle_lock_enabled: Option<bool>,
) -> Result<(), VaultError> {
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
    if let Some(t) = timeout_secs {
        state.config.timeout_sec = t;
    }
    if let Some(c) = clipboard_clear_secs {
        state.config.clipboard_clear_sec = c;
    }
    if let Some(enabled) = idle_lock_enabled {
        state.config.idle_lock_enabled = enabled;
    }
    if state.is_setup() {
        open_active_conn(state)?;
        let conn = state
            .conn
            .as_ref()
            .expect("conn open after open_active_conn");
        db::update_session_config(conn, timeout_secs, clipboard_clear_secs, idle_lock_enabled)?;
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
/// only; legacy mnemonic fields are intentionally emitted empty.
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
) -> Result<(), VaultError> {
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
    unlock_vault_inner(state, &master_password, None)?;
    Ok(())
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
            mint_quick_wrap(session, new_pin)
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
            Ok(())
        }
        Err(_) => {
            let delay = state.failure.record_failure();
            Err(VaultError::RateLimited { delay_ms: delay })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clipboard::{ClipboardBackend, ClipboardError};
    use crate::crypto::Argon2Params;
    use crate::session::LockKind;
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
        setup_vault_with_params_and_quick_pin(&mut state, "correct horse battery staple", Some(pin), &fast_params()).unwrap();
        let initial_wrap = state.session.as_ref().unwrap().quick_wrap.clone().map(|w| w.to_vec()).unwrap_or_default();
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
        let current_wrap = state.session.as_ref().unwrap().quick_wrap.as_ref().map(|w| w.to_vec());
        assert_eq!(current_wrap, Some(initial_wrap), "quick_wrap must not change after wrong master");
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
            &mut state, "correct horse battery staple", Some("1234"), &fast_params(),
        ).unwrap();

        let result = set_quick_pin_inner(&mut state, "abc", "correct horse battery staple");

        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            matches!(&err, VaultError::InvalidConfig(_)),
            "malformed PIN must be rejected before master check, got {err:?}"
        );
        // Failure counter must NOT be incremented — no master derivation was attempted.
        assert_eq!(state.failure.consecutive_failures, 0,
            "malformed PIN must not increment master failure counter (cheap rejection)");
    }

    #[test]
    fn set_quick_pin_requires_unlocked_session_idle_locked_rejected() {
        let dir = TestDir::new();
        let mut state = VaultState::new(dir.path().to_path_buf(), Arc::new(TestClipboard));
        setup_vault_with_params_and_quick_pin(
            &mut state, "correct horse battery staple", Some("1234"), &fast_params(),
        ).unwrap();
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
            &mut state, "correct horse battery staple", Some("1234"), &fast_params(),
        ).unwrap();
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
            &mut state, "correct horse battery staple", Some("1234"), &fast_params(),
        ).unwrap();

        // Record the initial quick_wrap bytes.
        let initial_wrap_bytes = state.session.as_ref().unwrap().quick_wrap.as_ref().map(|w| w.to_vec());

        // Re-mint with a new PIN.
        let result = set_quick_pin_inner(&mut state, "5678", "correct horse battery staple");
        assert!(result.is_ok(), "valid set_quick_pin must succeed");

        // The quick_wrap must now be different from the original.
        let new_wrap_bytes = state.session.as_ref().unwrap().quick_wrap.as_ref().map(|w| w.to_vec());
        assert_ne!(new_wrap_bytes, initial_wrap_bytes, "quick_wrap must change after re-mint");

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
        assert!(new_resume.is_ok(), "new PIN must succeed after re-mint + idle lock");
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

        let current_wrap = state.session.as_ref().unwrap().quick_wrap.as_ref().map(|w| w.to_vec());
        assert_eq!(current_wrap, Some(initial_wrap), "quick_wrap must not change after wrong master");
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
            &mut state, "correct horse battery staple", Some("1234"), &fast_params(),
        ).unwrap();
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Idle).unwrap();

        let result = clear_quick_wrap_inner(&mut state, "correct horse battery staple");
        assert!(
            result.is_err(),
            "clear on idle-locked must be rejected"
        );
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
            &mut state, "correct horse battery staple", Some("1234"), &fast_params(),
        ).unwrap();
        crate::session::lock_session(&mut state, crate::session::LockSessionKind::Full).unwrap();

        let result = clear_quick_wrap_inner(&mut state, "correct horse battery staple");
        assert!(
            result.is_err(),
            "clear on fully-locked must be rejected"
        );
        assert!(
            matches!(&result.unwrap_err(), VaultError::Locked),
            "fully-locked clear must yield Locked"
        );
    }
}
