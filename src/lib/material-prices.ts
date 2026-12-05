export type MaterialSupplyPrice = {
  material_number: string;
  supply_date: string;
  quantity: number;
  amount: number;
};

/** Use the receipt quantity, never the remaining stock. */
export function receiptUnitPrice(receipt: MaterialSupplyPrice): number | null {
  if (!Number.isFinite(receipt.quantity) || receipt.quantity <= 0 || !Number.isFinite(receipt.amount) || receipt.amount < 0) return null;
  return receipt.amount / receipt.quantity;
}

export function canViewMaterialPrices(can: (permission: "materials_view" | "materials_prices_view") => boolean): boolean {
  return can("materials_view") && can("materials_prices_view");
}