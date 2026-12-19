import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { LedgerService } from "../src/modules/ledger/ledger.service.js";
import type {
  AuthContext,
  CatalogSku,
  ICatalogService,
} from "../src/modules/transfers/contracts.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();
const ledger = new LedgerService(prisma);

function actor(
  companyId: string,
  siteIds: string[],
  role: AuthContext["role"] = "store_manager",
): AuthContext {
  return {
    companyId,
    userId: randomUUID(),
    role,
    siteIds,
  };
}

function catalogFor(skus: CatalogSku[]): ICatalogService {
  return {
    findSku: vi.fn(async (companyId: string, skuId: string) =>
      skus.find((sku) => sku.companyId === companyId && sku.id === skuId) ?? null,
    ),
    findSkusForStyleSizes: vi.fn(async (
      companyId: string,
      styleId: string,
      colourCode: string,
      sizeCodes: string[],
    ) =>
      sizeCodes.flatMap((sizeCode) => {
        const sku = skus.find(
          (item) =>
            item.companyId === companyId &&
            item.styleId === styleId &&
            item.colourCode === colourCode &&
            item.sizeCode === sizeCode,
        );
        return sku ? [sku] : [];
      }),
    ),
  };
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("transfer API", () => {
  it("does not expose another company's transfer", async () => {
    const companyId = randomUUID();
    const foreignCompanyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const userId = randomUUID();
    const transfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId,
        toSiteId,
        createdByUserId: userId,
        lines: { create: { skuId, quantityDispatched: 1 } },
      },
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => actor(foreignCompanyId, [toSiteId]) },
      catalog: catalogFor([]),
    });

    const response = await request(app)
      .post(`/api/v1/transfers/${transfer.id}/receive`)
      .send({
        lines: [
          {
            transferLineId: (
              await prisma.transferLine.findFirstOrThrow({
                where: { transferId: transfer.id },
                select: { id: true },
              })
            ).id,
            quantityReceived: 1,
          },
        ],
      });

    expect(response.status).toBe(404);
  });

  it("rejects dispatch that would consume held or tailor stock", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const sku = { id: skuId, companyId, styleId: randomUUID(), colourCode: "RED", sizeCode: "M" };
    const user = actor(companyId, [fromSiteId, toSiteId]);
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId: fromSiteId, onHand: 10, onHold: 3, atTailor: 2 },
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => user },
      catalog: catalogFor([sku]),
    });

    const response = await request(app)
      .post("/api/v1/transfers")
      .send({ fromSiteId, toSiteId, lines: [{ skuId, quantity: 6 }] });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STOCK_HELD_OR_AT_TAILOR");
    await expect(
      prisma.transfer.count({ where: { companyId, fromSiteId, toSiteId } }),
    ).resolves.toBe(0);
  });

  it("expands complete sets into SKU movements and rejects an incomplete set", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const user = actor(companyId, [fromSiteId, toSiteId]);
    const styleId = randomUUID();
    const sizes = ["S", "M", "L", "XL", "XXL"];
    const ratio = { S: 1, M: 2, L: 2, XL: 2, XXL: 1 };
    const skus = sizes.map((sizeCode) => ({
      id: randomUUID(),
      companyId,
      styleId,
      colourCode: "NAVY",
      sizeCode,
    }));
    const set = await prisma.setDefinition.create({
      data: {
        companyId,
        styleId,
        code: "RATIO-8",
        name: "Ratio set",
        sizeRatio: ratio,
      },
    });
    await prisma.stockBalance.createMany({
      data: skus.map((sku) => ({
        companyId,
        skuId: sku.id,
        siteId: fromSiteId,
        onHand: (ratio[sku.sizeCode as keyof typeof ratio] ?? 0) * 2,
      })),
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => user },
      catalog: catalogFor(skus),
    });

    const completeSetResponse = await request(app)
      .post("/api/v1/transfers")
      .send({
        fromSiteId,
        toSiteId,
        lines: [{ setDefinitionId: set.id, colourCode: "NAVY", setCount: 2 }],
      });

    expect(completeSetResponse.status).toBe(201);
    expect(completeSetResponse.body.status).toBe("DISPATCHED");
    const lines = await prisma.transferLine.findMany({
      where: { transferId: completeSetResponse.body.id },
      orderBy: { skuId: "asc" },
    });
    expect(lines).toHaveLength(5);
    expect(lines.reduce((sum, line) => sum + line.quantityDispatched, 0)).toBe(16);
    expect(lines[0].setSnapshot).toMatchObject({
      setCode: "RATIO-8",
      setCount: 2,
      colourCode: "NAVY",
      sizeRatio: ratio,
    });
    expect(await prisma.stockMovement.count({
      where: { companyId, type: "TRANSFER_OUT", transferLineId: { in: lines.map((line) => line.id) } },
    })).toBe(5);

    const brokenStyleId = randomUUID();
    const brokenSkus = sizes.map((sizeCode) => ({
      id: randomUUID(),
      companyId,
      styleId: brokenStyleId,
      colourCode: "NAVY",
      sizeCode,
    }));
    const incompleteSet = await prisma.setDefinition.create({
      data: {
        companyId,
        styleId: brokenStyleId,
        code: "BROKEN-STOCK",
        name: "Incomplete set stock",
        sizeRatio: ratio,
      },
    });
    await prisma.stockBalance.createMany({
      data: brokenSkus.map((sku) => ({
        companyId,
        skuId: sku.id,
        siteId: fromSiteId,
        onHand: (ratio[sku.sizeCode as keyof typeof ratio] ?? 0) - (sku.sizeCode === "XL" ? 1 : 0),
      })),
    });
    const brokenApp = createApp({
      prisma,
      authContext: { resolve: async () => user },
      catalog: catalogFor([...skus, ...brokenSkus]),
    });
    const brokenResponse = await request(brokenApp)
      .post("/api/v1/transfers")
      .send({
        fromSiteId,
        toSiteId,
        lines: [{ setDefinitionId: incompleteSet.id, colourCode: "NAVY", setCount: 1 }],
      });

    expect(brokenResponse.status).toBe(409);
    expect(brokenResponse.body.error.code).toBe("INCOMPLETE_SET");
    expect(await prisma.transfer.count({ where: { companyId, fromSiteId, toSiteId } })).toBe(1);
  });

  it("allows only one successful receive (acceptance test 6)", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const sku = { id: skuId, companyId, styleId: randomUUID(), colourCode: "BLACK", sizeCode: "L" };
    const user = actor(companyId, [fromSiteId, toSiteId]);
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId: fromSiteId, onHand: 4 },
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => user },
      catalog: catalogFor([sku]),
    });
    const dispatched = await request(app)
      .post("/api/v1/transfers")
      .send({ fromSiteId, toSiteId, lines: [{ skuId, quantity: 4 }] });
    expect(dispatched.status).toBe(201);
    const line = await prisma.transferLine.findFirstOrThrow({
      where: { transferId: dispatched.body.id },
    });

    const responses = await Promise.all([
      request(app)
        .post(`/api/v1/transfers/${dispatched.body.id}/receive`)
        .send({ lines: [{ transferLineId: line.id, quantityReceived: 4 }] }),
      request(app)
        .post(`/api/v1/transfers/${dispatched.body.id}/receive`)
        .send({ lines: [{ transferLineId: line.id, quantityReceived: 4 }] }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(
      responses.find((response) => response.status === 409)?.body.error.code,
    ).toBe("TRANSFER_ALREADY_RECEIVED");
    expect(
      await prisma.stockMovement.count({
        where: { companyId, type: "TRANSFER_IN", transferLineId: line.id },
      }),
    ).toBe(1);
  });

  it("requires a reason and a manager note for shortfall above one per fifty", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const sku = { id: skuId, companyId, styleId: randomUUID(), colourCode: "BLUE", sizeCode: "M" };
    const user = actor(companyId, [fromSiteId, toSiteId]);
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId: fromSiteId, onHand: 50 },
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => user },
      catalog: catalogFor([sku]),
    });
    const dispatched = await request(app)
      .post("/api/v1/transfers")
      .send({ fromSiteId, toSiteId, lines: [{ skuId, quantity: 50 }] });
    const line = await prisma.transferLine.findFirstOrThrow({
      where: { transferId: dispatched.body.id },
    });
    const receive = (shortfallManagerNote?: string) =>
      request(app)
        .post(`/api/v1/transfers/${dispatched.body.id}/receive`)
        .send({
          lines: [
            {
              transferLineId: line.id,
              quantityReceived: 48,
              shortfallReason: "Two pieces were damaged in transit.",
            },
          ],
          ...(shortfallManagerNote ? { shortfallManagerNote } : {}),
        });

    const withoutManagerNote = await receive();
    expect(withoutManagerNote.status).toBe(400);
    expect(withoutManagerNote.body.error.code).toBe("MANAGER_NOTE_REQUIRED");

    const withManagerNote = await receive("Store manager checked the damaged pieces.");
    expect(withManagerNote.status).toBe(200);
    expect(withManagerNote.body.lines[0]).toMatchObject({
      quantityReceived: 48,
      shortfallReason: "Two pieces were damaged in transit.",
      shortfallManagerNote: "Store manager checked the damaged pieces.",
    });
  });

  it("rejects receipt quantities above the dispatched quantity", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const sku = { id: skuId, companyId, styleId: randomUUID(), colourCode: "MAROON", sizeCode: "XL" };
    const user = actor(companyId, [fromSiteId, toSiteId]);
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId: fromSiteId, onHand: 2 },
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => user },
      catalog: catalogFor([sku]),
    });
    const dispatched = await request(app)
      .post("/api/v1/transfers")
      .send({ fromSiteId, toSiteId, lines: [{ skuId, quantity: 2 }] });
    const line = await prisma.transferLine.findFirstOrThrow({
      where: { transferId: dispatched.body.id },
    });

    const response = await request(app)
      .post(`/api/v1/transfers/${dispatched.body.id}/receive`)
      .send({ lines: [{ transferLineId: line.id, quantityReceived: 3 }] });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("OVER_RECEIPT");
    await expect(
      prisma.transfer.findUniqueOrThrow({ where: { id: dispatched.body.id } }),
    ).resolves.toMatchObject({ status: "DISPATCHED" });
  });

  it("enforces sender and receiver site scope from the authenticated context", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const sku = { id: skuId, companyId, styleId: randomUUID(), colourCode: "GREEN", sizeCode: "S" };
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId: fromSiteId, onHand: 1 },
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => actor(companyId, [toSiteId], "store_manager") },
      catalog: catalogFor([sku]),
    });

    const response = await request(app)
      .post("/api/v1/transfers")
      .send({ fromSiteId, toSiteId, lines: [{ skuId, quantity: 1 }] });

    expect(response.status).toBe(403);
  });

  it("rejects transfer actions for staff roles without transfer permission", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const sku = { id: skuId, companyId, styleId: randomUUID(), colourCode: "GREEN", sizeCode: "S" };
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId: fromSiteId, onHand: 1 },
    });
    const app = createApp({
      prisma,
      authContext: { resolve: async () => actor(companyId, [fromSiteId, toSiteId], "store_staff") },
      catalog: catalogFor([sku]),
    });

    const response = await request(app)
      .post("/api/v1/transfers")
      .send({ fromSiteId, toSiteId, lines: [{ skuId, quantity: 1 }] });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("TRANSFER_ROLE_REQUIRED");
  });

  it("lists and loads transfers scoped by tenant and assigned sites", async () => {
    const companyId = randomUUID();
    const otherCompanyId = randomUUID();
    const siteA = randomUUID();
    const siteB = randomUUID();
    const siteC = randomUUID();
    const skuId = randomUUID();

    const visibleTransfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId: siteA,
        toSiteId: siteB,
        createdByUserId: randomUUID(),
        status: "DISPATCHED",
        lines: { create: { skuId, quantityDispatched: 4 } },
      },
    });
    const hiddenTransfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId: siteB,
        toSiteId: siteC,
        createdByUserId: randomUUID(),
        status: "RECEIVED",
        lines: { create: { skuId, quantityDispatched: 2, quantityReceived: 2 } },
      },
    });
    const foreignTransfer = await prisma.transfer.create({
      data: {
        companyId: otherCompanyId,
        fromSiteId: siteA,
        toSiteId: siteB,
        createdByUserId: randomUUID(),
        status: "DISPATCHED",
        lines: { create: { skuId, quantityDispatched: 1 } },
      },
    });

    const app = createApp({
      prisma,
      authContext: { resolve: async () => actor(companyId, [siteA], "viewer") },
      catalog: catalogFor([]),
    });

    const listed = await request(app).get("/api/v1/transfers");
    expect(listed.status).toBe(200);
    expect(listed.body.transfers.map((t: { id: string }) => t.id)).toEqual([visibleTransfer.id]);

    const filteredEmpty = await request(app).get("/api/v1/transfers?status=RECEIVED");
    expect(filteredEmpty.status).toBe(200);
    expect(filteredEmpty.body.transfers).toEqual([]);

    const fetched = await request(app).get(`/api/v1/transfers/${visibleTransfer.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.id).toBe(visibleTransfer.id);
    expect(fetched.body.lines).toHaveLength(1);

    const deniedSite = await request(app).get(`/api/v1/transfers/${hiddenTransfer.id}`);
    expect(deniedSite.status).toBe(403);

    const hiddenTenant = await request(app).get(`/api/v1/transfers/${foreignTransfer.id}`);
    expect(hiddenTenant.status).toBe(404);
  });

  it("supports draft -> dispatched -> received workflow, rejects receiving undispatched drafts, and drops in_transit on receive", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const styleId = randomUUID();
    const skuId = randomUUID();
    const sku = { id: skuId, companyId, styleId, colourCode: "NAVY", sizeCode: "L" };

    await prisma.$transaction((tx) =>
      ledger.openingMovement(tx, {
        companyId,
        skuId,
        siteId: fromSiteId,
        quantityDelta: 10,
        reason: "opening stock",
        userId: randomUUID(),
      }),
    );
    const app = createApp({
      prisma,
      authContext: { resolve: async () => actor(companyId, [fromSiteId, toSiteId]) },
      catalog: catalogFor([sku]),
    });

    // 1. Create transfer as DRAFT (stock not deducted, in_transit still 0)
    const draftRes = await request(app)
      .post("/api/v1/transfers")
      .send({
        fromSiteId,
        toSiteId,
        draft: true,
        lines: [{ skuId, quantity: 4 }],
      })
      .expect(201);
    expect(draftRes.body.status).toBe("DRAFT");
    const draftId = draftRes.body.id as string;
    const draftLineId = draftRes.body.lines[0].id as string;

    const stockWhileDraft = await request(app)
      .get("/api/v1/stock")
      .query({ productId: styleId })
      .expect(200);
    expect(stockWhileDraft.body.rows).toContainEqual(
      expect.objectContaining({ siteId: fromSiteId, on_hand: 10, in_transit: 0 }),
    );
    expect(
      stockWhileDraft.body.rows.find((row: { siteId: string }) => row.siteId === toSiteId),
    ).toBeUndefined();

    // 2. Trying to receive an undispatched draft must return an error
    const illegalReceive = await request(app)
      .post(`/api/v1/transfers/${draftId}/receive`)
      .send({ lines: [{ transferLineId: draftLineId, quantityReceived: 4 }] })
      .expect(409);
    expect(illegalReceive.body.error.code).toBe("TRANSFER_NOT_DISPATCHED");

    // 3. Dispatch draft -> moves to DISPATCHED and shows stock in transit
    const dispatchedRes = await request(app)
      .post(`/api/v1/transfers/${draftId}/dispatch`)
      .send({})
      .expect(200);
    expect(dispatchedRes.body.status).toBe("DISPATCHED");

    const stockInTransit = await request(app)
      .get("/api/v1/stock")
      .query({ productId: styleId })
      .expect(200);
    expect(stockInTransit.body.rows).toContainEqual(
      expect.objectContaining({ siteId: fromSiteId, on_hand: 6, in_transit: 0 }),
    );
    expect(stockInTransit.body.rows).toContainEqual(
      expect.objectContaining({ siteId: toSiteId, on_hand: 0, in_transit: 4 }),
    );

    // Duplicate dispatch of DISPATCHED transfer must fail
    const duplicateDispatch = await request(app)
      .post(`/api/v1/transfers/${draftId}/dispatch`)
      .send({})
      .expect(409);
    expect(duplicateDispatch.body.error.code).toBe("ILLEGAL_TRANSFER_STEP");

    // 4. Receive dispatched transfer -> drops in_transit to 0 and adds destination on_hand
    const receivedRes = await request(app)
      .post(`/api/v1/transfers/${draftId}/receive`)
      .send({ lines: [{ transferLineId: draftLineId, quantityReceived: 4 }] })
      .expect(200);
    expect(receivedRes.body.status).toBe("RECEIVED");

    const stockAfterReceive = await request(app)
      .get("/api/v1/stock")
      .query({ productId: styleId })
      .expect(200);
    expect(stockAfterReceive.body.rows).toContainEqual(
      expect.objectContaining({ siteId: toSiteId, on_hand: 4, in_transit: 0 }),
    );

    // Re-dispatching RECEIVED transfer must fail
    await request(app)
      .post(`/api/v1/transfers/${draftId}/dispatch`)
      .send({})
      .expect(409);
  });
});
