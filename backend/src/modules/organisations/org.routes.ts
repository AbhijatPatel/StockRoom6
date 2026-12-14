import { Router, type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import {
  APP_ROLES,
  hashPassword,
  requireRole,
  requireSiteAccess,
} from "../auth/auth.service.js";
import type { AppRole, IAuthContext } from "../transfers/contracts.js";

const uuid = z.string().uuid();
const roleEnum = z.enum(APP_ROLES as [AppRole, ...AppRole[]]);

const createSiteSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(32).optional(),
  type: z.enum(["GODOWN", "STORE", "OUTLET"]),
});

const siteStatusSchema = z.object({
  isActive: z.boolean(),
});

const createLocationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(["RACK", "BIN", "COUNTER", "FLOOR"]).default("RACK"),
});

const createUserSchema = z.object({
  username: z.string().trim().min(2).max(80),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(6).max(200),
  role: roleEnum,
  siteIds: z.array(uuid).default([]),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: roleEnum.optional(),
  siteIds: z.array(uuid).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(6).max(200).optional(),
});

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createOrgRouter(
  prisma: PrismaClient,
  authContext: IAuthContext,
): Router {
  const router = Router();

  const requireActor = async (request: Request) => {
    const actor = await authContext.resolve(request);
    if (!actor) {
      throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    return actor;
  };

  router.get(
    "/sites",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const includeInactive = request.query.includeInactive === "true";
      const sites = await prisma.site.findMany({
        where: {
          companyId: actor.companyId,
          ...(includeInactive ? {} : { isActive: true }),
        },
        include: {
          locations: {
            where: includeInactive ? {} : { isActive: true },
            orderBy: { name: "asc" },
          },
        },
        orderBy: [{ type: "asc" }, { name: "asc" }],
      });
      response.status(200).json({ sites });
    }),
  );

  router.post(
    "/sites",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(actor, ["administrator"], "Only administrators can create sites.");
      const body = createSiteSchema.parse(request.body);
      const code = body.code?.toUpperCase();

      const site = await prisma.site.create({
        data: {
          companyId: actor.companyId,
          name: body.name,
          code,
          type: body.type,
        },
        include: { locations: true },
      });
      response.status(201).json(site);
    }),
  );

  router.patch(
    "/sites/:id/status",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(actor, ["administrator"], "Only administrators can update site status.");
      const siteId = uuid.parse(request.params.id);
      const body = siteStatusSchema.parse(request.body);

      const existing = await prisma.site.findFirst({
        where: { id: siteId, companyId: actor.companyId },
      });
      if (!existing) {
        throw new AppError(404, "NOT_FOUND", "Site not found.");
      }

      const updated = await prisma.site.update({
        where: { id: siteId },
        data: { isActive: body.isActive },
      });
      response.status(200).json(updated);
    }),
  );

  router.post(
    "/sites/:id/locations",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(
        actor,
        ["administrator", "godown_in_charge", "store_manager"],
        "Your role cannot create rack locations.",
      );
      const siteId = uuid.parse(request.params.id);
      const site = await prisma.site.findFirst({
        where: { id: siteId, companyId: actor.companyId },
      });
      if (!site) {
        throw new AppError(404, "NOT_FOUND", "Site not found.");
      }
      if (actor.role !== "administrator") {
        requireSiteAccess(actor, siteId);
      }

      const body = createLocationSchema.parse(request.body);
      const location = await prisma.location.create({
        data: {
          companyId: actor.companyId,
          siteId,
          name: body.name,
          type: body.type,
        },
      });
      response.status(201).json(location);
    }),
  );

  router.get(
    "/users",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(actor, ["administrator"], "Only administrators can list users.");
      const users = await prisma.user.findMany({
        where: { companyId: actor.companyId },
        select: {
          id: true,
          companyId: true,
          username: true,
          name: true,
          role: true,
          isActive: true,
          createdAt: true,
          siteAccesses: { select: { siteId: true } },
        },
        orderBy: { createdAt: "asc" },
      });
      response.status(200).json({
        users: users.map((user) => ({
          id: user.id,
          companyId: user.companyId,
          username: user.username,
          name: user.name,
          role: user.role,
          isActive: user.isActive,
          createdAt: user.createdAt,
          siteIds: user.siteAccesses.map((access) => access.siteId),
        })),
      });
    }),
  );

  router.post(
    "/users",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(actor, ["administrator"], "Only administrators can create users.");
      const body = createUserSchema.parse(request.body);
      const username = body.username.toLowerCase();

      if (body.siteIds.length > 0) {
        const sites = await prisma.site.findMany({
          where: { companyId: actor.companyId, id: { in: body.siteIds } },
          select: { id: true },
        });
        if (sites.length !== new Set(body.siteIds).size) {
          throw new AppError(404, "NOT_FOUND", "One or more sites were not found.");
        }
      }

      const existing = await prisma.user.findUnique({
        where: { companyId_username: { companyId: actor.companyId, username } },
        select: { id: true },
      });
      if (existing) {
        throw new AppError(409, "DUPLICATE_USERNAME", "Username already exists.");
      }

      const created = await prisma.user.create({
        data: {
          companyId: actor.companyId,
          username,
          name: body.name,
          passwordHash: hashPassword(body.password),
          role: body.role,
          siteAccesses: {
            create: [...new Set(body.siteIds)].map((siteId) => ({
              companyId: actor.companyId,
              siteId,
            })),
          },
        },
        select: {
          id: true,
          companyId: true,
          username: true,
          name: true,
          role: true,
          isActive: true,
          createdAt: true,
          siteAccesses: { select: { siteId: true } },
        },
      });

      response.status(201).json({
        ...created,
        siteIds: created.siteAccesses.map((access) => access.siteId),
      });
    }),
  );

  router.patch(
    "/users/:id",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(actor, ["administrator"], "Only administrators can update users.");
      const userId = uuid.parse(request.params.id);
      const body = updateUserSchema.parse(request.body);

      const existing = await prisma.user.findFirst({
        where: { id: userId, companyId: actor.companyId },
      });
      if (!existing) {
        throw new AppError(404, "NOT_FOUND", "User not found.");
      }

      if (body.siteIds !== undefined && body.siteIds.length > 0) {
        const sites = await prisma.site.findMany({
          where: { companyId: actor.companyId, id: { in: body.siteIds } },
          select: { id: true },
        });
        if (sites.length !== new Set(body.siteIds).size) {
          throw new AppError(404, "NOT_FOUND", "One or more sites were not found.");
        }
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (body.siteIds !== undefined) {
          await tx.userSiteAccess.deleteMany({
            where: { companyId: actor.companyId, userId },
          });
          if (body.siteIds.length > 0) {
            await tx.userSiteAccess.createMany({
              data: [...new Set(body.siteIds)].map((siteId) => ({
                companyId: actor.companyId,
                userId,
                siteId,
              })),
            });
          }
        }
        return tx.user.update({
          where: { id: userId },
          data: {
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.role !== undefined ? { role: body.role } : {}),
            ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
            ...(body.password !== undefined ? { passwordHash: hashPassword(body.password) } : {}),
          },
          select: {
            id: true,
            companyId: true,
            username: true,
            name: true,
            role: true,
            isActive: true,
            createdAt: true,
            siteAccesses: { select: { siteId: true } },
          },
        });
      });

      response.status(200).json({
        id: updated.id,
        companyId: updated.companyId,
        username: updated.username,
        name: updated.name,
        role: updated.role,
        isActive: updated.isActive,
        createdAt: updated.createdAt,
        siteIds: updated.siteAccesses.map((access) => access.siteId),
      });
    }),
  );

  return router;
}
