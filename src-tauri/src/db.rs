//! SQLite schema + repository for the vault.
//!
//! Four tables (format version 1):
//! - [`vault_meta`](#schema): key-value store for `db_id`, per-vault salts
//!   (`pw_salt`, plus legacy ignored `mnem_salt`), Argon2id params (`m`, `t`,
//!   `p`), the master-password DEK wrap (`pw_wrap`), legacy ignored
//!   `mnem_wrap`/`mnemonic_ack`, timestamps, format version, and session config.
//! - [`items`](#schema): plaintext item metadata — `id` (UUIDv4), `category`
//!   (`login` | `card` | `note`), `created_at`, `updated_at`, `icon_key`.
//! - [`item_fields`](#schema): per-field encrypted values. Each row stores the
//!   `nonce || ciphertext || tag` blob produced by [`crate::crypto::seal`],
//!   plus a `field_order` hint for display.
//! - [`note_shortcuts`](#schema): plaintext note hotkey bindings. Hotkeys must
//!   be readable while locked so the global-shortcut router can focus the app
//!   before unlock; the table stores only routing metadata, not note content.
//!
//! All sensitive field values — **including titles** — are encrypted
//! per-field with ChaCha20-Poly1305 under the session DEK. The DB layer
//! receives the DEK by reference and never manages key lifecycle; the caller
//! (session layer) owns the key. Schema versioning is a single `fmt_version=1`
//! check — no migration framework in MVP. Future schema breaks bump the
//! `.vault` format version instead, which the importer rejects explicitly.
//!
//! Backup model: two physical DB files (`active.db`, optional `backup.db`)
//! live alongside a [`registry.json`](Registry) that maps each slot to its
//! file path and `db_id`. At most one backup is kept at any time.

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use hmac::{Hmac, Mac};
use rand::{rngs::OsRng, RngCore};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::crypto;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// On-disk vault format version. MVP ships version 1 only; the importer
/// rejects any other value with a named unsupported version.
pub const FMT_VERSION: u32 = 1;

/// Fixed item categories. The MVP MUST NOT support user-defined categories.
pub const CATEGORY_LOGIN: &str = "login";
pub const CATEGORY_CARD: &str = "card";
pub const CATEGORY_NOTE: &str = "note";
pub const FIELD_ACCOUNTS: &str = "accounts";
pub const PRIMARY_ACCOUNT_ID: &str = "primary";
pub const LOGIN_ACCOUNTS_PAYLOAD_VERSION: u8 = 1;

/// Default session idle timeout in seconds (5 minutes).
pub const DEFAULT_SESSION_TIMEOUT_SEC: u32 = 300;
/// Default clipboard auto-clear delay in seconds.
pub const DEFAULT_CLIPBOARD_CLEAR_SEC: u32 = 30;
/// Default idle-lock state: enabled for existing vault behavior.
pub const DEFAULT_IDLE_LOCK_ENABLED: bool = true;

/// Associated-data prefix bound to every per-field ciphertext. Each blob's AAD
/// is `vault::field::<item_id>::<field_name>`, binding the ciphertext to its
/// (item, field) location. This prevents field-swap attacks (an attacker
/// moving a username ciphertext into the password slot) — the AEAD tag would
/// fail to verify under the wrong AAD.
const FIELD_AAD_PREFIX: &[u8] = b"vault::field::";
const EXT_AUTH_AAD: &[u8] = b"vault::extension_authorized_site::v1";
const EXT_AUTH_KEY_CONTEXT: &[u8] = b"vault::extension_authorized_site_key::v1";

// vault_meta keys
const META_DB_ID: &str = "db_id";
const META_PW_SALT: &str = "pw_salt";
const META_MNEM_SALT: &str = "mnem_salt";
const META_ARGON2_M: &str = "argon2_m";
const META_ARGON2_T: &str = "argon2_t";
const META_ARGON2_P: &str = "argon2_p";
const META_CIPHER: &str = "cipher";
const META_PW_WRAP: &str = "pw_wrap";
const META_MNEM_WRAP: &str = "mnem_wrap";
const META_MNEMONIC_ACK: &str = "mnemonic_ack";
const META_CREATED_AT: &str = "created_at";
const META_FMT_VERSION: &str = "fmt_version";
const META_SESSION_TIMEOUT: &str = "session_timeout_sec";
const META_CLIPBOARD_CLEAR: &str = "clipboard_clear_sec";
const META_IDLE_LOCK_ENABLED: &str = "idle_lock_enabled";
const META_QUICK_WRAP: &str = "quick_wrap";
const META_QUICK_SALT: &str = "quick_salt";

/// Cipher identifier persisted in `vault_meta` for forward compatibility.
const CIPHER_ID: &str = "chacha20poly1305";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors returned by the database layer.
#[derive(Debug)]
pub enum DbError {
    /// Underlying SQLite failure.
    Sqlite(rusqlite::Error),
    /// Filesystem I/O failure (registry moves, DB file open, etc.).
    Io(std::io::Error),
    /// registry.json serialization failure.
    Json(serde_json::Error),
    /// A crypto operation failed during field encryption/decryption.
    Crypto(crate::crypto::CryptoError),
    /// The on-disk `fmt_version` does not match [`FMT_VERSION`].
    UnsupportedFmtVersion { got: u32, want: u32 },
    /// `read_vault_meta` was called on a DB that has not been initialized.
    VaultNotInitialized,
    /// An operation requiring an active vault found none.
    NoActiveVault,
    /// `switch_to_backup` was called with no backup present.
    NoBackupVault,
    /// Item ID does not exist in the `items` table.
    ItemNotFound { id: String },
    /// Category is not one of `login` | `card` | `note`.
    InvalidCategory { got: String },
    /// A field name was empty.
    EmptyFieldName,
    /// A note shortcut hotkey is already assigned to another item.
    ShortcutConflict { hotkey: String },
    /// The item is not a note or is not pinned/favorite.
    NotEligibleForShortcut { id: String },
    /// A Login `accounts` JSON payload is malformed or unsafe.
    InvalidLoginAccounts { reason: String },
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Sqlite(e) => write!(f, "sqlite error: {e}"),
            Self::Io(e) => write!(f, "io error: {e}"),
            Self::Json(e) => write!(f, "registry json error: {e}"),
            Self::Crypto(e) => write!(f, "crypto error: {e}"),
            Self::UnsupportedFmtVersion { got, want } => {
                write!(
                    f,
                    "unsupported vault format version: got {got}, want {want}"
                )
            }
            Self::VaultNotInitialized => write!(f, "vault not initialized"),
            Self::NoActiveVault => write!(f, "no active vault present"),
            Self::NoBackupVault => write!(f, "no backup vault present to switch to"),
            Self::ItemNotFound { id } => write!(f, "item not found: {id}"),
            Self::InvalidCategory { got } => {
                write!(
                    f,
                    "invalid category '{got}' (expected login, card, or note)"
                )
            }
            Self::EmptyFieldName => write!(f, "field name must not be empty"),
            Self::ShortcutConflict { hotkey } => {
                write!(f, "shortcut hotkey already assigned: {hotkey}")
            }
            Self::NotEligibleForShortcut { id } => {
                write!(
                    f,
                    "item is not a pinned note and cannot have a shortcut: {id}"
                )
            }
            Self::InvalidLoginAccounts { reason } => write!(f, "invalid login accounts: {reason}"),
        }
    }
}

impl std::error::Error for DbError {}

impl From<rusqlite::Error> for DbError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Sqlite(e)
    }
}

impl From<std::io::Error> for DbError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<serde_json::Error> for DbError {
    fn from(e: serde_json::Error) -> Self {
        Self::Json(e)
    }
}

impl From<crate::crypto::CryptoError> for DbError {
    fn from(e: crate::crypto::CryptoError) -> Self {
        Self::Crypto(e)
    }
}

// ---------------------------------------------------------------------------
// Schema + migrations  (task 2.1)
// ---------------------------------------------------------------------------

/// SQL to create all three tables. `IF NOT EXISTS` makes this idempotent —
/// safe to run on every open.
const SCHEMA_SQL: &str = "\
CREATE TABLE IF NOT EXISTS vault_meta (\
  key TEXT PRIMARY KEY,\
  value BLOB NOT NULL\
);\
CREATE TABLE IF NOT EXISTS items (\
  id TEXT PRIMARY KEY,\
  category TEXT NOT NULL,\
  created_at INTEGER NOT NULL,\
  updated_at INTEGER NOT NULL,\
  icon_key TEXT\
);\
CREATE TABLE IF NOT EXISTS item_fields (\
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,\
  name TEXT NOT NULL,\
  ciphertext BLOB NOT NULL,\
  field_order INTEGER NOT NULL,\
  PRIMARY KEY (item_id, name)\
);\
CREATE TABLE IF NOT EXISTS note_shortcuts (\
  item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,\
  hotkey TEXT NOT NULL UNIQUE\
);\
CREATE TABLE IF NOT EXISTS extension_authorized_sites (\
  site_key TEXT PRIMARY KEY,\
  ciphertext BLOB NOT NULL,\
  created_at INTEGER NOT NULL\
);\
";

/// Open the vault DB at `path`, enable foreign keys, create tables if missing,
/// and verify the format version if the DB is already initialized.
///
/// The parent directory must exist; this function does not create it.
pub fn open(path: &Path) -> Result<Connection, DbError> {
    let conn = Connection::open(path)?;
    init_connection(&conn)?;
    Ok(conn)
}

/// Open an in-memory vault DB. Useful for unit tests; the schema is identical
/// to the on-disk version.
pub fn open_in_memory() -> Result<Connection, DbError> {
    let conn = Connection::open_in_memory()?;
    init_connection(&conn)?;
    Ok(conn)
}

fn init_connection(conn: &Connection) -> Result<(), DbError> {
    // Foreign keys must be ON so `ON DELETE CASCADE` drops item_fields when an
    // item is deleted.
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    conn.execute_batch(SCHEMA_SQL)?;
    ensure_extension_authorized_sites_schema(conn)?;
    ensure_favorite_column(conn)?;
    ensure_fmt_version(conn)?;
    Ok(())
}

/// Idempotent migration for the extension authorization cache table.
///
/// A previous implementation created `extension_authorized_sites` with
/// `(id, hostname_ciphertext, authorized_at)`. Those rows cannot be read by the
/// current HMAC-keyed/AAD-bound format, so only this extension cache table is
/// dropped and recreated when its shape is incompatible. Core vault tables are
/// never touched by this migration.
fn ensure_extension_authorized_sites_schema(conn: &Connection) -> Result<(), DbError> {
    let columns: Vec<String> = {
        let mut stmt =
            conn.prepare("SELECT name FROM pragma_table_info('extension_authorized_sites')")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let has_expected_schema = columns.iter().any(|c| c == "site_key")
        && columns.iter().any(|c| c == "ciphertext")
        && columns.iter().any(|c| c == "created_at");

    if !has_expected_schema {
        conn.execute_batch(
            "DROP TABLE IF EXISTS extension_authorized_sites;
             CREATE TABLE extension_authorized_sites (
               site_key TEXT PRIMARY KEY,
               ciphertext BLOB NOT NULL,
               created_at INTEGER NOT NULL
             );",
        )?;
    }

    Ok(())
}

/// Idempotent migration: add the `favorite` column to `items` if it is missing.
/// The column is additive, defaults to 0, and does NOT bump `FMT_VERSION`.
fn ensure_favorite_column(conn: &Connection) -> Result<(), DbError> {
    let has_fav: bool = conn
        .prepare("SELECT 1 FROM pragma_table_info('items') WHERE name='favorite'")?
        .exists([])?;
    if !has_fav {
        conn.execute(
            "ALTER TABLE items ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    Ok(())
}

/// If `vault_meta` already holds a `fmt_version`, verify it matches
/// [`FMT_VERSION`]. A fresh DB (no `fmt_version` yet) is allowed — the caller
/// initializes it via [`write_vault_meta`] during setup.
fn ensure_fmt_version(conn: &Connection) -> Result<(), DbError> {
    let existing: Option<i64> = conn
        .query_row(
            "SELECT value FROM vault_meta WHERE key = ?1",
            params![META_FMT_VERSION],
            |row| row.get(0),
        )
        .optional()?;
    match existing {
        None => Ok(()),
        Some(v) if v == FMT_VERSION as i64 => Ok(()),
        Some(v) => Err(DbError::UnsupportedFmtVersion {
            got: v as u32,
            want: FMT_VERSION,
        }),
    }
}

/// Current Unix timestamp in seconds. Used for `created_at` / `updated_at`.
fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Generate a random UUIDv4 string (lowercase, hyphenated) using [`OsRng`].
///
/// The vault uses UUIDv4 for item IDs so they are stable across export/import
/// without coordinating with an external authority. Also used by thecommand
/// layer (Unit 3) to mint `vault_meta.db_id` at setup.
pub fn gen_uuid_v4() -> String {
    let mut b = [0u8; 16];
    OsRng.fill_bytes(&mut b);
    b[6] = (b[6] & 0x0f) | 0x40; // version 4
    b[8] = (b[8] & 0x3f) | 0x80; // variant 10xx (RFC 4122)
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15],
    )
}

// ---------------------------------------------------------------------------
// vault_meta key-value put/get  (task 2.2)
// ---------------------------------------------------------------------------

/// Store a text value under `key` in `vault_meta` (upsert).
pub fn meta_put_text(conn: &Connection, key: &str, value: &str) -> Result<(), DbError> {
    conn.execute(
        "INSERT OR REPLACE INTO vault_meta (key, value) VALUES (?1, ?2)",
        params![key, value],
    )?;
    Ok(())
}

/// Store an integer value under `key` in `vault_meta` (upsert).
pub fn meta_put_i64(conn: &Connection, key: &str, value: i64) -> Result<(), DbError> {
    conn.execute(
        "INSERT OR REPLACE INTO vault_meta (key, value) VALUES (?1, ?2)",
        params![key, value],
    )?;
    Ok(())
}

/// Store a blob value under `key` in `vault_meta` (upsert).
pub fn meta_put_blob(conn: &Connection, key: &str, value: &[u8]) -> Result<(), DbError> {
    conn.execute(
        "INSERT OR REPLACE INTO vault_meta (key, value) VALUES (?1, ?2)",
        params![key, value],
    )?;
    Ok(())
}

/// Read a text value from `vault_meta`, or `None` if the key is absent.
pub fn meta_get_text(conn: &Connection, key: &str) -> Result<Option<String>, DbError> {
    conn.query_row(
        "SELECT value FROM vault_meta WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(DbError::from)
}

/// Read an integer value from `vault_meta`, or `None` if the key is absent.
pub fn meta_get_i64(conn: &Connection, key: &str) -> Result<Option<i64>, DbError> {
    conn.query_row(
        "SELECT value FROM vault_meta WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(DbError::from)
}

/// Read a blob value from `vault_meta`, or `None` if the key is absent.
pub fn meta_get_blob(conn: &Connection, key: &str) -> Result<Option<Vec<u8>>, DbError> {
    conn.query_row(
        "SELECT value FROM vault_meta WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(DbError::from)
}

/// All persisted vault metadata, read as a batch. Used at unlock to load
/// salts, params, wrapped DEKs, and session config.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultMeta {
    pub db_id: String,
    pub pw_salt: Vec<u8>,
    pub mnem_salt: Vec<u8>,
    pub argon2_m: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    pub pw_wrap: Vec<u8>,
    pub mnem_wrap: Vec<u8>,
    pub mnemonic_ack: bool,
    pub created_at: i64,
    pub fmt_version: u32,
    pub session_timeout_sec: u32,
    pub clipboard_clear_sec: u32,
    pub idle_lock_enabled: bool,
    pub quick_wrap: Vec<u8>,
    pub quick_salt: Vec<u8>,
}

/// Write the full [`VaultMeta`] batch atomically (single transaction).
///
/// Called once during `setup_vault`. Subsequent updates to individual keys
/// (e.g. session config) use [`meta_put_i64`] directly.
pub fn write_vault_meta(conn: &Connection, meta: &VaultMeta) -> Result<(), DbError> {
    let tx = conn.unchecked_transaction()?;
    meta_put_text(&tx, META_DB_ID, &meta.db_id)?;
    meta_put_blob(&tx, META_PW_SALT, &meta.pw_salt)?;
    meta_put_blob(&tx, META_MNEM_SALT, &meta.mnem_salt)?;
    meta_put_i64(&tx, META_ARGON2_M, meta.argon2_m as i64)?;
    meta_put_i64(&tx, META_ARGON2_T, meta.argon2_t as i64)?;
    meta_put_i64(&tx, META_ARGON2_P, meta.argon2_p as i64)?;
    meta_put_text(&tx, META_CIPHER, CIPHER_ID)?;
    meta_put_blob(&tx, META_PW_WRAP, &meta.pw_wrap)?;
    meta_put_blob(&tx, META_MNEM_WRAP, &meta.mnem_wrap)?;
    meta_put_i64(
        &tx,
        META_MNEMONIC_ACK,
        if meta.mnemonic_ack { 1 } else { 0 },
    )?;
    meta_put_i64(&tx, META_CREATED_AT, meta.created_at)?;
    meta_put_i64(&tx, META_FMT_VERSION, meta.fmt_version as i64)?;
    meta_put_i64(&tx, META_SESSION_TIMEOUT, meta.session_timeout_sec as i64)?;
    meta_put_i64(&tx, META_CLIPBOARD_CLEAR, meta.clipboard_clear_sec as i64)?;
    meta_put_i64(
        &tx,
        META_IDLE_LOCK_ENABLED,
        if meta.idle_lock_enabled { 1 } else { 0 },
    )?;
    meta_put_blob(&tx, META_QUICK_WRAP, &meta.quick_wrap)?;
    meta_put_blob(&tx, META_QUICK_SALT, &meta.quick_salt)?;
    tx.commit()?;
    Ok(())
}

/// Read the full [`VaultMeta`] batch. Returns [`DbError::VaultNotInitialized`]
/// if the required keys are missing (the DB has not been set up yet).
///
/// Session config keys default to [`DEFAULT_SESSION_TIMEOUT_SEC`] /
/// [`DEFAULT_CLIPBOARD_CLEAR_SEC`] when absent, so older vaults that predate
/// session config still load.
pub fn read_vault_meta(conn: &Connection) -> Result<VaultMeta, DbError> {
    let db_id = meta_get_text(conn, META_DB_ID)?.ok_or(DbError::VaultNotInitialized)?;
    let pw_salt = meta_get_blob(conn, META_PW_SALT)?.ok_or(DbError::VaultNotInitialized)?;
    let mnem_salt = meta_get_blob(conn, META_MNEM_SALT)?.unwrap_or_default();
    let argon2_m = meta_get_i64(conn, META_ARGON2_M)?.ok_or(DbError::VaultNotInitialized)? as u32;
    let argon2_t = meta_get_i64(conn, META_ARGON2_T)?.ok_or(DbError::VaultNotInitialized)? as u32;
    let argon2_p = meta_get_i64(conn, META_ARGON2_P)?.ok_or(DbError::VaultNotInitialized)? as u32;
    let pw_wrap = meta_get_blob(conn, META_PW_WRAP)?.ok_or(DbError::VaultNotInitialized)?;
    let mnem_wrap = meta_get_blob(conn, META_MNEM_WRAP)?.unwrap_or_default();
    let mnemonic_ack = meta_get_i64(conn, META_MNEMONIC_ACK)?.unwrap_or(0) != 0;
    let created_at = meta_get_i64(conn, META_CREATED_AT)?.ok_or(DbError::VaultNotInitialized)?;
    let fmt_version =
        meta_get_i64(conn, META_FMT_VERSION)?.ok_or(DbError::VaultNotInitialized)? as u32;
    let session_timeout_sec = meta_get_i64(conn, META_SESSION_TIMEOUT)?
        .map(|v| v as u32)
        .unwrap_or(DEFAULT_SESSION_TIMEOUT_SEC);
    let clipboard_clear_sec = meta_get_i64(conn, META_CLIPBOARD_CLEAR)?
        .map(|v| v as u32)
        .unwrap_or(DEFAULT_CLIPBOARD_CLEAR_SEC);
    let idle_lock_enabled = meta_get_i64(conn, META_IDLE_LOCK_ENABLED)?
        .map(|v| v != 0)
        .unwrap_or(DEFAULT_IDLE_LOCK_ENABLED);
    let quick_wrap = meta_get_blob(conn, META_QUICK_WRAP)?.unwrap_or_default();
    let quick_salt = meta_get_blob(conn, META_QUICK_SALT)?.unwrap_or_default();

    Ok(VaultMeta {
        db_id,
        pw_salt,
        mnem_salt,
        argon2_m,
        argon2_t,
        argon2_p,
        pw_wrap,
        mnem_wrap,
        mnemonic_ack,
        created_at,
        fmt_version,
        session_timeout_sec,
        clipboard_clear_sec,
        idle_lock_enabled,
        quick_wrap,
        quick_salt,
    })
}

pub fn update_quick_unlock_config(
    conn: &Connection,
    quick_wrap: Option<&[u8]>,
    quick_salt: Option<&[u8]>,
) -> Result<(), DbError> {
    meta_put_blob(conn, META_QUICK_WRAP, quick_wrap.unwrap_or(&[]))?;
    meta_put_blob(conn, META_QUICK_SALT, quick_salt.unwrap_or(&[]))?;
    Ok(())
}

/// Update session config keys individually. `None` fields are left unchanged.
///
/// Used by the `set_session_config` command (Unit 3).
pub fn update_session_config(
    conn: &Connection,
    timeout_sec: Option<u32>,
    clipboard_clear_sec: Option<u32>,
    idle_lock_enabled: Option<bool>,
) -> Result<(), DbError> {
    if let Some(t) = timeout_sec {
        meta_put_i64(conn, META_SESSION_TIMEOUT, t as i64)?;
    }
    if let Some(c) = clipboard_clear_sec {
        meta_put_i64(conn, META_CLIPBOARD_CLEAR, c as i64)?;
    }
    if let Some(enabled) = idle_lock_enabled {
        meta_put_i64(conn, META_IDLE_LOCK_ENABLED, if enabled { 1 } else { 0 })?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Per-field CRUD  (task 2.3)
// ---------------------------------------------------------------------------

/// Plaintext item metadata plus the decrypted title (decrypted in session for
/// list/search display). Non-title field values are NOT included here.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ItemMeta {
    pub id: String,
    pub category: String,
    /// Decrypted title. Empty string if the item has no `title` field row.
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub icon_key: Option<String>,
    /// Favorited items float to the top of their category.
    pub favorite: bool,
}

/// Full item detail: metadata plus every field decrypted, ordered by
/// `field_order`. Returned by [`get_item`] when the session is unlocked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ItemDetail {
    pub id: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub icon_key: Option<String>,
    /// `(field_name, decrypted_value)` ordered by `field_order`.
    pub fields: Vec<(String, String)>,
}

/// Build the AAD for a per-field ciphertext: `vault::field::<item>::<field>`.
fn field_aad(item_id: &str, field_name: &str) -> Vec<u8> {
    let mut aad = Vec::with_capacity(FIELD_AAD_PREFIX.len() + item_id.len() + 1 + field_name.len());
    aad.extend_from_slice(FIELD_AAD_PREFIX);
    aad.extend_from_slice(item_id.as_bytes());
    aad.push(b':');
    aad.push(b':');
    aad.extend_from_slice(field_name.as_bytes());
    aad
}

/// Validate that `category` is one of the three fixed categories.
fn validate_category(category: &str) -> Result<(), DbError> {
    match category {
        CATEGORY_LOGIN | CATEGORY_CARD | CATEGORY_NOTE => Ok(()),
        other => Err(DbError::InvalidCategory {
            got: other.to_string(),
        }),
    }
}

/// Create a new item with per-field encrypted values.
///
/// `fields` is a slice of `(name, plaintext_value)` pairs. Each value is
/// sealed with [`crypto::seal`] under `dek` with AAD bound to
/// `(item_id, field_name)`. `field_order` follows the slice index.
///
/// Returns the generated UUIDv4 item ID.
pub fn create_item(
    conn: &Connection,
    dek: &[u8],
    category: &str,
    fields: &[(String, String)],
    icon_key: Option<&str>,
) -> Result<String, DbError> {
    validate_category(category)?;
    for (name, _) in fields {
        if name.is_empty() {
            return Err(DbError::EmptyFieldName);
        }
    }
    let id = gen_uuid_v4();
    let now = now_secs();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO items (id, category, created_at, updated_at, icon_key) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, category, now, now, icon_key],
    )?;
    for (order, (name, value)) in fields.iter().enumerate() {
        let aad = field_aad(&id, name);
        let blob = crypto::seal(dek, value.as_bytes(), &aad)?;
        tx.execute(
            "INSERT INTO item_fields (item_id, name, ciphertext, field_order) \
             VALUES (?1, ?2, ?3, ?4)",
            params![id, name, blob, order as i64],
        )?;
    }
    tx.commit()?;
    Ok(id)
}

/// Partially update an item's fields. Only the supplied fields are upserted;
/// other fields keep their existing ciphertext. `updated_at` is bumped.
///
/// Confirmation/delete is handled at the command layer, not here.
pub fn update_item(
    conn: &Connection,
    dek: &[u8],
    id: &str,
    fields: &[(String, String)],
) -> Result<(), DbError> {
    let exists: Option<i64> = conn
        .query_row("SELECT 1 FROM items WHERE id = ?1", params![id], |row| {
            row.get(0)
        })
        .optional()?;
    if exists.is_none() {
        return Err(DbError::ItemNotFound { id: id.to_string() });
    }
    for (name, _) in fields {
        if name.is_empty() {
            return Err(DbError::EmptyFieldName);
        }
    }
    let now = now_secs();
    let tx = conn.unchecked_transaction()?;
    for (order, (name, value)) in fields.iter().enumerate() {
        let aad = field_aad(id, name);
        let blob = crypto::seal(dek, value.as_bytes(), &aad)?;
        tx.execute(
            "INSERT OR REPLACE INTO item_fields \
             (item_id, name, ciphertext, field_order) VALUES (?1, ?2, ?3, ?4)",
            params![id, name, blob, order as i64],
        )?;
    }
    tx.execute(
        "UPDATE items SET updated_at = ?1 WHERE id = ?2",
        params![now, id],
    )?;
    tx.commit()?;
    Ok(())
}

/// Delete an item and (via `ON DELETE CASCADE`) all of its encrypted fields.
///
/// Returns [`DbError::ItemNotFound`] if `id` does not exist. Confirmation is
/// handled at the command layer.
pub fn delete_item(conn: &Connection, id: &str) -> Result<(), DbError> {
    let affected = conn.execute("DELETE FROM items WHERE id = ?1", params![id])?;
    if affected == 0 {
        return Err(DbError::ItemNotFound { id: id.to_string() });
    }
    Ok(())
}

/// Toggle the `favorite` flag for an item.
///
/// Returns [`DbError::ItemNotFound`] if `id` does not exist. The operation is
/// idempotent (setting to the current value is a no-op but succeeds).
pub fn set_favorite(conn: &Connection, id: &str, favorite: bool) -> Result<(), DbError> {
    let flag = if favorite { 1 } else { 0 };
    let affected = conn.execute(
        "UPDATE items SET favorite = ?1 WHERE id = ?2",
        params![flag, id],
    )?;
    if affected == 0 {
        return Err(DbError::ItemNotFound { id: id.to_string() });
    }
    Ok(())
}

/// Assign or replace a plaintext hotkey binding for a note item.
///
/// SQLite's `UNIQUE(hotkey)` constraint is the conflict-validation source of
/// truth. Rebinding the same item updates its hotkey, while assigning a hotkey
/// already used by another item returns [`DbError::ShortcutConflict`].
///
/// Only items that are notes AND favorited/pinned are eligible for shortcuts.
/// Returns the item's metadata as plaintext (no DEK needed); note content
/// remains encrypted and is never leaked through the shortcut system.
pub fn set_note_shortcut(conn: &Connection, item_id: &str, hotkey: &str) -> Result<(), DbError> {
    // Validate eligibility: category must be "note" and favorite must be true.
    let eligible = conn.query_row(
        "SELECT category, favorite FROM items WHERE id = ?1",
        params![item_id],
        |row| Ok::<(String, bool), rusqlite::Error>((row.get(0)?, row.get::<_, i64>(1)? != 0)),
    );
    match eligible {
        Ok((category, favorite)) => {
            if category != CATEGORY_NOTE || !favorite {
                return Err(DbError::NotEligibleForShortcut {
                    id: item_id.to_string(),
                });
            }
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            return Err(DbError::ItemNotFound {
                id: item_id.to_string(),
            });
        }
        Err(e) => return Err(DbError::Sqlite(e)),
    }

    let result = conn.execute(
        "INSERT INTO note_shortcuts (item_id, hotkey) VALUES (?1, ?2) \
         ON CONFLICT(item_id) DO UPDATE SET hotkey = excluded.hotkey",
        params![item_id, hotkey],
    );
    match result {
        Ok(_) => Ok(()),
        Err(rusqlite::Error::SqliteFailure(err, Some(msg)))
            if err.code == rusqlite::ErrorCode::ConstraintViolation
                && msg.contains("note_shortcuts.hotkey") =>
        {
            Err(DbError::ShortcutConflict {
                hotkey: hotkey.to_string(),
            })
        }
        Err(e) => Err(DbError::Sqlite(e)),
    }
}

/// Remove a note shortcut binding if present. Missing bindings are a no-op.
pub fn clear_note_shortcut(conn: &Connection, item_id: &str) -> Result<(), DbError> {
    conn.execute(
        "DELETE FROM note_shortcuts WHERE item_id = ?1",
        params![item_id],
    )?;
    Ok(())
}

/// Plaintext shortcut binding metadata. This intentionally contains only the
/// item id and hotkey string; encrypted note content is never read for routing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NoteShortcutBinding {
    pub item_id: String,
    pub hotkey: String,
}

/// Return the current hotkey binding for an item, if one exists.
pub fn get_note_shortcut(conn: &Connection, item_id: &str) -> Result<Option<String>, DbError> {
    conn.query_row(
        "SELECT hotkey FROM note_shortcuts WHERE item_id = ?1",
        params![item_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(DbError::from)
}

/// List all persisted note shortcut bindings for startup OS registration.
pub fn list_note_shortcuts(conn: &Connection) -> Result<Vec<NoteShortcutBinding>, DbError> {
    let mut stmt = conn.prepare("SELECT item_id, hotkey FROM note_shortcuts ORDER BY item_id")?;
    let rows = stmt.query_map([], |row| {
        Ok(NoteShortcutBinding {
            item_id: row.get(0)?,
            hotkey: row.get(1)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
}

/// Decrypt the `title` field for one item. Returns an empty string if the
/// item has no `title` row. Used by [`list_items`] and [`search_items`].
fn decrypt_title(conn: &Connection, dek: &[u8], item_id: &str) -> Result<String, DbError> {
    let blob: Option<Vec<u8>> = conn
        .query_row(
            "SELECT ciphertext FROM item_fields WHERE item_id = ?1 AND name = 'title'",
            params![item_id],
            |row| row.get(0),
        )
        .optional()?;
    match blob {
        Some(b) => {
            let aad = field_aad(item_id, "title");
            let pt = crypto::open(dek, &b, &aad)?;
            Ok(String::from_utf8(pt).unwrap_or_default())
        }
        None => Ok(String::new()),
    }
}

/// Card-number fragments the list view may show without exposing the PAN:
/// the BIN (first 6 digits, brand icon) and the last 4 digits (masked label).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CardListDigits {
    pub first6: Option<String>,
    pub last4: Option<String>,
}

/// Decrypt the card "number" field once and return only its first 6 and last
/// 4 digits (non-digit characters such as spaces are ignored).
///
/// Each part is `None` when the item has no `number` field row, the number has
/// fewer digits than that part needs, or decrypt fails. The caller should only
/// invoke this for `category = "card"` items.
pub fn decrypt_card_list_digits(
    conn: &Connection,
    dek: &[u8],
    item_id: &str,
) -> Result<CardListDigits, DbError> {
    let blob: Option<Vec<u8>> = conn
        .query_row(
            "SELECT ciphertext FROM item_fields WHERE item_id = ?1 AND name = 'number'",
            params![item_id],
            |row| row.get(0),
        )
        .optional()?;
    match blob {
        Some(b) => {
            let aad = field_aad(item_id, "number");
            match crypto::open(dek, &b, &aad) {
                Ok(pt) => {
                    let s = String::from_utf8(pt).unwrap_or_default();
                    let digits: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
                    Ok(CardListDigits {
                        first6: (digits.len() >= 6).then(|| digits[..6].to_string()),
                        last4: (digits.len() >= 4).then(|| digits[digits.len() - 4..].to_string()),
                    })
                }
                Err(_) => Ok(CardListDigits::default()),
            }
        }
        None => Ok(CardListDigits::default()),
    }
}

/// List items in a category with the title decrypted in session.
///
/// Returns IDs, category, decrypted title, timestamps, and icon_key. Non-title
/// sensitive fields are NOT decrypted here — use [`get_item`] for full detail.
///
/// Sort order is deterministic across platforms and independent of `updated_at`:
/// 1. Favorited items first (descending — `favorite` is `0`/`1`).
/// 2. Within each group, items are ordered by case-insensitive title ascending.
/// 3. Items with identical lower-cased titles fall back to the UUID `id` so the
///    order is stable when titles are empty or collide.
///
/// Titles are encrypted at rest, so the secondary sort is applied in Rust after
/// decryption rather than in SQL.
pub fn list_items(conn: &Connection, dek: &[u8], category: &str) -> Result<Vec<ItemMeta>, DbError> {
    validate_category(category)?;
    let mut stmt = conn.prepare(
        "SELECT id, category, created_at, updated_at, icon_key, favorite \
         FROM items WHERE category = ?1 ORDER BY favorite DESC",
    )?;
    let rows = stmt.query_map(params![category], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, Option<String>>(4)?,
            row.get::<_, i64>(5)? != 0,
        ))
    })?;
    let mut items = Vec::new();
    for row in rows {
        let (id, cat, created, updated, icon, favorite) = row?;
        let title = decrypt_title(conn, dek, &id)?;
        items.push(ItemMeta {
            id,
            category: cat,
            title,
            created_at: created,
            updated_at: updated,
            icon_key: icon,
            favorite,
        });
    }
    items.sort_by(|a, b| {
        // Favorites first (descending — `true` before `false`).
        b.favorite
            .cmp(&a.favorite)
            // Case-insensitive title; byte order is locale-independent and
            // matches the user-visible ASCII ordering for the MVP's titles.
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
            // Stable tie-breaker on the UUID so equal-titled items keep a
            // deterministic order across runs.
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(items)
}

/// Fetch one item with all fields decrypted, ordered by `field_order`.
pub fn get_item(conn: &Connection, dek: &[u8], id: &str) -> Result<ItemDetail, DbError> {
    let row: Option<(String, String, i64, i64, Option<String>)> = conn
        .query_row(
            "SELECT id, category, created_at, updated_at, icon_key \
             FROM items WHERE id = ?1",
            params![id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .optional()?;
    let (id, category, created_at, updated_at, icon_key) =
        row.ok_or(DbError::ItemNotFound { id: id.to_string() })?;

    let mut stmt = conn.prepare(
        "SELECT name, ciphertext FROM item_fields \
         WHERE item_id = ?1 ORDER BY field_order",
    )?;
    let rows = stmt.query_map(params![id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
    })?;
    let mut fields = Vec::new();
    for row in rows {
        let (name, blob) = row?;
        let aad = field_aad(&id, &name);
        let pt = crypto::open(dek, &blob, &aad)?;
        let value = String::from_utf8(pt).unwrap_or_default();
        fields.push((name, value));
    }
    Ok(ItemDetail {
        id,
        category,
        created_at,
        updated_at,
        icon_key,
        fields,
    })
}

/// Search items by title within a category. Titles are decrypted in memory
/// during the session; the match is a case-insensitive substring check. Only
/// the `title` field is searched — non-title sensitive fields are never
/// decrypted for search.
pub fn search_items(
    conn: &Connection,
    dek: &[u8],
    category: &str,
    query: &str,
) -> Result<Vec<ItemMeta>, DbError> {
    let items = list_items(conn, dek, category)?;
    let q = query.to_ascii_lowercase();
    Ok(items
        .into_iter()
        .filter(|item| item.title.to_ascii_lowercase().contains(&q))
        .collect())
}

// ---------------------------------------------------------------------------
// Raw item access — pre-decrypt export/import helpers  (task 4.5 — Unit 4)
// ---------------------------------------------------------------------------

/// One item paired with its raw (still-encrypted) per-field blobs, exactly as
/// they sit on disk. Used by the `.vault` export flow (task 4.3) which ships
/// the per-field ciphertext verbatim into the envelope — the in-app DEK never
/// leaves the device, so the field ciphertext must stay sealed under the
/// original DEK for the imported vault to decrypt it back.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RawField {
    pub name: String,
    /// `nonce || ciphertext || tag` blob produced by [`crypto::seal`].
    pub ciphertext: Vec<u8>,
    pub field_order: i32,
}

/// One raw item (no decryption performed) for the export payload. The `id`,
/// `category`, timestamps, and `icon_key` are plaintext metadata; the `fields`
/// carry their sealed ciphertext blobs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RawItem {
    pub id: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub icon_key: Option<String>,
    pub favorite: bool,
    pub fields: Vec<RawField>,
}

/// List every item across all three fixed categories together with the raw
/// per-field ciphertext blobs, ordered by `created_at` then `field_order`.
/// Decrypts nothing — no DEK is taken.
pub fn list_all_items_raw(conn: &Connection) -> Result<Vec<RawItem>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, category, created_at, updated_at, icon_key, favorite \
         FROM items ORDER BY created_at, id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, Option<String>>(4)?,
            row.get::<_, i64>(5)? != 0,
        ))
    })?;
    let mut out = Vec::new();
    for r in rows {
        let (id, category, created_at, updated_at, icon_key, favorite) = r?;
        // Load this item's raw field rows ordered by field_order.
        let mut fstmt = conn.prepare(
            "SELECT name, ciphertext, field_order \
             FROM item_fields WHERE item_id = ?1 ORDER BY field_order, name",
        )?;
        let fields = fstmt
            .query_map(params![id], |row| {
                Ok(RawField {
                    name: row.get(0)?,
                    ciphertext: row.get(1)?,
                    field_order: row.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        out.push(RawItem {
            id,
            category,
            created_at,
            updated_at,
            icon_key,
            favorite,
            fields,
        });
    }
    Ok(out)
}

/// Insert one item with pre-encrypted field blobs — the import flow's DB
/// writer. The DEK that sealed `fields` is the SAME one wrapped in the
/// `pw_wrap` carried in the `.vault` payload, so the imported ciphertext
/// decrypts correctly under the imported DEK. Legacy mnemonic wraps are not a
/// recovery path and are ignored before this layer writes metadata.
///
/// Unlike [`create_item`], this accepts a caller-chosen `id`, copies
/// `created_at`/`updated_at` verbatim, and writes ciphertext blobs as-is
/// (no re-seal, no DEK needed here). The foreign-key cascade from `items` to
/// `item_fields` is enforced by the schema.
pub fn import_item_raw(conn: &Connection, item: &RawItem) -> Result<(), DbError> {
    validate_category(&item.category)?;
    let tx = conn.unchecked_transaction()?;
    let favorite_flag = if item.favorite { 1 } else { 0 };
    let affected = tx.execute(
        "INSERT INTO items (id, category, created_at, updated_at, icon_key, favorite) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            item.id,
            item.category,
            item.created_at,
            item.updated_at,
            item.icon_key,
            favorite_flag,
        ],
    )?;
    if affected == 0 {
        return Err(DbError::ItemNotFound {
            id: item.id.clone(),
        });
    }
    for f in &item.fields {
        if f.name.is_empty() {
            return Err(DbError::EmptyFieldName);
        }
        tx.execute(
            "INSERT INTO item_fields (item_id, name, ciphertext, field_order) \
             VALUES (?1, ?2, ?3, ?4)",
            params![item.id, f.name, f.ciphertext, f.field_order],
        )?;
    }
    tx.commit()?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Backup registry  (task 2.4)
// ---------------------------------------------------------------------------

/// One vault slot (active or backup): the DB file path and the vault's
/// `db_id`, so a slot can be identified without opening the DB.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Slot {
    pub path: PathBuf,
    pub db_id: String,
}

/// The backup registry persisted as `registry.json` alongside the DB files.
///
/// `active` is `None` only in the transient window after
/// [`demote_current_to_backup`] and before the caller writes the new active
/// vault (e.g. during import). `backup` is `None` when no backup exists.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Registry {
    pub active: Option<Slot>,
    pub backup: Option<Slot>,
}

/// Path of the registry file inside `dir`.
pub fn registry_path(dir: &Path) -> PathBuf {
    dir.join("registry.json")
}

/// Read the registry from `dir`. If `registry.json` does not exist, returns an
/// empty registry (both slots `None`).
pub fn read_registry(dir: &Path) -> Result<Registry, DbError> {
    let path = registry_path(dir);
    if !path.exists() {
        return Ok(Registry {
            active: None,
            backup: None,
        });
    }
    let data = std::fs::read(&path)?;
    let reg: Registry = serde_json::from_slice(&data)?;
    Ok(reg)
}

/// Write the registry to `dir/registry.json` (pretty-printed for diffability).
pub fn write_registry(dir: &Path, reg: &Registry) -> Result<(), DbError> {
    let path = registry_path(dir);
    let data = serde_json::to_vec_pretty(reg)?;
    std::fs::write(&path, data)?;
    Ok(())
}

/// Return `true` if a backup slot is present in the registry.
pub fn backup_exists(dir: &Path) -> Result<bool, DbError> {
    Ok(read_registry(dir)?.backup.is_some())
}

/// Set the active slot. Used by the import flow after
/// [`demote_current_to_backup`] to record the newly imported active vault.
pub fn set_active(dir: &Path, path: PathBuf, db_id: String) -> Result<Registry, DbError> {
    let mut reg = read_registry(dir)?;
    reg.active = Some(Slot { path, db_id });
    write_registry(dir, &reg)?;
    Ok(reg)
}

// ---------------------------------------------------------------------------
// Backup demote / switch  (task 2.5)
// ---------------------------------------------------------------------------

/// Canonical active/backup filenames inside a vault directory. The command
/// layer (Unit 3/4) uses these to construct slot paths; the registry stores
/// the resolved absolute paths.
pub const ACTIVE_FILE: &str = "active.db";
pub const BACKUP_FILE: &str = "backup.db";

/// Demote the current active vault to the backup slot, enforcing the
/// one-backup-max invariant.
///
/// Steps:
/// 1. If a backup file already exists, **discard** it (delete the file) — the
///    new demote replaces the prior backup.
/// 2. Move `active.db` → `backup.db`.
/// 3. Update the registry: `backup` = old active, `active` = `None`. The
///    caller writes the new active (e.g. the imported vault) and calls
///    [`set_active`].
///
/// Returns the updated registry.
pub fn demote_current_to_backup(dir: &Path) -> Result<Registry, DbError> {
    let mut reg = read_registry(dir)?;
    let active = reg.active.clone().ok_or(DbError::NoActiveVault)?;
    let backup_path = dir.join(BACKUP_FILE);

    // 1. Discard any existing backup (one-backup-max).
    if backup_path.exists() {
        std::fs::remove_file(&backup_path)?;
    }

    // 2. Move active → backup.
    if !active.path.exists() {
        return Err(DbError::NoActiveVault);
    }
    std::fs::rename(&active.path, &backup_path)?;

    // 3. Update registry.
    reg.backup = Some(Slot {
        path: backup_path,
        db_id: active.db_id,
    });
    reg.active = None;
    write_registry(dir, &reg)?;
    Ok(reg)
}

/// Switch the active and backup vaults (swap), enforcing the one-backup-max
/// invariant.
///
/// Steps:
/// 1. Require both an active and a backup slot (error if no backup).
/// 2. Atomically swap the files via a temp rename:
///    `active → tmp`, `backup → active`, `tmp → backup`.
/// 3. Swap the registry entries: old backup becomes active, old active becomes
///    backup.
///
/// Returns the updated registry.
pub fn switch_to_backup(dir: &Path) -> Result<Registry, DbError> {
    let mut reg = read_registry(dir)?;
    let active = reg.active.clone().ok_or(DbError::NoActiveVault)?;
    let backup = reg.backup.clone().ok_or(DbError::NoBackupVault)?;

    let active_path = active.path.clone();
    let backup_path = backup.path.clone();
    let tmp_path = dir.join("active.db.swap-tmp");

    if !active_path.exists() || !backup_path.exists() {
        return Err(DbError::NoBackupVault);
    }

    // Atomic swap via temp file (same directory => same volume => rename is
    // atomic on both Windows and Unix).
    std::fs::rename(&active_path, &tmp_path)?;
    std::fs::rename(&backup_path, &active_path)?;
    std::fs::rename(&tmp_path, &backup_path)?;

    // Swap registry entries: old backup is now active, old active is now backup.
    reg.active = Some(Slot {
        path: active_path,
        db_id: backup.db_id,
    });
    reg.backup = Some(Slot {
        path: backup_path,
        db_id: active.db_id,
    });
    write_registry(dir, &reg)?;
    Ok(reg)
}

// ===========================================================================
// Slice D: search_by_hostname + get_login_fields
// ===========================================================================

/// A login item match returned by [`search_by_hostname`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoginSuggestion {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
    pub accounts: Vec<LoginAccountSummary>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoginAccountsBlob {
    pub version: u8,
    pub accounts: Vec<LoginSecondaryAccount>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoginSecondaryAccount {
    pub id: String,
    pub username: String,
    pub password: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoginAccountSummary {
    pub account_id: String,
    pub username: String,
    pub is_primary: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalizedLoginUrl {
    pub scheme: Option<String>,
    pub host: String,
    pub path: String,
}

/// Normalize a page/login URL into lowercase host + normalized path. Query
/// strings and fragments are ignored. A root or host-only saved URL is treated
/// as intentionally host-wide; non-root saved paths match only the same path or
/// safe descendant paths with a segment boundary.
pub fn normalize_login_url(input: &str) -> Option<NormalizedLoginUrl> {
    let mut s = input.trim();
    if s.is_empty() {
        return None;
    }
    let mut scheme = None;
    if let Some(rest) = s.strip_prefix("http://") {
        scheme = Some("http");
        s = rest;
    } else if let Some(rest) = s.strip_prefix("https://") {
        scheme = Some("https");
        s = rest;
    } else if let Some(rest) = s.strip_prefix("//") {
        s = rest;
    }

    let without_fragment = s.split('#').next().unwrap_or(s);
    let without_query = without_fragment
        .split('?')
        .next()
        .unwrap_or(without_fragment);
    let (host_port, raw_path) = match without_query.split_once('/') {
        Some((h, p)) => (h, format!("/{p}")),
        None => (without_query, "/".to_string()),
    };
    let host = normalize_host_port(host_port, scheme);
    if host.is_empty() {
        return None;
    }
    let path = normalize_path(&raw_path);
    Some(NormalizedLoginUrl {
        scheme: scheme.map(str::to_string),
        host,
        path,
    })
}

fn normalize_host_port(host_port: &str, scheme: Option<&str>) -> String {
    let host_port = host_port.trim();
    let colon_count = host_port.chars().filter(|c| *c == ':').count();
    if colon_count == 1 {
        let (host, port) = host_port.split_once(':').unwrap_or((host_port, ""));
        let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
        let port = port.trim();
        if port.is_empty()
            || matches!(
                (scheme, port),
                (Some("http"), "80") | (Some("https"), "443")
            )
        {
            return host;
        }
        return format!("{host}:{port}");
    }

    host_port.trim_end_matches('.').to_ascii_lowercase()
}

pub fn extract_hostname(url: &str) -> String {
    normalize_login_url(url).map(|u| u.host).unwrap_or_default()
}

fn normalize_path(path: &str) -> String {
    let mut path = if path.is_empty() { "/" } else { path };
    if !path.starts_with('/') {
        path = "/";
    }
    let mut out = path.to_string();
    while out.len() > 1 && out.ends_with('/') {
        out.pop();
    }
    out
}

pub fn login_url_matches(saved_url: &str, current_url: &str) -> bool {
    let Some(saved) = normalize_login_url(saved_url) else {
        return false;
    };
    let Some(current) = normalize_login_url(current_url) else {
        return false;
    };
    scheme_matches(saved.scheme.as_deref(), current.scheme.as_deref())
        && saved.host == current.host
        && path_matches(&saved.path, &current.path)
}

fn scheme_matches(saved_scheme: Option<&str>, current_scheme: Option<&str>) -> bool {
    match (saved_scheme, current_scheme) {
        (Some(saved), Some(current)) => saved == current,
        _ => true,
    }
}

fn path_matches(saved_path: &str, current_path: &str) -> bool {
    if saved_path == "/" {
        return true;
    }
    if saved_path == current_path {
        return true;
    }
    current_path
        .strip_prefix(saved_path)
        .is_some_and(|rest| rest.starts_with('/'))
}

pub fn extension_site_key(dek: &[u8], hostname: &str) -> Result<String, DbError> {
    let host = hostname.trim().trim_end_matches('.').to_ascii_lowercase();
    let mut mac = Hmac::<Sha256>::new_from_slice(dek).map_err(|_| {
        DbError::Crypto(crate::crypto::CryptoError::InvalidKeyLen {
            expected: crate::crypto::DEK_LEN,
            got: dek.len(),
        })
    })?;
    mac.update(EXT_AUTH_KEY_CONTEXT);
    mac.update(host.as_bytes());
    let bytes = mac.finalize().into_bytes();
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn persist_extension_authorization(
    conn: &Connection,
    dek: &[u8],
    hostname: &str,
) -> Result<(), DbError> {
    let host = hostname.trim().trim_end_matches('.').to_ascii_lowercase();
    let site_key = extension_site_key(dek, &host)?;
    let ciphertext = crypto::seal(dek, host.as_bytes(), EXT_AUTH_AAD)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    conn.execute(
        "INSERT INTO extension_authorized_sites (site_key, ciphertext, created_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(site_key) DO UPDATE SET ciphertext = excluded.ciphertext",
        params![site_key, ciphertext, now],
    )?;
    Ok(())
}

pub fn hydrate_extension_authorizations(
    conn: &Connection,
    dek: &[u8],
) -> Result<Vec<String>, DbError> {
    let mut stmt = conn.prepare("SELECT ciphertext FROM extension_authorized_sites")?;
    let rows = stmt.query_map([], |row| row.get::<_, Vec<u8>>(0))?;
    let mut hosts = Vec::new();
    for row in rows {
        let ciphertext = row?;
        let plaintext = crypto::open(dek, &ciphertext, EXT_AUTH_AAD)?;
        if let Ok(host) = String::from_utf8(plaintext) {
            let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
            if !host.is_empty() {
                hosts.push(host);
            }
        }
    }
    Ok(hosts)
}

pub fn revoke_extension_authorization(
    conn: &Connection,
    dek: &[u8],
    hostname: &str,
) -> Result<bool, DbError> {
    let site_key = extension_site_key(dek, hostname)?;
    Ok(conn.execute(
        "DELETE FROM extension_authorized_sites WHERE site_key = ?1",
        params![site_key],
    )? > 0)
}

pub fn login_item_matches_url(
    conn: &Connection,
    dek: &[u8],
    item_id: &str,
    current_url: &str,
) -> Result<bool, DbError> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM items WHERE id = ?1 AND category = ?2",
            params![item_id, CATEGORY_LOGIN],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(DbError::ItemNotFound {
            id: item_id.to_string(),
        });
    }

    let Some(saved_url) = decrypt_field(conn, dek, item_id, "url")? else {
        return Ok(false);
    };
    Ok(login_url_matches(&saved_url, current_url))
}

/// Decrypt one named field from an item, returning `None` if the field row
/// does not exist (the item doesn't have that field).
fn decrypt_field(
    conn: &Connection,
    dek: &[u8],
    item_id: &str,
    field_name: &str,
) -> Result<Option<String>, DbError> {
    let blob: Option<Vec<u8>> = conn
        .query_row(
            "SELECT ciphertext FROM item_fields WHERE item_id = ?1 AND name = ?2",
            params![item_id, field_name],
            |row| row.get(0),
        )
        .optional()?;
    match blob {
        Some(b) => {
            let aad = field_aad(item_id, field_name);
            let pt = crypto::open(dek, &b, &aad)?;
            Ok(Some(String::from_utf8(pt).unwrap_or_default()))
        }
        None => Ok(None),
    }
}

fn invalid_login_accounts(reason: impl Into<String>) -> DbError {
    DbError::InvalidLoginAccounts {
        reason: reason.into(),
    }
}

pub fn validate_login_accounts_blob(blob: &LoginAccountsBlob) -> Result<(), DbError> {
    if blob.version != LOGIN_ACCOUNTS_PAYLOAD_VERSION {
        return Err(invalid_login_accounts(format!(
            "unsupported accounts version {}",
            blob.version
        )));
    }
    let mut ids = HashSet::new();
    for account in &blob.accounts {
        if account.id.trim().is_empty() {
            return Err(invalid_login_accounts("secondary account id is required"));
        }
        if account.id == PRIMARY_ACCOUNT_ID {
            return Err(invalid_login_accounts(
                "primary is reserved and cannot be a secondary account id",
            ));
        }
        if account.username.trim().is_empty() {
            return Err(invalid_login_accounts(
                "secondary account username is required",
            ));
        }
        if account.password.trim().is_empty() {
            return Err(invalid_login_accounts(
                "secondary account password is required",
            ));
        }
        if !ids.insert(account.id.clone()) {
            return Err(invalid_login_accounts(format!(
                "duplicate secondary account id {}",
                account.id
            )));
        }
    }
    Ok(())
}

pub fn parse_login_accounts_json(
    raw: Option<String>,
) -> Result<Vec<LoginSecondaryAccount>, DbError> {
    let Some(raw) = raw else {
        return Ok(Vec::new());
    };
    if raw.trim().is_empty() {
        return Ok(Vec::new());
    }
    let blob: LoginAccountsBlob = serde_json::from_str(&raw).map_err(|e| {
        invalid_login_accounts(format!("accounts must be a versioned JSON object: {e}"))
    })?;
    validate_login_accounts_blob(&blob)?;
    Ok(blob.accounts)
}

pub fn serialize_login_accounts_blob(
    accounts: Vec<LoginSecondaryAccount>,
) -> Result<String, DbError> {
    let blob = LoginAccountsBlob {
        version: LOGIN_ACCOUNTS_PAYLOAD_VERSION,
        accounts,
    };
    validate_login_accounts_blob(&blob)?;
    serde_json::to_string(&blob).map_err(DbError::from)
}

pub fn build_login_account_summaries(
    conn: &Connection,
    dek: &[u8],
    item_id: &str,
) -> Result<Vec<LoginAccountSummary>, DbError> {
    let primary_username = decrypt_field(conn, dek, item_id, "username")?.unwrap_or_default();
    let mut summaries = vec![LoginAccountSummary {
        account_id: PRIMARY_ACCOUNT_ID.to_string(),
        username: primary_username,
        is_primary: true,
    }];
    let accounts = parse_login_accounts_json(decrypt_field(conn, dek, item_id, FIELD_ACCOUNTS)?)?;
    summaries.extend(accounts.into_iter().map(|account| LoginAccountSummary {
        account_id: account.id,
        username: account.username,
        is_primary: false,
    }));
    Ok(summaries)
}

pub fn get_login_account_fields(
    conn: &Connection,
    dek: &[u8],
    item_id: &str,
    fields: &[String],
    account_id: Option<&str>,
) -> Result<HashMap<String, String>, DbError> {
    let category: Option<String> = conn
        .query_row(
            "SELECT category FROM items WHERE id = ?1",
            params![item_id],
            |row| row.get(0),
        )
        .optional()?;
    match category.as_deref() {
        Some(CATEGORY_LOGIN) => {}
        Some(_) | None => {
            return Err(DbError::ItemNotFound {
                id: item_id.to_string(),
            });
        }
    }

    for field in fields {
        if field != "username" && field != "password" {
            return Err(invalid_login_accounts(format!(
                "account-aware release cannot return field {field}"
            )));
        }
    }

    let accounts = parse_login_accounts_json(decrypt_field(conn, dek, item_id, FIELD_ACCOUNTS)?)?;
    let selected = match account_id {
        Some(id) if id == PRIMARY_ACCOUNT_ID => None,
        Some(id) => Some(id),
        None if accounts.is_empty() => None,
        None => {
            return Err(invalid_login_accounts(
                "multi-account Login requires an account selection",
            ));
        }
    };

    let mut out = HashMap::new();
    if let Some(selected_id) = selected {
        let account = accounts
            .iter()
            .find(|account| account.id == selected_id)
            .ok_or_else(|| invalid_login_accounts("selected account does not exist"))?;
        for field in fields {
            match field.as_str() {
                "username" => {
                    out.insert(field.clone(), account.username.clone());
                }
                "password" => {
                    out.insert(field.clone(), account.password.clone());
                }
                _ => unreachable!("field allow-list checked above"),
            }
        }
        return Ok(out);
    }

    for field_name in fields {
        if let Some(value) = decrypt_field(conn, dek, item_id, field_name)? {
            out.insert(field_name.clone(), value);
        }
    }
    Ok(out)
}

/// Search login items by exact hostname match against the decrypted `url`
/// field. Returns matching items with decrypted titles and match_rules.
///
/// Performance note: O(n) scan over all login items. Acceptable for
/// vaults with < 1000 items in Phase 1.
pub fn search_by_hostname(
    conn: &Connection,
    dek: &[u8],
    hostname: &str,
) -> Result<Vec<LoginSuggestion>, DbError> {
    // Legacy extension queries can still send only a hostname. Normalization
    // treats that as a root URL, so it only matches saved host-wide/root URLs;
    // non-root saved paths still require the full current URL path.
    search_by_url(conn, dek, hostname)
}

pub fn search_by_url(
    conn: &Connection,
    dek: &[u8],
    current_url: &str,
) -> Result<Vec<LoginSuggestion>, DbError> {
    let items = list_items(conn, dek, CATEGORY_LOGIN)?;
    let mut results = Vec::new();
    for item in items {
        let url = match decrypt_field(conn, dek, &item.id, "url")? {
            Some(u) => u,
            None => continue,
        };
        if login_url_matches(&url, current_url) {
            let match_rules = decrypt_field(conn, dek, &item.id, "match_rules")?;
            let accounts = build_login_account_summaries(conn, dek, &item.id)?;
            results.push(LoginSuggestion {
                id: item.id,
                title: item.title,
                match_rules,
                accounts,
            });
        }
    }
    Ok(results)
}

/// Decrypt only the requested fields for a single item and return them as
/// a `(field_name, decrypted_value)` map.
pub fn get_login_fields(
    conn: &Connection,
    dek: &[u8],
    item_id: &str,
    fields: &[String],
) -> Result<::std::collections::HashMap<String, String>, DbError> {
    // Verify the item exists
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM items WHERE id = ?1",
            params![item_id],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(DbError::ItemNotFound {
            id: item_id.to_string(),
        });
    }
    let mut out = ::std::collections::HashMap::new();
    for field_name in fields {
        if let Some(value) = decrypt_field(conn, dek, item_id, field_name)? {
            out.insert(field_name.clone(), value);
        }
    }
    Ok(out)
}

// ===========================================================================
// Tests  (task 2.6)
// ===========================================================================

#[cfg(test)]
mod tests {
    use super::*;

    /// A scratch directory that removes itself on drop. Each test gets a
    /// unique dir so parallel tests never collide.
    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("vault-test-{}", gen_uuid_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            // Best-effort cleanup; ignore failures (Windows file locks).
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Close a connection explicitly so Windows releases the file lock before
    /// the test renames the DB.
    fn close_db(conn: Connection) {
        if let Err((_, e)) = conn.close() {
            eprintln!("warning: db close failed: {e}");
        }
    }

    /// A 32-byte test DEK (deterministic so tests are reproducible).
    fn test_dek() -> [u8; 32] {
        [0x42u8; 32]
    }

    /// Build a sample `VaultMeta` for tests.
    fn sample_meta(db_id: &str) -> VaultMeta {
        VaultMeta {
            db_id: db_id.to_string(),
            pw_salt: vec![0x11u8; 32],
            mnem_salt: vec![0x22u8; 32],
            argon2_m: 65_536,
            argon2_t: 3,
            argon2_p: 4,
            pw_wrap: vec![0xaau8; 60],
            mnem_wrap: vec![0xbbu8; 60],
            mnemonic_ack: true,
            created_at: 1_700_000_000,
            fmt_version: FMT_VERSION,
            session_timeout_sec: 300,
            clipboard_clear_sec: 30,
            idle_lock_enabled: true,
            quick_wrap: vec![],
            quick_salt: vec![],
        }
    }

    /// Create a vault DB file at `path` with initialized meta and close it.
    fn write_vault_file(path: &Path, db_id: &str) {
        let conn = open(path).unwrap();
        write_vault_meta(&conn, &sample_meta(db_id)).unwrap();
        close_db(conn);
    }

    // --- Schema + migrations (task 2.1) ---

    #[test]
    fn open_in_memory_creates_all_tables() {
        let conn = open_in_memory().unwrap();
        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('vault_meta','items','item_fields','note_shortcuts')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 4, "all four tables must exist");
    }

    #[test]
    fn open_existing_db_without_extension_authorized_sites_creates_empty_auth_table() {
        let dir = TestDir::new();
        let path = dir.path().join("legacy.vault");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "PRAGMA foreign_keys = ON;
                 CREATE TABLE vault_meta (key TEXT PRIMARY KEY, value BLOB NOT NULL);
                 CREATE TABLE items (
                   id TEXT PRIMARY KEY,
                   category TEXT NOT NULL,
                   created_at INTEGER NOT NULL,
                   updated_at INTEGER NOT NULL,
                   icon_key TEXT,
                   favorite INTEGER NOT NULL DEFAULT 0
                 );
                 CREATE TABLE item_fields (
                   item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                   name TEXT NOT NULL,
                   ciphertext BLOB NOT NULL,
                   field_order INTEGER NOT NULL,
                   PRIMARY KEY (item_id, name)
                 );
                 CREATE TABLE note_shortcuts (
                   item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
                   hotkey TEXT NOT NULL UNIQUE
                 );",
            )
            .unwrap();
            write_vault_meta(&conn, &sample_meta("legacy-db")).unwrap();
        }

        let conn = open(&path).unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM extension_authorized_sites",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn open_existing_db_with_legacy_extension_authorized_sites_recreates_empty_auth_table() {
        let dir = TestDir::new();
        let path = dir.path().join("legacy-extension-auth.vault");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "PRAGMA foreign_keys = ON;
                 CREATE TABLE vault_meta (key TEXT PRIMARY KEY, value BLOB NOT NULL);
                 CREATE TABLE items (
                   id TEXT PRIMARY KEY,
                   category TEXT NOT NULL,
                   created_at INTEGER NOT NULL,
                   updated_at INTEGER NOT NULL,
                   icon_key TEXT,
                   favorite INTEGER NOT NULL DEFAULT 0
                 );
                 CREATE TABLE item_fields (
                   item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                   name TEXT NOT NULL,
                   ciphertext BLOB NOT NULL,
                   field_order INTEGER NOT NULL,
                   PRIMARY KEY (item_id, name)
                 );
                 CREATE TABLE note_shortcuts (
                   item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
                   hotkey TEXT NOT NULL UNIQUE
                 );
                 CREATE TABLE extension_authorized_sites (
                   id TEXT PRIMARY KEY,
                   hostname_ciphertext BLOB NOT NULL,
                   authorized_at INTEGER NOT NULL
                 );
                 INSERT INTO extension_authorized_sites (id, hostname_ciphertext, authorized_at)
                 VALUES ('legacy-row', x'010203', 1700000000);",
            )
            .unwrap();
            write_vault_meta(&conn, &sample_meta("legacy-extension-auth-db")).unwrap();
        }

        let conn = open(&path).unwrap();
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

        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM extension_authorized_sites",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0, "legacy unreadable auth rows must be discarded");
    }

    #[test]
    fn open_is_idempotent_schema() {
        let conn = open_in_memory().unwrap();
        // Re-running init must not error (IF NOT EXISTS).
        conn.execute_batch(SCHEMA_SQL).unwrap();
    }

    #[test]
    fn fresh_db_has_no_fmt_version_and_does_not_error() {
        let conn = open_in_memory().unwrap();
        let v: Option<i64> = meta_get_i64(&conn, META_FMT_VERSION).unwrap();
        assert!(v.is_none(), "fresh DB should not have a fmt_version yet");
    }

    #[test]
    fn mismatched_fmt_version_is_rejected() {
        let conn = open_in_memory().unwrap();
        // Simulate a future version written directly.
        meta_put_i64(&conn, META_FMT_VERSION, 99).unwrap();
        let err = ensure_fmt_version(&conn).unwrap_err();
        assert!(matches!(
            err,
            DbError::UnsupportedFmtVersion { got: 99, want: 1 }
        ));
    }

    #[test]
    fn foreign_keys_are_enabled() {
        let conn = open_in_memory().unwrap();
        let fk_on: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .unwrap();
        assert_eq!(fk_on, 1);
    }

    #[test]
    fn db_creates_note_shortcuts_table_with_unique_hotkey() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let note_id = create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "Pinned note".to_string())],
            None,
        )
        .unwrap();
        let other_note_id = create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "Other pinned note".to_string())],
            None,
        )
        .unwrap();

        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'note_shortcuts'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 1, "note_shortcuts table must exist");

        let item_id_pk: i64 = conn
            .query_row(
                "SELECT pk FROM pragma_table_info('note_shortcuts') WHERE name = 'item_id'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(item_id_pk, 1, "item_id must be the primary key");

        conn.execute(
            "INSERT INTO note_shortcuts (item_id, hotkey) VALUES (?1, ?2)",
            params![note_id, "Ctrl+Alt+1"],
        )
        .unwrap();
        let duplicate_hotkey = conn
            .execute(
                "INSERT INTO note_shortcuts (item_id, hotkey) VALUES (?1, ?2)",
                params![other_note_id, "Ctrl+Alt+1"],
            )
            .unwrap_err();
        assert!(
            matches!(duplicate_hotkey, rusqlite::Error::SqliteFailure(_, _)),
            "hotkey uniqueness must be enforced by SQLite"
        );

        delete_item(&conn, &note_id).unwrap();
        let shortcuts: i64 = conn
            .query_row("SELECT COUNT(*) FROM note_shortcuts", [], |row| row.get(0))
            .unwrap();
        assert_eq!(shortcuts, 0, "item deletion must cascade shortcuts");
    }

    #[test]
    fn set_note_shortcut_rejects_non_note_category() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let login_id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Not a note".to_string())],
            None,
        )
        .unwrap();
        // Logins can be favorited, but they are NOT notes — shortcut must be rejected.
        set_favorite(&conn, &login_id, true).unwrap();
        let err = set_note_shortcut(&conn, &login_id, "Ctrl+Alt+Z").unwrap_err();
        assert!(
            matches!(err, DbError::NotEligibleForShortcut { .. }),
            "login items must not be eligible for shortcuts"
        );
    }

    #[test]
    fn set_note_shortcut_rejects_unfavorited_note() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let note_id = create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "Forgotten note".to_string())],
            None,
        )
        .unwrap();
        // Note exists but is NOT favorited — shortcut must be rejected.
        let err = set_note_shortcut(&conn, &note_id, "Ctrl+Alt+Z").unwrap_err();
        assert!(
            matches!(err, DbError::NotEligibleForShortcut { .. }),
            "unfavorited notes must not be eligible for shortcuts"
        );
    }

    #[test]
    fn set_note_shortcut_accepts_favorited_note() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let note_id = create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "Pinned note".to_string())],
            None,
        )
        .unwrap();
        set_favorite(&conn, &note_id, true).unwrap();
        // Favorited note → eligible for shortcut.
        set_note_shortcut(&conn, &note_id, "Ctrl+Alt+N").unwrap();
        assert_eq!(
            get_note_shortcut(&conn, &note_id).unwrap(),
            Some("Ctrl+Alt+N".to_string())
        );
    }

    #[test]
    fn set_note_shortcut_does_not_leak_note_content() {
        // The shortcut validation path must NOT decrypt or return field values.
        // It only reads plaintext metadata (category + favorite) from the items table.
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let note_id = create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[
                ("title".to_string(), "Secret note".to_string()),
                ("content".to_string(), "super-secret-content".to_string()),
            ],
            None,
        )
        .unwrap();
        set_favorite(&conn, &note_id, true).unwrap();
        // The call succeeds without touching item_fields at all.
        set_note_shortcut(&conn, &note_id, "Ctrl+Alt+S").unwrap();
        // Verify: the note_shortcuts table only contains item_id + hotkey.
        let shortcut_row: (String, String) = conn
            .query_row(
                "SELECT item_id, hotkey FROM note_shortcuts WHERE item_id = ?1",
                params![note_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(shortcut_row.0, note_id);
        assert_eq!(shortcut_row.1, "Ctrl+Alt+S");
        // There is NO content column in note_shortcuts.
    }

    #[test]
    fn uuid_v4_is_well_formed_and_unique() {
        let a = gen_uuid_v4();
        let b = gen_uuid_v4();
        assert_ne!(a, b);
        // 8-4-4-4-12 hex layout.
        assert_eq!(a.len(), 36);
        assert_eq!(a.chars().filter(|c| *c == '-').count(), 4);
        // Version 4 nibble at position 14.
        assert_eq!(&a[14..15], "4");
        // Variant nibble (8/9/a/b) at position 19.
        let variant = a.chars().nth(19).unwrap();
        assert!(matches!(variant, '8' | '9' | 'a' | 'b'));
    }

    // --- vault_meta KV (task 2.2) ---

    #[test]
    fn meta_put_get_text_round_trip() {
        let conn = open_in_memory().unwrap();
        meta_put_text(&conn, "k", "hello").unwrap();
        assert_eq!(
            meta_get_text(&conn, "k").unwrap(),
            Some("hello".to_string())
        );
        assert_eq!(meta_get_text(&conn, "missing").unwrap(), None);
    }

    #[test]
    fn meta_put_get_i64_round_trip() {
        let conn = open_in_memory().unwrap();
        meta_put_i64(&conn, "n", 123_456).unwrap();
        assert_eq!(meta_get_i64(&conn, "n").unwrap(), Some(123_456));
    }

    #[test]
    fn meta_put_get_blob_round_trip() {
        let conn = open_in_memory().unwrap();
        let blob = vec![0u8, 1, 2, 3, 255, 254];
        meta_put_blob(&conn, "b", &blob).unwrap();
        assert_eq!(meta_get_blob(&conn, "b").unwrap(), Some(blob));
    }

    #[test]
    fn meta_put_is_upsert() {
        let conn = open_in_memory().unwrap();
        meta_put_text(&conn, "k", "first").unwrap();
        meta_put_text(&conn, "k", "second").unwrap();
        assert_eq!(
            meta_get_text(&conn, "k").unwrap(),
            Some("second".to_string())
        );
    }

    #[test]
    fn write_read_vault_meta_round_trip() {
        let conn = open_in_memory().unwrap();
        let meta = sample_meta("db-abc");
        write_vault_meta(&conn, &meta).unwrap();
        let read = read_vault_meta(&conn).unwrap();
        assert_eq!(read, meta);
    }

    #[test]
    fn read_vault_meta_errors_on_uninitialized_db() {
        let conn = open_in_memory().unwrap();
        let err = read_vault_meta(&conn).unwrap_err();
        assert!(matches!(err, DbError::VaultNotInitialized));
    }

    #[test]
    fn read_vault_meta_defaults_session_config_when_missing() {
        let conn = open_in_memory().unwrap();
        // Write only the required keys, omit session config.
        let meta = sample_meta("db-partial");
        let tx = conn.unchecked_transaction().unwrap();
        meta_put_text(&tx, META_DB_ID, &meta.db_id).unwrap();
        meta_put_blob(&tx, META_PW_SALT, &meta.pw_salt).unwrap();
        meta_put_blob(&tx, META_MNEM_SALT, &meta.mnem_salt).unwrap();
        meta_put_i64(&tx, META_ARGON2_M, meta.argon2_m as i64).unwrap();
        meta_put_i64(&tx, META_ARGON2_T, meta.argon2_t as i64).unwrap();
        meta_put_i64(&tx, META_ARGON2_P, meta.argon2_p as i64).unwrap();
        meta_put_blob(&tx, META_PW_WRAP, &meta.pw_wrap).unwrap();
        meta_put_blob(&tx, META_MNEM_WRAP, &meta.mnem_wrap).unwrap();
        meta_put_i64(&tx, META_MNEMONIC_ACK, 1).unwrap();
        meta_put_i64(&tx, META_CREATED_AT, meta.created_at).unwrap();
        meta_put_i64(&tx, META_FMT_VERSION, meta.fmt_version as i64).unwrap();
        tx.commit().unwrap();
        let read = read_vault_meta(&conn).unwrap();
        assert_eq!(read.session_timeout_sec, DEFAULT_SESSION_TIMEOUT_SEC);
        assert_eq!(read.clipboard_clear_sec, DEFAULT_CLIPBOARD_CLEAR_SEC);
        assert_eq!(read.idle_lock_enabled, DEFAULT_IDLE_LOCK_ENABLED);
    }

    #[test]
    fn update_session_config_persists_changes() {
        let conn = open_in_memory().unwrap();
        write_vault_meta(&conn, &sample_meta("db-cfg")).unwrap();
        update_session_config(&conn, Some(600), Some(15), Some(false)).unwrap();
        let read = read_vault_meta(&conn).unwrap();
        assert_eq!(read.session_timeout_sec, 600);
        assert_eq!(read.clipboard_clear_sec, 15);
        assert!(!read.idle_lock_enabled);
    }

    #[test]
    fn update_session_config_none_leaves_unchanged() {
        let conn = open_in_memory().unwrap();
        let meta = sample_meta("db-cfg2");
        write_vault_meta(&conn, &meta).unwrap();
        update_session_config(&conn, Some(120), None, None).unwrap();
        let read = read_vault_meta(&conn).unwrap();
        assert_eq!(read.session_timeout_sec, 120);
        assert_eq!(read.clipboard_clear_sec, meta.clipboard_clear_sec);
        assert_eq!(read.idle_lock_enabled, meta.idle_lock_enabled);
    }

    // --- Favorite column + sort (task 3.1) ---

    #[test]
    fn list_items_orders_favorite_desc() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id_a = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "A".to_string())],
            None,
        )
        .unwrap();
        let _id_b = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "B".to_string())],
            None,
        )
        .unwrap();
        let id_c = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "C".to_string())],
            None,
        )
        .unwrap();

        // Toggle favorite for A and C; leave B non-favorite.
        set_favorite(&conn, &id_a, true).unwrap();
        set_favorite(&conn, &id_c, true).unwrap();

        let items = list_items(&conn, &dek, CATEGORY_LOGIN).unwrap();
        assert_eq!(items.len(), 3);
        // Favorites float to the top (desc), then non-favorites.
        assert!(items[0].favorite);
        assert!(items[1].favorite);
        assert!(!items[2].favorite);
        // Within the favorites group, titles are alphabetical (A < C).
        assert_eq!(items[0].title, "A");
        assert_eq!(items[1].title, "C");
        let favorites: Vec<&str> = items
            .iter()
            .filter(|i| i.favorite)
            .map(|i| i.title.as_str())
            .collect();
        assert_eq!(favorites, vec!["A", "C"]);
        let non_favorite = items.iter().find(|i| !i.favorite).unwrap();
        assert_eq!(non_favorite.title, "B");
    }

    #[test]
    fn list_items_orders_alphabetically_within_favorite_and_non_favorite_groups() {
        // Alphabetical ordering is the secondary sort, both within favorites
        // and within non-favorites. updated_at is set in reverse order so the
        // test fails loudly if any code reintroduces update-date ordering.
        let conn = open_in_memory().unwrap();
        let dek = test_dek();

        // Insert in reverse-alphabetical order so the alphabetical sort is
        // the only thing that can produce the expected output.
        let zebra = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Zebra".to_string())],
            None,
        )
        .unwrap();
        let mango = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Mango".to_string())],
            None,
        )
        .unwrap();
        let apple = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Apple".to_string())],
            None,
        )
        .unwrap();
        let banana = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Banana".to_string())],
            None,
        )
        .unwrap();

        // Force ascending updated_at by explicitly bumping each in order.
        conn.execute(
            "UPDATE items SET updated_at = 1 WHERE id = ?1",
            params![zebra],
        )
        .unwrap();
        conn.execute(
            "UPDATE items SET updated_at = 2 WHERE id = ?1",
            params![mango],
        )
        .unwrap();
        conn.execute(
            "UPDATE items SET updated_at = 3 WHERE id = ?1",
            params![apple],
        )
        .unwrap();
        conn.execute(
            "UPDATE items SET updated_at = 4 WHERE id = ?1",
            params![banana],
        )
        .unwrap();

        // Favorite Zebra and Apple (cross-alphabet) so the alphabetical
        // assertion inside the favorite group is non-trivial.
        set_favorite(&conn, &zebra, true).unwrap();
        set_favorite(&conn, &apple, true).unwrap();

        let items = list_items(&conn, &dek, CATEGORY_LOGIN).unwrap();
        assert_eq!(
            items.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(),
            vec!["Apple", "Zebra", "Banana", "Mango"],
            "favorites first (alpha), then non-favorites (alpha); updated_at ignored"
        );
    }

    #[test]
    fn list_items_sorts_title_case_insensitively() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        // Mixed-case titles in the same group — make sure `to_lowercase()` is
        // applied before comparison so the order is locale-independent.
        let banana = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "banana".to_string())],
            None,
        )
        .unwrap();
        let _apple = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Apple".to_string())],
            None,
        )
        .unwrap();
        let _cherry = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "CHERRY".to_string())],
            None,
        )
        .unwrap();

        // All three are non-favorite — assert alphabetical case-insensitive.
        let items = list_items(&conn, &dek, CATEGORY_LOGIN).unwrap();
        assert_eq!(
            items.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(),
            vec!["Apple", "banana", "CHERRY"]
        );

        // Favorite only "banana". It must jump to the favorite group while
        // still beating Apple and CHERRY (the latter two remain alphabetical
        // within the non-favorite group). Apple is never favorited here, so
        // comparing against it confirms the favorite grouping is independent
        // of case-insensitive title; the alphabetical ordering within the
        // non-favorite group is verified end-to-end.
        set_favorite(&conn, &banana, true).unwrap();
        let ordered = list_items(&conn, &dek, CATEGORY_LOGIN).unwrap();
        assert_eq!(
            ordered
                .iter()
                .map(|i| (i.title.as_str(), i.favorite))
                .collect::<Vec<_>>(),
            vec![("banana", true), ("Apple", false), ("CHERRY", false),],
        );
    }

    #[test]
    fn list_items_ties_break_by_id_when_titles_collide() {
        // Two items with the same title — the sort must be stable/deterministic
        // by falling back to the UUID `id`.
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let a = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Same".to_string())],
            None,
        )
        .unwrap();
        let b = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Same".to_string())],
            None,
        )
        .unwrap();
        let items = list_items(&conn, &dek, CATEGORY_LOGIN).unwrap();
        let ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
        let expected_first = if a < b { a.as_str() } else { b.as_str() };
        let expected_second = if a < b { b.as_str() } else { a.as_str() };
        assert_eq!(ids, vec![expected_first, expected_second]);
    }

    #[test]
    fn search_items_preserves_list_ordering_for_subset_matches() {
        // `search_items` filters `list_items` in-place, so the post-query
        // ordering must mirror the unfiltered list order: favorites first,
        // then case-insensitive title, then id. This guards the list UX
        // experience when the user narrows the visible set via search.
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "deploy notes".to_string())],
            None,
        )
        .unwrap();
        create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "Backup notes".to_string())],
            None,
        )
        .unwrap();
        let alpha_notes = create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "Alpha notes".to_string())],
            None,
        )
        .unwrap();
        set_favorite(&conn, &alpha_notes, true).unwrap();

        let hits = search_items(&conn, &dek, CATEGORY_NOTE, "notes").unwrap();
        assert_eq!(hits.len(), 3);
        assert_eq!(hits[0].title, "Alpha notes");
        assert!(hits[0].favorite);
        assert_eq!(hits[1].title, "Backup notes");
        assert_eq!(hits[2].title, "deploy notes");
    }

    #[test]
    fn set_favorite_idempotent_and_reorders() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_CARD,
            &[("title".to_string(), "Card".to_string())],
            None,
        )
        .unwrap();

        assert!(!list_items(&conn, &dek, CATEGORY_CARD).unwrap()[0].favorite);
        set_favorite(&conn, &id, true).unwrap();
        assert!(list_items(&conn, &dek, CATEGORY_CARD).unwrap()[0].favorite);
        set_favorite(&conn, &id, true).unwrap();
        assert!(list_items(&conn, &dek, CATEGORY_CARD).unwrap()[0].favorite);
        set_favorite(&conn, &id, false).unwrap();
        assert!(!list_items(&conn, &dek, CATEGORY_CARD).unwrap()[0].favorite);
    }

    #[test]
    fn set_favorite_unknown_id_errors() {
        let conn = open_in_memory().unwrap();
        let err = set_favorite(&conn, "nope", true).unwrap_err();
        assert!(matches!(err, DbError::ItemNotFound { .. }));
    }

    #[test]
    fn list_all_items_raw_and_import_item_raw_carry_favorite() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Raw".to_string()),
                ("password".to_string(), "s3cret".to_string()),
            ],
            None,
        )
        .unwrap();
        set_favorite(&conn, &id, true).unwrap();

        let raw = list_all_items_raw(&conn).unwrap();
        assert_eq!(raw.len(), 1);
        assert!(raw[0].favorite);

        // Import into a fresh connection should preserve the favorite flag.
        let conn2 = open_in_memory().unwrap();
        import_item_raw(&conn2, &raw[0]).unwrap();
        let imported = list_all_items_raw(&conn2).unwrap();
        assert_eq!(imported.len(), 1);
        assert!(imported[0].favorite);
    }

    // --- Per-field CRUD (task 2.3) ---

    #[test]
    fn create_item_returns_id_and_persists() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "GitHub".to_string()),
                ("username".to_string(), "octocat".to_string()),
                ("password".to_string(), "p@ss".to_string()),
            ],
            Some("github.com"),
        )
        .unwrap();
        assert!(!id.is_empty());
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM items WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let fields: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM item_fields WHERE item_id = ?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(fields, 3);
    }

    #[test]
    fn create_item_rejects_invalid_category() {
        let conn = open_in_memory().unwrap();
        let err = create_item(&conn, &test_dek(), "passwords", &[], None).unwrap_err();
        assert!(matches!(err, DbError::InvalidCategory { .. }));
    }

    #[test]
    fn create_item_rejects_empty_field_name() {
        let conn = open_in_memory().unwrap();
        let err = create_item(
            &conn,
            &test_dek(),
            CATEGORY_LOGIN,
            &[("".to_string(), "v".to_string())],
            None,
        )
        .unwrap_err();
        assert!(matches!(err, DbError::EmptyFieldName));
    }

    #[test]
    fn get_item_decrypts_all_fields() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "My Bank".to_string()),
                ("username".to_string(), "user@bank".to_string()),
                ("password".to_string(), "s3cret".to_string()),
            ],
            None,
        )
        .unwrap();
        let detail = get_item(&conn, &dek, &id).unwrap();
        assert_eq!(detail.id, id);
        assert_eq!(detail.category, CATEGORY_LOGIN);
        let map: std::collections::HashMap<&str, &str> = detail
            .fields
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        assert_eq!(map.get("title"), Some(&"My Bank"));
        assert_eq!(map.get("username"), Some(&"user@bank"));
        assert_eq!(map.get("password"), Some(&"s3cret"));
    }

    #[test]
    fn get_item_unknown_id_errors() {
        let conn = open_in_memory().unwrap();
        let err = get_item(&conn, &test_dek(), "nope").unwrap_err();
        assert!(matches!(err, DbError::ItemNotFound { .. }));
    }

    #[test]
    fn update_item_changes_fields_and_bumps_timestamp() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_CARD,
            &[
                ("title".to_string(), "Visa".to_string()),
                ("cardholder".to_string(), "Old Name".to_string()),
                ("number".to_string(), "1111".to_string()),
            ],
            None,
        )
        .unwrap();
        let before = get_item(&conn, &dek, &id).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(1));
        update_item(
            &conn,
            &dek,
            &id,
            &[
                ("cardholder".to_string(), "New Name".to_string()),
                ("number".to_string(), "2222".to_string()),
            ],
        )
        .unwrap();
        let after = get_item(&conn, &dek, &id).unwrap();
        assert!(
            after.updated_at > before.updated_at,
            "expected updated_at to advance after update (before={}, after={})",
            before.updated_at,
            after.updated_at
        );
        let map: std::collections::HashMap<&str, &str> = after
            .fields
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        assert_eq!(map.get("cardholder"), Some(&"New Name"));
        assert_eq!(map.get("number"), Some(&"2222"));
        // Untouched field preserved.
        assert_eq!(map.get("title"), Some(&"Visa"));
    }

    #[test]
    fn update_item_unknown_id_errors() {
        let conn = open_in_memory().unwrap();
        let err = update_item(&conn, &test_dek(), "nope", &[]).unwrap_err();
        assert!(matches!(err, DbError::ItemNotFound { .. }));
    }

    #[test]
    fn delete_item_removes_item_and_cascades_fields() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[
                ("title".to_string(), "Secret".to_string()),
                ("content".to_string(), "body".to_string()),
            ],
            None,
        )
        .unwrap();
        delete_item(&conn, &id).unwrap();
        let items: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM items WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap();
        let fields: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM item_fields WHERE item_id = ?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(items, 0);
        assert_eq!(fields, 0, "CASCADE must delete fields");
    }

    #[test]
    fn delete_item_unknown_id_errors() {
        let conn = open_in_memory().unwrap();
        let err = delete_item(&conn, "nope").unwrap_err();
        assert!(matches!(err, DbError::ItemNotFound { .. }));
    }

    #[test]
    fn list_items_decrypts_titles_only() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "GitHub".to_string()),
                ("password".to_string(), "hidden".to_string()),
            ],
            Some("github.com"),
        )
        .unwrap();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "GitLab".to_string())],
            None,
        )
        .unwrap();
        // Different category must not appear.
        create_item(
            &conn,
            &dek,
            CATEGORY_NOTE,
            &[("title".to_string(), "Note title".to_string())],
            None,
        )
        .unwrap();

        let logins = list_items(&conn, &dek, CATEGORY_LOGIN).unwrap();
        assert_eq!(logins.len(), 2);
        let titles: Vec<&str> = logins.iter().map(|i| i.title.as_str()).collect();
        assert!(titles.contains(&"GitHub"));
        assert!(titles.contains(&"GitLab"));
        // icon_key preserved.
        let gh = logins.iter().find(|i| i.title == "GitHub").unwrap();
        assert_eq!(gh.icon_key.as_deref(), Some("github.com"));
    }

    #[test]
    fn search_items_filters_by_title_case_insensitive() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "GitHub Login".to_string()),
                ("username".to_string(), "octouser".to_string()),
            ],
            None,
        )
        .unwrap();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "AWS Console".to_string())],
            None,
        )
        .unwrap();

        let hits = search_items(&conn, &dek, CATEGORY_LOGIN, "git").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "GitHub Login");

        let hits_upper = search_items(&conn, &dek, CATEGORY_LOGIN, "GIT").unwrap();
        assert_eq!(hits_upper.len(), 1);

        let no_hits = search_items(&conn, &dek, CATEGORY_LOGIN, "nonexistent").unwrap();
        assert!(no_hits.is_empty());
    }

    #[test]
    fn search_items_does_not_search_non_title_fields() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "My Bank".to_string()),
                ("username".to_string(), "secretuser".to_string()),
                ("password".to_string(), "secretpass".to_string()),
            ],
            None,
        )
        .unwrap();
        // Searching for a value that exists only in username/password must
        // return nothing.
        let hits = search_items(&conn, &dek, CATEGORY_LOGIN, "secretuser").unwrap();
        assert!(hits.is_empty(), "non-title fields must not be searchable");
        let hits2 = search_items(&conn, &dek, CATEGORY_LOGIN, "secretpass").unwrap();
        assert!(hits2.is_empty());
    }

    #[test]
    fn get_item_wrong_dek_fails_to_decrypt() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[("title".to_string(), "Encrypted".to_string())],
            None,
        )
        .unwrap();
        let wrong_dek = [0x99u8; 32];
        let err = get_item(&conn, &wrong_dek, &id).unwrap_err();
        assert!(matches!(err, DbError::Crypto(_)));
    }

    // --- Ciphertext-at-rest (task 2.6 scenario) ---

    #[test]
    fn ciphertext_at_rest_no_plaintext_leak() {
        // Scenario: DB inspected at rest — all field values are ciphertext,
        // no plaintext leaks.
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let plaintexts = [
            ("title", "My Bank"),
            ("username", "user@example.com"),
            ("password", "s3cret-pw"),
            ("url", "https://bank.example.com/login"),
        ];
        let fields: Vec<(String, String)> = plaintexts
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let id = create_item(&conn, &dek, CATEGORY_LOGIN, &fields, None).unwrap();

        // Inspect the raw item_fields rows directly (simulating an attacker
        // reading the SQLite file).
        let mut stmt = conn
            .prepare("SELECT name, ciphertext FROM item_fields WHERE item_id = ?1")
            .unwrap();
        let rows = stmt
            .query_map(params![id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
            })
            .unwrap();
        let mut checked = 0;
        for row in rows {
            let (name, ct) = row.unwrap();
            let expected_pt = plaintexts.iter().find(|(n, _)| *n == name).unwrap().1;
            let pt_bytes = expected_pt.as_bytes();

            // The plaintext string MUST NOT appear anywhere in the ciphertext
            // blob.
            assert!(
                !ct.windows(pt_bytes.len()).any(|w| w == pt_bytes),
                "plaintext for field '{name}' leaked in ciphertext at rest"
            );
            // Ciphertext layout: nonce(12) || ct(len=pt) || tag(16).
            assert_eq!(
                ct.len(),
                12 + pt_bytes.len() + 16,
                "field '{name}' ciphertext length mismatch"
            );
            checked += 1;
        }
        assert_eq!(checked, plaintexts.len(), "all fields must be inspected");

        // The items table must store only metadata, no field values.
        let row_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM items WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(row_count, 1);
    }

    // --- Registry (task 2.4) ---

    #[test]
    fn read_registry_missing_file_returns_empty() {
        let dir = TestDir::new();
        let reg = read_registry(dir.path()).unwrap();
        assert!(reg.active.is_none());
        assert!(reg.backup.is_none());
    }

    #[test]
    fn write_read_registry_round_trip() {
        let dir = TestDir::new();
        let reg = Registry {
            active: Some(Slot {
                path: dir.path().join(ACTIVE_FILE),
                db_id: "db-1".to_string(),
            }),
            backup: Some(Slot {
                path: dir.path().join(BACKUP_FILE),
                db_id: "db-2".to_string(),
            }),
        };
        write_registry(dir.path(), &reg).unwrap();
        let read = read_registry(dir.path()).unwrap();
        assert_eq!(read, reg);
    }

    #[test]
    fn backup_exists_reflects_registry() {
        let dir = TestDir::new();
        assert!(!backup_exists(dir.path()).unwrap());
        write_registry(
            dir.path(),
            &Registry {
                active: Some(Slot {
                    path: dir.path().join(ACTIVE_FILE),
                    db_id: "db-1".to_string(),
                }),
                backup: Some(Slot {
                    path: dir.path().join(BACKUP_FILE),
                    db_id: "db-2".to_string(),
                }),
            },
        )
        .unwrap();
        assert!(backup_exists(dir.path()).unwrap());
    }

    #[test]
    fn set_active_updates_registry() {
        let dir = TestDir::new();
        let reg = set_active(
            dir.path(),
            dir.path().join(ACTIVE_FILE),
            "db-new".to_string(),
        )
        .unwrap();
        assert_eq!(reg.active.as_ref().unwrap().db_id, "db-new");
    }

    // --- Backup demote / switch (task 2.5) ---

    #[test]
    fn demote_moves_active_to_backup_and_clears_active() {
        let dir = TestDir::new();
        let active_path = dir.path().join(ACTIVE_FILE);
        write_vault_file(&active_path, "db-active");
        set_active(dir.path(), active_path.clone(), "db-active".to_string()).unwrap();

        let reg = demote_current_to_backup(dir.path()).unwrap();
        assert!(reg.active.is_none(), "active must be cleared after demote");
        let backup = reg.backup.as_ref().unwrap();
        assert_eq!(backup.db_id, "db-active");
        assert_eq!(backup.path, dir.path().join(BACKUP_FILE));
        assert!(dir.path().join(BACKUP_FILE).exists());
        assert!(
            !active_path.exists(),
            "old active file must have been moved"
        );
    }

    #[test]
    fn demote_without_active_errors() {
        let dir = TestDir::new();
        let err = demote_current_to_backup(dir.path()).unwrap_err();
        assert!(matches!(err, DbError::NoActiveVault));
    }

    #[test]
    fn demote_discards_existing_backup_then_demotes() {
        // one-backup-max: existing backup is deleted, current active takes its
        // place.
        let dir = TestDir::new();
        let active_path = dir.path().join(ACTIVE_FILE);
        let backup_path = dir.path().join(BACKUP_FILE);
        write_vault_file(&active_path, "db-active");
        write_vault_file(&backup_path, "db-old-backup");
        write_registry(
            dir.path(),
            &Registry {
                active: Some(Slot {
                    path: active_path.clone(),
                    db_id: "db-active".to_string(),
                }),
                backup: Some(Slot {
                    path: backup_path.clone(),
                    db_id: "db-old-backup".to_string(),
                }),
            },
        )
        .unwrap();

        let reg = demote_current_to_backup(dir.path()).unwrap();
        // The old backup's db_id must be gone; backup now holds the old active.
        assert_eq!(reg.backup.as_ref().unwrap().db_id, "db-active");
        assert!(reg.active.is_none());

        // Verify the backup file on disk is the demoted active (db-active),
        // not the old backup (db-old-backup).
        let conn = open(&dir.path().join(BACKUP_FILE)).unwrap();
        let read = read_vault_meta(&conn).unwrap();
        assert_eq!(read.db_id, "db-active");
        close_db(conn);
    }

    #[test]
    fn switch_to_backup_swaps_active_and_backup() {
        let dir = TestDir::new();
        let active_path = dir.path().join(ACTIVE_FILE);
        let backup_path = dir.path().join(BACKUP_FILE);
        write_vault_file(&active_path, "db-A");
        write_vault_file(&backup_path, "db-B");
        write_registry(
            dir.path(),
            &Registry {
                active: Some(Slot {
                    path: active_path.clone(),
                    db_id: "db-A".to_string(),
                }),
                backup: Some(Slot {
                    path: backup_path.clone(),
                    db_id: "db-B".to_string(),
                }),
            },
        )
        .unwrap();

        let reg = switch_to_backup(dir.path()).unwrap();
        // Old backup (db-B) is now active; old active (db-A) is now backup.
        assert_eq!(reg.active.as_ref().unwrap().db_id, "db-B");
        assert_eq!(reg.backup.as_ref().unwrap().db_id, "db-A");

        // Verify file contents swapped on disk.
        let conn_a = open(&dir.path().join(ACTIVE_FILE)).unwrap();
        assert_eq!(read_vault_meta(&conn_a).unwrap().db_id, "db-B");
        close_db(conn_a);
        let conn_b = open(&dir.path().join(BACKUP_FILE)).unwrap();
        assert_eq!(read_vault_meta(&conn_b).unwrap().db_id, "db-A");
        close_db(conn_b);
    }

    #[test]
    fn switch_without_backup_errors() {
        let dir = TestDir::new();
        let active_path = dir.path().join(ACTIVE_FILE);
        write_vault_file(&active_path, "db-A");
        set_active(dir.path(), active_path, "db-A".to_string()).unwrap();
        let err = switch_to_backup(dir.path()).unwrap_err();
        assert!(matches!(err, DbError::NoBackupVault));
    }

    #[test]
    fn switch_without_active_errors() {
        let dir = TestDir::new();
        let err = switch_to_backup(dir.path()).unwrap_err();
        assert!(matches!(err, DbError::NoActiveVault));
    }

    #[test]
    fn demote_then_set_active_simulates_import_flow() {
        // Full import-with-backup sequence: demote current, write new active,
        // set the active slot. At most one backup must remain.
        let dir = TestDir::new();
        let active_path = dir.path().join(ACTIVE_FILE);
        write_vault_file(&active_path, "db-old");
        set_active(dir.path(), active_path.clone(), "db-old".to_string()).unwrap();

        // Import: demote current active → backup.
        let reg = demote_current_to_backup(dir.path()).unwrap();
        assert!(reg.active.is_none());
        assert_eq!(reg.backup.as_ref().unwrap().db_id, "db-old");

        // Write the imported vault as the new active.
        write_vault_file(&active_path, "db-new");
        let reg = set_active(dir.path(), active_path.clone(), "db-new".to_string()).unwrap();
        assert_eq!(reg.active.as_ref().unwrap().db_id, "db-new");
        assert_eq!(reg.backup.as_ref().unwrap().db_id, "db-old");
        assert!(backup_exists(dir.path()).unwrap());

        // A second import demotes db-new and discards db-old backup.
        let reg = demote_current_to_backup(dir.path()).unwrap();
        assert_eq!(reg.backup.as_ref().unwrap().db_id, "db-new");
        assert!(reg.active.is_none());
        // Old backup (db-old) must have been discarded.
        write_vault_file(&active_path, "db-newer");
        let reg = set_active(dir.path(), active_path, "db-newer".to_string()).unwrap();
        assert_eq!(reg.active.as_ref().unwrap().db_id, "db-newer");
        assert_eq!(reg.backup.as_ref().unwrap().db_id, "db-new");
    }

    // --- Slice D Tests ---

    #[test]
    fn test_extract_hostname_strips_protocol() {
        assert_eq!(extract_hostname("https://github.com"), "github.com");
        assert_eq!(extract_hostname("http://github.com"), "github.com");
    }

    #[test]
    fn test_extract_hostname_strips_path() {
        assert_eq!(extract_hostname("https://github.com/login"), "github.com");
        assert_eq!(
            extract_hostname("https://github.com/a/b/c?q=1"),
            "github.com"
        );
    }

    #[test]
    fn test_extract_hostname_preserves_non_default_port() {
        assert_eq!(
            extract_hostname("http://localhost:8080/admin"),
            "localhost:8080"
        );
    }

    #[test]
    fn test_extract_hostname_strips_scheme_default_port() {
        assert_eq!(
            extract_hostname("http://example.com:80/path"),
            "example.com"
        );
        assert_eq!(
            extract_hostname("https://example.com:443/path"),
            "example.com"
        );
    }

    #[test]
    fn test_extract_hostname_preserves_subdomain() {
        assert_eq!(
            extract_hostname("https://login.example.com/path"),
            "login.example.com"
        );
    }

    #[test]
    fn test_extract_hostname_plain_hostname() {
        assert_eq!(extract_hostname("github.com"), "github.com");
    }

    #[test]
    fn test_search_by_hostname_exact_match() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "GitHub Personal".to_string()),
                ("url".to_string(), "https://github.com".to_string()),
                ("username".to_string(), "octocat".to_string()),
                ("password".to_string(), "s3cret".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_hostname(&conn, &dek, "github.com").unwrap();
        assert_eq!(results.len(), 1, "exact hostname match must be found");
        assert_eq!(results[0].id, id);
        assert_eq!(results[0].title, "GitHub Personal");
    }

    #[test]
    fn test_search_by_hostname_no_match() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "GitHub".to_string()),
                ("url".to_string(), "https://github.com".to_string()),
                ("username".to_string(), "user".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_hostname(&conn, &dek, "google.com").unwrap();
        assert!(
            results.is_empty(),
            "non-matching hostname must return empty"
        );
    }

    #[test]
    fn test_search_by_hostname_multiple_matches() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "GitHub Work".to_string()),
                ("url".to_string(), "https://github.com".to_string()),
            ],
            None,
        )
        .unwrap();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "GitHub Personal".to_string()),
                ("url".to_string(), "https://github.com/login".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_hostname(&conn, &dek, "github.com").unwrap();
        assert_eq!(results.len(), 1, "host-wide/root item matches any path");

        let login_results =
            search_by_url(&conn, &dek, "https://github.com/login?next=/settings").unwrap();
        assert_eq!(
            login_results.len(),
            2,
            "root and exact saved path both match login URL"
        );
    }

    #[test]
    fn test_search_by_url_matches_exact_path_port_and_ignores_query_hash() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Local Dev".to_string()),
                ("url".to_string(), "http://localhost:8080/admin".to_string()),
                ("username".to_string(), "admin".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_url(&conn, &dek, "http://localhost:8080/admin?x=1#top").unwrap();
        assert_eq!(results.len(), 1, "matching path must ignore query/hash");
        assert_eq!(results[0].id, id);
    }

    #[test]
    fn test_search_by_url_does_not_match_different_ports() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Local Dev".to_string()),
                ("url".to_string(), "http://localhost:8080/admin".to_string()),
            ],
            None,
        )
        .unwrap();

        let no_port = search_by_url(&conn, &dek, "http://localhost/admin").unwrap();
        assert!(no_port.is_empty(), "missing port must not match saved port");

        let different_port = search_by_url(&conn, &dek, "http://localhost:8081/admin").unwrap();
        assert!(
            different_port.is_empty(),
            "different port must not match saved port"
        );
    }

    #[test]
    fn test_search_by_url_matches_scheme_default_ports() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Default Port".to_string()),
                (
                    "url".to_string(),
                    "https://example.com:443/login".to_string(),
                ),
            ],
            None,
        )
        .unwrap();

        let results = search_by_url(&conn, &dek, "https://example.com/login").unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, id);
    }

    #[test]
    fn test_search_by_url_does_not_match_different_schemes() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Secure Site".to_string()),
                ("url".to_string(), "https://example.com/login".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_url(&conn, &dek, "http://example.com/login").unwrap();
        assert!(
            results.is_empty(),
            "http and https must not match for the same host/path"
        );
    }

    #[test]
    fn test_search_by_url_matches_http_default_port() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Default HTTP Port".to_string()),
                ("url".to_string(), "http://example.com:80/login".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_url(&conn, &dek, "http://example.com/login").unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, id);
    }

    #[test]
    fn test_search_by_url_matches_hoteltec_descendant_paths_and_trailing_slash() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let match_rules_json = r#"{"username":{"selectors":[{"kind":"id","value":"txtUsuario"}]},"password":{"selectors":[{"kind":"id","value":"txtPassword"}]}}"#;
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "HOTELTEC SGM".to_string()),
                (
                    "url".to_string(),
                    "https://www.hoteltech.cl/apps/sgm/manager/".to_string(),
                ),
                ("match_rules".to_string(), match_rules_json.to_string()),
            ],
            None,
        )
        .unwrap();

        let exact =
            search_by_url(&conn, &dek, "https://www.hoteltech.cl/apps/sgm/manager").unwrap();
        assert_eq!(exact.len(), 1);
        assert_eq!(exact[0].id, id);

        let descendant = search_by_url(
            &conn,
            &dek,
            "https://www.hoteltech.cl/apps/sgm/manager/login?redirect=1#form",
        )
        .unwrap();
        assert_eq!(descendant.len(), 1);
        assert_eq!(descendant[0].match_rules.as_deref(), Some(match_rules_json));

        let sibling =
            search_by_url(&conn, &dek, "https://www.hoteltech.cl/apps/sgm/manage").unwrap();
        assert!(
            sibling.is_empty(),
            "path prefix must require a segment boundary"
        );
    }

    #[test]
    fn test_search_by_url_matches_microsoft_authorize_with_dynamic_query() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Microsoft".to_string()),
                (
                    "url".to_string(),
                    "https://login.microsoftonline.com/common/oauth2/v2.0/authorize".to_string(),
                ),
            ],
            None,
        )
        .unwrap();

        let results = search_by_url(
            &conn,
            &dek,
            "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fapp.example%2Fcb&scope=openid%20profile&state=long-dynamic-value",
        )
        .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, id);
    }

    #[test]
    fn test_search_by_url_does_not_match_unrelated_path() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Admin".to_string()),
                ("url".to_string(), "https://example.com/admin".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_url(&conn, &dek, "https://example.com/login").unwrap();
        assert!(
            results.is_empty(),
            "specific saved path must not match another path"
        );
    }

    #[test]
    fn test_extension_authorization_encrypts_hydrates_and_revokes() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();

        persist_extension_authorization(&conn, &dek, "GitHub.com").unwrap();

        let ciphertext: Vec<u8> = conn
            .query_row(
                "SELECT ciphertext FROM extension_authorized_sites LIMIT 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(
            !ciphertext
                .windows(b"github.com".len())
                .any(|w| w == b"github.com"),
            "authorized hostname must not be stored as plaintext"
        );

        let hosts = hydrate_extension_authorizations(&conn, &dek).unwrap();
        assert_eq!(hosts, vec!["github.com".to_string()]);

        assert!(revoke_extension_authorization(&conn, &dek, "github.com").unwrap());
        assert!(hydrate_extension_authorizations(&conn, &dek)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn test_search_by_hostname_with_match_rules() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let match_rules_json = r#"{"username":{"selectors":[{"kind":"name","value":"email"}]}}"#;
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Site With Rules".to_string()),
                ("url".to_string(), "https://example.com".to_string()),
                ("match_rules".to_string(), match_rules_json.to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_hostname(&conn, &dek, "example.com").unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, id);
        assert!(results[0].match_rules.is_some());
        assert_eq!(results[0].match_rules.as_deref().unwrap(), match_rules_json);
    }

    #[test]
    fn test_search_by_hostname_skips_items_without_url() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "No URL".to_string()),
                ("username".to_string(), "user".to_string()),
            ],
            None,
        )
        .unwrap();

        let results = search_by_hostname(&conn, &dek, "example.com").unwrap();
        assert!(
            results.is_empty(),
            "items without url field must be skipped"
        );
    }

    #[test]
    fn login_accounts_parse_serialize_missing_empty_and_versioned_blob() {
        assert!(parse_login_accounts_json(None).unwrap().is_empty());
        assert!(parse_login_accounts_json(Some("   ".to_string()))
            .unwrap()
            .is_empty());

        let accounts = vec![LoginSecondaryAccount {
            id: "acct-1".to_string(),
            username: " work@example.com ".to_string(),
            password: " secret-work ".to_string(),
        }];
        let serialized = serialize_login_accounts_blob(accounts.clone()).unwrap();
        assert_eq!(
            serialized,
            r#"{"version":1,"accounts":[{"id":"acct-1","username":" work@example.com ","password":" secret-work "}]}"#
        );
        assert_eq!(
            parse_login_accounts_json(Some(serialized)).unwrap(),
            accounts
        );

        let unsupported = r#"{"version":2,"accounts":[]}"#;
        assert!(parse_login_accounts_json(Some(unsupported.to_string())).is_err());

        let unknown_top_level = r#"{"version":1,"accounts":[],"extra":"ignored"}"#;
        assert!(parse_login_accounts_json(Some(unknown_top_level.to_string())).is_err());

        let unknown_account_field = r#"{"version":1,"accounts":[{"id":"acct-1","username":"work@example.com","password":"secret-work","label":"Work"}]}"#;
        assert!(parse_login_accounts_json(Some(unknown_account_field.to_string())).is_err());
    }

    #[test]
    fn login_accounts_validation_rejects_unsafe_secondary_identity_and_allows_duplicate_usernames()
    {
        let valid_duplicate_usernames = LoginAccountsBlob {
            version: LOGIN_ACCOUNTS_PAYLOAD_VERSION,
            accounts: vec![
                LoginSecondaryAccount {
                    id: "acct-1".to_string(),
                    username: "shared@example.com".to_string(),
                    password: "one".to_string(),
                },
                LoginSecondaryAccount {
                    id: "acct-2".to_string(),
                    username: "shared@example.com".to_string(),
                    password: "two".to_string(),
                },
            ],
        };
        assert!(validate_login_accounts_blob(&valid_duplicate_usernames).is_ok());

        for account in [
            LoginSecondaryAccount {
                id: " ".to_string(),
                username: "u".to_string(),
                password: "p".to_string(),
            },
            LoginSecondaryAccount {
                id: PRIMARY_ACCOUNT_ID.to_string(),
                username: "u".to_string(),
                password: "p".to_string(),
            },
            LoginSecondaryAccount {
                id: "acct".to_string(),
                username: " ".to_string(),
                password: "p".to_string(),
            },
            LoginSecondaryAccount {
                id: "acct".to_string(),
                username: "u".to_string(),
                password: " ".to_string(),
            },
        ] {
            let blob = LoginAccountsBlob {
                version: LOGIN_ACCOUNTS_PAYLOAD_VERSION,
                accounts: vec![account],
            };
            assert!(validate_login_accounts_blob(&blob).is_err());
        }

        let duplicate_ids = LoginAccountsBlob {
            version: LOGIN_ACCOUNTS_PAYLOAD_VERSION,
            accounts: vec![
                LoginSecondaryAccount {
                    id: "same".to_string(),
                    username: "one".to_string(),
                    password: "p1".to_string(),
                },
                LoginSecondaryAccount {
                    id: "same".to_string(),
                    username: "two".to_string(),
                    password: "p2".to_string(),
                },
            ],
        };
        assert!(validate_login_accounts_blob(&duplicate_ids).is_err());
    }

    #[test]
    fn account_summaries_are_primary_first_username_only_and_malformed_accounts_fail_closed() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let accounts = serialize_login_accounts_blob(vec![LoginSecondaryAccount {
            id: "acct-1".to_string(),
            username: "work@example.com".to_string(),
            password: "secret-work".to_string(),
        }])
        .unwrap();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Example".to_string()),
                ("url".to_string(), "https://example.com".to_string()),
                ("username".to_string(), "primary@example.com".to_string()),
                ("password".to_string(), "secret-primary".to_string()),
                (FIELD_ACCOUNTS.to_string(), accounts),
            ],
            None,
        )
        .unwrap();

        let summaries = build_login_account_summaries(&conn, &dek, &id).unwrap();
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[0].account_id, PRIMARY_ACCOUNT_ID);
        assert_eq!(summaries[0].username, "primary@example.com");
        assert!(summaries[0].is_primary);
        assert_eq!(summaries[1].account_id, "acct-1");
        assert_eq!(summaries[1].username, "work@example.com");

        update_item(
            &conn,
            &dek,
            &id,
            &[(FIELD_ACCOUNTS.to_string(), "not-json".to_string())],
        )
        .unwrap();
        assert!(build_login_account_summaries(&conn, &dek, &id).is_err());
    }

    #[test]
    fn account_aware_field_resolution_fails_closed_for_ambiguous_or_unknown_accounts() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let accounts = serialize_login_accounts_blob(vec![LoginSecondaryAccount {
            id: "acct-1".to_string(),
            username: "work@example.com".to_string(),
            password: "secret-work".to_string(),
        }])
        .unwrap();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Example".to_string()),
                ("url".to_string(), "https://example.com".to_string()),
                ("username".to_string(), "primary@example.com".to_string()),
                ("password".to_string(), "secret-primary".to_string()),
                (FIELD_ACCOUNTS.to_string(), accounts),
            ],
            None,
        )
        .unwrap();

        let requested = vec!["username".to_string(), "password".to_string()];
        assert!(get_login_account_fields(&conn, &dek, &id, &requested, None).is_err());
        assert!(get_login_account_fields(&conn, &dek, &id, &requested, Some("missing")).is_err());
        assert!(
            get_login_account_fields(&conn, &dek, &id, &["notes".to_string()], Some("acct-1"))
                .is_err()
        );

        let secondary =
            get_login_account_fields(&conn, &dek, &id, &requested, Some("acct-1")).unwrap();
        assert_eq!(
            secondary.get("username").map(String::as_str),
            Some("work@example.com")
        );
        assert_eq!(
            secondary.get("password").map(String::as_str),
            Some("secret-work")
        );

        update_item(
            &conn,
            &dek,
            &id,
            &[(FIELD_ACCOUNTS.to_string(), "not-json".to_string())],
        )
        .unwrap();
        assert!(get_login_account_fields(&conn, &dek, &id, &requested, None).is_err());
        assert!(
            get_login_account_fields(&conn, &dek, &id, &requested, Some(PRIMARY_ACCOUNT_ID))
                .is_err()
        );
    }

    #[test]
    fn primary_only_login_without_accounts_field_still_releases_primary_fields() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Example".to_string()),
                ("url".to_string(), "https://example.com".to_string()),
                ("username".to_string(), "primary@example.com".to_string()),
                ("password".to_string(), "secret-primary".to_string()),
            ],
            None,
        )
        .unwrap();

        let requested = vec!["username".to_string(), "password".to_string()];
        let primary = get_login_account_fields(&conn, &dek, &id, &requested, None).unwrap();
        assert_eq!(
            primary.get("username").map(String::as_str),
            Some("primary@example.com")
        );
        assert_eq!(
            primary.get("password").map(String::as_str),
            Some("secret-primary")
        );

        let summaries = build_login_account_summaries(&conn, &dek, &id).unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].account_id, PRIMARY_ACCOUNT_ID);
    }

    #[test]
    fn raw_export_import_preserves_encrypted_accounts_field() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let accounts = serialize_login_accounts_blob(vec![LoginSecondaryAccount {
            id: "acct-1".to_string(),
            username: "work@example.com".to_string(),
            password: "secret-work".to_string(),
        }])
        .unwrap();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Example".to_string()),
                ("url".to_string(), "https://example.com".to_string()),
                ("username".to_string(), "primary@example.com".to_string()),
                ("password".to_string(), "secret-primary".to_string()),
                (FIELD_ACCOUNTS.to_string(), accounts.clone()),
            ],
            None,
        )
        .unwrap();
        let raw = list_all_items_raw(&conn).unwrap();
        let raw_accounts = raw[0]
            .fields
            .iter()
            .find(|field| field.name == FIELD_ACCOUNTS)
            .unwrap();
        assert!(
            !raw_accounts
                .ciphertext
                .windows(b"work@example.com".len())
                .any(|w| w == b"work@example.com"),
            "accounts field must remain encrypted in raw export rows"
        );

        let imported = open_in_memory().unwrap();
        import_item_raw(&imported, &raw[0]).unwrap();
        let detail = get_item(&imported, &dek, &id).unwrap();
        let map: std::collections::HashMap<&str, &str> = detail
            .fields
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        assert_eq!(map.get(FIELD_ACCOUNTS), Some(&accounts.as_str()));
    }

    #[test]
    fn test_get_login_fields_returns_decrypted() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Test".to_string()),
                ("url".to_string(), "https://test.com".to_string()),
                ("username".to_string(), "alice".to_string()),
                ("password".to_string(), "s3cret!".to_string()),
            ],
            None,
        )
        .unwrap();

        let fields = get_login_fields(
            &conn,
            &dek,
            &id,
            &["username".to_string(), "password".to_string()],
        )
        .unwrap();

        assert_eq!(fields.get("username").map(|s| s.as_str()), Some("alice"));
        assert_eq!(fields.get("password").map(|s| s.as_str()), Some("s3cret!"));
        assert_eq!(fields.len(), 2);
    }

    #[test]
    fn test_login_item_matches_url_ignores_query_hash_and_rejects_wrong_path() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Test".to_string()),
                ("url".to_string(), "https://test.com/login".to_string()),
            ],
            None,
        )
        .unwrap();

        assert!(
            login_item_matches_url(&conn, &dek, &id, "https://test.com/login?next=1#top").unwrap()
        );
        assert!(!login_item_matches_url(&conn, &dek, &id, "https://test.com/admin").unwrap());
    }

    #[test]
    fn test_get_login_fields_unknown_id_errors() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let err =
            get_login_fields(&conn, &dek, "nonexistent-id", &["username".to_string()]).unwrap_err();
        assert!(matches!(err, DbError::ItemNotFound { .. }));
    }

    #[test]
    fn test_get_login_fields_missing_field_returns_empty_value() {
        let conn = open_in_memory().unwrap();
        let dek = test_dek();
        let id = create_item(
            &conn,
            &dek,
            CATEGORY_LOGIN,
            &[
                ("title".to_string(), "Test".to_string()),
                ("username".to_string(), "bob".to_string()),
            ],
            None,
        )
        .unwrap();

        // Request a field that doesn't exist on this item
        let fields = get_login_fields(
            &conn,
            &dek,
            &id,
            &["username".to_string(), "password".to_string()],
        )
        .unwrap();

        assert_eq!(fields.get("username").map(|s| s.as_str()), Some("bob"));
        // password field does not exist → not in the map
        assert!(!fields.contains_key("password"));
    }
}
