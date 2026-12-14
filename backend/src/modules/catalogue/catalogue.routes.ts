import { Router, type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import type { IAuthContext } from "../transfers/contracts.js";
import { CatalogueService } from "./catalogue.service.js";

const uuid = z.string().uuid();

const createProductSchema = z.object({
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(80).optional(),
  fabric: z.string().trim().max(80).optional(),
  supplier: z.string().trim().max(120).optional(),
  season: z.string().trim().max(60).optional(),
  defaultMrp: z.number().int().nonnegative().optional(),
  ageingThresholdDays: z.number().int().positive().max(3650).optional(),
  variants: z
    .array(
      z.object({
        code: z.string().trim().min(1).max(64),
        colour: z.string().trim().min(1).max(60),
        size: z.string().trim().min(1).max(30),
        mrp: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1),
});

const createSetSchema = z.object({
  styleId: uuid,
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  sizeRatio: z.record(z.string().trim().min(1), z.number().int().positive()),
});

const breakSetSchema = z.object({
  siteId: uuid,
  setDefinitionId: uuid,
  setsCount: z.number().int().positive().default(1),
  reason: z.string().trim().min(1).max(500),
});

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void handler(request, response).catch(next);
  };
}

export function createCatalogueRouter(
  prisma: PrismaClient,
  authContext: IAuthContext,
): Router {
  const router = Router();
  const catalogue = new CatalogueService(prisma);

  const requireActor = async (request: Request) => {
    const actor = await authContext.resolve(request);
    if (!actor) {
      throw new AppError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    return actor;
  };

  router.get(
    "/products",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const search = typeof request.query.search === "string" ? request.query.search : "";
      const includeDiscontinued = request.query.includeDiscontinued === "true";
      const products = await catalogue.searchProducts(actor.companyId, search, {
        includeDiscontinued,
      });
      response.status(200).json({ products });
    }),
  );

  router.get(
    "/products/:id",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const productId = uuid.parse(request.params.id);
      const product = await catalogue.getProduct(actor.companyId, productId);
      response.status(200).json(product);
    }),
  );

  router.post(
    "/products",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(
        actor,
        ["administrator", "godown_in_charge", "merchandiser"],
        "Your role cannot create products.",
      );
      const body = createProductSchema.parse(request.body);
      const created = await catalogue.createProduct(actor.companyId, body);
      response.status(201).json(created);
    }),
  );

  router.patch(
    "/products/:id/discontinue",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(
        actor,
        ["administrator", "merchandiser"],
        "Your role cannot discontinue styles.",
      );
      const productId = uuid.parse(request.params.id);
      const { isDiscontinued } = z.object({ isDiscontinued: z.boolean() }).parse(request.body);
      const updated = await catalogue.setDiscontinued(actor.companyId, productId, isDiscontinued);
      response.status(200).json(updated);
    }),
  );

  router.get(
    "/sets",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      const sets = await catalogue.listSets(actor.companyId);
      response.status(200).json({ sets });
    }),
  );

  router.post(
    "/sets",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(
        actor,
        ["administrator", "godown_in_charge", "merchandiser"],
        "Your role cannot create set definitions.",
      );
      const body = createSetSchema.parse(request.body);
      const created = await catalogue.createSet(actor.companyId, body);
      response.status(201).json(created);
    }),
  );

  router.post(
    "/sets/break",
    asyncRoute(async (request, response) => {
      const actor = await requireActor(request);
      requireRole(
        actor,
        ["administrator", "godown_in_charge", "store_manager"],
        "Your role cannot break sets.",
      );
      const body = breakSetSchema.parse(request.body);
      if (actor.role !== "administrator") {
        requireSiteAccess(actor, body.siteId);
      }
      const result = await catalogue.breakSet(actor.companyId, actor.userId, body);
      response.status(200).json(result);
    }),
  );

  return router;
}
