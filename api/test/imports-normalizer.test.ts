import writeXlsxFile from "write-excel-file/node";
import { describe, expect, it } from "vitest";
import {
  normalizeImportRows,
  parseSpreadsheetBuffer,
} from "../src/modules/imports/imports.normalizer.js";

describe("imports normalizer (Kashvi stock dump rules)", () => {
  it("normalizes messy style codes, colours, sizes, MRPs, dd-mm-yy dates and rejects bad rows", () => {
    const rows = normalizeImportRows([
      {
        STYLE_CD: "KR-1042",
        DESC: "Anarkali Kurti",
        CLR: "Maroon",
        SZ: "M",
        SEASON: "AW26",
        MRP: 2499,
        S1: 3,
        GDN: 10,
        SUPP: "Jaipur Loom",
        RCPT_DT: "2026-08-10",
      },
      {
        STYLE_CD: "KR-1088-2XL",
        DESC: "Straight Kurti",
        CLR: "Mehroon",
        SZ: "2XL",
        SEASON: "SS26",
        MRP: "1299/-",
        S1: 2,
        OUT: 1,
        SUPP: "Indore Prints",
        RCPT_DT: "14-11-26",
      },
      {
        STYLE_CD: "DUP-301",
        DESC: "Dupatta",
        CLR: "MRN",
        SZ: "Free Size",
        SEASON: "AW26",
        MRP: "Rs. 799",
        S2: 5,
        RCPT_DT: "18/11/2026",
      },
      {
        STYLE_CD: "TOP-505",
        DESC: "Tunic",
        CLR: "Navy",
        SZ: "40",
        SEASON: "SS26",
        MRP: 1599,
        S3: 4,
      },
      {
        STYLE_CD: "BAD-BLK-CLR",
        DESC: "No Colour Row",
        CLR: "",
        SZ: "L",
        MRP: 999,
        S1: 2,
      },
      {
        STYLE_CD: "BAD-NEG-STK",
        DESC: "Negative Stock Row",
        CLR: "Black",
        SZ: "L",
        MRP: 999,
        GDN: -1,
      },
    ]);

    expect(rows[0]?.outcome).toBe("LOADED_AS_IS");
    expect(rows[0]?.siteQuantities.GDN).toBe(10);

    expect(rows[1]?.outcome).toBe("LOADED_WITH_CORRECTION");
    expect(rows[1]?.normalizedStyleCode).toBe("KR-1088");
    expect(rows[1]?.normalizedColour).toBe("Maroon");
    expect(rows[1]?.normalizedSize).toBe("XXL");
    expect(rows[1]?.mrp).toBe(1299);
    expect(rows[1]?.receiptDate?.toISOString().slice(0, 10)).toBe("2026-11-14");

    expect(rows[2]?.outcome).toBe("LOADED_WITH_CORRECTION");
    expect(rows[2]?.normalizedColour).toBe("Maroon");
    expect(rows[2]?.normalizedSize).toBe("Free");
    expect(rows[2]?.mrp).toBe(799);

    // Numeric size 40 stays distinct ("40", not converted to L/XL)
    expect(rows[3]?.outcome).toBe("LOADED_AS_IS");
    expect(rows[3]?.normalizedSize).toBe("40");

    // Blank colour skipped
    expect(rows[4]?.outcome).toBe("SKIPPED");
    expect(rows[4]?.reason).toMatch(/colour/i);

    // Negative stock skipped
    expect(rows[5]?.outcome).toBe("SKIPPED");
    expect(rows[5]?.reason).toMatch(/Negative stock/i);
  });

  it("parses xlsx workbooks into normalized rows", async () => {
    const xlsxFile = await writeXlsxFile([
      [
        { value: "STYLE_CD" },
        { value: "DESC" },
        { value: "CLR" },
        { value: "SZ" },
        { value: "MRP" },
        { value: "GDN" },
      ],
      [
        { value: "KR-2001" },
        { value: "Gown" },
        { value: "NVY" },
        { value: "F/S" },
        { value: "3499/-" },
        { value: 6 },
      ],
    ]);
    const buffer = await xlsxFile.toBuffer();

    const parsed = await parseSpreadsheetBuffer(buffer);
    const normalized = normalizeImportRows(parsed);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]?.normalizedColour).toBe("Navy");
    expect(normalized[0]?.normalizedSize).toBe("Free");
    expect(normalized[0]?.mrp).toBe(3499);
  });
});
