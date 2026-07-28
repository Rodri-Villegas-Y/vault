# Tasks: Multi-User Login Accounts

Add optional secondary username/password accounts to a single Login item while preserving primary-only behavior, URL/path authorization, username-only query summaries, and fail-closed selected-account release.

## Review Workload Forecast

| Item | Forecast |
|------|----------|
| Estimated total changed lines | ~1,900-2,700 authored lines across Rust, TS/React, extension JS, and tests |
| 800-line review budget risk | High if implemented end-to-end in one PR |
| Chained PRs recommended | Yes |
| Decision needed before apply | No user decision needed; auto-slice into the work units below. If Slice 1 exceeds ~800 lines, split it at the storage/command versus protocol boundary. |

Recommended chained PR boundaries:

1. **Backend storage + command behavior** (~650-900 lines): encrypted `accounts` model, validation, summaries, selected-account release, Rust tests.
2. **Native Messaging / Tauri protocol** (~450-750 lines): Borsh + JSON protocol updates, host forwarding, stale mismatch fail-closed tests.
3. **Extension account picker** (~500-800 lines): account-aware service worker routing, page-side picker, stale-context tests.
4. **Vault Login editor UI** (~500-800 lines): helper module, Spanish UI strings, secondary-account editor/read behavior, account-aware copy/reveal tests.
5. **Compatibility polish / spec archive prep** (~150-300 lines): optional popup informational account display, smoke notes, regression cleanup.

## Dependencies and Stop Points

- Slice 1 is the foundation for every other slice.
- Slice 2 depends on Slice 1 account-aware command/data contracts.
- Slice 3 depends on Slice 2 query and `get_fields` protocol shapes.
- Slice 4 depends on Slice 1 storage validation and frontend DTO helpers; it can be developed after Slice 1 without waiting for Slice 3.
- Stop after each slice when focused tests pass and rollback boundaries are documented in implementation evidence.
- Do not implement automatic duplicate Login migration in any slice.

## Slice 1: Backend Storage and Command Behavior

### Phase 1: RED — model and validation tests

- [x] 1.1 Add failing Rust tests in `src-tauri/src/db.rs` for `accounts` JSON parse/serialize: missing/empty yields no secondary accounts; `version: 1` succeeds; unsupported versions fail.
- [x] 1.2 Add failing Rust tests in `src-tauri/src/db.rs` for validation: trimmed-empty `id`, `username`, or `password` fails; `primary` as secondary ID fails; duplicate secondary IDs fail; duplicate usernames remain valid and distinct.
- [x] 1.3 Add failing Rust tests in `src-tauri/src/commands.rs` proving Login create/update rejects malformed `accounts` payloads instead of persisting partial data.
- [x] 1.4 Add failing Rust tests in `src-tauri/src/commands.rs` for trim-vs-persist semantics: validation trims only to decide non-empty, but persisted usernames/passwords are not silently normalized or mutated.
- [x] 1.5 Add failing Rust tests proving malformed/tampered stored `accounts` data during query/release fails closed for account summaries and credential release, while the documented legacy no-field path still allows valid primary/default credentials after authorization and URL/path checks pass.

### Phase 2: GREEN — storage helpers

- [x] 1.6 In `src-tauri/src/db.rs`, add `FIELD_ACCOUNTS`, `PRIMARY_ACCOUNT_ID`, `LoginAccountsBlob`, `LoginSecondaryAccount`, and `LoginAccountSummary` near existing Login/autofill helpers.
- [x] 1.7 Implement `parse_login_accounts_json`, `serialize_login_accounts_blob`, and `validate_login_accounts_blob` with canonical `version: 1` output and explicit malformed payload errors.
- [x] 1.8 Implement `build_login_account_summaries(conn, dek, item_id)` returning primary first and secondary username-only summaries, with no password in summary structs or logs.
- [x] 1.9 Implement account-aware field resolution in `src-tauri/src/db.rs`, returning only requested `username`/`password` for `primary` or a selected secondary account.
- [x] 1.10 Update `search_by_url` result mapping in `src-tauri/src/db.rs` / `src-tauri/src/commands.rs` so Login suggestions include username-only `accounts` summaries after the existing site authorization gate succeeds.

### Phase 3: GREEN — command validation and credential release

- [x] 1.11 Extend `src-tauri/src/commands.rs` DTOs with `LoginAccountSummaryDto` and `accounts: Vec<LoginAccountSummaryDto>` on `LoginSuggestion`.
- [x] 1.12 Update `create_item_inner` and `update_item_inner` to validate `accounts` only for Login items while preserving current `match_rules` validation and primary username/password requirements.
- [x] 1.13 Add or extend `get_authorized_login_account_fields_inner(state, item_id, fields, current_url, account_id)` so authorization normalization, authorized-host lookup, URL/path match, and account resolution happen in that order.
- [x] 1.14 Enforce fail-closed selected-account semantics: primary-only Logins may resolve missing `account_id` to `primary`; multi-account Logins must reject missing, unknown, removed, or stale account IDs without fallback.
- [x] 1.15 Add tests proving unauthorized queries do not return usernames or account summaries before existing site authorization succeeds; authorization-preview payloads must remain title/host only.
- [x] 1.16 Add tests proving selected-account release denies missing authorization, URL/path mismatch, non-Login item IDs, unknown account IDs, removed account IDs, and requested fields outside `username`/`password`.
- [x] 1.17 Add raw export/import preservation tests showing encrypted `accounts` item_fields are copied without a `.vault` format bump and existing primary-only Logins remain readable.

### Phase 4: REFACTOR and stop point

- [x] 1.18 Refactor shared account helpers for small, private, testable functions; avoid broad command-surface changes unrelated to Login accounts.
- [x] 1.19 Run focused Rust tests for `db.rs` and `commands.rs`, then full `cargo test` if the slice remains under the review budget.
- [x] 1.20 Stop point: backend can create/update/query/release account-aware Login data safely, with no frontend/editor/extension picker changes yet.

Rollback boundary: remove account helper structs/functions, command DTO additions, and validation/release branches while leaving legacy primary `username`/`password` behavior untouched. Existing items with `accounts` should be ignored by older code paths.

## Slice 2: Native Messaging and Tauri Protocol

### Phase 1: RED — protocol tests

- [x] 2.1 Add failing Borsh roundtrip tests in `src-tauri/src/pipe_server.rs` and `src-tauri/native-host/src/bridge.rs` for account summaries and `GetFields { current_url, account_id }`.
- [x] 2.2 Add failing protocol tests that URL/path-sensitive fields use unambiguous `current_url` naming where they carry full URL semantics; if legacy `hostname` remains, tests must prove it carries the full URL including path.
- [x] 2.3 Add failing Native Messaging JSON/host tests: `src-tauri/native-host/src/main.rs::test_request_to_bridge_get_fields` covers `account_id` forwarding, `src-tauri/native-host/src/main.rs::test_bridge_to_nm_response_query_result` and `src-tauri/native-host/src/protocol.rs::test_write_and_read_roundtrip` cover account-aware query responses with no passwords, `src-tauri/native-host/src/protocol.rs::test_stdin_rejects_unknown_action` covers unknown-action JSON deserialization, and `src-tauri/native-host/src/main.rs::test_request_to_bridge_unknown_action` covers unknown-action rejection.
- [x] 2.4 Add a stale Tauri/native-host protocol mismatch test proving malformed/stale Borsh payloads fail as protocol errors and never return credential fields.

### Phase 2: GREEN — pipe and host contracts

- [x] 2.5 Update `src-tauri/src/pipe_server.rs` `BridgeRequest::Query` to carry a full current URL with unambiguous naming, or document/test the legacy field if renaming would be too risky for the slice.
- [x] 2.6 Update `BridgeRequest::GetFields` in both pipe definitions to include `current_url` and `account_id: Option<String>`.
- [x] 2.7 Update pipe `LoginSuggestion` and responses to include `LoginAccountSummary { account_id, username, is_primary }` and no passwords.
- [x] 2.8 Update `src-tauri/src/commands.rs` pipe dispatch to preserve the existing query authorization gate before returning username summaries and to call account-aware selected field release.
- [x] 2.9 Update `src-tauri/native-host/src/protocol.rs` request/response DTOs with `url`, `account_id`, `request_id`, and account summaries.
- [x] 2.10 Update `src-tauri/native-host/src/main.rs` and `src-tauri/native-host/src/bridge.rs` to forward `account_id` and serialize account summaries without decrypting, inspecting, logging, or synthesizing credentials.

### Phase 3: REFACTOR and stop point

- [x] 2.11 Keep Tauri app and native host protocol changes in lockstep; avoid backward Borsh compatibility code unless tests prove it is necessary.
- [x] 2.12 Run focused protocol/native-host tests and `cargo test`.
- [x] 2.13 Stop point: extension can query account summaries and request selected account fields through protocol, but page picker UI is not implemented yet.

Rollback boundary: revert pipe/native-host protocol shape changes together. Stale app/host pairs must fail closed with protocol errors, not partial credential release.

## Slice 3: Extension Background and Content-Script Account Picker

### Phase 1: RED — extension tests

- [x] 3.1 Add failing tests in `extension/tests/extension.test.js` proving `extension/lib/messages.js` `buildGetFields` includes `account_id`, `url/current_url`, `hostname` host context if still needed, and `request_id`.
- [x] 3.2 Add failing service-worker tests proving account-aware `get_fields` forwards selected `account_id`, current URL, host, and request ID from the originating tab context.
- [x] 3.3 Add failing tests proving service worker ignores unknown `request_id` responses and fails closed when current site context is missing.
- [x] 3.4 Add failing content-script tests for primary-only Login behavior: no picker, requests primary/default credentials, preserves existing match-rule fill behavior.
- [x] 3.5 Add failing content-script tests for multi-account picker: bottom-right Spanish UI, usernames only, duplicate usernames remain distinct, no passwords in picker DOM/state.
- [x] 3.6 Add failing stale-context tests: Escape, outside click, navigation, form removal, superseded/newer query request, unknown/removed account error, URL change, and multi-form response binding dismiss or route safely without requesting/filling stale credentials.
- [x] 3.7 Add failing test that selected credentials remain subject to existing 30-second in-memory auto-clear behavior.

### Phase 2: GREEN — background routing

- [x] 3.8 Update `extension/lib/messages.js` `buildGetFields(id, fields, requestId, url, hostname, accountId)` to include `account_id` only when provided and avoid ambiguous URL/hostname handling.
- [x] 3.9 Update `extension/background/service-worker.js` `handleMessage("get_fields")` to accept `message.account_id` and route by request-scoped tab context.
- [x] 3.10 Extend `tabContexts` to store the latest query `requestId`, current URL, host, Login suggestions, and account summaries for request validation and optional popup display.
- [x] 3.11 Preserve fail-closed behavior for missing site context, unknown request IDs, stale pending callbacks, and Native Messaging errors.

### Phase 3: GREEN — content-script picker

- [x] 3.12 Replace duplicate-item count picker as the primary account-selection predicate with `shouldShowAccountPicker(item)` based on `item.accounts.length > 1`; do not merge or migrate duplicate Login items.
- [x] 3.13 Add an in-memory picker context in `extension/content/content-script.js` tied to `request_id`, `item_id`, `match_rules`, `window.location.href`, host, and WeakRef form inputs.
- [x] 3.14 Render a bottom-right page-side picker with Spanish UI copy and username-only entries; each entry carries only an ephemeral selection token in DOM, mapped internally to the stable `account_id` without deriving identity from username text.
- [x] 3.15 Before selected-account `get_fields`, verify a trusted user gesture path, same document URL, connected originating inputs, active picker ID, and no newer request/query generation superseded the context.
- [x] 3.16 On selected-account success, fill only the selected account's username/password using Login-level `match_rules` from the matched suggestion, then dismiss picker and keep existing credential auto-clear.
- [x] 3.17 On dismissal/error/stale state/synthetic click, remove or ignore picker interaction and do not request, fill, fallback, or expose any credentials.

### Phase 4: REFACTOR and stop point

- [x] 3.18 Keep content-script picker helpers pure where practical and avoid coupling picker UI to toolbar popup state.
- [x] 3.19 Run `npm test -- extension/tests/extension.test.js` or the repo's focused extension test command, then full `npm test` if within budget.
- [x] 3.20 Stop point: extension can autofill primary-only Logins and page-pick selected accounts for multi-account Logins, with backend/protocol support already present.

Rollback boundary: remove account picker rendering and selected `account_id` routing while keeping existing primary-only `get_fields` behavior and request-scoped safeguards.

## Slice 4: Frontend Login Editor UI

### Phase 1: RED — helper and component tests

- [x] 4.1 Add failing tests for new `src/lib/loginAccounts.ts`: parse, serialize, create stable ID, validate required primary/secondary fields, duplicate username preservation, empty blob for last-secondary removal, and trim-vs-persist semantics.
- [x] 4.2 Add failing `src/screens/__tests__/Editor.test.tsx` tests for adding, updating, removing, and saving secondary accounts under a Login while preserving primary fields, notes, URL, and match rules.
- [x] 4.3 Add failing Editor tests proving primary/default account cannot be removed and removing a selected secondary account clears the local selection/submission state.
- [x] 4.4 Add failing Editor tests for Spanish validation/copy/reveal UI strings and required-field errors for secondary username/password.
- [x] 4.5 Add failing account-aware copy/reveal safety tests: secondary password reveal/copy must target a single selected account and must never call `copyField(item_id, "accounts")` or copy the whole `accounts` JSON blob.

### Phase 2: GREEN — types, helpers, strings

- [x] 4.6 Update `src/types.ts` with `PRIMARY_ACCOUNT_ID`, `LoginSecondaryAccount`, `LoginAccountsBlob`, `LoginAccountSummary`, and account-aware `LoginSuggestion` types.
- [x] 4.7 Create `src/lib/loginAccounts.ts` with `parseLoginAccountsField`, `serializeLoginAccountsField`, `createSecondaryAccount`, and `validateLoginAccounts`.
- [x] 4.8 Add Spanish UI strings in `src/strings.ts` for the secondary account section, add/remove controls, duplicate-safe labels, validation errors, and account-aware reveal/copy labels.
- [x] 4.9 Update `src/lib/tauri.ts` only if needed for typed account-aware commands; do not weaken extension/native credential authorization boundaries.

### Phase 3: GREEN — Editor behavior

- [x] 4.10 Update `src/screens/Editor.tsx` to parse `accounts` for Login items and keep stable secondary account IDs across edits.
- [x] 4.11 Render primary username/password as the non-removable primary/default account and render secondary account rows after primary password and before shared notes/match rules.
- [x] 4.12 In edit mode, support add/update/remove secondary accounts; when the last secondary account is removed, save `{ "version": 1, "accounts": [] }` unless a field-delete primitive is implemented in Slice 1.
- [x] 4.13 In read mode, display primary plus secondary usernames; mask secondary passwords by default and implement account-aware reveal/copy behavior that operates on the selected account only.
- [x] 4.14 Keep Login-level URL, notes, match rules, favorite state, title, and metadata global; do not introduce per-account notes, URL, rules, labels, TOTP, or metadata.
- [x] 4.15 Ensure create/update payloads omit `accounts` for non-Login items and reject malformed Login account payloads before invoking save where possible.

### Phase 4: REFACTOR and stop point

- [x] 4.16 Keep secondary account UI components small enough to review; extract private subcomponents only if `Editor.tsx` becomes hard to scan.
- [x] 4.17 Run focused Vitest/Testing Library tests for `loginAccounts.ts` and `Editor.test.tsx`, then full `npm test` if within budget.
- [x] 4.18 Stop point: desktop app can manage secondary accounts safely; extension behavior remains covered by Slice 3.

Rollback boundary: remove the helper module, secondary account UI state, and strings; keep primary Login editor fields and existing `copyField` behavior unchanged. Items with `accounts` remain readable as primary-only if UI ignores the field.

Post-Slice 4 warning remediation completed: secondary account read-mode copy now uses backend-owned guarded clipboard auto-clear, secondary account edit/read DOM identifiers use local index-based names instead of stable account IDs, and duplicate secondary account ID rejection is covered before save persistence calls.

## Slice 5: Popup Informational Display and Compatibility Polish

### Phase 1: RED — regression tests

- [x] 5.1 Add tests in `extension/tests/extension.test.js` proving `extension/popup/popup.js` remains informational and does not become the primary account-selection autofill route.
- [x] 5.2 Add regression tests or manual smoke checklist items for existing duplicate Login items remaining separate suggestions and not being auto-merged into accounts.
- [x] 5.3 Add smoke coverage for single-account and multi-account flows against a real login form if the existing extension E2E harness is stable; otherwise document manual smoke evidence.

### Phase 2: GREEN — polish

- [x] 5.4 Optionally update `extension/popup/popup.js` to display account counts/usernames from already available `tabContexts` data; do not expose passwords and do not trigger selected-account fills from the toolbar popup.
- [x] 5.5 Audit logs across Rust, native host, service worker, content script, and popup to ensure no passwords or secondary account JSON blobs are logged.
- [x] 5.6 Update implementation notes for rollback/compatibility: additive encrypted field, no format bump, stale native host/app fail-closed behavior, no duplicate migration.

### Phase 3: final verification stop point

- [x] 5.7 Run `cargo test` and `npm test`.
- [x] 5.8 Run `cargo fmt -- --check`, `cargo clippy -- -D warnings`, `npm run typecheck`/`tsc --noEmit`, and lint/format commands if available in this repo.
- [x] 5.9 Perform manual smoke: primary-only autofill, multi-account picker selection, stale picker dismissal, unauthorized query no username summaries, selected-account URL/path mismatch denied, Editor add/remove secondary accounts.
- [x] 5.10 Stop point: ready for SDD verify; do not archive specs until implementation verification passes.

Rollback boundary: optional popup and documentation polish can be reverted independently. Compatibility must continue to prefer primary/default credentials when secondary account data is absent or ignored.

Slice 5 compatibility polish completed: the toolbar popup now displays already-available account counts/usernames as read-only information only, without rendering account-selection controls or selected-account fill routes. Duplicate Login items remain separate suggestions and are not auto-merged. Log audit found no password or full secondary-account JSON logging in Rust/native-host/service-worker/content-script/popup paths; content-script diagnostics log booleans/target metadata only. Smoke evidence is automated because no stable packaged extension E2E/manual runtime harness exists in this repo: extension jsdom coverage exercises primary-only autofill, multi-account selected fill, stale picker dismissal, duplicate Login preservation, popup read-only behavior, and no password/account-id popup rendering; Rust/backend tests exercise unauthorized query gating and selected-account URL/path mismatch denial; Editor tests exercise add/remove secondary accounts.

Post-final 4R remediation completed: backend Login create validation now always requires non-empty primary username/password even when `accounts` is absent, with create/update behavior tests; extension form scanning no longer uses one global query generation to invalidate unrelated in-flight form responses, with a real `scanAndQueryForms` multi-form test; the username picker content now renders inside a closed shadow-root surface so page scripts can see only the host element rather than labels/order/selection tokens, while residual page-control risk is documented; frontend account parsing now throws on malformed/unsupported blobs instead of silently returning empty accounts; service-worker Native Messaging unavailable/disconnect paths now complete request-scoped callbacks with explicit errors; picker selection/render entry points were refactored around named option objects for auditability.

Post-final readability remediation completed: content-script match-rule selector lookup now delegates to `extension/content/field-matcher.js` as the single selector resolution/querying source of truth; duplicate local selector conversion/querying and unused first-visible input helpers were removed from `extension/content/content-script.js`; account-selection handlers and `renderAccountPicker` now accept only named option objects for picker security context. Focused extension coverage was updated to prove shared field-matcher delegation and object-form selection calls, and all legacy positional `renderAccountPicker(item, context, doc, runtime)` test callers were removed.

Post-final critical blocker remediation completed: authorization-success retry re-queries no longer register a noop content-script callback, so the authorized retry `query_result` routes to the originating tab/content script and reaches the primary autofill or multi-account picker path. CI now runs `npm test` in the frontend job and `cargo test --manifest-path Cargo.toml` in the Rust job while preserving the existing frontend build and Rust fmt/clippy/check gates.

Second final native review blocker remediation completed: CI now explicitly runs both app Rust tests and native-host Rust tests (`cargo test --manifest-path Cargo.toml` and `cargo test --manifest-path native-host/Cargo.toml`) while preserving fmt/clippy/check/build gates. Auth retry now carries content-script form context via `form_context_id` so retried `query_result` messages fill or render pickers against the originating form on multi-form pages. Native Messaging reconnect now broadcasts recovered `unlocked` state and content scripts clear processed-form state on unlock so existing forms are rescanned. Login account validation now returns a typed discriminated result with an exhaustive `Record<LoginAccountValidationCode, string>` UI mapping instead of raw string fallthroughs.

Third final blocker remediation completed: pipe-level `BridgeRequest::Authorize` now returns the same failed quick-PIN backoff delay as the Tauri command path and enforces it outside the `VaultState` lock before returning `AuthResult { authorized: false }`; stale or removed `form_context_id` `query_result` messages now fail closed in the content-script listener instead of falling back to `detectLoginForms(doc)[0]`; dead Native Messaging `pendingMessages` queue code was removed; repeated overlay CSS values were centralized for picker and auth indicators; duplicate Login item matches now render a page-side selectable picker that requests/fills the selected item/account without auto-merging duplicate items; local structured diagnostics counters were added for extension IPC/autofill/stale-context failure visibility without credential values.

Fourth final readability/resilience remediation completed: `buildGetFields` now accepts a named options object so request identity, current URL/site context, and selected account are explicit at call sites; frontend/extension Login account protocol literals now use named local constants for primary account ID and payload version where applicable; and the Rust timestamp bump test now asserts `updated_at` advances instead of relying on exact wall-clock second arithmetic.

Fifth final readability/resilience remediation completed: account picker and duplicate Login picker now share a single closed-shadow shell/lifecycle helper; Rust Login accounts payload version is centralized as `LOGIN_ACCOUNTS_PAYLOAD_VERSION`; auth retry exhaustion now emits a user-visible degraded timeout state with a content-script retry/rescan path; and primary/selected `get_fields` failures now surface a visible no-secret recovery indicator instead of silently failing.

Sixth final reliability/readability remediation completed: `get_fields` recovery retry now deterministically re-queries the affected visible form instead of depending on `scanAndQueryForms` against `_processedForms`; `handleQueryResponse` now accepts a named options object at runtime and test call sites; and secondary account edit/read rows use React keys based on stable account IDs while preserving local index-based DOM ids/htmlFor privacy.

Seventh final readability remediation completed: extension tests now import `PRIMARY_ACCOUNT_ID` from `extension/lib/messages.js` instead of redefining the protocol literal, the unused extension `LOGIN_ACCOUNTS_PAYLOAD_VERSION` export was removed, and unreachable Rust legacy denial helpers/tests were removed so only the real authorized native-messaging/account-aware production surface remains documented.

## Acceptance Criteria Coverage Checklist

- [x] Username summaries are not exposed before existing site authorization succeeds; unauthorized/auth-preview payloads remain title/host only.
- [x] URL/path-sensitive protocol fields avoid ambiguous `hostname` naming, or tests prove any legacy `hostname` field carries full current URL semantics including path.
- [x] Secondary-account copy/reveal behavior is account-aware and safe; it never copies/reveals the whole `accounts` JSON blob.
- [x] Backend model/protocol workload is monitored against the 800-line budget and split at storage/command versus protocol if needed.
- [x] Stale Tauri/native-host protocol mismatch fails closed and never returns credentials.
- [x] Validation trims only for non-empty checks while preserving persisted values; create/update reject malformed `accounts`; query/release fails closed on malformed stored `accounts`, while the documented no-field path keeps valid primary fallback usable after authorization.
- [x] Final 4R remediation verifies backend primary-only create/update validation, multi-form scan/query response binding, picker DOM hardening, frontend malformed account fail-closed parsing, and request-scoped Native Messaging failure errors.
- [x] Post-final readability remediation removes selector drift risk, dead private helpers, and legacy long account-selection/render overloads while preserving picker and account routing behavior.
- [x] Post-final critical blocker remediation verifies post-authorization retry delivery to the originating content script picker path and adds CI test gates for frontend and Rust regressions.
- [x] Second final native review blocker remediation verifies explicit native-host CI tests, multi-form auth retry form binding, Native Messaging reconnect/unlock rescan recovery, and typed exhaustive Login account validation mapping.
- [x] Third final blocker remediation verifies NM quick-PIN backoff enforcement, stale scoped query fail-closed behavior, dead queue removal, centralized overlay styles, duplicate Login selectable recovery, and local non-secret diagnostics counters.
- [x] Fourth final remediation verifies named `buildGetFields` call sites, shared/local account protocol constants, and resilient timestamp advancement assertions.
- [x] Fifth final remediation verifies shared picker shell/lifecycle, named Rust accounts payload version, auth retry timeout recovery UI, and visible `get_fields` failure/retry handling.
- [x] Sixth final remediation verifies deterministic processed-form retry re-query, named-object `handleQueryResponse` call sites, and stable account-ID-based secondary row keys without account IDs in DOM ids/htmlFor.
- [x] Seventh final remediation verifies no unused extension Login accounts payload-version export, shared test usage of `PRIMARY_ACCOUNT_ID`, and no unreachable Rust legacy denial helper surface.
