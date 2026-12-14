import type { Request } from "express";
import type { PrismaClient } from "@prisma/client";
import type { IStockEventPublisher } from "../ledger/stock-events.js";

export type AppRole =
  | "administrator"
  | "godown_in_charge"
  | "merchandiser"
  | "store_manager"
  | "store_staff"
  | "viewer";

export interface AuthContext {
  companyId: string;
  userId: string;
  role: AppRole;
  siteIds: string[];
}

export interface IAuthContext {
  resolve(request: Request): Promise<AuthContext | null>;
}

export interface CatalogSku {
  id: string;
  companyId: string;
  styleId: string;
  styleCode?: string;
  colourCode: string;
  sizeCode: string;
}

export interface ICatalogService {
  findSku(companyId: string, skuId: string): Promise<CatalogSku | null>;
  findSkusForStyleSizes(
    companyId: string,
    styleId: string,
    colourCode: string,
    sizeCodes: string[],
  ): Promise<CatalogSku[]>;
}

export interface TransferDependencies {
  prisma: PrismaClient;
  authContext: IAuthContext;
  catalog: ICatalogService;
  stockEventPublisher?: IStockEventPublisher;
}
