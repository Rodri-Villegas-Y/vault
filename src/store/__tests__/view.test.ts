import { describe, expect, it, beforeEach } from "vitest";

import { useViewStore } from "../view";

function resetViewStore() {
  useViewStore.setState({
    current: "List",
    category: "login",
    viewMode: "list",
    listRevision: 0,
    editorContext: null,
  });
}

describe("viewStore", () => {
  beforeEach(resetViewStore);

  it("category persists across navigate('Editor') -> navigate('List')", () => {
    const store = useViewStore.getState() as unknown as {
      setCategory: (category: string) => void;
      navigate: (view: string, ctx?: { id?: string }) => void;
    };

    store.setCategory("note");
    store.navigate("Editor", { id: "abc" });
    store.navigate("List");

    expect(useViewStore.getState().category).toBe("note");
  });

  it("refreshList increments listRevision", () => {
    const store = useViewStore.getState() as unknown as {
      refreshList: () => void;
    };

    expect(useViewStore.getState().listRevision).toBe(0);
    store.refreshList();
    expect(useViewStore.getState().listRevision).toBe(1);
    store.refreshList();
    expect(useViewStore.getState().listRevision).toBe(2);
  });

  it("viewMode persists across navigate('Editor') -> navigate('List')", () => {
    const store = useViewStore.getState() as unknown as {
      setViewMode: (mode: string) => void;
      navigate: (view: string, ctx?: { id?: string }) => void;
    };

    store.setViewMode("grid");
    store.navigate("Editor", { id: "abc" });
    store.navigate("List");

    expect(useViewStore.getState().viewMode).toBe("grid");
  });
});
