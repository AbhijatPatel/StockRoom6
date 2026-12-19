import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "./contracts.js";
import { TransferService } from "./transfers.service.js";

const uuid = z.string().uuid();
const maxQuantity = 2_147_483_647;

const dispatchSchema = z.object({
  fromSiteId: uuid,
  toSiteId: uuid,
  vehicle: z.string().trim().max(120).optional(),
  draft: z.boolean().optional(),
  lines: z
    .array(
      z.union([
        z.object({
          skuId: uuid,
          quantity: z.number().int().positive().max(maxQuantity),
        }),
        z.object({
          setDefinitionId: uuid,
          colourCode: z.string().trim().min(1).max(64),
          setCount: z.number().int().positive().max(maxQuantity),
        }),
      ]),
    )
    .min(1),
});

const receiveSchema = z.object({
  lines: z
    .array(
      z.object({
        transferLineId: uuid,
        quantityReceived: z.number().int().nonnegative().max(maxQuantity),
        shortfallReason: z.string().trim().max(500).optional(),
      }),
    )
    .min(1),
  shortfallManagerNote: z.string().trim().max(500).optional(),
});

const listQuerySchema = z.object({
  status: z.enum(["DRAFT", "DISPATCHED", "RECEIVED", "CLOSED"]).optional(),
});

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createTransferRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const transfers = new TransferService(dependencies);

  const requireActor = async (request: Request) => {
    const actor = await dependencies.authContext.resolve(request);
    if (!actor) {
      throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    return actor;
  };

  router.get(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const { status } = listQuerySchema.parse(request.query);
      const rows = await transfers.list(actor, { status });
      response.status(200).json({ transfers: rows });
    }),
  );

  router.get(
    "/:id",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const transferId = uuid.parse(request.params.id);
      const transfer = await transfers.getById(actor, transferId);
      response.status(200).json(transfer);
    }),
  );

  router.post(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const body = dispatchSchema.parse(request.body);
      const transfer = await transfers.dispatch(actor, body);
      response.status(201).json(transfer);
    }),
  );

  router.post(
    "/:id/dispatch",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const transferId = uuid.parse(request.params.id);
      const transfer = await transfers.dispatchDraft(actor, transferId);
      response.status(200).json(transfer);
    }),
  );

  router.post(
    "/:id/receive",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const transferId = uuid.parse(request.params.id);
      const body = receiveSchema.parse(request.body);
      const transfer = await transfers.receive(actor, transferId, body);
      response.status(200).json(transfer);
    }),
  );

  router.post(
    "/:id/close",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const transferId = uuid.parse(request.params.id);
      const transfer = await transfers.close(actor, transferId);
      response.status(200).json(transfer);
    }),
  );

  return router;
}
