import { Buffer } from "node:buffer";
import PDFDocument from "pdfkit";
import bwipjs from "bwip-js";
import type { ChallanRow } from "./challan.model.js";
import { challanSizeColumns } from "./challan.model.js";

export interface TransferChallanDocument {
  challanNumber: string;
  dispatchedAt: Date;
  fromSite: string;
  toSite: string;
  vehicle: string | null;
  rows: ChallanRow[];
}

const pageMargin = 36;
const tableColumns = [
  { label: "Style", width: 100, align: "left" as const },
  { label: "Colour", width: 70, align: "left" as const },
  ...challanSizeColumns.map((label) => ({ label, width: 42, align: "center" as const })),
  { label: "Total", width: 55, align: "center" as const },
  { label: "Received", width: 70, align: "center" as const },
];

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(value);
}

export async function renderTransferChallan(
  challan: TransferChallanDocument,
): Promise<Buffer> {
  const barcode = await bwipjs.toBuffer({
    bcid: "code128",
    text: challan.challanNumber,
    scale: 2,
    height: 10,
    includetext: true,
  });
  const document = new PDFDocument({
    size: "A4",
    margin: pageMargin,
    compress: false,
    info: {
      Title: `Transfer challan ${challan.challanNumber}`,
      Subject: "StockRoom transfer challan",
    },
  });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("error", reject);
    document.on("end", () => resolve(Buffer.concat(chunks)));
  });
  const contentWidth = document.page.width - pageMargin * 2;
  let y = pageMargin;

  document.font("Helvetica-Bold").fontSize(18).text("STOCK TRANSFER CHALLAN", pageMargin, y);
  document.image(barcode, document.page.width - pageMargin - 190, y, {
    fit: [190, 48],
    align: "right",
  });
  y += 58;
  document.font("Helvetica").fontSize(9);
  document.text(`Challan: ${challan.challanNumber}`, pageMargin, y);
  document.text(`Date: ${formatDate(challan.dispatchedAt)}`, pageMargin + 210, y);
  y += 15;
  document.text(`From: ${challan.fromSite}`, pageMargin, y, { width: 250 });
  document.text(`To: ${challan.toSite}`, pageMargin + 260, y, { width: 250 });
  y += 15;
  document.text(`Vehicle: ${challan.vehicle || "—"}`, pageMargin, y);
  y += 25;

  const columnPositions: number[] = [];
  let columnX = pageMargin;
  for (const column of tableColumns) {
    columnPositions.push(columnX);
    columnX += column.width;
  }

  const drawTableHeader = () => {
    document.font("Helvetica-Bold").fontSize(8);
    tableColumns.forEach((column, index) => {
      document.text(column.label, columnPositions[index], y, {
        width: column.width,
        align: column.align,
      });
    });
    y += 14;
    document
      .moveTo(pageMargin, y)
      .lineTo(pageMargin + contentWidth, y)
      .lineWidth(0.7)
      .stroke();
    y += 5;
    document.font("Helvetica").fontSize(8);
  };
  drawTableHeader();

  for (const row of challan.rows) {
    const ratioText = row.setRatios
      .map(
        (set) =>
          `${set.setCount} ${set.setCode} set${set.setCount === 1 ? "" : "s"} (${set.ratioLabel})`,
      )
      .join("; ");
    const rowHeight = ratioText ? 28 : 16;
    if (y + rowHeight + 115 > document.page.height - pageMargin) {
      document.addPage({ size: "A4", margin: pageMargin });
      y = pageMargin;
      drawTableHeader();
    }

    const values: Array<string | number> = [
      row.style,
      row.colourCode,
      ...challanSizeColumns.map((sizeCode) => row.dispatchedBySize[sizeCode]),
      row.dispatchedTotal,
      row.receivedTotal === null ? "—" : row.receivedTotal,
    ];
    values.forEach((value, index) => {
      document.text(String(value), columnPositions[index], y, {
        width: tableColumns[index].width,
        align: tableColumns[index].align,
        lineBreak: false,
        ellipsis: true,
      });
    });
    y += 15;
    if (ratioText) {
      document
        .fontSize(7)
        .fillColor("#444444")
        .text(`Sets: ${ratioText}`, pageMargin + 100, y, { width: contentWidth - 100 });
      document.fillColor("#000000").fontSize(8);
      y += 12;
    }
  }

  const dispatchedTotal = challan.rows.reduce((sum, row) => sum + row.dispatchedTotal, 0);
  const receivedTotal = challan.rows.some((row) => row.receivedTotal === null)
    ? null
    : challan.rows.reduce((sum, row) => sum + (row.receivedTotal ?? 0), 0);
  if (y + 100 > document.page.height - pageMargin) {
    document.addPage({ size: "A4", margin: pageMargin });
    y = pageMargin;
  }
  document
    .moveTo(pageMargin, y)
    .lineTo(pageMargin + contentWidth, y)
    .lineWidth(0.7)
    .stroke();
  y += 8;
  document.font("Helvetica-Bold").fontSize(9);
  document.text(`Total dispatched: ${dispatchedTotal}`, pageMargin, y);
  document.text(
    `Total received: ${receivedTotal === null ? "—" : receivedTotal}`,
    pageMargin + 220,
    y,
  );
  y += 55;

  const signatureWidth = contentWidth / 3;
  const signatures = ["Dispatched by", "Checked by", "Received by"];
  document.font("Helvetica").fontSize(8);
  signatures.forEach((label, index) => {
    const x = pageMargin + index * signatureWidth;
    document.moveTo(x, y).lineTo(x + signatureWidth - 18, y).lineWidth(0.6).stroke();
    document.text(label, x, y + 6, { width: signatureWidth - 18, align: "center" });
  });
  document.end();

  return completed;
}
