import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../lib/tauri", () => ({
  listBackups: vi.fn(),
  listItems: vi.fn(),
  listNoteShortcuts: vi.fn(),
  switchToBackup: vi.fn(),
  setSessionConfig: vi.fn(),
  setNoteShortcut: vi.fn(),
  clearNoteShortcut: vi.fn(),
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

import {
  clearNoteShortcut,
  listBackups,
  listItems,
  listNoteShortcuts,
  setNoteShortcut,
  setSessionConfig,
  switchToBackup,
} from "../../lib/tauri";
import { useSessionStore } from "../../store/session";
import { Settings } from "../Settings";

let currentView = "";

function resetSessionStore() {
    useSessionStore.setState({
      phase: "unlocked",
      config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
      loading: false,
      error: null,
  });
}

describe("Settings screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentView = "";
    resetSessionStore();
    vi.mocked(listItems).mockResolvedValue([]);
    vi.mocked(listNoteShortcuts).mockResolvedValue([]);
  });

  it("lists backups and offers a switch button", async () => {
    vi.mocked(listBackups).mockResolvedValue([
      { id: "backup-1", path: "C:\\temp\\backup.db" },
    ]);
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("backup-1")).toBeInTheDocument(),
    );
    expect(
      screen.getByText("C:\\temp\\backup.db"),
    ).toBeInTheDocument();
    expect(screen.getByText("Volver al backup")).toBeEnabled();
  });

  it("shows empty state when no backups exist", async () => {
    vi.mocked(listBackups).mockResolvedValue([]);
    render(<Settings />);

    await waitFor(() =>
      expect(
        screen.getByText("No hay backups disponibles."),
      ).toBeInTheDocument(),
    );
  });

  it("renders idle-timeout slider + disable-lock toggle", async () => {
    vi.mocked(listBackups).mockResolvedValue([]);
    render(<Settings />);

    await waitFor(() =>
      expect(
        screen.getByLabelText(/Bloqueo por inactividad/),
      ).toBeInTheDocument(),
    );

    const idleSlider = screen.getByLabelText(
      /Bloqueo por inactividad/,
    ) as HTMLInputElement;
    expect(idleSlider.type).toBe("range");
    expect(idleSlider.value).toBe("300");

    expect(
      screen.getByLabelText(/Limpiar portapapeles/),
    ).toBeInTheDocument();

    expect(
      screen.getByLabelText(/Deshabilitar bloqueo por inactividad/),
    ).toBeInTheDocument();
  });

  it("wires disable-lock toggle to set_session_config", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setSessionConfig).mockResolvedValue(undefined);
    render(<Settings />);

    const toggle = (await screen.findByLabelText(
      /Deshabilitar bloqueo por inactividad/,
    )) as HTMLInputElement;
    expect(toggle).toBeEnabled();
    expect(toggle.checked).toBe(false);

    await user.click(toggle);

    expect(setSessionConfig).toHaveBeenCalledWith({ idleLockEnabled: false });
    expect(toggle.checked).toBe(true);
  });

  it("Settings_set_note_hotkey_null_until_user_binds", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(listItems).mockResolvedValue([
      {
        id: "note-1",
        category: "note",
        title: "Deploy notes",
        favorite: true,
        created_at: 1,
        updated_at: 2,
      },
      {
        id: "note-2",
        category: "note",
        title: "Draft note",
        favorite: false,
        created_at: 3,
        updated_at: 4,
      },
    ]);
    vi.mocked(listNoteShortcuts).mockResolvedValue([]);
    vi.mocked(setNoteShortcut).mockResolvedValue(undefined);

    render(<Settings />);

    expect(await screen.findByText("Deploy notes")).toBeInTheDocument();
    expect(screen.queryByText("Draft note")).not.toBeInTheDocument();
    expect(screen.getByText("Sin atajo configurado")).toBeInTheDocument();

    const input = screen.getByLabelText(/Atajo para Deploy notes/);
    await user.clear(input);
    await user.type(input, "Ctrl+Alt+N");
    await user.click(screen.getByRole("button", { name: /Guardar atajo para Deploy notes/ }));

    await waitFor(() =>
      expect(setNoteShortcut).toHaveBeenCalledWith("note-1", "Ctrl+Alt+N"),
    );
    expect(clearNoteShortcut).not.toHaveBeenCalled();
    expect(await screen.findByText("Ctrl+Alt+N")).toBeInTheDocument();
  });

  it("surfaces note hotkey conflicts without changing the displayed binding", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(listItems).mockResolvedValue([
      {
        id: "note-1",
        category: "note",
        title: "Deploy notes",
        favorite: true,
        created_at: 1,
        updated_at: 2,
      },
    ]);
    vi.mocked(listNoteShortcuts).mockResolvedValue([
      { item_id: "note-1", hotkey: "Ctrl+Alt+1" },
    ]);
    vi.mocked(setNoteShortcut).mockRejectedValue(
      "shortcut hotkey already assigned: Ctrl+Alt+2",
    );

    render(<Settings />);

    expect(await screen.findByText("Ctrl+Alt+1")).toBeInTheDocument();
    const input = screen.getByLabelText(/Atajo para Deploy notes/);
    await user.clear(input);
    await user.type(input, "Ctrl+Alt+2");
    await user.click(screen.getByRole("button", { name: /Guardar atajo para Deploy notes/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ese atajo ya está en uso. Elegí otro.",
    );
    expect(screen.getByText("Ctrl+Alt+1")).toBeInTheDocument();
  });

  it("calls switch_to_backup after confirmation and routes to Unlock", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([
      { id: "backup-1", path: "C:\\temp\\backup.db" },
    ]);
    vi.mocked(switchToBackup).mockResolvedValue(undefined);
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("Volver al backup")).toBeInTheDocument(),
    );
    await user.click(screen.getByText("Volver al backup"));

    await waitFor(() =>
      expect(
        screen.getByText(/¿Cambiar la bóveda activa por el backup\?/),
      ).toBeInTheDocument(),
    );
    const dialog = screen.getByRole("dialog");
    const confirmBtn = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent === "Volver al backup",
    )!;
    await user.click(confirmBtn);

    await waitFor(() => expect(switchToBackup).toHaveBeenCalled());
    expect(currentView).toBe("Unlock");
  });
});
