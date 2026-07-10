# Delta for vault-setup

## MODIFIED Requirements

### Requirement: Master Password Establishment

The system SHALL require a master password of at least 12 characters to create a new vault. The system SHALL enforce a confirmation entry that must match the first entry exactly. The system SHALL reject setup when the confirmation does not match. The system MUST NOT persist the master password in any form. The system SHALL NOT generate or display a BIP39 recovery phrase during or after setup. The system SHALL write zero or absent values for legacy `mnem_salt`, `mnem_wrap`, and `mnemonic_ack` meta keys so new vaults have no BIP39-related recovery material. **The Setup wizard SHALL NOT ask for, collect, or store a quick-PIN at any point — the quick-PIN's first-set is deferred to Settings (see the vault-session delta's Set Quick-PIN from Settings requirement).** A fresh vault has NO `quick_wrap`/`quick_salt` and falls back to master-only unlock until the user explicitly configures a quick-PIN in Settings.

(Previously: setup collected only the master password; Phase-3 makes the absence of a quick-PIN step EXPLICIT so future contributors cannot re-introduce a setup-time quick-PIN field without reopening the locked decision.)

#### Scenario: Setup never collects a quick-PIN

- GIVEN no vault exists on this device and theSetup wizard is rendering
- WHEN the user completes first-run setup
- THEN the wizard collects ONLY the master password (and its confirmation)
- AND no quick-PIN, PIN, or 4–6-digit field is rendered, requested, or forwarded to `setupVault`
- AND the resulting session has NO `quick_wrap` / `quick_salt` until the user later configures one in Settings

## REMOVED Requirements

(None.)