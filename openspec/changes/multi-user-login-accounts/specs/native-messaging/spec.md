# Delta for native-messaging

## MODIFIED Requirements

### Requirement: NM Host stdio JSON Protocol

The Native Messaging JSON protocol SHALL support account-aware Login query and field-release messages. Query responses MUST include only account summaries with stable selection identities and usernames. Field-release requests MAY include an account selection token. The NM host MUST remain crypto-free and MUST NOT decrypt, inspect, log, or synthesize credential values.

(Previously: query used hostname-only examples and field release requested flat `username`/`password` fields for one Login item.)

#### Scenario: Extension receives account-aware query result

- GIVEN the extension sends a valid query for the current page URL
- WHEN the NM host forwards the query and receives matching Login suggestions
- THEN it returns Login suggestions to the extension with account summaries containing usernames and stable account identities
- AND the JSON response contains no passwords

#### Scenario: Extension sends selected-account field request

- GIVEN the extension has a Login item identity and selected account identity
- WHEN it sends a field-release request through Native Messaging
- THEN the NM host validates the message shape and forwards the item identity, requested fields, current page URL, and selected account identity to the named pipe
- AND the NM host does not decrypt or transform the returned credential values beyond protocol serialization

#### Scenario: Unknown action remains rejected

- GIVEN the extension sends an unsupported account-related action
- WHEN the NM host parses the message
- THEN it returns an error response
- AND it does not forward the malformed or unsupported request to the named pipe

### Requirement: Named Pipe Protocol (Borsh)

The named pipe protocol SHALL carry the current page URL or equivalent match context for queries and selected-account field requests. `LoginSuggestion` SHALL include account summaries with stable account identity and username only. `GetFields` or its successor request SHALL support an optional account selection token and MUST allow the Tauri app to enforce authorization and URL/path re-match before returning credentials.

(Previously: `LoginSuggestion` contained only `id`, `title`, and `match_rules`, and `GetFields` contained only item id plus flat fields.)

#### Scenario: Query returns account summaries over pipe

- GIVEN the Tauri app finds one Login with primary/default and secondary accounts for the current page URL
- WHEN it responds to a pipe query
- THEN the response includes one Login suggestion
- AND that suggestion includes account summaries for the primary/default and secondary accounts
- AND each account summary includes username and stable account identity only

#### Scenario: Selected secondary account release over pipe

- GIVEN the extension requests username/password for a selected secondary account
- WHEN the request reaches the Tauri pipe server
- THEN the Tauri app verifies the selected account belongs to the requested Login
- AND re-checks authorization and current URL/path matching before decrypting credentials
- AND returns only the selected account's username/password when checks pass

#### Scenario: Primary account default remains supported

- GIVEN a Login has only the primary/default account
- WHEN the extension requests `username` and `password` without an explicit secondary account selection
- THEN the Tauri app may resolve the request to the primary/default account
- AND the response shape remains compatible with the existing fill flow

#### Scenario: Multi-account request without selection fails closed

- GIVEN a Login has more than one account
- WHEN a pipe request asks for username/password without a selected account identity
- THEN the Tauri app returns an error response
- AND no account credentials are returned

## ADDED Requirements

### Requirement: Native Messaging Credential Boundary

The Native Messaging boundary MUST prevent account passwords from appearing in query, picker, or authorization-preview payloads. Passwords SHALL be returned only in field-release responses after account selection, authorization, and URL/path re-match succeed. Failed requests MUST NOT fall back to another account.

#### Scenario: Authorization failure returns no selected credentials

- GIVEN an account-aware field request reaches the Tauri app
- AND authorization for the current page is missing, expired, or rejected
- WHEN the app responds through the pipe and NM host
- THEN the response contains an error or denied result
- AND no username/password values are included

#### Scenario: URL/path mismatch returns no selected credentials

- GIVEN an account-aware field request references a real Login and account
- BUT the current page URL no longer matches the Login's URL or rules
- WHEN the Tauri app handles the request
- THEN it returns an error response
- AND no account credentials are included

#### Scenario: Removed account selection returns no fallback credentials

- GIVEN the selected account identity no longer exists under the Login
- WHEN the app handles the field request
- THEN it returns an error response
- AND it does not return the primary/default credentials or any other account

#### Scenario: Malformed account summaries are rejected before exposure

- GIVEN stored account data is malformed or cannot be validated
- WHEN the app builds query results or handles selected-account field release
- THEN malformed secondary accounts are not exposed as valid selectable accounts
- AND the primary/default account remains usable when it is valid and authorized
