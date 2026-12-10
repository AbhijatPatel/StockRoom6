import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "./contracts.js";
import type { ChallanApiDependencies } from "./challan.contracts.js";

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createChallanRouter(
  dependencies: TransferDependencies,
  challans: ChallanApiDependencies,
): Router {
  const router = Router();
  const uuid = z.string().uuid();

  const getAuthorizedTransfer = async (request: Request) => {
    const actor = await dependencies.authContext.resolve(request);
    if (!actor) {
      throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    const transferId = uuid.parse(request.params.id);
    const transfer = await dependencies.prisma.transfer.findFirst({
      where: { id: transferId, companyId: actor.companyId },
      select: {
        id: true,
        companyId: true,
        fromSiteId: true,
        toSiteId: true,
        challanNumber: true,
      },
    });
    if (!transfer) {
      throw new AppError(404, "NOT_FOUND", "Transfer not found.");
    }
    if (
      !actor.siteIds.includes(transfer.fromSiteId) &&
      !actor.siteIds.includes(transfer.toSiteId)
    ) {
      throw new AppError(403, "SITE_ACCESS_DENIED", "You do not have access to this transfer.");
    }
    return { actor, transfer };
  };

  router.post(
    "/:id/challan",
    asyncRoute(async (request, response) => {
      const { actor, transfer } = await getAuthorizedTransfer(request);
      const jobId = await challans.jobs.enqueue({
        companyId: actor.companyId,
        transferId: transfer.id,
        requestedByUserId: actor.userId,
      });
      response.status(202).json({ jobId, state: "queued" });
    }),
  );

  router.get(
    "/:id/challan/jobs/:jobId",
    asyncRoute(async (request, response) => {
      const { actor, transfer } = await getAuthorizedTransfer(request);
      const jobId = uuid.parse(request.params.jobId);
      const job = await challans.jobs.getStatus(jobId);
      if (
        !job ||
        job.data.companyId !== actor.companyId ||
        job.data.transferId !== transfer.id
      ) {
        throw new AppError(404, "NOT_FOUND", "Challan job not found.");
      }
      response.status(200).json({
        jobId: job.id,
        state: job.state,
        ...(job.state === "failed" ? { error: "Challan generation failed." } : {}),
      });
    }),
  );

  router.get(
    "/:id/challan.pdf",
    asyncRoute(async (request, response) => {
      const { actor, transfer } = await getAuthorizedTransfer(request);
      const pdf = await challans.artifacts.read(actor.companyId, transfer.id);
      if (!pdf) {
        throw new AppError(404, "CHALLAN_NOT_READY", "The challan PDF is not ready yet.");
      }
      response
        .status(200)
        .type("application/pdf")
        .set("Content-Disposition", `inline; filename="challan-${transfer.id}.pdf"`)
        .send(pdf);
    }),
  );

  return router;
}
