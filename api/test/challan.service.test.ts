import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ChallanService } from "../src/modules/transfers/challan.service.js";
import type { ICatalogService } from "../src/modules/transfers/contracts.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("ChallanService", () => {
  it("creates a PDF from tenant-scoped transfer data and assigns its challan number", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const transfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId,
        toSiteId,
        createdByUserId: randomUUID(),
        vehicle: "MP-09-AB-1234",
        lines: {
          create: {
            skuId,
            quantityDispatched: 2,
          },
        },
      },
    });
    const catalog: ICatalogService = {
      findSku: vi.fn(async (tenantId, requestedSkuId) =>
        tenantId === companyId && requestedSkuId === skuId
          ? {
              id: skuId,
              companyId,
              styleId: randomUUID(),
              styleCode: "K-104",
              colourCode: "NAVY",
              sizeCode: "M",
            }
          : null,
      ),
      findSkusForStyleSizes: vi.fn(async () => []),
    };
    const service = new ChallanService(
      { prisma, authContext: { resolve: async () => null }, catalog },
      {
        getSiteLabel: async (_tenantId, siteId) => {
          if (siteId === fromSiteId) return "Indore Store 1";
          if (siteId === toSiteId) return "Indore Store 2";
          throw new Error(`Unexpected site ${siteId}`);
        },
      },
    );

    const result = await service.generate(companyId, transfer.id);

    expect(result.challanNumber).toBe(`TR-${transfer.id.toUpperCase()}`);
    expect(result.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const stored = await prisma.transfer.findUniqueOrThrow({
      where: { id: transfer.id },
    });
    expect(stored.challanNumber).toBe(result.challanNumber);
  });
});
