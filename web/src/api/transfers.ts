import { authHeaders } from "./client";
import { apiUrl } from "./url";

export type TransferStatus = "DRAFT" | "DISPATCHED" | "RECEIVED" | "CLOSED";

export interface DispatchTransferInput {
  fromSiteId: string;
  toSiteId: string;
  vehicle?: string;
  draft?: boolean;
  lines: Array<{ skuId: string; quantity: number }>;
}

export interface ReceiveTransferLineInput {
  transferLineId: string;
  quantityReceived: number;
  shortfallReason?: string;
}

export interface ReceiveTransferInput {
  lines: ReceiveTransferLineInput[];
  shortfallManagerNote?: string;
}

export interface TransferLine {
  id: string;
  skuId: string;
  quantityDispatched: number;
  quantityReceived: number | null;
  shortfallReason: string | null;
  shortfallManagerNote: string | null;
  shortfallClosedAt: string | null;
}

export interface TransferRecord {
  id: string;
  fromSiteId: string;
  toSiteId: string;
  status: TransferStatus;
  challanNumber: string | null;
  vehicle: string | null;
  dispatchedAt: string;
  receivedAt: string | null;
  lines: TransferLine[];
}

export type DispatchedTransfer = TransferRecord;

export interface ChallanJobResponse {
  jobId: string;
  state: string;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isTransferStatus(value: unknown): value is TransferStatus {
  return (
    value === "DRAFT" ||
    value === "DISPATCHED" ||
    value === "RECEIVED" ||
    value === "CLOSED"
  );
}

function isTransferLine(value: unknown): value is TransferLine {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.skuId === "string" &&
    typeof value.quantityDispatched === "number" &&
    Number.isSafeInteger(value.quantityDispatched) &&
    value.quantityDispatched > 0 &&
    (value.quantityReceived === undefined ||
      value.quantityReceived === null ||
      (typeof value.quantityReceived === "number" &&
        Number.isSafeInteger(value.quantityReceived) &&
        value.quantityReceived >= 0)) &&
    isOptionalString(value.shortfallReason) &&
    isOptionalString(value.shortfallManagerNote) &&
    isOptionalString(value.shortfallClosedAt)
  );
}

function normalizeTransferLine(line: TransferLine): TransferLine {
  return {
    id: line.id,
    skuId: line.skuId,
    quantityDispatched: line.quantityDispatched,
    quantityReceived: line.quantityReceived ?? null,
    shortfallReason: line.shortfallReason ?? null,
    shortfallManagerNote: line.shortfallManagerNote ?? null,
    shortfallClosedAt: line.shortfallClosedAt ?? null,
  };
}

function isTransferRecord(value: unknown): value is TransferRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.fromSiteId === "string" &&
    typeof value.toSiteId === "string" &&
    isTransferStatus(value.status) &&
    isOptionalString(value.challanNumber) &&
    isOptionalString(value.vehicle) &&
    typeof value.dispatchedAt === "string" &&
    isOptionalString(value.receivedAt) &&
    Array.isArray(value.lines) &&
    value.lines.every(isTransferLine)
  );
}

function normalizeTransferRecord(record: TransferRecord): TransferRecord {
  return {
    id: record.id,
    fromSiteId: record.fromSiteId,
    toSiteId: record.toSiteId,
    status: record.status,
    challanNumber: record.challanNumber ?? null,
    vehicle: record.vehicle ?? null,
    dispatchedAt: record.dispatchedAt,
    receivedAt: record.receivedAt ?? null,
    lines: record.lines.map(normalizeTransferLine),
  };
}

function apiErrorMessage(value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }
  return typeof value.error.message === "string" ? value.error.message : null;
}

async function requestJson<T>(
  path: string,
  init: RequestInit,
  fallbackError: string,
  validate: (payload: unknown) => T | null,
): Promise<T> {
  const response = await fetch(apiUrl(path), {
    credentials: "same-origin",
    ...init,
    headers: authHeaders({
      Accept: "application/json",
      ...init.headers,
    }),
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The transfer API returned an invalid response.");
  }

  if (!response.ok) {
    throw new Error(
      apiErrorMessage(payload) ?? `${fallbackError} (HTTP ${response.status}).`,
    );
  }

  const validated = validate(payload);
  if (validated === null) {
    throw new Error("The transfer API returned an unexpected response.");
  }
  return validated;
}

function validateTransferPayload(payload: unknown): TransferRecord | null {
  return isTransferRecord(payload) ? normalizeTransferRecord(payload) : null;
}

function isChallanJobResponse(value: unknown): value is ChallanJobResponse {
  return (
    isRecord(value) &&
    typeof value.jobId === "string" &&
    typeof value.state === "string" &&
    (value.error === undefined || typeof value.error === "string")
  );
}

export async function listTransfers(
  status?: TransferStatus,
  signal?: AbortSignal,
): Promise<TransferRecord[]> {
  const query = status ? `?${new URLSearchParams({ status })}` : "";
  return requestJson(
    `/api/v1/transfers${query}`,
    { method: "GET", signal },
    "Loading transfers failed",
    (payload) =>
      isRecord(payload) &&
      Array.isArray(payload.transfers) &&
      payload.transfers.every(isTransferRecord)
        ? payload.transfers.map(normalizeTransferRecord)
        : null,
  );
}

export async function getTransfer(
  transferId: string,
  signal?: AbortSignal,
): Promise<TransferRecord> {
  return requestJson(
    `/api/v1/transfers/${encodeURIComponent(transferId)}`,
    { method: "GET", signal },
    "Loading transfer failed",
    validateTransferPayload,
  );
}

export async function dispatchTransfer(
  input: DispatchTransferInput,
): Promise<TransferRecord> {
  return requestJson(
    "/api/v1/transfers",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    "Transfer dispatch failed",
    validateTransferPayload,
  );
}

export async function dispatchDraftTransfer(
  transferId: string,
): Promise<TransferRecord> {
  return requestJson(
    `/api/v1/transfers/${encodeURIComponent(transferId)}/dispatch`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    "Dispatching draft transfer failed",
    validateTransferPayload,
  );
}

export async function receiveTransfer(
  transferId: string,
  input: ReceiveTransferInput,
): Promise<TransferRecord> {
  return requestJson(
    `/api/v1/transfers/${encodeURIComponent(transferId)}/receive`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    "Transfer receipt failed",
    validateTransferPayload,
  );
}

export async function closeTransfer(transferId: string): Promise<TransferRecord> {
  return requestJson(
    `/api/v1/transfers/${encodeURIComponent(transferId)}/close`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    "Closing transfer failed",
    validateTransferPayload,
  );
}

export async function enqueueChallan(
  transferId: string,
): Promise<ChallanJobResponse> {
  return requestJson(
    `/api/v1/transfers/${encodeURIComponent(transferId)}/challan`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    "Queuing challan PDF failed",
    (payload) => (isChallanJobResponse(payload) ? payload : null),
  );
}

export async function getChallanJobStatus(
  transferId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<ChallanJobResponse> {
  return requestJson(
    `/api/v1/transfers/${encodeURIComponent(transferId)}/challan/jobs/${encodeURIComponent(jobId)}`,
    { method: "GET", signal },
    "Checking challan status failed",
    (payload) => (isChallanJobResponse(payload) ? payload : null),
  );
}

export async function fetchChallanPdf(
  transferId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await fetch(
    apiUrl(`/api/v1/transfers/${encodeURIComponent(transferId)}/challan.pdf`),
    {
      method: "GET",
      credentials: "same-origin",
      headers: authHeaders({ Accept: "application/pdf, application/json" }),
      signal,
    },
  );

  if (!response.ok) {
    let message = `Challan PDF failed (HTTP ${response.status}).`;
    try {
      const payload: unknown = await response.json();
      message = apiErrorMessage(payload) ?? message;
    } catch {
      // Keep fallback status message when response body is not JSON.
    }
    throw new Error(message);
  }

  return response.blob();
}
