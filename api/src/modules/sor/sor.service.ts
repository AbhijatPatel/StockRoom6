import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import type { AuthContext } from "../transfers/contracts.js";

export interface RecordSorReceiptInput {
  companyId: string;
  purchaseOrderId: string;
  siteId: string;
  skuId: string;
  supplier: string;
  season?: string;
  returnDueDate: Date;
  quantity: number;
  reason: string;
  reference: string;
  userId: string;
}

export interface RecordSorSaleInput {
  sorLotId: string;
  quantity: number;
  reference?: string;
  note?: string;
}

export interface CreateSupplierReturnInput {
  supplier: string;
  siteId: string;
  referenceNumber: string;
  note?: string;
  lines: Array<{
    sorLotId: string;
    quantityReturned: number;
  }>;
}

export class SorService {
  constructor(private readonly prisma: PrismaClient) {}

  async recordReceiptIntoLot(
    tx: Prisma.TransactionClient,
    input: RecordSorReceiptInput,
  ) {
    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
      throw new AppError(400, "VALIDATION_ERROR", "SOR receipt quantity must be positive.");
    }

    const existingLot = await tx.sorLot.findFirst({
      where: {
        companyId: input.companyId,
        purchaseOrderId: input.purchaseOrderId,
        siteId: input.siteId,
        skuId: input.skuId,
      },
    });

    const lot = existingLot
      ? await tx.sorLot.update({
          where: { id: existingLot.id },
          data: {
            quantityReceived: { increment: input.quantity },
          },
        })
      : await tx.sorLot.create({
          data: {
            companyId: input.companyId,
            purchaseOrderId: input.purchaseOrderId,
            siteId: input.siteId,
            skuId: input.skuId,
            supplier: input.supplier.trim(),
            season: input.season?.trim() ?? null,
            returnDueDate: input.returnDueDate,
            quantityReceived: input.quantity,
          },
        });

    await tx.sorMovement.create({
      data: {
        companyId: input.companyId,
        sorLotId: lot.id,
        siteId: input.siteId,
        skuId: input.skuId,
        type: "SOR_RECEIPT",
        quantityDelta: input.quantity,
        reason: input.reason,
        reference: input.reference,
        userId: input.userId,
      },
    });

    return lot;
  }

  async listLots(
    actor: AuthContext,
    filters?: { supplier?: string; siteId?: string; dueBefore?: Date },
  ) {
    const lots = await this.prisma.sorLot.findMany({
      where: {
        companyId: actor.companyId,
        ...(filters?.supplier
          ? { supplier: { equals: filters.supplier.trim(), mode: "insensitive" } }
          : {}),
        ...(filters?.siteId ? { siteId: filters.siteId } : {}),
        ...(filters?.dueBefore ? { returnDueDate: { lte: filters.dueBefore } } : {}),
      },
      orderBy: [{ returnDueDate: "asc" }, { supplier: "asc" }, { createdAt: "desc" }],
    });

    if (lots.length === 0) {
      return [];
    }

    const siteIds = [...new Set(lots.map((lot) => lot.siteId))];
    const skuIds = [...new Set(lots.map((lot) => lot.skuId))];
    const [sites, variants] = await Promise.all([
      this.prisma.site.findMany({
        where: { companyId: actor.companyId, id: { in: siteIds } },
        select: { id: true, code: true, name: true, type: true },
      }),
      this.prisma.itemVariant.findMany({
        where: { companyId: actor.companyId, id: { in: skuIds } },
        select: {
          id: true,
          code: true,
          colour: true,
          size: true,
          mrp: true,
          style: { select: { id: true, code: true, name: true } },
        },
      }),
    ]);

    const siteById = new Map(sites.map((site) => [site.id, site]));
    const variantById = new Map(variants.map((variant) => [variant.id, variant]));

    return lots.map((lot) => {
      const site = siteById.get(lot.siteId);
      const variant = variantById.get(lot.skuId);
      const remainingDue = lot.quantityReceived - lot.quantitySold - lot.quantityReturned;
      const unitMrp = Number(variant?.mrp ?? 0);
      return {
        id: lot.id,
        purchaseOrderId: lot.purchaseOrderId,
        siteId: lot.siteId,
        siteCode: site?.code ?? null,
        siteName: site?.name ?? null,
        siteType: site?.type ?? null,
        skuId: lot.skuId,
        skuCode: variant?.code ?? null,
        styleId: variant?.style.id ?? null,
        styleCode: variant?.style.code ?? null,
        styleName: variant?.style.name ?? null,
        colour: variant?.colour ?? null,
        size: variant?.size ?? null,
        unitMrp,
        supplier: lot.supplier,
        season: lot.season,
        returnDueDate: lot.returnDueDate.toISOString().slice(0, 10),
        quantityReceived: lot.quantityReceived,
        quantitySold: lot.quantitySold,
        quantityReturned: lot.quantityReturned,
        remainingDue,
        payableAmount: Number((lot.quantitySold * unitMrp).toFixed(2)),
      };
    });
  }

  async recordSale(actor: AuthContext, input: RecordSorSaleInput) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Recording Sale-or-Return sales requires store, godown, or admin permissions.",
    );

    if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Sold quantity must be a positive integer.");
    }

    return this.prisma.$transaction(
      async (tx) => {
        const lot = await tx.sorLot.findFirst({
          where: { id: input.sorLotId, companyId: actor.companyId },
        });
        if (!lot) {
          throw new AppError(404, "NOT_FOUND", "Sale-or-Return lot not found.");
        }
        requireSiteAccess(actor, lot.siteId);

        const [activeHolds, activeTailor] = await Promise.all([
          tx.customerHold.aggregate({
            where: {
              companyId: actor.companyId,
              skuId: lot.skuId,
              siteId: lot.siteId,
              status: "ACTIVE",
            },
            _sum: { quantity: true },
          }),
          tx.tailorAllocation.aggregate({
            where: {
              companyId: actor.companyId,
              skuId: lot.skuId,
              siteId: lot.siteId,
              status: "AT_TAILOR",
            },
            _sum: { quantity: true },
          }),
        ]);
        const reservedQty =
          (activeHolds._sum.quantity ?? 0) + (activeTailor._sum.quantity ?? 0);
        const lotRemaining =
          lot.quantityReceived - lot.quantitySold - lot.quantityReturned;
        const sellableQty = Math.max(0, lotRemaining - reservedQty);
        if (input.quantity > sellableQty) {
          throw new AppError(
            409,
            "SOR_RESERVED_STOCK",
            reservedQty > 0
              ? `Only ${sellableQty} piece(s) available to sell (${reservedQty} on customer hold or at tailor until released).`
              : `Only ${lotRemaining} Sale-or-Return piece(s) remaining in this lot.`,
          );
        }

        const updatedRows = await tx.$executeRaw`
          UPDATE "sor_lots"
          SET "quantity_sold" = "quantity_sold" + ${input.quantity},
              "updated_at" = CURRENT_TIMESTAMP
          WHERE "id" = ${lot.id}::uuid
            AND "company_id" = ${actor.companyId}::uuid
            AND ("quantity_sold" + "quantity_returned" + ${input.quantity}) <= "quantity_received"
        `;
        if (updatedRows !== 1) {
          const remaining = lot.quantityReceived - lot.quantitySold - lot.quantityReturned;
          throw new AppError(
            409,
            "SOR_INSUFFICIENT_STOCK",
            `Only ${remaining} Sale-or-Return piece(s) remaining in this lot.`,
          );
        }

        await tx.sorMovement.create({
          data: {
            companyId: actor.companyId,
            sorLotId: lot.id,
            siteId: lot.siteId,
            skuId: lot.skuId,
            type: "SOR_SALE",
            quantityDelta: -input.quantity,
            reason: input.note?.trim() ? `SOR sale: ${input.note.trim()}` : "SOR sale recorded",
            reference: input.reference?.trim() ?? null,
            userId: actor.userId,
          },
        });

        return tx.sorLot.findUniqueOrThrow({ where: { id: lot.id } });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async createSupplierReturn(actor: AuthContext, input: CreateSupplierReturnInput) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager"],
      "Recording supplier returns requires administrator, godown in-charge, or store manager permissions.",
    );
    requireSiteAccess(actor, input.siteId);

    const supplierName = input.supplier.trim();
    if (!supplierName) {
      throw new AppError(400, "VALIDATION_ERROR", "Supplier name is required.");
    }

    const aggregatedByLot = new Map<string, number>();
    for (const line of input.lines) {
      if (!Number.isSafeInteger(line.quantityReturned) || line.quantityReturned <= 0) {
        throw new AppError(400, "VALIDATION_ERROR", "Return quantity must be a positive integer.");
      }
      aggregatedByLot.set(
        line.sorLotId,
        (aggregatedByLot.get(line.sorLotId) ?? 0) + line.quantityReturned,
      );
    }

    return this.prisma.$transaction(
      async (tx) => {
        const site = await tx.site.findFirst({
          where: { id: input.siteId, companyId: actor.companyId, isActive: true },
        });
        if (!site) {
          throw new AppError(404, "NOT_FOUND", "Return site not found or inactive.");
        }

        const lotIds = [...aggregatedByLot.keys()];
        const lots = await tx.sorLot.findMany({
          where: { companyId: actor.companyId, id: { in: lotIds } },
        });
        const lotById = new Map(lots.map((lot) => [lot.id, lot]));

        for (const lotId of lotIds) {
          const lot = lotById.get(lotId);
          if (!lot) {
            throw new AppError(404, "NOT_FOUND", `Sale-or-Return lot ${lotId} not found.`);
          }
          if (lot.siteId !== input.siteId) {
            throw new AppError(
              400,
              "VALIDATION_ERROR",
              `Lot ${lot.id} belongs to a different site than ${site.code ?? site.name}.`,
            );
          }
          if (lot.supplier.toLowerCase() !== supplierName.toLowerCase()) {
            throw new AppError(
              400,
              "VALIDATION_ERROR",
              `Lot ${lot.id} belongs to supplier "${lot.supplier}", not "${supplierName}".`,
            );
          }
        }

        const supplierReturn = await tx.supplierReturn.create({
          data: {
            companyId: actor.companyId,
            supplier: supplierName,
            siteId: input.siteId,
            referenceNumber: input.referenceNumber.trim(),
            note: input.note?.trim() ?? null,
            returnedByUserId: actor.userId,
          },
        });

        for (const [lotId, qtyToReturn] of aggregatedByLot) {
          const lot = lotById.get(lotId)!;
          const updatedRows = await tx.$executeRaw`
            UPDATE "sor_lots"
            SET "quantity_returned" = "quantity_returned" + ${qtyToReturn},
                "updated_at" = CURRENT_TIMESTAMP
            WHERE "id" = ${lot.id}::uuid
              AND "company_id" = ${actor.companyId}::uuid
              AND ("quantity_sold" + "quantity_returned" + ${qtyToReturn}) <= "quantity_received"
          `;
          if (updatedRows !== 1) {
            const remaining = lot.quantityReceived - lot.quantitySold - lot.quantityReturned;
            throw new AppError(
              409,
              "SOR_INSUFFICIENT_STOCK",
              `Cannot return ${qtyToReturn} piece(s); only ${remaining} returnable in lot ${lot.id}.`,
            );
          }

          await tx.supplierReturnLine.create({
            data: {
              companyId: actor.companyId,
              supplierReturnId: supplierReturn.id,
              sorLotId: lot.id,
              skuId: lot.skuId,
              quantityReturned: qtyToReturn,
            },
          });

          await tx.sorMovement.create({
            data: {
              companyId: actor.companyId,
              sorLotId: lot.id,
              siteId: lot.siteId,
              skuId: lot.skuId,
              type: "SOR_RETURN",
              quantityDelta: -qtyToReturn,
              reason: `Returned to ${supplierName} (Ref ${input.referenceNumber.trim()})`,
              reference: input.referenceNumber.trim(),
              userId: actor.userId,
            },
          });
        }

        return tx.supplierReturn.findUniqueOrThrow({
          where: { id: supplierReturn.id },
          include: { lines: true },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async listReturns(actor: AuthContext, supplier?: string) {
    const returns = await this.prisma.supplierReturn.findMany({
      where: {
        companyId: actor.companyId,
        ...(supplier ? { supplier: { equals: supplier.trim(), mode: "insensitive" } } : {}),
      },
      orderBy: [{ returnedAt: "desc" }],
      take: 50,
      include: { lines: true },
    });

    if (returns.length === 0) {
      return [];
    }

    const siteIds = [...new Set(returns.map((ret) => ret.siteId))];
    const skuIds = [...new Set(returns.flatMap((ret) => ret.lines.map((line) => line.skuId)))];
    const [sites, variants] = await Promise.all([
      this.prisma.site.findMany({
        where: { companyId: actor.companyId, id: { in: siteIds } },
        select: { id: true, code: true, name: true, type: true },
      }),
      this.prisma.itemVariant.findMany({
        where: { companyId: actor.companyId, id: { in: skuIds } },
        select: {
          id: true,
          code: true,
          colour: true,
          size: true,
          style: { select: { code: true, name: true } },
        },
      }),
    ]);

    const siteById = new Map(sites.map((s) => [s.id, s]));
    const variantById = new Map(variants.map((v) => [v.id, v]));

    return returns.map((ret) => {
      const site = siteById.get(ret.siteId);
      return {
        ...ret,
        siteCode: site?.code ?? null,
        siteName: site?.name ?? null,
        totalReturned: ret.lines.reduce((sum, line) => sum + line.quantityReturned, 0),
        lines: ret.lines.map((line) => {
          const variant = variantById.get(line.skuId);
          return {
            ...line,
            skuCode: variant?.code ?? null,
            styleCode: variant?.style.code ?? null,
            styleName: variant?.style.name ?? null,
            colour: variant?.colour ?? null,
            size: variant?.size ?? null,
          };
        }),
      };
    });
  }

  async returnDueReport(actor: AuthContext, dueBefore?: Date) {
    const allLots = await this.listLots(actor, dueBefore ? { dueBefore } : undefined);
    const lots = allLots.filter((lot) => lot.siteType !== "OUTLET");
    const bySupplier = new Map<
      string,
      {
        supplier: string;
        earliestDueDate: string;
        totalReceived: number;
        totalSold: number;
        totalReturned: number;
        totalDueBack: number;
        totalPayableAmount: number;
        lots: typeof lots;
      }
    >();

    for (const lot of lots) {
      const key = lot.supplier.toLowerCase();
      const group = bySupplier.get(key) ?? {
        supplier: lot.supplier,
        earliestDueDate: lot.returnDueDate,
        totalReceived: 0,
        totalSold: 0,
        totalReturned: 0,
        totalDueBack: 0,
        totalPayableAmount: 0,
        lots: [],
      };
      if (lot.returnDueDate < group.earliestDueDate) {
        group.earliestDueDate = lot.returnDueDate;
      }
      group.totalReceived += lot.quantityReceived;
      group.totalSold += lot.quantitySold;
      group.totalReturned += lot.quantityReturned;
      group.totalDueBack += lot.remainingDue;
      group.totalPayableAmount = Number(
        (group.totalPayableAmount + lot.payableAmount).toFixed(2),
      );
      group.lots.push(lot);
      bySupplier.set(key, group);
    }

    const suppliers = [...bySupplier.values()].sort((a, b) =>
      a.earliestDueDate.localeCompare(b.earliestDueDate) || a.supplier.localeCompare(b.supplier),
    );

    return {
      dueBefore: dueBefore ? dueBefore.toISOString().slice(0, 10) : null,
      suppliers,
    };
  }
}
