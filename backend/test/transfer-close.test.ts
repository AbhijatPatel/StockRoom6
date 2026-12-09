import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AuthContext, ICatalogService } from "../src/modules/transfers/contracts.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

function actor(companyId: string, siteId: string, role: AuthContext["role"] = "store_manager") {
  return {
    companyId,
    userId: randomUUID(),
    role,
    siteIds: [siteId],
  } satisfies AuthContext;
}

const catalog: ICatalogService = {
  findSku: vi.fn(async () => null),
  findSkusForStyleSizes: vi.fn(async () => []),
};

function appFor(user: AuthContext) {
  return createApp({
    prisma,
    authContext: { resolve: async () => user },
    catalog,
  });
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("transfer shortfall closure", () => {
  it("closes a received shortfall without changing stock or removing its reason", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const skuId = randomUUID();
    const user = actor(companyId, toSiteId);
    const transfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId,
        toSiteId,
        createdByUserId: randomUUID(),
        status: "RECEIVED",
        receivedByUserId: user.userId,
        receivedAt: new Date(),
        lines: {
          create: {
            skuId,
            quantityDispatched: 50,
            quantityReceived: 49,
            shortfallReason: "One piece was damaged in transit.",
          },
        },
      },
      include: { lines: true },
    });
    const movementsBefore = await prisma.stockMovement.count({
      where: { companyId, skuId },
    });

    const response = await request(appFor(user))
      .post(`/api/v1/transfers/${transfer.id}/close`)
      .send({});

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("CLOSED");
    expect(response.body.lines[0]).toMatchObject({
      shortfallReason: "One piece was damaged in transit.",
      shortfallClosedByUserId: user.userId,
    });
    expect(response.body.lines[0].shortfallClosedAt).toBeTruthy();
    expect(
      await prisma.stockMovement.count({ where: { companyId, skuId } }),
    ).toBe(movementsBefore);
  });

  it("requires a store-manager note before closing a shortfall above one per fifty", async () => {
    const companyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const user = actor(companyId, toSiteId);
    const transfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId,
        toSiteId,
        createdByUserId: randomUUID(),
        status: "RECEIVED",
        receivedByUserId: randomUUID(),
        receivedAt: new Date(),
        lines: {
          create: {
            skuId: randomUUID(),
            quantityDispatched: 50,
            quantityReceived: 48,
            shortfallReason: "Two pieces were damaged in transit.",
          },
        },
      },
    });
    const app = appFor(user);

    const withoutManagerNote = await request(app)
      .post(`/api/v1/transfers/${transfer.id}/close`)
      .send({});

    expect(withoutManagerNote.status).toBe(409);
    expect(withoutManagerNote.body.error.code).toBe("MANAGER_NOTE_REQUIRED");

    await prisma.transferLine.updateMany({
      where: { transferId: transfer.id, companyId },
      data: { shortfallManagerNote: "Store manager reviewed the damage." },
    });

    const nonManager = await request(
      appFor(actor(companyId, toSiteId, "godown_in_charge")),
    )
      .post(`/api/v1/transfers/${transfer.id}/close`)
      .send({});
    expect(nonManager.status).toBe(409);
    expect(nonManager.body.error.code).toBe("MANAGER_NOTE_REQUIRED");

    const withManagerNote = await request(app)
      .post(`/api/v1/transfers/${transfer.id}/close`)
      .send({});

    expect(withManagerNote.status).toBe(200);
    expect(withManagerNote.body.lines[0].shortfallManagerNote).toBe(
      "Store manager reviewed the damage.",
    );
    expect(withManagerNote.body.lines[0].shortfallReason).toBe(
      "Two pieces were damaged in transit.",
    );
  });

  it("does not allow another company to close the transfer", async () => {
    const companyId = randomUUID();
    const toSiteId = randomUUID();
    const transfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId: randomUUID(),
        toSiteId,
        createdByUserId: randomUUID(),
        status: "RECEIVED",
        lines: {
          create: {
            skuId: randomUUID(),
            quantityDispatched: 1,
            quantityReceived: 1,
          },
        },
      },
    });

    const response = await request(
      appFor(actor(randomUUID(), toSiteId)),
    )
      .post(`/api/v1/transfers/${transfer.id}/close`)
      .send({});

    expect(response.status).toBe(404);
  });
});
