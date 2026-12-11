import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

let clipboardClearedCb: (() => void) | null = null;

vi.mock("../../lib/tauri", () => ({
  onVaultClipboardCleared: vi.fn((cb: () => void) => {
    clipboardClearedCb = cb;
    return Promise.resolve(vi.fn());
  }),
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

import { CopyButton } from "../CopyButton";

describe("CopyButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clipboardClearedCb = null;
  });

  // --- I.3 — REDCopyButton ---

  it("passes title attribute through to the underlying button (AD-09)", () => {
    render(
      <CopyButton
        onCopy={vi.fn()}
        ariaLabel="Copiar contraseña"
        title="contraseña"
      />,
    );
    // IconButton renders the aria-label on the button
    const btn = screen.getByLabelText("Copiar contraseña");
    expect(btn).toHaveAttribute("title", "contraseña");
  });

  it("renders a lucide-react icon inside the button", () => {
    render(<CopyButton onCopy={vi.fn()} />);
    // IconButton renders an <svg> icon from lucide-react
    const btn = screen.getByLabelText("Copiar al portapapeles");
    const svg = btn.querySelector("svg");
    expect(svg).toBeInTheDocument();
    // lucide-react icons carry a stroke-width attribute
    expect(svg).toHaveAttribute("stroke", "currentColor");
  });

  // --- Existing behaviour (adapted for icon-mode) ---

  it("shows Copiado status via aria-label after a successful copy and resets on clipboard-cleared", async () => {
    const onCopy = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<CopyButton onCopy={onCopy} />);

    // Default label is "Copiar al portapapeles" (from strings.copy.aria)
    await waitFor(() =>
      expect(screen.getByLabelText("Copiar al portapapeles")).toBeInTheDocument(),
    );
    await user.click(screen.getByLabelText("Copiar al portapapeles"));

    // After copy, the aria-label becomes "Copiado"
    await waitFor(() =>
      expect(screen.getByLabelText("Copiado")).toBeInTheDocument(),
    );
    expect(onCopy).toHaveBeenCalledTimes(1);

    // Simulate the backend auto-clear event.
    expect(clipboardClearedCb).not.toBeNull();
    act(() => clipboardClearedCb!());
    await waitFor(() =>
      expect(screen.getByLabelText("Copiar al portapapeles")).toBeInTheDocument(),
    );
  });

  it("shows Error via aria-label when the copy action rejects", async () => {
    const onCopy = vi.fn().mockRejectedValue(new Error("clipboard busy"));
    const user = userEvent.setup();
    render(<CopyButton onCopy={onCopy} />);

    await waitFor(() =>
      expect(screen.getByLabelText("Copiar al portapapeles")).toBeInTheDocument(),
    );
    await user.click(screen.getByLabelText("Copiar al portapapeles"));

    await waitFor(() =>
      expect(screen.getByLabelText("Error")).toBeInTheDocument(),
    );
  });

  // --- ui-polish-themes T1 (S5) ---

  it("shows a visible 'Copiado' tooltip for a few seconds after copying (S5)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const onCopy = vi.fn().mockResolvedValue(undefined);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<CopyButton onCopy={onCopy} />);

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      await user.click(screen.getByLabelText("Copiar al portapapeles"));

      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copiado"));

      act(() => {
        vi.advanceTimersByTime(2100);
      });
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not show the tooltip when the copy fails", async () => {
    const onCopy = vi.fn().mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    render(<CopyButton onCopy={onCopy} />);
    await user.click(screen.getByLabelText("Copiar al portapapeles"));
    await waitFor(() => expect(screen.getByLabelText("Error")).toBeInTheDocument());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("renders a custom icon when provided", () => {
    render(<CopyButton onCopy={vi.fn()} icon={<svg data-testid="custom-icon" />} />);
    expect(screen.getByTestId("custom-icon")).toBeInTheDocument();
  });

  it("uses the provided aria-label", async () => {
    render(<CopyButton onCopy={vi.fn()} ariaLabel="Copiar usuario" />);
    expect(screen.getByLabelText("Copiar usuario")).toBeInTheDocument();
  });
});
