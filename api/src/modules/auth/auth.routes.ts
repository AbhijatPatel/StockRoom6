import { Router, type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import type { IAuthContext } from "../transfers/contracts.js";
import { AuthService } from "./auth.service.js";

const loginSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(200),
  companyCode: z.string().trim().min(1).max(64).optional(),
  companyId: z.string().uuid().optional(),
});

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createAuthRouter(
  prisma: PrismaClient,
  authContext: IAuthContext,
  jwtSecret?: string,
): Router {
  const router = Router();
  const authService = new AuthService(prisma, jwtSecret);

  router.post(
    "/login",
    asyncRoute(async (request, response) => {
      const body = loginSchema.parse(request.body);
      const session = await authService.login(body);
      response.status(200).json(session);
    }),
  );

  router.get(
    "/me",
    asyncRoute(async (request, response) => {
      const actor = await authContext.resolve(request);
      if (!actor) {
        throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }

      const [user, company] = await Promise.all([
        prisma.user.findFirst({
          where: { id: actor.userId, companyId: actor.companyId },
          select: { id: true, username: true, name: true, role: true, isActive: true },
        }),
        prisma.company.findUnique({
          where: { id: actor.companyId },
          select: { id: true, name: true, code: true },
        }),
      ]);

      response.status(200).json({
        user: {
          id: actor.userId,
          companyId: actor.companyId,
          companyName: company?.name ?? "Development Company",
          companyCode: company?.code ?? null,
          username: user?.username ?? "dev-user",
          name: user?.name ?? "Development User",
          role: actor.role,
          siteIds: actor.siteIds,
        },
      });
    }),
  );

  return router;
}
