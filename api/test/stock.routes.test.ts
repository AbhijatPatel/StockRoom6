import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { LedgerService } from "../src/modules/ledger/ledger.service.js";
import type { AuthContext, CatalogSku } from "../src/modules/transfers/contracts.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();
const ledger = new LedgerService(prisma);

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

function stockApp(
  companyId: string,
  skus: CatalogSku[],
  role: AuthContext["role"] = "viewer",
  siteIds: string[] = [],
) {
  const actor: AuthContext = {
    companyId,
    userId: randomUUID(),
    role,
    siteIds,
  };
  const catalog = {
    findSku: vi.fn(async (tenantId: string, skuId: string) =>
      skus.find((sku) => sku.companyId === tenantId && sku.id === skuId) ?? null,
    ),
    findSkusForStyleSizes: vi.fn(async () => []),
  };
  return createApp({
    prisma,
    authContext: { resolve: async () => actor },
    catalog,
  });
}

describe("stock routes", () => {
  it("reports the movement sum and rejects movement updates and deletes", async () => {
    const companyId = randomUUID();
    const siteId = randomUUID();
    const styleId = randomUUID();
    const skuId = randomUUID();
    const userId = randomUUID();
    const sku: CatalogSku = {
      id: skuId,
      companyId,
      styleId,
      colourCode: "MAROON",
      sizeCode: "M",
    };

    const opening = await prisma.$transaction((tx) =>
      ledger.openingMovement(tx, {
        companyId,
        siteId,
        skuId,
        quantityDelta: 12,
        reason: "opening stock",
        userId,
      }),
    );
    await prisma.$transaction((tx) =>
      ledger.postMovement(tx, {
        companyId,
        siteId,
        skuId,
        quantityDelta: -3,
        type: "SALE",
        reason: "counter sale",
        userId,
      }),
    );

    expect(opening.userId).toBe(userId);
    expect(opening.occurredAt).toBeInstanceOf(Date);

    const movementTotal = await prisma.stockMovement.aggregate({
      where: { companyId, siteId, skuId },
      _sum: { quantityDelta: true },
    });
    await prisma.stockBalance.update({
      where: {
        companyId_skuId_siteId: { companyId, siteId, skuId },
      },
      data: { onHand: 99 },
    });
    const stockResponse = await request(stockApp(companyId, [sku]))
      .get("/api/v1/stock")
      .query({ productId: styleId });

    expect(stockResponse.status).toBe(200);
    expect(stockResponse.body.rows).toContainEqual(
      expect.objectContaining({
        skuId,
        siteId,
        on_hand: movementTotal._sum.quantityDelta,
      }),
    );

    for (const method of ["put", "delete"] as const) {
      const response = await request(stockApp(companyId, [sku]))[
        method
      ](`/api/v1/movements/${opening.id}`).send({ reason: "rewrite history" });

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("NOT_FOUND");
    }
  });

  it("returns 404 when the requested product belongs to another company", async () => {
    const companyId = randomUUID();
    const otherCompanyId = randomUUID();
    const styleId = randomUUID();
    const skuId = randomUUID();
    const sku: CatalogSku = {
      id: skuId,
      companyId: otherCompanyId,
      styleId,
      colourCode: "BLUE",
      sizeCode: "M",
    };
    await prisma.stockBalance.create({
      data: {
        companyId: otherCompanyId,
        skuId,
        siteId: randomUUID(),
        onHand: 4,
      },
    });

    const response = await request(stockApp(companyId, [sku]))
      .get("/api/v1/stock")
      .query({ productId: styleId });

    expect(response.status).toBe(404);
  });

  it("shows dispatched pieces in transit at the receiving site", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const styleId = randomUUID();
    const skuId = randomUUID();
    const sku: CatalogSku = {
      id: skuId,
      companyId,
      styleId,
      styleCode: "KSH-01",
      colourCode: "RED",
      sizeCode: "L",
    };
    await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId,
        toSiteId,
        createdByUserId: randomUUID(),
        status: "DISPATCHED",
        lines: {
          create: {
            skuId,
            quantityDispatched: 6,
          },
        },
      },
    });

    const response = await request(stockApp(companyId, [sku]))
      .get("/api/v1/stock")
      .query({ productId: styleId });

    expect(response.status).toBe(200);
    expect(response.body.rows).toContainEqual({
      skuId,
      siteId: toSiteId,
      styleCode: "KSH-01",
      colourCode: "RED",
      sizeCode: "L",
      on_hand: 0,
      in_transit: 6,
      on_hold: 0,
      at_tailor: 0,
      available: 0,
    });
  });

  it("excludes held and tailor pieces from available stock", async () => {
    const companyId = randomUUID();
    const siteId = randomUUID();
    const styleId = randomUUID();
    const skuId = randomUUID();
    const sku: CatalogSku = {
      id: skuId,
      companyId,
      styleId,
      colourCode: "BLACK",
      sizeCode: "S",
    };
    await prisma.$transaction((tx) =>
      ledger.openingMovement(tx, {
        companyId,
        skuId,
        siteId,
        quantityDelta: 10,
        reason: "opening stock",
        userId: randomUUID(),
      }),
    );
    await prisma.stockBalance.update({
      where: {
        companyId_skuId_siteId: { companyId, skuId, siteId },
      },
      data: {
        onHold: 3,
        atTailor: 2,
      },
    });

    const response = await request(stockApp(companyId, [sku]))
      .get("/api/v1/stock")
      .query({ productId: styleId });

    expect(response.status).toBe(200);
    expect(response.body.rows).toHaveLength(1);
    expect(response.body.rows[0]).toMatchObject({
      skuId,
      siteId,
      colourCode: "BLACK",
      sizeCode: "S",
      on_hand: 10,
      in_transit: 0,
      on_hold: 3,
      at_tailor: 2,
      available: 5,
    });
  });

  it("returns a stock card with a running balance", async () => {
    const companyId = randomUUID();
    const siteId = randomUUID();
    const styleId = randomUUID();
    const skuId = randomUUID();
    const sku: CatalogSku = {
      id: skuId,
      companyId,
      styleId,
      colourCode: "GREEN",
      sizeCode: "M",
    };
    await prisma.stockMovement.create({
      data: {
        companyId,
        skuId,
        siteId,
        quantityDelta: 8,
        type: "OPENING",
        reason: "opening stock",
        userId: randomUUID(),
        occurredAt: new Date("2025-01-01T00:00:00.000Z"),
      },
    });
    await prisma.stockMovement.create({
      data: {
        companyId,
        skuId,
        siteId,
        quantityDelta: -2,
        type: "SALE",
        reason: "counter sale",
        userId: randomUUID(),
        occurredAt: new Date("2025-01-01T00:00:01.000Z"),
      },
    });

    const response = await request(stockApp(companyId, [sku]))
      .get(`/api/v1/stock/${skuId}/card`)
      .query({ siteId });

    expect(response.status).toBe(200);
    expect(response.body.movements).toHaveLength(2);
    expect(response.body.movements.map((movement: { runningBalance: number }) =>
      movement.runningBalance,
    )).toEqual([8, 6]);
  });

  it("rejects daily sale that would consume held or tailor stock (409)", async () => {
    const companyId = randomUUID();
    const siteId = randomUUID();
    const styleId = randomUUID();
    const skuId = randomUUID();
    const sku: CatalogSku = {
      id: skuId,
      companyId,
      styleId,
      colourCode: "MAROON",
      sizeCode: "M",
    };

    await prisma.$transaction((tx) =>
      ledger.openingMovement(tx, {
        companyId,
        skuId,
        siteId,
        quantityDelta: 10,
        reason: "opening stock",
        userId: randomUUID(),
      }),
    );
    await prisma.stockBalance.update({
      where: { companyId_skuId_siteId: { companyId, skuId, siteId } },
      data: { onHold: 3, atTailor: 2 },
    });

    const app = stockApp(companyId, [sku], "store_staff", [siteId]);

    // 10 on hand - 3 on hold - 2 at tailor = 5 available; selling 6 must fail with 409
    const rejected = await request(app)
      .post("/api/v1/stock/daily-sale")
      .send({ siteId, lines: [{ skuId, quantity: 6 }] })
      .expect(409);
    expect(rejected.body.error.code).toBe("STOCK_HELD_OR_AT_TAILOR");

    // Selling the 5 available pieces succeeds
    await request(app)
      .post("/api/v1/stock/daily-sale")
      .send({ siteId, lines: [{ skuId, quantity: 5 }] })
      .expect(201);
  });
});
