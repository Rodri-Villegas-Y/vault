# Delta for item-management

## ADDED Requirements

### Requirement: [NEW] Login Item Match Rules Field

The Login item type SHALL gain an optional `match_rules` field. The field SHALL be encrypted per-field (like `username`, `password`, and `notes`). The field SHALL be stored as a JSON string representing the match rules configuration (per the field-matching spec). The field SHALL be nullable — items without explicit match rules SHALL have `match_rules: null`. The `match_rules` field SHALL be decryptable on read and encryptable on write through the existing per-field encryption infrastructure. The field SHALL be included in the `ItemDto` (or `ItemPayload`) sent to the frontend, decrypted during the active session.

#### Scenario: Create login with match rules

- GIVEN the session is unlocked
- WHEN the user creates a new Login with title "GitHub", url "https://github.com", username "alice", password "s3cret", and match_rules `{"username":{"selectors":[{"kind":"name","value":"email"}]},"password":{"selectors":[{"kind":"type","value":"password"}]}}`
- THEN the item is persisted with all sensitive fields (including match_rules) encrypted per-field
- AND the match_rules are stored as ciphertext in the database

#### Scenario: Edit login to add match rules

- GIVEN a Login item exists with no match_rules (`null`)
- WHEN the user edits the item and adds match rules via the "Reglas de autocompletado" section
- THEN the match_rules are encrypted and persisted alongside the other fields
- AND the item's updated timestamp reflects the change

#### Scenario: Read login reveals decrypted match rules

- GIVEN a Login item with encrypted match_rules exists
- WHEN the session is unlocked and the item is loaded via `get_item`
- THEN the returned item payload includes the decrypted match_rules as a JSON string
- AND the frontend can parse and display the match rules in the Editor

#### Scenario: Login without match rules is valid

- GIVEN the session is unlocked
- WHEN the user creates a new Login with title, url, username, and password but no match_rules
- THEN the item is saved with `match_rules: null`
- AND the item appears in the list and can be edited normally
- AND auto-fill uses heuristic fallback for this item

### Requirement: [NEW] Match Rules Survive Export/Import

The match_rules field SHALL be included in the encrypted export payload when the vault is exported to a `.vault` file. The match_rules SHALL be imported back when a `.vault` file is imported. The field SHALL be treated like any other encrypted Login field — no special export/import handling is required beyond including it in the serialized item data. Legacy `.vault` files without match_rules SHALL import with `match_rules: null` on all Login items (backward compatible).

#### Scenario: Export includes match_rules

- GIVEN a Login item has configured match_rules
- WHEN the user exports the vault to a `.vault` file
- THEN the exported payload includes the match_rules field in the item data
- AND the match_rules are encrypted within the export payload

#### Scenario: Import restores match_rules

- GIVEN a `.vault` file contains a Login item with match_rules
- WHEN the user imports it with the matching master password
- THEN the imported Login item has its match_rules restored
- AND the match rules are functional for auto-fill

#### Scenario: Legacy import without match_rules

- GIVEN a legacy `.vault` file (pre-extension) has no `match_rules` field in item data
- WHEN the user imports it
- THEN all imported Login items have `match_rules: null`
- AND no import error is raised
