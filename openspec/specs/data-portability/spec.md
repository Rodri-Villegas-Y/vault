# data-portability Specification

## Purpose

Exporting the entire vault to a versioned encrypted `.vault` file and importing it on another or the same device, including the import-with-backup rule (active vault plus at most one switchable backup). The export payload is versioned to preserve compatibility with legacy payloads while carrying per-item favorites.

## Requirements

### Requirement: VaultPayloadVersioned schema

The system SHALL define `VaultPayloadVersioned` as a Borsh enum with variants `V0(VaultPayloadV0)` and `V1(VaultPayloadV1)`. `VaultPayloadV0` SHALL match the current flat `VaultPayload` struct field-for-field (same names, types, and order). `VaultPayloadV1` SHALL be identical to `VaultPayloadV0` except that `ItemDtoV1` adds a `favorite: bool` field at the item level. V1 SHALL retain all existing payload fields (`session_timeout_sec`, `clipboard_clear_sec`, `icon_key` on items, `mnemonic_ack`, `pw_wrap`, etc.). The exporter SHALL always write `VaultPayloadVersioned::V1`. The importer SHALL first attempt to deserialize as `VaultPayloadVersioned`; on failure it SHALL fall back to the legacy flat `VaultPayloadV0` bytes.

#### Scenario: V1 export round-trips through V1 import

- GIVEN a vault contains items with mixed `favorite` values
- WHEN the user exports and re-imports with the matching master password
- THEN the import deserializes `VaultPayloadVersioned::V1` and preserves each item's `favorite` value

#### Scenario: Legacy V0 payload imports without favorite

- GIVEN a `.vault` file contains the legacy flat `VaultPayloadV0` bytes (no enum discriminant)
- WHEN the user imports it with the matching master password
- THEN the V0 fallback succeeds and every imported item receives `favorite = 0`

### Requirement: Favorite Flag in Payload

The system SHALL include a `favorite` boolean on each `ItemDto` in the exported `.vault` payload. The exporter SHALL serialize the payload as `VaultPayloadVersioned::V1`, defaulting `favorite` to `false` for items whose in-DB value is `0` and `true` for `1`. The importer SHALL deserialize `VaultPayloadVersioned` and persist `favorite` from V1 items onto the target `items.favorite` column. The importer SHALL default `favorite = 0` for legacy V0 payloads (this is safe because the column is `NOT NULL DEFAULT 0` per item-management). Adding/removing `favorite` MUST NOT bump `FMT_VERSION` (the favorite column is an additive non-versioned schema change).

#### Scenario: Export emits favorite per item

- GIVEN a vault contains one favorite Login and one non-favorite Card
- WHEN the user exports to `.vault`
- THEN the V1 payload marks the Login item `favorite: true` and the Card item `favorite: false`
- AND the `favorite` flag does NOT appear at the payload root

#### Scenario: Import restores favorite

- GIVEN a `.vault` V1 payload marks an item `favorite: true`
- WHEN the user imports it
- THEN the resulting `items.favorite` column is `1` for that item and the item sorts to the top of its category

#### Scenario: Legacy payload without favorite defaults to 0

- GIVEN a legacy `.vault` V0 payload carries NO `favorite` field per item
- WHEN the user imports it
- THEN each imported item receives `favorite = 0` (the column default) and no import error is raised

### Requirement: Export

The system SHALL export the entire vault to a `.vault` file. The file SHALL consist of a magic-bytes header, a format version, the Argon2id salt, and an encrypted payload serialized for transport. Export SHALL require the master password to re-derive the key and encrypt the payload. The exported file MUST NOT contain any cleartext sensitive field. The exported payload SHALL be serialized as `VaultPayloadVersioned::V1`, SHALL carry the `favorite` flag on each item, and SHALL NOT use `mnem_wrap` for recovery (the mnemonic wrap is no longer produced). `FMT_VERSION` is unchanged.

#### Scenario: Export to .vault

- GIVEN the session is unlocked
- WHEN the user chooses export and supplies the master password
- THEN a `.vault` file is written containing the magic, version, salt, and encrypted payload
- AND the file contains no cleartext sensitive values
- AND the payload is serialized as `VaultPayloadVersioned::V1` and carries `favorite` on each item

#### Scenario: Exported file lacks usable mnemonic wrap

- GIVEN the export produces a `.vault` file from a vault created by this phase
- WHEN the payload is inspected
- THEN there is no functional `mnem_wrap` value (new vaults write zero/empty bytes) and no BIP39-derived recovery material in the file

### Requirement: Import

The system SHALL import a `.vault` file selected by the user together with the master password that encrypted it. The system SHALL decrypt the payload and load its items into a usable vault. The importer SHALL first attempt to deserialize the payload as `VaultPayloadVersioned`; on failure it SHALL fall back to the legacy flat V0 struct. The importer SHALL IGNORE any V0 `mnem_wrap` field entirely (it is not used — recovery derives solely from `pw_wrap`/master). The importer SHALL persist the `favorite` flag from V1 items and SHALL default `favorite = 0` for V0 items. The importer MUST NOT bump or require a new `FMT_VERSION` to handle `favorite`.

#### Scenario: Import into empty vault

- GIVEN no vault exists on this device
- WHEN the user selects a `.vault` file and enters the matching master password
- THEN the items are decrypted and loaded as the active vault
- AND each item's `favorite` is persisted from the payload (defaulting to 0 if absent)

#### Scenario: Legacy payload with mnem_wrap is accepted and ignored

- GIVEN a legacy `.vault` file still contains a V0 flat payload with a `mnem_wrap` field
- WHEN the user imports it with the matching master password
- THEN the V0 fallback succeeds, `mnem_wrap` is accepted-but-ignored, and recovery for the imported vault is `pw_wrap`/master only
- AND no BIP39 recovery flow is re-established for the imported vault
- AND each imported item receives `favorite = 0`

#### Scenario: Payload lacking favorite is accepted with default 0

- GIVEN a `.vault` V0 payload omits the `favorite` field per item
- WHEN the user imports it
- THEN the import succeeds and each item receives `favorite = 0` (no error, no version rejection)
- AND the payload root does not contain a `favorite` field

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
