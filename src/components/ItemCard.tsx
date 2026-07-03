import type { ItemSummary } from "../types";
import { strings } from "../strings";

// ItemCard — presentational row for one item in the list.
//
// Shows the (already decrypted) title + a category badge. Cyberpunk styled:
// neon border that intensifies on hover with a cyan glow. The whole row is a
// button so it's keyboard-focusable and announces as a single control.
//
// Category → badge color map keeps the three fixed categories visually
// distinct (Login = cyan, Tarjeta = magenta, Nota = purple) without any
// tags/folders plumbing (spec: exactly three fixed categories).

export interface ItemCardProps {
  item: ItemSummary;
  onSelect: (item: ItemSummary) => void;
}

const CATEGORY_BADGE: Record<string, string> = {
  login: "text-cyber-neon border-cyber-neon/40",
  card: "text-cyber-magenta border-cyber-magenta/40",
  note: "text-cyber-purple border-cyber-purple/40",
};

function categoryLabel(c: string): string {
  if (c === "card") return strings.list.categoryCard;
  if (c === "note") return strings.list.categoryNote;
  return strings.list.categoryLogin;
}

export function ItemCard({ item, onSelect }: ItemCardProps) {
  const badge = CATEGORY_BADGE[item.category] ?? CATEGORY_BADGE.login;
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className="group flex w-full items-center gap-4 border border-cyber-neon/20 bg-cyber-panel/60 px-4 py-3 text-left font-mono transition-all hover:border-cyber-neon hover:shadow-neon"
      aria-label={`Abrir ${item.title}`}
    >
      <span
        className={`shrink-0 border px-2 py-0.5 text-xs uppercase tracking-widest ${badge}`}
      >
        {categoryLabel(item.category)}
      </span>
      <span className="flex-1 truncate text-sm text-cyber-neon/90 group-hover:text-glow-cyan">
        {item.title}
      </span>
    </button>
  );
}

export default ItemCard;
