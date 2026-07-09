import { CopyButton } from "./CopyButton";

export type NoteLineKind = "blank" | "comment" | "executable";

export interface NoteViewerProps {
  content: string;
  onCopyLine: (line: string, lineNumber: number) => Promise<void> | void;
}

export function classifyLine(line: string): NoteLineKind {
  const trimmed = line.trimStart();
  if (trimmed.length === 0) return "blank";
  if (trimmed.startsWith("//") || trimmed.startsWith("#")) return "comment";
  return "executable";
}

export function NoteViewer({ content, onCopyLine }: NoteViewerProps) {
  const lines = content.split("\n");

  return (
    <div className="space-y-1 font-mono" aria-label="Note read-only view">
      {lines.map((line, index) => {
        const kind = classifyLine(line);
        const lineNumber = index + 1;

        return (
          <div
            key={`${index}-${line}`}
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
      })}
    </div>
  );
}

function lineClassName(kind: NoteLineKind): string {
  const base = "flex min-h-7 items-center gap-3 rounded-sm px-2 py-1 text-sm";
  if (kind === "blank") return `${base} text-cyber-neon/30`;
  if (kind === "comment") return `${base} text-cyber-purple/60`;
  return `${base} text-cyber-neon/90 hover:bg-cyber-panel/60 hover:shadow-[0_0_8px_rgba(0,255,_255,0.15)]`;
}

export default NoteViewer;
