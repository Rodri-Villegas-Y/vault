# Proposal: vault-ux-phase3

## Intent

Phase-3 UX/feature bundle layered over the archived `vault-ux-phase2`. Phase-2 shipped the dual-password (master + quick-PIN) idle-unlock system but left no user-facing way to set, change, or clear the quick-PIN — the backend primitive `mint_quick_wrap` is private and only reachable via setup/master-unlock. Phase-3 closes that gap with a Settings-managed quick-PIN experience, AND completes the UX vision started in Phase-2 by generalizing the notes-only read/edit mode to logins and cards, converting the main-container action buttons to icons, hiding cluttered in-item tabs, expanding notes to a comfortable fullscreen surface, and adding keyboard (Escape) + scroll-to-top affordances.

This is the keystone change for the Editor's interaction model: today `noteReadMode` is a notes-only local boolean; after Phase-3 every existing item (Login / Tarjeta / Nota) opens in a read-only *view* mode by default and switches to an *edit* mode on user action. Ten requirements land together because they are tightly coupled around that generalized mode state machine — splitting them would cause 4–5 redundant iterations of `Editor.tsx` and its test suite.

## Scope

### In Scope — 10 requirements with locked decisions

All ten requirements below are in scope. Each closed product decision is restated crisply and MUST be honored by the spec/design/tasks phases without reopening.

1. **Quick-PIN in Settings — configure / change / clear (master-password gated)**
   - A new Settings section exposes Set / Change / Disable (Limpiar) actions for the quick-PIN.
   - **Locked decision 1 — auth model**: changing the quick-PIN **REQUIRES re-entering the master password** (defense-in-depth against an attacker who sits at an unlocked session). The new `set_quick_pin` command (and its `clear_quick_pin` companion) MUST verify the master password before re-minting (or zeroizing) `quick_wrap` / `quick_salt`.
   - **Locked decision 2 — first-set UX**: quick-PIN is **Settings-ONLY**. The Setup wizard does NOT ask for a quick-PIN. After a fresh setup the user has no quick-PIN until they configure one in Settings.
   - **Locked decision 3 — clear/disable**: Settings exposes a "Deshabilitar PIN rápido" / "Limpiar PIN rápido" action that zeroizes `quick_wrap` AND clears `quick_salt` so the vault falls back to master-only unlock. Clearing ALSO requires the master password (same gate as changing).
   - PIN validation reuses Phase-2's `validate_quick_pin` (4–6 ASCII digits). The session MUST be fully unlocked (`state.session.is_some()`); changing/clearing while idle-locked is rejected (matches Phase-2 threat model — `quick_wrap` lives in the unlocked `AppSession`).
   - No DB schema change (`quick_wrap`/`quick_salt` are ephemeral in-memory only); no exporter/importer impact; no migration; no `FMT_VERSION` bump.

2.1 **Icon buttons for main-container actions** (List view-mode toggle, "Nuevo", per-row copy, show/hide, "Generar") via `lucide-react`.
   - **Locked decision 4 — icon source**: add `lucide-react` as a frontend dependency. Use it for the icon buttons of 2.1 and the tooltip-bearing copy icons of 2.7. Header/footer text `NeonButton`s (List header Import / Settings / Export / Lock; Editor footer Cancel / Save / Editar / Delete) stay IDENTICAL — no-change, confirmed.

2.2 **Notes view: real title on the h1** — the panel h1 shows the note's `values.title` instead of "Editar elemento" while in View mode; "Editar elemento" only appears once Edit mode is active.

2.3 **Hide item-type tabs inside an item** — the `editor-category-tabs` (Login/Tarjeta/Nota) block is HIDDEN when the Editor is open on an existing item (`!isNew`). Tabs remain visible (and selectable) only for new items until first save AND on the List selection screen (which keeps its own `category-tabs`).

2.4 **Notes edit: Copy button BELOW the textarea** (not beside). Applies to every multiline `FieldRow` (note body + login/card notes field); the `trailing` slot (e.g., "Generar" trigger for passwords) stays inline.

2.5 **Notes: Delete button only in Edit mode** — Delete is hidden while in View mode. After 2.6 lands this rule generalizes to all categories.

2.6 **Login & Cards: View mode (read-only, copyable) AND Edit mode — KEYSTONE**. Today these two categories drop straight into editable `FieldRow`s. Phase-3 generalizes the Phase-2 notes-only `noteReadMode` into a category-agnostic `readMode` covering Login, Tarjeta, and Nota. View mode renders masked sensitive fields with show/hide + CopyButton affordances (mirroring `NoteViewer`'s copyable read-only pattern). Edit mode reveals editable inputs. Footer button swaps "Guardar" ↔ "Editar" based on `readMode`. The "Generar" trigger on login password is Edit-mode-only.

2.7 **Login copy icons: tooltips distinguish password vs url** — the two per-row login copy buttons (now icons per 2.1) get a tooltip.
   - **Locked decision 5 — tooltip mechanism**: use the NATIVE HTML `title` attribute (`title="contraseña"` / `title="url"`) plus an `aria-label` for accessible fallback. NO custom Tooltip component, NO new tooltip library. Strings reuse Spanish labels.

2.8 **Escape key = Cancel** while inside any item (note/login/card, view OR edit). Must coordinate with `ConfirmDialog`: when the delete-confirm dialog is open, Escape closes the dialog (NOT the Editor). Editor's Escape handler is gated on `!confirmingDelete` and matches the existing Cancel button's dual behavior (revert-to-read for an existing note in edit mode; otherwise navigate to List).

2.9 **Notes View/Edit mode expands to occupy the full screen** with light padding/margin — the most important UX change. Implementation is a conditional Tailwind class on the Editor panel gating on `category === "note"` (both view AND edit, both existing AND new notes — so the writing surface is comfortable from creation). Logins/cards keep the current `md:max-w-2xl`. No portal / no router change — the single-screen `useViewStore.current === "Editor"` already gates this.

2.10 **Notes: scroll-to-top button** for long textareas. A new `ScrollToTopButton` (icon-only, fixed-position, low z) calls `window.scrollTo({ top: 0, behavior: "smooth" })` and shows only when `scrollY > threshold` (recommended >200px). Notes view AND edit only (coordinate with 2.9). Must not overlap the existing fixed-position idle-warning banner (`App.tsx` `fixed bottom-0 z-50`).

### Out of Scope

- **Browser extension (auto-fill / browser integration)** — EXPLICITLY OUT of scope and pending for a separate change. Phase-3 is local-vault UX only.
- **Setup wizard quick-PIN step** — Setup continues NOT asking for a quick-PIN (locked decision 2). Users configure it from Settings post-setup.
- **No new tooltip library / no custom Tooltip component** — native `title` (locked decision 5).
- **No custom icon SVG system / no hand-rolled icon set** — `lucide-react` is the single icon source (locked decision 4).
- **No DB schema changes** — `quick_wrap` / `quick_salt` are ephemeral in-memory only; neither persist on disk nor in the export format.
- **No exporter / importer changes** — export format and `FMT_VERSION` are untouched by Phase-3.
- **No new Tauri capabilities / permissions** — `lucide-react` is a pure JS dep; no `tauri-plugin-*` added.
- **No localization beyond Spanish** — UI strings stay Spanish-only (`src/strings.ts`); no i18n layer introduced.
- **Header/footer text NeonButtons untouched** — List header Import/Settings/Export/Lock and Editor footer Cancel/Save/Editar/Delete remain text buttons (locked decision 4 corollary).
- **No new key-derivation parameters** — Argon2id params for `derive_quick_kek` (m=64MiB, t=6, p=4) carry unchanged from Phase-2.
- **No idle-locked PIN change path** — changing/clearing the quick-PIN requires a fully unlocked session.

## Approach — Slices G→J (ordered by dependency)

The exploration mapped 10 requirements × current-state × gap × touch points × risks, plus global findings (no icon/tooltip library, no global key handler, `noteReadMode` is the keystone state machine). It recommended four slices; the orchestrator's proposal-round confirmed the closed decisions that shape them. Below is the slice breakdown the tasks phase should consult.

| Slice | Reqs | Summary | Spec deltas (anticipated) |
|-------|------|---------|---------------------------|
| **G — Quick-PIN management** (security-sensitive) | 1 | Backend `set_quick_pin_inner` + `clear_quick_wrap_inner` (both master-pw-verified); Tauri command wiring; `setQuickPin`/`clearQuickPin` store actions; Settings "PIN rápido" section (Set / Change / Disable). Master-pw gate is part of the spec, not a follow-up. | `vault-session` (add change/clear commands), `vault-setup` (reaffirm Settings-only first-set) |
| **H — Editor view/edit generalization + note UX** (KEYSTONE) | 2.2, 2.5, 2.6, 2.8, 2.9, 2.10 | Generalize `noteReadMode` → category-agnostic `readMode` lifted to a shared location (local state OR viewStore — design decides). Add read-only renderer for login & card fields. Footer button swap. Escape handler on Editor mount lifecycle (`!confirmingDelete` gate) + Escape-to-cancel on `ConfirmDialog`. Note fullscreen conditional Tailwind class. Scroll-to-top button. | `note-viewer` (or a new `editor-view-mode` capability), `clipboard-security` (login/card view copy paths) |
| **I — Icon + tooltip primitives + button conversion** | 2.1, 2.7 | Add `lucide-react` dep; introduce `IconButton` wrapper (aria-label always Spanish); apply to main-container buttons (List view-mode toggle, Nuevo, per-row copy, show/hide, Generar); add `title` + `aria-label` to the two login copy icons. Build `IconButton` ONCE at top of slice, then apply across. | `item-management` (icon affordances + tooltip labels), `clipboard-security` (icon copy affordance) |
| **J — Notes edit-mode layout + tab hiding** | 2.3, 2.4 | Hide `editor-category-tabs` when `!isNew` (and the "Categoría" label span above them). Move CopyButton below the textarea in multiline `FieldRow`s; `trailing` slot stays inline. Small UX fixes that can ride with Slice H or land immediately before it. | `item-management` (Editor tab visibility), `note-viewer`/`clipboard-security` (multiline copy position) |

**Recommended order: G → H → I → J** (or G then merge H+J for fewer Editor iterations — the tasks phase should decide based on PR-size budgets). Rationale:

- **G first** because it is security-sensitive, isolated to the backend + Settings, and has its own design-doc gate (master-password verification flow). Landing it first unblocks the spec/design for the security review independently of the Editor churn.
- **H is the keystone** — items 2.2, 2.5, 2.6, 2.8, 2.9, 2.10 all pivot on a generalized `readMode`. Doing them in one slice avoids re-touching the Editor state machine and its test suite repeatedly.
- **I depends on H's readMode UI** for where the icon buttons render (login/card view affordances); the `IconButton` primitive is built ONCE at the top of the slice then applied.
- **J folds into H** if the implementation team wants a single Editor iteration; otherwise lands first as low-risk prep.

The keystone item **2.6** MUST land before (or together with) 2.2 / 2.4 / 2.5 / 2.8 / 2.9 — the proposal RESTATES this dependency so the tasks phase can slice correctly without re-discovering it.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src-tauri/src/commands.rs` | Modified | Add `set_quick_pin_inner` (master-pw-verified, re-mints `quick_wrap`/`quick_salt` via existing private `mint_quick_wrap`) and `clear_quick_wrap_inner` (master-pw-verified, zeroizes `quick_wrap` + clears `quick_salt`). Both assert active unlocked session. |
| `src-tauri/src/lib.rs` | Modified | Register `set_quick_pin` + `clear_quick_pin` Tauri commands in `generate_handler!`. |
| `src/lib/tauri.ts` | Modified | Add `setQuickPin(pin, masterPassword)` + `clearQuickPin(masterPassword)` wrappers forwarding to the new commands. |
| `src/store/session.ts` | Modified | Optional `setQuickPin` / `clearQuickPin` actions (or direct calls from Settings). |
| `src/screens/Settings.tsx` | Modified | New "PIN rápido" section: master-password field, new-PIN + confirm-PIN inputs, validation (4–6 digits), Set/Change button, Disable (Limpiar) button. |
| `src/screens/Editor.tsx` | Modified (heavy) | Generalize `noteReadMode` → category-agnostic `readMode`. Read-only renderers for login & card. Footer button swap. Hide `editor-category-tabs` when `!isNew`. h1 shows `values.title` in note view mode. Delete gated on Edit mode. Fullscreen panel class when `category === "note"`. Escape key `useEffect` (gated `!confirmingDelete`). Scroll-to-top button mount. |
| `src/components/FieldRow.tsx` | Modified | Move CopyButton below textarea for multiline rows; `trailing` slot stays inline. |
| `src/components/IconButton.tsx` | New | `lucide-react`-based icon button wrapper, always Spanish `aria-label`. |
| `src/components/CopyButton.tsx` | Modified | Accept `title` + `aria-label` props; render icon variant. |
| `src/components/ItemCard.tsx` | Modified | Convert `RowCopyActions` (login password/url copy) to icon buttons with `title`/`aria-label`; convert the row copy / show-hide / Generar affordances to icons. |
| `src/components/ScrollToTopButton.tsx` | New | Fixed-position icon button, `window.scrollTo` on click, shown when `scrollY > threshold`. |
| `src/components/ConfirmDialog.tsx` | Modified | Add Escape-to-cancel handler so Escape closes the dialog instead of the Editor's handler firing. |
| `src/strings.ts` | Modified | New `settings.quickPin*` strings, `copy.password` / `copy.url` labels, `notes.scrollToTop` aria-label, `editor.view`/`editor.edit` toggle label reuse. |
| `src/screens/List.tsx` | Modified | Convert in-main-container buttons (view-mode toggle, Nuevo) to `IconButton`; header buttons UNCHANGED. |
| `package.json` | Modified | Add `lucide-react` dependency. |
| `src/screens/__tests__/Editor.test.tsx`, `List.test.tsx`, `Settings.test.tsx`, `ResponsiveLayout.test.tsx` | Modified | Update queries for icon buttons (label-based), new read/edit modes, hidden tabs, fullscreen note widths, Escape behavior, scroll-to-top (mocked). |
| `src/components/__tests__/CopyButton.test.tsx`, `FieldRow.test.tsx`, `ItemCard.test.tsx` | Modified | Icon + `title`/`aria-label` assertions; copy-below-textarea layout. |
| `src-tauri/src/commands.rs` inline tests | Modified | New `set_quick_pin_inner` / `clear_quick_wrap_inner` Rust unit tests (master-pw wrong → rejection; session unlocked-only; valid PIN re-mints; clear zeroizes). |

## Risks

| Risk | Likelihood | Severity | Mitigation |
|------|------------|----------|------------|
| **2.6 keystone** — generalizing `noteReadMode` → `readMode` touches the Editor's central state machine and ~7 test files. Items 2.2/2.4/2.5/2.8/2.9 all depend on it. | High | High | Land 2.6 FIRST in Slice H (or fold the whole Slice H into one Editor iteration). Strict TDD on the mode transitions. Lock the state location (local state vs viewStore) in the design phase. |
| **Escape vs ConfirmDialog coordination** — Escape could fire both the Editor's cancel handler and the dialog's, double-routing the user. | Med | Med | Add Escape-to-cancel to `ConfirmDialog`; gate Editor's Escape on `!confirmingDelete`. Test both paths explicitly. |
| **Master-password verification flow for set/clear quick-PIN** — new sensitive IPC path. Wrong master password must be rejected before any re-mint/zeroize. | Med | High | Spec MUST require master-pw verification BEFORE mutating `quick_wrap`/`quick_salt`. Rust unit tests: wrong-pw rejected (no mutation), correct-pw succeeds, session-unlocked-only enforced. Design-doc gate (Slice G). |
| **Fullscreen layout impact on tabs + delete** — widening the note panel (2.9) must not re-expose the `editor-category-tabs` (per 2.3) nor the view-mode Delete button (per 2.5). | Med | Med | Coordinate slice ordering: 2.3 and 2.5 land with (or before) 2.9 in Slice H. Add a `ResponsiveLayout.test.tsx` case asserting tabs stay hidden + Delete hidden at the wider width. |
| **`lucide-react` dependency footprint** — new dep on React 19; bundle-size impact. | Low | Low | `lucide-react` is tree-shakable; import only the icons used. Confirm React 19.1 compatibility in `package.json` resolution. Verify no Tauri capability review needed (pure JS dep — none). |
| **jsdom cannot observe scroll or hover timing** — tests for 2.10 (scroll-to-top) and 2.7 (tooltip) cannot assert real hover/scroll. | High (test-only) | Low | Mock `window.scrollTo` and `window.scrollY` for 2.10; assert on `title`/`aria-label` attributes (not visual hover) for 2.7. Document the mock contract in the spec. |
| **Row-component churn** — 2.1 and 2.7 both touch `CopyButton` + `ItemCard.RowCopyActions`. | Med | Low | Build `IconButton` primitive ONCE at top of Slice I, then apply across all affected buttons. Avoids N iterations. |
| **Quick-PIN clear while an idle-locked session exists** — edge case in slice G. | Low | Med | Reject clear if session is not fully unlocked (`state.session.is_some()`). Document the rejected path. |
| **Existing Editor tests assert immediate-edit surface for logins/cards** — 2.6 will break them. | High (test-only) | Low | Update tests in the same slice as 2.6; strict TDD means writing the new view-mode tests first. |
| **ScrollToTopButton overlap with idle-warning banner** (`App.tsx` `fixed bottom-0 z-50`). | Low | Low | Place the button at `bottom-4 right-4 z-40` (below the banner's z); confirm in `ResponsiveLayout.test.tsx`. |

## Rollback Plan

- **Slice G (Quick-PIN management)**: revert the slice commit. `quick_wrap`/`quick_salt` are ephemeral in-memory only — no on-disk artifact to clean. Old vaults unaffected (no schema, no format change). Users simply lose the Settings quick-PIN affordance; the Phase-2 unlock/master paths remain functional.
- **Slice H (Editor view/edit generalization)**: revert the slice commit. Editor reverts to Phase-2's notes-only `noteReadMode`. No persistent data impact (the `readMode` flag is runtime state, never persisted).
- **Slice I (icons + tooltips)**: revert the slice commit AND remove `lucide-react` from `package.json` (single line). No Tauri capability to revoke.
- **Slice J (tabs hide + copy below)**: revert the slice commit. Pure layout, no persistence impact.
- **No DB migration** anywhere in Phase-3 ⇒ no rollback migration needed.
- **No exporter/importer changes** ⇒ no backup-format split on rollback.

## Dependencies

- `lucide-react` (Slice I) — pure JS dependency on React 19.1; no Tauri capability review required.
- Slice G requires a security-review note in the design doc (master-password verification flow + unlocked-session-only invariant) before spec approval — gates Slice G per `openspec/config.yaml` rule `proposal: State security and crypto assumptions explicitly; reference the threat model`.
- Slice H depends on no other Phase-3 slice (it is the substrate Slice I renders onto). Slice I depends on H's read-mode UI being in place (login/card view fields receive icon copy). Slice J can ride with H or land before.
- No new `tauri-plugin-*` packages. No Rust crate additions (re-uses existing `mint_quick_wrap`, `derive_quick_kek`, `validate_quick_pin`).

## Success Criteria

- [ ] All 10 requirements (1, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10) implemented and cross-referenced to a slice + spec delta.
- [ ] `cargo test` (run from `src-tauri/`) + `npm test` (Vitest) green; strict TDD on lock-state/mode-transition/master-pw-verification paths.
- [ ] Quick-PIN Set / Change / Disable all REQUIRE the master password; wrong password rejects without mutating `quick_wrap`/`quick_salt` (Rust unit test asserts this).
- [ ] Quick-PIN is Settings-only — Setup wizard continues NOT asking for a quick-PIN (test asserts Setup form has no PIN field).
- [ ] Login & Card items open in View mode (read-only, copyable) by default; Edit mode toggles via "Editar"; "Generar" trigger is Edit-mode-only.
- [ ] Item-type tabs hidden inside any existing item (`!isNew`); visible on List + on new-item creation.
- [ ] Notes View/Edit modes occupy full-screen width (`max-w-6xl` or equivalent); logins/cards stay `max-w-2xl`.
- [ ] Escape inside any item (view or edit) returns to read-mode (existing note in edit) or List (other cases); Escape while `ConfirmDialog` open closes the dialog, not the Editor.
- [ ] Login copy icons show distinct `title`/`aria-label` (`contraseña` vs `url`).
- [ ] Scroll-to-top button appears for long notes only, doesn't overlap the idle banner, calls `window.scrollTo` (mocked in tests).
- [ ] Header/footer text `NeonButton`s (List header and Editor footer) remain UNCHANGED.
- [ ] Each slice fits the 400-line review budget (chained PRs where needed — G, H, I, J as separate slices).
- [ ] Browser extension is explicitly absent — no extension scaffolding committed in Phase-3.