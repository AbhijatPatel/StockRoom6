import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { JwtAuthContext, hashPassword } from "../src/modules/auth/auth.service.js";
import { PrismaCatalogService } from "../src/modules/catalogue/catalogue.service.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("organisation schema and per-company item code uniqueness", () => {
  it("supports sites, locations, staff roles, rejects duplicate SKU codes within a company, and allows identical SKU codes in another company", async () => {
    const suffix = randomUUID().slice(0, 6);
    const companyA = await prisma.company.create({
      data: { name: `OrgA ${suffix}`, code: `OA-${suffix}` },
    });
    const companyB = await prisma.company.create({
      data: { name: `OrgB ${suffix}`, code: `OB-${suffix}` },
    });

    try {
      const app = createApp({
        prisma,
        authContext: new JwtAuthContext(prisma),
        catalog: new PrismaCatalogService(prisma),
      });

      await prisma.staffRole.create({
        data: { companyId: companyA.id, name: "store_manager", description: "Store Manager" },
      });
      await prisma.user.create({
        data: {
          companyId: companyA.id,
          username: "org_admin_a",
          name: "Admin A",
          passwordHash: hashPassword("OrgPass@1"),
          role: "administrator",
        },
      });
      await prisma.user.create({
        data: {
          companyId: companyB.id,
          username: "org_admin_b",
          name: "Admin B",
          passwordHash: hashPassword("OrgPass@1"),
          role: "administrator",
        },
      });

      const loginA = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "org_admin_a", password: "OrgPass@1", companyId: companyA.id })
        .expect(200);
      const tokenA = loginA.body.token as string;

      const loginB = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "org_admin_b", password: "OrgPass@1", companyId: companyB.id })
        .expect(200);
      const tokenB = loginB.body.token as string;

      // Create site & rack location in Company A
      const siteRes = await request(app)
        .post("/api/v1/sites")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ name: "Palda Godown", code: "GDN", type: "GODOWN" })
        .expect(201);
      await request(app)
        .post(`/api/v1/sites/${siteRes.body.id}/locations`)
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ name: "Rack A-1", type: "RACK" })
        .expect(201);

      // Create item variant with code SHARED-001 in Company A
      const prodA = await request(app)
        .post("/api/v1/products")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          code: "ST-001",
          name: "Style One",
          variants: [{ code: "SHARED-001", colour: "Navy", size: "M", mrp: 1500 }],
        })
        .expect(201);

      // Duplicate item variant code in the SAME company must be rejected (409)
      await request(app)
        .post("/api/v1/products")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          code: "ST-002",
          name: "Style Two",
          variants: [{ code: "SHARED-001", colour: "Red", size: "L", mrp: 1500 }],
        })
        .expect(409);

      // Same item variant code in Company B must succeed (201)
      await request(app)
        .post("/api/v1/products")
        .set("Authorization", `Bearer ${tokenB}`)
        .send({
          code: "ST-001",
          name: "Company B Style",
          variants: [{ code: "SHARED-001", colour: "Navy", size: "M", mrp: 1500 }],
        })
        .expect(201);

      // Cross-company product lookup must return 404
      await request(app)
        .get(`/api/v1/products/${prodA.body.id}`)
        .set("Authorization", `Bearer ${tokenB}`)
        .expect(404);
    } finally {
      await prisma.company.updateMany({
        where: { id: { in: [companyA.id, companyB.id] } },
        data: { isActive: false },
      });
    }
  });
});
