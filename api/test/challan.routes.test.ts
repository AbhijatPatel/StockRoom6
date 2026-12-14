import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AuthContext, ICatalogService } from "../src/modules/transfers/contracts.js";
import type {
  ChallanJobData,
  IChallanArtifactStore,
  IChallanJobQueue,
} from "../src/modules/transfers/challan.contracts.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

const prisma = new PrismaClient();
const emptyCatalog: ICatalogService = {
  findSku: vi.fn(async () => null),
  findSkusForStyleSizes: vi.fn(async () => []),
};

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("transfer challan API", () => {
  it("queues PDF generation and scopes job and artifact access by tenant and site", async () => {
    const companyId = randomUUID();
    const otherCompanyId = randomUUID();
    const fromSiteId = randomUUID();
    const toSiteId = randomUUID();
    const transfer = await prisma.transfer.create({
      data: {
        companyId,
        fromSiteId,
        toSiteId,
        createdByUserId: randomUUID(),
      },
    });
    const user: AuthContext = {
      companyId,
      userId: randomUUID(),
      role: "store_manager",
      siteIds: [fromSiteId],
    };
    const jobId = randomUUID();
    const jobData: ChallanJobData = {
      companyId,
      transferId: transfer.id,
      requestedByUserId: user.userId,
    };
    const jobs: IChallanJobQueue = {
      enqueue: vi.fn(async () => jobId),
      getStatus: vi.fn(async (id) =>
        id === jobId ? { id, data: jobData, state: "completed" } : null,
      ),
      close: vi.fn(async () => undefined),
    };
    const artifacts: IChallanArtifactStore = {
      save: vi.fn(async () => undefined),
      read: vi.fn(async () => Buffer.from("%PDF-test")),
    };
    const app = createApp({
      prisma,
      authContext: { resolve: async () => user },
      catalog: emptyCatalog,
      challans: { jobs, artifacts },
    });

    const queued = await request(app)
      .post(`/api/v1/transfers/${transfer.id}/challan`)
      .send({});
    expect(queued.status).toBe(202);
    expect(queued.body).toEqual({ jobId, state: "queued" });
    expect(jobs.enqueue).toHaveBeenCalledWith(jobData);
    expect(artifacts.read).not.toHaveBeenCalled();

    const state = await request(app).get(
      `/api/v1/transfers/${transfer.id}/challan/jobs/${jobId}`,
    );
    expect(state.status).toBe(200);
    expect(state.body.state).toBe("completed");

    const pdf = await request(app).get(`/api/v1/transfers/${transfer.id}/challan.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");

    const otherTenantApp = createApp({
      prisma,
      authContext: {
        resolve: async () => ({
          ...user,
          companyId: otherCompanyId,
          siteIds: [fromSiteId],
        }),
      },
      catalog: emptyCatalog,
      challans: { jobs, artifacts },
    });
    const hidden = await request(otherTenantApp)
      .post(`/api/v1/transfers/${transfer.id}/challan`)
      .send({});
    expect(hidden.status).toBe(404);
  });
});
