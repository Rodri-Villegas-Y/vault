# Delta for vault-session

## ADDED Requirements

### Requirement: Quick-PIN Idle Unlock (Ephemeral In-Memory quick_wrap)

The system SHALL, at every successful master unlock where the user supplies a quick PIN, derive a Quick-PIN key-encryption key (Quick KEK) from that PIN using Argon2id with bounded KDF parameters distinct from the master-password KDF, and SHALL re-wrap the live data-encryption key (DEK) into an ephemeral `quick_wrap` blob stored ONLY in process memory (`AppSession`) alongside a `quick_salt`. The system MUST NOT persist `quick_wrap`, `quick_salt`, or the Quick KEK to disk in any form. The system SHALL accept only Quick PINs consisting of 4–6 ASCII decimal digits (`0-9`). The system SHALL provide an `unlock_quick(short_pin)` command that validates the PIN format, unwraps the DEK from `quick_wrap` without touching on-disk `pw_wrap`, and rate-limits failed attempts with a deliberate, monotonically increasing delay per failure within a session to bound PIN brute-force.

**Rationale for KDF hardness**: Because the quick-PIN input has low entropy (~13–20 bits for 4–6 digits), the Quick-KEK KDF MAY be harder than the master KDF (e.g., `m=64 MiB / t=6 / p=4`). `quick_wrap` is ephemeral in-memory only, so there is no offline-brute-force target; the increased per-iteration cost throttles online attempts against the live process.

**Threat model / invariants (security-review gate):**
- `quick_wrap` lives ONLY while the process is alive and ONLY between idle locks; it is the credential for session RESUME after idle, never for vault-AT-REST access.
- The master password (via `pw_wrap`) remains the SOLE credential that unlocks the vault at rest (first open, window close, process exit, full lock); a 4–6 digit PIN alone MUST NOT suffice to recover the DEK after a full lock.
- On any FULL LOCK (window close, manual full-lock, forced exit), the system SHALL zeroize BOTH the in-memory DEK and `quick_wrap` so that only `pw_wrap` on disk remains as the recovery path.
- PIN brute-force is bounded by: ephemeral lifetime (in-memory only), the master-password gate at window-close, and the rate-limit on `unlock_quick`.

(Req coverage: 1.11 dual-password)

#### Scenario: Master unlock mints quick_wrap

- GIVEN the vault is locked and the user knows the master password
- WHEN the user unlocks with the master password and supplies a 4–6 digit PIN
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
- WHEN the user enters an incorrect 4–6 digit PIN repeatedly
- THEN each failed `unlock_quick` applies an increasing delay and the session remains idle-locked
- AND `quick_wrap` is NOT consumed or destroyed by failed attempts

#### Scenario: Malformed quick PIN rejected before unwrap

- GIVEN the session is idle-locked
- WHEN the user enters a PIN that is not 4–6 ASCII digits
- THEN `unlock_quick` rejects it immediately with a validation error and does not attempt to unwrap `quick_wrap`

#### Scenario: Quick wrap never persisted

- GIVEN the user has unlocked and `quick_wrap` exists in process memory
- WHEN the process is inspected at the SQLite/persistence layer
- THEN there is no `quick_wrap` or `quick_salt` column, row, or file artifact anywhere on disk

### Requirement: Full Lock on Window Close

The system SHALL issue a FULL LOCK on window close, manual full-lock, and forced process exit. A FULL LOCK SHALL zeroize both the in-memory DEK and the in-memory `quick_wrap`, leaving ONLY `pw_wrap` on disk as the recovery path. After a full lock, the system SHALL require the master password to re-unlock; the quick PIN MUST NOT be accepted by `unlock_quick` because `quick_wrap` no longer exists.

(Req coverage: 1.11 — window-close forces master re-unlock)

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

(Req coverage: 1.11 lock-state reporting)

#### Scenario: Idle lock reports IdleLocked

- GIVEN the session is active and `quick_wrap` is in memory
- WHEN an idle lock fires
- THEN the system emits a lock event whose `lock_kind` is `IdleLocked`

#### Scenario: Full lock reports FullyLocked

- GIVEN the session is active and `quick_wrap` is in memory
- WHEN the window closes (or the user triggers a manual full-lock)
- THEN the system emits a lock event whose `lock_kind` is `FullyLocked`

#### Scenario: Frontend picks unlock surface from lock_kind

- GIVEN the app receives a `SessionStatus` with `lock_kind=IdleLocked`
- WHEN the frontend renders the unlock screen
- THEN it presents the Quick-PIN unlock surface with a 4–6 digit PIN input that rejects non-digit characters
- AND given `lock_kind=FullyLocked`, it presents the master-password unlock surface

#### Scenario: Idle lock without quick_wrap reports FullyLocked

- GIVEN the session is active but no `quick_pin` was supplied at master unlock (no `quick_wrap` exists)
- WHEN an idle lock fires
- THEN the system emits a lock event whose `lock_kind` is `FullyLocked`
- AND the frontend presents the master-password unlock surface

### Requirement: Configurable Idle-Lock Disable

The system SHALL expose a real idle-lock enable/disable toggle in Settings. When the user disables idle-lock, the system SHALL persist an `idle_lock_enabled: false` flag in `vault_meta` while preserving the real `timeout_sec` value. The idle watcher SHALL NOT trigger idle locks when `idle_lock_enabled` is false; the DEK and `quick_wrap` remain alive until a manual or full lock. When re-enabled, the system SHALL restore idle-lock behavior using the previously persisted `timeout_sec` without requiring the user to re-enter it.

(Req coverage: 1.11 disable idle-lock)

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

## MODIFIED Requirements

### Requirement: Unlock

The system SHALL unlock the vault when the user enters the master password: the system re-derives the Argon2id key using the persisted salt, keeps the key in memory only, activates the session, and (if the user supplied a valid quick PIN) mints an ephemeral in-memory `quick_wrap` per the Quick-PIN Idle Unlock requirement. The system MUST NOT persist the in-memory key to disk in any form. The system MUST NOT use the BIP39 recovery phrase for daily unlock (BIP39 is fully removed from the product — see vault-setup delta).

(Previously: unlock produced only the in-memory DEK; it now additionally accepts an optional quick PIN and mints the ephemeral `quick_wrap` so idle resume can use the quick PIN.)

#### Scenario: Unlock success

- GIVEN a vault exists and is locked
- WHEN the user enters the correct master password and an optional 4–6 digit quick PIN
- THEN the system re-derives the key, loads the session, and decrypts items on demand
- AND the key resides only in process memory
- AND if a valid quick PIN was supplied, an ephemeral `quick_wrap` is minted in memory

#### Scenario: Unlock with wrong password

- GIVEN a vault exists and is locked
- WHEN the user enters an incorrect master password
- THEN the system rejects the attempt and applies a deliberate delay (rate-limit) before allowing another attempt
- AND the session remains locked

### Requirement: Inactivity Timeout Lock

The system SHALL lock the session automatically after a configurable inactivity timeout when idle-lock is enabled. The default timeout SHALL be 5 minutes and the default idle-lock state SHALL be enabled unless the user has disabled idle-lock via the Configurable Idle-Lock Disable requirement. On timeout lock (idle lock), the system MUST clear the in-memory DEK but SHALL retain the in-memory `quick_wrap` so the user may resume via the quick PIN. The system MUST NOT clear `quick_wrap` on an idle lock (only on a FULL LOCK).

(Previously: timeout lock cleared the in-memory key; it now retains `quick_wrap` to enable quick-PIN resume, distinguishing idle lock from full lock, and respects an explicit `idle_lock_enabled` flag.)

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

(Previously: manual lock produced the same state as inactivity timeout lock; it now produces a FULL LOCK so the user deliberately demands master re-unlock.)

#### Scenario: Manual lock

- GIVEN the session is active
- WHEN the user triggers the manual lock action
- THEN the session FULL-locks: both the DEK and `quick_wrap` are zeroized
- AND resume requires the master password

### Requirement: Session-State Clearing on Lock

On any lock event (idle, manual/full, or window-close), the system SHALL clear the clipboard if the vault app set it during this session. The system SHOULD clear any in-memory decrypted item caches held by the UI. The system SHALL additionally zeroize `quick_wrap` on any FULL LOCK but preserve it on idle locks. The system SHALL reset the quick-PIN failure counter on a FULL LOCK.

(Previously: lock cleared clipboard + caches symmetrically; it now distinguishes idle vs full for `quick_wrap` lifetime.)

#### Scenario: Session lock clears clipboard

- GIVEN the vault app set the clipboard during the active session
- WHEN the session locks (idle, manual, or window-close)
- THEN the clipboard is cleared

#### Scenario: Full lock zeroizes quick_wrap

- GIVEN the session is active with `quick_wrap` in memory
- WHEN a FULL LOCK occurs (manual lock or window close)
- THEN the clipboard is cleared AND `quick_wrap` is zeroized

## REMOVED Requirements

(None — no existing vault-session requirement is fully removed; the BIP39 reference in Unlock is dropped via MODIFIED, not REMOVED.)