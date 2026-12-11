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

  // --- I.4 — REDRowCopy: login copy icons have title/aria-label tooltips ---

  it("login password-copy icon has title='contraseña' and Spanish aria-label", () => {
    render(
      <ItemCard
        item={item}
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={vi.fn()}
      />,
    );
    const passwordBtn = screen.getByLabelText("Copiar contraseña de GitHub");
    expect(passwordBtn).toHaveAttribute("title", "contraseña");
  });

  it("login url-copy icon has title='url' and Spanish aria-label", () => {
    render(
      <ItemCard
        item={item}
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={vi.fn()}
      />,
    );
    const urlBtn = screen.getByLabelText("Copiar URL de GitHub");
    expect(urlBtn).toHaveAttribute("title", "url");
  });

  it("card copy icon has aria-label and NO title (single field, no disambiguation)", () => {
    const cardItem: ItemSummary = {
      ...item,
      category: "card",
      title: "Personal Visa",
    };
    render(
      <ItemCard
        item={cardItem}
        cardNumberForBrand="4111111111111111"
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={vi.fn()}
      />,
    );
    const copyBtn = screen.getByLabelText("Copiar número de Personal Visa");
    // Card copy should NOT have a title attribute (no disambiguation needed)
    expect(copyBtn).not.toHaveAttribute("title");
  });

  // --- ui-polish-themes T1 (S1, S2) ---

  it("login copy buttons use a password icon and a URL icon (S1)", () => {
    render(
      <ItemCard
        item={item}
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={vi.fn()}
      />,
    );
    const passwordSvg = screen.getByLabelText("Copiar contraseña de GitHub").querySelector("svg");
    const urlSvg = screen.getByLabelText("Copiar URL de GitHub").querySelector("svg");
    expect(passwordSvg).toHaveClass("lucide-key-round");
    expect(urlSvg).toHaveClass("lucide-link");
  });

  it.each(["login", "card", "note"])(
    "%s card in grid mode shows a large title that fills the card body (S4)",
    (category) => {
      render(
        <ItemCard
          item={{ ...item, category, title: "Certificado SII" }}
          viewMode="grid"
          onSelect={vi.fn()}
          onToggleFavorite={vi.fn()}
        />,
      );
      const title = screen.getByTestId("item-card-grid-title");
      expect(title).toHaveTextContent("Certificado SII");
      expect(title).toHaveClass("flex-1");
      expect(screen.getAllByText("Certificado SII")).toHaveLength(1);
    },
  );

  it("grid login and card tiles keep their copy actions, brand and last 4 digits", () => {
    const { unmount } = render(
      <ItemCard
        item={item}
        viewMode="grid"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Copiar contraseña de GitHub")).toBeInTheDocument();
    expect(screen.getByLabelText("Copiar URL de GitHub")).toBeInTheDocument();
    unmount();

    render(
      <ItemCard
        item={{ ...item, category: "card", title: "Scotia" }}
        cardNumberForBrand="411122"
        cardLast4="0838"
        viewMode="grid"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={vi.fn()}
      />,
    );
    expect(screen.getByText("•••• 0838")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Visa" })).toBeInTheDocument();
    expect(screen.getByLabelText("Copiar número de Scotia")).toBeInTheDocument();
  });

  it("login card in list mode keeps the inline title", () => {
    render(
      <ItemCard item={item} viewMode="list" onSelect={vi.fn()} onToggleFavorite={vi.fn()} />,
    );
    expect(screen.queryByTestId("item-card-grid-title")).not.toBeInTheDocument();
    expect(screen.getByText("GitHub")).toBeInTheDocument();
  });

  it("note card in list mode keeps the inline title", () => {
    render(
      <ItemCard
        item={{ ...item, category: "note", title: "Docker" }}
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("item-card-grid-title")).not.toBeInTheDocument();
    expect(screen.getByText("Docker")).toBeInTheDocument();
  });

  it("card row shows the real last 4 digits, not digits 3-6 of the BIN (S3)", () => {
    render(
      <ItemCard
        item={{ ...item, category: "card", title: "Scotia" }}
        cardNumberForBrand="411122"
        cardLast4="0838"
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
      />,
    );
    expect(screen.getByText("•••• 0838")).toBeInTheDocument();
    expect(screen.queryByText("•••• 1122")).not.toBeInTheDocument();
  });

  it("card row without last 4 digits shows no masked number", () => {
    render(
      <ItemCard
        item={{ ...item, category: "card", title: "Scotia" }}
        cardNumberForBrand="411122"
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
      />,
    );
    expect(screen.queryByText(/••••/)).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Visa" })).toBeInTheDocument();
  });

  it("card copy button uses a number icon (S3)", () => {
    render(
      <ItemCard
        item={{ ...item, category: "card", title: "Personal Visa" }}
        cardNumberForBrand="411111"
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={vi.fn()}
      />,
    );
    const svg = screen.getByLabelText("Copiar número de Personal Visa").querySelector("svg");
    expect(svg).toHaveClass("lucide-hash");
  });

  it.each([
    ["login", "Login", "lucide-user-round"],
    ["card", "Tarjeta", "lucide-credit-card"],
    ["note", "Nota", "lucide-sticky-note"],
  ])("%s row shows a category icon instead of a text badge (S2)", (category, label, iconClass) => {
    render(
      <ItemCard
        item={{ ...item, category }}
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
      />,
    );
    const icon = screen.getByRole("img", { name: label });
    expect(icon).toHaveAttribute("title", label);
    expect(icon.querySelector("svg")).toHaveClass(iconClass);
    expect(screen.queryByText(label)).not.toBeInTheDocument();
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
        cardNumberForBrand="411111"
        cardLast4="1111"
        viewMode="list"
        onSelect={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopyField={onCopyField}
      />,
    );

    expect(screen.getByText("•••• 1111")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copiar número de Personal Visa" }));

    expect(onCopyField).toHaveBeenCalledWith(cardItem, "number");
  });
});
