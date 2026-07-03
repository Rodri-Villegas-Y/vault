//! BIP39 recovery phrase support.
//!
//! The vault uses a 24-word BIP39 mnemonic (256-bit entropy) generated at
//! setup and displayed exactly once. The mnemonic's entropy is the recovery
//! secret: it is fed to Argon2id (with a separate mnemonic salt) to derive a
//! KEK that unwraps the same DEK the master password unwraps. The entropy
//! itself is never persisted.
//!
//! Randomness comes from [`OsRng`]. We generate the entropy ourselves and use
//! [`Mnemonic::from_entropy`] so the same RNG source backs every secret in the
//! vault and we can return the entropy bytes directly for KEK derivation.

use std::fmt;

use bip39::{Language, Mnemonic};
use rand::{rngs::OsRng, RngCore};
use zeroize::Zeroizing;

/// Number of BIP39 words the vault uses (256-bit entropy).
pub const WORD_COUNT: usize = 24;
/// Entropy length in bytes for a 24-word mnemonic (256 bits).
pub const ENTROPY_LEN: usize = 32;

/// Errors returned by the BIP39 helpers.
#[derive(Debug)]
pub enum Bip39Error {
    /// The supplied words do not form a valid BIP39 mnemonic.
    InvalidMnemonic(String),
    /// The mnemonic is valid BIP39 but does not have the vault's required
    /// 24-word length.
    UnexpectedWordCount { got: usize },
    /// Entropy length was not the expected 32 bytes.
    UnexpectedEntropyLen { got: usize },
}

impl fmt::Display for Bip39Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidMnemonic(msg) => write!(f, "invalid BIP39 mnemonic: {msg}"),
            Self::UnexpectedWordCount { got } => {
                write!(f, "expected {WORD_COUNT} words, got {got}")
            }
            Self::UnexpectedEntropyLen { got } => {
                write!(f, "expected {ENTROPY_LEN} bytes of entropy, got {got}")
            }
        }
    }
}

impl std::error::Error for Bip39Error {}

/// Generate a fresh 24-word BIP39 mnemonic (256-bit entropy from [`OsRng`]).
///
/// Returns the [`Mnemonic`] (which implements [`zeroize::Zeroize`]). To get the
/// entropy bytes for KEK derivation, use [`mnemonic_to_entropy`].
pub fn generate_mnemonic() -> Result<Mnemonic, Bip39Error> {
    let mut entropy = Zeroizing::new([0u8; ENTROPY_LEN]);
    OsRng.fill_bytes(entropy.as_mut_slice());
    let mnemonic = Mnemonic::from_entropy(entropy.as_slice())
        .map_err(|e| Bip39Error::InvalidMnemonic(e.to_string()))?;
    Ok(mnemonic)
}

/// Extract the 32-byte entropy backing a 24-word mnemonic, wrapped in
/// [`Zeroizing`] so it is wiped on drop.
pub fn mnemonic_to_entropy(
    mnemonic: &Mnemonic,
) -> Result<Zeroizing<[u8; ENTROPY_LEN]>, Bip39Error> {
    let (arr, len) = mnemonic.to_entropy_array();
    if len != ENTROPY_LEN {
        return Err(Bip39Error::UnexpectedEntropyLen { got: len });
    }
    let mut out = Zeroizing::new([0u8; ENTROPY_LEN]);
    out.as_mut_slice().copy_from_slice(&arr[..ENTROPY_LEN]);
    Ok(out)
}

/// Parse a sequence of 24 BIP39 English words back into a [`Mnemonic`].
///
/// Each word is trimmed and lowercased before parsing; words must be valid
/// BIP39 English wordlist entries forming a checksum-correct 24-word phrase.
/// Accepts any iterable of string-like items (`&[&str]`, `Vec<&str>`,
/// `Vec<String>`, ...).
pub fn parse_mnemonic_words<I, S>(words: I) -> Result<Mnemonic, Bip39Error>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let normalized: String = words
        .into_iter()
        .map(|w| w.as_ref().trim().to_ascii_lowercase())
        .collect::<Vec<_>>()
        .join(" ");
    let mnemonic = Mnemonic::parse_in_normalized(Language::English, &normalized)
        .map_err(|e| Bip39Error::InvalidMnemonic(e.to_string()))?;
    if mnemonic.word_count() != WORD_COUNT {
        return Err(Bip39Error::UnexpectedWordCount {
            got: mnemonic.word_count(),
        });
    }
    Ok(mnemonic)
}

/// Collect the mnemonic's words into an owned `Vec<String>` (for display /
/// IPC).
pub fn mnemonic_words(mnemonic: &Mnemonic) -> Vec<String> {
    mnemonic.words().map(|w| w.to_string()).collect()
}

// ===========================================================================
// Tests  (task 1.6 — BIP39 portion)
// ===========================================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_mnemonic_has_24_words() {
        let m = generate_mnemonic().unwrap();
        assert_eq!(m.word_count(), WORD_COUNT);
        let words = mnemonic_words(&m);
        assert_eq!(words.len(), WORD_COUNT);
    }

    #[test]
    fn generated_entropy_is_32_bytes() {
        let m = generate_mnemonic().unwrap();
        let entropy = mnemonic_to_entropy(&m).unwrap();
        assert_eq!(entropy.as_slice().len(), ENTROPY_LEN);
    }

    #[test]
    fn entropy_round_trip_via_from_entropy() {
        // Build a mnemonic from known entropy, then recover the same entropy.
        let mut entropy = [0u8; ENTROPY_LEN];
        OsRng.fill_bytes(&mut entropy);
        let m = Mnemonic::from_entropy(&entropy).unwrap();
        let recovered = mnemonic_to_entropy(&m).unwrap();
        assert_eq!(recovered.as_slice(), &entropy);
    }

    #[test]
    fn words_round_trip_through_parse() {
        // generate -> words -> parse -> same entropy (the recovery path).
        let m = generate_mnemonic().unwrap();
        let original_entropy = mnemonic_to_entropy(&m).unwrap();
        let words = mnemonic_words(&m);
        let word_refs: Vec<&str> = words.iter().map(String::as_str).collect();
        let parsed = parse_mnemonic_words(&word_refs).unwrap();
        let parsed_entropy = mnemonic_to_entropy(&parsed).unwrap();
        assert_eq!(parsed_entropy.as_slice(), original_entropy.as_slice());
        assert_eq!(parsed.word_count(), WORD_COUNT);
    }

    #[test]
    fn parse_is_case_and_whitespace_tolerant() {
        let m = generate_mnemonic().unwrap();
        let words = mnemonic_words(&m);
        // Mix case and surrounding whitespace; parsing must still succeed.
        let messy: Vec<String> = words
            .iter()
            .map(|w| format!("  {}  ", w.to_uppercase()))
            .collect();
        let messy_refs: Vec<&str> = messy.iter().map(String::as_str).collect();
        let parsed = parse_mnemonic_words(&messy_refs).unwrap();
        assert_eq!(
            mnemonic_to_entropy(&parsed).unwrap().as_slice(),
            mnemonic_to_entropy(&m).unwrap().as_slice()
        );
    }

    #[test]
    fn parse_rejects_invalid_word() {
        // "notaword" is not in the BIP39 English wordlist.
        let mut bad: Vec<&str> = vec!["notaword"];
        // Pad with a real 23-word phrase's words but the first invalid word
        // makes the whole phrase invalid.
        let m = generate_mnemonic().unwrap();
        let words = mnemonic_words(&m);
        for w in words.iter().take(23) {
            bad.push(w.as_str());
        }
        let err = parse_mnemonic_words(&bad).unwrap_err();
        assert!(matches!(err, Bip39Error::InvalidMnemonic(_)));
    }

    #[test]
    fn parse_rejects_non_24_word_count() {
        // 16 bytes of entropy -> 12 words (valid BIP39, wrong length for us).
        let mut entropy12 = [0u8; 16];
        OsRng.fill_bytes(&mut entropy12);
        let m12 = Mnemonic::from_entropy(&entropy12).unwrap();
        assert_eq!(m12.word_count(), 12);
        let words = mnemonic_words(&m12);
        let refs: Vec<&str> = words.iter().map(String::as_str).collect();
        let err = parse_mnemonic_words(&refs).unwrap_err();
        assert!(matches!(err, Bip39Error::UnexpectedWordCount { got: 12 }));
    }

    #[test]
    fn generated_mnemonics_differ() {
        let a = generate_mnemonic().unwrap();
        let b = generate_mnemonic().unwrap();
        assert_ne!(
            mnemonic_to_entropy(&a).unwrap().as_slice(),
            mnemonic_to_entropy(&b).unwrap().as_slice()
        );
    }

    #[test]
    fn mnemonic_to_entropy_known_vector() {
        // BIP39 test vector (English): all-zero 32-byte entropy.
        let entropy = [0u8; 32];
        let m = Mnemonic::from_entropy(&entropy).unwrap();
        let recovered = mnemonic_to_entropy(&m).unwrap();
        assert_eq!(recovered.as_slice(), &entropy);
        // The all-zero entropy maps to a fixed, well-known 24-word phrase
        // starting with "abandon".
        let words = mnemonic_words(&m);
        assert_eq!(words[0], "abandon");
        assert_eq!(words.len(), 24);
    }
}
