import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { JwtAuthContext, hashPassword } from "../src/modules/auth/auth.service.js";
import { PrismaCatalogService } from "../src/modules/catalogue/catalogue.service.js";
import { LedgerService } from "../src/modules/ledger/ledger.service.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();
const ledger = new LedgerService(prisma);

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function createCompanyWithUser(tag: string) {
  const company = await prisma.company.create({
    data: {
      name: `Isolation Test ${tag}`,
      code: `ISO-${tag}-${randomUUID().slice(0, 6)}`,
    },
  });

  const site = await prisma.site.create({
    data: {
      companyId: company.id,
      code: "S1",
      name: "Main Store",
      type: "STORE",
    },
  });

  const user = await prisma.user.create({
    data: {
      companyId: company.id,
      username: "admin",
      name: `Admin ${tag}`,
      passwordHash: hashPassword("Pass@1234"),
      role: "administrator",
      siteAccesses: { create: [{ siteId: site.id }] },
    },
  });

  return { company, site, user };
}

describe("Company stock isolation", () => {
  it("prevents a user of Company A from reading Company B's stock", async () => {
    const app = createApp({
      prisma,
      authContext: new JwtAuthContext(prisma),
      catalog: new PrismaCatalogService(prisma),
    });

    let companyAId: string | undefined;
    let companyBId: string | undefined;

    try {
      // 1. Create two companies with one site and one user each
      const tenantA = await createCompanyWithUser("A");
      const tenantB = await createCompanyWithUser("B");
      companyAId = tenantA.company.id;
      companyBId = tenantB.company.id;

      // 2. Log in as Company A and Company B admins
      const loginA = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "admin", password: "Pass@1234", companyId: tenantA.company.id })
        .expect(200);
      const tokenA = loginA.body.token as string;

      const loginB = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "admin", password: "Pass@1234", companyId: tenantB.company.id })
        .expect(200);
      const tokenB = loginB.body.token as string;

      // 3. Create one item with opening stock for Company A
      const prodA = await request(app)
        .post("/api/v1/products")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          code: "ITEM-A",
          name: "Company A Kurta",
          season: "AW26",
          defaultMrp: 1500,
          variants: [{ code: "ITEM-A-M", colour: "Red", size: "M", mrp: 1500 }],
        })
        .expect(201);
      const styleAId = prodA.body.id as string;
      const skuAId = prodA.body.variants[0].id as string;

      await prisma.$transaction((tx) =>
        ledger.openingMovement(tx, {
          companyId: tenantA.company.id,
          siteId: tenantA.site.id,
          skuId: skuAId,
          quantityDelta: 10,
          reason: "opening stock",
          userId: tenantA.user.id,
        }),
      );

      // 4. Create one item with opening stock for Company B
      const prodB = await request(app)
        .post("/api/v1/products")
        .set("Authorization", `Bearer ${tokenB}`)
        .send({
          code: "ITEM-B",
          name: "Company B Palazzo",
          season: "AW26",
          defaultMrp: 1200,
          variants: [{ code: "ITEM-B-M", colour: "Blue", size: "M", mrp: 1200 }],
        })
        .expect(201);
      const styleBId = prodB.body.id as string;
      const skuBId = prodB.body.variants[0].id as string;

      await prisma.$transaction((tx) =>
        ledger.openingMovement(tx, {
          companyId: tenantB.company.id,
          siteId: tenantB.site.id,
          skuId: skuBId,
          quantityDelta: 15,
          reason: "opening stock",
          userId: tenantB.user.id,
        }),
      );

      // 5. Verify Company A can read its own stock
      const ownStockRes = await request(app)
        .get(`/api/v1/stock?productId=${styleAId}`)
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(ownStockRes.body.rows).toContainEqual(
        expect.objectContaining({ skuId: skuAId, on_hand: 10 }),
      );

      // 6. Verify Company B's item is missing from Company A's product list
      const productsRes = await request(app)
        .get("/api/v1/products")
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(JSON.stringify(productsRes.body)).toContain(styleAId);
      expect(JSON.stringify(productsRes.body)).not.toContain(styleBId);

      // 7. Verify Company A gets 404 when requesting Company B's stock
      await request(app)
        .get(`/api/v1/stock?productId=${styleBId}`)
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(404);
    } finally {
      const ids = [companyAId, companyBId].filter((id): id is string => Boolean(id));
      if (ids.length > 0) {
        await prisma.company.updateMany({
          where: { id: { in: ids } },
          data: { isActive: false },
        });
      }
    }
  });
});
