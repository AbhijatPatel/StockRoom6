import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { io as socketClient } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  JwtAuthContext,
  hashPassword,
} from "../src/modules/auth/auth.service.js";
import {
  PrismaCatalogService,
  PrismaSiteDirectory,
} from "../src/modules/catalogue/catalogue.service.js";
import { ChallanService, DbChallanArtifactStore } from "../src/modules/transfers/challan.service.js";
import { attachSocketIoServer } from "../src/realtime/socket.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();

let canRunDb = true;

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function setupTenant(tag: string) {
  const company = await prisma.company.create({
    data: {
      name: `Kashvi Test ${tag}`,
      code: `KT-${tag}-${randomUUID().slice(0, 6)}`,
    },
  });

  const gdn = await prisma.site.create({
    data: { companyId: company.id, code: "GDN", name: "Palda Godown", type: "GODOWN" },
  });
  const s1 = await prisma.site.create({
    data: { companyId: company.id, code: "S1", name: "MG Road", type: "STORE" },
  });
  const out = await prisma.site.create({
    data: { companyId: company.id, code: "OUT", name: "Dewas Outlet", type: "OUTLET" },
  });

  const pwHash = hashPassword("Pass@1234");
  const admin = await prisma.user.create({
    data: {
      companyId: company.id,
      username: "admin",
      name: "Admin",
      passwordHash: pwHash,
      role: "administrator",
      siteAccesses: {
        create: [{ siteId: gdn.id }, { siteId: s1.id }, { siteId: out.id }],
      },
    },
  });
  const mgr = await prisma.user.create({
    data: {
      companyId: company.id,
      username: "mgr_s1",
      name: "Store Manager",
      passwordHash: pwHash,
      role: "store_manager",
      siteAccesses: { create: [{ siteId: s1.id }] },
    },
  });
  const staff = await prisma.user.create({
    data: {
      companyId: company.id,
      username: "staff_s1",
      name: "Floor Staff",
      passwordHash: pwHash,
      role: "store_staff",
      siteAccesses: { create: [{ siteId: s1.id }] },
    },
  });

  return { company, gdn, s1, out, admin, mgr, staff };
}
describe("Kashvi BRD full integration workflows", () => {
  it("enforces login, deactivation, multi-company 404 isolation, PO set receipt, blind counts, holds, ageing, idempotent imports, and Socket.IO", async () => {
    void canRunDb;

    const authContext = new JwtAuthContext(prisma);
    const catalog = new PrismaCatalogService(prisma);
    let activePublisher: { publishStockChanged: (e: never) => Promise<void> | void } | undefined;
    const publisherProxy = {
      publishStockChanged(event: never) {
        return activePublisher?.publishStockChanged(event);
      },
    };
    const deps = {
      prisma,
      authContext,
      catalog,
      stockEventPublisher: publisherProxy,
    };
    const app = createApp({
      ...deps,
      challans: {
        jobs: {
          enqueue: async () => "job-1",
          getStatus: async () => ({ jobId: "job-1", state: "completed" }),
        },
        artifacts: new DbChallanArtifactStore(prisma),
      },
    });
    const httpServer = createServer(app);
    const { io, publisher } = attachSocketIoServer(httpServer, authContext, ["http://localhost:5173"]);
    activePublisher = publisher;
    await new Promise<void>((resolveListen) => {
      httpServer.listen(0, "127.0.0.1", () => resolveListen());
    });
    const address = httpServer.address();
    const port = typeof address === "object" && address ? address.port : 0;

    let sockA: ReturnType<typeof socketClient> | undefined;
    let sockB: ReturnType<typeof socketClient> | undefined;
    let tenantAId: string | undefined;
    let tenantBId: string | undefined;

    try {
      const tenantA = await setupTenant("A");
      const tenantB = await setupTenant("B");
      tenantAId = tenantA.company.id;
      tenantBId = tenantB.company.id;

      // 1. Auth login & deactivation check
      const loginAdminA = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "admin", password: "Pass@1234", companyId: tenantA.company.id })
        .expect(200);
      const tokenAdminA = loginAdminA.body.token as string;

      const loginMgrA = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "mgr_s1", password: "Pass@1234", companyId: tenantA.company.id })
        .expect(200);
      const tokenMgrA = loginMgrA.body.token as string;

      const loginStaffA = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "staff_s1", password: "Pass@1234", companyId: tenantA.company.id })
        .expect(200);
      const tokenStaffA = loginStaffA.body.token as string;

      const loginAdminB = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "admin", password: "Pass@1234", companyId: tenantB.company.id })
        .expect(200);
      const tokenAdminB = loginAdminB.body.token as string;

      // 2. Socket.IO company room isolation
      const eventsA: unknown[] = [];
      const eventsB: unknown[] = [];
      sockA = socketClient(`http://127.0.0.1:${port}`, { auth: { token: tokenAdminA } });
      sockB = socketClient(`http://127.0.0.1:${port}`, { auth: { token: tokenAdminB } });

      await Promise.all([
        new Promise<void>((res, rej) => {
          sockA!.once("connect", res);
          sockA!.once("connect_error", rej);
        }),
        new Promise<void>((res, rej) => {
          sockB!.once("connect", res);
          sockB!.once("connect_error", rej);
        }),
      ]);

      sockA.on("stock:changed", (evt) => eventsA.push(evt));
      sockB.on("stock:changed", (evt) => eventsB.push(evt));

      // 3. Create style + 1-2-2-2-1 set in Tenant A
      const prodRes = await request(app)
        .post("/api/v1/products")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          code: "KR-TEST",
          name: "Festive Set",
          season: "AW26",
          defaultMrp: 2000,
          variants: [
            { code: "KR-TEST-MAR-S", colour: "Maroon", size: "S", mrp: 2000 },
            { code: "KR-TEST-MAR-M", colour: "Maroon", size: "M", mrp: 2000 },
            { code: "KR-TEST-MAR-L", colour: "Maroon", size: "L", mrp: 2000 },
            { code: "KR-TEST-MAR-XL", colour: "Maroon", size: "XL", mrp: 2000 },
            { code: "KR-TEST-MAR-XXL", colour: "Maroon", size: "XXL", mrp: 2000 },
          ],
        })
        .expect(201);

      const styleId = prodRes.body.id as string;
      const skuM = prodRes.body.variants.find((v: { size: string }) => v.size === "M").id as string;

      // Tenant B must receive 404 for Tenant A's product!
      await request(app)
        .get(`/api/v1/stock?productId=${styleId}`)
        .set("Authorization", `Bearer ${tokenAdminB}`)
        .expect(404);

      const setRes = await request(app)
        .post("/api/v1/sets")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          styleId,
          code: "SET-8",
          name: "1-2-2-2-1",
          sizeRatio: { S: 1, M: 2, L: 2, XL: 2, XXL: 1 },
        })
        .expect(201);

              // 4. PO + Set expansion + partial receipt + over-receipt rejection
      const poRes = await request(app)
        .post("/api/v1/purchase-orders")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          poNumber: "PO-101",
          supplier: "Jaipur Loom",
          siteId: tenantA.gdn.id,
          season: "AW26",
          lines: [{ setDefinitionId: setRes.body.id, colourCode: "Maroon", quantityOrdered: 2 }],
        })
        .expect(201);

      const poLineId = poRes.body.purchaseOrder.lines[0].id as string;

      await request(app)
        .post("/api/v1/receipts")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          purchaseOrderId: poRes.body.purchaseOrder.id,
          supplierChallanNumber: "CH-01",
          lines: [{ purchaseOrderLineId: poLineId, quantityReceived: 1 }],
        })
        .expect(201);

      const partialPoRes = await request(app)
        .get(`/api/v1/purchase-orders/${poRes.body.purchaseOrder.id}`)
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .expect(200);

      expect(partialPoRes.body.purchaseOrder.lines[0].quantityOrdered).toBe(2);
      expect(partialPoRes.body.purchaseOrder.lines[0].quantityReceived).toBe(1);

      // Over-receipt rejected
      await request(app)
        .post("/api/v1/receipts")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          purchaseOrderId: poRes.body.purchaseOrder.id,
          supplierChallanNumber: "CH-02",
          lines: [{ purchaseOrderLineId: poLineId, quantityReceived: 2 }],
        })
        .expect(409);

      // Verify rejected receipt did not change the received quantity
      const afterRejectedReceiptRes = await request(app)
        .get(`/api/v1/purchase-orders/${poRes.body.purchaseOrder.id}`)
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .expect(200);

      expect(afterRejectedReceiptRes.body.purchaseOrder.lines[0].quantityReceived).toBe(1);

      // Receive 2nd set (completes 2-set PO -> 4 pcs of M total at GDN)
      await request(app)
        .post("/api/v1/receipts")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          purchaseOrderId: poRes.body.purchaseOrder.id,
          supplierChallanNumber: "CH-02",
          lines: [{ purchaseOrderLineId: poLineId, quantityReceived: 1 }],
        })
        .expect(201);

      // Transfer 3 pcs of M from GDN to S1 (leaving 1 pc at GDN for Ageing check)
      const trRes = await request(app)
        .post("/api/v1/transfers")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          fromSiteId: tenantA.gdn.id,
          toSiteId: tenantA.s1.id,
          lines: [{ skuId: skuM, quantity: 3 }],
        })
        .expect(201);

      await request(app)
        .post(`/api/v1/transfers/${trRes.body.id}/receive`)
        .set("Authorization", `Bearer ${tokenMgrA}`)
        .send({
          lines: [{ transferLineId: trRes.body.lines[0].id, quantityReceived: 3 }],
        })
        .expect(200);

      // 5. Blind count by store_staff + Store Manager >2 pc rejection + Admin approval
      const countRes = await request(app)
        .post("/api/v1/counts")
        .set("Authorization", `Bearer ${tokenStaffA}`)
        .send({
          siteId: tenantA.s1.id,
          rackLabel: "Rack A-1",
          lines: [{ skuId: skuM, observedQuantity: 6 }],
        })
        .expect(201);

      expect(countRes.body.count.status).toBe("PENDING_APPROVAL");
      expect(countRes.body.count.lines[0].expectedQuantity).toBeNull();

      // Store Manager cannot approve diff = 3 (> 2 pieces)
      await request(app)
        .post(`/api/v1/counts/${countRes.body.count.id}/approve`)
        .set("Authorization", `Bearer ${tokenMgrA}`)
        .send({ action: "APPROVE", reason: "miscount" })
        .expect(403);

      // Admin approves diff = +3 -> on_hand at S1 becomes 6
      await request(app)
        .post(`/api/v1/counts/${countRes.body.count.id}/approve`)
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({ action: "APPROVE", reason: "miscount" })
        .expect(200);

      // 6. Customer hold + extension + availability exclusion
      const holdRes = await request(app)
        .post("/api/v1/holds")
        .set("Authorization", `Bearer ${tokenMgrA}`)
        .send({
          siteId: tenantA.s1.id,
          skuId: skuM,
          quantity: 1,
          customerName: "Meera Shah",
          customerPhone: "9826012345",
        })
        .expect(201);

      const holdId = holdRes.body.hold.id as string;

      await request(app)
        .post(`/api/v1/holds/${holdId}/extend`)
        .set("Authorization", `Bearer ${tokenMgrA}`)
        .send({})
        .expect(200);

      await request(app)
        .post(`/api/v1/holds/${holdId}/extend`)
        .set("Authorization", `Bearer ${tokenMgrA}`)
        .send({})
        .expect(409);

      // Transferring held stock must fail
      await request(app)
        .post("/api/v1/transfers")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          fromSiteId: tenantA.s1.id,
          toSiteId: tenantA.out.id,
          lines: [{ skuId: skuM, quantity: 6 }],
        })
        .expect(409);

      // 7. Ageing > 90 days + Move to Outlet
      await prisma.itemVariant.updateMany({
        where: { companyId: tenantA.company.id, styleId, colour: "Maroon" },
        data: { firstReceiptAt: new Date(Date.now() - 100 * 86400_000) },
      });

      const ageingRes = await request(app)
        .get("/api/v1/ageing")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .expect(200);

      expect(ageingRes.body.items.some((i: { skuId: string; siteCode: string }) => i.skuId === skuM && i.siteCode === "GDN")).toBe(true);
      expect(ageingRes.body.items.some((i: { siteCode: string }) => i.siteCode === "OUT")).toBe(false);

      await request(app)
        .post("/api/v1/ageing/move-to-outlet")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({ fromSiteId: tenantA.gdn.id, lines: [{ skuId: skuM, quantity: 1 }] })
        .expect(201);

      // 8. Data loader idempotency
      const importPayload = {
        fileName: "dump.json",
        inline: true,
        rows: [
          { STYLE_CD: "IMP-900", DESC: "Imported Kurti", CLR: "MRN", SZ: "M", SEASON: "AW26", MRP: "1499/-", GDN: 5 },
          { STYLE_CD: "IMP-NEG", DESC: "Bad", CLR: "Blue", SZ: "L", MRP: 999, GDN: -2 },
        ],
      };

      const imp1 = await request(app)
        .post("/api/v1/imports")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send(importPayload)
        .expect(201);

      expect(imp1.body.importJob.loadedCorrectedCount).toBe(1);
      expect(imp1.body.importJob.skippedCount).toBe(1);

      const imp2 = await request(app)
        .post("/api/v1/imports")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send(importPayload)
        .expect(201);

      expect(imp2.body.importJob.duplicateOfJobId).toBe(imp1.body.importJob.id);

      // 9. Verify exact 3-of-5 partial receipt scenario
      const fivePoRes = await request(app)
        .post("/api/v1/purchase-orders")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          poNumber: "PO-102",
          supplier: "Jaipur Loom",
          siteId: tenantA.gdn.id,
          season: "AW26",
          lines: [{ setDefinitionId: setRes.body.id, colourCode: "Blue", quantityOrdered: 5 }],
        })
        .expect(201);

      const fivePoLineId = fivePoRes.body.purchaseOrder.lines[0].id as string;

      await request(app)
        .post("/api/v1/receipts")
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({
          purchaseOrderId: fivePoRes.body.purchaseOrder.id,
          supplierChallanNumber: "CH-03",
          lines: [{ purchaseOrderLineId: fivePoLineId, quantityReceived: 3 }],
        })
        .expect(201);

      const fivePoCheck = await request(app)
        .get(`/api/v1/purchase-orders/${fivePoRes.body.purchaseOrder.id}`)
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .expect(200);

      expect(fivePoCheck.body.purchaseOrder.lines[0].quantityOrdered).toBe(5);
      expect(fivePoCheck.body.purchaseOrder.lines[0].quantityReceived).toBe(3);

      // Verify 2 sets are still remaining
      expect(
        fivePoCheck.body.purchaseOrder.lines[0].quantityOrdered -
        fivePoCheck.body.purchaseOrder.lines[0].quantityReceived
      ).toBe(2);

      expect(fivePoCheck.body.purchaseOrder.status).toBe("PARTIALLY_RECEIVED");
                  // Verify partial receipt details are correct
      const partialLine = fivePoCheck.body.purchaseOrder.lines[0];

      expect(fivePoCheck.body.purchaseOrder.lines).toHaveLength(1);
      expect(partialLine.quantityOrdered).toBe(5);
      expect(partialLine.quantityReceived).toBe(3);
      expect(partialLine.quantityReceived).toBeGreaterThan(0);
      expect(partialLine.quantityReceived).toBeLessThan(partialLine.quantityOrdered);
      expect(fivePoCheck.body.purchaseOrder.status).toBe("PARTIALLY_RECEIVED");
      // Verify Socket.IO company isolation
      await new Promise((r) => setTimeout(r, 150));
      expect(eventsA.length).toBeGreaterThan(0);
      expect(eventsB.length).toBe(0);

      // Deactivate user denies subsequent API access
      await request(app)
        .patch(`/api/v1/users/${tenantA.staff.id}`)
        .set("Authorization", `Bearer ${tokenAdminA}`)
        .send({ isActive: false })
        .expect(200);

      await request(app)
        .get(`/api/v1/stock?productId=${styleId}`)
        .set("Authorization", `Bearer ${tokenStaffA}`)
        .expect(401);

      // Verify challan site directory reads real site label
      const siteDir = new PrismaSiteDirectory(prisma);
      const label = await siteDir.getSiteLabel(tenantA.company.id, tenantA.gdn.id);
      expect(label).toContain("Palda Godown");
      void ChallanService;

    } finally {
      sockA?.disconnect();
      sockB?.disconnect();

      const createdCompanyIds = [tenantAId, tenantBId].filter((id): id is string => Boolean(id));
      if (createdCompanyIds.length > 0) {
        await prisma.company.updateMany({
          where: { id: { in: createdCompanyIds } },
          data: { isActive: false },
        });
      }

      await new Promise<void>((resolveClose) => {
        io.close(() => {
          httpServer.closeAllConnections?.();
          httpServer.close(() => resolveClose());
        });
      });
    }
  }, 30_000);
});
