import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";

import { FindBar } from "../FindBar";
import { NoteViewer } from "../NoteViewer";
import { useSessionStore } from "../../store/session";

function EscListener({ onEsc }: { onEsc: () => void }) {
  useEffect(() => {
    const handler = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onEsc();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onEsc]);
  return null;
}

function Page() {
  return (
    <>
      <main>
        <p>Incidente abierto en producción</p>
        <p>Cerrar el incidente después de validar</p>
        <p>clave: **********</p>
      </main>
      <FindBar />
    </>
  );
}

describe("FindBar (themed in-app Ctrl+F)", () => {
  it("opens on Ctrl+F instead of the webview's native find bar", () => {
    render(<Page />);
    expect(screen.queryByRole("search")).not.toBeInTheDocument();

    const notPrevented = fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(notPrevented).toBe(false); // default prevented → native bar suppressed
    expect(screen.getByRole("search")).toBeInTheDocument();
    expect(screen.getByLabelText("Buscar en la página")).toHaveFocus();
  });

  it("counts case-insensitive matches in the page and steps through them", async () => {
    const user = userEvent.setup();
    render(<Page />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });

    await user.type(screen.getByLabelText("Buscar en la página"), "INCID");
    expect(screen.getByText("1/2")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(screen.getByText("2/2")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByText("1/2")).toBeInTheDocument();
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(screen.getByText("2/2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Anterior" }));
    expect(screen.getByText("1/2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.getByText("2/2")).toBeInTheDocument();
  });

  it("shows 0/0 when nothing matches and never searches its own text", async () => {
    const user = userEvent.setup();
    render(<Page />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });

    // "0/" only exists in the bar's own counter: matching it would turn the
    // counter into "1/1".
    await user.type(screen.getByLabelText("Buscar en la página"), "0/");
    expect(screen.getByText("0/0")).toBeInTheDocument();
  });

  it("forgets the query when closed, so a reopened bar starts empty", async () => {
    const user = userEvent.setup();
    render(<Page />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await user.type(screen.getByLabelText("Buscar en la página"), "incid");
    await user.click(screen.getByRole("button", { name: "Cerrar búsqueda" }));

    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(screen.getByLabelText("Buscar en la página")).toHaveValue("");
  });

  it("closes and forgets the query when the vault locks", async () => {
    useSessionStore.setState({ phase: "unlocked" });
    const user = userEvent.setup();
    render(<Page />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await user.type(screen.getByLabelText("Buscar en la página"), "incid");

    act(() => useSessionStore.setState({ phase: "locked" }));
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(screen.getByLabelText("Buscar en la página")).toHaveValue("");
  });

  it("restarts at the first match when the query changes", async () => {
    const user = userEvent.setup();
    render(<Page />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await user.type(screen.getByLabelText("Buscar en la página"), "incid");
    await user.keyboard("{Enter}");
    expect(screen.getByText("2/2")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Buscar en la página"), "e");
    expect(screen.getByText("1/2")).toBeInTheDocument();
  });

  it("scrolls when the user moves, not when the page changes underneath", async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      const user = userEvent.setup();
      render(<Page />);
      fireEvent.keyDown(window, { key: "f", ctrlKey: true });
      await user.type(screen.getByLabelText("Buscar en la página"), "incid");
      await user.keyboard("{Enter}");
      const calls = scroll.mock.calls.length;
      expect(calls).toBeGreaterThan(0);

      // A live update elsewhere on the page recomputes matches without scrolling.
      await act(async () => {
        screen.getByText("clave: **********").textContent = "clave: ********** (actualizado)";
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.getByText("2/2")).toBeInTheDocument();
      expect(scroll).toHaveBeenCalledTimes(calls);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("Escape closes the bar after clicking its buttons, and focus returns", async () => {
    const onEsc = vi.fn();
    const user = userEvent.setup();
    render(
      <>
        <EscListener onEsc={onEsc} />
        <button type="button">antes</button>
        <Page />
      </>,
    );
    screen.getByRole("button", { name: "antes" }).focus();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await user.type(screen.getByLabelText("Buscar en la página"), "incid");
    await user.click(screen.getByRole("button", { name: "Siguiente" }));

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
    expect(onEsc).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "antes" })).toHaveFocus();
  });

  it("ignores Ctrl+Alt+F and plain F", () => {
    render(<Page />);
    expect(fireEvent.keyDown(window, { key: "f", ctrlKey: true, altKey: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: "f" })).toBe(true);
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
  });

  it("Escape closes only the bar, not the screen underneath", async () => {
    const onEsc = vi.fn();
    const user = userEvent.setup();
    render(
      <>
        <EscListener onEsc={onEsc} />
        <Page />
      </>,
    );
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
    expect(onEsc).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onEsc).toHaveBeenCalledTimes(1);
  });

  it("does not find masked note secrets until they are revealed", async () => {
    const user = userEvent.setup();
    render(
      <>
        <NoteViewer content={"ssh root <$ hunter2 $>"} onCopyLine={() => {}} />
        <FindBar />
      </>,
    );
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await user.type(screen.getByLabelText("Buscar en la página"), "hunter2");
    expect(screen.getByText("0/0")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Mostrar contraseña/ }));
    expect(await screen.findByText("1/1")).toBeInTheDocument();
  });

  it("closes with Escape and with the close button", async () => {
    const user = userEvent.setup();
    render(<Page />);
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("search")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "F", ctrlKey: true });
    await user.click(screen.getByRole("button", { name: "Cerrar búsqueda" }));
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
  });
});
