# autofill Specification

> **Source**: `vault-browser-extension` change (archived 2026-07-10)
> **Status**: Active — Phase 1 login auto-fill with match rules and PIN-per-domain auth

## Purpose

Automatic detection of login forms on web pages, domain matching against stored Login items, auto-fill of credentials into the correct DOM fields using match rules, a multi-account picker when multiple logins match, and PIN-per-domain authorization for credential access. Credential values are cleared from extension memory after 30 seconds.

## Requirements

### Requirement: Login Form Detection [vault-browser-extension]

The extension content script SHALL detect login forms on page load and on DOM mutations. A login form is defined as any DOM subtree that contains at least one `<input type="password">` element AND at least one text-like input (`<input>` with type `text`, `email`, `tel`, `url`, or no type attribute). The content script SHALL scan for forms within `<form>` elements, but also SHALL detect password-and-text inputs outside of `<form>` tags (common in Single Page Applications). The detection SHALL trigger only once per unique form (deduplication by DOM element identity).

#### Scenario: Standard form detected

- GIVEN a page contains `<form><input type="text" name="user"><input type="password" name="pass"><button>Login</button></form>`
- WHEN the content script scans the page
- THEN the form is detected as a login form
- AND the extension proceeds to domain matching

#### Scenario: Formless inputs detected

- GIVEN an SPA page has `<input id="email" type="text">` and `<input id="password" type="password">` with no enclosing `<form>`
- WHEN the content script scans the page
- THEN the two inputs are detected as a login form
- AND the extension proceeds to domain matching

#### Scenario: Password-only input not detected

- GIVEN a page contains only `<input type="password">` with no text-like input (e.g., a password change form asking for "current password" only)
- WHEN the content script scans the page
- THEN the page is NOT treated as a login form (insufficient for auto-fill)
- AND no domain query is triggered

#### Scenario: Dynamically added form detected

- GIVEN the page initially has no login form
- WHEN JavaScript inserts a login modal containing `<input type="text">` and `<input type="password">` into the DOM
- THEN the MutationObserver triggers form detection
- AND the new form is detected and domain matching is triggered

### Requirement: Domain Matching [vault-browser-extension]

The system SHALL match the current page's hostname against stored Login items using exact hostname comparison. The extension SHALL extract `window.location.hostname` from the content script. The Tauri app SHALL search Login items by decrypting each item's `url` field, extracting the hostname, and comparing it with the query hostname. Subdomain matching (`*.example.com`) is out of scope for Phase 1. URL path, query parameters, and port SHALL NOT be used for matching — only hostname.

#### Scenario: Exact hostname match

- GIVEN the user is on `https://github.com/login` and has a Login item with url `https://github.com`
- WHEN the extension queries `hostname: "github.com"`
- THEN the Tauri app finds the Login item by exact hostname match and returns it
- AND the item appears in the matching list

#### Scenario: No match for different hostname

- GIVEN the user is on `https://gitlab.com/users/sign_in` and has a Login item with url `https://github.com`
- WHEN the extension queries `hostname: "gitlab.com"`
- THEN the Tauri app finds zero matching Login items
- AND the extension takes no action (no-op)

#### Scenario: Port and path ignored in matching

- GIVEN a Login item has url `http://localhost:8080/admin`
- WHEN the user visits `http://localhost:3000/dashboard` and the extension queries `hostname: "localhost"`
- THEN the Login item matches because hostname comparison ignores port and path
- AND the credentials are offered for auto-fill (user must judge appropriateness)

### Requirement: Single-Match Auto-Fill [vault-browser-extension]

When exactly one Login item matches the current domain, the extension SHALL auto-fill the credentials without any user interaction. The content script SHALL: (1) receive the matching item's match_rules from the Tauri app (query result), (2) request the decrypted field values via `GetFields`, (3) apply the match_rules (or heuristic fallback) to find DOM elements, (4) set the `value` property on each input and dispatch `input` and `change` events to trigger framework reactivity, (5) start a 30-second auto-clear timer. The extension MUST NOT require the user to click anything or interact with the popup for a single-match auto-fill.

#### Scenario: Single match fills immediately

- GIVEN the user is on `github.com/login` with exactly one matching Login item
- WHEN the content script detects the login form
- THEN the username and password are filled into the detected inputs automatically
- AND the extension does NOT show a picker popup
- AND the user sees the filled credentials without any click or interaction

#### Scenario: Single match respects match_rules

- GIVEN the single matching Login item has match_rules mapping username to `input[name="email"]`
- WHEN auto-fill executes
- THEN the username value is placed into the element matching `input[name="email"]`, not into the first text input
- AND the password follows its own match_rules

#### Scenario: Events dispatched for framework compatibility

- GIVEN a React-based login form
- WHEN the content script sets `input.value = "alice@example.com"`
- THEN the content script also dispatches `input` and `change` events on the element
- AND React's synthetic event system registers the value change, enabling form submission

### Requirement: Multi-Match Picker [vault-browser-extension]

When two or more Login items match the current domain, the extension SHALL show a picker list near the login form. The picker SHALL display each Login item's title. The user SHALL click one item to trigger auto-fill. The picker SHALL be dismissible by clicking outside or pressing Escape. The picker SHALL NOT auto-fill until the user makes a selection. The picker UI text SHALL be in Spanish (item titles respect their stored language).

#### Scenario: Two matches show picker

- GIVEN the user is on `google.com` with two matching Login items ("Google Personal" and "Google Work")
- WHEN the content script detects the login form
- THEN a picker list appears showing "Google Personal" and "Google Work"
- AND no credentials are filled until the user clicks one

#### Scenario: User selects an item from picker

- GIVEN the picker is displayed with two items
- WHEN the user clicks "Google Work"
- THEN the credentials for "Google Work" are filled into the form
- AND the picker disappears

#### Scenario: Picker dismissed with Escape

- GIVEN the picker is displayed
- WHEN the user presses the Escape key
- THEN the picker closes and NO credentials are filled
- AND the extension returns to passive state

#### Scenario: Picker dismissed by clicking outside

- GIVEN the picker is displayed
- WHEN the user clicks anywhere outside the picker on the page
- THEN the picker closes and no credentials are filled

### Requirement: No-Op When Zero Matches [vault-browser-extension]

When zero Login items match the current domain, the extension SHALL take no visible action. No popup, picker, or error SHALL be shown to the user. The extension SHALL remain passive. The content script SHALL still monitor for DOM changes (in case a matching form is added dynamically), but SHALL NOT modify the page.

#### Scenario: No match means no action

- GIVEN the user is on `example.com` with no matching Login items
- WHEN the content script detects a login form and the query returns zero results
- THEN the extension shows nothing — no popup, no error, no toast
- AND the page is unmodified

### Requirement: Credential Auto-Clear After 30 Seconds [vault-browser-extension]

The extension SHALL clear all filled credential values from content script memory after 30 seconds. This applies to both auto-filled and picker-selected credentials. The timer SHALL start when credentials are placed into DOM elements. After 30 seconds, the extension SHALL set the credential variables to `null` (not just overwrite, but release the reference). The auto-clear SHALL match the existing clipboard-security 30-second policy. The filled DOM input values SHALL remain (clearing the inputs themselves would be disruptive) — only the in-memory JavaScript variables are cleared.

#### Scenario: Credentials cleared from memory after 30s

- GIVEN the username "alice@example.com" and password "s3cret" are in content script memory
- WHEN 30 seconds elapse after fill
- THEN both string variables are set to null
- AND accessing the variables returns null

#### Scenario: Auto-clear does not clear DOM inputs

- GIVEN credentials have been filled into form inputs
- WHEN the 30-second auto-clear timer fires
- THEN the filled values remain in the DOM inputs (so the user can still submit the form)
- AND only the JavaScript variable references are released

### Requirement: PIN-per-Domain Authorization [vault-browser-extension]

The first time the extension requests credentials for a given hostname within a session, the user SHALL authorize the request by entering their quick-PIN in the vault desktop app. The Tauri app SHALL emit a `vault://external-auth-request` event with `{hostname, item_title}`. The vault app SHALL display an authorization dialog in Spanish: "¿Permitir que la extensión acceda a '{item_title}' en {hostname}?" with a PIN input. After successful PIN verification, an in-memory authorization token `(hostname, expiry)` SHALL be stored in the pipe server's auth map. Subsequent requests for the same hostname SHALL proceed silently until the token expires or the vault locks.

#### Scenario: First domain access requires PIN

- GIVEN the extension has never accessed `github.com` in this session
- WHEN the extension requests credentials for a matching Login item on `github.com`
- THEN the Tauri app emits `vault://external-auth-request` with `{hostname: "github.com", item_title: "GitHub Personal"}`
- AND the user must enter their quick-PIN to authorize
- AND credentials are NOT returned until authorization succeeds

#### Scenario: Subsequent access is silent

- GIVEN the user authorized `github.com` earlier in this session
- WHEN the extension requests credentials for the same `github.com` again
- THEN the authorization token is found and credentials are returned immediately
- AND no authorization dialog is shown

#### Scenario: Wrong PIN rejects authorization

- GIVEN the authorization dialog is shown for `github.com`
- WHEN the user enters an incorrect quick-PIN
- THEN the authorization fails with `AuthResult { authorized: false }`
- AND the extension shows no credentials for that domain
- AND the rate-limit for quick-PIN applies (per vault-session spec)

#### Scenario: Authorization tokens cleared on lock

- GIVEN the user authorized `github.com` and `gitlab.com` in the current session
- WHEN the vault locks (full lock or idle lock)
- THEN all authorization tokens are cleared from the in-memory map
- AND the next request for either domain requires re-authorization

#### Scenario: Quick-PIN not configured

- GIVEN the user has NOT set up a quick-PIN (no `quick_wrap` exists in memory)
- WHEN the extension requests credentials for the first time
- THEN the Tauri app returns an error: "Configurar PIN rápido en la app antes de usar la extensión."
- AND the extension shows this message to the user
- AND no authorization dialog appears

### Requirement: Vault-Locked State Handling [vault-browser-extension]

When the vault is not running or is locked, the extension SHALL detect the NM host disconnection and transition to the `locked` state. In the locked state, form detection SHALL still run but no queries SHALL be sent. The extension popup SHALL show "Vault bloqueado — abre la app de escritorio para desbloquear." When the vault unlocks and the NM host connects, the extension SHALL automatically resume normal operation.

#### Scenario: Extension detects vault lock

- GIVEN the vault is unlocked and the extension is active
- WHEN the user locks the vault (manual or idle)
- THEN the NM host disconnects from the pipe
- AND the extension detects the disconnection and transitions to `locked` state
- AND the popup shows the locked message in Spanish

#### Scenario: Extension resumes on vault unlock

- GIVEN the extension is in `locked` state and the user unlocks the vault app
- WHEN the NM host reconnects
- THEN the extension transitions to `unlocked`
- AND content scripts on open tabs re-scan for login forms
- AND domain matching resumes for any detected forms

#### Scenario: Extension installs while vault is locked

- GIVEN the extension is freshly installed and the vault app is not running
- WHEN the user clicks the extension toolbar icon
- THEN the popup shows the vault-locked message
- AND no Native Messaging connection is attempted (nothing to connect to)

## Non-Goals

- No card or secure note auto-fill (Phase 1 is login-only).
- No TOTP/2FA code auto-fill.
- No subdomain wildcard matching.
- No password change detection or vault update from the browser.
- No inline auto-fill icon inside form fields (like Bitwarden/1Password inline menus).
- No biometric authorization for extension access (PIN-only in Phase 1).
