import { PrismaClient, type Prisma, type StockMovement } from "@prisma/client";
import {
  toStockChangedEvent,
  type IStockEventPublisher,
} from "./stock-events.js";

export interface MovementInput {
  companyId: string;
  skuId: string;
  siteId: string;
  quantityDelta: number;
  type: string;
  reason: string;
  userId: string;
  reversesId?: string;
  transferLineId?: string;
}

export interface LedgerUser {
  companyId: string;
  userId: string;
}

export type OpeningMovementInput = Omit<MovementInput, "type" | "reversesId">;

type MovementForReversal = Pick<
  StockMovement,
  "id" | "companyId" | "skuId" | "siteId" | "quantityDelta"
>;

export class InsufficientStockError extends Error {
  constructor() {
    super("Insufficient on-hand stock for this movement.");
    this.name = "InsufficientStockError";
  }
}

export class ReservedStockError extends Error {
  constructor() {
    super("The movement would consume stock held for a customer or at the tailor.");
    this.name = "ReservedStockError";
  }
}

export class StockMovementNotFoundError extends Error {
  constructor() {
    super("Stock movement not found.");
    this.name = "StockMovementNotFoundError";
  }
}

export class StockMovementAlreadyReversedError extends Error {
  constructor() {
    super("Stock movement has already been reversed.");
    this.name = "StockMovementAlreadyReversedError";
  }
}

function assertMovementDetails(type: string, reason: string): void {
  if (!type.trim()) {
    throw new TypeError("Movement type is required.");
  }
  if (!reason.trim()) {
    throw new TypeError("Movement reason is required.");
  }
}

export class LedgerService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly stockEventPublisher?: IStockEventPublisher,
  ) {}

  async publishCommittedMovement(movement: StockMovement): Promise<void> {
    await this.stockEventPublisher?.publishStockChanged(toStockChangedEvent(movement));
  }

  async postMovement(
    tx: Prisma.TransactionClient,
    input: MovementInput,
  ): Promise<StockMovement> {
    if (!Number.isSafeInteger(input.quantityDelta) || input.quantityDelta === 0) {
      throw new TypeError("Movement quantityDelta must be a non-zero safe integer.");
    }
    assertMovementDetails(input.type, input.reason);

    await tx.stockBalance.upsert({
      where: {
        companyId_skuId_siteId: {
          companyId: input.companyId,
          skuId: input.skuId,
          siteId: input.siteId,
        },
      },
      create: {
        companyId: input.companyId,
        skuId: input.skuId,
        siteId: input.siteId,
        onHand: 0,
      },
      update: {
        updatedAt: new Date(),
      },
    });

    const updatedRows = await tx.$executeRaw`
      UPDATE "stock_balances"
      SET "on_hand" = "on_hand" + ${input.quantityDelta},
          "updated_at" = CURRENT_TIMESTAMP
      WHERE "company_id" = ${input.companyId}::uuid
        AND "sku_id" = ${input.skuId}::uuid
        AND "site_id" = ${input.siteId}::uuid
        AND (
          ${input.quantityDelta} >= 0
          OR "on_hand" + ${input.quantityDelta} >= "on_hold" + "at_tailor"
        )
    `;

    if (updatedRows !== 1) {
      const [balance] = await tx.$queryRaw<
        Array<{ onHand: number; onHold: number; atTailor: number }>
      >`
        SELECT
          "on_hand" AS "onHand",
          "on_hold" AS "onHold",
          "at_tailor" AS "atTailor"
        FROM "stock_balances"
        WHERE "company_id" = ${input.companyId}::uuid
          AND "sku_id" = ${input.skuId}::uuid
          AND "site_id" = ${input.siteId}::uuid
      `;
      if (balance && input.quantityDelta < 0) {
        if (balance.onHand < -input.quantityDelta) {
          throw new InsufficientStockError();
        }
        if (
          balance.onHand + input.quantityDelta <
          balance.onHold + balance.atTailor
        ) {
          throw new ReservedStockError();
        }
      }
      throw new InsufficientStockError();
    }

    try {
      return await tx.stockMovement.create({
        data: {
          companyId: input.companyId,
          skuId: input.skuId,
          siteId: input.siteId,
          quantityDelta: input.quantityDelta,
          type: input.type,
          reason: input.reason,
          userId: input.userId,
          reversesId: input.reversesId,
          transferLineId: input.transferLineId,
        },
      });
    } catch (error) {
      if (
        input.reversesId &&
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "P2002"
      ) {
        throw new StockMovementAlreadyReversedError();
      }
      throw error;
    }
  }

  async openingMovement(
    tx: Prisma.TransactionClient,
    input: OpeningMovementInput,
  ): Promise<StockMovement> {
    if (input.quantityDelta <= 0) {
      throw new TypeError("Opening movement quantityDelta must be positive.");
    }

    return this.postMovement(tx, {
      ...input,
      type: "OPENING",
    });
  }

  async reverseMovement(
    movementId: string,
    user: LedgerUser,
    reason: string,
  ): Promise<StockMovement> {
    assertMovementDetails("REVERSAL", reason);

    const reversal = await this.prisma.$transaction(async (tx) => {
      const [original] = await tx.$queryRaw<MovementForReversal[]>`
        SELECT
          "id",
          "company_id" AS "companyId",
          "sku_id" AS "skuId",
          "site_id" AS "siteId",
          "quantity_delta" AS "quantityDelta"
        FROM "stock_movements"
        WHERE "id" = ${movementId}::uuid
          AND "company_id" = ${user.companyId}::uuid
        FOR UPDATE
      `;

      if (!original) {
        throw new StockMovementNotFoundError();
      }

      const existingReversal = await tx.stockMovement.findFirst({
        where: {
          companyId: user.companyId,
          reversesId: original.id,
        },
        select: {
          id: true,
        },
      });

      if (existingReversal) {
        throw new StockMovementAlreadyReversedError();
      }

      return this.postMovement(tx, {
        companyId: original.companyId,
        skuId: original.skuId,
        siteId: original.siteId,
        quantityDelta: -original.quantityDelta,
        type: "REVERSAL",
        reason,
        userId: user.userId,
        reversesId: original.id,
      });
    });

    await this.publishCommittedMovement(reversal);
    return reversal;
  }
}
