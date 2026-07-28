# Exploration: Multi-User Login Accounts

## Current State

Vault stores each item as one `items` row plus encrypted `item_fields` rows keyed by field name. Login fields are currently flat: `title`, `url`, `username`, `password`, `notes`, and optional encrypted `match_rules`. `create_item` and `update_item` accept a generic field map, so additive encrypted fields can be introduced without a core table rewrite, but structured multi-account data needs validation and UI support.

The Login editor renders one username/password pair and one `MatchRuleEditor`. Existing items open in read mode, then edit mode. Read mode also assumes one username/password pair. Export/import copies raw encrypted field rows verbatim through `.vault` payload V1, so additional encrypted fields survive automatically if represented as `item_fields`; a new structured export payload is only needed if introducing new plaintext item metadata or a separate table.

Extension matching is URL-aware in code, despite stale OpenSpec text: the content script sends `window.location.href`; the native host forwards that URL over the pipe; the backend normalizes host+path, ignores query/hash, and releases fields only when the requested item still matches the current URL and the site is authorized. Query results currently return login-item suggestions: `{ id, title, match_rules }`. Field release currently returns a field map for one item: requested `username` and `password`.

The current multi-match flow is incomplete and likely explains the reported bug. When 2+ Login items match, `content-script.js` sends `{ action: "show_picker", items }`, but `service-worker.js` has no `show_picker` handler. The extension popup only renders `li.match-item` text and registers no click handler. There is no path from a selected popup item to `get_fields`, no selected item state, and no routed `fill_credentials` message that includes the selected item `match_rules`. Therefore duplicate Login items can be detected and displayed, but selecting one cannot autofill.

## Affected Areas

- `src-tauri/src/db.rs` — flat encrypted field storage, URL matching, authorized field release, raw export/import helpers.
- `src-tauri/src/commands.rs` — item create/update validation, Login suggestion/field DTOs, authorized `get_fields` boundary, pipe dispatch.
- `src-tauri/src/pipe_server.rs` and `src-tauri/native-host/src/*` — Borsh/JSON protocol shapes for query suggestions and account-selected field requests.
- `src/types.ts`, `src/lib/tauri.ts` — frontend DTO mirrors and invoke wrappers.
- `src/screens/Editor.tsx` and tests — Login edit/read UI currently assumes one username/password pair.
- `extension/content/content-script.js` — page-side account picker and fill execution.
- `extension/background/service-worker.js` — tab/request-scoped routing and selected-account field request.
- `extension/popup/popup.js` — currently informational only; should not be the main account-picker path for this change.
- `extension/tests/extension.test.js` plus Rust unit tests in `db.rs`, `commands.rs`, `pipe_server.rs`, native-host tests — primary TDD surfaces.
- `openspec/specs/{item-management,autofill,browser-extension,native-messaging}/spec.md` — specs are stale around URL matching and multi-match picker behavior.

## Approaches

1. **Encrypted `accounts` JSON field on Login** — Keep the existing main `username`/`password` as primary and add an encrypted `accounts` field containing secondary account objects, e.g. `{ version: 1, accounts: [{ id, username, password, label? }] }`.
   - Pros: additive, no schema migration, raw export/import survives automatically, easiest backward compatibility, smallest first slice.
   - Cons: account-level updates re-encrypt the full JSON blob; backend must validate JSON shape; copy/search surfaces need careful handling.
   - Effort: Medium.

2. **Indexed encrypted fields (`account_1_username`, `account_1_password`, ...)** — Store each secondary account as additional encrypted field rows.
   - Pros: still additive; can decrypt a selected account without opening a full JSON blob.
   - Cons: brittle naming/order semantics, delete/reorder complexity, awkward validation and UI state, export/import works but shape is implicit.
   - Effort: Medium-High.

3. **Separate `login_accounts` table** — Add a child table for secondary accounts with encrypted username/password fields and primary-account semantics.
   - Pros: normalized model, account-level CRUD, clean ordering.
   - Cons: real DB migration and export/import payload changes; higher rollback and compatibility risk; more review surface.
   - Effort: High.

## Recommendation

Use Approach 1 for the first implementation: keep `username`/`password` as the primary/default account and add an encrypted structured `accounts` JSON field for secondary accounts. Query should return one matched Login item with an `accounts` summary containing usernames only, including the primary username first. The content script should show the bottom-right page popup when the matched Login has multiple accounts, not when multiple Login items exist. Selecting a username should request fields by `{ item_id, account_id | primary }`, and the backend should release only that account's username/password after re-checking current URL and authorization.

Backward compatibility should preserve existing duplicate Login items as-is initially. A later optional consolidation tool can merge same-URL duplicates, but automatic migration is risky because titles, notes, match rules, favorites, and subtly different URLs may encode user intent.

## Key Design Notes

- Primary/default account remains the existing `username`/`password` fields for compatibility and current copy/read behavior.
- Secondary accounts should have stable generated account IDs; usernames alone are display labels, not identifiers.
- Extension query payload should expose usernames only, never passwords. Suggested shape: `{ id, title, match_rules, accounts: [{ account_id: "primary", username }, ...] }`.
- Field release should accept account selection and return `{ username, password }`; it must keep the current backend authorization and URL re-match boundary.
- UI copy in extension/page popup must be Spanish. Technical artifacts and code identifiers should stay English.
- The old duplicate-item picker should either be explicitly fixed or superseded. For this change, the safer UX is one bottom-right page picker for accounts on a single matched Login item.

## Test Strategy

- Rust DB tests: validate `accounts` JSON round-trip, malformed accounts rejection, primary-only legacy behavior, URL search returns account summaries without passwords, and raw export/import preserves `accounts`.
- Rust command/pipe/native-host tests: authorized field release denies wrong URL/site, releases primary by default, releases selected secondary account, and never returns unselected account passwords.
- Frontend tests: Login editor can add/remove secondary accounts, preserves primary account, saves encrypted field payload, and read mode displays accounts without revealing passwords by default.
- Extension tests: single account still autofills automatically; multiple accounts for one item show a bottom-right page popup; picker lists usernames only; selecting one sends account selection to background and fills with selected `match_rules`; Escape/outside click dismisses; stale/unknown request IDs fail closed.
- Regression tests: duplicate Login items with the same URL no longer rely on the broken popup path; either display a controlled duplicate-item page picker or defer duplicate consolidation explicitly.

## Risks

- OpenSpec config/specs are stale: config still says projected stack/strict_tdd false, and active autofill/native-messaging specs describe hostname-only matching and a multi-item picker that diverge from current code.
- JSON-in-field is the smallest safe model but makes per-account updates coarse-grained.
- Automatic duplicate merge can lose user intent; do not include it in the first slice unless the user explicitly approves merge rules.
- Page popup must avoid leaking passwords, logging secrets, or bypassing backend URL/authorization checks.
- SPA form churn and request/form correlation remain sensitive; account selection should fill the currently detected form only after re-validating context.
- The requested work is likely above an 800-line review budget if done end-to-end; use chained PR slices.

## Suggested First Slice

Fix the model and backend protocol first: add validated encrypted secondary-account storage, account summaries on query, and selected-account field release behind the current authorization/URL boundary. Then implement the page-side account picker in a second slice, and update the Login editor UI in a third slice. Do not start with automatic duplicate-item migration.

## Ready for Proposal

Yes — proceed to proposal/spec/design. Tell the user that the current duplicate-item autofill failure is real and comes from an incomplete picker path, but the recommended product direction is to avoid duplicate Login items by adding secondary accounts to one Login item and selecting accounts via a page popup.
