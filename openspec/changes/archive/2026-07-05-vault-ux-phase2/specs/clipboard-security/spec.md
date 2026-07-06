# Delta for clipboard-security

## ADDED Requirements

### Requirement: Per-Row List Copy Coverage

The per-row copy affordances introduced by item-management (card `number`, login `password` and `url`) SHALL be covered by the Copy with Auto-Clear and Coverage of All Sensitive Fields requirements. Each per-row copy SHALL place the decrypted value on the clipboard and SHALL auto-clear after the configured 10–30 second timeout. The per-row path SHALL reuse the existing server-side decrypt-then-copy `copyField` flow; the list rendering layer MUST NOT hold the decrypted value beyond the copy invocation.

(Req coverage: 3.1, 4.1 clipboard coverage of new per-row copy paths)

#### Scenario: Per-row card copy auto-clears

- GIVEN the user copies a card number from a list row
- WHEN the configured auto-clear timeout elapses
- THEN the clipboard value is cleared

#### Scenario: Per-row login password and url auto-clear

- GIVEN the user copies a login password and (later) a login url from list rows
- WHEN the auto-clear timeout elapses after each copy
- THEN each copied value is cleared from the clipboard in turn

### Requirement: Per-Line Note Copy with Comment Classification

The system SHALL render a NoteViewer (see note-viewer spec) that copies individual lines of a secure note to the clipboard. The system SHALL classify each line: a line whose trimmed content starts with `//` or `#` is a COMMENT (non-copyable, visually marked); every other non-blank line is EXECUTABLE/copyable and SHALL present a per-line copy control. The classification prefixes are STRICTLY `//` and `#`; the system MUST NOT treat `;` or `--` as comment markers. Each per-line copy SHALL auto-clear after the configured timeout per the Copy with Auto-Clear requirement.

(Req coverage: 2.3 per-line copy + comment classification)

#### Scenario: Executable line copied and auto-cleared

- GIVEN a note line reads `docker compose up -d`
- WHEN the user clicks that line's per-line copy control
- THEN the full line is placed on the clipboard and auto-cleared after the configured timeout

#### Scenario: Comment line is non-copyable

- GIVEN a note line reads `// this is a comment`
- WHEN the NoteViewer renders
- THEN the line is visually marked as a comment and presents NO per-line copy control

#### Scenario: Hash-prefix comment classified

- GIVEN a note line reads `# shell comment`
- WHEN the NoteViewer renders
- THEN the line is treated as a comment (non-copyable) and is visually marked

#### Scenario: Semicolon and SQL-dash are NOT comments

- GIVEN note lines read `key=value;` and `SELECT 1 -- comment`
- WHEN the NoteViewer classifies them
- THEN both lines are treated as EXECUTABLE/copyable (the `;` and `--` prefixes/occurrences do NOT trigger comment classification)

### Requirement: Raw vs Grouped Card Number Copy Semantics

The system SHALL copy the RAW contiguous card-number digits (no grouping spaces) to the clipboard from every copy affordance, whether the source surface displays the number grouped (4-by-4 read view / list row) or raw (editor). The clipboard value MUST be the contiguous digits only; visual grouping MUST NOT bleed into the copied value.

(Req coverage: 3.2 raw-vs-grouped copy semantics)

#### Scenario: Copy from grouped read view yields raw digits

- GIVEN a read view displays `4111 1111 1111 1111`
- WHEN the user triggers copy from that view
- THEN the clipboard receives `4111111111111111` (no spaces) and auto-clears

#### Scenario: Copy from list row yields raw digits

- GIVEN a list row's per-row copy is invoked for a card number
- WHEN the copy resolves
- THEN the clipboard receives the contiguous raw digits, regardless of any grouping shown in the row