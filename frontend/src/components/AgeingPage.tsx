import { useEffect, useState } from "react";
import {
  downloadAgeingPdf,
  fetchAgeingList,
  moveAgeingToOutlet,
  type AgeingItemRecord,
} from "../api/modules";

export default function AgeingPage() {
  const [items, setItems] = useState<AgeingItemRecord[]>([]);
  const [outletName, setOutletName] = useState<string>("OUT");
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function loadAgeing() {
    try {
      const report = await fetchAgeingList();
      setItems(report.items);
      if (report.outletSite) {
        setOutletName(`${report.outletSite.code} (${report.outletSite.name})`);
      }
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to load ageing list.");
    }
  }

  useEffect(() => {
    void loadAgeing();
  }, []);

  async function handlePrintPdf() {
    try {
      const blob = await downloadAgeingPdf();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "PDF download failed.");
    }
  }

  async function handleMoveToOutlet(item: AgeingItemRecord) {
    setError(null);
    setStatusMessage(null);
    try {
      await moveAgeingToOutlet({
        fromSiteId: item.siteId,
        lines: [{ skuId: item.skuId, quantity: item.onHand }],
      });
      setStatusMessage(
        `Created transfer of ${item.onHand} pc (${item.styleCode} ${item.colourCode} ${item.sizeCode}) from ${item.siteCode} to ${outletName}.`,
      );
      await loadAgeing();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to transfer to outlet.");
    }
  }

  return (
    <main className="page-content">
      <section className="page-heading">
        <div>
          <p className="eyebrow">SEASON AGEING & MARKDOWN LIST</p>
          <h1>Stock older than 90 days across non-outlet sites.</h1>
          <p className="heading-copy">
            Measured from first receipt of style+colour anywhere in the group. Outlet stock is excluded. Target outlet: {outletName}.
          </p>
        </div>
        <button type="button" className="primary-btn" onClick={() => void handlePrintPdf()}>
          Download Printable PDF
        </button>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {statusMessage && <div className="status-banner" role="status">{statusMessage}</div>}

      <section className="panel">
        {items.length === 0 ? (
          <p className="muted-copy">No non-outlet stock exceeds 90 days since first receipt.</p>
        ) : (
          <div className="stock-grid-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Style</th>
                  <th>Colour / Size</th>
                  <th>Season</th>
                  <th>Site</th>
                  <th>MRP</th>
                  <th>On Hand</th>
                  <th>First Receipt</th>
                  <th>Age</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={`${item.skuId}:${item.siteId}`}>
                    <td><strong>{item.styleCode}</strong><br /><small>{item.styleName}</small></td>
                    <td>{item.colourCode} / {item.sizeCode}</td>
                    <td>{item.season ?? "—"}</td>
                    <td>{item.siteCode} — {item.siteName}</td>
                    <td>{item.mrp != null ? `Rs. ${item.mrp}` : "—"}</td>
                    <td><strong>{item.onHand}</strong></td>
                    <td>{item.firstReceiptAt.slice(0, 10)}</td>
                    <td><span className="quiet-tag">{item.ageDays}d</span></td>
                    <td>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => void handleMoveToOutlet(item)}
                      >
                        Move to Outlet
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
