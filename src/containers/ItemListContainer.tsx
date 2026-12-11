import { useEffect, useState } from "react";

import { ItemCard } from "../components/ItemCard";
import { copyField, listItems, searchItems, setFavorite } from "../lib/tauri";
import { strings } from "../strings";
import { useViewStore } from "../store/view";
import type { Category, ItemSummary } from "../types";

// ItemListContainer — data-fetching container for the List screen.
//
// Owns the list/search loading + error + empty states and delegates the
// presentation of each row to <ItemCard>. Container/presentational split
// (design.md) keeps <List> focused on layout + navigation while this
// component handles the IPC round-trip.
//
// Behavior:
//   - `query` empty  → `list_items(category)` (all items in the category).
//   - `query` non-empty → `search_items(query, category)` (title-only match).
//   - Re-fetches on every `category` or `query` change via an effect with a
//     cancellation flag so a stale in-flight result never overwrites a newer
//     one (e.g. when the user keeps typing).

export interface ItemListContainerProps {
  category: Category;
  query: string;
  onSelect: (item: ItemSummary) => void;
}

export function ItemListContainer({
  category,
  query,
  onSelect,
}: ItemListContainerProps) {
  const [items, setItems] = useState<ItemSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const listRevision = useViewStore((s) => s.listRevision);
  const viewMode = useViewStore((s) => s.viewMode);
  const refreshList = useViewStore((s) => s.refreshList);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const trimmed = query.trim();
    const promise =
      trimmed.length > 0 ? searchItems(trimmed, category) : listItems(category);
    promise
      .then((result) => {
        if (cancelled) return;
        setItems(result);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(strings.list.error);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category, query, listRevision]);

  async function handleToggleFavorite(item: ItemSummary, favorite: boolean) {
    await setFavorite(item.id, favorite);
    refreshList();
  }

  if (loading) {
    return <p className="text-sm text-cyber-neon/60">{strings.list.loading}</p>;
  }
  if (error) {
    return (
      <p role="alert" className="text-glow-magenta text-sm">
        {error}
      </p>
    );
  }
  if (items.length === 0) {
    return <p className="text-sm text-cyber-neon/60">{strings.list.empty}</p>;
  }
  return (
    <ul className={viewMode === "grid" ? "grid gap-3 sm:grid-cols-2" : "flex flex-col gap-2"}>
      {items.map((item) => (
        <li key={item.id}>
          <ItemCard
            item={item}
            cardNumberForBrand={item.card_first6}
            cardLast4={item.card_last4}
            viewMode={viewMode}
            onSelect={onSelect}
            onToggleFavorite={handleToggleFavorite}
            onCopyField={(row, fieldName) => copyField(row.id, fieldName)}
          />
        </li>
      ))}
    </ul>
  );
}

export default ItemListContainer;
