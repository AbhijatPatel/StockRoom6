import { useEffect, useRef, useState, type FormEvent } from "react";
import { fetchStockByProduct, type StockRow } from "./api/stock";
import { apiUrl } from "./api/url";
import TransfersPage from "./TransfersPage";

const demoProductId = import.meta.env.VITE_DEMO_PRODUCT_ID;

const SIZE_ORDER = ["S", "M", "L", "XL", "XXL"];
const productIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface SiteStockGroup {
  siteId: string;
  colours: string[];
  sizes: string[];
  knownVariants: Set<string>;
  rowsByVariant: Map<string, StockRow>;
}

function compareSizes(left: string, right: string): number {
  const leftIndex = SIZE_ORDER.indexOf(left);
  const rightIndex = SIZE_ORDER.indexOf(right);
  if (leftIndex === -1 && rightIndex === -1) return left.localeCompare(right);
  if (leftIndex === -1) return 1;
  if (rightIndex === -1) return -1;
  return leftIndex - rightIndex;
}

function groupRowsBySite(rows: StockRow[]): SiteStockGroup[] {
  const colours = [...new Set(rows.map((row) => row.colourCode))].sort();
  const sizes = [...new Set(rows.map((row) => row.sizeCode))].sort(compareSizes);
  const knownVariants = new Set(
    rows.map((row) => `${row.colourCode}:${row.sizeCode}`),
  );
  const bySite = new Map<string, Map<string, StockRow>>();

  for (const row of rows) {
    const variants = bySite.get(row.siteId) ?? new Map<string, StockRow>();
    variants.set(`${row.colourCode}:${row.sizeCode}`, row);
    bySite.set(row.siteId, variants);
  }

  return [...bySite.entries()]
    .map(([siteId, rowsByVariant]) => ({
      siteId,
      colours,
      sizes,
      knownVariants,
      rowsByVariant,
    }))
    .sort((left, right) => left.siteId.localeCompare(right.siteId));
}

interface HealthState {
  status: string;
  service: string;
  timestamp: string;
}

function isHealthState(value: unknown): value is HealthState {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  return (
    "status" in value &&
    typeof value.status === "string" &&
    "service" in value &&
    typeof value.service === "string" &&
    "timestamp" in value &&
    typeof value.timestamp === "string"
  );
}

export default function App() {
  const [activeView, setActiveView] = useState<"inventory" | "transfers">(
    "inventory",
  );
  const [health, setHealth] = useState<HealthState | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [productId, setProductId] = useState(demoProductId ?? "");
  const [searchedProductId, setSearchedProductId] = useState<string | null>(null);
  const [stockRows, setStockRows] = useState<StockRow[] | null>(null);
  const [stockError, setStockError] = useState<string | null>(null);
  const [stockLoading, setStockLoading] = useState(false);
  const stockRequest = useRef<AbortController | null>(null);
  const requestSequence = useRef(0);

  useEffect(() => {
    const controller = new AbortController();

    async function checkApi() {
      try {
        const response = await fetch(apiUrl("/api/v1/health"), {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`The API responded with HTTP ${response.status}.`);
        }

        const payload: unknown = await response.json();
        if (!isHealthState(payload)) {
          throw new Error("The API returned an unexpected health response.");
        }

        setHealth(payload);
        setHealthError(null);
      } catch (reason: unknown) {
        if (reason instanceof Error && reason.name === "AbortError") {
          return;
        }
        setHealthError(
          reason instanceof Error ? reason.message : "The API is unavailable.",
        );
      }
    }

    void checkApi();
    return () => controller.abort();
  }, []);

  useEffect(
    () => () => stockRequest.current?.abort(),
    [],
  );

  async function searchStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    stockRequest.current?.abort();
    const requestId = ++requestSequence.current;
    const normalizedId = productId.trim();

    if (!productIdPattern.test(normalizedId)) {
      setStockRows(null);
      setSearchedProductId(null);
      setStockError("Enter a valid product ID (UUID).");
      setStockLoading(false);
      return;
    }

    const controller = new AbortController();
    stockRequest.current = controller;
    setStockLoading(true);
    setStockError(null);
    setStockRows(null);

    try {
      const rows = await fetchStockByProduct(normalizedId, controller.signal);
      if (requestId !== requestSequence.current) return;
      setStockRows(rows);
      setSearchedProductId(normalizedId);
    } catch (reason: unknown) {
      if (controller.signal.aborted || requestId !== requestSequence.current) {
        return;
      }
      setStockError(
        reason instanceof Error ? reason.message : "The stock request failed.",
      );
    } finally {
      if (requestId === requestSequence.current) {
        setStockLoading(false);
      }
    }
  }

  const siteGroups = groupRowsBySite(stockRows ?? []);
  const variantCount = new Set((stockRows ?? []).map((row) => row.skuId)).size;
  const availableTotal = (stockRows ?? []).reduce(
    (total, row) => total + row.available,
    0,
  );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#stock"
          aria-label="StockRoom stock lookup"
          onClick={() => setActiveView("inventory")}
        >
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          <span>
            <strong>stockroom</strong>
            <small>INVENTORY CONTROL</small>
          </span>
        </a>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          <button
            className="nav-item"
            type="button"
            onClick={() => setActiveView("inventory")}
          >
            <span className="nav-icon" aria-hidden="true">
              ◫
            </span>
            Overview
          </button>
          <button
            className={`nav-item ${activeView === "inventory" ? "active" : ""}`}
            type="button"
            onClick={() => setActiveView("inventory")}
            aria-current={activeView === "inventory" ? "page" : undefined}
          >
            <span className="nav-icon" aria-hidden="true">
              ▦
            </span>
            Inventory
          </button>
          <span className="nav-item unavailable" aria-disabled="true">
            <span className="nav-icon" aria-hidden="true">
              ↙
            </span>
            Receiving
          </span>
          <button
            className={`nav-item ${activeView === "transfers" ? "active" : ""}`}
            type="button"
            onClick={() => setActiveView("transfers")}
            aria-current={activeView === "transfers" ? "page" : undefined}
          >
            <span className="nav-icon" aria-hidden="true">
              ⇄
            </span>
            Transfers
          </button>
          <span className="nav-item unavailable" aria-disabled="true">
            <span className="nav-icon" aria-hidden="true">
              ☷
            </span>
            Counts
          </span>
        </nav>

        <div className="sidebar-note">
          <span className="note-rule" />
          <p>Every piece accounted for, wherever it sits.</p>
        </div>

        <div className="sidebar-footer">
          <span className="avatar" aria-hidden="true">
            SR
          </span>
          <span>
            <strong>{demoProductId ? "Staging preview" : "Local preview"}</strong>
            <small>{demoProductId ? "Sample inventory" : "Development workspace"}</small>
          </span>
          <span className="footer-dots" aria-hidden="true">
            ···
          </span>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{activeView === "inventory" ? "Inventory" : "Transfers"}</strong>
          </div>
          <div
            className={`service-status ${health ? "is-online" : healthError ? "is-offline" : "is-checking"}`}
            role="status"
            aria-live="polite"
          >
            <span className="status-dot" />
            {health ? "API connected" : healthError ? "API unavailable" : "Checking API"}
          </div>
        </header>

        {activeView === "inventory" ? (
        <main id="stock" className="page-content stock-page">
          <section className="page-heading">
            <div>
              <p className="eyebrow">KASHVI APPAREL RETAIL / INVENTORY</p>
              <h1>Stock, by colour, size and site.</h1>
              <p className="heading-copy">
                Search a style ID to compare pieces on hand, in transit, held
                or at the tailor across your sites.
              </p>
            </div>
            <div className="release-stamp">
              <span className="stamp-top">STOCK VIEW</span>
              <span className="stamp-bottom">PHASE 01</span>
              <span className="stamp-line" />
              <span className="stamp-caption">READ ONLY</span>
            </div>
          </section>

          <section id="overview" className="summary-row" aria-label="Inventory summary">
            <article className="summary-card">
              <div className="summary-label">SKU VARIANTS</div>
              <div className="summary-value">{stockRows ? variantCount : "—"}</div>
              <div className="summary-foot">
                {stockRows ? "In this style" : "Search a style to begin"}
              </div>
            </article>
            <article className="summary-card">
              <div className="summary-label">AVAILABLE UNITS</div>
              <div className="summary-value">{stockRows ? availableTotal : "—"}</div>
              <div className="summary-foot">
                {stockRows ? "Across listed sites" : "Not loaded"}
              </div>
            </article>
            <article className="summary-card">
              <div className="summary-label">SITES SHOWN</div>
              <div className="summary-value">{stockRows ? siteGroups.length : "—"}</div>
              <div className="summary-foot">
                {stockRows ? "Sites with a stock record" : "Not loaded"}
              </div>
            </article>
            <article className="summary-card summary-card-accent">
              <div className="summary-label">SERVICE CHECK</div>
              <div className="service-copy">
                <span className={`status-dot ${health ? "dot-online" : healthError ? "dot-offline" : ""}`} />
                <strong>{health ? "Responding" : healthError ? "Not reachable" : "Checking"}</strong>
              </div>
              <div className="summary-foot">
                {health ? health.service : healthError ?? "Waiting for API response"}
              </div>
            </article>
          </section>

          <section className="content-grid">
            <article className="panel inventory-panel">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">STOCK POSITION</p>
                  <h2>Search by product ID</h2>
                </div>
                <span className="quiet-tag">READ-ONLY STOCK</span>
              </div>

              <form className="stock-search" onSubmit={(event) => void searchStock(event)}>
                <label htmlFor="product-id">Product ID (UUID)</label>
                <div className="stock-search-controls">
                  <input
                    id="product-id"
                    autoComplete="off"
                    inputMode="text"
                    placeholder="Enter the style's product ID"
                    value={productId}
                    onChange={(event) => setProductId(event.target.value)}
                  />
                  <button type="submit" disabled={stockLoading}>
                    {stockLoading ? "Searching..." : "Search stock"}
                  </button>
                </div>
                <p className="search-help">
                  {demoProductId
                    ? "Search the prefilled product ID to see sample stock."
                    : "Use a product ID from the catalogue. This screen does not change stock."}
                </p>
              </form>

              {stockError && (
                <p className="stock-error" role="alert">
                  {stockError}
                </p>
              )}
              {stockLoading && (
                <p className="stock-loading" role="status">
                  Loading stock...
                </p>
              )}
              {stockRows && !stockLoading && (
                <section className="stock-results" aria-label="Stock results">
                  <div className="stock-result-heading">
                    <div>
                      <p className="eyebrow">STYLE</p>
                      <h3>{stockRows[0]?.styleCode ?? "Stock results"}</h3>
                      <p className="product-id-caption">
                        Product ID: <code>{searchedProductId}</code>
                      </p>
                    </div>
                    <span className="stock-row-count">
                      {stockRows.length} SKU/site rows
                    </span>
                  </div>

                  <p className="stock-metric-key">
                    Each size cell shows: On hand / In transit / On hold / At
                    tailor / Available
                  </p>

                  {siteGroups.length > 0 ? (
                    <div className="site-stock-list">
                      {siteGroups.map((site) => (
                        <article className="site-stock-card" key={site.siteId}>
                          <header className="site-stock-heading">
                            <h4 title={site.siteId}>
                              Site ID {site.siteId.slice(0, 8)}
                            </h4>
                            <span>Read only</span>
                          </header>
                          <div className="stock-grid-scroll">
                            <table className="stock-grid">
                              <caption className="visually-hidden">
                                Colour and size stock grid for site {site.siteId}.
                                Cell values are on hand, in transit, on hold,
                                at tailor, and available.
                              </caption>
                              <thead>
                                <tr>
                                  <th scope="col">Colour</th>
                                  {site.sizes.map((size) => (
                                    <th scope="col" key={size}>{size}</th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {site.colours.map((colour) => (
                                  <tr key={colour}>
                                    <th scope="row">{colour}</th>
                                    {site.sizes.map((size) => {
                                      const variantKey = `${colour}:${size}`;
                                      const row = site.rowsByVariant.get(variantKey);
                                      if (!site.knownVariants.has(variantKey)) {
                                        return (
                                          <td key={size}>
                                            <span
                                              className="stock-cell-values"
                                              aria-label={`${colour} ${size}: no SKU configured`}
                                            >
                                              —
                                            </span>
                                          </td>
                                        );
                                      }
                                      const values = [
                                        row?.on_hand ?? 0,
                                        row?.in_transit ?? 0,
                                        row?.on_hold ?? 0,
                                        row?.at_tailor ?? 0,
                                        row?.available ?? 0,
                                      ];

                                      return (
                                        <td key={size}>
                                          <span
                                            className="stock-cell-values"
                                            aria-label={`${colour} ${size}: on hand ${values[0]}, in transit ${values[1]}, on hold ${values[2]}, at tailor ${values[3]}, available ${values[4]}`}
                                          >
                                            {values.join("/")}
                                          </span>
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="stock-empty">
                      <h4>No stock records for this style</h4>
                      <p>
                        No site balance or dispatched transfer was found for
                        this product.
                      </p>
                    </div>
                  )}
                </section>
              )}
            </article>

            <aside className="side-panels">
              <article className="panel rule-panel">
                <p className="eyebrow">THE LEDGER RULE</p>
                <div className="rule-mark" aria-hidden="true">“</div>
                <h2>Stock is recorded, never overwritten.</h2>
                <p>
                  Each change should leave a dated trail with its reason and
                  the person who made it.
                </p>
                <div className="rule-footer">
                  <span className="rule-line" />
                  CORE PRINCIPLE
                </div>
              </article>

              <article className="connection-panel">
                <div className="connection-icon" aria-hidden="true">↗</div>
                <div>
                  <p className="eyebrow">BACKEND</p>
                  <h3>{health ? "Connected" : healthError ? "Connection needed" : "Checking connection"}</h3>
                  <p>{health ? "Health endpoint responded successfully." : healthError ?? "The API check is in progress."}</p>
                </div>
              </article>
            </aside>
          </section>

          <section className="workflow-section">
            <div className="workflow-heading">
              <div>
                <p className="eyebrow">WORKFLOWS</p>
                <h2>Built around the work on the floor</h2>
              </div>
              <span className="quiet-tag">IN THE ROADMAP</span>
            </div>
            <div className="workflow-list">
              <div className="workflow-item">
                <span className="workflow-number">01</span>
                <span><strong>Receiving</strong><small>Record deliveries against an order</small></span>
                <span className="workflow-arrow">↗</span>
              </div>
              <div className="workflow-item">
                <span className="workflow-number">02</span>
                <span><strong>Transfers</strong><small>Follow stock from dispatch to receipt</small></span>
                <span className="workflow-arrow">↗</span>
              </div>
              <div className="workflow-item">
                <span className="workflow-number">03</span>
                <span><strong>Stock counts</strong><small>Review differences before adjustment</small></span>
                <span className="workflow-arrow">↗</span>
              </div>
              <div className="workflow-item">
                <span className="workflow-number">04</span>
                <span><strong>Data import</strong><small>Validate each row and report the outcome</small></span>
                <span className="workflow-arrow">↗</span>
              </div>
            </div>
          </section>

          <footer className="page-footer">
            <span>StockRoom <span className="footer-separator">/</span> Inventory Core</span>
            <span>{stockRows ? "Company-scoped view · Read only" : demoProductId ? "Staging preview" : "Local development preview"}</span>
          </footer>
        </main>
        ) : (
          <TransfersPage />
        )}
      </div>
    </div>
  );
}
