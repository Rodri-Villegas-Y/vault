# Delta for autofill

## MODIFIED Requirements

### Requirement: Single-Match Auto-Fill

When exactly one Login item matches the current authorized page and that Login has only the primary/default account, the extension SHALL auto-fill the primary/default username and password without account-selection UI. This behavior MUST match the existing single-account Login behavior.

(Previously: a single matching Login item always represented one username/password pair.)

#### Scenario: Primary-only Login fills immediately

- GIVEN the user is on a page whose URL is authorized and matches exactly one Login
- AND that Login has only the primary/default username and password
- WHEN the content script detects a login form
- THEN the extension requests the default credentials for that Login
- AND the primary/default username and password are filled automatically
- AND no account picker is shown

#### Scenario: Primary-only Login respects shared match rules

- GIVEN a primary-only Login has match rules mapping username and password fields
- WHEN auto-fill executes
- THEN the primary/default username and password are placed into the elements selected by the Login-level match rules
- AND no account-specific rules are evaluated

### Requirement: Multi-Match Picker

When one matched Login contains multiple accounts, the extension SHALL show an account picker before credentials are released or filled. The picker SHALL display account usernames only. The picker MUST NOT display passwords. The extension MUST NOT auto-fill any account from a multi-account Login until the user selects a username.

(Previously: the picker was specified for multiple matching Login items by title.)

#### Scenario: Multi-account Login shows username picker

- GIVEN the user is on a page whose URL is authorized and matches exactly one Login
- AND that Login has a primary/default account plus one or more secondary accounts
- WHEN the content script detects a login form and receives the match result
- THEN a page-side account picker is shown
- AND the picker lists account usernames only
- AND no password is included in the picker data or UI
- AND no credential values are filled before selection

#### Scenario: Selecting username fills selected account

- GIVEN the account picker is displayed for a multi-account Login
- WHEN the user selects the username for a secondary account
- THEN the extension requests credentials for that selected account identity
- AND the backend returns only that account's username/password after authorization and URL re-checks succeed
- AND the content script fills that selected username/password pair into the detected form
- AND the picker closes

#### Scenario: Selecting duplicate username uses stable account identity

- GIVEN a Login has two accounts with the same displayed username and different passwords
- WHEN the account picker is displayed and the user selects one entry
- THEN the field request uses that entry's stable account identity rather than the username text
- AND only the password belonging to the selected account identity is returned and filled

#### Scenario: Picker dismissed without fill

- GIVEN the account picker is displayed for a multi-account Login
- WHEN the user presses Escape or clicks outside the picker
- THEN the picker closes
- AND no credentials are requested or filled for that selection attempt

## ADDED Requirements

### Requirement: Selected Account Credential Release

The autofill flow MUST request credentials by Login item identity plus account selection. If no account selection is provided for a primary-only Login, the primary/default account MAY be used. For a multi-account Login, a selected account identity MUST be present before credentials are released. Unknown, stale, or removed account selections MUST fail closed.

#### Scenario: Multi-account request without selection is denied

- GIVEN a Login has multiple accounts
- WHEN the extension requests username/password for that Login without a selected account identity
- THEN the backend denies the request or returns an error
- AND no account password is exposed

#### Scenario: Removed selected account is denied

- GIVEN the extension has an account picker open for a Login
- AND the selected secondary account is removed from the Login before the user clicks it
- WHEN the extension requests credentials for the removed account identity
- THEN the backend rejects the request
- AND no fallback account credentials are returned

#### Scenario: Unknown account identity is denied

- GIVEN a Login exists with known account identities
- WHEN the extension requests credentials for an account identity not belonging to that Login
- THEN the backend rejects the request
- AND no username or password is returned

### Requirement: Authorization and URL Matching Boundary

The system MUST enforce the existing authorization and URL/path matching boundary before exposing any account data that includes passwords. Account summaries MAY expose usernames only after a Login match is established, but selected-account field release MUST re-check authorization and current URL match before returning credentials.

#### Scenario: Authorization enforced before selected account release

- GIVEN a multi-account Login matches the current page URL
- AND the domain has not been authorized in the current session
- WHEN the extension requests credentials for a selected account
- THEN the authorization flow is required before credentials are returned
- AND no selected account password is exposed if authorization fails

#### Scenario: Path mismatch denies selected account release

- GIVEN a Login's URL or match rules do not authorize the current page path
- WHEN the extension requests credentials for any account under that Login
- THEN the backend rejects the request
- AND no username/password pair is returned

#### Scenario: Account summaries expose usernames only

- GIVEN a matched Login has multiple accounts
- WHEN the extension receives the match result for account selection
- THEN each account summary contains display username and stable selection identity
- AND no account summary contains a password

### Requirement: Duplicate Login Consolidation Is Not Autofill Migration

The autofill flow MUST NOT rely on automatic duplicate Login migration. Multiple existing Login items that match the same URL MAY still be returned as separate Login matches, but this change SHALL NOT merge them into accounts unless a later manual grouping flow is explicitly specified.

#### Scenario: Existing duplicate Login items remain separate matches

- GIVEN two separate Login items match the current page URL
- WHEN the extension queries for matches after this change
- THEN the items remain separate Login suggestions
- AND no automatic conversion into one multi-account Login occurs
- AND account selection is only used for accounts already stored under a single Login
