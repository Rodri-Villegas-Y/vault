# Proposal: Vault Browser Extension

> **Decision**: Build a Native Messaging browser extension (Chrome + Firefox) with a Tauri-sidecar bridge binary. Phase 1 delivers login auto-fill only. Security: DEK never leaves the main Tauri process. The extension uses per-login configurable field match rules to map vault fields to DOM selectors — solving the "vault field names don't match HTML input names" problem.

---

## Intent

The vault is a local-first desktop password manager, but it has no presence in the browser. Every login requires manual copy-paste, which is friction users expect a password manager to eliminate. Competitors (Bitwarden, 1Password, LastPass) all provide browser extensions that auto-fill credentials on matching domains.

This change adds a browser extension that:

1. **Detects login forms** on any webpage the user visits.
2. **Matches the page domain** against stored Login items.
3. **Auto-fills credentials** into the correct fields (configurable per login) or shows a picker for multiple accounts.
4. **Requires quick-PIN authorization** the first time the extension accesses credentials for a given domain.
5. **Never exposes the DEK** outside the main Tauri process.

The extension works ONLY when the vault desktop app is unlocked and running. If the vault is locked, the extension shows "Vault locked — open the desktop app to unlock."

---

## Scope

### In Scope (Phase 1 — Login Auto-Fill)

- **Browser extension** (Manifest V3) for Chrome, Firefox, Edge, Brave.
- **Native Messaging host binary** (`vault-nm-host.exe`) as a Tauri sidecar: a thin stdio↔named-pipe bridge with ZERO crypto access.
- **Domain matching**: extract hostname from stored Login `url`, compare against `window.location.hostname` — exact match only.
- **Per-login field match rules**: each Login item stores a `match_rules` configuration mapping vault fields (`username`, `password`) to DOM selectors (`input[name="email"]`, `input[autocomplete="username"]`). The user configures these rules in the vault app when creating/editing a login.
- **Auto-fill behavior**:
  - Single match → auto-fill immediately on page load (no user interaction needed).
  - Multiple matches → show a popup list of matching login titles for the user to pick.
  - No match → no action; extension is passive.
- **PIN-per-domain authorization**: the first time the extension requests credentials for a given hostname, the user must enter their quick-PIN in the vault app. After authorization, subsequent requests for the same domain proceed silently.
- **Credential auto-clear**: filled credentials are cleared from extension memory after 30 seconds (matching the existing clipboard policy).
- **Extension popup** (Spanish UI) showing current domain, matching logins, and lock/unlock state.
- **NM host lifecycle**: spawned on vault unlock, killed on vault lock.
- **Installer integration**: registry keys written by Tauri NSIS/MSI installer post-install step.
- **Spanish-language UI** for all extension surfaces (popup, tooltips, prompts).

### Out of Scope (Deferred)

- Card auto-fill (credit card numbers on checkout forms).
- Secure Note auto-fill.
- TOTP / 2FA code auto-fill.
- Password generation in the extension popup.
- Mobile browser support (Android/iOS).
- Cross-device sync of match rules.
- Biometric gate for extension access.
- Subdomain wildcard matching (`*.example.com`).
- Password change detection and vault update from the browser.

---

## Approach

### Architecture Overview

```
┌──────────────┐   stdio (JSON, 4-byte len prefix)   ┌──────────────────┐   named pipe   ┌─────────────────┐
│  Extension    │ ◄──────────────────────────────────► │  vault-nm-host    │ ◄────────────► │  Tauri App       │
│  (JS/TS)     │                                       │  (Rust sidecar)   │   token auth    │  (Rust main)     │
│              │                                       │                   │                 │                  │
│  - content   │                                       │  - stdin reader   │                 │  - VaultState    │
│    script    │                                       │  - stdout writer  │                 │  - DEK (session) │
│  - bg SW     │                                       │  - pipe client    │                 │  - pipe server   │
│  - popup     │                                       │  - ZERO crypto    │                 │  - decrypt       │
└──────────────┘                                       └──────────────────┘                 └─────────────────┘
```

The NM host is a **thin bridge**: it deserializes JSON from the extension, validates the action, forwards it over the named pipe, and returns the response. It never holds or decrypts any key material. All decryption happens inside the main Tauri process, which has access to the session DEK.

### Flow: Auto-Fill on Page Load

1. Content script detects a login form (`input[type="password"]` + a text input) → sends `{action: "query", hostname: "github.com"}` to the background service worker.
2. Background SW opens a Native Messaging port → forwards the query.
3. NM host receives on stdin → validates → forwards over named pipe `\\.\pipe\vault-bridge`.
4. Tauri pipe server receives query → searches Login items by exact hostname match using `db::search_by_hostname(hostname)` → decrypts titles and match_rules → returns `[{id, title, match_rules}]`.
5. Background SW receives the list.
   - **0 matches**: no action.
   - **1 match**: requests the full credential (`{action: "get_fields", id: "...", fields: ["username", "password"]}`) → Tauri decrypts and returns plaintext → content script applies `match_rules` to find the correct DOM elements → fills them.
   - **2+ matches**: shows a popup list → user picks one → proceeds as single-match flow.
6. Content script auto-clears filled values from memory after 30s.

### Flow: PIN-per-Domain Authorization

1. First time the extension requests credentials for `github.com`, the Tauri app has no authorization token for that domain.
2. Tauri emits `vault://external-auth-request` event with `{hostname: "github.com", item_title: "GitHub Personal"}`.
3. Vault app shows an authorization dialog: "¿Permitir que la extensión acceda a 'GitHub Personal' en github.com?" with a quick-PIN input.
4. User enters quick-PIN → Tauri verifies it against `quick_wrap` → if valid, stores an authorization token `(hostname, expiry)` in the pipe server's in-memory map.
5. Subsequent requests for `github.com` are auto-authorized (token present, not expired).
6. Tokens are cleared on vault lock (full or idle). Re-authorization required after relock.

### Match Rules Model

Each Login item stores an optional `match_rules` JSON blob. If absent, sensible defaults are used during fill.

```jsonc
// match_rules stored per login item (encrypted, like any field)
{
  "username": {
    "selectors": [
      { "kind": "name",    "value": "email" },
      { "kind": "id",      "value": "login_field" },
      { "kind": "autocomplete", "value": "username" }
    ]
  },
  "password": {
    "selectors": [
      { "kind": "autocomplete", "value": "current-password" },
      { "kind": "type",   "value": "password" }
    ]
  }
}
```

**Selector kinds** (ordered by priority during fill):
| Kind | DOM attribute matched | Example |
|------|----------------------|---------|
| `name` | `input[name="..."]` | `name="email"` |
| `id` | `input[id="..."]` | `id="login_field"` |
| `autocomplete` | `input[autocomplete="..."]` | `autocomplete="username"` |
| `placeholder` | `input[placeholder~="..."]` (contains match) | `placeholder="Email address"` |
| `type` | `input[type="..."]` | `type="password"` |

The content script tries selectors in order for each vault field. First match wins. This mirrors how 1Password and LastPass solve the field-mapping problem.

The vault app Editor screen for Login items gains a **"Reglas de autocompletado"** section where the user can add/remove/reorder selectors per field. The UI shows a live preview of which DOM elements would be matched (for the currently viewed URL, if the extension is connected).

### Security Model

| Invariant | Enforcement |
|-----------|-------------|
| DEK never leaves the main Tauri process | NM host is a separate binary with no `crypto` deps. It only deserializes JSON and forwards bytes. |
| Credentials in transit are plaintext on local IPC | Named pipe is ACL-restricted to current user SID. Token-based handshake prevents unauthorized local processes from connecting. Same risk model as Bitwarden/1Password desktop extensions. |
| Extension auto-clears credentials | 30s timer in content script, matching the clipboard auto-clear policy. |
| NM host killed on lock | Pipe server closes on lock → host detects EOF → exits. Registry key remains but host won't respond while vault is locked. |
| PIN authorization per domain | Quick-PIN verified via `quick_wrap` (never persisted). Authorization tokens are in-memory only, cleared on lock. |
| No open network ports | All IPC is over stdio (extension↔host) and named pipe (host↔app). Zero TCP/UDP listeners. |

**Threat model alignment**: The credential plaintext-over-local-pipe risk is accepted because it is inherent to ALL desktop password managers that use browser extensions. The mitigation is ACL + token auth + short-lived sessions. A local attacker with `SeDebugPrivilege` could read pipe memory regardless — but at that privilege level, they can also read the vault process memory directly.

### Extension Structure

```
extension/
├── manifest.json           # MV3, permissions: nativeMessaging, storage, activeTab, scripting
├── background/
│   └── service-worker.js   # NM port lifecycle, message routing, auth-token cache
├── content/
│   ├── content-script.js   # DOM scanning, field matching via match_rules, auto-fill executor
│   └── field-matcher.js    # Selector engine: name/id/autocomplete/placeholder/type resolution
├── popup/
│   ├── popup.html          # Extension toolbar popup (Spanish UI)
│   └── popup.js            # Domain display, login picker, lock-state indicator
├── lib/
│   └── messages.js         # JSON protocol types and serialization
└── _locales/
    └── es/
        └── messages.json   # Spanish strings for extension UI
```

### Pipe Protocol (Tauri ↔ NM Host)

Messages are Borsh-serialized enums (reusing the existing serialization pattern from `src-tauri/src/`):

```rust
enum BridgeRequest {
    Query { hostname: String },                          // → search logins by hostname
    GetFields { item_id: String, fields: Vec<String> }, // → decrypt specific fields
    Authorize { hostname: String, pin: String },         // → verify PIN, store token
    Ping,                                                 // → keepalive
}

enum BridgeResponse {
    QueryResult { items: Vec<LoginSuggestion> },  // [{id, title, match_rules}]
    FieldValues { fields: HashMap<String, String> }, // { "username": "alice@..." }
    AuthResult { authorized: bool },
    Error { message: String },
    Pong,
}

struct LoginSuggestion {
    id: String,
    title: String,
    match_rules: Option<String>,  // JSON string (decrypted by Tauri)
}
```

**Handshake**: on first connection, NM host sends a 32-byte random token (generated at host install, stored in vault data dir). Tauri verifies the token before accepting any requests. This prevents unauthorized local processes from connecting to the pipe.

---

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src-tauri/src/lib.rs` | Modified | Pipe server startup on unlock, shutdown on lock. New event `vault://external-auth-request`. NM host spawn/kill via `std::process::Command`. |
| `src-tauri/src/commands.rs` | Modified | New commands: `search_logins_by_hostname`, `get_login_fields`, `authorize_extension_domain`, `generate_nm_token`, `get_nm_host_path`. Match-rules CRUD integrated into existing `save_item`/`get_item` paths. |
| `src-tauri/src/db.rs` | Modified | New query: `search_by_hostname(hostname: &str)` — decrypts `url` field, extracts hostname, exact-match. Returns matching item IDs + titles. |
| `src-tauri/src/session.rs` | Modified | `VaultState` gains `pipe_server: Option<PipeServerHandle>`, `auth_tokens: HashMap<String, Instant>`. Token map cleared on lock. |
| `src-tauri/Cargo.toml` | Modified | New deps: `interprocess` (named pipe), `uuid` (item IDs). No crypto deps for the NM host binary. |
| `src-tauri/tauri.conf.json` | Modified | `externalBin` entry for `vault-nm-host.exe`. NSIS/MSI post-install script for registry keys. |
| NEW: `src-tauri/native-host/` | New | Separate Rust binary crate. `Cargo.toml`, `src/main.rs` (stdio loop + pipe client). Zero crypto deps. |
| NEW: `extension/` | New | Full Manifest V3 browser extension: background SW, content script, popup. Written in vanilla JS/TS. |
| `src/types.ts` | Modified | New DTOs: `LoginSuggestion`, `MatchRule`, `SelectorRule`. |
| `src/lib/tauri.ts` | Modified | Wrappers for new Tauri commands. |
| `src/screens/Editor.tsx` | Modified | New **"Reglas de autocompletado"** section for Login items. Selector builder UI. |
| `src/components/` | New | `MatchRuleEditor.tsx` — component for editing match rules per field. |
| `src/strings.ts` | Modified | New Spanish strings for extension authorization dialog, match rule editor. |
| Windows Registry | New | `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app` and Firefox equivalent. NM host manifest JSON file in install dir. |

---

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| **Plaintext credentials over local IPC** | High | Inherent to the architecture (same as Bitwarden, 1Password). Mitigated by named pipe ACL (current user only), token auth, short-lived sessions. This is an ACCEPTED risk. |
| **NM host binary spoofing** | Low | Binary is in the Tauri install dir (admin-writable only). Code-sign the binary. Tauri verifies pipe client token. |
| **Manifest V3 SW termination** | Medium | Native Messaging port keeps the SW alive. Implement reconnect logic in the content script. Test with Chrome's 30s idle termination. |
| **Match rules break on site redesigns** | Medium | Users can update match rules in the vault app. Defaults handle simple cases. The extension falls back to heuristic matching (first text input + password input) if match_rules yield no match. |
| **Firefox add-on signing delays** | Low | Firefox requires AMO signing even for self-distribution. Plan for 1-2 week review cycle. The extension can be sideloaded in Firefox Developer Edition during development. |
| **Installer registration failures** | Medium | Registry key writing requires the installer to run elevated. If the post-install script fails, users can run a manual registration command from the vault settings. |
| **Quick-PIN not set up** | Medium | PIN-per-domain auth requires quick-PIN to be configured. If not set, the extension shows "Configurar PIN rápido en la app antes de usar la extensión." Prompt the user to set up quick-PIN. |

---

## Rollback Plan

**If the extension causes issues:**

1. **Disable the NM host**: stop the pipe server in the Tauri app (feature flag in `tauri.conf.json` or runtime toggle in Settings). The extension will show "Vault locked" and become inert — no credentials are exposed.
2. **Uninstall the extension**: standard browser extension removal. The NM host binary remains on disk but is inert without the Tauri pipe server.
3. **Remove registry keys**: the installer uninstall step cleans up `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app` and the Firefox equivalent. Manual cleanup documented.
4. **Data integrity**: match_rules are stored as an encrypted field on the Login item. Rolling back the feature does not corrupt existing vault data — the field is simply ignored by older vault versions.

**If the NM host binary is compromised:**

1. Revoke the pipe token (delete `vault_data_dir/nm_token.bin`).
2. The Tauri app refuses pipe connections with the old token.
3. Re-install the vault to regenerate both the binary and token.

---

## Dependencies

- **quick-PIN must be implemented**: the vault already supports quick-PIN (per `vault-session` spec). PIN-per-domain auth depends on `quick_wrap` existing in `AppSession`.
- **Tauri sidecar bundling**: Tauri 2.x `externalBin` configuration must be verified on Windows. The binary path differs between dev (`src-tauri/binaries/`) and production (extracted to app dir).
- **`interprocess` crate**: cross-platform named pipe support. Evaluate `interprocess` v2.x API compatibility. Fallback: `winapi` crate for Windows-only pipe implementation.
- **Browser extension distribution**: Chrome Web Store developer account + Firefox AMO account required for publishing. Self-hosting the `.crx`/`.xpi` is acceptable for Phase 1 alpha.
- **Code signing**: the NM host binary should be signed with the same certificate as the Tauri app to pass Windows SmartScreen.

---

## Success Criteria

- [ ] Extension auto-fills a single matching login on page load without user interaction.
- [ ] Extension shows a picker list when multiple logins match the domain.
- [ ] Extension does NOT fill when zero logins match the domain.
- [ ] Per-login match rules correctly map vault fields to DOM elements (test: `name="email"` → vault `username` field).
- [ ] Match-rule-less logins fall back to heuristic filling (first text input + first password input).
- [ ] First domain access prompts for quick-PIN in the vault app. Subsequent accesses are silent.
- [ ] Vault lock (idle and full) kills the NM host and clears all auth tokens.
- [ ] Extension shows "Vault bloqueado" state when the vault app is not running or is locked.
- [ ] Filled credentials are cleared from extension memory after 30 seconds.
- [ ] All extension UI text is in Spanish.
- [ ] All Tauri commands related to the extension have unit tests (`cargo test`).
- [ ] Extension components have tests (`npm test` with Vitest + jsdom mock of `chrome.runtime`).
- [ ] End-to-end test: Playwright + Chrome with `--load-extension` + mock NM host validates the full flow.
