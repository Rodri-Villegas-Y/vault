# global-shortcut Specification

## Purpose

OS-level global shortcut hotkeys that route the user to a specific pinned Secure Note, with per-note user-configurable binding and locked-state-aware routing (quick-PIN for idle locks, master for full locks). New capability introduced by the `vault-ux-phase2` change.

## Requirements

### Requirement: Per-Note User-Configurable Binding

The system SHALL allow the user to assign, from Settings, one global-shortcut hotkey per pinned Note. The binding SHALL be NULL until the user explicitly sets it (no hard-coded default such as `Ctrl+Shift+D`). Each pinned Note picks its OWN distinct hotkey; multiple notes MAY be pinned, each with its own binding. The system SHALL persist bindings via a pinned-note registry (item id + hotkey combination). The same hotkey MUST NOT be bound to two notes.

(Req coverage: 1.12 per-note user-configurable)

#### Scenario: Null until set

- GIVEN no shortcut is configured for a pinned note
- WHEN the user triggers any global shortcut registered by the app
- THEN nothing routes to that note (its binding is null and not registered with the OS)

#### Scenario: User assigns a hotkey to a pinned note

- GIVEN the user has pinned a Note in Settings
- WHEN the user records a hotkey (e.g. `Ctrl+Alt+N`) for that note and saves
- THEN the binding is persisted and the OS-level global shortcut is registered for that hotkey→note pair

#### Scenario: Two pinned notes get distinct hotkeys

- GIVEN two pinned notes A and B exist with no bindings
- WHEN the user assigns `Ctrl+Alt+1` to A and `Ctrl+Alt+2` to B
- THEN both bindings are registered and triggering each routes to the corresponding note

### Requirement: Binding Conflict Validation

The system SHALL validate a candidate hotkey against existing bindings before accepting it. If the candidate is already bound to another pinned note (or already reserved by the OS), the system SHALL reject the assignment with a clear conflict message and KEEP the previous binding of the affected note unchanged. The user MUST explicitly resolve the conflict (re-pick a hotkey or unbind the conflicting note) before reassigning.

(Req coverage: 1.12 conflict validation)

#### Scenario: Reject conflict with another note's binding

- GIVEN note A is bound to `Ctrl+Alt+1`
- WHEN the user attempts to bind note B to the same `Ctrl+Alt+1`
- THEN the system rejects the assignment with a conflict message and A's binding is unchanged

#### Scenario: Reject OS-reserved hotkey

- GIVEN the user records a hotkey reserved by the OS
- WHEN the system attempts to register it
- THEN registration fails with a conflict message and the note's previous binding (if any) is preserved

### Requirement: Locked-State Routing

When a registered global shortcut fires, the system SHALL first restore/focus the application window, then route based on the current lock state:
- If the session is IDLE-LOCKED (DEK cleared, `quick_wrap` retained per vault-session): focus the window and present the QUICK-PIN unlock surface; on successful quick-PIN unlock, navigate to the pinned Note in read-only NoteViewer mode.
- If the session is FULLY LOCKED (window-close/manual full-lock, no `quick_wrap`): focus the window and present the MASTER unlock surface; on successful master unlock, navigate to the pinned Note in read-only NoteViewer mode.
- If the session is UNLOCKED: focus the window and navigate directly to the pinned Note in read-only mode.

(Req coverage: 1.12 locked-state routing: idle→Quick-PIN, fully→master)

#### Scenario: Shortcut fires while unlocked

- GIVEN the session is unlocked and note A is bound to `Ctrl+Alt+1`
- WHEN `Ctrl+Alt+1` is pressed at the OS level
- THEN the window is focused and the app navigates to note A's read-only NoteViewer

#### Scenario: Shortcut fires while idle-locked

- GIVEN the session is idle-locked (`quick_wrap` retained) and note A is bound
- WHEN the global shortcut fires
- THEN the window is focused and the QUICK-PIN unlock surface is shown
- WHEN the user enters the correct quick PIN
- THEN the app navigates to note A's read-only NoteViewer

#### Scenario: Shortcut fires while fully locked

- GIVEN the session is fully locked (`quick_wrap` gone, window was closed) and note A is bound
- WHEN the global shortcut fires
- THEN the window is focused and the MASTER unlock surface is shown (NOT quick-PIN)
- WHEN the user enters the correct master password
- THEN the app navigates to note A's read-only NoteViewer

### Requirement: Pinned-Note Deletion Handling

If the pinned Note referenced by a binding is deleted, the system SHALL unregister the OS-level hotkey for that binding and remove the registry entry. Triggering a now-orphaned hotkey MUST NOT crash, navigate to a missing note, or show a stale reference; it SHALL be a no-op (or the hotkey is unregistered entirely).

(Req coverage: 1.12 edge case — pinned note deleted)

#### Scenario: Deleting a pinned note unregisters its hotkey

- GIVEN note A is bound to `Ctrl+Alt+1`
- WHEN the user deletes note A
- THEN the OS-level hotkey for `Ctrl+Alt+1` is unregistered and the registry entry is removed

#### Scenario: Orphaned hotkey is a no-op

- GIVEN a binding's target note was deleted out-of-band (e.g. via a backup switch)
- WHEN the hotkey fires before the registry cleanup runs
- THEN the app focuses/shows the window but displays a "note not found" state rather than crashing

## Scope Boundaries (Non-Goals)

- A single hard-coded default hotkey (`Ctrl+Shift+D`) is OUT OF SCOPE; bindings are user-configurable per note and null until set.
- Cross-application hotkey arbitration is out of scope; conflict validation is limited to the app's own bindings and OS-level reservations.