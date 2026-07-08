# Delta for vault-session

## ADDED Requirements

### Requirement: Set Quick-PIN from Settings (Master-Password Gated)

The system SHALL provide a `set_quick_pin(new_pin, master_password)` command that re-mints the ephemeral in-memory `quick_wrap` + `quick_salt` for an already-unlocked session using a user-supplied 4–6 ASCII-digit PIN. The command MUST verify the supplied `master_password` against the persisted `pw_wrap` BEFORE performing any re-mint and SHALL reject the operation WITHOUT mutating the existing `quick_wrap` or `quick_salt` when the master password is wrong. On success the system SHALL call the existing private `mint_quick_wrap(session, new_pin)` helper (re-derive Quick KEK via `derive_quick_kek`, re-wrap the live DEK), atomically replacing the previous `quick_wrap` and `quick_salt`. The new `quick_wrap` is ephemeral in-memory only and SHALL NOT be persisted to disk. The command SHALL reuse Phase-2's `validate_quick_pin` (4–6 digits) and reject malformed PINs before touching the wrap. The command MUST only succeed when the session is FULLY unlocked (`state.session.is_some()`); attempts while idle-locked (`state.idle_locked.is_some() && state.session.is_none()`) or fully-locked MUST be rejected with no mutation.

**Threat model / invariants (security-review gate — defense-in-depth against a walked-away-unlocked attacker):**
- Changing the quick-PIN is gated on the master password because `quick_wrap` is the credential for session resume after idle; an attacker at an unlocked keyboard who can re-mint `quick_wrap` with an arbitrary PIN could later resume the session without the master password. Requiring the master password raises the bar so a momentary unlocked-session access is insufficient to plant a resume credential the attacker controls.
- `quick_wrap` / `quick_salt` remain ephemeral in-memory only — `set_quick_pin` does NOT modify any on-disk artifact and does NOT bump `FMT_VERSION`. No DB schema change, no exporter/importer impact.
- The master-password check MUST occur strictly BEFORE re-deriving the Quick KEK or zeroizing the previous wrap; a wrong master MUST leave the previous `quick_wrap`/`quick_salt` byte-for-byte intact so the user's existing PIN keeps working.
- The fully-unlocked-only invariant matches Phase-2: `quick_wrap` lives on the live `AppSession`; while idle-locked the live DEK is zeroized so there is nothing LIVE to re-wrap, and re-wrapping against the idle-retained wrap would break the single-credential invariant. Re-mint is unlocked-only.

(Req coverage: 1 — Quick-PIN in Settings / change)

#### Scenario: Correct master password re-mints quick_wrap

- GIVEN the session is fully unlocked and a previous `quick_wrap` exists (or no quick-PIN is set yet)
- WHEN the user calls `set_quick_pin("482913", "<correct master password>")`
- THEN the system verifies the master password against `pw_wrap`, validates the new PIN (4–6 digits), re-derives the Quick KEK from the new PIN via `derive_quick_kek`, re-wraps the live DEK into a new `quick_wrap`, replaces `quick_salt`, and stores both ONLY in process memory
- AND nothing is written to disk and `FMT_VERSION` is unchanged
- AND subsequent idle resume succeeds with the NEW PIN

#### Scenario: Wrong master password rejects without mutating quick_wrap

- GIVEN the session is fully unlocked and a previous `quick_wrap` + `quick_salt` exist
- WHEN the user calls `set_quick_pin("123456", "<WRONG master password>")`
- THEN the system rejects the operation with a master-password error
- AND the previous `quick_wrap` and `quick_salt` are left UNCHANGED (byte-for-byte identical)
- AND the user can still resume from idle with the PREVIOUS quick-PIN
- AND the system performs NO re-mint, NO Quick-KEK derivation, and NO zeroize of the existing wrap

#### Scenario: Malformed new PIN rejected before any mutation

- GIVEN the session is fully unlocked
- WHEN the user calls `set_quick_pin("12", "<correct master password>")` (too short) OR `set_quick_pin("12a456", "<correct master password>")` (non-digit) OR `set_quick_pin("1234567", "<correct master password>")` (too long)
- THEN the system rejects with a validation error from `validate_quick_pin` and does NOT verify the master password against disk NOR mutate `quick_wrap`/`quick_salt`

#### Scenario: Setting quick-PIN while idle-locked is rejected

- GIVEN the session is IDLE-locked (`state.session.is_none() && state.idle_locked.is_some()`) and `quick_wrap` is retained in memory
- WHEN the user calls `set_quick_pin("482913", "<correct master password>")`
- THEN the system rejects the operation with an "unlocked-session-required" error
- AND the retained `quick_wrap` / `quick_salt` are NOT mutated
- AND idle resume with the previous quick-PIN still works

#### Scenario: Setting quick-PIN while fully-locked is rejected

- GIVEN the vault is fully locked (no `AppSession`, no `quick_wrap`)
- WHEN the user calls `set_quick_pin("482913", "<correct master password>")`
- THEN the system rejects the operation with a "no-active-session" error
- AND no `quick_wrap` / `quick_salt` are produced
- AND disk and `pw_wrap` are untouched

### Requirement: Clear Quick-PIN from Settings (Master-Password Gated, Zeroize)

The system SHALL provide a `clear_quick_pin(master_password)` command that DISABLES the quick-PIN by zeroizing the in-memory `quick_wrap` AND clearing `quick_salt` (set to absent/zero) so the vault falls back to master-only unlock. The command MUST verify the supplied `master_password` against the persisted `pw_wrap` BEFORE any zeroize and SHALL reject WITHOUT mutating `quick_wrap`/`quick_salt` when the master password is wrong. On success the system SHALL zeroize `quick_wrap` (using `Zeroizing` semantics) and SHALL clear `quick_salt`; after this, `unlock_quick` MUST fail (no `quick_wrap` to unwrap) and idle lock SHALL behave as a FULL LOCK (per the existing Idle lock without quick_wrap reports FullyLocked behaviour). The command MUST only succeed when the session is fully unlocked; attempts while idle-locked or fully-locked MUST be rejected with no mutation. The command SHALL NOT persist anything to disk and SHALL NOT bump `FMT_VERSION`.

**Threat model / invariants:** same as Set Quick-PIN — the master-password gate prevents an attacker at an unlocked keyboard from silently disabling a quick-PIN the user intentionally relies on, and from forcing a full-lock fallback. Clear is a destructive in-memory operation gated by the master credential.

(Req coverage: 1 — Quick-PIN in Settings / disable (Limpiar))

#### Scenario: Correct master password zeroizes quick_wrap and clears salt

- GIVEN the session is fully unlocked and `quick_wrap` + `quick_salt` exist in memory
- WHEN the user calls `clear_quick_pin("<correct master password>")`
- THEN the system verifies the master password, zeroizes `quick_wrap` (memory zeroed), and clears `quick_salt`
- AND a subsequent `unlock_quick` attempt with ANY PIN fails (no `quick_wrap` exists)
- AND a subsequent idle lock behaves as a FULL LOCK (`lock_kind=FullyLocked`, master-password surface shown)
- AND nothing is written to disk and `FMT_VERSION` is unchanged

#### Scenario: Wrong master password rejects without mutating

- GIVEN the session is fully unlocked and `quick_wrap` + `quick_salt` exist
- WHEN the user calls `clear_quick_pin("<WRONG master password>")`
- THEN the system rejects with a master-password error
- AND `quick_wrap` and `quick_salt` are left UNCHANGED
- AND the user can still resume from idle with the existing quick-PIN

#### Scenario: Clear while idle-locked is rejected

- GIVEN the session is idle-locked and `quick_wrap` is retained
- WHEN the user calls `clear_quick_pin("<correct master password>")`
- THEN the system rejects with an "unlocked-session-required" error
- AND the retained `quick_wrap` / `quick_salt` are NOT mutated and idle resume still works

#### Scenario: Clear while fully-locked is rejected

- GIVEN the vault is fully locked
- WHEN the user calls `clear_quick_pin("<correct master password>")`
- THEN the system rejects with a "no-active-session" error and disk is untouched

## REMOVED Requirements

(None — Phase-3 adds the `set_quick_pin` / `clear_quick_pin` commands alongside the existing `mint_quick_wrap`/`unlock_quick` primitives; it does not remove any Phase-2 requirement.)