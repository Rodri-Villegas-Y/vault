# vault-setup Specification

## Purpose

First-run initialization of an encrypted local vault: master password entry, Argon2id key derivation, salt generation and persistence, and BIP39 recovery phrase generation with one-time display and confirmation.

## Requirements

### Requirement: Master Password Establishment

The system SHALL require a master password of at least 12 characters to create a new vault. The system SHALL enforce a confirmation entry that must match the first entry exactly. The system SHALL reject setup when the confirmation does not match. The system MUST NOT persist the master password in any form.

#### Scenario: Successful first-run setup

- GIVEN no vault exists on this device
- WHEN the user enters a master password of at least 12 characters and an identical confirmation
- THEN the system proceeds to key derivation and mnemonic generation
- AND the vault is created in a new SQLite database

#### Scenario: Master password too short

- GIVEN no vault exists on this device
- WHEN the user enters a master password shorter than 12 characters
- THEN the system rejects the entry and shows a length requirement error
- AND no vault is created

#### Scenario: Master password mismatch on confirmation

- GIVEN the user entered a valid master password in the first field
- WHEN the confirmation field does not match the first entry
- THEN the system rejects setup and asks the user to re-enter both fields
- AND no vault is created

### Requirement: Argon2id Key and Salt Derivation

The system SHALL generate a cryptographically random Argon2id salt per vault. The system SHALL derive the encryption key from the master password using Argon2id. The system SHALL persist the salt and vault metadata to SQLite. The system MUST NOT persist the derived key or the master password.

#### Scenario: Salt persisted for future unlocks

- GIVEN the user completes master password setup
- WHEN setup finishes
- THEN a unique Argon2id salt and vault metadata are stored on disk
- AND the same salt is reusable to rederive the key on unlock

### Requirement: BIP39 Recovery Phrase

The system SHALL generate a BIP39 mnemonic of 12 to 24 words. The system SHALL display the mnemonic to the user exactly ONCE during setup with an explicit warning that loss of the phrase means permanent data loss if the master password is forgotten. The system MUST NOT persist or display the mnemonic again after setup completes. The recovery phrase is for recovery only, not daily unlock.

#### Scenario: Mnemonic displayed with warning

- GIVEN the vault key has been derived
- WHEN the mnemonic step is reached
- THEN the 12-24 word phrase is shown once with a clear permanent-loss warning

#### Scenario: User skips mnemonic save

- GIVEN the mnemonic is displayed
- WHEN the user acknowledges the warning without recording the phrase
- THEN setup completes normally
- AND the system records that the user accepted the data-loss risk

### Requirement: Mnemonic Confirmation (SHOULD)

The system SHOULD require the user to re-enter or confirm the mnemonic before completing setup, to reduce the chance of an unrecorded phrase. This is recommended but MAY be made optional by configuration.

#### Scenario: User confirms mnemonic

- GIVEN the mnemonic has been displayed
- WHEN the user re-enters the words in order
- THEN the system validates the sequence and completes setup

#### Scenario: User fails confirmation retry

- GIVEN the mnemonic has been displayed
- WHEN the user re-enters an incorrect sequence
- THEN the system re-displays the phrase for another attempt and does not complete setup

## Scope Boundaries (Non-Goals)

- Mnemonic rotation is out of scope; the recovery phrase is immutable in the MVP.
- The recovery phrase is not used for daily unlock (see `vault-session`).
