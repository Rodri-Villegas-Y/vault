import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_APPEARANCE, useAppearanceStore } from "../../store/appearance";
import { MatrixRain } from "../MatrixRain";

// jsdom has no 2D canvas: stub a context so the drawing code actually runs.
function stubCanvas() {
  const ctx = { fillRect: vi.fn(), fillText: vi.fn(), fillStyle: "", font: "" };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  return ctx;
}

// Manual requestAnimationFrame: frames run only when the test asks.
function stubAnimationFrames() {
  let callbacks = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    callbacks.set(nextId, cb);
    return nextId++;
  });
  const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    callbacks.delete(id);
  });
  const runFrame = (now: number) => {
    const pending = callbacks;
    callbacks = new Map();
    pending.forEach((cb) => cb(now));
  };
  return { runFrame, cancel, pending: () => callbacks.size };
}

function stubReducedMotion(matches: boolean) {
  const mql = { matches, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  window.matchMedia = vi.fn().mockReturnValue(mql) as unknown as typeof window.matchMedia;
}

describe("MatrixRain background", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    localStorage.clear();
    useAppearanceStore.setState({ ...DEFAULT_APPEARANCE });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.matchMedia = originalMatchMedia;
  });

  it("renders a decorative canvas only for the Matrix theme", () => {
    render(<MatrixRain />);
    expect(screen.queryByTestId("matrix-rain")).not.toBeInTheDocument();

    act(() => useAppearanceStore.getState().setTheme("matrix"));
    const canvas = screen.getByTestId("matrix-rain");
    expect(canvas.tagName).toBe("CANVAS");
    expect(canvas).toHaveAttribute("aria-hidden", "true");
    expect(canvas).toHaveClass("pointer-events-none");

    act(() => useAppearanceStore.getState().setTheme("tokyo-night"));
    expect(screen.queryByTestId("matrix-rain")).not.toBeInTheDocument();
  });

  it("animates glyphs frame by frame and stops cleanly when the theme changes", () => {
    stubReducedMotion(false);
    const ctx = stubCanvas();
    const frames = stubAnimationFrames();
    const removeListener = vi.spyOn(window, "removeEventListener");
    useAppearanceStore.setState({ theme: "matrix" });
    render(<MatrixRain />);

    expect(frames.pending()).toBe(1);
    frames.runFrame(100);
    expect(ctx.fillText).toHaveBeenCalled();
    const drawn = ctx.fillText.mock.calls.length;
    frames.runFrame(110); // under the ~20 fps budget: no new frame drawn
    expect(ctx.fillText).toHaveBeenCalledTimes(drawn);
    frames.runFrame(200);
    expect(ctx.fillText.mock.calls.length).toBeGreaterThan(drawn);

    act(() => useAppearanceStore.getState().setTheme("cyberpunk"));
    expect(frames.cancel).toHaveBeenCalled();
    expect(frames.pending()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("resize", expect.any(Function));
  });

  it("with reduced motion draws one still frame, redrawn after a resize", () => {
    stubReducedMotion(true);
    const ctx = stubCanvas();
    const frames = stubAnimationFrames();
    useAppearanceStore.setState({ theme: "matrix" });
    render(<MatrixRain />);

    expect(frames.pending()).toBe(0); // no animation loop
    const still = ctx.fillText.mock.calls.length;
    expect(still).toBeGreaterThan(0);

    window.dispatchEvent(new Event("resize"));
    expect(ctx.fillText.mock.calls.length).toBeGreaterThan(still);
  });
});
