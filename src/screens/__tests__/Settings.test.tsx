import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/tauri")>();
  return {
    listBackups: vi.fn(),
    listAuthorizedExtensionSites: vi.fn(),
    listItems: vi.fn(),
    listNoteShortcuts: vi.fn(),
    switchToBackup: vi.fn(),
    setSessionConfig: vi.fn(),
    sessionStatus: vi.fn(),
    clearNoteShortcut: vi.fn(),
    setQuickPin: vi.fn(),
    clearQuickPin: vi.fn(),
    registerExtensionBrowser: vi.fn(),
    revokeExtensionSite: vi.fn(),
    parseRateLimitDelay: actual!.parseRateLimitDelay,
  };
});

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
  clearQuickPin,
  listBackups,
  listAuthorizedExtensionSites,
  listItems,
  listNoteShortcuts,
  registerExtensionBrowser,
  revokeExtensionSite,
  sessionStatus,
  setQuickPin,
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
      quickPinConfigured: false,
      loading: false,
      error: null,
      idleLockUpdating: false,
  });
}

describe("Settings screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentView = "";
    resetSessionStore();
    vi.mocked(listItems).mockResolvedValue([]);
    vi.mocked(listNoteShortcuts).mockResolvedValue([]);
    vi.mocked(listAuthorizedExtensionSites).mockResolvedValue([]);
  });

  it("appearance section switches theme and font (ui-polish-themes S7)", async () => {
    localStorage.clear();
    vi.mocked(listBackups).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<Settings />);

    expect(screen.getByRole("heading", { name: "Apariencia" })).toBeInTheDocument();
    const theme = screen.getByLabelText("Tema");
    const font = screen.getByLabelText("Fuente");
    expect(theme).toHaveValue("cyberpunk");

    await user.selectOptions(theme, "tokyo-night");
    await user.selectOptions(font, "fira-code");

    expect(document.documentElement).toHaveAttribute("data-theme", "tokyo-night");
    expect(document.documentElement.style.getPropertyValue("--font-mono")).toContain("'Fira Code'");
    expect(screen.getByLabelText("Tema")).toHaveValue("tokyo-night");
    expect(screen.getByLabelText("Fuente")).toHaveValue("fira-code");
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

  it("wires disable-lock toggle to set_session_config and clears any stale warning", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setSessionConfig).mockResolvedValue(undefined);
    // A stale warning is sitting in the store when the user toggles off.
    useSessionStore.setState({
      idleWarning: { idle_secs: 60, timeout_secs: 300 },
    });
    render(<Settings />);

    const toggle = (await screen.findByLabelText(
      /Deshabilitar bloqueo por inactividad/,
    )) as HTMLInputElement;
    expect(toggle).toBeEnabled();
    expect(toggle.checked).toBe(false);

    await user.click(toggle);

    // The toggle is routed through the global session action, which clears
    // any pending warning immediately and persists via setSessionConfig.
    expect(useSessionStore.getState().config.idle_lock_enabled).toBe(false);
    expect(useSessionStore.getState().idleWarning).toBeNull();
    expect(setSessionConfig).toHaveBeenCalledWith({ idleLockEnabled: false });
    expect(toggle.checked).toBe(true);
  });

  it("rolls back the toggle when persistence fails", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setSessionConfig).mockRejectedValueOnce(new Error("ipc down"));
    vi.mocked(sessionStatus).mockResolvedValueOnce({
      locked: false,
      lock_kind: "Unlocked",
      setup: true,
      quick_pin_configured: false,
      timeout_secs: 300,
      clipboard_clear_secs: 20,
      idle_lock_enabled: true,
    });
    render(<Settings />);

    const toggle = (await screen.findByLabelText(
      /Deshabilitar bloqueo por inactividad/,
    )) as HTMLInputElement;
    await user.click(toggle);

    // The global config was optimistically flipped, then rolled back via
    // sessionStatus. The checkbox is bound directly to the global store
    // and re-enabled after the rollback.
    await waitFor(() =>
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(true),
    );
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(false);
  });

  it("disables the checkbox while the toggle persistence is pending and re-enables after settle", async () => {
    // Use a deferred promise so the IPC stays in flight while we assert
    // the checkbox is disabled. The single-flight lock must keep the
    // checkbox disabled through both persistence and any failure rollback +
    // status resync.
    let resolveIpc: (() => void) | undefined;
    const pending = new Promise<void>((r) => {
      resolveIpc = r;
    });
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setSessionConfig).mockReturnValueOnce(pending);

    const user = userEvent.setup();
    render(<Settings />);

    const toggle = (await screen.findByLabelText(
      /Deshabilitar bloqueo por inactividad/,
    )) as HTMLInputElement;
    expect(toggle.disabled).toBe(false);
    expect(toggle.checked).toBe(false);

    await user.click(toggle);

    // While the IPC is pending, the checkbox is disabled and reflects the
    // optimistic flip.
    await waitFor(() => expect(toggle.disabled).toBe(true));
    expect(toggle.checked).toBe(true);
    expect(useSessionStore.getState().idleLockUpdating).toBe(true);

    // Resolve the IPC and verify the lock is released + the checkbox is
    // re-enabled.
    resolveIpc!();
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(useSessionStore.getState().idleLockUpdating).toBe(false);
    expect(toggle.checked).toBe(true);
  });

  it("keeps the checkbox disabled through persistence failure + status resync", async () => {
    // The single-flight lock must remain held through the catch block's
    // rollback + sessionStatus resync so the user cannot issue a second
    // toggle that the store would reject.
    let rejectIpc: ((reason?: unknown) => void) | undefined;
    const pending = new Promise<void>((_r, reject) => {
      rejectIpc = reject;
    });
    let resolveStatus: ((value: unknown) => void) | undefined;
    const pendingStatus = new Promise<unknown>((resolve) => {
      resolveStatus = resolve;
    });
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setSessionConfig).mockReturnValueOnce(pending);
    vi.mocked(sessionStatus).mockReturnValueOnce(pendingStatus as never);

    const user = userEvent.setup();
    render(<Settings />);

    const toggle = (await screen.findByLabelText(
      /Deshabilitar bloqueo por inactividad/,
    )) as HTMLInputElement;
    await user.click(toggle);

    // While the catch block is awaiting the status resync, the lock is
    // still held and the checkbox is still disabled.
    rejectIpc!(new Error("ipc down"));
    await new Promise<void>((r) => setTimeout(r, 0));
    expect(toggle.disabled).toBe(true);
    expect(useSessionStore.getState().idleLockUpdating).toBe(true);

    // Resolve the status resync and verify the lock is released, the
    // checkbox is re-enabled, and the config is rolled back to the
    // authoritative state.
    resolveStatus!({
      locked: false,
      lock_kind: "Unlocked",
      setup: true,
      quick_pin_configured: false,
      timeout_secs: 300,
      clipboard_clear_secs: 20,
      idle_lock_enabled: true,
    });
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(useSessionStore.getState().idleLockUpdating).toBe(false);
    expect(useSessionStore.getState().config.idle_lock_enabled).toBe(true);
    expect(toggle.checked).toBe(false);
  });

  it("renders pinned notes without shortcut edit controls", async () => {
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

    render(<Settings />);

    expect(await screen.findByText("Deploy notes")).toBeInTheDocument();
    expect(screen.queryByText("Draft note")).not.toBeInTheDocument();
    expect(screen.getByText("Sin atajo configurado")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Atajo para Deploy notes/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Guardar atajo/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar atajo" })).not.toBeInTheDocument();
    expect(clearNoteShortcut).not.toHaveBeenCalled();
  });

  it("removes an existing note shortcut without edit controls", async () => {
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
    vi.mocked(clearNoteShortcut).mockResolvedValue(undefined);

    render(<Settings />);

    expect(await screen.findByText("Ctrl+Alt+1")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Atajo para Deploy notes/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Guardar atajo/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Quitar atajo" }));

    await waitFor(() => expect(clearNoteShortcut).toHaveBeenCalledWith("note-1"));
    expect(screen.getByText("Sin atajo configurado")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar atajo" })).not.toBeInTheDocument();
  });

  it("keeps note shortcuts in a vertical scroll container", async () => {
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(listItems).mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => ({
        id: `note-${index + 1}`,
        category: "note" as const,
        title: `Pinned note ${index + 1}`,
        favorite: true,
        created_at: index,
        updated_at: index,
      })),
    );

    render(<Settings />);

    const container = await screen.findByLabelText("Atajos para notas fijadas");
    expect(container).toHaveClass("overflow-y-auto");
    expect(container).toHaveClass("max-h-96");
    expect(screen.getByText("Pinned note 6")).toBeInTheDocument();
  });

  it("renders PIN rápido section with master + new + confirm inputs", async () => {
    vi.mocked(listBackups).mockResolvedValue([]);
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("PIN rápido")).toBeInTheDocument(),
    );

    expect(
      screen.getByLabelText("Contraseña maestra"),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Nuevo PIN"),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Confirmar PIN"),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Establecer PIN" }),
    ).toBeInTheDocument();
    // "Limpiar PIN" only appears when quickPinConfigured is true
    expect(
      screen.queryByRole("button", { name: "Limpiar PIN" }),
    ).not.toBeInTheDocument();
  });

  it("set_quick_pin mismatched confirm PIN sets local error without calling invoke", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("PIN rápido")).toBeInTheDocument(),
    );

    const masterInput = screen.getByLabelText("Contraseña maestra");
    const newInput = screen.getByLabelText("Nuevo PIN");
    const confirmInput = screen.getByLabelText("Confirmar PIN");

    await user.type(masterInput, "master-pw-12");
    await user.type(newInput, "1234");
    await user.type(confirmInput, "5678");

    await user.click(screen.getByRole("button", { name: "Establecer PIN" }));

    expect(setQuickPin).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Los PINs no coinciden.");
  });

  it("set_quick_pin with valid input calls setQuickPin", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setQuickPin).mockResolvedValue(undefined);
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("PIN rápido")).toBeInTheDocument(),
    );

    const masterInput = screen.getByLabelText("Contraseña maestra");
    const newInput = screen.getByLabelText("Nuevo PIN");
    const confirmInput = screen.getByLabelText("Confirmar PIN");

    await user.type(masterInput, "master-pw-12");
    await user.type(newInput, "1234");
    await user.type(confirmInput, "1234");

    await user.click(screen.getByRole("button", { name: "Establecer PIN" }));

    expect(setQuickPin).toHaveBeenCalledWith("1234", "master-pw-12");
  });

  it("clear (Limpiar) calls clearQuickPin", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(clearQuickPin).mockResolvedValue(undefined);
    useSessionStore.setState({ quickPinConfigured: true });
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("PIN rápido")).toBeInTheDocument(),
    );

    const masterInput = screen.getByLabelText("Contraseña maestra");
    await user.type(masterInput, "master-pw-12");

    await user.click(screen.getByRole("button", { name: "Limpiar PIN" }));

    expect(clearQuickPin).toHaveBeenCalledWith("master-pw-12");
  });

  it("RateLimited error surfaces via parseRateLimitDelay and shows Spanish string", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setQuickPin).mockRejectedValue(
      "unlock failed; rate-limited, retry after 800 ms",
    );
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("PIN rápido")).toBeInTheDocument(),
    );

    const masterInput = screen.getByLabelText("Contraseña maestra");
    const newInput = screen.getByLabelText("Nuevo PIN");
    const confirmInput = screen.getByLabelText("Confirmar PIN");

    await user.type(masterInput, "master-pw-12");
    await user.type(newInput, "1234");
    await user.type(confirmInput, "1234");

    await user.click(screen.getByRole("button", { name: "Establecer PIN" }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("0.8");
    });
  });

  it("on success inputs clear + setOk shown", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(setQuickPin).mockResolvedValue(undefined);
    render(<Settings />);

    await waitFor(() =>
      expect(screen.getByText("PIN rápido")).toBeInTheDocument(),
    );

    const masterInput = screen.getByLabelText("Contraseña maestra") as HTMLInputElement;
    const newInput = screen.getByLabelText("Nuevo PIN") as HTMLInputElement;
    const confirmInput = screen.getByLabelText("Confirmar PIN") as HTMLInputElement;

    await user.type(masterInput, "master-pw-12");
    await user.type(newInput, "1234");
    await user.type(confirmInput, "1234");

    await user.click(screen.getByRole("button", { name: "Establecer PIN" }));

    // After success the UI flips to "configured" mode and shows success message.
    await waitFor(() =>
      expect(screen.getByText("PIN rápido establecido.")).toBeInTheDocument(),
    );
    // The master input is still rendered (for clearing) and should be cleared.
    await waitFor(() => {
      const masterAfter = screen.getByLabelText("Contraseña maestra") as HTMLInputElement;
      expect(masterAfter.value).toBe("");
    });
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

  // -----------------------------------------------------------------------
  // H.5 RED — Registration button tests
  // -----------------------------------------------------------------------

  it("test_settings_has_register_button — renders register extension input and button", async () => {
    vi.mocked(listBackups).mockResolvedValue([]);
    render(<Settings />);

    await waitFor(() =>
      expect(
        screen.getByText("Extensión de navegador"),
      ).toBeInTheDocument(),
    );

    expect(
      screen.getByLabelText("ID de extensión de Chrome"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Registrar extensión en el navegador/i }),
    ).toBeInTheDocument();
  });

  it("prevents registration when the extension id is empty", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);

    render(<Settings />);

    const btn = await screen.findByRole("button", {
      name: /Registrar extensión en el navegador/i,
    });
    await user.click(btn);

    expect(registerExtensionBrowser).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ingresá el ID de extensión de Chrome antes de registrar.",
    );
  });

  it("prevents registration when the extension id is invalid", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);

    render(<Settings />);

    await user.type(screen.getByLabelText("ID de extensión de Chrome"), "bad-id");
    await user.click(
      await screen.findByRole("button", {
        name: /Registrar extensión en el navegador/i,
      }),
    );

    expect(registerExtensionBrowser).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "El ID de extensión no es válido. Debe tener 32 letras entre a y p.",
    );
  });

  it("test_register_button_calls_command — click register invokes registerExtensionBrowser", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(registerExtensionBrowser).mockResolvedValue("Extensión registrada. Manifiesto: ...");

    render(<Settings />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Registrar extensión en el navegador/i }),
      ).toBeInTheDocument(),
    );

    await user.type(
      screen.getByLabelText("ID de extensión de Chrome"),
      "CAJBGAIBHNMFMIFEFNJNOMOGOGKODMOK",
    );

    const btn = screen.getByRole("button", { name: /Registrar extensión en el navegador/i });
    await user.click(btn);

    await waitFor(() =>
      expect(registerExtensionBrowser).toHaveBeenCalledWith(
        "cajbgaibhnmfmifefnjnomogogkodmok",
      ),
    );
  });

  it("test_register_button_shows_error_on_failure", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(registerExtensionBrowser).mockRejectedValue("no se pudo registrar en Chrome");

    render(<Settings />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Registrar extensión en el navegador/i }),
      ).toBeInTheDocument(),
    );

    await user.type(
      screen.getByLabelText("ID de extensión de Chrome"),
      "cajbgaibhnmfmifefnjnomogogkodmok",
    );

    const btn = screen.getByRole("button", { name: /Registrar extensión en el navegador/i });
    await user.click(btn);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/No se pudo registrar/),
    );
  });

  it("lists authorized extension sites and revokes one", async () => {
    const user = userEvent.setup();
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(listAuthorizedExtensionSites)
      .mockResolvedValueOnce(["github.com"])
      .mockResolvedValueOnce([]);
    vi.mocked(revokeExtensionSite).mockResolvedValue(true);

    render(<Settings />);

    expect(await screen.findByText("github.com")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Revocar sitio/i }));

    await waitFor(() => expect(revokeExtensionSite).toHaveBeenCalledWith("github.com"));
    await waitFor(() =>
      expect(screen.getByText("No hay sitios autorizados.")).toBeInTheDocument(),
    );
  });

  it("keeps authorized extension sites in a vertical scroll container", async () => {
    vi.mocked(listBackups).mockResolvedValue([]);
    vi.mocked(listAuthorizedExtensionSites).mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => `site-${index + 1}.example.com`),
    );

    render(<Settings />);

    const container = await screen.findByLabelText("Sitios autorizados");
    expect(container).toHaveClass("overflow-y-auto");
    expect(container).toHaveClass("max-h-80");
    expect(screen.getByText("site-6.example.com")).toBeInTheDocument();
  });
});
