import { Prisma } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import type { AuthContext, TransferDependencies } from "../transfers/contracts.js";
import {
  InsufficientStockError,
  LedgerService,
  ReservedStockError,
} from "./ledger.service.js";

type StockDependencies = Pick<
  TransferDependencies,
  "prisma" | "authContext" | "catalog" | "stockEventPublisher"
>;

export const MANUAL_ADJUSTMENT_REASONS = [
  "damaged",
  "stained",
  "theft_suspected",
  "miscount",
  "found",
  "sample",
  "other",
] as const;

export type ManualAdjustmentReason = (typeof MANUAL_ADJUSTMENT_REASONS)[number];

interface StockRow {
  skuId: string;
  siteId: string;
  siteCode?: string;
  siteName?: string;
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
    const prisma = this.dependencies.prisma;
    const [balances, movements, dispatchedLines, dbVariants, dbSites] = await Promise.all([
      prisma.stockBalance.findMany({
        where: { companyId },
        select: { skuId: true },
        distinct: ["skuId"],
      }),
      prisma.stockMovement.findMany({
        where: { companyId },
        select: { skuId: true },
        distinct: ["skuId"],
      }),
      prisma.transferLine.findMany({
        where: {
          companyId,
          transfer: { companyId, status: "DISPATCHED" },
        },
        select: { skuId: true },
        distinct: ["skuId"],
      }),
      typeof prisma.itemVariant?.findMany === "function"
        ? prisma.itemVariant.findMany({
            where: { companyId, styleId: productId },
            select: { id: true },
          })
        : Promise.resolve([]),
      typeof prisma.site?.findMany === "function"
        ? prisma.site.findMany({
            where: { companyId },
            select: { id: true, code: true, name: true },
          })
        : Promise.resolve([]),
    ]);

    const siteById = new Map(dbSites.map((s) => [s.id, s]));
    const candidateSkuIds = new Set([
      ...balances.map(({ skuId }) => skuId),
      ...movements.map(({ skuId }) => skuId),
      ...dispatchedLines.map(({ skuId }) => skuId),
      ...dbVariants.map(({ id }) => id),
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
    const [siteBalances, movementTotals, inTransitLines] = await this.dependencies.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.stockBalance.findMany({
            where: { companyId, skuId: { in: skuIds } },
          }),
          tx.stockMovement.groupBy({
            by: ["skuId", "siteId"],
            where: { companyId, skuId: { in: skuIds } },
            _sum: { quantityDelta: true },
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
    const balanceBySiteAndSku = new Map(
      siteBalances.map((balance) => [
        `${balance.skuId}:${balance.siteId}`,
        balance,
      ]),
    );

    const enrichSite = (siteId: string) => {
      const site = siteById.get(siteId);
      return site ? { siteCode: site.code ?? undefined, siteName: site.name } : {};
    };

    for (const total of movementTotals) {
      const key = `${total.skuId}:${total.siteId}`;
      const sku = skuById.get(total.skuId);
      if (!sku) continue;
      const balance = balanceBySiteAndSku.get(key);
      const onHand = total._sum.quantityDelta ?? 0;
      const onHold = balance?.onHold ?? 0;
      const atTailor = balance?.atTailor ?? 0;
      rows.set(key, {
        skuId: total.skuId,
        siteId: total.siteId,
        ...enrichSite(total.siteId),
        styleCode: sku.styleCode,
        colourCode: sku.colourCode,
        sizeCode: sku.sizeCode,
        on_hand: onHand,
        in_transit: 0,
        on_hold: onHold,
        at_tailor: atTailor,
        available: onHand - onHold - atTailor,
      });
    }

    for (const balance of siteBalances) {
      const key = `${balance.skuId}:${balance.siteId}`;
      if (rows.has(key)) continue;
      const sku = skuById.get(balance.skuId);
      if (!sku) continue;
      rows.set(key, {
        skuId: balance.skuId,
        siteId: balance.siteId,
        ...enrichSite(balance.siteId),
        styleCode: sku.styleCode,
        colourCode: sku.colourCode,
        sizeCode: sku.sizeCode,
        on_hand: 0,
        in_transit: 0,
        on_hold: balance.onHold,
        at_tailor: balance.atTailor,
        available: -balance.onHold - balance.atTailor,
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
        ...enrichSite(line.transfer.toSiteId),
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
      userId: string;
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
        userId: true,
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
          userId: movement.userId,
          runningBalance,
        };
      }),
    };
  }

  private async verifySiteAndSku(
    actor: AuthContext,
    siteId: string,
    skuId: string,
  ): Promise<{ mrp: number }> {
    const sku = await this.dependencies.catalog.findSku(actor.companyId, skuId);
    if (!sku || sku.companyId !== actor.companyId) {
      throw new AppError(404, "NOT_FOUND", "SKU not found.");
    }

    let mrp = 0;
    if (typeof this.dependencies.prisma.itemVariant?.findUnique === "function") {
      const variant = await this.dependencies.prisma.itemVariant.findUnique({
        where: { id: skuId },
        select: { mrp: true },
      });
      if (variant) {
        mrp = Number(variant.mrp);
      }
    }

    if (typeof this.dependencies.prisma.site?.findUnique === "function") {
      const site = await this.dependencies.prisma.site.findUnique({
        where: { id: siteId },
        select: { companyId: true, isActive: true },
      });
      if (site && site.companyId !== actor.companyId) {
        throw new AppError(404, "NOT_FOUND", "Site not found.");
      }
      if (site && !site.isActive) {
        throw new AppError(409, "SITE_INACTIVE", "Site is inactive.");
      }
    }

    return { mrp };
  }

  private mapLedgerError(
    error: unknown,
    insufficientMessage: string,
    reservedMessage: string,
  ): never {
    if (error instanceof ReservedStockError) {
      throw new AppError(409, "STOCK_HELD_OR_AT_TAILOR", reservedMessage);
    }
    if (error instanceof InsufficientStockError) {
      throw new AppError(409, "INSUFFICIENT_STOCK", insufficientMessage);
    }
    throw error;
  }

  async adjustStock(
    actor: AuthContext,
    input: {
      siteId: string;
      skuId: string;
      quantityDelta: number;
      reason: ManualAdjustmentReason;
      note?: string;
    },
  ) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Manual stock adjustments require store, godown, or admin permissions.",
    );
    requireSiteAccess(actor, input.siteId);

    if (!Number.isInteger(input.quantityDelta) || input.quantityDelta === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "quantityDelta must be a non-zero integer.");
    }
    if (input.reason === "other" && !input.note?.trim()) {
      throw new AppError(400, "VALIDATION_ERROR", "Reason 'other' requires an explanation note.");
    }
    if (input.reason === "found" && input.quantityDelta < 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Found stock adjustments must be positive.");
    }
    if (
      (input.reason === "damaged" ||
        input.reason === "stained" ||
        input.reason === "theft_suspected" ||
        input.reason === "sample") &&
      input.quantityDelta > 0
    ) {
      throw new AppError(400, "VALIDATION_ERROR", `Reason '${input.reason}' must be a negative deduction.`);
    }

    const { mrp } = await this.verifySiteAndSku(actor, input.siteId, input.skuId);
    const absQty = Math.abs(input.quantityDelta);
    const totalMrpValue = absQty * mrp;
    if ((absQty > 20 || totalMrpValue > 25000) && actor.role !== "administrator") {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Adjustments above 20 pieces or Rs. 25,000 MRP value require administrator approval.",
      );
    }

    const ledger = new LedgerService(
      this.dependencies.prisma,
      this.dependencies.stockEventPublisher,
    );
    const reasonText = input.note?.trim()
      ? `${input.reason}: ${input.note.trim()}`
      : input.reason;

    let movement;
    try {
      movement = await this.dependencies.prisma.$transaction((tx) =>
        ledger.postMovement(tx, {
          companyId: actor.companyId,
          skuId: input.skuId,
          siteId: input.siteId,
          quantityDelta: input.quantityDelta,
          type: "ADJUSTMENT",
          reason: reasonText,
          userId: actor.userId,
        }),
      );
    } catch (error) {
      this.mapLedgerError(
        error,
        "There is not enough on-hand stock for this adjustment.",
        "Some stock is held for a customer or at the tailor.",
      );
    }

    await ledger.publishCommittedMovement(movement);
    return movement;
  }

  async recordDailySale(
    actor: AuthContext,
    input: {
      siteId: string;
      lines: Array<{ skuId: string; quantity: number }>;
      note?: string;
    },
  ) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Recording sales requires store, godown, or admin permissions.",
    );
    requireSiteAccess(actor, input.siteId);

    for (const line of input.lines) {
      await this.verifySiteAndSku(actor, input.siteId, line.skuId);
    }

    const ledger = new LedgerService(
      this.dependencies.prisma,
      this.dependencies.stockEventPublisher,
    );
    const reason = input.note?.trim() ? `daily_sale: ${input.note.trim()}` : "daily_sale";

    let movements;
    try {
      movements = await this.dependencies.prisma.$transaction(async (tx) => {
        const created = [];
        for (const line of input.lines) {
          const movement = await ledger.postMovement(tx, {
            companyId: actor.companyId,
            skuId: line.skuId,
            siteId: input.siteId,
            quantityDelta: -line.quantity,
            type: "SALE",
            reason,
            userId: actor.userId,
          });
          created.push(movement);
        }
        return created;
      });
    } catch (error) {
      this.mapLedgerError(
        error,
        "There is not enough available stock for this sale.",
        "A piece on hold for a customer or at the tailor is not available for sale.",
      );
    }

    for (const movement of movements) {
      await ledger.publishCommittedMovement(movement);
    }
    return movements;
  }
}
