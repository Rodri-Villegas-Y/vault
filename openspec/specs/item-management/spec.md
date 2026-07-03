# item-management Specification

## Purpose

Creation, retrieval, update, and deletion of vault items across three fixed categories (Login, Card, Secure Note) with per-field encryption of sensitive values and title-based search.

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
