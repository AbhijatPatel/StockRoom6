import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  clearAuthSession,
  getAuthToken,
  getStoredUser,
  type StoredUserSession,
} from "./api/client";
import {
  searchProducts,
  type ProductStyle,
} from "./api/modules";
import { subscribeToStockUpdates } from "./api/realtime";
import { fetchStockByProduct, type StockRow } from "./api/stock";
import { apiUrl } from "./api/url";
import AdminPage from "./components/AdminPage";
import AgeingPage from "./components/AgeingPage";
import CountsPage from "./components/CountsPage";
import HoldsTailorPage from "./components/HoldsTailorPage";
import ImportPage from "./components/ImportPage";
import LoginPage from "./components/LoginPage";
import ReceivingPage from "./components/ReceivingPage";
import SorPage from "./components/SorPage";
import StockCardModal from "./components/StockCardModal";
import TransfersPage from "./TransfersPage";

type AppView =
  | "inventory"
  | "receiving"
  | "transfers"
  | "counts"
  | "holds"
  | "ageing"
  | "sor"
  | "imports"
  | "admin";

const demoProductId = import.meta.env.VITE_DEMO_PRODUCT_ID;

const SIZE_ORDER = ["S", "M", "L", "XL", "XXL", "3XL", "Free"];
const productIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface SiteStockGroup {
  siteId: string;
  siteLabel: string;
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
  const bySite = new Map<string, { label: string; map: Map<string, StockRow> }>();

  for (const row of rows) {
    const existing = bySite.get(row.siteId) ?? {
      label: row.siteCode && row.siteName
        ? `${row.siteCode} — ${row.siteName}`
        : row.siteName ?? `Site ${row.siteId.slice(0, 8)}`,
      map: new Map<string, StockRow>(),
    };
    existing.map.set(`${row.colourCode}:${row.sizeCode}`, row);
    bySite.set(row.siteId, existing);
  }

  return [...bySite.entries()]
    .map(([siteId, entry]) => ({
      siteId,
      siteLabel: entry.label,
      colours,
      sizes,
      knownVariants,
      rowsByVariant: entry.map,
    }))
    .sort((left, right) => left.siteLabel.localeCompare(right.siteLabel));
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

const VIEW_LABELS: Record<AppView, string> = {
  inventory: "Inventory",
  receiving: "Receiving",
  transfers: "Transfers",
  counts: "Counts",
  holds: "Holds & Tailoring",
  ageing: "Ageing >90d",
  sor: "Sale-or-Return",
  imports: "Data Import",
  admin: "Admin",
};

const ROLE_ALLOWED_VIEWS: Record<string, ReadonlySet<AppView>> = {
  administrator: new Set(["inventory", "receiving", "transfers", "counts", "holds", "ageing", "sor", "imports", "admin"]),
  godown_in_charge: new Set(["inventory", "receiving", "transfers", "counts", "ageing", "sor", "imports"]),
  merchandiser: new Set(["inventory", "receiving", "transfers", "ageing", "sor", "imports"]),
  store_manager: new Set(["inventory", "receiving", "transfers", "counts", "holds", "ageing", "sor"]),
  store_staff: new Set(["inventory", "transfers", "counts", "holds", "sor"]),
  viewer: new Set(["inventory", "ageing", "sor"]),
};

function getAllowedViews(role: string): ReadonlySet<AppView> {
  return ROLE_ALLOWED_VIEWS[role] ?? ROLE_ALLOWED_VIEWS.viewer!;
}

function formatRoleLabel(role: string): string {
  return role
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SR";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>("inventory");
  const [userSession, setUserSession] = useState<StoredUserSession | null>(() => {
    return getAuthToken() ? getStoredUser() : null;
  });
  const [sessionChecking, setSessionChecking] = useState<boolean>(() => Boolean(getAuthToken()));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [socketConnected, setSocketConnected] = useState(false);
  const [health, setHealth] = useState<HealthState | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [catalogueQuery, setCatalogueQuery] = useState("");
  const [catalogueMatches, setCatalogueMatches] = useState<ProductStyle[]>([]);
  const [productId, setProductId] = useState(demoProductId ?? "");
  const [searchedProductId, setSearchedProductId] = useState<string | null>(null);
  const [stockRows, setStockRows] = useState<StockRow[] | null>(null);
  const [stockError, setStockError] = useState<string | null>(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [selectedCardRow, setSelectedCardRow] = useState<StockRow | null>(null);
  const stockRequest = useRef<AbortController | null>(null);
  const requestSequence = useRef(0);

  const loadStockForId = useCallback(async (normalizedId: string) => {
    stockRequest.current?.abort();
    const requestId = ++requestSequence.current;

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
  }, []);

  useEffect(() => {
    if (!userSession) return;
    let cancelled = false;
    void searchProducts("")
      .then((matches) => {
        if (cancelled) return;
        setCatalogueMatches(matches);
        if (matches.length > 0) {
          const preferred =
            (demoProductId && matches.find((m) => m.id === demoProductId)) ||
            matches[0];
          if (preferred && !searchedProductId) {
            setProductId(preferred.id);
            void loadStockForId(preferred.id);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userSession, loadStockForId]);

  useEffect(() => {
    if (!userSession) {
      setSocketConnected(false);
      return;
    }
    const disconnect = subscribeToStockUpdates(
      () => {
        if (searchedProductId) {
          void loadStockForId(searchedProductId);
        }
      },
      setSocketConnected,
    );
    return disconnect;
  }, [searchedProductId, userSession, loadStockForId]);

  const checkApiHealth = useCallback(async (signal?: AbortSignal) => {
    setHealthError(null);
    try {
      const response = await fetch(apiUrl("/api/v1/health"), { signal });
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
      setHealth(null);
      setHealthError(
        reason instanceof Error ? reason.message : "The API is unavailable.",
      );
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkApiHealth(controller.signal);
    return () => controller.abort();
  }, [checkApiHealth]);

  useEffect(() => {
    let active = true;

    async function verifyExistingSession() {
      const existingToken = getAuthToken();
      if (!existingToken) {
        if (active) {
          setUserSession(null);
          setSessionChecking(false);
        }
        return;
      }

      try {
        const meRes = await fetch(apiUrl("/api/v1/auth/me"), {
          headers: { Authorization: `Bearer ${existingToken}` },
        });
        if (!active) return;
        if (!meRes.ok) {
          clearAuthSession();
          setUserSession(null);
        }
      } catch {
        // Keep stored session when offline/waking up; user can retry or sign out
      } finally {
        if (active) setSessionChecking(false);
      }
    }

    void verifyExistingSession();
    return () => {
      active = false;
    };
  }, []);

  const handleSignOut = useCallback(() => {
    clearAuthSession();
    setUserSession(null);
    setStockRows(null);
    setSearchedProductId(null);
    setCatalogueMatches([]);
    setCatalogueQuery("");
    setStockError(null);
    setSelectedCardRow(null);
    setActiveView("inventory");
    setMobileNavOpen(false);
  }, []);

  useEffect(
    () => () => stockRequest.current?.abort(),
    [],
  );

  async function searchStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await loadStockForId(productId.trim());
  }

  const siteGroups = groupRowsBySite(stockRows ?? []);
  const variantCount = new Set((stockRows ?? []).map((row) => row.skuId)).size;
  const availableTotal = (stockRows ?? []).reduce(
    (total, row) => total + row.available,
    0,
  );
  const selectView = useCallback((view: AppView) => {
    setActiveView(view);
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  if (sessionChecking) {
    return (
      <div className="session-loading-screen">
        <div className="session-loading-card">
          <img
            src="/stockroom-logo.png"
            alt="StockRoom"
            className="session-loading-logo"
          />
          <p>Verifying your workspace session...</p>
        </div>
      </div>
    );
  }

  if (!userSession) {
    return (
      <LoginPage
        apiOnline={Boolean(health)}
        apiError={healthError}
        onRetryHealth={() => void checkApiHealth()}
        onAuthenticated={(user) => {
          setStockRows(null);
          setSearchedProductId(null);
          setCatalogueMatches([]);
          setStockError(null);
          setActiveView("inventory");
          setUserSession(user);
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      {mobileNavOpen && (
        <button
          type="button"
          className="mobile-nav-backdrop"
          aria-label="Close navigation menu"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside className={`sidebar ${mobileNavOpen ? "is-open" : ""}`}>
        <a
          className="brand"
          href="#stock"
          aria-label="StockRoom — Kashvi Apparel Retail home"
          onClick={(event) => {
            event.preventDefault();
            selectView("inventory");
          }}
        >
          <span className="brand-logo-card brand-lockup-3d">
            <img
              className="brand-logo-emblem"
              src="/favicon.png"
              alt="StockRoom logo"
            />
            <span className="brand-wordmark">
              <strong>StockRoom</strong>
              <small>Kashvi Inventory</small>
            </span>
          </span>
        </a>

        <nav className="primary-nav" aria-label="Main navigation">
          {(
            [
              {
                heading: "OPERATIONS",
                items: [
                  ["inventory", "▦", "Inventory"],
                  ["receiving", "↙", "Receiving"],
                  ["transfers", "⇄", "Transfers"],
                  ["counts", "☷", "Counts"],
                  ["holds", "⚑", "Holds & Tailoring"],
                ],
              },
              {
                heading: "CONSIGNMENT & REPORTS",
                items: [
                  ["ageing", "◔", "Ageing >90d"],
                  ["sor", "↺", "Sale-or-Return"],
                ],
              },
              {
                heading: "SYSTEM",
                items: [
                  ["imports", "⇪", "Data Import"],
                  ["admin", "⚙", "Admin"],
                ],
              },
            ] as const
          ).map((group) => {
            const allowed = getAllowedViews(userSession.role);
            const visibleItems = group.items.filter(([view]) => allowed.has(view));
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.heading} className="nav-group">
                <div className="workspace-label">{group.heading}</div>
                <div className="nav-group-items">
                  {visibleItems.map(([view, icon, label]) => (
                    <button
                      key={view}
                      className={`nav-item ${activeView === view ? "active" : ""}`}
                      aria-current={activeView === view ? "page" : undefined}
                      type="button"
                      onClick={() => selectView(view)}
                    >
                      <span className="nav-icon" aria-hidden="true">{icon}</span>
                      <span className="nav-label">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <span className="avatar" aria-hidden="true">{userInitials(userSession.name)}</span>
          <span className="sidebar-user-meta">
            <strong>{userSession.name}</strong>
            <small>{formatRoleLabel(userSession.role)}</small>
          </span>
          <button
            type="button"
            className="signout-btn"
            onClick={handleSignOut}
            title="Sign out"
            aria-label="Sign out"
          >
            Sign out
          </button>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen((open) => !open)}
            >
              ☰
            </button>
            <div className="breadcrumb">
              <span>{userSession.companyName}</span>
              <span className="breadcrumb-slash">/</span>
              <strong>{VIEW_LABELS[activeView]}</strong>
            </div>
          </div>
          <div className="topbar-statuses">
            <span className={`service-status ${socketConnected ? "is-online" : "is-checking"}`}>
              <span className="status-dot" />
              {socketConnected ? "Live synced" : "Socket idle"}
            </span>
            <div
              className={`service-status ${health ? "is-online" : healthError ? "is-offline" : "is-checking"}`}
              role="status"
              aria-live="polite"
            >
              <span className="status-dot" />
              {health ? "API connected" : healthError ? "API unavailable" : "Checking API"}
            </div>
          </div>
        </header>

        <div key={`${activeView}:${userSession.id}`} className="view-stage">
        {activeView === "inventory" ? (
        <main id="stock" className="page-content stock-page">
          <section className="page-heading">
            <div>
              <p className="eyebrow">KASHVI APPAREL RETAIL / INVENTORY</p>
              <h1>Stock, by colour, size and site.</h1>
              <p className="heading-copy">
                Search a style to compare pieces on hand, in transit, held
                or at the tailor across all seven sites.
              </p>
            </div>
          </section>

          <section id="overview" className="summary-row" aria-label="Inventory summary">
            <article className="summary-card">
              <div className="summary-label">SKU VARIANTS</div>
              <div className="summary-value">{stockRows ? variantCount : "—"}</div>
              <div className="summary-foot">
                {stockRows ? "In this style" : "Loading style"}
              </div>
            </article>
            <article className="summary-card">
              <div className="summary-label">AVAILABLE UNITS</div>
              <div className="summary-value">{stockRows ? availableTotal : "—"}</div>
              <div className="summary-foot">
                {stockRows ? "Across listed sites" : "Loading stock"}
              </div>
            </article>
            <article className="summary-card">
              <div className="summary-label">SITES SHOWN</div>
              <div className="summary-value">{stockRows ? siteGroups.length : "—"}</div>
              <div className="summary-foot">
                {stockRows ? "Sites with a stock record" : "Loading sites"}
              </div>
            </article>
          </section>

          <section className="content-grid">
            <article className="panel inventory-panel">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">STOCK POSITION</p>
                  <h2>Select a style</h2>
                </div>
              </div>

              <form className="stock-search" onSubmit={(event) => void searchStock(event)}>
                <label htmlFor="catalogue-search">Search catalogue by style code or name</label>
                <div className="stock-search-controls" style={{ marginBottom: 10 }}>
                  <input
                    id="catalogue-search"
                    placeholder="e.g. KR-1042 or Anarkali"
                    value={catalogueQuery}
                    onChange={(e) => {
                      const next = e.target.value;
                      setCatalogueQuery(next);
                      void searchProducts(next).then(setCatalogueMatches).catch(() => {});
                    }}
                  />
                </div>
                {catalogueMatches.length > 0 && (
                  <div className="catalogue-pills">
                    {catalogueMatches.slice(0, 8).map((style) => (
                      <button
                        key={style.id}
                        type="button"
                        className={`secondary-btn ${searchedProductId === style.id ? "is-active" : ""}`}
                        onClick={() => {
                          setProductId(style.id);
                          void loadStockForId(style.id);
                        }}
                      >
                        {style.code ?? style.name} · {style.name}
                      </button>
                    ))}
                  </div>
                )}

                <p className="search-help">
                  Click any style above to view size-wise stock across sites. Click a size cell below to open its Stock Card, Daily Sale, or Manual Adjustment.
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
                              {site.siteLabel}
                            </h4>
                            <span>Click cell for Stock Card</span>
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
                                          {row ? (
                                            <button
                                              type="button"
                                              className="stock-cell-btn"
                                              onClick={() => setSelectedCardRow(row)}
                                              aria-label={`${colour} ${size}: on hand ${values[0]}, in transit ${values[1]}, on hold ${values[2]}, at tailor ${values[3]}, available ${values[4]}`}
                                            >
                                              {values.join("/")}
                                            </button>
                                          ) : (
                                            <span
                                              className="stock-cell-values"
                                              aria-label={`${colour} ${size}: 0`}
                                            >
                                              {values.join("/")}
                                            </span>
                                          )}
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
          </section>

          <section className="workflow-section">
            <div className="workflow-heading">
              <div>
                <p className="eyebrow">WORKFLOWS</p>
                <h2>Built around the work on the floor</h2>
              </div>
              <span className="quiet-tag">LIVE MODULES</span>
            </div>
            <div className="workflow-list">
              {(
                [
                  ["receiving", "01", "Receiving", "Record deliveries against an order"],
                  ["transfers", "02", "Transfers", "Draft, dispatch, receive & challan"],
                  ["counts", "03", "Stock counts", "Review differences before adjustment"],
                  ["imports", "04", "Data import", "Validate each row and report the outcome"],
                  ["sor", "05", "Sale-or-Return", "Lehengas & 15 Feb return-due report"],
                ] as const
              )
                .filter(([view]) => getAllowedViews(userSession.role).has(view))
                .slice(0, 4)
                .map(([view, num, title, desc]) => (
                  <button key={view} type="button" className="workflow-item" onClick={() => selectView(view)}>
                    <span className="workflow-number">{num}</span>
                    <span><strong>{title}</strong><small>{desc}</small></span>
                    <span className="workflow-arrow" aria-hidden="true">↗</span>
                  </button>
                ))}
            </div>
          </section>

          <footer className="page-footer">
            <span>StockRoom <span className="footer-separator">/</span> Kashvi Apparel Retail</span>
            <span>Immutable Ledger · 7 Sites</span>
          </footer>
        </main>
        ) : activeView === "receiving" ? (
          <ReceivingPage />
        ) : activeView === "transfers" ? (
          <TransfersPage />
        ) : activeView === "counts" ? (
          <CountsPage user={userSession} />
        ) : activeView === "holds" ? (
          <HoldsTailorPage />
        ) : activeView === "ageing" ? (
          <AgeingPage />
        ) : activeView === "sor" ? (
          <SorPage />
        ) : activeView === "imports" ? (
          <ImportPage />
        ) : (
          <AdminPage />
        )}
        </div>

        {selectedCardRow && (
          <StockCardModal
            row={selectedCardRow}
            onClose={() => setSelectedCardRow(null)}
            onChanged={() => {
              if (searchedProductId) {
                void loadStockForId(searchedProductId);
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
