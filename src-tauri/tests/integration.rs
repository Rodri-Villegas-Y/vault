//! Integration tests for the Unit 3 Tauri command surface.
//!
//! These exercise the pure `*_inner` logic in [`vault_lib::commands`] against a
//! [`MockClipboard`] (no OS clipboard / webview touched) and an on-disk vault in
//! a temp directory. Argon2id uses reduced `fast` parameters so the full
//! setup→unlock→create→lock round-trip runs in seconds; the production-default
//! parameters are pinned by the Unit 1 crypto unit tests.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use vault_lib::clipboard::ClipboardBackend;
use vault_lib::commands::{
    clear_note_shortcut_inner, clear_quick_wrap_inner, copy_field_inner, create_item_inner,
    delete_item_inner, export_vault_inner, get_item_inner, idle_tick_inner, import_vault_inner,
    list_backups_inner, list_items_inner, lock_vault_inner, search_items_inner,
    session_status_inner, set_favorite_inner, set_note_shortcut_inner, set_quick_pin_inner,
    set_session_config_inner, setup_vault_with_params, setup_vault_with_params_and_quick_pin,
    switch_to_backup_inner, unlock_quick_inner, unlock_vault_inner, update_item_inner,
    IdlingPayload,
};
use vault_lib::crypto::{
    derive_quick_kek, generate_password, wrap_dek, Argon2Params, PasswordGenOptions,
};
use vault_lib::db;
use vault_lib::format;
use vault_lib::session::{
    lock_session, now_unix_secs, FailureState, IdleActionResult, LockKind, LockSessionKind,
    VaultError, VaultState,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Reduced Argon2id parameters for fast tests (8 MiB, t=1, p=1) — the math of
/// Argon2id is exercised identically; only the cost is reduced.
fn fast_params() -> Argon2Params {
    Argon2Params {
        m_cost: 8 * 1024,
        t_cost: 1,
        p_cost: 1,
    }
}

/// Scratch directory that removes itself on drop.
struct TestDir(PathBuf);
impl TestDir {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("vault-int-{}", uuid_like()));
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

/// Crude unique-ish suffix (avoids pulling the `uuid` crate into the test).
fn uuid_like() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{nanos:x}")
}

/// In-memory clipboard backend that records sets and clears so tests can
/// assert on guarded behaviour.
struct MockClipboard {
    last: Mutex<Option<String>>,
    sets: Mutex<u32>,
    clears: Mutex<u32>,
}

impl MockClipboard {
    fn new() -> Self {
        Self {
            last: Mutex::new(None),
            sets: Mutex::new(0),
            clears: Mutex::new(0),
        }
    }
    fn last_set(&self) -> Option<String> {
        self.last.lock().unwrap().clone()
    }
    fn clears(&self) -> u32 {
        *self.clears.lock().unwrap()
    }
    /// Simulate another application placing text on the clipboard.
    fn external_set(&self, text: &str) {
        *self.last.lock().unwrap() = Some(text.to_string());
    }
}

impl ClipboardBackend for MockClipboard {
    fn set_text(&self, text: &str) -> Result<(), vault_lib::clipboard::ClipboardError> {
        *self.sets.lock().unwrap() += 1;
        *self.last.lock().unwrap() = Some(text.to_string());
        Ok(())
    }
    fn get_text(&self) -> Result<String, vault_lib::clipboard::ClipboardError> {
        Ok(self.last.lock().unwrap().clone().unwrap_or_default())
    }
    fn clear(&self) -> Result<(), vault_lib::clipboard::ClipboardError> {
        *self.clears.lock().unwrap() += 1;
        *self.last.lock().unwrap() = None;
        Ok(())
    }
}

/// Build a fresh locked `VaultState` rooted in `dir` plus a handle to its
/// mock clipboard for assertions.
fn make_state(dir: &Path) -> (VaultState, Arc<MockClipboard>) {
    let cb = Arc::new(MockClipboard::new());
    let state = VaultState::new(dir.to_path_buf(), cb.clone());
    (state, cb)
}

/// A reliable master password used across tests (>=12 chars, per spec).
const MASTER: &str = "correct horse battery staple";
const QUICK_PIN: &str = "1234";

fn install_quick_wrap(state: &mut VaultState, pin: &str) {
    let session = state
        .session
        .as_mut()
        .expect("test session must be unlocked");
    session.quick_salt = [42; 32];
    let quick_kek = derive_quick_kek(pin.as_bytes(), &session.quick_salt).unwrap();
    session.quick_wrap = Some(
        wrap_dek(session.dek.as_slice(), quick_kek.as_slice())
            .unwrap()
            .into(),
    );
}

fn write_legacy_v0_export(
    path: &Path,
    master_password: &str,
    params: &Argon2Params,
    pw_salt: &[u8; 32],
    mnem_salt: &[u8; 32],
    payload: &format::VaultPayloadV0,
) {
    let payload_bytes = borsh::to_vec(payload).unwrap();
    let kek = vault_lib::crypto::derive_key(master_password.as_bytes(), pw_salt, params).unwrap();
    let blob = vault_lib::crypto::seal(kek.as_slice(), &payload_bytes, b"vault::file").unwrap();
    let (nonce_bytes, ct_with_tag) = blob.split_at(vault_lib::crypto::NONCE_LEN);
    let mut nonce = [0u8; vault_lib::crypto::NONCE_LEN];
    nonce.copy_from_slice(nonce_bytes);
    let bytes = format::encode(
        format::SUPPORTED_VERSION,
        params.m_cost,
        params.t_cost,
        params.p_cost,
        pw_salt,
        mnem_salt,
        &nonce,
        ct_with_tag,
    );
    std::fs::write(path, bytes).unwrap();
}

// ---------------------------------------------------------------------------
// Setup + unlock round trip
// ---------------------------------------------------------------------------

#[test]
fn setup_unlock_create_get_lock_round_trip() {
    let dir = TestDir::new();
    let (mut state, cb) = make_state(dir.path());

    // Locked and not-yet-setup.
    let st = session_status_inner(&mut state).unwrap();
    assert!(st.locked && !st.setup);

    // Setup with fast params.
    let setup = setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    assert!(Path::new(&setup.db_path).exists());
    let st = session_status_inner(&mut state).unwrap();
    assert!(!st.locked && st.setup);

    // Create a login and read it back.
    let mut fields = HashMap::new();
    fields.insert("title".to_string(), "GitHub".to_string());
    fields.insert("username".to_string(), "alice".to_string());
    fields.insert("password".to_string(), "s3cret-pw!".to_string());
    let id = create_item_inner(&mut state, "login".to_string(), fields).unwrap();

    let list = list_items_inner(&mut state, Some("login".to_string())).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].title, "GitHub");

    let detail = get_item_inner(&mut state, id.clone()).unwrap();
    assert_eq!(detail.fields.get("username").unwrap(), "alice");
    assert_eq!(detail.fields.get("password").unwrap(), "s3cret-pw!");

    // Manual lock clears the session and clears the (untouched) clipboard.
    let cleared = lock_vault_inner(&mut state).unwrap();
    assert!(!cleared, "nothing was copied this session");
    assert_eq!(cb.clears(), 0);
    assert!(state.session.is_none());

    // Re-unlock with the correct password re-derives the same DEK.
    let st = unlock_vault_inner(&mut state, MASTER).unwrap();
    assert!(!st.locked);
    let detail = get_item_inner(&mut state, id.clone()).unwrap();
    assert_eq!(detail.fields.get("password").unwrap(), "s3cret-pw!");
}

#[test]
fn card_summary_exposes_real_last4_digits_in_list_and_search() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let mut fields = HashMap::new();
    fields.insert("title".to_string(), "Scotia".to_string());
    fields.insert("number".to_string(), "4111 2222 3333 0838".to_string());
    create_item_inner(&mut state, "card".to_string(), fields).unwrap();

    let mut login = HashMap::new();
    login.insert("title".to_string(), "Scotia web".to_string());
    login.insert("username".to_string(), "alice".to_string());
    login.insert("password".to_string(), "s3cret-pw!".to_string());
    create_item_inner(&mut state, "login".to_string(), login).unwrap();

    let list = list_items_inner(&mut state, Some("card".to_string())).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].card_last4.as_deref(), Some("0838"));

    let found = search_items_inner(&mut state, None, "Scotia".to_string()).unwrap();
    let card = found.iter().find(|s| s.category == "card").unwrap();
    let login = found.iter().find(|s| s.category == "login").unwrap();
    assert_eq!(card.card_last4.as_deref(), Some("0838"));
    assert_eq!(login.card_last4, None);
    assert_eq!(login.card_first6, None);
}

#[test]
fn setup_vault_writes_no_mnemonic_recovery_material() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());

    let setup = setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    assert!(Path::new(&setup.db_path).exists());
    let conn = state.conn.as_ref().expect("setup opens connection");
    let meta = db::read_vault_meta(conn).unwrap();
    assert!(meta.mnem_salt.is_empty());
    assert!(meta.mnem_wrap.is_empty());
    assert!(!meta.mnemonic_ack);
}

#[test]
fn setup_mints_quick_wrap_when_quick_pin_is_supplied() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());

    setup_vault_with_params_and_quick_pin(&mut state, MASTER, Some(QUICK_PIN), &fast_params())
        .unwrap();

    let session = state.session.as_ref().expect("session after setup");
    assert!(session.quick_wrap.is_some());
    assert_ne!(session.quick_salt, [0; 32]);
}

#[test]
fn set_favorite_command_updates_summary_and_resorts() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let mut alpha = HashMap::new();
    alpha.insert("title".to_string(), "Alpha".to_string());
    alpha.insert("username".to_string(), "alpha@example.com".to_string());
    alpha.insert("password".to_string(), "alpha-secret".to_string());
    let alpha_id = create_item_inner(&mut state, "login".to_string(), alpha).unwrap();

    let mut beta = HashMap::new();
    beta.insert("title".to_string(), "Beta".to_string());
    beta.insert("username".to_string(), "beta@example.com".to_string());
    beta.insert("password".to_string(), "beta-secret".to_string());
    let beta_id = create_item_inner(&mut state, "login".to_string(), beta).unwrap();

    set_favorite_inner(&mut state, &alpha_id, true).unwrap();

    let list = list_items_inner(&mut state, Some("login".to_string())).unwrap();
    assert_eq!(list[0].id, alpha_id);
    assert!(list[0].favorite);
    assert_eq!(list[1].id, beta_id);
    assert!(!list[1].favorite);
}

#[test]
fn set_note_shortcut_inner_rejects_duplicate_hotkey() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let mut first = HashMap::new();
    first.insert("title".to_string(), "Pinned one".to_string());
    let first_id = create_item_inner(&mut state, "note".to_string(), first).unwrap();
    set_favorite_inner(&mut state, &first_id, true).unwrap();

    let mut second = HashMap::new();
    second.insert("title".to_string(), "Pinned two".to_string());
    let second_id = create_item_inner(&mut state, "note".to_string(), second).unwrap();
    set_favorite_inner(&mut state, &second_id, true).unwrap();

    set_note_shortcut_inner(&mut state, &first_id, "Ctrl+Alt+1").unwrap();

    let err = set_note_shortcut_inner(&mut state, &second_id, "Ctrl+Alt+1").unwrap_err();
    assert!(
        matches!(err, VaultError::ShortcutConflict { ref hotkey } if hotkey == "Ctrl+Alt+1"),
        "duplicate hotkeys must surface as ShortcutConflict, got {err:?}"
    );

    clear_note_shortcut_inner(&mut state, &first_id).unwrap();
    set_note_shortcut_inner(&mut state, &second_id, "Ctrl+Alt+1").unwrap();
}

#[test]
fn set_note_shortcut_handles_orphaned_hotkey_after_item_delete() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let mut first = HashMap::new();
    first.insert("title".to_string(), "Ephemeral pin".to_string());
    let first_id = create_item_inner(&mut state, "note".to_string(), first).unwrap();
    set_favorite_inner(&mut state, &first_id, true).unwrap();
    set_note_shortcut_inner(&mut state, &first_id, "Ctrl+Alt+2").unwrap();
    delete_item_inner(&mut state, first_id).unwrap();

    let mut second = HashMap::new();
    second.insert("title".to_string(), "Replacement pin".to_string());
    let second_id = create_item_inner(&mut state, "note".to_string(), second).unwrap();
    set_favorite_inner(&mut state, &second_id, true).unwrap();
    set_note_shortcut_inner(&mut state, &second_id, "Ctrl+Alt+2").unwrap();

    clear_note_shortcut_inner(&mut state, &second_id).unwrap();
    clear_note_shortcut_inner(&mut state, &second_id).unwrap();
}

// ---------------------------------------------------------------------------
// Unlock rate-limit
// ---------------------------------------------------------------------------

#[test]
fn unlock_wrong_password_is_rate_limited_and_backoff_grows() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    lock_vault_inner(&mut state).unwrap();

    // Consecutive wrong passwords return RateLimited with growing delay.
    let mut delays = Vec::new();
    for _ in 0..3 {
        let err = unlock_vault_inner(&mut state, "wrong-password-x").unwrap_err();
        match err {
            VaultError::RateLimited { delay_ms } => delays.push(delay_ms),
            other => panic!("expected rate limit, got {other:?}"),
        }
    }
    assert_eq!(delays[0], FailureState::BASE_DELAY_MS); // 250
    assert_eq!(delays[1], FailureState::BASE_DELAY_MS * 2); // 500
    assert_eq!(delays[2], FailureState::BASE_DELAY_MS * 4); // 1000
                                                            // Strictly increasing backoff.
    assert!(delays.windows(2).all(|w| w[1] > w[0]));

    // A successful unlock resets the counter so the next failure starts fresh.
    unlock_vault_inner(&mut state, MASTER).unwrap();
    lock_vault_inner(&mut state).unwrap();
    let err = unlock_vault_inner(&mut state, "wrong-password-x").unwrap_err();
    match err {
        VaultError::RateLimited { delay_ms } => assert_eq!(delay_ms, FailureState::BASE_DELAY_MS),
        other => panic!("expected rate limit, got {other:?}"),
    }
}

#[test]
fn wrong_quick_pin_does_not_destroy_quick_wrap() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    install_quick_wrap(&mut state, QUICK_PIN);
    lock_session(&mut state, LockSessionKind::Idle).unwrap();

    let original_wrap = state.idle_locked.as_ref().unwrap().quick_wrap.to_vec();
    let err = unlock_quick_inner(&mut state, "9999").unwrap_err();
    assert!(matches!(err, VaultError::RateLimited { delay_ms: 250 }));
    assert_eq!(state.lock_kind(), LockKind::IdleLocked);
    assert_eq!(
        state.idle_locked.as_ref().unwrap().quick_wrap.as_slice(),
        original_wrap
    );

    let st = unlock_quick_inner(&mut state, QUICK_PIN).unwrap();
    assert_eq!(st.lock_kind, LockKind::Unlocked);
    assert!(state.session.is_some());
}

#[test]
fn unlock_quick_rejected_after_full() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    install_quick_wrap(&mut state, QUICK_PIN);
    lock_vault_inner(&mut state).unwrap();

    let err = unlock_quick_inner(&mut state, QUICK_PIN).unwrap_err();
    assert!(matches!(err, VaultError::Locked), "got {err:?}");
    assert_eq!(state.lock_kind(), LockKind::FullyLocked);
}

#[test]
fn unlock_quick_after_idle_succeeds() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    install_quick_wrap(&mut state, QUICK_PIN);
    lock_session(&mut state, LockSessionKind::Idle).unwrap();

    let st = unlock_quick_inner(&mut state, QUICK_PIN).unwrap();
    assert!(!st.locked);
    assert_eq!(st.lock_kind, LockKind::Unlocked);
    assert!(state.idle_locked.is_none());
    assert!(state.session.as_ref().unwrap().quick_wrap.is_some());
}

#[test]
fn wrong_quick_pin_rate_limit_progression() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    install_quick_wrap(&mut state, QUICK_PIN);
    lock_session(&mut state, LockSessionKind::Idle).unwrap();

    let mut delays = Vec::new();
    for _ in 0..8 {
        match unlock_quick_inner(&mut state, "9999").unwrap_err() {
            VaultError::RateLimited { delay_ms } => delays.push(delay_ms),
            other => panic!("expected quick rate limit, got {other:?}"),
        }
    }
    assert_eq!(delays, vec![250, 500, 1000, 2000, 4000, 8000, 10000, 10000]);

    unlock_quick_inner(&mut state, QUICK_PIN).unwrap();
    assert_eq!(state.quick_failure.consecutive_failures, 0);
}

#[test]
fn unlock_without_setup_is_not_setup() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    let err = unlock_vault_inner(&mut state, MASTER).unwrap_err();
    assert!(matches!(err, VaultError::NotSetup), "got {err}");
}

// ---------------------------------------------------------------------------
// Auto-lock after timeout
// ---------------------------------------------------------------------------

#[test]
fn idle_tick_locks_after_timeout() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    // Use a short timeout for the test.
    set_session_config_inner(&mut state, Some(60), Some(10), None).unwrap();
    assert_eq!(state.config.timeout_sec, 60);

    let t0 = now_unix_secs();
    state.session.as_mut().unwrap().bump_activity(t0);

    // Just before the timeout: no lock.
    let r = idle_tick_inner(&mut state, t0 + 59).unwrap();
    assert_eq!(r, IdleActionResult::NoAction);

    // At/after the timeout: lock.
    let r = idle_tick_inner(&mut state, t0 + 61).unwrap();
    assert!(matches!(r, IdleActionResult::Locked { .. }));
    assert!(state.session.is_none(), "DEK zeroized on idle lock");
}

#[test]
fn disable_idle_lock_no_idle_locks() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    install_quick_wrap(&mut state, QUICK_PIN);
    set_session_config_inner(&mut state, Some(60), None, Some(false)).unwrap();
    assert_eq!(state.config.timeout_sec, 60);
    assert!(!state.config.idle_lock_enabled);

    let t0 = now_unix_secs();
    state.session.as_mut().unwrap().bump_activity(t0);

    let r = idle_tick_inner(&mut state, t0 + 3_600).unwrap();
    assert_eq!(r, IdleActionResult::NoAction);
    assert_eq!(state.lock_kind(), LockKind::Unlocked);
    assert!(state.session.as_ref().unwrap().quick_wrap.is_some());

    set_session_config_inner(&mut state, None, None, Some(true)).unwrap();
    assert_eq!(state.config.timeout_sec, 60);
    assert!(state.config.idle_lock_enabled);
    let r = idle_tick_inner(&mut state, t0 + 3_601).unwrap();
    assert!(matches!(r, IdleActionResult::Locked { .. }));
}

#[test]
fn unlock_restores_persisted_quick_wrap_regardless_of_idle_lock_setting() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params_and_quick_pin(&mut state, MASTER, Some(QUICK_PIN), &fast_params())
        .unwrap();
    set_session_config_inner(&mut state, Some(60), None, Some(false)).unwrap();
    lock_vault_inner(&mut state).unwrap();

    let st = unlock_vault_inner(&mut state, MASTER).unwrap();

    assert_eq!(st.lock_kind, LockKind::Unlocked);
    assert!(!st.idle_lock_enabled);
    let session = state.session.as_ref().expect("session after unlock");
    assert!(
        session.quick_wrap.is_some(),
        "persistent quick PIN must be restored on master unlock even when idle-lock is disabled"
    );
    assert_ne!(session.quick_salt, [0; 32]);

    let t0 = now_unix_secs();
    state.session.as_ref().unwrap().bump_activity(t0);
    let r = idle_tick_inner(&mut state, t0 + 3_600).unwrap();
    assert_eq!(r, IdleActionResult::NoAction);
    assert!(state.session.as_ref().unwrap().quick_wrap.is_some());
}

#[test]
fn quick_pin_persists_across_restart_and_clear_survives_restart() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    set_quick_pin_inner(&mut state, QUICK_PIN, MASTER).unwrap();
    lock_vault_inner(&mut state).unwrap();

    let (mut restarted, _cb2) = make_state(dir.path());
    let status = session_status_inner(&mut restarted).unwrap();
    assert!(
        status.quick_pin_configured,
        "restart must observe persisted quick PIN"
    );

    unlock_vault_inner(&mut restarted, MASTER).unwrap();
    lock_session(&mut restarted, LockSessionKind::Idle).unwrap();
    let resumed = unlock_quick_inner(&mut restarted, QUICK_PIN).unwrap();
    assert_eq!(resumed.lock_kind, LockKind::Unlocked);

    clear_quick_wrap_inner(&mut restarted, MASTER).unwrap();
    lock_vault_inner(&mut restarted).unwrap();

    let (mut cleared_restart, _cb3) = make_state(dir.path());
    let status = session_status_inner(&mut cleared_restart).unwrap();
    assert!(
        !status.quick_pin_configured,
        "restart after clear must report quick PIN disabled"
    );
}

#[test]
fn idle_tick_no_action_when_locked() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    lock_vault_inner(&mut state).unwrap();
    let r = idle_tick_inner(&mut state, now_unix_secs() + 10_000).unwrap();
    assert_eq!(r, IdleActionResult::NoAction);
}

// ---------------------------------------------------------------------------
// Manual lock clears the vault-owned clipboard
// ---------------------------------------------------------------------------

#[test]
fn manual_lock_clears_clipboard_vault_copied_to() {
    let dir = TestDir::new();
    let (mut state, cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let mut fields = HashMap::new();
    fields.insert("title".to_string(), "Bank".to_string());
    fields.insert("username".to_string(), "bank@example.com".to_string());
    fields.insert("password".to_string(), "tr0ub4dor&3".to_string());
    let id = create_item_inner(&mut state, "login".to_string(), fields).unwrap();

    // Copy the password -> vault owns the clipboard.
    copy_field_inner(&mut state, id, "password".to_string()).unwrap();
    assert_eq!(cb.last_set().as_deref(), Some("tr0ub4dor&3"));

    // Lock clears the clipboard because it still matches what we set.
    let cleared = lock_vault_inner(&mut state).unwrap();
    assert!(cleared);
    assert_eq!(cb.clears(), 1);
    assert!(cb.last_set().is_none());
}

#[test]
fn manual_lock_leaves_clipboard_alone_if_other_app_overwrote() {
    let dir = TestDir::new();
    let (mut state, cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let mut fields = HashMap::new();
    fields.insert("title".to_string(), "Bank".to_string());
    fields.insert("username".to_string(), "bank@example.com".to_string());
    fields.insert("password".to_string(), "tr0ub4dor&3".to_string());
    let id = create_item_inner(&mut state, "login".to_string(), fields).unwrap();

    copy_field_inner(&mut state, id, "password".to_string()).unwrap();
    // Another app overwrites our clipboard content.
    cb.external_set("someone-else");

    let cleared = lock_vault_inner(&mut state).unwrap();
    assert!(!cleared, "must not clobber another app's clipboard");
    assert_eq!(cb.clears(), 0);
    assert_eq!(cb.last_set().as_deref(), Some("someone-else"));
}

#[test]
fn guarded_clear_direct_does_nothing_when_vault_owns_nothing() {
    let dir = TestDir::new();
    let (mut state, cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    cb.external_set("pre-existing");
    let owner = state.session.as_ref().unwrap().clipboard_owner.clone();
    let cleared = vault_lib::clipboard::guarded_clear(state.clipboard.as_ref(), &owner).unwrap();
    assert!(!cleared);
    assert_eq!(cb.last_set().as_deref(), Some("pre-existing"));
}

// ---------------------------------------------------------------------------
// Lock rejects all sensitive commands
// ---------------------------------------------------------------------------

#[test]
fn locked_commands_are_rejected() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();
    lock_vault_inner(&mut state).unwrap();

    let err = list_items_inner(&mut state, None).unwrap_err();
    assert!(matches!(err, VaultError::Locked), "got {err}");
    let mut f = HashMap::new();
    f.insert("title".to_string(), "x".to_string());
    let err = create_item_inner(&mut state, "note".to_string(), f).unwrap_err();
    assert!(matches!(err, VaultError::Locked), "got {err}");
}

// ---------------------------------------------------------------------------
// CRUD: update + delete + search
// ---------------------------------------------------------------------------

#[test]
fn update_delete_search_work() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let mut mk = |title: &str, cat: &str, extra: &str| {
        let mut f = HashMap::new();
        f.insert("title".to_string(), title.to_string());
        f.insert("notes".to_string(), extra.to_string());
        if cat == "login" {
            f.insert("username".to_string(), format!("{title}@example.com"));
            f.insert("password".to_string(), format!("secret-{title}"));
        }
        create_item_inner(&mut state, cat.to_string(), f).unwrap()
    };
    let a = mk("GitHub", "login", "personal");
    let _b = mk("GitLab", "login", "work");
    let c = mk("Shopping list", "note", "milk");

    // Title-only search within logins.
    let hits =
        search_items_inner(&mut state, Some("login".to_string()), "git".to_string()).unwrap();
    assert_eq!(hits.len(), 2);
    assert!(hits.iter().all(|h| h.category == "login"));

    // Search across all categories by query substring.
    let hits = search_items_inner(&mut state, None, "shopping".to_string()).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].title, "Shopping list");

    // Update a field.
    let mut upd = HashMap::new();
    upd.insert("notes".to_string(), "now team".to_string());
    update_item_inner(&mut state, a.clone(), upd).unwrap();
    let d = get_item_inner(&mut state, a.clone()).unwrap();
    assert_eq!(d.fields.get("notes").unwrap(), "now team");

    // Delete.
    delete_item_inner(&mut state, c.clone()).unwrap();
    let err = get_item_inner(&mut state, c.clone()).unwrap_err();
    assert!(matches!(err, VaultError::Db(_)), "got {err}");
}

// ---------------------------------------------------------------------------
// Session config validation + persistence
// ---------------------------------------------------------------------------

#[test]
fn set_session_config_validates_ranges() {
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    let err = set_session_config_inner(&mut state, None, Some(5), None).unwrap_err();
    assert!(matches!(err, VaultError::InvalidConfig(_)));
    let err = set_session_config_inner(&mut state, None, Some(31), None).unwrap_err();
    assert!(matches!(err, VaultError::InvalidConfig(_)));
    let err = set_session_config_inner(&mut state, Some(0), None, None).unwrap_err();
    assert!(matches!(err, VaultError::InvalidConfig(_)));

    set_session_config_inner(&mut state, Some(120), Some(15), Some(false)).unwrap();
    assert_eq!(state.config.timeout_sec, 120);
    assert_eq!(state.config.clipboard_clear_sec, 15);
    assert!(!state.config.idle_lock_enabled);

    // Persistence: a fresh state over the same dir reads the values back.
    let cb = Arc::new(MockClipboard::new());
    let mut state2 = VaultState::new(dir.path().to_path_buf(), cb);
    let meta = vault_lib::db::read_vault_meta(state2.conn().unwrap()).unwrap();
    assert_eq!(meta.session_timeout_sec, 120);
    assert_eq!(meta.clipboard_clear_sec, 15);
    assert!(!meta.idle_lock_enabled);
}

#[test]
fn session_status_returns_config_refreshed_from_persisted_metadata() {
    // Regression for the stale-config bug: session_status_inner must NOT
    // return a snapshot of `state.config` taken before `load_meta_and_config`
    // refreshed it from disk. After a successful persistence, the snapshot
    // must reflect the authoritative persisted values.
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    // Persist a known config.
    set_session_config_inner(&mut state, Some(120), Some(15), Some(false)).unwrap();
    assert_eq!(state.config.timeout_sec, 120);

    // Simulate a stale in-memory state that diverges from disk — the
    // snapshot must re-read and return the persisted values, not these
    // stale ones.
    state.config.timeout_sec = 999;
    state.config.clipboard_clear_sec = 999;
    state.config.idle_lock_enabled = true;

    let st = session_status_inner(&mut state).unwrap();
    assert_eq!(st.timeout_secs, 120, "snapshot must use persisted timeout");
    assert_eq!(
        st.clipboard_clear_secs, 15,
        "snapshot must use persisted clipboard"
    );
    assert!(
        !st.idle_lock_enabled,
        "snapshot must use persisted idle_lock_enabled"
    );
}

#[test]
fn set_session_config_does_not_apply_in_memory_when_persistence_fails() {
    // Regression: with the old "mutate then persist" layout, a failed
    // `db::update_session_config` left `state.config` carrying the
    // requested-but-unpersisted values. The new "persist first, then
    // apply" layout rolls back the in-memory update on any error.
    let dir = TestDir::new();
    let (mut state, _cb) = make_state(dir.path());
    setup_vault_with_params(&mut state, MASTER, &fast_params()).unwrap();

    // Capture the initial in-memory config (the defaults from setup).
    let prev_timeout = state.config.timeout_sec;
    let prev_clipboard = state.config.clipboard_clear_sec;
    let prev_idle = state.config.idle_lock_enabled;

    // Force the persistence to fail: keep the active.db file in place
    // (so `state.is_setup()` still returns true and the persist branch
    // is entered) but corrupt its contents so `db::open` rejects the
    // garbage. Drop the cached connection so the next `open_active_conn`
    // actually re-opens the file.
    let active_path = dir.path().join("active.db");
    std::fs::write(&active_path, b"not a valid sqlite db").unwrap();
    state.conn = None;

    // The new values must NOT be applied because the persistence failed.
    let err = set_session_config_inner(&mut state, Some(120), Some(15), Some(false)).unwrap_err();
    assert_eq!(state.config.timeout_sec, prev_timeout);
    assert_eq!(state.config.clipboard_clear_sec, prev_clipboard);
    assert_eq!(state.config.idle_lock_enabled, prev_idle);
}

// ---------------------------------------------------------------------------
// Portability commands (Unit 4 — export/import/switch/list_backups)
// ---------------------------------------------------------------------------

/// Round-trip an export→import on a fresh directory: items survive intact.
#[test]
fn export_then_import_round_trips_items_into_a_fresh_dir() {
    let dir_src = TestDir::new();
    let dir_dst = TestDir::new();
    let (mut src, _src_cb) = make_state(dir_src.path());
    setup_vault_with_params(&mut src, MASTER, &fast_params()).unwrap();

    // Create two items of different categories with multi-field ciphertext.
    let mut f1 = HashMap::new();
    f1.insert("title".to_string(), "GitHub".to_string());
    f1.insert("username".to_string(), "octocat".to_string());
    f1.insert("password".to_string(), "s3cret-pw!".to_string());
    let id_login = create_item_inner(&mut src, "login".to_string(), f1).unwrap();

    let mut f2 = HashMap::new();
    f2.insert("title".to_string(), "Shopping list".to_string());
    f2.insert("content".to_string(), "milk & eggs".to_string());
    let id_note = create_item_inner(&mut src, "note".to_string(), f2).unwrap();

    // Export the source vault to a file inside its own dir.
    let export_path = dir_src.path().join("export.vault");
    export_vault_inner(
        &mut src,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();
    assert!(export_path.exists());

    // Import into a fresh vault dir rooted elsewhere.
    let (mut dst, _dst_cb) = make_state(dir_dst.path());
    let import_status = import_vault_inner(
        &mut dst,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();
    // Import auto-unlocks; the imported vault should be usable immediately.
    assert_eq!(import_status.lock_kind, LockKind::Unlocked);
    assert!(dst.session.is_some(), "auto-unlocked after import");
    assert!(
        !import_status.quick_pin_configured,
        "portable import must not restore quick-PIN material"
    );

    // Imported items must decrypt to the same plaintexts as the source.
    let dst_login = get_item_inner(&mut dst, id_login.clone()).unwrap();
    assert_eq!(dst_login.category, "login");
    assert_eq!(dst_login.fields.get("title").unwrap(), "GitHub");
    assert_eq!(dst_login.fields.get("username").unwrap(), "octocat");
    assert_eq!(dst_login.fields.get("password").unwrap(), "s3cret-pw!");
    let dst_note = get_item_inner(&mut dst, id_note.clone()).unwrap();
    assert_eq!(dst_note.fields.get("content").unwrap(), "milk & eggs");
}

/// Spec scenario: import into [empty] device → items loaded as the active vault.
#[test]
fn import_into_empty_dir_loads_imported_vault_as_active() {
    let dir_src = TestDir::new();
    let dir_dst = TestDir::new();
    let (mut src, _) = make_state(dir_src.path());
    setup_vault_with_params(&mut src, MASTER, &fast_params()).unwrap();
    let mut f = HashMap::new();
    f.insert("title".to_string(), "ImportedLogin".to_string());
    f.insert("username".to_string(), "imported@example.com".to_string());
    f.insert("password".to_string(), "p@ssw0rd".to_string());
    let id = create_item_inner(&mut src, "login".to_string(), f).unwrap();

    let export_path = dir_src.path().join("v.vault");
    export_vault_inner(
        &mut src,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();

    let (mut dst, _) = make_state(dir_dst.path());
    assert!(!dst.is_setup(), "destination is empty before import");
    let status = import_vault_inner(
        &mut dst,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();
    assert!(dst.is_setup(), "import created an active vault");
    assert!(dst.session.is_some());
    assert!(!status.quick_pin_configured);

    // The imported vault is unlockable across a lock/unlock cycle with the
    // SAME master password (the imported pw_wrap + pw_salt come from the
    // envelope header verbatim).
    lock_vault_inner(&mut dst).unwrap();
    let st = unlock_vault_inner(&mut dst, MASTER).unwrap();
    assert!(!st.locked);
    let d = get_item_inner(&mut dst, id.clone()).unwrap();
    assert_eq!(d.fields.get("password").unwrap(), "p@ssw0rd");
}

/// Spec scenario: import with an existing active vault → current active demoted
/// to the single backup slot. The original items survive via `switch_to_backup`.
#[test]
fn import_into_existing_dir_demotes_current_active_to_backup() {
    let dir = TestDir::new();
    let (mut a, _) = make_state(dir.path());
    setup_vault_with_params(&mut a, MASTER, &fast_params()).unwrap();
    let mut f = HashMap::new();
    f.insert("title".to_string(), "Original".to_string());
    f.insert("username".to_string(), "original@example.com".to_string());
    f.insert("password".to_string(), "orig12345".to_string());
    let orig_id = create_item_inner(&mut a, "login".to_string(), f).unwrap();

    // Also stage an export file from another source dir to import.
    let dir_src = TestDir::new();
    let (mut src, _) = make_state(dir_src.path());
    setup_vault_with_params(&mut src, MASTER, &fast_params()).unwrap();
    let mut f2 = HashMap::new();
    f2.insert("title".to_string(), "ImportedFromElsewhere".to_string());
    f2.insert("username".to_string(), "imported@example.com".to_string());
    f2.insert("password".to_string(), "imp98765".to_string());
    let imp_id = create_item_inner(&mut src, "login".to_string(), f2).unwrap();
    let export_path = dir_src.path().join("v.vault");
    export_vault_inner(
        &mut src,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();

    // Import into the dir with an existing active vault → demote.
    import_vault_inner(
        &mut a,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();

    // The now-active vault is the imported one.
    let d = get_item_inner(&mut a, imp_id.clone()).unwrap();
    assert_eq!(d.fields.get("title").unwrap(), "ImportedFromElsewhere");

    // list_backups must report exactly one backup slot.
    let backups = list_backups_inner(&mut a).unwrap();
    assert_eq!(backups.len(), 1, "exactly one backup after import");

    // Switch back to the backup → the original items reappear and the imported
    // ones are now in the backup slot.
    switch_to_backup_inner(&mut a).unwrap();
    lock_vault_inner(&mut a).unwrap();
    let _ = unlock_vault_inner(&mut a, MASTER).unwrap();
    let d = get_item_inner(&mut a, orig_id.clone()).unwrap();
    assert_eq!(d.fields.get("title").unwrap(), "Original");
}

/// Spec scenario: import when a backup already exists discards the old backup
/// (one-backup-max) and replaces it with the newly-demoted active.
#[test]
fn import_discards_old_backup_when_one_already_exists() {
    let dir = TestDir::new();
    let (mut a, _) = make_state(dir.path());
    setup_vault_with_params(&mut a, MASTER, &fast_params()).unwrap();

    // Two distinct export files, each produced by its own setup. mk_export
    // copies the resulting export OUT of its local scratch dir (which is
    // removed when mk_export returns) into the outer test dir so the file
    // survives subsequent imports.
    let mk_export = |out_path: PathBuf, setup_pw: &str, title: &str| -> String {
        let d = TestDir::new();
        let (mut s, _) = make_state(d.path());
        setup_vault_with_params(&mut s, setup_pw, &fast_params()).unwrap();
        let mut f = HashMap::new();
        f.insert("title".to_string(), title.to_string());
        f.insert("username".to_string(), format!("{title}@example.com"));
        f.insert("password".to_string(), format!("pw-{title}"));
        let id = create_item_inner(&mut s, "login".to_string(), f).unwrap();
        let p = d.path().join("v.vault");
        export_vault_inner(&mut s, p.to_string_lossy().to_string(), setup_pw.into()).unwrap();
        std::fs::copy(&p, &out_path).unwrap();
        id
    };
    let first_export = dir.path().join("first.vault");
    let second_export = dir.path().join("second.vault");
    let third_export = dir.path().join("third.vault");
    let _first_id = mk_export(first_export.clone(), MASTER, "Original");
    let _second_id = mk_export(second_export.clone(), MASTER, "MidImport");
    let _third_id = mk_export(third_export.clone(), MASTER, "LatestImport");

    // First import → demote setup-time active, establish backup (setup active).
    import_vault_inner(
        &mut a,
        first_export.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();
    let backups_after_first = list_backups_inner(&mut a).unwrap();
    assert_eq!(backups_after_first.len(), 1);

    // Second import → demote first-import active; old backup discarded.
    import_vault_inner(
        &mut a,
        second_export.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();
    let backups_after_second = list_backups_inner(&mut a).unwrap();
    assert_eq!(backups_after_second.len(), 1, "still exactly one backup");

    // Third import → still one backup. The invariant never breaks.
    import_vault_inner(
        &mut a,
        third_export.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();
    let backups_after_third = list_backups_inner(&mut a).unwrap();
    assert_eq!(backups_after_third.len(), 1);
}

#[test]
fn export_import_drops_quick_pin_material() {
    let dir_src = TestDir::new();
    let dir_dst = TestDir::new();
    let (mut src, _) = make_state(dir_src.path());
    setup_vault_with_params_and_quick_pin(&mut src, MASTER, Some(QUICK_PIN), &fast_params())
        .unwrap();

    let export_path = dir_src.path().join("quick-pin.vault");
    export_vault_inner(
        &mut src,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();

    let (mut dst, _) = make_state(dir_dst.path());
    let status = import_vault_inner(
        &mut dst,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();

    assert!(dst.session.is_some(), "import should still auto-unlock");
    assert!(
        !status.quick_pin_configured,
        "imported vault must require master until user sets a new quick PIN"
    );
    assert!(dst.session.as_ref().unwrap().quick_wrap.is_none());
    assert_eq!(dst.session.as_ref().unwrap().quick_salt, [0; 32]);

    lock_session(&mut dst, LockSessionKind::Idle).unwrap();
    assert_eq!(dst.lock_kind(), LockKind::FullyLocked);
    let quick_err = unlock_quick_inner(&mut dst, QUICK_PIN).unwrap_err();
    assert!(matches!(quick_err, VaultError::Locked));
}

/// Wrong master password on import → AEAD/open fails → command surfaces a
/// Format error (not a Stub).
#[test]
fn import_with_wrong_master_password_fails() {
    let dir_src = TestDir::new();
    let dir_dst = TestDir::new();
    let (mut src, _) = make_state(dir_src.path());
    setup_vault_with_params(&mut src, MASTER, &fast_params()).unwrap();
    let export_path = dir_src.path().join("v.vault");
    export_vault_inner(
        &mut src,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();

    let (mut dst, _) = make_state(dir_dst.path());
    let err = import_vault_inner(
        &mut dst,
        export_path.to_string_lossy().to_string(),
        "wrong-master-password".into(),
    )
    .unwrap_err();
    assert!(matches!(err, VaultError::Format(_)), "got {err:?}");
    assert!(!dst.is_setup(), "no active created on failed import");
}

#[test]
fn recover_from_pw_wrap_only_not_mnemonic() {
    let dir_dst = TestDir::new();
    let params = fast_params();
    let pw_salt = [0x11u8; 32];
    let legacy_mnem_salt = [0x22u8; 32];
    let dek = vault_lib::crypto::generate_dek();
    let pw_kek = vault_lib::crypto::derive_key(MASTER.as_bytes(), &pw_salt, &params).unwrap();
    let pw_wrap = vault_lib::crypto::wrap_dek(dek.as_slice(), pw_kek.as_slice()).unwrap();
    let legacy_payload = format::VaultPayloadV0 {
        db_id: "legacy-import".to_string(),
        created_at: 123,
        items: vec![],
        argon2_m: params.m_cost,
        argon2_t: params.t_cost,
        argon2_p: params.p_cost,
        pw_wrap,
        mnem_wrap: vec![0xbbu8; 60],
        mnemonic_ack: true,
        session_timeout_sec: 300,
        clipboard_clear_sec: 30,
    };
    let export_path = dir_dst.path().join("legacy.vault");
    write_legacy_v0_export(
        &export_path,
        MASTER,
        &params,
        &pw_salt,
        &legacy_mnem_salt,
        &legacy_payload,
    );

    let (mut dst, _) = make_state(dir_dst.path());
    import_vault_inner(
        &mut dst,
        export_path.to_string_lossy().to_string(),
        MASTER.into(),
    )
    .unwrap();

    let meta = db::read_vault_meta(dst.conn.as_ref().unwrap()).unwrap();
    assert!(meta.mnem_salt.is_empty());
    assert!(meta.mnem_wrap.is_empty());
    assert!(!meta.mnemonic_ack);
    assert!(
        dst.session.is_some(),
        "legacy import unlocks from pw_wrap/master"
    );

    lock_vault_inner(&mut dst).unwrap();
    let quick_err = unlock_quick_inner(&mut dst, QUICK_PIN).unwrap_err();
    assert!(matches!(quick_err, VaultError::Locked));
    let st = unlock_vault_inner(&mut dst, MASTER).unwrap();
    assert_eq!(st.lock_kind, LockKind::Unlocked);
}

/// A file the importer can identify as an unsupported version fails with a
/// named-unsupported-version FormatError.
#[test]
fn import_rejects_unsupported_version_with_named_version() {
    let dir = TestDir::new();
    let (mut dst, _) = make_state(dir.path());
    let mut bytes = Vec::new();
    bytes.extend_from_slice(b"VULT");
    bytes.extend_from_slice(&999u16.to_le_bytes()); // unsupported version
    bytes.extend_from_slice(&1u32.to_le_bytes());
    bytes.extend_from_slice(&1u32.to_le_bytes());
    bytes.extend_from_slice(&1u32.to_le_bytes());
    bytes.extend_from_slice(&[0u8; 32]); // pw_salt
    bytes.extend_from_slice(&[0u8; 32]); // mnem_salt
    bytes.extend_from_slice(&[0u8; 12]); // nonce
    bytes.extend_from_slice(&[0u8; 32]); // ct+tag placeholder
    let p = dir.path().join("bad.vault");
    std::fs::write(&p, &bytes).unwrap();
    let err =
        import_vault_inner(&mut dst, p.to_string_lossy().to_string(), MASTER.into()).unwrap_err();
    match err {
        VaultError::Format(f) => match f {
            vault_lib::format::FormatError::UnsupportedVersion { got, supported } => {
                assert_eq!(got, 999);
                assert_eq!(supported, 1);
            }
            other => panic!("expected UnsupportedVersion, got {other:?}"),
        },
        other => panic!("expected VaultError::Format, got {other:?}"),
    }
}

/// Export requires the session unlocked. A locked vault refuses export.
#[test]
fn export_requires_unlocked_session() {
    let dir = TestDir::new();
    let (mut a, _) = make_state(dir.path());
    setup_vault_with_params(&mut a, MASTER, &fast_params()).unwrap();
    lock_vault_inner(&mut a).unwrap();
    let err = export_vault_inner(&mut a, "out.vault".into(), MASTER.into()).unwrap_err();
    assert!(matches!(err, VaultError::Locked), "got {err}");
}

/// `switch_to_backup` without a backup present errors (no backup to swap in).
#[test]
fn switch_to_backup_without_backup_errors() {
    let dir = TestDir::new();
    let (mut a, _) = make_state(dir.path());
    setup_vault_with_params(&mut a, MASTER, &fast_params()).unwrap();
    // No import yet → no backup slot.
    let err = switch_to_backup_inner(&mut a).unwrap_err();
    assert!(matches!(err, VaultError::Db(_)), "got {err}");
}

/// `list_backups` on a fresh dir returns no entries.
#[test]
fn list_backups_empty_when_no_backup() {
    let dir = TestDir::new();
    let (mut a, _) = make_state(dir.path());
    setup_vault_with_params(&mut a, MASTER, &fast_params()).unwrap();
    let backups = list_backups_inner(&mut a).unwrap();
    assert!(backups.is_empty());
}

// ---------------------------------------------------------------------------
// Password generator command surface
// ---------------------------------------------------------------------------

#[test]
fn generate_password_command_works() {
    let pw = vault_lib::commands::generate_password_inner(PasswordGenOptions::default()).unwrap();
    assert_eq!(pw.len(), 20);
    let pw = vault_lib::commands::generate_password_inner(PasswordGenOptions {
        length: 32,
        ..PasswordGenOptions::default()
    })
    .unwrap();
    assert_eq!(pw.len(), 32);
    // Also exercise the raw crypto entrypoint to guard the engraved default.
    let _ = generate_password(&PasswordGenOptions::default()).unwrap();
}

// ---------------------------------------------------------------------------
// Unused-but-referenced public surface smoke (keeps the IdlingPayload import)
// ---------------------------------------------------------------------------

#[test]
fn idling_payload_constructs() {
    let p = IdlingPayload {
        idle_secs: 4,
        timeout_secs: 60,
    };
    assert_eq!(p.idle_secs, 4);
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
