//! Clipboard guarded copy + auto-clear.
//!
//! The vault never leaves a secret on the system clipboard longer than the
//! configured timeout, and never clobbers content another application placed
//! there after our copy. On copy we record the bytes we set in a shared
//! `clipboard_owner`; the auto-clear timer (spawned by the command layer) and
//! session lock both run [`guarded_clear`] — which only clears if the OS
//! clipboard still holds our bytes.
//!
//! The backend is abstracted behind [`ClipboardBackend`] so production uses
//! the `arboard` crate while tests drive an in-memory mock without touching
//! the OS clipboard.

use std::fmt;
use std::sync::Mutex;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors returned by clipboard backends.
#[derive(Debug)]
pub struct ClipboardError(pub String);

impl fmt::Display for ClipboardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "clipboard error: {}", self.0)
    }
}
impl std::error::Error for ClipboardError {}

// ---------------------------------------------------------------------------
// Backend trait
// ---------------------------------------------------------------------------

/// Abstraction over system clipboard access. The trait object lives behind an
/// `Arc` shared across the command layer and the auto-clear timer task, so
/// implementors must be `Send + Sync`.
///
/// `get_text` returns the current clipboard contents as a `String` (empty when
/// the clipboard holds no text) so guarded-clear can compare it with what the
/// vault previously set.
pub trait ClipboardBackend: Send + Sync {
    fn set_text(&self, text: &str) -> Result<(), ClipboardError>;
    fn get_text(&self) -> Result<String, ClipboardError>;
    fn clear(&self) -> Result<(), ClipboardError>;
}

// ---------------------------------------------------------------------------
// Production backend — arboard
// ---------------------------------------------------------------------------

/// Production clipboard backend backed by the [`arboard`] crate.
///
/// A fresh `arboard::Clipboard` handle is constructed per call so the backend
/// itself stays zero-sized and `Send + Sync` — OS-specific clipboard handles
/// are never stored across thread boundaries.
pub struct ArboardClipboard;

impl Default for ArboardClipboard {
    fn default() -> Self {
        Self::new()
    }
}

impl ArboardClipboard {
    pub fn new() -> Self {
        Self
    }
}

impl ClipboardBackend for ArboardClipboard {
    fn set_text(&self, text: &str) -> Result<(), ClipboardError> {
        let mut cb = arboard::Clipboard::new().map_err(|e| ClipboardError(format!("open: {e}")))?;
        cb.set_text(text.to_string())
            .map_err(|e| ClipboardError(format!("set: {e}")))
    }

    fn get_text(&self) -> Result<String, ClipboardError> {
        let mut cb = arboard::Clipboard::new().map_err(|e| ClipboardError(format!("open: {e}")))?;
        cb.get_text()
            .map_err(|e| ClipboardError(format!("get: {e}")))
    }

    fn clear(&self) -> Result<(), ClipboardError> {
        let mut cb = arboard::Clipboard::new().map_err(|e| ClipboardError(format!("open: {e}")))?;
        cb.clear()
            .map_err(|e| ClipboardError(format!("clear: {e}")))
    }
}

// ---------------------------------------------------------------------------
// Guarded copy + clear
// ---------------------------------------------------------------------------

/// Place `text` on the system clipboard via `backend`, recording the bytes in
/// the shared `clipboard_owner` so a later [`guarded_clear`] can verify
/// ownership of the current clipboard contents.
pub fn guarded_copy(
    backend: &dyn ClipboardBackend,
    owner: &Mutex<Option<Vec<u8>>>,
    text: &str,
) -> Result<(), ClipboardError> {
    backend.set_text(text)?;
    let mut guard = owner.lock().unwrap_or_else(|p| p.into_inner());
    *guard = Some(text.as_bytes().to_vec());
    Ok(())
}

/// Clear the clipboard only if it still holds the bytes the vault previously
/// placed there (per the clipboard-security spec: other apps' content MUST NOT
/// be affected).
///
/// Returns `true` when the clipboard held our content and was cleared, `false`
/// when either we owned nothing this session or another app has since replaced
/// our content (in which case we leave it untouched). A locked mutex is opened
/// by force-using the poisoned inner to avoid deadlocking the session on a
/// panicking timer task.
pub fn guarded_clear(
    backend: &dyn ClipboardBackend,
    owner: &Mutex<Option<Vec<u8>>>,
) -> Result<bool, ClipboardError> {
    let owned = {
        let mut guard = owner.lock().unwrap_or_else(|p| p.into_inner());
        guard.take()
    };
    match owned {
        None => Ok(false),
        Some(our_bytes) => match backend.get_text() {
            Ok(current) if current.as_bytes() == our_bytes.as_slice() => {
                backend.clear()?;
                Ok(true)
            }
            // Clipboard was changed by another app (or emptied), or the read
            // failed — leave it alone, just drop our ownership record.
            _ => Ok(false),
        },
    }
}
