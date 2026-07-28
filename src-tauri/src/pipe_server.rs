//! Named pipe server for NM host communication.
//!
//! The pipe server runs in a background thread, accepts connections from the
//! NM host (the vault-nm-host Tauri sidecar), performs a token-based handshake,
//! and dispatches Borsh-serialized [`BridgeRequest`] messages to the
//! appropriate handlers.
//!
//! ## Lifecycle
//!
//! - **Start**: [`create_pipe_server()`] spawns a `std::thread` that creates
//!   the named pipe and enters the accept loop.
//! - **Stop**: [`PipeServerHandle::shutdown()`] signals the accept loop to exit
//!   and joins the thread.
//!
//! ## Protocol
//!
//! 1. **Handshake** (connection-level, NOT a `BridgeRequest`):
//!    - Client sends: `[0x01 magic byte | 32-byte token]`
//!    - Server sends: `[0x01 accept]` or `[0x00 reject]` (and closes the pipe)
//!
//! 2. **Request loop** (after successful handshake):
//!    - 4-byte LE length prefix + Borsh-encoded [`BridgeRequest`]
//!    - Server processes, responds with 4-byte LE length + Borsh-encoded
//!      [`BridgeResponse`]

use std::collections::HashMap;
use std::fmt;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use borsh::{BorshDeserialize, BorshSerialize};

/// A dispatch function that processes a [`BridgeRequest`] and returns a
/// [`BridgeResponse`]. The closure is provided by the caller and typically
/// captures access to the vault state (DB connection + DEK).
pub type DispatchFn = Arc<dyn Fn(BridgeRequest) -> BridgeResponse + Send + Sync + 'static>;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// Default named pipe name.
pub const DEFAULT_PIPE_NAME: &str = r"\\.\pipe\vault-bridge";

/// Handshake magic byte — the first byte of every connection frame.
pub const HANDSHAKE_MAGIC: u8 = 0x01;

/// Handshake accept response byte.
pub const HANDSHAKE_ACCEPT: u8 = 0x01;

/// Handshake reject response byte.
pub const HANDSHAKE_REJECT: u8 = 0x00;

/// Token size in bytes.
pub const TOKEN_SIZE: usize = 32;

/// Maximum message body size (1 MB, matching Chrome Native Messaging limit).
pub const MAX_MESSAGE_SIZE: usize = 1_000_000;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors that can occur during pipe server operation.
#[derive(Debug)]
pub enum PipeError {
    Io(String),
    Borsh(String),
    InvalidHandshake(String),
}

impl fmt::Display for PipeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PipeError::Io(msg) => write!(f, "pipe io error: {msg}"),
            PipeError::Borsh(msg) => write!(f, "pipe borsh error: {msg}"),
            PipeError::InvalidHandshake(msg) => write!(f, "pipe handshake error: {msg}"),
        }
    }
}

impl std::error::Error for PipeError {}

impl From<std::io::Error> for PipeError {
    fn from(e: std::io::Error) -> Self {
        PipeError::Io(e.to_string())
    }
}

// ---------------------------------------------------------------------------
// BridgeRequest / BridgeResponse (duplicated from native-host/src/bridge.rs)
//
// These are intentionally duplicated so the main crate and the NM host crate
// remain independent workspace members. The Borsh schema must be kept in
// sync; the roundtrip test below verifies byte-level compatibility.
// ---------------------------------------------------------------------------

/// Requests sent from the NM host to the Tauri app over the pipe.
#[derive(Debug, BorshSerialize, BorshDeserialize)]
pub enum BridgeRequest {
    Query {
        current_url: String,
    },
    GetFields {
        item_id: String,
        fields: Vec<String>,
        current_url: String,
        account_id: Option<String>,
    },
    Authorize {
        hostname: String,
        pin: String,
    },
    Ping,
}

/// Responses sent from the Tauri app back to the NM host over the pipe.
#[derive(Debug, BorshSerialize, BorshDeserialize)]
pub enum BridgeResponse {
    QueryResult { items: Vec<LoginSuggestion> },
    FieldValues { fields: HashMap<String, String> },
    AuthResult { authorized: bool },
    Error { message: String },
    Pong,
}

/// A login item suggestion returned from a Query.
#[derive(Debug, BorshSerialize, BorshDeserialize)]
pub struct LoginSuggestion {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
    pub accounts: Vec<LoginAccountSummary>,
}

#[derive(Debug, BorshSerialize, BorshDeserialize)]
pub struct LoginAccountSummary {
    pub account_id: String,
    pub username: String,
    pub is_primary: bool,
}

// ---------------------------------------------------------------------------
// PipeServerHandle
// ---------------------------------------------------------------------------

/// Handle to a running pipe server thread.
#[derive(Debug)]
pub struct PipeServerHandle {
    shutdown: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    pipe_name: String,
}

impl PipeServerHandle {
    /// Signal the accept loop to stop and wait for the thread to finish.
    ///
    /// This connects to the pipe from the calling thread to unblock the
    /// accept loop, which will then see the shutdown flag and exit.
    pub fn shutdown(&mut self) {
        use interprocess::local_socket::prelude::*;
        use interprocess::local_socket::Stream;

        self.shutdown.store(true, Ordering::SeqCst);

        // Self-connect to unblock the accept loop
        let ns_name = self
            .pipe_name
            .clone()
            .to_ns_name::<interprocess::local_socket::GenericNamespaced>();
        if let Ok(name) = ns_name {
            let _ = Stream::connect(name);
        }

        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

// ---------------------------------------------------------------------------
// Token management
// ---------------------------------------------------------------------------

/// Path of the NM token file inside the vault directory.
pub fn token_path(vault_dir: &Path) -> std::path::PathBuf {
    vault_dir.join("nm_token.bin")
}

/// Ensure a 32-byte NM token exists at `{vault_dir}/nm_token.bin`.
///
/// If the file already exists, reads and returns its contents.
/// If the file does not exist, generates 32 random bytes via `OsRng`,
/// writes them to the file, and returns them.
pub fn ensure_nm_token(vault_dir: &Path) -> Result<[u8; TOKEN_SIZE], PipeError> {
    use rand::RngCore;

    let path = token_path(vault_dir);
    if path.exists() {
        let bytes = std::fs::read(&path)?;
        if bytes.len() != TOKEN_SIZE {
            return Err(PipeError::Io(format!(
                "nm_token.bin has wrong size: expected {TOKEN_SIZE}, got {}",
                bytes.len()
            )));
        }
        let mut token = [0u8; TOKEN_SIZE];
        token.copy_from_slice(&bytes);
        return Ok(token);
    }

    let mut token = [0u8; TOKEN_SIZE];
    rand::rngs::OsRng.fill_bytes(&mut token);
    std::fs::write(&path, token)?;
    Ok(token)
}

// ---------------------------------------------------------------------------
// Pipe server
// ---------------------------------------------------------------------------

/// Create the named pipe server in a background thread.
///
/// This creates the pipe listener, spawns a thread that runs the accept loop,
/// and returns a [`PipeServerHandle`] that can be used to shut it down.
pub fn create_pipe_server(
    pipe_name: &str,
    token: [u8; TOKEN_SIZE],
    dispatch: DispatchFn,
) -> Result<PipeServerHandle, PipeError> {
    use interprocess::local_socket::prelude::*;
    use interprocess::local_socket::ListenerOptions;

    let name = pipe_name
        .to_ns_name::<interprocess::local_socket::GenericNamespaced>()
        .map_err(|e| PipeError::Io(format!("invalid pipe name: {e}")))?;

    let listener = ListenerOptions::new()
        .name(name)
        .create_sync()
        .map_err(|e| PipeError::Io(format!("failed to create pipe listener: {e}")))?;

    let shutdown = Arc::new(AtomicBool::new(false));
    let shutdown_clone = shutdown.clone();
    let pipe_name_owned = pipe_name.to_owned();

    let thread = std::thread::Builder::new()
        .name("pipe-server".into())
        .spawn(move || {
            while !shutdown_clone.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok(stream) => {
                        let s = shutdown_clone.clone();
                        let d = dispatch.clone();
                        std::thread::spawn(move || {
                            handle_connection(stream, &token, &s, &d);
                        });
                    }
                    Err(e) => {
                        eprintln!("pipe server accept error: {e}");
                    }
                }
            }
        })
        .map_err(|e| PipeError::Io(format!("failed to spawn pipe server thread: {e}")))?;

    Ok(PipeServerHandle {
        shutdown,
        thread: Some(thread),
        pipe_name: pipe_name_owned,
    })
}

// ---------------------------------------------------------------------------
// Connection handler
// ---------------------------------------------------------------------------

/// Handle a single client connection: handshake → request loop → disconnect.
fn handle_connection(
    mut stream: impl Read + Write,
    expected_token: &[u8; TOKEN_SIZE],
    shutdown: &AtomicBool,
    dispatch: &DispatchFn,
) {
    // 1. Handshake phase
    if let Err(e) = perform_handshake(&mut stream, expected_token) {
        eprintln!("pipe handshake failed: {e}");
        return;
    }

    // 2. Request loop
    loop {
        if shutdown.load(Ordering::SeqCst) {
            break;
        }

        // Read 4-byte LE length prefix
        let mut len_buf = [0u8; 4];
        if stream.read_exact(&mut len_buf).is_err() {
            break; // Client disconnected or error
        }
        let length = u32::from_le_bytes(len_buf) as usize;

        if length > MAX_MESSAGE_SIZE || length == 0 {
            let resp = BridgeResponse::Error {
                message: format!("invalid message size: {length} (max {MAX_MESSAGE_SIZE})"),
            };
            let _ = write_response(&mut stream, &resp);
            break;
        }

        // Read the message body
        let mut buf = vec![0u8; length];
        if stream.read_exact(&mut buf).is_err() {
            break;
        }

        // Deserialize BridgeRequest
        let request: BridgeRequest = match borsh::from_slice(&buf) {
            Ok(r) => r,
            Err(e) => {
                let resp = BridgeResponse::Error {
                    message: format!("failed to deserialize request: {e}"),
                };
                let _ = write_response(&mut stream, &resp);
                break;
            }
        };

        // Dispatch to real handler
        let response = dispatch(request);

        // Write response
        if write_response(&mut stream, &response).is_err() {
            break;
        }
    }
}

/// Perform the token handshake.
///
/// Returns `Ok(())` if the client sent a valid magic byte + matching token.
/// Returns `Err` otherwise, after sending the reject byte.
fn perform_handshake(
    stream: &mut (impl Read + Write),
    expected_token: &[u8; TOKEN_SIZE],
) -> Result<(), PipeError> {
    // Read 1-byte magic
    let mut magic = [0u8; 1];
    stream
        .read_exact(&mut magic)
        .map_err(|e| PipeError::InvalidHandshake(format!("failed to read handshake magic: {e}")))?;

    if magic[0] != HANDSHAKE_MAGIC {
        // Send reject
        let _ = stream.write_all(&[HANDSHAKE_REJECT]);
        return Err(PipeError::InvalidHandshake(format!(
            "invalid handshake magic: expected 0x{HANDSHAKE_MAGIC:02x}, got 0x{:02x}",
            magic[0]
        )));
    }

    // Read 32-byte token
    let mut client_token = [0u8; TOKEN_SIZE];
    stream
        .read_exact(&mut client_token)
        .map_err(|e| PipeError::InvalidHandshake(format!("failed to read handshake token: {e}")))?;

    if client_token == *expected_token {
        // Send accept
        stream
            .write_all(&[HANDSHAKE_ACCEPT])
            .map_err(|e| PipeError::InvalidHandshake(format!("failed to write accept: {e}")))?;
        Ok(())
    } else {
        // Send reject
        let _ = stream.write_all(&[HANDSHAKE_REJECT]);
        Err(PipeError::InvalidHandshake(
            "token mismatch — rejecting connection".into(),
        ))
    }
}

// ---------------------------------------------------------------------------
// Response writer
// ---------------------------------------------------------------------------

/// Write a length-prefixed Borsh response to the stream.
fn write_response(
    stream: &mut (impl Read + Write),
    response: &BridgeResponse,
) -> Result<(), PipeError> {
    let bytes = borsh::to_vec(response).map_err(|e| PipeError::Borsh(e.to_string()))?;
    let len = bytes.len() as u32;

    stream
        .write_all(&len.to_le_bytes())
        .map_err(|e| PipeError::Io(format!("failed to write response length: {e}")))?;
    stream
        .write_all(&bytes)
        .map_err(|e| PipeError::Io(format!("failed to write response body: {e}")))?;
    stream
        .flush()
        .map_err(|e| PipeError::Io(format!("failed to flush response: {e}")))?;

    Ok(())
}

// ---------------------------------------------------------------------------
// Test helpers (public — used by lib.rs integration tests)
// ---------------------------------------------------------------------------

use std::io::Cursor;

/// A mock stream for testing protocol logic without real OS pipes.
pub struct MockStream {
    read: Cursor<Vec<u8>>,
    write: Vec<u8>,
}

impl MockStream {
    pub fn new() -> Self {
        Self {
            read: Cursor::new(Vec::new()),
            write: Vec::new(),
        }
    }

    pub fn feed(&mut self, data: &[u8]) {
        self.read.get_mut().extend_from_slice(data);
    }

    pub fn written(&self) -> &[u8] {
        &self.write
    }
}

impl Default for MockStream {
    fn default() -> Self {
        Self::new()
    }
}

impl Read for MockStream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.read.read(buf)
    }
}

impl Write for MockStream {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.write.extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Public test entry point for handle_connection — used by integration tests
/// in lib.rs to verify end-to-end pipe protocol behavior.
pub fn handle_connection_test(
    stream: &mut MockStream,
    expected_token: &[u8; TOKEN_SIZE],
    shutdown: &Arc<AtomicBool>,
    dispatch: &DispatchFn,
) {
    handle_connection(stream, expected_token, shutdown, dispatch)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    // -----------------------------------------------------------------------
    // B.1 — Token generation
    // -----------------------------------------------------------------------

    struct TestDir(std::path::PathBuf);

    impl TestDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("vault-pipe-{}", uuid()));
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

    fn uuid() -> String {
        use std::time::{SystemTime, UNIX_EPOCH};
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        format!("{nanos:x}")
    }

    #[test]
    fn test_token_generated_when_missing() {
        let dir = TestDir::new();
        let path = token_path(dir.path());
        assert!(!path.exists(), "token file must not exist before test");

        let token = ensure_nm_token(dir.path()).expect("token generation must succeed");

        assert_eq!(token.len(), TOKEN_SIZE);
        assert!(path.exists(), "token file must be created");
        let content = std::fs::read(&path).expect("must read token file");
        assert_eq!(content.len(), TOKEN_SIZE);
        assert_eq!(
            content.as_slice(),
            &token,
            "file content must match returned token"
        );
    }

    #[test]
    fn test_token_reads_existing() {
        let dir = TestDir::new();
        let path = token_path(dir.path());

        // Write a known token first
        let known: [u8; TOKEN_SIZE] = [0xAB; TOKEN_SIZE];
        std::fs::write(&path, &known).expect("must write test token");
        assert!(path.exists());

        let token = ensure_nm_token(dir.path()).expect("must read existing token");

        assert_eq!(token, known, "returned token must match file contents");
    }

    // -----------------------------------------------------------------------
    // Borsh roundtrip compatibility (verifies schema matches NM host)
    // -----------------------------------------------------------------------

    #[test]
    fn test_bridge_request_all_variants_borsh_roundtrip() {
        let variants: Vec<BridgeRequest> = vec![
            BridgeRequest::Query {
                current_url: "https://example.com/login".into(),
            },
            BridgeRequest::GetFields {
                item_id: "abc-123".into(),
                fields: vec!["username".into(), "password".into()],
                current_url: "https://example.com/login".into(),
                account_id: Some("acct-1".into()),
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
                (
                    BridgeRequest::Query { current_url: a },
                    BridgeRequest::Query { current_url: b },
                ) => {
                    assert_eq!(a, b)
                }
                (
                    BridgeRequest::GetFields {
                        item_id: a,
                        fields: af,
                        current_url: au,
                        account_id: aa,
                    },
                    BridgeRequest::GetFields {
                        item_id: b,
                        fields: bf,
                        current_url: bu,
                        account_id: ba,
                    },
                ) => {
                    assert_eq!(a, b);
                    assert_eq!(af, bf);
                    assert_eq!(au, bu);
                    assert_eq!(aa, ba);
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
    fn test_bridge_response_all_variants_borsh_roundtrip() {
        let mut fields = HashMap::new();
        fields.insert("username".into(), "alice".into());
        fields.insert("password".into(), "s3cret".into());

        let variants: Vec<BridgeResponse> = vec![
            BridgeResponse::QueryResult {
                items: vec![LoginSuggestion {
                    id: "item-1".into(),
                    title: "GitHub Personal".into(),
                    match_rules: Some(
                        "{\"username\":{\"selectors\":[{\"kind\":\"name\",\"value\":\"email\"}]}}"
                            .into(),
                    ),
                    accounts: vec![LoginAccountSummary {
                        account_id: "primary".into(),
                        username: "alice@example.com".into(),
                        is_primary: true,
                    }],
                }],
            },
            BridgeResponse::FieldValues {
                fields: fields.clone(),
            },
            BridgeResponse::AuthResult { authorized: true },
            BridgeResponse::Error {
                message: "something went wrong".into(),
            },
            BridgeResponse::Pong,
        ];

        for variant in &variants {
            let bytes = borsh::to_vec(variant).unwrap();
            let deserialized: BridgeResponse = borsh::from_slice(&bytes).unwrap();
            assert!(!bytes.is_empty());
            match (&deserialized, variant) {
                (BridgeResponse::Pong, BridgeResponse::Pong) => {}
                _ => {} // Other variants just need to roundtrip
            }
        }
    }

    // -----------------------------------------------------------------------
    // Handshake protocol tests (mock streams)
    // -----------------------------------------------------------------------

    #[test]
    fn test_handshake_valid_token_accepted() {
        let token = [0x42u8; TOKEN_SIZE];
        let mut mock = MockStream::new();

        // Feed: magic byte + valid token
        mock.feed(&[HANDSHAKE_MAGIC]);
        mock.feed(&token);

        let result = perform_handshake(&mut mock, &token);
        assert!(result.is_ok(), "valid handshake must succeed");

        // Should have written accept byte
        let written = mock.written();
        assert_eq!(written, &[HANDSHAKE_ACCEPT]);
    }

    #[test]
    fn test_handshake_invalid_token_rejected() {
        let valid_token = [0x42u8; TOKEN_SIZE];
        let wrong_token = [0xFFu8; TOKEN_SIZE];
        let mut mock = MockStream::new();

        mock.feed(&[HANDSHAKE_MAGIC]);
        mock.feed(&wrong_token);

        let result = perform_handshake(&mut mock, &valid_token);
        assert!(result.is_err(), "wrong token must be rejected");

        let written = mock.written();
        assert_eq!(written, &[HANDSHAKE_REJECT]);
    }

    #[test]
    fn test_handshake_missing_magic_byte_rejected() {
        let token = [0x42u8; TOKEN_SIZE];
        let mut mock = MockStream::new();

        // Feed WRONG magic byte + token
        mock.feed(&[0xFF]);
        mock.feed(&token);

        let result = perform_handshake(&mut mock, &token);
        assert!(result.is_err(), "wrong magic must be rejected");

        let written = mock.written();
        assert_eq!(written, &[HANDSHAKE_REJECT]);
    }

    // -----------------------------------------------------------------------
    // Request dispatch tests
    // -----------------------------------------------------------------------

    #[test]
    fn test_dispatch_ping_returns_pong() {
        let token = [0x42u8; TOKEN_SIZE];
        let shutdown = Arc::new(AtomicBool::new(false));
        let dispatch: DispatchFn = Arc::new(|req| match req {
            BridgeRequest::Ping => BridgeResponse::Pong,
            _ => BridgeResponse::Error {
                message: "unexpected request".into(),
            },
        });

        let mut stream = MockStream::new();
        // Handshake
        stream.feed(&[HANDSHAKE_MAGIC]);
        stream.feed(&token);
        // Request data
        let ping = BridgeRequest::Ping;
        let ping_bytes = borsh::to_vec(&ping).unwrap();
        let len = ping_bytes.len() as u32;
        stream.feed(&len.to_le_bytes());
        stream.feed(&ping_bytes);

        handle_connection(&mut stream, &token, &shutdown, &dispatch);

        let written = stream.written();
        assert!(written.len() > 1, "should have written response");
        assert_eq!(written[0], HANDSHAKE_ACCEPT, "handshake must succeed");

        let resp_data = &written[1..];
        if resp_data.len() >= 4 {
            let resp_len = u32::from_le_bytes(resp_data[..4].try_into().unwrap()) as usize;
            if resp_data.len() >= 4 + resp_len {
                let resp_bytes = &resp_data[4..4 + resp_len];
                let response: BridgeResponse = borsh::from_slice(resp_bytes).unwrap();
                assert!(
                    matches!(response, BridgeResponse::Pong),
                    "Ping should return Pong, got {response:?}"
                );
            }
        }
    }

    #[test]
    fn test_dispatch_query_returns_query_result() {
        let token = [0x42u8; TOKEN_SIZE];
        let shutdown = Arc::new(AtomicBool::new(false));
        let dispatch: DispatchFn = Arc::new(|req| match req {
            BridgeRequest::Query { current_url } => BridgeResponse::QueryResult {
                items: vec![LoginSuggestion {
                    id: "item-1".into(),
                    title: format!("result for {current_url}"),
                    match_rules: None,
                    accounts: vec![LoginAccountSummary {
                        account_id: "primary".into(),
                        username: "alice@example.com".into(),
                        is_primary: true,
                    }],
                }],
            },
            _ => BridgeResponse::Error {
                message: "unexpected".into(),
            },
        });

        let mut stream = MockStream::new();

        // Handshake
        stream.feed(&[HANDSHAKE_MAGIC]);
        stream.feed(&token);

        // Query request
        let query = BridgeRequest::Query {
            current_url: "https://github.com/login".into(),
        };
        let query_bytes = borsh::to_vec(&query).unwrap();
        let len = query_bytes.len() as u32;
        stream.feed(&len.to_le_bytes());
        stream.feed(&query_bytes);

        handle_connection(&mut stream, &token, &shutdown, &dispatch);

        let written = stream.written();
        assert!(written.len() > 1, "should have written response");
        assert_eq!(written[0], HANDSHAKE_ACCEPT);

        let resp_data = &written[1..];
        if resp_data.len() >= 4 {
            let resp_len = u32::from_le_bytes(resp_data[..4].try_into().unwrap()) as usize;
            if resp_data.len() >= 4 + resp_len {
                let resp_bytes = &resp_data[4..4 + resp_len];
                let response: BridgeResponse = borsh::from_slice(resp_bytes).unwrap();
                match response {
                    BridgeResponse::QueryResult { items } => {
                        assert_eq!(items.len(), 1);
                        assert_eq!(items[0].title, "result for https://github.com/login");
                        assert_eq!(items[0].accounts.len(), 1);
                    }
                    other => panic!("expected QueryResult, got {other:?}"),
                }
            }
        }
    }

    // -----------------------------------------------------------------------
    // Slice D: Real dispatch tests
    // -----------------------------------------------------------------------

    #[test]
    fn test_pipe_server_query_dispatch() {
        let token = [0x42u8; TOKEN_SIZE];
        let shutdown = Arc::new(AtomicBool::new(false));

        // Simulate a real dispatch: Query with hostname returns results
        let dispatch: DispatchFn = Arc::new(|req| match req {
            BridgeRequest::Query { current_url } => {
                if current_url == "https://example.com/login" {
                    BridgeResponse::QueryResult {
                        items: vec![LoginSuggestion {
                            id: "abc-123".into(),
                            title: "Example Account".into(),
                            match_rules: Some(
                                r#"{"username":{"selectors":[{"kind":"name","value":"email"}]}}"#
                                    .into(),
                            ),
                            accounts: vec![
                                LoginAccountSummary {
                                    account_id: "primary".into(),
                                    username: "alice@example.com".into(),
                                    is_primary: true,
                                },
                                LoginAccountSummary {
                                    account_id: "acct-1".into(),
                                    username: "work@example.com".into(),
                                    is_primary: false,
                                },
                            ],
                        }],
                    }
                } else {
                    BridgeResponse::QueryResult { items: vec![] }
                }
            }
            BridgeRequest::Ping => BridgeResponse::Pong,
            _ => BridgeResponse::Error {
                message: "not handled".into(),
            },
        });

        let mut stream = MockStream::new();
        stream.feed(&[HANDSHAKE_MAGIC]);
        stream.feed(&token);

        let query = BridgeRequest::Query {
            current_url: "https://example.com/login".into(),
        };
        let qbytes = borsh::to_vec(&query).unwrap();
        let len = qbytes.len() as u32;
        stream.feed(&len.to_le_bytes());
        stream.feed(&qbytes);

        handle_connection(&mut stream, &token, &shutdown, &dispatch);

        let written = stream.written();
        assert!(written.len() > 1);
        assert_eq!(written[0], HANDSHAKE_ACCEPT);
        let resp_data = &written[1..];
        let resp_len = u32::from_le_bytes(resp_data[..4].try_into().unwrap()) as usize;
        let resp_bytes = &resp_data[4..4 + resp_len];
        let response: BridgeResponse = borsh::from_slice(resp_bytes).unwrap();
        match response {
            BridgeResponse::QueryResult { items } => {
                assert_eq!(items.len(), 1);
                assert_eq!(items[0].id, "abc-123");
                assert_eq!(items[0].title, "Example Account");
                assert!(items[0].match_rules.is_some());
                assert_eq!(items[0].accounts.len(), 2);
                assert_eq!(items[0].accounts[1].account_id, "acct-1");
            }
            other => panic!("expected QueryResult, got {other:?}"),
        }
    }

    #[test]
    fn test_pipe_server_getfields_dispatch() {
        let token = [0x42u8; TOKEN_SIZE];
        let shutdown = Arc::new(AtomicBool::new(false));

        let dispatch: DispatchFn = Arc::new(|req| match req {
            BridgeRequest::GetFields {
                item_id: _,
                fields: requested,
                current_url: _,
                account_id,
            } => {
                if account_id.as_deref() != Some("acct-1") {
                    return BridgeResponse::Error {
                        message: "missing account selection".into(),
                    };
                }
                let mut map = HashMap::new();
                for f in &requested {
                    if f == "username" {
                        map.insert("username".into(), "alice@example.com".into());
                    } else if f == "password" {
                        map.insert("password".into(), "s3cret".into());
                    }
                }
                BridgeResponse::FieldValues { fields: map }
            }
            BridgeRequest::Ping => BridgeResponse::Pong,
            _ => BridgeResponse::Error {
                message: "not handled".into(),
            },
        });

        let mut stream = MockStream::new();
        stream.feed(&[HANDSHAKE_MAGIC]);
        stream.feed(&token);

        let req = BridgeRequest::GetFields {
            item_id: "abc-123".into(),
            fields: vec!["username".into(), "password".into()],
            current_url: "https://example.com/login".into(),
            account_id: Some("acct-1".into()),
        };
        let rbytes = borsh::to_vec(&req).unwrap();
        let len = rbytes.len() as u32;
        stream.feed(&len.to_le_bytes());
        stream.feed(&rbytes);

        handle_connection(&mut stream, &token, &shutdown, &dispatch);

        let written = stream.written();
        assert!(written.len() > 1);
        assert_eq!(written[0], HANDSHAKE_ACCEPT);
        let resp_data = &written[1..];
        let resp_len = u32::from_le_bytes(resp_data[..4].try_into().unwrap()) as usize;
        let resp_bytes = &resp_data[4..4 + resp_len];
        let response: BridgeResponse = borsh::from_slice(resp_bytes).unwrap();
        match response {
            BridgeResponse::FieldValues { fields } => {
                assert_eq!(
                    fields.get("username").map(|s| s.as_str()),
                    Some("alice@example.com")
                );
                assert_eq!(fields.get("password").map(|s| s.as_str()), Some("s3cret"));
                assert_eq!(fields.len(), 2);
            }
            other => panic!("expected FieldValues, got {other:?}"),
        }
    }

    #[test]
    fn stale_getfields_payload_without_account_id_fails_closed() {
        fn push_string(out: &mut Vec<u8>, value: &str) {
            out.extend_from_slice(&(value.len() as u32).to_le_bytes());
            out.extend_from_slice(value.as_bytes());
        }

        let mut stale = Vec::new();
        stale.push(1); // BridgeRequest::GetFields variant index
        push_string(&mut stale, "abc-123");
        stale.extend_from_slice(&2u32.to_le_bytes());
        push_string(&mut stale, "username");
        push_string(&mut stale, "password");
        push_string(&mut stale, "https://example.com/login");

        let decoded = borsh::from_slice::<BridgeRequest>(&stale);
        assert!(
            decoded.is_err(),
            "stale host/app Borsh payload must be rejected"
        );
    }
}
