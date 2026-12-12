import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { afterAll, describe, expect, it, vi } from "vitest";
import { env } from "../src/config/env.js";
import {
  BullMqChallanJobQueue,
  BullMqChallanWorker,
} from "../src/modules/transfers/challan.queue.js";
import type { ChallanJobData } from "../src/modules/transfers/challan.contracts.js";

dotenv.config({ path: resolve(process.cwd(), "..", ".env") });

if (!env.REDIS_URL) {
  throw new Error("REDIS_URL is required for challan queue integration tests.");
}

const queue = new BullMqChallanJobQueue(env.REDIS_URL);
const generateAndStore = vi.fn(async (_data: ChallanJobData) => undefined);
const worker = new BullMqChallanWorker(env.REDIS_URL, { generateAndStore });

afterAll(async () => {
  await Promise.all([queue.close(), worker.close()]);
});

describe("BullMQ challan queue", () => {
  it("runs a queued PDF job and records its completed state", async () => {
    const data: ChallanJobData = {
      companyId: randomUUID(),
      transferId: randomUUID(),
      requestedByUserId: randomUUID(),
    };
    const jobId = await queue.enqueue(data);
    let status = await queue.getStatus(jobId);
    const deadline = Date.now() + 5_000;

    while (status?.state !== "completed" && Date.now() < deadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
      status = await queue.getStatus(jobId);
    }

    expect(status?.state).toBe("completed");
    expect(status?.data).toEqual(data);
    expect(generateAndStore).toHaveBeenCalledWith(data);
  });
});
