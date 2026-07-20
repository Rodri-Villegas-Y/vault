//! Borsh-serialized pipe protocol types and pipe client.
//!
//! The NM host communicates with the Tauri app over a named pipe using
//! Borsh-encoded enums with a 4-byte LE length prefix.

use borsh::{BorshDeserialize, BorshSerialize};
use interprocess::local_socket::{prelude::*, Stream};
use std::io::{Read, Write};

/// Default pipe name.
pub const DEFAULT_PIPE_NAME: &str = r"\\.\pipe\vault-bridge";

/// Handshake magic byte.
pub const HANDSHAKE_MAGIC: u8 = 0x01;

/// Handshake accept byte.
pub const HANDSHAKE_ACCEPT: u8 = 0x01;

/// Handshake reject byte.
#[allow(dead_code)]
pub const HANDSHAKE_REJECT: u8 = 0x00;

/// Token size in bytes.
#[allow(dead_code)]
pub const TOKEN_SIZE: usize = 32;

// ---------------------------------------------------------------------------
// BridgeRequest (NM host → Tauri)
// ---------------------------------------------------------------------------

#[derive(Debug, BorshSerialize, BorshDeserialize)]
pub enum BridgeRequest {
    Query {
        hostname: String,
    },
    GetFields {
        item_id: String,
        fields: Vec<String>,
        current_url: String,
    },
    Authorize {
        hostname: String,
        pin: String,
    },
    Ping,
}

// ---------------------------------------------------------------------------
// BridgeResponse (Tauri → NM host)
// ---------------------------------------------------------------------------

#[derive(Debug, BorshSerialize, BorshDeserialize)]
pub enum BridgeResponse {
    QueryResult {
        items: Vec<LoginSuggestion>,
    },
    FieldValues {
        fields: std::collections::HashMap<String, String>,
    },
    AuthResult {
        authorized: bool,
    },
    Error {
        message: String,
    },
    Pong,
}

#[derive(Debug, BorshSerialize, BorshDeserialize)]
pub struct LoginSuggestion {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
}

// ---------------------------------------------------------------------------
// Pipe client
// ---------------------------------------------------------------------------

/// Client for the named pipe connection to the Tauri app.
#[derive(Debug)]
pub struct PipeClient {
    stream: Stream,
}

impl PipeClient {
    /// Connect to the named pipe and perform the handshake.
    ///
    /// 1. Connect to `\\.\pipe\vault-bridge`
    /// 2. Send handshake: [0x01, token[0..32]]
    /// 3. Read 1-byte response: 0x01 = accepted, 0x00 = rejected
    pub fn connect(pipe_name: &str, token: &[u8; 32]) -> Result<Self, super::error::NmError> {
        use super::error::NmError;

        // Convert the pipe name to a namespaced local socket name.
        // On Windows, this maps to \\.\pipe\<name>.
        let name = pipe_name
            .to_ns_name::<interprocess::local_socket::GenericNamespaced>()
            .map_err(|e| NmError::PipeDisconnected(format!("invalid pipe name: {e}")))?;

        let stream = Stream::connect(name)
            .map_err(|e| NmError::PipeDisconnected(format!("connection refused: {e}")))?;

        let mut client = Self { stream };

        // Send handshake: magic byte + 32-byte token
        let mut handshake = Vec::with_capacity(33);
        handshake.push(HANDSHAKE_MAGIC);
        handshake.extend_from_slice(token);
        client
            .stream
            .write_all(&handshake)
            .map_err(|e| NmError::PipeDisconnected(format!("handshake write failed: {e}")))?;

        // Read 1-byte response
        let mut resp = [0u8; 1];
        client
            .stream
            .read_exact(&mut resp)
            .map_err(|e| NmError::PipeDisconnected(format!("handshake read failed: {e}")))?;

        if resp[0] != HANDSHAKE_ACCEPT {
            return Err(NmError::HandshakeRejected);
        }

        Ok(client)
    }

    /// Send a Borsh-serialized request over the pipe.
    pub fn send_request(&mut self, request: &BridgeRequest) -> Result<(), super::error::NmError> {
        use super::error::NmError;

        let bytes = borsh::to_vec(request).map_err(|e| NmError::Borsh(e.to_string()))?;
        let len = bytes.len() as u32;

        self.stream
            .write_all(&len.to_le_bytes())
            .map_err(|e| NmError::PipeDisconnected(format!("pipe write failed: {e}")))?;
        self.stream
            .write_all(&bytes)
            .map_err(|e| NmError::PipeDisconnected(format!("pipe write failed: {e}")))?;
        self.stream
            .flush()
            .map_err(|e| NmError::PipeDisconnected(format!("pipe flush failed: {e}")))?;

        Ok(())
    }

    /// Read a Borsh-serialized response from the pipe.
    pub fn read_response(&mut self) -> Result<BridgeResponse, super::error::NmError> {
        use super::error::NmError;

        // Read 4-byte LE length prefix
        let mut len_buf = [0u8; 4];
        self.stream
            .read_exact(&mut len_buf)
            .map_err(|e| NmError::PipeDisconnected(format!("response length read failed: {e}")))?;

        let length = u32::from_le_bytes(len_buf) as usize;

        if length > crate::protocol::MAX_MESSAGE_SIZE {
            return Err(NmError::OversizedMessage(length));
        }

        // Read exactly `length` bytes
        let mut buf = vec![0u8; length];
        self.stream
            .read_exact(&mut buf)
            .map_err(|e| NmError::PipeDisconnected(format!("response body read failed: {e}")))?;

        let response: BridgeResponse =
            borsh::from_slice(&buf).map_err(|e| NmError::Borsh(e.to_string()))?;
        Ok(response)
    }

    /// Send a request and read the response (convenience method).
    pub fn roundtrip(
        &mut self,
        request: &BridgeRequest,
    ) -> Result<BridgeResponse, super::error::NmError> {
        self.send_request(request)?;
        self.read_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_bridge_request_borsh_roundtrip() {
        let request = BridgeRequest::Query {
            hostname: "github.com".into(),
        };
        let bytes = borsh::to_vec(&request).unwrap();
        let deserialized: BridgeRequest = borsh::from_slice(&bytes).unwrap();

        match deserialized {
            BridgeRequest::Query { hostname } => assert_eq!(hostname, "github.com"),
            other => panic!("expected Query, got {other:?}"),
        }
    }

    #[test]
    fn test_bridge_response_borsh_roundtrip() {
        let response = BridgeResponse::Pong;
        let bytes = borsh::to_vec(&response).unwrap();
        let deserialized: BridgeResponse = borsh::from_slice(&bytes).unwrap();

        match deserialized {
            BridgeResponse::Pong => {} // expected
            other => panic!("expected Pong, got {other:?}"),
        }
    }

    #[test]
    fn test_bridge_request_all_variants_roundtrip() {
        let variants: Vec<BridgeRequest> = vec![
            BridgeRequest::Query {
                hostname: "example.com".into(),
            },
            BridgeRequest::GetFields {
                item_id: "abc-123".into(),
                fields: vec!["username".into(), "password".into()],
                current_url: "https://example.com/login".into(),
            },
            BridgeRequest::Authorize {
                hostname: "github.com".into(),
                pin: "123456".into(),
            },
            BridgeRequest::Ping,
        ];

        for variant in &variants {
            let bytes = borsh::to_vec(variant).unwrap();
            let deserialized: BridgeRequest = borsh::from_slice(&bytes).unwrap();
            match (variant, &deserialized) {
                (BridgeRequest::Query { hostname: a }, BridgeRequest::Query { hostname: b }) => {
                    assert_eq!(a, b)
                }
                (
                    BridgeRequest::GetFields {
                        item_id: a,
                        fields: af,
                        current_url: au,
                    },
                    BridgeRequest::GetFields {
                        item_id: b,
                        fields: bf,
                        current_url: bu,
                    },
                ) => {
                    assert_eq!(a, b);
                    assert_eq!(af, bf);
                    assert_eq!(au, bu);
                }
                (
                    BridgeRequest::Authorize {
                        hostname: a,
                        pin: ap,
                    },
                    BridgeRequest::Authorize {
                        hostname: b,
                        pin: bp,
                    },
                ) => {
                    assert_eq!(a, b);
                    assert_eq!(ap, bp);
                }
                (BridgeRequest::Ping, BridgeRequest::Ping) => {}
                _ => panic!("variant mismatch"),
            }
        }
    }

    #[test]
    fn test_pipe_connect_refused() {
        // Try connecting to a non-existent pipe — should get PipeDisconnected error
        let token = [0xABu8; 32];
        let result = PipeClient::connect(r"\\.\pipe\vault-test-nonexistent-12345", &token);
        assert!(result.is_err());
        match &result.unwrap_err() {
            crate::error::NmError::PipeDisconnected(_) => {} // expected
            other => panic!("expected PipeDisconnected, got {other:?}"),
        }
    }
}
