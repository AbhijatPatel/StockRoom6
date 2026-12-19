import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { SorService } from "./sor.service.js";

const uuid = z.string().uuid();

const recordSaleSchema = z.object({
  sorLotId: uuid,
  quantity: z.number().int().positive(),
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
});

const createReturnSchema = z.object({
  supplier: z.string().trim().min(1).max(120),
  siteId: uuid,
  referenceNumber: z.string().trim().min(1).max(80),
  note: z.string().trim().max(500).optional(),
  lines: z
    .array(
      z.object({
        sorLotId: uuid,
        quantityReturned: z.number().int().positive(),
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

export function createSorRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const sor = new SorService(dependencies.prisma);

  const requireActor = async (request: Request) => {
    const actor = await dependencies.authContext.resolve(request);
    if (!actor) {
      throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    return actor;
  };

  router.get(
    "/lots",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const supplier =
        typeof request.query.supplier === "string" && request.query.supplier.trim()
          ? request.query.supplier
          : undefined;
      const siteId =
        typeof request.query.siteId === "string" && request.query.siteId
          ? uuid.parse(request.query.siteId)
          : undefined;
      const dueBefore =
        typeof request.query.dueBefore === "string" && request.query.dueBefore.trim()
          ? z.coerce.date().parse(request.query.dueBefore)
          : undefined;
      const lots = await sor.listLots(actor, { supplier, siteId, dueBefore });
      response.status(200).json({ lots });
    }),
  );

  router.post(
    "/sales",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const body = recordSaleSchema.parse(request.body);
      const lot = await sor.recordSale(actor, body);
      response.status(201).json({ lot });
    }),
  );

  router.get(
    "/returns",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const supplier =
        typeof request.query.supplier === "string" && request.query.supplier.trim()
          ? request.query.supplier
          : undefined;
      const returns = await sor.listReturns(actor, supplier);
      response.status(200).json({ returns });
    }),
  );

  router.post(
    "/returns",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const body = createReturnSchema.parse(request.body);
      const supplierReturn = await sor.createSupplierReturn(actor, body);
      response.status(201).json({ supplierReturn });
    }),
  );

  router.get(
    "/return-due-report",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const dueBefore =
        typeof request.query.dueBefore === "string" && request.query.dueBefore.trim()
          ? z.coerce.date().parse(request.query.dueBefore)
          : undefined;
      const report = await sor.returnDueReport(actor, dueBefore);
      response.status(200).json(report);
    }),
  );

  return router;
}
