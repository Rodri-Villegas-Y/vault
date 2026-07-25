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
