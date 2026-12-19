import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { ReceivingService } from "./receiving.service.js";

const uuid = z.string().uuid();

const createPoSchema = z.object({
  poNumber: z.string().trim().min(1).max(64),
  supplier: z.string().trim().min(1).max(120),
  siteId: uuid,
  season: z.string().trim().min(1).max(60),
  ownershipType: z.enum(["OWNED", "SALE_OR_RETURN"]).optional(),
  returnDueDate: z.coerce.date().optional(),
  lines: z
    .array(
      z.object({
        skuId: uuid.optional(),
        setDefinitionId: uuid.optional(),
        colourCode: z.string().trim().max(60).optional(),
        quantityOrdered: z.number().int().positive(),
      }),
    )
    .min(1),
});

const receiveGoodsSchema = z.object({
  purchaseOrderId: uuid,
  supplierChallanNumber: z.string().trim().min(1).max(80),
  season: z.string().trim().max(60).optional(),
  receivedAt: z.coerce.date().optional(),
  lines: z
    .array(
      z.object({
        purchaseOrderLineId: uuid,
        quantityReceived: z.number().int().positive(),
      }),
    )
    .min(1),
});

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createReceivingRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const receiving = new ReceivingService(
    dependencies.prisma,
    dependencies.stockEventPublisher,
  );

  router.get(
    "/purchase-orders",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const siteId =
        typeof request.query.siteId === "string" && request.query.siteId
          ? uuid.parse(request.query.siteId)
          : undefined;
      const purchaseOrders = await receiving.listPurchaseOrders(actor, siteId);
      response.status(200).json({ purchaseOrders });
    }),
  );

  router.get(
    "/purchase-orders/:id",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const purchaseOrder = await receiving.getPurchaseOrder(
        actor,
        uuid.parse(request.params.id),
      );
      response.status(200).json({ purchaseOrder });
    }),
  );

  router.post(
    "/purchase-orders",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = createPoSchema.parse(request.body);
      const purchaseOrder = await receiving.createPurchaseOrder(actor, body);
      response.status(201).json({ purchaseOrder });
    }),
  );

  router.get(
    "/receipts",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const siteId =
        typeof request.query.siteId === "string" && request.query.siteId
          ? uuid.parse(request.query.siteId)
          : undefined;
      const receipts = await receiving.listReceipts(actor, siteId);
      response.status(200).json({ receipts });
    }),
  );

  router.post(
    "/receipts",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = receiveGoodsSchema.parse(request.body);
      const receipt = await receiving.receiveGoods(actor, body);
      response.status(201).json({ receipt });
    }),
  );

  return router;
}
