# Delta for item-management

## ADDED Requirements

### Requirement: Category-Agnostic View / Edit Mode (Keystone)

The system SHALL generalize the Phase-2 notes-only `noteReadMode` flag into a category-agnostic `readMode` state governing every existing item (Login, Tarjeta, Nota). When the user opens an EXISTING item the system SHALL render it in VIEW (read-only) mode by default; EDIT mode SHALL be entered only when the user explicitly presses the "Editar" affordance. In VIEW mode, every field SHALL be rendered read-only; sensitive fields (login password, card number, card CVV) SHALL be masked with a show/hide toggle and a CopyButton affordance, mirroring the `NoteViewer` copyable read-only pattern. In EDIT mode, fields SHALL be editable `FieldRow` inputs. The footer's primary button SHALL swap between "Editar" (VIEW mode) and "Guardar" (EDIT mode) based on `readMode`. The "Generar" trigger on the login password field SHALL be Edit-mode-ONLY; it MUST NOT render in VIEW mode. The system MUST NOT persist the `readMode` flag (it is runtime UI state only). NEW items (`isNew`) SHALL open directly in EDIT mode (they have nothing to display read-only) and are exempt from the default-VIEW rule.

(Req coverage: 2.6 — Login & Cards View/Editmode keystone)

#### Scenario: Login opens in View mode by default

- GIVEN an existing Login item exists and the session is unlocked
- WHEN the user opens the item from the List
- THEN the Editor renders in VIEW mode: the password is masked, a show/hide toggle and a per-row CopyButton are available, edit inputs are NOT rendered, and the footer primary button reads "Editar"
- AND the "Generar" trigger is NOT rendered on the password row

#### Scenario: Card opens in View mode by default

- GIVEN an existing Card item exists
- WHEN the user opens it
- THEN the Editor renders in VIEW mode: the card number and CVV are masked with show/hide + copy affordances, the brand icon (per the existing Card Brand Detection requirement) is shown, fields are read-only, and the footer primary button reads "Editar"

#### Scenario: Editar toggles into Edit mode

- GIVEN an existing Login (or Card) is open in VIEW mode
- WHEN the user presses the "Editar" footer button
- THEN the Editor transitions to EDIT mode: fields become editable `FieldRow` inputs, the "Generar" trigger appears on the login password row, sensitive values are revealed in editable form, and the footer primary button swaps to "Guardar"

#### Scenario: Note retains its Phase-2 view/edit behaviour under the generalized flag

- GIVEN an existing Note exists
- WHEN the user opens it
- THEN the Editor renders the `NoteViewer` in VIEW mode (Phase-2 behaviour preserved) and the footer primary button reads "Editar"
- AND pressing "Editar" reveals the editable textarea (EDIT mode) and swaps the footer button to "Guardar"

#### Scenario: New item opens directly in Edit mode

- GIVEN the user has pressed "Nuevo" and chosen a category (Login / Tarjeta / Nota) but not yet saved
- WHEN the Editor mounts for the new item
- THEN the Editor starts in EDIT mode (the default-VIEW rule does NOT apply to `isNew` items), edit inputs are visible immediately, and the footer primary button reads "Guardar"

#### Scenario: readMode is runtime UI state only and is never persisted

- GIVEN the user opens an item, enters Edit mode, saves, and the process is restarted
- WHEN the same item is reopened after the restart
- THEN the Editor renders in VIEW mode again (the previous Edit-mode state was not persisted)

### Requirement: Item-Type Tabs Hidden Inside an Existing Item

The system SHALL hide the `editor-category-tabs` block (Login / Tarjeta / Nota selectors) AND its accompanying "Categoría" label when the Editor is open on an EXISTING item (`!isNew`). The tabs SHALL remain visible and selectable when the Editor is open on a NEW item (until first save) AND on the List selection screen (whose separate `category-tabs` are unaffected by this requirement).

(Req coverage: 2.3 — hide item-type tabs inside an item)

#### Scenario: Tabs hidden on an existing item

- GIVEN an existing Login is open in the Editor
- WHEN the Editor renders
- THEN the `editor-category-tabs` block AND the "Categoría" label are NOT rendered in the DOM
- AND the item's category cannot be changed from inside the Editor

#### Scenario: Tabs visible on a new item until first save

- GIVEN the user has pressed "Nuevo" and the Editor mounts for a new item
- WHEN the Editor renders before the first save
- THEN the `editor-category-tabs` block IS rendered and selectable so the user can still switch Login/Tarjeta/Nota before creating the item

#### Scenario: List category-tabs are unaffected

- GIVEN the user is on the List selection screen
- WHEN the List renders
- THEN the List's own `category-tabs` block remains visible (this requirement does not touch the List)

### Requirement: Real Title on the h1 in View Mode

When an existing item is open in VIEW mode, the panel h1 SHALL display the item's `values.title` (the actual stored title) instead of the generic "Editar elemento" label. The generic "Editar elemento" (or "Nuevo elemento" for `isNew`) SHALL appear only when the item is in EDIT mode (or being created). This applies to all three categories; for notes it generalizes the Phase-2 notes-only behaviour.

(Req coverage: 2.2 — notes view: real title on the h1)

#### Scenario: Note h1 shows its title in View mode

- GIVEN an existing Note with `values.title = "Deploy runbook"` is open
- WHEN the Editor renders in VIEW mode
- THEN the panel h1 reads "Deploy runbook" (NOT "Editar elemento")
- AND the small boxed title sub-section from Phase-2 may render the title below as well

#### Scenario: Login h1 shows its title in View mode

- GIVEN an existing Login with `values.title = "GitHub"` is open
- WHEN the Editor renders in VIEW mode
- THEN the panel h1 reads "GitHub"

#### Scenario: h1 reverts to "Editar elemento" upon entering Edit mode

- GIVEN an existing Login titled "GitHub" is open in VIEW mode (h1 = "GitHub")
- WHEN the user presses "Editar"
- THEN the h1 reads "Editar elemento" for the duration of Edit mode
- AND on save (or cancel back to view) the h1 reverts to the stored title in VIEW mode

### Requirement: Delete Button Only in Edit Mode

For every category (Login, Tarjeta, Nota), the Delete button SHALL render ONLY when the user is in EDIT mode. The system MUST NOT render the Delete button in VIEW mode (for existing items). NEW items MUST NOT render Delete at all (since `!isNew` is the existing guard).

(Req coverage: 2.5 — notes Delete button only in edit mode; generalized to all categories by 2.6)

#### Scenario: Delete hidden in Note View mode

- GIVEN an existing Note is open in VIEW mode
- WHEN the Editor renders
- THEN the Delete button is NOT in the DOM

#### Scenario: Delete appears in Edit mode

- GIVEN an existing Note (or Login, or Card) is open in EDIT mode
- WHEN the Editor renders
- THEN the Delete button IS rendered and triggers the `ConfirmDialog` on click

#### Scenario: Delete never appears on new items

- GIVEN the user is creating a NEW item (`isNew`)
- WHEN the Editor renders in EDIT mode
- THEN the Delete button is NOT rendered (reuses the existing `!isNew` guard)

### Requirement: Multiline FieldRow Copy Button Below the Textarea

For every multiline `FieldRow` (the note `content` textarea AND the `notes` multiline field of logins and cards), the CopyButton SHALL be rendered BELOW the textarea (stacked), not beside it in the same flex row. The `trailing` slot (e.g., the "Generar" trigger on login password) SHALL stay inline in its own row and is unaffected by this requirement. The show/hide affordance only applies to single-line sensitive rows and is likewise unaffected.

(Req coverage: 2.4 — notes edit: copy button BELOW the textarea; generalized to every multiline FieldRow)

#### Scenario: Copy button stacked under the note content textarea

- GIVEN an existing Note is open in EDIT mode
- WHEN the `content` FieldRow (multiline) renders
- THEN the CopyButton appears below the textarea in its own stacked row (NOT in the same `flex items-stretch gap-2` row as the textarea)

#### Scenario: Copy button stacked under the login notes textarea

- GIVEN an existing Login is open in EDIT mode and has a multiline `notes` field
- WHEN the `notes` FieldRow renders
- THEN the CopyButton appears below the `notes` textarea

#### Scenario: Trailing slot stays inline

- GIVEN an existing Login is open in EDIT mode
- WHEN the password FieldRow (single-line sensitive) renders
- THEN the "Generar" trigger (in the `trailing` slot) stays inline beside the password input — this requirement does not move it

### Requirement: Escape Key Coordinate Behaviour Inside an Item

The system SHALL register an Escape key handler while the Editor is mounted. Pressing Escape inside an existing item (Login / Tarjeta / Nota, VIEW OR EDIT mode) SHALL behave like the existing Cancel button's dual behaviour, with the additional coordination that Escape closes an open `ConfirmDialog` BEFORE falling through to the Editor's handler. The Escape handler on the Editor SHALL be gated on `!confirmingDelete` (the dialog-open state); when the delete `ConfirmDialog` is open, Escape SHALL close the dialog (handled by `ConfirmDialog`) and the Editor's Escape handler SHALL NOT also fire.

The dual Cancel/Escape behaviour is:
- (a) If `ConfirmDialog` is open → Escape closes the dialog only (no Editor navigation, no mode revert).
- (b) Else if the item is an EXISTING item currently in EDIT mode → Escape reverts the Editor to VIEW mode (does NOT navigate to List).
- (c) Else → Escape navigates back to the List (matches the Cancel button's behaviour for VIEW mode and for new-unsaved items).

(Req coverage: 2.8 — Escape = Cancel while inside any item)

#### Scenario: Escape closes ConfirmDialog first

- GIVEN an existing Note is open in EDIT mode and the user has clicked Delete so the `ConfirmDialog` is open
- WHEN the user presses Escape
- THEN the `ConfirmDialog` closes and the Editor stays mounted in EDIT mode
- AND the Editor does NOT revert to VIEW mode and does NOT navigate to List

#### Scenario: Escape reverts existing item from Edit to View mode

- GIVEN an existing Login is open in EDIT mode and no dialog is open (`confirmingDelete === false`)
- WHEN the user presses Escape
- THEN the Editor transitions from EDIT mode back to VIEW mode (cancelling the in-progress edits)
- AND the user remains on the same item (NOT navigated to List)

#### Scenario: Escape from View mode navigates to List

- GIVEN an existing Card is open in VIEW mode and no dialog is open
- WHEN the user presses Escape
- THEN the Editor navigates back to the List

#### Scenario: Escape on a new unsaved item navigates to List

- GIVEN the user is creating a NEW item (`isNew`) and has not saved yet
- WHEN the user presses Escape
- THEN the Editor navigates back to the List (the new item is discarded, matching Cancel's behaviour)

### Requirement: Note Full-Screen Layout in View and Edit Modes

The system SHALL expand the Editor panel to a comfortable full-screen width when the open item is a NOTE (`category === "note"`), in both VIEW and EDIT mode, for both NEW and EXISTING notes. The conditional width gate SHALL be `category === "note"`; Login and Card items SHALL keep the existing constrained `md:max-w-2xl` panel width. The implementation is a conditional Tailwind class swap (e.g. `md:max-w-2xl` → a wider surface such as `md:max-w-6xl` with lighter padding) and SHALL NOT introduce a router change or a portal. Tabb hiding (per Item-Type Tabs Hidden Inside an Existing Item) and the Delete-only-in-Edit rule (per Delete Button Only in Edit Mode) SHALL remain in effect at the wider width.

(Req coverage: 2.9 — notes fullscreen expand)

#### Scenario: Existing note uses the wide panel in View mode

- GIVEN an existing Note is open in VIEW mode
- WHEN the Editor renders
- THEN the `editor-panel` uses the wide/full-screen panel class (e.g. contains a `max-w-6xl`-equivalent, NOT `max-w-2xl`) because `category === "note"`

#### Scenario: New note uses the wide panel in Edit mode

- GIVEN the user creates a NEW note (`isNew`, `category === "note"`) and is in EDIT mode
- WHEN the Editor renders
- THEN the `editor-panel` uses the wide panel class so the writing surface is comfortable from creation

#### Scenario: Login and Card stay constrained to max-w-2xl

- GIVEN an existing Login (or Card) is open
- WHEN the Editor renders
- THEN the `editor-panel` keeps the existing `md:max-w-2xl` width (the fullscreen gate is `category === "note"` only)

#### Scenario: Tabs and Delete rules preserved at the wider width

- GIVEN an existing Note is open at the wide panel width
- WHEN the Editor renders in VIEW mode
- THEN the `editor-category-tabs` remain hidden (not re-exposed by the wider layout) and the Delete button remains absent in VIEW mode

### Requirement: Scroll-to-Top Button for Notes

The system SHALL render a `ScrollToTopButton` (icon-only, fixed-position) while the Editor is open on a NOTE (coordinate with the Note Full-Screen Layout requirement — both VIEW and EDIT mode), and SHALL NOT render it for Login or Card items. The button SHALL appear only when `window.scrollY > threshold` (recommended threshold > 200px) and SHALL be hidden otherwise. Clicking the button SHALL call `window.scrollTo({ top: 0, behavior: "smooth" })`. The button's z-index SHALL be BELOW the existing idle-warning banner in `App.tsx` (`fixed bottom-0 z-50`) so the banner is never covered (recommended `bottom-4 right-4 z-40`). The button SHALL expose a Spanish `aria-label`.

**Test contract (jsdom cannot observe real scroll):** tests MUST mock `window.scrollY` to drive the show/hide condition and MUST mock `window.scrollTo` to assert the click handler calls it with exactly `{ top: 0, behavior: "smooth" }`. The threshold comparison is asserted against the mocked `scrollY`.

(Req coverage: 2.10 — notes scroll-to-top button)

#### Scenario: Button hidden when scrolled less than the threshold

- GIVEN an existing Note is open in VIEW mode and `window.scrollY` is mocked to 50 (below the >200 threshold)
- WHEN the Editor renders
- THEN the `ScrollToTopButton` is NOT rendered in the DOM

#### Scenario: Button appears after scrolling past the threshold

- GIVEN an existing Note is open and `window.scrollY` is mocked to 400 (above the threshold)
- WHEN a scroll event is dispatched
- THEN the `ScrollToTopButton` is rendered (icon and Spanish `aria-label` present)

#### Scenario: Click calls window.scrollTo with the smooth-top payload

- GIVEN the `ScrollToTopButton` is visible and `window.scrollTo` is mocked
- WHEN the user clicks the button
- THEN `window.scrollTo` is invoked with exactly `{ top: 0, behavior: "smooth" }`

#### Scenario: Button does not render for Login or Card

- GIVEN an existing Login (or Card) is open (any scroll position)
- WHEN the Editor renders
- THEN the `ScrollToTopButton` is NOT rendered (it is note-only)

#### Scenario: Button z-index is below the idle-warning banner

- GIVEN the `ScrollToTopButton` is rendered and the idle-warning banner (`App.tsx` `fixed bottom-0 z-50`) is also rendered
- WHEN both nodes are inspected
- THEN the ScrollToTopButton's computed z-index is strictly less than 50 (e.g. 40) so the banner always sits above it

## MODIFIED Requirements

### Requirement: Per-Row Copy Affordances

The per-row copy affordances introduced for `card` (`number`) and `login` (`password`, `url`) SHALL now render as icon-only buttons from `lucide-react` (see the Icon Affordances delta below and the clipboard-security delta for tooltip/attribution details). The two per-row LOGIN copy buttons SHALL additionally carry native HTML `title` and `aria-label` attributes with Spanish labels `contraseña` and `url` respectively so the icons are visually distinguishable (per the Login Copy Icon Tooltips requirement below). The single per-row CARD copy button ("number") is icon-only and does not need a disambiguating tooltip. Each per-row copy SHALL continue to invoke the existing server-side `copyField(item_id, field_name)` path (decrypt-in-backend, auto-clear per clipboard-security); the list rendering layer MUST NOT hold the decrypted value beyond the copy invocation. The header/footer TEXT `NeonButton`s (List header Import/Settings/Export/Lock) SHALL remain UNCHANGED text buttons.

(Previously: per-row copy rendered as TEXT `"Copiar"`/`"Copiado"` buttons with no visual distinction between password and url. Phase-3 converts them to icons + native tooltip attribution.)

#### Scenario: Per-row login copy rendered as icon with `contraseña` and `url` tooltips

- GIVEN a Login item exists in the list
- WHEN the row renders
- THEN the two per-row copy controls are icon buttons (not text "Copiar")
- AND the password-copy icon carries `title="contraseña"` and a matching Spanish `aria-label`
- AND the url-copy icon carries `title="url"` and a matching Spanish `aria-label`

#### Scenario: Per-row card copy rendered as a single icon

- GIVEN a Card item exists in the list
- WHEN the row renders
- THEN the per-row copy control is an icon button (not text), copies the raw contiguous digits per the existing Raw vs Grouped Card Number Copy Semantics requirement, and auto-clears

#### Scenario: Header text NeonButtons remain unchanged

- GIVEN the List renders
- WHEN the list header (Import / Settings / Export / Lock) renders
- THEN those buttons remain text `NeonButton`s (this requirement does not convert them to icons)

### Requirement: List and Grid View Modes

The view-mode toggle (Lista / Cuadrícula) and the "Nuevo" affordance inside the main list container SHALL now render as icon buttons via `lucide-react` (see the Icon Affordances delta). Their behaviour (persisting `viewMode`, surviving Editor round-trips, etc.) is unchanged. The "Nuevo" icon button SHALL carry a Spanish `aria-label`.

(Previously: the view-mode toggle and "Nuevo" were TEXT buttons in the main list container. Phase-3 converts them to icon buttons while keeping their state/behaviour identical.)

#### Scenario: View-mode toggle renders as an icon button set

- GIVEN the List renders
- WHEN the main list container is inspected
- THEN the Lista/Cuadrícula toggle is rendered as an icon button set (not text) and toggling still persists `viewMode` across Editor round-trips

#### Scenario: "Nuevo" renders as an icon button with Spanish aria-label

- GIVEN the List renders
- WHEN the main list container is inspected
- THEN "Nuevo" is an icon button (not text) carrying a Spanish `aria-label`, and clicking it still opens the Editor for a new item in the currently selected category

## ADDED Requirements (Icon Affordances)

### Requirement: Icon Affordances via lucide-react

The system SHALL add `lucide-react` as a frontend dependency and SHALL introduce an `IconButton` wrapper that renders a `lucide-react` icon with an ALWAYS-Spanish `aria-label`. The icon affordances this requirement covers are: the List main-container view-mode toggle, the "Nuevo" button, the per-row copy buttons (login password/url and card number per Per-Row Copy Affordances above), the per-row show/hide toggle, and the "Generar" trigger on the login password (the "Generar" trigger is Edit-mode-only per the Category-Agnostic View / Edit Mode requirement). The header/footer TEXT `NeonButton`s (List header Import/Settings/Export/Lock; Editor footer Cancel/Save/Editar/Delete) SHALL remain text buttons and MUST NOT be converted to icons. The system MUST NOT introduce any custom SVG icon set or any other icon library; `lucide-react` is the sole icon source.

(Req coverage: 2.1 — icon buttons for main-container actions)

#### Scenario: lucide-react is the sole icon source

- GIVEN the application bundles icon affordances
- WHEN the dependency manifest (`package.json`) is inspected
- THEN `lucide-react` is the single icon library dependency
- AND no `src/icons/*` custom SVG icon set is added for the converted affordances

#### Scenario: IconButton always carries a Spanish aria-label

- GIVEN any icon affordance from this requirement renders
- WHEN the rendered button is inspected
- THEN it carries a non-empty Spanish `aria-label` (never an empty or English-only label)

#### Scenario: Editor footer text buttons remain text

- GIVEN the Editor renders in any mode for any category
- WHEN the footer action row is inspected
- THEN Cancel / Save (Guardar) / Editar / Delete remain text `NeonButton`s (not icon buttons)

## REMOVED Requirements

(None — Phase-3 generalizes and augments item-management behaviour; no existing requirement is fully removed.)