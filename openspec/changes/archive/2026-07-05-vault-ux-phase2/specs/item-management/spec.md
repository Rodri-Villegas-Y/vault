# Delta for item-management

## ADDED Requirements

### Requirement: Favorites Column and Within-Category Sort

The system SHALL add an additive `favorite INTEGER NOT NULL DEFAULT 0` column to the `items` table via an idempotent guarded `ALTER TABLE` on existing vaults. The system MUST NOT bump `FMT_VERSION` for this additive change. The system SHALL order items WITHIN the currently selected category tab by `favorite DESC, updated_at DESC` so favorited items float to the top of their own category only. The system MUST NOT introduce a cross-category "Favoritos" view; favorites stay within their fixed category, respecting the Fixed Categories requirement. The system SHALL expose a `set_favorite(item_id, bool)` command and SHALL carry a `favorite` boolean on the `ItemSummary` DTO.

(Req coverage: 1.9 favorites + sort)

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

(Req coverage: 1.8)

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

(Req coverage: 3.1 card-number copy, 4.1 login password/url copy)

#### Scenario: Copy card number from list

- GIVEN a Card item exists in the list and the session is unlocked
- WHEN the user clicks the per-row copy control
- THEN `copyField(item.id, "number")` is invoked, the raw card number is placed on the clipboard, and auto-clear applies

#### Scenario: Copy login password and url from list

- GIVEN a Login item exists in the list and the session is unlocked
- WHEN the user clicks the password-copy control and (separately) the url-copy control
- THEN the password value and (separately) the url value are copied via `copyField`, each auto-clearing

### Requirement: Card Brand Detection and Grouped Display

The system SHALL detect card brand from the raw card number for Visa and Mastercard ONLY. Visa: leading digit `4`. Mastercard: leading digits `51`–`55` or `2221`–`2720`. Unknown BINs SHALL fall back to a generic "card" icon. Amex, Diners, and Discover detection are OUT OF SCOPE. The system SHALL display the card number grouped 4-by-4 (e.g. `4111 1111 1111 1111`) in READ-ONLY surfaces (list row and detail read view). The system SHALL copy the RAW contiguous digits (no spaces) — display grouping is visual only. The editor input MUST remain an editable field; grouping is applied as a presentation transform, not enforced on the typed value.

(Req coverage: 3.2 grouped display, 3.3 brand icons)

#### Scenario: Visa brand detected

- GIVEN a card number begins with `4`
- WHEN the card row or read view renders
- THEN the Visa brand icon is shown alongside the grouped 4-by-4 number

#### Scenario: Mastercard range detected

- GIVEN a card number begins in the `51`–`55` range
- WHEN the row renders
- THEN the Mastercard brand icon is shown

#### Scenario: Unknown BIN uses generic icon

- GIVEN a card number begins with digits outside the Visa and Mastercard ranges (e.g. `34…` Amex)
- WHEN the row renders
- THEN a generic "card" icon is shown (no Amex icon)

#### Scenario: Grouped display, raw copy

- GIVEN a card number `4111111111111111` is stored
- WHEN the read view displays it and the user copies it
- THEN the display shows `4111 1111 1111 1111` but the clipboard receives `4111111111111111` (raw, contiguous digits)