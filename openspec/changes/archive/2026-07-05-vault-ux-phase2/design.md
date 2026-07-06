# Design: vault-ux-phase2

## Technical Approach

Phase-2 bundle delivered as six ordered slices A→F over the archived `add-vault-mvp`. The architecture-critical path is **Slice E** (dual-password + BIP39 removal): it splits the single `lock_session` path into a two-state machine (`idle_lock` retains in-memory `quick_wrap`; `full_lock` zeroizes both DEK and `quick_wrap`) and removes the BIP39 dual-wrap from setup/recovery/export. Slices A–D and F are additive UI/UX work layered on a `viewStore` lift (A), a Settings foundation (B), a single `ItemCard` redesign (C), and a `NoteViewer` (D) that Slice F routes into.

Mapping to specs: vault-session delta = Slice E; vault-setup delta = E; data-portability delta = C (favorite) + E (`mnem_wrap` drop); item-management delta = C; clipboard-security delta = C+D; note-viewer new = D; global-shortcut new = F.

## Architecture Decisions

### Decision: Two lock paths via a `LockSessionKind` enum on `lock_session`

**Choice**: `pub enum LockSessionKind { Idle, Full }` and `lock_session(state, kind)`. `Idle` swaps `state.session` to a "DEK-cleared, quick_wrap retained" sub-state; `Full` drops the whole session (DEK + quick_wrap). `AppSession` gains `quick_wrap: Option<Zeroizing<Vec<u8>>>` and `quick_salt: [u8; 32]`. `LockKind` (`Unlocked`/`IdleLocked`/`FullyLocked`) derives `Serialize`/`Deserialize` because it crosses Tauri IPC via `SessionStatus.lock_kind`; the redundant `locked: bool` field is removed and derived from `lock_kind != LockKind::Unlocked`.
**Alternatives**: Two separate functions (`idle_lock`/`full_lock`) — rejected: duplicates the clipboard-clear + failure-reset logic and invites divergence.
**Rationale**: The spec invariant ("full lock zeroizes BOTH; idle retains quick_wrap") is enforced by one parameter; the existing `lock_session` callers (`lock_vault_inner`, `idle_tick_inner`, `import_vault_inner`) pass the kind explicitly.

### Decision: Disable-idle-lock = explicit `idle_lock_enabled` flag + retained `timeout_sec`

**Choice**: Add `idle_lock_enabled: bool` to `SessionConfig` and persist it in `vault_meta` under `idle_lock_enabled` (integer `0`/`1`). `check_idle_and_lock` returns `NoAction` when `!state.config.idle_lock_enabled`, regardless of `timeout_sec`. `set_session_config_inner` accepts an optional `idle_lock_enabled` flag and continues to reject `timeout_sec` values below `MIN_TIMEOUT_SEC` (still 5). The real timeout is preserved while idle-lock is off so it resumes automatically when re-enabled.
**Alternatives**: `timeout_sec = 0` sentinel — rejected: overwrites the user's real timeout; re-enabling idle-lock cannot restore the previous value without separate memory in the frontend or a second meta key.
**Rationale**: Explicit flag keeps `timeout_sec` honest (it always means "seconds"), satisfies the spec scenario "previous timeout resumes when re-enabled," and the importer can default absent keys to enabled + the default timeout.

### Decision: Quick-KEK Argon2id params HARDER than master (m=64 MiB, t=6, p=4)

**Choice**: `QUICK_ARGON2_M=65_536`, `QUICK_ARGON2_T=6`, `QUICK_ARGON2_P=4` — same memory as master (64 MiB) but **double the iterations** (6 vs 3), so a single `derive_quick_kek` call costs roughly 2× a master unlock.
**Alternatives**: (a) "lighter than master" (t=1) per spec hint — rejected: PIN entropy (~13–20 bits for 4–6 digits) is too weak to skimp. (b) m=128 MiB — rejected: doubles RAM for a routine idle-resume; iteration cost is cheaper than memory cost for UX.
**Rationale / threat model**: `quick_wrap` is **never persisted** ⇒ no offline-brute-force target exists. The only attack surface is *online* `unlock_quick` attempts, which are bounded by `FailureState` (250ms→10s exponential) AND the per-call Argon2id cost. Doubling `t` raises the per-attempt CPU cost without growing RAM, keeping idle-resume latency ≈2× a master unlock (≈300–500 ms) — acceptable for an occasional resume. Master KDF keeps m=64/t=3/p=4 because it must resist *offline* GPU attacks against on-disk `pw_wrap`; quick KDF trades offline-resistance (not needed) for online-attempt cost.

### Decision: Pinned-note registry = new `note_shortcuts(item_id PK, hotkey TEXT UNIQUE)` table

**Choice**: New plaintext table (NOT encrypted; hotkeys must be readable while locked to focus the window before unlock). `hotkey` stored Tauri-format string e.g. `"Ctrl+Alt+1"`. `UNIQUE(hotkey)` enforces conflict validation at the DB layer; `set_note_shortcut_inner` checks `OR REPLACE` semantics to reject conflicts with a `VaultError::ShortcutConflict`. `delete_item_inner` cascades deletion to `note_shortcuts`.
**Alternatives**: (a) `item_shortcut` column on `items` — rejected: every list DTO would carry a hotkey field; mixing plaintext routing data into the encrypted-items domain. (b) `vault_meta` key-value map — rejected: no UNIQUE constraint, harder to enumerate bindings.
**Rationale**: Hotkeys are non-sensitive (they reveal "the user pinned something," not vault content) and the locked-state router needs them pre-unlock; a dedicated table gives conflict-validation + cascade-delete for free.

## Data Flow — Slice E lock-state machine

```
                      unlock_vault(pw, quick_pin?)
   fully_locked ────────────────────────────────► unlocked
     ▲                                                │
     │ full_lock (window-close / manual / exit)        │ idle_lock (timeout, when enabled)
     │ drops: dek + quick_wrap; lock_kind=FullyLocked  │ drops: dek only; keeps quick_wrap; lock_kind=IdleLocked
     │                                                ▼
     │                                          idle_locked
     │                                                │ unlock_quick(pin)
     │                                                ▼
     └─────────────── (rate-limit on wrong pin) ◄─ unlocked (lock_kind=Unlocked)
```

### Sequence — idle_lock → quick-PIN resume

`[idle watcher tick]` → `check_idle_and_lock(state, now)` reads `state.config`; if `idle_lock_enabled` and expired → `lock_session(state, LockSessionKind::Idle)` (DEK dropped; `quick_wrap` kept in a new `IdleLockedState` held on `VaultState`) → emit `vault://locked` with payload `{lock_kind:"IdleLocked"}` → frontend reads `SessionStatus.lock_kind` and renders the `QuickUnlock` screen → user enters PIN → `unlock_quick_inner(pin)` validates the PIN is 4–6 ASCII digits → `derive_quick_kek(pin, quick_salt)` → `unwrap_dek(quick_wrap, quick_kek)` → `AppSession::new(dek, now)` (DEK reloaded; `quick_wrap` **regenerated** from the live DEK under the same PIN so the next idle cycle works) → emit `vault://unlocked` with `lock_kind="Unlocked"`. If no `quick_pin` was supplied at master unlock, no `quick_wrap` is minted and idle-lock transitions report `lock_kind="FullyLocked"` so the frontend shows the master unlock surface. `quick_salt` is generated with `crypto::generate_salt()` during master unlock when a `quick_pin` is supplied.

### Sequence — full_lock on window close

`[Tauri RunEvent::ExitRequested]` (or `WindowEvent::CloseRequested`) → `lock_session(state, LockSessionKind::Full)` → drop `AppSession` AND `IdleLockedState.quick_wrap`; reset both `state.failure` and `state.quick_failure` → emit `vault://locked` with payload `{lock_kind:"FullyLocked"}` → next launch / refresh starts in the master-only unlock surface. Added in `lib.rs::run()` via `.on_window_event(|app, e| if let WindowEvent::CloseRequested = e { let mut state = app.state::<Mutex<VaultState>>().lock(); lock_session(&mut *state, LockSessionKind::Full) })` and a `.run` handler for `RunEvent::ExitRequested` that locks with `app.state::<Mutex<VaultState>>().lock()` before calling `lock_session(...)`. **Race**: the lock is taken under the existing `Mutex<VaultState>`; an in-flight `unlock_quick` concurrent with close simply fails with `Locked` after the full lock completes — no torn state.

### Sequence — import_vault_inner with versioned payload

`import_vault_inner(path, master_password)` → `format::decode` header → `format::import_vault_from_bytes` → `VaultPayloadVersioned` (V1 preferred; V0 fallback) → build `VaultMeta` from payload (`mnem_wrap` ignored for new vaults; legacy bytes may be present but unused) → write `vault_meta` → for each `item` in `payload.items`, build `db::RawItem` carrying `item.favorite` (V0 → `false`) → `db::import_item_raw` → `db::set_active` → `unlock_vault_inner(state, &master_password, None)` to auto-unlock. The `favorite` column is written via a guarded ALTER in `db::open` before item import.

## Architecture Decisions — Slice E brute-force + disable-lock

### Decision: `unlock_quick` reuses `FailureState` with a dedicated counter

**Choice**: Add `quick_failure: FailureState` to `VaultState` (separate from master `failure`). Same 250ms→10s exponential backoff. `quick_wrap` is NEVER destroyed by failed attempts (spec scenario "Wrong quick PIN is rate-limited" — `quick_wrap` survives).
**Rationale**: Reuses the proven backoff primitive; a separate counter avoids resetting master's rate-limit on a quick-PIN typo.

### Decision: disable idle-lock ⇒ `quick_wrap` still minted but never required

**Choice**: At master unlock, `quick_wrap` is ALWAYS derived when a PIN is supplied, regardless of the `idle_lock_enabled` toggle. With idle-lock disabled, the idle watcher never fires `idle_lock`, so `quick_wrap` sits unused until a manual `full_lock` drops it.
**Alternatives**: Skip `quick_wrap` derivation when disabled — rejected: complicates the unlock path with a branch; if the user later re-enables idle-lock, the existing session would lack `quick_wrap` until next master unlock — surprising.
**Rationale**: Uniform unlock path; `quick_wrap` is ephemeral and zeroized on every full lock regardless.

## Card brand detection + Note classifier (Slices C/D)

Brand: pure `detectBrand(digits: string): "visa" | "mc" | "generic"` — Visa `^4`, MC `^(5[1-5]|2[2-7])`, else generic. Icons: `src/assets/brand-{visa,mc,generic}.svg`. Grouped display via `formatCardGrouped(raw)` in `ItemCard` + `NoteViewer` read view only; editor input stays raw; `copyField(id,"number")` already returns raw digits (no change).

Note classifier: pure `classifyLine(line): "comment" | "executable" | "blank"` — trim leading whitespace, then `startsWith("//") || startsWith("#")` → comment; empty-after-trim → blank; else executable. `NoteViewer` renders per-line rows; comment rows get `.text-cyber-purple/60` style and NO `CopyButton`; executable rows get a `CopyButton` copying the **exact stored line bytes** (classification trims only for matching, not for payload). Edge cases: indented `  // x` → comment; `cmd # inline` → executable (no mid-line comment detection); blank → spacer row.

## Schema migration (Slice C)

Idempotent guarded ALTER in `db::open` after schema init:

```rust
let has_fav: bool = conn
    .prepare("SELECT 1 FROM pragma_table_info('items') WHERE name='favorite'")?
    .exists([])?;
if !has_fav {
    conn.execute("ALTER TABLE items ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0", [])?;
}
```

`list_items` ORDER BY becomes `favorite DESC, updated_at DESC`. `ItemMeta` + `ItemSummary` gain `favorite: bool`; `map_summary` copies it through so the frontend can sort/render favorites. `db::RawItem` gains `favorite: bool`; `list_all_items_raw` SELECTs the column; `import_item_raw` INSERTs it so export/import round-trips the flag. `set_favorite_inner(id, value)` writes the column. No `FMT_VERSION` bump.

`format.rs`: `VaultPayload` is replaced by a versioned Borsh enum wrapper so legacy V0 bytes deserialize without positional corruption. `VaultPayloadV0` is an exact copy of the current `VaultPayload` struct (field names, types, and order). `VaultPayloadV1` is V0 plus only the changes required by this change:

```rust
#[derive(BorshSerialize, BorshDeserialize)]
pub enum VaultPayloadVersioned {
    V0(VaultPayloadV0),
    V1(VaultPayloadV1),
}

/// Exact current flat payload (legacy import only).
#[derive(BorshSerialize, BorshDeserialize)]
pub struct VaultPayloadV0 {
    pub db_id: String,
    pub created_at: i64,
    pub items: Vec<ItemDtoV0>,
    pub argon2_m: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    pub pw_wrap: Vec<u8>,
    pub mnem_wrap: Vec<u8>,
    pub mnemonic_ack: bool,
    pub session_timeout_sec: u32,
    pub clipboard_clear_sec: u32,
}

/// Current payload plus item-level favorite.
#[derive(BorshSerialize, BorshDeserialize)]
pub struct VaultPayloadV1 {
    pub db_id: String,
    pub created_at: i64,
    pub items: Vec<ItemDtoV1>,
    pub argon2_m: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    pub pw_wrap: Vec<u8>,
    pub mnem_wrap: Vec<u8>,
    pub mnemonic_ack: bool,
    pub session_timeout_sec: u32,
    pub clipboard_clear_sec: u32,
}

#[derive(BorshSerialize, BorshDeserialize)]
pub struct ItemDtoV0 {
    pub id: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub icon_key: Option<String>,
    pub fields: Vec<FieldDto>,
}

#[derive(BorshSerialize, BorshDeserialize)]
pub struct ItemDtoV1 {
    pub id: String,
    pub category: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub icon_key: Option<String>,
    pub favorite: bool,
    pub fields: Vec<FieldDto>,
}
```

`ItemDtoV1` = V0 item fields + `favorite: bool` at the item level. Export always serializes `VaultPayloadVersioned::V1(...)`. Import first attempts `VaultPayloadVersioned` deserialization (Borsh reads the enum discriminant first); on failure it falls back to the legacy flat `VaultPayloadV0` bytes. V0 `mnem_wrap` is **ignored** (not written to `vault_meta`); V0 items are mapped to `favorite=false`. `FMT_VERSION` is unchanged.

## File Changes

| File | Action | Description |
|------|--------|-------------|
| `src-tauri/src/session.rs` | Modify | `AppSession` +`quick_wrap`/`quick_salt`; `LockSessionKind` + `LockKind` enums (`#[derive(Serialize, Deserialize)]` with `#[serde(rename_all = "PascalCase")]`); `SessionStatus.lock_kind`; `lock_session(state, kind)` resets `quick_failure` on `Full`; `FailureState` reuse for quick; `SessionConfig` +`idle_lock_enabled` (default `true`) |
| `src-tauri/src/crypto.rs` | Modify | `derive_quick_kek(pin, quick_salt)` with QUICK params; `QUICK_ARGON2_*` constants; update module docstring to remove BIP39 dual-wrap language |
| `src-tauri/src/commands.rs` | Modify | `unlock_vault_inner(state, master_password, quick_pin: Option<&str>)` mints `quick_wrap`; `unlock_quick_inner` validates 4–6 digit PIN; `set_favorite_inner`; `set_note_shortcut_inner`/`list_note_shortcuts_inner`; `delete_item_inner` cascade; export/import drop `mnem_wrap`, carry per-item `favorite`; setup drops BIP39; **remove** `recover_with_mnemonic` command and DTOs; **remove** `SetupResult.mnemonic`; add `favorite` to `ItemSummary`/`map_summary` |
| `src-tauri/src/db.rs` | Modify | Idempotent `favorite` ALTER + `list_items` ORDER BY; add `favorite: bool` to `ItemMeta`/`RawItem`; `list_all_items_raw` SELECTs `favorite`; `import_item_raw` INSERTs `favorite`; `note_shortcuts` table + CRUD; `set_favorite`; `update_session_config` writes `META_IDLE_LOCK_ENABLED`; `read_vault_meta` defaults missing `mnem_salt`/`mnem_wrap` to empty vec and missing `mnemonic_ack` to `false`; remove `mnem_wrap` writes on import |
| `src-tauri/src/format.rs` | Modify | `ItemDtoV0`/`ItemDtoV1`; `VaultPayloadVersioned` enum wrapper matching actual `VaultPayload` field order; `export_vault_to_bytes` produces `VaultPayloadVersioned::V1`; `import_vault_from_bytes` returns `VaultPayloadVersioned` with V0 fallback; update module docstring to remove BIP39 recovery claims |
| `src-tauri/src/bip39.rs` | Delete | BIP39 generation/recovery removed |
| `src-tauri/src/lib.rs` | Modify | Window close → `lock_session(..., Full)` via `app.state::<Mutex<VaultState>>().lock()`; `unlock_vault` accepts `quick_pin: Option<String>`; `set_session_config` accepts `idle_lock_enabled: bool`; register `tauri-plugin-window-state` + `tauri-plugin-global-shortcut`; wire shortcut events to router; new commands in `invoke_handler`; **remove** `recover_with_mnemonic` handler registration |
| `src-tauri/src/session.rs` | Modify | **Remove** `VaultError::Bip39` and `VaultError::InvalidMnemonic` variants |
| `src/screens/Setup.tsx` | Modify | **Remove** mnemonic display/steps and any test expectations |
| `src/screens/Recovery*.tsx` (or recovery route) | Delete | BIP39 recovery screen/route removed |
| `src-tauri/Cargo.toml` | Modify | +`tauri-plugin-window-state`, +`tauri-plugin-global-shortcut`; −`bip39` |
| `src-tauri/capabilities/` | Modify | Permissions for window-state + global-shortcut |
| `src/store/view.ts` | Modify | +`category`, +`viewMode`, +`listRevision` (refresh signal) |
| `src/store/session.ts` | Modify | +`lock_kind: LockKind` (`Unlocked`/`IdleLocked`/`FullyLocked`); `unlockQuick(pin)` action; lock-event kinds drive the unlock screen |
| `src/components/ItemCard.tsx` | Modify | Category-aware row; list/grid; favorite star; per-row CopyButton (card number / login password+url); brand icon |
| `src/components/NoteViewer.tsx` | New | Read-only note render + per-line classifier + CopyButton per executable line |
| `src/components/CopyButton.tsx` | Modify | Reuse for per-row + per-line copy |
| `src/screens/Unlock.tsx` | Modify | Quick-PIN mode toggle; remove dead "¿Sin bodega?" link |
| `src/screens/Setup.tsx` | Modify | Remove BIP39 steps 2+3 |
| `src/screens/Editor.tsx` | Modify | `editing` flag; render `NoteViewer` for notes in read mode; Editar/Guardar toggle; grouped card display |
| `src/screens/Settings.tsx` | Modify | Idle-timeout slider, clipboard-clear slider, disable-lock toggle, per-note shortcut recorder |
| `src/screens/List.tsx` | Modify | Read `category`/`viewMode` from viewStore; list/grid toggle; refresh on `listRevision` |
| `src/containers/ItemListContainer.tsx` | Modify | Effect deps `+listRevision`; pass `viewMode` to `ItemCard` |
| `src/index.css` | Modify | Remove `.glitch`/`.scan-beam` keyframes; keep `.text-glow-cyan` |
| `src/assets/brand-*.svg` | New | Visa, Mastercard, generic card icons |
| `src/lib/tauri.ts` | Modify | Bindings: `unlockQuick`, `setFavorite`, `setNoteShortcut`, `listNoteShortcuts`, `deleteNoteShortcut` |

## Interfaces / Contracts

```rust
// session.rs
pub enum LockSessionKind { Idle, Full }
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")] // crosses Tauri IPC as "Unlocked"/"IdleLocked"/"FullyLocked"
pub enum LockKind { Unlocked, IdleLocked, FullyLocked }
pub struct SessionStatus {
    pub setup: bool,
    pub timeout_secs: u32,
    pub clipboard_clear_secs: u32,
    pub lock_kind: LockKind, // IPC needs Serialize/Deserialize
}
pub struct IdleLockedState { pub quick_wrap: Zeroizing<Vec<u8>>, pub quick_salt: [u8; 32], pub clipboard_owner: Arc<Mutex<Option<Vec<u8>>>> }
pub struct SessionConfig {
    pub timeout_sec: u32,
    pub clipboard_clear_sec: u32,
    pub idle_lock_enabled: bool,
}
pub struct VaultState { /* existing */ pub idle_locked: Option<IdleLockedState>, pub quick_failure: FailureState }
pub fn lock_session(state: &mut VaultState, kind: LockSessionKind) -> Result<SessionStatus, VaultError>;

// crypto.rs
pub const QUICK_ARGON2_M: u32 = 65_536; pub const QUICK_ARGON2_T: u32 = 6; pub const QUICK_ARGON2_P: u32 = 4;
pub fn derive_quick_kek(pin: &[u8], quick_salt: &[u8; 32]) -> Result<Zeroizing<[u8; 32]>, CryptoError>;

// commands.rs
pub fn unlock_vault_inner(
    state: &mut VaultState,
    master_password: &str,
    quick_pin: Option<&str>,
) -> Result<SessionStatus, VaultError>;
pub fn unlock_quick_inner(state: &mut VaultState, pin: &str) -> Result<SessionStatus, VaultError>;
pub fn set_favorite_inner(state: &mut VaultState, id: &str, favorite: bool) -> Result<(), VaultError>;
pub fn set_note_shortcut_inner(state: &mut VaultState, item_id: &str, hotkey: Option<&str>) -> Result<(), VaultError>;
pub fn list_note_shortcuts_inner(state: &mut VaultState) -> Result<Vec<NoteShortcutDto>, VaultError>;

// lib.rs IPC handlers
#[tauri::command]
fn unlock_vault(
    master_password: String,
    quick_pin: Option<String>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<SessionStatus, String>;
#[tauri::command]
fn set_session_config(
    timeout_secs: Option<u64>,
    clipboard_clear_secs: Option<u64>,
    idle_lock_enabled: Option<bool>,
    state: State<'_, Mutex<VaultState>>,
) -> Result<(), String>;

// format.rs
pub fn export_vault_to_bytes(
    master_password: &str,
    pw_salt: &[u8; 32],
    mnem_salt: &[u8; 32],
    argon2_params: &crypto::Argon2Params,
    payload: &VaultPayloadVersioned,
) -> Result<Vec<u8>, FormatError>;
pub fn import_vault_from_bytes(
    bytes: &[u8],
    master_password: &str,
) -> Result<VaultPayloadVersioned, FormatError>;

// Quick-PIN validation
const QUICK_PIN_MIN_LEN: usize = 4;
const QUICK_PIN_MAX_LEN: usize = 6;
fn validate_quick_pin(pin: &str) -> Result<(), VaultError> {
    if pin.len() < QUICK_PIN_MIN_LEN || pin.len() > QUICK_PIN_MAX_LEN || !pin.chars().all(|c| c.is_ascii_digit()) {
        return Err(VaultError::InvalidConfig("quick PIN must be 4-6 digits".into()));
    }
    Ok(())
}
```

## Testing Strategy (strict TDD — `cargo test && npm test && npm run test:e2e`)

| Layer | Focus | Approach |
|-------|------|----------|
| Unit (Rust `*_inner`, fast Argon2 params) | `derive_quick_kek` round-trip; `lock_session(Idle)` retains `quick_wrap`; `lock_session(Full)` zeroizes both; `FailureState` quick counter; `detectBrand`/`classifyLine` pure; `formatCardGrouped` pure; idempotent ALTER; `set_favorite` sort; shortcut conflict; `mnem_wrap` ignored on import; legacy `favorite`-absent → 0; Quick-PIN rejects non-digit/short/long input | `#[cfg(test)] mod tests` in each module with `fast_params()` already present |
| Integration (Tauri round-trip, no webview) | setup→unlock(quick_pin)→idle_lock→unlock_quick→full_lock; window-close → full_lock (inject `LockSessionKind::Full`); wrong-PIN rate-limit; disable/enable idle-lock preserves timeout; export/import with per-item `favorite` + legacy `mnem_wrap` | Existing `commands` integration tests against mock clipboard |
| Unit (Vitest, components) | `NoteViewer` classifier renders comment/executable/blank; `ItemCard` per-row copy buttons by category; brand icon; `viewStore` lift (category/viewMode survive remount); `listRevision` triggers refetch | `@testing-library/react` + jsdom + mock `lib/tauri` |
| E2E (Vitest node smoke / Playwright if available) | unlock→create note→list round-trip survives; Settings shortcut recorder; manual lock → full gate | Current Vitest-node smoke harness |

**Lock-state machine is the test focus**: dedicated integration tests for `idle_lock_keeps_quick_wrap`, `full_lock_zeroizes_quick_wrap`, `unlock_quick_after_idle`, `unlock_quick_rejected_after_full`, `wrong_quick_pin_does_not_destroy_quick_wrap`, `disable_idle_lock_no_idle_locks`, `window_close_triggers_full_lock`.

## TDD-first failures per slice (anchor tests — written RED before implementation)

| Slice | First failing test (red) |
|-------|--------------------------|
| A | `viewStore` — "category persists across navigate('Editor')→navigate('List')" (`src/store/__tests__/view.test.ts`) |
| B | `Settings` — "renders idle-timeout slider + disable-lock toggle" (`src/screens/__tests__/Settings.test.tsx`) |
| C | `db::list_items_orders_favorite_desc` (`src-tauri/src/db.rs` `#[cfg(test)]`) — fails until ALTER + ORDER BY land |
| D | `NoteViewer` — "renders `// x` line with NO copy button and `docker compose up -d` WITH copy button" (`src/components/__tests__/NoteViewer.test.tsx`) |
| E | `session::lock_session_idle_retains_quick_wrap` (`src-tauri/src/session.rs` `#[cfg(test)]`) — fails until `LockSessionKind` lands |
| F | `set_note_shortcut_inner_rejects_duplicate_hotkey` (`src-tauri/src/commands.rs` `#[cfg(test)]`) — fails until conflict validation lands |

## BIP39 cleanup checklist

Slice E removes BIP39 from the product. Ensure these source artifacts are updated:

- [ ] `src-tauri/src/crypto.rs` — update module docstring to describe single password-wrap key model (no mnemonic KEK).
- [ ] `src-tauri/src/format.rs` — update module docstring to remove "mnemonic recovery path" claims; V1 exporter writes `mnem_wrap` as empty/zero bytes for new vaults (the struct field is retained for legacy compatibility).
- [ ] `src-tauri/src/db.rs` — update module docstring to note legacy `mnem_salt`/`mnem_wrap`/`mnemonic_ack` are ignored for new vaults; `read_vault_meta` defaults absent `mnem_salt`/`mnem_wrap` to empty vec and absent `mnemonic_ack` to `false`.
- [ ] `src-tauri/src/commands.rs` — remove `recover_with_mnemonic_inner`, `SetupResult.mnemonic`, BIP39 imports; update `setup_vault_with_params` to write zeros/None for mnemonic fields.
- [ ] `src-tauri/src/crypto.rs` tests — remove or rewrite `dek_wrap_unwrap_round_trip_with_mnemonic_kek` and `dek_dual_wrap_uses_same_dek` (these test the removed dual-wrap invariant).

Legacy vaults and legacy `.vault` imports keep their on-disk `mnem_wrap` bytes but the code no longer uses them.

## Migration / Rollout

- `favorite` ALTER is idempotent and additive; rollback leaves the column ignored (DEFAULT 0).
- `idle_lock_enabled` meta key is new; older vaults default to enabled so behavior does not change on upgrade.
- `note_shortcuts` table is new; rollback drops it (no user data lost — bindings are re-creatable).
- `VaultPayloadVersioned` V0→V1 is importer-side: legacy `.vault` files lacking `favorite` import fine (default 0); new files always write `VaultPayloadVersioned::V1`. The V1 struct keeps all current `VaultPayload` fields (including `mnem_wrap`/`mnemonic_ack`) so it matches the actual source struct; the new exporter copies whatever is in `vault_meta` (empty bytes/`false` for new vaults) and the new product does not use `mnem_wrap`. OLD BUILD importers expect the legacy flat struct and will fail on new files — acceptable because the new product removes BIP39 recovery entirely and the export/import round-trip is only supported between builds of this phase.
- BIP39 rollback: re-add `bip39.rs` + Setup steps + `mnem_wrap` derivation; importer already accepts legacy so no backup split.
- Slice ordering keeps each PR within the 400-line review budget (chained PRs A→F per the proposal risk row).

## Open Questions

- [ ] Confirm the `tauri-plugin-global-shortcut` API for Tauri 2.x emits a JS-side event vs requiring a Rust-side `register(receiver)` closure — affects whether the locked-state router lives in `App.tsx` (event listener) or `lib.rs` (Rust emit). Must check at apply time.
- [ ] Whether `argon2` crate permits m=64 MiB / t=6 / p=4 under the `SIMD` backend used on Windows targets at runtime — verify no panic on the MSRV test VM before locking the constant.
- [x] `LockKind` IPC serialization uses `#[serde(rename_all = "PascalCase")]` so Tauri IPC exposes `"Unlocked"`, `"IdleLocked"`, and `"FullyLocked"`.

## Known Risks Carried to Apply — Slice E (Judgment Day approved with documented risks)

The following issues were identified during Judgment Day Rounds 1–4 and accepted by the user as implementation-time risks rather than blockers:

1. **CRITICAL — `quick_wrap` ownership/move semantics**: The design must explicitly implement the move of `quick_wrap`/`quick_salt` from `AppSession` (unlocked) into `IdleLockedState` (idle-locked) and back on `unlock_quick`. Failure to implement this correctly breaks the lock-state machine. Verify with integration tests covering idle-lock → quick-unlock → idle-lock cycles.
2. `idle_lock_enabled` must be loaded from `VaultMeta` into `SessionConfig` via `config_from_meta` and persisted via `db::update_session_config`. `SessionStatus` must expose `idle_lock_enabled` so Settings reflects the persisted value.
3. `idle_tick_inner` must return enough information (e.g. `Option<SessionStatus>` or `LockKind`) for the frontend watcher to emit `vault://locked` with the correct `lock_kind` payload.
4. `set_session_config_inner` and `db::update_session_config` signatures must include `idle_lock_enabled: Option<bool>` (or `bool`).
5. `setup_vault_inner` should accept an optional `quick_pin` parameter so the user can set the Quick-PIN during setup if desired.
6. `quick_failure` must reset after a successful `unlock_quick`, not only on full lock.
7. `IdleLockedState` should not carry `clipboard_owner`; if it does, document why it survives idle-lock.
8. Verify `argon2` crate behavior at `m=64MiB/t=6/p=4` on Windows before locking constants in production code.

## Status
Design complete. Ready for `sdd-tasks`.