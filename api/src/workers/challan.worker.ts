import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { Queue, Worker } from "bullmq";
import type {
  ChallanJobData,
  ChallanJobStatus,
  IChallanJobQueue,
} from "../modules/transfers/challan.contracts.js";

export const transferChallanQueueName = "stockroom-transfer-challans";

export interface IChallanJobProcessor {
  generateAndStore(data: ChallanJobData): Promise<void>;
}

export class BullMqChallanJobQueue implements IChallanJobQueue {
  private readonly connection: Redis;
  private readonly queue: Queue<ChallanJobData>;

  constructor(redisUrl: string) {
    // ioredis enables TLS when the URL uses rediss://.
    this.connection = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.queue = new Queue<ChallanJobData>(transferChallanQueueName, {
      connection: this.connection,
    });
    this.queue.on("error", (error) => {
      console.error("Transfer challan queue error:", error);
    });
  }

  async enqueue(data: ChallanJobData): Promise<string> {
    const job = await this.queue.add("generate-pdf", data, {
      jobId: randomUUID(),
      removeOnComplete: 100,
      removeOnFail: 100,
    });
    if (!job.id) {
      throw new Error("BullMQ did not return an ID for the challan job.");
    }
    return job.id;
  }

  async getStatus(jobId: string): Promise<ChallanJobStatus | null> {
    const job = await this.queue.getJob(jobId);
    if (!job) {
      return null;
    }
    const state = await job.getState();
    return {
      id: job.id ?? jobId,
      data: job.data,
      state,
      ...(job.failedReason ? { failedReason: job.failedReason } : {}),
    };
  }

  async close(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}

export class BullMqChallanWorker {
  private readonly connection: Redis;
  private readonly worker: Worker<ChallanJobData>;

  constructor(redisUrl: string, processor: IChallanJobProcessor) {
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.worker = new Worker<ChallanJobData>(
      transferChallanQueueName,
      (job) => processor.generateAndStore(job.data),
      { connection: this.connection, concurrency: 2 },
    );
    this.worker.on("error", (error) => {
      console.error("Transfer challan worker error:", error);
    });
    this.worker.on("failed", (job, error) => {
      console.error(`Transfer challan job ${job?.id ?? "unknown"} failed:`, error);
    });
  }

  async close(): Promise<void> {
    await this.worker.close();
    this.connection.disconnect();
  }
}
