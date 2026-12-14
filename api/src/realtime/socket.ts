import type { Server as HttpServer } from "node:http";
import type { Request } from "express";
import { Server } from "socket.io";
import type { IAuthContext } from "../modules/transfers/contracts.js";
import type { IStockEventPublisher, StockChangedEvent } from "../modules/ledger/stock-events.js";

export function companyRoomName(companyId: string): string {
  return `company:${companyId}`;
}

export class SocketIoStockEventPublisher implements IStockEventPublisher {
  constructor(private readonly io: Server) {}

  async publishStockChanged(event: StockChangedEvent): Promise<void> {
    this.io.to(companyRoomName(event.companyId)).emit("stock:changed", event);
  }
}

function makeHeaderGetter(authorizationHeader?: string) {
  function header(name: "set-cookie"): string[] | undefined;
  function header(name: string): string | undefined;
  function header(name: string): string | string[] | undefined {
    if (name.toLowerCase() === "authorization") {
      return authorizationHeader;
    }
    return undefined;
  }
  return header;
}

export function attachSocketIoServer(
  httpServer: HttpServer,
  authContext: IAuthContext,
  corsOrigins: string[],
): { io: Server; publisher: SocketIoStockEventPublisher } {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigins,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const tokenFromAuth =
        typeof socket.handshake.auth?.token === "string"
          ? socket.handshake.auth.token.trim()
          : undefined;
      const authorizationHeader =
        typeof socket.handshake.headers.authorization === "string"
          ? socket.handshake.headers.authorization
          : tokenFromAuth
            ? `Bearer ${tokenFromAuth}`
            : undefined;

      const actor = await authContext.resolve({
        headers: { authorization: authorizationHeader },
        header: makeHeaderGetter(authorizationHeader),
      } as unknown as Request);

      if (!actor) {
        next(new Error("AUTHENTICATION_REQUIRED"));
        return;
      }

      socket.data.actor = actor;
      await socket.join(companyRoomName(actor.companyId));
      next();
    } catch (error) {
      next(error instanceof Error ? error : new Error("AUTHENTICATION_REQUIRED"));
    }
  });

  const publisher = new SocketIoStockEventPublisher(io);
  return { io, publisher };
}
