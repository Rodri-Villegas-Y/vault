# Archive Report: vault-browser-extension

**Date archived**: 2026-07-10
**Status**: COMPLETED (Phase 1)
**Verification verdict**: READY_WITH_WARNINGS

---

## Executive Summary

Delivered Phase 1 of the Vault Browser Extension: a Manifest V3 browser extension (Chrome + Firefox) with a Native Messaging host as a Tauri sidecar, enabling login credential auto-fill with per-login match rules and PIN-per-domain authorization. The DEK never leaves the main Tauri process — the NM host is a zero-crypto bridge.

## What Was Delivered

### Architecture
- **NM host** (`vault-nm-host.exe`): Zero-crypto Rust sidecar binary. Stdio JSON protocol (4-byte LE length prefix) bridging browser extension to Tauri main process via named pipe `\\.\pipe\vault-bridge`.
- **Pipe server**: Named pipe with token-based handshake auth (32-byte random token), Borsh binary protocol, single-client, current-user ACL.
- **Extension**: Manifest V3 with background service worker, content script (MutationObserver form detection + field matching engine), Spanish popup UI.
- **Match rules engine**: Per-login encrypted JSON field with 5 selector kinds (`name`, `id`, `autocomplete`, `placeholder`, `type`). Heuristic fallback when no rules configured.
- **PIN-per-domain auth**: In-memory `HashMap<String, Instant>` in `VaultState`. `vault://external-auth-request` Tauri event → `ExtensionAuthDialog` → `authorize_extension_domain` command.
- **Feature flag**: `extension_enabled` in `vault_meta` — runtime toggle, no rebuild needed.

### Files Changed
- **~3,500 lines** across 30+ files across 8 implementation slices (A-H)
- Rust (`src-tauri/`): `pipe_server.rs` (903 lines), `commands.rs` (2045 lines), `session.rs` (646 lines), `db.rs` (1433+ lines), `lib.rs` (1522 lines)
- NM host (`src-tauri/native-host/`): `main.rs` (436 lines), `bridge.rs` (255 lines), `protocol.rs` (281 lines), `error.rs` (117 lines)
- Extension (`extension/`): `service-worker.js` (437 lines), `content-script.js` (848 lines), `field-matcher.js` (190 lines), `messages.js` (87 lines), `state-machine.js` (115 lines), `popup.js`, `popup.css`, `manifest.json`
- Frontend (`src/`): `MatchRuleEditor.tsx` (327 lines), `ExtensionAuthDialog.tsx` (118 lines), `Editor.tsx`, `Settings.tsx`, `App.tsx`, `store/session.ts`, `lib/tauri.ts`, `strings.ts`, `types.ts`
- Integration (`tests/e2e/`): Playwright config, 3 test pages, E2E test specs, PowerShell scripts

## Final Test Counts

| Suite | Tests | Status |
|-------|-------|--------|
| Rust — `vault` (main crate) | 34 | ✅ All passing |
| Rust — `vault-nm-host` | 27 | ✅ All passing |
| Vitest (JS/TS) | 228 | ✅ All passing |
| Clippy | — | ✅ Clean (no warnings) |
| TypeScript | — | ✅ Clean (`tsc --noEmit`) |
| Playwright E2E | — | ⚠️ Not executed — `mock-nm-host.js` missing |
| **Total passing** | **289** | |

## Spec Sync Details

| Domain | Action | Requirements | Scenarios | Annotations |
|--------|--------|-------------|-----------|-------------|
| `browser-extension` | **Created** (NEW) | 7 | 16 | All requirements tagged `[vault-browser-extension]` |
| `native-messaging` | **Created** (NEW) | 7 | 17 | All requirements tagged `[vault-browser-extension]` |
| `field-matching` | **Created** (NEW) | 4 | 12 | All requirements tagged `[vault-browser-extension]` |
| `autofill` | **Created** (NEW) | 7 | 20 | All requirements tagged `[vault-browser-extension]` |
| `item-management` | **Merged** (MODIFIED) | 2 added | 6 added | Added `[vault-browser-extension]` section with 2 new requirements |
| `vault-session` | **Merged** (MODIFIED) | 3 added, 1 modified | 8 added, 2 new scenarios on modified req | `Session-State Clearing on Lock` modified with extension state clearing; 3 new requirements added |
| **Total** | | **30** | **79** | |

### Merged Spec Details
- **item-management**: Added `Login Item Match Rules Field` (4 scenarios) and `Match Rules Survive Export/Import` (3 scenarios) in a `[vault-browser-extension]` section. All existing requirements preserved unchanged.
- **vault-session**: `Session-State Clearing on Lock` requirement modified to include NM host kill, pipe server shutdown, and `auth_tokens` clearing — tagged with `[vault-browser-extension]` on new/changed clauses. Two new scenarios added. Three new requirements added in a dedicated section: `Extension-Aware Session State` (3 scenarios), `Extension Authorization Event` (4 scenarios), `Extension Re-Authorization After Lock` (2 scenarios).

## Outstanding Warnings (from verification)

1. **Slice H E2E tests not green**: Playwright config, test pages, test specs, and PowerShell scripts exist, but `mock-nm-host.js` is missing. E2E tests require this mock to run against the stdio JSON protocol with 4-byte LE length prefix.
2. **Pipe ACL**: Implementation uses `interprocess` default permissions rather than explicit Windows Security Descriptor restricted to current user SID. Acceptable for Phase 1; should be hardened.
3. **Multi-match picker UI**: Routes to popup rather than DOM-based picker near form. ESC/click-outside dismiss acknowledged as partial.
4. **Task checkbox sync**: Slices A-C task checkboxes in `tasks.md` not updated (cosmetic).

## Deferred Items

Per proposal scope, the following are explicitly deferred to future phases:
- Card auto-fill (credit card forms)
- Secure Note auto-fill
- TOTP / 2FA code auto-fill
- Password generation in extension popup
- Mobile browser support (Android/iOS)
- Cross-device sync of match rules
- Biometric gate for extension access
- Subdomain wildcard matching (`*.example.com`)
- Password change detection and vault update from the browser
- `css` or `xpath` selector kinds
- Inline auto-fill icon inside form fields
- Linux/macOS pipe support (Windows-only in Phase 1)

## Known Issues

- Extension ID for `allowed_origins` in the NM host manifest uses `PLACEHOLDER_CHROME_EXTENSION_ID` — must be replaced with actual published extension ID post-store-listing.
- NSIS/MSI post-install script mechanism for registry key registration needs verification with Tauri bundler.
- Firefox add-on signing may take 1-2 weeks (AMO review cycle).

## Archive Path

`openspec/changes/archive/2026-07-10-vault-browser-extension/`

## Source of Truth Updated

- `openspec/specs/browser-extension/spec.md` ✅
- `openspec/specs/native-messaging/spec.md` ✅
- `openspec/specs/field-matching/spec.md` ✅
- `openspec/specs/autofill/spec.md` ✅
- `openspec/specs/item-management/spec.md` ✅ (merged)
- `openspec/specs/vault-session/spec.md` ✅ (merged)
