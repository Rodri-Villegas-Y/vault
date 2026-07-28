# Design: Multi-User Login Accounts

Add secondary username/password account variants to a single Login item while keeping the existing primary `username`/`password` fields as the default account. The implementation is additive: stored data remains inside encrypted `item_fields`, query responses expose usernames only, and credential release still goes through the existing native-messaging authorization plus URL/path re-check boundary.

## Technical Approach

Use the current Login item as the aggregate root. The existing flat Login fields remain authoritative for the primary/default account. Secondary accounts are stored in one encrypted structured field named `accounts`, encoded as JSON, and validated by the Rust command layer before persistence or credential release.

The extension changes from a broken duplicate-item picker model to an account-selection model:

1. Content script detects a login form and sends the full current URL.
2. Service worker forwards a request-scoped query through Native Messaging.
3. Backend matches Login items using the current URL/path rules and returns account summaries only.
4. Primary-only matches autofill as today.
5. Multi-account matches render a Spanish page-side picker listing usernames only.
6. Selection sends `{ item_id, account_id, current_url, request_id }` back through the bridge.
7. Backend re-checks site authorization and URL/path match, resolves the selected account, and returns only that username/password pair.

## Architecture Decisions

### Decision: Store secondary accounts as an encrypted `accounts` JSON field

**Choice**: Add one optional encrypted Login field named `accounts` containing `{ "version": 1, "accounts": [{ "id": string, "username": string, "password": string }] }` for secondary accounts only.

**Alternatives considered**:
- Indexed encrypted fields such as `account_1_username` / `account_1_password`.
- A new `login_accounts` child table.
- Moving the primary account into the same JSON blob.

**Rationale**: The existing database already stores arbitrary encrypted `item_fields`, raw export/import copies those rows verbatim, and `create_item` / `update_item` accept a field map. A single JSON field avoids a schema migration, preserves `.vault` format V1 compatibility, and keeps rollback simple. Keeping the primary account in flat fields preserves existing read/copy/autofill behavior for old clients and old items.

### Decision: Secondary account IDs are stable generated tokens, usernames are display text

**Choice**: Each secondary account gets a stable UUID-style `id`. The primary account uses the reserved account ID `primary` only in DTOs/protocol, not in the stored secondary list.

**Alternatives considered**:
- Use username as the account key.
- Use array index as the account key.

**Rationale**: Duplicate usernames are allowed by the spec and must not merge or overwrite accounts. Array indexes become stale after deletion/reordering. Stable IDs let the picker display duplicate usernames while the backend resolves the exact selected account.

### Decision: Account summaries are included in Login suggestions but never include passwords

**Choice**: `LoginSuggestion` gains `accounts: AccountSummary[]`, ordered with primary first. Each summary contains `account_id`, `username`, and `is_primary`; it does not contain password, URL, notes, or match-rule internals beyond the existing Login-level `match_rules` field.

**Alternatives considered**:
- Return passwords in query results and let the extension pick locally.
- Query once per account.

**Rationale**: Passwords must only cross the bridge after explicit selected-account release. One query result per matched Login keeps the current matching flow intact and avoids multiplying item suggestions by accounts.

### Decision: Multi-account credential release fails closed without selection

**Choice**: `get_fields` accepts an optional `account_id`. Primary-only Logins may resolve missing `account_id` to `primary`; multi-account Logins must reject missing, unknown, stale, or removed account IDs without falling back.

**Alternatives considered**:
- Autofill primary by default for multi-account Logins.
- Fall back to primary if a secondary account is stale.

**Rationale**: Multi-account Logins represent ambiguous credential intent. Any fallback can fill the wrong account and leak a password. The backend is the source of truth because the extension picker state can become stale.

### Decision: Page-side picker is the primary account-selection surface

**Choice**: Render a bottom-right content-script popup for account selection. The toolbar popup remains informational for this change.

**Alternatives considered**:
- Use the toolbar popup as the account picker.
- Repair the existing duplicate-item picker as the primary flow.

**Rationale**: The current content script already detects the form and owns fill execution. Keeping selection in-page preserves tab/form context and avoids the existing incomplete `show_picker` path where the service worker has no handler and popup list items do not route to `get_fields`.

## Data Model

### Stored fields

Existing Login item fields stay unchanged:

```text
title       encrypted item field
url         encrypted item field
username    encrypted item field, primary/default account username
password    encrypted item field, primary/default account password
notes       encrypted item field, shared Login notes
match_rules encrypted item field, shared autofill selectors
accounts    encrypted item field, optional secondary-account JSON
```

`accounts` plaintext before encryption:

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "4f3bc93a-4b32-4697-a2d1-9e5c6e8efb5d",
      "username": "work@example.com",
      "password": "secret-work"
    }
  ]
}
```

Rules:

- `accounts` stores secondary accounts only.
- `primary` is a reserved protocol ID and MUST NOT be accepted as a secondary account `id`.
- `version` MUST be `1` for this change.
- Secondary account `id`, `username`, and `password` MUST be non-empty after trimming where validation applies.
- Duplicate usernames MAY exist; duplicate secondary IDs MUST be rejected.
- Invalid/malformed `accounts` JSON MUST be rejected on create/update. During query/release, malformed legacy/tampered data MUST not expose secondary accounts; primary remains usable if valid.

### Export/import and migration

- No SQLite schema migration is required.
- No `FMT_VERSION` bump is required because the model adds an encrypted field row.
- `.vault` export/import V1 should preserve `accounts` automatically because `list_all_items_raw` and `import_item_raw` copy raw encrypted `item_fields` rows.
- Existing Logins without `accounts` behave as primary-only Logins.
- Existing duplicate Login items are not merged, deleted, or mutated.
- A future manual duplicate-to-account consolidation flow should be designed separately with explicit merge rules for title, URL, notes, match rules, favorite state, and metadata.

## Rust / Backend Changes

### `src-tauri/src/db.rs`

Add account model helpers near the existing extension/autofill section:

```rust
pub const FIELD_ACCOUNTS: &str = "accounts";
pub const PRIMARY_ACCOUNT_ID: &str = "primary";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginAccountsBlob {
    pub version: u8,
    pub accounts: Vec<LoginSecondaryAccount>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginSecondaryAccount {
    pub id: String,
    pub username: String,
    pub password: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoginAccountSummary {
    pub account_id: String,
    pub username: String,
    pub is_primary: bool,
}
```

Design responsibilities:

- `validate_login_accounts_blob(&LoginAccountsBlob) -> Result<(), DbError or String>` rejects malformed secondary payloads.
- `parse_login_accounts_json(raw: Option<String>) -> Result<Vec<LoginSecondaryAccount>, DbError>` treats missing/empty as `[]` and rejects unsupported versions.
- `serialize_login_accounts_blob(accounts)` writes canonical JSON with `version: 1`.
- `build_login_account_summaries(conn, dek, item_id)` decrypts primary `username` and optional `accounts`, then returns primary first.
- `resolve_login_account_fields(conn, dek, item_id, requested_fields, account_id)` resolves only `username` and `password` for `primary` or a selected secondary account.
- `search_by_url` returns `LoginSuggestion { id, title, match_rules, accounts }`.

The existing `decrypt_field` can stay private but should be reused. `get_login_fields` should either be replaced with account-aware resolution or wrapped by a new `get_login_account_fields` function. It must reject non-login items and should only return requested `username` / `password` keys for account-aware extension release.

### `src-tauri/src/commands.rs`

DTO changes:

```rust
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginAccountSummaryDto {
    pub account_id: String,
    pub username: String,
    pub is_primary: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginSuggestion {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
    pub accounts: Vec<LoginAccountSummaryDto>,
}
```

Command responsibilities:

- `create_item_inner` and `update_item_inner` validate `accounts` only when `category == "login"` or when an existing item is a Login.
- Validation must preserve current `match_rules` validation.
- For Login creates/updates, primary `username` and `password` remain required for this change's explicit validation path.
- Add `get_authorized_login_account_fields_inner(state, item_id, fields, current_url, account_id)` or extend the existing function with `account_id: Option<String>`.
- Keep the authorization guard order: normalize current URL, verify `auth_tokens` contains normalized host, verify item still matches current URL/path, then resolve account fields.
- If a Login has more than one account summary and `account_id` is missing, return an error.
- If `account_id` is unknown/removed, return an error and never fall back.

### `src-tauri/src/lib.rs`

The public Tauri `get_login_fields_by_id` command is currently unsafe for extension use because it lacks `current_url`. Keep it for legacy/internal compatibility if needed, but extension/native messaging must use the pipe path with URL context. If exposing account-aware field release to frontend tests, add a separate command rather than weakening the pipe-only authorization boundary.

## Native Messaging and Pipe Contracts

### Borsh pipe protocol

Update both `src-tauri/src/pipe_server.rs` and `src-tauri/native-host/src/bridge.rs` in lockstep:

```rust
pub enum BridgeRequest {
    Query { hostname: String },
    GetFields {
        item_id: String,
        fields: Vec<String>,
        current_url: String,
        account_id: Option<String>,
    },
    Authorize { hostname: String, pin: String },
    Ping,
}

pub struct LoginAccountSummary {
    pub account_id: String,
    pub username: String,
    pub is_primary: bool,
}

pub struct LoginSuggestion {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
    pub accounts: Vec<LoginAccountSummary>,
}
```

This is an internal app↔host protocol. Since both binaries are shipped together, update tests to assert byte-level roundtrips for the new variants rather than adding backward Borsh compatibility complexity.

### Native Messaging JSON protocol

Update `src-tauri/native-host/src/protocol.rs`:

```rust
pub struct NmRequest {
    pub action: String,
    pub hostname: Option<String>,
    pub url: Option<String>,
    pub id: Option<String>,
    pub fields: Option<Vec<String>>,
    pub account_id: Option<String>,
    pub pin: Option<String>,
    pub request_id: Option<String>,
}

pub struct LoginAccountSummaryDto {
    pub account_id: String,
    pub username: String,
    pub is_primary: bool,
}

pub struct LoginSuggestionDto {
    pub id: String,
    pub title: String,
    pub match_rules: Option<String>,
    pub accounts: Vec<LoginAccountSummaryDto>,
}
```

`request_to_bridge` must copy `account_id` from JSON `get_fields` to Borsh `GetFields`. The NM host remains crypto-free: it validates message shape, forwards the account token, serializes returned values, and never decrypts or synthesizes credentials.

## Frontend Login Editor Changes

### TypeScript DTOs

Update `src/types.ts`:

```ts
export const PRIMARY_ACCOUNT_ID = "primary" as const;

export interface LoginSecondaryAccount {
  id: string;
  username: string;
  password: string;
}

export interface LoginAccountsBlob {
  version: 1;
  accounts: LoginSecondaryAccount[];
}

export interface LoginAccountSummary {
  account_id: string;
  username: string;
  is_primary: boolean;
}

export interface LoginSuggestion {
  id: string;
  title: string;
  match_rules: string | null;
  accounts: LoginAccountSummary[];
}
```

Add pure helpers in a new `src/lib/loginAccounts.ts`:

- `parseLoginAccountsField(value?: string): LoginSecondaryAccount[]`
- `serializeLoginAccountsField(accounts): string`
- `createSecondaryAccount(): LoginSecondaryAccount`
- `validateLoginAccounts(primary, secondary): string | null`

The UI artifact strings must be Spanish and should live in `src/strings.ts`, likely under `strings.editor.accounts`.

### `src/screens/Editor.tsx`

Design changes:

- Keep the existing primary `username` / `password` rows as the primary/default account.
- Add a Login-only secondary accounts section in edit mode after the primary password row and before shared notes/match rules.
- Read mode displays the primary account plus secondary usernames; secondary passwords stay masked with reveal/copy controls where supported.
- Saving serializes secondary accounts into the encrypted `accounts` field. When there are no secondary accounts, either omit the field for new items or write an empty versioned blob consistently; implementation should prefer omission/empty string only if `update_item` gains a way to remove fields. Because current `update_item` is partial upsert and cannot delete a field row, implementers must handle removing the last secondary account explicitly, e.g. by writing `{ "version": 1, "accounts": [] }`.
- Deleting a secondary account removes it from local editor state. The primary account has no remove control.
- Duplicate username entries remain separate rows; UI may show duplicate entries as-is because stable IDs disambiguate selection internally.

Validation:

- Title remains required.
- Primary username/password are required for Login saves in this change.
- Each secondary username/password is required.
- Secondary account IDs must be stable across edits; generate IDs client-side for new accounts and let backend reject malformed IDs.

## Extension Flow

### Service worker (`extension/background/service-worker.js`)

Update request routing while preserving existing request-scoped behavior:

- `buildGetFields(id, fields, requestId, url, hostname, accountId)` includes `account_id` when provided.
- `handleMessage("get_fields")` accepts `message.account_id` and stores it in pending context.
- `tabContexts` should store the last query's `requestId`, `url`, `hostname`, and account summaries for informational popup state.
- Responses remain routed by `request_id`; unknown `request_id` responses continue to be ignored.
- `get_fields` still fails closed when current site context is missing.

### Content script (`extension/content/content-script.js`)

Replace `shouldShowPicker(count >= 2)` as the primary account-selection predicate with account-aware logic:

```js
function shouldShowAccountPicker(item) {
  return Array.isArray(item?.accounts) && item.accounts.length > 1;
}
```

Runtime behavior:

- For one matched item with one account: request `get_fields` with `account_id: "primary"` or omit account ID for legacy primary-only compatibility.
- For one matched item with multiple accounts: create a picker context tied to the detected form/request.
- For multiple matched Login items: do not attempt automatic duplicate migration. The first implementation may leave duplicate-item picker behavior unchanged/deferred, but must not conflate duplicate items with account selection.
- The picker displays Spanish UI copy and usernames only.
- Selection sends `get_fields` with selected `account_id`, item ID, current URL, hostname, and request ID through the service worker.
- On success, fill with the Login-level `match_rules` that came from the selected Login suggestion.
- On Escape, outside click, navigation, form removal, unknown account error, or superseded request, dismiss without requesting/filling credentials.
- Passwords enter content-script memory only after selected-account release succeeds and remain subject to the existing 30-second auto-clear behavior.

Form/request correlation should use a small in-memory picker context:

```js
{
  picker_id: "acct-...",
  request_id: "req-...",
  item_id: "...",
  match_rules: "...",
  url: window.location.href,
  hostname: window.location.hostname,
  passwordInput: WeakRef<HTMLInputElement>,
  usernameInput: WeakRef<HTMLInputElement>,
  createdAt: Date.now()
}
```

Before sending selected-account `get_fields`, verify the context is still current: same document URL, inputs still connected, and no newer picker has superseded it.

### Toolbar popup (`extension/popup/popup.js`)

Keep it informational. It may display matching Login titles and account counts/usernames if already in `tabContexts`, but it must not become the primary selected-account fill route in this change.

## Sequence Diagrams

### Query with account summaries

```text
Content Script       Service Worker       NM Host            Pipe Server / Rust DB
     | query(url, host)   |                  |                         |
     |------------------->| buildQuery       |                         |
     |                    |----------------->| BridgeRequest::Query    |
     |                    |                  |------------------------>|
     |                    |                  |              search_by_url(url)
     |                    |                  |              decrypt title/url/match_rules
     |                    |                  |              decrypt username/accounts
     |                    |                  |<------------------------|
     |                    |<-----------------| QueryResult usernames only
     |<-------------------| route by request_id                         |
```

### Selected-account credential release

```text
User          Content Script       Service Worker       NM Host        Rust Backend
 | select username   |                  |                  |                |
 |------------------>| validate context |                  |                |
 |                   | get_fields(account_id,url,request_id)          |
 |                   |----------------->|----------------->|--------------->|
 |                   |                  |                  | auth host?     |
 |                   |                  |                  | URL/path match?|
 |                   |                  |                  | account exists?|
 |                   |                  |                  | decrypt selected only
 |                   |                  |                  |<---------------|
 |                   |<-----------------|<-----------------| username/password
 |                   | fill selected account only                     |
```

## File Changes

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/src/db.rs` | Modify | Add account blob structs/helpers, account summaries on URL search, selected-account field resolution, validation tests, and export/import preservation tests. |
| `src-tauri/src/commands.rs` | Modify | Validate Login `accounts` payloads on create/update; expose account-aware DTOs; enforce selected-account release through authorization and URL/path re-checks. |
| `src-tauri/src/pipe_server.rs` | Modify | Extend Borsh `LoginSuggestion` and `GetFields` with account summaries and optional `account_id`; update dispatch. |
| `src-tauri/native-host/src/protocol.rs` | Modify | Extend JSON request/response DTOs with `account_id` and account summaries. |
| `src-tauri/native-host/src/bridge.rs` | Modify | Mirror Borsh protocol changes from the Tauri side. |
| `src-tauri/native-host/src/main.rs` | Modify | Forward `account_id` and serialize account-aware query responses. |
| `src/types.ts` | Modify | Add Login account DTOs and extend `LoginSuggestion`. |
| `src/lib/loginAccounts.ts` | Create | Pure parse/serialize/validate/generate helpers for editor state. |
| `src/lib/tauri.ts` | Modify | Update extension DTO typing; add helper wrappers only if frontend tests need account-aware command calls. |
| `src/strings.ts` | Modify | Add Spanish UI strings for secondary account section, validation, add/remove controls, and page picker if shared. |
| `src/screens/Editor.tsx` | Modify | Render/edit/read secondary Login accounts; serialize to `accounts`. |
| `src/screens/__tests__/Editor.test.tsx` | Modify | Add Login account editor coverage. |
| `extension/lib/messages.js` | Modify | Add `account_id` to `buildGetFields` and validation tests. |
| `extension/background/service-worker.js` | Modify | Route account-aware selected credential requests by tab/request context. |
| `extension/content/content-script.js` | Modify | Add account picker rendering, dismissal, stale-context checks, and selected-account fill flow. |
| `extension/popup/popup.js` | Modify | Optional informational account-count/username rendering only. |
| `extension/tests/extension.test.js` | Modify | Add account picker, stale selection, request routing, and no-password query tests. |
| `openspec/changes/multi-user-login-accounts/design.md` | Create | This design artifact. |

## Interfaces / Contracts

### Stored JSON field

```ts
type StoredLoginAccountsBlob = {
  version: 1;
  accounts: Array<{
    id: string;
    username: string;
    password: string;
  }>;
};
```

### Query response to extension

```json
{
  "action": "query_result",
  "request_id": "req-123",
  "items": [
    {
      "id": "login-item-id",
      "title": "Example",
      "match_rules": "{...}",
      "accounts": [
        { "account_id": "primary", "username": "main@example.com", "is_primary": true },
        { "account_id": "4f3b...", "username": "work@example.com", "is_primary": false }
      ]
    }
  ]
}
```

### Selected-account field request

```json
{
  "action": "get_fields",
  "request_id": "req-124",
  "id": "login-item-id",
  "fields": ["username", "password"],
  "hostname": "example.com",
  "url": "https://example.com/login",
  "account_id": "4f3b..."
}
```

### Selected-account field response

```json
{
  "action": "get_fields_result",
  "request_id": "req-124",
  "fields": {
    "username": "work@example.com",
    "password": "secret-work"
  }
}
```

Failed release returns an `error` response with the same `request_id` and no credential fields.

## Testing Strategy

| Layer | What to Test | Approach |
|-------|-------------|----------|
| Rust DB unit | `accounts` JSON parse/serialize/validate, duplicate username support, duplicate ID rejection, malformed blob handling, primary-only compatibility, account summaries without passwords, selected secondary resolution, raw export/import preservation | `cargo test` in `src-tauri/src/db.rs` tests using in-memory DB and existing raw export/import helpers |
| Rust command/security | Create/update validation, authorized primary-only release, selected secondary release, multi-account release without selection denied, unknown/removed account denied, URL/path mismatch denied, unauthorized site denied | Extend `commands.rs` tests using existing unlocked vault helpers and `get_authorized_login_account_fields_inner` |
| Pipe/NM protocol | Borsh roundtrip compatibility on both sides, JSON `account_id` forwarding, query response account summaries, host remains crypto-free and rejects malformed/unknown actions | Existing `pipe_server.rs`, `native-host/src/bridge.rs`, `protocol.rs`, and `main.rs` tests |
| Frontend unit/component | Editor adds/updates/removes secondary accounts, preserves primary, validates required fields, writes empty blob when last secondary is removed, read mode masks secondary passwords | Vitest + Testing Library in `src/screens/__tests__/Editor.test.tsx`; pure helper tests for `loginAccounts.ts` |
| Extension unit | Single-account autofill skips picker, multi-account item shows Spanish picker, picker lists usernames only, duplicate usernames are distinct, selected account routes `account_id`, Escape/outside click dismisses, stale form/nav selection fails closed, no passwords in query/picker state, 30-second auto-clear still works | Extend `extension/tests/extension.test.js` with jsdom and mocked Chrome runtime/NM responses |
| E2E/manual smoke | Full app + extension flow on a real login page with one account and multiple accounts | Use existing Playwright/Vitest E2E where practical; otherwise manual smoke until extension E2E harness is stable |

Strict TDD is intended for the implementation slices even though `openspec/config.yaml` still marks `strict_tdd: false` from stale greenfield initialization. Treat current `cargo test` and `npm test` as the authoritative automated test commands.

## Implementation Slices

Keep each PR under the 800 changed-line review budget.

1. **Backend model/protocol slice**
   - Add account structs/helpers, validation, account summaries, selected-account release, Borsh/JSON protocol updates, and Rust/NM tests.
   - No editor UI or page picker yet.
2. **Extension account picker slice**
   - Add account-aware service-worker routing and content-script picker/fill flow with stale-context tests.
   - Preserve single-account autofill.
3. **Vault editor UI slice**
   - Add secondary account management in `Editor.tsx`, helper module, Spanish strings, and component tests.
4. **Compatibility polish slice**
   - Optional popup informational display, duplicate-item deferred behavior notes, regression cleanup, and docs/spec archive.

## Rollback and Compatibility

- Rollback can disable creation/editing of secondary accounts and ignore `accounts` in extension query summaries while continuing to read primary `username`/`password`.
- Old vaults without `accounts` remain valid.
- New vaults with `accounts` remain readable by older app versions as long as older versions ignore unknown item fields; they will use the primary account only.
- Raw export/import preserves the new field without a format bump.
- If malformed account data exists, the system should not expose secondary accounts and should not block primary/default access when the primary fields are valid.
- Because no duplicate-item migration is performed, rollback does not need to reconstruct deleted or merged duplicate Logins.
- Internal Borsh protocol changes require the NM host and Tauri app to be updated together; stale host/app pairs should fail closed through protocol errors rather than returning credentials.

## Open Questions

- [ ] Should implementation introduce a field-delete primitive for `update_item`, or standardize on storing `{ "version": 1, "accounts": [] }` when the last secondary account is removed? The safer first slice is the empty blob because current DB update semantics are partial upsert only.
- [ ] Should duplicate Login items still get a minimal page-side item picker in a later change, or remain deferred until a manual consolidation design exists?
