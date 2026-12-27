import { useEffect, useState, type FormEvent } from "react";
import {
  createHold,
  createTailorAllocation,
  expireHoldsNow,
  extendHoldById,
  listHolds,
  listSites,
  listSorLots,
  listTailorAllocations,
  releaseHoldById,
  returnTailorAllocation,
  searchProducts,
  type CustomerHoldRecord,
  type ProductStyle,
  type SiteRecord,
  type TailorAllocationRecord,
} from "../api/modules";

export default function HoldsTailorPage() {
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [products, setProducts] = useState<ProductStyle[]>([]);
  const [holds, setHolds] = useState<CustomerHoldRecord[]>([]);
  const [allocations, setAllocations] = useState<TailorAllocationRecord[]>([]);
  const [sorSkuIds, setSorSkuIds] = useState<Set<string>>(new Set());
  const [siteId, setSiteId] = useState("");
  const [skuId, setSkuId] = useState("");

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [holdQty, setHoldQty] = useState("1");
  const [holdOwnership, setHoldOwnership] = useState<"" | "OWNED" | "SALE_OR_RETURN">("");

  const [tailorName, setTailorName] = useState("");
  const [tailorQty, setTailorQty] = useState("1");
  const [tailorOwnership, setTailorOwnership] = useState<"" | "OWNED" | "SALE_OR_RETURN">("");
  const [dueBackAt, setDueBackAt] = useState(
    new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10),
  );

  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function loadAll() {
    try {
      const [s, p, h, t, lots] = await Promise.all([
        listSites(),
        searchProducts(),
        listHolds(),
        listTailorAllocations(),
        listSorLots().catch(() => []),
      ]);
      setSites(s);
      setProducts(p);
      setHolds(h);
      setAllocations(t);
      setSorSkuIds(new Set(lots.map((l) => l.skuId)));
      if (!siteId && s[0]) setSiteId(s[0].id);
      const firstVariant = p.flatMap((prod) => prod.variants)[0];
      if (!skuId && firstVariant) setSkuId(firstVariant.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to load holds & tailor list.");
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const allVariants = products.flatMap((p) =>
    p.variants.map((v) => ({
      ...v,
      label: `${p.code ?? p.name} / ${v.colour} / ${v.size}`,
    })),
  );
  const variantLabelById = new Map(allVariants.map((v) => [v.id, v.label]));
  const siteLabelById = new Map(sites.map((s) => [s.id, s.code ?? s.name]));

  async function handleCreateHold(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    try {
      await createHold({
        siteId,
        skuId,
        quantity: Number(holdQty),
        customerName,
        customerPhone,
        ...(holdOwnership ? { ownershipType: holdOwnership } : {}),
      });
      setCustomerName("");
      setCustomerPhone("");
      setStatusMessage("3-day customer hold placed and excluded from available stock.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to place hold.");
    }
  }

  async function handleAllocateTailor(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    try {
      await createTailorAllocation({
        siteId,
        skuId,
        quantity: Number(tailorQty),
        tailorName,
        dueBackAt: new Date(dueBackAt).toISOString(),
        ...(tailorOwnership ? { ownershipType: tailorOwnership } : {}),
      });
      setTailorName("");
      setStatusMessage("Piece allocated to tailor and excluded from available stock.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign to tailor.");
    }
  }

  return (
    <main className="page-content">
      <section className="page-heading">
        <div>
          <p className="eyebrow">CUSTOMER HOLDS & TAILOR ALLOCATIONS</p>
          <h1>Reserve pieces with strict expiry & availability.</h1>
          <p className="heading-copy">
            Holds last 3 days inclusive and may be extended once by +2 days by a Store Manager. Items on hold or at tailor cannot be transferred or sold from available stock.
          </p>
        </div>
        <button
          type="button"
          className="secondary-btn"
          onClick={async () => {
            const res = await expireHoldsNow();
            setStatusMessage(`Expired ${res.count} due customer hold(s).`);
            await loadAll();
          }}
        >
          Run Hold Expiry Now
        </button>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {statusMessage && <div className="status-banner" role="status">{statusMessage}</div>}

      <section className="workspace-split">
        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">01 / CUSTOMER HOLD</p>
              <h3>Reserve garment for customer</h3>
            </div>
          </div>
          <form className="stacked-form" onSubmit={handleCreateHold}>
            <div className="form-grid-2">
              <label>
                <span>Store / Site</span>
                <select value={siteId} onChange={(e) => setSiteId(e.target.value)} required>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>{s.code ?? s.name} — {s.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Quantity</span>
                <input type="number" min={1} value={holdQty} onChange={(e) => setHoldQty(e.target.value)} required />
              </label>
            </div>
            <div className="form-grid-2">
              <label>
                <span>SKU Variant</span>
                <select value={skuId} onChange={(e) => setSkuId(e.target.value)} required>
                  {allVariants.map((v) => (
                    <option key={v.id} value={v.id}>{v.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Stock Ownership</span>
                <select
                  value={holdOwnership}
                  onChange={(e) =>
                    setHoldOwnership(e.target.value as "" | "OWNED" | "SALE_OR_RETURN")
                  }
                >
                  <option value="">Auto (Detect Owned / SOR)</option>
                  <option value="OWNED">OWNED</option>
                  <option value="SALE_OR_RETURN">SALE_OR_RETURN (SOR)</option>
                </select>
              </label>
            </div>
            <div className="form-grid-2">
              <label>
                <span>Customer Name</span>
                <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
              </label>
              <label>
                <span>Phone Number</span>
                <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} required />
              </label>
            </div>
            <button className="primary-btn" type="submit">Place 3-Day Hold</button>
          </form>

          <div className="line-list" style={{ marginTop: 14 }}>
            {holds.map((h) => (
              <div key={h.id} className="line-row-card">
                <div>
                  <strong>
                    {h.customerName} ({h.customerPhone}) · {h.quantity} pc{" "}
                    <span className="quiet-tag">
                      {h.ownershipType === "SALE_OR_RETURN" || sorSkuIds.has(h.skuId)
                        ? "SOR"
                        : "OWNED"}
                    </span>
                  </strong>
                  <small>
                    {variantLabelById.get(h.skuId) ?? h.skuId} @ {siteLabelById.get(h.siteId) ?? h.siteId} ·{" "}
                    {h.status} · Expires {h.expiresAt.slice(0, 10)} (Ext: {h.extendedCount}/1)
                  </small>
                </div>
                {h.status === "ACTIVE" && (
                  <div className="row-actions">
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={h.extendedCount >= 1}
                      onClick={async () => {
                        try {
                          await extendHoldById(h.id);
                          setStatusMessage("Hold extended by 2 days.");
                          await loadAll();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "Could not extend hold.");
                        }
                      }}
                    >
                      +2d Extend
                    </button>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={async () => {
                        await releaseHoldById(h.id);
                        setStatusMessage("Hold released.");
                        await loadAll();
                      }}
                    >
                      Release
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </article>

        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">02 / TAILOR ALLOCATIONS</p>
              <h3>Send for alteration & mark returned</h3>
            </div>
          </div>
          <form className="stacked-form" onSubmit={handleAllocateTailor}>
            <div className="form-grid-2">
              <label>
                <span>Tailor Name</span>
                <input value={tailorName} onChange={(e) => setTailorName(e.target.value)} placeholder="Ramesh Master" required />
              </label>
              <label>
                <span>Due Back Date</span>
                <input type="date" value={dueBackAt} onChange={(e) => setDueBackAt(e.target.value)} required />
              </label>
            </div>
            <label>
              <span>SKU Variant</span>
              <select value={skuId} onChange={(e) => setSkuId(e.target.value)} required>
                {allVariants.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </select>
            </label>
            <div className="form-grid-2">
              <label>
                <span>Quantity</span>
                <input type="number" min={1} value={tailorQty} onChange={(e) => setTailorQty(e.target.value)} required />
              </label>
              <label>
                <span>Stock Ownership</span>
                <select
                  value={tailorOwnership}
                  onChange={(e) =>
                    setTailorOwnership(e.target.value as "" | "OWNED" | "SALE_OR_RETURN")
                  }
                >
                  <option value="">Auto (Detect Owned / SOR)</option>
                  <option value="OWNED">OWNED</option>
                  <option value="SALE_OR_RETURN">SALE_OR_RETURN (SOR)</option>
                </select>
              </label>
            </div>
            <button className="primary-btn" type="submit">Allocate to Tailor</button>
          </form>

          <div className="line-list" style={{ marginTop: 14 }}>
            {(() => {
              const byTailor = new Map<string, number>();
              for (const a of allocations) {
                if (a.status === "AT_TAILOR") {
                  byTailor.set(a.tailorName, (byTailor.get(a.tailorName) ?? 0) + a.quantity);
                }
              }
              if (byTailor.size === 0) return null;
              return (
                <div className="status-banner" style={{ marginBottom: 4 }}>
                  <strong>Pieces held by tailor:</strong>{" "}
                  {Array.from(byTailor.entries())
                    .map(([name, qty]) => `${name} (${qty} pc)`)
                    .join(" · ")}
                </div>
              );
            })()}
            {allocations.map((a) => (
              <div key={a.id} className="line-row-card">
                <div>
                  <strong>
                    {a.tailorName} · {a.quantity} pc{" "}
                    <span className="quiet-tag">
                      {a.ownershipType === "SALE_OR_RETURN" || sorSkuIds.has(a.skuId)
                        ? "SOR"
                        : "OWNED"}
                    </span>
                  </strong>
                  <small>
                    {variantLabelById.get(a.skuId) ?? a.skuId} @ {siteLabelById.get(a.siteId) ?? a.siteId} ·{" "}
                    {a.status} · Due {a.dueBackAt.slice(0, 10)}
                  </small>
                </div>
                {a.status === "AT_TAILOR" && (
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={async () => {
                      await returnTailorAllocation(a.id);
                      setStatusMessage("Garment marked returned from tailor.");
                      await loadAll();
                    }}
                  >
                    Mark Returned
                  </button>
                )}
              </div>
            ))}
          </div>
        </article>
      </section>
    </main>
  );
}
