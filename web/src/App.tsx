import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  clearAuthSession,
  getStoredUser,
  type StoredUserSession,
} from "./api/client";
import {
  loginUser,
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

export default function App() {
  const [activeView, setActiveView] = useState<AppView>("inventory");
  const [userSession, setUserSession] = useState<StoredUserSession | null>(() => getStoredUser());
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loginCompanyCode, setLoginCompanyCode] = useState("KASHVI");
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);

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
    void searchProducts("").then(setCatalogueMatches).catch(() => {});
  }, [userSession]);

  useEffect(() => {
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
    if (!showLoginModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowLoginModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLoginModal]);

  useEffect(
    () => () => stockRequest.current?.abort(),
    [],
  );

  async function searchStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await loadStockForId(productId.trim());
  }

  async function handleLoginSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError(null);
    try {
      const session = await loginUser({
        username: loginUsername.trim(),
        password: loginPassword,
        ...(loginCompanyCode.trim() ? { companyCode: loginCompanyCode.trim() } : {}),
      });
      setUserSession(session.user);
      setLoginPassword("");
      setShowLoginModal(false);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Invalid login credentials.");
    }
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
              src="/stockroom-logo.png"
              alt="StockRoom logo"
            />
            <span className="brand-wordmark">
              <strong>StockRoom</strong>
              <small>Kashvi Inventory</small>
            </span>
          </span>
        </a>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          {(
            [
              ["inventory", "▦", "Inventory"],
              ["receiving", "↙", "Receiving"],
              ["transfers", "⇄", "Transfers"],
              ["counts", "☷", "Counts"],
              ["holds", "⚑", "Holds & Tailor"],
              ["ageing", "◔", "Ageing >90d"],
              ["sor", "↺", "Sale-or-Return"],
              ["imports", "⇪", "Data Import"],
              ["admin", "⚙", "Admin"],
            ] as const
          ).map(([view, icon, label]) => (
            <button
              key={view}
              className={`nav-item ${activeView === view ? "active" : ""}`}
              type="button"
              onClick={() => selectView(view)}
              aria-current={activeView === view ? "page" : undefined}
            >
              <span className="nav-icon" aria-hidden="true">{icon}</span>
              {label}
            </button>
          ))}
        </nav>

        <div className="sidebar-note">
          <span className="note-rule" />
          <p>Every piece accounted for, wherever it sits.</p>
        </div>

        <div className="sidebar-footer">
          <span className="avatar" aria-hidden="true">
            {userSession ? userSession.name.slice(0, 2).toUpperCase() : "SR"}
          </span>
          <span>
            <strong>{userSession ? userSession.name : "Development Mode"}</strong>
            <small>{userSession ? `${userSession.role} · ${userSession.companyName}` : "Sign in for staff role"}</small>
          </span>
          {userSession ? (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => {
                clearAuthSession();
                setUserSession(null);
              }}
            >
              Out
            </button>
          ) : (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => setShowLoginModal(true)}
            >
              Sign in
            </button>
          )}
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
              <span>{userSession?.companyName ?? "Kashvi Apparel Retail"}</span>
              <span className="breadcrumb-slash">/</span>
              <strong>{activeView}</strong>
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

        {showLoginModal && (
          <div
            className="modal-backdrop modal-backdrop-animated"
            role="dialog"
            aria-modal="true"
            aria-label="Staff sign in"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setShowLoginModal(false);
              }
            }}
          >
            <div className="modal-panel modal-panel-3d" style={{ maxWidth: 440 }}>
              <div className="modal-header">
                <div className="modal-brand-lockup">
                  <img
                    className="modal-brand-emblem"
                    src="/stockroom-logo.png"
                    alt="StockRoom logo"
                  />
                  <div>
                    <p className="eyebrow">STAFF AUTHENTICATION</p>
                    <h3>Sign in to StockRoom</h3>
                  </div>
                </div>
                <button type="button" className="secondary-btn" onClick={() => setShowLoginModal(false)}>
                  Close
                </button>
              </div>
              {loginError && <div className="error-banner" role="alert">{loginError}</div>}
              <form className="stacked-form" onSubmit={(e) => void handleLoginSubmit(e)}>
                <div className="quick-role-row" role="group" aria-label="Quick fill seeded staff usernames">
                  {([
                    ["admin", "Admin"],
                    ["godown", "Godown"],
                    ["merch", "Merch"],
                    ["mgr_s1", "Mgr S1"],
                    ["staff_s1", "Staff S1"],
                    ["viewer", "Viewer"],
                  ] as const).map(([username, label]) => (
                    <button
                      key={username}
                      type="button"
                      className={`role-chip ${loginUsername === username ? "active" : ""}`}
                      onClick={() => {
                        setLoginCompanyCode("KASHVI");
                        setLoginUsername(username);
                        setLoginPassword("Kashvi@2026");
                        setLoginError(null);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label>
                  <span>Company Code</span>
                  <input
                    value={loginCompanyCode}
                    onChange={(e) => setLoginCompanyCode(e.target.value)}
                    placeholder="KASHVI"
                  />
                </label>
                <label>
                  <span>Username</span>
                  <input
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="e.g. admin"
                    required
                  />
                </label>
                <label>
                  <span>Password</span>
                  <div className="password-field-wrap">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      required
                    />
                    <button
                      type="button"
                      className="password-toggle-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </label>
                <p className="search-help">
                  Click any role chip above to prefill KASHVI demo credentials, or enter your own staff username and password.
                </p>
                <button className="primary-btn btn-3d" type="submit">Sign in</button>
              </form>
            </div>
          </div>
        )}

        <div key={`${activeView}:${userSession?.id ?? "anon"}`} className="view-stage">
        {activeView !== "inventory" && !userSession ? (
          <main className="page-content">
            <section className="panel auth-gate-panel">
              <div className="auth-gate-header">
                <img
                  className="modal-brand-emblem"
                  src="/stockroom-logo.png"
                  alt="StockRoom logo"
                />
                <div>
                  <p className="eyebrow">STAFF SIGN-IN REQUIRED</p>
                  <h2>Sign in to access {activeView === "holds" ? "Holds & Tailor" : activeView === "ageing" ? "Ageing >90d" : activeView === "sor" ? "Sale-or-Return" : activeView === "imports" ? "Data Import" : activeView.charAt(0).toUpperCase() + activeView.slice(1)}</h2>
                </div>
              </div>
              <p className="heading-copy">
                Company-scoped operations require an authenticated Kashvi staff session so every stock movement records the actor, role, and site access.
              </p>
              <div className="auth-gate-actions">
                <button
                  type="button"
                  className="primary-btn btn-3d"
                  onClick={() => setShowLoginModal(true)}
                >
                  Sign in as Staff / Admin
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => selectView("inventory")}
                >
                  Back to Inventory
                </button>
              </div>
            </section>
          </main>
        ) : activeView === "inventory" ? (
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
                        className="secondary-btn"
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
                  Click any style pill above or enter a product UUID. Click a size cell below to open its Stock Card, Daily Sale, or Manual Adjustment.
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

              <button
                type="button"
                className="connection-panel connection-panel-btn"
                onClick={() => void checkApiHealth()}
                title="Click to re-check API health"
              >
                <div className="connection-icon" aria-hidden="true">↗</div>
                <div>
                  <p className="eyebrow">BACKEND</p>
                  <h3>{health ? "Connected" : healthError ? "Connection needed" : "Checking connection"}</h3>
                  <p>{health ? "Health endpoint responded. Click to re-check." : healthError ?? "The API check is in progress."}</p>
                </div>
              </button>
            </aside>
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
              <button type="button" className="workflow-item" onClick={() => selectView("receiving")}>
                <span className="workflow-number">01</span>
                <span><strong>Receiving</strong><small>Record deliveries against an order</small></span>
                <span className="workflow-arrow" aria-hidden="true">↗</span>
              </button>
              <button type="button" className="workflow-item" onClick={() => selectView("transfers")}>
                <span className="workflow-number">02</span>
                <span><strong>Transfers</strong><small>Draft, dispatch, receive &amp; challan</small></span>
                <span className="workflow-arrow" aria-hidden="true">↗</span>
              </button>
              <button type="button" className="workflow-item" onClick={() => selectView("counts")}>
                <span className="workflow-number">03</span>
                <span><strong>Stock counts</strong><small>Review differences before adjustment</small></span>
                <span className="workflow-arrow" aria-hidden="true">↗</span>
              </button>
              <button type="button" className="workflow-item" onClick={() => selectView("imports")}>
                <span className="workflow-number">04</span>
                <span><strong>Data import</strong><small>Validate each row and report the outcome</small></span>
                <span className="workflow-arrow" aria-hidden="true">↗</span>
              </button>
            </div>
          </section>

          <footer className="page-footer">
            <span>StockRoom <span className="footer-separator">/</span> Inventory Core</span>
            <span>{stockRows ? "Company-scoped view · Read only" : demoProductId ? "Staging preview" : "Local development preview"}</span>
          </footer>
        </main>
        ) : activeView === "receiving" ? (
          <ReceivingPage />
        ) : activeView === "transfers" ? (
          <TransfersPage />
        ) : activeView === "counts" ? (
          <CountsPage />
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
