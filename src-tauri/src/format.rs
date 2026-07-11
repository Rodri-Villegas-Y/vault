//! `.vault` portable envelope — binary format encode/decode + Borsh payload +
//! export/import crypto (Unit 4).
//!
//! ## `.vault` binary layout (`design.md`)
//!
//! ```text
//! offset  bytes  field
//! 0       4      magic = b"VULT"
//! 4       2      version (u16 LE) — MVP = 1; importer rejects != 1
//! 6       4      argon2_m (u32 LE)
//! 10      4      argon2_t (u32 LE)
//! 14      4      argon2_p (u32 LE)
//! 18      32     pw_salt
//! 50      32     mnem_salt
//! 82      12     nonce                 (exporter draws a fresh nonce per file)
//! 94      N      ciphertext+tag        (ChaCha20-Poly1305 of Borsh(VaultPayloadVersioned))
//! ```
//!
//! The envelope is self-contained: it carries its own Argon2id salt so the
//! file is decryptable on a fresh machine with ONLY the master password that
//! exported it (no in-app DEK required) — same trust model as a Bitwarden
//! `.json` export. The inner payload carries the password wrap and keeps legacy
//! mnemonic fields only for import compatibility; new V1 exports write an empty
//! `mnem_wrap`.
//!
//! ### Crypto model
//!
//! Export derives a key-encryption key (KEK) from the master password via
//! Argon2id using the vault's `pw_salt` (the same salt stored in `vault_meta`),
//! then ChaCha20-Poly1305 seals the Borsh payload under that KEK. Import
//! re-derives the KEK from the master password and the salt read straight out
//! of the file header (the filecart is self-contained), decrypts, and writes a
//! fresh `active.db` with the same salts, wraps, items, and per-field
//! ciphertext as the source.
//!
//! ### Domain separation
//!
//! The AEAD-AAD bound to the `.vault` envelope is a fixed constant
//! `b"vault::file"` so a field ciphertext or DEK wrap can never be replayed as
//! a `.vault` envelope (and vice versa) — same defense-in-depth the DEK wraps
//! already use.

use std::fmt;

use borsh::{BorshDeserialize, BorshSerialize};

use crate::crypto;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// File magic: ASCII `VULT` at offset 0.
pub const MAGIC: &[u8; 4] = b"VULT";

/// Supported `.vault` format version for the MVP. The importer rejects any
/// other value with a named unsupported version (data-portability spec).
pub const SUPPORTED_VERSION: u16 = 1;

/// Header byte length: magic(4) + version(2) + m(4) + t(4) + p(4) +
/// pw_salt(32) + mnem_salt(32) + nonce(12) = 94.
pub const HEADER_LEN: usize = 4 + 2 + 4 + 4 + 4 + crypto::ARGON2_SALT_LEN * 2 + crypto::NONCE_LEN;

/// Associated data bound to every `.vault` envelope ciphertext. Domain
/// separates the file envelope from per-field and DEK-wrap ciphertext so an
/// attacker cannot replay one AEAD blob as another.
const VAULT_FILE_AAD: &[u8] = b"vault::file";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors raised by the `.vault` format layer.
#[derive(Debug)]
pub enum FormatError {
    /// File shorter than the header or magic mismatch.
    BadHeader(&'static str),
    /// Version field is not supported by this importer. Carries the offending
    /// version so the caller can produce a "version N is not supported"
    /// message (data-portability spec scenario: reject unsupported version).
    UnsupportedVersion { got: u16, supported: u16 },
    /// Borsh payload failed to deserialize — wrong key (silent failure here;
    /// AEAD tag already authenticated) or a truncated/corrupt payload.
    PayloadDecode(String),
    /// Underlying crypto failure (Argon2id derivation or AEAD open). On import
    /// this usually means "wrong master password" or a tampered ciphertext.
    Crypto(crate::crypto::CryptoError),
}

impl fmt::Display for FormatError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BadHeader(msg) => write!(f, "invalid .vault header: {msg}"),
            Self::UnsupportedVersion { got, supported } => {
                write!(
                    f,
                    "unsupported .vault format version {got} (this build supports version {supported})"
                )
            }
            Self::PayloadDecode(msg) => {
                write!(f, ".vault payload deserialization failed: {msg}")
            }
            Self::Crypto(e) => write!(f, ".vault crypto error: {e}"),
        }
    }
}

impl std::error::Error for FormatError {}

impl From<crate::crypto::CryptoError> for FormatError {
    fn from(e: crate::crypto::CryptoError) -> Self {
        Self::Crypto(e)
    }
}

// ---------------------------------------------------------------------------
// Binary header encode/decode  (task 4.1)
// ---------------------------------------------------------------------------

/// The parsed `.vault` envelope: the verbatim header fields plus the
/// ciphertext+tag body waiting to be decrypted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedVault {
    pub version: u16,
    pub argon2_m: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    pub pw_salt: [u8; crypto::ARGON2_SALT_LEN],
    pub mnem_salt: [u8; crypto::ARGON2_SALT_LEN],
    pub nonce: [u8; crypto::NONCE_LEN],
    /// ChaCha20-Poly1305 ciphertext body, including the trailing 16-byte tag.
    pub ct_with_tag: Vec<u8>,
}

/// Encode the `.vault` envelope from its parts.
///
/// `params` carries the Argon2id cost parameters that the importer MUST use to
/// re-derive the KEK (they are written into the header). `nonce` is the
/// 12-byte AEAD nonce the exporter drew; `ct_with_tag` is the
/// ciphertext||tag body produced by ChaCha20-Poly1305.
///
/// The eight parameters mirror the `.vault` wire-format header fields
/// one-to-one (see the module-level layout diagram); collapsing them into a
/// struct would add ceremony without decoupling anything — `encode` is a
/// pure byte assembler.
#[allow(clippy::too_many_arguments)]
pub fn encode(
    version: u16,
    argon2_m: u32,
    argon2_t: u32,
    argon2_p: u32,
    pw_salt: &[u8; crypto::ARGON2_SALT_LEN],
    mnem_salt: &[u8; crypto::ARGON2_SALT_LEN],
    nonce: &[u8; crypto::NONCE_LEN],
    ct_with_tag: &[u8],
) -> Vec<u8> {
    let mut out = Vec::with_capacity(HEADER_LEN + ct_with_tag.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&version.to_le_bytes());
    out.extend_from_slice(&argon2_m.to_le_bytes());
    out.extend_from_slice(&argon2_t.to_le_bytes());
    out.extend_from_slice(&argon2_p.to_le_bytes());
    out.extend_from_slice(pw_salt);
    out.extend_from_slice(mnem_salt);
    out.extend_from_slice(nonce);
    out.extend_from_slice(ct_with_tag);
    out
}

/// Decode the `.vault` envelope from raw bytes.
///
/// Validates the magic, rejects versions other than [`SUPPORTED_VERSION`] with
/// a named [`FormatError::UnsupportedVersion`], and returns the structured
/// parts. Decryption happens later in [`import_vault_from_bytes`] (this split
/// lets callers test the header/version rejection path without performing
/// Argon2id).
pub fn decode(bytes: &[u8]) -> Result<ParsedVault, FormatError> {
    if bytes.len() < HEADER_LEN {
        return Err(FormatError::BadHeader("file is shorter than the header"));
    }
    if &bytes[0..4] != MAGIC {
        return Err(FormatError::BadHeader("magic bytes are not 'VULT'"));
    }
    let version = u16::from_le_bytes([bytes[4], bytes[5]]);
    if version != SUPPORTED_VERSION {
        return Err(FormatError::UnsupportedVersion {
            got: version,
            supported: SUPPORTED_VERSION,
        });
    }
    let argon2_m = u32::from_le_bytes([bytes[6], bytes[7], bytes[8], bytes[9]]);
    let argon2_t = u32::from_le_bytes([bytes[10], bytes[11], bytes[12], bytes[13]]);
    let argon2_p = u32::from_le_bytes([bytes[14], bytes[15], bytes[16], bytes[17]]);

    let mut pw_salt = [0u8; crypto::ARGON2_SALT_LEN];
    pw_salt.copy_from_slice(&bytes[18..18 + crypto::ARGON2_SALT_LEN]);
    let mut mnem_salt = [0u8; crypto::ARGON2_SALT_LEN];
    mnem_salt.copy_from_slice(&bytes[50..50 + crypto::ARGON2_SALT_LEN]);
    let mut nonce = [0u8; crypto::NONCE_LEN];
    nonce.copy_from_slice(&bytes[82..82 + crypto::NONCE_LEN]);

    let ct_with_tag = bytes[HEADER_LEN..].to_vec();
    if ct_with_tag.len() < crypto::TAG_LEN {
        return Err(FormatError::BadHeader(
            "ciphertext body is shorter than the AEAD tag",
        ));
    }
    Ok(ParsedVault {
        version,
        argon2_m,
        argon2_t,
        argon2_p,
        pw_salt,
        mnem_salt,
        nonce,
        ct_with_tag,
    })
}

// ---------------------------------------------------------------------------
// Borsh payload  (task 4.2)
// ---------------------------------------------------------------------------

/// One encrypted field in the payload. The `ciphertext` is the
/// `nonce || ciphertext || tag` blob produced by [`crypto::seal`] under the
/// source vault's DEK — copied verbatim so the imported vault can decrypt it
/// with the same DEK carried via the payload's `pw_wrap`.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct FieldDto {
    pub field_name: String,
    pub ciphertext: Vec<u8>,
    pub field_order: i32,
}

/// One legacy item in the flat V0 payload. Plaintext metadata plus sealed
/// per-field blobs.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct ItemDtoV0 {
    pub id: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    /// Optional non-sensitive icon key (plaintext metadata).
    pub icon_key: Option<String>,
    pub fields: Vec<FieldDto>,
}

/// One current item in the V1 payload, including the additive favorite flag.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct ItemDtoV1 {
    pub id: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub icon_key: Option<String>,
    pub favorite: bool,
    pub fields: Vec<FieldDto>,
}

/// The legacy flat payload of a `.vault` envelope.
///
/// Carries everything the importer needs to reconstruct a fully usable
/// `active.db`: the item/field rows (with raw ciphertext), the source vault's
/// `pw_wrap`, legacy ignored `mnem_wrap`/`mnemonic_ack`, session config, and the
/// creation timestamp + Argon2id parameters. The password wrap plus the salt in
/// the file header let the imported vault re-use the SAME DEK so all per-field
/// ciphertext and the master-password recovery path work byte-for-byte.
///
/// **Deviation from the literal prompt schema** (which listed only `db_id`,
/// `created_at`, `items`, and `argon2 m/t/p`): the prompt's schema would not
/// let the importer reconstruct a working vault — without `pw_wrap` it has no
/// DEK and no recovery path. The fields below extend the
/// prompt schema with exactly what `vault_meta` needs at import time.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct VaultPayloadV0 {
    pub db_id: String,
    pub created_at: i64,
    pub items: Vec<ItemDtoV0>,
    pub argon2_m: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    /// The source vault's `pw_wrap` (DEK wrapped under the password KEK with
    /// `pw_salt`). Imported verbatim so the imported vault unlocks with the
    /// same master password.
    pub pw_wrap: Vec<u8>,
    /// Legacy mnemonic wrap bytes. Accepted for V0 compatibility, then ignored
    /// so imported vaults remain master-password-only.
    pub mnem_wrap: Vec<u8>,
    /// Legacy mnemonic acknowledgement. Accepted for V0 compatibility, then
    /// ignored because the product no longer has a mnemonic confirmation flow.
    pub mnemonic_ack: bool,
    pub session_timeout_sec: u32,
    pub clipboard_clear_sec: u32,
}

impl VaultPayloadV0 {
    pub fn into_v1_items(self) -> Vec<ItemDtoV1> {
        self.items
            .into_iter()
            .map(|item| ItemDtoV1 {
                id: item.id,
                category: item.category,
                created_at: item.created_at,
                updated_at: item.updated_at,
                icon_key: item.icon_key,
                favorite: false,
                fields: item.fields,
            })
            .collect()
    }
}

/// The current payload of a `.vault` envelope.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct VaultPayloadV1 {
    pub db_id: String,
    pub created_at: i64,
    pub items: Vec<ItemDtoV1>,
    pub argon2_m: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    pub pw_wrap: Vec<u8>,
    pub mnem_wrap: Vec<u8>,
    pub mnemonic_ack: bool,
    pub session_timeout_sec: u32,
    pub clipboard_clear_sec: u32,
}

/// Short-lived compatibility shape for the reverted quick-PIN export experiment.
/// These fields are intentionally dropped on import so portable vaults remain
/// master-password-only.
#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
struct VaultPayloadV1WithQuickUnlock {
    pub db_id: String,
    pub created_at: i64,
    pub items: Vec<ItemDtoV1>,
    pub argon2_m: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    pub pw_wrap: Vec<u8>,
    pub mnem_wrap: Vec<u8>,
    pub mnemonic_ack: bool,
    pub session_timeout_sec: u32,
    pub clipboard_clear_sec: u32,
    pub quick_wrap: Vec<u8>,
    pub quick_salt: Vec<u8>,
}

impl From<VaultPayloadV1WithQuickUnlock> for VaultPayloadV1 {
    fn from(value: VaultPayloadV1WithQuickUnlock) -> Self {
        Self {
            db_id: value.db_id,
            created_at: value.created_at,
            items: value.items,
            argon2_m: value.argon2_m,
            argon2_t: value.argon2_t,
            argon2_p: value.argon2_p,
            pw_wrap: value.pw_wrap,
            mnem_wrap: vec![],
            mnemonic_ack: false,
            session_timeout_sec: value.session_timeout_sec,
            clipboard_clear_sec: value.clipboard_clear_sec,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub enum VaultPayloadVersioned {
    V0(VaultPayloadV0),
    V1(VaultPayloadV1),
}

#[derive(Clone, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
enum VaultPayloadVersionedWithQuickUnlock {
    V0(VaultPayloadV0),
    V1(VaultPayloadV1WithQuickUnlock),
}

impl VaultPayloadVersioned {
    pub fn into_v1_compatible(self) -> VaultPayloadV1 {
        match self {
            Self::V1(mut payload) => {
                payload.mnem_wrap = vec![];
                payload
            }
            Self::V0(payload) => {
                let VaultPayloadV0 {
                    db_id,
                    created_at,
                    items,
                    argon2_m,
                    argon2_t,
                    argon2_p,
                    pw_wrap,
                    mnem_wrap: _,
                    mnemonic_ack: _,
                    session_timeout_sec,
                    clipboard_clear_sec,
                } = payload;
                let items = items
                    .into_iter()
                    .map(|item| ItemDtoV1 {
                        id: item.id,
                        category: item.category,
                        created_at: item.created_at,
                        updated_at: item.updated_at,
                        icon_key: item.icon_key,
                        favorite: false,
                        fields: item.fields,
                    })
                    .collect();
                VaultPayloadV1 {
                    db_id,
                    created_at,
                    items,
                    argon2_m,
                    argon2_t,
                    argon2_p,
                    pw_wrap,
                    mnem_wrap: vec![],
                    mnemonic_ack: false,
                    session_timeout_sec,
                    clipboard_clear_sec,
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Export + import crypto  (tasks 4.3 + 4.4)
// ---------------------------------------------------------------------------

/// Encrypt a [`VaultPayloadV1`] into `.vault` bytes.
///
/// `master_password` is the live master password that exported the vault; it
/// is Argon2id-derived against `pw_salt` (which is also written into the file
/// header) to produce the envelope KEK. The payload is Borsh-serialized then
/// sealed with ChaCha20-Poly1305 under that KEK (AAD = `b"vault::file"`).
///
/// The exporter is self-contained: the file's own salt lets the importer
/// re-derive the KEK from only the master password + the file.
pub fn export_vault_to_bytes(
    master_password: &str,
    pw_salt: &[u8; crypto::ARGON2_SALT_LEN],
    mnem_salt: &[u8; crypto::ARGON2_SALT_LEN],
    argon2_params: &crypto::Argon2Params,
    payload: &VaultPayloadV1,
) -> Result<Vec<u8>, FormatError> {
    let kek = crypto::derive_key(master_password.as_bytes(), pw_salt, argon2_params)?;
    let mut payload = payload.clone();
    payload.mnem_wrap = vec![];
    let versioned = VaultPayloadVersioned::V1(payload);
    let payload_bytes =
        borsh::to_vec(&versioned).map_err(|e| FormatError::PayloadDecode(e.to_string()))?;

    // `crypto::seal` returns `nonce || ct || tag` and draws a fresh 12-byte
    // nonce from OsRng on every call. We split that blob so the header carries
    // the nonce and the body carries `ct || tag`, exactly matching the
    // `.vault` layout.
    let blob = crypto::seal(kek.as_slice(), &payload_bytes, VAULT_FILE_AAD)?;
    debug_assert!(blob.len() >= crypto::NONCE_LEN + crypto::TAG_LEN);

    let (nonce_bytes, ct_with_tag) = blob.split_at(crypto::NONCE_LEN);
    let mut nonce = [0u8; crypto::NONCE_LEN];
    nonce.copy_from_slice(nonce_bytes);

    Ok(encode(
        SUPPORTED_VERSION,
        argon2_params.m_cost,
        argon2_params.t_cost,
        argon2_params.p_cost,
        pw_salt,
        mnem_salt,
        &nonce,
        ct_with_tag,
    ))
}

/// Decrypt `.vault` bytes into a [`VaultPayloadVersioned`] using the supplied master
/// password.
///
/// Steps (per task 4.4):
/// 1. [`decode`] the envelope — validates magic and rejects unsupported
///    versions with a named [`FormatError::UnsupportedVersion`].
/// 2. Re-derive the KEK with Argon2id(master password, pw_salt-from-header,
///    params-from-header).
/// 3. Reassemble `nonce || ct || tag` and ChaCha20-Poly1305-open under the KEK
///    (AAD = `b"vault::file"`). Wrong master password →
///    [`crypto::CryptoError::DecryptFailed`] surfaced as
///    [`FormatError::Crypto`].
/// 4. Borsh-deserialize the plaintext into [`VaultPayloadVersioned`], falling
///    back to legacy [`VaultPayloadV0`] bytes when there is no enum tag.
///
/// This function is pure I/O — no state, no DB writes. The command layer
/// (Unit 4 task 4.5) orchestrates the demote-then-write-active sequence from
/// the returned payload.
pub fn import_vault_from_bytes(
    bytes: &[u8],
    master_password: &str,
) -> Result<VaultPayloadVersioned, FormatError> {
    let parsed = decode(bytes)?;
    let params = crypto::Argon2Params {
        m_cost: parsed.argon2_m,
        t_cost: parsed.argon2_t,
        p_cost: parsed.argon2_p,
    };
    let kek = crypto::derive_key(master_password.as_bytes(), &parsed.pw_salt, &params)?;

    // `crypto::open` consumes `nonce || ct || tag`; reconstruct that layout
    // from the header nonce + body in one allocation.
    let mut blob = Vec::with_capacity(parsed.nonce.len() + parsed.ct_with_tag.len());
    blob.extend_from_slice(&parsed.nonce);
    blob.extend_from_slice(&parsed.ct_with_tag);

    let payload_bytes = crypto::open(kek.as_slice(), &blob, VAULT_FILE_AAD)?;
    VaultPayloadVersioned::try_from_slice(&payload_bytes)
        .or_else(|_| {
            VaultPayloadVersionedWithQuickUnlock::try_from_slice(&payload_bytes).map(|payload| {
                match payload {
                    VaultPayloadVersionedWithQuickUnlock::V0(payload) => {
                        VaultPayloadVersioned::V0(payload)
                    }
                    VaultPayloadVersionedWithQuickUnlock::V1(payload) => {
                        VaultPayloadVersioned::V1(payload.into())
                    }
                }
            })
        })
        .or_else(|_| VaultPayloadV0::try_from_slice(&payload_bytes).map(VaultPayloadVersioned::V0))
        .map_err(|e| FormatError::PayloadDecode(e.to_string()))
}

// ===========================================================================
// Tests  (task 4.6 — format portion)
// ===========================================================================

#[cfg(test)]
mod tests {
    use super::*;

    /// Light Argon2id parameters so the format tests run in seconds, not
    /// minutes. Same math, lower cost. Mirrors the crypto-test helper.
    fn fast_params() -> crypto::Argon2Params {
        crypto::Argon2Params {
            m_cost: 8 * 1024,
            t_cost: 1,
            p_cost: 1,
        }
    }

    fn fixed_salts() -> ([u8; 32], [u8; 32]) {
        ([0x11u8; 32], [0x22u8; 32])
    }

    fn sample_payload() -> VaultPayloadV1 {
        VaultPayloadV1 {
            db_id: "db-abcdef".to_string(),
            created_at: 1_700_000_000,
            items: vec![ItemDtoV1 {
                id: "11111111-2222-4333-8444-555555555555".to_string(),
                category: "login".to_string(),
                created_at: 1_700_000_001,
                updated_at: 1_700_000_002,
                icon_key: Some("github.com".to_string()),
                favorite: true,
                fields: vec![
                    FieldDto {
                        field_name: "title".to_string(),
                        ciphertext: vec![0u8; 12 + 6 + 16],
                        field_order: 0,
                    },
                    FieldDto {
                        field_name: "password".to_string(),
                        ciphertext: vec![0xffu8; 12 + 9 + 16],
                        field_order: 1,
                    },
                ],
            }],
            argon2_m: fast_params().m_cost,
            argon2_t: fast_params().t_cost,
            argon2_p: fast_params().p_cost,
            pw_wrap: vec![0xaau8; 60],
            mnem_wrap: vec![0xbbu8; 60],
            mnemonic_ack: true,
            session_timeout_sec: 300,
            clipboard_clear_sec: 30,
        }
    }

    // --- task 4.1: header en/decode round-trip ---

    #[test]
    fn encode_decode_header_round_trip() {
        let (pw_salt, mnem_salt) = fixed_salts();
        let nonce = [0x77u8; 12];
        let body = vec![0xabu8; 200];
        let bytes = encode(
            SUPPORTED_VERSION,
            65_536,
            3,
            4,
            &pw_salt,
            &mnem_salt,
            &nonce,
            &body,
        );
        assert_eq!(bytes.len(), HEADER_LEN + body.len());
        let parsed = decode(&bytes).unwrap();
        assert_eq!(parsed.version, SUPPORTED_VERSION);
        assert_eq!(parsed.argon2_m, 65_536);
        assert_eq!(parsed.argon2_t, 3);
        assert_eq!(parsed.argon2_p, 4);
        assert_eq!(parsed.pw_salt, pw_salt);
        assert_eq!(parsed.mnem_salt, mnem_salt);
        assert_eq!(parsed.nonce, nonce);
        assert_eq!(parsed.ct_with_tag, body);
    }

    #[test]
    fn decode_rejects_bad_magic() {
        let mut bytes = encode(
            SUPPORTED_VERSION,
            1,
            1,
            1,
            &[0u8; 32],
            &[0u8; 32],
            &[0u8; 12],
            &[0u8; 32],
        );
        bytes[0] = b'X';
        let err = decode(&bytes).unwrap_err();
        assert!(matches!(err, FormatError::BadHeader(_)));
    }

    #[test]
    fn decode_rejects_short_file() {
        let too_short = vec![0u8; HEADER_LEN - 1];
        let err = decode(&too_short).unwrap_err();
        assert!(matches!(err, FormatError::BadHeader(_)));
    }

    // --- task 4.6: version rejection (named unsupported version) ---

    #[test]
    fn decode_rejects_unsupported_version_with_named_version() {
        // Hand-craft a header with version = 999.
        let mut bytes = Vec::new();
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(&999u16.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&[0u8; 32]); // pw_salt
        bytes.extend_from_slice(&[0u8; 32]); // mnem_salt
        bytes.extend_from_slice(&[0u8; 12]); // nonce
        bytes.extend_from_slice(&[0u8; 32]); // ct+tag (just enough)
        let err = decode(&bytes).unwrap_err();
        match err {
            FormatError::UnsupportedVersion { got, supported } => {
                assert_eq!(got, 999);
                assert_eq!(supported, SUPPORTED_VERSION);
                let msg = format!("{err}");
                assert!(msg.contains("999"), "error message names the bad version");
            }
            other => panic!("expected UnsupportedVersion, got {other:?}"),
        }
    }

    #[test]
    fn decode_rejects_body_shorter_than_tag() {
        // Header fine but body too short for an AEAD tag.
        let mut bytes = Vec::new();
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(&SUPPORTED_VERSION.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&1u32.to_le_bytes());
        bytes.extend_from_slice(&[0u8; 32]); // pw_salt
        bytes.extend_from_slice(&[0u8; 32]); // mnem_salt
        bytes.extend_from_slice(&[0u8; 12]); // nonce
        bytes.extend_from_slice(&[0u8; 5]); // body shorter than 16-byte tag
        let err = decode(&bytes).unwrap_err();
        assert!(matches!(err, FormatError::BadHeader(_)));
    }

    // --- task 4.6: export/import round-trip ---

    #[test]
    fn export_import_round_trip_recovers_payload() {
        let (pw_salt, mnem_salt) = fixed_salts();
        let params = fast_params();
        let payload = sample_payload();
        let bytes = export_vault_to_bytes(
            "correct horse battery staple",
            &pw_salt,
            &mnem_salt,
            &params,
            &payload,
        )
        .unwrap();
        let recovered = import_vault_from_bytes(&bytes, "correct horse battery staple").unwrap();
        match recovered {
            VaultPayloadVersioned::V1(recovered) => {
                let mut expected = payload;
                expected.mnem_wrap = vec![];
                assert_eq!(recovered, expected);
            }
            VaultPayloadVersioned::V0(_) => panic!("new export must import as V1"),
        }
    }

    #[test]
    fn import_with_wrong_password_fails() {
        let (pw_salt, mnem_salt) = fixed_salts();
        let params = fast_params();
        let payload = sample_payload();
        let bytes = export_vault_to_bytes(
            "correct horse battery staple",
            &pw_salt,
            &mnem_salt,
            &params,
            &payload,
        )
        .unwrap();
        let err = import_vault_from_bytes(&bytes, "wrong-password").unwrap_err();
        assert!(matches!(err, FormatError::Crypto(_)), "got {err:?}");
    }

    #[test]
    fn import_with_truncated_payload_fails_header_or_crypto() {
        let (pw_salt, mnem_salt) = fixed_salts();
        let params = fast_params();
        let payload = sample_payload();
        let mut bytes =
            export_vault_to_bytes("pw-supercorrect", &pw_salt, &mnem_salt, &params, &payload)
                .unwrap();
        // Drop half the body: header still parses, AEAD open fails (too short).
        let half = HEADER_LEN + (bytes.len() - HEADER_LEN) / 2;
        bytes.truncate(half);
        let err = import_vault_from_bytes(&bytes, "pw-supercorrect").unwrap_err();
        // Either header rejects a too-short body, or AEAD reject a truncated ct.
        assert!(
            matches!(err, FormatError::BadHeader(_) | FormatError::Crypto(_)),
            "got {err:?}"
        );
    }

    // --- task 4.6: golden blob ---
    //
    // A fixed known-good `.vault` blob the importer MUST be able to parse the
    // header of (magic+version+params+salts+nonce+body-length), proving the
    // wire format is stable. We can't fix the Argon2id ciphertext (it depends
    // on the password KEK), so the golden fixture locks just the header — the
    // export side writes the identical bytes when given the same inputs.

    #[test]
    fn golden_header_blob_is_stable() {
        // Build a header with fixed everything and a 32-byte placeholder body.
        let (pw_salt, mnem_salt) = fixed_salts();
        let nonce = [0x77u8; 12];
        let body = vec![0xCDu8; 32];
        let bytes = encode(
            SUPPORTED_VERSION,
            65_536,
            3,
            4,
            &pw_salt,
            &mnem_salt,
            &nonce,
            &body,
        );

        // Construct the same expected bytes by hand, byte-for-byte.
        let mut expected = Vec::new();
        expected.extend_from_slice(b"VULT");
        expected.extend_from_slice(&1u16.to_le_bytes()); // version
        expected.extend_from_slice(&65_536u32.to_le_bytes()); // m
        expected.extend_from_slice(&3u32.to_le_bytes()); // t
        expected.extend_from_slice(&4u32.to_le_bytes()); // p
        expected.extend_from_slice(&pw_salt); // 32B
        expected.extend_from_slice(&mnem_salt); // 32B
        expected.extend_from_slice(&nonce); // 12B
        expected.extend_from_slice(&body); // 32B body

        assert_eq!(bytes, expected, "golden header bytes must be byte-stable");

        // And the imported header parses back to the same inputs.
        let parsed = decode(&bytes).unwrap();
        assert_eq!(parsed.version, 1);
        assert_eq!(parsed.argon2_m, 65_536);
        assert_eq!(parsed.argon2_t, 3);
        assert_eq!(parsed.argon2_p, 4);
        assert_eq!(parsed.pw_salt, pw_salt);
        assert_eq!(parsed.mnem_salt, mnem_salt);
        assert_eq!(parsed.nonce, nonce);
        assert_eq!(parsed.ct_with_tag, body);
    }

    // --- Borsh payload round-trip (task 4.2) ---

    #[test]
    fn payload_borsh_round_trip() {
        let payload = sample_payload();
        let bytes = borsh::to_vec(&payload).unwrap();
        let recovered = VaultPayloadV1::try_from_slice(&bytes).unwrap();
        assert_eq!(recovered, payload);
    }

    #[test]
    fn payload_includes_item_with_option_icon_key() {
        // An item with icon_key = None must round-trip too (covers the
        // Option<String> Borsh encoding path).
        let payload = VaultPayloadV1 {
            db_id: "db-x".to_string(),
            created_at: 1,
            items: vec![ItemDtoV1 {
                id: "id-x".to_string(),
                category: "note".to_string(),
                created_at: 2,
                updated_at: 3,
                icon_key: None,
                favorite: false,
                fields: vec![],
            }],
            argon2_m: 1,
            argon2_t: 1,
            argon2_p: 1,
            pw_wrap: vec![],
            mnem_wrap: vec![],
            mnemonic_ack: false,
            session_timeout_sec: 60,
            clipboard_clear_sec: 15,
        };
        let bytes = borsh::to_vec(&payload).unwrap();
        let recovered = VaultPayloadV1::try_from_slice(&bytes).unwrap();
        assert_eq!(recovered.items.len(), 1);
        assert!(recovered.items[0].icon_key.is_none());
        assert!(recovered.items[0].fields.is_empty());
        assert_eq!(recovered, payload);
    }

    #[test]
    fn import_legacy_payload_defaults_favorite_false_and_ignores_mnem_wrap() {
        let (pw_salt, mnem_salt) = fixed_salts();
        let params = fast_params();
        let legacy = VaultPayloadV0 {
            db_id: "legacy-db".to_string(),
            created_at: 42,
            items: vec![ItemDtoV0 {
                id: "legacy-item".to_string(),
                category: "login".to_string(),
                created_at: 43,
                updated_at: 44,
                icon_key: None,
                fields: vec![],
            }],
            argon2_m: params.m_cost,
            argon2_t: params.t_cost,
            argon2_p: params.p_cost,
            pw_wrap: vec![0xaau8; 60],
            mnem_wrap: vec![0xbbu8; 60],
            mnemonic_ack: true,
            session_timeout_sec: 300,
            clipboard_clear_sec: 30,
        };
        let payload_bytes = borsh::to_vec(&legacy).unwrap();
        let kek = crypto::derive_key(b"correct horse battery staple", &pw_salt, &params).unwrap();
        let blob = crypto::seal(kek.as_slice(), &payload_bytes, VAULT_FILE_AAD).unwrap();
        let (nonce_bytes, ct_with_tag) = blob.split_at(crypto::NONCE_LEN);
        let mut nonce = [0u8; crypto::NONCE_LEN];
        nonce.copy_from_slice(nonce_bytes);
        let bytes = encode(
            SUPPORTED_VERSION,
            params.m_cost,
            params.t_cost,
            params.p_cost,
            &pw_salt,
            &mnem_salt,
            &nonce,
            ct_with_tag,
        );

        let recovered = import_vault_from_bytes(&bytes, "correct horse battery staple").unwrap();

        match recovered {
            VaultPayloadVersioned::V0(payload) => {
                assert_eq!(payload.mnem_wrap, vec![0xbbu8; 60]);
                let compatible = VaultPayloadVersioned::V0(payload).into_v1_compatible();
                assert!(compatible.mnem_wrap.is_empty());
                assert!(!compatible.mnemonic_ack);
                assert!(!compatible.items[0].favorite);
            }
            VaultPayloadVersioned::V1(_) => {
                panic!("legacy payload must import through V0 fallback")
            }
        }
    }

    #[test]
    fn import_legacy_v1_with_quick_unlock_strips_quick_material() {
        let (pw_salt, mnem_salt) = fixed_salts();
        let params = fast_params();
        let legacy = VaultPayloadVersionedWithQuickUnlock::V1(VaultPayloadV1WithQuickUnlock {
            db_id: "legacy-v1q-db".to_string(),
            created_at: 7,
            items: vec![],
            argon2_m: params.m_cost,
            argon2_t: params.t_cost,
            argon2_p: params.p_cost,
            pw_wrap: vec![0xaau8; 60],
            mnem_wrap: vec![0xbbu8; 60],
            mnemonic_ack: true,
            session_timeout_sec: 180,
            clipboard_clear_sec: 25,
            quick_wrap: vec![0xccu8; 60],
            quick_salt: vec![0xddu8; 32],
        });
        let payload_bytes = borsh::to_vec(&legacy).unwrap();
        let kek = crypto::derive_key(b"correct horse battery staple", &pw_salt, &params).unwrap();
        let blob = crypto::seal(kek.as_slice(), &payload_bytes, VAULT_FILE_AAD).unwrap();
        let (nonce_bytes, ct_with_tag) = blob.split_at(crypto::NONCE_LEN);
        let mut nonce = [0u8; crypto::NONCE_LEN];
        nonce.copy_from_slice(nonce_bytes);
        let bytes = encode(
            SUPPORTED_VERSION,
            params.m_cost,
            params.t_cost,
            params.p_cost,
            &pw_salt,
            &mnem_salt,
            &nonce,
            ct_with_tag,
        );

        let recovered = import_vault_from_bytes(&bytes, "correct horse battery staple").unwrap();

        match recovered {
            VaultPayloadVersioned::V1(payload) => {
                assert!(payload.mnem_wrap.is_empty());
                assert!(!payload.mnemonic_ack);
                assert_eq!(payload.session_timeout_sec, 180);
                assert_eq!(payload.clipboard_clear_sec, 25);
            }
            VaultPayloadVersioned::V0(_) => panic!("legacy quick V1 must map into current V1"),
        }
    }
}
