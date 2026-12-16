# note-viewer Specification

## Purpose

Read-only rendering of Secure Note items with an explicit edit/read toggle and per-line copy affordances that classify comment (`//`, `#`) vs executable lines.

## Requirements

### Requirement: Read-Only Default

The system SHALL render existing Secure Note items in a READ-ONLY `NoteViewer` component by default when the user opens them from the list. The system SHALL open NEW Secure Notes directly in EDIT mode. In READ mode the system MUST NOT render editable input controls for the note `content`; it SHALL render the content as static, line-segmented display.

#### Scenario: Existing note opens read-only

- GIVEN an existing Secure Note exists and the session is unlocked
- WHEN the user opens it from the list
- THEN the NoteViewer renders in READ mode with no editable content controls
- AND an "Editar" action is visible

#### Scenario: New note opens in edit mode

- GIVEN the user is creating a new Secure Note
- WHEN the editor screen mounts for the new item
- THEN it opens directly in EDIT mode with editable fields and a "Guardar" action

### Requirement: Editar / Guardar Toggle

The system SHALL render an "Editar" action while in READ mode and a "Guardar" action while in EDIT mode. The system SHALL render a "Volver"/Cancel action in EDIT mode that returns to READ mode WITHOUT saving pending edits. Pressing "Editar" transitions READ->EDIT and focuses the first editable field. Pressing "Guardar" persists the edits and transitions EDIT->READ. The system MUST NOT render both "Editar" and "Guardar" simultaneously for the same note.

#### Scenario: Editar enters edit mode

- GIVEN an existing note is open in READ mode
- WHEN the user clicks "Editar"
- THEN the view transitions to EDIT mode, "Guardar" replaces "Editar", and the content field becomes editable

#### Scenario: Guardar persists and returns to read mode

- GIVEN the note is in EDIT mode with unsaved changes
- WHEN the user clicks "Guardar"
- THEN the changes are persisted and the view transitions back to READ mode showing the updated content

#### Scenario: Cancel returns to read mode without saving

- GIVEN the note is in EDIT mode with unsaved changes
- WHEN the user clicks "Volver"/Cancel
- THEN the view returns to READ mode showing the previously persisted content and discards the pending edits

### Requirement: Per-Line Copy with Comment Classification

The system SHALL split the note `content` by `\n` and render each line as a discrete row. The system SHALL classify each line strictly by prefix (after trimming leading whitespace): a line starting with `//` or `#` is a COMMENT and SHALL be visually marked as non-copyable with NO per-line copy control; every other non-blank line is EXECUTABLE and SHALL present a per-line copy control that copies the full line (except inline comment labels and delimiters) to the clipboard (with auto-clear per clipboard-security). The system MUST NOT treat `;` or `--` as comment markers. Blank lines SHALL be rendered as spacers with no copy control. The per-line classification is rule-based only — no markdown or language-server dependency.

#### Scenario: Executable line presents copy control

- GIVEN a note line reads `docker compose up -d`
- WHEN the NoteViewer renders it
- THEN the line shows a per-line copy control that copies the full line and auto-clears

#### Scenario: Double-slash comment is non-copyable

- GIVEN a note line reads `// setup: pull image first`
- WHEN the NoteViewer renders it
- THEN the line is visually marked as a comment and shows NO copy control

#### Scenario: Hash comment is non-copyable

- GIVEN a note line reads `# env vars`
- WHEN the NoteViewer renders it
- THEN the line is visually marked as a comment and shows NO copy control

#### Scenario: Semicolon and SQL-dash are treated as executable

- GIVEN note lines read `key=value;` and `SELECT 1 -- trailing`
- WHEN the NoteViewer classifies them
- THEN both lines present per-line copy controls (they are NOT comments in this product)

#### Scenario: Blank line is a spacer

- GIVEN a blank line appears between two executable lines
- WHEN the NoteViewer renders it
- THEN it renders as a spacer row with NO copy control

### Requirement: Read-Only Viewer Edit Path Consistency

The READ-mode `NoteViewer` and the EDIT-mode `textarea` SHALL operate on the same underlying note `content`; switching modes MUST NOT alter or reformat the stored text. For lines without inline markers, per-line copy from READ mode SHALL copy the exact stored bytes of that line, including any leading/trailing whitespace the user authored (the classification trims only for prefix-matching, not for the copied payload).

#### Scenario: Edit round-trip preserves content

- GIVEN a note contains `// x\ndocker compose up -d\n\n# y`
- WHEN the user toggles READ->EDIT->Cancel->READ
- THEN the rendered content is byte-identical to the originally stored text

## Scope Boundaries (Non-Goals)

- Comment classification is limited to `//` and `#` prefixes; `;`, `--`, and language-specific markers are OUT OF SCOPE.
- No syntax highlighting, no markdown rendering, no autocomplete — the viewer is plain-text with comment marking only.

### Requirement: Inline labels and secrets

`<# label #>` SHALL display a non-copyable inline label. `<$ secret $>` SHALL
mask its trimmed value with a fixed ten-character mask by default and expose an
accessible per-line eye toggle. Copy SHALL omit labels and delimiters and trim
marker padding, but copy the actual secret even while hidden. Inline markers
also apply inside copy blocks; each block has one reveal toggle. Unclosed
inline markers are literal text. Rendering MUST NOT mutate stored content.

### Requirement: Selectable copy blocks

`<!` and `!>` on separate lines SHALL delimit a read-only block that supports
native text selection and a single whole-block copy button. No editing is enabled.
