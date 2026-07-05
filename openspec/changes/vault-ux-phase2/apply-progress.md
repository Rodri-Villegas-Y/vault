# Apply Progress: vault-ux-phase2

**Mode**: Strict TDD
**Delivery strategy**: chained, stacked-to-main
**Latest completed slice**: E8 (task 5.8 only)
**Tasks complete**: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8 / 26 total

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
