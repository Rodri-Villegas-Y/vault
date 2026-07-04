import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../lib/tauri", () => ({
  copyField: vi.fn(),
  listItems: vi.fn(),
  onVaultClipboardCleared: vi.fn(() => Promise.resolve(() => undefined)),
  searchItems: vi.fn(),
  setFavorite: vi.fn(),
}));

import { copyField, listItems, setFavorite } from "../../lib/tauri";
import { useViewStore } from "../../store/view";
import { ItemListContainer } from "../ItemListContainer";

function resetViewStore() {
  useViewStore.setState({
    current: "List",
    category: "login",
    viewMode: "list",
    listRevision: 0,
    editorContext: null,
  });
}

describe("ItemListContainer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetViewStore();
  });

  it("refetches when viewStore.refreshList is called", async () => {
    vi.mocked(listItems).mockResolvedValue([]);

    render(
      <ItemListContainer
        category="login"
        query=""
        onSelect={vi.fn()}
      />,
    );

    await waitFor(() => expect(listItems).toHaveBeenCalledTimes(1));

    act(() => {
      (useViewStore.getState() as unknown as { refreshList: () => void }).refreshList();
    });

    await waitFor(() => expect(listItems).toHaveBeenCalledTimes(2));
  });

  it("toggles favorite star and re-sorts within active category", async () => {
    vi.mocked(listItems)
      .mockResolvedValueOnce([
        { id: "b", category: "login", title: "Beta", favorite: false, created_at: 1, updated_at: 1 },
        { id: "a", category: "login", title: "Alpha", favorite: false, created_at: 1, updated_at: 2 },
      ])
      .mockResolvedValueOnce([
        { id: "a", category: "login", title: "Alpha", favorite: true, created_at: 1, updated_at: 3 },
        { id: "b", category: "login", title: "Beta", favorite: false, created_at: 1, updated_at: 1 },
      ]);
    vi.mocked(setFavorite).mockResolvedValue(undefined);

    const { getAllByTestId, getByRole } = render(
      <ItemListContainer category="login" query="" onSelect={vi.fn()} />,
    );

    await waitFor(() => expect(getAllByTestId("item-card").map((n) => n.textContent)).toEqual([
      expect.stringContaining("Beta"),
      expect.stringContaining("Alpha"),
    ]));

    await userEvent.click(getByRole("button", { name: "Marcar Alpha como favorito" }));

    await waitFor(() => expect(setFavorite).toHaveBeenCalledWith("a", true));
    await waitFor(() => expect(listItems).toHaveBeenCalledTimes(2));
    expect(getAllByTestId("item-card").map((n) => n.textContent)).toEqual([
      expect.stringContaining("Alpha"),
      expect.stringContaining("Beta"),
    ]);
  });

  it("routes login row copy actions through copyField", async () => {
    vi.mocked(listItems).mockResolvedValue([
      { id: "a", category: "login", title: "Alpha", favorite: false, created_at: 1, updated_at: 2 },
    ]);
    vi.mocked(copyField).mockResolvedValue(undefined);

    const { getByRole } = render(
      <ItemListContainer category="login" query="" onSelect={vi.fn()} />,
    );

    await waitFor(() => expect(getByRole("button", { name: "Copiar contraseña de Alpha" })).toBeInTheDocument());
    await userEvent.click(getByRole("button", { name: "Copiar contraseña de Alpha" }));
    await userEvent.click(getByRole("button", { name: "Copiar URL de Alpha" }));

    expect(copyField).toHaveBeenCalledWith("a", "password");
    expect(copyField).toHaveBeenCalledWith("a", "url");
  });
});
