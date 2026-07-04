import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ItemCard } from "../ItemCard";
import type { ItemSummary } from "../../types";

const item: ItemSummary = {
  id: "item-1",
  category: "login",
  title: "GitHub",
  favorite: false,
  created_at: 1,
  updated_at: 2,
};

describe("ItemCard", () => {
  it("toggles favorite star without opening the item", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onToggleFavorite = vi.fn();

    render(
      <ItemCard
        item={item}
        viewMode="list"
        onSelect={onSelect}
        onToggleFavorite={onToggleFavorite}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Marcar GitHub como favorito" }));

    expect(onToggleFavorite).toHaveBeenCalledWith(item, true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("uses grid card layout when viewMode is grid", () => {
    render(
      <ItemCard
        item={{ ...item, favorite: true }}
        viewMode="grid"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
      />,
    );

    expect(screen.getByTestId("item-card")).toHaveAttribute("data-view-mode", "grid");
    expect(screen.getByRole("button", { name: "Quitar GitHub de favoritos" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
