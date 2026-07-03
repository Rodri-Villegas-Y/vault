import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

vi.mock("../../lib/tauri", () => ({
  importVault: vi.fn(),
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

import { open } from "@tauri-apps/plugin-dialog";
import { importVault } from "../../lib/tauri";
import { Import } from "../Import";

let currentView = "";

describe("Import screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentView = "";
  });

  it("shows the backup-demote warning", () => {
    render(<Import />);
    expect(
      screen.getByText(
        "Si ya tenés una bóveda, la actual pasará a backup.",
      ),
    ).toBeInTheDocument();
  });

  it("calls import_vault on submit and navigates to List on success", async () => {
    const user = userEvent.setup();
    vi.mocked(open).mockResolvedValue("C:\\temp\\backup.vault");
    vi.mocked(importVault).mockResolvedValue(undefined);
    render(<Import />);

    await user.click(screen.getByText("Elegir archivo .vault"));
    await waitFor(() =>
      expect(screen.getByText(/Archivo:/)).toBeInTheDocument(),
    );
    await user.type(
      screen.getByLabelText("Contraseña maestra"),
      "super-secret-pw",
    );
    await user.click(screen.getByText("Importar"));

    await waitFor(() => expect(importVault).toHaveBeenCalled());
    expect(importVault).toHaveBeenCalledWith(
      "C:\\temp\\backup.vault",
      "super-secret-pw",
    );
    expect(currentView).toBe("List");
  });

  it("shows an error when import_vault rejects", async () => {
    const user = userEvent.setup();
    vi.mocked(open).mockResolvedValue("C:\\temp\\backup.vault");
    vi.mocked(importVault).mockRejectedValue(new Error("bad password"));
    render(<Import />);

    await user.click(screen.getByText("Elegir archivo .vault"));
    await user.type(
      screen.getByLabelText("Contraseña maestra"),
      "wrong-pw",
    );
    await user.click(screen.getByText("Importar"));

    await waitFor(() =>
      expect(
        screen.getByText("No se pudo importar la bóveda."),
      ).toBeInTheDocument(),
    );
    expect(currentView).not.toBe("List");
  });
});
