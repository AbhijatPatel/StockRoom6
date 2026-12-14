import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import type {
  AuthContext,
  CatalogSku,
  ICatalogService,
  IAuthContext,
  TransferDependencies,
} from "./contracts.js";

const catalogSkuSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  styleId: z.string().uuid(),
  styleCode: z.string().optional(),
  colourCode: z.string().min(1),
  sizeCode: z.string().min(1),
});

export class InMemoryCatalogService implements ICatalogService {
  private readonly skus: Map<string, CatalogSku>;

  constructor(initialSkus: CatalogSku[] = []) {
    const parsedSkus = initialSkus.map((sku) => catalogSkuSchema.parse(sku));
    this.skus = new Map(parsedSkus.map((sku) => [sku.id, sku]));
  }

  addSku(sku: CatalogSku): void {
    const parsed = catalogSkuSchema.parse(sku);
    this.skus.set(parsed.id, parsed);
  }

  async findSku(companyId: string, skuId: string): Promise<CatalogSku | null> {
    const sku = this.skus.get(skuId);
    return sku?.companyId === companyId ? sku : null;
  }

  async findSkusForStyleSizes(
    companyId: string,
    styleId: string,
    colourCode: string,
    sizeCodes: string[],
  ): Promise<CatalogSku[]> {
    return [...this.skus.values()].filter(
      (sku) =>
        sku.companyId === companyId &&
        sku.styleId === styleId &&
        sku.colourCode === colourCode &&
        sizeCodes.includes(sku.sizeCode),
    );
  }
}

class FixedDevelopmentAuthContext implements IAuthContext {
  constructor(private readonly context: AuthContext | null) {}

  async resolve(): Promise<AuthContext | null> {
    return this.context;
  }
}

export function createDevelopmentTransferDependencies(
  prisma: PrismaClient,
): TransferDependencies {
  if (env.NODE_ENV === "production") {
    throw new Error(
      "Production transfer routes require the verified JWT and catalog adapters.",
    );
  }

  const { DEV_AUTH_COMPANY_ID, DEV_AUTH_USER_ID, DEV_AUTH_ROLE, DEV_AUTH_SITE_IDS } = env;
  const hasAnyDevelopmentIdentity =
    DEV_AUTH_COMPANY_ID || DEV_AUTH_USER_ID || DEV_AUTH_ROLE || DEV_AUTH_SITE_IDS;
  const hasCompleteDevelopmentIdentity =
    DEV_AUTH_COMPANY_ID && DEV_AUTH_USER_ID && DEV_AUTH_ROLE && DEV_AUTH_SITE_IDS;

  if (hasAnyDevelopmentIdentity && !hasCompleteDevelopmentIdentity) {
    throw new Error("All DEV_AUTH_* values must be provided together.");
  }

  const context = hasCompleteDevelopmentIdentity
    ? {
        companyId: DEV_AUTH_COMPANY_ID,
        userId: DEV_AUTH_USER_ID,
        role: DEV_AUTH_ROLE,
        siteIds: z
          .array(z.string().uuid())
          .min(1)
          .parse(DEV_AUTH_SITE_IDS.split(",").map((siteId) => siteId.trim())),
      }
    : null;
  const developmentSkus = env.DEV_CATALOG_SKUS
    ? z.array(catalogSkuSchema).parse(JSON.parse(env.DEV_CATALOG_SKUS))
    : [];

  return {
    prisma,
    authContext: new FixedDevelopmentAuthContext(context),
    catalog: new InMemoryCatalogService(developmentSkus),
  };
}
