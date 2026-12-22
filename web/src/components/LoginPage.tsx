import { useState, type FormEvent } from "react";
import type { StoredUserSession } from "../api/client";
import { loginUser } from "../api/modules";

interface LoginPageProps {
  apiOnline: boolean;
  apiError: string | null;
  onRetryHealth: () => void;
  onAuthenticated: (user: StoredUserSession) => void;
}

const ROLE_PRESETS = [
  { label: "Admin", username: "admin", scope: "All 7 sites", desc: "Full access across Palda Godown, stores, outlet, users & settings." },
  { label: "Godown", username: "godown", scope: "Palda GDN", desc: "PO receiving, 1-2-2-2-1 set expansion & store dispatches." },
  { label: "Merch", username: "merch", scope: "Catalogue", desc: "Styles, purchase orders, >90d ageing & Sale-or-Return reports." },
  { label: "Manager", username: "mgr_s1", scope: "MG Road S1", desc: "Store approvals (<=2 count variance), holds & transfers." },
  { label: "Staff", username: "staff_s1", scope: "Floor POS", desc: "Daily POS sales, customer holds & blind rack counts." },
  { label: "Viewer", username: "viewer", scope: "Read-Only", desc: "Audit visibility across stock cards, ageing & consignment." },
] as const;

const PREVIEW_STYLES = [
  {
    code: "KR-1042",
    name: "Chanderi Festive Anarkali Set",
    ownership: "OWNED · 1-2-2-2-1 SET",
    mrp: "₹2,499",
    note: "Available = On hand − On hold − At tailor",
    sites: [
      { code: "GDN", name: "Palda Godown", sizes: { S: 12, M: 12, L: 12, XL: 12, XXL: 12 }, onHand: 60, held: 0, inTransit: 0 },
      { code: "S1", name: "MG Road", sizes: { S: 4, M: 4, L: 4, XL: 4, XXL: 4 }, onHand: 20, held: 1, inTransit: 0 },
      { code: "S2", name: "Vijay Nagar", sizes: { S: 3, M: 3, L: 3, XL: 3, XXL: 3 }, onHand: 15, held: 0, inTransit: 2 },
      { code: "OUT", name: "Dewas Naka Outlet", sizes: { S: 2, M: 2, L: 2, XL: 2, XXL: 2 }, onHand: 10, held: 0, inTransit: 0 },
    ],
  },
  {
    code: "LG-201",
    name: "Crimson Bridal Zardozi Lehenga",
    ownership: "SALE-OR-RETURN · DUE 15 FEB",
    mrp: "₹18,500",
    note: "Consignment stock tracked separately from owned inventory",
    sites: [
      { code: "GDN", name: "Palda Godown", sizes: { S: 2, M: 4, L: 4, XL: 2, XXL: 2 }, onHand: 14, held: 0, inTransit: 0 },
      { code: "S1", name: "MG Road", sizes: { S: 1, M: 2, L: 1, XL: 1, XXL: 0 }, onHand: 5, held: 1, inTransit: 1 },
      { code: "S4", name: "Rajwada", sizes: { S: 1, M: 1, L: 1, XL: 1, XXL: 0 }, onHand: 4, held: 0, inTransit: 0 },
      { code: "OUT", name: "Dewas Naka Outlet", sizes: { S: 0, M: 0, L: 0, XL: 0, XXL: 0 }, onHand: 0, held: 0, inTransit: 0 },
    ],
  },
] as const;

const SIZES = ["S", "M", "L", "XL", "XXL"] as const;

export default function LoginPage({
  apiOnline,
  apiError,
  onRetryHealth,
  onAuthenticated,
}: LoginPageProps) {
  const [companyCode, setCompanyCode] = useState("KASHVI");
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [styleIdx, setStyleIdx] = useState(0);
  const [activeSize, setActiveSize] = useState<(typeof SIZES)[number]>("M");

  const activePreset = ROLE_PRESETS.find((p) => p.username === username);
  const preview = PREVIEW_STYLES[styleIdx] ?? PREVIEW_STYLES[0];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!companyCode.trim()) {
      setError("Please enter your company code.");
      return;
    }

    if (!username.trim() || !password) {
      setError("Please enter both your username and password.");
      return;
    }

    setSubmitting(true);
    try {
      const session = await loginUser({
        companyCode: companyCode.trim().toUpperCase(),
        username: username.trim(),
        password,
      });
      onAuthenticated(session.user);
    } catch (reason: unknown) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to sign in. Please check your credentials and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="lx-shell">
      <header className="lx-topbar">
        <div className="lx-brand">
          <div className="lx-emblem-frame">
            <img src="/stockroom-logo.png" alt="StockRoom logo" className="lx-emblem" />
          </div>
          <div className="lx-brand-copy">
            <strong>StockRoom</strong>
            <span>Kashvi Apparel Retail · Indore</span>
          </div>
        </div>

        <div className="lx-topbar-right">
          <span className="lx-site-summary">7 Connected Sites</span>
          <span
            className={`lx-api-pill ${apiOnline ? "is-online" : apiError ? "is-offline" : "is-checking"}`}
            role="status"
            aria-live="polite"
          >
            <span className="lx-dot" aria-hidden="true" />
            {apiOnline ? "API Ready" : apiError ? "API Unavailable" : "Checking API"}
          </span>
        </div>
      </header>

      <main className="lx-stage">
        <section className="lx-showcase-col" aria-label="Kashvi inventory overview">
          <div className="lx-hero">
            <p className="lx-kicker">KASHVI APPAREL RETAIL · INVENTORY CORE</p>
            <h1>
              Size-wise stock control,
              <br />
              across <em>every store &amp; godown.</em>
            </h1>
            <p className="lx-lead">
              Track every garment by style, colour, size, and site across Palda Godown,
              five Indore stores, and Dewas Naka Outlet — backed by an append-only ledger.
            </p>
          </div>

          <div className="lx-board">
            <div className="lx-board-head">
              <div className="lx-style-switch" role="tablist" aria-label="Sample style preview">
                {PREVIEW_STYLES.map((item, idx) => (
                  <button
                    key={item.code}
                    type="button"
                    role="tab"
                    aria-selected={styleIdx === idx}
                    className={`lx-style-btn ${styleIdx === idx ? "is-active" : ""}`}
                    onClick={() => setStyleIdx(idx)}
                  >
                    <span className="lx-style-code">{item.code}</span>
                    <small>{item.name}</small>
                  </button>
                ))}
              </div>
              <span className="lx-mrp-chip">MRP {preview.mrp}</span>
            </div>

            <div className="lx-board-meta">
              <span className="lx-tag-gold">{preview.ownership}</span>
              <div className="lx-size-filter" role="group" aria-label="Highlight size column">
                <span className="lx-size-label">Size</span>
                {SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`lx-size-pill ${activeSize === sz ? "is-active" : ""}`}
                    onClick={() => setActiveSize(sz)}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <div className="lx-matrix-scroll">
              <table className="lx-matrix-table">
                <caption className="visually-hidden">
                  Sample stock distribution by site, size, on-hand, held, and in-transit quantities.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Site</th>
                    {SIZES.map((sz) => (
                      <th
                        key={sz}
                        scope="col"
                        className={`lx-num-col ${activeSize === sz ? "is-col-hot" : ""}`}
                      >
                        {sz}
                      </th>
                    ))}
                    <th scope="col" className="lx-num-col">On hand</th>
                    <th scope="col" className="lx-num-col">Held</th>
                    <th scope="col" className="lx-num-col">In transit</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.sites.map((site) => (
                    <tr key={site.code}>
                      <th scope="row" className="lx-site-cell">
                        <strong>{site.code}</strong>
                        <span>{site.name}</span>
                      </th>
                      {SIZES.map((sz) => {
                        const qty = site.sizes[sz];
                        const hot = activeSize === sz;
                        return (
                          <td key={sz} className="lx-num-col">
                            <span
                              className={`lx-qty-cell ${qty === 0 ? "is-zero" : ""} ${hot ? "is-hot" : ""}`}
                            >
                              {qty}
                            </span>
                          </td>
                        );
                      })}
                      <td className="lx-num-col lx-total-cell">{site.onHand}</td>
                      <td className="lx-num-col">
                        {site.held > 0 ? (
                          <span className="lx-badge-held">{site.held}</span>
                        ) : (
                          <span className="lx-muted-num">0</span>
                        )}
                      </td>
                      <td className="lx-num-col">
                        {site.inTransit > 0 ? (
                          <span className="lx-badge-transit">+{site.inTransit}</span>
                        ) : (
                          <span className="lx-muted-num">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lx-board-foot">
              <span>{preview.note}</span>
              <span>Sample preview · Sign in for live ledger</span>
            </div>
          </div>
        </section>

        <section className="lx-auth-col" aria-label="Staff sign in">
          <div className="lx-card">
            <div className="lx-card-ribbon" aria-hidden="true" />
            <div className="lx-card-head">
              <span className="lx-card-eyebrow">STAFF WORKSPACE ACCESS</span>
              <h2>Sign in to StockRoom</h2>
              <p>Select your role profile and enter your staff credentials.</p>
            </div>

            <div className="lx-role-grid" role="group" aria-label="Role selection">
              {ROLE_PRESETS.map((preset) => (
                <button
                  key={preset.username}
                  type="button"
                  className={`lx-role-card ${username === preset.username ? "is-active" : ""}`}
                  aria-pressed={username === preset.username}
                  onClick={() => {
                    setCompanyCode("KASHVI");
                    setUsername(preset.username);
                    setError(null);
                  }}
                >
                  <strong>{preset.label}</strong>
                  <span>{preset.scope}</span>
                </button>
              ))}
            </div>

            {activePreset && (
              <div className="lx-role-banner">
                <span className="lx-role-dot" aria-hidden="true" />
                <span>
                  <strong>{activePreset.label}:</strong> {activePreset.desc}
                </span>
              </div>
            )}

            {error && (
              <div className="lx-error" role="alert">
                {error}
              </div>
            )}

            <form className="lx-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
              <div className="lx-row-2">
                <div className="lx-field">
                  <label htmlFor="login-company">Company code</label>
                  <input
                    id="login-company"
                    name="companyCode"
                    type="text"
                    autoComplete="organization"
                    value={companyCode}
                    onChange={(e) => setCompanyCode(e.target.value.toUpperCase())}
                    placeholder="KASHVI"
                    required
                  />
                </div>
                <div className="lx-field">
                  <label htmlFor="login-username">Username</label>
                  <input
                    id="login-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username"
                    required
                  />
                </div>
              </div>

              <div className="lx-field">
                <label htmlFor="login-password">Password</label>
                <div className="lx-pw-wrap">
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your staff password"
                    required
                  />
                  <button
                    type="button"
                    className="lx-pw-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              <button type="submit" className="lx-submit" disabled={submitting}>
                {submitting ? (
                  "Signing in..."
                ) : (
                  <>
                    <span>Sign in to workspace</span>
                    <span aria-hidden="true">→</span>
                  </>
                )}
              </button>
            </form>

            <div className="lx-card-foot">
              <span>Role- &amp; site-scoped JWT authentication</span>
              {apiError && (
                <button type="button" className="lx-retry" onClick={onRetryHealth}>
                  Retry API
                </button>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="lx-bottom-bar">
        <div className="lx-pillar">
          <span className="lx-pillar-num">01</span>
          <div>
            <strong>Seven-Site Inventory</strong>
            <small>Palda Godown, five Indore stores &amp; Dewas Naka Outlet</small>
          </div>
        </div>
        <div className="lx-pillar">
          <span className="lx-pillar-num">02</span>
          <div>
            <strong>Size-Ratio Sets</strong>
            <small>Automatic 1-2-2-2-1 expansion on receipt &amp; dispatch</small>
          </div>
        </div>
        <div className="lx-pillar">
          <span className="lx-pillar-num">03</span>
          <div>
            <strong>Three-Day Holds</strong>
            <small>Customer holds &amp; tailor pieces locked from transfer</small>
          </div>
        </div>
        <div className="lx-pillar">
          <span className="lx-pillar-num">04</span>
          <div>
            <strong>Sale-or-Return</strong>
            <small>Consignment lehengas tracked apart · 15 Feb due report</small>
          </div>
        </div>
      </footer>
    </div>
  );
}
