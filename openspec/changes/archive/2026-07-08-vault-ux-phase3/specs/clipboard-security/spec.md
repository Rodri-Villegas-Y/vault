# Delta for clipboard-security

## ADDED Requirements

### Requirement: Login Copy Icon Tooltips (Native title + aria-label)

The two per-row LOGIN copy affordances (one for `password`, one for `url`) SHALL be rendered as icon buttons (per the item-management Icon Affordances requirement) AND SHALL carry a native HTML `title` attribute plus an `aria-label` SSR/AT fallback so a sighted user can distinguish the two visually identical icons. The system SHALL use the Spanish labels `contraseña` (for the password copy) and `url` (for the url copy). The system MUST NOT introduce any custom Tooltip component and MUST NOT add any tooltip library; the NATIVE `title` attribute is the sole tooltip mechanism.

**Test contract (jsdom cannot observe visual hover):** tests MUST assert on the `title` attribute (and / or `aria-label`) of the copy button rather than any visual hover state. The assertion is `expect(button).toHaveAttribute("title", "contraseña")` / `"url"`.

(Req coverage: 2.7 — login copy icons tooltip distinguish password vs url)

#### Scenario: Password-copy icon carries the `contraseña` tooltip

- GIVEN a Login item renders in the list (or in the Editor login VIEW-mode read-only surface)
- WHEN the password-copy icon button is inspected
- THEN it has `title="contraseña"` and an `aria-label` whose text is Spanish and indicates a password copy

#### Scenario: Url-copy icon carries the `url` tooltip

- GIVEN a Login item renders in the list (or login VIEW-mode read-only surface)
- WHEN the url-copy icon button is inspected
- THEN it has `title="url"` and a Spanish `aria-label` indicating a url copy

#### Scenario: No custom tooltip library or component is introduced

- GIVEN the application source is inspected for the tooltip feature
- WHEN dependency manifests and components are enumerated
- THEN there is NO `Tooltip` component, NO Radix Tooltip dep, and no other tooltip library — only native `title` attributes provide the tooltip

### Requirement: Login / Card View-Mode Copy Mirrors NoteViewer Pattern

When a Login or Card is open in VIEW mode (per the item-management Category-Agnostic View / Edit Mode requirement), every copyable field (login password, login url, card number, card CVV) SHALL present a CopyButton affordance using the same copyable read-only pattern as the notes `NoteViewer` (icon copy, server-side decrypt-then-copy via `copyField`, auto-clear). The VIEW-mode copy paths SHALL be fully covered by the existing Copy with Auto-Clear and Coverage of All Sensitive Fields requirements. Auto-clear (the configured 10–30 second timeout) and Clear on Session Lock SHALL apply symmetrically to these VIEW-mode copies exactly as they apply to the per-row list copies.

(Req coverage: 2.6 side-effect — login/card view-mode copyable fields)

#### Scenario: Login view-mode password and url copy auto-clear

- GIVEN an existing Login is open in VIEW mode
- WHEN the user copies the password and (separately) the url via the VIEW-mode CopyButton affordances
- THEN each value is placed on the clipboard via `copyField` and each auto-clears after the configured timeout

#### Scenario: Card view-mode number and CVV copy auto-clear

- GIVEN an existing Card is open in VIEW mode
- WHEN the user copies the grouped-display card number and (separately) the masked CVV via VIEW-mode CopyButtons
- THEN the clipboard receives the RAW contiguous digits for the number (per Raw vs Grouped Card Number Copy Semantics) and the raw CVV respectively, and each auto-clears

#### Scenario: View-mode copy path is not distinct from list copy at the clipboard layer

- GIVEN the user copies a login password from the VIEW-mode Editor surface and earlier copies the same password from the list row
- WHEN each copy resolves
- THEN both invocations go through the same `copyField(item.id, "password")` server-side path and both auto-clear identically — there is no separate VIEW-mode copy code path that bypasses auto-clear

## MODIFIED Requirements

### Requirement: Per-Row List Copy Coverage

The per-row copy affordances (card `number`, login `password` and `url`) SHALL be covered by the Copy with Auto-Clear and Coverage of All Sensitive Fields requirements. Each per-row copy SHALL place the decrypted value on the clipboard and SHALL auto-clear after the configured 10–30 second timeout. The per-row path SHALL reuse the existing server-side decrypt-then-copy `copyField` flow; the list rendering layer MUST NOT hold the decrypted value beyond the copy invocation. **Phase-3 renders those affordances as ICON buttons (per item-management Icon Affordances) with the LOGIN copy pair additionally carrying native `title`/`aria-label` disambiguation (per the Login Copy Icon Tooltips requirement above).** The Copy with Auto-Clear behaviour surrounding these affordances is unchanged.

(Previously: per-row copy rendered as TEXT "Copiar"/"Copiado" buttons with `ariaLabel` only and no visual tooltip. Phase-3 converts to icons + native `title` attribution.)

#### Scenario: Per-row card copy icon auto-clears

- GIVEN the user copies a card number from a list row via the icon affordance
- WHEN the configured auto-clear timeout elapses
- THEN the clipboard value is cleared

#### Scenario: Per-row login password and url icon copies auto-clear

- GIVEN the user copies a login password and (later) a login url from list rows via the icon affordances (one bearing `title="contraseña"`, the other `title="url"`)
- WHEN the auto-clear timeout elapses after each copy
- THEN each copied value is cleared from the clipboard in turn

## REMOVED Requirements

(None.)