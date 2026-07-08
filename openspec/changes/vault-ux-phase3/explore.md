# Exploration: vault-ux-phase3

Change: `vault-ux-phase3` (Phase-3 UX bundle on top of archived `vault-ux-phase2`).
Artifact store: BOTH (OpenSpec + Engram). Date: 2026-07-08.
Scope: **map current state + gap + touch points + risks per requirement (10 items)** + global cross-cutting findings. No specs/proposals/tasks are written here.

Branch: `feat/vault-ux-phase3` (from `feat/vault-ux-phase2-slice-e8`).

---

## Stack baseline (carried from Phase-2 archive)

- Tauri 2.x, React 19.1, Vite 7, TS 5.8, Tailwind 3.4, Zustand 5. **No icon library. No tooltip library. No Radix.**
- Frontend deps (`package.json`): `react`, `react-dom`, `zustand`, `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`. Dev: Vitest 2.1.9, jsdom 29, @testing-library/react 16, user-event 14.
- Rust deps (`src-tauri/Cargo.toml`): `argon2`, `chacha20poly1305`, `rand`, `zeroize`, `borsh`, `rusqlite`, `arboard`, plus plugins `tauri-plugin-window-state` + `tauri-plugin-global-shortcut`.
- Crypto: ChaCha20-Poly1305, Argon2id, per-field app-level encryption, SQLite via rusqlite. DEK double-wrapped (`pw_wrap` + `mnem_wrap` historically; Phase-2 added ephemeral in-memory `quick_wrap` + `quick_salt` on `AppSession`).
- UI language: Spanish only (`src/strings.ts`). Cyberpunk theme via CSS tokens in `src/index.css`.
- Phase-2 already shipped: quick-PIN dual-password system (`quick_wrap` ephemeral in-memory key, Argon2id m=64MiB/t=6/p=4, idle-locked→quick-PIN routing vs fully-locked→master, brute-force backoff, full lock on shutdown), list/grid views, favorites, per-row copy (card number, login password+url), card brand detection, note read-only `NoteViewer` + `Editar`/`Guardar` toggle, per-note global shortcuts.

---

## Requirement-by-requirement findings

### 1 — Quick-PIN in Settings (configure / change the quick_wrap pass)

- **Current state**:
  - **Backend** (`src-tauri/src/commands.rs`):
    - `validate_quick_pin(pin)` (L126): 4–6 ASCII digits.
    - `mint_quick_wrap(session, pin)` (L304, **private — `fn`, not `pub`**): generates `quick_salt`, derives `quick_kek` via `crypto::derive_quick_kek`, wraps the live DEK into `session.quick_wrap` + sets `session.quick_salt`.
    - `setup_vault_inner` (L141/L171) and `unlock_vault_inner` (L271/L282) both accept an optional `quick_pin: Option<&str>` and call `mint_quick_wrap` on success. So the quick-PIN is **only ever minted during setup or master-password unlock**.
    - `unlock_quick_inner` (L317): resumes an idle-locked session from the retained `idle_locked.quick_wrap`/`quick_salt`.
    - `AppSession` (`session.rs` L267-285) holds `quick_wrap: Option<Zeroizing<Vec<u8>>>` and `quick_salt: [u8;32]`. Idle lock retains them in `IdleLockedState`; full lock drops them.
  - **Frontend**:
    - `src/lib/tauri.ts` `setupVault(masterPassword, quickPin?)` (L46) and `unlockVault(masterPassword, quickPin?)` (L59) forward the optional `quickPin` to the backend; `unlockQuick(pin)` (L64) for idle resume.
    - **`src/screens/Setup.tsx`**: the `setup` store action is called as `setup(pw)` only — **the UI never passes a `quickPin`**. The store's `setup` (`src/store/session.ts` L106) also only forwards `masterPassword`. So nothing in the UI currently lets a user set a quick-PIN at setup either.
    - **`src/screens/Settings.tsx`**: exposes idle-timeout slider, clipboard-clear slider, disable-idle-lock checkbox, note-shortcut bindings, and backup switch. **No quick-PIN field at all.**
  - **Registered commands** (`src-tauri/src/lib.rs` L959-979 `generate_handler!`): there is **NO `set_quick_pin` / `change_quick_pin` / `clear_quick_pin` command**. `setup_vault` and `unlock_vault` are the only entry points that accept `quick_pin`.
- **Gap**: there is no user-facing way to (a) set the quick-PIN at first setup, nor (b) change it later. The backend has the primitive (`mint_quick_wrap`) but it is private and only reachable via setup/unlock-with-master-password. A Settings screen to configure/change the quick-PIN is missing entirely.
- **Touch points** (best-effort):
  - `src-tauri/src/commands.rs`: add `pub fn set_quick_pin_inner(state, new_pin) -> Result<(), VaultError>` that asserts an active (unlocked) session exists and re-mints `quick_wrap`/`quick_salt` via `mint_quick_wrap`. Re-use `validate_quick_pin`. Likely no schema change (wrap is in-memory only).
  - `src-tauri/src/lib.rs`: add `#[tauri::command] fn set_quick_pin(new_pin, state)` + register in `generate_handler!`.
  - `src/lib/tauri.ts`: add `setQuickPin(pin)` wrapper.
  - `src/store/session.ts`: optional action `setQuickPin`, or call directly from Settings.
  - `src/screens/Settings.tsx`: add a "PIN rápido" section with current-PIN (or master-password) confirmation semantics, new-PIN + confirm-PIN inputs, validation (4–6 digits), save button.
  - `src/strings.ts`: new `settings.quickPin*` strings + maybe `setup.quickPin*` if we also surface it in Setup.
  - Tests: `src-tauri/src/commands.rs` (Rust unit tests for new inner), `src/screens/__tests__/Settings.test.tsx`, `src/store/__tests__/session.test.ts`.
- **Risks / unknowns**:
  - **Decision needed**: should changing the quick-PIN require the master password (defense-in-depth against a walked-away-unlocked attacker), or just an already-unlocked session? Phase-2 threat model treats `quick_wrap` as ephemeral/in-memory; the spec/decision should be explicit.
  - **Decision needed**: should the quick-PIN also be settable (or required) during **Setup**? Currently Setup neither asks for nor stores a quick-PIN — meaning a fresh user has no quick-PIN until they configure it in Settings. The proposal should clarify the "first-set" UX (Setup + Settings, or Settings-only).
  - `mint_quick_wrap` is private — making `set_quick_pin_inner` a sibling in `commands.rs` (same module) avoids exposing the helper.
  - No DB schema change needed (in-memory only), so no exporter/importer/export-format impact and no migration.
  - Edge: changing the PIN while **idle-locked** (`state.session == None && state.idle_locked.is_some()`) — the new PIN would have to re-wrap against the idle-locked DEK, OR we require the session be fully unlocked (simpler, safer). Recommend: unlocked-only.
  - Edge: clearing the quick-PIN (set to none) — needs a `clear_quick_wrap` companion or accept `Option` and zeroize.

### 2.1 — Icons for main action buttons

- **Current state**: In `src/screens/List.tsx` the "main container" action buttons inside `data-testid="list-panel"` (L102-134) are **text**:
  - "Lista" / "Cuadrícula" view-mode toggle (`strings.list.viewList` / `viewGrid`) — Text in `border`-only buttons.
  - "Nuevo" (`strings.list.new`, L131) rendered as `<NeonButton variant="primary">`.
  - Copy and show/generate affordances also exist elsewhere as text: `CopyButton` ("Copiar"/"Copiado"/"Error" text), `FieldRow` show/hide ("Mostrar"/"Ocultar" text), Editor "Generar" text trigger.
  - Header buttons (Import/Settings/Export/Lock, List.tsx L55-68) are **text** and live in the header, NOT in the main container.
  - There is **no `.footer` in List** — List has only header + panel. The "identical in header and footer" caveat in the requirement may refer to the Editor's footer/cancel/save; verify during proposal (no List footer exists today).
- **Gap**: the listed main-container buttons should become **icon buttons**. Today all are text. There is no icon-button component, no icon library, and no existing icon set beyond brand SVGs.
- **Touch points**: `src/screens/List.tsx` (view-mode buttons + Nuevo); `src/components/NeonButton.tsx` (extend to optionally render an icon-only size, or new `IconButton`); `src/components/CopyButton.tsx`; `src/components/FieldRow.tsx` (show/hide + inline "Generar"); `src/screens/Editor.tsx` (Edit/Save/Cancel/Delete if those become icons? — requirement says header/footer siblings stay as-is, Editor footer likely stays text). Add `src/components/IconButton.tsx` (recommended). Add `src/icons/*` or pick an approach (see Global).
- **Risks / unknowns**: **no icon library** — adopting one (e.g. `lucide-react`) is a new dependency + capability/permission review (none needed for a pure JS dep); or hand-roll SVGs (more clutter, but consistent with existing brand-card SVG approach). Confirm exactly *which* buttons are in scope ("main container") vs which must stay text — the header Import/Settings/Export/Lock are explicitly out of scope per the requirement. Accessibility: icon-only buttons MUST get `aria-label` (Spanish) and ideally a tooltip (see 2.7 + Global). Test snapshots in `List.test.tsx` / `CopyButton.test.tsx` will need label-based (not text-based) queries.

### 2.2 — Notes: show real title on view

- **Current state**: `src/screens/Editor.tsx` L212-214 — the panel title is ALWAYS `strings.editor.titleNew` ("Nuevo elemento") when `isNew`, else `strings.editor.titleEdit` ("Editar elemento"). The note title value lives in `values.title`. In read mode (`showNoteReadMode`, L246-258) the title is shown in a small boxed sub-section (`strings.editor.fields.title` label + `values.title` paragraph) BELOW the h1, but the h1 still says "Editar elemento".
- **Gap**: in View mode (read-only) the h1 should display the note's actual `values.title`, NOT "Editar elemento". "Editar elemento" should only appear once the user presses the Edit button (transitioning to edit mode).
- **Touch points**: `src/screens/Editor.tsx` (h1 branch on `showNoteReadMode`/`isNew`/category). `src/strings.ts` (no new strings strictly needed — reuse `values.title`). `src/screens/__tests__/Editor.test.tsx`.
- **Risks / unknowns**: empty title edge case (should never happen — title is required at save). Behavior also extends to items 2.6 (logins/cards get view mode) — coordinate the "view-mode title" rule once across all three categories. Subtitle ("Categoría" label + tabs) remains; just swap the h1 text.

### 2.3 — Hide item-type tabs when inside an item

- **Current state**: `src/screens/Editor.tsx` L216-244 renders `data-testid="editor-category-tabs"` (Login/Tarjeta/Nota) for every existing item, with `locked = !isNew` so the buttons are `disabled` (cursor-not-allowed, opacity-50) but still visible. List.tsx L75-92 has its own separate `data-testid="category-tabs"` (always visible on the selection list, the correct one to keep).
- **Gap**: when viewing/editing an item, the disabled editor category tabs should be **hidden entirely**. They should only show when NOT inside an item (i.e., on the List selection screen — which already has its own tabs).
- **Touch points**: `src/screens/Editor.tsx` (remove or gate the `editor-category-tabs` block for existing items — keep the category selector only for `isNew`). `src/screens/__tests__/Editor.test.tsx` (tests referencing `editor-category-tabs` will need updating).
- **Risks / unknowns**: for a NEW item the tabs MUST remain (category selectable until first save) — so the rule is "hide when `!isNew`", not "hide all editor tabs". Minor: the "Categoría" label span above the tabs should also hide when the tabs hide.

### 2.4 — Notes: copy button BELOW textarea (in edit mode)

- **Current state**: `src/components/FieldRow.tsx` L76-106 — the textarea (multiline) and the `CopyButton` sit in the **same** `flex items-stretch gap-2` row (`<div className="flex items-stretch gap-2">` L76). When `multiline` is true, the textarea is wide and the CopyButton sits to its right; on narrow viewports the row stretches/wraps badly.
- **Gap**: in **edit mode** for a note, the Copy button must move **below** the textarea. (View mode uses `NoteViewer` which already has per-line CopyButtons inline — that is unaffected.)
- **Touch points**: `src/components/FieldRow.tsx` (conditionally stack `CopyButton` under the textarea when `multiline && onCopy` — render the copy button outside the flex row, beneath). `src/components/__tests__/FieldRow.test.tsx`.
- **Risks / unknowns**: this affects EVERY multiline `FieldRow`, not just notes — the login/card "notes" multiline field also gets the stacked copy. That's consistent with the requirement (it says "notes", but stacking is a general readability fix; confirm scope). The `trailing` slot (used for the "Generar" trigger on password) stays inline — only `CopyButton` moves below. The show/hide button only applies to non-multiline sensitive rows, so no conflict.

### 2.5 — Notes: Delete button only in edit mode

- **Current state**: `src/screens/Editor.tsx` L326-336 — for any existing item (`!isNew`), the Delete button (`strings.editor.delete`, `variant="danger"`) is always rendered, regardless of view vs edit mode. For notes this means Delete is visible in read mode too.
- **Gap**: the Delete button should appear **only when the user is in Edit mode**, not in View mode.
- **Touch points**: `src/screens/Editor.tsx` (gate Delete on `!showNoteReadMode` for notes; generalize once logins/cards have view modes — see 2.6). `src/screens/__tests__/Editor.test.tsx`.
- **Risks / unknowns**: coordinate with 2.6 — once logins/cards get a view mode too, the rule becomes "Delete only when edit mode" for all categories. For notes specifically, the gate is `!showNoteReadMode`; for new items Delete never shows anyway (`!isNew`).

### 2.6 — Login & Cards: missing Edit AND View mode

- **Current state**: `src/screens/Editor.tsx`. The `noteReadMode` flag (L105, L129) and `showNoteReadMode = existingNote && noteReadMode` (L204) are **notes-only**. For logins and cards, opening an existing item **drops straight into editable `FieldRow`s** with the Save button visible. There is no read-only view (with copyable fields) and no explicit Edit/View toggle for logins/cards.
- **Gap**: add a **View mode** (read-only, copyable fields like notes already have) AND an **Edit mode** toggle (pressing Edit reveals editable inputs) for **both** logins and cards. The current note read-only path (`showNoteReadMode` + `NoteViewer`) only covers notes.
- **Touch points**:
  - `src/screens/Editor.tsx`: generalize the mode flag from `noteReadMode` to a category-agnostic `readMode` (or `viewMode`) for all existing items. Add a read-only renderer for login fields (title, url, username, masked password + copy, notes) and card fields (title, cardholder, masked number + copy, expiry, masked cvv, notes). Reuse `FieldRow` in a disabled/readonly display, or build a small `ReadField`/`ReadView` component. Footer swaps "Guardar" ↔ "Editar" based on `readMode`.
  - `src/components/FieldRow.tsx` / new `ReadFieldRow`: read-only variant that masks sensitive values with a show/hide toggle (same as editable) and exposes a CopyButton.
  - `src/strings.ts`: may need a `editor.view` label or reuse `editor.edit` for the toggle button.
  - `src/screens/__tests__/Editor.test.tsx`, possibly new `ReadFieldRow.test.tsx`.
- **Risks / unknowns**: this is the **largest** item in the bundle — it generalizes the Phase-2 notes-only view/edit split to two more categories with different field shapes (sensitive masking, generator trigger on login password, brand icon on card number). Coordinate with 2.2, 2.4, 2.5, 2.9 — all assume a generalized view/edit mode exists. The "Generar" trigger only makes sense in Edit mode. Card brand icon (currently only in `ItemCard` list via `card_first6`) — should it also show in the card view? Confirm. Backward-compat: existing Editor tests for logins/cards assert the editable surface immediately — they will need updating.

### 2.7 — Login: tooltips on copy icons

- **Current state**: `src/components/ItemCard.tsx` `RowCopyActions` (L118-152) renders two `CopyButton`s for logins with `ariaLabel` set (`Copiar contraseña de {title}` / `Copiar URL de {title}`), but the visible button **text** is "Copiar"/"Copiado" (no visual distinction between the two copy actions). The two icons (per 2.1 conversion) would be visually identical, so a tooltip is required.
- **Gap**: once the two login copy buttons become icons (item 2.1), each needs a tooltip indicating `password` vs `url`.
- **Touch points**: `src/components/CopyButton.tsx` (add `title` prop or tooltip rendering) and/or a new `Tooltip` component. `src/components/ItemCard.tsx` `RowCopyActions` (pass per-button tooltip text). `src/strings.ts` (new `copy.password` / `copy.url` labels). `src/components/__tests__/CopyButton.test.tsx`, `src/components/__tests__/ItemCard.test.tsx`.
- **Risks / unknowns**: **no tooltip library exists** — decide between native `title` attribute (free, but inconsistent/styling-hostile, delayed, no focus-trigger) vs a small custom Tooltip component (Radix-style, more work, matches cyberpunk theme). Native `title` works for hover but is poor for keyboard users; recommend a lightweight custom Tooltip using `group-hover`/`group-focus` + `aria-describedby`. jsdom tests can't observe real hover timing — test via `title` attribute or `aria-label` presence. The current `ariaLabel` already disambiguates for SR users; the tooltip is for sighted users.

### 2.8 — Escape key: back / cancel

- **Current state**: there is **NO global key handler** anywhere in the app. `App.tsx` registers Tauri event listeners (`vault://locked`, `vault://idling`, `vault://global-shortcut`, startup diagnostics) but **no** `window.addEventListener("keydown", …)` or Tauri keyboard plugin. The only `onKeyDown` handlers in the codebase are per-element (ItemCard Enter/Space select + stopPropagation) — confirmed via grep. The Tauri global-shortcut plugin is OS-level (note hotkeys), not in-app Escape.
- **Gap**: pressing Escape while inside a note/login/card (view OR edit) should behave like the Cancel button: for notes currently Cancel reverts to read mode (or navigates to List); for logins/cards (once 2.6 lands) Cancel navigates to List.
- **Touch points**: `src/screens/Editor.tsx` (add a `useEffect` that registers a `keydown` listener while mounted, calling the existing Cancel handler when Escape is pressed and not swallowed by a textarea/input). Consider a shared hook `useEscapeToCancel(handler, active)`. `src/screens/__tests__/Editor.test.tsx` (simulate `keydown` Escape via `fireEvent`).
- **Risks / unknowns**: **Escape conflict with textarea editing** — browsers do not natively use Escape inside a `<textarea>` to blur by default, but some components/screen-readers do; the handler should only act when Escape is pressed AND the target isn't a confirm dialog open (`ConfirmDialog` is rendered as a separate overlay outside Editor's tree, so checking `confirmingDelete` state is enough). Also need to NOT trigger Escape when `ConfirmDialog` is open (Escape should close the dialog instead — currently the dialog has no Escape handler, so add one too, or scope Editor's Escape to `!confirmingDelete`). Decide whether Escape is "cancel edit → go to view" (for an existing note in edit mode) or "cancel everything → List" — match the Cancel button's current two-branch behavior (L313-321: revert to read mode for existing notes in edit; else navigate List). This dual behavior must be preserved.

### 2.9 — Notes: fullscreen expand on view/edit

- **Current state**: `src/screens/Editor.tsx` L207-210 — the Editor root is a `<main className="scanlines relative flex min-h-screen flex-col bg-cyber-bg px-6 py-8 font-mono">`; the content panel is `<div data-testid="editor-panel" className="panel ... mx-auto flex w-full max-w-full flex-col gap-5 p-6 md:max-w-2xl">`. So every category (note/login/card) renders in the same `md:max-w-2xl` panel — notes are cramped for long content. `List.tsx` uses `md:max-w-2xl` too; `Settings` uses `md:max-w-2xl`. There is no fixed-height panel; layouts are flex + `min-h-screen` so vertical expansion is free.
- **Gap**: when entering View or Edit mode of a **note**, the layout should expand to occupy the full screen with light padding/margin (not the current cramped 2xl panel).
- **Touch points**: `src/screens/Editor.tsx` — conditionally apply a wider/clearer panel class when `category === "note"` and the note is being viewed or edited (`!isNew` for view/edit; possibly also for new notes?). E.g. swap `md:max-w-2xl` → `md:max-w-6xl` and adjust `gap`/padding. The NoteViewer (`src/components/NoteViewer.tsx`) already renders full-width lines; it just needs the parent to give it room. `src/screens/__tests__/Editor.test.tsx`, `src/screens/__tests__/ResponsiveLayout.test.tsx`.
- **Risks / unknowns**: **decision needed** — does fullscreen apply to NEW notes too, or only existing note view/edit? The requirement says "View or Edit mode of a note" — likely both, and arguably new notes as well (so the writing surface is large). Confirm. Whether the panel should also hide the surrounding `px-6 py-8` and span the whole viewport or just widen to `max-w-6xl`. **No portal/route change is needed** — a conditional class is the cleanest (no routing exists; `useViewStore.current === "Editor"` already gates this). Confirm dark-mode readability (cyberpunk theme) — keep the `.panel` surface so the neon border remains. Coordinate with 2.2 (title) and 2.6 (login/card view) — logins/cards may NOT want the fullscreen expansion (their inputs are short), so gate the wide class on `category === "note"`.

### 2.10 — Notes: scroll-to-top button

- **Current state**: `src/components/FieldRow.tsx` L78-83 — the note content textarea uses `rows={Math.max(2, value.split("\n").length)}` and `resize-none`, so it **grows to content height** (no internal scroll) — meaning the page itself scrolls (`min-h-screen` on `<main>`), not the textarea. In `NoteViewer` view mode (`src/components/NoteViewer.tsx`), the lines render as stacked `<div>`s, so again the page scrolls. There is **no scroll-to-top button** anywhere in the app today.
- **Gap**: add a "go to top" button for long textareas (notes) so the user can jump to the top without scrolling.
- **Touch points**: `src/screens/Editor.tsx` (for both view-mode `NoteViewer` and edit-mode textarea) — add a scroll-to-top control. Since scroll happens at the page/main level, the button should call `window.scrollTo({ top: 0, behavior: "smooth" })` (or scroll the closest scroll container). Show the button conditionally when `scrollY > threshold` (listen to `scroll`). Add a small `ScrollToTopButton` component (icon-only, fixed-position, low z so it doesn't cover dialogs). `src/components/ScrollToTopButton.tsx` (new). `src/strings.ts` (`notes.scrollToTop` aria-label). `src/screens/__tests__/Editor.test.tsx`.
- **Risks / unknowns**: jsdom doesn't implement layout/scroll — tests must mock `window.scrollTo` and `window.scrollY` (or use a synthetic scroll container). The button must NOT overlap the existing fixed-position idle-warning banner (`App.tsx` L191-195, `fixed bottom-0 z-50`) — place it `bottom-4 right-4 z-40` and ensure the idle banner sits above or beside it. Decide trigger threshold (e.g., >200px scrolled) and whether it shows on logins/cards too or notes-only. The requirement says "for long textareas" — recommend showing it for notes view AND edit only (coordinate with 2.9 fullscreen).

---

## Global cross-cutting findings

### Icon set currently in use
- **There is no icon library.** No `lucide-react`, no `heroicons`, no `@radix-ui/react-icons`, no icon font. Confirmed via `package.json` and `Cargo.toml`.
- Existing visual affordances are **text** ("Copiar", "Mostrar", "Ocultar", "Generar", "Lista", "Cuadrícula", "Nuevo", "Editar", "Guardar", "Eliminar") or **unicode characters** (favorite star `★` in `ItemCard.tsx` L111) or **custom SVG assets** in `src/assets/` (`brand-visa.svg`, `brand-mastercard.svg`, `brand-card.svg`, `react.svg`), loaded via `cardBrandIcon(brand)` in `src/lib/cardBrand.ts` and rendered through `<img>`.
- There is **no `IconButton` / `Icon` component**. `CardBrand`'s `<img>` is the closest pattern.
- **Recommendation for the proposal**: either (a) add `lucide-react` (tree-shakable, ~consistent with React 19, no Tauri capability changes — pure JS dep) and a small `IconButton` wrapper; or (b) hand-roll minimal SVGs in `src/icons/` matching the cyberpunk stroke style. Option (a) is faster and gives consistent icon geometry; option (b) avoids any new dep. Either way an `IconButton` component is needed with `aria-label` + the tooltip from 2.7.

### Tooltip mechanism available today
- **None.** No Radix Tooltip, no Tooltip component. Only the implicit native `title` HTML attribute (not used as a component anywhere today).
- No CSS tooltip utility classes in `src/index.css` or `tailwind.config.ts`.
- **Recommendation**: build a tiny `Tooltip` component (portal-free, `group-hover`/`group-focus`-driven, `aria-describedby`) or accept native `title` for v1. Native `title` is the cheapest but is hover-only, delayed, unstyled, and not keyboard-focus-friendly; for cyberpunk consistency a 30-line CSS+state Tooltip is preferable.

### Main layout structure
- **Single-screen router** — `src/App.tsx` renders exactly one screen at a time based on `useViewStore.current` (gated by `useSessionStore.phase`). No react-router, no URLs.
- **List** (`src/screens/List.tsx`): `<main>` with a `<header>` (title + Import/Settings/Export/Lock buttons) and a `data-testid="list-panel"` panel (`.panel mx-auto max-w-2xl`) containing the category-tabs, search input, view-mode toggle + Nuevo, and `<ItemListContainer>` (renders `<ul>` of `<ItemCard>`).
- **Editor** (`src/screens/Editor.tsx`): `<main>` with a single `data-testid="editor-panel"` panel (`.panel mx-auto max-w-2xl`). Layout inside: h1 title → "Categoría" label + category tabs → fields (or `NoteViewer` for note read mode) → error → footer row (Cancel left, Delete + Save/Editar right). There is **no separate header/footer**; the only "footer" is the action button row inside the panel — so the "buttons identical in header and footer must stay as-is" caveat needs interpreting per-screen (List has no footer; Editor's action row is the footer).
- **Item-type tabs**: List has `category-tabs` (`List.tsx` L75, always visible, drives `useViewStore.category`). Editor has `editor-category-tabs` (`Editor.tsx` L220, disabled for existing items — the ones 2.3 wants to hide).
- **View vs Edit mode governance**: lives entirely in Editor.tsx local state `noteReadMode` (boolean) — **NOT** in the Zustand view store. `showNoteReadMode = existingNote && noteReadMode`. There is no generalized "editor mode" in the store; 2.6 will need to either lift `readMode` into the store or generalize the local flag.

### Escape key handling
- **No global key handler exists.** Confirmed via grep (`addEventListener("keydown"|"keyup"`, `onKeyDown`, `Escape`) — only per-button `onKeyDown` in `ItemCard.tsx` for Enter/Space selection.
- No Tauri keyboard plugin in use (the `tauri-plugin-global-shortcut` is OS hotkeys, not in-app keys).
- **Recommendation for 2.8**: add a `useEffect` in `Editor.tsx` (or a `useEscapeToCancel` hook) registering `window.addEventListener("keydown", handler)` only while the Editor is mounted; clean up on unmount. Interactions to handle: ignore Escape while `ConfirmDialog` is open (add Escape-to-cancel to `ConfirmDialog` itself). Match the Cancel button's existing dual behavior (revert-to-read for existing-note-in-edit, else navigate List).

### Fullscreen / layout expansion
- Layouts are **flex-based** with `min-h-screen` on the root `<main>` and `max-w-*` panels (`max-w-md`, `max-w-xl`, `max-w-2xl`, `max-w-full`). `md:` breakpoints are used for container widths (`md:max-w-2xl`).
- **No fixed-height panels** anywhere — vertical content expands the page; the page itself scrolls.
- `FieldRow` textarea already grows with content (`rows={Math.max(2, value.split("\n").length)}` + `resize-none`), so expansion means the **page** scrolls, not an inner container.
- **No portal/route change is needed for 2.9** — a conditional Tailwind class on the Editor panel (e.g., swap `md:max-w-2xl` → `md:max-w-6xl` when `category === "note" && !isNew`, and reduce `px-6 py-8` to lighter padding) is the cleanest implementation since the router already gates `Editor` view.

### Existing tests that cover the touched areas
- Frontend (`pnpm test` / Vitest, jsdom):
  - `src/screens/__tests__/Editor.test.tsx` — covers the Editor (notes read/edit, save, delete confirm, copy). **Will need significant updates** for 2.2, 2.3, 2.5, 2.6, 2.8, 2.9, 2.10.
  - `src/screens/__tests__/List.test.tsx` — view-mode toggle, category tabs, Nuevo. **Updates** for 2.1 (icon queries).
  - `src/screens/__tests__/Settings.test.tsx` — sliders, shortcuts, backup switch. **Updates** for item 1 (quick-PIN section).
  - `src/screens/__tests__/Setup.test.tsx` — master password flow only. **Updates** only if we surface quick-PIN during Setup.
  - `src/screens/__tests__/ResponsiveLayout.test.tsx` — responsive container checks. **Updates** for 2.9 (note fullscreen widths).
  - `src/components/__tests__/CopyButton.test.tsx` — copy states. **Updates** for 2.1 + 2.7 (icon + tooltip).
  - `src/components/__tests__/FieldRow.test.tsx` — multiline/sensitive/copy. **Updates** for 2.4 (copy below textarea).
  - `src/components/__tests__/ItemCard.test.tsx` — row copy actions, favorite, brand. **Updates** for 2.1 + 2.7 (icon + tooltip).
  - `src/components/__tests__/NoteViewer.test.tsx` — line classification + per-line copy. Largely unaffected.
  - `src/containers/__tests__/ItemListContainer.test.tsx` — list fetch.
  - `src/containers/__tests__/GeneratorPanel.test.tsx` — generator panel. Largely unaffected.
  - `src/store/__tests__/session.test.ts` + `view.test.ts` — store actions. **Updates** for item 1 if a `setQuickPin` store action is added.
  - `src/__tests__/App.globalShortcut.test.tsx` — global shortcut routing. Unaffected.
- Rust (`cargo test`, run from `src-tauri/`):
  - `src-tauri/src/commands.rs` inline `#[cfg(test)]` — covers `setup_vault`, `unlock_vault`, `unlock_quick`, `mint_quick_wrap` indirectly, rate-limit. **Updates** for item 1 (new `set_quick_pin_inner` tests).
  - `src-tauri/src/session.rs` inline tests — `lock_session_idle_retains_quick_wrap`, `full_lock_zeroizes_quick_wrap`. Largely unaffected (no new lock path).
  - `src-tauri/src/crypto.rs` inline tests — `derive_quick_kek_*` Argon2id params. Unaffected.
  - `src-tauri/src/lib.rs` inline tests — command wiring. **Updates** if a new command is added.
  - Note (discovery already in Engram): `cargo test` must be run from `src-tauri/` — there is no root-level `Cargo.toml`.

---

## Risks (cross-cutting)

- **No icon library / no tooltip library** — both 2.1 and 2.7 force a decision: adopt `lucide-react` (new dep) or hand-roll SVGs; build a `Tooltip` or settle for native `title`. This decision shapes the whole bundle and should be settled in the proposal.
- **2.6 is the keystone** — generalizing view/edit mode from notes-only to logins+cards touches the Editor's central state machine and most Editor tests. Items 2.2, 2.4, 2.5, 2.8, 2.9 all depend on a generalized `readMode`. Land 2.6 first (or fold 2.2/2.4/2.5/2.8/2.9 into the same slice).
- **Escape-key conflicts** — must coordinate with `ConfirmDialog` (Escape should close the dialog, not the Editor). No global handler exists today, so a new one is being introduced — be careful not to fire from other screens (scope to Editor mount lifecycle).
- **Quick-PIN change auth model** (item 1) — security-sensitive: decide whether changing the PIN requires the master password or just an unlocked session. Phase-2's threat model treats `quick_wrap` as ephemeral/in-memory; an attacker at an unlocked keyboard can already read vault contents, so "unlocked-only" is defensible — but make it explicit in the proposal/spec.
- **Quick-PIN first-set UX** — Setup currently never collects a quick-PIN; users have no quick-PIN until they visit Settings. Decide: ask during Setup (longer form), or Settings-only (cleaner setup, but users must opt-in).
- **Layout/test coupling** — `ResponsiveLayout.test.tsx` and `Editor.test.tsx` may assert specific panel widths/testids; the fullscreen note expansion (2.9) and view-mode generalization (2.6) will require test updates.
- **jsdom can't observe scroll or hover timing** — tests for 2.10 (scroll-to-top) and 2.7 (tooltip) must mock `window.scrollTo`/`window.scrollY` and assert on `title`/`aria-label` rather than visual hover state.
- **Row-component churn** — 2.1 (icon conversion) and 2.7 (tooltips) both touch `CopyButton` and `ItemCard`'s `RowCopyActions`. Build the `IconButton`+`Tooltip` primitives once before applying them across all the listed buttons.
- **No schema / exporter impact** for item 1 (quick_wrap is in-memory only) and 2.x UI changes — the data-portability surface is unaffected.

## Candidate slicing (for the proposal phase)

- **Slice G — Quick-PIN management**: item 1 only (backend `set_quick_pin_inner` + SessionStore action + Settings section; optional Setup surface). Security-sensitive — sequence alone with its own spec.
- **Slice H — Editor view/edit generalization + note UX**: 2.2 (note title on view), 2.5 (delete only in edit), 2.6 (login/card view+edit), 2.8 (Escape), 2.9 (note fullscreen), 2.10 (scroll-to-top). These are tightly coupled around the Editor's mode state machine — do them as one slice.
- **Slice I — Icon + tooltip primitives + button conversion**: introduce `IconButton` + `Tooltip` (+ icon source decision), then 2.1 (main-container icon buttons) and 2.7 (login copy tooltips + tooltip on every icon-only copy). Build the primitives once at the top of the slice.
- **Slice J — Notes edit-mode layout + tab hiding**: 2.3 (hide item-type tabs in Editor), 2.4 (copy below textarea). Small independent UX fixes that can ride with Slice H or land first.

Recommended order: **G → H → I → J** (or G then merge H+J for fewer Editor iterations). The proposal should confirm the icon-library decision and the quick-PIN auth model before spec is written.

## Ready for Proposal
Yes. Recommend the orchestrator runs `sdd-propose` with the slice breakdown above. The proposal should explicit-confirm with the user:
1. **Icon source** — `lucide-react` dependency vs. hand-rolled SVGs (load-bearing for 2.1 + 2.7).
2. **Tooltip approach** — custom cyberpunk Tooltip component vs. native `title`.
3. **Quick-PIN change auth** — requires master password vs. unlocked-session-only (security decision, load-bearing for item 1).
4. **Quick-PIN first-set** — Setup-time field vs. Settings-only.
5. **Note fullscreen scope** — existing notes view/edit only, or also new notes.
6. **Which "main container" buttons become icons** — confirm List view-mode toggle + Nuevo + (per-row) Copy + show/hide/generate are in scope; header Import/Settings/Export/Lock stay text.