import { useRef, useState, type FormEvent } from "react";
import {
  dispatchTransfer,
  type DispatchedTransfer,
  type DispatchTransferInput,
} from "./api/transfers";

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
  const [fromSiteId, setFromSiteId] = useState("");
  const [toSiteId, setToSiteId] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [lines, setLines] = useState<TransferLineDraft[]>([emptyLine(1)]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dispatched, setDispatched] = useState<DispatchedTransfer | null>(null);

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

  async function submitDispatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
        lines: parsedLines,
      });
      setDispatched(result);
      setLines([emptyLine(nextLineKey.current++)]);
      setVehicle("");
    } catch (reason: unknown) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The transfer could not be dispatched.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main id="transfers" className="page-content transfer-page">
      <section className="page-heading">
        <div>
          <p className="eyebrow">KASHVI APPAREL RETAIL / TRANSFERS</p>
          <h1>Move stock between sites.</h1>
          <p className="heading-copy">
            Dispatch records the outgoing pieces in the stock ledger. The
            destination confirms receipt as a separate step.
          </p>
        </div>
        <div className="release-stamp">
          <span className="stamp-top">TRANSFER</span>
          <span className="stamp-bottom">DISPATCH</span>
          <span className="stamp-line" />
          <span className="stamp-caption">LEDGER POSTED</span>
        </div>
      </section>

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
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting}
                  value={fromSiteId}
                  onChange={(event) => setFromSiteId(event.target.value)}
                  placeholder="Site UUID"
                  required
                />
              </div>
              <div className="transfer-field">
                <label htmlFor="to-site-id">To site ID</label>
                <input
                  id="to-site-id"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting}
                  value={toSiteId}
                  onChange={(event) => setToSiteId(event.target.value)}
                  placeholder="Site UUID"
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
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    value={line.skuId}
                    onChange={(event) =>
                      updateLine(line.key, "skuId", event.target.value)
                    }
                    placeholder="SKU UUID"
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
              <p>Dispatch is final. Corrections must be recorded as reversals.</p>
              <button className="dispatch-button" type="submit" disabled={submitting}>
                {submitting ? "Dispatching..." : "Dispatch transfer"}
              </button>
            </div>
          </form>

          {dispatched && (
            <section className="transfer-success" role="status" aria-live="polite">
              <p className="eyebrow">DISPATCH RECORDED</p>
              <h3>Transfer is in transit</h3>
              <p>
                Transfer <code>{dispatched.id}</code> is now{" "}
                {dispatched.status.toLowerCase()}. {dispatched.lines.length}{" "}
                ledger line{dispatched.lines.length === 1 ? "" : "s"} recorded.
              </p>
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

      <footer className="page-footer">
        <span>StockRoom <span className="footer-separator">/</span> Transfers</span>
        <span>Dispatch creates append-only ledger movements</span>
      </footer>
    </main>
  );
}
