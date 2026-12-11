
export interface Inventory {
  style: string;
  colour: string;
  size: string;
  quantity: number;
  customerHold: number;
  tailorHold: number;
}

export function getAvailableStock(item: Inventory): number {
  return item.quantity - item.customerHold - item.tailorHold;
}

export function isStockAvailable(item: Inventory): boolean {
  return getAvailableStock(item) > 0;
}
