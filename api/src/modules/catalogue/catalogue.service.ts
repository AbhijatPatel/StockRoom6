import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import type { ITransferSiteDirectory } from "../transfers/challan.contracts.js";
import type { CatalogSku, ICatalogService } from "../transfers/contracts.js";

export class PrismaCatalogService implements ICatalogService {
  private readonly fallbackById: Map<string, CatalogSku>;
  private readonly fallbackService?: ICatalogService;

  constructor(
    private readonly prisma: PrismaClient,
    fallback: CatalogSku[] | ICatalogService = [],
  ) {
    if (Array.isArray(fallback)) {
      this.fallbackById = new Map(fallback.map((sku) => [sku.id, sku]));
    } else {
      this.fallbackById = new Map();
      this.fallbackService = fallback;
    }
  }

  async findSku(companyId: string, skuId: string): Promise<CatalogSku | null> {
    const variant = await this.prisma.itemVariant.findFirst({
      where: { id: skuId, companyId },
      include: { style: { select: { id: true, code: true, name: true } } },
    });
    if (variant) {
      return {
        id: variant.id,
        companyId: variant.companyId,
        styleId: variant.styleId,
        styleCode: variant.style.code ?? variant.style.name,
        colourCode: variant.colour,
        sizeCode: variant.size,
      };
    }

    if (this.fallbackService) {
      return this.fallbackService.findSku(companyId, skuId);
    }

    const fallback = this.fallbackById.get(skuId);
    return fallback?.companyId === companyId ? fallback : null;
  }

  async findSkusForStyleSizes(
    companyId: string,
    styleId: string,
    colourCode: string,
    sizeCodes: string[],
  ): Promise<CatalogSku[]> {
    const variants = await this.prisma.itemVariant.findMany({
      where: {
        companyId,
        styleId,
        colour: colourCode,
        size: { in: sizeCodes },
        isActive: true,
      },
      include: { style: { select: { code: true, name: true } } },
    });
    if (variants.length > 0) {
      return variants.map((variant) => ({
        id: variant.id,
        companyId: variant.companyId,
        styleId: variant.styleId,
        styleCode: variant.style.code ?? variant.style.name,
        colourCode: variant.colour,
        sizeCode: variant.size,
      }));
    }

    if (this.fallbackService) {
      return this.fallbackService.findSkusForStyleSizes(
        companyId,
        styleId,
        colourCode,
        sizeCodes,
      );
    }

    return [...this.fallbackById.values()].filter(
      (sku) =>
        sku.companyId === companyId &&
        sku.styleId === styleId &&
        sku.colourCode === colourCode &&
        sizeCodes.includes(sku.sizeCode),
    );
  }
}

export class PrismaSiteDirectory implements ITransferSiteDirectory {
  constructor(private readonly prisma: PrismaClient) {}

  async getSiteLabel(companyId: string, siteId: string): Promise<string> {
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, companyId },
      select: { name: true, code: true },
    });
    if (!site) {
      return `Site ${siteId}`;
    }
    return site.code ? `${site.name} (${site.code})` : site.name;
  }
}

export function normalizeCanonicalSize(rawSize: string): string {
  const trimmed = rawSize.trim();
  const lower = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (lower === "free" || lower === "f/s" || lower === "free size" || lower === "fs") {
    return "Free";
  }
  if (lower === "2xl") {
    return "XXL";
  }
  if (/^(xs|s|m|l|xl|xxl|3xl|4xl)$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return trimmed;
}

export interface CreateProductInput {
  code: string;
  name: string;
  category?: string;
  fabric?: string;
  supplier?: string;
  season?: string;
  defaultMrp?: number;
  ageingThresholdDays?: number;
  variants: Array<{
    code: string;
    colour: string;
    size: string;
    mrp?: number;
  }>;
}

export class CatalogueService {
  constructor(private readonly prisma: PrismaClient) {}

  async searchProducts(
    companyId: string,
    search: string,
    options: { includeDiscontinued?: boolean } = {},
  ) {
    const term = search.trim();
    const styles = await this.prisma.style.findMany({
      where: {
        companyId,
        ...(options.includeDiscontinued ? {} : { isDiscontinued: false }),
        ...(term
          ? {
              OR: [
                { code: { contains: term, mode: "insensitive" } },
                { name: { contains: term, mode: "insensitive" } },
                { category: { contains: term, mode: "insensitive" } },
                { fabric: { contains: term, mode: "insensitive" } },
                { supplier: { contains: term, mode: "insensitive" } },
                { season: { contains: term, mode: "insensitive" } },
                {
                  variants: {
                    some: {
                      OR: [
                        { code: { contains: term, mode: "insensitive" } },
                        { colour: { contains: term, mode: "insensitive" } },
                      ],
                    },
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        variants: {
          where: { isActive: true },
          orderBy: [{ colour: "asc" }, { size: "asc" }],
        },
      },
      orderBy: [{ code: "asc" }, { name: "asc" }],
      take: 50,
    });

    return styles;
  }

  async getProduct(companyId: string, productId: string) {
    const style = await this.prisma.style.findFirst({
      where: { id: productId, companyId },
      include: {
        variants: {
          orderBy: [{ colour: "asc" }, { size: "asc" }],
        },
      },
    });
    if (!style) {
      throw new AppError(404, "NOT_FOUND", "Product not found.");
    }
    return style;
  }

  async createProduct(companyId: string, input: CreateProductInput) {
    const styleCode = input.code.trim().toUpperCase();
    const existingStyle = await this.prisma.style.findUnique({
      where: { companyId_code: { companyId, code: styleCode } },
      select: { id: true },
    });
    if (existingStyle) {
      throw new AppError(409, "DUPLICATE_STYLE_CODE", "Style code already exists in this company.");
    }

    const colourMrps = new Map<string, number>();
    const preparedVariants = input.variants.map((variant) => {
      const colour = variant.colour.trim();
      const size = normalizeCanonicalSize(variant.size);
      const effectiveMrp = variant.mrp ?? input.defaultMrp;
      if (effectiveMrp !== undefined) {
        const prev = colourMrps.get(colour.toLowerCase());
        if (prev !== undefined && prev !== effectiveMrp) {
          throw new AppError(
            422,
            "COLOUR_MRP_MISMATCH",
            `All sizes for colour ${colour} must share one MRP.`,
          );
        }
        colourMrps.set(colour.toLowerCase(), effectiveMrp);
      }
      return {
        code: variant.code.trim().toUpperCase(),
        colour,
        size,
        mrp: effectiveMrp,
      };
    });

    const codes = preparedVariants.map((variant) => variant.code);
    const existingSkus = await this.prisma.itemVariant.findMany({
      where: { companyId, code: { in: codes } },
      select: { code: true },
    });
    if (existingSkus.length > 0) {
      throw new AppError(
        409,
        "DUPLICATE_SKU_CODE",
        `SKU code ${existingSkus[0].code} already exists in this company.`,
      );
    }

    return this.prisma.style.create({
      data: {
        companyId,
        code: styleCode,
        name: input.name.trim(),
        category: input.category?.trim(),
        fabric: input.fabric?.trim(),
        supplier: input.supplier?.trim(),
        season: input.season?.trim(),
        defaultMrp: input.defaultMrp,
        ageingThresholdDays: input.ageingThresholdDays ?? 90,
        variants: {
          create: preparedVariants,
        },
      },
      include: { variants: true },
    });
  }

  async setDiscontinued(companyId: string, productId: string, isDiscontinued: boolean) {
    const style = await this.prisma.style.findFirst({
      where: { id: productId, companyId },
      select: { id: true },
    });
    if (!style) {
      throw new AppError(404, "NOT_FOUND", "Product not found.");
    }
    return this.prisma.style.update({
      where: { id: productId },
      data: { isDiscontinued },
      include: { variants: true },
    });
  }

  async listSets(companyId: string) {
    const definitions = await this.prisma.setDefinition.findMany({
      where: { companyId },
      include: {
        setCountBalances: true,
      },
      orderBy: [{ code: "asc" }],
    });
    return definitions;
  }

  async createSet(
    companyId: string,
    input: {
      styleId: string;
      code: string;
      name: string;
      sizeRatio: Record<string, number>;
    },
  ) {
    const style = await this.prisma.style.findFirst({
      where: { id: input.styleId, companyId },
      select: { id: true },
    });
    if (!style) {
      throw new AppError(404, "NOT_FOUND", "Style not found.");
    }

    const code = input.code.trim().toUpperCase();
    const existing = await this.prisma.setDefinition.findUnique({
      where: { companyId_styleId_code: { companyId, styleId: input.styleId, code } },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(409, "DUPLICATE_SET_CODE", "Set code already exists for this style.");
    }

    return this.prisma.setDefinition.create({
      data: {
        companyId,
        styleId: input.styleId,
        code,
        name: input.name.trim(),
        sizeRatio: input.sizeRatio,
        isActive: true,
      },
    });
  }

  async breakSet(
    companyId: string,
    userId: string,
    input: {
      siteId: string;
      setDefinitionId: string;
      setsCount: number;
      reason: string;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const def = await tx.setDefinition.findFirst({
        where: { id: input.setDefinitionId, companyId },
        select: { id: true },
      });
      if (!def) {
        throw new AppError(404, "NOT_FOUND", "Set definition not found.");
      }

      const updatedRows = await tx.$executeRaw`
        UPDATE "set_count_balances"
        SET "intact_sets" = "intact_sets" - ${input.setsCount},
            "updated_at" = CURRENT_TIMESTAMP
        WHERE "company_id" = ${companyId}::uuid
          AND "site_id" = ${input.siteId}::uuid
          AND "set_definition_id" = ${input.setDefinitionId}::uuid
          AND "intact_sets" >= ${input.setsCount}
      `;
      if (updatedRows !== 1) {
        throw new AppError(
          409,
          "INSUFFICIENT_INTACT_SETS",
          "Not enough intact sets at this site to break.",
        );
      }

      const event = await tx.setEvent.create({
        data: {
          companyId,
          siteId: input.siteId,
          setDefinitionId: input.setDefinitionId,
          eventType: "BROKEN",
          setsDelta: -input.setsCount,
          userId,
          reason: input.reason.trim(),
        },
      });
      const balance = await tx.setCountBalance.findUnique({
        where: {
          companyId_siteId_setDefinitionId: {
            companyId,
            siteId: input.siteId,
            setDefinitionId: input.setDefinitionId,
          },
        },
      });
      return { event, intactSets: balance?.intactSets ?? 0 };
    });
  }
}
