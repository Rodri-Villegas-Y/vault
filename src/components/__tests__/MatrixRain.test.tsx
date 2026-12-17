import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_APPEARANCE, useAppearanceStore } from "../../store/appearance";
import { MatrixRain } from "../MatrixRain";

describe("MatrixRain background", () => {
  beforeEach(() => {
    localStorage.clear();
    useAppearanceStore.setState({ ...DEFAULT_APPEARANCE });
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
});
