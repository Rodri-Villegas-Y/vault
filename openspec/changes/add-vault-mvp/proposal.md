# Proposal: Add Vault MVP

## Intent

Greenfield local-first desktop password manager. No cloud, no accounts — full ownership of credentials. Tauri stores logins, cards, and secure notes in SQLite with per-field encryption; master key Argon2id-derived; recovery is a BIP39 mnemonic (documented tradeoff: phrase grants full vault access).

## Scope

### In Scope
- Tauri (Rust) + React/Vite/TS, Spanish-only cyberpunk UI
- Master-password setup: Argon2id KDF + BIP39 (12-24 word) recovery
- Per-field AES-GCM or ChaCha20-Poly1305; schema stores only IDs, timestamps, non-sensitive metadata
- Three item types, fixed folders: Logins, Cards, Secure Notes
- CRUD, password generator (length, uppercase, numbers, symbols)
- Session lock (configurable timeout, default 5 min)
- Clipboard auto-clear 10-30s (configurable)
- Manual export/import of versioned `.vault` blob (magic + version + Argon2 salt + Borsh payload)
- Import-with-backup: importing on a PC with an existing vault demotes the current vault to a single backup slot (active + 1 backup max); user can switch back to the backup if needed

### Out of Scope
- Browser extension / autofill via Native Messaging — Phase 2
- Cloud sync / auto-sync / remote backups
- Biometrics / Windows Hello
- Tags, custom folders, advanced search, i18n
- Git repo init (handled at first code commit, not here)

## Capabilities

### New Capabilities
- `vault-setup`: master password, Argon2id derivation, BIP39 mnemonic, salt persistence
- `vault-session`: unlock, in-memory key handling, inactivity timeout, lock
- `item-management`: CRUD for Logins, Cards, Secure Notes with per-field encryption
- `password-generator`: configurable generation (length, char classes)
- `clipboard-security`: copy field, auto-clear after timeout
- `data-portability`: export/import `.vault` encrypted blob; import-with-backup (active + 1 backup max, switchable)

### Modified Capabilities
None (greenfield)

## Approach

Rust backend inside Tauri exposes commands for crypto, SQLite, and key handling. React frontend renders three category views and item editors. Sensitive fields (title, username, password, notes) are encrypted per-field; the schema holds only IDs/timestamps/metadata. Master password derives the Argon2id key; BIP39 is the recovery path. Cipher choice is deferred to sdd-design.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src-tauri/` | New | Rust backend: crypto, SQLite, Tauri commands |
| `src/` | New | React frontend, Tailwind cyberpunk theme |
| `openspec/specs/` | New | Six new capability specs |

## Risks

| Risk | Likely | Mitigation |
|------|--------|------------|
| No git repo initialized yet | High | `git init` before first commit; out of proposal scope |
| MVP exceeds 400-line review budget | High | Flag at sdd-tasks; chained PRs likely (crypto, DB, UI slices) |
| BIP39 phrase = full vault access | Med | Explicit setup warning; documented tradeoff |

## Rollback Plan

Greenfield — rollback is `git` discard of the feature branch; no existing behavior to restore. The `.vault` export format is versioned, so future schema changes can invalidate imports explicitly.

## Dependencies

Tauri, React, Vite, TypeScript, Tailwind; Rust: `argon2`, `aes-gcm`/`chacha20poly1305`, `bip39`, `borsh`, `rusqlite`. Windows-only MVP.

## Success Criteria

- [ ] Vault creation + BIP39 save works
- [ ] Encrypted SQLite fields; cleartext unrecoverable without master password
- [ ] CRUD for all 3 item types
- [ ] Password generator + clipboard auto-clear work
- [ ] `.vault` export/import round-trips between two installs
- [ ] Importing into an existing vault demotes current to backup (1 max); user can switch back
- [ ] Session locks after 5 min inactivity (default)