# vault-session Specification

## Purpose

Unlocking the vault with the master password, keeping derived keys in memory only, supporting ephemeral Quick-PIN resume after idle lock, enforcing configurable idle/full lock behavior, and clearing session-bound state on lock.

## Requirements

### Requirement: Unlock

The system SHALL unlock the vault when the user enters the master password: the system re-derives the Argon2id key using the persisted salt, keeps the key in memory only, activates the session, and (if the user supplied a valid quick PIN) mints an ephemeral in-memory `quick_wrap` per the Quick-PIN Idle Unlock requirement. The system MUST NOT persist the in-memory key to disk in any form. The system MUST NOT use the BIP39 recovery phrase for daily unlock because BIP39 is removed from the product.

#### Scenario: Unlock success

- GIVEN a vault exists and is locked
- WHEN the user enters the correct master password and an optional 4-6 digit quick PIN
- THEN the system re-derives the key, loads the session, and decrypts items on demand
- AND the key resides only in process memory
- AND if a valid quick PIN was supplied, an ephemeral `quick_wrap` is minted in memory

#### Scenario: Unlock with wrong password

- GIVEN a vault exists and is locked
- WHEN the user enters an incorrect master password
- THEN the system rejects the attempt and applies a deliberate delay (rate-limit) before allowing another attempt
- AND the session remains locked

### Requirement: Quick-PIN Idle Unlock (Ephemeral In-Memory quick_wrap)

The system SHALL, at every successful master unlock where the user supplies a quick PIN, derive a Quick-PIN key-encryption key (Quick KEK) from that PIN using Argon2id with bounded KDF parameters distinct from the master-password KDF, and SHALL re-wrap the live data-encryption key (DEK) into an ephemeral `quick_wrap` blob stored ONLY in process memory (`AppSession`) alongside a `quick_salt`. The system MUST NOT persist `quick_wrap`, `quick_salt`, or the Quick KEK to disk in any form. The system SHALL accept only Quick PINs consisting of 4-6 ASCII decimal digits (`0-9`). The system SHALL provide an `unlock_quick(short_pin)` command that validates the PIN format, unwraps the DEK from `quick_wrap` without touching on-disk `pw_wrap`, and rate-limits failed attempts with a deliberate, monotonically increasing delay per failure within a session to bound PIN brute-force.

**Rationale for KDF hardness**: Because the quick-PIN input has low entropy (~13-20 bits for 4-6 digits), the Quick-KEK KDF MAY be harder than the master KDF (for example, `m=64 MiB / t=6 / p=4`). `quick_wrap` is ephemeral in-memory only, so there is no offline-brute-force target; the increased per-iteration cost throttles online attempts against the live process.

**Threat model / invariants:**
- `quick_wrap` lives ONLY while the process is alive and ONLY between idle locks; it is the credential for session RESUME after idle, never for vault-AT-REST access.
- The master password (via `pw_wrap`) remains the SOLE credential that unlocks the vault at rest (first open, window close, process exit, full lock); a 4-6 digit PIN alone MUST NOT suffice to recover the DEK after a full lock.
- On any FULL LOCK (window close, manual full-lock, forced exit), the system SHALL zeroize BOTH the in-memory DEK and `quick_wrap` so that only `pw_wrap` on disk remains as the recovery path.
- PIN brute-force is bounded by ephemeral lifetime, the master-password gate at window-close, and the rate-limit on `unlock_quick`.

#### Scenario: Master unlock mints quick_wrap

- GIVEN the vault is locked and the user knows the master password
- WHEN the user unlocks with the master password and supplies a 4-6 digit PIN
- THEN the system validates the PIN, derives the Quick KEK via Argon2id, wraps the live DEK into `quick_wrap`, stores it in process memory only, and DOES NOT persist `quick_wrap` or `quick_salt` to disk

#### Scenario: Invalid quick PIN rejected at master unlock

- GIVEN the vault is locked
- WHEN the user unlocks with the master password and supplies a PIN that is shorter than 4 digits, longer than 6 digits, or contains non-digit characters
- THEN the system rejects the unlock with a validation error and does not mint `quick_wrap`

#### Scenario: Quick-PIN re-unlocks after idle

- GIVEN the session is idle-locked (DEK cleared, `quick_wrap` retained in memory)
- WHEN the user enters the correct quick PIN
- THEN `unlock_quick` unwraps the DEK from `quick_wrap` and the session resumes WITHOUT re-entering the master password

#### Scenario: Wrong quick PIN is rate-limited

- GIVEN the session is idle-locked
- WHEN the user enters an incorrect 4-6 digit PIN repeatedly
- THEN each failed `unlock_quick` applies an increasing delay and the session remains idle-locked
- AND `quick_wrap` is NOT consumed or destroyed by failed attempts

#### Scenario: Malformed quick PIN rejected before unwrap

- GIVEN the session is idle-locked
- WHEN the user enters a PIN that is not 4-6 ASCII digits
- THEN `unlock_quick` rejects it immediately with a validation error and does not attempt to unwrap `quick_wrap`

#### Scenario: Quick wrap never persisted

- GIVEN the user has unlocked and `quick_wrap` exists in process memory
- WHEN the process is inspected at the SQLite/persistence layer
- THEN there is no `quick_wrap` or `quick_salt` column, row, or file artifact anywhere on disk

### Requirement: Inactivity Timeout Lock

The system SHALL lock the session automatically after a configurable inactivity timeout when idle-lock is enabled. The default timeout SHALL be 5 minutes and the default idle-lock state SHALL be enabled unless the user has disabled idle-lock via the Configurable Idle-Lock Disable requirement. On timeout lock (idle lock), the system MUST clear the in-memory DEK but SHALL retain the in-memory `quick_wrap` so the user may resume via the quick PIN. The system MUST NOT clear `quick_wrap` on an idle lock (only on a FULL LOCK).

#### Scenario: Auto-lock after timeout

- GIVEN the session is active, idle-lock is enabled, and the timeout is set to 5 minutes
- WHEN 5 minutes pass with no user activity
- THEN the session idle-locks: the DEK is cleared AND `quick_wrap` is retained so the user may resume with the quick PIN

#### Scenario: Idle lock leaves quick_wrap intact

- GIVEN the session is active with `quick_wrap` in memory
- WHEN an idle lock fires
- THEN the DEK is zeroized AND `quick_wrap` is preserved in memory for `unlock_quick`

#### Scenario: Disabled idle-lock prevents auto-lock

- GIVEN the session is active and idle-lock is disabled
- WHEN the configured timeout elapses with no user activity
- THEN the session remains unlocked and `quick_wrap` remains in memory

### Requirement: Manual Lock

The system SHALL provide a manual lock action that the user can trigger at any time. Manual lock SHALL behave as a FULL LOCK: it SHALL zeroize BOTH the in-memory DEK AND the in-memory `quick_wrap`, so resume requires the master password (not the quick PIN).

#### Scenario: Manual lock

- GIVEN the session is active
- WHEN the user triggers the manual lock action
- THEN the session FULL-locks: both the DEK and `quick_wrap` are zeroized
- AND resume requires the master password

### Requirement: Full Lock on Window Close

The system SHALL issue a FULL LOCK on window close, manual full-lock, and forced process exit. A FULL LOCK SHALL zeroize both the in-memory DEK and the in-memory `quick_wrap`, leaving ONLY `pw_wrap` on disk as the recovery path. After a full lock, the system SHALL require the master password to re-unlock; the quick PIN MUST NOT be accepted by `unlock_quick` because `quick_wrap` no longer exists.

#### Scenario: Window close triggers full lock

- GIVEN the session is active or idle-locked and `quick_wrap` is in memory
- WHEN the OS window-close event fires (or `RunEvent::ExitRequested`)
- THEN the system zeroizes the DEK AND `quick_wrap`, and the next unlock requires the master password

#### Scenario: Quick PIN rejected after full lock

- GIVEN a full lock has occurred (window was closed)
- WHEN the user attempts `unlock_quick` with any PIN
- THEN the attempt fails because `quick_wrap` no longer exists in memory
- AND only the master-password unlock path is available

### Requirement: SessionStatus Reports Lock Kind

The system SHALL expose a `SessionStatus` DTO that includes a `lock_kind` field serialized for Tauri IPC. `lock_kind` SHALL be one of `Unlocked`, `IdleLocked`, or `FullyLocked`. The system MAY derive a redundant `locked` boolean from `lock_kind != Unlocked` for frontend convenience, but `lock_kind` is the authoritative source of truth. After `lock_session(Idle)`, the system SHALL report `lock_kind=IdleLocked`. After any full lock (window close, manual full-lock, forced exit), the system SHALL report `lock_kind=FullyLocked`. After a successful unlock, the system SHALL report `lock_kind=Unlocked`. The frontend SHALL use `lock_kind` to choose whether to present the Quick-PIN unlock surface or the master-password unlock surface.

#### Scenario: Idle lock reports IdleLocked

- GIVEN the session is active and `quick_wrap` is in memory
- WHEN an idle lock fires
- THEN the system emits a `vault://locked` event with an empty payload as a notification
- AND the frontend reads `SessionStatus.lock_kind` separately via `session_status` to learn the current lock kind (`IdleLocked` or `FullyLocked`)

#### Scenario: Full lock reports FullyLocked

- GIVEN the session is active and `quick_wrap` is in memory
- WHEN the window closes (or the user triggers a manual full-lock)
- THEN the system emits a `vault://locked` event with an empty payload as a notification
- AND the frontend reads `SessionStatus.lock_kind` separately via `session_status` to learn the current lock kind (`FullyLocked`)

#### Scenario: Frontend picks unlock surface from lock_kind

- GIVEN the app receives a `SessionStatus` with `lock_kind=IdleLocked`
- WHEN the frontend renders the unlock screen
- THEN it presents the Quick-PIN unlock surface with a 4-6 digit PIN input that rejects non-digit characters
- AND given `lock_kind=FullyLocked`, it presents the master-password unlock surface

#### Scenario: Idle lock without quick_wrap reports FullyLocked

- GIVEN the session is active but no `quick_pin` was supplied at master unlock (no `quick_wrap` exists)
- WHEN an idle lock fires
- THEN the system emits a `vault://locked` event with an empty payload as a notification
- AND the frontend reads `SessionStatus.lock_kind` via `session_status`, which returns `FullyLocked`
- AND the frontend presents the master-password unlock surface

### Requirement: Configurable Idle-Lock Disable

The system SHALL expose a real idle-lock enable/disable toggle in Settings. When the user disables idle-lock, the system SHALL persist an `idle_lock_enabled: false` flag in `vault_meta` while preserving the real `timeout_sec` value. The idle watcher SHALL NOT trigger idle locks when `idle_lock_enabled` is false; the DEK and `quick_wrap` remain alive until a manual or full lock. When re-enabled, the system SHALL restore idle-lock behavior using the previously persisted `timeout_sec` without requiring the user to re-enter it.

#### Scenario: User disables idle-lock

- GIVEN the session is unlocked, idle-lock is enabled, and the timeout is set to 5 minutes
- WHEN the user toggles idle-lock OFF in Settings
- THEN `set_session_config` persists `idle_lock_enabled = false` and keeps `timeout_sec = 300`
- AND no idle lock fires regardless of inactivity

#### Scenario: User re-enables idle-lock

- GIVEN idle-lock is disabled and `timeout_sec` is 300
- WHEN the user toggles idle-lock ON in Settings
- THEN idle locks resume with the previously configured 5-minute timeout
- AND the user does not need to re-enter the timeout value

### Requirement: Session-State Clearing on Lock [vault-browser-extension]

On any lock event (idle, manual/full, or window-close), the system SHALL:
- Clear the clipboard (existing behavior).
- Clear any in-memory decrypted item caches held by the UI (existing behavior).
- **[vault-browser-extension]** Kill the NM host child process and shut down the named pipe server.
- **[vault-browser-extension]** Clear the `auth_tokens` map (all extension domain authorizations).
- Zeroize `quick_wrap` on FULL LOCK but preserve it on idle locks (existing behavior).
- Reset the quick-PIN failure counter on FULL LOCK (existing behavior).

#### Scenario: Session lock clears clipboard

- GIVEN the vault app set the clipboard during the active session
- WHEN the session locks (idle, manual, or window-close)
- THEN the clipboard is cleared

#### Scenario: Full lock zeroizes quick_wrap

- GIVEN the session is active with `quick_wrap` in memory
- WHEN a FULL LOCK occurs (manual lock or window close)
- THEN the clipboard is cleared AND `quick_wrap` is zeroized

#### Scenario: Idle lock clears extension state [vault-browser-extension]

- GIVEN the session is active, the pipe server is running, and `auth_tokens` contains two entries
- WHEN an idle lock fires
- THEN the NM host is killed, the pipe server is shut down, and `auth_tokens` is emptied
- AND `quick_wrap` is retained for quick-PIN resume
- AND the DEK is cleared

#### Scenario: Full lock clears extension state [vault-browser-extension]

- GIVEN the session is active, the pipe server is running, and `auth_tokens` contains entries
- WHEN a full lock occurs (manual or window close)
- THEN the NM host is killed, the pipe server is shut down, `auth_tokens` is emptied, `quick_wrap` is zeroized, and the DEK is cleared
- AND the clipboard is cleared

---

## [vault-browser-extension] — Added Requirements

### Requirement: Extension-Aware Session State [vault-browser-extension]

The `VaultState` (or equivalent session state struct) SHALL gain the following extension-related fields:
- `pipe_server: Option<PipeServerHandle>` — the handle to the named pipe server for NM host communication.
- `auth_tokens: HashMap<String, Instant>` — a map of authorized hostnames to their authorization expiry timestamps.
- `nm_host_child: Option<Child>` — the handle to the spawned NM host process.

The `auth_tokens` map SHALL be cleared in its entirety on any lock event (idle, full, or window-close). The NM host process SHALL be killed and the pipe server SHALL be shut down on any lock event. The pipe server SHALL be started and the NM host SHALL be spawned on successful vault unlock.

#### Scenario: Pipe server starts on unlock [vault-browser-extension]

- GIVEN the vault is locked
- WHEN the user unlocks with the master password
- THEN the pipe server is created at `\\.\pipe\vault-bridge` with current-user ACL
- AND the NM host process is spawned as a child process
- AND `VaultState.auth_tokens` is initialized as an empty HashMap

#### Scenario: Pipe server and NM host killed on full lock [vault-browser-extension]

- GIVEN the vault is unlocked with the pipe server active and NM host running
- WHEN a full lock occurs (manual lock, window close, or forced exit)
- THEN the NM host child process is killed (`Child::kill()`)
- AND the pipe server handle is dropped (closing the pipe)
- AND `auth_tokens` is cleared
- AND `quick_wrap` is zeroized (existing behavior)
- AND the clipboard is cleared (existing behavior)

#### Scenario: Pipe server and NM host killed on idle lock [vault-browser-extension]

- GIVEN the vault is unlocked with the pipe server active, NM host running, and idle-lock enabled
- WHEN an idle lock fires
- THEN the NM host is killed and the pipe server is shut down
- AND `auth_tokens` is cleared
- AND the DEK is cleared but `quick_wrap` is retained (existing behavior — quick-PIN resume still possible)
- AND the NM host will be re-spawned when the user resumes via quick-PIN

### Requirement: Extension Authorization Event [vault-browser-extension]

The system SHALL emit a `vault://external-auth-request` Tauri event when the extension requests credentials for a domain that has not been authorized in the current session. The event payload SHALL include: `hostname: String` (the domain requesting authorization) and `item_title: String` (the title of the Login item being accessed). The frontend SHALL listen for this event and display an authorization dialog with a quick-PIN input. The system SHALL provide an `authorize_extension_domain(hostname: String, pin: String)` Tauri command that verifies the PIN against `quick_wrap`, and on success, inserts `(hostname, Instant::now() + session_duration)` into `auth_tokens`.

#### Scenario: Event emitted for unauthorized domain [vault-browser-extension]

- GIVEN the vault is unlocked and `auth_tokens` is empty
- WHEN the extension sends a `GetFields` request for a Login item on `github.com`
- THEN the Tauri pipe server checks `auth_tokens` for "github.com" and finds no entry
- AND the system emits `vault://external-auth-request` with `{hostname: "github.com", item_title: "GitHub Personal"}`
- AND the frontend displays the authorization dialog in Spanish

#### Scenario: Authorization succeeds with valid PIN [vault-browser-extension]

- GIVEN the authorization dialog is displayed for `github.com`
- WHEN the user enters the correct quick-PIN and the frontend calls `authorize_extension_domain("github.com", "123456")`
- THEN the PIN is verified against `quick_wrap` (per vault-session Quick-PIN Idle Unlock requirement)
- AND `auth_tokens` gains entry `("github.com", expiry_timestamp)`
- AND the pending `GetFields` request proceeds and returns decrypted credentials

#### Scenario: Authorization fails with wrong PIN [vault-browser-extension]

- GIVEN the authorization dialog is displayed for `github.com`
- WHEN the user enters an incorrect quick-PIN
- THEN `authorize_extension_domain` returns `AuthResult { authorized: false }`
- AND no entry is added to `auth_tokens`
- AND the quick-PIN rate-limit counter is incremented (per vault-session spec)

#### Scenario: Authorized domain proceeds silently [vault-browser-extension]

- GIVEN `auth_tokens` contains a valid, non-expired entry for `github.com`
- WHEN the extension sends another `GetFields` request for the same domain
- THEN the request is processed immediately without emitting an event
- AND no authorization dialog is shown

### Requirement: Extension Re-Authorization After Lock [vault-browser-extension]

After any lock event that clears `auth_tokens`, the user SHALL be required to re-authorize each domain on the next credential request. The authorization tokens are NOT persisted to disk — they exist only in process memory. This aligns with the existing security model: session-bound secrets (DEK, quick_wrap, auth_tokens) are cleared on lock.

#### Scenario: Re-authorization required after idle lock [vault-browser-extension]

- GIVEN `github.com` was authorized before an idle lock
- WHEN the user resumes via quick-PIN and the extension requests credentials for `github.com`
- THEN `auth_tokens` is empty (cleared on idle lock), so a new `vault://external-auth-request` event is emitted
- AND the user must re-enter their quick-PIN to authorize `github.com` again

#### Scenario: Re-authorization required after full lock [vault-browser-extension]

- GIVEN `github.com` was authorized before a full lock (window close)
- WHEN the user re-opens the app, unlocks with master password, and the extension requests credentials
- THEN `auth_tokens` is empty
- AND a new authorization is required for `github.com`

## Non-Goals

- Biometric unlock, Windows Hello, hardware-bound keys, and TPM/DPAPI integration are out of scope.
- BIP39 recovery phrases are not used to unlock or recover the vault.
