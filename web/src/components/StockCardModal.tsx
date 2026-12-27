import { useEffect, useState, type FormEvent } from "react";
import { listSorLots } from "../api/modules";
import {
  fetchStockCard,
  submitDailySale,
  submitStockAdjustment,
  type StockCardMovement,
  type StockRow,
} from "../api/stock";

const REASONS = [
  "damaged",
  "stained",
  "theft_suspected",
  "miscount",
  "found",
  "sample",
  "other",
] as const;

interface StockCardModalProps {
  row: StockRow;
  onClose: () => void;
  onChanged: () => void;
}

export default function StockCardModal({ row, onClose, onChanged }: StockCardModalProps) {
  const [movements, setMovements] = useState<StockCardMovement[]>([]);
  const [isSor, setIsSor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [saleQty, setSaleQty] = useState("1");
  const [adjDelta, setAdjDelta] = useState("-1");
  const [adjReason, setAdjReason] = useState<string>("damaged");
  const [adjNote, setAdjNote] = useState("");

  async function loadCard() {
    try {
      const [card, lots] = await Promise.all([
        fetchStockCard(row.skuId, row.siteId),
        listSorLots({ siteId: row.siteId }).catch(() => []),
      ]);
      setMovements(card.movements);
      setIsSor(lots.some((l) => l.skuId === row.skuId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stock card.");
    }
  }

  useEffect(() => {
    void loadCard();
  }, [row.skuId, row.siteId]);

  async function handleSale(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await submitDailySale({
        siteId: row.siteId,
        lines: [{ skuId: row.skuId, quantity: Number(saleQty) }],
      });
      setStatusMessage(`Recorded sale of ${saleQty} piece(s).`);
      await loadCard();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sale entry failed.");
    }
  }

  async function handleAdjust(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await submitStockAdjustment({
        siteId: row.siteId,
        skuId: row.skuId,
        quantityDelta: Number(adjDelta),
        reason: adjReason,
        note: adjNote.trim() || undefined,
      });
      setStatusMessage("Adjustment appended to ledger.");
      setAdjNote("");
      await loadCard();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Adjustment failed.");
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Stock card and actions">
      <div className="modal-panel">
        <div className="modal-header">
          <div>
            <p className="eyebrow">
              STOCK CARD · {row.siteCode ?? row.siteName ?? row.siteId} ·{" "}
              <span className="quiet-tag">{isSor ? "SOR · CONSIGNMENT" : "OWNED STOCK"}</span>
            </p>
            <h3>{row.styleCode ?? "SKU"} · {row.colourCode} / {row.sizeCode}</h3>
          </div>
          <button type="button" className="secondary-btn" onClick={onClose}>Close</button>
        </div>

        <p className="stock-metric-key">
          On Hand: <strong>{row.on_hand}</strong> · On Hold: <strong>{row.on_hold}</strong> · At Tailor: <strong>{row.at_tailor}</strong> · Available: <strong>{row.available}</strong>
        </p>

        {error && <div className="error-banner" role="alert">{error}</div>}
        {statusMessage && <div className="status-banner" role="status">{statusMessage}</div>}

        <div className="workspace-split" style={{ marginBottom: 14 }}>
          <form className="stacked-form" onSubmit={handleSale}>
            <strong>Daily Sold Entry</strong>
            <div className="form-grid-2">
              <input type="number" min={1} value={saleQty} onChange={(e) => setSaleQty(e.target.value)} required />
              <button className="primary-btn" type="submit">Record Sale (-)</button>
            </div>
          </form>

          <form className="stacked-form" onSubmit={handleAdjust}>
            <strong>Manual Adjustment (&gt;20 pcs or &gt;Rs.25k requires Admin)</strong>
            <div className="form-grid-3">
              <input type="number" value={adjDelta} onChange={(e) => setAdjDelta(e.target.value)} required />
              <select value={adjReason} onChange={(e) => setAdjReason(e.target.value)}>
                {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <button className="secondary-btn" type="submit">Post Adjustment</button>
            </div>
            <input
              placeholder="Note (mandatory if reason is 'other')"
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
            />
          </form>
        </div>

        <div className="stock-grid-scroll" style={{ maxHeight: 240, overflowY: "auto" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Type</th>
                <th>Delta</th>
                <th>Balance</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.movementId}>
                  <td>{m.occurredAt.slice(0, 19).replace("T", " ")}</td>
                  <td><span className="quiet-tag">{m.type}</span></td>
                  <td>{m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}</td>
                  <td><strong>{m.runningBalance}</strong></td>
                  <td>{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
