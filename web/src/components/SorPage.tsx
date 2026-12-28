import { useEffect, useState, type FormEvent } from "react";
import {
  createSorReturn,
  getSorReturnDueReport,
  listSites,
  listSorReturns,
  type SiteRecord,
  type SorLotRecord,
  type SorReturnDueReport,
  type SupplierReturnRecord,
  recordSorSale,
} from "../api/modules";

export default function SorPage() {
  const [dueBefore, setDueBefore] = useState(() => {
  const today = new Date();
  const year = today.getFullYear();
  const february15 = new Date(year, 1, 15);
  const nextYear = today <= february15 ? year : year + 1;

  return `${nextYear}-02-15`;
});
  const [report, setReport] = useState<SorReturnDueReport | null>(null);
  const [returns, setReturns] = useState<SupplierReturnRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Record Sale state
  const [saleLotId, setSaleLotId] = useState("");
  const [saleQty, setSaleQty] = useState("1");
  const [saleRef, setSaleRef] = useState("");
  const [saleNote, setSaleNote] = useState("");

  // Supplier Return state
  const [returnSupplier, setReturnSupplier] = useState("");
  const [returnSiteId, setReturnSiteId] = useState("");
  const [returnRef, setReturnRef] = useState("SOR-RET-01");
  const [returnNote, setReturnNote] = useState("");
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});

  async function loadAll(dueDate = dueBefore) {
    try {
      const [rep, retList, siteList] = await Promise.all([
        getSorReturnDueReport(dueDate || undefined),
        listSorReturns(),
        listSites(),
      ]);
      setReport(rep);
      setReturns(retList);
      setSites(siteList);

      const allLots = rep.suppliers.flatMap((s) => s.lots);
      const firstOpenLot = allLots.find((l) => l.remainingDue > 0) ?? allLots[0];
      if (!saleLotId && firstOpenLot) setSaleLotId(firstOpenLot.id);
      if (!returnSupplier && rep.suppliers[0]) setReturnSupplier(rep.suppliers[0].supplier);
      if (!returnSiteId && siteList[0]) {
        const gdn = siteList.find((s) => s.type === "GODOWN") ?? siteList[0];
        if (gdn) setReturnSiteId(gdn.id);
      }
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to load Sale-or-Return workspace.");
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const allLots: SorLotRecord[] = report?.suppliers.flatMap((s) => s.lots) ?? [];
  const totalReceived = report?.suppliers.reduce((s, g) => s + g.totalReceived, 0) ?? 0;
  const totalSold = report?.suppliers.reduce((s, g) => s + g.totalSold, 0) ?? 0;
  const totalReturned = report?.suppliers.reduce((s, g) => s + g.totalReturned, 0) ?? 0;
  const totalDueBack = report?.suppliers.reduce((s, g) => s + g.totalDueBack, 0) ?? 0;

  const returnableLotsForForm = allLots.filter(
    (lot) =>
      lot.remainingDue > 0 &&
      (!returnSupplier || lot.supplier.toLowerCase() === returnSupplier.toLowerCase()) &&
      (!returnSiteId || lot.siteId === returnSiteId),
  );

  async function handleRecordSale(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    try {
      await recordSorSale({
        sorLotId: saleLotId,
        quantity: Number(saleQty),
        reference: saleRef.trim() || undefined,
        note: saleNote.trim() || undefined,
      });
      setSaleRef("");
      setSaleNote("");
      setStatusMessage("Sale-or-Return sold quantity recorded.");
      await loadAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to record SOR sale.");
    }
  }

  async function handleCreateReturn(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    try {
      const lines = returnableLotsForForm
        .map((lot) => ({
          sorLotId: lot.id,
          quantityReturned: Number(returnQtys[lot.id] ?? 0),
        }))
        .filter((line) => line.quantityReturned > 0);

      if (lines.length === 0) {
        throw new Error("Enter a positive return quantity for at least one SOR lot.");
      }

      await createSorReturn({
        supplier: returnSupplier,
        siteId: returnSiteId,
        referenceNumber: returnRef.trim(),
        note: returnNote.trim() || undefined,
        lines,
      });
      setReturnQtys({});
      setReturnNote("");
      setStatusMessage(`Supplier return ${returnRef.trim()} recorded for ${returnSupplier}.`);
      await loadAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to record supplier return.");
    }
  }

  return (
    <main className="page-content">
      <section className="page-heading">
        <div>
          <p className="eyebrow">CONSIGNMENT / WEDDING SEASON SOR</p>
          <h1>Sale-or-Return Lehenga Stock</h1>
          <p className="heading-copy">
            Tracked completely separately from owned inventory. Record sold pieces (payable to supplier), log supplier returns, and generate the 15 Feb return-due list.
          </p>
        </div>
        <button type="button" className="secondary-btn" onClick={() => window.print()}>
          Print Return-Due Report
        </button>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {statusMessage && <div className="status-banner" role="status">{statusMessage}</div>}

      <section className="summary-row summary-row-4" aria-label="Sale-or-Return summary">
        <article className="summary-card">
          <div className="summary-label">SOR RECEIVED</div>
          <div className="summary-value">{totalReceived}</div>
          <div className="summary-foot">Supplier consignment pcs</div>
        </article>
        <article className="summary-card">
          <div className="summary-label">SOLD (PAYABLE)</div>
          <div className="summary-value">{totalSold}</div>
          <div className="summary-foot">Pay supplier for these</div>
        </article>
        <article className="summary-card">
          <div className="summary-label">RETURNED</div>
          <div className="summary-value">{totalReturned}</div>
          <div className="summary-foot">Sent back to suppliers</div>
        </article>
        <article className="summary-card summary-card-accent">
          <div className="summary-label">DUE BACK</div>
          <div className="summary-value">{totalDueBack}</div>
          <div className="summary-foot">Unsold balance to return</div>
        </article>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">SUPPLIER-WISE RETURN-DUE REPORT</p>
            <h2 className="panel-title">What is due back to each supplier</h2>
          </div>
          <div className="inline-filter-row">
            <label>
              <span>Due By Date</span>
              <input
                type="date"
                value={dueBefore}
                onChange={(e) => {
                  const next = e.target.value;
                  setDueBefore(next);
                  void loadAll(next);
                }}
              />
            </label>
            <button type="button" className="secondary-btn" onClick={() => void loadAll(dueBefore)}>
              Refresh Report
            </button>
          </div>
        </div>

        {!report || report.suppliers.length === 0 ? (
          <p className="muted-copy">
            No Sale-or-Return stock lots due on or before {dueBefore || "selected date"}. Create a Sale-or-Return PO under Receiving and post a goods receipt to track supplier stock here.
          </p>
        ) : (
          <div className="line-list">
            {report.suppliers.map((group) => (
              <div key={group.supplier} className="panel" style={{ marginBottom: 12 }}>
                <div className="panel-header">
                  <div>
                    <strong>{group.supplier}</strong>
                    <small style={{ display: "block", color: "#64748b" }}>
                      Earliest Due: {group.earliestDueDate} · Received: {group.totalReceived} · Sold: {group.totalSold} · Returned: {group.totalReturned} · Due Back: {group.totalDueBack} · Payable: Rs. {group.totalPayableAmount.toLocaleString()}
                    </small>
                  </div>
                </div>
                <div className="stock-grid-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Site</th>
                        <th>Style / SKU</th>
                        <th>Colour / Size</th>
                        <th>Due Date</th>
                        <th>Received</th>
                        <th>Sold</th>
                        <th>Returned</th>
                        <th>Due Back</th>
                        <th>Payable (Rs.)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.lots.map((lot) => (
                        <tr key={lot.id}>
                          <td>{lot.siteCode ?? lot.siteName ?? lot.siteId.slice(0, 8)}</td>
                          <td>{lot.styleCode ?? lot.skuCode ?? lot.skuId.slice(0, 8)}</td>
                          <td>{lot.colour ?? "—"} / {lot.size ?? "—"}</td>
                          <td>{lot.returnDueDate}</td>
                          <td>{lot.quantityReceived}</td>
                          <td>{lot.quantitySold}</td>
                          <td>{lot.quantityReturned}</td>
                          <td><strong>{lot.remainingDue}</strong></td>
                          <td>{lot.payableAmount.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="workspace-split">
        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">01 / RECORD SOLD SOR QUANTITY</p>
              <h3>Mark Sale-or-Return pieces sold</h3>
            </div>
          </div>
          <form className="stacked-form" onSubmit={handleRecordSale}>
            <label>
              <span>SOR Lot</span>
              <select value={saleLotId} onChange={(e) => setSaleLotId(e.target.value)} required>
                <option value="">-- Choose SOR Lot --</option>
                {allLots
                  .filter((l) => l.remainingDue > 0)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.supplier} · {l.styleCode ?? l.skuCode} ({l.colour}/{l.size}) @ {l.siteCode ?? l.siteName} · {l.remainingDue} due
                    </option>
                  ))}
              </select>
            </label>
            <div className="form-grid-2">
              <label>
                <span>Sold Quantity</span>
                <input
                  type="number"
                  min={1}
                  value={saleQty}
                  onChange={(e) => setSaleQty(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Bill / POS Ref (optional)</span>
                <input
                  value={saleRef}
                  onChange={(e) => setSaleRef(e.target.value)}
                  placeholder="INV-104"
                />
              </label>
            </div>
            <input
              value={saleNote}
              onChange={(e) => setSaleNote(e.target.value)}
              placeholder="Note (optional)"
            />
            <button className="primary-btn" type="submit" disabled={!saleLotId}>
              Record SOR Sale
            </button>
          </form>
        </article>

        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">02 / SUPPLIER RETURN DISPATCH</p>
              <h3>Return unsold lehengas to supplier</h3>
            </div>
          </div>
          <form className="stacked-form" onSubmit={handleCreateReturn}>
            <div className="form-grid-2">
              <label>
                <span>Supplier</span>
                <select
                  value={returnSupplier}
                  onChange={(e) => setReturnSupplier(e.target.value)}
                  required
                >
                  <option value="">-- Choose Supplier --</option>
                  {(report?.suppliers ?? []).map((s) => (
                    <option key={s.supplier} value={s.supplier}>
                      {s.supplier} ({s.totalDueBack} due)
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>From Site</span>
                <select
                  value={returnSiteId}
                  onChange={(e) => setReturnSiteId(e.target.value)}
                  required
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code ?? s.name} — {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="form-grid-2">
              <label>
                <span>Return Reference No.</span>
                <input
                  value={returnRef}
                  onChange={(e) => setReturnRef(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Return Note (optional)</span>
                <input
                  value={returnNote}
                  onChange={(e) => setReturnNote(e.target.value)}
                  placeholder="Wedding season closeout"
                />
              </label>
            </div>
            <div className="line-list">
              {returnableLotsForForm.length === 0 ? (
                <p className="muted-copy">No returnable SOR lots match this supplier and site.</p>
              ) : (
                returnableLotsForForm.map((lot) => (
                  <div key={lot.id} className="line-row-card">
                    <div>
                      <strong>
                        {lot.styleCode ?? lot.skuCode} · {lot.colour}/{lot.size}
                      </strong>
                      <small>Remaining due back: {lot.remainingDue} pcs (Due {lot.returnDueDate})</small>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={lot.remainingDue}
                      style={{ width: 96 }}
                      placeholder="0"
                      value={returnQtys[lot.id] ?? ""}
                      onChange={(e) =>
                        setReturnQtys((prev) => ({ ...prev, [lot.id]: e.target.value }))
                      }
                    />
                  </div>
                ))
              )}
            </div>
            <button
              className="primary-btn"
              type="submit"
              disabled={returnableLotsForForm.length === 0}
            >
              Submit Supplier Return
            </button>
          </form>
        </article>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">SUPPLIER RETURN HISTORY</p>
            <h3>Completed supplier-wise returns</h3>
          </div>
        </div>
        {returns.length === 0 ? (
          <p className="muted-copy">No supplier returns recorded yet.</p>
        ) : (
          <div className="line-list">
            {returns.map((ret) => (
              <div key={ret.id} className="line-row-card">
                <div>
                  <strong>
                    {ret.referenceNumber} · {ret.supplier} ({ret.totalReturned} pcs)
                  </strong>
                  <small>
                    Site: {ret.siteCode ?? ret.siteName} · {new Date(ret.returnedAt).toLocaleString()}
                    {ret.note ? ` · ${ret.note}` : ""}
                  </small>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
