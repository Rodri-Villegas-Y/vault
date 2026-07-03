# Tasks: Add Vault MVP

> Stack locked: Tauri (Rust + React/Vite/TS), SQLite per-field ChaCha20-Poly1305,
> Argon2id (m=64MiB, t=3, p=4, salt 32B), DEK wrapped twice (pw + BIP39),
> Zustand + cyberpunk Tailwind Spanish-only, Windows-only MVP. Greenfield.
>
> Note: artifact exceeds the skill's default 530-word budget by design — the
> orchestrator's contract requires per-task ID, file paths, deps, and line
> estimates across a 9-unit crypto MVP. Each task is kept to 1-2 lines.

## Review Workload Forecast

| Field | Value |
|-------|-------|
| Estimated changed lines | ~5000-5200 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | PR 0 → PR 1 → PR 2 → PR 3 → PR 4 → PR 5 → PR 6 → PR 7 → PR 8 (one per work unit) |
| Delivery strategy | ask-always (ask-on-risk) |
| Chain strategy | pending (orchestrator asks user; not decided in this phase) |

Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: pending
400-line budget risk: High

- Total ~5k LOC across 9 units. Every unit except Unit 0 exceeds 400 changed lines,
  so even a per-unit chained split leaves several oversized PRs. Options for the
  user: (a) **feature-branch-chain** with intra-unit sub-splits for Units 1/2/3/6,
  (b) **size:exception** for scaffold/config-heavy PRs (Unit 0, Unit 8 packaging),
  (c) **stacked-to-main** if speed-first. Units form a strict dependency chain
  (0→1→2→3→4→5→6→7→8), so feature-branch-chain gives the cleanest per-PR diffs.
- **Decision needed before apply: Yes** — `ask-always` means the orchestrator MUST
  ask the user which chain strategy to use before `sdd-apply` starts. The review
  workload guard WILL fire here.

### Suggested Work Units

| Unit | Goal | Likely PR | Est LOC | Notes |
|------|------|-----------|---------|-------|
| 0 | Project scaffold | PR 0 | ~390 | base=main; size:exception candidate (generated scaffold/config) |
| 1 | Crypto core (Rust) | PR 1 | ~650 | base=PR 0 branch; deps on 0 |
| 2 | SQLite schema + repo | PR 2 | ~700 | base=PR 1 branch; deps on 1 |
| 3 | Tauri command surface | PR 3 | ~890 | base=PR 2 branch; LARGEST — consider sub-split 3a/3b/3c |
| 4 | .vault export/import | PR 4 | ~620 | base=PR 3 branch; deps on 2+3 |
| 5 | Frontend setup + session UI | PR 5 | ~680 | base=PR 4 branch; deps on 0/3 |
| 6 | Frontend item mgmt UI | PR 6 | ~660 | base=PR 5 branch; consider sub-split |
| 7 | Frontend clipboard + portability UI | PR 7 | ~510 | base=PR 6 branch |
| 8 | Polish + docs + packaging | PR 8 | ~580 | base=PR 7 branch; size:exception candidate (e2e+packaging) |

## Unit 0 — Project Scaffold

- [x] 0.1 `git init` + `.gitignore` (target/, node_modules/, dist/, *.vault, active.db, backup.db, registry.json) — deps: none — ~20 LOC
- [x] 0.2 Tauri + Vite + React + TS scaffold — `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.tsx`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/build.rs`, `src-tauri/src/main.rs` (stub) — deps: 0.1 — ~150 LOC
- [x] 0.3 Tailwind + cyberpunk base theme — `tailwind.config.ts`, `postcss.config.js`, `src/index.css` (neon/magenta/bg palette, scanlines, glow, glitch, neon focus rings) — deps: 0.2 — ~120 LOC
- [x] 0.4 CI baseline — `.github/workflows/ci.yml` (cargo test, cargo clippy -D warnings, cargo fmt --check, npm test, tsc --noEmit) — deps: 0.2 — ~60 LOC
- [x] 0.5 README stub (es) + note to refresh stale `openspec/config.yaml` context — `README.md` — deps: 0.1 — ~40 LOC

## Unit 1 — Crypto Core (Rust)

- [x] 1.1 Argon2id KDF + per-vault 32B salts (m=65536, t=3, p=4) — `src-tauri/src/crypto.rs`, `src-tauri/Cargo.toml` (argon2, chacha20poly1305, rand, zeroize, bip39, borsh, rusqlite) — deps: 0.2 — ~100 LOC
- [x] 1.2 ChaCha20-Poly1305 per-field seal/open (12B nonce, layout nonce‖ct‖tag) — `src-tauri/src/crypto.rs` — deps: 1.1 — ~90 LOC
- [x] 1.3 DEK gen + pw_wrap + mnem_wrap (wrap/unwrap, Zeroizing key) — `src-tauri/src/crypto.rs` — deps: 1.1, 1.2 — ~110 LOC
- [x] 1.4 BIP39 24-word (256-bit) gen + entropy round-trip + recovery unwrap — `src-tauri/src/bip39.rs` — deps: 1.1, 1.3 — ~100 LOC
- [x] 1.5 Password generator CSPRNG + at-least-one-char-per-enabled-class guarantee — `src-tauri/src/crypto.rs` — deps: 1.1 — ~80 LOC
- [x] 1.6 Unit tests: Argon2id round-trip, ChaCha known vectors, wrap/unwrap, BIP39 round-trip, generator class coverage (scenarios: default, no-symbols, 32-char) — `src-tauri/src/crypto.rs` #[cfg(test)], `src-tauri/src/bip39.rs` — deps: 1.1-1.5 — ~170 LOC

## Unit 2 — SQLite Schema + Repo (Rust)

- [x] 2.1 Schema + migrations (fmt_version=1): `vault_meta`, `items`, `item_fields` — `src-tauri/src/db.rs` — deps: 1.3 — ~120 LOC
- [x] 2.2 `vault_meta` KV put/get (db_id, salts, params, pw_wrap, mnem_wrap, mnemonic_ack, created_at) — `src-tauri/src/db.rs` — deps: 2.1 — ~70 LOC
- [x] 2.3 Per-field CRUD: create/update/delete item + fields, list_items, get_item, search_items (title decrypt in session) — `src-tauri/src/db.rs` — deps: 2.1, 1.2 — ~180 LOC
- [x] 2.4 Backup registry (`registry.json`: active/backup → file paths + ids) — `src-tauri/src/db.rs` — deps: 2.1 — ~90 LOC
- [x] 2.5 Backup demote/switch + one-backup-max invariant (discard old backup on demote) — `src-tauri/src/db.rs` — deps: 2.4 — ~80 LOC
- [x] 2.6 Unit tests: in-memory rusqlite, temp-dir, registry invariants, ciphertext-at-rest (scenario: DB inspected at rest) — `src-tauri/src/db.rs` #[cfg(test)] — deps: 2.1-2.5 — ~160 LOC

## Unit 3 — Tauri Command Surface

- [x] 3.1 AppSession state (`dek: Zeroizing<[u8;32]>`, `last_activity: Arc<AtomicU64>`, `clipboard_owner: Mutex<Option<Vec<u8>>>`) — `src-tauri/src/session.rs` — deps: 1.3 — ~90 LOC
- [x] 3.2 Idle timer (15s tick) + lock (zeroize DEK, clear vault-owned clipboard, reset timer) — `src-tauri/src/session.rs` — deps: 3.1 — ~110 LOC
- [x] 3.3 Clipboard guarded copy + auto-clear (arboard, compare-before-clear) + clear-on-lock — `src-tauri/src/clipboard.rs` — deps: 3.1 — ~100 LOC
- [x] 3.4 `setup_vault`, `unlock_vault` (rate-limit delay on fail), `recover_with_mnemonic`, `lock_vault`, `session_status`, `set_session_config` — pure logic in `src-tauri/src/commands.rs`, `#[tauri::command]` wrappers in `src-tauri/src/lib.rs` — deps: 3.1, 3.2, 1.4 — ~150 LOC
- [x] 3.5 Item commands `list_items`/`search_items`/`get_item`/`create_item`/`update_item`/`delete_item` + `generate_password` + `copy_field` — `src-tauri/src/commands.rs` + `lib.rs` — deps: 3.1, 2.3, 1.5, 3.3 — ~140 LOC
- [x] 3.6 Portability command stubs (`export_vault`/`import_vault`/`switch_to_backup`/`list_backups`) — replaced in 4.5 — `src-tauri/src/commands.rs` + `lib.rs` — deps: 3.1 — ~60 LOC
- [x] 3.7 Register 18 commands + 3 events (`vault://locked`, `vault://idling`, `vault://clipboard-cleared`) + state wiring — `src-tauri/src/lib.rs` (no `tauri.conf.json` change needed — `core:default` capability already grants event listen) — deps: 3.4, 3.5, 3.6 — ~60 LOC
- [x] 3.8 Integration tests: setup→unlock→create→lock round-trip, mock clipboard guarded clear (scenarios: unlock success/wrong-pw, auto-lock, manual lock, clipboard clear on lock) — `src-tauri/tests/integration.rs` — deps: 3.7 — ~180 LOC

## Unit 4 — .vault Export/Import

- [x] 4.1 Binary format encode/decode (magic `VULT`, version u16 LE, argon2 m/t/p, pw_salt, mnem_salt, nonce, ct+tag) — `src-tauri/src/format.rs` — deps: 1.2 — ~120 LOC
- [x] 4.2 Borsh `VaultPayload` (db_id, created_at, items Vec<ItemDto>, params) — `src-tauri/src/format.rs`, `src-tauri/Cargo.toml` (borsh) — deps: 4.1, 2.3 — ~90 LOC
- [x] 4.3 `export_vault`: rewrap DEK with pw KEK, Borsh payload, ChaCha encrypt, write file — `src-tauri/src/format.rs` — deps: 4.1, 4.2 — ~80 LOC
- [x] 4.4 `import_vault`: parse header, version rejection with named unsupported version, unwrap, demote active→backup, new active — `src-tauri/src/format.rs` — deps: 4.3, 2.5 — ~110 LOC
- [x] 4.5 Wire `export_vault`/`import_vault`/`switch_to_backup`/`list_backups` commands (replace 3.6 stubs) — `src-tauri/src/main.rs` — deps: 4.3, 4.4, 2.5 — ~70 LOC
- [x] 4.6 Unit + integration tests: en/decode round-trip, version rejection (scenario: reject unsupported version), golden blobs, import-with-backup demote/switch (scenarios: import-into-empty, import-creates-backup, import-discards-old-backup, switch-back-to-backup) — `src-tauri/src/format.rs` #[cfg(test)], `src-tauri/tests/integration.rs` — deps: 4.4 — ~150 LOC

## Unit 5 — Frontend Setup + Session UI

- [x] 5.1 Zustand stores (`session`, `view` state machine: Locked|Setup|Unlock|List|Editor|Settings|Export|Import) + Spanish-only `strings.ts` — `src/store/session.ts`, `src/store/view.ts`, `src/strings.ts` — deps: 0.3 — ~110 LOC
- [x] 5.2 Tauri invoke wrappers + event listeners — `src/lib/tauri.ts` — deps: 5.1 — ~80 LOC
- [x] 5.3 Setup screen (master pw ≥12 + confirm match, BIP39 display once + permanent-loss warning + mnemonic confirm re-entry) — `src/screens/Setup.tsx` — deps: 5.1, 5.2 — ~160 LOC
- [x] 5.4 Unlock + Lock screens — `src/screens/Unlock.tsx`, `src/screens/Lock.tsx` — deps: 5.1, 5.2 — ~110 LOC
- [x] 5.5 Cyberpunk styling applied to session screens — `src/components/NeonButton.tsx`, `src/screens/*.tsx` — deps: 0.3, 5.3, 5.4 — ~80 LOC
- [x] 5.6 Vitest tests: session state transitions, setup validation (too-short, mismatch, mnemonic confirm retry), unlock rate-limit UI — `src/screens/__tests__/*.test.tsx` — deps: 5.3, 5.4 — ~140 LOC

## Unit 6 — Frontend Item Management UI

- [x] 6.1 List screen + 3 fixed category views (Login/Card/Note) + title search — `src/screens/List.tsx`, `src/containers/ItemListContainer.tsx` — deps: 5.1, 5.2 — ~150 LOC
- [x] 6.2 Editor forms (login/card/note field sets) + FieldRow — `src/screens/Editor.tsx`, `src/components/FieldRow.tsx` — deps: 6.1 — ~170 LOC
- [x] 6.3 ItemCard + delete-with-confirmation — `src/components/ItemCard.tsx`, `src/screens/List.tsx` — deps: 6.1 — ~80 LOC
- [x] 6.4 Password generator panel UI (length, 4 toggles, defaults 20/all-on) — `src/containers/GeneratorPanel.tsx` — deps: 6.2 — ~90 LOC
- [x] 6.5 Vitest + RTL tests: list filtering, editor validation, delete confirm, generator defaults/no-symbols/32-char, fixed-categories-only — `src/**/__tests__/*.test.tsx` — deps: 6.1-6.4 — ~170 LOC

## Unit 7 — Frontend Clipboard + Export/Import UI

- [x] 7.1 Copy buttons with auto-clear indicator (listen `vault://clipboard-cleared`) covering ALL sensitive fields (pw, username, card number, CVV, note) — `src/components/CopyButton.tsx`, `src/components/FieldRow.tsx` — deps: 6.2 — ~90 LOC
- [x] 7.2 Export dialog (master pw re-entry + path picker) — `src/screens/Export.tsx` — deps: 5.2 — ~100 LOC
- [x] 7.3 Import dialog with backup-demote notice + backup switch UI (`list_backups`, `switch_to_backup`) — `src/screens/Import.tsx`, `src/screens/Settings.tsx` — deps: 5.2 — ~140 LOC
- [x] 7.4 Global lock/idle event handling (`vault://locked`, `vault://idling`) → view state reset — `src/store/session.ts`, `src/App.tsx` — deps: 5.1, 7.1 — ~60 LOC
- [x] 7.5 Vitest tests: copy indicator lifecycle, export/import flows, backup switch UI — `src/**/__tests__/*.test.tsx` — deps: 7.1-7.3 — ~120 LOC

## Unit 8 — Polish + Docs

- [x] 8.1 README (es): build/run, threat model summary, recovery instructions, Argon2id params — `README.md` — deps: all prior — ~150 LOC
- [x] 8.2 Threat model summary in repo (protected / NOT protected per design) — `docs/THREAT_MODEL.md` — deps: design — ~120 LOC
- [x] 8.3 E2E smoke tests (tauri-driver + Playwright): setup→CRUD→export→import→switch backup — `e2e/smoke.spec.ts`, `e2e/README.md` — deps: 7.3 — ~200 LOC
- [x] 8.4 Packaging: `tauri.conf.json` bundle targets (MSI + NSIS, Windows-only), icons, version — `src-tauri/tauri.conf.json`, `src-tauri/icons/` — deps: 0.2 — ~80 LOC
- [x] 8.5 Final `cargo tauri build` smoke + feed `sdd-verify` inputs — `src-tauri/tauri.conf.json` — deps: 8.4 — ~30 LOC

## Implementation Order

0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 (strict dependency chain).
Rust core (1-4) MUST land before frontend wiring (5-7); Tauri commands (3) unblock
both format (4) and frontend (5-7). Tests are co-located per unit (no separate test
phase) to keep each PR independently verifiable per the review workload guard.

## Notes & Risks

- **Stale config drift**: `openspec/config.yaml` context still says frontend
  "TBD (Svelte recommended)" and cipher "AES-GCM or ChaCha20-Poly1305". Design +
  locked stack say **React/Vite/TS + ChaCha20-Poly1305**. Task 0.5 flags it; a
  follow-up should refresh `openspec/config.yaml` context. Not done here (out of
  tasks-phase scope).
- **Open questions from design** (Argon2 p=4 on low-end Windows, recovery re-wrap
  UX, VirtualLock for DEK) are tracked in `design.md`; they may force tweaks in
  tasks 1.1 / 1.4 / 3.1 during apply.
- Unit 3 (~890 LOC) is the largest slice; if the user picks strict 400-line PRs,
  sub-split into 3a (session+clipboard), 3b (commands+registration), 3c (integration tests).
