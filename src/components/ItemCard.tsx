import type { ReactNode } from "react";
import { CreditCard, Hash, KeyRound, Link, StickyNote, UserRound } from "lucide-react";

import type { ItemSummary } from "../types";
import { strings } from "../strings";
import type { ViewMode } from "../store/view";
import { cardBrandIcon, detectCardBrand } from "../lib/cardBrand";
import { CopyButton } from "./CopyButton";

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
  /** Card BIN (first 6 digits) used only to detect the brand icon. */
  cardNumberForBrand?: string;
  /** Real last 4 digits of the card number, shown masked ("•••• 1234"). */
  cardLast4?: string;
  viewMode: ViewMode;
  onSelect: (item: ItemSummary) => void;
  onToggleFavorite: (item: ItemSummary, favorite: boolean) => void;
  onCopyField?: (item: ItemSummary, fieldName: "number" | "password" | "url") => Promise<void> | void;
}

const CATEGORY_BADGE: Record<string, string> = {
  login: "text-cyber-neon border-cyber-neon/40",
  card: "text-cyber-magenta border-cyber-magenta/40",
  note: "text-cyber-purple border-cyber-purple/40",
};

function categoryIcon(c: string): ReactNode {
  const cls = "h-4 w-4";
  if (c === "card") return <CreditCard className={cls} aria-hidden />;
  if (c === "note") return <StickyNote className={cls} aria-hidden />;
  return <UserRound className={cls} aria-hidden />;
}

function categoryLabel(c: string): string {
  if (c === "card") return strings.list.categoryCard;
  if (c === "note") return strings.list.categoryNote;
  return strings.list.categoryLogin;
}

export function ItemCard({
  item,
  cardNumberForBrand,
  cardLast4,
  viewMode,
  onSelect,
  onToggleFavorite,
  onCopyField,
}: ItemCardProps) {
  const badge = CATEGORY_BADGE[item.category] ?? CATEGORY_BADGE.login;
  const isGrid = viewMode === "grid";
  // In grid mode the header row keeps the category icon, card digits, copy
  // actions and star, while the title moves below it and grows to fill the
  // tile instead of leaving it empty.
  const gridTitle = isGrid;
  const rootClass = isGrid
    ? "group flex min-h-32 w-full flex-col items-start gap-3 border border-cyber-neon/20 bg-cyber-panel/60 px-4 py-4 text-left font-mono transition-all hover:border-cyber-neon hover:shadow-neon"
    : "group flex w-full items-center gap-4 border border-cyber-neon/20 bg-cyber-panel/60 px-4 py-3 text-left font-mono transition-all hover:border-cyber-neon hover:shadow-neon";

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        onSelect(item);
      }}
      className={rootClass}
      aria-label={`Abrir ${item.title}`}
      data-testid="item-card"
      data-view-mode={viewMode}
    >
      <span className="flex w-full items-center gap-3">
        <span
          role="img"
          aria-label={categoryLabel(item.category)}
          title={categoryLabel(item.category)}
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center border ${badge}`}
        >
          {categoryIcon(item.category)}
        </span>
        {gridTitle ? (
          <span className="flex-1" />
        ) : (
          <span className="flex-1 truncate text-sm text-cyber-neon/90 group-hover:text-glow-cyan">
            {item.title}
          </span>
        )}
        {item.category === "card" && (cardNumberForBrand || cardLast4) ? (
          <span className="flex shrink-0 items-center gap-2 text-xs text-cyber-neon/70">
            {cardNumberForBrand ? <BrandIcon digits={cardNumberForBrand} /> : null}
            {cardLast4 ? <span>{formatCardMasked(cardLast4)}</span> : null}
          </span>
        ) : null}
        {onCopyField ? (
          <RowCopyActions item={item} onCopyField={onCopyField} />
        ) : null}
        <span
          role="button"
          tabIndex={0}
          aria-label={
            item.favorite
              ? `Quitar ${item.title} de favoritos`
              : `Marcar ${item.title} como favorito`
          }
          aria-pressed={item.favorite}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(item, !item.favorite);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            onToggleFavorite(item, !item.favorite);
          }}
          className={
            "shrink-0 px-2 text-lg transition-colors " +
            (item.favorite
              ? "text-cyber-magenta text-glow-magenta"
              : "text-cyber-neon/40 hover:text-cyber-magenta")
          }
        >
          ★
        </span>
      </span>
      {gridTitle ? (
        <span
          data-testid="item-card-grid-title"
          className="flex w-full flex-1 items-center break-words text-xl font-bold uppercase leading-tight tracking-wider text-cyber-neon/90 group-hover:text-glow-cyan"
        >
          {item.title}
        </span>
      ) : null}
    </div>
  );
}

function RowCopyActions({
  item,
  onCopyField,
}: {
  item: ItemSummary;
  onCopyField: NonNullable<ItemCardProps["onCopyField"]>;
}) {
  const controls =
    item.category === "card"
      ? [
          {
            field: "number" as const,
            aria: `Copiar número de ${item.title}`,
            title: undefined,
            icon: <Hash className="h-4 w-4" />,
          },
        ]
      : item.category === "login"
        ? [
            {
              field: "password" as const,
              aria: `Copiar contraseña de ${item.title}`,
              title: strings.copy.password,
              icon: <KeyRound className="h-4 w-4" />,
            },
            {
              field: "url" as const,
              aria: `Copiar URL de ${item.title}`,
              title: strings.copy.url,
              icon: <Link className="h-4 w-4" />,
            },
          ]
        : [];

  if (controls.length === 0) return null;

  return (
    <span
      className="flex shrink-0 flex-wrap gap-2"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {controls.map((control) => (
        <CopyButton
          key={control.field}
          ariaLabel={control.aria}
          title={control.title}
          icon={control.icon}
          onCopy={() => onCopyField(item, control.field)}
        />
      ))}
    </span>
  );
}

function BrandIcon({ digits }: { digits: string }) {
  const brand = detectCardBrand(digits);
  const label = brand === "visa" ? "Visa" : brand === "mastercard" ? "Mastercard" : "Card";

  return (
    <img
      src={cardBrandIcon(brand)}
      alt={label}
      className="h-6 w-10 shrink-0 rounded-sm border border-cyber-neon/20 object-contain"
    />
  );
}

/** Show only the last 4 digits masked (e.g. "•••• 5122"). */
export function formatCardMasked(value: string): string {
  const digits = value.replace(/\D/g, "");
  const last4 = digits.slice(-4);
  return `•••• ${last4}`;
}

export function formatCardGrouped(value: string): string {
  return value.replace(/\D/g, "").replace(/(.{4})(?=.)/g, "$1 ");
}

export default ItemCard;
