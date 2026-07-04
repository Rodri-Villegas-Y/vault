import visaIcon from "../assets/brand-visa.svg";
import mastercardIcon from "../assets/brand-mastercard.svg";
import cardIcon from "../assets/brand-card.svg";

export type CardBrand = "visa" | "mastercard" | "card";

export function detectCardBrand(value: string): CardBrand {
  const digits = value.replace(/\D/g, "");

  if (digits.startsWith("4")) return "visa";

  const firstTwo = Number(digits.slice(0, 2));
  if (firstTwo >= 51 && firstTwo <= 55) return "mastercard";

  const firstFour = Number(digits.slice(0, 4));
  if (firstFour >= 2221 && firstFour <= 2720) return "mastercard";

  return "card";
}

export function cardBrandIcon(brand: CardBrand): string {
  if (brand === "visa") return visaIcon;
  if (brand === "mastercard") return mastercardIcon;
  return cardIcon;
}
