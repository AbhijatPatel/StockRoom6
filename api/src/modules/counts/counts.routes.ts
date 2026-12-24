import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import { MANUAL_ADJUSTMENT_REASONS } from "../ledger/stock.service.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { CountsService } from "./counts.service.js";

const uuid = z.string().uuid();

const submitCountSchema = z.object({
  siteId: uuid,
  locationId: uuid.optional(),
  rackLabel: z.string().trim().min(1).max(120),
  lines: z
    .array(
      z.object({
        skuId: uuid,
        observedQuantity: z.number().int().min(0).max(2_147_483_647),
        reason: z.enum(MANUAL_ADJUSTMENT_REASONS).optional(),
        reasonNote: z.string().trim().max(500).optional(),
      }),
    )
    .min(1),
});

const approveCountSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]).optional(),
  reason: z.enum(MANUAL_ADJUSTMENT_REASONS).optional(),
  note: z.string().trim().max(500).optional(),
  lineReasons: z
    .record(
      z.string(),
      z.object({
        reason: z.enum(MANUAL_ADJUSTMENT_REASONS),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .optional(),
});

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createCountsRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const counts = new CountsService(
    dependencies.prisma,
    dependencies.stockEventPublisher,
  );

  router.get(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const siteId =
        typeof request.query.siteId === "string" && request.query.siteId
          ? uuid.parse(request.query.siteId)
          : undefined;
      const sessions = await counts.listCounts(actor, siteId);
      response.status(200).json({ counts: sessions });
    }),
  );

  router.get(
    "/:id",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const session = await counts.getCount(actor, uuid.parse(request.params.id));
      response.status(200).json({ count: session });
    }),
  );

  router.post(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = submitCountSchema.parse(request.body);
      const count = await counts.submitCount(actor, body);
      response.status(201).json({ count });
    }),
  );

  router.post(
    "/:id/approve",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = approveCountSchema.parse(request.body ?? {});
      const count = await counts.approveCount(
        actor,
        uuid.parse(request.params.id),
        body,
      );
      response.status(200).json({ count });
    }),
  );

  return router;
}
