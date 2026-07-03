import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, waitFor, act } from "@testing-library/react";

vi.mock("../../lib/tauri", () => ({
  listItems: vi.fn(),
  searchItems: vi.fn(),
}));

import { listItems } from "../../lib/tauri";
import { useViewStore } from "../../store/view";
import { ItemListContainer } from "../ItemListContainer";

function resetViewStore() {
  useViewStore.setState({
    current: "List",
    category: "login",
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
});
