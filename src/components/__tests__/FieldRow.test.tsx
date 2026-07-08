import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("../../lib/tauri", () => ({
  onVaultClipboardCleared: vi.fn(() => Promise.resolve(vi.fn())),
  VAULT_EVENTS: {
    locked: "vault://locked",
    idling: "vault://idling",
    clipboardCleared: "vault://clipboard-cleared",
  },
}));

import { FieldRow } from "../FieldRow";

describe("FieldRow", () => {
  it("starts multiline fields with a minimum of two rows", () => {
    render(
      <FieldRow
        label="Contenido"
        fieldName="content"
        value=""
        onChange={vi.fn()}
        multiline
      />,
    );

    expect(
      (screen.getByLabelText("Contenido") as HTMLTextAreaElement).rows,
    ).toBe(2);
  });

  it("auto-grows the textarea rows as the value gains newlines", () => {
    render(
      <FieldRow
        label="Notas"
        fieldName="notes"
        value={"line one\nline two\nline three\nline four"}
        onChange={vi.fn()}
        multiline
      />,
    );

    expect(
      (screen.getByLabelText("Notas") as HTMLTextAreaElement).rows,
    ).toBe(4);
  });

  // --- H+J.10 — REDCopyBelow: CopyButton below textarea for multiline ---
  it("renders CopyButton BELOW textarea (stacked) when multiline && onCopy", () => {
    render(
      <FieldRow
        label="Notas"
        fieldName="notes"
        value="some notes"
        onChange={vi.fn()}
        multiline
        onCopy={vi.fn()}
      />,
    );

    // The CopyButton should NOT be inside the flex items-stretch gap-2 row
    const flexRow = document.querySelector(".flex.items-stretch");
    expect(flexRow).not.toBeNull();

    // CopyButton is outside the flex row (sibling of the outer wrapper)
    const copyBtn = screen.getByLabelText("Copiar al portapapeles");
    expect(copyBtn).toBeInTheDocument();

    // CopyButton's parent should NOT be the flex row (it should be a sibling)
    // The flex row contains only the textarea, show/hide should not change for non-sensitive
    const flexContainer = document.querySelector(".flex.items-stretch.gap-2");
    expect(flexContainer?.contains(copyBtn)).toBeFalsy();
  });

  it("trailing slot stays inline for single-line sensitive fields", () => {
    render(
      <FieldRow
        label="Contraseña"
        fieldName="password"
        value="secret"
        onChange={vi.fn()}
        sensitive
        multiline={false}
        onCopy={vi.fn()}
        trailing={<button type="button">Generar</button>}
      />,
    );

    // The "Generar" button should be inside the flex row for single-line
    const flexRow = document.querySelector(".flex.items-stretch.gap-2");
    expect(flexRow).not.toBeNull();
    expect(flexRow?.textContent).toContain("Generar");
  });
});
