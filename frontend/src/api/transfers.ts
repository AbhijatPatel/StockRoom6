import { apiUrl } from "./url";

export interface DispatchTransferInput {
  fromSiteId: string;
  toSiteId: string;
  vehicle?: string;
  lines: Array<{ skuId: string; quantity: number }>;
}

export interface DispatchedTransfer {
  id: string;
  fromSiteId: string;
  toSiteId: string;
  status: "DISPATCHED";
  lines: Array<{
    id: string;
    skuId: string;
    quantityDispatched: number;
  }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDispatchedTransfer(value: unknown): value is DispatchedTransfer {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.fromSiteId === "string" &&
    typeof value.toSiteId === "string" &&
    value.status === "DISPATCHED" &&
    Array.isArray(value.lines) &&
    value.lines.every(
      (line) =>
        isRecord(line) &&
        typeof line.id === "string" &&
        typeof line.skuId === "string" &&
        typeof line.quantityDispatched === "number" &&
        Number.isSafeInteger(line.quantityDispatched) &&
        line.quantityDispatched > 0,
    )
  );
}

function apiErrorMessage(value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }
  return typeof value.error.message === "string" ? value.error.message : null;
}

export async function dispatchTransfer(
  input: DispatchTransferInput,
): Promise<DispatchedTransfer> {
  const response = await fetch(apiUrl("/api/v1/transfers"), {
    method: "POST",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The transfer API returned an invalid response.");
  }

  if (!response.ok) {
    throw new Error(
      apiErrorMessage(payload) ??
        `Transfer dispatch failed with HTTP ${response.status}.`,
    );
  }
  if (!isDispatchedTransfer(payload)) {
    throw new Error("The transfer API returned an unexpected response.");
  }

  return payload;
}
