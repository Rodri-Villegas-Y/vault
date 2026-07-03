# clipboard-security Specification

## Purpose

Copying sensitive vault fields to the system clipboard and guaranteeing they are cleared after a timeout or on session lock, preventing residual exposure of secrets.

## Requirements

### Requirement: Copy with Auto-Clear

The system SHALL copy any selected sensitive field to the system clipboard and SHALL auto-clear the clipboard after a configurable timeout. The default timeout SHALL fall within the 10-30 second range.

#### Scenario: Copy password auto-clears

- GIVEN the session is unlocked and the copy timeout is configured
- WHEN the user copies a Login password field
- THEN the value is placed on the clipboard and is cleared automatically after the configured timeout

### Requirement: Coverage of All Sensitive Fields

Auto-clear SHALL apply to ALL sensitive fields copied by the vault app, including passwords, usernames, card numbers, CVV, and secure note contents. The auto-clear MUST NOT be limited to password fields only.

#### Scenario: Copy CVV auto-clears

- GIVEN the session is unlocked
- WHEN the user copies a Card CVV field
- THEN the CVV is placed on the clipboard and cleared after the configured timeout

#### Scenario: Copy note content auto-clears

- GIVEN the session is unlocked
- WHEN the user copies a Secure Note body
- THEN the note content is placed on the clipboard and cleared after the configured timeout

### Requirement: Clear on Session Lock

On any session lock event (manual or inactivity timeout), the system SHALL clear the clipboard if the vault app set it during the current session. The clipboard content set by other applications MUST NOT be affected outside the value placed by the vault app.

#### Scenario: Session lock clears clipboard

- GIVEN the vault app set the clipboard during the active session
- WHEN the session locks
- THEN the value placed by the vault app is removed from the clipboard
