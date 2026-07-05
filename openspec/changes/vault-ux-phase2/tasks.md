# Tasks: vault-ux-phase2

Phase-2 UX/feature bundle (18 reqs, Slices A–F). Strict TDD active — every task starts with the named red test (from design's per-slice first-failing-test list), then impl to GREEN. Each task = one reviewable work unit (test + impl + touchpoints together). `test_command`: `cargo test && npm test && npm run test:e2e`.

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | A:~90 · B:~220 · C:~430 · D:~210 · E:~620 · F:~280 → total ≈1850 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | PR A → PR B → PR C → PR D → PR E → PR F (one PR per slice, sequential chain) |
| Delivery strategy | ask-always |
| Chain strategy | pending (orchestrator asks user: stacked-to-main vs feature-branch-chain) |

Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: pending
400-line budget risk: High

### Suggested Work Units (PR boundaries = slice boundaries)

| Unit | Goal | Likely PR | Notes |
|------|------|-----------|-------|
| A | Quick UI fixes (no spec) | PR A | base: main; impl-only, no spec delta |
| B | Responsive + Settings foundation | PR B | base: PR A branch; depends on viewStore substrate |
| C | Item-row redesign + favorites + DTO/exporter | PR C | base: PR B branch; deepest non-crypto slice, spec-richest |
| D | NoteViewer read-only + per-line copy | PR D | base: PR C branch; F routes into this |
| E | Dual-password + BIP39 removal (CRITICAL) | PR E | base: PR D branch; security gate, lock-state machine lands here first |
| F | Global shortcut to pinned notes | PR F | base: PR E branch; reuses lock-state machine + NoteViewer |

**PR boundary per slice**: Slice A=PR A, B=PR B, C=PR C, D=PR D, E=PR E, F=PR F.

## Phase 1: Slice A — Quick UI fixes (impl-only, no spec delta)

- [x] 1.1 RED `viewStore — category persists across navigate('Editor')→navigate('List')`. GREEN: lift `category` from local state to `src/store/viewStore.ts` (new store field). Covers req 1.10 (stay-on-tab). Effort S, risk low.
- [x] 1.2 Remove `.glitch`/`.scan-beam` from `src/index.css`; keep `.text-glow-cyan`; render titles static neon-glow. Covers req 1.2. Impl-only CSS. Effort S, risk low.
- [x] 1.3 Remove dead "¿Sin bodega?" recovery link from setup/recovery screen JSX. Covers req 1.6 (link half; full BIP39 cleanup in Slice E). Effort S, risk low.
- [x] 1.4 Add refresh signal in `viewStore`; `ItemListContainer.tsx` subscribes + triggers refetch post-import. Covers req 1.7 (import refresh bug). Effort S, risk low.

## Phase 2: Slice B — Responsive + Settings foundation (impl-only/config surface)

- [x] 2.1 Add `tauri-plugin-window-state` to `src-tauri/Cargo.toml` + `capabilities/` + register in `lib.rs`. RED e2e "window position restored after restart". Covers req 1.4 (window-state). Effort M, risk low.
- [x] 2.2 Drop fixed `max-w-2xl` containers in screens; responsive flex layout; textarea auto-grow. RED component test "layout wraps ≤640px without overflow". Covers req 1.4 (responsive). Effort M, risk low.
- [x] 2.3 RED Settings render: "renders idle-timeout slider + disable-lock toggle". GREEN: build `Settings.tsx` surface exposing idle-timeout slider, clipboard-clear control, and disable-lock toggle placeholder; backup list. Locks req 1.3 (Settings controls UI; gate specced in Slice E). Effort M, risk low.

## Phase 3: Slice C — Item-row redesign + views/favorites (spec-richest)

- [x] 3.1 RED `db::list_items_orders_favorite_desc`. GREEN: idempotent guarded `ALTER TABLE items ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0` in `db.rs` (pragma_table_info check); `list_items` ORDER BY `favorite DESC, updated_at DESC`; add `favorite: bool` to `ItemMeta`/`RawItem`; `list_all_items_raw` SELECTs `favorite`; `import_item_raw` INSERTs `favorite`. NO FMT_VERSION bump. Effort M, risk med (migration on live vaults). Covers item-management Favorites + data-portability Favorite Flag; critical-sequence: schema lands before DTO/exporter.
- [x] 3.2 Add `favorite: bool` to `ItemDtoV1` (per item); `format.rs`: introduce `VaultPayloadVersioned` enum wrapper (`V0(VaultPayloadV0)`, `V1(VaultPayloadV1)`) with Borsh; `export_vault_to_bytes` always emits `VaultPayloadVersioned::V1`; `import_vault_from_bytes` returns `VaultPayloadVersioned` with V0 fallback; writes `mnem_wrap: vec![]` for new vaults; maps V0 items → `favorite=false`; accepts-and-ignores legacy `mnem_wrap`. RED `import_legacy_payload_defaults_favorite_false_and_ignores_mnem_wrap`. Effort L, risk **high (Borsh V0/V1 deserialization)**. Covers data-portability Export/Import deltas. Critical-sequence flag.
- [x] 3.3 `set_favorite` command in `commands.rs`; `ItemSummary`/`map_summary` carry `favorite: bool`; wire `viewMode` (list/grid) in `viewStore.ts`; redesign `ItemCard.tsx` once for grid/list + favorite star toggle. RED component `ItemCard toggles favorite star and re-sorts within active category`. Covers req 1.8, 1.9, 1.10. Effort L, risk med.
- [x] 3.4 Card brand detection (Visa + Mastercard only; unknown BIN → generic icon) + add `src/assets/brand-{visa,mastercard,card}.svg`. RED `detect_brand_visa_mastercard_unknown`. Covers req 3.3. Effort M, risk low.
- [x] 3.5 Card 4×4 grouped display + raw card-number copy (CopyButton), login password/url per-row copy. RED component `login row copies password and url; card row offers grouped + raw copy`. Covers req 3.1 (card copy), 3.2 (4×4 grouping/raw copy), 4.1 (login copy); clipboard-security Per-Row Copy + Raw vs Grouped Copy deltas. Effort M, risk low.

## Phase 4: Slice D — Note read-only view + per-line copy

- [x] 4.1 RED NoteViewer render: "renders `// x` with NO copy button and `docker compose up -d` WITH copy button". GREEN: create `src/components/NoteViewer.tsx` read-only default; blank lines render empty rows; `;` and `--` lines are copyable (Phase-2 scope). Covers req 2.1 (read-only default), 2.3 (per-line copy classification); note-viewer Read-Only Default + Per-Line Copy; clipboard-security Per-Line Note Copy. Effort L, risk low.
- [x] 4.2 "Editar"/"Guardar" toggle in `Editor.tsx`: default view = NoteViewer; "Editar" enters edit mode (shows Save); "Guardar" exits back to read-only. RED component `Editor renders Editar then Guardar then read-only on save`. Covers req 2.2; note-viewer Editar/Guardar Toggle + Round-trip Consistency. Effort M, risk low.

## Phase 5: Slice E — Dual-password + BIP39 removal (CRITICAL, security gate)

Critical-sequence flag: lock-state machine and `derive_quick_kek` MUST land before any UI depending on them (Slice F).

- [x] 5.1 RED `session::lock_session_idle_retains_quick_wrap` (architecture anchor). GREEN: add `LockKind` enum + `#[serde(rename_all = "PascalCase")]` + `SessionStatus.lock_kind`; single `lock_session(state, kind)` path in `session.rs`; idle_lock retains `AppSession.quick_wrap` (Zeroizing), full_lock drops session + idle_locked together. Effort L, risk **high (lock-state machine race-free)**. Critical-sequence.
- [x] 5.2 RED `session::full_lock_zeroizes_quick_wrap` + `window_close_triggers_full_lock`. GREEN: window-close → `lock_session(..., Full)` via `.on_window_event` (CloseRequested) + `.run` handler (RunEvent::ExitRequested) in `lib.rs`; handler uses `app.state::<Mutex<VaultState>>().lock()`; full_lock resets `quick_failure` alongside `failure`; race-free under existing `Mutex<VaultState>`. Effort M, risk med. Critical-sequence.
- [x] 5.3 `derive_quick_kek` Argon2id m=64MiB/t=6/p=4 in `crypto.rs`; `quick_salt` derivation. RED `derive_quick_kek_uses_argon2id_64mib_6t_4p` param check. Effort M, risk med (verify Windows SIMD runtime at apply). Critical-sequence.
- [x] 5.4 `unlock_quick` command + brute-force rate-limit (FailureState 250ms→10s reused as quick_failure counter). RED `wrong_quick_pin_does_not_destroy_quick_wrap` + `unlock_quick_rejected_after_full` + `unlock_quick_after_idle_succeeds` + `wrong_quick_pin_rate_limit_progression`. Effort L, risk **high (brute-force counter)**. Covers vault-session Quick-PIN Idle Unlock + Full Lock on Window Close + Modified Unlock. Critical-sequence flag: brute-force counter = highest-risk point.
- [x] 5.5 `SessionConfig` + `set_session_config` gain `idle_lock_enabled: bool` persisted under `META_IDLE_LOCK_ENABLED`; `read_vault_meta` defaults missing key to `true`; `check_idle_and_lock` returns `NoAction` when disabled while preserving real `timeout_sec`. RED `disable_idle_lock_no_idle_locks`. GREEN: wire Settings toggle to `set_session_config(idle_lock_enabled=...)`. Effort M, risk low. Covers vault-session Configurable Idle-Lock Disable; req 1.3 gate.
- [x] 5.6 `setup_vault` mints dual wraps (master `pw_wrap` + ephemeral `quick_wrap`); `unlock_vault_inner(state, master_password, quick_pin: Option<&str>)` mints `quick_wrap` and `quick_salt` (via `crypto::generate_salt()`) only when a valid PIN is supplied. Even with idle-lock disabled, `quick_wrap` still minted (uniform path). RED `unlock_mints_quick_wrap_regardless_of_idle_lock_setting`. Effort L, risk med. Critical-sequence.
- [ ] 5.7 Remove BIP39 fully: DELETE `src-tauri/src/bip39.rs`; remove `bip39` crate dep; setup flow offers/generates no mnemonic; remove "Recuperar contraseña" recovery flow + confirm mnemonic step. RED `setup_vault_no_mnemonic_displayed` + `recovery_flow_not_rendered`. Covers req 1.5 (BIP39 removal), 1.6 (recovery cleanup); vault-setup Recovery Flow Absent (ADDED) + BIP39 Recovery Phrase + Mnemonic Confirmation (REMOVED). Effort M, risk med.
- [ ] 5.8 Import accepts-and-ignores legacy `mnem_wrap` (no recovery from mnemonic; recovery from `pw_wrap`/master only). Verify task 3.2 exporter/importer handling covers this end-to-end; add RED `recover_from_pw_wrap_only_not_mnemonic`. Effort S, risk low. Covers vault-session Modified + data-portability Import delta.

## Phase 6: Slice F — Global shortcut to notes (depends on Slice D + lock-state machine from E)

- [ ] 6.1 Add `note_shortcuts(item_id PK, hotkey TEXT UNIQUE)` plaintext table to `db.rs`; hotkeys readable pre-unlock; `delete_item_inner` cascades. RED `db_creates_note_shortcuts_table_with_unique_hotkey`. GREEN schema. Effort S, risk low. Covers global-shortcut Per-Note User-Configurable Binding; critical-sequence: table before binding API.
- [ ] 6.2 `set_note_shortcut_inner` / `clear_note_shortcut_inner` commands; `UNIQUE(hotkey)` gives conflict validation at DB layer. RED `set_note_shortcut_inner_rejects_duplicate_hotkey` (anchor) + `set_note_shortcut_handles_orphaned_hotkey_after_item_delete`. GREEN impl. Effort M, risk low. Covers global-shortcut Conflict Validation + Pinned-Note Deletion Handling.
- [ ] 6.3 Add `tauri-plugin-global-shortcut` to `Cargo.toml` + `capabilities/`; register in `lib.rs` (JS-event vs Rust-register to be verified at apply per design open question). Router reads `SessionStatus.lock_kind` (added in E) → idle-locked focus + Quick-PIN unlock; fully-locked → master unlock. RED e2e `global_shortcut_idle_locked_routes_to_quick_pin` + `global_shortcut_full_locked_routes_to_master`. Effort L, risk med (Tauri 2.x API surface). Covers global-shortcut Locked-State Routing; req 1.12.
- [ ] 6.4 Settings UI for per-note hotkey binding (each pinned note its own hotkey; null until set; conflict-validated). RED component `Settings_set_note_hotkey_null_until_user_binds`. Covers global-shortcut Per-Note User-Configurable Binding UI; req 1.12. Effort M, risk low.

## Coverage map (req → task → spec)

| Req | Task(s) | Spec |
|-----|---------|------|
| 1.2 | 1.2 | impl-only |
| 1.3 | 2.3, 5.5 | vault-session Configurable Idle-Lock Disable |
| 1.4 | 2.1, 2.2 | impl-only |
| 1.5 | 5.7, 5.8 | vault-setup Recovery Flow Absent + BIP39 Removal |
| 1.6 | 1.3, 5.7 | vault-setup Recovery Flow Absent (link not rendered) |
| 1.7 | 1.4 | impl-only (viewStore refresh signal) |
| 1.8 | 3.3 | item-management List/Grid View Modes |
| 1.9 | 3.1, 3.2, 3.3 | item-management Favorites + data-portability Favorite Flag |
| 1.10 | 1.1, 3.3 | item-management Category survives Editor round-trip |
| 1.11 | 5.1–5.6 | vault-session Quick-PIN + Full Lock + Disable + Modified Unlock |
| 1.12 | 6.1–6.4 | global-shortcut (new) |
| 2.1 | 4.1 | note-viewer Read-Only Default |
| 2.2 | 4.2 | note-viewer Editar/Guardar Toggle + Round-trip |
| 2.3 | 4.1 | note-viewer + clipboard-security Per-Line Copy |
| 3.1 | 3.5 | item-management + clipboard-security Per-Row Copy |
| 3.2 | 3.5 | item-management + clipboard-security Raw vs Grouped |
| 3.3 | 3.4 | item-management Card Brand Detection |
| 4.1 | 3.5 | item-management + clipboard-security Per-Row Copy (login branch) |

## Critical-sequence flags (highest-risk)

1. **Borsh `VaultPayloadVersioned` V0/V1 deserialization** (task 3.2) — positional Borsh breaks legacy deserialization; importer mapping must be TDD-covered.
2. **Lock-state machine race-free** (tasks 5.1, 5.2) — `Mutex<VaultState>` paths; idle vs full must be fully TDD-covered.
3. **Brute-force counter for `unlock_quick`** (task 5.4) — short-PIN weak entropy; FailureState 250ms→10s reused.
4. **Window-close → full_lock** (task 5.2) — RunEvent::ExitRequested + CloseRequested both paths.
5. **BIP39 full removal** (task 5.7) — must not break legacy import; importer already accepts `mnem_wrap`.
