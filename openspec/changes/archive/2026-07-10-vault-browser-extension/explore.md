# Exploration: Vault Browser Extension

> **status**: success  
> **executive_summary**: A browser extension (Chrome/Firefox) with Native Messaging is feasible. Login items already store `url` fields that can be matched to page domains. The security boundary is clear: the DEK never leaves the Rust process, decrypted credentials flow through a separate bridge binary (Tauri sidecar) over named pipes, and the extension auto-clears filled fields. The main challenges are the IPC chain (extension → stdio → NM host → named pipe → Tauri app), registry registration on install, and Manifest V3 service worker lifetime constraints. Two viable approaches exist: Native Messaging host (standard, cross-browser) and WebSocket local server (simpler, less secure). Native Messaging is recommended for production-grade security.

---

## Current State

### Vault Architecture
- **Tauri 2.x desktop app** (Windows): Rust backend (`src-tauri/src/`) + React/Vite/TypeScript frontend (`src/`).
- **IPC**: Tauri `#[tauri::command]` + `invoke()` from `@tauri-apps/api/core`. Frontend never touches crypto keys.
- **Events**: `vault://locked`, `vault://idling`, `vault://clipboard-cleared`, `vault://global-shortcut`. Emitted from Rust via `AppHandle::emit`.
- **State model**: Single `Mutex<VaultState>` with `session: Option<AppSession>`. DEK (32-byte Data Encryption Key) lives ONLY in `AppSession.dek`, wrapped in `Zeroizing` — dropped on lock.
- **No server**: The app runs purely as a desktop GUI. There is no HTTP server, no WebSocket endpoint, no persistent background service.
- **Persistence**: SQLite via rusqlite (bundled). `active.db` + optional `backup.db` + `registry.json`. Per-field encryption with ChaCha20-Poly1305.

### Item Model (Relevant to Auto-Fill)
Login items have 5 fields per spec (`item-management`): `title`, `url`, `username`, `password`, `notes`. The `url` field is the domain-matching key for auto-fill. Card items: `title`, `cardholder`, `number`, `expiry`, `CVV`, `notes`. Note items: `title`, `content`.

Each field is independently encrypted: `crypto::seal(dek, value_bytes, aad)` where AAD = `vault::field::<item_id>::<field_name>`. This binds ciphertext to its (item, field) location — prevents field-swap attacks.

### Encryption Boundary
- **At rest**: All field ciphertext sits in SQLite. Without the DEK, brute-force is the only path.
- **In memory**: DEK is derived from master password via Argon2id (64MiB, t=3, p=4) only at unlock. Quick-PIN wraps the DEK ephemerally for idle-lock resume.
- **In transit (current)**: The only "external output" channel is the clipboard (guarded copy with auto-clear). There is NO existing IPC path for external consumers.
- **Vault MUST be unlocked** for any operation that reads the DEK.

### Frontend Patterns
- **Tauri command invocation**: TypeScript wrappers in `src/lib/tauri.ts` using `invoke<T>()` with camelCase→snake_case bridge.
- **Zustand store**: `src/store/session.ts` — mirrors `SessionPhase` (unknown/setup-needed/locked/unlocked). Never holds the DEK.
- **Types**: `src/types.ts` — mirrors Rust DTOs. `ItemDetailDto` has `fields: Record<string, string>` (all decrypted server-side).

---

## Affected Areas

| Area | Impact |
|------|--------|
| `src-tauri/src/commands.rs` | New commands: `list_logins_by_domain`, `get_autofill_credential`, `clear_external_session`, registry key management for NM host. |
| `src-tauri/src/lib.rs` | New event `vault://external-auth-request`, NM host lifecycle (spawn on unlock, kill on lock). |
| `src-tauri/src/db.rs` | New query: `search_by_url(url)` — decrypts title, matches domain against stored `url` field. |
| `src-tauri/Cargo.toml` | New deps: interprocess/named pipe crate, optionally `tauri-plugin-shell` (sidecar). |
| `src-tauri/tauri.conf.json` | External binary configuration (sidecar), bundle permissions. |
| NEW: `src-tauri/native-host/` | Separate Rust binary: Native Messaging JSON-stdio bridge. Communicates with main app via named pipe. |
| NEW: `extension/` | Chrome/Firefox extension: manifest.json (v3), background service worker, content script for DOM auto-fill, popup. |
| `src/lib/tauri.ts` | New wrappers for extension-related commands. |
| Windows registry | Installer/uninstaller must register NM host manifest for Chrome and Firefox. |

---

## Investigated Approaches

### 1. Native Messaging Host (Tauri sidecar) — RECOMMENDED

The browser launches a separate host binary via stdio JSON protocol. The host bridges to the Tauri app via named pipe (Windows).

**Architecture:**
```
Browser  ──stdio──▶  Native Host (Rust binary)  ──named pipe──▶  Tauri App (VaultState)
           JSON              ↑ pipe handshake/auth                  ↓ decrypts DEK
        [extension]    [Tauri sidecar]                     [main process]
```

**Flow:**
1. Extension content script detects login form → sends domain to background SW.
2. Background SW opens Native Messaging port → sends JSON `{action: "query", domain: "github.com"}`.
3. NM host receives on stdin → validates → forwards to Tauri app over named pipe (`\\.\pipe\vault-bridge`).
4. Tauri app decrypts matching login items' titles via session DEK → returns `[{id, title, username}]`.
5. User selects item in extension popup → SW requests `{action: "get", id: "..."}`.
6. NM host bridges to Tauri → Tauri decrypts `username` + `password` → returns plaintext.
7. Extension fills DOM fields → auto-clears the values from extension memory after 30s.

**Windows Registry (install step):**
- Chrome: `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app` → path to JSON manifest
- Firefox: `HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app` → path to JSON manifest
- Manifest JSON: `{"name": "com.vault.app", "path": "C:\\...\\vault-native-host.exe", "type": "stdio", "allowed_origins": ["chrome-extension://<id>/"]}`

**Pros:**
- Standard protocol supported by Chrome, Firefox, Edge, Brave.
- Browser-process isolation: only the NM host talks to the vault.
- No open network ports (stdio + named pipe only).
- Chrome Web Store / Firefox Add-ons distribution path is well-defined.
- Registry-based installation integrates with MSI/NSIS installers.

**Cons:**
- Separate Rust binary to develop and maintain (though it shares crypto types).
- Requires installer to write registry keys (Tauri bundle hooks).
- Manifest V3 service worker can be terminated by browser (30s idle); NM port keeps it alive.
- Cross-process IPC between NM host and Tauri app adds complexity.
- Firefox has stricter extension signing requirements.

**Complexity:** HIGH

**Rust crate candidates for NM host:**
- `serde` + `serde_json` (already in deps) — JSON wire protocol.
- `interprocess` crate — cross-platform named pipe / Unix socket for host→app IPC.
- No additional crypto deps needed (host only bridges, never decrypts).
- Binary size: ~2-3 MB (release, stripped) added to bundle.

---

### 2. WebSocket Local Server in Tauri App

The Tauri app spawns a tiny WebSocket server on `ws://127.0.0.1:<random-port>` at unlock, kills it on lock. The extension connects directly.

**Architecture:**
```
Browser  ──ws://127.0.0.1:<port>──▶  Tauri App (embedded WS server)
[extension]                              ↓ has direct access to VaultState
                                    [main process, background thread]
```

**Flow:**
1. On vault unlock, Tauri spawns a WS server thread on a random port.
2. Port is communicated to extension via... Native Messaging (which defeats the purpose) or a one-time token written to a known file.
3. Extension connects → authenticates with token → sends queries directly.
4. Tauri decrypts and returns credentials.

**Pros:**
- Single process (no sidecar binary).
- Simpler IPC (direct `VaultState` access from WS handler).
- Standard protocol, easy to debug.

**Cons:**
- Any local process can connect to `ws://127.0.0.1:<port>` — requires token auth.
- Token storage/sharing: where does the extension get the token? If via file, it's a race condition. If via Native Messaging, you're back to approach 1 anyway.
- Port conflicts with other apps.
- Firefox blocks `ws://127.0.0.1` from extensions by default (requires `"host_permissions": ["*://localhost/*"]` and user approval).
- WebSocket in Manifest V3 service workers has lifetime constraints.
- Extension popup may close, dropping the WS connection.

**Complexity:** MEDIUM

---

### 3. Clipboard-Only (Current State)

**Pros:**
- Already implemented and tested.
- Maximum security: no automated credential exposure.
- Zero additional maintenance.

**Cons:**
- Manual copy-paste for every login.
- No domain matching or auto-fill.
- Users will demand a browser extension eventually — competitors all have one.

**Complexity:** NONE

---

### 4. HTTP Local Server (variation of approach 2)

Same as WebSocket but using REST endpoints. Same security concerns, plus no persistent connection for push notifications.

---

## Recommendation

**Approach 1 (Native Messaging Host as Tauri sidecar) is recommended.** Reasons:

1. **Cross-browser standard**: Every major browser supports Native Messaging. WebSocket approaches have Firefox-specific hurdles.
2. **Security posture**: The NM host is a thin bridge — it never sees the DEK, never decrypts. The attack surface is the named pipe, which is local-only and ACL-controllable on Windows.
3. **Tauri sidecar integration**: Tauri natively supports bundling external binaries (`tauri.conf.json` `externalBin`). The NM host binary ships inside the `.msi`/`.nsis` installer.
4. **No open ports**: Named pipes don't collide with other applications and are invisible to network scanners.
5. **Extension distribution**: The extension can be published on Chrome Web Store and Firefox Add-ons with the NM host path pointing to the Tauri-installed binary.

**Architecture Decision (preliminary):**

```
┌─────────────┐     stdio JSON      ┌──────────────────┐    named pipe     ┌─────────────────┐
│  Extension   │ ◄────────────────► │  vault-nm-host    │ ◄──────────────► │  Tauri App       │
│  (JS/TS)    │  4-byte len prefix  │  (Rust sidecar)   │   \\.\pipe\      │  (Rust main)     │
│             │                     │                    │   vault-bridge   │                  │
│  - content  │                     │  - stdin reader    │                  │  - VaultState    │
│    script   │                     │  - stdout writer   │                  │  - DEK (session) │
│  - bg SW    │                     │  - pipe client     │                  │  - pipe server   │
│  - popup    │                     │  - zero crypto     │                  │  - decrypt       │
└─────────────┘                     └──────────────────┘                  └─────────────────┘
```

**Pipe protocol (Tauri ↔ NM host):**
- Handshake: NM host sends a random 32-byte token (generated on first launch, stored in vault dir). Tauri verifies it. This prevents unauthorized local processes from connecting.
- Messages: Borsh-serialized enums (same crate as existing). Message types: `Query(domain)`, `GetField(item_id, field_name)`, `Ping`, `Ack`.
- Responses: `QueryResult(Vec<LoginSuggestion>)`, `FieldValue(String)`, `Error(String)`.

**Security invariants:**
- NM host has ZERO access to the DEK or any decryption key.
- NM host only bridges requests; all crypto stays in the main Tauri process.
- The vault MUST be unlocked for the Tauri pipe server to accept connections.
- Decrypted credentials are sent as plaintext over the named pipe (local, ACL-protected) and stdio (local, same-user process).
- Extension auto-clears filled credentials from memory after 30s (matching clipboard policy).
- NM host is killed on vault lock (pipe server closes → host detects EOF → exits).

---

## Risks

| Severity | Risk | Mitigation |
|----------|------|------------|
| **CRITICAL** | Credentials sent in plaintext over stdio/named pipe. If malware reads the pipe, it gets passwords. | Named pipe ACL restricted to current user SID. Token-based handshake. Short-lived sessions (kill host on lock). This is the same risk model as any password manager extension — 1Password and Bitwarden face the same threat. |
| **CRITICAL** | NM host binary spoofing — a malicious binary could impersonate the host. | The registry key path is admin-writable only (HKCU for current user is user-writable, but the manifest file and binary are in the app install dir). Code-sign the NM host binary. Tauri validates the connecting pipe client against its own binary hash. |
| **WARNING** | Manifest V3 service worker termination (browser kills idle SWs). | The Native Messaging port keeps the SW alive. Ensure the port is opened early and kept open. Handle reconnection gracefully. |
| **WARNING** | Extension distribution overhead (CWS review, Firefox AMO signing). | Plan for extension submission as part of the release pipeline. Firefox requires add-on signing even for self-distribution. |
| **SUGGESTION** | Domain matching accuracy — `url` field may contain full URLs, not just domains. | Normalize: extract hostname from stored `url` field, compare against `window.location.hostname`. Handle subdomain matching (`login.example.com` → `example.com`). |
| **SUGGESTION** | UI for approving credential release to extension. | Consider a Tauri notification or in-app prompt the first time the extension requests credentials per domain. Users should opt-in to auto-fill. |

---

## Investigation Gaps

1. **Tauri sidecar on Windows**: `externalBin` in `tauri.conf.json` bundles the binary. Need to verify the binary is signed and extracted to a known path. The NM host manifest must point to this path. Test in dev vs. production (the path differs).
2. **Named pipe crate selection**: `interprocess` (cross-platform), `winapi` (Windows-only), or `named-pipe` (Windows-only). The interprocess crate supports both Windows named pipes and Unix domain sockets if Linux/macOS support is desired later.
3. **Extension manifest v3 specifics**: `"externally_connectable"` is NOT needed for Native Messaging. Only the `"permissions": ["nativeMessaging"]` key is needed. Content scripts need `"host_permissions": ["<all_urls>"]` for DOM access.
4. **Firefox Native Messaging**: Firefox uses the same protocol as Chrome but the registry path is different (`HKCU\Software\Mozilla\NativeMessagingHosts\...`). Extension IDs differ. The manifest `"allowed_extensions"` instead of `"allowed_origins"`.
5. **Installer integration**: The Tauri NSIS/MSI bundler must run a post-install script to write registry keys. Tauri's `tauri.conf.json` `bundle.windows.wix` supports custom actions. NSIS supports custom install sections.
6. **Testing strategy**: The extension and NM host can be tested end-to-end with Playwright (Chrome supports `--load-extension` flag) and a mock Tauri app that responds to pipe messages.

---

## Next Steps

The exploration has sufficient detail to proceed to the **propose** phase. A draft proposal should address:

1. **Scope**: Phase 1 = login auto-fill only (card and note auto-fill deferred).
2. **Architecture**: NM host as Tauri sidecar, named pipe IPC, Manifest V3 extension.
3. **Security model**: Token-based pipe authentication, session-gated access, credential auto-clear.
4. **Install flow**: Registry key registration via installer hook, NM manifest generation.
5. **Non-goals**: Card auto-fill, note sharing, biometric gate for extension access, mobile browser support.

---

**next_recommended**: `propose`  
**skill_resolution**: `none`
