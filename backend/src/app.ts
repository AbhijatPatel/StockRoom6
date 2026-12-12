import cors from "cors";
import express, { type Express } from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import { createStockRouter } from "./modules/ledger/stock.routes.js";
import type { TransferDependencies } from "./modules/transfers/contracts.js";
import type { ChallanApiDependencies } from "./modules/transfers/challan.contracts.js";
import { createChallanRouter } from "./modules/transfers/challan.routes.js";
import { createTransferRouter } from "./modules/transfers/transfers.routes.js";

export interface AppDependencies extends TransferDependencies {
  challans?: ChallanApiDependencies;
  stockOnly?: boolean;
}

export function createApp(dependencies?: AppDependencies): Express {
  const app = express();
  const origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    ...[env.CORS_ORIGIN, env.FRONTEND_URL].flatMap((value) =>
      (value ?? "").split(",").map((origin) => origin.trim().replace(/\/$/, "")),
    ).filter(Boolean),
  ];

  app.use(
    cors({
      origin: origins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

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
