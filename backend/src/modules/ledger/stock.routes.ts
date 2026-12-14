import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { MANUAL_ADJUSTMENT_REASONS, StockService } from "./stock.service.js";

const uuid = z.string().uuid();

const adjustmentBodySchema = z.object({
  siteId: uuid,
  skuId: uuid,
  quantityDelta: z.number().int().refine((n) => n !== 0, "quantityDelta must be non-zero"),
  reason: z.enum(MANUAL_ADJUSTMENT_REASONS),
  note: z.string().trim().max(500).optional(),
});

const dailySaleBodySchema = z.object({
  siteId: uuid,
  lines: z
    .array(
      z.object({
        skuId: uuid,
        quantity: z.number().int().positive(),
      }),
    )
    .min(1),
  note: z.string().trim().max(500).optional(),
});

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createStockRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const stock = new StockService(dependencies);

  router.get(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }

      const { productId } = z
        .object({ productId: uuid })
        .parse(request.query);
      const rows = await stock.byProduct(actor, productId);
      response.status(200).json({ rows });
    }),
  );

  router.get(
    "/:skuId/card",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }

      const skuId = uuid.parse(request.params.skuId);
      const { siteId } = z.object({ siteId: uuid }).parse(request.query);
      const card = await stock.card(actor, skuId, siteId);
      response.status(200).json(card);
    }),
  );

  router.post(
    "/adjustments",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }

      const body = adjustmentBodySchema.parse(request.body);
      const movement = await stock.adjustStock(actor, body);
      response.status(201).json({ movement });
    }),
  );

  router.post(
    "/daily-sale",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }

      const body = dailySaleBodySchema.parse(request.body);
      const movements = await stock.recordDailySale(actor, body);
      response.status(201).json({ movements });
    }),
  );

  return router;
}
