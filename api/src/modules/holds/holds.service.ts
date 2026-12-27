import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import type { IStockEventPublisher } from "../ledger/stock-events.js";
import type { AuthContext } from "../transfers/contracts.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_HOLD_DAYS = 3;
export const HOLD_EXTENSION_DAYS = 2;

export async function expireDueHolds(
  prisma: PrismaClient,
  companyId?: string,
  now = new Date(),
) {
  const dueHolds = await prisma.customerHold.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      status: "ACTIVE",
      expiresAt: { lte: now },
    },
    orderBy: [{ expiresAt: "asc" }],
  });

  if (dueHolds.length === 0) {
    return [];
  }

  const expired = [];
  for (const hold of dueHolds) {
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.customerHold.updateMany({
        where: { id: hold.id, status: "ACTIVE" },
        data: { status: "EXPIRED", releasedAt: now },
      });
      if (updated.count === 0) {
        return null;
      }
      if (hold.ownershipType !== "SALE_OR_RETURN") {
        const existingBalance = await tx.stockBalance.findUnique({
          where: {
            companyId_skuId_siteId: {
              companyId: hold.companyId,
              skuId: hold.skuId,
              siteId: hold.siteId,
            },
          },
        });
        if (existingBalance) {
          await tx.stockBalance.update({
            where: { id: existingBalance.id },
            data: {
              onHold: Math.max(0, existingBalance.onHold - hold.quantity),
            },
          });
        }
      }
      return tx.customerHold.findUnique({ where: { id: hold.id } });
    });
    if (result) {
      expired.push(result);
    }
  }

  return expired;
}

export class HoldsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly stockEventPublisher?: IStockEventPublisher,
  ) {}

  async listHolds(
    actor: AuthContext,
    filters?: { siteId?: string; status?: string },
  ) {
    await expireDueHolds(this.prisma, actor.companyId);
    return this.prisma.customerHold.findMany({
      where: {
        companyId: actor.companyId,
        ...(filters?.siteId ? { siteId: filters.siteId } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
      },
      orderBy: [{ placedAt: "desc" }],
    });
  }

  async placeHold(
    actor: AuthContext,
    input: {
      siteId: string;
      skuId: string;
      quantity: number;
      customerName: string;
      customerPhone: string;
      placedAt?: Date;
      ownershipType?: "OWNED" | "SALE_OR_RETURN";
    },
  ) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Placing customer holds requires store, godown, or admin permissions.",
    );
    requireSiteAccess(actor, input.siteId);

    await expireDueHolds(this.prisma, actor.companyId);

    const [site, sku] = await Promise.all([
      this.prisma.site.findFirst({
        where: { id: input.siteId, companyId: actor.companyId, isActive: true },
      }),
      this.prisma.itemVariant.findFirst({
        where: { id: input.skuId, companyId: actor.companyId },
      }),
    ]);
    if (!site) {
      throw new AppError(404, "NOT_FOUND", "Site not found or inactive.");
    }
    if (!sku) {
      throw new AppError(404, "NOT_FOUND", "SKU not found.");
    }

    const placedAt = input.placedAt ?? new Date();
    const expiresAt = new Date(placedAt.getTime() + DEFAULT_HOLD_DAYS * DAY_MS);

    const hold = await this.prisma.$transaction(
      async (tx) => {
        const { ownershipType, available } =
          await this.resolveOwnershipAndAvailable(
            tx,
            actor.companyId,
            input.skuId,
            input.siteId,
            input.ownershipType,
          );
        if (available < input.quantity) {
          throw new AppError(
            409,
            "INSUFFICIENT_AVAILABLE_STOCK",
            `Only ${available} piece(s) available for hold at site ${site.code}.`,
          );
        }

        if (ownershipType === "OWNED") {
          await tx.stockBalance.update({
            where: {
              companyId_skuId_siteId: {
                companyId: actor.companyId,
                skuId: input.skuId,
                siteId: input.siteId,
              },
            },
            data: {
              onHold: { increment: input.quantity },
            },
          });
        }

        return tx.customerHold.create({
          data: {
            companyId: actor.companyId,
            siteId: input.siteId,
            skuId: input.skuId,
            quantity: input.quantity,
            ownershipType,
            customerName: input.customerName.trim(),
            customerPhone: input.customerPhone.trim(),
            placedByUserId: actor.userId,
            placedAt,
            expiresAt,
            extendedCount: 0,
            status: "ACTIVE",
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.publishAllocationEvent(actor.companyId, input.skuId, input.siteId, "HOLD_PLACED");
    return hold;
  }

  async extendHold(actor: AuthContext, holdId: string) {
    requireRole(
      actor,
      ["administrator", "store_manager"],
      "Only a store manager or administrator can extend a customer hold.",
    );

    const updated = await this.prisma.$transaction(
      async (tx) => {
        const hold = await tx.customerHold.findFirst({
          where: { id: holdId, companyId: actor.companyId },
        });
        if (!hold) {
          throw new AppError(404, "NOT_FOUND", "Customer hold not found.");
        }
        requireSiteAccess(actor, hold.siteId);

        if (hold.status !== "ACTIVE") {
          throw new AppError(409, "HOLD_NOT_ACTIVE", "Only active holds can be extended.");
        }
        if (hold.extendedCount >= 1) {
          throw new AppError(
            409,
            "HOLD_EXTENSION_LIMIT",
            "Customer hold can only be extended once for 2 days.",
          );
        }

        return tx.customerHold.update({
          where: { id: hold.id },
          data: {
            expiresAt: new Date(hold.expiresAt.getTime() + HOLD_EXTENSION_DAYS * DAY_MS),
            extendedCount: hold.extendedCount + 1,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    return updated;
  }

  async releaseHold(actor: AuthContext, holdId: string) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Releasing a customer hold requires store, godown, or admin permissions.",
    );

    const released = await this.prisma.$transaction(
      async (tx) => {
        const hold = await tx.customerHold.findFirst({
          where: { id: holdId, companyId: actor.companyId },
        });
        if (!hold) {
          throw new AppError(404, "NOT_FOUND", "Customer hold not found.");
        }
        requireSiteAccess(actor, hold.siteId);

        if (hold.status !== "ACTIVE") {
          throw new AppError(409, "HOLD_NOT_ACTIVE", "Customer hold is not active.");
        }

        if (hold.ownershipType !== "SALE_OR_RETURN") {
          const balance = await tx.stockBalance.findUnique({
            where: {
              companyId_skuId_siteId: {
                companyId: actor.companyId,
                skuId: hold.skuId,
                siteId: hold.siteId,
              },
            },
          });
          if (balance) {
            await tx.stockBalance.update({
              where: { id: balance.id },
              data: { onHold: Math.max(0, balance.onHold - hold.quantity) },
            });
          }
        }

        return tx.customerHold.update({
          where: { id: hold.id },
          data: {
            status: "RELEASED",
            releasedAt: new Date(),
            releasedByUserId: actor.userId,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.publishAllocationEvent(actor.companyId, released.skuId, released.siteId, "HOLD_RELEASED");
    return released;
  }

  async expireNow(actor: AuthContext, now = new Date()) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager"],
      "Expiring holds requires manager, godown, or admin permissions.",
    );
    const expired = await expireDueHolds(this.prisma, actor.companyId, now);
    for (const hold of expired) {
      await this.publishAllocationEvent(hold.companyId, hold.skuId, hold.siteId, "HOLD_EXPIRED");
    }
    return expired;
  }

  async listTailorAllocations(
    actor: AuthContext,
    filters?: { siteId?: string; status?: string },
  ) {
    return this.prisma.tailorAllocation.findMany({
      where: {
        companyId: actor.companyId,
        ...(filters?.siteId ? { siteId: filters.siteId } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
      },
      orderBy: [{ allocatedAt: "desc" }],
    });
  }

  async allocateTailor(
    actor: AuthContext,
    input: {
      siteId: string;
      skuId: string;
      quantity: number;
      tailorName: string;
      dueBackAt: Date;
      note?: string;
      ownershipType?: "OWNED" | "SALE_OR_RETURN";
    },
  ) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Allocating garments to a tailor requires store, godown, or admin permissions.",
    );
    requireSiteAccess(actor, input.siteId);

    const [site, sku] = await Promise.all([
      this.prisma.site.findFirst({
        where: { id: input.siteId, companyId: actor.companyId, isActive: true },
      }),
      this.prisma.itemVariant.findFirst({
        where: { id: input.skuId, companyId: actor.companyId },
      }),
    ]);
    if (!site) {
      throw new AppError(404, "NOT_FOUND", "Site not found or inactive.");
    }
    if (!sku) {
      throw new AppError(404, "NOT_FOUND", "SKU not found.");
    }

    const allocation = await this.prisma.$transaction(
      async (tx) => {
        const { ownershipType, available } =
          await this.resolveOwnershipAndAvailable(
            tx,
            actor.companyId,
            input.skuId,
            input.siteId,
            input.ownershipType,
          );
        if (available < input.quantity) {
          throw new AppError(
            409,
            "INSUFFICIENT_AVAILABLE_STOCK",
            `Only ${available} piece(s) available to assign to tailor.`,
          );
        }

        if (ownershipType === "OWNED") {
          await tx.stockBalance.update({
            where: {
              companyId_skuId_siteId: {
                companyId: actor.companyId,
                skuId: input.skuId,
                siteId: input.siteId,
              },
            },
            data: {
              atTailor: { increment: input.quantity },
            },
          });
        }

        return tx.tailorAllocation.create({
          data: {
            companyId: actor.companyId,
            siteId: input.siteId,
            skuId: input.skuId,
            quantity: input.quantity,
            ownershipType,
            tailorName: input.tailorName.trim(),
            dueBackAt: input.dueBackAt,
            note: input.note?.trim() ?? null,
            status: "AT_TAILOR",
            allocatedByUserId: actor.userId,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.publishAllocationEvent(actor.companyId, input.skuId, input.siteId, "TAILOR_ALLOCATED");
    return allocation;
  }

  async returnFromTailor(actor: AuthContext, allocationId: string) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Returning garments from a tailor requires store, godown, or admin permissions.",
    );

    const returned = await this.prisma.$transaction(
      async (tx) => {
        const allocation = await tx.tailorAllocation.findFirst({
          where: { id: allocationId, companyId: actor.companyId },
        });
        if (!allocation) {
          throw new AppError(404, "NOT_FOUND", "Tailor allocation not found.");
        }
        requireSiteAccess(actor, allocation.siteId);

        if (allocation.status !== "AT_TAILOR") {
          throw new AppError(409, "TAILOR_ALREADY_RETURNED", "Tailor allocation is already returned.");
        }

        if (allocation.ownershipType !== "SALE_OR_RETURN") {
          const balance = await tx.stockBalance.findUnique({
            where: {
              companyId_skuId_siteId: {
                companyId: actor.companyId,
                skuId: allocation.skuId,
                siteId: allocation.siteId,
              },
            },
          });
          if (balance) {
            await tx.stockBalance.update({
              where: { id: balance.id },
              data: {
                atTailor: Math.max(0, balance.atTailor - allocation.quantity),
              },
            });
          }
        }

        return tx.tailorAllocation.update({
          where: { id: allocation.id },
          data: {
            status: "RETURNED",
            returnedAt: new Date(),
            returnedByUserId: actor.userId,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.publishAllocationEvent(actor.companyId, returned.skuId, returned.siteId, "TAILOR_RETURNED");
    return returned;
  }

  private async resolveOwnershipAndAvailable(
    tx: Prisma.TransactionClient,
    companyId: string,
    skuId: string,
    siteId: string,
    requestedOwnership?: "OWNED" | "SALE_OR_RETURN",
  ): Promise<{ ownershipType: "OWNED" | "SALE_OR_RETURN"; available: number }> {
    if (requestedOwnership !== "SALE_OR_RETURN") {
      const ownedAvailable = await this.lockAndGetAvailable(
        tx,
        companyId,
        skuId,
        siteId,
      );
      if (requestedOwnership === "OWNED" || ownedAvailable > 0) {
        return { ownershipType: "OWNED", available: ownedAvailable };
      }
    }

    const sorLots = await tx.sorLot.findMany({
      where: { companyId, skuId, siteId },
      select: {
        quantityReceived: true,
        quantitySold: true,
        quantityReturned: true,
      },
    });
    const sorRemaining = sorLots.reduce(
      (sum, lot) =>
        sum + (lot.quantityReceived - lot.quantitySold - lot.quantityReturned),
      0,
    );
    if (sorRemaining <= 0) {
      return { ownershipType: "OWNED", available: 0 };
    }

    const [activeSorHolds, activeSorTailor] = await Promise.all([
      tx.customerHold.aggregate({
        where: {
          companyId,
          skuId,
          siteId,
          status: "ACTIVE",
          ownershipType: "SALE_OR_RETURN",
        },
        _sum: { quantity: true },
      }),
      tx.tailorAllocation.aggregate({
        where: {
          companyId,
          skuId,
          siteId,
          status: "AT_TAILOR",
          ownershipType: "SALE_OR_RETURN",
        },
        _sum: { quantity: true },
      }),
    ]);
    const reservedSor =
      (activeSorHolds._sum.quantity ?? 0) +
      (activeSorTailor._sum.quantity ?? 0);

    return {
      ownershipType: "SALE_OR_RETURN",
      available: Math.max(0, sorRemaining - reservedSor),
    };
  }

  private async lockAndGetAvailable(
    tx: Prisma.TransactionClient,
    companyId: string,
    skuId: string,
    siteId: string,
  ): Promise<number> {
    await tx.stockBalance.upsert({
      where: {
        companyId_skuId_siteId: { companyId, skuId, siteId },
      },
      create: {
        companyId,
        skuId,
        siteId,
        onHold: 0,
        atTailor: 0,
      },
      update: {},
    });

    const lockedRows = await tx.$queryRaw<
      Array<{ on_hold: number; at_tailor: number }>
    >`
      SELECT on_hold, at_tailor
      FROM stock_balances
      WHERE company_id = ${companyId}::uuid
        AND sku_id = ${skuId}::uuid
        AND site_id = ${siteId}::uuid
      FOR UPDATE
    `;

    const movementSum = await tx.stockMovement.aggregate({
      where: { companyId, skuId, siteId },
      _sum: { quantityDelta: true },
    });

    const onHand = movementSum._sum.quantityDelta ?? 0;
    const onHold = lockedRows[0]?.on_hold ?? 0;
    const atTailor = lockedRows[0]?.at_tailor ?? 0;
    return onHand - onHold - atTailor;
  }

  private async publishAllocationEvent(
    companyId: string,
    skuId: string,
    siteId: string,
    _reason: string,
  ) {
    if (!this.stockEventPublisher) {
      return;
    }
    await this.stockEventPublisher.publishStockChanged({
      companyId,
      skuId,
      siteId,
      movementId: randomUUID(),
      quantityDelta: 0,
      type: "ALLOCATION",
      occurredAt: new Date().toISOString(),
    });
  }
}
