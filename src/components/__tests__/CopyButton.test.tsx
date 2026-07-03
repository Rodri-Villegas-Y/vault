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

  it("shows Copiado after a successful copy and resets on clipboard-cleared", async () => {
    const onCopy = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<CopyButton onCopy={onCopy} />);

    await waitFor(() =>
      expect(screen.getByText("Copiar")).toBeInTheDocument(),
    );
    await user.click(screen.getByText("Copiar"));

    await waitFor(() =>
      expect(screen.getByText("Copiado")).toBeInTheDocument(),
    );
    expect(onCopy).toHaveBeenCalledTimes(1);

    // Simulate the backend auto-clear event.
    expect(clipboardClearedCb).not.toBeNull();
    act(() => clipboardClearedCb!());
    await waitFor(() =>
      expect(screen.getByText("Copiar")).toBeInTheDocument(),
    );
  });

  it("shows Error when the copy action rejects", async () => {
    const onCopy = vi.fn().mockRejectedValue(new Error("clipboard busy"));
    const user = userEvent.setup();
    render(<CopyButton onCopy={onCopy} />);

    await waitFor(() =>
      expect(screen.getByText("Copiar")).toBeInTheDocument(),
    );
    await user.click(screen.getByText("Copiar"));

    await waitFor(() =>
      expect(screen.getByText("Error")).toBeInTheDocument(),
    );
  });

  it("uses the provided aria-label", async () => {
    render(<CopyButton onCopy={vi.fn()} ariaLabel="Copiar usuario" />);
    expect(screen.getByLabelText("Copiar usuario")).toBeInTheDocument();
  });
});
