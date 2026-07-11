# field-matching Specification

> **Source**: `vault-browser-extension` change (archived 2026-07-10)
> **Status**: Active — Phase 1 per-login match rules with 5 selector kinds

## Purpose

Per-login configurable field match rules that map vault fields (`username`, `password`) to DOM selectors on web pages. The user configures these rules in the vault app's Login Editor screen, and the browser extension's content script uses them to find the correct form inputs during auto-fill. This solves the fundamental problem of "vault field names don't match HTML input names."

## Requirements

### Requirement: Match Rules Data Model [vault-browser-extension]

Each Login item SHALL store an optional `match_rules` field. The field SHALL be a JSON object with keys for each vault field (`username`, `password`) and values that are objects containing a `selectors` array. Each selector SHALL have a `kind` (one of: `name`, `id`, `autocomplete`, `placeholder`, `type`) and a `value` (the string to match against). The `match_rules` field SHALL be encrypted per-field like all sensitive Login item fields. If `match_rules` is absent or `null`, the extension SHALL use heuristic fallback (first text input + first password input).

**Example structure:**
```json
{
  "username": {
    "selectors": [
      { "kind": "name", "value": "email" },
      { "kind": "id", "value": "login_field" },
      { "kind": "autocomplete", "value": "username" }
    ]
  },
  "password": {
    "selectors": [
      { "kind": "autocomplete", "value": "current-password" },
      { "kind": "type", "value": "password" }
    ]
  }
}
```

#### Scenario: Login item stores match_rules

- GIVEN the user creates or edits a Login item
- WHEN the user configures match rules for the `username` field with a `name` selector `"email"`
- THEN the match_rules JSON is saved as part of the Login item's encrypted fields
- AND the match_rules persist across vault lock/unlock cycles

#### Scenario: Login item has no match_rules

- GIVEN a Login item was created without configuring match rules
- WHEN the item is loaded for auto-fill
- THEN `match_rules` is `null` and the extension falls back to heuristic matching
- AND the item functions correctly without explicit match rules

### Requirement: Selector Kinds and Priority [vault-browser-extension]

The system SHALL support five selector kinds. During fill, the content script SHALL try selectors in the order they appear in the `selectors` array. The first selector that matches a DOM element wins — subsequent selectors for the same field are ignored.

| Kind | DOM query | Match type |
|------|-----------|------------|
| `name` | `input[name="VALUE"]`, `select[name="VALUE"]`, `textarea[name="VALUE"]` | Exact |
| `id` | `input[id="VALUE"]`, `select[id="VALUE"]`, `textarea[id="VALUE"]` | Exact |
| `autocomplete` | `input[autocomplete="VALUE"]` | Exact |
| `placeholder` | `input[placeholder*="VALUE"]` (case-insensitive contains) | Contains |
| `type` | `input[type="VALUE"]` | Exact |

#### Scenario: name selector matches element

- GIVEN a page contains `<input name="email" type="text">`
- WHEN the content script applies selectors `[{kind: "name", value: "email"}]` for the username field
- THEN the `name="email"` input is selected
- AND the username value is filled into that input

#### Scenario: autocomplete selector matches element

- GIVEN a page contains `<input autocomplete="current-password" type="password">`
- WHEN the content script applies selectors `[{kind: "autocomplete", value: "current-password"}]` for the password field
- THEN the autocomplete-matching input is selected and the password is filled

#### Scenario: placeholder selector matches by substring

- GIVEN a page contains `<input placeholder="Email address" type="text">`
- WHEN the content script applies selectors `[{kind: "placeholder", value: "email"}]`
- THEN the input is selected because `"Email address"` contains `"email"` (case-insensitive)

#### Scenario: type selector matches password input

- GIVEN a page contains `<input type="password" class="form-control">`
- WHEN the content script applies selectors `[{kind: "type", value: "password"}]`
- THEN the password input is selected regardless of its name or id attributes

#### Scenario: First matching selector wins

- GIVEN a page contains both `<input name="email">` and `<input id="email">` (different elements)
- WHEN the content script applies selectors `[{kind: "name", value: "email"}, {kind: "id", value: "email"}]`
- THEN only the `name="email"` element is selected (first match wins)
- AND the `id="email"` element is NOT filled

### Requirement: Match Rules Editor in Vault App [vault-browser-extension]

The vault app SHALL provide a **"Reglas de autocompletado"** section in the Login item Editor screen. The section SHALL allow the user to add, remove, and reorder selectors for each vault field (`username`, `password`). The UI SHALL display selector kind as a dropdown and selector value as a text input. The user SHALL be able to see all selectors for a field at once. The section SHALL be optional — the user MAY create a Login item without configuring match rules.

#### Scenario: User adds a selector

- GIVEN the user is editing a Login item
- WHEN the user navigates to "Reglas de autocompletado", selects the `username` field, chooses kind `name`, enters value `email`, and clicks "Agregar"
- THEN a new selector `{kind: "name", value: "email"}` is added to the username selectors list
- AND the selector appears in the list below the add form

#### Scenario: User removes a selector

- GIVEN a Login item has selectors `[{kind: "name", value: "email"}, {kind: "id", value: "login"}]` for username
- WHEN the user clicks the remove button next to the `id` selector
- THEN the selector is removed from the list
- AND only the `name` selector remains

#### Scenario: User reorders selectors

- GIVEN a Login item has two selectors for username: A (name) and B (autocomplete)
- WHEN the user moves selector B above selector A
- THEN the selectors array is reordered to `[B, A]`
- AND during fill, autocomplete is tried before name

#### Scenario: Empty match rules section is acceptable

- GIVEN the user creates a new Login item
- WHEN the user fills in title, url, username, and password but does NOT configure any match rules
- THEN the item is saved successfully with `match_rules: null`
- AND the item is valid for auto-fill using heuristic fallback

### Requirement: Heuristic Fallback [vault-browser-extension]

When a Login item has no `match_rules` (null or absent), the extension content script SHALL apply heuristic matching: the first visible `<input>` of type `text`, `email`, or no type (defaults to text) SHALL receive the username; the first visible `<input type="password">` SHALL receive the password. Hidden inputs (`type="hidden"`, `display: none`, `visibility: hidden`) SHALL be skipped. The extension SHALL also apply heuristic fallback when explicit match_rules yield no matching DOM element (all selectors miss).

#### Scenario: Heuristic matches simple login form

- GIVEN a page contains `<input name="user">` then `<input type="password" name="pass">` and the Login item has no match_rules
- WHEN the content script applies heuristic matching
- THEN the first text-like input receives the username and the first password input receives the password

#### Scenario: Heuristic skips hidden inputs

- GIVEN a page contains `<input type="hidden" name="csrf">` before `<input type="text" name="login">` and `<input type="password">`
- WHEN the content script applies heuristic matching
- THEN the hidden CSRF input is skipped and the `name="login"` text input receives the username
- AND the password input receives the password

#### Scenario: Heuristic falls back when match_rules miss

- GIVEN a Login item has match_rules `{username: {selectors: [{kind: "name", value: "nonexistent"}]}}`
- WHEN the content script tries the selectors and finds no match
- THEN the extension falls back to heuristic matching as if match_rules were absent
- AND the username is filled into the first text-like input

### Requirement: Match Rule Validation [vault-browser-extension]

The vault app SHALL validate match rules before saving. A selector kind MUST be one of the five valid kinds. A selector value MUST NOT be empty or whitespace-only. The system SHALL reject match rules that reference unknown vault fields (only `username` and `password` are valid field keys for Phase 1). Validation errors SHALL be displayed in Spanish in the Editor UI.

#### Scenario: Invalid selector kind rejected

- GIVEN the user enters a selector with kind `css` (not a valid kind)
- WHEN the user tries to save the Login item
- THEN the Editor shows a validation error: "Tipo de selector no válido: css"
- AND the item is not saved until the error is corrected

#### Scenario: Empty selector value rejected

- GIVEN the user adds a selector with kind `name` and an empty value
- WHEN the user tries to save
- THEN the Editor shows "El valor del selector no puede estar vacío"
- AND the item is not saved until a value is entered

#### Scenario: Unknown field key rejected

- GIVEN the match_rules JSON contains a key `email` (not `username` or `password`)
- WHEN the user tries to save
- THEN a validation error is shown: "Campo no reconocido: email. Solo 'username' y 'password' son válidos."
- AND the item is not saved until the unknown field is removed

## Non-Goals

- No `css` or `xpath` selector kinds in Phase 1 (selector specificity is limited to the five supported kinds).
- No regex or pattern-based selector values (exact match or substring contains only).
- No dynamic field mapping (e.g., TOTP, custom fields) — only `username` and `password` in Phase 1.
