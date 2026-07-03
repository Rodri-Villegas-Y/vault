# data-portability Specification

## Purpose

Exporting the entire vault to a versioned encrypted `.vault` file and importing it on another or the same device, including the import-with-backup rule (active vault plus at most one switchable backup).

## Requirements

### Requirement: Export

The system SHALL export the entire vault to a `.vault` file. The file SHALL consist of a magic-bytes header, a format version, the Argon2id salt, and an encrypted payload serialized for transport. Export SHALL require the master password to re-derive the key and encrypt the payload. The exported file MUST NOT contain any cleartext sensitive field.

#### Scenario: Export to .vault

- GIVEN the session is unlocked
- WHEN the user chooses export and supplies the master password
- THEN a `.vault` file is written containing the magic, version, salt, and encrypted payload
- AND the file contains no cleartext sensitive values

### Requirement: Import

The system SHALL import a `.vault` file selected by the user together with the master password that encrypted it. The system SHALL decrypt the payload and load its items into a usable vault.

#### Scenario: Import into empty vault

- GIVEN no vault exists on this device
- WHEN the user selects a `.vault` file and enters the matching master password
- THEN the items are decrypted and loaded as the active vault

### Requirement: Import-with-Backup Demotion

Importing into a device that already has an active vault SHALL demote the current active vault to a single backup slot and make the imported vault active. The system SHALL keep at most one backup at any time. If a backup already exists when a new import demotes the current vault, the existing backup MUST be discarded and replaced by the newly demoted vault.

#### Scenario: Import into existing vault creates backup

- GIVEN an active vault exists and no backup is present
- WHEN the user imports a new `.vault` file
- THEN the current active vault is demoted to the backup slot and the imported vault becomes active

#### Scenario: Import when backup already exists discards old backup

- GIVEN an active vault and one backup already exist
- WHEN the user imports a new `.vault` file
- THEN the existing backup is discarded, the current active vault is demoted to become the single backup, and the imported vault becomes active

### Requirement: Backup Switching

The system SHALL allow the user to switch the active vault and the backup vault. Switching SHALL make the backup the active vault and demote the current active vault to the backup slot, subject to the same one-backup-max rule; the prior backup (if any) is discarded in favor of the newly demoted vault.

#### Scenario: Switch back to backup

- GIVEN an active vault and one backup exist
- WHEN the user chooses to switch to the backup
- THEN the backup becomes active and the previous active vault is demoted to the single backup slot

### Requirement: Format Versioning

The `.vault` format SHALL carry an explicit version. The importer SHALL reject a file whose version is unsupported, with a clear message naming the unsupported version.

#### Scenario: Reject unsupported version

- GIVEN the importer reads a `.vault` file header
- WHEN the version field indicates an unsupported version
- THEN the import is refused with a message stating the unsupported version
