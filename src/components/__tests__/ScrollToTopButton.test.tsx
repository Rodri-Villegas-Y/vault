import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ScrollToTopButton } from "../ScrollToTopButton";

describe("ScrollToTopButton", () => {
  beforeEach(() => {
    // Default scroll position at top
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 0,
    });
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Hidden when scrollY ≤ threshold (default 200)
  it("is hidden when scrollY is below threshold", () => {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 50,
    });
    render(<ScrollToTopButton />);
    expect(screen.queryByLabelText("Volver arriba")).not.toBeInTheDocument();
  });

  // Visible when scrollY > threshold
  it("appears when scrollY exceeds threshold", () => {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 400,
    });
    render(<ScrollToTopButton />);
    // Trigger scroll event
    window.dispatchEvent(new Event("scroll"));

    expect(screen.getByLabelText("Volver arriba")).toBeInTheDocument();
    expect(screen.getByTitle("Volver arriba")).toBeInTheDocument();
  });

  // Click calls window.scrollTo({ top: 0, behavior: "smooth" })
  it("calls window.scrollTo on click", async () => {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 400,
    });
    const user = userEvent.setup();
    render(<ScrollToTopButton />);
    window.dispatchEvent(new Event("scroll"));

    const button = screen.getByLabelText("Volver arriba");
    await user.click(button);

    expect(window.scrollTo).toHaveBeenCalledWith({
      top: 0,
      behavior: "smooth",
    });
  });

  // H+J.8 — REDZIndex: z-40 is below ConfirmDialog z-50
  it("z-40 is below ConfirmDialog z-50 (z-index consistency)", async () => {
    // Import ConfirmDialog and render both in a modal-like scenario
    const { ConfirmDialog } = await import("../ConfirmDialog");
    const { useState } = await import("react");

    function TestHarness() {
      const [showDialog, setShowDialog] = useState(false);
      return (
        <div>
          <button onClick={() => setShowDialog(true)}>Open dialog</button>
          {showDialog && (
            <ConfirmDialog
              title="Delete"
              message="Sure?"
              confirmLabel="Yes"
              cancelLabel="No"
              onConfirm={() => {}}
              onCancel={() => setShowDialog(false)}
            />
          )}
          {/* Simulate ScrollToTopButton visible */}
          <ScrollToTopButton />
        </div>
      );
    }

    // Set scrollY high so ScrollToTopButton is visible
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 400,
    });

    const user = userEvent.setup();
    render(<TestHarness />);
    window.dispatchEvent(new Event("scroll"));

    // Scroll button should be visible
    expect(screen.getByLabelText("Volver arriba")).toBeInTheDocument();

    // Open dialog
    await user.click(screen.getByText("Open dialog"));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());

    // Verify class ordering: dialog has z-50, button has z-40
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("z-50");
    expect(screen.getByLabelText("Volver arriba").className).toContain("z-40");
  });

  // z-40 class present
  it("has z-40 class", () => {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 400,
    });
    render(<ScrollToTopButton />);
    window.dispatchEvent(new Event("scroll"));

    const button = screen.getByLabelText("Volver arriba");
    expect(button.className).toContain("z-40");
  });

  // --- I.8 — REDScrollRefactor: ScrollToTopButton renders via IconButton ---

  it("renders via IconButton (not plain button)", () => {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 400,
    });
    render(<ScrollToTopButton />);
    window.dispatchEvent(new Event("scroll"));

    const btn = screen.getByLabelText("Volver arriba");
    // Should have an SVG icon (IconButton renders lucide-react icon)
    const svg = btn.querySelector("svg");
    expect(svg).toBeInTheDocument();
    // Should have lucide-react icon attributes
    expect(svg).toHaveAttribute("stroke", "currentColor");
    // Should have aria-label and title from strings.notes.scrollToTop
    expect(btn).toHaveAttribute("title", "Volver arriba");
    // Should NOT be a plain text button (no inner text content)
    expect(btn.textContent).toBe("");
  });
});