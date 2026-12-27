import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { HoldsService } from "./holds.service.js";

const uuid = z.string().uuid();

const createHoldSchema = z.object({
  siteId: uuid,
  skuId: uuid,
  quantity: z.number().int().positive(),
  customerName: z.string().trim().min(1).max(120),
  customerPhone: z.string().trim().min(5).max(30),
  ownershipType: z.enum(["OWNED", "SALE_OR_RETURN"]).optional(),
});

const createTailorSchema = z.object({
  siteId: uuid,
  skuId: uuid,
  quantity: z.number().int().positive(),
  tailorName: z.string().trim().min(1).max(120),
  dueBackAt: z.coerce.date(),
  note: z.string().trim().max(500).optional(),
  ownershipType: z.enum(["OWNED", "SALE_OR_RETURN"]).optional(),
});

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createHoldsRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const holds = new HoldsService(
    dependencies.prisma,
    dependencies.stockEventPublisher,
  );

  router.get(
    "/holds",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const siteId =
        typeof request.query.siteId === "string" && request.query.siteId
          ? uuid.parse(request.query.siteId)
          : undefined;
      const status =
        typeof request.query.status === "string" && request.query.status
          ? request.query.status
          : undefined;
      const rows = await holds.listHolds(actor, { siteId, status });
      response.status(200).json({ holds: rows });
    }),
  );

  router.post(
    "/holds",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = createHoldSchema.parse(request.body);
      const hold = await holds.placeHold(actor, body);
      response.status(201).json({ hold });
    }),
  );

  router.post(
    "/holds/:id/extend",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const hold = await holds.extendHold(actor, uuid.parse(request.params.id));
      response.status(200).json({ hold });
    }),
  );

  router.post(
    "/holds/:id/release",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const hold = await holds.releaseHold(actor, uuid.parse(request.params.id));
      response.status(200).json({ hold });
    }),
  );

  router.post(
    "/holds/expire",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const expired = await holds.expireNow(actor);
      response.status(200).json({ expired, count: expired.length });
    }),
  );

  router.get(
    "/tailor",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const siteId =
        typeof request.query.siteId === "string" && request.query.siteId
          ? uuid.parse(request.query.siteId)
          : undefined;
      const status =
        typeof request.query.status === "string" && request.query.status
          ? request.query.status
          : undefined;
      const allocations = await holds.listTailorAllocations(actor, { siteId, status });
      response.status(200).json({ allocations });
    }),
  );

  router.post(
    "/tailor",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = createTailorSchema.parse(request.body);
      const allocation = await holds.allocateTailor(actor, body);
      response.status(201).json({ allocation });
    }),
  );

  router.post(
    "/tailor/:id/return",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const allocation = await holds.returnFromTailor(
        actor,
        uuid.parse(request.params.id),
      );
      response.status(200).json({ allocation });
    }),
  );

  return router;
}
