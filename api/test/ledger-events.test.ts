import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuthContext, CatalogSku } from "../src/modules/transfers/contracts.js";
import { LedgerService } from "../src/modules/ledger/ledger.service.js";
import { TransferService } from "../src/modules/transfers/transfers.service.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("post-commit stock events", () => {
  it("publishes a reversal only after its transaction commits", async () => {
    const companyId = randomUUID();
    const skuId = randomUUID();
    const siteId = randomUUID();
    const userId = randomUUID();
    const original = await prisma.stockMovement.create({
      data: {
        companyId,
        skuId,
        siteId,
        quantityDelta: 5,
        type: "OPENING",
        reason: "opening stock",
        userId,
      },
    });
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId, onHand: 5 },
    });

    const publisher = {
      publishStockChanged: vi.fn(async (event: {
        companyId: string;
        movementId: string;
        siteId: string;
      }) => {
        const [movement, balance] = await Promise.all([
          prisma.stockMovement.findFirst({
            where: { id: event.movementId, companyId: event.companyId },
          }),
          prisma.stockBalance.findUnique({
            where: {
              companyId_skuId_siteId: {
                companyId: event.companyId,
                skuId,
                siteId: event.siteId,
              },
            },
          }),
        ]);
        expect(movement).not.toBeNull();
        expect(balance?.onHand).toBe(0);
      }),
    };

    const ledger = new LedgerService(prisma, publisher);
    await ledger.reverseMovement(original.id, { companyId, userId }, "correction");

    expect(publisher.publishStockChanged).toHaveBeenCalledOnce();
    expect(publisher.publishStockChanged).toHaveBeenCalledWith(
      expect.objectContaining({ companyId, skuId, siteId, quantityDelta: -5 }),
    );
  });

  it("publishes each transfer movement only after its transaction commits", async () => {
    const companyId = randomUUID();
    const userId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const sku: CatalogSku = {
      id: skuId,
      companyId,
      styleId: randomUUID(),
      colourCode: "MAROON",
      sizeCode: "M",
    };
    const actor: AuthContext = {
      companyId,
      userId,
      role: "godown_in_charge",
      siteIds: [fromSiteId, toSiteId],
    };
    await prisma.stockBalance.create({
      data: { companyId, skuId, siteId: fromSiteId, onHand: 10 },
    });

    const persistedEvents: Array<{
      movementId: string;
      quantityDelta: number;
      siteId: string;
    }> = [];
    const stockEventPublisher = {
      publishStockChanged: vi.fn(async (event: {
        companyId: string;
        skuId: string;
        siteId: string;
        movementId: string;
        quantityDelta: number;
      }) => {
        const [movement, balance] = await Promise.all([
          prisma.stockMovement.findFirst({
            where: { id: event.movementId, companyId: event.companyId },
          }),
          prisma.stockBalance.findUnique({
            where: {
              companyId_skuId_siteId: {
                companyId: event.companyId,
                skuId: event.skuId,
                siteId: event.siteId,
              },
            },
          }),
        ]);
        expect(movement).not.toBeNull();
        expect(balance).not.toBeNull();
        persistedEvents.push({
          movementId: event.movementId,
          quantityDelta: event.quantityDelta,
          siteId: event.siteId,
        });
      }),
    };
    const catalog = {
      findSku: vi.fn(async (tenantId: string, requestedSkuId: string) =>
        tenantId === companyId && requestedSkuId === skuId ? sku : null,
      ),
      findSkusForStyleSizes: vi.fn(async () => []),
    };
    const transfers = new TransferService({
      prisma,
      authContext: { resolve: async () => actor },
      catalog,
      stockEventPublisher,
    });

    const transfer = await transfers.dispatch(actor, {
      fromSiteId,
      toSiteId,
      lines: [{ skuId, quantity: 3 }],
    });
    const lines = await prisma.transferLine.findMany({
      where: { companyId, transferId: transfer.id },
    });
    await transfers.receive(actor, transfer.id, {
      lines: lines.map((line) => ({
        transferLineId: line.id,
        quantityReceived: line.quantityDispatched,
      })),
    });

    expect(stockEventPublisher.publishStockChanged).toHaveBeenCalledTimes(2);
    expect(persistedEvents).toEqual([
      { movementId: expect.any(String), quantityDelta: -3, siteId: fromSiteId },
      { movementId: expect.any(String), quantityDelta: 3, siteId: toSiteId },
    ]);
  });
});
