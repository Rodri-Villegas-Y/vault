# vault-setup Specification

## Purpose

First-run initialization of an encrypted local vault: master password entry, Argon2id key derivation, salt generation and persistence. BIP39 mnemonic recovery is no longer part of the product; recovery derives solely from the master password and persisted `pw_wrap`.

## Requirements

### Requirement: Master Password Establishment

The system SHALL require a master password of at least 12 characters to create a new vault. The system SHALL enforce a confirmation entry that must match the first entry exactly. The system SHALL reject setup when the confirmation does not match. The system MUST NOT persist the master password in any form. The system SHALL NOT generate or display a BIP39 recovery phrase during or after setup. The system SHALL write zero or absent values for legacy `mnem_salt`, `mnem_wrap`, and `mnemonic_ack` meta keys so new vaults have no BIP39-related recovery material.

#### Scenario: Successful first-run setup

- GIVEN no vault exists on this device
- WHEN the user enters a master password of at least 12 characters and an identical confirmation
- THEN the system proceeds to key derivation
- AND the vault is created in a new SQLite database
- AND NO mnemonic phrase is generated, displayed, or stored
- AND the new vault's `mnem_wrap` is empty/zero and not used for recovery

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

### Requirement: Recovery Flow Absent

The system SHALL NOT offer any recovery flow for a forgotten master password. The system SHALL NOT generate, display, or require a BIP39 mnemonic at any point in setup. The system SHALL NOT render the "¿Sin bodega? Configurar una nueva" navigation affordance on any screen. Recovery derives solely from the master password and its persisted `pw_wrap` wrap; there is no secondary recovery credential.

#### Scenario: Setup completes without any mnemonic step

- GIVEN no vault exists on this device
- WHEN the user completes master-password setup
- THEN the vault is created and setup ends with NO mnemonic display, NO recovery acknowledgment, and NO dead recovery link rendered
- AND only the master-password credential is established

#### Scenario: Recovery link is not rendered

- GIVEN the application is on the Unlock screen and the vault is locked
- WHEN the user inspects every actionable affordance on Unlock
- THEN no "¿Sin bodega?"/"create a new vault" link or handler is rendered or reachable

## Scope Boundaries (Non-Goals)

- Mnemonic generation, mnemonic confirmation, mnemonic rotation, and mnemonic recovery are out of scope; BIP39 recovery has been removed.
- Hardware-bound recovery, biometrics, and passwordless recovery are out of scope.
