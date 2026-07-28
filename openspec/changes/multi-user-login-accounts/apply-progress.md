# Apply Progress: multi-user-login-accounts

## Current Batch

- Slice: Seventh final readability remediation — extension protocol constants cleanup and Rust legacy helper removal
- Mode: Standard TDD-preferred (strict TDD not active)
- Status: The two seventh-final readability findings are remediated. Extension tests import `PRIMARY_ACCOUNT_ID` from `extension/lib/messages.js`, the unused extension `LOGIN_ACCOUNTS_PAYLOAD_VERSION` export was removed, and unreachable Rust legacy denial helpers/tests were removed from `commands.rs` so production comments match the actual registered command surface. Specs are not archived and no commit was made.

## Completed Tasks

- 1.1 `accounts` parse/serialize tests
- 1.2 `accounts` validation tests
- 1.3 command create/update malformed `accounts` rejection tests
- 1.4 trim-vs-persist validation tests
- 1.5 malformed stored `accounts` fail-closed tests plus no-field primary fallback coverage
- 1.6 account constants and model structs
- 1.7 parse/serialize/validate helpers
- 1.8 username-only account summaries
- 1.9 account-aware username/password field resolution
- 1.10 pipe query suggestions include username-only `accounts` summaries only after the existing site authorization gate succeeds
- 1.11 command DTO account summaries
- 1.12 Login account validation on create/update, preserving legacy primary-only compatibility
- 1.13 account-aware authorized field release
- 1.14 fail-closed selected-account semantics
- 1.15 real pipe query authorization-gate test proves unauthorized queries return `AuthResult` and no account summaries/usernames
- 1.16 selected-account denial tests
- 1.17 encrypted raw export/import preservation tests
- 1.18 helper refactor boundary
- 1.19 focused and full Rust tests
- 1.20 backend stop point reached for account-aware create/update/query/release behavior
- 2.1 Borsh roundtrip tests for account summaries and `GetFields { current_url, account_id }`
- 2.2 unambiguous `current_url` naming for URL/path-sensitive pipe query and field-release payloads
- 2.3 Native Messaging JSON/host tests with exact coverage: `test_request_to_bridge_get_fields` covers `account_id` forwarding; `test_bridge_to_nm_response_query_result` and `test_write_and_read_roundtrip` cover account-aware query responses with no passwords; `test_stdin_rejects_unknown_action` covers unknown-action JSON deserialization; `test_request_to_bridge_unknown_action` covers unknown-action rejection
- 2.4 stale Tauri/native-host Borsh mismatch tests fail closed as protocol errors
- 2.5 pipe `BridgeRequest::Query` carries full `current_url`
- 2.6 pipe `BridgeRequest::GetFields` carries `current_url` and `account_id: Option<String>` in both Tauri and native-host definitions
- 2.7 pipe `LoginSuggestion` carries username-only `LoginAccountSummary` values
- 2.8 pipe dispatch preserves the existing authorization gate and uses account-aware selected field release
- 2.9 Native Messaging request/response DTOs carry `url`, `account_id`, `request_id`, and account summaries
- 2.10 native host forwards `account_id` and serializes account summaries without decrypting, inspecting, logging, or synthesizing credentials
- 2.11 Tauri app and native host protocol shapes kept in lockstep without backward Borsh compatibility shims
- 2.12 focused protocol/native-host tests and full `cargo test` run
- 2.13 Slice 2 stop point reached: extension protocol can query account summaries and request selected account fields; page picker UI remains deferred
- 3.1 `buildGetFields` tests cover `account_id`, full URL, host context, and `request_id`
- 3.2 service-worker selected-account routing test covers `account_id`, current URL, host, and generated request ID from the originating tab context
- 3.3 service-worker fail-closed coverage for unknown `request_id` responses and missing site context
- 3.4 primary-only content-script path skips picker, requests primary/default credentials, and keeps match-rule-compatible fill behavior
- 3.5 multi-account picker tests cover Spanish bottom-right UI, username-only entries, duplicate username preservation via internal account mapping, no stable account IDs in DOM, and no password exposure in picker DOM/state
- 3.6 stale-context tests cover Escape, outside click, form removal, URL change, superseded picker contexts/newer query generation, multi-form response binding, and unknown/removed account errors without fallback fill
- 3.7 selected-account fill still participates in the 30-second in-memory credential auto-clear behavior
- 3.8 `extension/lib/messages.js` `buildGetFields` accepts optional `accountId` and emits `account_id` only when provided
- 3.9 `extension/background/service-worker.js` accepts `message.account_id` for `get_fields` and forwards it through request-scoped Native Messaging context
- 3.10 tab contexts now retain latest query request ID, current URL, host, matches, and account summaries for popup/state compatibility
- 3.11 request routing preserves missing-site-context, unknown-request, stale-callback, and Native Messaging error fail-closed behavior
- 3.12 content script now uses `shouldShowAccountPicker(item)` for one matched Login with multiple accounts, leaving duplicate Login item behavior deferred
- 3.13 content script creates account picker contexts tied to query/request, item, match rules, current URL/host, and WeakRef form inputs
- 3.14 content script renders a bottom-right Spanish account picker with username-only buttons keyed by ephemeral DOM selection tokens mapped internally to stable `account_id`
- 3.15 selected-account requests verify trusted user-gesture entry, same URL, connected originating inputs, active picker identity, and non-superseded query generation before calling `get_fields`
- 3.16 selected-account success fills only returned username/password with Login-level match rules, dismisses the picker, and keeps credential auto-clear
- 3.17 dismissal, Native Messaging error, stale state, and synthetic click attempts avoid requesting/filling/falling back/exposing credentials
- 3.18 picker helpers are isolated in content script and not coupled to toolbar popup state
- 3.19 focused extension test, full frontend test suite, and frontend build passed
- 3.20 Slice 3 stop point reached: extension can autofill primary-only Logins and page-pick selected accounts for multi-account Logins; editor UI remains deferred
- 4.1 helper tests cover parsing, serialization, stable ID generation, primary/secondary required-field validation, duplicate username preservation, empty blob serialization, and trim-vs-persist semantics
- 4.2 Editor tests cover adding, updating, removing, and saving secondary accounts while preserving primary fields, notes, URL, and match rules
- 4.3 Editor tests prove the primary/default account has no remove control and removed secondary accounts are excluded from submission state
- 4.4 Editor tests cover Spanish validation/copy/reveal UI strings and secondary username/password required errors
- 4.5 account-aware copy/reveal tests prove secondary password reveal/copy targets only the selected account and never calls `copyField(item_id, "accounts")`
- 4.6 TypeScript account DTOs added in `src/types.ts`, including `PRIMARY_ACCOUNT_ID`, secondary account blob types, account summaries, and account-aware `LoginSuggestion`
- 4.7 `src/lib/loginAccounts.ts` helper module added for parse/serialize/create/validate behavior
- 4.8 Spanish UI strings added for the secondary-account section, controls, validation, and account-aware reveal/copy labels
- 4.9 `src/lib/tauri.ts` was not changed for Slice 4 because no frontend account-aware Tauri command was needed; extension/native credential boundaries remain unchanged
- 4.10 `Editor.tsx` parses `accounts` for Login items and keeps stable secondary account IDs across edit/revert/save state
- 4.11 primary username/password render as non-removable required fields; secondary rows render after the primary password and before shared notes/match-rule controls
- 4.12 edit mode supports add/update/remove and persists `{ "version": 1, "accounts": [] }` when the last existing secondary account is removed
- 4.13 read mode displays primary plus secondary accounts, masks secondary passwords by default, and uses account-local reveal/copy actions
- 4.14 Login-level URL, notes, match rules, title, favorite state, and metadata remain global; no per-account notes/rules/URLs/custom fields were introduced
- 4.15 non-Login save payloads omit `accounts`; Login saves validate primary and secondary accounts before invoking create/update where possible
- 4.16 secondary-account UI stayed within private `Editor.tsx` helper components plus a pure helper module; no broad component extraction was required
- 4.17 focused helper/Editor tests, full `npm test`, and `npm run build` passed
- 4.18 Slice 4 stop point reached: desktop app can manage secondary accounts safely; extension behavior remains covered by Slice 3
- 5.1 extension popup tests prove the toolbar popup remains informational and does not trigger selected-account autofill
- 5.2 duplicate Login regression coverage proves separate matching Login items remain separate suggestions and are not auto-merged into accounts
- 5.3 smoke coverage documented through the available automated harness because no stable packaged extension E2E/manual runtime harness exists in this repo
- 5.4 `extension/popup/popup.js` now displays already-available account counts/usernames without rendering passwords, account IDs, buttons, or fill routes
- 5.5 log audit completed across Rust, native host, service worker, content script, and popup; no password values or full secondary-account JSON blobs are logged
- 5.6 rollback/compatibility notes updated for additive encrypted field storage, no format bump, stale host/app fail-closed behavior, no duplicate migration, and independent popup rollback
- 5.7 final `cargo test`, native-host `cargo test`, and `npm test` passed
- 5.8 final `cargo fmt -- --check`, `cargo clippy -- -D warnings`, native-host `cargo clippy -- -D warnings`, and `npm run build` (`tsc && vite build`) passed
- 5.9 smoke checklist covered by automated evidence: primary-only autofill, multi-account picker selection, stale picker dismissal, unauthorized query no username summaries, selected-account URL/path mismatch denial, and Editor add/remove secondary accounts
- 5.10 stop point reached: implementation is ready for SDD verify; specs remain unarchived

## Review Warning Remediation

### Final 4R Finding Fixes

- Fixed backend Login create validation so primary `username` and `password` are always required for Login creates, even when the optional `accounts` field is absent; added create/update behavior tests and updated existing integration fixtures to satisfy the stricter Login contract.
- Reworked content-script runtime form scanning so each `scanAndQueryForms` query is bound to its originating form through request-local in-flight context instead of using a single global picker generation that made earlier valid responses stale.
- Hardened the account picker DOM surface by rendering visible Spanish username choices inside a closed shadow root hosted by the content script. Page scripts can still observe/remove/cover the host element, but cannot directly read labels/order/selection tokens from normal DOM traversal or trigger selection through page-visible buttons.
- Changed frontend `parseLoginAccountsField` to fail closed by throwing on malformed JSON, unsupported versions, or malformed account entries rather than returning an empty secondary list that could overwrite imported/tampered blobs on save.
- Changed service-worker Native Messaging failure handling so unavailable host, disconnect, and fatal states return explicit request-scoped `error` responses to pending callbacks instead of queuing/clearing them silently.
- Refactored picker render/selection entry points toward named option objects while preserving existing test compatibility wrappers. The final compatibility wrapper for `renderAccountPicker(item, context, doc, runtime)` was removed in the remaining readability pass.

### Post-Final Readability Finding Fixes

- Consolidated match-rule selector lookup in `extension/content/content-script.js` behind `globalThis.VaultFieldMatcher.findElement`, making `extension/content/field-matcher.js` the single selector conversion/querying source of truth loaded by the manifest before the content script.
- Removed duplicate local `_selectorToCss` / selector querying logic and the unused `_findFirstVisibleTextInput` / `_findFirstVisiblePasswordInput` helpers from `extension/content/content-script.js`.
- Collapsed `handleAccountSelectionToken`, `handleAccountSelection`, and `renderAccountPicker` to named parameter objects only, removing legacy positional overload branching for the security-sensitive picker context.
- Updated extension tests to load `field-matcher.js` before `content-script.js`, prove shared field-matcher delegation, and call account-selection/render helpers with object-form context.
- Removed all legacy positional `renderAccountPicker(item, context, doc, runtime)` test callers; runtime content-script calls already use `renderAccountPicker({ item, context, doc, runtime })`.

### Post-Final Critical Blocker Fixes

- Fixed `extension/background/service-worker.js` so the authorization-success re-query is registered without a noop `sendResponse`; the subsequent `query_result` has no pending callback to consume it and therefore routes to the originating content-script tab.
- Added behavior-level extension regression coverage proving an auth-required query followed by authorization success delivers the retry `query_result` to the originating content script and triggers the multi-account picker path.
- Updated `.github/workflows/ci.yml` to run `npm test` before the existing frontend build and `cargo test --manifest-path Cargo.toml` after existing Rust fmt/clippy/check gates.

### Second Final Native Review Blocker Fixes

- Updated `.github/workflows/ci.yml` to explicitly run both app Rust tests and native-host Rust tests (`cargo test --manifest-path Cargo.toml` and `cargo test --manifest-path native-host/Cargo.toml`) while preserving frontend build/test and Rust fmt/clippy/check gates.
- Carried content-script form context across auth retry with `form_context_id`, including retry pending response context and routed `query_result` messages, so multi-form pages fill the originating form instead of falling back to the first detected form.
- Broadcast recovered `unlocked` state after successful Native Messaging reconnect and reset content-script processed-form tracking on unlock so existing forms can be rescanned after passive/locked state.
- Replaced raw Login account validation string returns with a typed discriminated union result and exhaustive `Record<LoginAccountValidationCode, string>` UI mapping so new validation branches cannot silently fall through at compile time.

### Third Final Blocker Fixes

- Added a shared pipe-authorize helper so wrong quick-PIN attempts through Native Messaging return `AuthResult { authorized: false }`, increment the quick-PIN failure state, expose the computed backoff delay to the dispatch path, and sleep outside the `VaultState` lock before responding.
- Changed scoped content-script `query_result` delivery so messages with an unknown, stale, or removed `form_context_id` are ignored/fail closed and cannot fill a newly detected first form after SPA/form churn.
- Removed the unused Native Messaging `pendingMessages` queue and flush path; request-scoped errors now remain the only reconnect/failure behavior.
- Centralized repeated injected-overlay style strings into content-script constants reused by account picker, duplicate Login picker, and auth indicators while preserving the same visual surface.
- Replaced the duplicate Login `show_picker` dead-end with a closed-shadow page-side duplicate Login picker that keeps separate Login items separate, lets the user choose a specific item/account, and requests/fills through the existing authorized `get_fields` path.
- Added local non-secret diagnostics counters in the service worker and content script for IPC connection/send/disconnect/unknown-response errors, stale scoped query results, duplicate picker display, stale picker selections, and autofill failures.

### Fourth Final Readability/Resilience Fixes

- Replaced `extension/lib/messages.js` `buildGetFields(id, fields, requestId, url, hostname, accountId)` with `buildGetFields({ id, fields, requestId, url, hostname, accountId })`, making request identity, current URL/site context, and account selection explicit at call sites.
- Added/used account protocol constants for the primary account ID and Login accounts payload version in frontend/extension code where applicable, avoiding duplicated business/protocol literals while leaving unrelated UI variant literals unchanged.
- Changed `db::tests::update_item_changes_fields_and_bumps_timestamp` to assert `after.updated_at > before.updated_at` with a diagnostic message, removing nondeterministic exact second-boundary arithmetic.

### Fifth Final Readability/Resilience Fixes

- Extracted `createPickerShell` in `extension/content/content-script.js` so `renderAccountPicker` and `renderDuplicateLoginPicker` share host creation, closed shadow root, `data-vault-account-picker` setup, document listeners, cleanup, remove override, append flow, and active picker element tracking.
- Added `LOGIN_ACCOUNTS_PAYLOAD_VERSION` in `src-tauri/src/db.rs` and used it in Login accounts blob validation, serialization, and relevant tests instead of hard-coded Rust version literals.
- Changed auth retry exhaustion in `extension/background/service-worker.js` to emit `state_changed: auth_timeout` to the originating tab, update diagnostics, stop retry deterministically at `AUTH_RETRY_MAX_ATTEMPTS`, and let the content script show a Spanish degraded-state recovery prompt with a retry/rescan button.
- Added visible `get_fields` recovery handling in `extension/content/content-script.js` for primary-only single-match autofill and selected account/duplicate Login picker paths when `runtime.lastError`, `error`, or malformed/non-`get_fields_result` responses occur. The recovery UI uses generic Spanish copy and never renders credential values.

### Sixth Final Reliability/Readability Fixes

- Changed selected-account and primary-only `get_fields` recovery retries to re-query the affected still-connected form through `notifyBackground`, bypassing the `_processedForms` scan guard that already marked the form during the original query.
- Converted `handleQueryResponse(response, doc, runtime, location, originatingForm)` to `handleQueryResponse({ response, doc, runtime, location, originatingForm })` and updated runtime/test callers so transaction-sensitive arguments are named.
- Changed secondary account edit/read React row keys to use stable account IDs for valid account lists, with duplicate-ID fallback only for malformed data already rejected before save; field names/DOM ids still use local index-based values and do not expose stable account IDs.

### Seventh Final Readability Fixes

- Removed the unused `LOGIN_ACCOUNTS_PAYLOAD_VERSION` export from `extension/lib/messages.js`; extension account payload-version constants remain centralized only where currently used (`src/types.ts` and Rust `db.rs`).
- Changed `extension/tests/extension.test.js` to import `PRIMARY_ACCOUNT_ID` from `extension/lib/messages.js` instead of redefining the protocol literal locally.
- Removed unreachable Rust `search_logins_by_hostname_inner` / `get_login_fields_inner` denial helpers and their helper-only test from `src-tauri/src/commands.rs`; the real production surface remains the native-messaging pipe plus account-aware authorized field release.
- Updated stale Rust DTO comments that named removed legacy command wrappers.

### Post-Slice 2 Review Finding Fixes

- Removed the exposed legacy Tauri invoke surface for `search_logins_by_hostname` and `get_login_fields_by_id` from `src-tauri/src/lib.rs`; stale inner callers now fail explicitly instead of releasing account summaries or credentials without pipe authorization/current URL context.
- Kept account-aware credential release on `get_authorized_login_account_fields_inner`, preserving authorization-token, current URL/path, and safe `account_id` behavior for multi-account Logins.
- Moved pipe auth-request and authorized event emission outside the `VaultState` mutex boundary. The pipe query path now captures the preview payload while locked, drops the lock, then emits `vault://external-auth-request`.
- Corrected task/progress wording for task 2.3 to name the exact Native Messaging tests that prove `account_id` forwarding, account-aware query response serialization, no-password query responses, and unknown-action rejection.

### Earlier Slice 1/2 Remediation

- Malformed/corrupted stored `accounts` now fails closed in `build_login_account_summaries` and account-aware credential release. The legacy/no-field path remains documented and tested for primary-only Logins.
- `LoginAccountsBlob` and `LoginSecondaryAccount` now use `serde(deny_unknown_fields)`, so account JSON with unknown top-level or per-account fields is rejected before persistence instead of preserving ambiguous raw JSON.
- The misleading direct-command test was renamed to `direct_search_login_suggestions_include_username_only_account_summaries` during Slice 1; Slice 2 adds real pipe/native-messaging authorization-gate coverage for task 1.15.
- Slice 2 closes the remaining authorization-gate warning: `handle_pipe_query` now returns `AuthResult { authorized: false }` and emits only host/title preview data before authorization; account summaries are mapped only for authorized query results.
- URL-bearing pipe query fields were renamed from ambiguous `hostname` to `current_url`; `Authorize` continues to use `hostname` because it carries host-only authorization context.
- Stale Tauri/native-host pairs that send old `GetFields` Borsh payloads without `account_id` now fail deserialization instead of reaching credential release.

### Post-Slice 4 Review Finding Fixes

- Routed secondary account username/password copy in `Editor.tsx` through a new backend `copy_login_account_field` command and TypeScript wrapper, reusing the vault-owned guarded clipboard auto-clear path instead of direct `navigator.clipboard.writeText`.
- Replaced stable secondary `account.id` usage in edit/read DOM-facing field names with local index-based names, while retaining stable IDs only for React state updates and persistence/account-copy payloads.
- Added deterministic helper, UI, and backend coverage proving duplicate secondary account IDs are rejected before `createItem`/`updateItem` persistence and that account-aware copy does not copy the whole `accounts` blob.

## Not Completed in This Batch

- None for the accepted Slice 5 scope. Real browser/manual extension smoke was not run because this repo does not provide a stable packaged extension E2E/manual runtime harness; equivalent smoke scenarios are covered by automated jsdom/frontend/Rust tests and are documented below for SDD verify follow-up.

## Work Unit Evidence

| Evidence | Result |
|---|---|
| Focused test command and exact result | `cargo test login_accounts`; `cargo test account_summaries`; `cargo test account_aware`; `cargo test primary_only_login_without_accounts_field_still_releases_primary_fields`; `cargo test create_and_update_login_reject_malformed_accounts_without_partial_persistence`; `cargo test direct_search_login_suggestions_include_username_only_account_summaries` — all passed. |
| Runtime harness command/scenario and exact result | `cargo test` from `src-tauri` — passed: 190 unit tests, 38 integration tests, 0 doc tests. Existing warning remains in `tests/integration.rs:759` for unused variable `err`. |
| Rollback boundary | Revert `src-tauri/src/db.rs` account constants/models/helpers/search summary changes and `src-tauri/src/commands.rs` account DTO/validation/account-aware release changes; legacy primary `username`/`password` and existing `get_login_fields` remain separate. |

### Slice 2 — Native Messaging / Tauri Protocol

| Evidence | Result |
|---|---|
| Focused test command and exact result | `cargo test pipe_query_auth_gate_hides_account_summaries_until_site_authorized` — passed; `cargo test bridge_request_all_variants_borsh_roundtrip` — passed; `cargo test stale_getfields_payload_without_account_id_fails_closed` — passed; `cargo test test_request_to_bridge_get_fields` / `test_bridge_to_nm_response_query_result` / `test_write_and_read_roundtrip` were included in native-host focused/full runs and passed. |
| Runtime harness command/scenario and exact result | `cargo test` from `src-tauri` — passed: 192 unit tests, 38 integration tests, 0 doc tests. `cargo test` from `src-tauri/native-host` — passed: 32 tests. Existing warning remains in `src-tauri/tests/integration.rs:765` for unused variable `err`. |
| Rollback boundary | Revert protocol-only changes in `src-tauri/src/pipe_server.rs`, `src-tauri/src/commands.rs` pipe dispatch/helper mapping, `src-tauri/native-host/src/{bridge.rs,main.rs,protocol.rs}`, and compatibility test updates in `src-tauri/src/lib.rs`; retain Slice 1 storage/command helpers if rolling back only Slice 2. |

### Post-Slice 2 Review Finding Fixes

| Evidence | Result |
|---|---|
| Focused test command and exact result | `cargo test legacy_extension_invoke_surfaces_are_disabled` — passed; `cargo test pipe_query_auth_gate_hides_account_summaries_until_site_authorized` — passed; `cargo test authorized_account_release_enforces_selection_url_authorization_and_field_allow_list` — passed. |
| Runtime harness command/scenario and exact result | `cargo test` from `src-tauri` — passed: 193 unit tests, 38 integration tests, 0 doc tests. `cargo test` from `src-tauri/native-host` — passed: 32 tests. `npm test` from repo root — passed: 23 files, 281 tests. `npm run build` from repo root — passed. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:765` and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx`. |
| Rollback boundary | Revert the removal/denial of legacy Tauri invoke commands in `src-tauri/src/lib.rs`, `src-tauri/src/commands.rs`, and matching stale frontend wrappers in `src/lib/tauri.ts` / `src/types.ts`; revert the pipe dispatch lock-boundary change independently if needed. |

### Slice 3 — Extension Background and Content-Script Account Picker

| Evidence | Result |
|---|---|
| Focused test command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 test file, 98 tests. |
| Runtime harness command/scenario and exact result | `npm test` from repo root — passed: 23 files, 293 tests. `npm run build` from repo root — passed (`tsc && vite build`). Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. |
| Rollback boundary | Revert Slice 3 changes in `extension/lib/messages.js`, `extension/background/service-worker.js`, `extension/content/content-script.js`, and `extension/tests/extension.test.js`; this removes selected-account extension routing and page picker while retaining Slice 1/2 backend/protocol support and legacy primary-only behavior. |

### Post-Slice 3 Review Finding Fixes

| Evidence | Result |
|---|---|
| Focused test command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 test file, 101 tests. |
| Runtime harness command/scenario and exact result | `npm test` from repo root — passed: 23 files, 296 tests. `npm run build` from repo root — passed (`tsc && vite build`). Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. |
| Rollback boundary | Revert the review-remediation changes in `extension/content/content-script.js` and `extension/tests/extension.test.js`; this restores the prior Slice 3 picker behavior only and does not affect Slice 1/2 backend/protocol support. |

### Slice 4 — Frontend Login Editor UI

| Evidence | Result |
|---|---|
| Focused test command and exact result | `npm test -- src/lib/__tests__/loginAccounts.test.ts src/screens/__tests__/Editor.test.tsx` — passed: 2 test files, 38 tests. |
| Runtime harness command/scenario and exact result | `npm test` from repo root — passed: 24 files, 307 tests. `npm run build` from repo root — passed (`tsc && vite build`). Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. |
| Rollback boundary | Revert Slice 4 changes in `src/types.ts`, `src/lib/loginAccounts.ts`, `src/lib/__tests__/loginAccounts.test.ts`, `src/strings.ts`, `src/screens/Editor.tsx`, and `src/screens/__tests__/Editor.test.tsx`; this removes secondary-account editor/read UI while retaining Slice 1/2/3 backend, protocol, and extension support. |

### Post-Slice 4 Review Finding Fixes

| Evidence | Result |
|---|---|
| Focused test command and exact result | `npm test -- src/lib/__tests__/loginAccounts.test.ts src/screens/__tests__/Editor.test.tsx` — passed: 2 test files, 41 tests. `cargo test copy_login_account_field_uses_guarded_clipboard_for_selected_secondary_field` — passed: 1 targeted Rust test. |
| Runtime harness command/scenario and exact result | `npm test` from repo root — passed: 24 files, 310 tests. `npm run build` from repo root — passed (`tsc && vite build`). `cargo test` from `src-tauri` — passed: 194 unit tests, 38 integration tests, 0 doc tests. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:765` and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx`. |
| Rollback boundary | Revert the post-Slice 4 remediation changes in `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src/lib/tauri.ts`, `src/screens/Editor.tsx`, `src/screens/__tests__/Editor.test.tsx`, and `src/lib/__tests__/loginAccounts.test.ts`; this restores the previous secondary account read-copy behavior and DOM naming only, without removing the broader Slice 4 editor feature. |

### Slice 5 — Popup Informational Display and Compatibility Polish

| Evidence | Result |
|---|---|
| Focused test command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 test file, 104 tests. Added coverage for read-only popup account summaries, no popup `get_fields` route, no password/account-id popup rendering, and duplicate Login items staying separate suggestions. |
| Runtime harness command/scenario and exact result | `npm test` from repo root — passed: 24 files, 313 tests. `npm run build` from repo root — passed (`tsc && vite build`). `cargo test` from `src-tauri` — passed: 194 unit tests, 38 integration tests, 0 doc tests. `cargo test` from `src-tauri/native-host` — passed: 32 tests. |
| Format/lint/typecheck exact result | `cargo fmt -- --check` from `src-tauri` — passed. `cargo clippy -- -D warnings` from `src-tauri` — passed after removing two redundant `map_err(VaultError::from)` calls in `src-tauri/src/commands.rs`. `cargo clippy -- -D warnings` from `src-tauri/native-host` — passed. `npm run build` covers `tsc` and passed. No npm lint/Prettier scripts exist in `package.json`. |
| Smoke checklist evidence | Automated harness evidence covers primary-only autofill, multi-account picker selection, stale picker dismissal, unauthorized query no username summaries, selected-account URL/path mismatch denied, and Editor add/remove secondary accounts. Real browser/manual extension smoke was not run because no stable packaged extension E2E/manual runtime harness exists in this repo. |
| Log audit result | Rust/native-host logs only action names, host/path-safe diagnostics, pipe/token paths, or errors; service-worker/content-script/popup logs do not include password values or full secondary-account JSON blobs. Content-script autofill diagnostics log target metadata and booleans such as `passwordProvided`/`passwordValuePresent`, not credential values. |
| Rollback boundary | Revert Slice 5 changes in `extension/popup/popup.js`, `extension/popup/popup.css`, `extension/tests/extension.test.js`, and the redundant `map_err` cleanup in `src-tauri/src/commands.rs`; this removes optional popup account-summary display and compatibility test polish while retaining Slice 1/2/3/4 account behavior. |

### Final 4R Remediation

| Evidence | Result |
|---|---|
| Focused test command and exact result | `cargo test login_create_requires_primary_username_and_password_without_accounts_blob; cargo test login_update_rejects_empty_primary_username_without_accounts_blob` — both passed. `npm test -- extension/tests/extension.test.js src/lib/__tests__/loginAccounts.test.ts` — passed: 2 files, 115 tests. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 317 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rust/native-host command and exact result | `cargo fmt -- --check` from `src-tauri` — passed. `cargo test` from `src-tauri` — passed: 196 unit tests, 38 integration tests, 0 doc tests; existing unused `err` warning remains in integration tests. `cargo clippy -- -D warnings` from `src-tauri` — passed. `cargo test` and `cargo clippy -- -D warnings` from `src-tauri/native-host` — passed: 32 tests. |
| Rollback boundary | Revert the final 4R remediation changes in `src-tauri/src/commands.rs`, `src-tauri/tests/integration.rs`, `extension/content/content-script.js`, `extension/background/service-worker.js`, `extension/tests/extension.test.js`, `src/lib/loginAccounts.ts`, `src/lib/__tests__/loginAccounts.test.ts`, plus this progress/tasks update. |

### Post-Final Readability Remediation

| Evidence | Result |
|---|---|
| Focused extension command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 file, 108 tests. Added/updated coverage for shared field-matcher selector delegation and named-object account-selection calls. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 318 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rollback boundary | Revert the readability-only changes in `extension/content/content-script.js`, `extension/tests/extension.test.js`, and this progress/tasks update; this restores the previous final-4R runtime behavior but reintroduces the maintainability warnings. |

### Remaining Readability Warning Remediation

| Evidence | Result |
|---|---|
| Focused extension command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 file, 108 tests. Coverage now exercises only the options-object `renderAccountPicker({ item, context, doc, runtime })` API; no positional picker render calls remain in tests. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 318 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rollback boundary | Revert the remaining readability-only changes in `extension/content/content-script.js`, `extension/tests/extension.test.js`, and this progress/tasks update; this restores the legacy positional `renderAccountPicker` compatibility path and the readability warning. |

### Post-Final Critical Blocker Remediation

| Evidence | Result |
|---|---|
| Focused extension command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 file, 109 tests. Added coverage for post-authorization retry delivery to the originating content script and multi-account picker path. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 319 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rust/CI gate command and exact result | `cargo test --manifest-path src-tauri/Cargo.toml` — passed: 196 unit tests, 38 integration tests, 0 doc tests; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed. `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` — passed. `cargo check --manifest-path src-tauri/Cargo.toml` — passed. |
| Rollback boundary | Revert the critical-blocker changes in `extension/background/service-worker.js`, `extension/tests/extension.test.js`, `.github/workflows/ci.yml`, and this progress/tasks update; this restores the prior auth retry routing behavior and removes the new CI test gates. |

### Second Final Native Review Blocker Remediation

| Evidence | Result |
|---|---|
| Focused command and exact result | `npm test -- extension/tests/extension.test.js src/lib/__tests__/loginAccounts.test.ts src/screens/__tests__/Editor.test.tsx` — passed: 3 files, 156 tests. Added coverage for explicit form-context auth retry delivery, NM reconnect unlocked broadcast/rescan, and typed validation identity branches. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 324 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rust/CI gate command and exact result | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed. `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` — passed. `cargo check --manifest-path src-tauri/Cargo.toml` — passed. `cargo test --manifest-path src-tauri/Cargo.toml` — passed: 196 unit tests, 38 integration tests, 0 doc tests; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. `cargo test --manifest-path src-tauri/native-host/Cargo.toml` — passed: 32 tests. `cargo clippy --manifest-path src-tauri/native-host/Cargo.toml -- -D warnings` — passed. |
| Rollback boundary | Revert the second final blocker changes in `.github/workflows/ci.yml`, `extension/background/service-worker.js`, `extension/content/content-script.js`, `extension/tests/extension.test.js`, `src/lib/loginAccounts.ts`, `src/lib/__tests__/loginAccounts.test.ts`, `src/screens/Editor.tsx`, and this progress/tasks update. |

### Third Final Blocker Remediation

| Evidence | Result |
|---|---|
| Focused command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 file, 116 tests. Added/updated coverage for stale/unknown `form_context_id` fail-closed behavior, SPA removed-form scoped response ignore, duplicate Login selectable recovery picker, and non-secret diagnostics counters. `cargo test pipe_authorize_wrong_quick_pin_enforces_backoff_delay --manifest-path src-tauri/Cargo.toml` — passed: 1 targeted Rust test. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 327 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rust/native-host command and exact result | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed after running `cargo fmt`. `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` — passed. `cargo check --manifest-path src-tauri/Cargo.toml` — passed. `cargo test --manifest-path src-tauri/Cargo.toml` — passed: 197 unit tests, 38 integration tests, 0 doc tests; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. `cargo test --manifest-path src-tauri/native-host/Cargo.toml` — passed: 32 tests. `cargo clippy --manifest-path src-tauri/native-host/Cargo.toml -- -D warnings` — passed. |
| Rollback boundary | Revert the third final blocker changes in `src-tauri/src/commands.rs`, `extension/background/service-worker.js`, `extension/content/content-script.js`, `extension/tests/extension.test.js`, and this progress/tasks update; this restores the previous final-review behavior but reintroduces the six blockers. |

### Fourth Final Readability/Resilience Remediation

| Evidence | Result |
|---|---|
| Focused command and exact result | `npm test -- extension/tests/extension.test.js src/lib/__tests__/loginAccounts.test.ts src/screens/__tests__/Editor.test.tsx` — passed: 3 files, 159 tests. `cargo test update_item_changes_fields_and_bumps_timestamp --manifest-path src-tauri/Cargo.toml` — passed: 1 targeted Rust test; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 327 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rust/native-host command and exact result | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed. `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` — passed. `cargo check --manifest-path src-tauri/Cargo.toml` — passed. `cargo test --manifest-path src-tauri/Cargo.toml` — passed: 197 unit tests, 38 integration tests, 0 doc tests; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. `cargo test --manifest-path src-tauri/native-host/Cargo.toml` — passed: 32 tests. `cargo clippy --manifest-path src-tauri/native-host/Cargo.toml -- -D warnings` — passed. |
| Rollback boundary | Revert the fourth final remediation changes in `extension/lib/messages.js`, `extension/background/service-worker.js`, `extension/content/content-script.js`, `extension/tests/extension.test.js`, `src/types.ts`, `src/lib/loginAccounts.ts`, `src/lib/__tests__/loginAccounts.test.ts`, `src/screens/__tests__/Editor.test.tsx`, `src-tauri/src/db.rs`, and this progress/tasks update. |

### Fifth Final Readability/Resilience Remediation

| Evidence | Result |
|---|---|
| Focused command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 file, 119 tests. Added/updated coverage for auth retry timeout degraded-state delivery, content-script auth timeout retry/rescan UI, primary-only `get_fields` runtime failure visible retry, and selected-account error visible recovery. `cargo test --manifest-path src-tauri/Cargo.toml login_accounts_parse_serialize_missing_empty_and_versioned_blob` — passed: 1 targeted Rust test; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 330 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rust/native-host command and exact result | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed. `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` — passed. `cargo check --manifest-path src-tauri/Cargo.toml` — passed. `cargo test --manifest-path src-tauri/Cargo.toml` — passed: 197 unit tests, 38 integration tests, 0 doc tests; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. `cargo test --manifest-path src-tauri/native-host/Cargo.toml` — passed: 32 tests. `cargo clippy --manifest-path src-tauri/native-host/Cargo.toml -- -D warnings` — passed. |
| Rollback boundary | Revert the fifth final remediation changes in `extension/content/content-script.js`, `extension/background/service-worker.js`, `extension/tests/extension.test.js`, `src-tauri/src/db.rs`, and this progress/tasks update; this restores previous fourth-final behavior but reintroduces the four latest warning findings. |

### Sixth Final Reliability/Readability Remediation

| Evidence | Result |
|---|---|
| Focused command and exact result | `npm test -- extension/tests/extension.test.js src/screens/__tests__/Editor.test.tsx` — passed: 2 files, 154 tests. Added coverage that a processed form hit by selected-account `get_fields` failure can click Retry and receive a new query/picker path. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 331 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rollback boundary | Revert the sixth final remediation changes in `extension/content/content-script.js`, `extension/tests/extension.test.js`, `src/screens/Editor.tsx`, and this progress/tasks update; this restores fifth-final behavior but reintroduces the processed-form retry and readability warnings. |

### Seventh Final Readability Remediation

| Evidence | Result |
|---|---|
| Focused command and exact result | `npm test -- extension/tests/extension.test.js` — passed: 1 file, 120 tests. `cargo test --manifest-path src-tauri/Cargo.toml direct_search_login_suggestions_include_username_only_account_summaries` — passed: 1 targeted Rust test; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. |
| Runtime/full frontend command and exact result | `npm test` — passed: 24 files, 331 tests. Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx`. `npm run build` — passed (`tsc && vite build`). |
| Rust/native-host command and exact result | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed. `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` — passed. `cargo check --manifest-path src-tauri/Cargo.toml` — passed. `cargo test --manifest-path src-tauri/Cargo.toml` — passed: 196 unit tests, 38 integration tests, 0 doc tests; existing unused `err` warning remains in `src-tauri/tests/integration.rs:775`. `cargo test --manifest-path src-tauri/native-host/Cargo.toml` — passed: 32 tests. `cargo clippy --manifest-path src-tauri/native-host/Cargo.toml -- -D warnings` — passed. |
| Static cleanup evidence | `grep` found no remaining `LOGIN_ACCOUNTS_PAYLOAD_VERSION` in extension JS, no local test `PRIMARY_ACCOUNT_ID = "primary"`, and no `search_logins_by_hostname_inner` / `get_login_fields_inner` / legacy denial-helper references in Rust. |
| Rollback boundary | Revert the seventh final readability changes in `extension/lib/messages.js`, `extension/tests/extension.test.js`, `src-tauri/src/commands.rs`, and this progress/tasks update; this restores the previous readability warnings without changing the native-messaging/account-aware credential release path. |

## Formatting / Lint Notes

- `cargo fmt` was run from `src-tauri` after remediation.
- Full `cargo test` still reports the pre-existing warning in `src-tauri/tests/integration.rs:759` for unused variable `err`; that file was intentionally not edited in this warning-only Slice 1 remediation.
- `cargo fmt` was run again from `src-tauri` for Slice 2.
- Full `cargo test` now reports the same pre-existing warning at `src-tauri/tests/integration.rs:765` after formatting line shifts.
- `cargo fmt` was run from `src-tauri` after the post-Slice 2 review fixes. The full Rust/TS test/build commands above pass with the same pre-existing Rust warning and Settings test `act(...)` warnings noted in the work-unit evidence.
- Slice 3 did not require Rust edits. Frontend/extension verification passed with the existing Settings test `act(...)` warnings.
- Post-Slice 3 remediation did not require Rust edits. Focused extension verification, full frontend test suite, and frontend build passed with the existing Settings test `act(...)` warnings.
- Slice 4 did not require Rust or extension edits. Focused helper/Editor tests, full frontend test suite, and frontend build passed with the existing Settings test `act(...)` warnings.
- Post-Slice 4 remediation required a narrow Rust command wrapper for backend-owned clipboard copy. `cargo fmt -- --check`, focused Rust/frontend tests, full `cargo test`, full `npm test`, and `npm run build` passed with the existing warnings noted above.
- Slice 5 popup/test/CSS polish plus clippy cleanup passed focused extension tests, full frontend tests, frontend build/typecheck, full Rust tests, native-host tests, Rust/native-host clippy, and Rust fmt check. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:765` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Final 4R remediation passed focused backend/frontend/extension tests, full frontend tests/build, full Rust tests, Rust fmt/clippy, and native-host tests/clippy. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:775` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Post-final readability remediation passed focused extension tests (`npm test -- extension/tests/extension.test.js`, 108 tests), full frontend tests (`npm test`, 24 files / 318 tests), and frontend build/typecheck (`npm run build`). Existing Settings test `act(...)` warnings remain pre-existing.
- Remaining readability warning remediation passed focused extension tests (`npm test -- extension/tests/extension.test.js`, 108 tests), full frontend tests (`npm test`, 24 files / 318 tests), and frontend build/typecheck (`npm run build`). Existing Settings test `act(...)` warnings remain pre-existing.
- Post-final critical blocker remediation passed focused extension tests (`npm test -- extension/tests/extension.test.js`, 109 tests), full frontend tests (`npm test`, 24 files / 319 tests), frontend build/typecheck (`npm run build`), Rust test gate (`cargo test --manifest-path src-tauri/Cargo.toml`), Rust fmt check, Rust clippy, and Rust check. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:775` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Second final native review blocker remediation passed focused frontend/extension/editor tests (`npm test -- extension/tests/extension.test.js src/lib/__tests__/loginAccounts.test.ts src/screens/__tests__/Editor.test.tsx`, 3 files / 156 tests), full frontend tests (`npm test`, 24 files / 324 tests), frontend build/typecheck (`npm run build`), Rust fmt/clippy/check, app Rust tests (`cargo test --manifest-path src-tauri/Cargo.toml`), native-host Rust tests (`cargo test --manifest-path src-tauri/native-host/Cargo.toml`), and native-host clippy. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:775` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Third final blocker remediation passed focused extension tests (`npm test -- extension/tests/extension.test.js`, 116 tests), focused Rust pipe-authorize test, full frontend tests (`npm test`, 24 files / 327 tests), frontend build/typecheck (`npm run build`), Rust fmt/clippy/check, app Rust tests (`cargo test --manifest-path src-tauri/Cargo.toml`, 197 unit tests / 38 integration tests), native-host Rust tests (`cargo test --manifest-path src-tauri/native-host/Cargo.toml`, 32 tests), and native-host clippy. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:775` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Fourth final readability/resilience remediation passed focused extension/helper/editor tests (`npm test -- extension/tests/extension.test.js src/lib/__tests__/loginAccounts.test.ts src/screens/__tests__/Editor.test.tsx`, 3 files / 159 tests), focused Rust timestamp test, full frontend tests (`npm test`, 24 files / 327 tests), frontend build/typecheck (`npm run build`), Rust fmt/clippy/check, app Rust tests (`cargo test --manifest-path src-tauri/Cargo.toml`, 197 unit tests / 38 integration tests), native-host Rust tests (`cargo test --manifest-path src-tauri/native-host/Cargo.toml`, 32 tests), and native-host clippy. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:775` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Fifth final readability/resilience remediation passed focused extension tests (`npm test -- extension/tests/extension.test.js`, 119 tests), focused Rust accounts payload version test, full frontend tests (`npm test`, 24 files / 330 tests), frontend build/typecheck (`npm run build`), Rust fmt/clippy/check, app Rust tests (`cargo test --manifest-path src-tauri/Cargo.toml`, 197 unit tests / 38 integration tests), native-host Rust tests (`cargo test --manifest-path src-tauri/native-host/Cargo.toml`, 32 tests), and native-host clippy. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:775` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Sixth final reliability/readability remediation passed focused extension/editor tests (`npm test -- extension/tests/extension.test.js src/screens/__tests__/Editor.test.tsx`, 154 tests), full frontend tests (`npm test`, 24 files / 331 tests), and frontend build/typecheck (`npm run build`). Existing pre-existing React `act(...)` warnings remain in `src/screens/__tests__/Settings.test.tsx` during `npm test`.
- Seventh final readability remediation passed focused extension and Rust tests, full frontend tests/build, Rust fmt/clippy/check/test, and native-host test/clippy. Existing warnings remain: Rust unused variable `err` in `src-tauri/tests/integration.rs:775` during `cargo test`, and pre-existing React `act(...)` warnings in `src/screens/__tests__/Settings.test.tsx` during `npm test`.

## Design Risk Resolution

Current `update_item` remains partial upsert and cannot delete field rows. This backend slice standardizes safe empty-account deletion semantics on storing an explicit empty blob: `{ "version": 1, "accounts": [] }`. No field-delete primitive was added.

## Review Budget

Slice 1 authored code/test delta was approximately 700 changed lines across `src-tauri/src/db.rs` and `src-tauri/src/commands.rs`, plus SDD artifacts. Slice 2 adds protocol-focused changes across pipe/native-host/dispatch tests. Slice 3 adds extension-only behavior/tests at roughly 700 changed lines. Slice 4 adds frontend editor/helper/test changes and stays focused on the planned Vault Login editor UI boundary. Slice 5 adds a small popup/test/CSS compatibility polish unit plus a two-line Rust clippy cleanup. The cumulative working tree includes prior Slice 1/2/3/4/5 uncommitted changes, so review should be split by the planned feature-branch chain boundary rather than reviewed as one combined diff.
