# Tasks: Vault Browser Extension

> **Change**: `vault-browser-extension`
> **Total estimated lines**: ~3,500 across 8 slices
> **Requirements**: 30 requirements, 79 scenarios across 6 specs
> **TDD**: Strict — every task starts with a named RED test, implements to GREEN, then refactors
> **Stack**: Tauri 2.x + Rust, React 19.1 + TypeScript 5.8, Vitest 2.1.9 + jsdom
> **UI Language**: Spanish (extension + vault app)

---

## Coverage Map

| Spec | Requirement | Task(s) |
|------|-------------|---------|
| `browser-extension` | Manifest V3 Compliance | E.1 |
| `browser-extension` | Content Script Injection | E.5, F.2 |
| `browser-extension` | Background Service Worker | E.4 |
| `browser-extension` | Extension Popup UI | E.6 |
| `browser-extension` | Extension State Management | E.3, E.4 |
| `browser-extension` | Cross-Browser Compatibility | E.1 |
| `browser-extension` | Extension Installation and Update | E.1, H.5 |
| `browser-extension` | Spanish Language UI | E.6 |
| `native-messaging` | NM Host Binary as Tauri Sidecar | A.1 |
| `native-messaging` | NM Host Lifecycle | B.6 |
| `native-messaging` | NM Host stdio JSON Protocol | A.2, A.3, A.4 |
| `native-messaging` | Named Pipe Protocol (Borsh) | A.5, B.4, D.3 |
| `native-messaging` | Pipe Handshake and Token Authentication | B.1, B.2, B.3 |
| `native-messaging` | Pipe ACL and Security | B.2 |
| `native-messaging` | Windows Registry Key Registration | H.5, H.6 |
| `native-messaging` | NM Host Error Handling | A.6 |
| `field-matching` | Match Rules Data Model | C.1, C.2 |
| `field-matching` | Selector Kinds and Priority | F.1 |
| `field-matching` | Match Rules Editor in Vault App | C.4, C.5, C.6 |
| `field-matching` | Heuristic Fallback | F.1 |
| `field-matching` | Match Rule Validation | C.5 |
| `autofill` | Login Form Detection | F.2 |
| `autofill` | Domain Matching | D.1, F.3 |
| `autofill` | Single-Match Auto-Fill | F.4 |
| `autofill` | Multi-Match Picker | F.6 |
| `autofill` | No-Op When Zero Matches | F.4 |
| `autofill` | Credential Auto-Clear After 30 Seconds | F.5 |
| `autofill` | PIN-per-Domain Authorization | G.1-G.5 |
| `autofill` | Vault-Locked State Handling | F.6, E.4 |
| `item-management` | Login Item Match Rules Field | C.2 |
| `item-management` | Match Rules Survive Export/Import | C.2 |
| `vault-session` | Extension-Aware Session State | B.5, B.6 |
| `vault-session` | Extension Authorization Event | G.3 |
| `vault-session` | Extension Re-Authorization After Lock | G.1 |
| `vault-session` | [MODIFIED] Session-State Clearing on Lock | B.6 |

---

## Critical Sequence Flags

| Flag | Task Pair | Reason |
|------|-----------|--------|
| **MUST-BEFORE** | A → B | NM host must exist before pipe server can accept connections. B.4 (Borsh dispatch) requires A.5 (BridgeRequest types). |
| **MUST-BEFORE** | B → D | Pipe server must exist before `GetFields`/`Query` dispatch can be wired. D.3 depends on B.4. |
| **MUST-BEFORE** | C → D | `match_rules` field must exist on Login items before `search_by_hostname` decrypts it. |
| **MUST-BEFORE** | C → F | `match_rules` data model must be stable before content script selector engine parses it. |
| **MUST-BEFORE** | D → F | `search_by_hostname` must return results before content script can auto-fill. |
| **MUST-BEFORE** | E → F | Content script scaffold (E.5) must exist before field matching engine (F.1) extends it. |
| **MUST-BEFORE** | B → G | `auth_tokens` map must exist before PIN-per-domain auth can store tokens. |
| **MUST-BEFORE** | D → G | `GetFields` handler must exist before auth check can be inserted before field decryption. |
| **MUST-BEFORE** | All → H | Integration + E2E depends on every previous slice. |
| **PARALLEL** | C ∥ E | Match rules editor (React) and extension scaffolding (vanilla JS) have no code overlap. Can be developed concurrently. |
| **PARALLEL** | A ∥ C | NM host binary (Rust, no crypto) and match rules editor (React + Rust crypto) share no code. Can be developed concurrently. |

---

## Slice A: NM Host Binary Scaffolding

**Goal**: Standalone Rust binary crate `vault-nm-host.exe` with stdio JSON protocol (4-byte LE framing), pipe client stub, and CLI arg parsing.
**Requirements**: `native-messaging`: NM Host Binary as Tauri Sidecar, NM Host stdio JSON Protocol, NM Host Error Handling
**ADRs**: ADR-1 (NM host as Tauri sidecar), ADR-2 (Borsh pipe protocol), ADR-6 (NM host as zero-crypto bridge)
**Risk**: Pipe crate selection (`interprocess` v2.x vs `winapi`). If `interprocess` v2 API is unstable, fall back to `winapi` with conditional compilation.
**PR Boundary**: **Yes** — standalone binary with no Tauri coupling. Reviewable as independent work unit.
**Rollback**: Remove `src-tauri/native-host/` directory, remove from workspace members, remove `externalBin` entry. No Tauri code touched.
**Estimate**: ~400 changed lines

### TDD RED Tests (must fail before impl)

- `test_reads_4byte_le_length_prefix_correctly` — verify endianness and byte parsing for length framing
- `test_stdin_rejects_oversized_message` — length prefix > 1,000,000 bytes → error response, connection closed
- `test_stdin_rejects_malformed_json` — invalid UTF-8/JSON bytes → JSON error response to stdout
- `test_stdin_rejects_unknown_action` — valid JSON with `{"action":"bad"}` → JSON error "Unknown action: bad"
- `test_stdin_rejects_missing_action_field` — JSON object without `action` key → JSON error
- `test_stdin_writes_valid_json_to_stdout` — valid `{"action":"ping"}` → pipe stub returns Pong → `{"action":"pong"}` on stdout
- `test_stdin_pipe_stub_roundtrip` — every valid action serializes to Borsh, pipe stub echoes back, deserialized to correct JSON response
- `test_cli_parses_token_path_and_pipe_name` — `--token-path C:\...\nm_token.bin --pipe-name vault-bridge` → parsed correctly

### Checklist

- [ ] A.1 **RED** `test_reads_4byte_le_length_prefix_correctly` — verify it fails
- [ ] A.2 **RED** `test_cli_parses_token_path_and_pipe_name` — verify it fails
- [ ] A.3 Create `src-tauri/native-host/Cargo.toml` — minimal deps: `serde`, `serde_json`, `borsh`, `rand` (NO `aes-gcm`, `argon2`, `chacha20poly1305`)
- [ ] A.4 Add `native-host` to `src-tauri/Cargo.toml` workspace `members`
- [ ] A.5 Implement `src-tauri/native-host/src/protocol.rs` — JSON message types (`NmRequest`, `NmResponse` enums), `action` field validation, length limit constant (1 MB)
- [ ] A.6 Implement `src-tauri/native-host/src/error.rs` — error types, `to_json_error(action, message)` formatter, `Error::PipeDisconnected`, `Error::InvalidMessage`
- [ ] A.7 Implement `src-tauri/native-host/src/bridge.rs` — `BridgeRequest` and `BridgeResponse` Borsh enums matching design spec, pipe client `PipeClient` struct (stub: echoes requests as Pong)
- [ ] A.8 Implement `src-tauri/native-host/src/main.rs` — CLI arg parsing (`--token-path`, `--pipe-name`), stdin reader with 4-byte LE length prefix → JSON parse → validate action → forward to pipe client → serialize response → stdout writer with 4-byte LE length prefix
- [ ] A.9 Verify: `nm_host_deps_have_no_crypto` — `cargo metadata --manifest-path src-tauri/native-host/Cargo.toml` shows NO `aes-gcm`, `argon2`, `chacha20poly1301` in dependency tree
- [ ] A.10 **GREEN** — all 8 tests passing: `cargo test -p vault-nm-host` (run from `src-tauri/`)
- [ ] A.11 Register `src-tauri/native-host/target/release/vault-nm-host.exe` in `src-tauri/tauri.conf.json` → `bundle.externalBin`

---

## Slice B: Pipe Server + Auth Token Map + NM Host Lifecycle

**Goal**: Named pipe server in the Tauri main process with token-based handshake auth, `auth_tokens` HashMap in `VaultState`, and NM host spawn/kill on unlock/lock.
**Requirements**: `native-messaging`: Pipe Handshake and Token Authentication, Pipe ACL and Security, NM Host Lifecycle; `vault-session`: Extension-Aware Session State, [MODIFIED] Session-State Clearing on Lock
**ADRs**: ADR-1 (NM host sidecar), ADR-2 (named pipe IPC with Borsh), ADR-4 (PIN-per-domain in-memory tokens)
**Risk**: Windows ACL configuration for pipe security descriptor. Incorrect ACL could allow other local users to connect.
**PR Boundary**: **Yes** — Tauri-only changes, no frontend code. Depends on Slice A for NM host binary.
**Rollback**: Remove `pipe_server.rs`, revert `session.rs` and `lib.rs` changes. Pipe server is only started when `extension_enabled` meta key = 1.
**Estimate**: ~500 changed lines

### TDD RED Tests (must fail before impl)

- `test_token_generated_when_missing` — delete `nm_token.bin`, call `ensure_nm_token()`, assert 32-byte file created, assert OS randomness
- `test_pipe_handshake_valid_token_accepted` — spawn mock pipe client, send magic byte 0x01 + valid 32-byte token, assert response byte 0x01 (accepted)
- `test_pipe_handshake_invalid_token_rejected` — send wrong token, assert response byte 0x00 and connection closed
- `test_pipe_handshake_missing_magic_byte_rejected` — send token without 0x01 magic byte, assert connection closed
- `test_auth_tokens_cleared_on_full_lock` — add entries to `auth_tokens`, call `lock_session(Full)`, assert `auth_tokens` is empty
- `test_auth_tokens_cleared_on_idle_lock` — add entries, call `lock_session(Idle)`, assert `auth_tokens` is empty
- `test_pipe_server_starts_on_unlock` — `unlock_vault_inner()`, assert `state.pipe_server` is `Some`
- `test_pipe_server_shuts_down_on_lock` — unlock, then `lock_session()`, assert `state.pipe_server` is `None`
- `test_nm_host_spawned_on_unlock` — unlock vault, assert `state.nm_host_child` is `Some`
- `test_nm_host_killed_on_full_lock` — unlock, then `lock_session(Full)`, assert child process no longer running

### Checklist

- [ ] B.1 **RED** `test_token_generated_when_missing` — verify it fails
- [ ] B.2 **RED** `test_pipe_handshake_valid_token_accepted` — verify it fails
- [ ] B.3 Implement token generation in `src-tauri/src/commands.rs` (or new `src-tauri/src/setup.rs`): `ensure_nm_token(vault_dir)` — generate 32 random bytes via `OsRng`, write to `vault_dir/nm_token.bin`. Called on first vault setup.
- [ ] B.4 Add fields to `VaultState` in `src-tauri/src/session.rs`: `pipe_server: Option<PipeServerHandle>`, `auth_tokens: HashMap<String, Instant>`, `nm_host_child: Option<std::process::Child>`
- [ ] B.5 Define `PipeServerHandle` struct in `src-tauri/src/pipe_server.rs`: `shutdown: Arc<AtomicBool>`, `thread: Option<JoinHandle<()>>`
- [ ] B.6 Implement `create_pipe_server()` in `src-tauri/src/pipe_server.rs`: create named pipe `\\.\pipe\vault-bridge` with `PIPE_ACCESS_DUPLEX`, `PIPE_TYPE_BYTE | PIPE_READMODE_BYTE`, single instance, Windows security descriptor restricted to current user SID. Spawn accept-loop thread.
- [ ] B.7 Implement handshake handler in accept loop: read 1-byte magic (must be 0x01) + 32-byte token, compare against `nm_token.bin`, send 0x01 (accept) or 0x00 (reject)
- [ ] B.8 Implement request dispatch loop in handler thread: read 4-byte LE length + Borsh bytes → deserialize `BridgeRequest` → lock `VaultState` mutex → process request (stub: return `BridgeResponse::Error("not implemented")` for now) → serialize response → write 4-byte LE length + bytes → unlock mutex
- [ ] B.9 Implement `shutdown_pipe_server()`: set `AtomicBool`, close pipe handle, join accept-loop thread
- [ ] B.10 Implement NM host spawn in `src-tauri/src/lib.rs`: `spawn_nm_host(token_path, pipe_name)` → `Command::new_sidecar("vault-nm-host").args(["--token-path", ..., "--pipe-name", ...]).spawn()`, store `Child` in `VaultState.nm_host_child`
- [ ] B.11 Wire lifecycle in `unlock_vault_inner()` (in `lib.rs`): check `extension_enabled` meta key → `create_pipe_server()` → `spawn_nm_host()` → store handles in state
- [ ] B.12 Wire lifecycle in `lock_session()` (in `lib.rs`): `shutdown_pipe_server()` → `child.kill()` → `auth_tokens.clear()` → clear pipe server handle from state
- [ ] B.13 **GREEN** — all 10 tests passing: `cargo test -p vault` (run from `src-tauri/`)
- [ ] B.14 `cargo clippy -- -D warnings` (from `src-tauri/`) — clean

---

## Slice C: Login Item match_rules Field + Editor UI

**Goal**: Add encrypted `match_rules` field to Login items, `MatchRuleEditor` React component with selector builder, and Editor.tsx integration.
**Requirements**: `item-management`: Login Item Match Rules Field, Match Rules Survive Export/Import; `field-matching`: Match Rules Data Model, Selector Kinds, Match Rules Editor, Match Rule Validation
**ADRs**: ADR-3 (per-login match rules as encrypted JSON)
**Risk**: Editor UI complexity — reorderable selectors, inline validation, Spanish error messages. Validation edge cases (empty values, unknown field keys).
**PR Boundary**: **Yes** — contains both Rust (match_rules field) and React (Editor UI), but they form one cohesive feature. At ~600 lines, this is a large PR; consider splitting C-rust (C.1-C.3, ~250 lines) and C-ui (C.4-C.7, ~350 lines) into chained PRs if needed.
**Rollback**: Match rules are nullable. Older vault versions ignore unknown encrypted field names. No DB migration needed — `item_fields` schema unchanged.
**Estimate**: ~600 changed lines

### TDD RED Tests (must fail before impl)

- `test_create_login_with_match_rules` (Rust) — `create_item()` with `match_rules` field, `get_item()`, assert decrypted match_rules JSON matches input
- `test_login_without_match_rules_is_null` (Rust) — `create_item()` without match_rules field, `get_item()`, assert `fields.get("match_rules")` is `None`
- `test_match_rules_survives_roundtrip_lock_unlock` (Rust) — create item with match_rules, lock, unlock with password, get_item, assert match_rules decrypted correctly
- `test_match_rules_survives_export_import` (Rust) — create item with match_rules, export to `.vault`, import back, assert match_rules restored
- `test_MatchRuleEditor_renders_empty_state` (Vitest) — render `<MatchRuleEditor matchRules={null} />`, assert "Sin reglas" placeholder visible, assert sections for "Usuario" and "Contraseña"
- `test_MatchRuleEditor_add_selector` (Vitest) — render component, click "Agregar selector" for username, fill kind="name" + value="email", submit, assert selector appears in list
- `test_MatchRuleEditor_remove_selector` (Vitest) — render with 2 selectors for username, click remove on first, assert only second remains
- `test_MatchRuleEditor_reorder_selectors` (Vitest) — render with 2 selectors [A, B], move B up, assert list is [B, A]
- `test_MatchRuleEditor_validation_rejects_invalid_kind` (Vitest) — enter kind `"css"`, try save, assert error message "Tipo de selector no válido: css" shown
- `test_MatchRuleEditor_validation_rejects_empty_value` (Vitest) — enter kind `"name"`, value `""`, try save, assert error "El valor del selector no puede estar vacío"

### Checklist

- [ ] C.1 **RED** `test_create_login_with_match_rules` (Rust) — verify it fails
- [ ] C.2 **RED** `test_MatchRuleEditor_renders_empty_state` (Vitest) — verify it fails
- [ ] C.3 Add TypeScript DTOs to `src/types.ts`: `SelectorRule`, `FieldSelectors`, `MatchRules` (matching design §6.4)
- [ ] C.4 Add Rust DTOs to `src-tauri/src/commands.rs` (or new `bridge.rs`): `MatchRules`, `FieldSelectors`, `SelectorRule` with `Serialize`/`Deserialize`
- [ ] C.5 Implement match_rules encryption in `create_item`/`update_item` paths: field name `"match_rules"`, encrypted like any other field via `crypto::seal(dek, json_bytes, aad)`, AAD = `vault::field::<id>::match_rules`
- [ ] C.6 Implement match_rules decryption in `get_item` path: automatically decrypt if field name is `"match_rules"`, return as JSON string in `ItemDetailDto.fields` (already handled by generic field decrypt loop — verify no code changes needed)
- [ ] C.7 Verify export/import naturally includes match_rules: `list_all_items_raw()` serializes all `item_fields` rows → includes match_rules ciphertext. `import_item_raw()` restores all fields. Add test coverage only.
- [ ] C.8 Create `src/components/MatchRuleEditor.tsx` — component with props `{ matchRules: string | null, onChange: (json: string) => void }`. State: parsed `MatchRules` object. Renders collapsible "Reglas de autocompletado" section with field sub-sections ("Usuario", "Contraseña"), selector list per field with kind badge + value + up/down/remove buttons, "Agregar selector" inline form (kind dropdown, value input), drag-and-drop or up/down reordering
- [ ] C.9 Implement validation in `MatchRuleEditor`: `kind` must be one of `["name", "id", "autocomplete", "placeholder", "type"]`, `value` must be non-empty after trim, unknown field keys rejected ("Solo 'username' y 'password' son válidos"), errors displayed inline in Spanish
- [ ] C.10 Integrate into `src/screens/Editor.tsx`: when `category === "login"`, render `<MatchRuleEditor>` below existing field rows, wire `onChange` to update `values.match_rules` state
- [ ] C.11 Add Spanish strings to `src/strings.ts`: "Reglas de autocompletado", "Usuario", "Contraseña", "Agregar selector", "Tipo de selector no válido: {kind}", "El valor del selector no puede estar vacío", "Campo no reconocido: {field}"
- [ ] C.12 **GREEN** — all Rust tests passing: `cargo test -p vault`; all Vitest tests passing: `npm test`
- [ ] C.13 `cargo clippy -- -D warnings` (from `src-tauri/`), `npx tsc --noEmit` — clean

---

## Slice D: search_by_hostname DB Query + Tauri Commands

**Goal**: `search_by_hostname()` scans login items, decrypts each `url` field, extracts hostname, and returns matching items with decrypted titles and match_rules. Wire `BridgeRequest::Query` and `BridgeRequest::GetFields` into the pipe server.
**Requirements**: `autofill`: Domain Matching; `native-messaging`: Named Pipe Protocol (Query/GetFields handling)
**ADRs**: ADR-2 (Borsh pipe protocol), ADR-5 (content script queries domain)
**Risk**: O(n) scan performance with large vaults (>1000 items). Acceptable for Phase 1; future optimization: plaintext hostname index.
**PR Boundary**: **Optional** — at ~300 lines this fits within budget. Could be chained with the C-rust portion or included with Slice B pipe server dispatch. Keep standalone for focused review.
**Rollback**: Remove `search_by_hostname()` function and its Tauri command wrappers. Pipe server returns error for Query/GetFields until wired.
**Estimate**: ~300 changed lines

### TDD RED Tests (must fail before impl)

- `test_search_by_hostname_exact_match` (Rust) — create login with url `"https://github.com"`, call `search_by_hostname("github.com")`, assert 1 result, assert title matches
- `test_search_by_hostname_no_match_different_domain` (Rust) — create login with url `"https://github.com"`, search `"gitlab.com"`, assert 0 results
- `test_search_by_hostname_ignores_port_and_path` (Rust) — create login with url `"http://localhost:8080/admin"`, search `"localhost"`, assert found
- `test_search_by_hostname_multiple_matches` (Rust) — create 2 logins with url `"https://github.com"`, search `"github.com"`, assert 2 results
- `test_get_login_fields_decrypts_requested_fields` (Rust) — create login, call `get_login_fields(id, ["username", "password"])`, assert decrypted values returned
- `test_pipe_server_handles_query_request` (Rust) — send `BridgeRequest::Query { hostname: "github.com" }` to pipe hook, assert `BridgeResponse::QueryResult { items: [...] }` returned

### Checklist

- [x] D.1 **RED** `test_search_by_hostname_exact_match` (Rust) — verify it fails
- [x] D.2 Implement `extract_hostname(url: &str) -> &str` in `src-tauri/src/db.rs`: strip `https://`/`http://` prefix, split on `/`, split on `:`, return first segment
- [x] D.3 Implement `search_by_hostname(conn, dek, hostname) -> Vec<LoginSuggestion>` in `src-tauri/src/db.rs`: list all login items, decrypt `url` field per item, `extract_hostname`, exact-match comparison, decrypt `title` and `match_rules` for matches, return `Vec<LoginSuggestion>`
- [x] D.4 Implement `get_login_fields(conn, dek, item_id, fields) -> HashMap<String, String>` in `src-tauri/src/db.rs`: decrypt only requested fields for a single item, return `{field_name: decrypted_value}`
- [x] D.5 Implement `search_logins_by_hostname_inner(state, hostname)` in `src-tauri/src/commands.rs`: lock VaultState, get conn + dek, call `db::search_by_hostname()`, return results
- [x] D.6 Implement `get_login_fields_inner(state, item_id, fields)` in `src-tauri/src/commands.rs`: lock VaultState, get conn + dek, call `db::get_login_fields()`, return results
- [x] D.7 Register new Tauri commands in `src-tauri/src/lib.rs`: `#[tauri::command] search_logins_by_hostname`, `#[tauri::command] get_login_fields_by_id`, add to `invoke_handler`
- [x] D.8 Wire `BridgeRequest::Query` handler in `src-tauri/src/pipe_server.rs`: deserialize → `search_by_hostname()` → serialize `BridgeResponse::QueryResult`
- [x] D.9 Wire `BridgeRequest::GetFields` handler in `src-tauri/src/pipe_server.rs`: deserialize → `get_login_fields()` → serialize `BridgeResponse::FieldValues`. Do NOT add auth check yet (that's Slice G).
- [x] D.10 Add TypeScript wrappers in `src/lib/tauri.ts`: `searchLoginsByHostname(hostname: string): Promise<LoginSuggestion[]>`, `getLoginFields(id: string, fields: string[]): Promise<Record<string, string>>`
- [x] D.11 **GREEN** — all 6 Rust tests passing: `cargo test -p vault`
- [x] D.12 `cargo clippy -- -D warnings` (from `src-tauri/`) — clean

---

## Slice E: Browser Extension Scaffolding

**Goal**: Manifest V3 browser extension with background service worker (NM port lifecycle + state machine), popup (Spanish UI, domain display, lock state), content script stub (form detection skeleton), and Spanish locale.
**Requirements**: `browser-extension`: ALL 7 requirements (Manifest V3, Content Script Injection, Background SW, Popup UI, State Management, Cross-Browser, Install/Update, Spanish UI)
**ADRs**: ADR-5 (content script with MutationObserver)
**Risk**: Cross-browser compatibility — Firefox `browser` namespace vs Chrome `chrome` namespace. Manifest V3 SW termination (30s idle). Mitigation: NM port keeps SW alive; Chrome namespace with Firefox polyfill.
**PR Boundary**: **Yes** — standalone extension code with no Tauri coupling beyond NM protocol messages. Testable with Vitest + jsdom mock of `chrome.runtime`.
**Rollback**: Remove `extension/` directory. Extension is not bundled with the Tauri app — distributed separately via browser stores.
**Estimate**: ~500 changed lines

### TDD RED Tests (must fail before impl)

- `test_manifest_json_valid_mv3` (Vitest) — load `extension/manifest.json`, assert `manifest_version: 3`, assert `permissions` includes `["nativeMessaging", "storage", "activeTab", "scripting"]`, assert `background.service_worker` is set, assert `content_scripts` is non-empty, assert `default_popup` is set
- `test_spanish_locale_exists` (Vitest) — load `extension/_locales/es/messages.json`, assert all keys have `message` field with Spanish strings, assert no English strings in values
- `test_state_machine_locked_to_unlocked` (Vitest) — create state machine instance in `locked` state, call `transition("nm_connected")`, assert state is `"unlocked"`
- `test_state_machine_unlocked_to_locked_on_disconnect` (Vitest) — state `"unlocked"`, call `transition("nm_disconnected")`, assert state is `"locked"`
- `test_popup_renders_locked_state` (Vitest) — mock `chrome.runtime.sendMessage` response `{state: "locked"}`, render popup HTML, assert "Vault bloqueado" text visible, assert "abre la app de escritorio" text visible
- `test_popup_renders_unlocked_with_matches` (Vitest) — mock response `{state: "unlocked", hostname: "github.com", matches: [{id:"1", title:"GitHub Personal"}]}`, render popup, assert "github.com" visible, assert "Desbloqueado" visible, assert "GitHub Personal" listed
- `test_background_sw_routes_query_to_nm_port` (Vitest) — mock `chrome.runtime.connectNative` returns port spy, call message handler with `{action: "query", hostname: "github.com"}`, assert `port.postMessage` called with matching JSON

### Checklist

- [x] E.1 **RED** `test_manifest_json_valid_mv3` (Vitest) — verified it fails (RED → files missing)
- [x] E.2 **RED** `test_state_machine_locked_to_unlocked` (Vitest) — verified it fails (RED → files missing)
- [x] E.3 Create `extension/manifest.json` — MV3: `manifest_version: 3`, `name: "Vault"`, `description` (Spanish), `permissions: ["nativeMessaging", "storage", "activeTab", "scripting"]`, `host_permissions: ["<all_urls>"]`, `background.service_worker: "background/service-worker.js"`, `content_scripts` with `matches: ["<all_urls>"]`, `js: ["content/content-script.js"]`, `run_at: "document_idle"`, `action.default_popup: "popup/popup.html"`, `default_locale: "es"`. Includes `browser_specific_settings.gecko.id` for Firefox.
- [x] E.4 Create `extension/lib/messages.js` — JSON protocol types, `buildMessage(action, payload)` helper, `validateMessage(msg)` function, message type constants (`ACTION_QUERY`, `ACTION_GET_FIELDS`, `ACTION_PING`, `ACTION_AUTHORIZE`, `ACTION_GET_STATE`), `buildQuery()`, `buildGetFields()`, `buildGetState()` helpers.
- [x] E.5 Create `extension/lib/state-machine.js` — `ExtensionState` class with states: `locked | unlocked | authorized | filling`. Methods: `transition(event)`, `getState()`, `isLocked()`, `isUnlocked()`, `reset()`. Transitions: `locked→unlocked` on `nm_connected`, `unlocked→locked` on `nm_disconnected`, `unlocked→authorized` on `auth_granted`, `authorized→filling` on `fill_started`, `filling→unlocked` on `fill_complete`, any→`locked` on `nm_disconnected`. Validates transitions, returns boolean.
- [x] E.6 Create `extension/background/service-worker.js` — open NM port via `chrome.runtime.connectNative("com.vault.app")` on first query, store port reference in module scope, route `chrome.runtime.onMessage` from content script → `port.postMessage(json)`, route `port.onMessage` response → `chrome.tabs.sendMessage(tabId, response)`, handle `port.onDisconnect`: set state to `locked`, broadcast to all tabs, attempt reconnect every 5s, queue messages while disconnected. All core functions exported for testability.
- [x] E.7 Create `extension/content/content-script.js` (stub) — extract `window.location.hostname`, form detection logic: `findPasswordInputs()`, `detectLoginForms()`, `findNearestTextInput()`, `isHidden()`. Sends `{action: "query", hostname}` to background SW via `chrome.runtime.sendMessage`. Handles `fill_credentials` and `state_changed` message stubs (full implementation in Slice F).
- [x] E.8 Create `extension/popup/popup.html` — toolbar popup HTML: domain header, vault state indicator (green/gray dot + text), matching items list (empty by default), locked-message section, footer with version. All labels in Spanish.
- [x] E.9 Create `extension/popup/popup.js` — on popup open: queries background SW via `{action: "get_state"}`, renders state (locked/unlocked), renders matching items list, handles "locked" state: shows message "Vault bloqueado — abre la app de escritorio para desbloquear". Core `renderState()` exported for testing.
- [x] E.10 Create `extension/popup/popup.css` — cyberpunk-themed styles matching vault app (dark backgrounds `#0d1117`, neon cyan accents `#58a6ff`, rounded glass panels, status dots, scrollbar styling)
- [x] E.11 Create `extension/_locales/es/messages.json` — Spanish i18n strings: `extName`, `extDescription`, `lockedMessage`, `unlockedLabel`, `noMatches`, `domainLabel`, `versionLabel`, `errorConnectionMessage`, `authRequiredMessage`, `pinNotConfiguredMessage`
- [x] E.12 **GREEN** — all 39 Vitest tests passing: `npm test` (188 total, 0 failures)
- [ ] E.13 Manual verification: load extension unpacked in Chrome (`chrome://extensions` → Developer Mode → "Load unpacked"), verify popup opens with "Vault bloqueado" message (NM host not running), verify no console errors

---

## Slice F: Content Script Field Matching Engine + Auto-Fill Executor

**Goal**: Full content script implementation: `field-matcher.js` selector engine (5 selector kinds), form detection via `MutationObserver`, auto-fill executor (single match = immediate fill, multi = picker), 30s credential auto-clear, vault-locked state handling.
**Requirements**: `field-matching`: Selector Kinds and Priority, Heuristic Fallback; `autofill`: Login Form Detection, Single-Match Auto-Fill, Multi-Match Picker, No-Op When Zero Matches, Credential Auto-Clear, Vault-Locked State Handling
**ADRs**: ADR-3 (per-login match rules), ADR-5 (content script DOM scanning with MutationObserver)
**Risk**: Selector engine correctness on real sites — `placeholder` contains matching is imprecise. Form detection must skip hidden inputs and avoid duplicate form queries. Event dispatch (`input` + `change`) required for React/Angular/Vue framework compatibility.
**PR Boundary**: **Yes** — pure JS content script code. Depends on Slice E (content script scaffold) and Slice D (`search_by_hostname` returns results).
**Rollback**: Revert content script to stub from Slice E. Extension popup still functional; auto-fill disabled.
**Estimate**: ~400 changed lines

### TDD RED Tests (must fail before impl)

- `test_field_matcher_name_selector` (Vitest) — create DOM with `<input name="email">`, call `findElement([{kind:"name", value:"email"}])`, assert element found
- `test_field_matcher_id_selector` (Vitest) — create DOM with `<input id="login_field">`, call `findElement([{kind:"id", value:"login_field"}])`, assert element found
- `test_field_matcher_autocomplete_selector` (Vitest) — create DOM with `<input autocomplete="current-password" type="password">`, selector `{kind:"autocomplete", value:"current-password"}`, assert element found
- `test_field_matcher_placeholder_contains_match` (Vitest) — create DOM with `<input placeholder="Email address">`, selector `{kind:"placeholder", value:"email"}`, assert element found (case-insensitive contains)
- `test_field_matcher_type_selector` (Vitest) — create DOM with `<input type="password">`, selector `{kind:"type", value:"password"}`, assert element found
- `test_field_matcher_first_match_wins` (Vitest) — DOM with `<input name="email">` and `<input id="email">` (different elements), selectors `[{kind:"name", value:"email"}, {kind:"id", value:"email"}]`, assert only `name="email"` returned
- `test_heuristic_fallback_skips_hidden_inputs` (Vitest) — DOM with `<input type="hidden" name="csrf">`, `<input type="text" name="user">`, `<input type="password">`, call `heuristicFill()`, assert hidden CSRF skipped, assert text input gets username, password input gets password
- `test_heuristic_fallback_first_text_input` (Vitest) — DOM with no match_rules, two text inputs + password, assert first text-like input receives username
- `test_form_detection_finds_password_and_text_input` (Vitest) — DOM with `<input type="text">` + `<input type="password">`, call `detectLoginForms()`, assert form detected (1 result)
- `test_form_detection_skips_password_only` (Vitest) — DOM with only `<input type="password">` (no text input), assert 0 login forms detected
- `test_form_detection_deduplicates_by_element` (Vitest) — call `detectLoginForms()` twice on same DOM, assert background SW query sent only once (WeakSet dedup)
- `test_content_script_dispatches_input_and_change_events` (Vitest) — create mock input element, call fill function, assert `input` event dispatched, assert `change` event dispatched
- `test_30s_timer_clears_credential_variables` (Vitest) — mock `setTimeout` with fake timers, fill credentials, advance 30s, assert username and password variables are `null`

### Checklist

- [ ] F.1 **RED** `test_field_matcher_name_selector` (Vitest) — verify it fails
- [ ] F.2 **RED** `test_form_detection_finds_password_and_text_input` (Vitest) — verify it fails
- [ ] F.3 Create `extension/content/field-matcher.js` — `resolveSelector(kind, value)` returns CSS selector string per kind: `name`→`input[name="VALUE"],select[name="VALUE"],textarea[name="VALUE"]`; `id`→`input[id="VALUE"],select[id="VALUE"],textarea[id="VALUE"]`; `autocomplete`→`input[autocomplete="VALUE"]`; `placeholder`→`input[placeholder*="VALUE" i]` (case-insensitive contains); `type`→`input[type="VALUE"]`
- [ ] F.4 Implement `applyMatchRules(element, selectors)` in `field-matcher.js`: iterate selectors array in order, `document.querySelector()` each, return first match or `null`
- [ ] F.5 Implement `heuristicFill()` in `field-matcher.js`: find all visible inputs (skip `type="hidden"`, `display:none`, `visibility:hidden`), first text-like input (`text|email|tel|url|no-type`) = username target, first `password` input = password target
- [ ] F.6 Implement form detection in `extension/content/content-script.js`: on `DOMContentLoaded` AND on `MutationObserver` callback → find all `<input type="password">` elements → for each, find nearest text-like input (search siblings, parent, document) → skip hidden → deduplicate by element via `WeakSet` → extract `window.location.hostname` → send `{action: "query", hostname}` to background SW
- [ ] F.7 Implement auto-fill executor in `content-script.js`: receive response from background SW → if 0 items: no-op (track form for future re-scan) → if 1 item: request `{action: "get_fields", id, fields: ["username","password"]}`, apply match_rules or heuristic, set `input.value`, dispatch `new Event("input", {bubbles:true})` + `new Event("change", {bubbles:true})`, start 30s auto-clear timer → if 2+ items: show picker (F.9)
- [ ] F.8 Implement 30s auto-clear: `setTimeout(() => { username = null; password = null }, 30000)`. DOM inputs unchanged. Also clear on `state_changed: locked` message from background SW.
- [ ] F.9 Implement multi-match picker in `content-script.js`: create DOM element positioned near login form, list item titles as clickable rows, click = fill that item + remove picker, click outside = remove picker (no fill), Escape key = remove picker (no fill). Spanish labels.
- [ ] F.10 Implement vault-locked handling in `content-script.js`: listen for `state_changed: locked` from background SW, clear credential variables, stop auto-clear timer, stop MutationObserver (or let it run but skip queries when state is locked)
- [ ] F.11 **GREEN** — all 13 Vitest tests passing: `npm test`
- [ ] F.12 Manual verification: create test HTML page with login form `<form><input name="email"><input type="password" name="pass"></form>`, load extension, verify form detection fires, verify query sent to background SW console

---

## Slice G: PIN-per-Domain Authorization Flow

**Goal**: PIN authorization check before GetFields returns credentials. `vault://external-auth-request` event → `ExtensionAuthDialog` React component → `authorize_extension_domain` command. Extension-side auth flow with queued requests.
**Requirements**: `autofill`: PIN-per-Domain Authorization, Vault-Locked State Handling; `vault-session`: Extension Authorization Event, Extension Re-Authorization After Lock
**ADRs**: ADR-4 (PIN-per-domain authorization with in-memory token map)
**Risk**: Event timing — the `vault://external-auth-request` event is async, but the pipe server handler is synchronous. The pipe server thread must NOT block the main thread while waiting for auth. Solution: pipe server returns `AuthResult { authorized: false }` immediately when no token exists, and the extension retries after the user authorizes.
**PR Boundary**: **Yes** — touches both Rust (pipe server, Tauri commands) and React (auth dialog). At ~300 lines, fits within budget.
**Rollback**: Remove auth check from GetFields handler (restore Slice D behavior), remove `ExtensionAuthDialog` component, remove event listener. Credentials are returned without PIN — equivalent to "always authorized."
**Estimate**: ~300 changed lines

### TDD RED Tests (must fail before impl)

- `test_authorize_domain_with_valid_pin` (Rust) — setup vault with `quick_wrap`, call `authorize_extension_domain("github.com", "123456")`, assert `auth_tokens` contains `"github.com"`
- `test_authorize_domain_with_wrong_pin` (Rust) — call `authorize_extension_domain` with wrong PIN, assert `auth_tokens` is empty, assert `AuthResult { authorized: false }`
- `test_get_fields_emits_auth_event_when_no_token` (Rust) — `GetFields` for `github.com` with empty `auth_tokens`, assert `vault://external-auth-request` event emitted with correct `hostname` and `item_title`
- `test_get_fields_succeeds_when_token_exists` (Rust) — `auth_tokens` has entry for `"github.com"`, `GetFields` proceeds without emitting event, returns decrypted fields
- `test_auth_dialog_shows_on_event` (Vitest) — emit `vault://external-auth-request` event through Tauri event listener mock, assert `ExtensionAuthDialog` renders with hostname and item_title
- `test_auth_dialog_submits_pin_and_calls_command` (Vitest) — render dialog with hostname="github.com", enter PIN "123456", click "Autorizar", assert `authorizeExtensionDomain("github.com", "123456")` invoked
- `test_auth_dialog_cancel_closes_without_auth` (Vitest) — render dialog, click "Cancelar", assert dialog closed, assert no auth command called

### Checklist

- [ ] G.1 **RED** `test_authorize_domain_with_valid_pin` (Rust) — verify it fails
- [ ] G.2 **RED** `test_auth_dialog_shows_on_event` (Vitest) — verify it fails
- [ ] G.3 Implement `authorize_extension_domain_inner(state, hostname, pin)` in `src-tauri/src/commands.rs`: lock VaultState, verify PIN against `session.quick_wrap`, on success: insert `(hostname, Instant::now())` into `state.auth_tokens`, return `AuthResult { authorized: true }`. On failure: return `AuthResult { authorized: false }`. Handle `quick_wrap` not set → return error "Configurar PIN rápido en la app antes de usar la extensión."
- [ ] G.4 Register `#[tauri::command] authorize_extension_domain` in `src-tauri/src/lib.rs`, add to `invoke_handler`
- [ ] G.5 Implement auth check in pipe server `GetFields` handler (`src-tauri/src/pipe_server.rs`): before decrypting fields, check `state.auth_tokens` for `hostname`. If found: proceed with decryption. If NOT found: emit `vault://external-auth-request` event with `{hostname, item_title}`, return `BridgeResponse::AuthResult { authorized: false }` (extension will retry after user authorizes)
- [ ] G.6 Define `EVENT_EXTERNAL_AUTH_REQUEST: &str = "vault://external-auth-request"` constant in `src-tauri/src/lib.rs`, emit from `pipe_server.rs` via `app_handle.emit()`
- [ ] G.7 Create `src/components/ExtensionAuthDialog.tsx` — modal dialog with: "¿Permitir que la extensión acceda a '{item_title}' en {hostname}?" header, PIN input (4-6 digits, masked, `type="password" inputMode="numeric"`), "Autorizar" (primary) and "Cancelar" (secondary) buttons. On submit: call `authorizeExtensionDomain(hostname, pin)`, on success: close dialog, on failure: show error message in Spanish, clear PIN input. On cancel: close dialog.
- [ ] G.8 Wire event listener in main app layout (`src/App.tsx` or `src/screens/` layout): listen for `vault://external-auth-request` via `listen()`, store event payload in Zustand store (`src/store/session.ts`), render `ExtensionAuthDialog` when payload is present
- [ ] G.9 Implement extension-side auth handling in `extension/background/service-worker.js`: on receiving `BridgeResponse::AuthResult { authorized: false }` from NM host, broadcast `state_changed: "auth_required"` to content script, notify popup. Content script shows "Autorización requerida — ingresa tu PIN en la app" indicator near form.
- [ ] G.10 Implement retry-after-auth in extension: when user authorizes in app, NM host still has the pipe open. Extension sends `GetFields` again (or pipe server retries the pending request). If new connection: extension auto-retries on next `query` or user interaction.
- [ ] G.11 **GREEN** — all 4 Rust tests passing: `cargo test -p vault`; all 3 Vitest tests passing: `npm test`
- [ ] G.12 `cargo clippy -- -D warnings` (from `src-tauri/`) — clean

---

## Slice H: Integration + E2E Tests + Installer Registry Hook

**Goal**: End-to-end integration validation with Playwright, mock NM host, NSIS/MSI post-install registry registration, manual fallback scripts, and NM host binary bundling.
**Requirements**: `native-messaging`: Windows Registry Key Registration; Cross-cutting integration scenarios from all 6 specs
**ADRs**: ADR-1 (NM host as Tauri sidecar — installer integration)
**Risk**: Playwright `--load-extension` flag works in Chromium but not Firefox. NSIS/MSI post-install script mechanism needs verification. Mock NM host fidelity determines E2E test reliability.
**PR Boundary**: **Yes** — final integration slice. At ~500 lines, this is the last PR in the chain.
**Rollback**: Remove E2E test files, remove registry scripts from installer config. Extension still works via manual registry registration.
**Estimate**: ~500 changed lines

### TDD RED Tests (must fail before impl)

- `test_full_autofill_flow_with_mock_nm_host` (Playwright) — load extension, navigate to test page with `{email, password}` inputs, mock NM host responds with 1 matching item + credentials, assert email input value = "alice@example.com", assert password input value = "s3cret"
- `test_multi_match_shows_picker` (Playwright) — mock 2 matching items, assert picker rendered with both titles, click second item, assert that item's credentials filled
- `test_zero_matches_no_action` (Playwright) — mock 0 matching items, assert no picker, assert no inputs modified
- `test_lock_transitions_extension_to_locked` (Playwright) — mock NM host connected (state=unlocked), simulate NM port disconnect (state=locked), assert popup shows "Vault bloqueado"

### Checklist

- [ ] H.1 **RED** `test_full_autofill_flow_with_mock_nm_host` (Playwright) — verify it fails
- [ ] H.2 Install Playwright: `npm install -D @playwright/test`, configure `playwright.config.ts` with Chromium channel, `--load-extension` flag pointing to `extension/`, test directory `tests/e2e/`
- [ ] H.3 Create `tests/e2e/test-pages/login-standard.html` — static HTML with `<form><input name="email" type="text"><input name="password" type="password"><button>Login</button></form>`
- [ ] H.4 Create `tests/e2e/test-pages/login-spa.html` — SPA-style page that injects login form via JS after 500ms delay (tests MutationObserver)
- [ ] H.5 Create `tests/e2e/test-pages/login-multi.html` — page with login form designed for multi-account picker testing
- [ ] H.6 Create `tests/e2e/mock-nm-host.js` — Node.js script implementing the stdio JSON protocol (4-byte LE length prefix) with configurable responses: `--response-mode` (single|multi|zero|locked), `--username`, `--password`, `--items`. Reads from stdin, writes to stdout. Used by Playwright as the NM host binary.
- [ ] H.7 Write `tests/e2e/extension.spec.ts` — Playwright tests:
  - `autofill: single match fills credentials`
  - `autofill: multi-match shows picker and user selects`
  - `autofill: zero matches is silent`
  - `popup: shows vault locked when NM host not running`
  - `popup: shows unlocked state with matching items`
  - `lock: NM host disconnect transitions extension to locked state`
  - `content script: MutationObserver detects SPA forms`
- [ ] H.8 Create `scripts/register-nm-host.ps1` — PowerShell script: accept `-ExtensionId` and `-Browser` (chrome|firefox|both) params, write Chrome registry key `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.vault.app`, write Firefox registry key `HKCU\Software\Mozilla\NativeMessagingHosts\com.vault.app`, create NM host manifest JSON file `com.vault.app.json` with `name`, `description`, `path`, `type: "stdio"`, `allowed_origins` (Chrome) / `allowed_extensions` (Firefox)
- [ ] H.9 Create `scripts/unregister-nm-host.ps1` — remove both registry keys, delete NM host manifest JSON file
- [ ] H.10 Configure `src-tauri/tauri.conf.json` for Windows installer: add `bundle.windows.wix` custom action to run `register-nm-host.ps1` post-install (with extension ID placeholder). If Wix custom actions not feasible, add `bundle.windows.nsis.installMode: "currentUser"` and document manual registration as fallback.
- [ ] H.11 Add "Registrar extensión en el navegador" button to vault Settings screen (`src/screens/Settings.tsx` or equivalent): calls a Tauri command that writes registry keys and creates NM host manifest. For manual fallback when installer fails.
- [ ] H.12 Implement NM host binary bundling: verify `externalBin` in `tauri.conf.json` correctly references `native-host/target/release/vault-nm-host.exe`. Add build step in `scripts/` to compile NM host before `cargo tauri build`.
- [ ] H.13 **GREEN** — Playwright E2E tests passing: `npx playwright test` (mock NM host running). All Rust tests still passing: `cargo test -p vault`. All Vitest tests still passing: `npm test`.
- [ ] H.14 Smoke test checklist (manual): install vault, verify extension loads in Chrome unpacked, unlock vault, navigate to test login page, verify auto-fill, verify PIN auth dialog, lock vault, verify extension shows "Vault bloqueado"

---

## Review Workload Forecast

| Metric | Value |
|--------|-------|
| Total estimated changed lines | ~3,500 |
| Number of slices | 8 |
| Natural PR boundaries | 8 (every slice is a PR boundary) |
| Chained PRs recommended | **Yes** |
| 400-line budget risk | **High** — 7 of 8 slices exceed or approach 400 lines |
| 800-line budget risk | **High** — total 3,500 >> 800 budget |
| Decision needed before apply | **Yes** — orchestrator must decide chaining strategy |

### PR Boundary Details

| Slice | Est. Lines | PR Budget | Risk | Recommendation |
|-------|-----------|-----------|------|----------------|
| A: NM Host Scaffolding | 400 | ~400 (at limit) | Medium | Standalone PR. If over 400 after impl, accept `size:exception` (new crate, zero coupling). |
| B: Pipe Server + Auth | 500 | Over budget | High | Standalone PR. Recommend splitting into B-core (token + pipe server, ~300 lines) and B-lifecycle (spawn/kill + VaultState, ~200 lines) as chained PRs. |
| C: Match Rules + Editor | 600 | Over budget | High | **Must split**: C-rust (~250 lines, match_rules encryption + export/import) and C-ui (~350 lines, MatchRuleEditor + Editor integration) as chained PRs. |
| D: DB Query + Commands | 300 | Within budget | Low | Standalone PR or attach to C-rust chain. |
| E: Extension Scaffolding | 500 | Over budget | High | Standalone PR. Extension is self-contained; JS files are small but numerous. Accept `size:exception` if mostly boilerplate. |
| F: Field Matching + Auto-Fill | 400 | ~400 (at limit) | Medium | Standalone PR. Core logic, ~400 lines of JS. |
| G: PIN-per-Domain Auth | 300 | Within budget | Low | Standalone PR or attach to F chain. |
| H: Integration + E2E | 500 | Over budget | Medium | Standalone PR. Test files + scripts account for most lines. Accept `size:exception` (test-only expansion). |

### Recommended Chain Strategy

**Feature Branch Chain** (per chained-pr skill §Feature Branch Chain):

```
main
 └── feat/vault-browser-extension              ← tracker (draft, no-merge)
      ├── PR #1: feat/ext-nm-host-scaffold     ← Slice A (~400 lines)
      ├── PR #2: feat/ext-pipe-server-core      ← Slice B-core (~300 lines, token + pipe server)
      ├── PR #3: feat/ext-pipe-lifecycle        ← Slice B-lifecycle (~200 lines, spawn/kill + VaultState)
      ├── PR #4: feat/ext-match-rules-rust      ← Slice C-rust + D (~550 lines: match_rules field + DB query)
      ├── PR #5: feat/ext-match-rules-editor    ← Slice C-ui (~350 lines, MatchRuleEditor + Editor integration)
      ├── PR #6: feat/ext-browser-extension     ← Slice E (~500 lines, extension scaffolding)
      ├── PR #7: feat/ext-field-matcher         ← Slice F (~400 lines, field matching + auto-fill)
      ├── PR #8: feat/ext-pin-auth              ← Slice G (~300 lines, PIN-per-domain auth)
      └── PR #9: feat/ext-integration-e2e       ← Slice H (~500 lines, integration + E2E + installer)
```

**Alternative: Stacked PRs to main** — use if slices can land independently on `main` and the orchestrator prefers incremental delivery. Feature Branch Chain is recommended because the extension is not user-visible until the full chain integrates.

---

## Dependency Graph

```
A (NM Host) ──────┐
                   ├──► B (Pipe Server) ──┬──► D (DB Query) ──┬──► F (Field Match) ──┬──► H (Integration)
                   │                      │                    │                       │
C (Match Rules) ───┼──────────────────────┘                    │                       │
                   │                                           │                       │
E (Extension) ─────┴───────────────────────────────────────────┘                       │
                                                                                       │
G (PIN Auth) ──────────────────────────────────────────────────────────────────────────┘
                                                    (depends on B + D + F)
```

---

## Non-Goals (Excluded Tasks)

The following are explicitly NOT included in these task lists, per the proposal scope:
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
- Inline auto-fill icon inside form fields (like Bitwarden/1Password)
- Linux/macOS pipe support (Windows-only in Phase 1)

---

## Verification Commands

```bash
# Rust (from src-tauri/)
cargo test -p vault           # All Rust unit tests
cargo test -p vault-nm-host   # NM host tests
cargo clippy -- -D warnings   # Lint

# Frontend (from repo root)
npm test                      # Vitest (all JS/TS tests)
npx tsc --noEmit              # Type check

# E2E (from repo root)
npx playwright test           # Chromium E2E tests

# Full verification
cargo test -p vault -p vault-nm-host && npm test && npx playwright test
```
