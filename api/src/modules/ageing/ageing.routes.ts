import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { AgeingService } from "./ageing.service.js";

const uuid = z.string().uuid();

const moveToOutletSchema = z.object({
  fromSiteId: uuid,
  vehicle: z.string().trim().max(120).optional(),
  lines: z
    .array(
      z.object({
        skuId: uuid,
        quantity: z.number().int().positive(),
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

export function createAgeingRouter(dependencies: TransferDependencies): Router {
  const router = Router();
  const ageing = new AgeingService(dependencies);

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
      const asOf =
        typeof request.query.asOf === "string" && request.query.asOf
          ? z.coerce.date().parse(request.query.asOf)
          : undefined;

      const report = await ageing.listAgeing(actor, { siteId, asOf });
      response.status(200).json(report);
    }),
  );

  router.get(
    "/pdf",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const siteId =
        typeof request.query.siteId === "string" && request.query.siteId
          ? uuid.parse(request.query.siteId)
          : undefined;
      const pdf = await ageing.renderPdf(actor, { siteId });
      response.setHeader("Content-Type", "application/pdf");
      response.setHeader("Content-Disposition", 'inline; filename="ageing-markdown-list.pdf"');
      response.status(200).send(pdf);
    }),
  );

  router.post(
    "/move-to-outlet",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = moveToOutletSchema.parse(request.body);
      const result = await ageing.moveToOutlet(actor, body);
      response.status(201).json(result);
    }),
  );

  return router;
}
