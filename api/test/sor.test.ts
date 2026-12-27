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

describe("Sale-or-Return (SOR) lehenga stock & 15 Feb return-due report", () => {
  it("keeps SOR stock separate from owned stock/ageing, records sales and supplier returns, enforces immutability, and builds supplier due report", async () => {
    const suffix = randomUUID().slice(0, 6);
    const companyA = await prisma.company.create({
      data: { name: `Kashvi SOR ${suffix}`, code: `KSA-${suffix}` },
    });
    const companyB = await prisma.company.create({
      data: { name: `Other SOR ${suffix}`, code: `KSB-${suffix}` },
    });

    try {
      const gdn = await prisma.site.create({
        data: { companyId: companyA.id, code: "GDN", name: "Palda Godown", type: "GODOWN" },
      });
      const pwHash = hashPassword("SorPass@1");
      await prisma.user.create({
        data: {
          companyId: companyA.id,
          username: "sor_admin",
          name: "SOR Admin",
          passwordHash: pwHash,
          role: "administrator",
          siteAccesses: { create: [{ siteId: gdn.id }] },
        },
      });
      await prisma.user.create({
        data: {
          companyId: companyB.id,
          username: "sor_other",
          name: "Other Admin",
          passwordHash: pwHash,
          role: "administrator",
        },
      });

      const app = createApp({
        prisma,
        authContext: new JwtAuthContext(prisma),
        catalog: new PrismaCatalogService(prisma),
      });

      const loginA = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "sor_admin", password: "SorPass@1", companyId: companyA.id })
        .expect(200);
      const tokenA = loginA.body.token as string;

      const loginB = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "sor_other", password: "SorPass@1", companyId: companyB.id })
        .expect(200);
      const tokenB = loginB.body.token as string;

      const prodRes = await request(app)
        .post("/api/v1/products")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          code: "LEH-901",
          name: "Bridal Velvet Lehenga",
          variants: [{ code: "LEH-901-RED-M", colour: "Red", size: "M", mrp: 15000 }],
        })
        .expect(201);
      const styleId = prodRes.body.id as string;
      const skuId = prodRes.body.variants[0].id as string;

      // 1. SOR PO requires returnDueDate
      await request(app)
        .post("/api/v1/purchase-orders")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          poNumber: "PO-SOR-BAD",
          supplier: "Jaipur Bridal Works",
          siteId: gdn.id,
          season: "WED26",
          ownershipType: "SALE_OR_RETURN",
          lines: [{ skuId, quantityOrdered: 5 }],
        })
        .expect(400);

      // 2. Create two SOR POs (due 2026-02-15 and 2026-03-01)
      const po1 = await request(app)
        .post("/api/v1/purchase-orders")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          poNumber: "PO-SOR-01",
          supplier: "Jaipur Bridal Works",
          siteId: gdn.id,
          season: "WED26",
          ownershipType: "SALE_OR_RETURN",
          returnDueDate: "2026-02-15",
          lines: [{ skuId, quantityOrdered: 10 }],
        })
        .expect(201);
      const po1LineId = po1.body.purchaseOrder.lines[0].id as string;

      const po2 = await request(app)
        .post("/api/v1/purchase-orders")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          poNumber: "PO-SOR-02",
          supplier: "Surat Zari Loom",
          siteId: gdn.id,
          season: "WED26",
          ownershipType: "SALE_OR_RETURN",
          returnDueDate: "2026-03-01",
          lines: [{ skuId, quantityOrdered: 4 }],
        })
        .expect(201);
      const po2LineId = po2.body.purchaseOrder.lines[0].id as string;

      // Receive 10 pcs on PO-SOR-01 and 4 pcs on PO-SOR-02
      await request(app)
        .post("/api/v1/receipts")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          purchaseOrderId: po1.body.purchaseOrder.id,
          supplierChallanNumber: "SOR-CH-01",
          receivedAt: "2025-01-01T00:00:00.000Z",
          lines: [{ purchaseOrderLineId: po1LineId, quantityReceived: 10 }],
        })
        .expect(201);

      await request(app)
        .post("/api/v1/receipts")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          purchaseOrderId: po2.body.purchaseOrder.id,
          supplierChallanNumber: "SOR-CH-02",
          receivedAt: "2025-01-01T00:00:00.000Z",
          lines: [{ purchaseOrderLineId: po2LineId, quantityReceived: 4 }],
        })
        .expect(201);

      // 3. Owned stock & owned >90d ageing must NOT include SOR stock
      const ownedStock = await request(app)
        .get(`/api/v1/stock?productId=${styleId}`)
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(ownedStock.body.rows).toEqual([]);

      const ownedAgeing = await request(app)
        .get("/api/v1/ageing")
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(ownedAgeing.body.items).toEqual([]);

      // 4. List SOR lots & record sold quantity (3 sold -> 7 remaining)
      const lotsRes = await request(app)
        .get("/api/v1/sor/lots")
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(lotsRes.body.lots).toHaveLength(2);
      const jaipurLot = lotsRes.body.lots.find(
        (l: { supplier: string }) => l.supplier === "Jaipur Bridal Works",
      );
      expect(jaipurLot.quantityReceived).toBe(10);

      await request(app)
        .post("/api/v1/sor/sales")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ sorLotId: jaipurLot.id, quantity: 3, reference: "BILL-101" })
        .expect(201);

      // Selling more than 7 remaining must fail with 409
      await request(app)
        .post("/api/v1/sor/sales")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ sorLotId: jaipurLot.id, quantity: 8 })
        .expect(409);

      // 5. Return 2 pieces to Jaipur Bridal Works -> 5 due back
      await request(app)
        .post("/api/v1/sor/returns")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          supplier: "Jaipur Bridal Works",
          siteId: gdn.id,
          referenceNumber: "RET-JPR-01",
          note: "Returned unsold pieces",
          lines: [{ sorLotId: jaipurLot.id, quantityReturned: 2 }],
        })
        .expect(201);

      // Returning more than 5 remaining must fail with 409
      await request(app)
        .post("/api/v1/sor/returns")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          supplier: "Jaipur Bridal Works",
          siteId: gdn.id,
          referenceNumber: "RET-JPR-BAD",
          lines: [{ sorLotId: jaipurLot.id, quantityReturned: 6 }],
        })
        .expect(409);

      // 6. 15 February Return-Due Report includes Jaipur (due 2026-02-15) and excludes Surat (due 2026-03-01)
      const dueReport = await request(app)
        .get("/api/v1/sor/return-due-report?dueBefore=2026-02-15")
        .set("Authorization", `Bearer ${tokenA}`)
        .expect(200);
      expect(dueReport.body.suppliers).toHaveLength(1);
      expect(dueReport.body.suppliers[0]).toMatchObject({
        supplier: "Jaipur Bridal Works",
        totalReceived: 10,
        totalSold: 3,
        totalReturned: 2,
        totalDueBack: 5,
        totalPayableAmount: 45000,
      });

      // 7. Tenant isolation: Company B sees 0 SOR lots and gets 404 when trying to sell Company A's lot
      const lotsB = await request(app)
        .get("/api/v1/sor/lots")
        .set("Authorization", `Bearer ${tokenB}`)
        .expect(200);
      expect(lotsB.body.lots).toEqual([]);

      await request(app)
        .post("/api/v1/sor/sales")
        .set("Authorization", `Bearer ${tokenB}`)
        .send({ sorLotId: jaipurLot.id, quantity: 1 })
        .expect(404);

      // 8. sor_movements is append-only (UPDATE & DELETE blocked by DB trigger)
      const sorMv = await prisma.sorMovement.findFirstOrThrow({
        where: { companyId: companyA.id, sorLotId: jaipurLot.id },
      });
      await expect(
        prisma.$executeRaw`UPDATE "sor_movements" SET "reason" = 'tamper' WHERE "id" = ${sorMv.id}::uuid`,
      ).rejects.toThrow("append-only");
      await expect(
        prisma.$executeRaw`DELETE FROM "sor_movements" WHERE "id" = ${sorMv.id}::uuid`,
      ).rejects.toThrow("append-only");

      // 9. Mixed OWNED + SOR on the same SKU & site: explicit SALE_OR_RETURN hold & tailor leave owned StockBalance untouched
      await prisma.stockBalance.upsert({
        where: {
          companyId_skuId_siteId: {
            companyId: companyA.id,
            skuId: lehengaSku.id,
            siteId: siteA.id,
          },
        },
        create: {
          companyId: companyA.id,
          skuId: lehengaSku.id,
          siteId: siteA.id,
          onHand: 4,
        },
        update: { onHand: 4 },
      });

      const sorHoldRes = await request(app)
        .post("/api/v1/holds")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          siteId: siteA.id,
          skuId: lehengaSku.id,
          quantity: 1,
          customerName: "Mixed Test Customer",
          customerPhone: "9876543210",
          ownershipType: "SALE_OR_RETURN",
        })
        .expect(201);
      expect(sorHoldRes.body.hold.ownershipType).toBe("SALE_OR_RETURN");

      const sorTailorRes = await request(app)
        .post("/api/v1/tailor")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          siteId: siteA.id,
          skuId: lehengaSku.id,
          quantity: 1,
          tailorName: "Master Irfan",
          dueBackAt: "2026-02-10",
          ownershipType: "SALE_OR_RETURN",
        })
        .expect(201);
      expect(sorTailorRes.body.allocation.ownershipType).toBe("SALE_OR_RETURN");

      const ownedAfterSorOps = await prisma.stockBalance.findUniqueOrThrow({
        where: {
          companyId_skuId_siteId: {
            companyId: companyA.id,
            skuId: lehengaSku.id,
            siteId: siteA.id,
          },
        },
      });
      expect(ownedAfterSorOps.onHand).toBe(4);
      expect(ownedAfterSorOps.onHold).toBe(0);
      expect(ownedAfterSorOps.atTailor).toBe(0);
    } finally {
      await prisma.company.updateMany({
        where: { id: { in: [companyA.id, companyB.id] } },
        data: { isActive: false },
      });
    }
  }, 20_000);
});
