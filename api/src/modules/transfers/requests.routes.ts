import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { TransferService } from "../transfers/transfers.service.js";

const uuid = z.string().uuid();

const createRequestSchema = z.object({
  fromSiteId: uuid,
  toSiteId: uuid,
  skuId: uuid,
  quantityRequested: z.number().int().positive(),
  note: z.string().trim().max(500).optional(),
});

const fulfillRequestSchema = z.object({
  vehicle: z.string().trim().max(120).optional(),
});

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createStockRequestsRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const transfers = new TransferService(dependencies);

  router.get(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const status =
        typeof request.query.status === "string" && request.query.status
          ? request.query.status
          : undefined;
      const requests = await dependencies.prisma.stockRequest.findMany({
        where: {
          companyId: actor.companyId,
          ...(status ? { status } : {}),
        },
        orderBy: [{ createdAt: "desc" }],
      });
      response.status(200).json({ requests });
    }),
  );

  router.post(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      requireRole(
        actor,
        ["administrator", "godown_in_charge", "store_manager", "store_staff"],
        "Creating stock requests requires store, godown, or admin permissions.",
      );
      const body = createRequestSchema.parse(request.body);
      requireSiteAccess(actor, body.toSiteId);
      if (body.fromSiteId === body.toSiteId) {
        throw new AppError(400, "INVALID_REQUEST_SITES", "Source and destination sites must differ.");
      }

      const [fromSite, toSite, sku] = await Promise.all([
        dependencies.prisma.site.findFirst({
          where: { id: body.fromSiteId, companyId: actor.companyId, isActive: true },
        }),
        dependencies.prisma.site.findFirst({
          where: { id: body.toSiteId, companyId: actor.companyId, isActive: true },
        }),
        dependencies.prisma.itemVariant.findFirst({
          where: { id: body.skuId, companyId: actor.companyId },
        }),
      ]);
      if (!fromSite || !toSite) {
        throw new AppError(404, "NOT_FOUND", "Site not found or inactive.");
      }
      if (!sku) {
        throw new AppError(404, "NOT_FOUND", "SKU not found.");
      }

      const created = await dependencies.prisma.stockRequest.create({
        data: {
          companyId: actor.companyId,
          fromSiteId: body.fromSiteId,
          toSiteId: body.toSiteId,
          skuId: body.skuId,
          quantityRequested: body.quantityRequested,
          note: body.note ?? null,
          status: "PENDING",
          requestedByUserId: actor.userId,
        },
      });
      response.status(201).json({ request: created });
    }),
  );

  router.post(
    "/:id/fulfill",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      requireRole(
        actor,
        ["administrator", "godown_in_charge", "store_manager"],
        "Fulfilling stock requests requires godown, store manager, or admin permissions.",
      );

      const id = uuid.parse(request.params.id);
      const body = fulfillRequestSchema.parse(request.body ?? {});

      const stockReq = await dependencies.prisma.stockRequest.findFirst({
        where: { id, companyId: actor.companyId },
      });
      if (!stockReq) {
        throw new AppError(404, "NOT_FOUND", "Stock request not found.");
      }
      if (stockReq.status !== "PENDING") {
        throw new AppError(409, "REQUEST_ALREADY_PROCESSED", "Stock request is already processed.");
      }
      requireSiteAccess(actor, stockReq.fromSiteId);

      const dispatchActor = {
        ...actor,
        siteIds: Array.from(new Set([...actor.siteIds, stockReq.fromSiteId, stockReq.toSiteId])),
      };
      const transfer = await transfers.dispatch(dispatchActor, {
        fromSiteId: stockReq.fromSiteId,
        toSiteId: stockReq.toSiteId,
        vehicle: body.vehicle,
        lines: [{ skuId: stockReq.skuId, quantity: stockReq.quantityRequested }],
      });

      const updated = await dependencies.prisma.stockRequest.update({
        where: { id: stockReq.id },
        data: {
          status: "FULFILLED",
          transferId: transfer.id,
        },
      });

      response.status(200).json({ request: updated, transfer });
    }),
  );

  return router;
}
