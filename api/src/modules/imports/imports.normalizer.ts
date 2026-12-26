import readXlsxFile from "read-excel-file/node";
import { normalizeCanonicalSize } from "../catalogue/catalogue.service.js";

export type ImportRowOutcome = "LOADED_AS_IS" | "LOADED_WITH_CORRECTION" | "SKIPPED";

export interface NormalizedImportRow {
  rowNumber: number;
  rawStyleCode: string;
  normalizedStyleCode: string | null;
  description: string | null;
  rawColour: string | null;
  normalizedColour: string | null;
  rawSize: string | null;
  normalizedSize: string | null;
  season: string | null;
  supplier: string | null;
  mrp: number | null;
  receiptDate: Date | null;
  siteQuantities: Record<string, number>;
  outcome: ImportRowOutcome;
  reason: string | null;
  corrections: string[];
}

const SITE_COLUMNS = ["S1", "S2", "S3", "S4", "S5", "OUT", "GDN"] as const;

const COLOUR_SYNONYMS: Record<string, string> = {
  MRN: "Maroon",
  MEHROON: "Maroon",
  MARUN: "Maroon",
  MAROON: "Maroon",
  NVY: "Navy",
  NAVY: "Navy",
  "NAVY BLUE": "Navy",
  "NVY BLUE": "Navy",
  BLK: "Black",
  BLACK: "Black",
  WHT: "White",
  WHITE: "White",
  "OFF WHITE": "Off White",
  "OFF-WHITE": "Off White",
  OFFWHITE: "Off White",
  IVORY: "Ivory",
  CRM: "Cream",
  CREAM: "Cream",
  RED: "Red",
  PNK: "Pink",
  PINK: "Pink",
  PEACH: "Peach",
  PCH: "Peach",
  RANI: "Rani",
  MGT: "Magenta",
  MAGENTA: "Magenta",
  PISTA: "Pista",
  RAMA: "Rama",
  FIROZI: "Firozi",
  FEROZI: "Firozi",
  MST: "Mustard",
  MSTRD: "Mustard",
  MUSTARD: "Mustard",
  YLW: "Yellow",
  YELLOW: "Yellow",
  HALDI: "Haldi",
  GRN: "Green",
  GREEN: "Green",
  MINT: "Mint",
  BLU: "Blue",
  BLUE: "Blue",
  TEAL: "Teal",
  SKY: "Sky Blue",
  "SKY BLUE": "Sky Blue",
  BEIGE: "Beige",
  BGE: "Beige",
  GRY: "Grey",
  GREY: "Grey",
  GRAY: "Grey",
  WINE: "Wine",
  BRN: "Brown",
  BROWN: "Brown",
  GOLD: "Gold",
  SLV: "Silver",
  SILVER: "Silver",
  PURPLE: "Purple",
  LAVENDER: "Lavender",
  ORANGE: "Orange",
  RUST: "Rust",
  PEACOCK: "Peacock",
  MEHANDI: "Mehandi",
  MEHNDI: "Mehandi",
};

const KNOWN_TRAILING_SIZE_SUFFIXES = new Set([
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "2XL",
  "3XL",
  "XS",
  "FREE",
  "F/S",
  "FS",
]);

function normalizeHeader(header: string): string {
  return header.trim().toUpperCase().replace(/[\s]+/g, "_");
}

function getField(record: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (alias in record && record[alias] !== undefined && record[alias] !== "") {
      return record[alias];
    }
  }
  return undefined;
}

function cleanStyleCode(raw: string): {
  styleCode: string;
  extractedSize?: string;
  corrected: boolean;
} {
  let cleaned = raw.trim().replace(/\s+/g, "-").replace(/--+/g, "-").toUpperCase();
  let corrected = cleaned !== raw.trim();
  let extractedSize: string | undefined;

  const parts = cleaned.split("-");
  if (parts.length >= 3) {
    const last = parts[parts.length - 1];
    if (last && KNOWN_TRAILING_SIZE_SUFFIXES.has(last)) {
      extractedSize = last;
      cleaned = parts.slice(0, -1).join("-");
      corrected = true;
    }
  }

  return { styleCode: cleaned, extractedSize, corrected };
}

function cleanColour(raw: unknown): {
  colour: string | null;
  corrected: boolean;
  error?: string;
} {
  if (raw === null || raw === undefined) {
    return { colour: null, corrected: false, error: "Blank or missing colour" };
  }
  const trimmed = String(raw).trim().replace(/\s+/g, " ");
  if (!trimmed || trimmed === "-" || trimmed.toUpperCase() === "N/A" || trimmed.toUpperCase() === "NA") {
    return { colour: null, corrected: false, error: "Blank or missing colour" };
  }

  const upper = trimmed.toUpperCase();
  const mapped = COLOUR_SYNONYMS[upper];
  if (mapped) {
    return {
      colour: mapped,
      corrected: mapped !== trimmed,
    };
  }

  const titleCase = trimmed
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");

  return {
    colour: titleCase,
    corrected: titleCase !== trimmed,
  };
}

function cleanMrp(raw: unknown): {
  mrp: number | null;
  corrected: boolean;
  error?: string;
} {
  if (raw === null || raw === undefined || String(raw).trim() === "") {
    return { mrp: null, corrected: false, error: "Missing MRP" };
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const rounded = Math.round(raw);
    if (rounded <= 0) {
      return { mrp: null, corrected: false, error: `Invalid non-positive MRP: ${raw}` };
    }
    return { mrp: rounded, corrected: rounded !== raw };
  }

  const str = String(raw).trim();
  const withoutCurrency = str.replace(/^(?:rs\.?|inr|₹)\s*/i, "");
  const digits = withoutCurrency.replace(/\/-$/, "").replace(/[^0-9.]/g, "");
  const parsed = Number(digits);
  if (!digits || !Number.isFinite(parsed) || parsed <= 0) {
    return { mrp: null, corrected: false, error: `Invalid MRP value: ${str}` };
  }
  const rounded = Math.round(parsed);
  return {
    mrp: rounded,
    corrected: String(rounded) !== str,
  };
}

function cleanReceiptDate(raw: unknown): {
  date: Date | null;
  corrected: boolean;
  error?: string;
} {
  if (raw === null || raw === undefined || String(raw).trim() === "") {
    return { date: null, corrected: false };
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return { date: raw, corrected: false };
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Excel serial date number (epoch 1899-12-30)
    const ms = Math.round((raw - 25569) * 86400 * 1000);
    const parsed = new Date(ms);
    if (Number.isNaN(parsed.getTime())) {
      return { date: null, corrected: false, error: `Invalid Excel date: ${raw}` };
    }
    return { date: parsed, corrected: true };
  }

  const str = String(raw).trim();
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(str);
  if (isoMatch) {
    const d = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])));
    return Number.isNaN(d.getTime())
      ? { date: null, corrected: false, error: `Invalid date: ${str}` }
      : { date: d, corrected: false };
  }

  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/.exec(str);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year < 100) {
      year += 2000;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return { date: null, corrected: false, error: `Invalid dd-mm-yy date: ${str}` };
    }
    const d = new Date(Date.UTC(year, month - 1, day));
    if (Number.isNaN(d.getTime())) {
      return { date: null, corrected: false, error: `Invalid date: ${str}` };
    }
    return { date: d, corrected: true };
  }

  const fallback = new Date(str);
  if (Number.isNaN(fallback.getTime())) {
    return { date: null, corrected: false, error: `Unrecognized receipt date: ${str}` };
  }
  return { date: fallback, corrected: true };
}

export function normalizeImportRows(
  rawRecords: Array<Record<string, unknown>>,
): NormalizedImportRow[] {
  return rawRecords.map((raw, idx) => {
    const rowNumber = idx + 1;
    const upperRecord: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      upperRecord[normalizeHeader(key)] = value;
    }

    const rawStyleVal = getField(upperRecord, ["STYLE_CD", "STYLE_CODE", "STYLE"]);
    const rawStyleCode = rawStyleVal !== undefined ? String(rawStyleVal).trim() : "";
    const descriptionVal = getField(upperRecord, ["DESC", "DESCRIPTION", "STYLE_NAME", "NAME"]);
    const description = descriptionVal !== undefined ? String(descriptionVal).trim() : null;
    const rawColourVal = getField(upperRecord, ["CLR", "COLOUR", "COLOR"]);
    const rawColour = rawColourVal !== undefined ? String(rawColourVal).trim() : null;
    const rawSizeVal = getField(upperRecord, ["SZ", "SIZE"]);
    const rawSize = rawSizeVal !== undefined ? String(rawSizeVal).trim() : null;
    const seasonVal = getField(upperRecord, ["SEASON"]);
    const season = seasonVal !== undefined && String(seasonVal).trim()
      ? String(seasonVal).trim()
      : null;
    const supplierVal = getField(upperRecord, ["SUPP", "SUPPLIER"]);
    const supplier = supplierVal !== undefined && String(supplierVal).trim()
      ? String(supplierVal).trim()
      : null;
    const mrpVal = getField(upperRecord, ["MRP", "PRICE"]);
    const rcptVal = getField(upperRecord, ["RCPT_DT", "RECEIPT_DATE", "FIRST_RECEIPT_AT"]);

    const corrections: string[] = [];

    if (!rawStyleCode) {
      return {
        rowNumber,
        rawStyleCode: "",
        normalizedStyleCode: null,
        description,
        rawColour,
        normalizedColour: null,
        rawSize,
        normalizedSize: null,
        season,
        supplier,
        mrp: null,
        receiptDate: null,
        siteQuantities: {},
        outcome: "SKIPPED",
        reason: "Missing STYLE_CD",
        corrections,
      };
    }

    const styleClean = cleanStyleCode(rawStyleCode);
    if (styleClean.corrected) {
      corrections.push(`STYLE_CD: ${rawStyleCode} -> ${styleClean.styleCode}`);
    }

    const colourClean = cleanColour(rawColourVal);
    if (colourClean.error || !colourClean.colour) {
      return {
        rowNumber,
        rawStyleCode,
        normalizedStyleCode: styleClean.styleCode,
        description,
        rawColour,
        normalizedColour: null,
        rawSize,
        normalizedSize: null,
        season,
        supplier,
        mrp: null,
        receiptDate: null,
        siteQuantities: {},
        outcome: "SKIPPED",
        reason: colourClean.error ?? "Invalid colour",
        corrections,
      };
    }
    if (colourClean.corrected && rawColour) {
      corrections.push(`CLR: ${rawColour} -> ${colourClean.colour}`);
    }

    const effectiveRawSize = rawSize || styleClean.extractedSize || "";
    const normalizedSize = effectiveRawSize ? normalizeCanonicalSize(effectiveRawSize) : "";
    if (!normalizedSize) {
      return {
        rowNumber,
        rawStyleCode,
        normalizedStyleCode: styleClean.styleCode,
        description,
        rawColour,
        normalizedColour: colourClean.colour,
        rawSize,
        normalizedSize: null,
        season,
        supplier,
        mrp: null,
        receiptDate: null,
        siteQuantities: {},
        outcome: "SKIPPED",
        reason: "Missing SZ (size)",
        corrections,
      };
    }
    if (effectiveRawSize && normalizedSize !== effectiveRawSize) {
      corrections.push(`SZ: ${effectiveRawSize} -> ${normalizedSize}`);
    }

    const mrpClean = cleanMrp(mrpVal);
    if (mrpClean.error || mrpClean.mrp === null) {
      return {
        rowNumber,
        rawStyleCode,
        normalizedStyleCode: styleClean.styleCode,
        description,
        rawColour,
        normalizedColour: colourClean.colour,
        rawSize,
        normalizedSize,
        season,
        supplier,
        mrp: null,
        receiptDate: null,
        siteQuantities: {},
        outcome: "SKIPPED",
        reason: mrpClean.error ?? "Invalid MRP",
        corrections,
      };
    }
    if (mrpClean.corrected) {
      corrections.push(`MRP: ${String(mrpVal)} -> ${mrpClean.mrp}`);
    }

    const dateClean = cleanReceiptDate(rcptVal);
    if (dateClean.error) {
      return {
        rowNumber,
        rawStyleCode,
        normalizedStyleCode: styleClean.styleCode,
        description,
        rawColour,
        normalizedColour: colourClean.colour,
        rawSize,
        normalizedSize,
        season,
        supplier,
        mrp: mrpClean.mrp,
        receiptDate: null,
        siteQuantities: {},
        outcome: "SKIPPED",
        reason: dateClean.error,
        corrections,
      };
    }
    if (dateClean.corrected && rcptVal !== undefined) {
      corrections.push(
        `RCPT_DT: ${String(rcptVal)} -> ${dateClean.date?.toISOString().slice(0, 10) ?? ""}`,
      );
    }

    const siteQuantities: Record<string, number> = {};
    for (const siteCode of SITE_COLUMNS) {
      const cell = upperRecord[siteCode];
      if (cell === undefined || cell === null || String(cell).trim() === "") {
        siteQuantities[siteCode] = 0;
        continue;
      }
      const parsed = Number(String(cell).trim());
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        return {
          rowNumber,
          rawStyleCode,
          normalizedStyleCode: styleClean.styleCode,
          description,
          rawColour,
          normalizedColour: colourClean.colour,
          rawSize,
          normalizedSize,
          season,
          supplier,
          mrp: mrpClean.mrp,
          receiptDate: dateClean.date,
          siteQuantities: {},
          outcome: "SKIPPED",
          reason: `Non-integer stock quantity in ${siteCode}: ${String(cell)}`,
          corrections,
        };
      }
      if (parsed < 0) {
        return {
          rowNumber,
          rawStyleCode,
          normalizedStyleCode: styleClean.styleCode,
          description,
          rawColour,
          normalizedColour: colourClean.colour,
          rawSize,
          normalizedSize,
          season,
          supplier,
          mrp: mrpClean.mrp,
          receiptDate: dateClean.date,
          siteQuantities: {},
          outcome: "SKIPPED",
          reason: `Negative stock quantity in ${siteCode}: ${parsed}`,
          corrections,
        };
      }
      siteQuantities[siteCode] = parsed;
    }

    return {
      rowNumber,
      rawStyleCode,
      normalizedStyleCode: styleClean.styleCode,
      description: description || styleClean.styleCode,
      rawColour,
      normalizedColour: colourClean.colour,
      rawSize,
      normalizedSize,
      season,
      supplier,
      mrp: mrpClean.mrp,
      receiptDate: dateClean.date,
      siteQuantities,
      outcome: corrections.length > 0 ? "LOADED_WITH_CORRECTION" : "LOADED_AS_IS",
      reason: null,
      corrections,
    };
  });
}

function parseCsvRows(text: string): Array<Record<string, unknown>> {
  const lines: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(cell);
      if (row.some((v) => v.length > 0)) {
        lines.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((v) => v.length > 0)) {
    lines.push(row);
  }

  if (lines.length < 2) {
    return [];
  }

  const headers = lines[0]!.map((h) => h.trim());
  return lines.slice(1).map((values) => {
    const record: Record<string, unknown> = {};
    for (let i = 0; i < headers.length; i += 1) {
      const header = headers[i];
      if (!header) continue;
      record[header] = values[i] ?? "";
    }
    return record;
  });
}

export async function parseSpreadsheetBuffer(buffer: Buffer): Promise<Array<Record<string, unknown>>> {
  const isZipXlsx = buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (!isZipXlsx) {
    return parseCsvRows(buffer.toString("utf8"));
  }

  const rows = await readXlsxFile(buffer);
  if (rows.length < 2) {
    return [];
  }
  const headers = rows[0]!.map((cell) => (cell == null ? "" : String(cell).trim()));
  return rows.slice(1).map((values) => {
    const record: Record<string, unknown> = {};
    for (let i = 0; i < headers.length; i += 1) {
      const header = headers[i];
      if (!header) continue;
      const value = values[i];
      record[header] = value == null ? "" : value;
    }
    return record;
  });
}
