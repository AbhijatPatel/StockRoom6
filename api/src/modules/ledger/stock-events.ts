import type { StockMovement } from "@prisma/client";

export interface StockChangedEvent {
  companyId: string;
  skuId: string;
  siteId: string;
  movementId: string;
  quantityDelta: number;
  type: string;
  occurredAt: string;
}

export interface IStockEventPublisher {
  publishStockChanged(event: StockChangedEvent): Promise<void> | void;
}

export function toStockChangedEvent(movement: StockMovement): StockChangedEvent {
  return {
    companyId: movement.companyId,
    skuId: movement.skuId,
    siteId: movement.siteId,
    movementId: movement.id,
    quantityDelta: movement.quantityDelta,
    type: movement.type,
    occurredAt: movement.occurredAt.toISOString(),
  };
}
