# item-management Specification

## Purpose

Creation, retrieval, update, and deletion of vault items across three fixed categories (Login, Card, Secure Note) with per-field encryption of sensitive values, title-based search, favorites, list/grid presentation, and row-level copy affordances.

## Requirements

### Requirement: Item Types and Fields

The system SHALL support exactly three item types with these fields:
- Login: title, url, username, password, notes.
- Card: title, cardholder, number, expiry, CVV, notes.
- Secure Note: title, content.

#### Scenario: Create login

- GIVEN the session is unlocked
- WHEN the user creates a new Login with valid fields
- THEN the item is persisted with all sensitive fields encrypted per-field
- AND it appears in the Login category list

#### Scenario: Edit card

- GIVEN a Card item exists and the session is unlocked
- WHEN the user edits the cardholder and number fields and saves
- THEN the changed fields are re-encrypted and persisted with an updated timestamp

#### Scenario: Delete note with confirmation

- GIVEN a Secure Note exists and the session is unlocked
- WHEN the user chooses delete and confirms the prompt
- THEN the note is removed from the vault and no longer listed

### Requirement: Per-Field Encryption

The system SHALL encrypt every sensitive field independently with the session key. The persisted schema MUST store only IDs, timestamps, item-type, and non-sensitive metadata; sensitive field values SHALL NOT be persisted in cleartext.

#### Scenario: Database inspected at rest

- GIVEN the vault is locked and the SQLite file is inspected directly
- WHEN an attacker reads the item tables
- THEN only IDs, timestamps, type, and non-sensitive metadata are visible
- AND all sensitive field values are ciphertext

### Requirement: Fixed Categories

The system SHALL organize items into exactly three fixed categories: Login, Card, Note. The system MUST NOT support tags, custom folders, or user-defined categories in the MVP.

#### Scenario: Categories are fixed

- GIVEN the application is installed
- WHEN the user browses categories
- THEN only Login, Card, and Note are offered and new categories cannot be created

### Requirement: Listing and Title Search

The system SHALL provide a list view per category showing item titles. The system SHALL provide search by title within a category; titles are decrypted in memory during the active session to support search. Non-title sensitive fields MUST NOT be searchable.

#### Scenario: Search across logins

- GIVEN the session is unlocked and several Login items exist
- WHEN the user types a title fragment in the Login search field
- THEN matching Login items are returned by title
- AND no other field value is searched

### Requirement: Favorites Column and Within-Category Sort

The system SHALL add an additive `favorite INTEGER NOT NULL DEFAULT 0` column to the `items` table via an idempotent guarded `ALTER TABLE` on existing vaults. The system MUST NOT bump `FMT_VERSION` for this additive change. The system SHALL order items WITHIN the currently selected category tab by `favorite DESC, updated_at DESC` so favorited items float to the top of their own category only. The system MUST NOT introduce a cross-category "Favoritos" view; favorites stay within their fixed category, respecting the Fixed Categories requirement. The system SHALL expose a `set_favorite(item_id, bool)` command and SHALL carry a `favorite` boolean on the `ItemSummary` DTO.

#### Scenario: Favorite column added idempotently on existing vault

- GIVEN an existing vault predates the `favorite` column
- WHEN the vault is opened (unlocked) after the upgrade
- THEN the system runs an idempotent guarded `ALTER TABLE items ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0` exactly once
- AND `FMT_VERSION` is unchanged
- AND existing items have `favorite = 0`

#### Scenario: Favorite floats within its category only

- GIVEN the Login category contains items A (favorite), B (not favorite), C (favorite)
- WHEN the user opens the Login tab
- THEN A and C appear at the top (order among favorites by updated_at DESC) and B appears after them
- AND no cross-category "Favoritos" tab or view is rendered

#### Scenario: Toggle favorite via set_favorite

- GIVEN a non-favorite Login item exists and the session is unlocked
- WHEN the user toggles favorite ON via the row affordance
- THEN `set_favorite` updates `favorite = 1`, the DTO reflects it, and the item re-sorts to the top of its category

### Requirement: List and Grid View Modes

The system SHALL provide two display modes per category: `list` (default single-column rows) and `grid` (multi-cell compact tiles). The system SHALL persist the user's chosen `viewMode` across Editor round-trips and window-close by storing it in the view store (alongside the lifted `category` state from Slice A). The system MUST NOT reset `viewMode` to list when navigating away and back.

#### Scenario: Switch to grid view persists

- GIVEN the user is on the Card category in list mode
- WHEN the user toggles to grid mode and navigates to the Editor and back to List
- THEN List re-renders in grid mode without resetting to list

#### Scenario: Category selection survives Editor round-trip

- GIVEN the user has selected the Note category tab
- WHEN the user creates a note, saves, and returns to List
- THEN List re-opens on the Note tab (not reset to Login)

### Requirement: Per-Row Copy Affordances

The system SHALL render per-row copy affordances on `ItemCard` that branch by category: for `card` rows a single copy control targeting the `number` field; for `login` rows two copy controls targeting `password` and `url` respectively. Each per-row copy SHALL invoke the existing server-side `copyField(item_id, field_name)` path (decrypt-in-backend, auto-clear per clipboard-security). The system MUST NOT fetch decrypted field values into the list rendering layer; only the copy affordance triggers a decrypt-on-copy.

#### Scenario: Copy card number from list

- GIVEN a Card item exists in the list and the session is unlocked
- WHEN the user clicks the per-row copy control
- THEN `copyField(item.id, "number")` is invoked, the raw card number is placed on the clipboard, and auto-clear applies

#### Scenario: Copy login password and url from list

- GIVEN a Login item exists in the list and the session is unlocked
- WHEN the user clicks the password-copy control and (separately) the url-copy control
- THEN the password value and (separately) the url value are copied via `copyField`, each auto-clearing

### Requirement: Card Brand Detection and Grouped Display

The system SHALL detect card brand from the raw card number for Visa and Mastercard ONLY. Visa: leading digit `4`. Mastercard: leading digits `51`-`55` or `2221`-`2720`. Unknown BINs SHALL fall back to a generic "card" icon. Amex, Diners, and Discover detection are OUT OF SCOPE. The system SHALL display the card number grouped 4-by-4 (e.g. `4111 1111 1111 1111`) in READ-ONLY surfaces (list row and detail read view). The system SHALL copy the RAW contiguous digits (no spaces) — display grouping is visual only. The editor input MUST remain an editable field; grouping is applied as a presentation transform, not enforced on the typed value.

#### Scenario: Visa brand detected

- GIVEN a card number begins with `4`
- WHEN the card row or read view renders
- THEN the Visa brand icon is shown alongside the grouped 4-by-4 number

#### Scenario: Mastercard range detected

- GIVEN a card number begins in the `51`-`55` range
- WHEN the row renders
- THEN the Mastercard brand icon is shown

#### Scenario: Unknown BIN uses generic icon

- GIVEN a card number begins with digits outside the Visa and Mastercard ranges (e.g. `34...` Amex)
- WHEN the row renders
- THEN a generic "card" icon is shown (no Amex icon)

#### Scenario: Grouped display, raw copy

- GIVEN a card number `4111111111111111` is stored
- WHEN the read view displays it and the user copies it
- THEN the display shows `4111 1111 1111 1111` but the clipboard receives `4111111111111111` (raw, contiguous digits)

---

## [vault-browser-extension] — Added Requirements

### Requirement: Login Item Match Rules Field [vault-browser-extension]

The Login item type SHALL gain an optional `match_rules` field. The field SHALL be encrypted per-field (like `username`, `password`, and `notes`). The field SHALL be stored as a JSON string representing the match rules configuration (per the field-matching spec). The field SHALL be nullable — items without explicit match rules SHALL have `match_rules: null`. The `match_rules` field SHALL be decryptable on read and encryptable on write through the existing per-field encryption infrastructure. The field SHALL be included in the `ItemDto` (or `ItemPayload`) sent to the frontend, decrypted during the active session.

#### Scenario: Create login with match rules [vault-browser-extension]

- GIVEN the session is unlocked
- WHEN the user creates a new Login with title "GitHub", url "https://github.com", username "alice", password "s3cret", and match_rules `{"username":{"selectors":[{"kind":"name","value":"email"}]},"password":{"selectors":[{"kind":"type","value":"password"}]}}`
- THEN the item is persisted with all sensitive fields (including match_rules) encrypted per-field
- AND the match_rules are stored as ciphertext in the database

#### Scenario: Edit login to add match rules [vault-browser-extension]

- GIVEN a Login item exists with no match_rules (`null`)
- WHEN the user edits the item and adds match rules via the "Reglas de autocompletado" section
- THEN the match_rules are encrypted and persisted alongside the other fields
- AND the item's updated timestamp reflects the change

#### Scenario: Read login reveals decrypted match rules [vault-browser-extension]

- GIVEN a Login item with encrypted match_rules exists
- WHEN the session is unlocked and the item is loaded via `get_item`
- THEN the returned item payload includes the decrypted match_rules as a JSON string
- AND the frontend can parse and display the match rules in the Editor

#### Scenario: Login without match rules is valid [vault-browser-extension]

- GIVEN the session is unlocked
- WHEN the user creates a new Login with title, url, username, and password but no match_rules
- THEN the item is saved with `match_rules: null`
- AND the item appears in the list and can be edited normally
- AND auto-fill uses heuristic fallback for this item

### Requirement: Match Rules Survive Export/Import [vault-browser-extension]

The match_rules field SHALL be included in the encrypted export payload when the vault is exported to a `.vault` file. The match_rules SHALL be imported back when a `.vault` file is imported. The field SHALL be treated like any other encrypted Login field — no special export/import handling is required beyond including it in the serialized item data. Legacy `.vault` files without match_rules SHALL import with `match_rules: null` on all Login items (backward compatible).

#### Scenario: Export includes match_rules [vault-browser-extension]

- GIVEN a Login item has configured match_rules
- WHEN the user exports the vault to a `.vault` file
- THEN the exported payload includes the match_rules field in the item data
- AND the match_rules are encrypted within the export payload

#### Scenario: Import restores match_rules [vault-browser-extension]

- GIVEN a `.vault` file contains a Login item with match_rules
- WHEN the user imports it with the matching master password
- THEN the imported Login item has its match_rules restored
- AND the match rules are functional for auto-fill

#### Scenario: Legacy import without match_rules [vault-browser-extension]

- GIVEN a legacy `.vault` file (pre-extension) has no `match_rules` field in item data
- WHEN the user imports it
- THEN all imported Login items have `match_rules: null`
- AND no import error is raised
