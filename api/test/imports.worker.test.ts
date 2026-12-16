import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import * as XLSX from "xlsx";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { JwtAuthContext, hashPassword } from "../src/modules/auth/auth.service.js";
import { PrismaCatalogService } from "../src/modules/catalogue/catalogue.service.js";
import { BullMqImportJobQueue, BullMqImportWorker } from "../src/workers/imports.worker.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

if (!env.REDIS_URL) {
  throw new Error("REDIS_URL is required for BullMQ import worker integration tests.");
}

const prisma = new PrismaClient();
let importQueue: BullMqImportJobQueue | undefined;
let importWorker: BullMqImportWorker | undefined;

beforeAll(async () => {
  await prisma.$connect();
  importQueue = new BullMqImportJobQueue(env.REDIS_URL!);
  importWorker = new BullMqImportWorker(env.REDIS_URL!, prisma);
});

afterAll(async () => {
  await Promise.all([importQueue?.close(), importWorker?.close()]);
  await prisma.$disconnect();
});

describe("BullMQ stock data loader worker", () => {
  it("processes xlsx via BullMQ, reports loaded/corrected/skipped rows, and is idempotent when loaded twice", async () => {
    const company = await prisma.company.create({
      data: {
        name: "Kashvi Import Worker Test",
        code: `IW-${randomUUID().slice(0, 6)}`,
      },
    });

    try {
      const gdn = await prisma.site.create({
        data: { companyId: company.id, code: "GDN", name: "Palda Godown", type: "GODOWN" },
      });
      await prisma.site.create({
        data: { companyId: company.id, code: "S1", name: "MG Road", type: "STORE" },
      });
      await prisma.user.create({
        data: {
          companyId: company.id,
          username: "loader_admin",
          name: "Loader Admin",
          passwordHash: hashPassword("Loader@123"),
          role: "administrator",
          siteAccesses: { create: [{ siteId: gdn.id }] },
        },
      });

      const app = createApp({
        prisma,
        authContext: new JwtAuthContext(prisma),
        catalog: new PrismaCatalogService(prisma),
        importQueue,
      });

      const login = await request(app)
        .post("/api/v1/auth/login")
        .send({ username: "loader_admin", password: "Loader@123", companyId: company.id })
        .expect(200);
      const token = login.body.token as string;

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet([
        {
          STYLE_CD: "WK2-101",
          DESC: "Clean Kurti",
          CLR: "Maroon",
          SZ: "M",
          SEASON: "AW26",
          MRP: 1999,
          GDN: 7,
          RCPT_DT: "2026-10-01",
        },
        {
          STYLE_CD: "WK2-102-2XL",
          DESC: "Normalized Kurti",
          CLR: "Mehroon",
          SZ: "2XL",
          SEASON: "AW26",
          MRP: "1499/-",
          GDN: 5,
          RCPT_DT: "14-11-26",
        },
        {
          STYLE_CD: "WK2-BAD-NEG",
          DESC: "Negative Row",
          CLR: "Black",
          SZ: "L",
          MRP: 999,
          GDN: -2,
        },
      ]);
      XLSX.utils.book_append_sheet(wb, ws, "Stock");
      const contentBase64 = (
        XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer
      ).toString("base64");

      async function waitForCompletion(jobId: string) {
        const deadline = Date.now() + 8_000;
        let report = await request(app)
          .get(`/api/v1/imports/${jobId}`)
          .set("Authorization", `Bearer ${token}`)
          .expect(200);
        while (report.body.importJob.status !== "COMPLETED" && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 75));
          report = await request(app)
            .get(`/api/v1/imports/${jobId}`)
            .set("Authorization", `Bearer ${token}`)
            .expect(200);
        }
        return report.body.importJob;
      }

      // Upload 1 via BullMQ background queue (no inline flag)
      const q1 = await request(app)
        .post("/api/v1/imports")
        .set("Authorization", `Bearer ${token}`)
        .send({ fileName: "week2-dump.xlsx", contentBase64 })
        .expect(202);

      const report1 = await waitForCompletion(q1.body.importJob.id as string);
      expect(report1.status).toBe("COMPLETED");
      expect(report1.loadedAsIsCount).toBe(1);
      expect(report1.loadedCorrectedCount).toBe(1);
      expect(report1.skippedCount).toBe(1);
      expect(report1.rows).toHaveLength(3);
      expect(report1.rows[0].outcome).toBe("LOADED_AS_IS");
      expect(report1.rows[1].outcome).toBe("LOADED_WITH_CORRECTION");
      expect(report1.rows[2].outcome).toBe("SKIPPED");

      const style101 = await prisma.style.findFirstOrThrow({
        where: { companyId: company.id, code: "WK2-101" },
      });
      const stockAfterFirst = await request(app)
        .get(`/api/v1/stock?productId=${style101.id}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(stockAfterFirst.body.rows[0].on_hand).toBe(7);

      // Upload 2 (exact same file) via BullMQ queue -> idempotent result
      const q2 = await request(app)
        .post("/api/v1/imports")
        .set("Authorization", `Bearer ${token}`)
        .send({ fileName: "week2-dump.xlsx", contentBase64 })
        .expect(202);

      const report2 = await waitForCompletion(q2.body.importJob.id as string);
      expect(report2.status).toBe("COMPLETED");
      expect(report2.duplicateOfJobId).toBe(report1.id);

      const stockAfterSecond = await request(app)
        .get(`/api/v1/stock?productId=${style101.id}`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(stockAfterSecond.body.rows[0].on_hand).toBe(7);
    } finally {
      await prisma.company.update({
        where: { id: company.id },
        data: { isActive: false },
      });
    }
  }, 20_000);
});
