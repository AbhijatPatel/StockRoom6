import { AppError } from "../../middleware/errors.js";
import type { TransferDependencies } from "./contracts.js";
import type {
  IChallanArtifactStore,
  IChallanPdfGenerator,
  ITransferSiteDirectory,
} from "./challan.contracts.js";
import { buildChallanRows } from "./challan.model.js";
import { renderTransferChallan } from "./challan.pdf.js";

export class ChallanService implements IChallanPdfGenerator {
  constructor(
    private readonly dependencies: TransferDependencies,
    private readonly siteDirectory: ITransferSiteDirectory,
  ) {}

  async generate(companyId: string, transferId: string): Promise<{
    challanNumber: string;
    pdf: Buffer;
  }> {
    let transfer = await this.dependencies.prisma.transfer.findFirst({
      where: { id: transferId, companyId },
      include: { lines: true },
    });
    if (!transfer) {
      throw new AppError(404, "NOT_FOUND", "Transfer not found.");
    }

    if (!transfer.challanNumber) {
      const generatedNumber = `TR-${transfer.id.toUpperCase()}`;
      await this.dependencies.prisma.transfer.updateMany({
        where: { id: transfer.id, companyId, challanNumber: null },
        data: { challanNumber: generatedNumber },
      });
      transfer = await this.dependencies.prisma.transfer.findFirst({
        where: { id: transfer.id, companyId },
        include: { lines: true },
      });
      if (!transfer?.challanNumber) {
        throw new AppError(
          409,
          "CHALLAN_NUMBER_NOT_AVAILABLE",
          "A unique challan number could not be assigned.",
        );
      }
    }

    const lineSources = await Promise.all(
      transfer.lines.map(async (line) => {
        const sku = await this.dependencies.catalog.findSku(companyId, line.skuId);
        if (!sku) {
          throw new AppError(
            422,
            "CHALLAN_SKU_METADATA_MISSING",
            `Catalog details are missing for SKU ${line.skuId}.`,
          );
        }
        return {
          styleId: sku.styleId,
          styleCode: sku.styleCode,
          colourCode: sku.colourCode,
          sizeCode: sku.sizeCode,
          quantityDispatched: line.quantityDispatched,
          quantityReceived: line.quantityReceived,
          setSnapshot: line.setSnapshot,
        };
      }),
    );
    const [fromSite, toSite] = await Promise.all([
      this.siteDirectory.getSiteLabel(companyId, transfer.fromSiteId),
      this.siteDirectory.getSiteLabel(companyId, transfer.toSiteId),
    ]);

    const pdf = await renderTransferChallan({
      challanNumber: transfer.challanNumber,
      dispatchedAt: transfer.dispatchedAt,
      fromSite,
      toSite,
      vehicle: transfer.vehicle,
      rows: buildChallanRows(lineSources),
    });
    return { challanNumber: transfer.challanNumber, pdf };
  }
}

export class InMemoryChallanArtifactStore implements IChallanArtifactStore {
  private readonly artifacts = new Map<string, Buffer>();

  async save(companyId: string, transferId: string, pdf: Buffer): Promise<void> {
    this.artifacts.set(this.key(companyId, transferId), Buffer.from(pdf));
  }

  async read(companyId: string, transferId: string): Promise<Buffer | null> {
    const pdf = this.artifacts.get(this.key(companyId, transferId));
    return pdf ? Buffer.from(pdf) : null;
  }

  private key(companyId: string, transferId: string): string {
    return `${companyId}:${transferId}`;
  }
}

export class DevelopmentSiteDirectory implements ITransferSiteDirectory {
  async getSiteLabel(_companyId: string, siteId: string): Promise<string> {
    return `Site ${siteId}`;
  }
}

