import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "../../middleware/errors.js";
import { requireRole } from "../auth/auth.service.js";
import { LedgerService } from "../ledger/ledger.service.js";
import type { IStockEventPublisher } from "../ledger/stock-events.js";
import type { AuthContext } from "../transfers/contracts.js";
import {
  normalizeImportRows,
  parseSpreadsheetBuffer,
  type NormalizedImportRow,
} from "./imports.normalizer.js";

export interface EnqueueImportPayload {
  fileName: string;
  contentBase64?: string;
  csvText?: string;
  rows?: Array<Record<string, unknown>>;
}

export interface IImportJobQueue {
  enqueue(job: { importJobId: string; companyId: string; payloadBase64: string }): Promise<void>;
  close(): Promise<void>;
}

export class ImportsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly stockEventPublisher?: IStockEventPublisher,
  ) {}

  async listImports(actor: AuthContext) {
    return this.prisma.importJob.findMany({
      where: { companyId: actor.companyId },
      orderBy: [{ createdAt: "desc" }],
      take: 30,
    });
  }

  async getImportReport(actor: AuthContext, jobId: string) {
    const job = await this.prisma.importJob.findFirst({
      where: { id: jobId, companyId: actor.companyId },
      include: {
        rows: {
          orderBy: [{ rowNumber: "asc" }],
        },
      },
    });
    if (!job) {
      throw new AppError(404, "NOT_FOUND", "Import job not found.");
    }
    return job;
  }

  async createImportJob(
    actor: AuthContext,
    payload: EnqueueImportPayload,
    queue?: IImportJobQueue,
  ) {
    requireRole(
      actor,
      ["administrator", "godown_in_charge", "merchandiser"],
      "Importing stock files requires administrator, godown in-charge, or merchandiser permissions.",
    );

    const rawRecords = await this.decodeRecords(payload);
    const serialized = JSON.stringify(rawRecords);
    const fileHash = createHash("sha256").update(serialized).digest("hex");

    const job = await this.prisma.importJob.create({
      data: {
        companyId: actor.companyId,
        fileName: payload.fileName.trim(),
        fileHash,
        status: "QUEUED",
        createdByUserId: actor.userId,
      },
    });

    const payloadBase64 = Buffer.from(serialized, "utf8").toString("base64");
    if (queue) {
      await queue.enqueue({
        importJobId: job.id,
        companyId: actor.companyId,
        payloadBase64,
      });
      return this.prisma.importJob.findUniqueOrThrow({ where: { id: job.id } });
    }

    return this.processImportJob({
      importJobId: job.id,
      companyId: actor.companyId,
      payloadBase64,
      actorUserId: actor.userId,
    });
  }

  async processImportJob(params: {
    importJobId: string;
    companyId: string;
    payloadBase64: string;
    actorUserId?: string;
  }) {
    const job = await this.prisma.importJob.findFirst({
      where: { id: params.importJobId, companyId: params.companyId },
    });
    if (!job) {
      throw new AppError(404, "NOT_FOUND", "Import job not found.");
    }
    if (job.status === "COMPLETED") {
      return this.prisma.importJob.findUniqueOrThrow({
        where: { id: job.id },
        include: { rows: { orderBy: [{ rowNumber: "asc" }] } },
      });
    }

    const existingCompleted = await this.prisma.importJob.findFirst({
      where: {
        companyId: params.companyId,
        fileHash: job.fileHash,
        status: "COMPLETED",
        id: { not: job.id },
      },
      include: {
        rows: { orderBy: [{ rowNumber: "asc" }] },
      },
    });

    const rawRecords = JSON.parse(
      Buffer.from(params.payloadBase64, "base64").toString("utf8"),
    ) as Array<Record<string, unknown>>;
    const normalized = normalizeImportRows(rawRecords);

    if (existingCompleted) {
      // Idempotent duplicate load: copy row report & skip creating duplicate opening movements.
      await this.prisma.$transaction(async (tx) => {
        await tx.importRowResult.deleteMany({
          where: { companyId: params.companyId, importJobId: job.id },
        });
        if (normalized.length > 0) {
          await tx.importRowResult.createMany({
            data: normalized.map((row) => ({
              companyId: params.companyId,
              importJobId: job.id,
              rowNumber: row.rowNumber,
              rawStyleCode: row.rawStyleCode || "(blank)",
              normalizedStyleCode: row.normalizedStyleCode,
              rawColour: row.rawColour,
              normalizedColour: row.normalizedColour,
              rawSize: row.rawSize,
              normalizedSize: row.normalizedSize,
              outcome: row.outcome,
              reason: row.reason ?? "Duplicate import file: idempotent no-op",
              correctionsApplied:
                row.corrections.length > 0
                  ? (row.corrections as Prisma.InputJsonValue)
                  : Prisma.JsonNull,
            })),
          });
        }
        await tx.importJob.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            duplicateOfJobId: existingCompleted.id,
            totalRows: normalized.length,
            loadedAsIsCount: existingCompleted.loadedAsIsCount,
            loadedCorrectedCount: existingCompleted.loadedCorrectedCount,
            skippedCount: existingCompleted.skippedCount,
            completedAt: new Date(),
          },
        });
      });

      return this.prisma.importJob.findUniqueOrThrow({
        where: { id: job.id },
        include: { rows: { orderBy: [{ rowNumber: "asc" }] } },
      });
    }

    await this.prisma.importJob.update({
      where: { id: job.id },
      data: { status: "PROCESSING" },
    });

    const actorUserId = params.actorUserId ?? job.createdByUserId;
    const ledger = new LedgerService(this.prisma, this.stockEventPublisher);
    const committedMovements = [];

    try {
      const sites = await this.prisma.site.findMany({
        where: { companyId: params.companyId },
        select: { id: true, code: true },
      });
      const siteIdByCode = new Map(
        sites
          .filter((s): s is { id: string; code: string } => Boolean(s.code))
          .map((s) => [s.code.toUpperCase(), s.id]),
      );

      let loadedAsIsCount = 0;
      let loadedCorrectedCount = 0;
      let skippedCount = 0;

      const rowOutcomes: NormalizedImportRow[] = [];

      for (const row of normalized) {
        if (row.outcome === "SKIPPED") {
          skippedCount++;
          rowOutcomes.push(row);
          continue;
        }

        const missingSite = Object.entries(row.siteQuantities).find(
          ([siteCode, qty]) => qty > 0 && !siteIdByCode.has(siteCode.toUpperCase()),
        );
        if (missingSite) {
          skippedCount++;
          rowOutcomes.push({
            ...row,
            outcome: "SKIPPED",
            reason: `Site code ${missingSite[0]} not found in company`,
          });
          continue;
        }

        const rowMovements = await this.prisma.$transaction(async (tx) => {
          const styleCode = row.normalizedStyleCode!;
          const colour = row.normalizedColour!;
          const size = row.normalizedSize!;

          let style = await tx.style.findFirst({
            where: { companyId: params.companyId, code: styleCode },
          });
          if (!style) {
            style = await tx.style.create({
              data: {
                companyId: params.companyId,
                code: styleCode,
                name: row.description ?? styleCode,
                supplier: row.supplier,
                season: row.season,
                defaultMrp: row.mrp,
              },
            });
          } else {
            await tx.style.update({
              where: { id: style.id },
              data: {
                ...(row.supplier && !style.supplier ? { supplier: row.supplier } : {}),
                ...(row.season && !style.season ? { season: row.season } : {}),
                ...(row.mrp && !style.defaultMrp ? { defaultMrp: row.mrp } : {}),
              },
            });
          }

          let variant = await tx.itemVariant.findFirst({
            where: {
              companyId: params.companyId,
              styleId: style.id,
              colour,
              size,
            },
          });

          if (!variant) {
            const skuCode = `${styleCode}-${colour.toUpperCase().replace(/\s+/g, "")}-${size.toUpperCase()}`;
            const existingCode = await tx.itemVariant.findFirst({
              where: { companyId: params.companyId, code: skuCode },
            });
            const uniqueCode = existingCode
              ? `${skuCode}-${row.rowNumber}`
              : skuCode;

            variant = await tx.itemVariant.create({
              data: {
                companyId: params.companyId,
                styleId: style.id,
                code: uniqueCode,
                colour,
                size,
                mrp: row.mrp,
                firstReceiptAt: row.receiptDate,
              },
            });
          } else if (row.receiptDate) {
            if (!variant.firstReceiptAt || row.receiptDate < variant.firstReceiptAt) {
              await tx.itemVariant.update({
                where: { id: variant.id },
                data: { firstReceiptAt: row.receiptDate },
              });
            }
          }

          const createdMovements = [];
          for (const [siteCode, qty] of Object.entries(row.siteQuantities)) {
            if (qty <= 0) continue;
            const siteId = siteIdByCode.get(siteCode.toUpperCase());
            if (!siteId) continue;

            const deterministicReason = `import:${job.fileHash.slice(0, 12)}:${variant.id}:${siteId}`;
            const alreadyPosted = await tx.stockMovement.findFirst({
              where: {
                companyId: params.companyId,
                skuId: variant.id,
                siteId,
                type: "OPENING",
                reason: deterministicReason,
              },
            });
            if (alreadyPosted) {
              continue;
            }

            const movement = await ledger.openingMovement(tx, {
              companyId: params.companyId,
              skuId: variant.id,
              siteId,
              quantityDelta: qty,
              reason: deterministicReason,
              userId: actorUserId,
            });
            createdMovements.push(movement);
          }

          return createdMovements;
        });

        committedMovements.push(...rowMovements);
        if (row.outcome === "LOADED_WITH_CORRECTION") {
          loadedCorrectedCount++;
        } else {
          loadedAsIsCount++;
        }
        rowOutcomes.push(row);
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.importRowResult.deleteMany({
          where: { companyId: params.companyId, importJobId: job.id },
        });
        if (rowOutcomes.length > 0) {
          await tx.importRowResult.createMany({
            data: rowOutcomes.map((row) => ({
              companyId: params.companyId,
              importJobId: job.id,
              rowNumber: row.rowNumber,
              rawStyleCode: row.rawStyleCode || "(blank)",
              normalizedStyleCode: row.normalizedStyleCode,
              rawColour: row.rawColour,
              normalizedColour: row.normalizedColour,
              rawSize: row.rawSize,
              normalizedSize: row.normalizedSize,
              outcome: row.outcome,
              reason: row.reason,
              correctionsApplied:
                row.corrections.length > 0
                  ? (row.corrections as Prisma.InputJsonValue)
                  : Prisma.JsonNull,
            })),
          });
        }
        await tx.importJob.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            totalRows: rowOutcomes.length,
            loadedAsIsCount,
            loadedCorrectedCount,
            skippedCount,
            completedAt: new Date(),
          },
        });
      });

      for (const movement of committedMovements) {
        await ledger.publishCommittedMovement(movement);
      }

      return this.prisma.importJob.findUniqueOrThrow({
        where: { id: job.id },
        include: { rows: { orderBy: [{ rowNumber: "asc" }] } },
      });
    } catch (error) {
      await this.prisma.importJob.update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          errorMessage: error instanceof Error ? error.message.slice(0, 480) : "Import failed",
          completedAt: new Date(),
        },
      });
      throw error;
    }
  }

  private async decodeRecords(payload: EnqueueImportPayload): Promise<Array<Record<string, unknown>>> {
    if (payload.rows && payload.rows.length > 0) {
      return payload.rows;
    }
    if (payload.contentBase64) {
      const buffer = Buffer.from(payload.contentBase64, "base64");
      return parseSpreadsheetBuffer(buffer);
    }
    if (payload.csvText) {
      const buffer = Buffer.from(payload.csvText, "utf8");
      return parseSpreadsheetBuffer(buffer);
    }
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Provide rows, contentBase64 (.xlsx/.csv), or csvText.",
    );
  }
}
