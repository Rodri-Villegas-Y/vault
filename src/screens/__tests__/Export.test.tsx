import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn(),
}));

vi.mock("../../lib/tauri", () => ({
  exportVault: vi.fn(),
}));

vi.mock("../../store/view", () => ({
  useViewStore: vi.fn((selector: (s: unknown) => unknown) =>
    selector({
      navigate: (v: string) => {
        currentView = v;
      },
    }),
  ),
}));

import { save } from "@tauri-apps/plugin-dialog";
import { exportVault } from "../../lib/tauri";
import { Export } from "../Export";

let currentView = "";

describe("Export screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentView = "";
  });

  it("requires master password and path before enabling Exportar", async () => {
    vi.mocked(save).mockResolvedValue(null);
    render(<Export />);
    expect(screen.getByText("Exportar")).toBeDisabled();

    await userEvent.type(
      screen.getByLabelText("Contraseña maestra"),
      "super-secret-pw",
    );
    expect(screen.getByText("Exportar")).toBeDisabled();
  });

  it("calls export_vault on submit and navigates back on success", async () => {
    const user = userEvent.setup();
    vi.mocked(save).mockResolvedValue("C:\\temp\\backup.vault");
    vi.mocked(exportVault).mockResolvedValue(undefined);
    render(<Export />);

    await user.click(screen.getByText("Elegir destino"));
    await waitFor(() =>
      expect(screen.getByText(/Destino:/)).toBeInTheDocument(),
    );
    await user.type(
      screen.getByLabelText("Contraseña maestra"),
      "super-secret-pw",
    );
    await user.click(screen.getByText("Exportar"));

    await waitFor(() => expect(exportVault).toHaveBeenCalled());
    expect(exportVault).toHaveBeenCalledWith(
      "C:\\temp\\backup.vault",
      "super-secret-pw",
    );
    await waitFor(() => expect(currentView).toBe("List"));
  });

  it("shows an error when export_vault rejects", async () => {
    const user = userEvent.setup();
    vi.mocked(save).mockResolvedValue("C:\\temp\\backup.vault");
    vi.mocked(exportVault).mockRejectedValue(new Error("io error"));
    render(<Export />);

    await user.click(screen.getByText("Elegir destino"));
    await user.type(
      screen.getByLabelText("Contraseña maestra"),
      "super-secret-pw",
    );
    await user.click(screen.getByText("Exportar"));

    await waitFor(() =>
      expect(
        screen.getByText("No se pudo exportar la bóveda."),
      ).toBeInTheDocument(),
    );
    expect(currentView).not.toBe("List");
  });
});
