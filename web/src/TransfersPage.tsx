import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  createStockRequest,
  fulfillStockRequest,
  listSites,
  listStockRequests,
  searchProducts,
  type ProductStyle,
  type SiteRecord,
  type StockRequestRecord,
} from "./api/modules";
import {
  dispatchTransfer,
  type DispatchTransferInput,
  type TransferRecord,
} from "./api/transfers";
import TransferReceivePanel from "./TransferReceivePanel";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxQuantity = 2_147_483_647;

interface TransferLineDraft {
  key: number;
  skuId: string;
  quantity: string;
}

function emptyLine(key: number): TransferLineDraft {
  return { key, skuId: "", quantity: "" };
}

export default function TransfersPage() {
  const nextLineKey = useRef(2);
  const [tab, setTab] = useState<"dispatch" | "receive" | "requests">("dispatch");
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [products, setProducts] = useState<ProductStyle[]>([]);
  const [requests, setRequests] = useState<StockRequestRecord[]>([]);
  const [reqFromSiteId, setReqFromSiteId] = useState("");
  const [reqToSiteId, setReqToSiteId] = useState("");
  const [reqSkuId, setReqSkuId] = useState("");
  const [reqQty, setReqQty] = useState("2");
  const [reqNote, setReqNote] = useState("");
  const [reqMessage, setReqMessage] = useState<string | null>(null);
  const [reqError, setReqError] = useState<string | null>(null);

  const [fromSiteId, setFromSiteId] = useState("");
  const [toSiteId, setToSiteId] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [lines, setLines] = useState<TransferLineDraft[]>([emptyLine(1)]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dispatched, setDispatched] = useState<TransferRecord | null>(null);
  const [handoffTransfer, setHandoffTransfer] = useState<TransferRecord | null>(
    null,
  );

  async function loadCatalogueAndRequests() {
    try {
      const [s, p, r] = await Promise.all([
        listSites().catch(() => [] as SiteRecord[]),
        searchProducts().catch(() => [] as ProductStyle[]),
        listStockRequests().catch(() => [] as StockRequestRecord[]),
      ]);
      setSites(s);
      setProducts(p);
      setRequests(r);
      const gdn = s.find((item) => item.type === "GODOWN") ?? s[0];
      const store = s.find((item) => item.type === "STORE") ?? s[1] ?? s[0];
      if (!reqFromSiteId && gdn) setReqFromSiteId(gdn.id);
      if (!reqToSiteId && store) setReqToSiteId(store.id);
      const firstSku = p.flatMap((prod) => prod.variants)[0];
      if (!reqSkuId && firstSku) setReqSkuId(firstSku.id);
    } catch {
      // Optional directory helpers; raw UUIDs remain usable in dev mode.
    }
  }

  useEffect(() => {
    void loadCatalogueAndRequests();
  }, []);

  function updateLine(
    key: number,
    field: "skuId" | "quantity",
    value: string,
  ) {
    setLines((current) =>
      current.map((line) =>
        line.key === key ? { ...line, [field]: value } : line,
      ),
    );
  }

  function addLine() {
    const key = nextLineKey.current++;
    setLines((current) => [...current, emptyLine(key)]);
  }

  function removeLine(key: number) {
    setLines((current) =>
      current.length > 1 ? current.filter((line) => line.key !== key) : current,
    );
  }

  async function submitTransfer(asDraft: boolean) {
    setError(null);
    setDispatched(null);

    const normalizedFromSiteId = fromSiteId.trim().toLowerCase();
    const normalizedToSiteId = toSiteId.trim().toLowerCase();
    if (!uuidPattern.test(normalizedFromSiteId)) {
      setError("Enter a valid sender site ID (UUID).");
      return;
    }
    if (!uuidPattern.test(normalizedToSiteId)) {
      setError("Enter a valid receiver site ID (UUID).");
      return;
    }
    if (normalizedFromSiteId === normalizedToSiteId) {
      setError("Sender and receiver sites must be different.");
      return;
    }

    const parsedLines: DispatchTransferInput["lines"] = [];
    for (const [index, line] of lines.entries()) {
      const skuId = line.skuId.trim().toLowerCase();
      if (!uuidPattern.test(skuId)) {
        setError(`Line ${index + 1}: enter a valid SKU ID (UUID).`);
        return;
      }

      const quantity = Number(line.quantity);
      if (
        !/^\d+$/.test(line.quantity) ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > maxQuantity
      ) {
        setError(`Line ${index + 1}: quantity must be a positive whole number.`);
        return;
      }
      parsedLines.push({ skuId, quantity });
    }

    setSubmitting(true);
    try {
      const result = await dispatchTransfer({
        fromSiteId: normalizedFromSiteId,
        toSiteId: normalizedToSiteId,
        ...(vehicle.trim() ? { vehicle: vehicle.trim() } : {}),
        ...(asDraft ? { draft: true } : {}),
        lines: parsedLines,
      });
      setDispatched(result);
      setHandoffTransfer(result);
      setLines([emptyLine(nextLineKey.current++)]);
      setVehicle("");
    } catch (reason: unknown) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The transfer could not be submitted.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function submitDispatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitTransfer(false);
  }

  return (
    <main id="transfers" className="page-content transfer-page">
      <section className="page-heading">
        <div>
          <p className="eyebrow">KASHVI APPAREL RETAIL / TRANSFERS</p>
          <h1>Move stock between sites.</h1>
          <p className="heading-copy">
            Dispatch records outgoing pieces in the stock ledger. The
            destination receives lines, logs shortfalls, closes review, and
            generates the delivery challan PDF.
          </p>
        </div>
        <div className="release-stamp">
          <span className="stamp-top">TRANSFER</span>
          <span className="stamp-bottom">
            {tab === "dispatch" ? "DISPATCH" : tab === "receive" ? "RECEIVE" : "REQUESTS"}
          </span>
          <span className="stamp-line" />
          <span className="stamp-caption">LEDGER POSTED</span>
        </div>
      </section>

      <datalist id="transfer-site-options">
        {sites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.code ?? s.name} — {s.name} ({s.type})
          </option>
        ))}
      </datalist>
      <datalist id="transfer-sku-options">
        {products.flatMap((p) =>
          p.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {p.code ?? p.name} / {v.colour} / {v.size} ({v.code})
            </option>
          )),
        )}
      </datalist>

      <div className="transfer-tabs" role="tablist" aria-label="Transfer workflows">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "dispatch"}
          className={`transfer-tab ${tab === "dispatch" ? "active" : ""}`}
          onClick={() => setTab("dispatch")}
        >
          Dispatch transfer
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "receive"}
          className={`transfer-tab ${tab === "receive" ? "active" : ""}`}
          onClick={() => setTab("receive")}
        >
          Receive, shortfalls &amp; challan
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "requests"}
          className={`transfer-tab ${tab === "requests" ? "active" : ""}`}
          onClick={() => setTab("requests")}
        >
          Store stock requests
        </button>
      </div>

      {tab === "dispatch" ? (
      <section className="transfer-layout">
        <article className="panel transfer-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">NEW TRANSFER</p>
              <h2>Dispatch pieces</h2>
            </div>
            <span className="quiet-tag">POSTS STOCK MOVEMENTS</span>
          </div>

          <p className="transfer-intro">
            Enter site and SKU IDs from the approved catalogue. The server
            checks your role, site access, and available stock before dispatch.
          </p>

          <form className="transfer-form" onSubmit={(event) => void submitDispatch(event)}>
            <div className="transfer-site-grid">
              <div className="transfer-field">
                <label htmlFor="from-site-id">From site ID</label>
                <input
                  id="from-site-id"
                  list="transfer-site-options"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting}
                  value={fromSiteId}
                  onChange={(event) => setFromSiteId(event.target.value)}
                  placeholder="Site UUID or pick from list"
                  required
                />
              </div>
              <div className="transfer-field">
                <label htmlFor="to-site-id">To site ID</label>
                <input
                  id="to-site-id"
                  list="transfer-site-options"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting}
                  value={toSiteId}
                  onChange={(event) => setToSiteId(event.target.value)}
                  placeholder="Site UUID or pick from list"
                  required
                />
              </div>
            </div>

            <div className="transfer-field">
              <label htmlFor="transfer-vehicle">Vehicle (optional)</label>
              <input
                id="transfer-vehicle"
                maxLength={120}
                disabled={submitting}
                value={vehicle}
                onChange={(event) => setVehicle(event.target.value)}
                placeholder="Vehicle or dispatch reference"
              />
            </div>

            <fieldset className="transfer-lines">
              <legend>Items to dispatch</legend>
              <div className="transfer-line-head" aria-hidden="true">
                <span>SKU ID</span>
                <span>Quantity</span>
                <span />
              </div>
              {lines.map((line, index) => (
                <div className="transfer-line-row" key={line.key}>
                  <label className="visually-hidden" htmlFor={`sku-${line.key}`}>
                    Line {index + 1} SKU ID
                  </label>
                  <input
                    id={`sku-${line.key}`}
                    list="transfer-sku-options"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    value={line.skuId}
                    onChange={(event) =>
                      updateLine(line.key, "skuId", event.target.value)
                    }
                    placeholder="SKU UUID or pick from list"
                    required
                  />
                  <label
                    className="visually-hidden"
                    htmlFor={`quantity-${line.key}`}
                  >
                    Line {index + 1} quantity
                  </label>
                  <input
                    id={`quantity-${line.key}`}
                    type="number"
                    min="1"
                    max={maxQuantity}
                    step="1"
                    disabled={submitting}
                    value={line.quantity}
                    onChange={(event) =>
                      updateLine(line.key, "quantity", event.target.value)
                    }
                    placeholder="0"
                    required
                  />
                  <button
                    className="remove-line-button"
                    type="button"
                    onClick={() => removeLine(line.key)}
                    disabled={lines.length === 1 || submitting}
                    aria-label={`Remove line ${index + 1}`}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                className="add-line-button"
                type="button"
                onClick={addLine}
                disabled={submitting}
              >
                + Add another SKU
              </button>
            </fieldset>

            {error && (
              <p className="transfer-error" role="alert">
                {error}
              </p>
            )}

            <div className="transfer-submit-row">
              <p>Save as a draft before shipping, or dispatch immediately to deduct available stock and move pieces in transit.</p>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="secondary-btn"
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitTransfer(true)}
                >
                  Save Draft
                </button>
                <button className="dispatch-button" type="submit" disabled={submitting}>
                  {submitting ? "Dispatching..." : "Dispatch transfer"}
                </button>
              </div>
            </div>
          </form>

          {dispatched && (
            <section className="transfer-success" role="status" aria-live="polite">
              <p className="eyebrow">
                {dispatched.status === "DRAFT" ? "DRAFT SAVED" : "DISPATCH RECORDED"}
              </p>
              <h3>
                {dispatched.status === "DRAFT"
                  ? "Transfer saved as draft (not yet in transit)"
                  : "Transfer is in transit"}
              </h3>
              <p>
                Transfer <code>{dispatched.id}</code> is now{" "}
                {dispatched.status.toLowerCase()}. {dispatched.lines.length}{" "}
                line{dispatched.lines.length === 1 ? "" : "s"} recorded.
              </p>
              <button
                type="button"
                className="add-line-button"
                onClick={() => {
                  setHandoffTransfer(dispatched);
                  setTab("receive");
                }}
              >
                Open in Receive &amp; Challan →
              </button>
            </section>
          )}
        </article>

        <aside className="panel transfer-guidance">
          <p className="eyebrow">BEFORE YOU DISPATCH</p>
          <h2>Stock moves only after checks pass.</h2>
          <ul>
            <li>Both sites must be different and assigned to your account.</li>
            <li>Your role must be allowed to dispatch transfers.</li>
            <li>Held, tailor, or unavailable pieces cannot be dispatched.</li>
          </ul>
          <p className="transfer-guidance-note">
            Site and SKU pickers will replace these ID fields when the verified
            site and catalogue integrations are available.
          </p>
        </aside>
      </section>
      ) : tab === "receive" ? (
        <TransferReceivePanel initialTransfer={handoffTransfer} />
      ) : (
        <section className="workspace-split">
          <article className="panel">
            <h3>Request stock from Godown</h3>
            {reqError && <div className="error-banner" role="alert">{reqError}</div>}
            {reqMessage && <div className="status-banner" role="status">{reqMessage}</div>}
            <form
              className="stacked-form"
              onSubmit={async (e) => {
                e.preventDefault();
                setReqError(null);
                setReqMessage(null);
                try {
                  await createStockRequest({
                    fromSiteId: reqFromSiteId,
                    toSiteId: reqToSiteId,
                    skuId: reqSkuId,
                    quantityRequested: Number(reqQty),
                    note: reqNote.trim() || undefined,
                  });
                  setReqNote("");
                  setReqMessage("Stock request sent to source site.");
                  await loadCatalogueAndRequests();
                } catch (err) {
                  setReqError(err instanceof Error ? err.message : "Failed to submit stock request.");
                }
              }}
            >
              <div className="form-grid-2">
                <label>
                  <span>From (Godown / Site)</span>
                  <select value={reqFromSiteId} onChange={(e) => setReqFromSiteId(e.target.value)} required>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>{s.code ?? s.name} — {s.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Requesting Store</span>
                  <select value={reqToSiteId} onChange={(e) => setReqToSiteId(e.target.value)} required>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>{s.code ?? s.name} — {s.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="form-grid-2">
                <label>
                  <span>SKU Variant</span>
                  <select value={reqSkuId} onChange={(e) => setReqSkuId(e.target.value)} required>
                    {products.flatMap((p) =>
                      p.variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {p.code ?? p.name} / {v.colour} / {v.size}
                        </option>
                      )),
                    )}
                  </select>
                </label>
                <label>
                  <span>Quantity Needed</span>
                  <input type="number" min={1} value={reqQty} onChange={(e) => setReqQty(e.target.value)} required />
                </label>
              </div>
              <input placeholder="Note (optional)" value={reqNote} onChange={(e) => setReqNote(e.target.value)} />
              <button className="primary-btn" type="submit">Send Stock Request</button>
            </form>
          </article>

          <article className="panel">
            <h3>Pending & Fulfilled Store Requests</h3>
            <div className="line-list">
              {requests.length === 0 ? (
                <p className="muted-copy">No store stock requests yet.</p>
              ) : (
                requests.map((req) => (
                  <div key={req.id} className="line-row-card">
                    <div>
                      <strong>
                        {(sites.find((s) => s.id === req.fromSiteId)?.code ?? req.fromSiteId.slice(0, 8))} →{" "}
                        {(sites.find((s) => s.id === req.toSiteId)?.code ?? req.toSiteId.slice(0, 8))} · {req.quantityRequested} pc
                      </strong>
                      <small>
                        Status: {req.status} {req.note ? `· ${req.note}` : ""}
                      </small>
                    </div>
                    {req.status === "PENDING" && (
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={async () => {
                          setReqError(null);
                          try {
                            await fulfillStockRequest(req.id);
                            setReqMessage("Fulfilled request and dispatched transfer.");
                            await loadCatalogueAndRequests();
                          } catch (err) {
                            setReqError(err instanceof Error ? err.message : "Fulfillment failed.");
                          }
                        }}
                      >
                        Dispatch &amp; Fulfill
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </article>
        </section>
      )}

      <footer className="page-footer">
        <span>StockRoom <span className="footer-separator">/</span> Transfers</span>
        <span>Dispatch creates append-only ledger movements</span>
      </footer>
    </main>
  );
}
