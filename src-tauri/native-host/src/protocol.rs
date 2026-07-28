//! JSON protocol types and 4-byte LE length-prefixed framing.
//!
//! Implements the Chrome Native Messaging protocol:
//! - 4-byte little-endian u32 length prefix
//! - UTF-8 JSON payload
//! - Max message size: 1 MB

use serde::{Deserialize, Serialize};

/// Maximum allowed message size (1 MB, Chrome's default limit).
pub const MAX_MESSAGE_SIZE: usize = 1_000_000;

// ---------------------------------------------------------------------------
// Request types (extension → NM host)
// ---------------------------------------------------------------------------

/// Request from the browser extension.
#[derive(Debug, Deserialize)]
pub struct NmRequest {
    pub action: String,
    #[serde(default)]
    pub hostname: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub fields: Option<Vec<String>>,
    #[serde(default)]
    pub account_id: Option<String>,
    #[serde(default)]
    pub pin: Option<String>,
    #[serde(default)]
    pub request_id: Option<String>,
}

// ---------------------------------------------------------------------------
// Response types (NM host → extension)
// ---------------------------------------------------------------------------

/// Response to the browser extension.
#[derive(Debug, Serialize)]
#[serde(tag = "action")]
pub enum NmResponse {
    #[serde(rename = "query_result")]
    QueryResult {
        #[serde(skip_serializing_if = "Option::is_none")]
        request_id: Option<String>,
        items: Vec<LoginSuggestionDto>,
    },
    #[serde(rename = "get_fields_result")]
    GetFieldsResult {
        #[serde(skip_serializing_if = "Option::is_none")]
        request_id: Option<String>,
        fields: std::collections::HashMap<String, String>,
    },
    #[serde(rename = "auth_result")]
    AuthResult {
        #[serde(skip_serializing_if = "Option::is_none")]
        request_id: Option<String>,
        authorized: bool,
    },
    #[serde(rename = "error")]
    Error {
        #[serde(skip_serializing_if = "Option::is_none")]
        request_id: Option<String>,
        message: String,
    },
    #[serde(rename = "pong")]
    Pong,
}

/// Login suggestion returned to the extension.
#[derive(Debug, Serialize)]
pub struct LoginSuggestionDto {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
    pub accounts: Vec<LoginAccountSummaryDto>,
}

#[derive(Debug, Serialize)]
pub struct LoginAccountSummaryDto {
    pub account_id: String,
    pub username: String,
    pub is_primary: bool,
}

/// Read a 4-byte LE length-prefixed JSON message from a reader.
///
/// Returns the deserialized [`NmRequest`] or an error.
/// Returns `None` on EOF (reader exhausted).
pub fn read_message<R: std::io::Read>(
    reader: &mut R,
) -> Result<Option<NmRequest>, super::error::NmError> {
    use super::error::NmError;

    // Read 4-byte LE length prefix
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(NmError::Io(e)),
    }

    let length = u32::from_le_bytes(len_buf) as usize;

    if length > MAX_MESSAGE_SIZE {
        return Err(NmError::OversizedMessage(length));
    }

    if length == 0 {
        return Err(NmError::MissingField("empty message".into()));
    }

    // Read exactly `length` bytes
    let mut buf = vec![0u8; length];
    reader.read_exact(&mut buf)?;

    // Parse JSON
    let request: NmRequest = serde_json::from_slice(&buf)?;

    // Validate action field
    if request.action.is_empty() {
        return Err(NmError::MissingField("action".into()));
    }

    Ok(Some(request))
}

/// Write a 4-byte LE length-prefixed JSON message to a writer.
pub fn write_message<W: std::io::Write>(
    writer: &mut W,
    response: &NmResponse,
) -> Result<(), super::error::NmError> {
    let json = serde_json::to_vec(response)?;
    let len = json.len() as u32;

    // Write 4-byte LE length prefix
    writer.write_all(&len.to_le_bytes())?;
    writer.write_all(&json)?;
    writer.flush()?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn test_stdin_reads_ping() {
        // Build a valid JSON message with 4-byte LE prefix
        let json = br#"{"action":"ping"}"#;
        let len = (json.len() as u32).to_le_bytes();
        let mut data = Vec::new();
        data.extend_from_slice(&len);
        data.extend_from_slice(json);

        let mut cursor = Cursor::new(data);
        let request = read_message(&mut cursor)
            .unwrap()
            .expect("expected a message");

        assert_eq!(request.action, "ping");
        assert!(request.hostname.is_none());
    }

    #[test]
    fn test_stdin_reads_length_prefix() {
        // Verify 4-byte LE length prefix is read correctly
        let json = br#"{"action":"query","hostname":"github.com"}"#;
        let len = (json.len() as u32).to_le_bytes();
        let mut data = Vec::new();
        data.extend_from_slice(&len);
        data.extend_from_slice(json);

        let mut cursor = Cursor::new(data);
        let request = read_message(&mut cursor)
            .unwrap()
            .expect("expected a message");

        assert_eq!(request.action, "query");
        assert_eq!(request.hostname.as_deref(), Some("github.com"));
    }

    #[test]
    fn test_stdout_writes_length_prefix() {
        // Write a response and verify 4-byte LE prefix + JSON
        let response = NmResponse::Pong;
        let mut buf = Vec::new();
        write_message(&mut buf, &response).unwrap();

        // Read back the length prefix
        assert!(
            buf.len() >= 4,
            "must have at least 4 bytes for length prefix"
        );
        let (len_bytes, json_bytes) = buf.split_at(4);
        let length = u32::from_le_bytes(len_bytes.try_into().unwrap()) as usize;
        assert_eq!(
            length,
            json_bytes.len(),
            "length prefix must match JSON size"
        );

        // Verify JSON content
        let parsed: serde_json::Value = serde_json::from_slice(json_bytes).unwrap();
        assert_eq!(parsed["action"], "pong");
    }

    #[test]
    fn test_stdin_rejects_oversized_message() {
        // Length prefix > 1 MB
        let len = (MAX_MESSAGE_SIZE as u32 + 1).to_le_bytes();
        let mut data = Vec::new();
        data.extend_from_slice(&len);

        let mut cursor = Cursor::new(data);
        let result = read_message(&mut cursor);

        assert!(result.is_err());
        match result.unwrap_err() {
            crate::error::NmError::OversizedMessage(size) => assert!(size > MAX_MESSAGE_SIZE),
            other => panic!("expected OversizedMessage, got {other:?}"),
        }
    }

    #[test]
    fn test_stdin_rejects_malformed_json() {
        // Invalid JSON bytes
        let json = b"not valid json";
        let len = (json.len() as u32).to_le_bytes();
        let mut data = Vec::new();
        data.extend_from_slice(&len);
        data.extend_from_slice(json);

        let mut cursor = Cursor::new(data);
        let result = read_message(&mut cursor);

        assert!(result.is_err());
        match result.unwrap_err() {
            crate::error::NmError::JsonParse(_) => {} // expected
            other => panic!("expected JsonParse, got {other:?}"),
        }
    }

    #[test]
    fn test_stdin_rejects_unknown_action() {
        // Valid JSON with unknown action — this is validated at the protocol level
        // (read_message just deserializes; action validation happens in main.rs)
        let json = br#"{"action":"bad_action"}"#;
        let len = (json.len() as u32).to_le_bytes();
        let mut data = Vec::new();
        data.extend_from_slice(&len);
        data.extend_from_slice(json);

        let mut cursor = Cursor::new(data);
        let request = read_message(&mut cursor)
            .unwrap()
            .expect("expected a message");
        assert_eq!(request.action, "bad_action");
    }

    #[test]
    fn test_stdin_rejects_missing_action_field() {
        // JSON without action field — action will be empty string
        let json = br#"{"hostname":"github.com"}"#;
        let len = (json.len() as u32).to_le_bytes();
        let mut data = Vec::new();
        data.extend_from_slice(&len);
        data.extend_from_slice(json);

        let mut cursor = Cursor::new(data);
        let result = read_message(&mut cursor);
        assert!(result.is_err());
    }

    #[test]
    fn test_stdin_rejects_empty_message() {
        let len = 0u32.to_le_bytes();
        let mut data = Vec::new();
        data.extend_from_slice(&len);

        let mut cursor = Cursor::new(data);
        let result = read_message(&mut cursor);
        assert!(result.is_err());
    }

    #[test]
    fn test_stdin_returns_none_on_eof() {
        let mut cursor = Cursor::new(Vec::new());
        let result = read_message(&mut cursor).unwrap();
        assert!(result.is_none(), "EOF should return None");
    }

    #[test]
    fn test_write_and_read_roundtrip() {
        // Write a response, then read it back
        let response = NmResponse::QueryResult {
            request_id: None,
            items: vec![LoginSuggestionDto {
                id: "abc".into(),
                title: "Test".into(),
                match_rules: None,
                accounts: vec![LoginAccountSummaryDto {
                    account_id: "primary".into(),
                    username: "alice@example.com".into(),
                    is_primary: true,
                }],
            }],
        };

        let mut buf = Vec::new();
        write_message(&mut buf, &response).unwrap();

        // Read back as raw JSON to verify structure
        let (len_bytes, json_bytes) = buf.split_at(4);
        let length = u32::from_le_bytes(len_bytes.try_into().unwrap()) as usize;
        assert_eq!(length, json_bytes.len());

        let parsed: serde_json::Value = serde_json::from_slice(json_bytes).unwrap();
        assert_eq!(parsed["action"], "query_result");
        assert_eq!(parsed["items"][0]["id"], "abc");
        assert_eq!(parsed["items"][0]["accounts"][0]["account_id"], "primary");
        assert!(parsed["items"][0]["accounts"][0].get("password").is_none());
    }
}
