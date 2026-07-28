# Design Review: Multi-User Login Accounts

## Status

PASS WITH WARNINGS

## Executive Summary

The design satisfies the proposal and delta specs without material scope creep. The storage model is additive and compatible with existing encrypted `item_fields`, raw export/import behavior, and no-schema-migration rollback. The selected-account release path is correctly designed to fail closed for missing, stale, unknown, or removed account IDs and to preserve URL/path re-checks before returning passwords.

Tasks are safe to generate only if the warnings below are converted into explicit task acceptance criteria, especially around query authorization, naming of URL-bearing protocol fields, secondary-account copy/reveal behavior, and review-slice sizing.

## Evidence Read

- OpenSpec proposal: `openspec/changes/multi-user-login-accounts/proposal.md`
- OpenSpec specs: `openspec/changes/multi-user-login-accounts/specs/{item-management,autofill,browser-extension,native-messaging}/spec.md`
- OpenSpec design: `openspec/changes/multi-user-login-accounts/design.md`
- Engram artifacts: `sdd/multi-user-login-accounts/{proposal,spec,design}`
- Existing code inspected: `src-tauri/src/db.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/pipe_server.rs`, `src-tauri/native-host/src/{protocol.rs,bridge.rs}`, `extension/background/service-worker.js`, `extension/lib/messages.js`, `extension/content/content-script.js`, `src/screens/Editor.tsx`, `src/types.ts`

## Scope / Spec Fit

- Primary/default Login `username` and `password` remain authoritative and backward-compatible.
- Secondary accounts are limited to stable ID, username, and password.
- Login-level URL, notes, match rules, favorite state, title, and metadata remain global.
- Duplicate Login migration remains explicitly out of scope.
- Query responses expose username-only account summaries and selected release returns only the selected username/password pair.
- Toolbar popup remains informational; page-side picker is the primary selection surface.

## Risks

### CRITICAL

None found.

### WARNING

1. **Query authorization boundary needs an explicit task gate.** Existing pipe query behavior returns `AuthResult` and emits an app auth request before returning `QueryResult` when a matched host is not authorized. The design says account summaries are returned after URL matching, but does not explicitly say username summaries must wait for the existing query authorization gate. Add task/test wording: unauthorized query must not return account summaries or usernames; auth-preview payload must remain title/host only.

2. **URL-bearing protocol fields are ambiguously named `hostname`.** The current implementation already passes full URLs through fields named `hostname`, and the design keeps `BridgeRequest::Query { hostname }`. This is compatible but risky for implementation: a future task could accidentally pass host-only data and lose path-sensitive matching. Tasks should require either renaming to `current_url` across the internal protocol or adding tests proving `hostname` carries the full URL and path-sensitive query matching still works.

3. **Secondary-account copy/reveal behavior is under-specified.** The design says read mode should mask secondary passwords with reveal/copy controls where supported, but existing `copyField(item_id, field_name)` only copies encrypted top-level fields. Tasks need a clear choice: no copy/reveal for secondary passwords in the first UI slice, or a new account-aware frontend command that does not expose/copy the whole `accounts` JSON blob.

4. **Backend model/protocol slice may exceed the 800-line review budget.** The first slice includes DB helpers, command validation, selected release, Borsh pipe DTOs, NM JSON DTOs, host forwarding, and Rust/NM tests. Forecast it as likely oversized; split storage+command behavior from pipe/NM protocol if the first implementation diff trends above budget.

### SUGGESTION

1. **Clarify validation normalization.** Specify that validation trims only to test non-empty IDs/usernames/passwords, but does not silently mutate persisted usernames or passwords unless the product explicitly wants trimming.

2. **Make malformed `accounts` handling test names precise.** Separate create/update rejection from query/release fail-open-to-primary behavior so implementers do not reject access to otherwise valid primary credentials.

3. **Add protocol stale-pair test.** Include one test that a stale Tauri/NM Borsh mismatch fails as protocol error and never returns credentials, matching the rollback compatibility section.

## Next Recommended

Generate tasks with the four warnings above as explicit acceptance criteria before implementation starts.

## Skill Resolution

- Loaded executor instructions from `C:\Users\Rodrigo\.config\opencode\skills\sdd-verify\SKILL.md`.
- Loaded required review-doc instructions from `C:\Users\Rodrigo\.config\opencode\skills\cognitive-doc-design\SKILL.md`.
