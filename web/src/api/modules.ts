import {
  apiBlob,
  apiJson,
  saveAuthSession,
  type StoredUserSession,
} from "./client";

export interface SiteRecord {
  id: string;
  code: string | null;
  name: string;
  type: "GODOWN" | "STORE" | "OUTLET" | string;
  isActive: boolean;
  locations: Array<{ id: string; name: string; type: string; isActive: boolean }>;
}

export interface UserRecord {
  id: string;
  username: string;
  name: string;
  role: string;
  isActive: boolean;
  siteIds: string[];
}

export interface ProductVariant {
  id: string;
  code: string;
  colour: string;
  size: string;
  mrp: number | null;
  firstReceiptAt: string | null;
  isActive: boolean;
}

export interface ProductStyle {
  id: string;
  code: string | null;
  name: string;
  category: string | null;
  fabric: string | null;
  supplier: string | null;
  season: string | null;
  defaultMrp: number | null;
  ageingThresholdDays: number;
  isDiscontinued: boolean;
  variants: ProductVariant[];
}

export interface SetDefinitionRecord {
  id: string;
  styleId: string;
  code: string;
  name: string;
  sizeRatio: Record<string, number>;
  isActive: boolean;
}

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplier: string;
  siteId: string;
  season: string;
  status: string;
  ownershipType?: "OWNED" | "SALE_OR_RETURN";
  returnDueDate?: string | null;
  createdAt: string;
  lines: Array<{
    id: string;
    skuId: string | null;
    setDefinitionId: string | null;
    colourCode: string | null;
    quantityOrdered: number;
    quantityReceived: number;
  }>;
  receipts?: Array<{
    id: string;
    supplierChallanNumber: string;
    season: string;
    receivedAt: string;
  }>;
}

export interface CountSessionRecord {
  id: string;
  siteId: string;
  locationId: string | null;
  rackLabel: string;
  status: string;
  countedByUserId: string;
  countedAt: string;
  approvedByUserId: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  lines: Array<{
    id: string;
    skuId: string;
    observedQuantity: number;
    expectedQuantity: number | null;
    difference: number | null;
    reason: string;
    reasonNote: string | null;
  }>;
}

export interface CustomerHoldRecord {
  id: string;
  siteId: string;
  skuId: string;
  quantity: number;
  ownershipType?: "OWNED" | "SALE_OR_RETURN" | string;
  customerName: string;
  customerPhone: string;
  placedAt: string;
  expiresAt: string;
  extendedCount: number;
  status: string;
}

export interface TailorAllocationRecord {
  id: string;
  siteId: string;
  skuId: string;
  quantity: number;
  ownershipType?: "OWNED" | "SALE_OR_RETURN" | string;
  tailorName: string;
  dueBackAt: string;
  note: string | null;
  status: string;
  allocatedAt: string;
  returnedAt: string | null;
}

export interface AgeingItemRecord {
  skuId: string;
  styleId: string;
  styleCode: string;
  styleName: string;
  colourCode: string;
  sizeCode: string;
  season: string | null;
  supplier: string | null;
  mrp: number | null;
  siteId: string;
  siteCode: string;
  siteName: string;
  onHand: number;
  firstReceiptAt: string;
  ageDays: number;
  thresholdDays: number;
}

export interface StockRequestRecord {
  id: string;
  fromSiteId: string;
  toSiteId: string;
  skuId: string;
  quantityRequested: number;
  status: string;
  note: string | null;
  transferId: string | null;
  createdAt: string;
}

export interface ImportJobRecord {
  id: string;
  fileName: string;
  fileHash: string;
  status: string;
  totalRows: number;
  loadedAsIsCount: number;
  loadedCorrectedCount: number;
  skippedCount: number;
  duplicateOfJobId: string | null;
  createdAt: string;
  completedAt: string | null;
  errorMessage: string | null;
  rows?: Array<{
    id: string;
    rowNumber: number;
    rawStyleCode: string;
    normalizedStyleCode: string | null;
    rawColour: string | null;
    normalizedColour: string | null;
    rawSize: string | null;
    normalizedSize: string | null;
    outcome: string;
    reason: string | null;
    correctionsApplied: string[] | null;
  }>;
}

export async function loginUser(input: {
  username: string;
  password: string;
  companyCode?: string;
}): Promise<{ token: string; user: StoredUserSession }> {
  const result = await apiJson<{ token: string; user: StoredUserSession }>(
    "/api/v1/auth/login",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    "Sign in failed",
  );
  saveAuthSession(result.token, result.user);
  return result;
}

export async function listSites(): Promise<SiteRecord[]> {
  const res = await apiJson<{ sites: SiteRecord[] }>("/api/v1/sites", { method: "GET" }, "Failed to load sites");
  return res.sites;
}

export async function createSite(input: { name: string; code?: string; type: "GODOWN" | "STORE" | "OUTLET" }) {
  return apiJson<SiteRecord>(
    "/api/v1/sites",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to create site",
  );
}

export async function toggleSiteStatus(siteId: string, isActive: boolean) {
  return apiJson<SiteRecord>(
    `/api/v1/sites/${encodeURIComponent(siteId)}/status`,
    { method: "PATCH", body: JSON.stringify({ isActive }) },
    "Failed to update site status",
  );
}

export async function createLocation(siteId: string, input: { name: string; type?: string }) {
  return apiJson<{ id: string; name: string; type: string }>(
    `/api/v1/sites/${encodeURIComponent(siteId)}/locations`,
    { method: "POST", body: JSON.stringify(input) },
    "Failed to create rack/location",
  );
}

export async function listUsers(): Promise<UserRecord[]> {
  const res = await apiJson<{ users: UserRecord[] }>("/api/v1/users", { method: "GET" }, "Failed to load users");
  return res.users;
}

export async function createUserAccount(input: {
  username: string;
  name: string;
  password: string;
  role: string;
  siteIds: string[];
}) {
  return apiJson<{ user: UserRecord }>(
    "/api/v1/users",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to create user",
  );
}

export async function updateUserAccount(
  userId: string,
  input: { isActive?: boolean; role?: string; siteIds?: string[]; name?: string },
) {
  return apiJson<{ user: UserRecord }>(
    `/api/v1/users/${encodeURIComponent(userId)}`,
    { method: "PATCH", body: JSON.stringify(input) },
    "Failed to update user",
  );
}

export async function searchProducts(search = ""): Promise<ProductStyle[]> {
  const qs = search.trim() ? `?${new URLSearchParams({ search: search.trim() })}` : "";
  const res = await apiJson<{ products: ProductStyle[] }>(
    `/api/v1/products${qs}`,
    { method: "GET" },
    "Failed to load products",
  );
  return res.products;
}

export async function createProductStyle(input: {
  code: string;
  name: string;
  category?: string;
  fabric?: string;
  supplier?: string;
  season?: string;
  defaultMrp?: number;
  variants: Array<{ code: string; colour: string; size: string; mrp?: number }>;
}) {
  return apiJson<ProductStyle>(
    "/api/v1/products",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to create style",
  );
}

export async function listSets(): Promise<SetDefinitionRecord[]> {
  const res = await apiJson<{ sets: SetDefinitionRecord[] }>("/api/v1/sets", { method: "GET" }, "Failed to load sets");
  return res.sets;
}

export async function createSetDefinition(input: {
  styleId: string;
  code: string;
  name: string;
  sizeRatio: Record<string, number>;
}) {
  return apiJson<SetDefinitionRecord>(
    "/api/v1/sets",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to create set definition",
  );
}

export async function breakIntactSet(input: {
  siteId: string;
  setDefinitionId: string;
  setCount: number;
  reason?: string;
}) {
  return apiJson(
    "/api/v1/sets/break",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to break set",
  );
}

export async function listPurchaseOrders(): Promise<PurchaseOrderRecord[]> {
  const res = await apiJson<{ purchaseOrders: PurchaseOrderRecord[] }>(
    "/api/v1/purchase-orders",
    { method: "GET" },
    "Failed to load purchase orders",
  );
  return res.purchaseOrders;
}

export async function createPurchaseOrder(input: {
  poNumber: string;
  supplier: string;
  siteId: string;
  season: string;
  ownershipType?: "OWNED" | "SALE_OR_RETURN";
  returnDueDate?: string;
  lines: Array<{ skuId?: string; setDefinitionId?: string; colourCode?: string; quantityOrdered: number }>;
}) {
  return apiJson<{ purchaseOrder: PurchaseOrderRecord }>(
    "/api/v1/purchase-orders",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to create purchase order",
  );
}

export async function receivePurchaseOrder(input: {
  purchaseOrderId: string;
  supplierChallanNumber: string;
  season?: string;
  lines: Array<{ purchaseOrderLineId: string; quantityReceived: number }>;
}) {
  return apiJson(
    "/api/v1/receipts",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to record receipt",
  );
}

export async function listCountSessions(): Promise<CountSessionRecord[]> {
  const res = await apiJson<{ counts: CountSessionRecord[] }>(
    "/api/v1/counts",
    { method: "GET" },
    "Failed to load count sessions",
  );
  return res.counts;
}

export async function submitRackCount(input: {
  siteId: string;
  locationId?: string;
  rackLabel: string;
  lines: Array<{ skuId: string; observedQuantity: number }>;
}) {
  return apiJson<{ count: CountSessionRecord }>(
    "/api/v1/counts",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to submit count",
  );
}

export async function approveRackCount(
  countId: string,
  input: { action?: "APPROVE" | "REJECT"; reason?: string; note?: string },
) {
  return apiJson<{ count: CountSessionRecord }>(
    `/api/v1/counts/${encodeURIComponent(countId)}/approve`,
    { method: "POST", body: JSON.stringify(input) },
    "Failed to approve count",
  );
}

export async function listHolds(status?: string): Promise<CustomerHoldRecord[]> {
  const qs = status ? `?${new URLSearchParams({ status })}` : "";
  const res = await apiJson<{ holds: CustomerHoldRecord[] }>(
    `/api/v1/holds${qs}`,
    { method: "GET" },
    "Failed to load holds",
  );
  return res.holds;
}

export async function createHold(input: {
  siteId: string;
  skuId: string;
  quantity: number;
  customerName: string;
  customerPhone: string;
  ownershipType?: "OWNED" | "SALE_OR_RETURN";
}) {
  return apiJson<{ hold: CustomerHoldRecord }>(
    "/api/v1/holds",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to place hold",
  );
}

export async function extendHoldById(holdId: string) {
  return apiJson<{ hold: CustomerHoldRecord }>(
    `/api/v1/holds/${encodeURIComponent(holdId)}/extend`,
    { method: "POST", body: JSON.stringify({}) },
    "Failed to extend hold",
  );
}

export async function releaseHoldById(holdId: string) {
  return apiJson<{ hold: CustomerHoldRecord }>(
    `/api/v1/holds/${encodeURIComponent(holdId)}/release`,
    { method: "POST", body: JSON.stringify({}) },
    "Failed to release hold",
  );
}

export async function expireHoldsNow() {
  return apiJson<{ count: number }>(
    "/api/v1/holds/expire",
    { method: "POST", body: JSON.stringify({}) },
    "Failed to run hold expiry",
  );
}

export async function listTailorAllocations(): Promise<TailorAllocationRecord[]> {
  const res = await apiJson<{ allocations: TailorAllocationRecord[] }>(
    "/api/v1/tailor",
    { method: "GET" },
    "Failed to load tailor allocations",
  );
  return res.allocations;
}

export async function createTailorAllocation(input: {
  siteId: string;
  skuId: string;
  quantity: number;
  tailorName: string;
  dueBackAt: string;
  note?: string;
  ownershipType?: "OWNED" | "SALE_OR_RETURN";
}) {
  return apiJson<{ allocation: TailorAllocationRecord }>(
    "/api/v1/tailor",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to allocate to tailor",
  );
}

export async function returnTailorAllocation(allocationId: string) {
  return apiJson<{ allocation: TailorAllocationRecord }>(
    `/api/v1/tailor/${encodeURIComponent(allocationId)}/return`,
    { method: "POST", body: JSON.stringify({}) },
    "Failed to return from tailor",
  );
}

export async function fetchAgeingList(siteId?: string): Promise<{
  asOf: string;
  outletSite: { id: string; code: string; name: string } | null;
  items: AgeingItemRecord[];
}> {
  const qs = siteId ? `?${new URLSearchParams({ siteId })}` : "";
  return apiJson(`/api/v1/ageing${qs}`, { method: "GET" }, "Failed to load ageing list");
}

export async function downloadAgeingPdf(siteId?: string): Promise<Blob> {
  const qs = siteId ? `?${new URLSearchParams({ siteId })}` : "";
  return apiBlob(`/api/v1/ageing/pdf${qs}`, { method: "GET" }, "Failed to download ageing PDF");
}

export async function moveAgeingToOutlet(input: {
  fromSiteId: string;
  vehicle?: string;
  lines: Array<{ skuId: string; quantity: number }>;
}) {
  return apiJson(
    "/api/v1/ageing/move-to-outlet",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to transfer ageing stock to outlet",
  );
}

export async function listStockRequests(): Promise<StockRequestRecord[]> {
  const res = await apiJson<{ requests: StockRequestRecord[] }>(
    "/api/v1/stock-requests",
    { method: "GET" },
    "Failed to load stock requests",
  );
  return res.requests;
}

export async function createStockRequest(input: {
  fromSiteId: string;
  toSiteId: string;
  skuId: string;
  quantityRequested: number;
  note?: string;
}) {
  return apiJson<{ request: StockRequestRecord }>(
    "/api/v1/stock-requests",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to create stock request",
  );
}

export async function fulfillStockRequest(requestId: string, vehicle?: string) {
  return apiJson(
    `/api/v1/stock-requests/${encodeURIComponent(requestId)}/fulfill`,
    { method: "POST", body: JSON.stringify({ vehicle }) },
    "Failed to fulfill stock request",
  );
}

export async function listImports(): Promise<ImportJobRecord[]> {
  const res = await apiJson<{ imports: ImportJobRecord[] }>(
    "/api/v1/imports",
    { method: "GET" },
    "Failed to load import jobs",
  );
  return res.imports;
}

export async function getImportReport(jobId: string): Promise<ImportJobRecord> {
  const res = await apiJson<{ importJob: ImportJobRecord }>(
    `/api/v1/imports/${encodeURIComponent(jobId)}`,
    { method: "GET" },
    "Failed to load import report",
  );
  return res.importJob;
}

export async function uploadImportJob(input: {
  fileName: string;
  contentBase64?: string;
  csvText?: string;
}): Promise<ImportJobRecord> {
  const res = await apiJson<{ importJob: ImportJobRecord }>(
    "/api/v1/imports",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to queue import job",
  );
  return res.importJob;
}

export interface SorLotRecord {
  id: string;
  purchaseOrderId: string | null;
  siteId: string;
  siteCode: string | null;
  siteName: string | null;
  skuId: string;
  skuCode: string | null;
  styleId: string | null;
  styleCode: string | null;
  styleName: string | null;
  colour: string | null;
  size: string | null;
  unitMrp: number;
  supplier: string;
  season: string | null;
  returnDueDate: string;
  quantityReceived: number;
  quantitySold: number;
  quantityReturned: number;
  remainingDue: number;
  payableAmount: number;
}

export interface SupplierReturnRecord {
  id: string;
  supplier: string;
  siteId: string;
  siteCode: string | null;
  siteName: string | null;
  referenceNumber: string;
  note: string | null;
  returnedAt: string;
  totalReturned: number;
  lines: Array<{
    id: string;
    sorLotId: string;
    skuId: string;
    skuCode: string | null;
    styleCode: string | null;
    styleName: string | null;
    colour: string | null;
    size: string | null;
    quantityReturned: number;
  }>;
}

export interface SorReturnDueReport {
  dueBefore: string | null;
  suppliers: Array<{
    supplier: string;
    earliestDueDate: string;
    totalReceived: number;
    totalSold: number;
    totalReturned: number;
    totalDueBack: number;
    totalPayableAmount: number;
    lots: SorLotRecord[];
  }>;
}

export async function listSorLots(filters?: {
  supplier?: string;
  siteId?: string;
  dueBefore?: string;
}): Promise<SorLotRecord[]> {
  const params = new URLSearchParams();
  if (filters?.supplier) params.set("supplier", filters.supplier);
  if (filters?.siteId) params.set("siteId", filters.siteId);
  if (filters?.dueBefore) params.set("dueBefore", filters.dueBefore);
  const query = params.toString() ? `?${params.toString()}` : "";
  const res = await apiJson<{ lots: SorLotRecord[] }>(
    `/api/v1/sor/lots${query}`,
    { method: "GET" },
    "Failed to load Sale-or-Return stock lots",
  );
  return res.lots;
}

export async function recordSorSale(input: {
  sorLotId: string;
  quantity: number;
  reference?: string;
  note?: string;
}) {
  return apiJson(
    "/api/v1/sor/sales",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to record Sale-or-Return sale",
  );
}

export async function listSorReturns(): Promise<SupplierReturnRecord[]> {
  const res = await apiJson<{ returns: SupplierReturnRecord[] }>(
    "/api/v1/sor/returns",
    { method: "GET" },
    "Failed to load supplier returns",
  );
  return res.returns;
}

export async function createSorReturn(input: {
  supplier: string;
  siteId: string;
  referenceNumber: string;
  note?: string;
  lines: Array<{ sorLotId: string; quantityReturned: number }>;
}) {
  return apiJson(
    "/api/v1/sor/returns",
    { method: "POST", body: JSON.stringify(input) },
    "Failed to record supplier return",
  );
}

export async function getSorReturnDueReport(
  dueBefore?: string,
): Promise<SorReturnDueReport> {
  const query = dueBefore ? `?dueBefore=${encodeURIComponent(dueBefore)}` : "";
  return apiJson<SorReturnDueReport>(
    `/api/v1/sor/return-due-report${query}`,
    { method: "GET" },
    "Failed to load Sale-or-Return due report",
  );
}
