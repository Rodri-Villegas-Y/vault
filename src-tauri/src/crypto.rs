//! Crypto core for the vault.
//!
//! - KDF: Argon2id (`m = 64 MiB`, `t = 3`, `p = 4`, per-vault 32-byte salt).
//! - Cipher: ChaCha20-Poly1305 with a 12-byte random nonce per field.
//! - Key model: a random 32-byte DEK, wrapped twice — once under a
//!   password-derived KEK and once under a mnemonic-entropy-derived KEK.
//! - Password generator: OsRng CSPRNG with at-least-one-char-per-enabled-class.
//!
//! All in-memory keys are wrapped in [`zeroize::Zeroizing`] so they are wiped
//! on drop. The cipher is constant-time in pure software (no AES-NI needed).

use std::fmt;

use serde::{Deserialize, Serialize};

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    ChaCha20Poly1305, Key, Nonce,
};
use rand::{rngs::OsRng, RngCore};
use zeroize::Zeroizing;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// Argon2id memory cost: 65536 KiB == 64 MiB.
pub const ARGON2_M_COST: u32 = 65_536;
/// Argon2id time cost (iterations): 3.
pub const ARGON2_T_COST: u32 = 3;
/// Argon2id parallelism (lanes): 4.
pub const ARGON2_P_COST: u32 = 4;
/// Quick-PIN Argon2id memory cost: 65536 KiB == 64 MiB.
pub const QUICK_ARGON2_M: u32 = 65_536;
/// Quick-PIN Argon2id time cost (iterations): 6.
pub const QUICK_ARGON2_T: u32 = 6;
/// Quick-PIN Argon2id parallelism (lanes): 4.
pub const QUICK_ARGON2_P: u32 = 4;
/// Argon2id salt length in bytes (per-vault, cryptographically random).
pub const ARGON2_SALT_LEN: usize = 32;
/// KDF output length in bytes (256-bit key).
pub const KDF_OUTPUT_LEN: usize = 32;
/// ChaCha20-Poly1305 nonce length in bytes.
pub const NONCE_LEN: usize = 12;
/// Poly1305 authentication tag length in bytes.
pub const TAG_LEN: usize = 16;
/// DEK length in bytes (256-bit key).
pub const DEK_LEN: usize = KDF_OUTPUT_LEN;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors returned by the crypto core.
#[derive(Debug)]
pub enum CryptoError {
    InvalidParams,
    InvalidSaltLen { expected: usize, got: usize },
    KdfFailed,
    CiphertextTooShort { needed: usize, got: usize },
    DecryptFailed,
    InvalidKeyLen { expected: usize, got: usize },
    NoClassesEnabled,
    LengthTooSmall { want: usize, classes: usize },
}

impl fmt::Display for CryptoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidParams => write!(f, "invalid Argon2id parameters"),
            Self::InvalidSaltLen { expected, got } => {
                write!(f, "salt must be {expected} bytes, got {got}")
            }
            Self::KdfFailed => write!(f, "Argon2id key derivation failed"),
            Self::CiphertextTooShort { needed, got } => {
                write!(f, "ciphertext too short: need >= {needed} bytes, got {got}")
            }
            Self::DecryptFailed => {
                write!(f, "decryption failed (wrong key or tampered ciphertext)")
            }
            Self::InvalidKeyLen { expected, got } => {
                write!(f, "key must be {expected} bytes, got {got}")
            }
            Self::NoClassesEnabled => write!(f, "no character classes enabled"),
            Self::LengthTooSmall { want, classes } => {
                write!(f, "length {want} too small for {classes} enabled classes")
            }
        }
    }
}

impl std::error::Error for CryptoError {}

// ---------------------------------------------------------------------------
// Argon2id KDF  (task 1.1)
// ---------------------------------------------------------------------------

/// Persisted Argon2id parameters. Stored in `vault_meta` so future
/// re-derivation matches the values used at setup.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Argon2Params {
    /// Memory cost in KiB (1 KiB blocks).
    pub m_cost: u32,
    /// Time cost (number of iterations).
    pub t_cost: u32,
    /// Parallelism (number of lanes).
    pub p_cost: u32,
}

impl Default for Argon2Params {
    fn default() -> Self {
        Self {
            m_cost: ARGON2_M_COST,
            t_cost: ARGON2_T_COST,
            p_cost: ARGON2_P_COST,
        }
    }
}

impl Argon2Params {
    /// Build a configured [`Argon2`] instance (Argon2id, v19, 32-byte output).
    fn build(&self) -> Result<Argon2<'static>, CryptoError> {
        let params = Params::new(self.m_cost, self.t_cost, self.p_cost, Some(KDF_OUTPUT_LEN))
            .map_err(|_| CryptoError::InvalidParams)?;
        Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
    }
}

/// Generate a cryptographically random 32-byte Argon2id salt using [`OsRng`].
pub fn generate_salt() -> [u8; ARGON2_SALT_LEN] {
    let mut salt = [0u8; ARGON2_SALT_LEN];
    OsRng.fill_bytes(&mut salt);
    salt
}

/// Derive a 32-byte key from `secret` (master password bytes *or* mnemonic
/// entropy) using Argon2id with `salt` and `params`.
///
/// The returned key is wrapped in [`Zeroizing`] and is wiped from memory on
/// drop. The same `(secret, salt, params)` always yields the same key, which
/// is what makes daily unlock and recovery work.
pub fn derive_key(
    secret: &[u8],
    salt: &[u8],
    params: &Argon2Params,
) -> Result<Zeroizing<[u8; KDF_OUTPUT_LEN]>, CryptoError> {
    if salt.len() != ARGON2_SALT_LEN {
        return Err(CryptoError::InvalidSaltLen {
            expected: ARGON2_SALT_LEN,
            got: salt.len(),
        });
    }
    let argon2 = params.build()?;
    let mut out = Zeroizing::new([0u8; KDF_OUTPUT_LEN]);
    argon2
        .hash_password_into(secret, salt, out.as_mut_slice())
        .map_err(|_| CryptoError::KdfFailed)?;
    Ok(out)
}

/// Derive the ephemeral Quick-PIN KEK from a 4-6 digit PIN and in-memory salt.
///
/// The caller validates PIN shape before calling this function. This KDF is
/// intentionally harder than the master-password default (`t=6` vs `t=3`) to
/// raise the online cost of low-entropy PIN attempts while keeping the same
/// 64 MiB memory bound.
pub fn derive_quick_kek(
    pin: &[u8],
    quick_salt: &[u8; ARGON2_SALT_LEN],
) -> Result<Zeroizing<[u8; KDF_OUTPUT_LEN]>, CryptoError> {
    let params = Argon2Params {
        m_cost: QUICK_ARGON2_M,
        t_cost: QUICK_ARGON2_T,
        p_cost: QUICK_ARGON2_P,
    };
    derive_key(pin, quick_salt, &params)
}

// ---------------------------------------------------------------------------
// ChaCha20-Poly1305 per-field seal/open  (task 1.2)
// ---------------------------------------------------------------------------

/// Build a ChaCha20-Poly1305 cipher from a 32-byte key.
fn cipher(key: &[u8]) -> Result<ChaCha20Poly1305, CryptoError> {
    if key.len() != DEK_LEN {
        return Err(CryptoError::InvalidKeyLen {
            expected: DEK_LEN,
            got: key.len(),
        });
    }
    let key = Key::from_slice(key);
    Ok(ChaCha20Poly1305::new(key))
}

/// Encrypt `plaintext` under `key` with optional associated data `aad`.
///
/// Returns the blob in layout `nonce || ciphertext || tag` (12 + N + 16 bytes).
/// A fresh 12-byte nonce is drawn from [`OsRng`] on every call.
pub fn seal(key: &[u8], plaintext: &[u8], aad: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let cipher = cipher(key)?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ct = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| CryptoError::DecryptFailed)?;
    // Layout: nonce || (ciphertext || tag)
    let mut out = Vec::with_capacity(NONCE_LEN + ct.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Decrypt a blob produced by [`seal`] under `key` with the same `aad`.
///
/// The blob must be in `nonce || ciphertext || tag` layout. Returns the
/// plaintext. Authenticated decryption: any tampering or key mismatch yields
/// [`CryptoError::DecryptFailed`].
pub fn open(key: &[u8], blob: &[u8], aad: &[u8]) -> Result<Vec<u8>, CryptoError> {
    if blob.len() < NONCE_LEN + TAG_LEN {
        return Err(CryptoError::CiphertextTooShort {
            needed: NONCE_LEN + TAG_LEN,
            got: blob.len(),
        });
    }
    let cipher = cipher(key)?;
    let (nonce_bytes, ct) = blob.split_at(NONCE_LEN);
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher
        .decrypt(nonce, Payload { msg: ct, aad })
        .map_err(|_| CryptoError::DecryptFailed)
}

// ---------------------------------------------------------------------------
// DEK generation + dual wrap/unwrap  (task 1.3)
// ---------------------------------------------------------------------------

/// Associated data bound to DEK wraps to distinguish them from field blobs.
/// Prevents a field ciphertext from being mistaken for a wrapped DEK and vice
/// versa.
const DEK_WRAP_AAD: &[u8] = b"vault::dek-wrap";

/// Generate a fresh random 32-byte DEK using [`OsRng`].
pub fn generate_dek() -> Zeroizing<[u8; DEK_LEN]> {
    let mut dek = Zeroizing::new([0u8; DEK_LEN]);
    OsRng.fill_bytes(dek.as_mut_slice());
    dek
}

/// Wrap (encrypt) a DEK under a KEK. Returns `nonce || ciphertext || tag`.
///
/// `kek` is a key derived from either the master password or the mnemonic
/// entropy via [`derive_key`].
pub fn wrap_dek(dek: &[u8], kek: &[u8]) -> Result<Vec<u8>, CryptoError> {
    seal(kek, dek, DEK_WRAP_AAD)
}

/// Unwrap (decrypt) a wrapped DEK under a KEK.
///
/// Returns the DEK wrapped in [`Zeroizing`] so it is wiped on drop.
pub fn unwrap_dek(wrapped: &[u8], kek: &[u8]) -> Result<Zeroizing<[u8; DEK_LEN]>, CryptoError> {
    let mut out = Zeroizing::new([0u8; DEK_LEN]);
    let pt = open(kek, wrapped, DEK_WRAP_AAD)?;
    if pt.len() != DEK_LEN {
        return Err(CryptoError::InvalidKeyLen {
            expected: DEK_LEN,
            got: pt.len(),
        });
    }
    out.as_mut_slice().copy_from_slice(&pt);
    Ok(out)
}

// ---------------------------------------------------------------------------
// Password generator  (task 1.5)
// ---------------------------------------------------------------------------

/// Character classes for the password generator.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PasswordGenOptions {
    /// Password length. Default 20.
    pub length: usize,
    /// Include lowercase letters `a-z`.
    pub lower: bool,
    /// Include uppercase letters `A-Z`.
    pub upper: bool,
    /// Include digits `0-9`.
    pub digits: bool,
    /// Include symbols `!@#$%^&*()-_=+[]{};:,.?/~`.
    pub symbols: bool,
}

impl Default for PasswordGenOptions {
    fn default() -> Self {
        Self {
            length: 20,
            lower: true,
            upper: true,
            digits: true,
            symbols: true,
        }
    }
}

const LOWER: &[u8] = b"abcdefghijklmnopqrstuvwxyz";
const UPPER: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS: &[u8] = b"0123456789";
const SYMBOLS: &[u8] = b"!@#$%^&*()-_=+[]{};:,.?/~";

/// Pick a uniformly random element from `alphabet` using [`OsRng`].
fn pick(alphabet: &[u8]) -> u8 {
    let n = alphabet.len();
    // Rejection sampling for an unbiased choice. `limit` is the largest
    // multiple of `n` that is <= 256; values at/above it are redrawn so we
    // never expose modulo bias. For these small alphabets the rejection rate
    // is negligible.
    let limit = 256 - (256 % n);
    loop {
        let mut buf = [0u8; 1];
        OsRng.fill_bytes(&mut buf);
        let val = buf[0] as usize;
        if val < limit {
            return alphabet[val % n];
        }
    }
}

/// Generate a cryptographically strong password.
///
/// Uses [`OsRng`] for every character and guarantees at least one character
/// from each enabled class (when `length >= number_of_enabled_classes`).
/// Defaults: length 20, all four classes enabled.
pub fn generate_password(opts: &PasswordGenOptions) -> Result<String, CryptoError> {
    // Collect enabled class alphabets.
    let classes: Vec<&[u8]> = [
        (opts.lower, LOWER),
        (opts.upper, UPPER),
        (opts.digits, DIGITS),
        (opts.symbols, SYMBOLS),
    ]
    .iter()
    .copied()
    .filter(|(on, _)| *on)
    .map(|(_, a)| a)
    .collect();

    if classes.is_empty() {
        return Err(CryptoError::NoClassesEnabled);
    }
    if opts.length < classes.len() {
        return Err(CryptoError::LengthTooSmall {
            want: opts.length,
            classes: classes.len(),
        });
    }

    // Pooled alphabet of all enabled classes for the random fill.
    let pool: Vec<u8> = classes.iter().copied().flatten().copied().collect();

    let mut chars: Vec<u8> = Vec::with_capacity(opts.length);
    // Guarantee at least one char from each enabled class first.
    for class in &classes {
        chars.push(pick(class));
    }
    // Fill the rest from the pooled alphabet.
    while chars.len() < opts.length {
        chars.push(pick(&pool));
    }
    // Shuffle with Fisher-Yates using OsRng so the guaranteed chars are not
    // always at the start.
    for i in (1..chars.len()).rev() {
        let mut buf = [0u8; 1];
        OsRng.fill_bytes(&mut buf);
        let j = (buf[0] as usize) % (i + 1);
        chars.swap(i, j);
    }

    Ok(String::from_utf8(chars).expect("password alphabets are ASCII"))
}

// ===========================================================================
// Tests  (task 1.6 — crypto portion)
// ===========================================================================

#[cfg(test)]
mod tests {
    use super::*;

    // Use lighter Argon2id params for tests so the suite runs in seconds, not
    // minutes. The math of Argon2id is exercised the same way; only the cost
    // is reduced. A dedicated test below locks in the production defaults.
    fn fast_params() -> Argon2Params {
        Argon2Params {
            m_cost: 8 * 1024, // 8 MiB — well above 8*p minimum
            t_cost: 1,
            p_cost: 1,
        }
    }

    // --- Argon2id (task 1.1) ---

    #[test]
    fn argon2id_derive_is_deterministic_for_same_inputs() {
        let params = fast_params();
        let salt = generate_salt();
        let k1 = derive_key(b"correct horse battery staple", &salt, &params).unwrap();
        let k2 = derive_key(b"correct horse battery staple", &salt, &params).unwrap();
        assert_eq!(k1.as_slice(), k2.as_slice());
    }

    #[test]
    fn argon2id_different_secrets_yield_different_keys() {
        let params = fast_params();
        let salt = generate_salt();
        let k1 = derive_key(b"password-one", &salt, &params).unwrap();
        let k2 = derive_key(b"password-two", &salt, &params).unwrap();
        assert_ne!(k1.as_slice(), k2.as_slice());
    }

    #[test]
    fn argon2id_different_salts_yield_different_keys() {
        let params = fast_params();
        let s1 = generate_salt();
        let s2 = generate_salt();
        let k1 = derive_key(b"same-secret", &s1, &params).unwrap();
        let k2 = derive_key(b"same-secret", &s2, &params).unwrap();
        assert_ne!(k1.as_slice(), k2.as_slice());
    }

    #[test]
    fn argon2id_rejects_wrong_salt_length() {
        let params = fast_params();
        let bad_salt = [0u8; 16];
        let err = derive_key(b"pw", &bad_salt, &params).unwrap_err();
        assert!(matches!(err, CryptoError::InvalidSaltLen { .. }));
    }

    #[test]
    fn argon2id_salts_are_unique() {
        let s1 = generate_salt();
        let s2 = generate_salt();
        assert_ne!(s1, s2);
        assert_eq!(s1.len(), ARGON2_SALT_LEN);
    }

    #[test]
    fn argon2id_production_defaults_are_configured() {
        // Lock the design-mandated parameters so a future edit can't silently
        // weaken the KDF.
        let p = Argon2Params::default();
        assert_eq!(p.m_cost, 65_536, "must be 64 MiB");
        assert_eq!(p.t_cost, 3);
        assert_eq!(p.p_cost, 4);
        // And confirm the production params actually build + derive.
        let salt = generate_salt();
        let k = derive_key(b"production-check", &salt, &p).unwrap();
        assert_eq!(k.as_slice().len(), KDF_OUTPUT_LEN);
    }

    #[test]
    fn derive_quick_kek_uses_argon2id_64mib_6t_4p() {
        assert_eq!(QUICK_ARGON2_M, 65_536, "quick KEK must use 64 MiB");
        assert_eq!(QUICK_ARGON2_T, 6, "quick KEK must double master iterations");
        assert_eq!(QUICK_ARGON2_P, 4, "quick KEK must use 4 lanes");

        let quick_salt = generate_salt();
        let kek = derive_quick_kek(b"123456", &quick_salt).unwrap();

        assert_eq!(kek.as_slice().len(), KDF_OUTPUT_LEN);
    }

    // --- ChaCha20-Poly1305 (task 1.2) ---

    #[test]
    fn seal_open_round_trip() {
        let key = [0x42u8; 32];
        let pt = b"hello vault field";
        let blob = seal(&key, pt, b"").unwrap();
        // Layout: nonce(12) || ct || tag(16)
        assert_eq!(blob.len(), NONCE_LEN + pt.len() + TAG_LEN);
        let recovered = open(&key, &blob, b"").unwrap();
        assert_eq!(recovered, pt);
    }

    #[test]
    fn seal_open_round_trip_with_aad() {
        let key = [0x11u8; 32];
        let pt = b"username";
        let aad = b"item-abc::field-username";
        let blob = seal(&key, pt, aad).unwrap();
        let recovered = open(&key, &blob, aad).unwrap();
        assert_eq!(recovered, pt);
    }

    #[test]
    fn open_rejects_wrong_aad() {
        let key = [0x11u8; 32];
        let blob = seal(&key, b"secret", b"correct-aad").unwrap();
        let err = open(&key, &blob, b"wrong-aad").unwrap_err();
        assert!(matches!(err, CryptoError::DecryptFailed));
    }

    #[test]
    fn open_rejects_wrong_key() {
        let k1 = [0x01u8; 32];
        let k2 = [0x02u8; 32];
        let blob = seal(&k1, b"secret", b"").unwrap();
        let err = open(&k2, &blob, b"").unwrap_err();
        assert!(matches!(err, CryptoError::DecryptFailed));
    }

    #[test]
    fn open_rejects_tampered_ciphertext() {
        let key = [0x77u8; 32];
        let mut blob = seal(&key, b"tamper-me", b"").unwrap();
        // Flip a bit in the ciphertext body (after the nonce).
        let i = NONCE_LEN + 1;
        blob[i] ^= 0x01;
        let err = open(&key, &blob, b"").unwrap_err();
        assert!(matches!(err, CryptoError::DecryptFailed));
    }

    #[test]
    fn open_rejects_truncated_blob() {
        let key = [0x55u8; 32];
        let too_short = [0u8; 10];
        let err = open(&key, &too_short, b"").unwrap_err();
        assert!(matches!(err, CryptoError::CiphertextTooShort { .. }));
    }

    #[test]
    fn seal_uses_fresh_nonces() {
        let key = [0x33u8; 32];
        let b1 = seal(&key, b"same", b"").unwrap();
        let b2 = seal(&key, b"same", b"").unwrap();
        // Nonce prefix must differ with overwhelming probability.
        assert_ne!(&b1[..NONCE_LEN], &b2[..NONCE_LEN]);
    }

    #[test]
    fn seal_rejects_wrong_key_length() {
        let err = seal(&[0u8; 16], b"pt", b"").unwrap_err();
        assert!(matches!(err, CryptoError::InvalidKeyLen { .. }));
    }

    // --- ChaCha20-Poly1305 known answer test (RFC 8439, section 2.8.2) ---
    //
    // Validates the crate + our nonce/aad wiring against the canonical AEAD
    // test vector. We feed the RFC key/nonce/aad/plaintext directly to the
    // cipher (bypassing our random-nonce `seal`) so we can compare the exact
    // ciphertext+tag the RFC specifies.
    fn hex_decode(s: &str) -> Vec<u8> {
        let clean: String = s.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        (0..clean.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&clean[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn chacha20poly1305_rfc8439_known_answer() {
        let plaintext: &[u8] = b"Ladies and Gentlemen of the class of '99: \
            If I could offer you only one tip for the future, sunscreen would be it.";
        assert_eq!(plaintext.len(), 114, "RFC 8439 plaintext must be 114 bytes");

        let aad = hex_decode("50 51 52 53 c0 c1 c2 c3 c4 c5 c6 c7");
        let key = hex_decode(
            "80 81 82 83 84 85 86 87 88 89 8a 8b 8c 8d 8e 8f \
             90 91 92 93 94 95 96 97 98 99 9a 9b 9c 9d 9e 9f",
        );
        let nonce = hex_decode("07 00 00 00 40 41 42 43 44 45 46 47");

        let cipher = ChaCha20Poly1305::new(Key::from_slice(&key));
        let nonce = Nonce::from_slice(&nonce);
        let ct = cipher
            .encrypt(
                nonce,
                Payload {
                    msg: plaintext,
                    aad: &aad,
                },
            )
            .unwrap();

        // RFC 8439 §2.8.2: ciphertext (114 bytes) || tag (16 bytes) = 130 bytes.
        let expected = hex_decode(
            "d3 1a 8d 34 64 8e 60 db 7b 86 af bc 53 ef 7e c2 \
             a4 ad ed 51 29 6e 08 fe a9 e2 b5 a7 36 ee 62 d6 \
             3d be a4 5e 8c a9 67 12 82 fa fb 69 da 92 72 8b \
             1a 71 de 0a 9e 06 0b 29 05 d6 a5 b6 7e cd 3b 36 \
             92 dd bd 7f 2d 77 8b 8c 98 03 ae e3 28 09 1b 58 \
             fa b3 24 e4 fa d6 75 94 55 85 80 8b 48 31 d7 bc \
             3f f4 de f0 8e 4b 7a 9d e5 76 d2 65 86 ce c6 4b \
             61 16 \
             1a e1 0b 59 4f 09 e2 6a 7e 90 2e cb d0 60 06 91",
        );
        assert_eq!(ct.len(), 130);
        assert_eq!(ct, expected);

        // Round-trip back to plaintext.
        let pt = cipher
            .decrypt(
                nonce,
                Payload {
                    msg: &ct,
                    aad: &aad,
                },
            )
            .unwrap();
        assert_eq!(pt, plaintext);
    }

    // --- DEK wrap/unwrap (task 1.3) ---

    #[test]
    fn dek_wrap_unwrap_round_trip_with_password_kek() {
        let params = fast_params();
        let pw_salt = generate_salt();
        let dek = generate_dek();
        let kek = derive_key(b"master-password", &pw_salt, &params).unwrap();
        let wrapped = wrap_dek(dek.as_slice(), kek.as_slice()).unwrap();
        let unwrapped = unwrap_dek(&wrapped, kek.as_slice()).unwrap();
        assert_eq!(unwrapped.as_slice(), dek.as_slice());
    }

    #[test]
    fn dek_wrap_unwrap_round_trip_with_mnemonic_kek() {
        let params = fast_params();
        let mnem_salt = generate_salt();
        let entropy = [0xaau8; 32]; // stand-in for BIP39 entropy in this unit
        let dek = generate_dek();
        let kek = derive_key(&entropy, &mnem_salt, &params).unwrap();
        let wrapped = wrap_dek(dek.as_slice(), kek.as_slice()).unwrap();
        let unwrapped = unwrap_dek(&wrapped, kek.as_slice()).unwrap();
        assert_eq!(unwrapped.as_slice(), dek.as_slice());
    }

    #[test]
    fn dek_dual_wrap_uses_same_dek() {
        // The design's key invariant: the SAME DEK is wrapped under both KEKs,
        // so either unlock path recovers the same data key.
        let params = fast_params();
        let pw_salt = generate_salt();
        let mnem_salt = generate_salt();
        let dek = generate_dek();
        let pw_kek = derive_key(b"pw", &pw_salt, &params).unwrap();
        let mnem_kek = derive_key(&[0xbbu8; 32], &mnem_salt, &params).unwrap();
        let pw_wrap = wrap_dek(dek.as_slice(), pw_kek.as_slice()).unwrap();
        let mnem_wrap = wrap_dek(dek.as_slice(), mnem_kek.as_slice()).unwrap();
        // Two distinct wraps...
        assert_ne!(pw_wrap, mnem_wrap);
        // ...but both unwrap to the same DEK.
        let from_pw = unwrap_dek(&pw_wrap, pw_kek.as_slice()).unwrap();
        let from_mnem = unwrap_dek(&mnem_wrap, mnem_kek.as_slice()).unwrap();
        assert_eq!(from_pw.as_slice(), from_mnem.as_slice());
        assert_eq!(from_pw.as_slice(), dek.as_slice());
    }

    #[test]
    fn unwrap_dek_rejects_wrong_kek() {
        let params = fast_params();
        let salt = generate_salt();
        let dek = generate_dek();
        let kek = derive_key(b"right", &salt, &params).unwrap();
        let wrong_kek = derive_key(b"wrong", &salt, &params).unwrap();
        let wrapped = wrap_dek(dek.as_slice(), kek.as_slice()).unwrap();
        let err = unwrap_dek(&wrapped, wrong_kek.as_slice()).unwrap_err();
        assert!(matches!(err, CryptoError::DecryptFailed));
    }

    #[test]
    fn generated_dek_is_32_bytes_and_unique() {
        let d1 = generate_dek();
        let d2 = generate_dek();
        assert_eq!(d1.as_slice().len(), DEK_LEN);
        assert_ne!(d1.as_slice(), d2.as_slice());
    }

    // --- Password generator (task 1.5) ---

    #[test]
    fn generator_default_20_all_classes() {
        let pw = generate_password(&PasswordGenOptions::default()).unwrap();
        assert_eq!(pw.len(), 20);
        assert!(pw.chars().any(|c| c.is_ascii_lowercase()));
        assert!(pw.chars().any(|c| c.is_ascii_uppercase()));
        assert!(pw.chars().any(|c| c.is_ascii_digit()));
        assert!(pw.chars().any(|c| SYMBOLS.contains(&(c as u8))));
    }

    #[test]
    fn generator_no_symbols_16() {
        let opts = PasswordGenOptions {
            length: 16,
            lower: true,
            upper: true,
            digits: true,
            symbols: false,
        };
        let pw = generate_password(&opts).unwrap();
        assert_eq!(pw.len(), 16);
        assert!(pw.chars().any(|c| c.is_ascii_lowercase()));
        assert!(pw.chars().any(|c| c.is_ascii_uppercase()));
        assert!(pw.chars().any(|c| c.is_ascii_digit()));
        // No symbol characters.
        assert!(!pw.chars().any(|c| SYMBOLS.contains(&(c as u8))));
    }

    #[test]
    fn generator_32_all_classes() {
        let opts = PasswordGenOptions {
            length: 32,
            ..PasswordGenOptions::default()
        };
        let pw = generate_password(&opts).unwrap();
        assert_eq!(pw.len(), 32);
        assert!(pw.chars().any(|c| c.is_ascii_lowercase()));
        assert!(pw.chars().any(|c| c.is_ascii_uppercase()));
        assert!(pw.chars().any(|c| c.is_ascii_digit()));
        assert!(pw.chars().any(|c| SYMBOLS.contains(&(c as u8))));
    }

    #[test]
    fn generator_rejects_no_classes() {
        let opts = PasswordGenOptions {
            length: 20,
            lower: false,
            upper: false,
            digits: false,
            symbols: false,
        };
        let err = generate_password(&opts).unwrap_err();
        assert!(matches!(err, CryptoError::NoClassesEnabled));
    }

    #[test]
    fn generator_rejects_length_below_class_count() {
        // 3 enabled classes, length 2 — cannot guarantee one of each.
        let opts = PasswordGenOptions {
            length: 2,
            lower: true,
            upper: true,
            digits: true,
            symbols: false,
        };
        let err = generate_password(&opts).unwrap_err();
        assert!(matches!(err, CryptoError::LengthTooSmall { .. }));
    }

    #[test]
    fn generator_single_class_allowed() {
        let opts = PasswordGenOptions {
            length: 10,
            lower: false,
            upper: false,
            digits: true,
            symbols: false,
        };
        let pw = generate_password(&opts).unwrap();
        assert_eq!(pw.len(), 10);
        assert!(pw.chars().all(|c| c.is_ascii_digit()));
    }

    #[test]
    fn generator_outputs_differ_across_calls() {
        let opts = PasswordGenOptions::default();
        let a = generate_password(&opts).unwrap();
        let b = generate_password(&opts).unwrap();
        // Overwhelmingly likely to differ given OsRng.
        assert_ne!(a, b);
    }
}
