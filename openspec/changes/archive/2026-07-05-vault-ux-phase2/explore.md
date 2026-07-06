# Exploration: vault-ux-phase2

Change: `vault-ux-phase2` (Phase-2 UX/feature enhancement bundle over the archived `add-vault-mvp`).
Artifact store: hybrid. Date: 2026-07-03.
Scope of this exploration: **map current state + feasibility + rough effort per requirement.** No specs/proposals are written here.

---

## Stack baseline (from `add-vault-mvp` archive)
- Tauri 2.x, React 19.1, Vite 7, TS 5.8, Tailwind 3.4, Zustand 5.
- Crypto: ChaCha20-Poly1305, Argon2id, BIP39 24-word, **DEK double-wrapped** under `pw_kek` + `mnem_kek` (see `crypto.rs` `wrap_dek`).
- Persistence: SQLite via rusqlite, per-field encryption. Three tables: `vault_meta`, `items` (no `favourite`/`pinned` column), `item_fields`.
- Frontend screens live in `src/screens/*.tsx`; shared components in `src/components/*`. List rendering is split: `screens/List.tsx` (layout/state) → `containers/ItemListContainer.tsx` (IPC) → `components/ItemCard.tsx` (row, title-only).
- UI language: Spanish only (`src/strings.ts`). Cyberpunk theme; `.glitch` + `.scan-beam` CSS animations in `src/index.css`.

---

## Requirement-by-requirement findings

### 1.2 — Replace animated main titles with static neon-glow
- **Files**: `src/index.css` (`.glitch` + `@keyframes glitch`, `.scan-beam` + `@keyframes scan`); applied on every screen h1: `List.tsx` L51, `Editor.tsx` L192, `Setup.tsx` L118, `Unlock.tsx` L76, `Lock.tsx` L23, `Settings.tsx` L58, `Import.tsx` L57 (also `Export.tsx`).
- **Current animation**: `.glitch::before/::after` run `animation: glitch 0.4s infinite steps(2)` (color split jitter); `.scan-beam` runs `animation: scan 6s linear infinite` (vertical beam sweep). Both are perpetual motion.
- **Feasibility**: trivial — replace `.glitch` usages with `.text-glow-cyan` (already exists, static). Optionally keep `.glitch` class but drop the `::before/::after` infinite animation (or gate behind a reduced-motion class).
- **Effort**: **S**.
- **Risk**: visual regression — confirm brand identity (neon glow is intentionally cyberpunk); keep the static glow.

### 1.3 — Settings screen exposes only "No hay backups disponibles"
- **File**: `src/screens/Settings.tsx`.
- **Current**: renders title + `listBackups()` result; when empty → `strings.settings.noBackups` ("No hay backups disponibles."). Only operations: switch to backup, back.
- **Backend config exposed**: `set_session_config(timeout_secs, clipboard_clear_secs)` (Rust `commands.rs`) and `SessionStatus { timeout_secs, clipboard_clear_secs }` (returned by `session_status`/`unlock_vault`). Validation: timeout ≥ 5s, clipboard_clear ∈ [10,30]s (`session.rs` constants).
- **Missing**: no UI controls for idle timeout / clipboard auto-clear / "disable auto-lock" (see 1.11). No display of current values.
- **Feasibility**: high — backend already supports reads + writes via existing commands; just wire form controls.
- **Effort**: **S–M** (UI + state plumbing; re-use `set_session_config`).
- **Dependencies**: shares the "disable-lock" requirement with 1.11 (decide ownership: idle timeout slider or a separate toggle).

### 1.4 — Main window not responsive; notes require manually enlarging textarea
- **Files**: `src-tauri/tauri.conf.json` (window `width:900,height:600,minWidth:720,minHeight:480`); `src/screens/*.tsx` (containers use `max-w-md`/`max-w-xl`/`max-w-2xl`); `tailwind.config.ts`; `src/components/FieldRow.tsx` (textarea `rows={4}` hardcoded).
- **Current**: List panel is `mx-auto max-w-2xl` → at fullscreen the layout stays narrow and centered; no breakpoints (Tailwind `sm:`/`md:`/`lg:` are currently unused for layout shape). Textarea content field has a fixed `rows={4}` and no auto-grow; nothing persists its size.
- **Window-state persistence**: `tauri-plugin-window-state` is **NOT** in `Cargo.toml`; Tauri 2 does not persist size/position by default. Manual window resizing isn't restored across launches.
- **Feasibility**: replace fixed `max-w-2xl` with viewport-aware `max-w-6xl`/responsive grids; textarea: `field-sizing: content` (modern CSS) or an auto-grow effect; window state: add `tauri-plugin-window-state` OR persist via `tauri-plugin-store`.
- **Effort**: **M** (responsive container pass + textarea auto-grow + window-state plugin).
- **Risk**: pure-CSS changes low risk; adding a Tauri plugin touches `Cargo.toml`, `capabilities/`, and `lib.rs`.

### 1.5 — "Recuperar contraseña" asks for a BIP39 phrase the user "never configured"
- **Files**: `src/screens/Unlock.tsx` (recovery textarea → `recover_with_mnemonic`); `src/screens/Setup.tsx` steps 2 & 3; `src-tauri/src/bip39.rs`; `commands.rs::recover_with_mnemonic_inner`.
- **Current**: Setup **does** force the 24-word mnemonic at first run — `setup_vault_inner` always generates one (`bip39::generate_mnemonic`), the DEK is dual-wrapped (`pw_wrap` + `mnem_wrap`), and the user must acknowledge + re-enter the phrase before leaving Setup. So the *intended* flow always "configures" recovery.
- **Gap**: (a) the architecture MVP (per archive memory) locks BIP39 as **immutable and recovery-only**; the user wants an **opt-out** (skip recovery) for a lighter setup, or a less punishing flow. (b) If a user did a setup that skipped showing the phrase (e.g. a future test path, or the dev seed), `recover_with_mnemonic` will reject — there is no fallback. (c) There is **no** "I lost both password and phrase" path (by design — non-goal). The user's literal framing ("never configured") may reflect that the phrase is *imposed*, not chosen.
- **Recommendation surface**: decide in proposal: offer "skip passphrase recovery (know the risk)" opt-in, or keep mandatory but make the UX less hostile. Backend: `mnem_wrap` is already optional-ish (only written at setup); a skip would mean writing `mnem_wrap = NULL`/omitting the dual wrap, and `recover_with_mnemonic` returning a clear error.
- **Effort**: **M–L** (touches setup flow, BIP39 optionality, backend wrap-skipping, spec nuance — BIP39 was locked as recovery-only/immutable in MVP).
- **Risk**: spec conflict — MVP locked BIP39 behavior; changing it needs an explicit delta spec decision. Cross-cuts 1.11 (dual-password) which also re-keys DEK wraps.

### 1.6 — Dead "¿Sin bodega? Configurar una nueva" link
- **File**: `src/screens/Unlock.tsx` L158-164.
- **Current**: link calls `navigate("Setup")`, but `App.tsx`'s effect gate (L90-96) routes `phase === "locked"` back to `Unlock` whenever `view !== "Lock"`. So the navigation is immediately overridden — confirmed dead/best-effort. Also note the typo: label says "bodega" while Setup internal label is "bóveda".
- **Feasibility**: remove the JSX + the navigate handler; optionally add a real "create new vault" CTA later (Phase-2 does not require it).
- **Effort**: **S** (one-line delete; maybe a test update).
- **Risk**: none.

### 1.7 — BUG: after create-backup-then-import, items don't render until lock+unlock
- **Files**: `src/screens/Import.tsx` (`handleImport` → `navigate("List")` after `importVault`); `src/containers/ItemListContainer.tsx` (list fetch effect keyed only on `[category, query]`); `src/screens/List.tsx` (owns `category`/`query` state).
- **Root cause**: `import_vault_inner` swaps the DB + auto-unlocks, but the **frontend `ItemListContainer` is already mounted on `List`** when Navigation returns to `List`; without `category`/`query` changing, its `useEffect` never refetches. The backend succeeded but the React state is stale.
- **Feasibility**: introduce a "list revision" / refresh signal (e.g. a counter in `useSessionStore` or `useViewStore`) bumped on import/switch/create/update/delete; `ItemListContainer` adds it to its effect deps. Alternative: navigate by re-mounting List (key prop).
- **Effort**: **S** (small but cross-cutting: any mutation should bump the refresh token so future cross-tab edits also refresh). Confirm via `List.test.tsx` / `Import.test.tsx`.
- **Risk**: low; verify Import isn't already on a separate view path.

### 1.8 — List vs grid views for items
- **Files**: `src/screens/List.tsx` (only `<ul>`); `src/containers/ItemListContainer.tsx` (renders `<ul><li><ItemCard/></li>`); `src/components/ItemCard.tsx` (single-row presentational).
- **Current**: shared `ItemCard` row used for **all** categories; no per-category rendering and no grid variant.
- **Feasibility**: add a `viewMode: "list" | "grid"` state in `List.tsx`; render a `GridItem` presentational variant (or pass a prop into `ItemListContainer`). Persist preference (per 1.4's store approach).
- **Effort**: **M** (UI surface shared with 3.1/3.2/3.3/4.1 — coordinate the row component shape once).
- **Dependencies**: 3.1, 3.3 brand icons, 4.1. Plan as one "item-row redesign" mini-slice.

### 1.9 — Favorites: mark items as favorite, sort to top
- **Files**: `src-tauri/src/db.rs` `SCHEMA_SQL` (items table has **no** `favorite`/`pinned` column); `list_items` orders by `created_at`; `search_items` inherits that.
- **Migration needs**: add `favorite INTEGER NOT NULL DEFAULT 0` (BUMP `FMT_VERSION` to 2? MVP FMT_VERSION=1 + "no migration framework" — but SQLite `ALTER TABLE ADD COLUMN` is trivial; the importer rejects mismatched `fmt_version`, so bumping breaks cross-version import); OR add column idempotently without bumping version (safe additive). New commands: `set_favorite(id, bool)`, exposed in `ItemSummary` DTO so the row can render a star.
- **Feasibility**: medium — touches schema, every list/query (order by `favorite DESC, updated_at DESC`), DTO, IPC wrapper, frontend row + toggle.
- **Effort**: **M**.
- **Risk**: schema upgrade on existing user vaults — additive `ALTER TABLE` is safe but must be guarded; consider a tiny migration helper in `open`.

### 1.10 — Creating a note/card returns the UI to the Logins tab
- **Files**: `src/screens/List.tsx` (local `useState<Category>("login")`); `src/screens/Editor.tsx` `handleNew`/`handleSave` → `navigate("List")` (resets `category` because `List` remounts after leaving Editor).
- **Root cause**: `category` lives only in `List.tsx` local state; it is reset to `"login"` whenever List remounts from Editor return. `editorContext.category` is consumed only on the Editor side.
- **Feasibility**: lift `category` (and view-mode, search query?) into `useViewStore` so it survives Editor round-trips. Update the navigation-press initial selection to read from the store.
- **Effort**: **S**.
- **Risk**: low.

### 1.11 — DUAL PASSWORD MODEL (architecture-critical)
- **Files**: `src-tauri/src/session.rs` (`AppSession`, `check_idle_and_lock`, single DEK), `src-tauri/src/crypto.rs` (`wrap_dek`/`unwrap_dek`, dual KEK), `src-tauri/src/commands.rs` (`unlock_vault_inner`, `lock_vault_inner`), `src-tauri/src/db.rs` (`pw_wrap`, `mnem_wrap` meta), `src-tauri/src/lib.rs` (idle watcher + `lock_vault`), frontend `src/store/session.ts` + `src/screens/Unlock.tsx` + `src/App.tsx`.
- **Current single-password model**: master password (≥12 chars) → Argon2id KEK → unwraps DEK (32B) into `AppSession`. Idle lock drops `state.session` (DEK zeroized). Re-unlock requires the FULL master password every time. Mnemonic is recovery-only. The DEK is dual-wrapped (`pw_wrap` + `mnem_wrap`) so the *same* DEK unwraps under either KEK.
- **Target**: 1st "master" password protects the vault at first-open / re-open after window-close / export / import; 2nd "short" password re-unlocks the session after an **idle** lock without re-entering the long master.
- **Wrap-key architecture options** (this is the deepest change):
  1. **Ephemeral short-PIN wrap (in-memory only)** — at master unlock, derive a short-PIN KEK (Argon2id with *lighter* params or scrypt), generate a fresh `quick_wrap` blob of the live DEK, store it **only in `AppSession`** (never persisted). Idle lock drops the DEK but keeps `quick_wrap`; a new `unlock_quick(short_pw)` command unwraps the DEK without touching `pw_wrap`. Closing the window drops the process and the in-memory `quick_wrap` → only master pw unwraps `pw_wrap`. **Pros**: zero new on-disk secret; clean separation of "vault at rest" (master) vs "session resume" (short). **Cons**: short-PIN entropy is weak → Argon2id alone may be insufficient for `quick_wrap` (the blob lives in RAM only briefly, so attack surface = a live attacker or memory dump; the long master is still required for window-close/reopen). Decide acceptable risk.
  2. **Persistent short-PIN wrap (on disk)** — add a 3rd wrap column (`quick_wrap`/`quick_salt` in `vault_meta`). Re-unlock works even after process restart. **Pros**: smoother UX. **Cons**: a short on-disk-wrapped DEK is a meaningful weakening of the threat model (offline brute force on a 4–6 digit PIN is cheap) — **not recommended** unless paired with a hardware-bound key (Windows DPAPI / TPM) which is out of scope for Phase-2.
  3. **Disable auto-lock entirely** — just expose "no idle lock" as a config option (cheapest, doesn't implement the short-PIN model).
- **Impact surface (Option 1, recommended)**:
  - `crypto.rs`: new `derive_quick_kek(short_pw, quick_salt)` and re-wrap helper; choose KDF params (lighter than master Argon2id, but still bounded rate-limit).
  - `session.rs`: `AppSession` gains `quick_wrap: Option<Vec<u8>>` + `quick_salt`; `lock_session` selectively keeps `quick_wrap` for idle locks but drops it on a "full lock" (window close / manual full-lock). Need two lock paths: `idle_lock` (keep quick wrap) vs `full_lock` (drop everything, require master).
  - `commands.rs`: new `unlock_quick_inner`; `set_session_config` exposes "disable idle lock" + idle timeout.
  - `lib.rs`: idle watcher, on `IdleActionResult::Locked` distinguish idle-vs-full; window-close handler (`tauri::RunEvent::ExitRequested` / window close event) issues a **full lock** so DEK is dropped and `quick_wrap` cleared.
  - `db.rs`: no schema change for Option 1 (preferred — keeps at-rest threat model intact).
  - frontend: new `QuickUnlock` screen or Unlock-mode toggle; rate-limit the short-PIN path.
- **Effort**: **XL** (architecture-critical, security-sensitive, must be its own slice with full TDD coverage).
- **Risks**: short-PIN brute-force safety; lock-state machine must be bulletproof (never leave DEK+quickWrap both alive after a full lock); needs a focused design doc + spec; coordinate with 1.5 (mnemonic opt-out) since both re-key DEK wraps.
- **Explicit dependency**: 1.3 (settings UI for timeout / disable-lock) should land first or together; 1.5 (BIP39 opt-out) shares the wrap-key subsystem — sequence carefully.

### 1.12 — OS-level shortcut to open a note
- **Files**: `src-tauri/src/lib.rs` (no global-shortcut plugin; current commands: only `tauri-plugin-dialog`, `tauri-plugin-opener`); `src-tauri/Cargo.toml` (no `tauri-plugin-global-shortcut`); `src-tauri/capabilities/` (permissions JSON).
- **Tauri 2 feasibility**: yes — `tauri-plugin-global-shortcut` exists for Tauri 2.x. Register a hotkey (e.g. `Ctrl+Shift+D`) at app start; on trigger: show+focus the window, ensure unlocked (or focus the Unlock screen), then call `search_items(query, "note")` to resolve the target note and navigate to the Editor in a "view" mode.
- **Note-lookup**: backend `search_items` is title-only and **session-gated**. The shortcut must either (a) only work when unlocked, or (b) trigger unlock first and then resolve the note. The mapping `Ctrl+Shift+D → a specific note` requires persistence of a "pinned note id" (store in `vault_meta` or app config) — needs a new command (e.g. `set_quick_note(id)`).
- **Effort**: **M–L** (new plugin + capabilities + window-restore handling + pinned-note persistence + frontend routing into a not-yet-existing note viewer (ties to 2.1/2.2)).
- **Risks**: Tauri capabilities/permissions surface for global shortcuts on Windows; interaction with the currently-locked state; UX ambiguity if the pinned note was deleted.

### 2.1 — Notes open read-only by default; an "Editar" button enables editing
- **Files**: `src/screens/Editor.tsx` (currently always-editable; loads item and renders editable `FieldRow`s immediately).
- **Current**: opening an existing note drops straight into editable fields with focus; "Guardar" always visible.
- **Feasibility**: introduce an `editing: boolean` local state (default `false` for existing items, `true` for new items). When `editing === false`, render `FieldRow`s as read-only display (or a dedicated `ReadView`) with an "Editar" action; switch to editable on click.
- **Effort**: **S–M**.
- **Dependencies**: 2.2 (same component), 2.3 (per-line copy uses the read-only view), 3.x (the read-only card view would also benefit — coordinate the "detail view" component shape).

### 2.2 — "Guardar" only in edit mode; otherwise show "Editar"
- **Files**: same as 2.1 (`Editor.tsx` L277-304 — Save/Delete/Cancel footer is unconditional).
- **Feasibility**: drive "Guardar"/"Editar" visibility off the `editing` flag from 2.1. Cancel becomes "Volver"; Save visible only while editing.
- **Effort**: **S** (folded into 2.1).

### 2.3 — Per-line copy icon in notes (comment vs executable lines)
- **Files**: `src/screens/Editor.tsx` `FIELDS.note = [{title},{content,multiline:true}]`, `src/components/FieldRow.tsx` (notes render a plain `<textarea rows={4}>` — no per-line parsing or copy affordance).
- **Current**: no syntax/comment detection. The note `content` is one opaque string.
- **Feasibility**: replace the note content textarea (in **read-only** mode) with a `NoteViewer` component that:
  - splits `content` by `\n`;
  - classifies each line: `// …`, `# …` (and shebangs) → comment; blank → spacer; otherwise → executable/code;
  - renders a per-line CopyButton when the line is copy-able (executable); comments show no copy (or a copy of the comment text itself — confirm with the user).
  - Stay in editable `<textarea>` only while editing.
- **Effort**: **M–L** (new component, line classification, and a decision on classification breadth — only shell-style `//` & `#`, or also `;` for ini, `--` for SQL etc.). The user's own example (`// comentario`, `docker compose up -d`) suggests shell/docker focus.
- **Risks**: classification heuristics will misfire on exotic syntaxes; keep it rule-based + explicit (no markdown dependency).

### 3.1 — Card-list copy-icon for just the card number
- **Files**: `src/components/ItemCard.tsx` (row shows only `title`; no number); `src/containers/ItemListContainer.tsx` (fetches `ItemSummary` — title-only, **no decrypted number**); `src/lib/tauri.ts` `copyField(itemId, fieldName)` (already exists — decrypts server-side by id + name).
- **Current**: the list has neither the number field *value* nor a per-row copy control.
- **Feasibility**: `ItemCard` becomes category-aware: for `category === "card"` add a `CopyButton` whose `onCopy` calls `copyField(item.id, "number")` (server-side decrypt + clipboard auto-clear). No need to fetch field values into the list.
- **Effort**: **S** (per 1.8 row-redesign — fold together).
- **Dependencies**: 1.8 (row component shape).

### 3.2 — Card number displayed 4-by-4 but copied raw
- **Files**: `Editor.tsx` card row `number` is `sensitive:true` (masked input, no grouping); `FieldRow.tsx` displays `value` verbatim; `copyField` returns the raw decrypted value (already raw — good).
- **Current**: no grouped display anywhere; copy already returns contiguous digits.
- **Feasibility**: add a pure `formatCardGrouped(raw: string): string` (e.g. strip non-digits, group by 4) and apply it **only in view/read-only** surfaces (per 2.1 read view and 3.1 list). Editing input should remain editable raw-ish (or grouped input is a UX choice). Copy path stays raw — already correct.
- **Effort**: **S** (combined with 3.1 / read-only view).

### 3.3 — Card brand detection (Visa / Mastercard) with icons
- **Files**: no `detectBrand` anywhere; `src/components/NeonInput.tsx` (no client-side validation); assets in `src/assets/` (none checked for brands; `public/` and `src-tauri/icons/` hold only the app icon set).
- **Current**: input is a plain `type=password` masked field; no Luhn, no BIN detection, no brand assets.
- **Feasibility**: add a pure `detectBrand(digits)` (Visa = starts `4`, Mastercard = `51-55`/`2221-2720`, Amex = `34|37`, etc.) + SVG brand icons in `src/assets/`. Show the matched icon in the card editor next to `number` (and in read-only list/`ItemCard` for cards).
- **Effort**: **S** (assets + pure function + small UI wiring).
- **Risk**: low; Luhn is optional polish.

### 4.1 — Login-list copy-icon for password + url without opening detail
- **Files**: same shape as 3.1 — `ItemCard` row + `copyField(item.id, "password")` / `copyField(item.id, "url")`.
- **Current**: no per-row actions; must open the Editor to copy.
- **Feasibility**: identical to 3.1 — branch `ItemCard` by `category === "login"` and add two `CopyButton`s.
- **Effort**: **S** (fold with 3.1 + 1.8).
- **Dependencies**: 1.8 (row redesign), 3.3 (brand icons for cards if we also show them).

---

## Candidate SDD change slices

Grouped for proposal-phase slicing; rationale in each. Order assumes 1.3 lands the settings foundation for 1.11/1.12.

### Slice A — Quick UI fixes (independent, low-risk)
- **Contains**: 1.2 (static neon titles), 1.6 (remove dead link), 1.10 (stay-on-tab after create), 1.7 (items-refresh bug).
- **Rationale**: each is isolated and S-sized; land first to clear pain quickly and let later slices share the improved screens.
- **Effort**: ≈ **M** combined.
- **Conflicts**: 1.7 (refresh signal) and 1.10 (lift category to view store) are substrate other slices consume — build once.

### Slice B — Responsive layout + Settings foundation
- **Contains**: 1.4 (responsive/window-state/textarea auto-grow), 1.3 (Settings exposes timeout + clipboard-clear + disabled-lock placeholder).
- **Rationale**: 1.4 reshapes containers; 1.3 owns the Settings screen and sets up the config surface that 1.11/1.12 will extend (the "disable-lock" toggle is the trivial half of 1.11).
- **Effort**: ≈ **M–L**.
- **Conflicts**: add `tauri-plugin-window-state` (1.4) — coordinate capability changes.

### Slice C — Item row redesign (list/grid + favorites + per-row copy + card niceties)
- **Contains**: 1.8 (list vs grid), 1.9 (favorites → schema + sort), 3.1 (card-number copy), 3.2 (grouped display), 3.3 (brand detection + icons), 4.1 (password/url copy).
- **Rationale**: all six touch the **same row component pair** (`ItemCard` / `ItemListContainer`) and the **same DTO shape** (`ItemSummary` gets `favorite` + brand). Build the redesigned row + viewer once and implement all per-category affordances in it. 1.9's DB migration sits behind the DTO change.
- **Effort**: ≈ **L**.
- **Conflicts**: 1.9 needs an additive `ALTER TABLE` + DTO bump; exporter/importer (`format.rs`) must carry the new `favorite` flag.

### Slice D — Note read-only view, edit toggle, per-line copy
- **Contains**: 2.1 (read-only default), 2.2 (Editar/Guardar toggle), 2.3 (per-line copy + line classification), 3.2 card grouped display (shared read-only renderer), 1.8 read-mode styling.
- **Rationale**: 2.x and 3.2 share the **read-only detail view** — build `NoteViewer` + a "viewer mode" wrapper once; 2.3's line classifier feeds the per-line copy controls; 3.2's grouping reuses the same viewer for cards.
- **Effort**: ≈ **L**.
- **Conflicts**: ties into Slice A's `editing` flag and Slice C's row → coordinate the "open item" path.

### Slice E — Dual-password architecture (deep security change)
- **Contains**: 1.11 (master + short-PIN idle-unlock model, disable-lock semantics), 1.5 (BIP39 recovery opt-out / overhaul) as a **paired design** since both re-key DEK wraps.
- **Rationale**: 1.11 is the deepest change in the bundle; doing it alone lets us iterate the lock-state machine, the short-PIN wrap (Option 1: ephemeral in-memory `quick_wrap`), and the window-close → full-lock path under TDD. 1.5 rides along because it shares the wrap subsystem and spec semantics.
- **Effort**: ≈ **XL**.
- **Conflicts**: must land its Settings extensions after Slice B; needs an explicit delta spec for the wrap-key model; rate-limit + KDF choices need a documented decision.

### Slice F — Global shortcut to open a note
- **Contains**: 1.12 (Tauri global-shortcut plugin, pinned-note registry, window-restore routing).
- **Rationale**: depends on Slice D's note viewer (it routes "open a specific note") and Slice B's window-state handling. Smallest standalone after D lands; can be deferred if Phase-2 budget is tight.
- **Effort**: ≈ **M–L**.
- **Conflicts**: capabilities + pinning storage; locked-state UX when triggering the hotkey.

---

## Risks (cross-cutting)
- **Shared wrap-key subsystem**: 1.5 + 1.11 both rewrite DEK wrap paths — sequence them together to avoid two migrations of `vault_meta`.
- **Schema migration**: 1.9's `favorite` column is additive; the MVP has **no migration framework** and pins `FMT_VERSION=1`. Decision needed: additive `ALTER TABLE` without bumping fmt_version vs. bumping to 2 (which breaks import from old backups unless we add an importer-side `favorite` default).
- **DTO + exporter coupling**: `format.rs` ships the full raw item payload; any new plaintext metadata (e.g. `favorite`, `quick_note_id`) must be carried through export/import.
- **Row component churn**: 1.8 / 3.1 / 3.2 / 3.3 / 4.1 all edit `ItemCard` + `ItemListContainer`. Do ONE redesign slice to avoid 5 iterations of the same file.
- **Reduced-motion vs brand identity**: 1.2 removes the cyberpunk glitch — confirm the static glow still reads as "vault" before merging.
- **Security review gate**: 1.11 short-PIN wrap is security-sensitive; require a design doc + explicit threat-model note before spec approval.

## Ready for Proposal
Yes. Recommend the orchestrator runs `sdd-propose` with the slice breakdown above. The proposal should explicit-order the slices **A → B → C → D → E → F** and confirm the schema-migration policy (fmt_version) and the short-PIN wrap model (Option 1) with the user, since those are load-bearing decisions.