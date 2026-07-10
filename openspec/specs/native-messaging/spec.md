# native-messaging Specification

> **Source**: `vault-browser-extension` change (archived 2026-07-10)
> **Status**: Active — Phase 1 NM host as Tauri sidecar for browser extension IPC

## Purpose

A Native Messaging host binary (`vault-nm-host.exe`) bundled as a Tauri sidecar that bridges the browser extension to the main Tauri vault app via named pipe IPC. The NM host is a thin bridge with zero crypto access: it deserializes JSON from the extension's stdio, validates actions, forwards them over a named pipe, and returns responses. All encryption/decryption stays in the main Tauri process.

## Requirements

### Requirement: NM Host Binary as Tauri Sidecar [vault-browser-extension]

The system SHALL include `vault-nm-host.exe` as a Tauri sidecar binary declared in `tauri.conf.json` under `externalBin`. The binary SHALL be compiled from a separate Rust crate (`src-tauri/native-host/`) with ZERO cryptographic dependencies. The binary SHALL be bundled alongside the Tauri app and extracted to the app's install directory on installation. The binary path SHALL be resolvable at runtime via `tauri::api::process::Command::new_sidecar("vault-nm-host")`.

#### Scenario: NM host binary compiled and bundled

- GIVEN the vault app is built with `cargo tauri build`
- WHEN the installer runs
- THEN `vault-nm-host.exe` is included in the installer payload and extracted to the app install directory
- AND the binary has no dependencies on crypto crates (no `aes-gcm`, `argon2`, `chacha20poly1305` in its `Cargo.toml`)

#### Scenario: NM host binary resolved at runtime

- GIVEN the vault app is running and unlocked
- WHEN the app spawns the NM host via `Command::new_sidecar("vault-nm-host")`
- THEN Tauri resolves the sidecar path correctly in both development (`src-tauri/binaries/`) and production (extracted app dir) modes

### Requirement: NM Host Lifecycle [vault-browser-extension]

The system SHALL spawn the NM host process when the vault is unlocked and SHALL kill the NM host process when the vault is locked (full lock or idle lock). The NM host SHALL exit cleanly when its stdin is closed (pipe server shutdown) and when it receives an OS kill signal. The system MUST NOT leave orphaned NM host processes after vault lock.

#### Scenario: NM host spawned on unlock

- GIVEN the vault is locked
- WHEN the user unlocks with the master password
- THEN the Tauri app spawns `vault-nm-host.exe` and the pipe server begins accepting connections
- AND the NM host process is a child of the Tauri process

#### Scenario: NM host killed on full lock

- GIVEN the vault is unlocked and the NM host is running
- WHEN the user triggers a full lock (manual lock or window close)
- THEN the Tauri app kills the NM host process (`Child::kill()`)
- AND the pipe server is shut down
- AND no `vault-nm-host.exe` process remains running

#### Scenario: NM host killed on idle lock

- GIVEN the vault is unlocked, the NM host is running, and idle-lock is enabled
- WHEN the idle timeout fires and triggers an idle lock
- THEN the NM host process is killed and the pipe server is shut down
- AND quick_wrap is preserved in memory for quick-PIN resume (per vault-session spec)

#### Scenario: NM host exits when stdin closes

- GIVEN the NM host is running and connected to the extension
- WHEN the Tauri app closes the pipe server (which triggers stdin EOF on the NM host)
- THEN the NM host detects stdin closure, flushes any pending output, and exits with code 0

### Requirement: NM Host stdio JSON Protocol [vault-browser-extension]

The NM host SHALL communicate with the browser extension via stdin/stdout using JSON messages with a 4-byte native-endian length prefix, conforming to the Chrome Native Messaging protocol. Each message SHALL be a UTF-8 JSON object with an `action` field. The NM host SHALL validate the `action` field and the message structure before forwarding. Unknown actions SHALL be rejected with an error response. The NM host SHALL NOT buffer more than 1 MB of input per message (Chrome default limit).

#### Scenario: Extension sends valid query

- GIVEN the extension sends `{"action":"query","hostname":"github.com"}` with a 4-byte length prefix
- WHEN the NM host reads from stdin
- THEN the host reads the length prefix, reads exactly that many bytes, parses the JSON, validates `action`, and forwards the request to the named pipe
- AND writes the response back to stdout with a 4-byte length prefix

#### Scenario: Extension sends unknown action

- GIVEN the extension sends `{"action":"unknown_action"}` with a valid length prefix
- WHEN the NM host parses the message
- THEN the host writes `{"action":"error","message":"Unknown action: unknown_action"}` to stdout
- AND does NOT forward anything to the named pipe

#### Scenario: Extension sends malformed JSON

- GIVEN the extension sends invalid JSON bytes with a valid length prefix
- WHEN the NM host attempts to parse
- THEN the host writes a JSON error response to stdout
- AND closes the stdin/stdout gracefully without crashing

#### Scenario: Extension sends oversized message

- GIVEN the extension sends a message with a length prefix exceeding 1 MB
- WHEN the NM host reads the length prefix
- THEN the host rejects the message, writes an error response, and closes the connection

### Requirement: Named Pipe Protocol (Borsh) [vault-browser-extension]

The system SHALL use a named pipe at `\\.\pipe\vault-bridge` for communication between the NM host and the Tauri app. Messages SHALL be serialized as Borsh-encoded enums (`BridgeRequest` and `BridgeResponse`). The protocol SHALL be binary (Borsh), NOT JSON over the pipe, to avoid double serialization. Each message SHALL be prefixed with a 4-byte little-endian length.

**BridgeRequest variants:**
- `Query { hostname: String }` — search logins by exact hostname
- `GetFields { item_id: String, fields: Vec<String> }` — decrypt specific fields for an item
- `Authorize { hostname: String, pin: String }` — verify quick-PIN and store auth token
- `Ping` — keepalive / connectivity check

**BridgeResponse variants:**
- `QueryResult { items: Vec<LoginSuggestion> }` — matching items with titles and match_rules
- `FieldValues { fields: HashMap<String, String> }` — decrypted field values
- `AuthResult { authorized: bool }` — authorization result
- `Error { message: String }` — error with human-readable message
- `Pong` — keepalive response

`LoginSuggestion` SHALL contain: `id: String`, `title: String`, `match_rules: Option<String>` (decrypted JSON string or null).

#### Scenario: NM host sends Query over pipe

- GIVEN the NM host receives a valid `{"action":"query","hostname":"github.com"}` from the extension
- WHEN the NM host forwards it as `BridgeRequest::Query { hostname: "github.com" }` over the named pipe
- THEN the Tauri pipe server receives the Borsh-serialized request, deserializes it, and processes the query
- AND the NM host reads the `BridgeResponse::QueryResult { items }` from the pipe and converts it back to JSON for the extension

#### Scenario: NM host sends GetFields over pipe

- GIVEN the extension requests `{"action":"get_fields","id":"abc123","fields":["username","password"]}`
- WHEN the NM host forwards `BridgeRequest::GetFields { item_id: "abc123", fields: ["username","password"] }`
- THEN the Tauri app decrypts the requested fields and returns `BridgeResponse::FieldValues { fields: {"username":"alice@example.com","password":"s3cret"} }`
- AND the NM host converts the response to JSON `{"action":"get_fields_result","fields":{"username":"alice@example.com","password":"s3cret"}}` for the extension

#### Scenario: Ping/Pong keepalive

- GIVEN the NM host is connected to the pipe
- WHEN the Tauri app sends `BridgeResponse::Pong` or the NM host sends `BridgeRequest::Ping`
- THEN the other side responds with the corresponding Pong/Ping
- AND the round-trip confirms the connection is alive

### Requirement: Pipe Handshake and Token Authentication [vault-browser-extension]

On first connection to the named pipe, the NM host SHALL send a 32-byte random token as the first message (a special handshake frame, NOT a `BridgeRequest`). The Tauri pipe server SHALL read this token and compare it against the token stored in the vault data directory (`nm_token.bin`). If the token matches, the server accepts the connection and begins processing `BridgeRequest` messages. If the token does NOT match, the server SHALL close the pipe connection immediately and log the rejection. The token SHALL be generated once at NM host installation time (first run) and persisted to the vault data directory.

#### Scenario: Valid token handshake succeeds

- GIVEN the NM host reads `nm_token.bin` from the vault data directory and connects to the pipe
- WHEN the NM host sends the 32-byte token as the handshake frame
- THEN the Tauri pipe server validates the token and accepts the connection
- AND subsequent `BridgeRequest` messages are processed normally

#### Scenario: Invalid token handshake rejected

- GIVEN an unauthorized process connects to `\\.\pipe\vault-bridge`
- WHEN it sends an incorrect or missing 32-byte token
- THEN the Tauri pipe server closes the connection immediately
- AND the rejection is logged with a timestamp

#### Scenario: Token generated on first NM host run

- GIVEN the vault app is installed for the first time and `nm_token.bin` does not exist
- WHEN the Tauri app starts and needs to generate the token
- THEN a cryptographically random 32-byte token is generated and written to `vault_data_dir/nm_token.bin`
- AND the NM host reads this file on startup

### Requirement: Pipe ACL and Security [vault-browser-extension]

The named pipe SHALL be created with an ACL that restricts access to the current Windows user SID only. The pipe server SHALL NOT be accessible by other local users or over the network. The pipe SHALL be created in byte-mode (`PIPE_TYPE_BYTE`) with `PIPE_READMODE_BYTE`. The pipe server SHALL accept at most one client connection at a time (the NM host). The pipe name SHALL be `\\.\pipe\vault-bridge`.

#### Scenario: Pipe restricted to current user

- GIVEN the Tauri app creates the named pipe
- WHEN another Windows user on the same machine attempts to connect to `\\.\pipe\vault-bridge`
- THEN the connection is denied by the OS ACL
- AND no credential data is exposed to the other user

#### Scenario: Pipe rejects second client

- GIVEN the NM host is already connected to the pipe
- WHEN another process attempts to connect
- THEN the pipe server rejects or queues the connection based on the `PIPE_UNLIMITED_INSTANCES` setting
- AND at most one NM host instance is served at a time

### Requirement: Windows Registry Key Registration [vault-browser-extension]

The installer SHALL register the NM host in the Windows Registry so browsers can discover it. For Chrome/Chromium-based browsers, the key SHALL be written to `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app` with a value pointing to a manifest JSON file. For Firefox, the key SHALL be written to `HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app` with the same manifest path. The manifest JSON file SHALL contain: `name`, `description`, `path` (absolute path to `vault-nm-host.exe`), `type` ("stdio"), and `allowed_origins` (extension ID(s)). The registry keys SHALL be written by the installer post-install step and cleaned up on uninstall.

#### Scenario: Chrome registry key created on install

- GIVEN the vault is being installed via the NSIS/MSI installer
- WHEN the post-install script runs
- THEN the registry key `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app` is created
- AND its default value points to the NM host manifest JSON file in the install directory
- AND the manifest's `path` field contains the absolute path to `vault-nm-host.exe`

#### Scenario: Firefox registry key created on install

- GIVEN the vault is being installed
- WHEN the post-install script runs
- THEN the registry key `HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app` is created
- AND its default value points to the same NM host manifest JSON file

#### Scenario: Registry keys removed on uninstall

- GIVEN the vault is installed with registered NM host keys
- WHEN the user uninstalls the vault app
- THEN both the Chrome and Firefox registry keys are removed
- AND the NM host manifest JSON file is deleted from the install directory

#### Scenario: Manual registration via vault settings

- GIVEN the installer failed to write registry keys (e.g., non-elevated install)
- WHEN the user navigates to vault Settings and clicks "Registrar extensión en el navegador"
- THEN the Tauri app writes the registry keys and creates the manifest file with the correct NM host path
- AND the user is shown a success or error message in Spanish

### Requirement: NM Host Error Handling [vault-browser-extension]

The NM host SHALL handle errors gracefully without crashing. Errors during pipe communication SHALL be translated to JSON error responses sent to the extension. If the pipe is disconnected, the NM host SHALL return an error for pending requests and wait for reconnection. The NM host MUST NOT panic or abort on any input.

#### Scenario: NM host handles pipe disconnection

- GIVEN the NM host has a pending request to the pipe
- WHEN the Tauri app shuts down the pipe server unexpectedly
- THEN the NM host returns `{"action":"error","message":"Pipe connection lost — vault may be locked"}` to the extension
- AND the NM host process remains alive, waiting for the pipe server to restart

#### Scenario: NM host handles invalid Borsh data from pipe

- GIVEN the NM host receives corrupted or unexpected bytes from the pipe
- WHEN the host attempts to deserialize
- THEN the host logs the error internally and returns a JSON error to the extension
- AND the host does NOT crash or exit

## Non-Goals

- The NM host does NOT support named pipe operations on non-Windows platforms in Phase 1 (Windows-only sidecar).
- The NM host does NOT encrypt pipe traffic (the pipe is ACL-restricted to the current user; encryption is redundant at this IPC layer).
- The NM host does NOT support multiple concurrent pipe connections — one NM host, one pipe client.
