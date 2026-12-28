import { useEffect, useState, type FormEvent } from "react";
import {
  createPurchaseOrder,
  listPurchaseOrders,
  listSets,
  listSites,
  receivePurchaseOrder,
  searchProducts,
  type ProductStyle,
  type PurchaseOrderRecord,
  type SetDefinitionRecord,
  type SiteRecord,
} from "../api/modules";

export default function ReceivingPage() {
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [products, setProducts] = useState<ProductStyle[]>([]);
  const [sets, setSets] = useState<SetDefinitionRecord[]>([]);
  const [orders, setOrders] = useState<PurchaseOrderRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [poStatus, setPoStatus] = useState<string | null>(null);
  const [grnStatus, setGrnStatus] = useState<string | null>(null);

  // Create PO form
  const [poNumber, setPoNumber] = useState("PO-KSH-2026-");
  const [supplier, setSupplier] = useState("Jaipur Loom House");
  const [siteId, setSiteId] = useState("");
  const [season, setSeason] = useState("AW26");
  const [ownershipType, setOwnershipType] = useState<"OWNED" | "SALE_OR_RETURN">("OWNED");
  const [returnDueDate, setReturnDueDate] = useState("2026-02-15");
  const [lineMode, setLineMode] = useState<"set" | "piece">("set");
  const [selectedSetId, setSelectedSetId] = useState("");
  const [selectedSkuId, setSelectedSkuId] = useState("");
  const [colourCode, setColourCode] = useState("Maroon");
  const [quantityOrdered, setQuantityOrdered] = useState("2");

  // Receive GRN form
  const [selectedPoId, setSelectedPoId] = useState("");
  const [challanNumber, setChallanNumber] = useState("");
  const [receiveSeason, setReceiveSeason] = useState("");
  const [lineQtys, setLineQtys] = useState<Record<string, string>>({});

  async function loadAll() {
    try {
      const [s, p, st, po] = await Promise.all([
        listSites(),
        searchProducts(),
        listSets(),
        listPurchaseOrders(),
      ]);
      setSites(s);
      setProducts(p);
      setSets(st);
      setOrders(po);
      if (!siteId && s.length > 0) {
        const gdn = s.find((item) => item.type === "GODOWN") ?? s[0];
        if (gdn) setSiteId(gdn.id);
      }
      if (!selectedSetId && st[0]) setSelectedSetId(st[0].id);
      const firstVariant = p.flatMap((prod) => prod.variants)[0];
      if (!selectedSkuId && firstVariant) setSelectedSkuId(firstVariant.id);
      if (!selectedPoId && po[0]) setSelectedPoId(po[0].id);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to load receiving workspace.");
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const allVariants = products.flatMap((p) =>
    p.variants.map((v) => ({
      ...v,
      styleCode: p.code ?? p.name,
      styleName: p.name,
    })),
  );
  const selectedPo = orders.find((po) => po.id === selectedPoId) ?? null;

  async function handleCreatePo(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setPoStatus(null);
    setGrnStatus(null);
    try {
      const qty = Number(quantityOrdered);
      if (!Number.isInteger(qty) || qty <= 0) {
        throw new Error("Ordered quantity must be a positive integer.");
      }
      const res = await createPurchaseOrder({
        poNumber: poNumber.trim(),
        supplier: supplier.trim(),
        siteId,
        season: season.trim(),
        ownershipType,
        ...(ownershipType === "SALE_OR_RETURN" ? { returnDueDate } : {}),
        lines: [
          lineMode === "set"
            ? { setDefinitionId: selectedSetId, colourCode: colourCode.trim(), quantityOrdered: qty }
            : { skuId: selectedSkuId, quantityOrdered: qty },
        ],
      });
      setPoStatus(`Created purchase order ${res.purchaseOrder.poNumber}.`);
      setSelectedPoId(res.purchaseOrder.id);
      await loadAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create purchase order.");
    }
  }

  async function handleReceive(e: FormEvent) {
    e.preventDefault();
    if (!selectedPo) return;
    setError(null);
    setPoStatus(null);
    setGrnStatus(null);
    try {
      const lines = selectedPo.lines
        .map((line) => ({
          purchaseOrderLineId: line.id,
          quantityReceived: Number(lineQtys[line.id] ?? 0),
        }))
        .filter((item) => item.quantityReceived > 0);
      if (lines.length === 0) {
        throw new Error("Enter a positive received quantity for at least one PO line.");
      }
      await receivePurchaseOrder({
        purchaseOrderId: selectedPo.id,
        supplierChallanNumber: challanNumber.trim(),
        season: receiveSeason.trim() || undefined,
        lines,
      });
      setGrnStatus(`Goods receipt recorded for PO ${selectedPo.poNumber}.`);
      setChallanNumber("");
      setLineQtys({});
      await loadAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to record goods receipt.");
    }
  }

  return (
    <main className="page-content">
      <section className="page-heading">
        <div>
          <p className="eyebrow">GOODS RECEIVING / GODOWN & STORES</p>
          <h1>Purchase orders & partial / set receipts.</h1>
          <p className="heading-copy">
            Receive pieces or full sets (e.g. 1-2-2-2-1 = 8 pcs) against a PO. Over-receipts are rejected automatically.
          </p>
        </div>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}

      <section className="workspace-split">
        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">01 / CREATE PO</p>
              <h2 className="panel-title">New purchase order</h2>
            </div>
          </div>
          {poStatus && <div className="status-banner" role="status">{poStatus}</div>}
          <form className="stacked-form" onSubmit={handleCreatePo}>
            <label>
              <span>PO Number</span>
              <input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} required />
            </label>
            <label>
              <span>Supplier</span>
              <input value={supplier} onChange={(e) => setSupplier(e.target.value)} required />
            </label>
            <div className="form-grid-2">
              <label>
                <span>Receiving Site</span>
                <select value={siteId} onChange={(e) => setSiteId(e.target.value)} required>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code ?? s.name} — {s.name} ({s.type})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Season</span>
                <input value={season} onChange={(e) => setSeason(e.target.value)} required />
              </label>
            </div>
            <div className="form-grid-2">
              <label>
                <span>Stock Ownership</span>
                <select
                  aria-describedby={ownershipType === "OWNED" ? "po-ownership-hint" : undefined}
                  value={ownershipType}
                  onChange={(e) =>
                    setOwnershipType(
                      e.target.value === "SALE_OR_RETURN" ? "SALE_OR_RETURN" : "OWNED",
                    )
                  }
                >
                  <option value="OWNED">Owned Inventory</option>
                  <option value="SALE_OR_RETURN">Sale-or-Return (Supplier Consignment)</option>
                </select>
                {ownershipType === "OWNED" && (
                  <small id="po-ownership-hint" className="muted-copy">
                    Standard company-owned purchase order.
                  </small>
                )}
              </label>
              {ownershipType === "SALE_OR_RETURN" ? (
                <label>
                  <span>Return Due Date</span>
                  <input
                    type="date"
                    value={returnDueDate}
                    onChange={(e) => setReturnDueDate(e.target.value)}
                    required
                  />
                </label>
              ) : (
                <div aria-hidden="true" />
              )}
            </div>
            <div className="form-grid-2">
              <label>
                <span>Order Line Mode</span>
                <select
                  value={lineMode}
                  onChange={(e) => setLineMode(e.target.value === "piece" ? "piece" : "set")}
                >
                  <option value="set">Set Ratio (e.g. 1-2-2-2-1)</option>
                  <option value="piece">Individual SKU Pieces</option>
                </select>
              </label>
              <label>
                <span>{lineMode === "set" ? "Sets Ordered" : "Pieces Ordered"}</span>
                <input
                  type="number"
                  min={1}
                  value={quantityOrdered}
                  onChange={(e) => setQuantityOrdered(e.target.value)}
                  required
                />
              </label>
            </div>
            {lineMode === "set" ? (
              <div className="form-grid-2">
                <label>
                  <span>Set Definition</span>
                  <select value={selectedSetId} onChange={(e) => setSelectedSetId(e.target.value)} required>
                    {sets.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name} ({Object.entries(st.sizeRatio).map(([k, v]) => `${k}:${v}`).join(", ")})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Colour</span>
                  <input value={colourCode} onChange={(e) => setColourCode(e.target.value)} required />
                </label>
              </div>
            ) : (
              <label>
                <span>SKU Variant</span>
                <select value={selectedSkuId} onChange={(e) => setSelectedSkuId(e.target.value)} required>
                  {allVariants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.styleCode} / {v.colour} / {v.size} ({v.code})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="primary-btn" type="submit">Create Purchase Order</button>
          </form>
        </article>

        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">02 / RECORD GRN</p>
              <h2 className="panel-title">Receive against purchase order</h2>
            </div>
          </div>
          {grnStatus && <div className="status-banner" role="status">{grnStatus}</div>}
          <form className="stacked-form" onSubmit={handleReceive}>
            <label>
              <span>Select Purchase Order</span>
              <select value={selectedPoId} onChange={(e) => setSelectedPoId(e.target.value)}>
                <option value="">-- Choose PO --</option>
                {orders.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.poNumber} · {po.supplier} · {po.status}
                    {po.ownershipType === "SALE_OR_RETURN" ? ` [SOR due ${po.returnDueDate?.slice(0, 10) ?? ""}]` : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-grid-2">
              <label>
                <span>Supplier Challan No.</span>
                <input
                  value={challanNumber}
                  onChange={(e) => setChallanNumber(e.target.value)}
                  placeholder="CH-8841"
                  required
                />
              </label>
              <label>
                <span>Season Override (optional)</span>
                <input
                  value={receiveSeason}
                  onChange={(e) => setReceiveSeason(e.target.value)}
                  placeholder={selectedPo?.season ?? "AW26"}
                />
              </label>
            </div>
            {selectedPo && (
              <div className="line-list">
                {selectedPo.lines.map((line) => {
                  const remaining = line.quantityOrdered - line.quantityReceived;
                  const setDef = line.setDefinitionId
                    ? sets.find((s) => s.id === line.setDefinitionId)
                    : null;
                  const sku = line.skuId
                    ? allVariants.find((v) => v.id === line.skuId)
                    : null;
                  return (
                    <div key={line.id} className="line-row-card form-grid-2">
                      <div>
                        <strong>
                          {setDef
                            ? `Set ${setDef.name} (${line.colourCode ?? ""})`
                            : sku
                              ? `${sku.styleCode} ${sku.colour} ${sku.size}`
                              : line.id.slice(0, 8)}
                        </strong>
                        <small className="line-meta">
                          <span>Ordered: {line.quantityOrdered}</span>
                          <span>Received: {line.quantityReceived}</span>
                          <span>Remaining: {remaining}</span>
                        </small>
                      </div>
                      <label className="line-qty-field">
                        <span>Quantity</span>
                        <input
                          type="number"
                          min={0}
                          max={Math.max(0, remaining)}
                          value={lineQtys[line.id] ?? ""}
                          placeholder="0"
                          onChange={(e) =>
                            setLineQtys((prev) => ({ ...prev, [line.id]: e.target.value }))
                          }
                        />
                      </label>
                    </div>
                  );
                })}
              </div>
            )}
            <button className="primary-btn" type="submit" disabled={!selectedPo}>
              Post Goods Receipt
            </button>
          </form>
        </article>
      </section>
    </main>
  );
}
