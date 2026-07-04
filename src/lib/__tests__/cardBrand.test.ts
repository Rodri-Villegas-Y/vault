import { describe, expect, it } from "vitest";

import { detectCardBrand, cardBrandIcon } from "../cardBrand";

describe("detectCardBrand", () => {
  it("detect_brand_visa_mastercard_unknown", () => {
    expect(detectCardBrand("4111111111111111")).toBe("visa");
    expect(detectCardBrand("5555555555554444")).toBe("mastercard");
    expect(detectCardBrand("2221000000000009")).toBe("mastercard");
    expect(detectCardBrand("2720990000000000")).toBe("mastercard");
    expect(detectCardBrand("340000000000009")).toBe("card");
  });

  it("maps brands to stable asset paths", () => {
    expect(cardBrandIcon("visa")).toContain("brand-visa.svg");
    expect(cardBrandIcon("mastercard")).toContain("brand-mastercard.svg");
    expect(cardBrandIcon("card")).toContain("brand-card.svg");
  });
});
