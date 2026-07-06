# Delta for vault-setup

## ADDED Requirements

### Requirement: Recovery Flow Absent

The system SHALL NOT offer any recovery flow for a forgotten master password. The system SHALL NOT generate, display, or require a BIP39 mnemonic at any point in setup. The system SHALL NOT render the "¿Sin bodega? Configurar una nueva" navigation affordance on any screen. Recovery derives solely from the master password and its persisted `pw_wrap` wrap; there is no secondary recovery credential.

(Req coverage: 1.5 BIP39 removal, 1.6 dead-link removal)

#### Scenario: Setup completes without any mnemonic step

- GIVEN no vault exists on this device
- WHEN the user completes master-password setup
- THEN the vault is created and setup ends with NO mnemonic display, NO recovery acknowledgment, and NO dead recovery link rendered
- AND only the master-password credential is established

#### Scenario: Recovery link is not rendered

- GIVEN the application is on the Unlock screen and the vault is locked
- WHEN the user inspects every actionable affordance on Unlock
- THEN no "¿Sin bodega?"/"create a new vault" link or handler is rendered or reachable

## MODIFIED Requirements

### Requirement: Master Password Establishment

The system SHALL require a master password of at least 12 characters to create a new vault. The system SHALL enforce a confirmation entry that must match the first entry exactly. The system SHALL reject setup when the confirmation does not match. The system MUST NOT persist the master password in any form. The system SHALL NOT generate or display a BIP39 recovery phrase during or after setup. The system SHALL write zero or absent values for legacy `mnem_salt`, `mnem_wrap`, and `mnemonic_ack` meta keys so new vaults have no BIP39-related recovery material.

(Previously: setup proceeded to "key derivation and mnemonic generation"; the mnemonic generation step is removed entirely.)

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

## REMOVED Requirements

### Requirement: BIP39 Recovery Phrase

(Reason: BIP39 is fully removed from the product; setup offers no mnemonic, recovery is master-password-only, and the dual-wrap `mnem_wrap` is no longer produced.)
(Migration: existing vaults keep their on-disk `mnem_wrap` ignored; new vaults write zero/empty `mnem_salt`/`mnem_wrap` and `mnemonic_ack=false`; unlock does not require them; importer accepts-and-ignores legacy `mnem_wrap` payloads — see data-portability delta. No backend recovery flow remains.)

### Requirement: Mnemonic Confirmation (SHOULD)

(Reason: removed together with the BIP39 Recovery Phrase requirement it depended on; there is no mnemonic to confirm.)
(Migration: None — no consumer depends on the confirmation step.)