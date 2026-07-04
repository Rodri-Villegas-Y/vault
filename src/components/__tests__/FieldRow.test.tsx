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
});
