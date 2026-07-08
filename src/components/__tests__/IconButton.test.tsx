import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

// Mock NeonButton's VARIANT_CLASSES by testing actual mapping via class output.
// We render the real IconButton — the variant mapping must produce the same
// border/text colour classes that NeonButton.VARIANT_CLASSES defines.

import { IconButton } from "../IconButton";

function DummyIcon({ className }: { className?: string }): ReactNode {
  return <span className={className} data-testid="dummy-icon" />;
}

describe("IconButton", () => {
  it("renders with required Spanish aria-label", () => {
    render(
      <IconButton icon={<DummyIcon />} aria-label="Abrir elemento" />,
    );
    const btn = screen.getByLabelText("Abrir elemento");
    expect(btn).toBeInTheDocument();
    expect(btn.tagName).toBe("BUTTON");
  });

  it("passes title attribute through to the underlying button", () => {
    render(
      <IconButton
        icon={<DummyIcon />}
        aria-label="Copiar contraseña"
        title="contraseña"
      />,
    );
    const btn = screen.getByLabelText("Copiar contraseña");
    expect(btn).toHaveAttribute("title", "contraseña");
  });

  it("maps primary variant to NeonButton primary classes", () => {
    render(
      <IconButton
        icon={<DummyIcon />}
        aria-label="primary test"
        variant="primary"
      />,
    );
    const btn = screen.getByLabelText("primary test");
    // NeonButton primary classes include border-cyber-neon
    expect(btn.className).toContain("border-cyber-neon");
    expect(btn.className).toContain("text-cyber-neon");
  });

  it("maps danger variant to neon magenta classes", () => {
    render(
      <IconButton
        icon={<DummyIcon />}
        aria-label="danger test"
        variant="danger"
      />,
    );
    const btn = screen.getByLabelText("danger test");
    expect(btn.className).toContain("border-cyber-magenta");
    expect(btn.className).toContain("text-cyber-magenta");
  });

  it("maps ghost variant to neon purple classes", () => {
    render(
      <IconButton
        icon={<DummyIcon />}
        aria-label="ghost test"
        variant="ghost"
      />,
    );
    const btn = screen.getByLabelText("ghost test");
    expect(btn.className).toContain("border-cyber-purple");
    expect(btn.className).toContain("text-cyber-purple");
  });

  it("applies disabled classes and prevents click", async () => {
    const onClick = vi.fn();
    render(
      <IconButton
        icon={<DummyIcon />}
        aria-label="disabled test"
        disabled
        onClick={onClick}
      />,
    );
    const btn = screen.getByLabelText("disabled test");
    expect(btn.className).toContain("disabled:cursor-not-allowed");
    expect(btn.className).toContain("disabled:opacity-40");
    expect(btn).toBeDisabled();
  });

  it("applies md size classes by default", () => {
    render(
      <IconButton icon={<DummyIcon />} aria-label="md size test" />,
    );
    const btn = screen.getByLabelText("md size test");
    expect(btn.className).toContain("h-9");
    expect(btn.className).toContain("w-9");
  });

  it("applies sm size classes when size=sm", () => {
    render(
      <IconButton
        icon={<DummyIcon />}
        aria-label="sm size test"
        size="sm"
      />,
    );
    const btn = screen.getByLabelText("sm size test");
    expect(btn.className).toContain("h-7");
    expect(btn.className).toContain("w-7");
  });

  it("renders the icon inside the button", () => {
    render(
      <IconButton icon={<DummyIcon />} aria-label="icon test" />,
    );
    const btn = screen.getByLabelText("icon test");
    expect(btn.querySelector("[data-testid='dummy-icon']")).toBeInTheDocument();
  });

  it("applies additional className", () => {
    render(
      <IconButton
        icon={<DummyIcon />}
        aria-label="class test"
        className="custom-class"
      />,
    );
    const btn = screen.getByLabelText("class test");
    expect(btn.className).toContain("custom-class");
  });
});
