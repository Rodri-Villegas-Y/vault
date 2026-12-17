import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const win = vi.hoisted(() => ({
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win }));

import { TitleBar } from "../TitleBar";

type TauriWindow = Window & { __TAURI_INTERNALS__?: unknown };

describe("TitleBar (themed window frame)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.documentElement.style.removeProperty("--titlebar-h");
  });
  afterEach(() => {
    delete (window as TauriWindow).__TAURI_INTERNALS__;
  });

  it("renders nothing outside the Tauri desktop window", () => {
    const { container } = render(<TitleBar />);
    expect(container).toBeEmptyDOMElement();
    expect(document.documentElement.style.getPropertyValue("--titlebar-h")).toBe("");
  });

  it("draws a draggable bar with working window controls inside Tauri", async () => {
    (window as TauriWindow).__TAURI_INTERNALS__ = {};
    const user = userEvent.setup();
    const { unmount } = render(<TitleBar />);

    expect(screen.getByText("Vault").closest("[data-tauri-drag-region]")).not.toBeNull();
    expect(document.documentElement.style.getPropertyValue("--titlebar-h")).toBe("2rem");

    await user.click(screen.getByRole("button", { name: "Minimizar" }));
    await user.click(screen.getByRole("button", { name: "Maximizar" }));
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(win.minimize).toHaveBeenCalledTimes(1);
    expect(win.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(win.close).toHaveBeenCalledTimes(1);

    unmount();
    expect(document.documentElement.style.getPropertyValue("--titlebar-h")).toBe("");
  });
});
