# Delta for item-management

## MODIFIED Requirements

### Requirement: Item Types and Fields

The Login item type SHALL support the existing primary/default `username` and `password` fields plus optional secondary accounts. Each secondary account MUST contain only a stable account identity, `username`, and `password`. Login-level `title`, `url`, `notes`, `match_rules`, favorite state, timestamps, and other metadata SHALL remain global to the Login and SHALL apply to every account. Card and Secure Note fields are unchanged.

(Previously: Login fields were `title`, `url`, `username`, `password`, and `notes`, with later optional `match_rules`.)

#### Scenario: Primary-only Login behaves as existing Login

- GIVEN the session is unlocked
- AND the user creates a Login with title, url, username, password, notes, and optional match rules
- WHEN the Login is saved without secondary accounts
- THEN the item is persisted as a valid Login
- AND the primary/default username and password remain the Login credentials used by existing read, copy, and autofill flows
- AND no secondary account is required

#### Scenario: Add secondary account in Login edit

- GIVEN an existing Login is open in edit mode
- WHEN the user adds a secondary account with a non-empty username and non-empty password and saves
- THEN the secondary account is persisted with the Login
- AND the existing primary/default username and password are preserved
- AND the Login updated timestamp reflects the change

#### Scenario: Update secondary account in Login edit

- GIVEN a Login has a secondary account
- WHEN the user changes that secondary account's username or password and saves
- THEN the changed secondary account values are persisted
- AND unrelated Login-level fields remain unchanged unless edited

#### Scenario: Remove secondary account in Login edit

- GIVEN a Login has one or more secondary accounts
- WHEN the user removes a secondary account and saves
- THEN that secondary account is no longer available from the Login
- AND the primary/default account remains available
- AND shared Login-level notes, URL, and match rules remain unchanged

#### Scenario: Login-level notes, URL, and rules are shared

- GIVEN a Login has a primary/default account and two secondary accounts
- WHEN the user edits the Login notes, URL, or match rules and saves
- THEN the changed notes, URL, or match rules apply to the Login as a whole
- AND every account under that Login uses the same notes, URL, and match rules
- AND no secondary account stores account-specific notes, URL, or match rules

### Requirement: Per-Field Encryption

The system SHALL encrypt secondary account credential data using the existing per-field encryption threat model for Login sensitive fields. Persisted secondary usernames and passwords MUST NOT be stored in cleartext. Query/list surfaces MUST NOT expose secondary account passwords.

(Previously: only flat Login fields such as username, password, notes, and match_rules were encrypted per-field.)

#### Scenario: Secondary accounts are encrypted at rest

- GIVEN a Login has a secondary account with username `work@example.com` and password `secret-work`
- WHEN the vault is locked and the SQLite file is inspected directly
- THEN the secondary account username and password are not visible in cleartext
- AND the primary/default username and password remain encrypted as before

## ADDED Requirements

### Requirement: Login Account Validation

The system MUST validate Login account payloads before persistence. The primary/default account MUST retain non-empty username and password validation. Each secondary account MUST have a non-empty username and non-empty password. Duplicate usernames MAY be accepted for compatibility with real-world accounts, but the system MUST preserve stable account identities so duplicate display names do not overwrite or merge accounts.

#### Scenario: Empty secondary username rejected

- GIVEN an existing Login is open in edit mode
- WHEN the user adds a secondary account with an empty username and a non-empty password and saves
- THEN the save is rejected with a validation error
- AND no partial secondary account is persisted

#### Scenario: Empty secondary password rejected

- GIVEN an existing Login is open in edit mode
- WHEN the user adds a secondary account with a non-empty username and an empty password and saves
- THEN the save is rejected with a validation error
- AND no partial secondary account is persisted

#### Scenario: Duplicate usernames preserve separate accounts

- GIVEN a Login already has an account displayed as `shared@example.com`
- WHEN the user adds another secondary account with username `shared@example.com` and a different password and saves
- THEN both accounts remain distinct
- AND each account keeps a stable identity that can be selected independently
- AND the duplicate username is treated as display text, not as the account key

#### Scenario: Removing selected secondary account clears selection

- GIVEN a Login edit session has a secondary account selected for editing
- WHEN the user removes that selected secondary account
- THEN the editor clears that account selection
- AND the removed account's username and password are not submitted on save

#### Scenario: Primary/default account cannot be removed as a secondary account

- GIVEN a Login has only the primary/default username/password account
- WHEN the user attempts to remove accounts from the secondary account list
- THEN no removal control deletes the primary/default account
- AND the Login still requires its primary/default username and password to be valid before save

### Requirement: Duplicate Login Migration Out of Scope

The system MUST NOT automatically merge, delete, or mutate existing duplicate Login items as part of this change. Existing duplicate Login items SHALL remain separate unless a later explicit manual grouping or consolidation flow is specified.

#### Scenario: Existing duplicate Logins are preserved

- GIVEN two separate Login items currently match the same URL
- WHEN this change is applied and the vault is opened
- THEN both Login items remain separate items
- AND neither item is automatically converted into a secondary account of the other
- AND no credentials, notes, match rules, favorite state, or metadata are merged automatically
