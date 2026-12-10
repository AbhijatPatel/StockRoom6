import { describe, expect, it, vi } from "vitest";
import {
  buildChallanRows,
  type ChallanLineSource,
} from "../src/modules/transfers/challan.model.js";
import { renderTransferChallan } from "../src/modules/transfers/challan.pdf.js";
import { ChallanPdfJobProcessor } from "../src/modules/transfers/challan.processor.js";
import type {
  ChallanJobData,
  IChallanArtifactStore,
} from "../src/modules/transfers/challan.contracts.js";

describe("transfer challan rows", () => {
  it("calculates per-size, dispatched, and received totals and preserves set ratio", () => {
    const ratio = { S: 1, M: 2, L: 2, XL: 2, XXL: 1 };
    const setSnapshot = {
      setBatchId: "00000000-0000-4000-8000-000000000004",
      setDefinitionId: "00000000-0000-4000-8000-000000000001",
      setCode: "RATIO-8",
      setCount: 1,
      colourCode: "NAVY",
      sizeRatio: ratio,
    };
    const lines: ChallanLineSource[] = [
      { styleId: "style-1", styleCode: "K-104", colourCode: "NAVY", sizeCode: "S", quantityDispatched: 1, quantityReceived: 1, setSnapshot },
      { styleId: "style-1", styleCode: "K-104", colourCode: "NAVY", sizeCode: "M", quantityDispatched: 2, quantityReceived: 2, setSnapshot },
      { styleId: "style-1", styleCode: "K-104", colourCode: "NAVY", sizeCode: "L", quantityDispatched: 2, quantityReceived: 1, setSnapshot },
      { styleId: "style-1", styleCode: "K-104", colourCode: "NAVY", sizeCode: "XL", quantityDispatched: 2, quantityReceived: 2, setSnapshot },
      { styleId: "style-1", styleCode: "K-104", colourCode: "NAVY", sizeCode: "XXL", quantityDispatched: 1, quantityReceived: 0, setSnapshot },
      { styleId: "style-1", styleCode: "K-104", colourCode: "NAVY", sizeCode: "S", quantityDispatched: 2, quantityReceived: 2, setSnapshot: null },
    ];

    const [row] = buildChallanRows(lines);

    expect(row).toMatchObject({
      style: "K-104",
      colourCode: "NAVY",
      dispatchedBySize: { S: 3, M: 2, L: 2, XL: 2, XXL: 1 },
      dispatchedTotal: 10,
      receivedTotal: 8,
      setRatios: [{ setCode: "RATIO-8", setCount: 1, ratioLabel: "S1 M2 L2 XL2 XXL1" }],
    });
  });

  it("keeps received totals blank until the transfer is received", () => {
    const rows = buildChallanRows([
      {
        styleId: "style-2",
        styleCode: "K-205",
        colourCode: "BLACK",
        sizeCode: "M",
        quantityDispatched: 2,
        quantityReceived: null,
        setSnapshot: null,
      },
    ]);

    expect(rows[0].receivedTotal).toBeNull();
    expect(rows[0].receivedBySize.M).toBeNull();
  });

  it("does not print an incomplete dispatch as a complete set", () => {
    expect(() =>
      buildChallanRows([
        {
          styleId: "style-4",
          styleCode: "K-407",
          colourCode: "RED",
          sizeCode: "S",
          quantityDispatched: 1,
          quantityReceived: null,
          setSnapshot: {
            setBatchId: "00000000-0000-4000-8000-000000000004",
            setDefinitionId: "00000000-0000-4000-8000-000000000001",
            setCode: "RATIO-8",
            setCount: 1,
            colourCode: "RED",
            sizeRatio: { S: 1, M: 2, L: 2, XL: 2, XXL: 1 },
          },
        },
      ]),
    ).toThrow("Set batch does not contain its complete size ratio.");
  });

  it("renders a printable A4 PDF with a Code128 challan number", async () => {
    const [row] = buildChallanRows([
      {
        styleId: "style-3",
        styleCode: "K-306",
        colourCode: "GREEN",
        sizeCode: "S",
        quantityDispatched: 1,
        quantityReceived: null,
        setSnapshot: null,
      },
    ]);

    const pdf = await renderTransferChallan({
      challanNumber: "TR-00000000-0000-4000-8000-000000000001",
      dispatchedAt: new Date("2026-12-09T12:00:00.000Z"),
      fromSite: "Indore Store 1",
      toSite: "Indore Store 2",
      vehicle: "MP-09-AB-1234",
      rows: [row],
    });

    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("stores generated PDF output from the background job", async () => {
    const data: ChallanJobData = {
      companyId: "00000000-0000-4000-8000-000000000001",
      transferId: "00000000-0000-4000-8000-000000000002",
      requestedByUserId: "00000000-0000-4000-8000-000000000003",
    };
    const pdf = Buffer.from("%PDF-test");
    const generator = {
      generate: vi.fn(async () => ({ challanNumber: "TR-1", pdf })),
    };
    const artifacts: IChallanArtifactStore = {
      save: vi.fn(async () => undefined),
      read: vi.fn(async () => null),
    };
    const processor = new ChallanPdfJobProcessor(generator, artifacts);

    await processor.generateAndStore(data);

    expect(generator.generate).toHaveBeenCalledWith(data.companyId, data.transferId);
    expect(artifacts.save).toHaveBeenCalledWith(data.companyId, data.transferId, pdf);
  });
});
