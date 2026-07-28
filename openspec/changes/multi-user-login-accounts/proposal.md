# Proposal: Multi-User Login Accounts

Add optional secondary credential accounts to a single Login item so the browser extension can offer the correct username/password pair without requiring duplicate Login items for the same site.

## Intent

Vault currently detects multiple Login items for the same URL, but the duplicate-item selection path does not autofill reliably: the content script can request a picker, the service worker does not handle that picker action, and the popup list has no click-to-fill route. Users therefore see that Vault found matches, but selecting the intended credential variant does not complete the autofill flow.

The product goal is to model credential variants inside one Login item: the existing Login `username` and `password` remain the primary/default account, and users may add optional secondary accounts that each contain only `username` and `password`.

## Scope

### In Scope

- Store and validate optional additional accounts on Login items, each with `username` and `password` only.
- Preserve the existing Login `username` and `password` as the primary/default account for compatibility and default autofill behavior.
- Keep Login-level URL, notes, match rules, autofill rules, favorite state, title, and other metadata global to the Login item.
- Update the Login editor/read surfaces so users can add, remove, and manage additional accounts.
- Update extension matching results so a matched Login can expose account summaries containing usernames only.
- Show a bottom-right in-page account picker when the matched Login has multiple accounts.
- Autofill the selected account after the user chooses a username, while preserving the current backend URL/authorization re-check boundary.
- Keep single-account Login behavior automatic: no picker when only the primary/default account exists.

### Out of Scope

- Vault application/system users, sharing, profiles, or permission models.
- Per-account notes, URLs, match rules, custom fields, labels, TOTP, or metadata beyond username/password.
- Automatic consolidation or deletion of existing duplicate Login items in the first implementation.
- Card or Secure Note autofill.
- Toolbar-popup-based account selection as the primary flow; the picker for this change is page-side.

## User Flows

### Manage accounts in a Login

1. User opens a Login item.
2. The existing username/password pair is shown as the primary/default account.
3. User enters edit mode and adds one or more additional accounts with username/password only.
4. User may remove or update secondary accounts.
5. Saving persists the primary account plus optional secondary accounts; Login-level notes, URL, and autofill rules still apply to every account.

### Autofill a Login with one account

1. Extension detects a login form and queries Vault for the current page URL.
2. Vault returns one matched Login with only the primary/default account.
3. Extension requests the default credentials and autofills automatically.

### Autofill a Login with multiple accounts

1. Extension detects a login form and queries Vault for the current page URL.
2. Vault returns one matched Login with multiple account summaries.
3. Content script shows a bottom-right page popup listing usernames only.
4. User selects a username.
5. Extension requests credentials for that account selection.
6. Backend re-checks URL match and authorization, returns only the selected username/password pair, and the content script autofills it.

## Approach

Use an additive Login field for secondary account data rather than creating Vault users or a new relational account table. The recommended first model is an encrypted structured `accounts` JSON field stored with the existing per-field encryption mechanism. The existing `username`/`password` fields remain the primary/default account, while `accounts` contains only secondary account objects with stable generated IDs plus username/password values.

Extension query results should return account summaries only: primary first, then secondary accounts, with usernames as display text and stable IDs as selection tokens. Passwords must never be included in query results. Field release should accept an account selection, keep the current URL and site-authorization checks, and return only the selected account's username/password.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src-tauri/src/db.rs` | Modified | Store, validate, decrypt, and export/import secondary account data through encrypted item fields. |
| `src-tauri/src/commands.rs` | Modified | Extend Login payload validation and field release to support account selection. |
| `src-tauri/src/pipe_server.rs` | Modified | Carry account summaries and selected-account field requests across the bridge boundary. |
| `src-tauri/native-host/src/*` | Modified | Update Native Messaging JSON/Borsh protocol shapes while keeping the host crypto-free. |
| `src/types.ts` | Modified | Mirror Login account DTOs and selected-account request types. |
| `src/lib/tauri.ts` | Modified | Expose updated invoke wrappers for Login account payloads. |
| `src/screens/Editor.tsx` | Modified | Add edit/read UI for secondary Login accounts while preserving the primary account. |
| `extension/content/content-script.js` | Modified | Render the bottom-right account picker and fill the selected account. |
| `extension/background/service-worker.js` | Modified | Route selected-account credential requests and avoid the broken duplicate-item picker path. |
| `extension/popup/popup.js` | Modified/Deferred | Keep informational behavior; do not make it the main account picker unless needed for consistency. |
| `openspec/specs/{item-management,autofill,browser-extension,native-messaging}/spec.md` | Modified later | Delta specs must update stale single-account and multi-match assumptions. |

## Open Questions and Assumptions

| Topic | Current assumption | Pending decision |
|-------|--------------------|------------------|
| Duplicate Login migration | Preserve existing duplicate Logins as-is in the first slice. | Whether to offer a later manual merge/consolidation tool and what merge rules are safe. |
| Picker trigger timing | Show the picker after a form match returns one Login with multiple accounts. | Whether to trigger immediately on form detection, on focus, or after an explicit extension event. |
| Duplicate usernames | Use stable account IDs internally; usernames are display labels only. | How to disambiguate identical usernames in UI without adding labels to the data model. |
| Default behavior | Primary/default account autofills automatically when it is the only account. | Whether a multi-account Login should ever autofill the primary by default or always ask. |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Credential leakage through query results or logs | Medium | Query returns usernames only; passwords are released only through selected-account `get_fields` after backend authorization and URL re-check. |
| Review size exceeds 800 changed lines | High | Use chained PR slices: backend model/protocol, extension picker, editor UI, then spec/archive cleanup. |
| Duplicate Login migration loses user intent | Medium | Keep migration out of scope for the first implementation. |
| Stale OpenSpec baseline conflicts with current code | Medium | Treat exploration findings and current code as source of truth; update delta specs explicitly in the next SDD phase. |
| SPA form churn fills the wrong form after selection | Medium | Bind picker requests to the detected form/request context and fail closed on stale selections. |

## Review-Size Forecast

This change is likely larger than the 800-line review budget if implemented end-to-end in one PR. Plan for chained PRs:

1. Backend storage/protocol slice: encrypted account model, validation, account summaries, and selected-account field release.
2. Extension slice: bottom-right account picker, selection routing, stale-request handling, and tests.
3. Vault app UI slice: Login editor/read account management.
4. Spec/archive slice: update OpenSpec baselines after verified implementation.

## Rollback Plan

- Because the preferred model is additive, rollback can disable account creation and selected-account release while continuing to read legacy primary `username`/`password` fields.
- Existing Login items without secondary accounts remain compatible.
- If secondary account parsing fails, the app should ignore the secondary account blob for autofill and continue using the primary/default account rather than blocking Login access.
- No automatic duplicate-item migration is included, so rollback does not need to reconstruct deleted duplicate Logins.

## Dependencies

- Current per-field encryption and raw export/import behavior for `item_fields`.
- Existing URL match and authorization boundary in backend field release.
- Existing extension content script, service worker, and Native Messaging bridge.
- Spanish-only public UI copy for extension/page popup strings.

## Success Criteria

- [ ] A Login can be saved with one primary/default account and optional secondary username/password accounts.
- [ ] Login-level URL, notes, and match rules apply to every account in the Login.
- [ ] Query results expose account usernames only and never include passwords.
- [ ] A single-account Login still autofills automatically.
- [ ] A multi-account Login shows a bottom-right page picker listing usernames only.
- [ ] Selecting a username autofills only that account's username/password.
- [ ] Backend field release re-checks current URL and authorization before returning selected-account credentials.
- [ ] Existing duplicate Login items are preserved unless a later migration is explicitly designed.
