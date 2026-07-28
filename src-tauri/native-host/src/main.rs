//! Vault Native Messaging Host — zero-crypto bridge.
//!
//! Reads JSON messages from stdin (4-byte LE length prefix), validates the
//! action field, forwards the request over a named pipe to the Tauri app,
//! and writes the JSON response back to stdout.
//!
//! Exit codes:
//! - 0: normal exit (stdin EOF)
//! - 1: protocol error (malformed JSON, unknown action, oversized message)
//! - 2: pipe error (connection refused, broken pipe, handshake rejected)

mod bridge;
mod error;
mod protocol;

use std::path::PathBuf;

use bridge::{BridgeRequest, BridgeResponse, PipeClient};
use error::{exit_code, NmError};
use protocol::{read_message, write_message, NmResponse};

// ---------------------------------------------------------------------------
// CLI configuration
// ---------------------------------------------------------------------------

/// Parsed CLI arguments.
#[derive(Debug)]
struct CliArgs {
    pipe_name: String,
    token_path: PathBuf,
    verbose: bool,
}

/// Parse CLI arguments from an iterator of strings.
///
/// Public and testable — takes an iterator so tests can inject args without
/// touching `std::env::args()`.
fn parse_cli_args_from<I>(args: I) -> CliArgs
where
    I: IntoIterator<Item = String>,
{
    let mut pipe_name = crate::bridge::DEFAULT_PIPE_NAME.to_string();
    let mut token_path = default_token_path();
    let mut verbose = false;

    let mut iter = args.into_iter();
    // Skip program name (first arg) — the iterator passed by tests may or may
    // not include it, but we always skip position 0 in the real entry point.
    // For testing, callers pass only real args (no program name).
    let mut i = 0;
    while let Some(arg) = iter.next() {
        if i == 0 {
            i += 1;
            continue; // skip program name
        }
        match arg.as_str() {
            "--pipe-name" => {
                if let Some(val) = iter.next() {
                    pipe_name = val;
                }
            }
            "--token-path" => {
                if let Some(val) = iter.next() {
                    token_path = std::path::PathBuf::from(val);
                }
            }
            "--verbose" => {
                verbose = true;
            }
            _ => {
                eprintln!("warning: unknown argument: {arg}");
            }
        }
        i += 1;
    }

    CliArgs {
        pipe_name,
        token_path,
        verbose,
    }
}

fn default_token_path() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return PathBuf::from(appdata)
            .join("com.vault.app")
            .join("nm_token.bin");
    }

    PathBuf::from("nm_token.bin")
}

/// Parse CLI arguments from the real environment.
fn parse_cli_args() -> CliArgs {
    parse_cli_args_from(std::env::args())
}

// ---------------------------------------------------------------------------
// Action dispatch
// ---------------------------------------------------------------------------

/// Convert an [`NmRequest`] to a [`BridgeRequest`] based on the action field.
fn request_to_bridge(req: &protocol::NmRequest) -> Result<BridgeRequest, NmError> {
    match req.action.as_str() {
        "query" => {
            let hostname = req
                .hostname
                .clone()
                .ok_or_else(|| NmError::MissingField("hostname".into()))?;
            Ok(BridgeRequest::Query {
                current_url: req.url.clone().unwrap_or(hostname),
            })
        }
        "get_fields" => {
            let item_id = req
                .id
                .clone()
                .ok_or_else(|| NmError::MissingField("id".into()))?;
            let fields = req.fields.clone().unwrap_or_default();
            let current_url = req
                .url
                .clone()
                .ok_or_else(|| NmError::MissingField("url".into()))?;
            Ok(BridgeRequest::GetFields {
                item_id,
                fields,
                current_url,
                account_id: req.account_id.clone(),
            })
        }
        "authorize" => {
            let hostname = req
                .hostname
                .clone()
                .ok_or_else(|| NmError::MissingField("hostname".into()))?;
            let pin = req
                .pin
                .clone()
                .ok_or_else(|| NmError::MissingField("pin".into()))?;
            Ok(BridgeRequest::Authorize { hostname, pin })
        }
        "ping" => Ok(BridgeRequest::Ping),
        other => Err(NmError::UnknownAction(other.to_string())),
    }
}

/// Convert a [`BridgeResponse`] to an [`NmResponse`] for stdout.
fn bridge_to_nm_response(response: BridgeResponse, request_id: Option<String>) -> NmResponse {
    match response {
        BridgeResponse::QueryResult { items } => NmResponse::QueryResult {
            request_id,
            items: items
                .into_iter()
                .map(|item| protocol::LoginSuggestionDto {
                    id: item.id,
                    title: item.title,
                    match_rules: item.match_rules,
                    accounts: item
                        .accounts
                        .into_iter()
                        .map(|account| protocol::LoginAccountSummaryDto {
                            account_id: account.account_id,
                            username: account.username,
                            is_primary: account.is_primary,
                        })
                        .collect(),
                })
                .collect(),
        },
        BridgeResponse::FieldValues { fields } => {
            NmResponse::GetFieldsResult { request_id, fields }
        }
        BridgeResponse::AuthResult { authorized } => NmResponse::AuthResult {
            request_id,
            authorized,
        },
        BridgeResponse::Error { message } => NmResponse::Error {
            request_id,
            message,
        },
        BridgeResponse::Pong => NmResponse::Pong,
    }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

fn run() -> Result<(), NmError> {
    let config = parse_cli_args();

    if config.verbose {
        eprintln!("[vault-nm-host] pipe_name={}", config.pipe_name);
        eprintln!("[vault-nm-host] token_path={}", config.token_path.display());
    }

    // Read token from disk
    let token_bytes = std::fs::read(&config.token_path)
        .map_err(|e| NmError::PipeDisconnected(format!("cannot read token file: {e}")))?;

    if token_bytes.len() != 32 {
        return Err(NmError::PipeDisconnected(format!(
            "invalid token size: {} bytes (expected 32)",
            token_bytes.len()
        )));
    }

    let mut token = [0u8; 32];
    token.copy_from_slice(&token_bytes);

    // Connect to pipe
    if config.verbose {
        eprintln!("[vault-nm-host] connecting to pipe...");
    }

    let mut pipe = PipeClient::connect(&config.pipe_name, &token)?;

    if config.verbose {
        eprintln!("[vault-nm-host] connected, entering stdio loop");
    }

    // Main stdio loop
    let stdin = std::io::stdin();
    let mut stdin_reader = stdin.lock();
    let stdout = std::io::stdout();
    let mut stdout_writer = stdout.lock();

    loop {
        // Read request from stdin
        let request = match read_message(&mut stdin_reader)? {
            Some(req) => req,
            None => {
                // EOF on stdin — normal exit
                if config.verbose {
                    eprintln!("[vault-nm-host] stdin EOF, exiting");
                }
                return Ok(());
            }
        };

        if config.verbose {
            eprintln!("[vault-nm-host] received action={}", request.action);
        }

        // Convert to BridgeRequest
        let bridge_req = match request_to_bridge(&request) {
            Ok(req) => req,
            Err(e) => {
                let error_msg = e.to_string();
                eprintln!("[vault-nm-host] error: {error_msg}");
                let response = NmResponse::Error {
                    request_id: request.request_id.clone(),
                    message: error_msg,
                };
                write_message(&mut stdout_writer, &response)?;
                continue;
            }
        };

        // Forward to pipe and get response
        let bridge_resp = match pipe.roundtrip(&bridge_req) {
            Ok(resp) => resp,
            Err(e) => {
                let error_msg = e.to_string();
                eprintln!("[vault-nm-host] pipe error: {error_msg}");
                let response = NmResponse::Error {
                    request_id: request.request_id.clone(),
                    message: "Pipe connection lost — vault may be locked".to_string(),
                };
                write_message(&mut stdout_writer, &response)?;
                // On pipe error, we could attempt reconnection
                return Err(e);
            }
        };

        // Convert to NM response and write to stdout
        let nm_response = bridge_to_nm_response(bridge_resp, request.request_id.clone());
        write_message(&mut stdout_writer, &nm_response)?;
    }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

fn main() {
    match run() {
        Ok(()) => std::process::exit(0),
        Err(e) => {
            eprintln!("[vault-nm-host] fatal error: {e}");
            let code = exit_code(&e);
            std::process::exit(code);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_cli_parses_defaults() {
        use crate::bridge::DEFAULT_PIPE_NAME;

        let config = parse_cli_args_from(["exe".to_string()]);
        assert_eq!(config.pipe_name, DEFAULT_PIPE_NAME);
        assert_eq!(config.token_path, default_token_path());
        assert!(!config.verbose);
    }

    #[test]
    fn test_cli_parses_custom() {
        let config = parse_cli_args_from([
            "exe".to_string(),
            "--pipe-name".to_string(),
            r"\\.\pipe\vault-custom".to_string(),
            "--token-path".to_string(),
            r"C:\Users\test\vault\nm_token.bin".to_string(),
            "--verbose".to_string(),
        ]);
        assert_eq!(config.pipe_name, r"\\.\pipe\vault-custom");
        assert_eq!(
            config.token_path,
            std::path::PathBuf::from(r"C:\Users\test\vault\nm_token.bin")
        );
        assert!(config.verbose);
    }

    #[test]
    fn test_request_to_bridge_query() {
        let req = protocol::NmRequest {
            action: "query".into(),
            hostname: Some("github.com".into()),
            url: None,
            id: None,
            fields: None,
            account_id: None,
            pin: None,
            request_id: None,
        };
        let bridge = request_to_bridge(&req).unwrap();
        match bridge {
            BridgeRequest::Query { current_url } => assert_eq!(current_url, "github.com"),
            other => panic!("expected Query, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_query_prefers_current_url() {
        let req = protocol::NmRequest {
            action: "query".into(),
            hostname: Some("github.com".into()),
            url: Some("https://github.com/login?next=/settings".into()),
            id: None,
            fields: None,
            account_id: None,
            pin: None,
            request_id: None,
        };
        let bridge = request_to_bridge(&req).unwrap();
        match bridge {
            BridgeRequest::Query { current_url } => {
                assert_eq!(current_url, "https://github.com/login?next=/settings")
            }
            other => panic!("expected Query, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_query_preserves_full_hoteltech_url() {
        let req = protocol::NmRequest {
            action: "query".into(),
            hostname: Some("www.hoteltech.cl".into()),
            url: Some("https://www.hoteltech.cl/apps/sgm/manager/".into()),
            id: None,
            fields: None,
            account_id: None,
            pin: None,
            request_id: Some("req-hoteltech".into()),
        };

        let bridge = request_to_bridge(&req).unwrap();
        match bridge {
            BridgeRequest::Query { current_url } => {
                assert_eq!(current_url, "https://www.hoteltech.cl/apps/sgm/manager/")
            }
            other => panic!("expected Query, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_query_preserves_full_microsoft_oauth_url() {
        let oauth_url = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fwww.hoteltech.cl%2Fapps%2Fsgm%2Fmanager%2F";
        let req = protocol::NmRequest {
            action: "query".into(),
            hostname: Some("login.microsoftonline.com".into()),
            url: Some(oauth_url.into()),
            id: None,
            fields: None,
            account_id: None,
            pin: None,
            request_id: Some("req-ms".into()),
        };

        let bridge = request_to_bridge(&req).unwrap();
        match bridge {
            BridgeRequest::Query { current_url } => assert_eq!(current_url, oauth_url),
            other => panic!("expected Query, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_get_fields() {
        let req = protocol::NmRequest {
            action: "get_fields".into(),
            hostname: None,
            url: Some("https://github.com/login".into()),
            id: Some("abc-123".into()),
            fields: Some(vec!["username".into(), "password".into()]),
            account_id: Some("acct-1".into()),
            pin: None,
            request_id: None,
        };
        let bridge = request_to_bridge(&req).unwrap();
        match bridge {
            BridgeRequest::GetFields {
                item_id,
                fields,
                current_url,
                account_id,
            } => {
                assert_eq!(item_id, "abc-123");
                assert_eq!(fields, vec!["username", "password"]);
                assert_eq!(current_url, "https://github.com/login");
                assert_eq!(account_id.as_deref(), Some("acct-1"));
            }
            other => panic!("expected GetFields, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_get_fields_requires_url_context() {
        let req = protocol::NmRequest {
            action: "get_fields".into(),
            hostname: Some("github.com".into()),
            url: None,
            id: Some("abc-123".into()),
            fields: Some(vec!["username".into()]),
            account_id: None,
            pin: None,
            request_id: None,
        };

        let result = request_to_bridge(&req);
        assert!(result.is_err());
        match result.unwrap_err() {
            NmError::MissingField(field) => assert_eq!(field, "url"),
            other => panic!("expected MissingField(url), got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_authorize() {
        let req = protocol::NmRequest {
            action: "authorize".into(),
            hostname: Some("github.com".into()),
            url: None,
            id: None,
            fields: None,
            account_id: None,
            pin: Some("123456".into()),
            request_id: None,
        };
        let bridge = request_to_bridge(&req).unwrap();
        match bridge {
            BridgeRequest::Authorize { hostname, pin } => {
                assert_eq!(hostname, "github.com");
                assert_eq!(pin, "123456");
            }
            other => panic!("expected Authorize, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_ping() {
        let req = protocol::NmRequest {
            action: "ping".into(),
            hostname: None,
            url: None,
            id: None,
            fields: None,
            account_id: None,
            pin: None,
            request_id: None,
        };
        let bridge = request_to_bridge(&req).unwrap();
        match bridge {
            BridgeRequest::Ping => {} // expected
            other => panic!("expected Ping, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_unknown_action() {
        let req = protocol::NmRequest {
            action: "bad_action".into(),
            hostname: None,
            url: None,
            id: None,
            fields: None,
            account_id: None,
            pin: None,
            request_id: None,
        };
        let result = request_to_bridge(&req);
        assert!(result.is_err());
        match result.unwrap_err() {
            NmError::UnknownAction(action) => assert_eq!(action, "bad_action"),
            other => panic!("expected UnknownAction, got {other:?}"),
        }
    }

    #[test]
    fn test_request_to_bridge_missing_hostname() {
        let req = protocol::NmRequest {
            action: "query".into(),
            hostname: None,
            url: None,
            id: None,
            fields: None,
            account_id: None,
            pin: None,
            request_id: None,
        };
        let result = request_to_bridge(&req);
        assert!(result.is_err());
        match result.unwrap_err() {
            NmError::MissingField(field) => assert_eq!(field, "hostname"),
            other => panic!("expected MissingField, got {other:?}"),
        }
    }

    #[test]
    fn test_bridge_to_nm_response_query_result() {
        let bridge = BridgeResponse::QueryResult {
            items: vec![super::bridge::LoginSuggestion {
                id: "abc".into(),
                title: "Test".into(),
                match_rules: None,
                accounts: vec![super::bridge::LoginAccountSummary {
                    account_id: "primary".into(),
                    username: "alice@example.com".into(),
                    is_primary: true,
                }],
            }],
        };
        let nm = bridge_to_nm_response(bridge, Some("req-1".into()));
        match nm {
            NmResponse::QueryResult { request_id, items } => {
                assert_eq!(request_id.as_deref(), Some("req-1"));
                assert_eq!(items.len(), 1);
                assert_eq!(items[0].id, "abc");
                assert_eq!(items[0].title, "Test");
                assert_eq!(items[0].accounts.len(), 1);
                assert_eq!(items[0].accounts[0].account_id, "primary");
            }
            other => panic!("expected QueryResult, got {other:?}"),
        }
    }

    #[test]
    fn test_bridge_to_nm_response_pong() {
        let bridge = BridgeResponse::Pong;
        let nm = bridge_to_nm_response(bridge, None);
        match nm {
            NmResponse::Pong => {} // expected
            other => panic!("expected Pong, got {other:?}"),
        }
    }

    #[test]
    fn test_bridge_to_nm_response_error() {
        let bridge = BridgeResponse::Error {
            message: "test error".into(),
        };
        let nm = bridge_to_nm_response(bridge, Some("req-err".into()));
        match nm {
            NmResponse::Error {
                request_id,
                message,
            } => {
                assert_eq!(request_id.as_deref(), Some("req-err"));
                assert_eq!(message, "test error");
            }
            other => panic!("expected Error, got {other:?}"),
        }
    }
}
