import type { PrismaClient } from "@prisma/client";
import type { AppDependencies } from "../app.js";
import { LedgerService } from "../modules/ledger/ledger.service.js";
import type { AuthContext } from "../modules/transfers/contracts.js";
import { InMemoryCatalogService } from "../modules/transfers/development-adapters.js";

const companyId = "60724329-f2f0-4c9b-bf25-593e7e6b88d8";
const userId = "12e58b91-1688-48d7-a138-921f714b8181";
const siteId = "136cd66d-46a2-4d30-9490-073c6edff8fd";
const sku = {
  id: "cd67c2e7-b7b0-4e4a-a22e-d56d890436d8",
  companyId,
  styleId: "1dbf7ad7-7c1b-460e-9832-cdbc259e730a",
  styleCode: "DEMO-01",
  colourCode: "INDIGO",
  sizeCode: "M",
};

export async function createStagingDemo(prisma: PrismaClient): Promise<AppDependencies> {
  const ledger = new LedgerService(prisma);
  await prisma.$transaction(async (tx) => {
    // Serialize the seed across overlapping service starts.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(60724329)`;
    const existing = await tx.stockBalance.findUnique({
      where: { companyId_skuId_siteId: { companyId, skuId: sku.id, siteId } },
      select: { id: true },
    });
    if (!existing) {
      await ledger.openingMovement(tx, {
        companyId,
        userId,
        siteId,
        skuId: sku.id,
        quantityDelta: 24,
        reason: "Synthetic staging inventory",
      });
    }
  });

  const actor: AuthContext = { companyId, userId, siteIds: [siteId], role: "viewer" };
  return {
    prisma,
    stockOnly: true,
    authContext: { resolve: async () => actor },
    catalog: new InMemoryCatalogService([sku]),
  };
}
