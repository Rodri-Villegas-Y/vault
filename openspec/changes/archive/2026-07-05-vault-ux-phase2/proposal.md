# Proposal: vault-ux-phase2

## Intent

Phase-2 UX/feature bundle over the archived `add-vault-mvp`. 18 user requirements (1.2–4.1) covering responsive layout, item-row redesign, note read-only view, dual-password (master + quick-PIN) idle-unlock, BIP39 removal, and a global shortcut to pinned notes. Delivered as one SDD change with internal slices A–F.

## Scope

### In Scope
- Slices A–F (see Approach); all 18 requirements cross-referenced below.
- Ephemeral in-memory `quick_wrap` (master unlocks at-rest vault; short PIN re-unlocks after idle only; window-close → full lock).
- Additive `ALTER TABLE items ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0` (no `FMT_VERSION` bump). Exporter/importer carry `favorite`; importer defaults `favorite=0` for legacy payloads.
- BIP39 fully removed from product: setup offers no mnemonic, recovery flow + dead "¿Sin bodega?" link removed, importer accepts-and-ignores legacy `mnem_wrap`, exporter stops emitting it.
- Global shortcut to pinned notes; binding is user-configurable per pinned note (null until set; conflict-validated).

### Out of Scope
- `password-generator` capability (no delta).
- Amex/Diners/Discover brand detection (Visa+Mastercard only; unknown BIN → generic icon).
- `;` / `--` comment prefixes in NoteViewer (only `//` and `#`).
- Cross-category "Favoritos" view (favorites are within-category sort only).
- Hardware-bound keys (TPM/DPAPI), biometrics, mnemonic rotation.

## Capabilities

### New Capabilities
- `note-viewer`: read-only note rendering with per-line copy + comment classification (`//`,`#`).
- `global-shortcut`: user-configurable hotkey → pinned note routing with locked-state handling.

### Modified Capabilities
- `vault-setup`: REMOVE BIP39 mnemonic requirement + confirmation; setup no longer generates/displays a phrase.
- `vault-session`: ADD quick-PIN idle-unlock (ephemeral `quick_wrap`), full-lock on window-close, configurable idle-lock disable toggle.
- `item-management`: ADD favorites column + within-category sort-to-top; ADD list/grid view modes; ADD per-row copy affordances (card number, login password/url); ADD card brand detection (Visa/Mastercard) + grouped display.
- `clipboard-security`: ADD per-row copy + per-line note copy as covered sensitive-field copy paths.
- `data-portability`: UPDATE payload schema description (`favorite` carried; `mnem_wrap` accepted-and-ignored on import, no longer emitted on export).

## Approach — Slices A→F (ordered by dependency)

| Slice | Reqs | Summary | Spec Deltas |
|-------|------|---------|-------------|
| A — Quick UI fixes | 1.2, 1.6, 1.7, 1.10 | Static neon titles; remove dead link; list refresh signal; lift `category` to viewStore | none (impl-only) |
| B — Responsive + Settings foundation | 1.4, 1.3 | Responsive containers/textarea-auto-grow + `tauri-plugin-window-state`; Settings exposes idle timeout, clipboard-clear, disable-lock toggle, backup list | none (config surface only) |
| C — Item-row redesign | 1.8, 1.9, 3.1, 3.2, 3.3, 4.1 | list/grid views; favorites (DB migrate + DTO + sort); card number copy + 4×4 grouped display (raw copy); Visa/Mastercard brand icons; login password/url copy | item-management, clipboard-security, data-portability |
| D — Note read-only view | 2.1, 2.2, 2.3 | Read-only `NoteViewer` default; "Editar"/"Guardar" toggle; per-line copy with `//`/`#` comment classification | note-viewer (new), clipboard-security |
| E — Dual-password + BIP39 removal | 1.11, 1.5, 1.6 cleanup | Ephemeral `quick_wrap`; idle_lock vs full_lock; window-close→full lock; quick-PIN unlock; remove BIP39 from setup + recovery flow | vault-session, vault-setup, data-portability, clipboard-security |
| F — Global shortcut | 1.12 | `tauri-plugin-global-shortcut` + pinned-note registry; idle-locked → Quick-PIN, fully-locked → master; per-note user-configurable binding | global-shortcut (new) |

**Ordering rationale:** A clears pain + builds viewStore/refresh substrate consumed by C–F. B owns Settings + window-state that E extends. C redesigns the row once (avoids 5 iterations of `ItemCard`). D builds the viewer F routes into. E is deepest/security-critical → isolated with design doc gate. F is smallest, depends on D + B.

## Requirement → Slice Cross-Reference

| Req | Slice | Spec Delta |
|-----|-------|-------------|
| 1.2 static titles | A | none |
| 1.3 Settings controls | B | none |
| 1.4 responsive + window-state | B | none |
| 1.5 BIP39 removal | E | vault-setup, data-portability |
| 1.6 dead link removal | A (link) + E (cleanup) | vault-setup |
| 1.7 import refresh bug | A | none |
| 1.8 list/grid views | C | item-management |
| 1.9 favorites + sort | C | item-management, data-portability |
| 1.10 stay-on-tab | A | none |
| 1.11 dual-password | E | vault-session, clipboard-security |
| 1.12 global shortcut | F | global-shortcut (new) |
| 2.1 read-only default | D | note-viewer (new) |
| 2.2 Editar/Guardar toggle | D | note-viewer |
| 2.3 per-line copy + comments | D | note-viewer, clipboard-security |
| 3.1 card number copy | C | item-management, clipboard-security |
| 3.2 4×4 grouped display | C | item-management |
| 3.3 Visa/Mastercard icons | C | item-management |
| 4.1 login password/url copy | C | item-management, clipboard-security |

**Specs receiving deltas:** vault-setup, vault-session, item-management, clipboard-security, data-portability. New: note-viewer, global-shortcut. **password-generator: OUT OF SCOPE.**

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/index.css` | Modified | Remove `.glitch`/`.scan-beam` animations; keep static `.text-glow-cyan` |
| `src/screens/*.tsx` | Modified | Static titles (A); responsive containers (B); Settings controls (B); row redesign (C); Editor viewer mode (D); Unlock quick-PIN (E); setup BIP39 removal (E) |
| `src/components/ItemCard.tsx` | Modified | Category-aware row; list/grid; favorites star; per-row copy; brand icons (C) |
| `src/components/NoteViewer.tsx` | New | Read-only note view + per-line copy (D) |
| `src/store/viewStore.ts` | New/Modified | `category`, `viewMode`, refresh signal (A) |
| `src-tauri/src/db.rs` | Modified | Additive `favorite` column + sort (C) — no `FMT_VERSION` bump |
| `src-tauri/src/session.rs` | Modified | `quick_wrap` field; idle_lock vs full_lock; window-close handler (E) |
| `src-tauri/src/crypto.rs` | Modified | `derive_quick_kek` + re-wrap helper (E) |
| `src-tauri/src/commands.rs` | Modified | `unlock_quick`, `set_favorite`, pinned-note registry (E, F) |
| `src-tauri/src/format.rs` | Modified | Carry `favorite`; accept-and-ignore legacy `mnem_wrap`; stop emitting `mnem_wrap` (C, E) |
| `src-tauri/src/bip39.rs`, setup flow | Removed | BIP39 generation/recovery removed (E) |
| `src-tauri/Cargo.toml`, `capabilities/` | Modified | `tauri-plugin-window-state` (B), `tauri-plugin-global-shortcut` (F) |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Slice E short-PIN brute-force (weak entropy) | Med | Ephemeral in-memory only + master-pw gate at window-close; rate-limit quick unlock; document threat model in design doc (MUST gate Slice E spec) |
| Lock-state machine bug leaves DEK + `quick_wrap` both alive after full lock | Low (high-impact) | Strict TDD on lock paths; full-lock test covers window-close + manual + forced exit |
| BIP39 removal breaks import of old backups | Low | Importer accepts-and-ignores legacy `mnem_wrap`; recovery derives solely from `pw_wrap`/master |
| `favorite` additive ALTER on existing vaults | Low | Guarded idempotent `ALTER TABLE` (no fmt_version bump); importer defaults `favorite=0` |
| Row component churn across C sub-requirements | Med | ONE redesign slice (C) for 1.8/3.1/3.2/3.3/4.1 — avoid 5 iterations |
| Global-shortcut binding conflicts | Low | Conflict validation on bind; null until user sets |
| Review budget (400 lines) exceeded by bundle | High | Slice into chained PRs (A, B, C, D, E, F each a slice); forecast at sdd-tasks |

## Rollback Plan

- **Slices A–D, F**: revert the slice's commit; no persistent schema/data impact. Favorite column is additive (safe to leave; ignore on rollback).
- **Slice E**: revert commit; old vaults unaffected (no on-disk schema change for `quick_wrap` — ephemeral only). BIP39 removal revert: re-add setup mnemonic flow + recovery; importer already accepts legacy `mnem_wrap` so no backup format split.
- **DB migration guard**: additive ALTER is idempotent; on rollback the `favorite` column remains but is ignored (DEFAULT 0).

## Dependencies

- `tauri-plugin-window-state` (Slice B), `tauri-plugin-global-shortcut` (Slice F) — Tauri 2.x compatible.
- Slice E requires a design doc + threat-model note before spec approval (security review gate).
- Slice F depends on Slice D (note viewer) + Slice B (window-state).

## Success Criteria

- [ ] All 18 requirements (1.2–4.1) implemented and cross-referenced to a slice + spec delta.
- [ ] `cargo test && npm test && npm run test:e2e` green; lock-state machine (idle vs full) fully TDD-covered.
- [ ] No on-disk weakening (`quick_wrap` ephemeral only); `FMT_VERSION` unchanged.
- [ ] Importer accepts legacy `mnem_wrap` (ignored) and payloads lacking `favorite` (defaults 0); exporter emits `favorite`, omits `mnem_wrap`.
- [ ] BIP39 fully absent from product UI; setup offers no mnemonic; recovery flow removed.
- [ ] Global shortcut binding is per-note, user-configurable, conflict-validated, null until set.
- [ ] Brand detection covers Visa + Mastercard; unknown BINs → generic icon.
- [ ] NoteViewer classifies `//` and `#` lines as non-copyable comments; others copyable per-line.
- [ ] Disable idle-lock exposed as a real Settings toggle; favorites sort within-category only.
- [ ] Each slice fits the 400-line review budget (chained PRs where needed).