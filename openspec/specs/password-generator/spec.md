# password-generator Specification

## Purpose

Generating cryptographically strong passwords with configurable length and character classes, for use when creating or updating Login items.

## Requirements

### Requirement: Configurable Generation

The system SHALL generate passwords with configurable length and the following toggleable character classes: lowercase letters, uppercase letters, digits, and symbols. The system SHALL apply sensible defaults: length 20, with lowercase, uppercase, digits, and symbols all enabled. The system MUST guarantee that at least one character from each enabled class appears in the result when length permits.

#### Scenario: Generate default

- GIVEN defaults are in effect (length 20, all classes enabled)
- WHEN the user triggers generation
- THEN a 20-character password containing lowercase, uppercase, digits, and symbols is produced

#### Scenario: Generate without symbols

- GIVEN the symbols toggle is disabled and length is set to 16
- WHEN the user triggers generation
- THEN a 16-character password is produced containing lowercase, uppercase, and digits but no symbol characters

#### Scenario: Generate 32-char all-classes

- GIVEN length is set to 32 with all classes enabled
- WHEN the user triggers generation
- THEN a 32-character password is produced containing at least one character from each enabled class

### Requirement: Cryptographically Secure RNG

The system SHALL use a cryptographically secure random number generator for all password generation. The system MUST NOT use general-purpose PRNGs for password material.

#### Scenario: Non-secure RNG is rejected

- GIVEN the generator implementation is reviewed
- WHEN it selects characters for a password
- THEN only a cryptographically secure RNG source is used for every character
