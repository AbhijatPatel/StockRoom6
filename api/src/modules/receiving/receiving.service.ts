import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import { LedgerService } from "../ledger/ledger.service.js";
import type { IStockEventPublisher } from "../ledger/stock-events.js";
import { SorService } from "../sor/sor.service.js";
import type { AuthContext } from "../transfers/contracts.js";

export type OwnershipType = "OWNED" | "SALE_OR_RETURN";

export interface CreatePurchaseOrderInput {
  poNumber: string;
  supplier: string;
  siteId: string;
  season: string;
  ownershipType?: OwnershipType;
  returnDueDate?: Date;
  lines: Array<{
    skuId?: string;
    setDefinitionId?: string;
    colourCode?: string;
    quantityOrdered: number;
  }>;
}

export interface ReceiveGoodsInput {
  purchaseOrderId: string;
  supplierChallanNumber: string;
  season?: string;
  receivedAt?: Date;
  lines: Array<{
    purchaseOrderLineId: string;
    quantityReceived: number;
  }>;
}

export class ReceivingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly stockEventPublisher?: IStockEventPublisher,
  ) {}

  async listPurchaseOrders(actor: AuthContext, siteId?: string) {
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        companyId: actor.companyId,
        ...(siteId ? { siteId } : {}),
      },
      orderBy: [{ createdAt: "desc" }],
      include: {
        lines: true,
        receipts: {
          orderBy: [{ receivedAt: "desc" }],
          include: { lines: true },
        },
      },
    });

    return orders;
  }

  async getPurchaseOrder(actor: AuthContext, purchaseOrderId: string) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, companyId: actor.companyId },
      include: {
        lines: true,
        receipts: {
          orderBy: [{ receivedAt: "desc" }],
          include: { lines: true },
        },
      },
    });
    if (!order) {
      throw new AppError(404, "NOT_FOUND", "Purchase order not found.");
    }
    return order;
  }

  async listReceipts(actor: AuthContext, siteId?: string) {
    return this.prisma.goodsReceipt.findMany({
      where: {
        companyId: actor.companyId,
        ...(siteId ? { siteId } : {}),
      },
      orderBy: [{ receivedAt: "desc" }],
      include: {
        purchaseOrder: {
          select: { id: true, poNumber: true, supplier: true },
        },
        lines: true,
      },
    });
  }

  async createPurchaseOrder(actor: AuthContext, input: CreatePurchaseOrderInput) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "merchandiser"],
      "Only merchandiser, godown in-charge, or administrator can create purchase orders.",
    );
    requireSiteAccess(actor, input.siteId);

    const site = await this.prisma.site.findFirst({
      where: { id: input.siteId, companyId: actor.companyId, isActive: true },
    });
    if (!site) {
      throw new AppError(404, "NOT_FOUND", "Receiving site not found or inactive.");
    }

    const existingPo = await this.prisma.purchaseOrder.findFirst({
      where: { companyId: actor.companyId, poNumber: input.poNumber.trim() },
    });
    if (existingPo) {
      throw new AppError(409, "DUPLICATE_PO_NUMBER", `PO number ${input.poNumber} already exists.`);
    }

    for (const line of input.lines) {
      if ((line.skuId ? 1 : 0) + (line.setDefinitionId ? 1 : 0) !== 1) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Each PO line must specify either skuId or setDefinitionId.",
        );
      }
      if (line.skuId) {
        const sku = await this.prisma.itemVariant.findFirst({
          where: { id: line.skuId, companyId: actor.companyId },
        });
        if (!sku) {
          throw new AppError(404, "NOT_FOUND", `SKU ${line.skuId} not found.`);
        }
      }
      if (line.setDefinitionId) {
        const setDef = await this.prisma.setDefinition.findFirst({
          where: { id: line.setDefinitionId, companyId: actor.companyId },
        });
        const entries =
          setDef && setDef.sizeRatio && !Array.isArray(setDef.sizeRatio) && typeof setDef.sizeRatio === "object"
            ? Object.entries(setDef.sizeRatio as Record<string, unknown>)
            : [];
        if (!setDef || entries.length === 0) {
          throw new AppError(404, "NOT_FOUND", `Set definition ${line.setDefinitionId} not found.`);
        }
        if (!line.colourCode?.trim()) {
          throw new AppError(400, "VALIDATION_ERROR", "Set PO lines require colourCode.");
        }
      }
    }

    const ownershipType: OwnershipType = input.ownershipType ?? "OWNED";
    if (ownershipType === "SALE_OR_RETURN" && !input.returnDueDate) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Sale-or-Return purchase orders require a returnDueDate.",
      );
    }

    return this.prisma.purchaseOrder.create({
      data: {
        companyId: actor.companyId,
        poNumber: input.poNumber.trim(),
        supplier: input.supplier.trim(),
        siteId: input.siteId,
        season: input.season.trim(),
        status: "OPEN",
        ownershipType,
        returnDueDate: ownershipType === "SALE_OR_RETURN" ? input.returnDueDate! : null,
        createdByUserId: actor.userId,
        lines: {
          create: input.lines.map((line) => ({
            skuId: line.skuId ?? null,
            setDefinitionId: line.setDefinitionId ?? null,
            colourCode: line.colourCode?.trim() ?? null,
            quantityOrdered: line.quantityOrdered,
            quantityReceived: 0,
          })),
        },
      },
      include: { lines: true },
    });
  }

  async receiveGoods(actor: AuthContext, input: ReceiveGoodsInput) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager"],
      "Only godown in-charge, store manager, or administrator can record receipts.",
    );

    const ledger = new LedgerService(this.prisma, this.stockEventPublisher);
    const sor = new SorService(this.prisma);
    const receivedAt = input.receivedAt ?? new Date();

    const { receipt, committedMovements } = await this.prisma.$transaction(
      async (tx) => {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: input.purchaseOrderId, companyId: actor.companyId },
          include: { lines: true },
        });
        if (!po) {
          throw new AppError(404, "NOT_FOUND", "Purchase order not found.");
        }
        requireSiteAccess(actor, po.siteId);

        if (po.status === "CANCELLED" || po.status === "CLOSED") {
          throw new AppError(409, "PO_CLOSED", "Purchase order is closed and cannot receive goods.");
        }

        const lineById = new Map(po.lines.map((line) => [line.id, line]));
        const aggregatedByLine = new Map<string, number>();
        for (const item of input.lines) {
          aggregatedByLine.set(
            item.purchaseOrderLineId,
            (aggregatedByLine.get(item.purchaseOrderLineId) ?? 0) + item.quantityReceived,
          );
        }

        for (const [poLineId, qtyToAdd] of aggregatedByLine) {
          const poLine = lineById.get(poLineId);
          if (!poLine) {
            throw new AppError(404, "NOT_FOUND", `PO line ${poLineId} not found.`);
          }
          const remaining = poLine.quantityOrdered - poLine.quantityReceived;
          if (qtyToAdd > remaining) {
            throw new AppError(
              409,
              "OVER_RECEIPT",
              `Cannot receive ${qtyToAdd} on PO line ${poLineId}; only ${remaining} remaining.`,
            );
          }
        }

        const effectiveSeason = input.season?.trim() || po.season;
        const createdReceipt = await tx.goodsReceipt.create({
          data: {
            companyId: actor.companyId,
            purchaseOrderId: po.id,
            siteId: po.siteId,
            supplierChallanNumber: input.supplierChallanNumber.trim(),
            season: effectiveSeason,
            receivedByUserId: actor.userId,
            receivedAt,
          },
        });

        const movements = [];

        const isSorPo = po.ownershipType === "SALE_OR_RETURN";
        const sorDueDate = po.returnDueDate ?? new Date("2026-02-15T00:00:00.000Z");

        for (const [poLineId, qtyToAdd] of aggregatedByLine) {
          const poLine = lineById.get(poLineId)!;
          let piecesAdded = 0;

          if (poLine.skuId) {
            const sku = await tx.itemVariant.findFirst({
              where: { id: poLine.skuId, companyId: actor.companyId },
            });
            if (!sku) {
              throw new AppError(404, "NOT_FOUND", `SKU ${poLine.skuId} not found.`);
            }

            if (isSorPo) {
              await sor.recordReceiptIntoLot(tx, {
                companyId: actor.companyId,
                purchaseOrderId: po.id,
                siteId: po.siteId,
                skuId: sku.id,
                supplier: po.supplier,
                season: effectiveSeason,
                returnDueDate: sorDueDate,
                quantity: qtyToAdd,
                reason: `SOR PO ${po.poNumber} Challan ${input.supplierChallanNumber.trim()}`,
                reference: input.supplierChallanNumber.trim(),
                userId: actor.userId,
              });
            } else {
              const movement = await ledger.postMovement(tx, {
                companyId: actor.companyId,
                skuId: sku.id,
                siteId: po.siteId,
                quantityDelta: qtyToAdd,
                type: "RECEIPT",
                reason: `PO ${po.poNumber} Challan ${input.supplierChallanNumber.trim()}`,
                userId: actor.userId,
              });
              movements.push(movement);

              await this.recordFirstReceiptDate(
                tx,
                actor.companyId,
                sku.styleId,
                sku.colour,
                receivedAt,
              );
            }
            piecesAdded = qtyToAdd;
          } else if (poLine.setDefinitionId) {
            const setDef = await tx.setDefinition.findFirst({
              where: { id: poLine.setDefinitionId, companyId: actor.companyId },
            });
            if (!setDef || !setDef.sizeRatio || Array.isArray(setDef.sizeRatio) || typeof setDef.sizeRatio !== "object") {
              throw new AppError(404, "NOT_FOUND", "Set definition not found.");
            }
            const colour = (poLine.colourCode ?? "Assorted").trim();
            const style = await tx.style.findFirst({
              where: { id: setDef.styleId, companyId: actor.companyId },
            });
            if (!style) {
              throw new AppError(404, "NOT_FOUND", "Style for set definition not found.");
            }

            for (const [sizeCode, ratioRaw] of Object.entries(
              setDef.sizeRatio as Record<string, unknown>,
            )) {
              const ratioQty = typeof ratioRaw === "number" ? ratioRaw : Number(ratioRaw);
              if (!Number.isInteger(ratioQty) || ratioQty <= 0) {
                throw new AppError(422, "INVALID_SET_RATIO", `Invalid size ratio for size ${sizeCode}.`);
              }
              const componentPieces = qtyToAdd * ratioQty;
              piecesAdded += componentPieces;

              let variant = await tx.itemVariant.findFirst({
                where: {
                  companyId: actor.companyId,
                  styleId: setDef.styleId,
                  colour,
                  size: sizeCode,
                },
              });

              if (!variant) {
                const stylePrefix = style.code ?? style.id.slice(0, 8);
                variant = await tx.itemVariant.create({
                  data: {
                    companyId: actor.companyId,
                    styleId: setDef.styleId,
                    code: `${stylePrefix}-${colour.toUpperCase()}-${sizeCode.toUpperCase()}`,
                    colour,
                    size: sizeCode,
                    mrp: style.defaultMrp,
                    firstReceiptAt: receivedAt,
                  },
                });
              }

              if (isSorPo) {
                await sor.recordReceiptIntoLot(tx, {
                  companyId: actor.companyId,
                  purchaseOrderId: po.id,
                  siteId: po.siteId,
                  skuId: variant.id,
                  supplier: po.supplier,
                  season: effectiveSeason,
                  returnDueDate: sorDueDate,
                  quantity: componentPieces,
                  reason: `SOR PO ${po.poNumber} Set ${setDef.name} Challan ${input.supplierChallanNumber.trim()}`,
                  reference: input.supplierChallanNumber.trim(),
                  userId: actor.userId,
                });
              } else {
                const movement = await ledger.postMovement(tx, {
                  companyId: actor.companyId,
                  skuId: variant.id,
                  siteId: po.siteId,
                  quantityDelta: componentPieces,
                  type: "RECEIPT",
                  reason: `PO ${po.poNumber} Set ${setDef.name} Challan ${input.supplierChallanNumber.trim()}`,
                  userId: actor.userId,
                });
                movements.push(movement);
              }
            }

            if (!isSorPo) {
              await this.recordFirstReceiptDate(
                tx,
                actor.companyId,
                setDef.styleId,
                colour,
                receivedAt,
              );

              await tx.setCountBalance.upsert({
                where: {
                  companyId_siteId_setDefinitionId: {
                    companyId: actor.companyId,
                    siteId: po.siteId,
                    setDefinitionId: setDef.id,
                  },
                },
                create: {
                  companyId: actor.companyId,
                  siteId: po.siteId,
                  setDefinitionId: setDef.id,
                  intactSets: qtyToAdd,
                },
                update: {
                  intactSets: { increment: qtyToAdd },
                },
              });

              await tx.setEvent.create({
                data: {
                  companyId: actor.companyId,
                  siteId: po.siteId,
                  setDefinitionId: setDef.id,
                  eventType: "RECEIVED_AS_SET",
                  setsDelta: qtyToAdd,
                  reason: `PO ${po.poNumber} Challan ${input.supplierChallanNumber.trim()}`,
                  userId: actor.userId,
                },
              });
            }
          }

          await tx.purchaseOrderLine.update({
            where: { id: poLine.id },
            data: { quantityReceived: { increment: qtyToAdd } },
          });

          await tx.goodsReceiptLine.create({
            data: {
              companyId: actor.companyId,
              goodsReceiptId: createdReceipt.id,
              purchaseOrderLineId: poLine.id,
              skuId: poLine.skuId,
              setDefinitionId: poLine.setDefinitionId,
              colourCode: poLine.colourCode,
              quantityReceived: qtyToAdd,
              piecesAdded,
            },
          });
        }

        const updatedLines = await tx.purchaseOrderLine.findMany({
          where: { companyId: actor.companyId, purchaseOrderId: po.id },
        });
        const allComplete = updatedLines.every(
          (line) => line.quantityReceived >= line.quantityOrdered,
        );
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: { status: allComplete ? "RECEIVED" : "PARTIALLY_RECEIVED" },
        });

        const fullReceipt = await tx.goodsReceipt.findUniqueOrThrow({
          where: { id: createdReceipt.id },
          include: {
            purchaseOrder: {
              select: { id: true, poNumber: true, supplier: true, status: true },
            },
            lines: true,
          },
        });

        return { receipt: fullReceipt, committedMovements: movements };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    for (const movement of committedMovements) {
      await ledger.publishCommittedMovement(movement);
    }

    return receipt;
  }

  private async recordFirstReceiptDate(
    tx: Prisma.TransactionClient,
    companyId: string,
    styleId: string,
    colour: string,
    receivedAt: Date,
  ): Promise<void> {
    // Rule 2: age tracks first receipt of style+colour anywhere in the group.
    const existing = await tx.itemVariant.findMany({
      where: { companyId, styleId, colour, firstReceiptAt: { not: null } },
      orderBy: [{ firstReceiptAt: "asc" }],
      take: 1,
      select: { firstReceiptAt: true },
    });
    const earliest =
      existing[0]?.firstReceiptAt && existing[0].firstReceiptAt < receivedAt
        ? existing[0].firstReceiptAt
        : receivedAt;

    await tx.itemVariant.updateMany({
      where: { companyId, styleId, colour, firstReceiptAt: null },
      data: { firstReceiptAt: earliest },
    });
  }
}
