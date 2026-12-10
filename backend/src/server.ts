import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { createDevelopmentTransferDependencies } from "./modules/transfers/development-adapters.js";
import {
  BullMqChallanJobQueue,
  BullMqChallanWorker,
} from "./modules/transfers/challan.queue.js";
import {
  ChallanService,
  DevelopmentSiteDirectory,
  InMemoryChallanArtifactStore,
} from "./modules/transfers/challan.service.js";
import { ChallanPdfJobProcessor } from "./modules/transfers/challan.processor.js";

const prisma = new PrismaClient();
if (!env.REDIS_URL) {
  throw new Error("REDIS_URL is required for transfer challan jobs.");
}

const transferDependencies = createDevelopmentTransferDependencies(prisma);
const artifacts = new InMemoryChallanArtifactStore();
const challanService = new ChallanService(
  transferDependencies,
  new DevelopmentSiteDirectory(),
);
const challanJobs = new BullMqChallanJobQueue(env.REDIS_URL);
const challanWorker = new BullMqChallanWorker(
  env.REDIS_URL,
  new ChallanPdfJobProcessor(challanService, artifacts),
);
const app = createApp({
  ...transferDependencies,
  challans: { jobs: challanJobs, artifacts },
});

const server = app.listen(env.PORT, () => {
  console.log(`StockRoom API listening on http://localhost:${env.PORT}`);
});

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await Promise.all([challanJobs.close(), challanWorker.close()]);
  await prisma.$disconnect();
};

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void shutdown().catch((error: unknown) => {
      console.error("StockRoom API shutdown failed:", error);
      process.exitCode = 1;
    });
  });
}
