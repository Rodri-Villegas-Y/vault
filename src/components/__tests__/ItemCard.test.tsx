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

  it("renders Visa, Mastercard, and generic card brand icons from supplied card digits", () => {
    const renderCard = (number: string, title: string) =>
      render(
        <ItemCard
          item={{ ...item, category: "card", title }}
          cardNumberForBrand={number}
          viewMode="list"
          onSelect={vi.fn()}
          onToggleFavorite={vi.fn()}
        />,
      );

    const { unmount: unmountVisa } = renderCard("4111111111111111", "Visa Card");
    expect(screen.getByRole("img", { name: "Visa" })).toHaveAttribute(
      "src",
      expect.stringContaining("brand-visa.svg"),
    );
    unmountVisa();

    const { unmount: unmountMc } = renderCard("5555555555554444", "MC Card");
    expect(screen.getByRole("img", { name: "Mastercard" })).toHaveAttribute(
      "src",
      expect.stringContaining("brand-mastercard.svg"),
    );
    unmountMc();

    renderCard("340000000000009", "Unknown Card");
    expect(screen.getByRole("img", { name: "Card" })).toHaveAttribute(
      "src",
      expect.stringContaining("brand-card.svg"),
    );
  });

  it("login row copies password and url; card row offers grouped + raw copy", async () => {
    const user = userEvent.setup();
    const onCopyField = vi.fn().mockResolvedValue(undefined);

    const { unmount } = render(
      <ItemCard
        item={item}
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={onCopyField}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Copiar contraseña de GitHub" }));
    await user.click(screen.getByRole("button", { name: "Copiar URL de GitHub" }));

    expect(onCopyField).toHaveBeenCalledWith(item, "password");
    expect(onCopyField).toHaveBeenCalledWith(item, "url");
    unmount();

    const cardItem = { ...item, category: "card", title: "Personal Visa" };
    render(
      <ItemCard
        item={cardItem}
        cardNumberForBrand="4111111111111111"
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={onCopyField}
      />,
    );

    expect(screen.getByText("4111 1111 1111 1111")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copiar número de Personal Visa" }));

    expect(onCopyField).toHaveBeenCalledWith(cardItem, "number");
  });
});
