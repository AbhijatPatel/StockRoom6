import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { PrismaCatalogService } from "../src/modules/catalogue/catalogue.service.js";
import { LedgerService } from "../src/modules/ledger/ledger.service.js";
import type { AuthContext } from "../src/modules/transfers/contracts.js";

const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

it("records counts without changing stock and applies each approved variance once", async () => {
  const company = await prisma.company.create({
    data: { name: "Count test", code: randomUUID().slice(0, 12) },
  });
  const companyId = company.id;
  const site = await prisma.site.create({
    data: { companyId, code: "COUNT", name: "Count site", type: "STORE" },
  });
  const siteId = site.id;
  const location = await prisma.location.create({
    data: { companyId, siteId, name: "Rack A" },
  });
  const style = await prisma.style.create({ data: { companyId, name: "Count style" } });
  const sku = await prisma.itemVariant.create({
    data: { companyId, styleId: style.id, code: "COUNT-SKU", colour: "Blue", size: "M" },
  });
  const skuId = sku.id;
  const actor: AuthContext = {
    companyId, userId: randomUUID(), role: "administrator", siteIds: [siteId],
  };
  const app = createApp({
    prisma,
    catalog: new PrismaCatalogService(prisma),
    authContext: { resolve: async () => actor },
  });
  const ledger = new LedgerService(prisma);
  const key = { companyId, siteId, skuId };
  await prisma.$transaction((tx) =>
    ledger.openingMovement(tx, {
      ...key, quantityDelta: 10, reason: "Test opening", userId: actor.userId,
    }),
  );

  const balance = () => prisma.stockBalance.findUniqueOrThrow({
    where: { companyId_skuId_siteId: key },
  });
  const adjustments = () =>
    prisma.stockMovement.findMany({ where: { ...key, type: "ADJUSTMENT" } });
  const submit = (observedQuantity: number) => request(app).post("/api/v1/counts").send({
    siteId, locationId: location.id, rackLabel: location.name,
    lines: [{ skuId, observedQuantity }],
  });
  const decide = (id: string, action: "APPROVE" | "REJECT") =>
    request(app).post(`/api/v1/counts/${id}/approve`).send({ action, reason: "miscount" });

  await submit(-1).expect(400);
  await request(app).post("/api/v1/counts").send({
    siteId, locationId: location.id, rackLabel: location.name,
    lines: [{ skuId, observedQuantity: 7 }, { skuId, observedQuantity: 7 }],
  }).expect(400);
  const matched = await submit(10).expect(201);
  expect(matched.body.count.status).toBe("NO_DIFFERENCE");
  const pending = await submit(7).expect(201);
  expect(pending.body.count).toMatchObject({
    status: "PENDING_APPROVAL",
    locationId: location.id,
    lines: [{ observedQuantity: 7, expectedQuantity: 10, difference: -3 }],
  });
  expect((await balance()).onHand).toBe(10);
  expect(await adjustments()).toEqual([]);

  const outOfSiteApp = createApp({
    prisma,
    catalog: new PrismaCatalogService(prisma),
    authContext: {
      resolve: async () => ({ ...actor, role: "store_manager", siteIds: [] }),
    },
  });
  const outOfSiteList = await request(outOfSiteApp).get("/api/v1/counts").expect(200);
  expect(outOfSiteList.body.counts).toEqual([]);
  await request(outOfSiteApp).get(`/api/v1/counts/${pending.body.count.id}`).expect(403);

  const id = pending.body.count.id as string;
  const decisions = await Promise.all([decide(id, "APPROVE"), decide(id, "APPROVE")]);
  expect(decisions.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(decisions.find(({ status }) => status === 200)?.body.count.status).toBe("APPROVED");
  const repeat = await decide(id, "APPROVE").expect(409);
  expect(repeat.body.error.code).toBe("COUNT_NOT_PENDING");
  expect((await balance()).onHand).toBe(7);
  expect(await adjustments()).toMatchObject([{ quantityDelta: -3, userId: actor.userId }]);

  const next = await submit(8).expect(201);
  const rejected = await decide(next.body.count.id, "REJECT").expect(200);
  expect(rejected.body.count.status).toBe("REJECTED");
  await decide(next.body.count.id, "APPROVE").expect(409);
  expect((await balance()).onHand).toBe(7);
  expect(await adjustments()).toHaveLength(1);
});
