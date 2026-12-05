import { describe, expect, it } from "vitest";
import { canViewMaterialPrices, receiptUnitPrice } from "./material-prices";

describe("material unit prices", () => {
  it("divides the latest receipt amount by the supplied quantity", () => {
    expect(receiptUnitPrice({ material_number: "1300013047", supply_date: "2026-10-31", quantity: 3, amount: 207000 })).toBe(69000);
  });
  it("does not derive a receipt price from a withdrawal or zero quantity", () => {
    expect(receiptUnitPrice({ material_number: "A", supply_date: "2026-10-31", quantity: -3, amount: 207000 })).toBeNull();
    expect(receiptUnitPrice({ material_number: "A", supply_date: "2026-10-31", quantity: 0, amount: 0 })).toBeNull();
  });
  it("requires the user's price permission in addition to material access", () => {
    expect(canViewMaterialPrices((key) => new Set(["materials_view"]).has(key))).toBe(false);
    expect(canViewMaterialPrices((key) => new Set(["materials_prices_view"]).has(key))).toBe(false);
    expect(canViewMaterialPrices((key) => new Set(["materials_view", "materials_prices_view"]).has(key))).toBe(true);
  });
});