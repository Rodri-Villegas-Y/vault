import { CopyButton } from "./CopyButton";

export type NoteLineKind = "blank" | "comment" | "executable";

export interface NoteViewerProps {
  content: string;
  /**
   * Copy action for one executable line, or for a whole `<!` … `!>` block
   * (then `text` holds every block line joined by "\n" and `lineNumber` is
   * the first block line).
   */
  onCopyLine: (text: string, lineNumber: number) => Promise<void> | void;
}

/** A single note line, or a multi-line copy block delimited by `<!` and `!>`. */
export type NoteSegment =
  | { type: "line"; index: number; text: string }
  | { type: "block"; index: number; lines: string[] };

export const BLOCK_OPEN = "<!";
export const BLOCK_CLOSE = "!>";

export function classifyLine(line: string): NoteLineKind {
  const trimmed = line.trimStart();
  if (trimmed.length === 0) return "blank";
  if (trimmed.startsWith("//") || trimmed.startsWith("#")) return "comment";
  return "executable";
}

/**
 * Split note content into lines and copy blocks. A block starts at a line
 * that is exactly `<!` and ends at the next line that is exactly `!>`
 * (surrounding whitespace ignored); the markers themselves are not shown.
 * An unclosed `<!` is rendered as ordinary lines.
 */
export function parseNoteSegments(content: string): NoteSegment[] {
  const lines = content.split("\n");
  const segments: NoteSegment[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() === BLOCK_OPEN) {
      let end = i + 1;
      while (end < lines.length && lines[end].trim() !== BLOCK_CLOSE) end++;
      if (end < lines.length) {
        segments.push({ type: "block", index: i + 1, lines: lines.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    segments.push({ type: "line", index: i, text: lines[i] });
    i++;
  }
  return segments;
}

export function NoteViewer({ content, onCopyLine }: NoteViewerProps) {
  const segments = parseNoteSegments(content);

  return (
    <div className="space-y-0 font-mono" aria-label="Note read-only view">
      {segments.map((segment) =>
        segment.type === "block" ? (
          <NoteBlock
            key={`block-${segment.index}`}
            segment={segment}
            onCopyLine={onCopyLine}
          />
        ) : (
          <NoteLine
            key={`${segment.index}-${segment.text}`}
            index={segment.index}
            line={segment.text}
            onCopyLine={onCopyLine}
          />
        ),
      )}
    </div>
  );
}

function NoteLine({
  index,
  line,
  onCopyLine,
}: {
  index: number;
  line: string;
  onCopyLine: NoteViewerProps["onCopyLine"];
}) {
  const kind = classifyLine(line);
  const lineNumber = index + 1;

  return (
    <div
      data-testid={`note-line-${index}`}
      data-line-kind={kind}
      className={lineClassName(kind)}
    >
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
        {kind === "blank" ? "\u00a0" : line}
      </span>
      {kind === "executable" ? (
        <CopyButton
          ariaLabel={`Copiar línea ${lineNumber}`}
          onCopy={() => onCopyLine(line, lineNumber)}
        />
      ) : null}
    </div>
  );
}

function NoteBlock({
  segment,
  onCopyLine,
}: {
  segment: Extract<NoteSegment, { type: "block" }>;
  onCopyLine: NoteViewerProps["onCopyLine"];
}) {
  const firstLine = segment.index + 1;
  const lastLine = segment.index + Math.max(segment.lines.length, 1);
  const range = `${firstLine}-${lastLine}`;
  const text = segment.lines.join("\n");

  return (
    <div
      data-testid={`note-block-${segment.index}`}
      className="my-1 flex items-start gap-2 rounded-sm px-2 py-0.5 text-sm"
    >
      {/* Display-only box styled like a textarea: no focus, caret or text
          selection, so it never looks editable. Copy goes through the button. */}
      <pre
        aria-label={`Bloque de líneas ${range}`}
        className="m-0 min-h-[1.75rem] min-w-0 flex-1 cursor-default select-none overflow-x-auto whitespace-pre border border-cyber-neon/30 bg-cyber-bg/80 px-2 py-1 font-mono text-sm text-cyber-neon/90"
      >
        {text}
      </pre>
      <CopyButton
        ariaLabel={`Copiar bloque de líneas ${range}`}
        onCopy={() => onCopyLine(text, firstLine)}
      />
    </div>
  );
}

function lineClassName(kind: NoteLineKind): string {
  // Compact layout for the note read mode: rows are slightly shorter than the
  // default form-field rows so long notes don't waste vertical space. Note
  // layout keeps flex-1 min-w-0 on the text span and the inline CopyButton
  // so the inline copy behaviour is preserved.
  const base = "flex min-h-6 items-center gap-2 rounded-sm px-2 py-0.5 text-sm";
  if (kind === "blank") return `${base} text-cyber-neon/30`;
  if (kind === "comment") return `${base} text-cyber-purple/60`;
  return `${base} text-cyber-neon/90 hover:bg-cyber-panel/60 hover:shadow-[0_0_8px_rgb(var(--c-neon)/0.15)]`;
}

export default NoteViewer;
