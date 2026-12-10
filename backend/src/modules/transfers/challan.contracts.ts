import type { Buffer } from "node:buffer";

export interface ChallanJobData {
  companyId: string;
  transferId: string;
  requestedByUserId: string;
}

export interface ChallanJobStatus {
  id: string;
  data: ChallanJobData;
  state: string;
  failedReason?: string;
}

export interface IChallanJobQueue {
  enqueue(data: ChallanJobData): Promise<string>;
  getStatus(jobId: string): Promise<ChallanJobStatus | null>;
  close(): Promise<void>;
}

export interface IChallanArtifactStore {
  save(companyId: string, transferId: string, pdf: Buffer): Promise<void>;
  read(companyId: string, transferId: string): Promise<Buffer | null>;
}

export interface ITransferSiteDirectory {
  getSiteLabel(companyId: string, siteId: string): Promise<string>;
}

export interface IChallanPdfGenerator {
  generate(companyId: string, transferId: string): Promise<{
    challanNumber: string;
    pdf: Buffer;
  }>;
}

export interface ChallanApiDependencies {
  jobs: IChallanJobQueue;
  artifacts: IChallanArtifactStore;
}
