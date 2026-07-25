import { useEffect, useRef, useState } from "react";
import { LayoutGrid, List as ListIcon, Plus } from "lucide-react";

import { IconButton } from "../components/IconButton";
import { ItemListContainer } from "../containers/ItemListContainer";
import { NeonButton } from "../components/NeonButton";
import { NeonInput } from "../components/NeonInput";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";
import type { Category, ItemSummary } from "../types";

// List screen — main screen after unlock (item-management spec).
//
// Replaces the Unit 5 stub. Shows the three fixed category filters
// (Login / Tarjeta / Nota), a title-search input, the item list for the
// selected category, and a "Nuevo" button that opens the Editor for a new
// item in the currently selected category. Clicking an item opens the
// Editor on that item's id.
//
// Data fetching + loading/error/empty states live in <ItemListContainer>;
// this screen owns layout, the category state, the query state, and
// navigation. The lock button from the stub is kept so the user can still
// manually end the session.

const CATEGORIES: ReadonlyArray<{ key: Category; label: string }> = [
  { key: "login", label: strings.list.categoryLogin },
  { key: "card", label: strings.list.categoryCard },
  { key: "note", label: strings.list.categoryNote },
];

export function List() {
  const lock = useSessionStore((s) => s.lock);
  const navigate = useViewStore((s) => s.navigate);
  const category = useViewStore((s) => s.category);
  const setCategory = useViewStore((s) => s.setCategory);
  const viewMode = useViewStore((s) => s.viewMode);
  const setViewMode = useViewStore((s) => s.setViewMode);
  const [query, setQuery] = useState("");
  // NeonInput is a forwardRef component (see NeonInput.tsx) so the screen can
  // focus the search field directly when the user switches category tabs or
  // returns to List from a deeper screen (Editor/Settings/etc.).
  const searchRef = useRef<HTMLInputElement | null>(null);

  // Focus the search input on mount and on every category change. The
  // List view unmounts when navigating to Editor/Settings, so this effect
  // also fires on the Editor → List return path, restoring focus to the
  // search field for "type to filter" continuity. Re-clicking the active
  // tab does not change `category`, so the effect does not re-fire.
  useEffect(() => {
    searchRef.current?.focus();
  }, [category]);

  function handleSelect(item: ItemSummary) {
    navigate("Editor", { id: item.id });
  }

  function handleNew() {
    // "Nuevo" seeds the new item with the currently selected category so the
    // user doesn't have to re-pick it in the Editor.
    navigate("Editor", { category });
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col bg-cyber-bg px-6 py-8 font-mono">
      <header className="relative z-10 mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-glow-cyan text-3xl font-bold tracking-widest">
          {strings.app.title}
        </h1>
        <div className="flex flex-wrap gap-2">
          <NeonButton variant="ghost" onClick={() => navigate("Import")}>
            {strings.list.import}
          </NeonButton>
          <NeonButton variant="ghost" onClick={() => navigate("Settings")}>
            {strings.list.settings}
          </NeonButton>
          <NeonButton variant="ghost" onClick={() => navigate("Export")}>
            {strings.list.export}
          </NeonButton>
          <NeonButton variant="danger" onClick={() => void lock()}>
            {strings.list.lock}
          </NeonButton>
        </div>
      </header>

      <div
        data-testid="list-panel"
        className="panel relative z-10 mx-auto flex w-full max-w-full flex-col gap-4 p-6 md:max-w-2xl"
      >
        <div data-testid="category-tabs" className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setCategory(c.key)}
              aria-pressed={category === c.key}
              className={
                "flex-1 border px-3 py-2 text-xs uppercase tracking-widest transition-all " +
                (category === c.key
                  ? "border-cyber-neon text-cyber-neon shadow-neon"
                  : "border-cyber-neon/20 text-cyber-neon/50 hover:border-cyber-neon/50")
              }
            >
              {c.label}
            </button>
          ))}
        </div>

        <NeonInput
          ref={searchRef}
          type="search"
          value={query}
          placeholder={strings.list.searchPlaceholder}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={strings.list.searchPlaceholder}
        />

        <div className="flex flex-wrap justify-between gap-2">
          <div className="flex gap-2" aria-label="Modo de vista">
            <IconButton
              icon={<ListIcon className="h-4 w-4" />}
              aria-label={strings.list.iconAriaLabels.viewList}
              title={strings.list.viewList}
              variant="ghost"
              size="sm"
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
              className={
                viewMode === "list"
                  ? "border-cyber-neon text-cyber-neon shadow-neon"
                  : "border-cyber-neon/20 text-cyber-neon/50 hover:border-cyber-neon/50"
              }
            />
            <IconButton
              icon={<LayoutGrid className="h-4 w-4" />}
              aria-label={strings.list.iconAriaLabels.viewGrid}
              title={strings.list.viewGrid}
              variant="ghost"
              size="sm"
              aria-pressed={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
              className={
                viewMode === "grid"
                  ? "border-cyber-neon text-cyber-neon shadow-neon"
                  : "border-cyber-neon/20 text-cyber-neon/50 hover:border-cyber-neon/50"
              }
            />
          </div>
          <IconButton
            icon={<Plus className="h-4 w-4" />}
            aria-label={strings.list.iconAriaLabels.newItem}
            title={strings.list.new}
            variant="primary"
            size="sm"
            onClick={handleNew}
          />
        </div>

        <ItemListContainer
          category={category}
          query={query}
          onSelect={handleSelect}
        />
      </div>
    </main>
  );
}

export default List;
