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
});
