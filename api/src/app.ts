import cors from "cors";
import express, { type Express } from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import { createAgeingRouter } from "./modules/ageing/ageing.routes.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { createCatalogueRouter } from "./modules/catalogue/catalogue.routes.js";
import { createCountsRouter } from "./modules/counts/counts.routes.js";
import { createHoldsRouter } from "./modules/holds/holds.routes.js";
import { createImportsRouter } from "./modules/imports/imports.routes.js";
import type { IImportJobQueue } from "./modules/imports/imports.service.js";
import { createStockRouter } from "./modules/ledger/stock.routes.js";
import { createOrgRouter } from "./modules/organisations/org.routes.js";
import { createReceivingRouter } from "./modules/receiving/receiving.routes.js";
import { createSorRouter } from "./modules/sor/sor.routes.js";
import type { TransferDependencies } from "./modules/transfers/contracts.js";
import type { ChallanApiDependencies } from "./modules/transfers/challan.contracts.js";
import { createChallanRouter } from "./modules/transfers/challan.routes.js";
import { createStockRequestsRouter } from "./modules/transfers/requests.routes.js";
import { createTransferRouter } from "./modules/transfers/transfers.routes.js";

export interface AppDependencies extends TransferDependencies {
  challans?: ChallanApiDependencies;
  importQueue?: IImportJobQueue;
  stockOnly?: boolean;
}

export function getAllowedOrigins(): string[] {
  return [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    ...[env.CORS_ORIGIN, env.FRONTEND_URL]
      .flatMap((value) =>
        (value ?? "").split(",").map((origin) => origin.trim().replace(/\/$/, "")),
      )
      .filter(Boolean),
  ];
}

export function createApp(dependencies?: AppDependencies): Express {
  const app = express();
  const origins = getAllowedOrigins();

  app.use(
    cors({
      origin: origins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "15mb" }));

  app.get(["/health", "/api/v1/health"], (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "stockroom-api",
      timestamp: new Date().toISOString(),
    });
  });

  if (dependencies) {
    app.use("/api/v1/stock", createStockRouter(dependencies));
  }
  if (dependencies && !dependencies.stockOnly) {
    app.use("/api/v1/auth", createAuthRouter(dependencies.prisma, dependencies.authContext));
    app.use("/api/v1", createOrgRouter(dependencies.prisma, dependencies.authContext));
    app.use("/api/v1", createCatalogueRouter(dependencies.prisma, dependencies.authContext));
    app.use("/api/v1", createReceivingRouter(dependencies));
    app.use("/api/v1/counts", createCountsRouter(dependencies));
    app.use("/api/v1", createHoldsRouter(dependencies));
    app.use("/api/v1/ageing", createAgeingRouter(dependencies));
    app.use("/api/v1/sor", createSorRouter(dependencies));
    app.use("/api/v1/stock-requests", createStockRequestsRouter(dependencies));
    app.use("/api/v1/imports", createImportsRouter(dependencies, dependencies.importQueue));

    app.use("/api/v1/transfers", createTransferRouter(dependencies));
    if (dependencies.challans) {
      app.use(
        "/api/v1/transfers",
        createChallanRouter(dependencies, dependencies.challans),
      );
    }
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
