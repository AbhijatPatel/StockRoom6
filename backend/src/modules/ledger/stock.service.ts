import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import type { AuthContext, TransferDependencies } from "../transfers/contracts.js";

type StockDependencies = Pick<
  TransferDependencies,
  "prisma" | "authContext" | "catalog"
>;

interface StockRow {
  skuId: string;
  siteId: string;
  styleCode?: string;
  colourCode: string;
  sizeCode: string;
  on_hand: number;
  in_transit: number;
  on_hold: number;
  at_tailor: number;
  available: number;
}

export class StockService {
  constructor(private readonly dependencies: StockDependencies) {}

  async byProduct(actor: AuthContext, productId: string): Promise<StockRow[]> {
    const companyId = actor.companyId;
    const [balances, dispatchedLines] = await Promise.all([
      this.dependencies.prisma.stockBalance.findMany({
        where: { companyId },
        select: { skuId: true },
        distinct: ["skuId"],
      }),
      this.dependencies.prisma.transferLine.findMany({
        where: {
          companyId,
          transfer: { companyId, status: "DISPATCHED" },
        },
        select: { skuId: true },
        distinct: ["skuId"],
      }),
    ]);

    const candidateSkuIds = new Set([
      ...balances.map(({ skuId }) => skuId),
      ...dispatchedLines.map(({ skuId }) => skuId),
    ]);
    const skus = await Promise.all(
      [...candidateSkuIds].map((skuId) =>
        this.dependencies.catalog.findSku(companyId, skuId),
      ),
    );
    const matchingSkus = skus.filter(
      (sku): sku is NonNullable<typeof sku> =>
        sku !== null &&
        sku.companyId === companyId &&
        sku.styleId === productId,
    );
    if (matchingSkus.length === 0) {
      throw new AppError(404, "NOT_FOUND", "Product not found.");
    }

    const skuById = new Map(matchingSkus.map((sku) => [sku.id, sku]));
    const skuIds = [...skuById.keys()];
    const [siteBalances, inTransitLines] = await this.dependencies.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.stockBalance.findMany({
            where: { companyId, skuId: { in: skuIds } },
          }),
          tx.transferLine.findMany({
            where: {
              companyId,
              skuId: { in: skuIds },
              transfer: { companyId, status: "DISPATCHED" },
            },
            select: {
              skuId: true,
              quantityDispatched: true,
              quantityReceived: true,
              transfer: { select: { toSiteId: true } },
            },
          }),
        ]),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const rows = new Map<string, StockRow>();
    for (const balance of siteBalances) {
      const sku = skuById.get(balance.skuId);
      if (!sku) continue;
      rows.set(`${balance.skuId}:${balance.siteId}`, {
        skuId: balance.skuId,
        siteId: balance.siteId,
        styleCode: sku.styleCode,
        colourCode: sku.colourCode,
        sizeCode: sku.sizeCode,
        on_hand: balance.onHand,
        in_transit: 0,
        on_hold: balance.onHold,
        at_tailor: balance.atTailor,
        available: balance.onHand - balance.onHold - balance.atTailor,
      });
    }

    for (const line of inTransitLines) {
      const remaining = line.quantityDispatched - (line.quantityReceived ?? 0);
      if (remaining <= 0) continue;

      const key = `${line.skuId}:${line.transfer.toSiteId}`;
      const existing = rows.get(key);
      if (existing) {
        existing.in_transit += remaining;
        continue;
      }

      const sku = skuById.get(line.skuId);
      if (!sku) continue;
      rows.set(key, {
        skuId: line.skuId,
        siteId: line.transfer.toSiteId,
        styleCode: sku.styleCode,
        colourCode: sku.colourCode,
        sizeCode: sku.sizeCode,
        on_hand: 0,
        in_transit: remaining,
        on_hold: 0,
        at_tailor: 0,
        available: 0,
      });
    }

    return [...rows.values()].sort(
      (left, right) =>
        left.colourCode.localeCompare(right.colourCode) ||
        left.sizeCode.localeCompare(right.sizeCode) ||
        left.siteId.localeCompare(right.siteId),
    );
  }

  async card(
    actor: AuthContext,
    skuId: string,
    siteId: string,
  ): Promise<{
    skuId: string;
    siteId: string;
    movements: Array<{
      movementId: string;
      type: string;
      reason: string;
      quantityDelta: number;
      occurredAt: Date;
      runningBalance: number;
    }>;
  }> {
    const sku = await this.dependencies.catalog.findSku(actor.companyId, skuId);
    if (!sku || sku.companyId !== actor.companyId) {
      throw new AppError(404, "NOT_FOUND", "SKU not found.");
    }

    const movements = await this.dependencies.prisma.stockMovement.findMany({
      where: { companyId: actor.companyId, skuId, siteId },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        type: true,
        reason: true,
        quantityDelta: true,
        occurredAt: true,
      },
    });

    let runningBalance = 0;
    return {
      skuId,
      siteId,
      movements: movements.map((movement) => {
        runningBalance += movement.quantityDelta;
        return {
          movementId: movement.id,
          type: movement.type,
          reason: movement.reason,
          quantityDelta: movement.quantityDelta,
          occurredAt: movement.occurredAt,
          runningBalance,
        };
      }),
    };
  }
}
