import { useEffect, useState, type FormEvent } from "react";
import type { StoredUserSession } from "../api/client";
import {
  approveRackCount,
  listCountSessions,
  listSites,
  searchProducts,
  submitRackCount,
  type CountSessionRecord,
  type ProductStyle,
  type SiteRecord,
} from "../api/modules";

const ADJUSTMENT_REASONS = [
  "miscount",
  "damaged",
  "stained",
  "theft_suspected",
  "found",
  "sample",
  "other",
] as const;

export default function CountsPage({ user }: { user: StoredUserSession }) {
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [products, setProducts] = useState<ProductStyle[]>([]);
  const [sessions, setSessions] = useState<CountSessionRecord[]>([]);
  const [siteId, setSiteId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [rackLabel, setRackLabel] = useState("Rack A-1");
  const [skuId, setSkuId] = useState("");
  const [observedQuantity, setObservedQuantity] = useState("0");
  const [reasonBySession, setReasonBySession] = useState<Record<string, string>>({});
  const [noteBySession, setNoteBySession] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadAll() {
    try {
      const [s, p, c] = await Promise.all([
        listSites(),
        searchProducts(),
        listCountSessions(),
      ]);
      setSites(s);
      setProducts(p);
      setSessions(c);
      const firstSite = s.find((site) => user.siteIds.includes(site.id));
      if (!siteId && firstSite) setSiteId(firstSite.id);
      const firstVariant = p.flatMap((prod) => prod.variants)[0];
      if (!skuId && firstVariant) setSkuId(firstVariant.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to load counts.");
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
  const siteLabelById = new Map(sites.map((s) => [s.id, `${s.code ?? s.name} (${s.name})`]));
  const locationNameById = new Map(
    sites.flatMap((site) => site.locations.map((location) => [location.id, location.name] as const)),
  );
  const countSites = sites.filter((site) => user.siteIds.includes(site.id));
  const locations = countSites.find((site) => site.id === siteId)?.locations ?? [];
  const canDecide = ["administrator", "godown_in_charge", "store_manager"].includes(user.role);

  async function handleSubmitCount(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const qty = Number(observedQuantity);
      if (!observedQuantity.trim() || !Number.isInteger(qty) || qty < 0 || qty > 2_147_483_647) {
        throw new Error("Observed quantity must be a non-negative integer.");
      }
      const res = await submitRackCount({
        siteId,
        locationId: locationId || undefined,
        rackLabel: rackLabel.trim(),
        lines: [{ skuId, observedQuantity: qty }],
      });
      setStatusMessage(
        `Count submitted (${res.count.status}). ${
          res.count.status === "PENDING_APPROVAL"
            ? "Awaiting approval before ledger adjustment."
            : "Matched system stock."
        }`,
      );
      await loadAll();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to submit count.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDecision(countId: string, action: "APPROVE" | "REJECT") {
    if (busy) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const reason = reasonBySession[countId] ?? "miscount";
      const note = noteBySession[countId] ?? "";
      await approveRackCount(countId, { action, reason, note: note || undefined });
      setStatusMessage(`Count session ${action === "APPROVE" ? "approved" : "rejected"}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Count decision failed.");
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page-content">
      <section className="page-heading">
        <div>
          <p className="eyebrow">BLIND RACK COUNTS & APPROVALS</p>
          <h1>Cycle count & variance approval.</h1>
          <p className="heading-copy">
            Blind count submission hides expected quantities from floor staff. Differences up to 2 pcs/rack can be approved by a Store Manager; larger variances require Godown In-Charge or Admin.
          </p>
        </div>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {statusMessage && <div className="status-banner" role="status">{statusMessage}</div>}

      <section className="workspace-split">
        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">01 / BLIND COUNT</p>
              <h3>Submit rack count</h3>
            </div>
          </div>
          <form className="stacked-form" onSubmit={handleSubmitCount}>
            <label>
              <span>Site</span>
              <select value={siteId} onChange={(e) => {
                setSiteId(e.target.value);
                setLocationId("");
              }} required>
                {countSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code ?? s.name} — {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Saved location</span>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">No saved location</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
              <small>Stock is compared against the site-wide quantity for this SKU.</small>
            </label>
            <label>
              <span>Rack Label</span>
              <input value={rackLabel} onChange={(e) => setRackLabel(e.target.value)} required />
            </label>
            <label>
              <span>SKU Found on Rack</span>
              <select value={skuId} onChange={(e) => setSkuId(e.target.value)} required>
                {allVariants.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Observed Physical Quantity (no system figure shown)</span>
              <input
                type="number"
                min={0}
                max={2_147_483_647}
                value={observedQuantity}
                onChange={(e) => setObservedQuantity(e.target.value)}
                required
              />
            </label>
            <button className="primary-btn" type="submit" disabled={busy || !siteId}>Submit Blind Count</button>
          </form>
        </article>

        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">02 / APPROVAL QUEUE</p>
              <h3>Recent count sessions</h3>
            </div>
          </div>
          <div className="line-list">
            {sessions.length === 0 ? (
              <p className="muted-copy">No count sessions recorded yet.</p>
            ) : (
              sessions.map((s) => (
                <div key={s.id} className="count-card">
                  <div className="count-card-head">
                    <strong>{s.rackLabel} · {siteLabelById.get(s.siteId) ?? s.siteId}</strong>
                    <span className="quiet-tag">{s.status}</span>
                  </div>
                  {s.locationId && locationNameById.has(s.locationId) && (
                    <small>Location: {locationNameById.get(s.locationId)}</small>
                  )}
                  {s.lines.map((line) => (
                    <div key={line.id} className="count-line-meta">
                      <span>{variantLabelById.get(line.skuId) ?? line.skuId}</span>
                      <span>
                        Observed: <strong>{line.observedQuantity}</strong>
                        {line.expectedQuantity !== null && (
                          <> · Expected: {line.expectedQuantity} · Diff: {line.difference}</>
                        )}
                      </span>
                    </div>
                  ))}
                  {s.status === "PENDING_APPROVAL" && canDecide && (
                    <div className="count-actions">
                      <select
                        value={reasonBySession[s.id] ?? "miscount"}
                        onChange={(e) =>
                          setReasonBySession((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                      >
                        {ADJUSTMENT_REASONS.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                      <input
                        placeholder="Reason note (required for 'other')"
                        value={noteBySession[s.id] ?? ""}
                        onChange={(e) =>
                          setNoteBySession((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        disabled={busy}
                        className="primary-btn"
                        onClick={() => void handleDecision(s.id, "APPROVE")}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="secondary-btn"
                        onClick={() => void handleDecision(s.id, "REJECT")}
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </article>
      </section>
    </main>
  );
}
