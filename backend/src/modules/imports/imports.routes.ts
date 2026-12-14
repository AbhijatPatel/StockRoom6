import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "../transfers/contracts.js";
import { ImportsService, type IImportJobQueue } from "./imports.service.js";

const uuid = z.string().uuid();

const createImportSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentBase64: z.string().min(1).optional(),
  csvText: z.string().min(1).optional(),
  rows: z.array(z.record(z.string(), z.unknown())).optional(),
  inline: z.boolean().optional(),
});

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createImportsRouter(
  dependencies: TransferDependencies,
  queue?: IImportJobQueue,
): Router {
  const router = Router();
  const imports = new ImportsService(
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
      const jobs = await imports.listImports(actor);
      response.status(200).json({ imports: jobs });
    }),
  );

  router.get(
    "/:id",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const job = await imports.getImportReport(actor, uuid.parse(request.params.id));
      response.status(200).json({ importJob: job });
    }),
  );

  router.post(
    "/",
    asyncRoute(async (request, response) => {
      const actor = await dependencies.authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      const body = createImportSchema.parse(request.body);
      const effectiveQueue = body.inline ? undefined : queue;
      const job = await imports.createImportJob(actor, body, effectiveQueue);
      response.status(effectiveQueue ? 202 : 201).json({ importJob: job });
    }),
  );

  return router;
}
