import cors from "cors";
import express, { type Express } from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import type { TransferDependencies } from "./modules/transfers/contracts.js";
import { createTransferRouter } from "./modules/transfers/transfers.routes.js";

export function createApp(dependencies?: TransferDependencies): Express {
  const app = express();

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/v1/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "stockroom-api",
      timestamp: new Date().toISOString(),
    });
  });

  if (dependencies) {
    app.use("/api/v1/transfers", createTransferRouter(dependencies));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
