import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AuthContext, CatalogSku } from "../src/modules/transfers/contracts.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

function stockApp(companyId: string, skus: CatalogSku[]) {
  const actor: AuthContext = {
    companyId,
    userId: randomUUID(),
    role: "viewer",
    siteIds: [],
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
    await prisma.stockBalance.create({
      data: {
        companyId,
        skuId,
        siteId,
        onHand: 10,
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
});
