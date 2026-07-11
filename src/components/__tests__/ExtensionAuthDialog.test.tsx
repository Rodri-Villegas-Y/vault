/**
 * Slice G: ExtensionAuthDialog component tests.
 *
 * TDD RED → GREEN → REFACTOR for the PIN-per-domain authorization dialog.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ExtensionAuthDialog } from "../ExtensionAuthDialog";

describe("ExtensionAuthDialog", () => {
  const DEFAULT_PROPS = {
    hostname: "github.com",
    itemTitle: "GitHub Personal",
    credentialMode: "quick-pin" as const,
    onAuthorize: vi.fn(),
    onCancel: vi.fn(),
  };

  it("renders domain and item title in the dialog", () => {
    render(<ExtensionAuthDialog {...DEFAULT_PROPS} />);

    // Title should be visible
    expect(screen.getByText("Autorizar acceso")).toBeTruthy();

    // Message should contain hostname and item title
    const dialog = screen.getByText(/La extensión quiere acceder/, { exact: false });
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain("GitHub Personal");
    expect(dialog.textContent).toContain("github.com");

    // PIN input should exist
    const pinInput = screen.getByTestId("ext-auth-pin-input");
    expect(pinInput).toBeTruthy();
    expect(pinInput.getAttribute("placeholder")).toBe("4 a 6 dígitos");

    // Buttons should exist
    expect(screen.getByTestId("ext-auth-authorize")).toBeTruthy();
    expect(screen.getByTestId("ext-auth-cancel")).toBeTruthy();
  });

  it("authorize button calls onAuthorize with entered PIN", async () => {
    const onAuthorize = vi.fn();
    const user = userEvent.setup();

    render(
      <ExtensionAuthDialog
        {...DEFAULT_PROPS}
        onAuthorize={onAuthorize}
      />
    );

    const pinInput = screen.getByTestId("ext-auth-pin-input");
    const authorizeBtn = screen.getByTestId("ext-auth-authorize");

    // Should be disabled before PIN entered
    expect(authorizeBtn).toBeDisabled();

    // Enter valid PIN
    await user.type(pinInput, "123456");

    // Should be enabled now
    expect(authorizeBtn).not.toBeDisabled();

    // Click authorize
    await user.click(authorizeBtn);

    expect(onAuthorize).toHaveBeenCalledWith("123456");
    expect(onAuthorize).toHaveBeenCalledTimes(1);
  });

  it("cancel button calls onCancel", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();

    render(
      <ExtensionAuthDialog
        {...DEFAULT_PROPS}
        onCancel={onCancel}
      />
    );

    await user.click(screen.getByTestId("ext-auth-cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows error message when provided", () => {
    render(
      <ExtensionAuthDialog
        {...DEFAULT_PROPS}
        error="PIN incorrecto."
      />
    );

    const error = screen.getByTestId("ext-auth-error");
    expect(error).toBeTruthy();
    expect(error.textContent).toBe("PIN incorrecto.");
  });

  it("authorize button is disabled with invalid PIN (too short)", async () => {
    const user = userEvent.setup();

    render(<ExtensionAuthDialog {...DEFAULT_PROPS} />);

    const pinInput = screen.getByTestId("ext-auth-pin-input");
    const authorizeBtn = screen.getByTestId("ext-auth-authorize");

    // 3 digits is too short
    await user.type(pinInput, "123");
    expect(authorizeBtn).toBeDisabled();
  });

  it("authorize button is disabled with non-numeric input", async () => {
    const user = userEvent.setup();

    render(<ExtensionAuthDialog {...DEFAULT_PROPS} />);

    const pinInput = screen.getByTestId("ext-auth-pin-input");
    const authorizeBtn = screen.getByTestId("ext-auth-authorize");

    // Non-numeric input should be rejected/filtered
    await user.type(pinInput, "abc123");
    // The component filters to digits only, so value should be "123"
    expect(pinInput).toHaveValue("123");
    // 3 digits still too short
    expect(authorizeBtn).toBeDisabled();
  });

  it("Escape key calls onCancel", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();

    render(
      <ExtensionAuthDialog
        {...DEFAULT_PROPS}
        onCancel={onCancel}
      />
    );

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("Enter key with valid PIN calls onAuthorize", async () => {
    const onAuthorize = vi.fn();
    const user = userEvent.setup();

    render(
      <ExtensionAuthDialog
        {...DEFAULT_PROPS}
        onAuthorize={onAuthorize}
      />
    );

    await user.type(screen.getByTestId("ext-auth-pin-input"), "123456");
    await user.keyboard("{Enter}");

    expect(onAuthorize).toHaveBeenCalledWith("123456");
  });

  it("closes on backdrop click", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();

    const { container } = render(
      <ExtensionAuthDialog
        {...DEFAULT_PROPS}
        onCancel={onCancel}
      />
    );

    // Click the backdrop (the outer fixed div)
    const backdrop = container.firstElementChild as HTMLElement;
    await user.click(backdrop);

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("supports master-password authorization when quick PIN is not configured", async () => {
    const onAuthorize = vi.fn();
    const user = userEvent.setup();

    render(
      <ExtensionAuthDialog
        {...DEFAULT_PROPS}
        credentialMode="master-password"
        onAuthorize={onAuthorize}
      />,
    );

    const input = screen.getByTestId("ext-auth-pin-input");
    expect(screen.getByText("Contraseña maestra")).toBeTruthy();

    await user.type(input, "master-pw-12");
    await user.click(screen.getByTestId("ext-auth-authorize"));

    expect(onAuthorize).toHaveBeenCalledWith("master-pw-12");
  });
});
