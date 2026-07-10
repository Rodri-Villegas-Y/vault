# Delta Specs Index — vault-browser-extension

> Change: `vault-browser-extension`
> Phase 1: Login Auto-Fill via Native Messaging Browser Extension
> Language: Specs in English; UI-referenced text is in Spanish where noted.

## Spec Files

| # | Domain | File | Status | Summary |
|---|--------|------|--------|---------|
| 1 | `browser-extension` | [spec.md](browser-extension/spec.md) | **NEW** | Manifest V3 extension structure, popup UI (Spanish), background SW, content scripts, cross-browser compatibility, install/update flow. |
| 2 | `native-messaging` | [spec.md](native-messaging/spec.md) | **NEW** | NM host binary as Tauri sidecar, stdio JSON protocol (4-byte length prefix), named pipe Borsh protocol, handshake + token auth, pipe ACL, Windows registry registration. |
| 3 | `field-matching` | [spec.md](field-matching/spec.md) | **NEW** | Per-login match rules data model (5 selector kinds: name, id, autocomplete, placeholder, type), match rules Editor UI in vault app, selector priority, heuristic fallback, validation. |
| 4 | `autofill` | [spec.md](autofill/spec.md) | **NEW** | Content script form detection, exact hostname domain matching, single-match auto-fill (no user interaction), multi-match picker, 30s credential auto-clear, PIN-per-domain authorization, vault-locked state handling. |
| 5 | `item-management` | [spec.md](item-management/spec.md) | **MODIFIED** | Login item gains optional encrypted `match_rules` field. Match rules survive export/import. Legacy imports default to null. |
| 6 | `vault-session` | [spec.md](vault-session/spec.md) | **MODIFIED** | Extension-aware session: pipe server + NM host spawn on unlock, kill on lock. `auth_tokens` in-memory map per hostname. `vault://external-auth-request` event for PIN-per-domain auth. Lock clears extension state. |

## Coverage Summary

| Concern | Requirements | Scenarios |
|---------|-------------|-----------|
| Extension structure & lifecycle | 7 | 16 |
| Native Messaging host & IPC | 7 | 17 |
| Field match rules & editor | 4 | 12 |
| Auto-fill behavior & auth | 7 | 20 |
| Item management (delta) | 2 | 6 |
| Vault session (delta) | 3 | 8 |
| **Total** | **30** | **79** |

## Cross-References

- `autofill` → `field-matching`: match_rules from field-matching spec are consumed by autofill content script.
- `autofill` → `native-messaging`: auto-fill requests flow through NM host pipe protocol.
- `autofill` → `vault-session`: PIN-per-domain authorization uses `quick_wrap` from vault-session.
- `browser-extension` → `native-messaging`: extension uses NM host stdio protocol.
- `item-management` → `field-matching`: Login items store match_rules per field-matching data model.
- `vault-session` → `native-messaging`: pipe server and NM host lifecycle are session-bound.
