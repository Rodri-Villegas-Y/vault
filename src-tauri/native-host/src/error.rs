//! Error types for the NM host.
//!
//! All errors are converted to JSON error responses sent to stdout.
//! The NM host MUST NOT panic — every error path produces a structured response.

use std::fmt;

/// Exit code convention:
/// - 0 = normal exit (stdin EOF)
/// - 1 = protocol error (malformed JSON, unknown action, oversized message)
/// - 2 = pipe error (connection refused, broken pipe, timeout)
#[derive(Debug)]
pub enum NmError {
    /// I/O error (stdin, stdout, pipe)
    Io(std::io::Error),
    /// JSON parse error from extension input
    JsonParse(serde_json::Error),
    /// Unknown or missing action field
    UnknownAction(String),
    /// Missing required field in request
    MissingField(String),
    /// Message exceeds 1 MB limit
    OversizedMessage(usize),
    /// Pipe connection refused or broken
    PipeDisconnected(String),
    /// Pipe handshake rejected
    HandshakeRejected,
    /// Borsh serialization/deserialization error
    Borsh(String),
}

impl fmt::Display for NmError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            NmError::Io(e) => write!(f, "I/O error: {e}"),
            NmError::JsonParse(e) => write!(f, "JSON parse error: {e}"),
            NmError::UnknownAction(action) => write!(f, "Unknown action: {action}"),
            NmError::MissingField(field) => write!(f, "Missing required field: {field}"),
            NmError::OversizedMessage(size) => {
                write!(f, "Message too large: {size} bytes (max 1 MB)")
            }
            NmError::PipeDisconnected(msg) => write!(f, "Pipe connection lost — {msg}"),
            NmError::HandshakeRejected => write!(f, "Pipe handshake rejected — invalid token"),
            NmError::Borsh(msg) => write!(f, "Borsh serialization error: {msg}"),
        }
    }
}

impl std::error::Error for NmError {}

impl From<std::io::Error> for NmError {
    fn from(e: std::io::Error) -> Self {
        NmError::Io(e)
    }
}

impl From<serde_json::Error> for NmError {
    fn from(e: serde_json::Error) -> Self {
        NmError::JsonParse(e)
    }
}

/// Convert an error to a JSON error response string for stdout.
#[allow(dead_code)]
pub fn to_json_error(message: &str) -> String {
    serde_json::json!({
        "action": "error",
        "message": message
    })
    .to_string()
}

/// Return the exit code for a given error.
pub fn exit_code(err: &NmError) -> i32 {
    match err {
        NmError::Io(_) => 2,
        NmError::JsonParse(_) => 1,
        NmError::UnknownAction(_) => 1,
        NmError::MissingField(_) => 1,
        NmError::OversizedMessage(_) => 1,
        NmError::PipeDisconnected(_) => 2,
        NmError::HandshakeRejected => 2,
        NmError::Borsh(_) => 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_error_exit_codes() {
        // Protocol errors → exit code 1
        assert_eq!(
            exit_code(&NmError::JsonParse(serde_json::from_str::<()>("").unwrap_err())),
            1
        );
        assert_eq!(exit_code(&NmError::UnknownAction("bad".into())), 1);
        assert_eq!(exit_code(&NmError::MissingField("action".into())), 1);
        assert_eq!(exit_code(&NmError::OversizedMessage(2_000_000)), 1);

        // Pipe errors → exit code 2
        assert_eq!(
            exit_code(&NmError::PipeDisconnected("broken".into())),
            2
        );
        assert_eq!(exit_code(&NmError::HandshakeRejected), 2);
    }

    #[test]
    fn test_to_json_error_format() {
        let json = to_json_error("Something went wrong");
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["action"], "error");
        assert_eq!(parsed["message"], "Something went wrong");
    }
}
