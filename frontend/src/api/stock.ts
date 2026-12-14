import { apiJson, authHeaders } from "./client";
import { apiUrl } from "./url";

export interface StockRow {
  skuId: string;
  siteId: string;
  siteCode?: string;
  siteName?: string;
  styleCode?: string;
  colourCode: string;
  sizeCode: string;
  on_hand: number;
  in_transit: number;
  on_hold: number;
  at_tailor: number;
  available: number;
}

export interface StockCardMovement {
  movementId: string;
  type: string;
  reason: string;
  quantityDelta: number;
  occurredAt: string;
  userId?: string;
  runningBalance: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStockRow(value: unknown): value is StockRow {
  return (
    isRecord(value) &&
    typeof value.skuId === "string" &&
    typeof value.siteId === "string" &&
    (!("styleCode" in value) || typeof value.styleCode === "string") &&
    typeof value.colourCode === "string" &&
    typeof value.sizeCode === "string" &&
    Number.isSafeInteger(value.on_hand) &&
    Number.isSafeInteger(value.in_transit) &&
    Number.isSafeInteger(value.on_hold) &&
    Number.isSafeInteger(value.at_tailor) &&
    Number.isSafeInteger(value.available)
  );
}

function apiErrorMessage(value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.error)) {
    return null;
  }
  return typeof value.error.message === "string" ? value.error.message : null;
}

export async function fetchStockByProduct(
  productId: string,
  signal?: AbortSignal,
): Promise<StockRow[]> {
  const query = new URLSearchParams({ productId });
  const response = await fetch(apiUrl(`/api/v1/stock?${query}`), {
    credentials: "same-origin",
    headers: authHeaders({ Accept: "application/json" }),
    signal,
  });
  const payload: unknown = await response.json();

  if (!response.ok) {
    throw new Error(
      apiErrorMessage(payload) ?? `Stock request failed with HTTP ${response.status}.`,
    );
  }
  if (!isRecord(payload) || !Array.isArray(payload.rows) || !payload.rows.every(isStockRow)) {
    throw new Error("The stock API returned an unexpected response.");
  }

  return payload.rows;
}

export async function fetchStockCard(
  skuId: string,
  siteId: string,
): Promise<{ skuId: string; siteId: string; movements: StockCardMovement[] }> {
  const qs = new URLSearchParams({ siteId });
  return apiJson(
    `/api/v1/stock/${encodeURIComponent(skuId)}/card?${qs}`,
    { method: "GET" },
    "Failed to load stock card",
  );
}

export async function submitStockAdjustment(input: {
  siteId: string;
  skuId: string;
  quantityDelta: number;
  reason: string;
  note?: string;
}) {
  return apiJson(
    "/api/v1/stock/adjustments",
    { method: "POST", body: JSON.stringify(input) },
    "Stock adjustment failed",
  );
}

export async function submitDailySale(input: {
  siteId: string;
  lines: Array<{ skuId: string; quantity: number }>;
  note?: string;
}) {
  return apiJson(
    "/api/v1/stock/daily-sale",
    { method: "POST", body: JSON.stringify(input) },
    "Daily sale entry failed",
  );
}
