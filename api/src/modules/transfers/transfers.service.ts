import { randomUUID } from "node:crypto";
import type { Prisma, StockMovement, Transfer } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import {
  InsufficientStockError,
  LedgerService,
  ReservedStockError,
} from "../ledger/ledger.service.js";
import type { AuthContext, TransferDependencies } from "./contracts.js";

type DispatchLineInput =
  | { skuId: string; quantity: number; setDefinitionId?: never; setCount?: never }
  | {
      setDefinitionId: string;
      colourCode: string;
      setCount: number;
      skuId?: never;
      quantity?: never;
    };

const maxStockQuantity = 2_147_483_647;

export interface DispatchTransferInput {
  fromSiteId: string;
  toSiteId: string;
  vehicle?: string;
  draft?: boolean;
  lines: DispatchLineInput[];
}

export interface ReceiveTransferLineInput {
  transferLineId: string;
  quantityReceived: number;
  shortfallReason?: string;
}

export interface ReceiveTransferInput {
  lines: ReceiveTransferLineInput[];
  shortfallManagerNote?: string;
}

interface ExpandedLine {
  skuId: string;
  quantity: number;
  partOfSet: boolean;
  setSnapshot?: Prisma.InputJsonObject;
}

const transferRoles = new Set(["administrator", "godown_in_charge", "store_manager"]);

function assertTransferRole(actor: AuthContext): void {
  if (!transferRoles.has(actor.role)) {
    throw new AppError(403, "TRANSFER_ROLE_REQUIRED", "Your role cannot manage transfers.");
  }
}

function assertSiteAccess(actor: AuthContext, siteIds: string[]): void {
  if (siteIds.some((siteId) => !actor.siteIds.includes(siteId))) {
    throw new AppError(403, "SITE_ACCESS_DENIED", "You do not have access to one or more sites.");
  }
}

function sizeRatioEntries(value: Prisma.JsonValue): Array<[string, number]> {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    throw new AppError(422, "INVALID_SET_RATIO", "The set has an invalid size ratio.");
  }

  const entries = Object.entries(value);
  if (
    entries.length === 0 ||
    entries.some(
      ([sizeCode, quantity]) =>
        !sizeCode.trim() ||
        typeof quantity !== "number" ||
        !Number.isSafeInteger(quantity) ||
        quantity > maxStockQuantity ||
        quantity <= 0,
    )
  ) {
    throw new AppError(422, "INVALID_SET_RATIO", "The set has an invalid size ratio.");
  }

  return entries as Array<[string, number]>;
}

export type TransferStatus = "DRAFT" | "DISPATCHED" | "RECEIVED" | "CLOSED";

export class TransferService {
  private readonly ledger: LedgerService;

  constructor(private readonly dependencies: TransferDependencies) {
    this.ledger = new LedgerService(
      dependencies.prisma,
      dependencies.stockEventPublisher,
    );
  }

  async list(
    actor: AuthContext,
    options: { status?: TransferStatus } = {},
  ): Promise<Transfer[]> {
    if (actor.siteIds.length === 0) {
      return [];
    }

    return this.dependencies.prisma.transfer.findMany({
      where: {
        companyId: actor.companyId,
        ...(options.status ? { status: options.status } : {}),
        OR: [
          { fromSiteId: { in: actor.siteIds } },
          { toSiteId: { in: actor.siteIds } },
        ],
      },
      include: {
        lines: { orderBy: { id: "asc" } },
      },
      orderBy: { dispatchedAt: "desc" },
      take: 50,
    });
  }

  async getById(actor: AuthContext, transferId: string): Promise<Transfer> {
    const transfer = await this.dependencies.prisma.transfer.findFirst({
      where: { id: transferId, companyId: actor.companyId },
      include: {
        lines: { orderBy: { id: "asc" } },
      },
    });
    if (!transfer) {
      throw new AppError(404, "NOT_FOUND", "Transfer not found.");
    }
    if (
      !actor.siteIds.includes(transfer.fromSiteId) &&
      !actor.siteIds.includes(transfer.toSiteId)
    ) {
      throw new AppError(
        403,
        "SITE_ACCESS_DENIED",
        "You do not have access to this transfer.",
      );
    }
    return transfer;
  }

  private async postDispatchMovements(
    tx: Prisma.TransactionClient,
    actor: AuthContext,
    transferId: string,
    fromSiteId: string,
    lines: Array<{
      transferLineId: string;
      skuId: string;
      quantity: number;
      partOfSet: boolean;
    }>,
  ): Promise<StockMovement[]> {
    const movements: StockMovement[] = [];
    for (const line of lines) {
      try {
        const movement = await this.ledger.postMovement(tx, {
          companyId: actor.companyId,
          skuId: line.skuId,
          siteId: fromSiteId,
          quantityDelta: -line.quantity,
          type: "TRANSFER_OUT",
          reason: `Transfer ${transferId} dispatched`,
          userId: actor.userId,
          transferLineId: line.transferLineId,
        });
        movements.push(movement);
      } catch (error) {
        if (error instanceof ReservedStockError) {
          throw new AppError(
            409,
            "STOCK_HELD_OR_AT_TAILOR",
            "Some stock is held for a customer or at the tailor.",
          );
        }
        if (error instanceof InsufficientStockError && line.partOfSet) {
          throw new AppError(
            409,
            "INCOMPLETE_SET",
            "There is not enough available stock to dispatch every size in the set.",
          );
        }
        throw error;
      }
    }
    return movements;
  }

  async dispatch(actor: AuthContext, input: DispatchTransferInput): Promise<Transfer> {
    assertTransferRole(actor);
    if (input.fromSiteId === input.toSiteId) {
      throw new AppError(400, "INVALID_TRANSFER_SITES", "Sender and receiver sites must differ.");
    }
    assertSiteAccess(actor, [input.fromSiteId, input.toSiteId]);

    const expandedLines = await this.expandLines(actor.companyId, input.lines);

    let committed: { transfer: Transfer; movements: StockMovement[] };
    try {
      committed = await this.dependencies.prisma.$transaction(async (tx) => {
        const transfer = await tx.transfer.create({
          data: {
            companyId: actor.companyId,
            fromSiteId: input.fromSiteId,
            toSiteId: input.toSiteId,
            vehicle: input.vehicle,
            createdByUserId: actor.userId,
            status: input.draft ? "DRAFT" : "DISPATCHED",
          },
        });

        const dispatchLines: Array<{
          transferLineId: string;
          skuId: string;
          quantity: number;
          partOfSet: boolean;
        }> = [];
        for (const line of expandedLines) {
          const transferLine = await tx.transferLine.create({
            data: {
              companyId: actor.companyId,
              transferId: transfer.id,
              skuId: line.skuId,
              quantityDispatched: line.quantity,
              setSnapshot: line.setSnapshot,
            },
          });
          dispatchLines.push({
            transferLineId: transferLine.id,
            skuId: line.skuId,
            quantity: line.quantity,
            partOfSet: line.partOfSet,
          });
        }

        const movements = input.draft
          ? []
          : await this.postDispatchMovements(tx, actor, transfer.id, input.fromSiteId, dispatchLines);

        const createdTransfer = await tx.transfer.findUniqueOrThrow({
          where: { id: transfer.id },
          include: { lines: true },
        });
        return { transfer: createdTransfer, movements };
      });
    } catch (error) {
      if (error instanceof ReservedStockError) {
        throw new AppError(
          409,
          "STOCK_HELD_OR_AT_TAILOR",
          "Some stock is held for a customer or at the tailor.",
        );
      }
      if (error instanceof InsufficientStockError) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          "There is not enough on-hand stock to dispatch this quantity.",
        );
      }
      throw error;
    }

    for (const movement of committed.movements) {
      await this.ledger.publishCommittedMovement(movement);
    }
    return committed.transfer;
  }

  async dispatchDraft(actor: AuthContext, transferId: string): Promise<Transfer> {
    assertTransferRole(actor);

    let committed: { transfer: Transfer; movements: StockMovement[] };
    try {
      committed = await this.dependencies.prisma.$transaction(async (tx) => {
        const transfer = await tx.transfer.findFirst({
          where: { id: transferId, companyId: actor.companyId },
          include: { lines: { orderBy: { id: "asc" } } },
        });
        if (!transfer) {
          throw new AppError(404, "NOT_FOUND", "Transfer not found.");
        }
        assertSiteAccess(actor, [transfer.fromSiteId, transfer.toSiteId]);

        if (transfer.status !== "DRAFT") {
          throw new AppError(
            409,
            "ILLEGAL_TRANSFER_STEP",
            `Only DRAFT transfers can be dispatched (current status: ${transfer.status}).`,
          );
        }

        const updated = await tx.transfer.updateMany({
          where: {
            id: transfer.id,
            companyId: actor.companyId,
            status: "DRAFT",
          },
          data: {
            status: "DISPATCHED",
            dispatchedAt: new Date(),
          },
        });
        if (updated.count !== 1) {
          throw new AppError(
            409,
            "ILLEGAL_TRANSFER_STEP",
            "Transfer is no longer in DRAFT status.",
          );
        }

        const movements = await this.postDispatchMovements(
          tx,
          actor,
          transfer.id,
          transfer.fromSiteId,
          transfer.lines.map((line) => ({
            transferLineId: line.id,
            skuId: line.skuId,
            quantity: line.quantityDispatched,
            partOfSet: line.setSnapshot !== null,
          })),
        );

        const dispatchedTransfer = await tx.transfer.findUniqueOrThrow({
          where: { id: transfer.id },
          include: { lines: { orderBy: { id: "asc" } } },
        });
        return { transfer: dispatchedTransfer, movements };
      });
    } catch (error) {
      if (error instanceof ReservedStockError) {
        throw new AppError(
          409,
          "STOCK_HELD_OR_AT_TAILOR",
          "Some stock is held for a customer or at the tailor.",
        );
      }
      if (error instanceof InsufficientStockError) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          "There is not enough on-hand stock to dispatch this quantity.",
        );
      }
      throw error;
    }

    for (const movement of committed.movements) {
      await this.ledger.publishCommittedMovement(movement);
    }
    return committed.transfer;
  }

  async receive(
    actor: AuthContext,
    transferId: string,
    input: ReceiveTransferInput,
  ): Promise<Transfer> {
    assertTransferRole(actor);

    const committed = await this.dependencies.prisma.$transaction(async (tx) => {
      const movements: StockMovement[] = [];
      const transfer = await tx.transfer.findFirst({
        where: { id: transferId, companyId: actor.companyId },
        include: { lines: true },
      });
      if (!transfer) {
        throw new AppError(404, "NOT_FOUND", "Transfer not found.");
      }
      assertSiteAccess(actor, [transfer.toSiteId]);
      if (transfer.status === "DRAFT") {
        throw new AppError(
          409,
          "TRANSFER_NOT_DISPATCHED",
          "Transfer has not been dispatched yet.",
        );
      }
      if (transfer.status !== "DISPATCHED") {
        throw new AppError(409, "TRANSFER_ALREADY_RECEIVED", "This transfer has already been received.");
      }

      const providedLines = new Map(
        input.lines.map((line) => [line.transferLineId, line]),
      );
      if (
        providedLines.size !== transfer.lines.length ||
        transfer.lines.some((line) => !providedLines.has(line.id))
      ) {
        throw new AppError(
          400,
          "TRANSFER_LINES_MISMATCH",
          "Provide an actual received quantity for every transfer line.",
        );
      }

      for (const line of transfer.lines) {
        const actual = providedLines.get(line.id);
        if (!actual) {
          throw new AppError(400, "TRANSFER_LINES_MISMATCH", "Transfer line was not reported.");
        }
        if (actual.quantityReceived > line.quantityDispatched) {
          throw new AppError(
            400,
            "OVER_RECEIPT",
            "Received quantity cannot exceed the dispatched quantity.",
          );
        }
        if (
          actual.quantityReceived < line.quantityDispatched &&
          !actual.shortfallReason?.trim()
        ) {
          throw new AppError(
            400,
            "SHORTFALL_REASON_REQUIRED",
            "A reason is required for every line with a shortfall.",
          );
        }
      }

      const dispatchedTotal = transfer.lines.reduce(
        (sum, line) => sum + line.quantityDispatched,
        0,
      );
      const shortfallTotal = transfer.lines.reduce((sum, line) => {
        const received = providedLines.get(line.id)?.quantityReceived ?? 0;
        return sum + line.quantityDispatched - received;
      }, 0);
      const requiresManagerNote = shortfallTotal * 50 > dispatchedTotal;
      if (
        requiresManagerNote &&
        (!input.shortfallManagerNote?.trim() || actor.role !== "store_manager")
      ) {
        throw new AppError(
          400,
          "MANAGER_NOTE_REQUIRED",
          "A store manager must provide a note when shortfall exceeds one piece per 50 sent.",
        );
      }

      const updatedTransfer = await tx.transfer.updateMany({
        where: {
          id: transfer.id,
          companyId: actor.companyId,
          status: "DISPATCHED",
        },
        data: {
          status: "RECEIVED",
          receivedByUserId: actor.userId,
          receivedAt: new Date(),
        },
      });
      if (updatedTransfer.count !== 1) {
        throw new AppError(
          409,
          "TRANSFER_ALREADY_RECEIVED",
          "This transfer has already been received.",
        );
      }

      for (const line of transfer.lines) {
        const actual = providedLines.get(line.id);
        if (!actual) {
          throw new AppError(400, "TRANSFER_LINES_MISMATCH", "Transfer line was not reported.");
        }
        const shortfall = line.quantityDispatched - actual.quantityReceived;
        const updatedLine = await tx.transferLine.updateMany({
          where: { id: line.id, companyId: actor.companyId, transferId: transfer.id },
          data: {
            quantityReceived: actual.quantityReceived,
            shortfallReason: shortfall > 0 ? actual.shortfallReason?.trim() : null,
            shortfallManagerNote:
              requiresManagerNote ? input.shortfallManagerNote?.trim() : null,
          },
        });
        if (updatedLine.count !== 1) {
          throw new AppError(409, "TRANSFER_LINE_CHANGED", "Transfer line could not be updated.");
        }
        if (actual.quantityReceived > 0) {
          const movement = await this.ledger.postMovement(tx, {
            companyId: actor.companyId,
            skuId: line.skuId,
            siteId: transfer.toSiteId,
            quantityDelta: actual.quantityReceived,
            type: "TRANSFER_IN",
            reason: `Transfer ${transfer.id} received`,
            userId: actor.userId,
            transferLineId: line.id,
          });
          movements.push(movement);
        }
      }

      const receivedTransfer = await tx.transfer.findUniqueOrThrow({
        where: { id: transfer.id },
        include: { lines: true },
      });
      return { transfer: receivedTransfer, movements };
    });

    for (const movement of committed.movements) {
      await this.ledger.publishCommittedMovement(movement);
    }
    return committed.transfer;
  }

  async close(actor: AuthContext, transferId: string): Promise<Transfer> {
    assertTransferRole(actor);

    return this.dependencies.prisma.$transaction(async (tx) => {
      const transfer = await tx.transfer.findFirst({
        where: { id: transferId, companyId: actor.companyId },
        include: { lines: true },
      });
      if (!transfer) {
        throw new AppError(404, "NOT_FOUND", "Transfer not found.");
      }
      assertSiteAccess(actor, [transfer.toSiteId]);
      if (transfer.status === "CLOSED") {
        throw new AppError(409, "TRANSFER_ALREADY_CLOSED", "This transfer is already closed.");
      }
      if (transfer.status !== "RECEIVED") {
        throw new AppError(409, "TRANSFER_NOT_RECEIVED", "Receive the transfer before closing it.");
      }
      if (transfer.lines.some((line) => line.quantityReceived === null)) {
        throw new AppError(
          409,
          "TRANSFER_LINES_NOT_RECEIVED",
          "Every transfer line must have an actual received quantity before closing.",
        );
      }

      const shortfallLines = transfer.lines.filter(
        (line) =>
          line.quantityReceived !== null &&
          line.quantityReceived < line.quantityDispatched,
      );
      if (shortfallLines.some((line) => !line.shortfallReason?.trim())) {
        throw new AppError(
          409,
          "SHORTFALL_REASON_REQUIRED",
          "Every shortfall must have a reason before the transfer can close.",
        );
      }

      const dispatchedTotal = transfer.lines.reduce(
        (sum, line) => sum + line.quantityDispatched,
        0,
      );
      const shortfallTotal = transfer.lines.reduce(
        (sum, line) =>
          sum + Math.max(0, line.quantityDispatched - (line.quantityReceived ?? 0)),
        0,
      );
      if (
        shortfallTotal * 50 > dispatchedTotal &&
        (actor.role !== "store_manager" ||
          shortfallLines.some((line) => !line.shortfallManagerNote?.trim()))
      ) {
        throw new AppError(
          409,
          "MANAGER_NOTE_REQUIRED",
          "A store-manager note is required for a shortfall above one piece per 50 sent.",
        );
      }

      const closed = await tx.transfer.updateMany({
        where: {
          id: transfer.id,
          companyId: actor.companyId,
          status: "RECEIVED",
        },
        data: { status: "CLOSED" },
      });
      if (closed.count !== 1) {
        throw new AppError(
          409,
          "TRANSFER_ALREADY_CLOSED",
          "This transfer was closed by another request.",
        );
      }

      for (const line of shortfallLines) {
        const closedLine = await tx.transferLine.updateMany({
          where: {
            id: line.id,
            companyId: actor.companyId,
            transferId: transfer.id,
            shortfallClosedAt: null,
          },
          data: {
            shortfallClosedAt: new Date(),
            shortfallClosedByUserId: actor.userId,
          },
        });
        if (closedLine.count !== 1) {
          throw new AppError(409, "SHORTFALL_ALREADY_CLOSED", "A shortfall was already closed.");
        }
      }

      return tx.transfer.findUniqueOrThrow({
        where: { id: transfer.id },
        include: { lines: true },
      });
    });
  }

  private async expandLines(
    companyId: string,
    inputLines: DispatchLineInput[],
  ): Promise<ExpandedLine[]> {
    const expanded: ExpandedLine[] = [];

    for (const input of inputLines) {
      if ("skuId" in input && input.skuId) {
        const sku = await this.dependencies.catalog.findSku(companyId, input.skuId);
        if (!sku) {
          throw new AppError(404, "NOT_FOUND", "SKU not found.");
        }
        expanded.push({ skuId: sku.id, quantity: input.quantity, partOfSet: false });
        continue;
      }

      if (!("setDefinitionId" in input) || !input.setDefinitionId) {
        throw new AppError(400, "INVALID_TRANSFER_LINE", "Transfer line is invalid.");
      }
      const set = await this.dependencies.prisma.setDefinition.findFirst({
        where: {
          id: input.setDefinitionId,
          companyId,
          isActive: true,
        },
      });
      if (!set) {
        throw new AppError(404, "NOT_FOUND", "Set definition not found.");
      }

      const ratioEntries = sizeRatioEntries(set.sizeRatio);
      if (
        ratioEntries.length !== 5 ||
        ["S", "M", "L", "XL", "XXL"].some(
          (sizeCode) => !ratioEntries.some(([entrySize]) => entrySize === sizeCode),
        )
      ) {
        throw new AppError(
          422,
          "INCOMPLETE_SET",
          "A set must define its ratio for S, M, L, XL, and XXL.",
        );
      }
      const ratio = Object.fromEntries(ratioEntries);
      const setSnapshot: Prisma.InputJsonObject = {
        setBatchId: randomUUID(),
        setDefinitionId: set.id,
        setCode: set.code,
        setCount: input.setCount,
        colourCode: input.colourCode,
        sizeRatio: ratio,
      };
      for (const [sizeCode, piecesPerSet] of Object.entries(ratio)) {
        const skus = await this.dependencies.catalog.findSkusForStyleSizes(
          companyId,
          set.styleId,
          input.colourCode,
          [sizeCode],
        );
        if (skus.length !== 1) {
          throw new AppError(
            422,
            "INCOMPLETE_SET",
            `The set cannot be expanded because size ${sizeCode} has no matching SKU.`,
          );
        }
        const quantity = piecesPerSet * input.setCount;
        if (!Number.isSafeInteger(quantity) || quantity > maxStockQuantity) {
          throw new AppError(400, "INVALID_SET_COUNT", "Set quantity is too large.");
        }
        expanded.push({
          skuId: skus[0].id,
          quantity,
          partOfSet: true,
          setSnapshot,
        });
      }
    }

    return expanded;
  }
}
