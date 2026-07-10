# Design: Vault Browser Extension

> **What**: A Manifest V3 browser extension with a Native Messaging host (Tauri sidecar) bridging to the vault app via named pipes. Phase 1 delivers login auto-fill with per-item match rules and PIN-per-domain authorization.  
> **Why**: Eliminate manual copy-paste friction. Competitors (Bitwarden, 1Password) all have extensions.  
> **Key constraint**: The DEK never leaves the main Tauri process — the NM host is a zero-crypto bridge.

## Quick Path

1. User installs vault app → installer writes Windows registry keys for Chrome and Firefox NM host
2. User unlocks vault → Tauri spawns NM host + pipe server → extension connects → popup shows "Desbloqueado"
3. User visits login page → content script detects form → queries via NM host → Tauri returns matching items
4. Single match → auto-fill immediately (no click needed). Multiple matches → picker shown. Zero matches → nothing.
5. First access per domain → PIN authorization dialog in vault app. Subsequent accesses → silent.
6. Vault locks → NM host killed, pipe closed, auth tokens cleared, extension returns to "locked" state

## Details

| Topic | Decision |
|-------|----------|
| IPC chain | Extension → stdio JSON (4-byte LE prefix) → NM host → named pipe Borsh → Tauri app |
| NM host role | Zero-crypto bridge: deserializes JSON, validates action, forwards bytes, returns response |
| Crypto boundary | DEK stays in `VaultState.session.dek`. NM host has no `aes-gcm`, `argon2`, or `chacha20poly1305` deps |
| Pipe auth | 32-byte random token, generated at install, stored in `vault_dir/nm_token.bin`. Verified on every pipe connect |
| Pipe security | `\\.\pipe\vault-bridge` with ACL restricted to current user SID. Windows Security Descriptor |
| Match rules | Per-login encrypted JSON blob: `{ username: { selectors: [...] }, password: { selectors: [...] } }`. 5 selector kinds |
| PIN-per-domain | In-memory `HashMap<String, Instant>` in `VaultState`. Cleared on every lock. Uses existing `quick_wrap` |
| Credential lifecycle | 30s auto-clear in extension JS memory (matching clipboard policy). DOM inputs unchanged |
| Extension UI | Spanish throughout. Popup: domain, lock state, matching items (Phase 1: informational only) |
| Browser support | Chrome + Chromium (Edge, Brave) and Firefox. `chrome` namespace with Firefox polyfill |

---

## 1. Architecture Decision Records (ADRs)

### ADR-1: Native Messaging Host as Tauri sidecar

**Context**: The browser extension needs to communicate with the Tauri desktop app. Three approaches were investigated: (1) Native Messaging host as Tauri sidecar, (2) WebSocket local server, (3) clipboard-only.

**Decision**: Use Native Messaging host (`vault-nm-host.exe`) bundled as a Tauri sidecar.

**Alternatives considered**:
- **WebSocket local server** (`ws://127.0.0.1:<port>`): Simpler (single process, direct `VaultState` access), but any local process can connect, token storage is a race condition (where does the extension get the token?), Firefox blocks `ws://127.0.0.1` from extensions by default, and Manifest V3 service worker lifetime constraints make persistent connections fragile.
- **Clipboard-only**: Already implemented, maximum security, zero maintenance. Rejected because it defeats the purpose — users demand auto-fill.

**Rationale**: Native Messaging is the standard cross-browser protocol supported by Chrome, Firefox, Edge, and Brave. The NM host binary is a thin bridge — zero crypto access. Named pipe ACL + token auth provide equivalent or better security than WebSocket token auth. Tauri's `externalBin` natively supports bundling sidecars. No open network ports.

**Consequences**:
- New Rust binary crate `src-tauri/native-host/` to maintain (shares no crypto deps, ~2-3 MB release binary).
- Installer must write Windows registry keys (Chrome: `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app`, Firefox: `HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app`).
- Manifest V3 service worker lifetime: NM port keeps SW alive, but reconnection logic needed.
- Firefox add-on signing required even for self-distribution.

### ADR-2: Named pipe IPC with Borsh serialization

**Context**: The NM host and Tauri app need local IPC. Options: named pipes (Windows), HTTP localhost, shared memory.

**Decision**: Named pipe `\\.\pipe\vault-bridge` with Borsh binary serialization.

**Alternatives considered**:
- **HTTP localhost**: Adds an open port, requires TLS for local-only traffic (overkill), port conflicts possible.
- **Shared memory**: Fastest, but requires OS-specific synchronization primitives, no built-in message framing, harder to debug. Over-engineered for single-client use case.
- **JSON over pipe**: Would double-serialize (JSON from extension already, then JSON over pipe). Borsh avoids this — binary deserialization directly into Rust enums.

**Rationale**: Named pipes are Windows-native, ACL-controllable, invisible to network scanners, and don't collide with other applications. Borsh is already a dependency (used for `.vault` export format in `format.rs`). Binary protocol avoids double-JSON-serialization overhead and is type-safe via Rust enums.

**Consequences**:
- New dependency: `interprocess` crate (or `winapi` for Windows-only pipe).
- Pipe server is single-client (one NM host instance). Accept-at-most-one simplifies the server loop.
- Protocol is Windows-only in Phase 1. Extending to Unix domain sockets on Linux/macOS requires `interprocess` crate's cross-platform support.
- Borsh schema must be kept in sync between NM host crate and main crate (shared types in a workspace crate or duplicated with tests).

### ADR-3: Per-login match rules stored as encrypted JSON field

**Context**: Vault field names (`username`, `password`) don't match HTML input names (`email`, `login_field`, `user[password]`). We need a way to map vault fields to DOM elements.

**Decision**: Each Login item stores an optional `match_rules` JSON blob, encrypted per-field like `username`/`password`. The JSON structure is `{ field_name: { selectors: [{kind, value}] } }`.

**Alternatives considered**:
- **Global selector map** (one config for all sites): Impossible — every site uses different input names. A global map would be a maintenance nightmare.
- **Heuristic-only** (first text input + first password input): Works for ~60% of sites, fails for sites with search bars before login, multi-step forms, or non-standard input names. Users would still need manual copy-paste for 40% of sites.
- **Community-shared rules**: Requires a server, privacy concerns, out of scope for local-first vault.

**Rationale**: Per-item rules give users full control. The 5 selector kinds (`name`, `id`, `autocomplete`, `placeholder`, `type`) cover ~95% of login forms. The existing per-field encryption infrastructure (`crypto::seal` with AAD) handles `match_rules` identically to other fields — no new crypto surface. Heuristic fallback handles the remaining 5% and items without explicit rules.

**Consequences**:
- Login item gets a new encrypted field `match_rules` (nullable).
- Editor UI gains a "Reglas de autocompletado" section with `MatchRuleEditor` component.
- Content script must parse and apply match_rules JSON at fill time.
- Export/import naturally includes match_rules (they're just another encrypted field).

### ADR-4: PIN-per-domain authorization with in-memory token map

**Context**: Credential release to the extension should require user consent. Options: master password re-entry, persistent tokens, PIN-per-domain.

**Decision**: Quick-PIN authorization per domain. First access emits `vault://external-auth-request` event → vault app shows PIN dialog → on success, `(hostname, expiry)` stored in `VaultState.auth_tokens: HashMap<String, Instant>`. Tokens are in-memory only, cleared on every lock.

**Alternatives considered**:
- **Master password re-entry**: Most secure but highest friction — users would enter their 12+ char master password for every new domain. Unacceptable UX.
- **Persistent tokens** (stored on disk): Convenient but violates the session-bound security model. Tokens on disk could be extracted by malware and remain valid across sessions.
- **No authorization** (always auto-fill): Zero friction but zero consent. Users might not want credentials auto-filled on certain sites (shared computer, sensitive accounts).

**Rationale**: PIN-per-domain balances security and UX. The quick-PIN is 4-6 digits (already supported by the vault). Authorization is per-session (cleared on lock), aligning with the existing security model where all session-bound secrets are ephemeral. The `auth_tokens` map is in `VaultState` (under the same `Mutex`), so no new synchronization primitives needed.

**Consequences**:
- Requires quick-PIN to be configured. If not set, extension shows "Configurar PIN rápido en la app antes de usar la extensión."
- `VaultState` gains `auth_tokens: HashMap<String, Instant>`.
- New Tauri event: `vault://external-auth-request` with `{hostname, item_title}`.
- New Tauri command: `authorize_extension_domain(hostname, pin)`.
- Tokens cleared on idle lock AND full lock (per vault-session delta spec).

### ADR-5: Content script DOM scanning with MutationObserver

**Context**: The extension must detect login forms on any page, including SPAs that render forms after initial load.

**Decision**: Content script injected at `document_idle` with a `MutationObserver` for dynamic form detection. Form definition: at least one `<input type="password">` AND at least one text-like input (`text`, `email`, `tel`, `url`, or no type).

**Alternatives considered**:
- **Polling** (`setInterval`): Wasteful — burns CPU on pages with no forms. Misses forms that appear between polls. Bad for battery on laptops.
- **`declarativeNetRequest`**: A Chrome API for network-level rules. Cannot detect DOM elements. Irrelevant for form detection.
- **`document_idle` only** (no observer): Misses SPAs where login modals are injected after load. The user would need to refresh the page.

**Rationale**: `MutationObserver` is the standard approach used by 1Password, Bitwarden, and LastPass. It's efficient (only fires on actual DOM changes), detects dynamically injected forms, and works across all browsers. Deduplication by DOM element identity prevents repeated queries for the same form.

**Consequences**:
- Content script must run on every page (`"matches": ["<all_urls>"]`).
- Deduplication logic needed (track which forms have already been queried).
- Performance: observer should use `subtree: true, childList: true` but debounce rapid mutations (e.g., frameworks that rebuild DOM on every render).

### ADR-6: NM host as zero-crypto bridge

**Context**: Where should credential decryption happen? Options: (1) NM host holds a copy of the DEK, (2) NM host is crypto-free, Tauri decrypts, (3) extension talks directly to Tauri via some IPC.

**Decision**: The NM host is a zero-crypto bridge. It only deserializes JSON from stdin, validates the `action` field, forwards the raw request over the named pipe as a Borsh-encoded enum, reads the Borsh response, and serializes it back to JSON for stdout. All decryption stays in the main Tauri process.

**Alternatives considered**:
- **NM host with embedded crypto**: The NM host would need the DEK to decrypt fields. This expands the attack surface — a compromised NM host binary could extract the DEK. The host runs as a child process with the same user privileges, but keeping crypto in one place (the main process) follows the principle of least privilege.
- **Direct Tauri IPC from extension**: Not possible — browser extensions cannot invoke Tauri commands directly. The browser sandbox prevents extensions from talking to arbitrary native processes except via Native Messaging.

**Rationale**: The NM host's `Cargo.toml` has ZERO crypto dependencies (`aes-gcm`, `argon2`, `chacha20poly1305` are absent). This is verifiable at build time. Even if the NM host binary is compromised, the attacker gains only a bridge to the pipe — they still need the pipe token AND the vault to be unlocked to get decrypted credentials. The attack surface is the pipe, not the crypto.

**Consequences**:
- NM host is a separate Cargo project with minimal dependencies (`serde`, `serde_json`, `borsh`, pipe client).
- Pipe protocol carries plaintext credentials after Tauri decrypts them. This is an ACCEPTED risk (same as Bitwarden/1Password) mitigated by pipe ACL + token auth + short-lived sessions.
- NM host binary can be code-signed independently.

---

## 2. Component Architecture

### 2.1 NM Host Binary (`src-tauri/native-host/`)

**Cargo project structure**:
```
src-tauri/native-host/
├── Cargo.toml          # NO crypto deps. Deps: serde, serde_json, borsh, [pipe crate], rand
└── src/
    ├── main.rs         # Entry point: read token, connect pipe, enter stdio loop
    ├── protocol.rs     # JSON message types, 4-byte length framing, validation
    ├── bridge.rs       # Borsh BridgeRequest/BridgeResponse enum, pipe client
    └── error.rs        # Error types, JSON error responses
```

**Main loop** (pseudocode):
```
1. Read 32-byte token from <vault_dir>/nm_token.bin (passed as CLI arg)
2. Connect to \\.\pipe\vault-bridge
3. Send handshake: [0x01, token[0..32]] (magic byte + token)
4. Read 1-byte response: 0x01 = accepted, 0x00 = rejected → exit(1)
5. Loop:
   a. Read 4-byte LE u32 length from stdin
   b. If length > 1_000_000 → send error, continue
   c. Read `length` bytes from stdin
   d. Parse JSON → validate `action` field
   e. Match action:
      - "query"       → BridgeRequest::Query { hostname }
      - "get_fields"  → BridgeRequest::GetFields { item_id, fields }
      - "authorize"   → BridgeRequest::Authorize { hostname, pin }
      - "ping"        → BridgeRequest::Ping
      - unknown       → write error JSON to stdout, continue
   f. Borsh-serialize request, write 4-byte LE length + bytes to pipe
   g. Read 4-byte LE length from pipe, then bytes
   h. Borsh-deserialize BridgeResponse
   i. Convert to JSON, write 4-byte LE length + JSON bytes to stdout
6. On pipe EOF/error → send error JSON to stdout → go to step 2 (reconnect)
7. On stdin EOF → flush stdout → exit(0)
```

**Error handling**: The NM host MUST NOT panic. All errors are converted to JSON error responses `{ "action": "error", "message": "..." }` sent to stdout. Pipe disconnection triggers reconnection loop. Invalid JSON from extension → error response, don't forward.

**Exit conditions**: stdin EOF (Tauri killed the process, browser closed the port), or unrecoverable pipe error after N retries.

### 2.2 Pipe Server (in main Tauri process)

**Location**: New module `src-tauri/src/pipe_server.rs`

**Lifecycle**:
- **Startup**: `spawn_pipe_server()` called from `unlock_vault_inner` after session is created. Spawns a `std::thread` that creates the named pipe and accepts connections.
- **Shutdown**: `shutdown_pipe_server()` called from `lock_session()` (both idle and full lock paths). Sets an `AtomicBool` shutdown flag, closes the pipe server handle. The accept loop exits, the thread joins.

**Connection accept loop** (runs in dedicated thread):
```
1. Create named pipe: \\.\pipe\vault-bridge
   - PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_READMODE_BYTE
   - PIPE_UNLIMITED_INSTANCES (but we only accept one)
   - Security descriptor: current user SID only
2. Loop:
   a. Wait for client connection (blocking)
   b. Spawn handler thread for this client
   c. If shutdown flag set → break
```

**Handler thread** (per connection):
```
1. Read handshake: 1-byte magic (must be 0x01) + 32-byte token
2. Compare token against <vault_dir>/nm_token.bin
3. If mismatch → write 0x00, close pipe, log rejection, return
4. Write 0x01 (accepted)
5. Request loop:
   a. Read 4-byte LE length + Borsh bytes
   b. Deserialize BridgeRequest
   c. Lock VaultState mutex
   d. Process request:
      - Query       → search_by_hostname(hostname) → decrypt titles → QueryResult
      - GetFields   → get_item + decrypt requested fields → FieldValues
      - Authorize   → verify PIN against quick_wrap → store in auth_tokens → AuthResult
      - Ping        → Pong
   e. Borsh-serialize BridgeResponse
   f. Write 4-byte LE length + bytes to pipe
   g. Unlock VaultState mutex
6. On pipe read error → thread exits
```

**Key design decisions**:
- Pipe server runs in a `std::thread`, NOT a tokio task. This matches the existing pattern (idle watcher, clipboard timer use `std::thread`). No async runtime needed.
- Handler locks `VaultState` mutex per-request (not held across pipe reads). This ensures UI commands (list_items, get_item) are not blocked by a slow pipe client.
- Single-client: `PIPE_UNLIMITED_INSTANCES` is set but we only accept one connection. If the NM host reconnects, the old handler thread exits and a new one starts.

### 2.3 Browser Extension (`extension/`)

**File structure**:
```
extension/
├── manifest.json           # MV3: nativeMessaging, storage, activeTab, scripting
├── background/
│   └── service-worker.js   # NM port lifecycle, message routing, auth token cache, state machine
├── content/
│   ├── content-script.js   # Form detection (MutationObserver), auto-fill executor, picker UI
│   └── field-matcher.js    # Selector engine: name/id/autocomplete/placeholder/type resolution
├── popup/
│   ├── popup.html          # Extension toolbar popup (Spanish UI)
│   ├── popup.js            # Domain display, login picker, lock-state indicator
│   └── popup.css           # Cyberpunk-themed styles matching vault app
├── lib/
│   ├── messages.js         # JSON protocol types and serialization
│   └── state-machine.js    # Extension state: locked → unlocked → authorized → filling
└── _locales/
    └── es/
        └── messages.json   # Spanish strings for extension UI
```

**State machine** (in background SW):
```
States: locked | unlocked | authorized | filling
Transitions:
  locked    → unlocked   : NM host connects (on first successful Ping)
  unlocked  → authorized : PIN-per-domain auth succeeds for current domain
  authorized → filling   : credentials are being written to DOM
  filling   → unlocked   : fill complete (or 30s timer fires)
  any       → locked     : NM host disconnects (vault locked or crashed)
```

**Message passing**:
- Content script → background SW: `chrome.runtime.sendMessage({ action, ... })`
- Background SW → content script: `chrome.tabs.sendMessage(tabId, { action, ... })`
- Background SW ↔ NM host: `chrome.runtime.connectNative("com.vault.app")` → `Port.postMessage(json)` / `Port.onMessage.addListener(...)`
- Popup → background SW: `chrome.runtime.sendMessage(...)` (popup queries current state)

### 2.4 Content Script

**Form detection** (field-matcher.js + content-script.js):
```
On DOMContentLoaded AND on MutationObserver callback:
  1. Find all <input type="password"> elements
  2. For each password input, find the nearest text-like input
     (search siblings, parent, then whole document if no sibling)
  3. Skip hidden inputs (type="hidden", display:none, visibility:hidden)
  4. Deduplicate by element identity (WeakSet of processed forms)
  5. For each unique login form:
     a. Extract window.location.hostname
     b. Send { action: "query", hostname } to background SW
     c. Await response with matching LoginSuggestions
     d. If 0 matches → no-op (but track form for future re-scan)
     e. If 1 match → auto-fill (see below)
     f. If 2+ matches → show picker UI near form
```

**Auto-fill executor**:
```
For a single matching LoginSuggestion { id, title, match_rules }:
  1. Request fields: { action: "get_fields", id, fields: ["username", "password"] }
  2. Parse match_rules JSON (or use heuristic fallback if null)
  3. For each field (username, password):
     a. Try each selector in order → querySelector(selector)
     b. If match found → input.value = decryptedValue
     c. Dispatch new Event("input", { bubbles: true })
     d. Dispatch new Event("change", { bubbles: true })
     e. Break (first match wins)
     f. If no selector matched → heuristic fallback (first visible text input
        for username, first visible password input for password)
  4. Start 30s auto-clear timer: setTimeout(() => { username = null; password = null }, 30000)
```

**Picker UI** (when 2+ matches):
```
Create DOM element (positioned absolute near the login form):
  - Cyberpunk-themed dropdown (matches vault app style)
  - Lists each matching item's title as a clickable row
  - Click → fills credentials, removes picker
  - Click outside → removes picker (no fill)
  - Escape key → removes picker (no fill)
  - All text in Spanish (except item titles which respect stored language)
```

### 2.5 Popup

**HTML/CSS/JS structure**:
- Top bar: domain display (`window.location.hostname` of active tab)
- Status indicator: green dot + "Desbloqueado" or gray dot + "Vault bloqueado"
- Locked state: message "Vault bloqueado — abre la app de escritorio para desbloquear"
- Unlocked state: list of matching login items (title only, informational in Phase 1)
- Footer: version, settings link (opens vault app)

**Message flow**:
- Popup opens → queries background SW for current state (`{ action: "get_state" }`)
- Background SW responds with `{ state: "locked"|"unlocked"|..., hostname, matches: [...] }`
- Popup renders accordingly

### 2.6 Vault App UI (`src/screens/Editor.tsx` + `src/components/MatchRuleEditor.tsx`)

**MatchRuleEditor component** (`src/components/MatchRuleEditor.tsx`):
```
Props:
  - matchRules: MatchRules | null
  - onChange: (rules: MatchRules) => void

State:
  - localRules: MatchRules (parsed from props or empty default)

Renders:
  - Section header: "Reglas de autocompletado" (h3, collapsible)
  - For each vault field (username, password):
    - Field label ("Usuario", "Contraseña")
    - List of selectors for this field (reorderable via drag or up/down buttons)
    - "Agregar selector" button → shows inline form:
      - Kind dropdown: name | id | autocomplete | placeholder | type
      - Value text input
      - "Agregar" button
  - Each selector row: [kind badge] [value] [up] [down] [remove]
  - Validation errors shown inline in Spanish
```

**Editor integration** (in `Editor.tsx`):
- After the existing field rows (username, password, notes), when `category === "login"`:
  - Render `<MatchRuleEditor>` component
  - `matchRules` value stored in `values.match_rules` (JSON string)
  - On save, `match_rules` is included in the `fields` HashMap sent to `create_item`/`update_item`

**Authorization dialog** (new component `src/components/ExtensionAuthDialog.tsx`):
- Triggered by `vault://external-auth-request` event
- Shows: "¿Permitir que la extensión acceda a '{item_title}' en {hostname}?"
- PIN input (4-6 digits, masked)
- "Autorizar" / "Cancelar" buttons
- On success → calls `authorize_extension_domain(hostname, pin)`
- On failure → shows error, PIN input clears

---

## 3. Data Flow Diagrams

### 3.1 Auto-Fill Flow

```
PAGE LOAD                    CONTENT SCRIPT              BACKGROUND SW            NM HOST              TAURI APP
    │                             │                           │                      │                    │
    │ DOMContentLoaded             │                           │                      │                    │
    │ + MutationObserver           │                           │                      │                    │
    │────────────────────────────►│                           │                      │                    │
    │                             │ detect login form         │                      │                    │
    │                             │ extract hostname          │                      │                    │
    │                             │                           │                      │                    │
    │                             │ chrome.runtime.sendMessage│                      │                    │
    │                             │ {action:"query",          │                      │                    │
    │                             │  hostname:"github.com"}   │                      │                    │
    │                             │──────────────────────────►│                      │                    │
    │                             │                           │ connectNative()       │                    │
    │                             │                           │ port.postMessage(json)│                    │
    │                             │                           │─────────────────────►│                    │
    │                             │                           │                      │ stdin read          │
    │                             │                           │                      │ parse JSON          │
    │                             │                           │                      │ validate action     │
    │                             │                           │                      │───────────────────►│
    │                             │                           │                      │ BridgeRequest::     │
    │                             │                           │                      │ Query{hostname}     │
    │                             │                           │                      │                    │
    │                             │                           │                      │                    │ search_by_hostname()
    │                             │                           │                      │                    │ decrypt titles
    │                             │                           │                      │                    │ return [{id,title,
    │                             │                           │                      │                    │   match_rules}]
    │                             │                           │                      │◄───────────────────│
    │                             │                           │                      │ BridgeResponse::    │
    │                             │                           │                      │ QueryResult{items}  │
    │                             │                           │                      │                    │
    │                             │                           │ stdout write          │                    │
    │                             │                           │ JSON response         │                    │
    │                             │                           │◄─────────────────────│                    │
    │                             │                           │                      │                    │
    │                             │                           │ if 0 items → no-op    │                    │
    │                             │                           │ if 1 item → get_fields│                    │
    │                             │                           │─────────────────────►│                    │
    │                             │                           │                      │───────────────────►│
    │                             │                           │                      │ GetFields{id,       │
    │                             │                           │                      │  ["user","pass"]}   │
    │                             │                           │                      │                    │ decrypt username
    │                             │                           │                      │                    │ decrypt password
    │                             │                           │                      │                    │ check auth_tokens
    │                             │                           │                      │                    │ if not auth'd →
    │                             │                           │                      │                    │  emit auth event
    │                             │                           │                      │◄───────────────────│
    │                             │                           │                      │ FieldValues{        │
    │                             │                           │                      │  {user:"alice@..", │
    │                             │                           │                      │   pass:"s3cret"}}   │
    │                             │                           │◄─────────────────────│                      │
    │                             │                           │                      │                    │
    │                             │◄──────────────────────────│                      │                    │
    │                             │ chrome.tabs.sendMessage   │                      │                    │
    │                             │ {fields, match_rules}     │                      │                    │
    │                             │                           │                      │                    │
    │ apply match_rules or       │                           │                      │                    │
    │ heuristic to find inputs   │                           │                      │                    │
    │ input.value = "alice@..."  │                           │                      │                    │
    │ dispatch input/change events│                          │                      │                    │
    │ start 30s auto-clear timer │                           │                      │                    │
    │                             │                           │                      │                    │
```

### 3.2 PIN Authorization Flow

```
USER ACTION                 TAURI APP                 PIPE SERVER              VAULT APP UI
    │                           │                         │                        │
    │                           │ GetFields request       │                        │
    │                           │◄────────────────────────│                        │
    │                           │ check auth_tokens       │                        │
    │                           │ hostname not found      │                        │
    │                           │                         │                        │
    │                           │ emit vault://external-  │                        │
    │                           │ auth-request event      │                        │
    │                           │ {hostname, item_title}  │                        │
    │                           │─────────────────────────┼───────────────────────►│
    │                           │                         │                        │ show auth dialog
    │                           │                         │                        │ "¿Permitir acceso
    │                           │                         │                        │  a {title} en
    │                           │                         │                        │  {hostname}?"
    │ enter PIN                 │                         │                        │
    │───────────────────────────┼─────────────────────────┼───────────────────────►│
    │                           │                         │                        │
    │                           │ authorize_extension_    │                        │
    │                           │ domain(hostname, pin)   │                        │
    │                           │◄────────────────────────┼────────────────────────│
    │                           │                         │                        │
    │                           │ verify PIN against      │                        │
    │                           │ session.quick_wrap      │                        │
    │                           │ → valid                 │                        │
    │                           │ store (hostname, now)   │                        │
    │                           │ in auth_tokens map      │                        │
    │                           │                         │                        │
    │                           │ return AuthResult       │                        │
    │                           │ {authorized: true}      │                        │
    │                           │─────────────────────────┼───────────────────────►│
    │                           │                         │                        │ close dialog
    │                           │                         │                        │
    │                           │ proceed with GetFields  │                        │
    │                           │ decrypt credentials     │                        │
    │                           │ return FieldValues      │                        │
    │                           │────────────────────────►│                        │
```

### 3.3 NM Host Lifecycle

```
TAURI APP STATE              NM HOST PROCESS            PIPE SERVER              EXTENSION
    │                             │                         │                        │
    │ unlock_vault_inner()        │                         │                        │
    │ session = Some(AppSession)  │                         │                        │
    │                             │                         │                        │
    │ spawn_pipe_server()         │                         │                        │
    │─────────────────────────────┼────────────────────────►│                        │
    │                             │                         │ create named pipe      │
    │                             │                         │ \\.\pipe\vault-bridge  │
    │                             │                         │ ACL: current user SID  │
    │                             │                         │                        │
    │ spawn NM host               │                         │                        │
    │ Command::new_sidecar(       │                         │                        │
    │   "vault-nm-host")          │                         │                        │
    │   .arg("--token-path")      │                         │                        │
    │   .arg(token_path)          │                         │                        │
    │────────────────────────────►│                         │                        │
    │                             │ read token from disk    │                        │
    │                             │ connect to pipe         │                        │
    │                             │─────────────────────────┼───────────────────────►│
    │                             │ send handshake frame    │                        │
    │                             │ (magic + token)         │                        │
    │                             │                         │ verify token           │
    │                             │                         │ send 0x01 (accepted)   │
    │                             │◄────────────────────────│                        │
    │                             │                         │                        │
    │                             │ ready — stdio loop      │                        │
    │                             │                         │                        │────────►│
    │                             │                         │                        │ extension │
    │                             │                         │                        │ connects  │
    │                             │                         │                        │ NM port  │
    │                             │                         │                        │          │
    │ === LOCK EVENT ===          │                         │                        │
    │ lock_session(Full|Idle)     │                         │                        │
    │                             │                         │                        │
    │ shutdown_pipe_server()      │                         │                        │
    │─────────────────────────────┼────────────────────────►│                        │
    │                             │                         │ set shutdown flag      │
    │                             │                         │ close pipe handle      │
    │                             │                         │                        │
    │ kill NM host                │                         │                        │
    │ child.kill()                │                         │                        │
    │────────────────────────────►│                         │                        │
    │                             │ SIGKILL (Windows:       │                        │
    │                             │ TerminateProcess)       │                        │
    │                             │ (dies)                  │                        │
    │                             │                         │                        │────────►│
    │                             │                         │                        │ extension │
    │                             │                         │                        │ detects   │
    │                             │                         │                        │ NM port   │
    │                             │                         │                        │ disconnect│
    │                             │                         │                        │ → locked  │
    │                             │                         │                        │ state     │
    │                             │                         │                        │          │
    │ auth_tokens.clear()         │                         │                        │
    │ (already done in            │                         │                        │
    │  lock_session)              │                         │                        │
```

### 3.4 Match Rules CRUD

```
USER                  EDITOR UI                 commands.rs              db.rs                  SQLite
  │                       │                         │                       │                      │
  │ edit login item       │                         │                       │                      │
  │──────────────────────►│                         │                       │                      │
  │                       │ getItem(id)             │                       │                      │
  │                       │────────────────────────►│                       │                      │
  │                       │                         │ get_item_inner()      │                      │
  │                       │                         │──────────────────────►│                      │
  │                       │                         │                       │ decrypt all fields   │
  │                       │                         │                       │ (including           │
  │                       │                         │                       │  match_rules)        │
  │                       │                         │◄──────────────────────│                      │
  │                       │ ItemDetailDto           │                       │                      │
  │                       │ { fields: {             │                       │                      │
  │                       │    match_rules: "..." } │                       │                      │
  │                       │◄────────────────────────│                       │                      │
  │                       │                         │                       │                      │
  │                       │ parse match_rules JSON  │                       │                      │
  │                       │ render MatchRuleEditor  │                       │                      │
  │                       │                         │                       │                      │
  │ add/remove/reorder    │                         │                       │                      │
  │ selectors             │                         │                       │                      │
  │──────────────────────►│                         │                       │                      │
  │                       │ local state updated     │                       │                      │
  │                       │                         │                       │                      │
  │ click Save            │                         │                       │                      │
  │──────────────────────►│                         │                       │                      │
  │                       │ validate: selector kind │                       │                      │
  │                       │ must be valid, value    │                       │                      │
  │                       │ not empty               │                       │                      │
  │                       │ serialize to JSON       │                       │                      │
  │                       │                         │                       │                      │
  │                       │ updateItem(id, {        │                       │                      │
  │                       │   ...,                  │                       │                      │
  │                       │   match_rules: json })  │                       │                      │
  │                       │────────────────────────►│                       │                      │
  │                       │                         │ update_item_inner()   │                      │
  │                       │                         │──────────────────────►│                      │
  │                       │                         │                       │ crypto::seal(        │
  │                       │                         │                       │   dek,               │
  │                       │                         │                       │   match_rules_json,  │
  │                       │                         │                       │   aad="vault::field  │
  │                       │                         │                       │     ::<id>::match    │
  │                       │                         │                       │     _rules")         │
  │                       │                         │                       │─────────────────────►│
  │                       │                         │                       │ INSERT OR REPLACE    │
  │                       │                         │                       │ INTO item_fields     │
  │                       │                         │                       │◄─────────────────────│
  │                       │                         │◄──────────────────────│                      │
  │                       │◄────────────────────────│                       │                      │
  │                       │                         │                       │                      │
  │ navigate to List      │                         │                       │                      │
  │◄──────────────────────│                         │                       │                      │
```

---

## 4. Protocol Specifications

### 4.1 Stdio JSON Protocol (Extension ↔ NM Host)

**Format**: Chrome Native Messaging protocol — 4-byte native-endian (LE on Windows) length prefix followed by UTF-8 JSON message.

**Message types** (extension → NM host):

| Action | Fields | Description |
|--------|--------|-------------|
| `query` | `hostname: string` | Search logins by exact hostname |
| `get_fields` | `id: string`, `fields: string[]` | Decrypt specific fields for an item |
| `authorize` | `hostname: string`, `pin: string` | Authorize domain with quick-PIN |
| `ping` | (none) | Connectivity check / keepalive |

**Message types** (NM host → extension):

| Action | Fields | Description |
|--------|--------|-------------|
| `query_result` | `items: LoginSuggestion[]` | Matching items: `{id, title, match_rules}` |
| `get_fields_result` | `fields: Record<string, string>` | Decrypted field values |
| `auth_result` | `authorized: boolean` | Authorization outcome |
| `error` | `message: string` | Human-readable error (Spanish) |
| `pong` | (none) | Keepalive response |

**Error codes** (in `error.message`):
- `"Unknown action: <action>"` — unrecognized action
- `"Invalid message: <reason>"` — malformed JSON or missing required fields
- `"Message too large"` — length prefix exceeded 1 MB
- `"Pipe connection lost — vault may be locked"` — Tauri disconnected
- `"Vault locked"` — session not active
- `"PIN no configurado — configura un PIN rápido en la app"` — quick-PIN not set

**Example**:
```
Extension → NM host (hex):
  2D 00 00 00  ← 4-byte LE length = 45 bytes
  7B 22 61 63 ... ← {"action":"query","hostname":"github.com"}

NM host → Extension (hex):
  <4-byte LE length>
  {"action":"query_result","items":[{"id":"abc-123","title":"GitHub Personal","match_rules":null}]}
```

**Validation rules** (NM host side):
1. Length prefix ≤ 1,000,000 bytes (Chrome default limit)
2. Valid UTF-8
3. Valid JSON object
4. `action` field is present and is a string
5. Required fields per action are present

### 4.2 Named Pipe Borsh Protocol (NM Host ↔ Tauri)

**Transport**: `\\.\pipe\vault-bridge`, byte-mode, 4-byte LE length prefix per message.

**Handshake** (special, not a `BridgeRequest`):
```
NM Host → Tauri:
  Byte 0:     0x01 (magic — marks this as a handshake frame)
  Bytes 1-32: 32-byte token (read from nm_token.bin)

Tauri → NM Host:
  Byte 0:     0x01 (accepted) | 0x00 (rejected)
  (connection closed if rejected)
```

**BridgeRequest enum** (Borsh-serialized):
```rust
#[derive(BorshSerialize, BorshDeserialize)]
enum BridgeRequest {
    Query { hostname: String },
    GetFields { item_id: String, fields: Vec<String> },
    Authorize { hostname: String, pin: String },
    Ping,
}
```

**BridgeResponse enum** (Borsh-serialized):
```rust
#[derive(BorshSerialize, BorshDeserialize)]
enum BridgeResponse {
    QueryResult { items: Vec<LoginSuggestion> },
    FieldValues { fields: HashMap<String, String> },
    AuthResult { authorized: bool },
    Error { message: String },
    Pong,
}

#[derive(BorshSerialize, BorshDeserialize)]
struct LoginSuggestion {
    id: String,
    title: String,
    match_rules: Option<String>,  // decrypted JSON string or null
}
```

**Wire format** (example — `BridgeRequest::Query`):
```
[4-byte LE length] [Borsh-encoded BridgeRequest::Query { hostname: "github.com" }]
```

**Keepalive**: Either side may send `Ping` at any time. The receiver must respond with `Pong` within 5 seconds. If no response, the sender may close the connection and reconnect.

### 4.3 Extension Messaging (chrome.runtime)

**Content script → Background SW** (`chrome.runtime.sendMessage`):
```typescript
interface ContentToBackground {
  action: "query" | "get_fields" | "get_state" | "form_detected";
  hostname?: string;
  id?: string;
  fields?: string[];
}
```

**Background SW → Content script** (`chrome.tabs.sendMessage`):
```typescript
interface BackgroundToContent {
  action: "query_result" | "fill_credentials" | "state_changed" | "error";
  items?: LoginSuggestion[];
  fields?: Record<string, string>;
  match_rules?: string | null;
  state?: ExtensionState;
  message?: string;
}
```

**Popup → Background SW** (`chrome.runtime.sendMessage`):
```typescript
interface PopupToBackground {
  action: "get_state" | "select_item" | "dismiss";
  id?: string;
}
```

**Background SW → NM Host** (`port.postMessage`):
- Same JSON protocol as stdio (Section 4.1), but without length prefix — Chrome's `postMessage` handles framing automatically. The NM host adds/removes the 4-byte length prefix on its stdin/stdout.

**Port lifecycle**:
- Background SW opens NM port on first `query` message from content script.
- Port is stored in SW global scope (not `chrome.storage` — it's a live object).
- On port disconnect → SW sets `state = "locked"`, broadcasts to all content scripts and popup.
- SW attempts reconnect every 5 seconds while in "locked" state.
- SW queues messages sent while disconnected; flushes on reconnect.

---

## 5. Security Design

### 5.1 Token Generation, Storage, and Verification

**Generation** (first run or on-demand):
```rust
// In Tauri setup or when nm_token.bin is missing:
let mut token = [0u8; 32];
OsRng.fill_bytes(&mut token);
std::fs::write(vault_dir.join("nm_token.bin"), &token)?;
```

**Storage**: `vault_dir/nm_token.bin` — plain file, permissions inherited from vault dir (user's app data, typically `%APPDATA%\com.vault.app\`). The token is NOT a secret in the cryptographic sense — it's a shared secret that proves the connecting process is the legitimate NM host binary. A local attacker with file read access can read it, but they ALSO need pipe access and an unlocked vault.

**Verification** (pipe server handshake):
```rust
let expected = std::fs::read(vault_dir.join("nm_token.bin"))?;
if handshake_token != expected.as_slice() {
    log::warn!("pipe connection rejected: invalid token");
    return Err(());
}
```

### 5.2 Pipe ACL Configuration (Windows Security Descriptor)

The pipe is created with a security descriptor that grants `GENERIC_READ | GENERIC_WRITE` only to the current user SID. This is enforced by the Windows kernel — other users on the same machine (including `LOCAL SERVICE`, `NETWORK SERVICE`) cannot connect.

```rust
// Conceptual — actual implementation uses winapi or windows-sys crate
let sd = SecurityDescriptor::new_allow_current_user();
let sa = SECURITY_ATTRIBUTES {
    lpSecurityDescriptor: sd.as_ptr(),
    bInheritHandle: false,
};
CreateNamedPipeA(
    "\\\\.\\pipe\\vault-bridge",
    PIPE_ACCESS_DUPLEX,
    PIPE_TYPE_BYTE | PIPE_READMODE_BYTE,
    1,  // max instances
    ...
    &sa,
);
```

### 5.3 Credential Lifecycle in Extension Memory

```
Timeline:
  t=0    : Fill credentials into DOM inputs
           Store username/password in content script variables
  t=0..30: Variables are accessible for potential re-fill or picker re-selection
  t=30   : setTimeout fires → set username = null; password = null
           (DOM input values UNCHANGED — user can still submit)

Additional cleanup triggers:
  - Tab close: content script unloads → variables garbage collected
  - Navigation: content script re-injects → old variables lost
  - Vault lock: background SW sends "state_changed: locked" → 
                content script sets variables to null immediately
```

**Memory protection**:
- JavaScript string immutability means we can't zeroize in the traditional sense. Setting to `null` releases the reference, and the string becomes eligible for garbage collection. This is the best we can do in JS.
- Credentials are never stored in `chrome.storage` or `localStorage`.
- Credentials are never logged to console (no `console.log(password)`).

### 5.4 NM Host Binary Integrity

**Threat**: A malicious binary replaces `vault-nm-host.exe` in the install directory and connects to the pipe.

**Mitigation**:
1. **Code signing**: The NM host binary is signed with the same Authenticode certificate as the main Tauri app. Windows SmartScreen validates the signature before execution.
2. **Token-based pipe auth** (Section 5.1): Even if a malicious binary replaces the NM host, it still needs the `nm_token.bin` file. If the attacker can replace both the binary AND read the token file, they are already running code as the user — at that privilege level, they can read the vault process memory directly.
3. **Binary path**: The NM host binary lives in the Tauri install directory (typically `%LOCALAPPDATA%\Programs\Vault\`). This directory is protected from modification by non-admin users on properly configured Windows systems.

**Accepted residual risk**: If an attacker has write access to the install directory AND read access to the vault data directory, and the vault is unlocked, they can build a malicious NM host that exfiltrates decrypted credentials. This is equivalent to the attacker having the ability to read the vault process memory — a threat we accept as out of scope for a local-first password manager.

### 5.5 Attack Surface Analysis

| Component | Attack Surface | Risk | Mitigation |
|-----------|---------------|------|------------|
| **NM Host stdin** | Malicious extension (or compromised browser) sends crafted JSON | Medium | Validate action, length limit 1 MB, reject unknown actions. JSON parse errors → error response, don't crash. |
| **NM Host pipe client** | Malicious local process impersonates NM host | Medium | Token auth (Section 5.1). Without the token, pipe connection is rejected. |
| **Pipe server** | Malware reads credential plaintext from pipe traffic | High | ACL restricted to current user SID. Pipe is not accessible over network. Token auth on every connection. Short-lived sessions (kill on lock). ACCEPTED RISK — same threat model as Bitwarden/1Password. |
| **Extension memory** | Malicious webpage reads credential values from content script variables | Medium | Credentials are in content script's isolated world (not accessible to page JS). 30s auto-clear limits exposure window. Content script is injected at `document_idle` with `world: "ISOLATED"`. |
| **Extension popup** | Clickjacking or UI redress | Low | Popup is a separate browser window, not part of the page DOM. Cannot be iframed. |
| **NM host binary** | Binary replacement on disk | Low | Code-signed. Install directory is admin-writable only. Token auth provides defense in depth. |
| **Registry keys** | Malware modifies NM host manifest path to point to malicious binary | Low | HKCU is user-writable, but the manifest path must point to a signed binary in the install dir. If malware can write to registry, it can also do worse things. |

---

## 6. Data Model Changes

### 6.1 `LoginItem` — New `match_rules` Field

The Login item type gains an optional encrypted field `match_rules`. This is a JSON string stored as a per-field ciphertext in `item_fields` (name = `"match_rules"`), encrypted identically to `username`, `password`, and `notes`.

**Storage**: `item_fields` row: `(item_id, "match_rules", seal(dek, json_bytes, aad), field_order)`.

**Serialization format** (encrypted JSON string, decrypted by Tauri before sending to frontend):
```json
{
  "username": {
    "selectors": [
      {"kind": "name", "value": "email"},
      {"kind": "id", "value": "login_field"}
    ]
  },
  "password": {
    "selectors": [
      {"kind": "autocomplete", "value": "current-password"},
      {"kind": "type", "value": "password"}
    ]
  }
}
```

**Nullable**: If `match_rules` is absent or `null`, the extension uses heuristic fallback.

**Export/Import**: Included in `list_all_items_raw()` → exported as raw ciphertext. Imported back via `import_item_raw()`. Legacy `.vault` files without `match_rules` import with `null`.

### 6.2 `VaultState` — New Extension Fields

```rust
pub struct VaultState {
    // ... existing fields ...
    
    /// Named pipe server handle. None when vault is locked.
    pub pipe_server: Option<PipeServerHandle>,
    
    /// Per-hostname authorization tokens. Key = hostname, Value = expiry Instant.
    /// Cleared on every lock event (idle or full).
    pub auth_tokens: HashMap<String, Instant>,
    
    /// Handle to the spawned NM host child process. Killed on lock.
    pub nm_host_child: Option<std::process::Child>,
}
```

`PipeServerHandle` is a new struct:
```rust
pub struct PipeServerHandle {
    /// Signals the accept loop to stop.
    pub shutdown: Arc<AtomicBool>,
    /// Join handle for the accept-loop thread.
    pub thread: Option<std::thread::JoinHandle<()>>,
}
```

### 6.3 `AppSession` — No Changes

The DEK and quick-wrap stay exactly as they are. No new fields are needed in `AppSession`. Extension state lives in `VaultState`, not `AppSession`.

### 6.4 New DTO Types

**Rust (in `commands.rs` or new `bridge.rs`)**:
```rust
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LoginSuggestion {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,  // decrypted JSON or null
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MatchRules {
    pub username: Option<FieldSelectors>,
    pub password: Option<FieldSelectors>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FieldSelectors {
    pub selectors: Vec<SelectorRule>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SelectorRule {
    pub kind: String,   // "name" | "id" | "autocomplete" | "placeholder" | "type"
    pub value: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ExternalAuthRequest {
    pub hostname: String,
    pub item_title: String,
}
```

**TypeScript (in `src/types.ts`)**:
```typescript
export interface LoginSuggestion {
  id: string;
  title: string;
  match_rules: string | null;
}

export interface MatchRules {
  username?: FieldSelectors;
  password?: FieldSelectors;
}

export interface FieldSelectors {
  selectors: SelectorRule[];
}

export interface SelectorRule {
  kind: "name" | "id" | "autocomplete" | "placeholder" | "type";
  value: string;
}

export interface ExternalAuthRequest {
  hostname: string;
  item_title: string;
}
```

### 6.5 `search_by_hostname` DB Query

New function in `db.rs`:
```rust
/// Search login items by exact hostname match against the decrypted `url` field.
/// Returns matching items with decrypted titles and match_rules.
pub fn search_by_hostname(
    conn: &Connection,
    dek: &[u8],
    hostname: &str,
) -> Result<Vec<LoginSuggestion>, DbError> {
    // List all login items, decrypt url field, extract hostname, compare.
    // Performance note: O(n) scan. For vaults with < 1000 items this is fine.
    // If vaults grow larger, we can add a plaintext hostname index in a future phase.
    let items = list_items(conn, dek, CATEGORY_LOGIN)?;
    let mut results = Vec::new();
    for item in items {
        let url = decrypt_field(conn, dek, &item.id, "url")?;
        if extract_hostname(&url) == hostname {
            let match_rules = decrypt_field(conn, dek, &item.id, "match_rules").ok();
            results.push(LoginSuggestion {
                id: item.id,
                title: item.title,
                match_rules,
            });
        }
    }
    Ok(results)
}

fn extract_hostname(url: &str) -> &str {
    // Remove protocol, path, query, port — keep only hostname.
    // Simple implementation for Phase 1.
    let s = url
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    s.split('/').next().unwrap_or(s)
        .split(':').next().unwrap_or(s)
}
```

---

## 7. TDD Test Plan

### Per-Slice TDD-First-Failing-Test List

**Slice A (NM host scaffolding)**:
1. **RED** → `test_stdin_reads_valid_json_and_forwards_to_pipe` — mock stdin with `{"action":"query","hostname":"example.com"}`, assert pipe write called with `BridgeRequest::Query`
2. **RED** → `test_rejects_unknown_action` — stdin `{"action":"bad"}`, assert error JSON written to stdout
3. **RED** → `test_rejects_oversized_message` — length prefix > 1MB, assert error, connection closed
4. **RED** → `test_reads_4byte_le_length_prefix_correctly` — verify endianness and byte parsing

**Slice B (Pipe server + auth tokens)**:
1. **RED** → `test_pipe_handshake_valid_token_accepted` — spawn mock pipe client, send valid token, assert connection accepted
2. **RED** → `test_pipe_handshake_invalid_token_rejected` — send wrong token, assert connection closed
3. **RED** → `test_auth_tokens_cleared_on_lock` — add entries to auth_tokens, call lock_session, assert empty
4. **RED** → `test_pipe_server_starts_on_unlock` — setup vault, unlock, assert pipe server handle is Some
5. **RED** → `test_pipe_server_shuts_down_on_lock` — unlock, lock, assert pipe server handle is None

**Slice C (match_rules field + Editor UI)**:
1. **RED** (Rust) → `test_create_login_with_match_rules` — create_item with match_rules field, get_item, assert match_rules decrypted correctly
2. **RED** (Rust) → `test_login_without_match_rules_is_null` — create_item without match_rules, get_item, assert match_rules is null
3. **RED** (Vitest) → `test_MatchRuleEditor_renders_selectors` — render component with match_rules, assert selector rows displayed
4. **RED** (Vitest) → `test_MatchRuleEditor_add_selector` — click "Agregar", fill kind+value, assert selector added to list
5. **RED** (Vitest) → `test_MatchRuleEditor_remove_selector` — render with 2 selectors, click remove on first, assert only second remains
6. **RED** (Vitest) → `test_MatchRuleEditor_validation_rejects_invalid_kind` — enter kind "css", try save, assert error shown

**Slice D (search_by_hostname + Tauri commands)**:
1. **RED** (Rust) → `test_search_by_hostname_exact_match` — create login item with url "https://github.com", search "github.com", assert found
2. **RED** (Rust) → `test_search_by_hostname_no_match_different_domain` — create login with url "https://github.com", search "gitlab.com", assert empty
3. **RED** (Rust) → `test_search_by_hostname_ignores_port_and_path` — create login with url "http://localhost:8080/admin", search "localhost", assert found

**Slice E (Browser extension scaffolding)**:
1. **RED** (Vitest) → `test_manifest_json_valid_mv3` — parse manifest.json, assert manifest_version: 3, required permissions present
2. **RED** (Vitest) → `test_popup_renders_locked_state` — mock background SW response state="locked", render popup, assert "Vault bloqueado" visible
3. **RED** (Vitest) → `test_popup_renders_matching_items` — mock state="unlocked", matches=[...], render popup, assert item titles shown
4. **RED** (Vitest) → `test_background_sw_state_machine_transitions` — start locked, simulate NM connect, assert state → unlocked

**Slice F (Field matching engine + auto-fill)**:
1. **RED** (Vitest) → `test_field_matcher_name_selector` — mock DOM with `<input name="email">`, apply selector `{kind:"name", value:"email"}`, assert element found
2. **RED** (Vitest) → `test_field_matcher_autocomplete_selector` — mock DOM with `<input autocomplete="current-password" type="password">`, apply selector, assert found
3. **RED** (Vitest) → `test_field_matcher_placeholder_contains_match` — mock DOM with `<input placeholder="Email address">`, selector `{kind:"placeholder", value:"email"}`, assert found
4. **RED** (Vitest) → `test_field_matcher_first_match_wins` — two matching elements, assert only first is returned
5. **RED** (Vitest) → `test_heuristic_fallback_skips_hidden_inputs` — mock DOM with hidden input + text input + password input, assert hidden skipped
6. **RED** (Vitest) → `test_content_script_dispatches_input_and_change_events` — mock element, call fill, assert events dispatched

**Slice G (PIN-per-domain authorization)**:
1. **RED** (Rust) → `test_authorize_domain_with_valid_pin` — setup vault with quick-PIN, call authorize_extension_domain, assert auth_tokens has entry
2. **RED** (Rust) → `test_authorize_domain_with_wrong_pin` — call with wrong PIN, assert auth_tokens empty, assert rate-limit incremented
3. **RED** (Vitest) → `test_auth_dialog_shows_on_event` — emit vault://external-auth-request, assert dialog rendered with hostname and item_title
4. **RED** (Vitest) → `test_auth_dialog_submits_pin_and_closes` — render dialog, enter PIN, click "Autorizar", assert command called

**Slice H (Integration + E2E)**:
1. **RED** (Playwright) → `test_full_autofill_flow_with_mock_nm_host` — load extension, navigate to test page with login form, mock NM host responds, assert inputs filled
2. **RED** (Playwright) → `test_multi_match_shows_picker` — mock 2 matches, assert picker rendered with both titles
3. **RED** (Playwright) → `test_lock_kills_nm_host` — unlock vault, lock vault, assert NM host process no longer running

### Test Infrastructure

**Rust tests** (`cargo test` from `src-tauri/`):
- Pipe server tests: use `interprocess` to create mock client, connect to test pipe. Mock DEK with `[0x42; 32]`.
- NM host tests: spawn binary with piped stdin/stdout, test end-to-end message round-trip.
- Match rules tests: use existing patterns from `commands.rs` tests (TestDir, TestClipboard, fast_params).
- Auth token tests: exercise `VaultState.auth_tokens` directly.

**Vitest tests** (`npm test` from repo root):
- MatchRuleEditor: render with React Testing Library, assert DOM, fire events.
- Field matcher: use `jsdom` to create DOM elements, call matcher functions directly.
- Extension message routing: mock `chrome.runtime.sendMessage`, `chrome.tabs.sendMessage`, test SW logic.
- Popup: render HTML, mock `chrome.runtime.sendMessage` responses, assert rendered content.
- Content script: create mock DOM in jsdom, call form detection, verify queries sent.

**Playwright E2E tests**:
- Chrome launched with `--load-extension=<path>` flag.
- Mock NM host: a simple script that reads/writes the stdio protocol, simulating Tauri responses.
- Test page: local HTML with login forms (standard, SPA-style, multi-account).
- Assertions: check input values after fill, check picker visibility, check popup content.

---

## 8. Implementation Slices

### Slice A: NM Host Binary Scaffolding

**Dependencies**: None (standalone binary)  
**Estimated changed lines**: ~400  
**Specs covered**: `native-messaging` (NM Host Binary, stdio JSON Protocol, Error Handling)

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/native-host/Cargo.toml` | Create | Minimal deps: serde, serde_json, borsh, rand (no crypto) |
| `src-tauri/native-host/src/main.rs` | Create | Entry point: read token, connect pipe, stdio loop |
| `src-tauri/native-host/src/protocol.rs` | Create | JSON message types, 4-byte LE framing, validation |
| `src-tauri/native-host/src/bridge.rs` | Create | Borsh BridgeRequest/BridgeResponse, pipe client (stub initially) |
| `src-tauri/native-host/src/error.rs` | Create | Error types, JSON error response formatting |
| `src-tauri/Cargo.toml` | Modify | Add `native-host` to workspace members |
| `src-tauri/tauri.conf.json` | Modify | Add `"externalBin": ["native-host/target/release/vault-nm-host.exe"]` to bundle |

**TDD entry point**: `test_stdin_reads_valid_json_and_forwards_to_pipe` (RED first)

### Slice B: Pipe Server in Tauri App + Auth Token Map

**Dependencies**: Slice A (NM host needs pipe to connect to)  
**Estimated changed lines**: ~500  
**Specs covered**: `native-messaging` (Pipe Handshake, Pipe ACL, NM Host Lifecycle), `vault-session` (Extension-Aware Session, Authorization Event)

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/src/pipe_server.rs` | Create | Named pipe server: create, accept, handshake, request dispatch |
| `src-tauri/src/session.rs` | Modify | `VaultState`: add `pipe_server`, `auth_tokens`, `nm_host_child` fields |
| `src-tauri/src/lib.rs` | Modify | `lock_session` → kill NM host + shutdown pipe. `unlock_vault_inner` → spawn pipe server + NM host. New event `EVENT_EXTERNAL_AUTH_REQUEST`. |
| `src-tauri/src/commands.rs` | Modify | New `authorize_extension_domain_inner()`, pipe server lifecycle helpers |
| `src-tauri/Cargo.toml` | Modify | Add `interprocess` (or `winapi`) for named pipe |

**TDD entry point**: `test_pipe_handshake_valid_token_accepted` (RED first)

### Slice C: Login Item match_rules Field + Editor UI

**Dependencies**: None (changes to existing item model + new UI component)  
**Estimated changed lines**: ~600  
**Specs covered**: `item-management` (Match Rules Field, Export/Import), `field-matching` (Match Rules Data Model, Selector Kinds, Match Rules Editor, Validation)

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/src/db.rs` | Modify | `create_item`/`update_item`/`get_item` already handle any field name — no code changes needed |
| `src-tauri/src/commands.rs` | Modify | `get_item_inner` already decrypts all fields; `update_item_inner` already encrypts all fields |
| `src/components/MatchRuleEditor.tsx` | Create | Component: add/remove/reorder selectors, validation, Spanish labels |
| `src/screens/Editor.tsx` | Modify | When `category === "login"`, render `<MatchRuleEditor>` below existing fields |
| `src/strings.ts` | Modify | New Spanish strings: "Reglas de autocompletado", field labels, validation messages |
| `src/types.ts` | Modify | New types: `MatchRules`, `FieldSelectors`, `SelectorRule` |

**TDD entry point**: `test_create_login_with_match_rules` (Rust RED) + `test_MatchRuleEditor_renders_selectors` (Vitest RED)

### Slice D: search_by_hostname DB Query + Tauri Commands

**Dependencies**: Slice C (match_rules field must exist on login items)  
**Estimated changed lines**: ~300  
**Specs covered**: `autofill` (Domain Matching), `native-messaging` (Named Pipe Protocol — Query handling)

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/src/db.rs` | Modify | New `search_by_hostname()`: scan login items, decrypt url, extract hostname, exact match |
| `src-tauri/src/commands.rs` | Modify | New `search_logins_by_hostname_inner()`, `get_login_fields_inner()` commands |
| `src-tauri/src/lib.rs` | Modify | New `#[tauri::command]` wrappers for search commands, register in `invoke_handler` |
| `src-tauri/src/pipe_server.rs` | Modify | Wire `BridgeRequest::Query` → `search_by_hostname`, `BridgeRequest::GetFields` → field decryption |
| `src/lib/tauri.ts` | Modify | New wrappers: `searchLoginsByHostname()`, `getLoginFields()` |

**TDD entry point**: `test_search_by_hostname_exact_match` (RED first)

### Slice E: Browser Extension Scaffolding

**Dependencies**: Slice A (NM host binary must exist for Native Messaging to connect)  
**Estimated changed lines**: ~500  
**Specs covered**: `browser-extension` (Manifest V3, Content Script Injection, Background SW, Popup UI, State Management, Spanish UI, Cross-Browser, Install/Update)

| File | Action | Description |
|------|--------|-------------|
| `extension/manifest.json` | Create | MV3 manifest: permissions, background SW, content script, popup, `_locales` |
| `extension/background/service-worker.js` | Create | NM port lifecycle, message routing, state machine, auth token cache |
| `extension/content/content-script.js` | Create | Form detection stub (MutationObserver setup, hostname extraction) |
| `extension/popup/popup.html` | Create | Toolbar popup HTML (Spanish: domain, state, matching items) |
| `extension/popup/popup.js` | Create | Popup logic: query background SW, render items, lock-state display |
| `extension/popup/popup.css` | Create | Cyberpunk-themed styles matching vault app |
| `extension/lib/messages.js` | Create | JSON protocol types, serialization helpers |
| `extension/lib/state-machine.js` | Create | Extension state: locked → unlocked → authorized → filling |
| `extension/_locales/es/messages.json` | Create | Spanish i18n strings for all extension UI |

**TDD entry point**: `test_manifest_json_valid_mv3` (Vitest RED)

### Slice F: Content Script Field Matching Engine + Auto-Fill Executor

**Dependencies**: Slice C (match_rules format defined), Slice D (search queries work), Slice E (content script scaffold)  
**Estimated changed lines**: ~400  
**Specs covered**: `field-matching` (Selector Kinds and Priority, Heuristic Fallback), `autofill` (Form Detection, Single-Match Auto-Fill, Multi-Match Picker, No-Op, Credential Auto-Clear)

| File | Action | Description |
|------|--------|-------------|
| `extension/content/field-matcher.js` | Create | Selector engine: resolve each kind → `querySelector`, first-match-wins, heuristic fallback |
| `extension/content/content-script.js` | Modify | Full implementation: form detection, query → response → fill, picker UI, event dispatch, 30s timer |
| `extension/background/service-worker.js` | Modify | Handle `get_fields` message forwarding, credential routing to correct tab |

**TDD entry point**: `test_field_matcher_name_selector` (Vitest RED)

### Slice G: PIN-per-Domain Authorization Flow

**Dependencies**: Slice B (auth tokens map exists), Slice D (GetFields triggers auth check), Slice F (content script receives auth results)  
**Estimated changed lines**: ~300  
**Specs covered**: `autofill` (PIN-per-Domain Authorization, Vault-Locked State Handling), `vault-session` (Extension Authorization Event, Re-Authorization After Lock)

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/src/pipe_server.rs` | Modify | Before GetFields: check auth_tokens, if missing → emit event, await auth |
| `src-tauri/src/lib.rs` | Modify | New event listener path: `vault://external-auth-request` |
| `src/components/ExtensionAuthDialog.tsx` | Create | PIN authorization dialog: hostname, item_title, PIN input, Spanish labels |
| `src/screens/App.tsx` (or main layout) | Modify | Listen for `vault://external-auth-request`, render `ExtensionAuthDialog` |
| `src/store/session.ts` | Modify | New action: `handleExternalAuthRequest` |
| `extension/content/content-script.js` | Modify | Handle auth-required response, show "Autorización requerida" indicator |
| `extension/background/service-worker.js` | Modify | Queue GetFields requests while awaiting auth |

**TDD entry point**: `test_authorize_domain_with_valid_pin` (Rust RED)

### Slice H: Integration + E2E Tests + Installer Registry Hook

**Dependencies**: All previous slices  
**Estimated changed lines**: ~500  
**Specs covered**: `native-messaging` (Windows Registry Registration), Cross-cutting integration scenarios

| File | Action | Description |
|------|--------|-------------|
| `tests/e2e/extension.spec.ts` | Create | Playwright E2E: full auto-fill flow, multi-match picker, lock/unlock transitions |
| `tests/e2e/mock-nm-host.js` | Create | Mock NM host: responds to stdio protocol with canned Tauri responses |
| `tests/e2e/test-page.html` | Create | Test page with login forms (standard, SPA, multi-account) |
| `src-tauri/tauri.conf.json` | Modify | NSIS/MSI post-install script for registry key registration |
| `scripts/register-nm-host.ps1` | Create | PowerShell script: write Chrome + Firefox registry keys, create NM manifest |
| `scripts/unregister-nm-host.ps1` | Create | PowerShell script: remove registry keys, delete manifest |

**TDD entry point**: `test_full_autofill_flow_with_mock_nm_host` (Playwright RED)

### Slice Estimates Summary

| Slice | Est. Lines | Specs Covered | Key Risk |
|-------|-----------|---------------|----------|
| A: NM Host | 400 | native-messaging (3 reqs) | Pipe crate selection (interprocess vs winapi) |
| B: Pipe Server | 500 | native-messaging (2 reqs), vault-session (2 reqs) | Windows ACL configuration |
| C: Match Rules + Editor | 600 | item-management (2 reqs), field-matching (4 reqs) | Editor UI complexity, validation edge cases |
| D: DB Query | 300 | autofill (1 req), native-messaging (1 req) | O(n) scan performance with large vaults |
| E: Extension Scaffold | 500 | browser-extension (7 reqs) | Cross-browser compatibility testing |
| F: Field Matching | 400 | field-matching (2 reqs), autofill (5 reqs) | Selector engine correctness on real sites |
| G: PIN Auth | 300 | autofill (2 reqs), vault-session (1 req) | Event timing: auth dialog must block GetFields |
| H: Integration + E2E | 500 | native-messaging (1 req), cross-cutting | Mock NM host fidelity, Playwright setup |
| **Total** | **~3500** | **30 requirements, 79 scenarios** | |

---

## 9. Rollback & Feature Flag

### Feature Flag

The extension feature is controlled by a runtime flag in the Tauri app, not a compile-time feature gate. This allows disabling the extension without rebuilding.

**Implementation**:

1. **Config key**: `vault_meta` key `extension_enabled` (i64, 0 or 1). Default: `1` (enabled) for new installs.
2. **Tauri config**: NOT in `tauri.conf.json` — that requires a rebuild. Use the vault's own `vault_meta` key-value store.
3. **Runtime check**: Before spawning the pipe server or NM host:
   ```rust
   let enabled = meta_get_i64(conn, "extension_enabled")?.unwrap_or(1) != 0;
   if !enabled {
       // Skip pipe server startup, don't spawn NM host
       log::info!("browser extension feature disabled");
       return Ok(());
   }
   ```
4. **Settings UI**: A toggle in the vault Settings screen: "Extensión de navegador" (enabled/disabled). Calls `set_session_config` with a new optional field `extension_enabled`.
5. **Effect when disabled**:
   - Pipe server is not started on unlock.
   - NM host is not spawned.
   - Extension shows "Vault bloqueado" (NM host not found → same as locked state).
   - No registry keys are affected — they can remain.
   - Existing match_rules data is untouched (just not used).

### Rollback Procedure

1. **Disable at runtime**: User unchecks "Extensión de navegador" in Settings → pipe server not started, extension inert.
2. **Disable via config**: Close vault, edit `active.db` directly: `DELETE FROM vault_meta WHERE key = 'extension_enabled'; INSERT INTO vault_meta VALUES ('extension_enabled', 0);`
3. **Uninstall extension**: Standard browser extension removal. NM host binary remains on disk but never spawned.
4. **Remove registry keys**: Run `scripts/unregister-nm-host.ps1` or manually delete `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app` and Firefox equivalent.
5. **Data integrity**: Match rules are encrypted fields on Login items. Older vault versions that don't understand `match_rules` simply ignore the field (it's stored as ciphertext in `item_fields`, which they won't decrypt). No data corruption.

### Verification

```rust
#[test]
fn test_extension_disabled_flag_prevents_pipe_server_startup() {
    let mut state = setup_vault_and_unlock();
    // Set extension_enabled = 0
    let conn = state.conn.as_ref().unwrap();
    db::meta_put_i64(conn, "extension_enabled", 0).unwrap();
    
    // Re-lock and re-unlock — pipe server should not start
    lock_session(&mut state, LockSessionKind::Full).unwrap();
    unlock_vault_inner(&mut state, "password", None).unwrap();
    
    assert!(state.pipe_server.is_none(), "pipe server should not start when extension disabled");
}
```

---

## Checklist

- [ ] All 6 ADRs documented with Context, Decision, Alternatives, Consequences
- [ ] Component architecture defined for all 6 components
- [ ] 4 data flow diagrams (auto-fill, PIN auth, NM host lifecycle, match rules CRUD)
- [ ] 3 protocol specs (stdio JSON, named pipe Borsh, extension messaging)
- [ ] Security design: token auth, pipe ACL, credential lifecycle, binary integrity, attack surface analysis
- [ ] Data model changes: VaultState, LoginSuggestion, MatchRules, SelectorRule, search_by_hostname
- [ ] TDD test plan: 28+ named RED tests across 8 slices
- [ ] 8 implementation slices with file lists, line estimates, and spec coverage
- [ ] Rollback plan: feature flag via vault_meta, disable procedure, data integrity guarantee
- [ ] All UI strings noted as Spanish where applicable
- [ ] All cross-references to spec requirements consistent with INDEX.md

## Open Questions

- [x] **Pipe crate selection**: `interprocess` v2.x vs `winapi` — resolved: use `interprocess` for cross-platform future-proofing. If v2.x API is unstable, fall back to `winapi` + conditional compilation.
- [ ] **Extension ID for `allowed_origins`**: The Chrome Web Store and Firefox AMO extension IDs are NOT known at design time. The NM host manifest's `allowed_origins` / `allowed_extensions` must be updated post-publishing. For development, use a temporary unpacked extension ID.
- [ ] **NSIS/MSI post-install script**: The exact mechanism for running a PowerShell script from the Tauri NSIS/MSI installer needs verification. Tauri's `bundle.windows.wix` supports custom actions; NSIS supports `ExecShell`. If neither works, document manual registration as fallback.
- [ ] **Playwright `--load-extension` flag**: This flag works in Chromium. Firefox requires `--start-debugger-server` and a different setup. Accept Chromium-only E2E for Phase 1; Firefox can be tested manually.
- [ ] **Code signing for NM host**: The NM host binary should be signed with the same certificate as the Tauri app. This requires the code-signing certificate to be available in the Tauri build pipeline. If unavailable for Phase 1, sign later — the binary is still valid unsigned (Windows SmartScreen will warn, but the app already has this for the main binary).

## Next Step

Ready for `sdd-tasks` — break each slice into granular implementation tasks.
