# vault-session Specification

## Purpose

Unlocking the vault with the master password, keeping the derived key in memory only, enforcing an inactivity timeout, manual lock, and clearing session-bound state on lock.

## Requirements

### Requirement: Unlock

The system SHALL unlock the vault when the user enters the master password: the system re-derives the Argon2id key using the persisted salt, keeps the key in memory only, and activates the session. The system MUST NOT persist the in-memory key to disk in any form. The system MUST NOT use the BIP39 recovery phrase for daily unlock.

#### Scenario: Unlock success

- GIVEN a vault exists and is locked
- WHEN the user enters the correct master password
- THEN the system re-derives the key, loads the session, and decrypts items on demand
- AND the key resides only in process memory

#### Scenario: Unlock with wrong password

- GIVEN a vault exists and is locked
- WHEN the user enters an incorrect master password
- THEN the system rejects the attempt and applies a deliberate delay (rate-limit) before allowing another attempt
- AND the session remains locked

### Requirement: Inactivity Timeout Lock

The system SHALL lock the session automatically after a configurable inactivity timeout. The default timeout SHALL be 5 minutes. On timeout lock, the system MUST clear the in-memory key.

#### Scenario: Auto-lock after timeout

- GIVEN the session is active and the timeout is set to 5 minutes
- WHEN 5 minutes pass with no user activity
- THEN the session locks, the in-memory key is cleared, and re-unlock is required

### Requirement: Manual Lock

The system SHALL provide a manual lock action that the user can trigger at any time. Manual lock MUST produce the same state changes as inactivity timeout lock.

#### Scenario: Manual lock

- GIVEN the session is active
- WHEN the user triggers the lock action
- THEN the session locks and the in-memory key is cleared

### Requirement: Session-State Clearing on Lock

On any lock event (manual or timeout), the system SHALL clear the clipboard if the vault app set it during this session. The system SHOULD clear any in-memory decrypted item caches held by the UI.

#### Scenario: Session lock clears clipboard

- GIVEN the vault app set the clipboard during the active session
- WHEN the session locks (manual or timeout)
- THEN the clipboard is cleared

## Non-Goals

- Biometric unlock and Windows Hello are out of scope for the MVP.
- The recovery phrase is not used to unlock (see `vault-setup`).
