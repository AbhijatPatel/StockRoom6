import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  type ProductStyle,
  type SiteRecord,
} from "./api/modules";
import {
  closeTransfer,
  dispatchDraftTransfer,
  enqueueChallan,
  fetchChallanPdf,
  getChallanJobStatus,
  getTransfer,
  listTransfers,
  receiveTransfer,
  type TransferRecord,
  type TransferStatus,
} from "./api/transfers";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface ReceiveLineDraft {
  quantityReceived: string;
  shortfallReason: string;
}

interface TransferReceivePanelProps {
  initialTransfer: TransferRecord | null;
  sites?: SiteRecord[];
  products?: ProductStyle[];
}

function buildLineDrafts(
  transfer: TransferRecord,
): Record<string, ReceiveLineDraft> {
  const drafts: Record<string, ReceiveLineDraft> = {};
  for (const line of transfer.lines) {
    drafts[line.id] = {
      quantityReceived: String(
        line.quantityReceived ?? line.quantityDispatched,
      ),
      shortfallReason: line.shortfallReason ?? "",
    };
  }
  return drafts;
}

function formatTimestamp(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

function shortUuid(value: string): string {
  return value.length > 8 ? `${value.slice(0, 8)}…` : value;
}

export default function TransferReceivePanel({
  initialTransfer,
  sites = [],
  products = [],
}: TransferReceivePanelProps) {
  function siteCodeLabel(siteId: string): string {
    const site = sites.find((s) => s.id === siteId);
    return site?.code ?? site?.name ?? shortUuid(siteId);
  }

  function siteFullLabel(siteId: string): string {
    const site = sites.find((s) => s.id === siteId);
    return site ? `${site.code ?? site.name} — ${site.name}` : shortUuid(siteId);
  }

  function skuLabel(skuId: string): string {
    for (const product of products) {
      const variant = product.variants.find((v) => v.id === skuId);
      if (variant) {
        return `${product.code ?? product.name} · ${variant.colour} / ${variant.size}`;
      }
    }
    return shortUuid(skuId);
  }
  const [statusFilter, setStatusFilter] = useState<TransferStatus | "ALL">("ALL");
  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [lookupId, setLookupId] = useState(initialTransfer?.id ?? "");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [selected, setSelected] = useState<TransferRecord | null>(
    initialTransfer,
  );
  const [lineDrafts, setLineDrafts] = useState<Record<string, ReceiveLineDraft>>(
    () => (initialTransfer ? buildLineDrafts(initialTransfer) : {}),
  );
  const [managerNote, setManagerNote] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [dispatchingDraft, setDispatchingDraft] = useState(false);

  const [challanState, setChallanState] = useState<string | null>(null);
  const [challanBusy, setChallanBusy] = useState(false);
  const [challanError, setChallanError] = useState<string | null>(null);
  const [challanPdfUrl, setChallanPdfUrl] = useState<string | null>(null);
  const challanPollAbort = useRef<AbortController | null>(null);
  const pdfObjectUrlRef = useRef<string | null>(null);

  function clearChallanObjectUrl() {
    if (pdfObjectUrlRef.current) {
      URL.revokeObjectURL(pdfObjectUrlRef.current);
      pdfObjectUrlRef.current = null;
    }
    setChallanPdfUrl(null);
  }

  useEffect(() => {
    return () => {
      challanPollAbort.current?.abort();
      if (pdfObjectUrlRef.current) {
        URL.revokeObjectURL(pdfObjectUrlRef.current);
      }
    };
  }, []);

  function selectTransfer(record: TransferRecord) {
    challanPollAbort.current?.abort();
    clearChallanObjectUrl();
    setSelected(record);
    setLookupId(record.id);
    setLineDrafts(buildLineDrafts(record));
    setManagerNote("");
    setActionError(null);
    setActionSuccess(null);
    setChallanState(null);
    setChallanError(null);
    setChallanBusy(false);
  }

  function mergeIntoList(record: TransferRecord) {
    setTransfers((current) => {
      const exists = current.some((item) => item.id === record.id);
      if (!exists) {
        return [record, ...current];
      }
      return current.map((item) => (item.id === record.id ? record : item));
    });
  }

  async function refreshList(filter: TransferStatus | "ALL", signal?: AbortSignal) {
    setListLoading(true);
    setListError(null);
    try {
      const rows = await listTransfers(
        filter === "ALL" ? undefined : filter,
        signal,
      );
      setTransfers(rows);
    } catch (reason: unknown) {
      if (signal?.aborted) return;
      setListError(
        reason instanceof Error ? reason.message : "Could not load transfers.",
      );
    } finally {
      if (!signal?.aborted) {
        setListLoading(false);
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void refreshList(statusFilter, controller.signal);
    return () => controller.abort();
  }, [statusFilter]);

  useEffect(() => {
    if (!initialTransfer) return;
    selectTransfer(initialTransfer);
    mergeIntoList(initialTransfer);
    // Only apply when a newly dispatched transfer is passed in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTransfer?.id]);

  async function handleLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLookupError(null);
    const normalizedId = lookupId.trim().toLowerCase();
    if (!uuidPattern.test(normalizedId)) {
      setLookupError("Enter a valid transfer ID (UUID).");
      return;
    }

    setLookupLoading(true);
    try {
      const record = await getTransfer(normalizedId);
      selectTransfer(record);
      mergeIntoList(record);
    } catch (reason: unknown) {
      setLookupError(
        reason instanceof Error ? reason.message : "Could not load transfer.",
      );
    } finally {
      setLookupLoading(false);
    }
  }

  function updateDraft(
    lineId: string,
    field: keyof ReceiveLineDraft,
    value: string,
  ) {
    setLineDrafts((current) => ({
      ...current,
      [lineId]: {
        ...(current[lineId] ?? { quantityReceived: "", shortfallReason: "" }),
        [field]: value,
      },
    }));
  }

  const dispatchedTotal = selected
    ? selected.lines.reduce((sum, line) => sum + line.quantityDispatched, 0)
    : 0;

  const draftSummary = selected
    ? selected.lines.reduce(
        (acc, line) => {
          const draft = lineDrafts[line.id];
          const parsed = Number(draft?.quantityReceived ?? "");
          const isValidInt =
            /^\d+$/.test(draft?.quantityReceived ?? "") &&
            Number.isSafeInteger(parsed) &&
            parsed >= 0 &&
            parsed <= line.quantityDispatched;
          const received = isValidInt ? parsed : line.quantityDispatched;
          return {
            receivedTotal: acc.receivedTotal + received,
            shortfallTotal:
              acc.shortfallTotal + (line.quantityDispatched - received),
          };
        },
        { receivedTotal: 0, shortfallTotal: 0 },
      )
    : { receivedTotal: 0, shortfallTotal: 0 };

  const requiresManagerNote =
    draftSummary.shortfallTotal * 50 > dispatchedTotal;

  async function handleReceive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;

    setActionError(null);
    setActionSuccess(null);

    const parsedLines = [];
    for (const [index, line] of selected.lines.entries()) {
      const draft = lineDrafts[line.id];
      const rawQty = draft?.quantityReceived.trim() ?? "";
      const qty = Number(rawQty);
      if (
        !/^\d+$/.test(rawQty) ||
        !Number.isSafeInteger(qty) ||
        qty < 0 ||
        qty > line.quantityDispatched
      ) {
        setActionError(
          `Line ${index + 1}: received quantity must be between 0 and ${line.quantityDispatched}.`,
        );
        return;
      }
      const shortfall = line.quantityDispatched - qty;
      const reason = draft?.shortfallReason.trim() ?? "";
      if (shortfall > 0 && !reason) {
        setActionError(
          `Line ${index + 1}: enter a shortfall reason for the ${shortfall} missing piece${shortfall === 1 ? "" : "s"}.`,
        );
        return;
      }
      parsedLines.push({
        transferLineId: line.id,
        quantityReceived: qty,
        ...(shortfall > 0 ? { shortfallReason: reason } : {}),
      });
    }

    if (requiresManagerNote && !managerNote.trim()) {
      setActionError(
        "A store-manager note is required when total shortfall exceeds 1 piece per 50 sent.",
      );
      return;
    }

    setReceiving(true);
    try {
      const updated = await receiveTransfer(selected.id, {
        lines: parsedLines,
        ...(managerNote.trim()
          ? { shortfallManagerNote: managerNote.trim() }
          : {}),
      });
      selectTransfer(updated);
      mergeIntoList(updated);
      setActionSuccess(
        draftSummary.shortfallTotal > 0
          ? `Receipt recorded with a shortfall of ${draftSummary.shortfallTotal} piece${draftSummary.shortfallTotal === 1 ? "" : "s"}. Close the transfer once shortfall review is complete.`
          : "Full receipt recorded in the stock ledger.",
      );
    } catch (reason: unknown) {
      setActionError(
        reason instanceof Error ? reason.message : "Could not record receipt.",
      );
    } finally {
      setReceiving(false);
    }
  }

  async function handleClose() {
    if (!selected) return;
    setActionError(null);
    setActionSuccess(null);
    setClosing(true);
    try {
      const updated = await closeTransfer(selected.id);
      selectTransfer(updated);
      mergeIntoList(updated);
      setActionSuccess("Transfer and shortfall review closed.");
    } catch (reason: unknown) {
      setActionError(
        reason instanceof Error ? reason.message : "Could not close transfer.",
      );
    } finally {
      setClosing(false);
    }
  }

  async function handleDispatchDraft() {
    if (!selected) return;
    setActionError(null);
    setActionSuccess(null);
    setDispatchingDraft(true);
    try {
      const updated = await dispatchDraftTransfer(selected.id);
      selectTransfer(updated);
      mergeIntoList(updated);
      setActionSuccess("Draft transfer dispatched. Stock is now in transit.");
    } catch (reason: unknown) {
      setActionError(
        reason instanceof Error ? reason.message : "Could not dispatch draft transfer.",
      );
    } finally {
      setDispatchingDraft(false);
    }
  }

  async function handleGenerateChallan() {
    if (!selected) return;
    challanPollAbort.current?.abort();
    const controller = new AbortController();
    challanPollAbort.current = controller;

    setChallanBusy(true);
    setChallanError(null);
    setChallanState("queued");

    try {
      const queued = await enqueueChallan(selected.id);
      setChallanState(queued.state);

      for (let attempt = 0; attempt < 20; attempt += 1) {
        if (controller.signal.aborted) return;
        const status = await getChallanJobStatus(
          selected.id,
          queued.jobId,
          controller.signal,
        );
        setChallanState(status.state);

        if (status.state === "completed") {
          const refreshed = await getTransfer(selected.id, controller.signal);
          setSelected(refreshed);
          mergeIntoList(refreshed);
          const blob = await fetchChallanPdf(selected.id, controller.signal);
          clearChallanObjectUrl();
          const url = URL.createObjectURL(blob);
          pdfObjectUrlRef.current = url;
          setChallanPdfUrl(url);
          return;
        }
        if (status.state === "failed") {
          throw new Error(status.error ?? "Challan PDF generation failed.");
        }
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 600);
          controller.signal.addEventListener(
            "abort",
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
      }
      throw new Error("Challan generation timed out. Check status again shortly.");
    } catch (reason: unknown) {
      if (controller.signal.aborted) return;
      setChallanError(
        reason instanceof Error
          ? reason.message
          : "Could not generate challan PDF.",
      );
    } finally {
      if (!controller.signal.aborted) {
        setChallanBusy(false);
      }
    }
  }

  async function handleOpenPdf() {
    if (!selected) return;
    setChallanError(null);
    try {
      let url = challanPdfUrl;
      if (!url) {
        const blob = await fetchChallanPdf(selected.id);
        clearChallanObjectUrl();
        url = URL.createObjectURL(blob);
        pdfObjectUrlRef.current = url;
        setChallanPdfUrl(url);
      }
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (reason: unknown) {
      setChallanError(
        reason instanceof Error
          ? reason.message
          : "Challan PDF is not ready yet.",
      );
    }
  }

  const persistedShortfallTotal = selected
    ? selected.lines.reduce(
        (sum, line) =>
          sum +
          Math.max(0, line.quantityDispatched - (line.quantityReceived ?? 0)),
        0,
      )
    : 0;
  const persistedManagerNote =
    selected?.lines.find((line) => line.shortfallManagerNote)?.shortfallManagerNote ??
    null;

  return (
    <div className="receive-workspace">
      <article className="panel transfer-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">TRANSFER QUEUE</p>
            <h2>Load or select a transfer</h2>
          </div>
          <button
            className="add-line-button"
            type="button"
            onClick={() => void refreshList(statusFilter)}
            disabled={listLoading}
          >
            {listLoading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        <form className="transfer-lookup-form" onSubmit={(event) => void handleLookup(event)}>
          <label className="visually-hidden" htmlFor="lookup-transfer-id">
            Transfer ID
          </label>
          <input
            id="lookup-transfer-id"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste transfer UUID to open directly"
            value={lookupId}
            onChange={(event) => setLookupId(event.target.value)}
          />
          <button className="dispatch-button" type="submit" disabled={lookupLoading}>
            {lookupLoading ? "Loading..." : "Load transfer"}
          </button>
        </form>

        {lookupError && (
          <p className="transfer-error" role="alert">
            {lookupError}
          </p>
        )}

        <div className="transfer-filter-row" role="group" aria-label="Filter transfers by status">
          {(["ALL", "DRAFT", "DISPATCHED", "RECEIVED", "CLOSED"] as const).map((status) => (
            <button
              key={status}
              type="button"
              className={`filter-chip ${statusFilter === status ? "active" : ""}`}
              onClick={() => setStatusFilter(status)}
            >
              {status === "ALL" ? "All" : status}
            </button>
          ))}
        </div>

        {listError && (
          <p className="transfer-error" role="alert">
            {listError}
          </p>
        )}

        {!listError && transfers.length === 0 && !listLoading && (
          <p className="transfer-empty-note">
            No transfers found for your assigned sites.
          </p>
        )}

        {transfers.length > 0 && (
          <ul className="transfer-queue-list">
            {transfers.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`transfer-queue-item ${
                    selected?.id === item.id ? "selected" : ""
                  }`}
                  onClick={() => selectTransfer(item)}
                >
                  <div className="transfer-queue-top">
                    <span className={`status-pill status-${item.status.toLowerCase()}`}>
                      {item.status}
                    </span>
                    <code>{shortUuid(item.id)}</code>
                  </div>
                  <div className="transfer-queue-meta">
                    <span>
                      {siteCodeLabel(item.fromSiteId)} → {siteCodeLabel(item.toSiteId)}
                    </span>
                    <span className="quiet-tag">OWNED</span>
                    <span>
                      {item.lines.length} line{item.lines.length === 1 ? "" : "s"}
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </article>

      {selected ? (
        <article className="panel transfer-panel transfer-detail-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">
                TRANSFER RECORD · <span className="quiet-tag">OWNED STOCK</span>
              </p>
              <h2>
                {selected.challanNumber ?? `Transfer ${shortUuid(selected.id)}`}
              </h2>
            </div>
            <span className={`status-pill status-${selected.status.toLowerCase()}`}>
              {selected.status}
            </span>
          </div>

          <dl className="transfer-meta-grid">
            <div>
              <dt>Transfer ID</dt>
              <dd>
                <code>{selected.id}</code>
              </dd>
            </div>
            <div>
              <dt>Route</dt>
              <dd>
                <strong>{siteFullLabel(selected.fromSiteId)}</strong> →{" "}
                <strong>{siteFullLabel(selected.toSiteId)}</strong>
              </dd>
            </div>
            <div>
              <dt>Dispatched</dt>
              <dd>{formatTimestamp(selected.dispatchedAt)}</dd>
            </div>
            <div>
              <dt>Received</dt>
              <dd>{formatTimestamp(selected.receivedAt)}</dd>
            </div>
            <div>
              <dt>Vehicle</dt>
              <dd>{selected.vehicle ?? "—"}</dd>
            </div>
            <div>
              <dt>Challan No.</dt>
              <dd>{selected.challanNumber ?? "Not assigned yet"}</dd>
            </div>
          </dl>

          <section className="challan-box" aria-label="Delivery challan">
            <div>
              <p className="eyebrow">DELIVERY CHALLAN</p>
              <p className="challan-copy">
                {challanState
                  ? `Challan job status: ${challanState}`
                  : "Generate a challan PDF via the background worker or open an existing PDF."}
              </p>
            </div>
            <div className="challan-actions">
              <button
                type="button"
                className="add-line-button"
                onClick={() => void handleGenerateChallan()}
                disabled={challanBusy}
              >
                {challanBusy ? "Generating..." : "Generate challan PDF"}
              </button>
              <button
                type="button"
                className="add-line-button"
                onClick={() => void handleOpenPdf()}
                disabled={challanBusy}
              >
                Open PDF
              </button>
              {challanPdfUrl && (
                <a
                  className="challan-download-link"
                  href={challanPdfUrl}
                  download={`challan-${selected.id}.pdf`}
                >
                  Download
                </a>
              )}
            </div>
          </section>

          {challanError && (
            <p className="transfer-error" role="alert">
              {challanError}
            </p>
          )}

          {selected.status === "DISPATCHED" && (
            <form
              className="receive-form"
              onSubmit={(event) => void handleReceive(event)}
            >
              <div className="receive-summary-bar">
                <span>Dispatched: {dispatchedTotal} pcs</span>
                <span>Receiving: {draftSummary.receivedTotal} pcs</span>
                <span
                  className={
                    draftSummary.shortfallTotal > 0 ? "shortfall-highlight" : ""
                  }
                >
                  Shortfall: {draftSummary.shortfallTotal} pcs
                </span>
              </div>

              <div className="receive-lines-list">
                {selected.lines.map((line, index) => {
                  const draft = lineDrafts[line.id] ?? {
                    quantityReceived: String(line.quantityDispatched),
                    shortfallReason: "",
                  };
                  const qtyNum = Number(draft.quantityReceived);
                  const validQty =
                    /^\d+$/.test(draft.quantityReceived) &&
                    Number.isSafeInteger(qtyNum) &&
                    qtyNum >= 0 &&
                    qtyNum <= line.quantityDispatched;
                  const shortfall = validQty
                    ? line.quantityDispatched - qtyNum
                    : 0;

                  return (
                    <div className="receive-line-card" key={line.id}>
                      <div className="receive-line-header">
                        <strong>Line {index + 1}</strong>
                        <span>{skuLabel(line.skuId)}</span>
                        <span className="quiet-tag">
                          Sent {line.quantityDispatched} pcs
                        </span>
                      </div>

                      <div className="receive-line-inputs">
                        <div className="transfer-field">
                          <label htmlFor={`recv-qty-${line.id}`}>
                            Quantity received
                          </label>
                          <input
                            id={`recv-qty-${line.id}`}
                            type="number"
                            min="0"
                            max={line.quantityDispatched}
                            step="1"
                            disabled={receiving}
                            value={draft.quantityReceived}
                            onChange={(event) =>
                              updateDraft(
                                line.id,
                                "quantityReceived",
                                event.target.value,
                              )
                            }
                            required
                          />
                        </div>

                        <div className="transfer-field">
                          <label htmlFor={`shortfall-reason-${line.id}`}>
                            {shortfall > 0
                              ? `Shortfall reason (${shortfall} missing — required)`
                              : "Shortfall reason (if short)"}
                          </label>
                          <input
                            id={`shortfall-reason-${line.id}`}
                            maxLength={500}
                            disabled={receiving || shortfall === 0}
                            value={draft.shortfallReason}
                            onChange={(event) =>
                              updateDraft(
                                line.id,
                                "shortfallReason",
                                event.target.value,
                              )
                            }
                            placeholder={
                              shortfall > 0
                                ? "Describe damaged or missing pieces"
                                : "No shortfall on this line"
                            }
                            required={shortfall > 0}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {requiresManagerNote && (
                <div className="manager-note-box">
                  <p className="eyebrow">STORE MANAGER APPROVAL REQUIRED</p>
                  <p>
                    Total shortfall ({draftSummary.shortfallTotal} pcs) exceeds
                    1 piece per 50 sent ({dispatchedTotal} pcs). A store manager
                    must submit this receipt with a note.
                  </p>
                  <div className="transfer-field">
                    <label htmlFor="shortfall-manager-note">
                      Store manager note
                    </label>
                    <textarea
                      id="shortfall-manager-note"
                      rows={3}
                      maxLength={500}
                      disabled={receiving}
                      value={managerNote}
                      onChange={(event) => setManagerNote(event.target.value)}
                      placeholder="Enter manager review note for this shortfall"
                      required
                    />
                  </div>
                </div>
              )}

              {actionError && (
                <p className="transfer-error" role="alert">
                  {actionError}
                </p>
              )}
              {actionSuccess && (
                <p className="transfer-success" role="status">
                  {actionSuccess}
                </p>
              )}

              <div className="transfer-submit-row">
                <p>
                  Receiving posts TRANSFER_IN movements at the destination for
                  actual received quantities only.
                </p>
                <button
                  className="dispatch-button"
                  type="submit"
                  disabled={receiving}
                >
                  {receiving ? "Recording receipt..." : "Confirm receipt"}
                </button>
              </div>
            </form>
          )}

          {selected.status === "DRAFT" && (
            <section className="received-summary">
              <div className="receive-summary-bar">
                <span>Draft quantities: {dispatchedTotal} pcs</span>
                <span>Not yet dispatched (in transit: 0 pcs)</span>
              </div>
              {actionError && (
                <p className="transfer-error" role="alert">
                  {actionError}
                </p>
              )}
              {actionSuccess && (
                <p className="transfer-success" role="status">
                  {actionSuccess}
                </p>
              )}
              <div className="transfer-submit-row">
                <p>
                  Draft transfers cannot be received until dispatched. Dispatching posts TRANSFER_OUT movements and puts pieces in transit.
                </p>
                <button
                  className="dispatch-button"
                  type="button"
                  disabled={dispatchingDraft}
                  onClick={() => void handleDispatchDraft()}
                >
                  {dispatchingDraft ? "Dispatching..." : "Dispatch draft transfer"}
                </button>
              </div>
            </section>
          )}

          {(selected.status === "RECEIVED" || selected.status === "CLOSED") && (
            <section className="received-summary">
              <div className="receive-summary-bar">
                <span>Dispatched: {dispatchedTotal} pcs</span>
                <span>
                  Received:{" "}
                  {selected.lines.reduce(
                    (sum, line) => sum + (line.quantityReceived ?? 0),
                    0,
                  )}{" "}
                  pcs
                </span>
                <span
                  className={
                    persistedShortfallTotal > 0 ? "shortfall-highlight" : ""
                  }
                >
                  Shortfall: {persistedShortfallTotal} pcs
                </span>
              </div>

              <div className="receive-lines-list">
                {selected.lines.map((line, index) => {
                  const received = line.quantityReceived ?? 0;
                  const shortfall = line.quantityDispatched - received;
                  return (
                    <div className="receive-line-card" key={line.id}>
                      <div className="receive-line-header">
                        <strong>Line {index + 1}</strong>
                        <span>{skuLabel(line.skuId)}</span>
                        <span className="quiet-tag">
                          {received} / {line.quantityDispatched} received
                        </span>
                      </div>
                      {shortfall > 0 && (
                        <p className="shortfall-detail">
                          <strong>Shortfall ({shortfall} pcs):</strong>{" "}
                          {line.shortfallReason ?? "No reason recorded"}
                          {line.shortfallClosedAt && (
                            <span className="closed-stamp">
                              {" "}
                              · Closed {formatTimestamp(line.shortfallClosedAt)}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {persistedManagerNote && (
                <div className="manager-note-box">
                  <p className="eyebrow">STORE MANAGER NOTE</p>
                  <p>{persistedManagerNote}</p>
                </div>
              )}

              {actionError && (
                <p className="transfer-error" role="alert">
                  {actionError}
                </p>
              )}
              {actionSuccess && (
                <p className="transfer-success" role="status">
                  {actionSuccess}
                </p>
              )}

              {selected.status === "RECEIVED" && (
                <div className="transfer-submit-row">
                  <p>
                    Closing records shortfall sign-off without altering stock
                    balances.
                  </p>
                  <button
                    className="dispatch-button"
                    type="button"
                    disabled={closing}
                    onClick={() => void handleClose()}
                  >
                    {closing ? "Closing..." : "Close transfer"}
                  </button>
                </div>
              )}
            </section>
          )}
        </article>
      ) : (
        <article className="panel transfer-panel">
          <p className="eyebrow">TRANSFER DETAIL</p>
          <h2>Select a transfer to receive or print its challan</h2>
          <p className="transfer-intro">
            Choose a transfer from the queue or paste a transfer UUID above to
            record actual received pieces, log shortfalls, close reviewed
            discrepancies, or generate its delivery challan PDF.
          </p>
        </article>
      )}
    </div>
  );
}
