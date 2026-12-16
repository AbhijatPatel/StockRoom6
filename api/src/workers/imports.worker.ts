import { Queue, Worker } from "bullmq";
import type { PrismaClient } from "@prisma/client";
import type { IStockEventPublisher } from "../modules/ledger/stock-events.js";
import { ImportsService, type IImportJobQueue } from "../modules/imports/imports.service.js";

export const STOCK_IMPORT_QUEUE_NAME = "stockroom-imports";

export interface StockImportJobData {
  importJobId: string;
  companyId: string;
  payloadBase64: string;
}

export class BullMqImportJobQueue implements IImportJobQueue {
  private readonly queue: Queue<StockImportJobData>;

  constructor(redisUrl: string) {
    this.queue = new Queue<StockImportJobData>(STOCK_IMPORT_QUEUE_NAME, {
      connection: { url: redisUrl },
    });
    this.queue.on("error", (error) => {
      console.error("Stock import queue error:", error);
    });
  }

  async enqueue(job: StockImportJobData): Promise<void> {
    await this.queue.add("process-stock-import", job, {
      jobId: job.importJobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 200,
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export class BullMqImportWorker {
  private readonly worker: Worker<StockImportJobData>;

  constructor(
    redisUrl: string,
    prisma: PrismaClient,
    stockEventPublisher?: IStockEventPublisher,
  ) {
    const importsService = new ImportsService(prisma, stockEventPublisher);
    this.worker = new Worker<StockImportJobData>(
      STOCK_IMPORT_QUEUE_NAME,
      async (job) => {
        await importsService.processImportJob(job.data);
      },
      {
        connection: { url: redisUrl },
        concurrency: 2,
      },
    );
    this.worker.on("error", (error) => {
      console.error("Stock import worker error:", error);
    });
  }

  async close(): Promise<void> {
    await this.worker.close();
  }
}
