# Apply Progress: vault-ux-phase2

**Mode**: Strict TDD
**Delivery strategy**: single PR with maintainer-approved `size:exception` for Slice F tasks 6.1-6.4
**Latest completed slice**: F4 (task 6.4 only)
**Tasks complete**: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 6.1, 6.2, 6.3, 6.4 / 26 total

## Completed Tasks

- [x] 1.1 Category persists across Editor→List navigation via `viewStore`.
- [x] 1.2 Removed animated glitch/scan-beam title treatment; retained static neon glow.
- [x] 1.3 Removed dead setup/recovery link from Unlock.
- [x] 1.4 Added list refresh signal and import-triggered list refresh.
- [x] 2.1 Added Tauri window-state plugin wiring.
- [x] 2.2 Made primary screens responsive and textarea auto-grow.
- [x] 2.3 Added Settings controls surface.
- [x] 3.1 Added favorite DB column/order/export-import substrate.
- [x] 3.2 Added versioned V0/V1 payload and favorite portability.
- [x] 3.3 Added favorite command/frontend wiring and list/grid ItemCard modes.
- [x] 3.4 Added Visa/Mastercard/generic card brand detection plus brand SVG assets.
- [x] 3.5 Added per-row copy controls for card number and login password/url, plus grouped 4×4 card display when raw digits are supplied to the row.
- [x] 4.1 Added read-only `NoteViewer` with per-line comment/executable/blank classification and copy controls only on executable lines.
- [x] 4.2 Integrated `NoteViewer` into `Editor.tsx` for existing notes, with `Editar`→editable fields and `Guardar`→persist then return to read-only.
- [x] 5.1 Added the first lock-state machine substrate: `LockKind`, `SessionStatus.lock_kind`, `LockSessionKind`, `IdleLockedState`, quick-wrap shape on `AppSession`, and a single `lock_session(state, kind)` path where idle locks retain quick-wrap and full locks drop it.
- [x] 5.2 Added security-critical full-lock shutdown handling: full lock now resets `quick_failure`, and Tauri window close/exit paths call the full-lock transition under the managed `Mutex<VaultState>`.
- [x] 5.3 Added `derive_quick_kek` with dedicated Quick-PIN Argon2id constants m=64MiB/t=6/p=4, using the existing cryptographically random 32-byte salt support for `quick_salt`.
- [x] 5.4 Added `unlock_quick` IPC command and `unlock_quick_inner` to resume only from idle-locked quick material, reject full-lock quick unlocks, preserve `quick_wrap` on wrong PIN, and apply deterministic `quick_failure` backoff from 250ms to 10s.
- [x] 5.5 Added persisted `idle_lock_enabled` session config, defaulting missing meta to enabled; disabled idle-lock returns `NoAction` while preserving the real timeout, and Settings now writes the toggle through `set_session_config`.
- [x] 5.6 Added optional Quick-PIN minting to setup and master unlock: valid 4–6 digit PINs derive a fresh in-memory `quick_salt`, wrap the live DEK into ephemeral `quick_wrap`, and preserve the no-PIN master unlock path.
- [x] 5.7 Removed BIP39 from active product flow: deleted Rust BIP39 module/dependency, removed setup mnemonic display/confirmation, removed mnemonic recovery command/UI/store path, and made new vault setup write empty legacy mnemonic meta.
- [x] 5.8 Hardened legacy import compatibility so V0 exports with `mnem_wrap` are accepted but imported vault metadata stores no usable mnemonic salt/wrap/ack; master password + `pw_wrap` remains the only at-rest recovery path.
- [x] 6.1 Added plaintext `note_shortcuts(item_id PK, hotkey TEXT UNIQUE)` schema so future global-shortcut routing can read bindings before unlock, with item deletion cascading through the foreign key.
- [x] 6.2 Added note shortcut binding command internals and IPC wrappers: `set_note_shortcut_inner` assigns/replaces a hotkey, DB uniqueness surfaces duplicate hotkeys as `ShortcutConflict`, and `clear_note_shortcut_inner` is idempotent.
- [x] 6.3 Added Tauri global-shortcut plugin dependency/capability registration and deterministic locked-state routing substrate: shortcut route decisions read `SessionStatus.lock_kind`, idle-locked shortcuts route to the Quick-PIN unlock surface, fully locked shortcuts route to master unlock, and pending note ids navigate into read-only `Editor`/`NoteViewer` after unlock.
- [x] 6.4 Added Settings UI for per-note hotkey binding on pinned/favorite notes: bindings display as null/unset until the user saves one, each pinned note has its own input, conflicts surface as a clear error, and successful save/clear calls the existing shortcut commands.

## Slice F4 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src/screens/Settings.tsx` | Modified | Added the pinned-note shortcut section, listing favorite notes only, displaying `Sin atajo configurado` while unset, and saving/clearing through the existing shortcut command wrappers without reading note content. |
| `src/screens/__tests__/Settings.test.tsx` | Modified | Added RED/GREEN anchor `Settings_set_note_hotkey_null_until_user_binds` plus conflict-message coverage that keeps the previous displayed binding unchanged. |
| `src/lib/tauri.ts`, `src/types.ts` | Modified | Added typed frontend wrappers/DTO for `list_note_shortcuts`, `set_note_shortcut`, and `clear_note_shortcut`. |
| `src-tauri/src/lib.rs` | Modified | Exposed `list_note_shortcuts` as a thin metadata-only Tauri command so Settings can hydrate existing bindings; set/clear remain the conflict-validated backend path. |
| `src/strings.ts` | Modified | Added Spanish UI copy for pinned-note shortcut binding, unset state, save/clear labels, and conflict errors. |
| `openspec/changes/vault-ux-phase2/tasks.md`, `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Marked only task 6.4 complete and merged Slice F4 progress while preserving Slice F1/F2/F3 history. |

## Slice F4 TDD Evidence

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 6.4 | `src/screens/__tests__/Settings.test.tsx` | React component | ✅ Existing Settings tests passed except new anchors before implementation. | ✅ `Settings_set_note_hotkey_null_until_user_binds` failed because Settings rendered no pinned-note shortcut UI. | ✅ Targeted Settings tests passed after adding wrappers, metadata listing, null/unset display, and save path. | ✅ Added conflict coverage: duplicate hotkey rejection shows a clear error and keeps the previous binding displayed. | ✅ `npm run build`, `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, full `cargo test`, full `npm test`, and full `npm run test:e2e` passed. |

## Slice F4 Verification

- `npm test -- src/screens/__tests__/Settings.test.tsx` — RED failed as expected on the new Settings shortcut anchors, then passed (7 tests).
- `npm test -- src/screens/__tests__/Settings.test.tsx src/__tests__/App.globalShortcut.test.tsx` — passed (8 tests), covering Settings UI plus existing shortcut event handoff.
- `cargo test --manifest-path src-tauri/Cargo.toml note_shortcut` — passed, confirming existing backend uniqueness/cascade shortcut coverage remains green after adding the list metadata command.
- `npm run test:e2e -- e2e/global_shortcut.spec.ts` — passed (2 tests), confirming locked-state routing anchors remain green.
- `npm run build` — passed.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (91 lib tests, 34 integration tests, doc-tests passed).
- `npm test` — passed (78 tests).
- `npm run test:e2e` — passed (5 tests).

### Slice F4 Warning Fix Verification (task 6.4 corrective pass only)

- Fixed duplicate hotkey error precedence in `src-tauri/src/lib.rs`: `set_note_shortcut` now checks known app-level duplicate bindings before OS runtime registration can return a generic plugin error, then still calls `commands::set_note_shortcut_inner` so SQLite `UNIQUE(hotkey)` remains the authoritative persistence guard.
- Added RED/GREEN Rust seam `set_note_shortcut_duplicate_conflict_precedes_runtime_registration_failure`, proving a duplicate app hotkey returns `VaultError::ShortcutConflict`, does not attempt OS registration, keeps the original note binding, and leaves the attempted note unbound.
- `cargo test --manifest-path src-tauri/Cargo.toml set_note_shortcut_duplicate_conflict_precedes_runtime_registration_failure` — RED failed before the helper existed, then passed after the precedence fix.
- `npm test -- src/screens/__tests__/Settings.test.tsx` — passed (7 tests), confirming the Settings duplicate message remains clear and previous displayed binding is not corrupted.
- `cargo test --manifest-path src-tauri/Cargo.toml note_shortcut` — passed, covering DB schema/command shortcut-binding behavior plus the new precedence seam.
- `cargo test --manifest-path src-tauri/Cargo.toml global_shortcut` — passed, confirming existing global-shortcut routing producer coverage remains green.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo check --manifest-path src-tauri/Cargo.toml` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (92 lib tests, 34 integration tests, doc-tests passed).
- `npm test` — passed (78 tests).
- `npm run test:e2e` — passed (5 tests).
- `npm run build` — passed.

## Slice F4 Deviations / Notes

- Pinned notes are represented by existing favorite note summaries in Settings; non-favorite notes are not shown in the shortcut binding section.
- The UI uses typed text entry for Tauri-format hotkeys (for example `Ctrl+Alt+N`) rather than a low-level key recorder; validation remains backend/OS registration driven through `set_note_shortcut`.
- No note content is loaded for shortcut metadata; Settings lists note titles via the existing unlocked `list_items("note")` path and bindings via plaintext `list_note_shortcuts`.

## Slice F4 Security / Routing Invariants

- Hotkey metadata remains plaintext and contains only item id + hotkey; note content remains protected behind the normal unlocked item-detail path.
- Unset bindings stay null/unregistered until the user explicitly saves a hotkey.
- Duplicate/OS-reserved registration failures reject the save and surface a clear conflict/error without changing the displayed previous binding.

## Slice F3 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` | Modified | Added `tauri-plugin-global-shortcut = "2"` under desktop target dependencies, following the existing Tauri plugin version convention. |
| `src-tauri/capabilities/default.json` | Modified | Added `global-shortcut:allow-is-registered`, `global-shortcut:allow-register`, and `global-shortcut:allow-unregister` permissions. |
| `src-tauri/src/lib.rs` | Modified | Registered `tauri_plugin_global_shortcut` with a Rust handler, loaded persisted shortcut bindings at startup, kept runtime registration in sync with set/clear commands, and emitted `vault://global-shortcut` with only `{ note_id }`. |
| `src-tauri/src/db.rs` | Modified | Added minimal plaintext shortcut-binding readers (`get_note_shortcut`, `list_note_shortcuts`) for locked-safe runtime registration without reading encrypted note content. |
| `src/lib/globalShortcutRouter.ts`, `e2e/global_shortcut.spec.ts` | Added | Added a pure deterministic router seam plus RED/GREEN e2e anchors for idle-locked → Quick-PIN and fully locked → master routing. OS-level shortcut keypresses are not exercised in CI because global hotkeys are platform/window-manager dependent; the seam proves the routing contract from the event payload and backend `SessionStatus.lock_kind`. |
| `src/lib/tauri.ts`, `src/types.ts`, `src/App.tsx` | Modified | Added typed global-shortcut event payload/listener substrate, restored/focused the app window on shortcut activation, and applied router decisions to session/view stores. |
| `src/store/session.ts`, `src/store/__tests__/session.test.ts` | Modified | Mirrored `lockKind`, added pending shortcut route state, and added `unlockWithQuickPin` backed by the existing `unlock_quick` IPC command. |
| `src/screens/Unlock.tsx`, `src/screens/__tests__/Unlock.test.tsx`, `src/strings.ts` | Modified | Added the minimum Quick-PIN unlock surface needed for idle-locked shortcut routing and post-unlock navigation to the pending note. |
| `src/__tests__/App.globalShortcut.test.tsx` | Added | Added integration-style frontend coverage for the event handoff: `onVaultGlobalShortcut` → `sessionStatus` → `focusMainWindow` → pending shortcut route and navigation. |
| `openspec/changes/vault-ux-phase2/tasks.md`, `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Marked only task 6.3 complete and merged Slice F3 progress while preserving Slice F1/F2 history. |

## Slice F3 TDD Evidence

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 6.3 | `e2e/global_shortcut.spec.ts` | Deterministic e2e seam (Vitest node) | ✅ `npm test -- src/store/__tests__/session.test.ts src/store/__tests__/view.test.ts src/screens/__tests__/Unlock.test.tsx` passed before modification (20 tests). | ✅ `npm run test:e2e -- global_shortcut` failed because `src/lib/globalShortcutRouter.ts` did not exist. | ✅ Targeted e2e anchors passed after adding the router seam and frontend routing/API substrate. | ✅ Two anchors cover the distinct spec branches: `IdleLocked` routes to Quick-PIN and `FullyLocked` routes to master unlock. | ✅ `npm run build`, `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, full `cargo test`, full `npm test`, and full `npm run test:e2e` passed. |

## Slice F3 Verification

- `npm test -- src/store/__tests__/session.test.ts src/store/__tests__/view.test.ts src/screens/__tests__/Unlock.test.tsx` — safety net passed before modification (20 tests).
- `npm run test:e2e -- global_shortcut` — RED failed as expected before `globalShortcutRouter` existed, then passed (2 tests).
- `npm test -- src/store/__tests__/session.test.ts src/screens/__tests__/Unlock.test.tsx` — passed (19 tests) after adding Quick-PIN unlock store/UI substrate.
- `cargo test --manifest-path src-tauri/Cargo.toml window_close_triggers_full_lock` — passed and updated `Cargo.lock`, proving the new Tauri plugin dependency compiles with the installed crate versions.
- `npm run build` — passed.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (88 lib tests, 34 integration tests, doc-tests passed).
- `npm test` — passed (75 tests).
- `npm run test:e2e` — passed (5 tests).

### Slice F3 Corrective Pass Verification (task 6.3 only)

- `cargo test --manifest-path src-tauri/Cargo.toml global_shortcut_payload_for_registered_event_id_carries_only_note_identity` — RED failed before the runtime event-id registry/producer existed, then passed.
- `cargo test --manifest-path src-tauri/Cargo.toml note_shortcut` — passed (schema + command shortcut-binding coverage).
- `cargo check --manifest-path src-tauri/Cargo.toml` — passed, proving the Tauri global-shortcut plugin API wiring compiles.
- `npm test -- src/__tests__/App.globalShortcut.test.tsx` — passed, proving the frontend event handoff path.
- `npm run test:e2e -- e2e/global_shortcut.spec.ts` — passed (locked-state router anchors remain green).
- `npm run build` — passed after fixing test-file TypeScript typing.

### Slice F3 Warning Fix Verification (task 6.3 only, pre-6.4)

- Fixed startup shortcut diagnostics without making startup fragile: `register_existing_note_shortcuts_with` now records DB-open/list failures and per-binding registration failures, and production startup logs warnings via `eprintln!` while continuing startup.
- Fixed shortcut-bound item deletion cleanup: `delete_item` now looks up an item's shortcut before deletion, preserves DB cascade deletion, unregisters the runtime OS shortcut/mapping after delete, and logs unregister failures without failing the delete.
- `cargo test --manifest-path src-tauri/Cargo.toml startup_shortcut_registration_reports_db_and_binding_failures` — passed, covering diagnosable startup DB-open, binding-list, and registration failures.
- `cargo test --manifest-path src-tauri/Cargo.toml deleting_shortcut_bound_item_unregisters_runtime_mapping_and_keeps_db_cascade` — passed, covering delete-time runtime unregister attempt, DB cascade cleanup, and delete success even when unregister reports a failure.
- `cargo test --manifest-path src-tauri/Cargo.toml global_shortcut_payload_for_registered_event_id_carries_only_note_identity` — passed, confirming the existing producer mapping remains intact.
- `cargo test --manifest-path src-tauri/Cargo.toml note_shortcut` — passed, confirming existing shortcut schema/command coverage remains green.
- `npm test -- src/__tests__/App.globalShortcut.test.tsx` — passed, confirming frontend event handoff remains green.
- `npm run test:e2e -- e2e/global_shortcut.spec.ts` — passed, confirming locked-state router anchors remain green.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed after formatting.
- `cargo check --manifest-path src-tauri/Cargo.toml` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (91 lib tests, 34 integration tests, doc-tests passed).
- `npm run build` — passed.

## Slice F3 Deviations / Notes

- OS-level global shortcut keypresses are not exercised directly in CI; they depend on platform-level global hotkey registration and window focus behavior. The Rust producer and frontend handoff are covered through deterministic event-id/payload and router seams.
- The plugin is registered on the Rust side and existing DB bindings are registered at startup; task 6.4 remains only the Settings/per-note binding UI.

## Slice F3 Security / Routing Invariants

- Shortcut routing reads `SessionStatus.lock_kind`; it does not infer lock state from local UI phase alone.
- Idle-locked shortcut activation stores only a pending note id and routes to Quick-PIN unlock; note content is not fetched until `unlock_quick` succeeds and the app navigates to the existing note read mode.
- Fully locked shortcut activation routes to master unlock; Quick-PIN is not offered for the full-lock branch.
- Global shortcut capabilities allow registration/unregistration, but no hard-coded default binding was added.

## Slice F2 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/db.rs` | Modified | Added `set_note_shortcut` and `clear_note_shortcut`; mapped SQLite `UNIQUE(hotkey)` violations to a domain shortcut conflict while preserving `ON DELETE CASCADE` cleanup. |
| `src-tauri/src/session.rs` | Modified | Added `VaultError::ShortcutConflict` so duplicate hotkeys surface clearly at the command/API boundary. |
| `src-tauri/src/commands.rs` | Modified | Added `set_note_shortcut_inner` and idempotent `clear_note_shortcut_inner`, requiring an unlocked session and bumping activity like other item mutations. |
| `src-tauri/src/lib.rs` | Modified | Added thin Tauri command wrappers and registered them in the invoke handler without adding the global-shortcut plugin/router. |
| `src-tauri/tests/integration.rs` | Modified | Added RED anchors for duplicate hotkey rejection and hotkey reuse after deleting the pinned item. |
| `openspec/changes/vault-ux-phase2/tasks.md`, `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Marked only task 6.2 complete and merged Slice F2 progress while preserving prior Slice F1 history. |

## Slice F2 TDD Evidence

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 6.2 | `src-tauri/tests/integration.rs` | Rust integration/command | ✅ `cargo test --manifest-path src-tauri/Cargo.toml set_favorite_command_updates_summary_and_resorts` passed before modification. | ✅ `cargo test --manifest-path src-tauri/Cargo.toml set_note_shortcut` failed because `set_note_shortcut_inner`, `clear_note_shortcut_inner`, and `VaultError::ShortcutConflict` did not exist. | ✅ Targeted shortcut tests passed after adding DB helpers, command internals, API wrappers, and error mapping. | ✅ Two command-level anchors cover duplicate conflict, clear-and-reuse, item-delete cascade freeing the hotkey, and idempotent clear. | ✅ `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` clean. |

## Slice F2 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml set_favorite_command_updates_summary_and_resorts` — safety net passed before modification.
- `cargo test --manifest-path src-tauri/Cargo.toml set_note_shortcut` — RED failed as expected, then passed (2 shortcut integration tests).
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — initially hit one transient temp-dir `AlreadySetup` failure in unrelated `setup_unlock_create_get_lock_round_trip`; rerunning that test passed, and a full rerun passed (88 lib tests, 34 integration tests, doc-tests passed).
- Frontend/e2e tests were not run because Slice F2 changed only Rust DB/command/API internals plus OpenSpec progress artifacts; no global-shortcut plugin/router or Settings/UI hotkey binding was added.

## Slice F2 Deviations / Notes

- None — implementation matches task 6.2 only. It deliberately does not implement task 6.3 Tauri global-shortcut plugin/router or task 6.4 Settings UI.

## Slice F2 Security / Routing Invariants

- `note_shortcuts.hotkey` remains plaintext routing metadata by design; no note content is exposed.
- Conflict validation is enforced by SQLite `UNIQUE(hotkey)` and surfaced as `VaultError::ShortcutConflict`.
- Deleting an item frees the hotkey through `ON DELETE CASCADE`, and clearing a nonexistent binding is a successful no-op.

## Slice F1 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/db.rs` | Modified | Added the plaintext `note_shortcuts` table with `item_id` primary key referencing `items(id) ON DELETE CASCADE` and `hotkey TEXT NOT NULL UNIQUE`; updated schema documentation and table-count coverage. |
| `openspec/changes/vault-ux-phase2/tasks.md`, `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Marked only task 6.1 complete and merged Slice F1 progress while preserving prior Slice E8 history. |

## Slice F1 TDD Evidence

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 6.1 | `src-tauri/src/db.rs` | Rust unit/schema | ✅ `cargo test --manifest-path src-tauri/Cargo.toml db::tests` passed 44 DB tests before modification. | ✅ `db_creates_note_shortcuts_table_with_unique_hotkey` failed because `note_shortcuts` did not exist. | ✅ Targeted test passed after adding schema. | ✅ Same anchor covers table existence, `item_id` PK, unique `hotkey`, and delete cascade. | ✅ `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` clean. |

## Slice F1 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml db::tests` — baseline passed before modification (44 DB tests), then passed after implementation (45 DB tests).
- `cargo test --manifest-path src-tauri/Cargo.toml db_creates_note_shortcuts_table_with_unique_hotkey` — RED failed as expected, then passed.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (88 lib tests, 32 integration tests, doc-tests passed).
- Frontend/e2e tests were not run because Slice F1 changed only Rust DB schema/tests plus OpenSpec progress artifacts; no Tauri plugin, IPC, or UI binding was added.

## Slice F1 Deviations / Notes

- None — implementation matches task 6.1 only. It deliberately does not implement task 6.2 binding commands, task 6.3 Tauri global-shortcut plugin/router, or task 6.4 Settings UI.

## Slice F1 Security / Routing Invariants

- `note_shortcuts` stores only plaintext routing metadata (`item_id`, `hotkey`) so future locked-state shortcut routing can discover bindings pre-unlock without exposing note content.
- `hotkey` uniqueness is enforced by SQLite for app-level conflict validation substrate.
- Deleting an item removes its shortcut row through `ON DELETE CASCADE`, preventing stale bindings at the schema layer.

## Slice E8 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/tests/integration.rs` | Modified | Added RED anchor `recover_from_pw_wrap_only_not_mnemonic`, crafting a legacy V0 `.vault` with non-empty `mnem_wrap` and verifying import unlocks via master/`pw_wrap` while no mnemonic material survives in `vault_meta`. |
| `src-tauri/src/commands.rs` | Modified | Import now writes empty legacy mnemonic salt/wrap/ack metadata after accepting a legacy payload; exporter/import comments now state master-password-only recovery. |
| `src-tauri/src/format.rs`, `src-tauri/src/db.rs` | Modified | Cleaned stale docstrings that described imported mnemonic wraps as usable recovery material. |
| `openspec/changes/vault-ux-phase2/tasks.md`, `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Marked task 5.8 complete and merged Slice E8 progress while preserving prior history. |

## Slice E8 TDD Evidence

- RED: `cargo test --manifest-path src-tauri/Cargo.toml recover_from_pw_wrap_only_not_mnemonic` failed because import preserved the legacy `.vault` header `mnem_salt` in `vault_meta`.
- GREEN/REFACTOR: targeted import/recovery tests passed after import began writing empty legacy mnemonic metadata and stale comments/docstrings were cleaned.

## Slice E8 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml recover_from_pw_wrap_only_not_mnemonic` — RED failed as expected, then passed.
- `cargo test --manifest-path src-tauri/Cargo.toml import_legacy_payload_defaults_favorite_false_and_ignores_mnem_wrap` — passed.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (87 lib tests, 32 integration tests, doc-tests passed).

## Slice E8 Deviations / Notes

- None — implementation matches task 5.8 only. It deliberately does not implement Slice F global shortcuts or reintroduce any BIP39 UI/IPC/store/dependency.
- Frontend/e2e/build were not run at the targeted stage because Slice E8 changed only Rust backend import compatibility, Rust tests, and OpenSpec progress artifacts.

## Slice E8 Security Invariants

- Legacy V0 `.vault` files with non-empty `mnem_wrap` are accepted for compatibility, but the imported active vault stores empty `mnem_salt`, empty `mnem_wrap`, and `mnemonic_ack=false`.
- Import auto-unlock and later full-lock re-unlock use only the master password and persisted `pw_wrap`.
- Quick-PIN remains an in-memory idle-resume credential only; after full lock `unlock_quick` fails unless quick material is minted again by a master unlock with a valid Quick PIN.

## Slice E7 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/bip39.rs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` | Deleted/Modified | Removed the BIP39 module and crate dependency from the active product build. |
| `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/session.rs` | Modified | Removed `recover_with_mnemonic`, BIP39 error plumbing, and `SetupResult.mnemonic`; setup now writes empty `mnem_salt`/`mnem_wrap` and `mnemonic_ack=false`. |
| `src/screens/Setup.tsx`, `src/screens/Unlock.tsx`, `src/store/session.ts`, `src/lib/tauri.ts`, `src/types.ts`, `src/strings.ts` | Modified | Removed setup mnemonic display/confirmation, frontend mnemonic storage, and recovery UI/action surface. |
| `src-tauri/tests/integration.rs`, frontend tests | Modified | Added/updated RED anchors `setup_vault_no_mnemonic_displayed`, `recovery_flow_not_rendered`, and backend no-mnemonic-meta coverage; removed obsolete mnemonic recovery tests. |
| `openspec/changes/vault-ux-phase2/tasks.md`, `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Marked task 5.7 complete and merged Slice E7 progress while preserving prior Slice E6 history. |

## Slice E7 TDD Evidence

- RED: `npm test -- src/screens/__tests__/Setup.test.tsx src/screens/__tests__/Unlock.test.tsx` failed on `setup_vault_no_mnemonic_displayed` and `recovery_flow_not_rendered` while setup still advanced to mnemonic steps and Unlock still rendered recovery mode.
- GREEN/REFACTOR: targeted setup/unlock/session tests passed after removing mnemonic UI/state/recovery flow, and backend targeted coverage passed after setup wrote empty legacy mnemonic meta.

## Slice E7 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml setup_vault_writes_no_mnemonic_recovery_material` — passed after backend implementation.
- `npm test -- src/screens/__tests__/Setup.test.tsx src/screens/__tests__/Unlock.test.tsx src/store/__tests__/session.test.ts` — passed (21 tests).
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (87 lib tests, 31 integration tests, doc-tests passed).
- `npm test` — passed (73 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.

## Slice E7 Deviations / Notes

- Review budget note: task 5.7 is deletion-heavy and currently exceeds the 400 changed-line budget when deletions are counted, largely due mandatory deletion of `src-tauri/src/bip39.rs` and removal of obsolete mnemonic/recovery tests/UI. Scope remains task 5.7 only; no task 5.8 import behavior or Slice F shortcuts were implemented.

## Slice E7 Security Invariants

- New setup generates no mnemonic, returns no mnemonic over IPC, stores no mnemonic in frontend state, and requires no mnemonic confirmation.
- No recovery command or recovery UI is registered/rendered; the only at-rest recovery path is master password + persisted `pw_wrap`.
- New vaults write empty legacy `mnem_salt`/`mnem_wrap` and `mnemonic_ack=false`; legacy fields remain tolerated for compatibility/import storage shape but are not used for recovery.
- Quick-PIN material remains ephemeral and in-memory only; task 5.7 did not alter Quick-PIN validation, wrapping, or full-lock zeroization semantics.

## Slice E6 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/commands.rs` | Modified | Added optional `quick_pin` to setup/master unlock internals, factored `mint_quick_wrap`, generated a fresh `quick_salt` via `crypto::generate_salt()`, and left import auto-unlock/master-only paths on `None`. |
| `src-tauri/src/lib.rs` | Modified | Extended `setup_vault` and `unlock_vault` IPC wrappers with optional `quick_pin` passthrough while preserving callers that omit it. |
| `src-tauri/tests/integration.rs` | Modified | Added RED anchor `unlock_mints_quick_wrap_regardless_of_idle_lock_setting`, setup quick-wrap coverage, and updated master-unlock call sites to pass `None` where no Quick PIN is supplied. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 5.6 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice E6 progress while preserving prior E5/E4/E3/E2/E1/D/C history. |

## Slice E6 TDD Evidence

- RED: `cargo test --manifest-path src-tauri/Cargo.toml unlock_mints_quick_wrap_regardless_of_idle_lock_setting` failed because `unlock_vault_inner` did not accept `quick_pin: Option<&str>`.
- GREEN/REFACTOR: targeted quick-wrap tests passed after adding optional Quick-PIN minting for setup/master unlock and preserving master-only `None` paths.

## Slice E6 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml unlock_mints_quick_wrap_regardless_of_idle_lock_setting` — RED failed as expected, then passed.
- `cargo test --manifest-path src-tauri/Cargo.toml quick_wrap` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml unlock_quick` — passed.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (98 lib tests, 32 integration tests, doc-tests passed).
- Frontend/e2e/build were not run because Slice E6 changed only Rust backend command/session behavior plus OpenSpec progress artifacts.

## Slice E6 Deviations / Notes

- None — implementation matches task 5.6 only. It deliberately does not implement BIP39 removal from task 5.7, import recovery changes from task 5.8, Settings/UI Quick-PIN setup, or Slice F shortcuts.

## Slice E6 Security Invariants

- A valid supplied Quick PIN mints `quick_wrap` only in memory and assigns a fresh nonzero `quick_salt` from `crypto::generate_salt()`; neither value is persisted.
- No Quick PIN supplied preserves the existing master unlock/setup behavior (`quick_wrap = None`) for the transition period.
- Invalid Quick PINs are rejected before quick material is installed.
- Disabled idle-lock does not skip Quick-PIN minting; it only prevents idle-watch-triggered locks, so re-enabling idle-lock within the same session does not require another master unlock.
- Import auto-unlock remains master-password-only and does not mint quick material implicitly.

## Slice E5 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/session.rs` | Modified | Added `SessionConfig.idle_lock_enabled`, loaded it from vault meta, and made `check_idle_and_lock` return `NoAction` when disabled without modifying `timeout_sec`. |
| `src-tauri/src/db.rs` | Modified | Added `META_IDLE_LOCK_ENABLED`, persisted it through `write_vault_meta`/`update_session_config`, defaulted missing keys to `true`, and added meta/config unit coverage. |
| `src-tauri/src/commands.rs` | Modified | Added `SessionStatus.idle_lock_enabled` and `set_session_config_inner(..., idle_lock_enabled)` wiring while preserving timeout and clipboard-clear validation. |
| `src-tauri/src/lib.rs` | Modified | Extended the Tauri `set_session_config` command with optional `idle_lock_enabled`. |
| `src/types.ts`, `src/store/session.ts`, `src/lib/tauri.ts` | Modified | Mirrored the new session config/status field and typed the frontend wrapper option. |
| `src/screens/Settings.tsx` | Modified | Enabled the disable-idle-lock toggle and wired it to `setSessionConfig({ idleLockEnabled })`. |
| `src-tauri/tests/integration.rs`, `src/screens/__tests__/Settings.test.tsx`, related frontend tests | Modified | Added RED/GREEN anchors and updated DTO fixtures for the new status/config field. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 5.5 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice E5 progress while preserving prior E4/E3/E2/E1/D/C history. |

## Slice E5 TDD Evidence

| Task | Test File | Layer | Safety Net | RED | GREEN | REFACTOR |
|------|-----------|-------|------------|-----|-------|----------|
| 5.5 | `src-tauri/tests/integration.rs` | Rust integration | ✅ targeted config/idle tests; ✅ full cargo test | ✅ `disable_idle_lock_no_idle_locks` failed before `idle_lock_enabled` existed. | ✅ Disabled idle-lock returns `NoAction` while preserving timeout. | ✅ `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` clean. |
| 5.5 | `src/screens/__tests__/Settings.test.tsx` | React component | ✅ targeted Settings/session tests; ✅ full npm test/build/e2e | ✅ Settings toggle test failed while disable-lock checkbox was disabled/unwired. | ✅ Toggle calls `setSessionConfig({ idleLockEnabled })` and mirrors status. | ✅ Existing fixture/status shape updated without changing unrelated UI behavior. |

- RED: `cargo test --manifest-path src-tauri/Cargo.toml disable_idle_lock_no_idle_locks` failed because `set_session_config_inner` lacked `idle_lock_enabled`, `SessionConfig` lacked the field, and `VaultMeta` had no persisted flag.
- RED: `npm test -- src/screens/__tests__/Settings.test.tsx` failed because the disable-lock checkbox was still disabled and not wired to `setSessionConfig`.
- GREEN/REFACTOR: targeted Rust and Settings tests passed after adding the persisted config flag, no-action idle gate, DTO mirrors, and live Settings toggle.

## Slice E5 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml disable_idle_lock_no_idle_locks` — RED failed as expected, then passed.
- `cargo test --manifest-path src-tauri/Cargo.toml session_config` — passed.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (98 lib tests, 30 integration tests, doc-tests passed).
- `npm test -- src/screens/__tests__/Settings.test.tsx` — RED failed as expected, then passed.
- `npm test -- src/store/__tests__/session.test.ts src/screens/__tests__/Settings.test.tsx` — passed (20 tests).
- `npm test` — passed (79 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.

## Slice E5 Deviations / Notes

- None — implementation matches task 5.5 only. It deliberately does not implement setup/unlock quick-wrap minting from task 5.6, BIP39 removal from task 5.7, import recovery changes from task 5.8, or Slice F shortcuts.

## Slice E5 Security Invariants

- Missing `idle_lock_enabled` meta defaults to `true`, preserving existing vault behavior after upgrade.
- Disabling idle-lock does not mutate `timeout_sec`; re-enabling resumes with the previously stored timeout.
- Disabled idle-lock prevents only inactivity-triggered idle locks. Manual/full lock paths still zeroize active DEK and retained quick material through existing full-lock behavior.
- The Settings toggle persists only the explicit idle-lock flag and does not weaken Quick-PIN validation, quick backoff, or full-lock semantics.

## Slice E4 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/commands.rs` | Modified | Added Quick-PIN validation and `unlock_quick_inner`; the command only accepts idle-locked state, derives the Quick KEK, unwraps the in-memory quick wrap, restores an unlocked `AppSession`, refreshes the ephemeral quick wrap for the next idle cycle, resets `quick_failure` on success, and records `quick_failure` on wrong PIN without consuming quick material. |
| `src-tauri/src/lib.rs` | Modified | Added the `unlock_quick` Tauri command wrapper, including bounded server-side sleep on `VaultError::RateLimited`, and registered it in the invoke handler. |
| `src-tauri/tests/integration.rs` | Modified | Added RED/GREEN anchors for wrong quick PIN preservation, full-lock rejection, idle-lock success, and deterministic quick backoff progression. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 5.4 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice E4 progress while preserving previous E3/E2/E1/D/C history. |

## Slice E4 TDD Evidence

- RED: `cargo test --manifest-path src-tauri/Cargo.toml unlock_quick` failed because `unlock_quick_inner` did not exist.
- GREEN/REFACTOR: targeted quick-unlock tests passed after adding the inner logic, Tauri command wrapper, and deterministic quick-failure counter behavior.

## Slice E4 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml unlock_quick` — RED failed as expected, then passed after implementation for `unlock_quick_rejected_after_full` and `unlock_quick_after_idle_succeeds`.
- `cargo test --manifest-path src-tauri/Cargo.toml quick_pin` — passed for `wrong_quick_pin_does_not_destroy_quick_wrap` and `wrong_quick_pin_rate_limit_progression`.
- Frontend/e2e/build were not run at this point because Slice E4 changed only Rust backend command/session behavior plus OpenSpec progress artifacts.

## Slice E4 Deviations / Notes

- None — implementation matches task 5.4 only. It deliberately does not implement settings persistence for idle-lock enablement, setup/unlock minting dual wraps beyond test-installed quick material, BIP39 removal, or Slice F shortcuts.

## Slice E4 Security Invariants

- `unlock_quick_inner` rejects fully locked/no-quick-material state with `VaultError::Locked`; a 4-6 digit PIN alone cannot unlock after full lock.
- Malformed Quick PINs are rejected before deriving the Quick KEK or attempting unwrap.
- Wrong Quick PINs increment only `state.quick_failure`, return `RateLimited { delay_ms }`, and leave `state.idle_locked.quick_wrap` intact for later correct unlock.
- Quick backoff reuses `FailureState`: 250ms, 500ms, 1s, 2s, 4s, 8s, then capped at 10s.
- Successful quick unlock clears `state.idle_locked`, restores `AppSession`, refreshes ephemeral quick material for a future idle cycle, and resets `quick_failure`.

## Slice E3 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/crypto.rs` | Modified | Added `QUICK_ARGON2_M`, `QUICK_ARGON2_T`, `QUICK_ARGON2_P`, and `derive_quick_kek(pin, quick_salt)` using Argon2id m=64MiB/t=6/p=4. Added RED/GREEN coverage that locks the exact parameters and exercises one production-cost quick derivation. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 5.3 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice E3 progress while preserving previous E2/E1/D/C history. |

## Slice E3 TDD Evidence

- RED: `cargo test --manifest-path src-tauri/Cargo.toml derive_quick_kek_uses_argon2id_64mib_6t_4p` failed because `QUICK_ARGON2_M`, `QUICK_ARGON2_T`, `QUICK_ARGON2_P`, and `derive_quick_kek` did not exist.
- GREEN/REFACTOR: targeted test passed after adding the dedicated quick KDF constants and the minimal `derive_quick_kek` wrapper over the existing Argon2id `derive_key` path.

## Slice E3 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml derive_quick_kek_uses_argon2id_64mib_6t_4p` — RED failed as expected, then passed after implementation.
- `cargo test --manifest-path src-tauri/Cargo.toml crypto::tests` — passed.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed after formatting check.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed.
- Frontend/e2e/build were not run because Slice E3 changed only Rust crypto code plus OpenSpec progress artifacts.

## Slice E3 Deviations / Notes

- None — implementation matches task 5.3 only. It deliberately does not implement `unlock_quick`, quick-PIN rate limiting, idle-lock settings persistence, dual wraps/setup/unlock minting, BIP39 removal, or Slice F shortcuts.

## Slice E3 Security Invariants

- `derive_quick_kek` always uses Argon2id with m=65,536 KiB (64 MiB), t=6, p=4 and a 32-byte `quick_salt`.
- Quick-PIN KEK material is returned as `Zeroizing<[u8; 32]>`, matching the existing master KEK memory-wipe behavior.
- `quick_salt` uses the existing `generate_salt()` path: 32 bytes from `OsRng`, held only by the caller for future in-memory quick-wrap work.
- No `quick_wrap`, `quick_salt`, or Quick KEK persistence was added in this slice.

## Slice E2 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/session.rs` | Modified | Added `VaultState.quick_failure` substrate and made `lock_session(state, LockSessionKind::Full)` reset it alongside the existing master failure counter while dropping active and idle quick material. Added RED/GREEN coverage for full-lock quick-wrap removal and counter resets. |
| `src-tauri/src/lib.rs` | Modified | Added a shared shutdown full-lock helper that locks the existing `Mutex<VaultState>` safely; wired `.on_window_event` `CloseRequested` and `.run` `RunEvent::ExitRequested` to call full lock and emit `vault://locked`. Added RED/GREEN coverage for the window-close full-lock transition helper. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 5.2 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice E2 progress while preserving prior Slice E1/D/C history. |

## Slice E2 TDD Evidence

- RED: `cargo test --manifest-path src-tauri/Cargo.toml session::tests::full_lock_zeroizes_quick_wrap` failed because `VaultState.quick_failure` did not exist.
- RED: `cargo test --manifest-path src-tauri/Cargo.toml window_close_triggers_full_lock` failed because `VaultState.quick_failure` and the shutdown full-lock helper did not exist.
- GREEN/REFACTOR: targeted tests passed after adding `quick_failure`, resetting it only on full lock, and routing shutdown paths through the existing managed-state mutex.

## Slice E2 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml session::tests::full_lock_zeroizes_quick_wrap` — RED failed as expected, then passed after implementation.
- `cargo test --manifest-path src-tauri/Cargo.toml window_close_triggers_full_lock` — RED failed as expected, then passed after implementation.
- `cargo test --manifest-path src-tauri/Cargo.toml session::tests` — passed (4 tests).
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed after formatting.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (97 lib tests, 25 integration tests, doc-tests passed).
- Frontend/e2e/build were not run because Slice E2 changed only Rust backend shutdown/session-lock code plus OpenSpec progress artifacts.

## Slice E2 Deviations / Notes

- None — implementation matches task 5.2 only. It deliberately does not implement `derive_quick_kek`, `unlock_quick`, quick-PIN rate limiting beyond adding/resetting the substrate counter, idle-lock settings persistence, dual wraps, BIP39 removal, or Slice F shortcuts.

## Slice E2 Security Invariants

- Full lock clears `state.session` and `state.idle_locked`, so neither the active DEK session nor retained idle quick material survives manual, window-close, or process-exit full-lock paths.
- Full lock resets both `state.failure` and `state.quick_failure`; idle lock does not reset quick-PIN failure state.
- Window close and process exit acquire the same managed `Mutex<VaultState>` before calling `lock_session(..., Full)`, preserving the existing race-free state transition model.
- Shutdown full lock is idempotent: repeated close/exit events leave the state fully locked with counters reset and no quick material retained.

## Slice E1 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src-tauri/src/session.rs` | Modified | Added `LockSessionKind`, IPC-serializable `LockKind`, `IdleLockedState`, `AppSession.quick_wrap`/`quick_salt`, `VaultState.idle_locked`, and `lock_session(state, kind)`; idle lock moves quick material into idle state while dropping the DEK session, and full lock drops both active session and idle quick material. |
| `src-tauri/src/commands.rs` | Modified | Added `SessionStatus.lock_kind`; status/unlock/recovery paths report `Unlocked`/`IdleLocked`/`FullyLocked`; manual/import/switch lock calls now use full-lock semantics. |
| `src/types.ts` | Modified | Mirrored the `LockKind` union and required `SessionStatus.lock_kind` field for frontend IPC typing. |
| `src/store/__tests__/session.test.ts` | Modified | Updated session-status/unlock/recovery mocks to include `lock_kind`. |
| `src/screens/__tests__/Unlock.test.tsx` | Modified | Updated unlock/recovery mocks to include `lock_kind`. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 5.1 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice E1 progress while preserving previous Slice D2/D1/C history. |

## Slice E1 TDD Evidence

- RED: `cargo test --manifest-path src-tauri/Cargo.toml session::tests::lock_session_idle_retains_quick_wrap` failed because `LockSessionKind`, `VaultState.idle_locked`, and two-argument `lock_session(state, kind)` did not exist.
- GREEN/REFACTOR: targeted `session::tests` passed after adding the lock-state substrate, plus coverage for full-lock quick-wrap drop and PascalCase `LockKind` serialization.

## Slice E1 Verification

- `cargo test --manifest-path src-tauri/Cargo.toml session::tests::lock_session_idle_retains_quick_wrap` — RED failed as expected, then passed after implementation.
- `cargo test --manifest-path src-tauri/Cargo.toml session::tests` — passed (3 tests).
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` — passed after formatting.
- `cargo test --manifest-path src-tauri/Cargo.toml` — passed (95 lib tests, 25 integration tests, doc-tests passed).
- `npm test -- src/store/__tests__/session.test.ts src/screens/__tests__/Unlock.test.tsx` — passed (21 tests) after TypeScript DTO mirror updates.
- `npm test` — passed (78 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.

## Slice E1 Deviations / Notes

- None — implementation matches task 5.1 only. It deliberately does not implement window-close full lock, Quick-KEK derivation, quick unlock, rate limiting, settings persistence for idle-lock enablement, dual wraps, BIP39 removal, or Slice F shortcuts.

## Slice E1 Security Invariants

- Idle lock drops the active `AppSession` and therefore the DEK, while moving only `quick_wrap`/`quick_salt` into `VaultState.idle_locked` for future quick-unlock work.
- Full lock clears both `state.session` and `state.idle_locked`, so no quick-wrap material survives manual/import/switch full-lock paths.
- `SessionStatus.lock_kind` is the authoritative lock discriminator and serializes as `Unlocked`, `IdleLocked`, or `FullyLocked`; `locked` is derived from it.
- The lock transition still occurs under the existing `Mutex<VaultState>` command boundary; no separate shared mutable lock-state path was added.

## Slice D2 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src/screens/Editor.tsx` | Modified | Existing Secure Notes open in read mode using `NoteViewer`; `Editar` enters edit mode and focuses the first editable field; `Guardar` persists via `updateItem` and returns to read mode; cancel from note edit restores the last saved values. |
| `src/screens/__tests__/Editor.test.tsx` | Modified | Added RED anchor `Editor renders Editar then Guardar then read-only on save`, covering the read→edit→save→read note round trip. |
| `src/strings.ts` | Modified | Added the `Editar` editor action label. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 4.2 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice D2 progress while preserving prior Slice D1/C history. |

## Slice D2 TDD Evidence

- RED: `npm test -- src/screens/__tests__/Editor.test.tsx` failed because existing Note items still rendered editable fields and `Guardar` immediately, with no read-only `NoteViewer` or `Editar` action.
- GREEN/REFACTOR: targeted Editor tests passed after adding note read/edit state, `NoteViewer` integration, `Editar`/`Guardar` branch behavior, saved-value restoration for cancel, and the `Editar` label.

## Slice D2 Verification

- `npm test -- src/screens/__tests__/Editor.test.tsx` — passed (7 tests).
- `npm test -- src/screens/__tests__/Editor.test.tsx src/components/__tests__/NoteViewer.test.tsx` — passed (9 tests).
- `npm test` — passed (78 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.
- Rust tests were not run; no Rust code was touched in Slice D2.

## Slice D2 Deviations / Notes

- None — implementation matches task 4.2 and the note-viewer Editar/Guardar Toggle + Round-trip requirements. Slice E dual-password/BIP39 removal and Slice F global shortcuts remain untouched.

## Slice D1 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src/components/NoteViewer.tsx` | Added | Read-only line-segmented note renderer; classifies blank/comment/executable lines; `//` and `#` comments have no copy control; `;` and `--` lines remain copyable; executable copy passes the exact stored line to the caller. |
| `src/components/__tests__/NoteViewer.test.tsx` | Added | Added RED anchor for `// x` with no copy button and `docker compose up -d` with copy button; covered blank spacer rows plus semicolon and SQL-dash copyable behavior. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 4.1 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice D1 progress while preserving prior Slice C4/C5 history. |

## Slice D1 TDD Evidence

- RED: `npm test -- src/components/__tests__/NoteViewer.test.tsx` failed because `src/components/NoteViewer.tsx` did not exist.
- GREEN/REFACTOR: targeted NoteViewer tests passed after adding the read-only renderer, classifier, blank spacer rows, and `CopyButton` wiring for executable lines only.

## Slice D1 Verification

- `npm test -- src/components/__tests__/NoteViewer.test.tsx` — passed (2 tests).
- `npm test -- src/components/__tests__/NoteViewer.test.tsx src/components/__tests__/CopyButton.test.tsx` — passed (5 tests).
- `npm test` — passed (77 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.
- Rust tests were not run; no Rust code was touched in Slice D1.

## Slice D1 Deviations / Notes

- None — implementation matches design for task 4.1. Editor read-mode integration and Editar/Guardar behavior remain task 4.2 and were intentionally not implemented.

## Slice C5 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src/components/ItemCard.tsx` | Modified | Added category-aware per-row `CopyButton` controls; card rows copy `number`, login rows copy `password` and `url`; card digits render grouped 4×4 while copy uses `copyField`. |
| `src/components/__tests__/ItemCard.test.tsx` | Modified | Added RED anchor `login row copies password and url; card row offers grouped + raw copy`. |
| `src/containers/ItemListContainer.tsx` | Modified | Wired row copy actions to existing backend `copyField(item.id, fieldName)` flow. |
| `src/containers/__tests__/ItemListContainer.test.tsx` | Modified | Mocked clipboard-clear listener for new row `CopyButton`s and covered container copy routing to `copyField`. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 3.5 complete only. |
| `openspec/changes/vault-ux-phase2/apply-progress.md` | Modified | Merged Slice C5 progress without removing prior Slice C4 history. |

## Slice C5 TDD Evidence

- RED: `npm test -- src/components/__tests__/ItemCard.test.tsx` failed because `ItemCard` had no per-row copy controls and did not render grouped card digits.
- GREEN/REFACTOR: targeted tests passed after reusing `CopyButton`, adding category-aware copy actions, wiring `ItemListContainer` to `copyField`, and updating the container test mock for the clipboard-clear listener.

## Slice C5 Verification

- `npm test -- src/components/__tests__/ItemCard.test.tsx` — passed.
- `npm test -- src/components/__tests__/ItemCard.test.tsx src/components/__tests__/CopyButton.test.tsx src/containers/__tests__/ItemListContainer.test.tsx` — passed (10 tests).
- `npm test` — passed (75 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.
- Rust tests were not run; no Rust code was touched in Slice C5.

## Slice C5 Deviations / Notes

- Per-row copy follows the security delta by invoking `copyField(item.id, fieldName)`; the list layer still does not fetch decrypted password/url/card values.
- Grouped 4×4 display is rendered only when raw card digits are supplied to `ItemCard` through the existing optional card-number hook; current list DTOs still intentionally avoid carrying decrypted non-title fields.

## Slice C4 Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `src/lib/cardBrand.ts` | Added | Pure `detectCardBrand` helper for Visa, Mastercard 51-55/2221-2720, and generic card fallback; stable asset mapping. |
| `src/lib/__tests__/cardBrand.test.ts` | Added | RED anchor `detect_brand_visa_mastercard_unknown` plus asset path coverage. |
| `src/assets/brand-visa.svg` | Added | Visa icon asset. |
| `src/assets/brand-mastercard.svg` | Added | Mastercard icon asset. |
| `src/assets/brand-card.svg` | Added | Generic card fallback icon asset. |
| `src/components/ItemCard.tsx` | Modified | Added optional card-brand icon rendering from supplied raw card digits without expanding the list DTO. |
| `src/components/__tests__/ItemCard.test.tsx` | Modified | Covered Visa, Mastercard, and generic icon rendering. |
| `openspec/changes/vault-ux-phase2/tasks.md` | Modified | Marked task 3.4 complete only. |

## TDD Evidence

- RED: `npm test -- src/lib/__tests__/cardBrand.test.ts` failed because `src/lib/cardBrand.ts` did not exist.
- RED: `npm test -- src/components/__tests__/ItemCard.test.tsx` failed because `ItemCard` did not render brand icons.
- GREEN/REFACTOR: targeted tests passed after adding the helper, assets, and optional `cardNumberForBrand` render hook.

## Verification

- `npm test -- src/lib/__tests__/cardBrand.test.ts src/components/__tests__/ItemCard.test.tsx` — passed.
- `npm test` — passed (73 tests).
- `npm run test:e2e` — passed (3 tests).
- `npm run build` — passed.
- Rust tests were not run; no Rust code was touched in Slice C4.

## Deviations / Notes

- Task 3.4 did not fetch decrypted card numbers into list summaries. `ItemCard` exposes an optional `cardNumberForBrand` hook so later read-only card surfaces can provide raw digits without violating the current DTO boundary.
- Task 3.5 remains out of scope: no 4×4 grouped display, no raw card copy, and no login row copy actions were implemented.

## Remaining Tasks

- [ ] 5.1-6.4 later slices.
