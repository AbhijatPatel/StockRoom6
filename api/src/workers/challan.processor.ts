import type {
  ChallanJobData,
  IChallanArtifactStore,
  IChallanPdfGenerator,
} from "../modules/transfers/challan.contracts.js";
import type { IChallanJobProcessor } from "./challan.worker.js";

export class ChallanPdfJobProcessor implements IChallanJobProcessor {
  constructor(
    private readonly challanService: IChallanPdfGenerator,
    private readonly artifacts: IChallanArtifactStore,
  ) {}

  async generateAndStore(data: ChallanJobData): Promise<void> {
    const { pdf } = await this.challanService.generate(data.companyId, data.transferId);
    await this.artifacts.save(data.companyId, data.transferId, pdf);
  }
}
