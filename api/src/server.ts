import { createServer } from "node:http";
import { PrismaClient } from "@prisma/client";
import { createApp, getAllowedOrigins } from "./app.js";
import { env } from "./config/env.js";
import { createStagingDemo } from "./config/staging-demo.js";
import { JwtAuthContext } from "./modules/auth/auth.service.js";
import { PrismaCatalogService, PrismaSiteDirectory } from "./modules/catalogue/catalogue.service.js";
import { expireDueHolds } from "./modules/holds/holds.service.js";
import { BullMqImportJobQueue, BullMqImportWorker } from "./workers/imports.worker.js";
import type { IStockEventPublisher, StockChangedEvent } from "./modules/ledger/stock-events.js";
import { createDevelopmentTransferDependencies } from "./modules/transfers/development-adapters.js";
import {
  BullMqChallanJobQueue,
  BullMqChallanWorker,
} from "./workers/challan.worker.js";
import {
  ChallanService,
  DbChallanArtifactStore,
} from "./modules/transfers/challan.service.js";
import { ChallanPdfJobProcessor } from "./workers/challan.processor.js";
import { attachSocketIoServer } from "./realtime/socket.js";

class DelegatedStockEventPublisher implements IStockEventPublisher {
  private delegate?: IStockEventPublisher;

  setDelegate(delegate: IStockEventPublisher) {
    this.delegate = delegate;
  }

  async publishStockChanged(event: StockChangedEvent): Promise<void> {
    if (this.delegate) {
      await this.delegate.publishStockChanged(event);
    }
  }
}

const prisma = new PrismaClient();
const stockEventPublisher = new DelegatedStockEventPublisher();

const transferDependencies =
  env.STAGING_DEMO === "true"
    ? await createStagingDemo(prisma)
    : (() => {
        const dev =
          env.NODE_ENV === "production"
            ? undefined
            : createDevelopmentTransferDependencies(prisma);
        return {
          prisma,
          authContext: new JwtAuthContext(prisma, dev?.authContext),
          catalog: new PrismaCatalogService(prisma, dev?.catalog),
          stockEventPublisher,
        };
      })();

const artifacts = new DbChallanArtifactStore(prisma);
const challanService = new ChallanService(
  transferDependencies,
  new PrismaSiteDirectory(prisma),
);
const redisUrl = env.REDIS_URL?.trim();
const challanJobs = redisUrl ? new BullMqChallanJobQueue(redisUrl) : undefined;
const challanWorker = redisUrl
  ? new BullMqChallanWorker(redisUrl, new ChallanPdfJobProcessor(challanService, artifacts))
  : undefined;
const importQueue = redisUrl ? new BullMqImportJobQueue(redisUrl) : undefined;
const importWorker = redisUrl
  ? new BullMqImportWorker(redisUrl, prisma, stockEventPublisher)
  : undefined;

const app = createApp({
  ...transferDependencies,
  challans: challanJobs ? { jobs: challanJobs, artifacts } : undefined,
  importQueue,
});

const httpServer = createServer(app);
const { io, publisher } = attachSocketIoServer(
  httpServer,
  transferDependencies.authContext,
  getAllowedOrigins(),
);
stockEventPublisher.setDelegate(publisher);

const holdExpiryTimer = setInterval(() => {
  void expireDueHolds(prisma).catch((error: unknown) => {
    console.error("Failed to expire customer holds:", error);
  });
}, 60_000);
holdExpiryTimer.unref();

const listenPort = Number(env.PORT);
httpServer.listen(listenPort, "0.0.0.0", () => {
  console.log(`StockRoom API listening on port ${listenPort}`);
});

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(holdExpiryTimer);
  await new Promise<void>((resolve, reject) => {
    io.close(() => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  });
  await Promise.all([
    challanJobs?.close(),
    challanWorker?.close(),
    importQueue?.close(),
    importWorker?.close(),
  ]);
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
