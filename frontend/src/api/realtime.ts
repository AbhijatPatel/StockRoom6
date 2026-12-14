import { io, type Socket } from "socket.io-client";
import { getAuthToken } from "./client";

export interface StockChangedEvent {
  companyId: string;
  skuId: string;
  siteId: string;
  movementId: string;
  quantityDelta: number;
  type: string;
  occurredAt: string;
}

function getSocketBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim().replace(/\/$/, "");
  if (configured) {
    return configured;
  }
  if (typeof window !== "undefined") {
    return window.location.origin;
  }
  return "http://localhost:4000";
}

export function subscribeToStockUpdates(
  onStockChanged: (event: StockChangedEvent) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  const token = getAuthToken();
  const socket: Socket = io(getSocketBaseUrl(), {
    auth: token ? { token } : undefined,
    transports: ["websocket", "polling"],
    withCredentials: true,
    reconnectionAttempts: 5,
  });

  socket.on("connect", () => {
    onStatusChange?.(true);
  });
  socket.on("disconnect", () => {
    onStatusChange?.(false);
  });
  socket.on("connect_error", () => {
    onStatusChange?.(false);
  });
  socket.on("stock:changed", (event: StockChangedEvent) => {
    onStockChanged(event);
  });

  return () => {
    socket.disconnect();
  };
}
