import { z } from "zod";

export const challanSizeColumns = ["S", "M", "L", "XL", "XXL"] as const;

const setSnapshotSchema = z.object({
  setBatchId: z.string().uuid(),
  setDefinitionId: z.string().uuid(),
  setCode: z.string().min(1),
  setCount: z.number().int().positive(),
  colourCode: z.string().min(1),
  sizeRatio: z.record(z.string(), z.number().int().positive()),
});

export interface ChallanLineSource {
  styleId: string;
  styleCode?: string;
  colourCode: string;
  sizeCode: string;
  quantityDispatched: number;
  quantityReceived: number | null;
  setSnapshot: unknown;
}

interface ChallanSetRatio {
  setDefinitionId: string;
  setCode: string;
  setCount: number;
  ratioLabel: string;
}

export interface ChallanRow {
  style: string;
  colourCode: string;
  dispatchedBySize: Record<(typeof challanSizeColumns)[number], number>;
  dispatchedTotal: number;
  receivedBySize: Record<(typeof challanSizeColumns)[number], number | null>;
  receivedTotal: number | null;
  setRatios: ChallanSetRatio[];
}

interface MutableChallanRow
  extends Omit<ChallanRow, "receivedBySize" | "receivedTotal" | "setRatios"> {
  receivedBySizeTotals: Record<(typeof challanSizeColumns)[number], number>;
  receivedUnknownSizes: Set<(typeof challanSizeColumns)[number]>;
  hasUnreceivedLines: boolean;
  setRatioByKey: Map<string, ChallanSetRatio>;
  seenSetBatches: Set<string>;
}

interface SetBatchState {
  styleId: string;
  colourCode: string;
  setCode: string;
  setCount: number;
  sizeRatio: Record<string, number>;
  dispatchedBySize: Record<(typeof challanSizeColumns)[number], number>;
}

function formatRatio(ratio: Record<string, number>): string {
  if (
    Object.keys(ratio).length !== challanSizeColumns.length ||
    challanSizeColumns.some((sizeCode) => !(sizeCode in ratio))
  ) {
    throw new RangeError("Set ratio must include S, M, L, XL, and XXL.");
  }
  return [...challanSizeColumns]
    .map((sizeCode) => `${sizeCode}${ratio[sizeCode]}`)
    .join(" ");
}

export function buildChallanRows(lines: ChallanLineSource[]): ChallanRow[] {
  const rows = new Map<string, MutableChallanRow>();
  const setBatches = new Map<string, SetBatchState>();

  for (const line of lines) {
    if (!challanSizeColumns.includes(line.sizeCode as (typeof challanSizeColumns)[number])) {
      throw new RangeError(`Unsupported challan size: ${line.sizeCode}`);
    }
    if (
      !Number.isSafeInteger(line.quantityDispatched) ||
      line.quantityDispatched <= 0 ||
      (line.quantityReceived !== null &&
        (!Number.isSafeInteger(line.quantityReceived) ||
          line.quantityReceived < 0 ||
          line.quantityReceived > line.quantityDispatched))
    ) {
      throw new RangeError("Challan line quantities are invalid.");
    }

    const key = `${line.styleId}\u0000${line.colourCode}`;
    let row = rows.get(key);
    if (row === undefined) {
      const newRow: MutableChallanRow = {
        style: line.styleCode?.trim() || line.styleId,
        colourCode: line.colourCode,
        dispatchedBySize: { S: 0, M: 0, L: 0, XL: 0, XXL: 0 },
        dispatchedTotal: 0,
        receivedBySizeTotals: { S: 0, M: 0, L: 0, XL: 0, XXL: 0 },
        receivedUnknownSizes: new Set(),
        hasUnreceivedLines: false,
        setRatioByKey: new Map(),
        seenSetBatches: new Set(),
      };
      row = newRow;
      rows.set(key, row);
    }

    const sizeCode = line.sizeCode as (typeof challanSizeColumns)[number];
    row.dispatchedBySize[sizeCode] += line.quantityDispatched;
    row.dispatchedTotal += line.quantityDispatched;
    if (line.quantityReceived === null) {
      row.hasUnreceivedLines = true;
      row.receivedUnknownSizes.add(sizeCode);
    } else {
      row.receivedBySizeTotals[sizeCode] += line.quantityReceived;
    }

    if (line.setSnapshot != null) {
      const snapshot = setSnapshotSchema.parse(line.setSnapshot);
      if (snapshot.colourCode !== line.colourCode) {
        throw new RangeError("Set snapshot colour does not match the transfer line.");
      }
      const ratioLabel = formatRatio(snapshot.sizeRatio);
      let setBatch = setBatches.get(snapshot.setBatchId);
      if (!setBatch) {
        setBatch = {
          styleId: line.styleId,
          colourCode: line.colourCode,
          setCode: snapshot.setCode,
          setCount: snapshot.setCount,
          sizeRatio: snapshot.sizeRatio,
          dispatchedBySize: { S: 0, M: 0, L: 0, XL: 0, XXL: 0 },
        };
        setBatches.set(snapshot.setBatchId, setBatch);
      }
      if (
        setBatch.styleId !== line.styleId ||
        setBatch.colourCode !== line.colourCode ||
        setBatch.setCode !== snapshot.setCode ||
        setBatch.setCount !== snapshot.setCount
      ) {
        throw new RangeError("Set snapshot does not match every line in its set batch.");
      }
      setBatch.dispatchedBySize[sizeCode] += line.quantityDispatched;
      if (!row.seenSetBatches.has(snapshot.setBatchId)) {
        row.seenSetBatches.add(snapshot.setBatchId);
        const setKey = `${snapshot.setDefinitionId}:${snapshot.colourCode}:${ratioLabel}`;
        const existingSet = row.setRatioByKey.get(setKey);
        row.setRatioByKey.set(setKey, {
          setDefinitionId: snapshot.setDefinitionId,
          setCode: snapshot.setCode,
          setCount: (existingSet?.setCount ?? 0) + snapshot.setCount,
          ratioLabel,
        });
      }
    }
  }

  for (const setBatch of setBatches.values()) {
    if (
      challanSizeColumns.some(
        (sizeCode) =>
          setBatch.dispatchedBySize[sizeCode] !==
          setBatch.sizeRatio[sizeCode] * setBatch.setCount,
      )
    ) {
      throw new RangeError("Set batch does not contain its complete size ratio.");
    }
  }

  return [...rows.values()]
    .sort((left, right) =>
      `${left.style}\u0000${left.colourCode}`.localeCompare(
        `${right.style}\u0000${right.colourCode}`,
      ),
    )
    .map((row) => {
      const receivedBySize: ChallanRow["receivedBySize"] = {
        S: row.receivedUnknownSizes.has("S") ? null : row.receivedBySizeTotals.S,
        M: row.receivedUnknownSizes.has("M") ? null : row.receivedBySizeTotals.M,
        L: row.receivedUnknownSizes.has("L") ? null : row.receivedBySizeTotals.L,
        XL: row.receivedUnknownSizes.has("XL") ? null : row.receivedBySizeTotals.XL,
        XXL: row.receivedUnknownSizes.has("XXL") ? null : row.receivedBySizeTotals.XXL,
      };
      const receivedTotal = row.hasUnreceivedLines
        ? null
        : challanSizeColumns.reduce(
            (total, sizeCode) => total + row.receivedBySizeTotals[sizeCode],
            0,
          );
      return {
        style: row.style,
        colourCode: row.colourCode,
        dispatchedBySize: row.dispatchedBySize,
        dispatchedTotal: row.dispatchedTotal,
        receivedBySize,
        receivedTotal,
        setRatios: [...row.setRatioByKey.values()].sort((left, right) =>
          left.setCode.localeCompare(right.setCode),
        ),
      };
    });
}
