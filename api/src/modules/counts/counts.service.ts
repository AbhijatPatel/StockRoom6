import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import {
  InsufficientStockError,
  LedgerService,
  ReservedStockError,
} from "../ledger/ledger.service.js";
import {
  MANUAL_ADJUSTMENT_REASONS,
  type ManualAdjustmentReason,
} from "../ledger/stock.service.js";
import type { IStockEventPublisher } from "../ledger/stock-events.js";
import type { AuthContext } from "../transfers/contracts.js";

export interface SubmitCountInput {
  siteId: string;
  locationId?: string;
  rackLabel: string;
  lines: Array<{
    skuId: string;
    observedQuantity: number;
    reason?: ManualAdjustmentReason;
    reasonNote?: string;
  }>;
}

export interface ApproveCountInput {
  action?: "APPROVE" | "REJECT";
  reason?: ManualAdjustmentReason;
  note?: string;
  lineReasons?: Record<string, { reason: ManualAdjustmentReason; note?: string }>;
}

export class CountsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly stockEventPublisher?: IStockEventPublisher,
  ) {}

  async listCounts(actor: AuthContext, siteId?: string) {
    if (siteId && actor.role !== "administrator" && actor.role !== "godown_in_charge") {
      requireSiteAccess(actor, siteId);
    }
    const sessions = await this.prisma.countSession.findMany({
      where: {
        companyId: actor.companyId,
        ...(siteId
          ? { siteId }
          : actor.role === "administrator" || actor.role === "godown_in_charge"
            ? {}
            : { siteId: { in: actor.siteIds } }),
      },
      orderBy: [{ countedAt: "desc" }],
      include: { lines: true },
    });

    const hideExpected = actor.role === "store_staff";
    if (!hideExpected) {
      return sessions;
    }

    return sessions.map((session) => ({
      ...session,
      lines: session.lines.map((line) => ({
        id: line.id,
        companyId: line.companyId,
        countSessionId: line.countSessionId,
        skuId: line.skuId,
        observedQuantity: line.observedQuantity,
        expectedQuantity: null,
        difference: null,
        reason: line.reason,
        reasonNote: line.reasonNote,
      })),
    }));
  }

  async getCount(actor: AuthContext, countId: string) {
    const session = await this.prisma.countSession.findFirst({
      where: { id: countId, companyId: actor.companyId },
      include: { lines: true },
    });
    if (!session) {
      throw new AppError(404, "NOT_FOUND", "Count session not found.");
    }
    if (actor.role !== "administrator" && actor.role !== "godown_in_charge") {
      requireSiteAccess(actor, session.siteId);
    }

    if (actor.role === "store_staff") {
      return {
        ...session,
        lines: session.lines.map((line) => ({
          id: line.id,
          companyId: line.companyId,
          countSessionId: line.countSessionId,
          skuId: line.skuId,
          observedQuantity: line.observedQuantity,
          expectedQuantity: null,
          difference: null,
          reason: line.reason,
          reasonNote: line.reasonNote,
        })),
      };
    }

    return session;
  }

  async submitCount(actor: AuthContext, input: SubmitCountInput) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "store_staff"],
      "Submitting rack counts requires store, godown, or admin permissions.",
    );
    requireSiteAccess(actor, input.siteId);

    const site = await this.prisma.site.findFirst({
      where: { id: input.siteId, companyId: actor.companyId, isActive: true },
    });
    if (!site) {
      throw new AppError(404, "NOT_FOUND", "Site not found or inactive.");
    }

    const skuIds = input.lines.map((line) => line.skuId);
    if (new Set(skuIds).size !== skuIds.length) {
      throw new AppError(400, "VALIDATION_ERROR", "Each SKU may appear only once in a count.");
    }
    const variants = await this.prisma.itemVariant.findMany({
      where: { companyId: actor.companyId, id: { in: skuIds } },
      select: { id: true },
    });
    if (variants.length !== skuIds.length) {
      throw new AppError(404, "NOT_FOUND", "One or more SKUs were not found in your company.");
    }

    if (input.locationId) {
      const location = await this.prisma.location.findFirst({
        where: { id: input.locationId, companyId: actor.companyId, siteId: input.siteId, isActive: true },
      });
      if (!location) {
        throw new AppError(404, "NOT_FOUND", "Rack location not found at site.");
      }
    }

    for (const line of input.lines) {
      if (line.reason === "other" && !line.reasonNote?.trim()) {
        throw new AppError(400, "VALIDATION_ERROR", "Reason 'other' requires a note.");
      }
    }

    const session = await this.prisma.$transaction(
      async (tx) => {
        const totals = await tx.stockMovement.groupBy({
          by: ["skuId"],
          where: {
            companyId: actor.companyId,
            siteId: input.siteId,
            skuId: { in: skuIds },
          },
          _sum: { quantityDelta: true },
        });
        const expectedBySku = new Map(
          totals.map((row) => [row.skuId, row._sum.quantityDelta ?? 0]),
        );

        const computedLines = input.lines.map((line) => {
          const expectedQuantity = expectedBySku.get(line.skuId) ?? 0;
          const difference = line.observedQuantity - expectedQuantity;
          return {
            skuId: line.skuId,
            observedQuantity: line.observedQuantity,
            expectedQuantity,
            difference,
            reason: line.reason ?? (difference === 0 ? "matched" : "pending"),
            reasonNote: line.reasonNote?.trim() ?? null,
          };
        });

        const hasDifference = computedLines.some((line) => line.difference !== 0);

        return tx.countSession.create({
          data: {
            companyId: actor.companyId,
            siteId: input.siteId,
            locationId: input.locationId ?? null,
            rackLabel: input.rackLabel.trim(),
            status: hasDifference ? "PENDING_APPROVAL" : "NO_DIFFERENCE",
            countedByUserId: actor.userId,
            lines: {
              create: computedLines,
            },
          },
          include: { lines: true },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    if (actor.role === "store_staff") {
      return {
        ...session,
        lines: session.lines.map((line) => ({
          id: line.id,
          companyId: line.companyId,
          countSessionId: line.countSessionId,
          skuId: line.skuId,
          observedQuantity: line.observedQuantity,
          expectedQuantity: null,
          difference: null,
          reason: line.reason,
          reasonNote: line.reasonNote,
        })),
      };
    }

    return session;
  }

  async approveCount(
    actor: AuthContext,
    countId: string,
    input: ApproveCountInput,
  ) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager"],
      "Count approval requires store manager, godown in-charge, or administrator permissions.",
    );

    const ledger = new LedgerService(this.prisma, this.stockEventPublisher);
    const action = input.action ?? "APPROVE";

    const { updatedSession, committedMovements } = await this.prisma.$transaction(
      async (tx) => {
        const session = await tx.countSession.findFirst({
          where: { id: countId, companyId: actor.companyId },
          include: { lines: true },
        });
        if (!session) {
          throw new AppError(404, "NOT_FOUND", "Count session not found.");
        }

        if (actor.role === "store_manager") {
          requireSiteAccess(actor, session.siteId);
        }

        if (session.status !== "PENDING_APPROVAL") {
          throw new AppError(
            409,
            "COUNT_NOT_PENDING",
            `Count session status ${session.status} cannot be approved or rejected.`,
          );
        }

        const totalAbsDiff = session.lines.reduce(
          (sum, line) => sum + Math.abs(line.difference),
          0,
        );

        // Rule 6: Differences up to 2 pieces per rack can be approved by the store manager.
        // Anything larger goes to the godown in-charge or an administrator.
        if (totalAbsDiff > 2 && actor.role === "store_manager") {
          throw new AppError(
            403,
            "FORBIDDEN",
            `Count difference of ${totalAbsDiff} pieces exceeds the store manager 2-piece per rack approval limit; godown in-charge or administrator approval is required.`,
          );
        }

        if (action === "REJECT") {
          const rejected = await tx.countSession.update({
            where: { id: session.id },
            data: {
              status: "REJECTED",
              approvedByUserId: actor.userId,
              approvedAt: new Date(),
              approvalNote: input.note?.trim() ?? null,
            },
            include: { lines: true },
          });
          return { updatedSession: rejected, committedMovements: [] };
        }

        const variantIds = session.lines.map((line) => line.skuId);
        const variants = await tx.itemVariant.findMany({
          where: { companyId: actor.companyId, id: { in: variantIds } },
          select: { id: true, mrp: true },
        });
        const mrpBySku = new Map(variants.map((v) => [v.id, Number(v.mrp ?? 0)]));

        const movements = [];
        for (const line of session.lines) {
          if (line.difference === 0) {
            continue;
          }

          const mrp = mrpBySku.get(line.skuId) ?? 0;
          const absDiff = Math.abs(line.difference);
          if ((absDiff > 20 || absDiff * mrp > 25000) && actor.role !== "administrator") {
            throw new AppError(
              403,
              "FORBIDDEN",
              "Adjustments above 20 pieces or Rs. 25,000 MRP value require administrator approval.",
            );
          }

          const lineOverride = input.lineReasons?.[line.id];
          const chosenReason =
            lineOverride?.reason ??
            input.reason ??
            (MANUAL_ADJUSTMENT_REASONS.includes(line.reason as ManualAdjustmentReason)
              ? (line.reason as ManualAdjustmentReason)
              : undefined);
          if (!chosenReason) {
            throw new AppError(
              400,
              "VALIDATION_ERROR",
              "Approval requires a fixed adjustment reason.",
            );
          }

          const chosenNote =
            lineOverride?.note?.trim() ??
            input.note?.trim() ??
            line.reasonNote?.trim() ??
            undefined;
          if (chosenReason === "other" && !chosenNote) {
            throw new AppError(
              400,
              "VALIDATION_ERROR",
              "Reason 'other' requires an explanation note.",
            );
          }

          await tx.countLine.update({
            where: { id: line.id },
            data: {
              reason: chosenReason,
              reasonNote: chosenNote ?? null,
            },
          });

          const reasonPrefix = `count:${session.rackLabel}:${chosenReason}`;
          const reasonText = chosenNote
            ? `${reasonPrefix} (${Array.from(chosenNote).slice(0, 497 - reasonPrefix.length).join("")})`
            : reasonPrefix;

          const movement = await ledger.postMovement(tx, {
            companyId: actor.companyId,
            skuId: line.skuId,
            siteId: session.siteId,
            quantityDelta: line.difference,
            type: "ADJUSTMENT",
            reason: reasonText,
            userId: actor.userId,
          });
          movements.push(movement);
        }

        const approved = await tx.countSession.update({
          where: { id: session.id },
          data: {
            status: "APPROVED",
            approvedByUserId: actor.userId,
            approvedAt: new Date(),
            approvalNote: input.note?.trim() ?? null,
          },
          include: { lines: true },
        });

        return { updatedSession: approved, committedMovements: movements };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ).catch((error: unknown) => {
      if (error instanceof ReservedStockError) {
        throw new AppError(409, "STOCK_HELD_OR_AT_TAILOR", error.message);
      }
      if (error instanceof InsufficientStockError) {
        throw new AppError(409, "INSUFFICIENT_STOCK", error.message);
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
        throw new AppError(409, "COUNT_DECISION_CONFLICT", "Stock or the count changed during this decision. Refresh and try again if the count is still pending.");
      }
      throw error;
    });

    for (const movement of committedMovements) {
      await ledger.publishCommittedMovement(movement);
    }

    return updatedSession;
  }
}
