import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import {
  InsufficientStockError,
  LedgerService,
  StockMovementAlreadyReversedError,
  StockMovementNotFoundError,
} from "../src/modules/ledger/ledger.service.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();
const ledger = new LedgerService(prisma);

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

function stockKey() {
  return {
    companyId: randomUUID(),
    skuId: randomUUID(),
    siteId: randomUUID(),
  };
}

describe("ledger service", () => {
  it("allows linked movement inserts but rejects updates and deletes", async () => {
    const companyId = randomUUID();
    const transferId = randomUUID();
    const transferLineId = randomUUID();
    const skuId = randomUUID();
    const siteId = randomUUID();
    const userId = randomUUID();
    const movementId = randomUUID();

    await prisma.transfer.create({
      data: {
        id: transferId,
        companyId,
        fromSiteId: siteId,
        toSiteId: randomUUID(),
        createdByUserId: userId,
        lines: {
          create: {
            id: transferLineId,
            skuId,
            quantityDispatched: 1,
          },
        },
      },
    });

    const inserted = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "stock_movements" (
        "id",
        "company_id",
        "sku_id",
        "site_id",
        "quantity_delta",
        "type",
        "reason",
        "user_id",
        "transfer_line_id"
      )
      VALUES (
        ${movementId}::uuid,
        ${companyId}::uuid,
        ${skuId}::uuid,
        ${siteId}::uuid,
        -1,
        'TRANSFER_OUT',
        'transfer dispatch',
        ${userId}::uuid,
        ${transferLineId}::uuid
      )
      RETURNING "id"
    `;

    expect(inserted).toEqual([{ id: movementId }]);

    await expect(
      prisma.$executeRaw`
        UPDATE "stock_movements"
        SET "reason" = 'edited movement'
        WHERE "id" = ${movementId}::uuid
      `,
    ).rejects.toThrow("append-only");

    await expect(
      prisma.$executeRaw`
        DELETE FROM "stock_movements"
        WHERE "id" = ${movementId}::uuid
      `,
    ).rejects.toThrow("append-only");

    const persisted = await prisma.$queryRaw<
      Array<{ id: string; transferLineId: string }>
    >`
      SELECT "id", "transfer_line_id" AS "transferLineId"
      FROM "stock_movements"
      WHERE "id" = ${movementId}::uuid
    `;

    expect(persisted).toEqual([{ id: movementId, transferLineId }]);
    await expect(
      prisma.stockMovement.findUniqueOrThrow({
        where: { id: movementId },
        select: { transferLineId: true },
      }),
    ).resolves.toEqual({ transferLineId });
  });

  it("rejects a movement that would make on-hand stock negative", async () => {
    const key = stockKey();
    const userId = randomUUID();

    await expect(
      prisma.$transaction((tx) =>
        ledger.postMovement(tx, {
          ...key,
          quantityDelta: -1,
          type: "ADJUSTMENT",
          reason: "miscount",
          userId,
        }),
      ),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    const balance = await prisma.stockBalance.findUnique({
      where: {
        companyId_skuId_siteId: key,
      },
    });
    const movementCount = await prisma.stockMovement.count({
      where: key,
    });

    expect(balance?.onHand ?? 0).toBe(0);
    expect(movementCount).toBe(0);
  });

  it(
    "keeps all 50 concurrent entries in the balance and ledger",
    async () => {
      const key = stockKey();
      const userId = randomUUID();
      const openingQuantity = 17;

      await prisma.$transaction((tx) =>
        ledger.openingMovement(tx, {
          ...key,
          quantityDelta: openingQuantity,
          reason: "opening stock",
          userId,
        }),
      );

      await Promise.all(
        Array.from({ length: 50 }, () =>
          prisma.$transaction(
            (tx) =>
              ledger.postMovement(tx, {
                ...key,
                quantityDelta: 1,
                type: "RECEIPT",
                reason: "parallel test entry",
                userId,
              }),
            { maxWait: 10_000, timeout: 30_000 },
          ),
        ),
      );

      const balance = await prisma.stockBalance.findUniqueOrThrow({
        where: {
          companyId_skuId_siteId: key,
        },
      });
      const movementCount = await prisma.stockMovement.count({
        where: key,
      });
      const movementTotal = await prisma.stockMovement.aggregate({
        where: key,
        _sum: { quantityDelta: true },
      });

      expect(balance.onHand).toBe(openingQuantity + 50);
      expect(movementCount).toBe(51);
      expect(movementTotal._sum.quantityDelta).toBe(balance.onHand);
    },
    30_000,
  );

  it(
    "accepts only concurrent deductions covered by on-hand stock",
    async () => {
      const key = stockKey();
      const userId = randomUUID();
      const openingQuantity = 13;

      await prisma.$transaction((tx) =>
        ledger.openingMovement(tx, {
          ...key,
          quantityDelta: openingQuantity,
          reason: "opening stock",
          userId,
        }),
      );

      const results = await Promise.allSettled(
        Array.from({ length: 50 }, () =>
          prisma.$transaction(
            (tx) =>
              ledger.postMovement(tx, {
                ...key,
                quantityDelta: -1,
                type: "ADJUSTMENT",
                reason: "concurrent stock use",
                userId,
              }),
            { maxWait: 10_000, timeout: 30_000 },
          ),
        ),
      );
      const accepted = results.filter((result) => result.status === "fulfilled");
      const rejected = results.filter((result) => result.status === "rejected");
      const balance = await prisma.stockBalance.findUniqueOrThrow({
        where: {
          companyId_skuId_siteId: key,
        },
      });
      const movementCount = await prisma.stockMovement.count({
        where: key,
      });

      expect(accepted).toHaveLength(openingQuantity);
      expect(rejected).toHaveLength(50 - openingQuantity);
      expect(rejected.every(
        (result) =>
          result.status === "rejected" && result.reason instanceof InsufficientStockError,
      )).toBe(true);
      expect(balance.onHand).toBe(openingQuantity - accepted.length);
      expect(movementCount).toBe(openingQuantity + 1);
    },
    30_000,
  );

  it("reverses a movement only within its company and only once", async () => {
    const key = stockKey();
    const userId = randomUUID();
    const original = await prisma.$transaction((tx) =>
      ledger.openingMovement(tx, {
        ...key,
        quantityDelta: 8,
        reason: "opening stock",
        userId,
      }),
    );

    await expect(
      ledger.reverseMovement(original.id, { companyId: key.companyId, userId }, "correction"),
    ).resolves.toMatchObject({
      companyId: key.companyId,
      quantityDelta: -8,
      reversesId: original.id,
    });

    await expect(
      ledger.reverseMovement(original.id, { companyId: randomUUID(), userId }, "wrong company"),
    ).rejects.toBeInstanceOf(StockMovementNotFoundError);
    await expect(
      ledger.reverseMovement(original.id, { companyId: key.companyId, userId }, "duplicate"),
    ).rejects.toBeInstanceOf(StockMovementAlreadyReversedError);

    await expect(
      prisma.$executeRaw`
        INSERT INTO "stock_movements" (
          "id",
          "company_id",
          "sku_id",
          "site_id",
          "quantity_delta",
          "type",
          "reason",
          "user_id",
          "reverses_id"
        )
        VALUES (
          ${randomUUID()}::uuid,
          ${key.companyId}::uuid,
          ${key.skuId}::uuid,
          ${key.siteId}::uuid,
          -8,
          'REVERSAL',
          'direct duplicate reversal',
          ${userId}::uuid,
          ${original.id}::uuid
        )
      `,
    ).rejects.toThrow(/23505|already exists/i);

    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        companyId_skuId_siteId: key,
      },
    });

    expect(balance.onHand).toBe(0);
  });
});
