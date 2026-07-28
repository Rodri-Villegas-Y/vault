# Delta for browser-extension

## MODIFIED Requirements

### Requirement: Content Script Injection

The content script SHALL be allowed to modify the page DOM to render and dismiss the account-selection picker for a matched multi-account Login, in addition to filling credentials. The picker MUST be page-side, visually anchored as a bottom-right popup, and user-visible strings MUST be Spanish.

(Previously: the content script was specified to avoid visible DOM modification unless filling credentials.)

#### Scenario: Page-side account picker may be inserted

- GIVEN the vault is unlocked and a page has a detected login form
- AND the matched Login has multiple accounts
- WHEN the content script receives username-only account summaries
- THEN it inserts a bottom-right page popup for account selection
- AND the popup text is in Spanish
- AND no credential values are inserted into the DOM until the user selects an account

### Requirement: Extension Popup UI

The toolbar popup SHALL remain informational for this change. It MAY display matching Login titles and account counts or usernames if already available, but it MUST NOT be the primary selected-account autofill surface. Account selection for autofill SHALL occur in the page-side picker.

(Previously: the popup spec contained conflicting language about listing matches and selecting a Login item while also deferring manual fill.)

#### Scenario: Toolbar popup does not perform account autofill selection

- GIVEN the user is on a page with a matched multi-account Login
- WHEN the user opens the extension toolbar popup
- THEN the popup may show domain and vault state information
- AND it does not expose passwords
- AND account selection for autofill remains available from the page-side picker, not as the primary popup flow

## ADDED Requirements

### Requirement: Page-Side Account Picker

When a matched Login has more than one account, the extension SHALL render a bottom-right page popup listing account usernames only. The picker MUST bind the user's selection to the detected form/request context and MUST fail closed if that context becomes stale.

#### Scenario: Picker lists usernames only

- GIVEN the content script receives a matched Login with primary and secondary account summaries
- WHEN the page-side picker renders
- THEN it displays the account usernames
- AND it does not display passwords, account notes, URLs, match rules JSON, or hidden credential data

#### Scenario: Selected username routes fill request

- GIVEN the page-side picker is displayed
- WHEN the user selects a username entry
- THEN the content script sends the selected account identity and Login identity to the background service worker
- AND the service worker requests credentials for that selected account through Native Messaging
- AND the selected credentials are returned only to the originating tab/request context

#### Scenario: Stale picker selection fails closed

- GIVEN the page-side picker is displayed for a detected form
- AND the page navigates, the form is removed, or the request context is superseded
- WHEN the user selects a username from the stale picker
- THEN the extension does not request or fill credentials for that stale context
- AND the stale picker is dismissed

#### Scenario: Duplicate usernames remain selectable entries

- GIVEN a matched Login has two account summaries with the same username text
- WHEN the picker renders
- THEN both entries remain selectable as distinct entries
- AND each entry carries a distinct stable account identity not derived from the username text alone

#### Scenario: Unknown selected account returns no fill

- GIVEN the user selected an account entry
- WHEN Native Messaging returns an error because the account identity is unknown or removed
- THEN the content script does not fill any credentials
- AND the picker or status UI handles the failure without exposing another account's data

### Requirement: Single-Account Extension Behavior

The extension MUST preserve existing behavior for Logins that contain only the primary/default account. It SHALL skip the account picker and continue with automatic primary/default credential fill after the normal match and authorization flow.

#### Scenario: Primary-only Login shows no account picker

- GIVEN the content script receives one matched Login with exactly one account summary for the primary/default account
- WHEN the login form is ready for autofill
- THEN no account-selection popup is rendered
- AND the extension proceeds with the existing primary/default fill flow

### Requirement: Credential Data Exposure in Extension State

The extension MUST NOT store, render, or log passwords as part of query results or account picker state. Passwords MAY exist in content script memory only after selected-account field release succeeds and MUST remain subject to the existing 30-second auto-clear behavior.

#### Scenario: Query result contains no passwords

- GIVEN the service worker receives a query result for a multi-account Login
- WHEN it stores or forwards account summaries to the content script
- THEN the forwarded data contains usernames and account identities only
- AND no password field or password-like value is present

#### Scenario: Selected account credentials auto-clear

- GIVEN selected-account credentials have been filled into a form
- WHEN 30 seconds elapse after fill
- THEN username/password variables held by the content script are cleared from memory
- AND the DOM input values remain unchanged for user submission
