import { apiUrl } from "./url";

export interface StockRow {
  skuId: string;
  siteId: string;
  styleCode?: string;
  colourCode: string;
  sizeCode: string;
  on_hand: number;
  in_transit: number;
  on_hold: number;
  at_tailor: number;
  available: number;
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
    headers: { Accept: "application/json" },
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
