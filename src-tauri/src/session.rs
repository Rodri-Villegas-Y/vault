//! In-memory secure session + managed state for the Tauri command surface.
//!
//! The unlocked vault holds the Data Encryption Key (DEK) only inside an
//! [`AppSession`]. The DEK is wrapped in [`zeroize::Zeroizing`] so it is wiped
//! from memory the instant the session is dropped — which is what happens on
//! lock: the command layer swaps the session to `None` and the old
//! `AppSession` runs its destructor.
//!
//! All supporting state — the SQLite connection, vault directory, session
//! config, clipboard backend, and rate-limit counter — live alongside the
//! session inside [`VaultState`], the single managed state Tauri holds. This
//! is a structural convenience over `design.md`'s
//! `tauri::State<Mutex<Option<AppSession>>>`; the security-relevant invariant
//! (DEK solely inside `Option<AppSession>`, zeroized on drop) is preserved
//! exactly.
//!
//! All sensitive field values remain encrypted at rest in SQLite; this layer
//! never persists the DEK or master password to disk in any form (per the
//! vault-session spec).

use std::collections::HashMap;
use std::fmt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::clipboard::ClipboardBackend;
use crate::crypto::{self, CryptoError};
use crate::db::{self, DbError, VaultMeta};
use crate::format::FormatError;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// Minimum master-password length enforced at setup (vault-setup spec).
pub const MIN_MASTER_PW_LEN: usize = 12;
/// Idle-watcher tick interval in seconds (design: 15s tick).
pub const IDLE_TICK_SECS: u64 = 15;
/// Lowest allowed clipboard auto-clear delay (clipboard-security spec: 10-30s).
pub const MIN_CLIPBOARD_CLEAR_SEC: u32 = 10;
/// Highest allowed clipboard auto-clear delay (clipboard-security spec: 10-30s).
pub const MAX_CLIPBOARD_CLEAR_SEC: u32 = 30;
/// Lowest allowed idle-timeout in seconds (reject 0 / nonsensical values).
pub const MIN_TIMEOUT_SEC: u32 = 5;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors returned by the command/login layer. Tauri command wrappers convert
/// these to `String` (Tauri requires command errors to be `Serialize`).
#[derive(Debug)]
pub enum VaultError {
    Crypto(CryptoError),
    Db(DbError),
    /// Clipboard backend reported a failure (e.g. OS clipboard locked).
    Clipboard(String),
    /// No vault is set up on this device (`setup_vault` required first).
    NotSetup,
    /// `setup_vault` called when a vault already exists on this device.
    AlreadySetup,
    /// Operation requires an unlocked session; the vault is locked.
    Locked,
    /// Master password shorter than the spec minimum.
    MasterTooShort {
        min: usize,
        got: usize,
    },
    /// Unsuccessful unlock attempt; wait `delay_ms` before retrying
    /// (vault-session spec: deliberate rate-limit on wrong password).
    RateLimited {
        delay_ms: u64,
    },
    /// Item id does not exist.
    ItemNotFound {
        id: String,
    },
    /// Note shortcut hotkey is already assigned to another item.
    ShortcutConflict {
        hotkey: String,
    },
    /// `set_session_config` rejected an out-of-range config value.
    InvalidConfig(String),
    /// Portability command not yet implemented (Unit 4 replaces these stubs).
    Stub(&'static str),
    /// `.vault` envelope parse / decrypt failure (Unit 4). Covers bad magic,
    /// unsupported version, AEAD failure (often = wrong master password on
    /// import), and Borsh payload corruption.
    Format(FormatError),
    /// Filesystem I/O failure.
    Io(String),
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Crypto(e) => write!(f, "crypto error: {e}"),
            Self::Db(e) => write!(f, "db error: {e}"),
            Self::Clipboard(e) => write!(f, "clipboard error: {e}"),
            Self::NotSetup => write!(f, "no vault is set up on this device"),
            Self::AlreadySetup => write!(f, "a vault is already set up on this device"),
            Self::Locked => write!(f, "the vault is locked"),
            Self::MasterTooShort { min, got } => {
                write!(
                    f,
                    "master password must be at least {min} characters (got {got})"
                )
            }
            Self::RateLimited { delay_ms } => {
                write!(f, "unlock failed; rate-limited, retry after {delay_ms} ms")
            }
            Self::ItemNotFound { id } => write!(f, "item not found: {id}"),
            Self::ShortcutConflict { hotkey } => {
                write!(f, "shortcut hotkey already assigned: {hotkey}")
            }
            Self::InvalidConfig(msg) => write!(f, "invalid session config: {msg}"),
            Self::Stub(name) => write!(f, "{name} is not implemented yet"),
            Self::Format(e) => write!(f, "vault format error: {e}"),
            Self::Io(e) => write!(f, "io error: {e}"),
        }
    }
}

impl std::error::Error for VaultError {}

impl From<CryptoError> for VaultError {
    fn from(e: CryptoError) -> Self {
        Self::Crypto(e)
    }
}
impl From<DbError> for VaultError {
    fn from(e: DbError) -> Self {
        match e {
            DbError::ShortcutConflict { hotkey } => Self::ShortcutConflict { hotkey },
            other => Self::Db(other),
        }
    }
}
impl From<FormatError> for VaultError {
    fn from(e: FormatError) -> Self {
        Self::Format(e)
    }
}
impl From<std::io::Error> for VaultError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e.to_string())
    }
}

impl From<crate::clipboard::ClipboardError> for VaultError {
    fn from(e: crate::clipboard::ClipboardError) -> Self {
        Self::Clipboard(e.to_string())
    }
}

// ---------------------------------------------------------------------------
// Session config
// ---------------------------------------------------------------------------

/// Per-vault session config persisted in `vault_meta`. Defaults follow the
/// vault-session spec (5-minute idle timeout) and the clipboard-security spec
/// (10-30s auto-clear; the vault uses 30s by default).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SessionConfig {
    /// Idle inactivity timeout (seconds).
    pub timeout_sec: u32,
    /// Clipboard auto-clear delay (seconds).
    pub clipboard_clear_sec: u32,
    /// Whether inactivity can transition an unlocked session into an idle lock.
    pub idle_lock_enabled: bool,
}

impl Default for SessionConfig {
    fn default() -> Self {
        Self {
            timeout_sec: db::DEFAULT_SESSION_TIMEOUT_SEC,
            clipboard_clear_sec: db::DEFAULT_CLIPBOARD_CLEAR_SEC,
            idle_lock_enabled: db::DEFAULT_IDLE_LOCK_ENABLED,
        }
    }
}

// ---------------------------------------------------------------------------
// Rate-limit
// ---------------------------------------------------------------------------

/// Rate-limit counter for consecutive failed `unlock_vault` attempts. The
/// vault-session spec mandates a deliberate delay before another attempt.
///
/// Delay grows exponentially from [`BASE_DELAY_MS`], doubled per consecutive
/// failure, capped at [`CAP_MS`]. The counter resets on a successful unlock.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FailureState {
    pub consecutive_failures: u32,
}

impl FailureState {
    /// Base unit and cap for the unlock delay (milliseconds).
    pub const BASE_DELAY_MS: u64 = 250;
    pub const CAP_MS: u64 = 10_000;
    /// Maximum exponent for the exponential backoff (so `2^SHIFT_CAP`).
    const SHIFT_CAP: u32 = 6;

    /// Compute the delay (ms) for `failures` consecutive failures. Zero
    /// failures → zero delay.
    pub fn delay_for_failures(failures: u32) -> u64 {
        if failures == 0 {
            return 0;
        }
        let shift = (failures - 1).min(Self::SHIFT_CAP);
        // shift is capped (<=6), so `BASE_DELAY_MS << shift` cannot overflow.
        let d = Self::BASE_DELAY_MS << shift;
        d.min(Self::CAP_MS)
    }

    /// Record another failure and return the ms delay to apply before the
    /// rejection is returned to the caller.
    pub fn record_failure(&mut self) -> u64 {
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        Self::delay_for_failures(self.consecutive_failures)
    }

    /// Reset the counter after a successful unlock.
    pub fn reset(&mut self) {
        self.consecutive_failures = 0;
    }
}

// ---------------------------------------------------------------------------
// AppSession — in-memory unlocked state
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LockSessionKind {
    Idle,
    Full,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub enum LockKind {
    Unlocked,
    IdleLocked,
    FullyLocked,
}

/// Unlocked session state. Held only while the vault is unlocked. Dropping
/// this value zeroizes the DEK via [`Zeroizing`].
///
/// - `dek`: the data encryption key (32 bytes). Never persisted.
/// - `last_activity`: unix seconds of the last user activity, stored in an
///   atomic so the idle watcher can read it cheaply. The watcher still locks
///   the owning `Mutex` to perform the lock for race-free re-unlock handling.
/// - `clipboard_owner`: the bytes the vault last placed on the clipboard (if
///   any), wrapped in an `Arc<Mutex>` so the auto-clear timer task — spawned
///   off the `VaultState` lock — can share ownership with the session.
#[derive(Debug)]
pub struct AppSession {
    pub dek: Zeroizing<[u8; 32]>,
    pub last_activity: Arc<AtomicU64>,
    pub clipboard_owner: Arc<Mutex<Option<Vec<u8>>>>,
    pub quick_wrap: Option<Zeroizing<Vec<u8>>>,
    pub quick_salt: [u8; 32],
}

#[derive(Debug)]
pub struct IdleLockedState {
    pub quick_wrap: Zeroizing<Vec<u8>>,
    pub quick_salt: [u8; 32],
}

impl AppSession {
    /// Build a freshly-unlocked session with `now` as the initial activity.
    pub fn new(dek: Zeroizing<[u8; 32]>, now: u64) -> Self {
        Self {
            dek,
            last_activity: Arc::new(AtomicU64::new(now)),
            clipboard_owner: Arc::new(Mutex::new(None)),
            quick_wrap: None,
            quick_salt: [0; 32],
        }
    }

    /// Record user activity. The atomic store is safe without any other lock.
    pub fn bump_activity(&self, now: u64) {
        self.last_activity.store(now, Ordering::Relaxed);
    }

    /// Seconds elapsed since the last activity.
    pub fn idle_secs(&self, now: u64) -> u64 {
        let last = self.last_activity.load(Ordering::Relaxed);
        now.saturating_sub(last)
    }

    /// Whether the session has exceeded its inactivity timeout.
    pub fn is_idle_expired(&self, now: u64, timeout_sec: u32) -> bool {
        self.idle_secs(now) >= timeout_sec as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clipboard::{ClipboardBackend, ClipboardError};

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
    fn lock_session_idle_retains_quick_wrap() {
        let mut state = VaultState::new(
            std::env::temp_dir().join("vault-session-idle-retains-quick-wrap"),
            Arc::new(TestClipboard),
        );
        let mut session = AppSession::new(Zeroizing::new([7; 32]), 1);
        session.quick_wrap = Some(Zeroizing::new(vec![1, 2, 3, 4]));
        session.quick_salt = [9; 32];
        state.session = Some(session);

        lock_session(&mut state, LockSessionKind::Idle).unwrap();

        assert!(
            state.session.is_none(),
            "idle lock must drop the DEK session"
        );
        assert_eq!(state.lock_kind(), LockKind::IdleLocked);
        let idle = state
            .idle_locked
            .as_ref()
            .expect("idle lock must retain quick_wrap in idle state");
        assert_eq!(idle.quick_wrap.as_slice(), &[1, 2, 3, 4]);
        assert_eq!(idle.quick_salt, [9; 32]);
    }

    #[test]
    fn lock_session_full_drops_session_and_idle_locked() {
        let mut state = VaultState::new(
            std::env::temp_dir().join("vault-session-full-drops-quick-wrap"),
            Arc::new(TestClipboard),
        );
        let mut session = AppSession::new(Zeroizing::new([7; 32]), 1);
        session.quick_wrap = Some(Zeroizing::new(vec![1, 2, 3, 4]));
        state.idle_locked = Some(IdleLockedState {
            quick_wrap: Zeroizing::new(vec![5, 6, 7, 8]),
            quick_salt: [8; 32],
        });
        state.session = Some(session);

        lock_session(&mut state, LockSessionKind::Full).unwrap();

        assert!(
            state.session.is_none(),
            "full lock must drop the DEK session"
        );
        assert!(
            state.idle_locked.is_none(),
            "full lock must drop quick-wrap idle state"
        );
        assert_eq!(state.lock_kind(), LockKind::FullyLocked);
    }

    #[test]
    fn full_lock_zeroizes_quick_wrap() {
        let mut state = VaultState::new(
            std::env::temp_dir().join("vault-session-full-zeroizes-quick-wrap"),
            Arc::new(TestClipboard),
        );
        let mut session = AppSession::new(Zeroizing::new([7; 32]), 1);
        session.quick_wrap = Some(Zeroizing::new(vec![1, 2, 3, 4]));
        session.quick_salt = [9; 32];
        state.session = Some(session);
        state.idle_locked = Some(IdleLockedState {
            quick_wrap: Zeroizing::new(vec![5, 6, 7, 8]),
            quick_salt: [8; 32],
        });
        state.failure.consecutive_failures = 3;
        state.quick_failure.consecutive_failures = 2;

        lock_session(&mut state, LockSessionKind::Full).unwrap();

        assert!(
            state.session.is_none(),
            "full lock must drop active DEK state"
        );
        assert!(
            state.idle_locked.is_none(),
            "full lock must drop retained quick-wrap state"
        );
        assert_eq!(state.failure.consecutive_failures, 0);
        assert_eq!(state.quick_failure.consecutive_failures, 0);
        assert_eq!(state.lock_kind(), LockKind::FullyLocked);
    }

    #[test]
    fn lock_kind_serializes_pascal_case() {
        assert_eq!(
            serde_json::to_string(&LockKind::IdleLocked).unwrap(),
            "\"IdleLocked\""
        );
    }
}

// ---------------------------------------------------------------------------
// VaultState — the single managed Tauri state
// ---------------------------------------------------------------------------

/// Aggregate managed state for all 18 Tauri commands.
///
/// The secure session lives in `session: Option<AppSession>` (`None` = locked).
/// The DEK resides only there; lock swaps it to `None`, dropping the old
/// session and zeroizing the key. `FailureState`, `SessionConfig`, the DB
/// connection, vault directory, and clipboard backend are co-located so each
/// command takes a single `tauri::State<Mutex<VaultState>>`.
pub struct VaultState {
    /// `None` when the vault is locked.
    pub session: Option<AppSession>,
    /// Ephemeral quick-unlock material retained only across idle locks.
    pub idle_locked: Option<IdleLockedState>,
    /// Shared connection to the active vault DB. Kept open across lock/unlock;
    /// reopened only on import/switch (Unit 4).
    pub conn: Option<Connection>,
    /// Directory holding `active.db` / `backup.db` / `registry.json`.
    pub vault_dir: PathBuf,
    /// Current persisted session config.
    pub config: SessionConfig,
    /// Rate-limit counter for unlock attempts.
    pub failure: FailureState,
    /// Rate-limit counter for future quick-PIN unlock attempts.
    pub quick_failure: FailureState,
    /// Clipboard backend (real `arboard` in production; mockable in tests).
    pub clipboard: Arc<dyn ClipboardBackend>,

    // -----------------------------------------------------------------------
    // Browser extension state (Slice B)
    // -----------------------------------------------------------------------

    /// Handle to the named pipe server thread (started on unlock, killed on lock).
    pub pipe_server: Option<crate::pipe_server::PipeServerHandle>,

    /// Authorized extension domains with in-memory expiry timestamps.
    /// Cleared on every lock event.
    pub auth_tokens: HashMap<String, Instant>,

    /// Handle to the spawned NM host child process (started on unlock, killed on lock).
    pub nm_host_child: Option<std::process::Child>,
}

impl VaultState {
    /// Construct a locked `VaultState` rooted at `vault_dir` using `clipboard`
    /// as the system clipboard backend.
    pub fn new(vault_dir: PathBuf, clipboard: Arc<dyn ClipboardBackend>) -> Self {
        Self {
            session: None,
            idle_locked: None,
            conn: None,
            vault_dir,
            config: SessionConfig::default(),
            failure: FailureState::default(),
            quick_failure: FailureState::default(),
            clipboard,
            pipe_server: None,
            auth_tokens: HashMap::new(),
            nm_host_child: None,
        }
    }

    /// Active vault DB file path inside the vault directory.
    pub fn active_db_path(&self) -> PathBuf {
        self.vault_dir.join(db::ACTIVE_FILE)
    }

    /// `true` when a vault DB file is present on disk.
    pub fn is_setup(&self) -> bool {
        self.active_db_path().exists()
    }

    /// Borrow the current unlocked session or return [`VaultError::Locked`].
    pub fn unlocked(&self) -> Result<&AppSession, VaultError> {
        self.session.as_ref().ok_or(VaultError::Locked)
    }

    pub fn lock_kind(&self) -> LockKind {
        if self.session.is_some() {
            LockKind::Unlocked
        } else if self.idle_locked.is_some() {
            LockKind::IdleLocked
        } else {
            LockKind::FullyLocked
        }
    }

    /// Borrow the DB connection or open it lazily.
    pub fn conn(&mut self) -> Result<&mut Connection, VaultError> {
        if self.conn.is_none() {
            let path = self.active_db_path();
            if !path.exists() {
                return Err(VaultError::NotSetup);
            }
            self.conn = Some(db::open(&path)?);
        }
        Ok(self.conn.as_mut().expect("conn just opened"))
    }

    /// Ensure the parent directory of the vault dir exists at setup time.
    pub fn ensure_vault_dir(&self) -> Result<(), VaultError> {
        std::fs::create_dir_all(&self.vault_dir)?;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// VaultMeta → SessionConfig
// ---------------------------------------------------------------------------

/// Build a [`SessionConfig`] from persisted vault metadata.
pub fn config_from_meta(meta: &VaultMeta) -> SessionConfig {
    SessionConfig {
        timeout_sec: meta.session_timeout_sec,
        clipboard_clear_sec: meta.clipboard_clear_sec,
        idle_lock_enabled: meta.idle_lock_enabled,
    }
}

/// Build [`crypto::Argon2Params`] from persisted vault metadata so unlock uses
/// exactly the parameters the vault was set up with.
pub fn params_from_meta(meta: &VaultMeta) -> crypto::Argon2Params {
    crypto::Argon2Params {
        m_cost: meta.argon2_m,
        t_cost: meta.argon2_t,
        p_cost: meta.argon2_p,
    }
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/// Current unix timestamp in seconds (monotonic-ish fallback to 0 on errors).
pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Lock + idle helpers
// ---------------------------------------------------------------------------

/// Outcome of an idle-watcher tick: whether a lock occurred this tick and, if
/// so, whether the vault-owned clipboard was cleared.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IdleActionResult {
    /// No session active, or not yet timed out. Nothing happened.
    NoAction,
    /// The session was idle-expired and has been locked.
    /// `clipboard_cleared` indicates whether the guarded clipboard clear
    /// removed the vault's previously-copied bytes.
    Locked { clipboard_cleared: bool },
}

/// Lock the current session. Idle locks retain only ephemeral quick-unlock
/// material; full locks drop both the active session and any idle-locked quick
/// material. In all cases, dropping `AppSession` zeroizes the DEK, then the
/// clipboard is guarded-cleared if the vault set it this session. Idempotent:
/// locking an already-locked session returns `false`.
///
/// Returns whether the vault-owned clipboard was cleared.
pub fn lock_session(state: &mut VaultState, kind: LockSessionKind) -> Result<bool, VaultError> {
    // Extension cleanup: shut down pipe server, kill NM host, clear auth tokens.
    if let Some(mut ps) = state.pipe_server.take() {
        ps.shutdown();
    }
    if let Some(mut child) = state.nm_host_child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    state.auth_tokens.clear();

    let removed = state.session.take();
    state.failure.reset();
    if matches!(kind, LockSessionKind::Full) {
        state.idle_locked = None;
        state.quick_failure.reset();
    }
    match removed {
        None => Ok(false),
        Some(mut sess) => {
            // `sess` drops here → DEK zeroized. Keep the clipboard_owner Arc so
            // guarded clear can compare against the current OS clipboard.
            let owner = sess.clipboard_owner.clone();
            if matches!(kind, LockSessionKind::Idle) {
                state.idle_locked = sess.quick_wrap.take().map(|quick_wrap| IdleLockedState {
                    quick_wrap,
                    quick_salt: sess.quick_salt,
                });
            }
            drop(sess);
            let cleared = crate::clipboard::guarded_clear(state.clipboard.as_ref(), &owner)?;
            Ok(cleared)
        }
    }
}

/// Examine the idle-watcher tick and lock if the inactivity timeout has
/// elapsed. Reads `now` (passed in so tests are deterministic) under the
/// `VaultState` lock.
pub fn check_idle_and_lock(
    state: &mut VaultState,
    now: u64,
) -> Result<IdleActionResult, VaultError> {
    if !state.config.idle_lock_enabled {
        return Ok(IdleActionResult::NoAction);
    }
    let needs_lock = match &state.session {
        Some(sess) => sess.is_idle_expired(now, state.config.timeout_sec),
        None => false,
    };
    if !needs_lock {
        return Ok(IdleActionResult::NoAction);
    }
    let cleared = lock_session(state, LockSessionKind::Idle)?;
    Ok(IdleActionResult::Locked {
        clipboard_cleared: cleared,
    })
}
