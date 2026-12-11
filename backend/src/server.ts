import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { createStagingDemo } from "./config/staging-demo.js";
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
const transferDependencies = env.STAGING_DEMO === "true"
  ? await createStagingDemo(prisma)
  : createDevelopmentTransferDependencies(prisma);
const artifacts = new InMemoryChallanArtifactStore();
const challanService = new ChallanService(
  transferDependencies,
  new DevelopmentSiteDirectory(),
);
const redisUrl = env.REDIS_URL?.trim();
const challanJobs = redisUrl ? new BullMqChallanJobQueue(redisUrl) : undefined;
const challanWorker = redisUrl
  ? new BullMqChallanWorker(redisUrl, new ChallanPdfJobProcessor(challanService, artifacts))
  : undefined;
const app = createApp({
  ...transferDependencies,
  challans: challanJobs && { jobs: challanJobs, artifacts },
});

const server = app.listen(env.PORT, "0.0.0.0", () => {
  console.log(`StockRoom API listening on port ${env.PORT}`);
});

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await Promise.all([challanJobs?.close(), challanWorker?.close()]);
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
