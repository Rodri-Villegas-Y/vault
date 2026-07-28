# Delta Spec Index — multi-user-login-accounts

Add optional username/password account variants to a single Login item. The existing Login username/password remains the primary/default account, while Login-level URL, notes, match rules, autofill rules, title, favorite state, and metadata remain shared by every account.

| Capability | Delta | Summary |
|------------|-------|---------|
| `item-management` | MODIFIED + ADDED | Login editing persists primary credentials plus optional secondary username/password accounts; shared Login fields remain global; validation covers empty values, duplicate display usernames, and removal/default-account edge cases. |
| `autofill` | MODIFIED + ADDED | Single-account Logins autofill as today; multi-account Logins require username-only selection before field release; selected username fills that account's password; authorization and path matching remain enforced. |
| `browser-extension` | MODIFIED + ADDED | Page-side bottom-right account picker lists usernames only and routes selected-account fill requests; toolbar popup remains informational for account selection. |
| `native-messaging` | MODIFIED | Query and field-release contracts carry account summaries and account selection tokens without exposing passwords before authorized selected-account release. |

## Coverage summary

- Happy paths: covered for primary-only autofill, Login account CRUD, username-only account selection, and selected-account fill.
- Edge cases: covered for duplicate usernames, empty username/password values, selected-account removal, default/primary account removal attempts, stale selections, and duplicate Login migration out of scope.
- Error states: covered for unauthorized requests, URL/path mismatch, unknown account selections, malformed account payloads, and locked/disconnected bridge behavior.

## Out-of-scope markers

- Automatic migration, consolidation, or deletion of existing duplicate Login items is out of scope.
- Secondary accounts do not have per-account notes, URLs, match rules, labels, TOTP, or metadata beyond username/password and stable selection identity.
- Toolbar-popup account selection is not the primary flow for this change.

## Next step

Ready for design (sdd-design), with security review focused on credential-release boundaries and no-password query payloads.
