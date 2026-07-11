# Delta for vault-session

## ADDED Requirements

### Requirement: [NEW] Extension-Aware Session State

The `VaultState` (or equivalent session state struct) SHALL gain the following extension-related fields:
- `pipe_server: Option<PipeServerHandle>` — the handle to the named pipe server for NM host communication.
- `auth_tokens: HashMap<String, Instant>` — a map of authorized hostnames to their authorization expiry timestamps.
- `nm_host_child: Option<Child>` — the handle to the spawned NM host process.

The `auth_tokens` map SHALL be cleared in its entirety on any lock event (idle, full, or window-close). The NM host process SHALL be killed and the pipe server SHALL be shut down on any lock event. The pipe server SHALL be started and the NM host SHALL be spawned on successful vault unlock.

#### Scenario: Pipe server starts on unlock

- GIVEN the vault is locked
- WHEN the user unlocks with the master password
- THEN the pipe server is created at `\\.\pipe\vault-bridge` with current-user ACL
- AND the NM host process is spawned as a child process
- AND `VaultState.auth_tokens` is initialized as an empty HashMap

#### Scenario: Pipe server and NM host killed on full lock

- GIVEN the vault is unlocked with the pipe server active and NM host running
- WHEN a full lock occurs (manual lock, window close, or forced exit)
- THEN the NM host child process is killed (`Child::kill()`)
- AND the pipe server handle is dropped (closing the pipe)
- AND `auth_tokens` is cleared
- AND `quick_wrap` is zeroized (existing behavior)
- AND the clipboard is cleared (existing behavior)

#### Scenario: Pipe server and NM host killed on idle lock

- GIVEN the vault is unlocked with the pipe server active, NM host running, and idle-lock enabled
- WHEN an idle lock fires
- THEN the NM host is killed and the pipe server is shut down
- AND `auth_tokens` is cleared
- AND the DEK is cleared but `quick_wrap` is retained (existing behavior — quick-PIN resume still possible)
- AND the NM host will be re-spawned when the user resumes via quick-PIN

### Requirement: [NEW] Extension Authorization Event

The system SHALL emit a `vault://external-auth-request` Tauri event when the extension requests credentials for a domain that has not been authorized in the current session. The event payload SHALL include: `hostname: String` (the domain requesting authorization) and `item_title: String` (the title of the Login item being accessed). The frontend SHALL listen for this event and display an authorization dialog with a quick-PIN input. The system SHALL provide an `authorize_extension_domain(hostname: String, pin: String)` Tauri command that verifies the PIN against `quick_wrap`, and on success, inserts `(hostname, Instant::now() + session_duration)` into `auth_tokens`.

#### Scenario: Event emitted for unauthorized domain

- GIVEN the vault is unlocked and `auth_tokens` is empty
- WHEN the extension sends a `GetFields` request for a Login item on `github.com`
- THEN the Tauri pipe server checks `auth_tokens` for "github.com" and finds no entry
- AND the system emits `vault://external-auth-request` with `{hostname: "github.com", item_title: "GitHub Personal"}`
- AND the frontend displays the authorization dialog in Spanish

#### Scenario: Authorization succeeds with valid PIN

- GIVEN the authorization dialog is displayed for `github.com`
- WHEN the user enters the correct quick-PIN and the frontend calls `authorize_extension_domain("github.com", "123456")`
- THEN the PIN is verified against `quick_wrap` (per vault-session Quick-PIN Idle Unlock requirement)
- AND `auth_tokens` gains entry `("github.com", expiry_timestamp)`
- AND the pending `GetFields` request proceeds and returns decrypted credentials

#### Scenario: Authorization fails with wrong PIN

- GIVEN the authorization dialog is displayed for `github.com`
- WHEN the user enters an incorrect quick-PIN
- THEN `authorize_extension_domain` returns `AuthResult { authorized: false }`
- AND no entry is added to `auth_tokens`
- AND the quick-PIN rate-limit counter is incremented (per vault-session spec)

#### Scenario: Authorized domain proceeds silently

- GIVEN `auth_tokens` contains a valid, non-expired entry for `github.com`
- WHEN the extension sends another `GetFields` request for the same domain
- THEN the request is processed immediately without emitting an event
- AND no authorization dialog is shown

### Requirement: [NEW] Extension Re-Authorization After Lock

After any lock event that clears `auth_tokens`, the user SHALL be required to re-authorize each domain on the next credential request. The authorization tokens are NOT persisted to disk — they exist only in process memory. This aligns with the existing security model: session-bound secrets (DEK, quick_wrap, auth_tokens) are cleared on lock.

#### Scenario: Re-authorization required after idle lock

- GIVEN `github.com` was authorized before an idle lock
- WHEN the user resumes via quick-PIN and the extension requests credentials for `github.com`
- THEN `auth_tokens` is empty (cleared on idle lock), so a new `vault://external-auth-request` event is emitted
- AND the user must re-enter their quick-PIN to authorize `github.com` again

#### Scenario: Re-authorization required after full lock

- GIVEN `github.com` was authorized before a full lock (window close)
- WHEN the user re-opens the app, unlocks with master password, and the extension requests credentials
- THEN `auth_tokens` is empty
- AND a new authorization is required for `github.com`

## MODIFIED Requirements

### Requirement: [MODIFIED] Session-State Clearing on Lock

(Previously: "On any lock event (idle, manual/full, or window-close), the system SHALL clear the clipboard if the vault app set it during this session. The system SHOULD clear any in-memory decrypted item caches held by the UI. The system SHALL additionally zeroize quick_wrap on any FULL LOCK but preserve it on idle locks.")

On any lock event (idle, manual/full, or window-close), the system SHALL:
- Clear the clipboard (existing behavior).
- Clear any in-memory decrypted item caches held by the UI (existing behavior).
- [NEW] Kill the NM host child process and shut down the named pipe server.
- [NEW] Clear the `auth_tokens` map (all extension domain authorizations).
- Zeroize `quick_wrap` on FULL LOCK but preserve it on idle locks (existing behavior).
- Reset the quick-PIN failure counter on FULL LOCK (existing behavior).

#### Scenario: Idle lock clears extension state

- GIVEN the session is active, the pipe server is running, and `auth_tokens` contains two entries
- WHEN an idle lock fires
- THEN the NM host is killed, the pipe server is shut down, and `auth_tokens` is emptied
- AND `quick_wrap` is retained for quick-PIN resume
- AND the DEK is cleared

#### Scenario: Full lock clears extension state

- GIVEN the session is active, the pipe server is running, and `auth_tokens` contains entries
- WHEN a full lock occurs (manual or window close)
- THEN the NM host is killed, the pipe server is shut down, `auth_tokens` is emptied, `quick_wrap` is zeroized, and the DEK is cleared
- AND the clipboard is cleared
