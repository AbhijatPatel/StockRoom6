import PDFDocument from "pdfkit";
import { AppError } from "../../middleware/errors.js";
import { requireRole, requireSiteAccess } from "../auth/auth.service.js";
import type { AuthContext, TransferDependencies } from "../transfers/contracts.js";
import { TransferService } from "../transfers/transfers.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface AgeingItemRow {
  skuId: string;
  styleId: string;
  styleCode: string;
  styleName: string;
  colourCode: string;
  sizeCode: string;
  season: string | null;
  supplier: string | null;
  mrp: number | null;
  siteId: string;
  siteCode: string;
  siteName: string;
  onHand: number;
  firstReceiptAt: Date;
  ageDays: number;
  thresholdDays: number;
}

export interface SorAgeingItemRow {
  sorLotId: string;
  skuId: string;
  styleCode: string;
  styleName: string;
  colourCode: string;
  sizeCode: string;
  supplier: string;
  siteId: string;
  siteCode: string;
  siteName: string;
  remainingDue: number;
  returnDueDate: Date;
  ageDays: number;
}

export class AgeingService {
  constructor(private readonly dependencies: TransferDependencies) {}

  async listAgeing(
    actor: AuthContext,
    options?: { siteId?: string; asOf?: Date },
  ): Promise<{
    asOf: Date;
    outletSite: { id: string; code: string; name: string } | null;
    items: AgeingItemRow[];
    sorItems: SorAgeingItemRow[];
  }> {
    const prisma = this.dependencies.prisma;
    const asOf = options?.asOf ?? new Date();

    const [sites, styles, balances, movements] = await Promise.all([
      prisma.site.findMany({
        where: { companyId: actor.companyId, isActive: true },
        select: { id: true, code: true, name: true, type: true },
      }),
      prisma.style.findMany({
        where: { companyId: actor.companyId },
        include: { variants: true },
      }),
      prisma.stockBalance.findMany({
        where: { companyId: actor.companyId },
        select: { skuId: true, siteId: true, onHold: true, atTailor: true },
      }),
      prisma.stockMovement.groupBy({
        by: ["skuId", "siteId"],
        where: { companyId: actor.companyId },
        _sum: { quantityDelta: true },
      }),
    ]);

    const outletSite = sites.find((s) => s.type === "OUTLET") ?? null;
    const nonOutletSites = new Map(
      sites.filter((s) => s.type !== "OUTLET").map((s) => [s.id, s]),
    );

    // Rule 2: Track first receipt date of each style + colour anywhere in the group.
    const firstReceiptByStyleColour = new Map<string, Date>();
    const variantMetaById = new Map<
      string,
      {
        styleId: string;
        styleCode: string;
        styleName: string;
        colour: string;
        size: string;
        season: string | null;
        supplier: string | null;
        mrp: number | null;
        thresholdDays: number;
      }
    >();

    for (const style of styles) {
      for (const variant of style.variants) {
        variantMetaById.set(variant.id, {
          styleId: style.id,
          styleCode: style.code ?? style.id.slice(0, 8),
          styleName: style.name,
          colour: variant.colour,
          size: variant.size,
          season: style.season ?? null,
          supplier: style.supplier ?? null,
          mrp: variant.mrp ?? style.defaultMrp ?? null,
          thresholdDays: style.ageingThresholdDays || 90,
        });

        if (variant.firstReceiptAt) {
          const scKey = `${style.id}:${variant.colour.toLowerCase()}`;
          const prev = firstReceiptByStyleColour.get(scKey);
          if (!prev || variant.firstReceiptAt < prev) {
            firstReceiptByStyleColour.set(scKey, variant.firstReceiptAt);
          }
        }
      }
    }

    const onHandMap = new Map<string, number>();
    for (const row of movements) {
      const qty = row._sum.quantityDelta ?? 0;
      if (qty > 0) {
        onHandMap.set(`${row.skuId}:${row.siteId}`, qty);
      }
    }
    void balances;

    const items: AgeingItemRow[] = [];
    for (const [key, onHand] of onHandMap) {
      const [skuId, siteId] = key.split(":");
      if (!skuId || !siteId) continue;
      if (options?.siteId && options.siteId !== siteId) continue;

      const site = nonOutletSites.get(siteId);
      if (!site) continue;

      const meta = variantMetaById.get(skuId);
      if (!meta) continue;

      const scKey = `${meta.styleId}:${meta.colour.toLowerCase()}`;
      const firstReceiptAt = firstReceiptByStyleColour.get(scKey);
      if (!firstReceiptAt) continue;

      const ageDays = Math.floor((asOf.getTime() - firstReceiptAt.getTime()) / DAY_MS);
      if (ageDays <= meta.thresholdDays) {
        continue;
      }

      items.push({
        skuId,
        styleId: meta.styleId,
        styleCode: meta.styleCode,
        styleName: meta.styleName,
        colourCode: meta.colour,
        sizeCode: meta.size,
        season: meta.season,
        supplier: meta.supplier,
        mrp: meta.mrp,
        siteId: site.id,
        siteCode: site.code ?? site.name,
        siteName: site.name,
        onHand,
        firstReceiptAt,
        ageDays,
        thresholdDays: meta.thresholdDays,
      });
    }

    items.sort(
      (a, b) =>
        b.ageDays - a.ageDays ||
        a.styleCode.localeCompare(b.styleCode) ||
        a.siteCode.localeCompare(b.siteCode),
    );

    const sorLots = await prisma.sorLot.findMany({
      where: {
        companyId: actor.companyId,
        ...(options?.siteId ? { siteId: options.siteId } : {}),
      },
      orderBy: [{ returnDueDate: "asc" }, { supplier: "asc" }],
    });
    const siteById = new Map(sites.map((s) => [s.id, s]));
    const sorItems: SorAgeingItemRow[] = [];
    for (const lot of sorLots) {
      const remainingDue =
        lot.quantityReceived - lot.quantitySold - lot.quantityReturned;
      if (remainingDue <= 0) continue;
      const meta = variantMetaById.get(lot.skuId);
      const site = siteById.get(lot.siteId);
      if (!meta || !site) continue;
      const ageDays = Math.floor(
        (asOf.getTime() - lot.createdAt.getTime()) / DAY_MS,
      );
      sorItems.push({
        sorLotId: lot.id,
        skuId: lot.skuId,
        styleCode: meta.styleCode,
        styleName: meta.styleName,
        colourCode: meta.colour,
        sizeCode: meta.size,
        supplier: lot.supplier,
        siteId: site.id,
        siteCode: site.code ?? site.name,
        siteName: site.name,
        remainingDue,
        returnDueDate: lot.returnDueDate,
        ageDays,
      });
    }

    return {
      asOf,
      outletSite: outletSite
        ? { id: outletSite.id, code: outletSite.code ?? outletSite.name, name: outletSite.name }
        : null,
      items,
      sorItems,
    };
  }

  async renderPdf(
    actor: AuthContext,
    options?: { siteId?: string; asOf?: Date },
  ): Promise<Buffer> {
    const report = await this.listAgeing(actor, options);
    const company = await this.dependencies.prisma.company.findUnique({
      where: { id: actor.companyId },
      select: { name: true },
    });

    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36 });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      doc.fontSize(16).font("Helvetica-Bold").text(
        `${company?.name ?? "Kashvi Apparel Retail"} - Ageing & Markdown List`,
      );
      doc.moveDown(0.25);
      doc.fontSize(9).font("Helvetica").text(
        `Generated: ${report.asOf.toISOString().slice(0, 10)} | Rule: >90 days from first receipt of style+colour | Excludes Outlet (${report.outletSite?.code ?? "OUT"})`,
      );
      doc.moveDown(0.75);

      const cols = [36, 115, 225, 285, 325, 390, 445, 515, 575, 645, 710];
      const headers = [
        "Style",
        "Description",
        "Colour",
        "Size",
        "Season",
        "Site",
        "MRP",
        "On Hand",
        "First Rcpt",
        "Age (d)",
        "Action",
      ];

      let y = doc.y;
      doc.font("Helvetica-Bold").fontSize(8);
      headers.forEach((header, idx) => {
        doc.text(header, cols[idx], y, { width: 70 });
      });
      y += 16;
      doc.moveTo(36, y - 3).lineTo(790, y - 3).stroke();

      doc.font("Helvetica").fontSize(8);
      if (report.items.length === 0) {
        doc.text("No non-outlet stock exceeds the ageing threshold.", 36, y + 6);
      } else {
        for (const item of report.items) {
          if (y > 530) {
            doc.addPage();
            y = 36;
          }
          const vals = [
            item.styleCode,
            item.styleName.slice(0, 18),
            item.colourCode,
            item.sizeCode,
            item.season ?? "-",
            item.siteCode,
            item.mrp != null ? `Rs.${item.mrp}` : "-",
            String(item.onHand),
            item.firstReceiptAt.toISOString().slice(0, 10),
            `${item.ageDays}d`,
            "Move to Outlet",
          ];
          vals.forEach((val, idx) => {
            doc.text(val, cols[idx], y, { width: idx === 1 ? 105 : 65 });
          });
          y += 15;
        }
      }

      doc.end();
    });
  }

  async moveToOutlet(
    actor: AuthContext,
    input: {
      fromSiteId: string;
      vehicle?: string;
      lines: Array<{ skuId: string; quantity: number }>;
    },
  ) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "store_manager", "merchandiser"],
      "Moving ageing stock to the outlet requires manager, godown, merchandiser, or admin permissions.",
    );
    if (actor.role === "store_manager" || actor.role === "godown_in_charge") {
      requireSiteAccess(actor, input.fromSiteId);
    }

    const outlet = await this.dependencies.prisma.site.findFirst({
      where: { companyId: actor.companyId, type: "OUTLET", isActive: true },
    });
    if (!outlet) {
      throw new AppError(404, "OUTLET_SITE_NOT_FOUND", "No active outlet site is configured.");
    }
    if (input.fromSiteId === outlet.id) {
      throw new AppError(400, "INVALID_TRANSFER_SITES", "Source site is already the outlet.");
    }

    const transferService = new TransferService(this.dependencies);
    const elevatedSiteIds = Array.from(
      new Set([...actor.siteIds, input.fromSiteId, outlet.id]),
    );
    const dispatchActor: AuthContext = {
      ...actor,
      role: actor.role === "merchandiser" ? "administrator" : actor.role,
      siteIds: elevatedSiteIds,
    };

    const transfer = await transferService.dispatch(dispatchActor, {
      fromSiteId: input.fromSiteId,
      toSiteId: outlet.id,
      vehicle: input.vehicle ?? "Ageing Markdown Transfer",
      lines: input.lines.map((line) => ({
        skuId: line.skuId,
        quantity: line.quantity,
      })),
    });

    return {
      transfer,
      outletSite: { id: outlet.id, code: outlet.code ?? outlet.name, name: outlet.name },
    };
  }
}
