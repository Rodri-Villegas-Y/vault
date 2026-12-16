import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../lib/tauri", () => ({
  onVaultClipboardCleared: vi.fn(() => Promise.resolve(vi.fn())),
  VAULT_EVENTS: {
    locked: "vault://locked",
    idling: "vault://idling",
    clipboardCleared: "vault://clipboard-cleared",
  },
}));

vi.mock("../../store/session", () => ({
  useSessionStore: vi.fn((selector: (s: unknown) => unknown) =>
    selector({ config: { clipboard_clear_secs: 20 } }),
  ),
}));

import { NoteViewer } from "../NoteViewer";

describe("NoteViewer", () => {
  it("renders // x with no copy button and docker compose up -d with a copy button", () => {
    render(<NoteViewer content={"// x\ndocker compose up -d"} onCopyLine={vi.fn()} />);

    const commentRow = screen.getByTestId("note-line-0");
    expect(within(commentRow).getByText("// x")).toBeInTheDocument();
    expect(within(commentRow).queryByRole("button", { name: /copiar/i })).not.toBeInTheDocument();

    const commandRow = screen.getByTestId("note-line-1");
    expect(within(commandRow).getByText("docker compose up -d")).toBeInTheDocument();
    expect(
      within(commandRow).getByRole("button", { name: "Copiar línea 2" }),
    ).toBeInTheDocument();
  });

  it("renders blank rows as spacers and treats semicolon and SQL dash lines as copyable", async () => {
    const user = userEvent.setup();
    const onCopyLine = vi.fn().mockResolvedValue(undefined);

    render(<NoteViewer content={"key=value;\n\nSELECT 1 -- trailing\n# comment"} onCopyLine={onCopyLine} />);

    expect(screen.getByTestId("note-line-1")).toHaveAttribute("data-line-kind", "blank");
    expect(within(screen.getByTestId("note-line-1")).queryByRole("button")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copiar línea 1" }));
    await user.click(screen.getByRole("button", { name: "Copiar línea 3" }));

    expect(onCopyLine).toHaveBeenCalledWith("key=value;", 1);
    expect(onCopyLine).toHaveBeenCalledWith("SELECT 1 -- trailing", 3);
    expect(within(screen.getByTestId("note-line-3")).queryByRole("button")).not.toBeInTheDocument();
  });

  // --- ui-polish-themes T4 (S6) ---

  const blockNote = [
    "<!",
    'docker compose build --build-arg NODE_OPTIONS="--max-old-space-size=8192" web',
    "docker rm -f {container_name}",
    "!>",
    "npm test",
  ].join("\n");

  it("renders lines between <! and !> as one textarea-like block without the markers (S6)", () => {
    render(<NoteViewer content={blockNote} onCopyLine={vi.fn()} />);

    const block = screen.getByLabelText("Bloque de líneas 2-3");
    expect(block.textContent).toBe(
      'docker compose build --build-arg NODE_OPTIONS="--max-old-space-size=8192" web\ndocker rm -f {container_name}',
    );
    expect(screen.queryByText("<!")).not.toBeInTheDocument();
    expect(screen.queryByText("!>")).not.toBeInTheDocument();
    // Lines inside the block get no per-line copy button.
    expect(screen.queryByRole("button", { name: "Copiar línea 2" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar línea 3" })).not.toBeInTheDocument();
    // Lines after the block keep their original line number.
    expect(screen.getByRole("button", { name: "Copiar línea 5" })).toBeInTheDocument();
  });

  it("block is read-only display: not editable but selectable (S6, L7)", () => {
    render(<NoteViewer content={blockNote} onCopyLine={vi.fn()} />);

    const block = screen.getByLabelText("Bloque de líneas 2-3");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(block.tagName).toBe("PRE");
    expect(block).not.toHaveAttribute("tabindex");
    expect(block).not.toHaveAttribute("contenteditable");
    expect(block).toHaveClass("select-text", "cursor-text");
  });

  it("copies every line of the block at once with a single button (S6)", async () => {
    const user = userEvent.setup();
    const onCopyLine = vi.fn().mockResolvedValue(undefined);
    render(<NoteViewer content={blockNote} onCopyLine={onCopyLine} />);

    await user.click(screen.getByRole("button", { name: "Copiar bloque de líneas 2-3" }));

    expect(onCopyLine).toHaveBeenCalledTimes(1);
    expect(onCopyLine).toHaveBeenCalledWith(
      'docker compose build --build-arg NODE_OPTIONS="--max-old-space-size=8192" web\ndocker rm -f {container_name}',
      2,
    );
  });

  it("treats an unclosed <! as ordinary lines", () => {
    render(<NoteViewer content={"<!\nls -la"} onCopyLine={vi.fn()} />);
    expect(screen.queryByLabelText(/Bloque de líneas/)).not.toBeInTheDocument();
    expect(screen.getByText("<!")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copiar línea 2" })).toBeInTheDocument();
  });

  it("accepts markers surrounded by whitespace", () => {
    render(<NoteViewer content={"  <!  \necho a\n  !>"} onCopyLine={vi.fn()} />);
    expect(screen.getByLabelText("Bloque de líneas 2-2").textContent).toBe("echo a");
  });

  it("uses compact classes suitable for note read mode (tighter spacing)", () => {
    render(<NoteViewer content={"npm test"} onCopyLine={vi.fn()} />);

    const root = screen.getByLabelText("Note read-only view");
    // space-y-0 keeps the lines visually tight to the wrapper gap-2 (vs the
    // previous space-y-1 / gap-4 combo which was roomy enough to require
    // scrolling even for short notes).
    expect(root.className).toContain("space-y-0");

    const line = screen.getByTestId("note-line-0");
    expect(line.className).toContain("min-h-6");
    expect(line.className).toContain("gap-2");
    expect(line.className).toContain("px-2");
    expect(line.className).toContain("py-0.5");
    // Negative assertions to lock against accidental re-growth.
    expect(line.className).not.toContain("min-h-7");
    expect(line.className).not.toContain("gap-3");
    expect(line.className).not.toContain("py-1");

    // flex-1 min-w-0 on the text span is preserved so the inline CopyButton
    // still sits on the right when the line is very long.
    const text = line.querySelector("span");
    expect(text).not.toBeNull();
    expect(text!.className).toContain("flex-1");
    expect(text!.className).toContain("min-w-0");
  });
});


describe("note inline syntax", () => {
  it.each([
    ["<$ dmhsur.2023 $>", "dmhsur.2023", ""],
    ["<# user: #> rvillegas", "rvillegas", "user:"],
    ["<# pass: #> <$ hola123 $>", "hola123", "pass:"],
  ])("renders and copies %s", async (content, payload, label) => {
    const onCopyLine = vi.fn();
    render(<NoteViewer content={content} onCopyLine={onCopyLine} />);
    if (label) expect(screen.getByText(label)).toBeInTheDocument();
    if (content.includes("<$")) {
      expect(screen.queryByText(payload)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Mostrar contraseña de línea 1" }));
      expect(screen.getByText(payload)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Ocultar contraseña de línea 1" }));
      expect(screen.queryByText(payload)).not.toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole("button", { name: "Copiar línea 1" }));
    expect(onCopyLine).toHaveBeenCalledTimes(1);
    expect(onCopyLine).toHaveBeenCalledWith(payload, 1);
  });
});
