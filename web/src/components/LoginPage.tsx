import { useState, type FormEvent, type MouseEvent } from "react";
import type { StoredUserSession } from "../api/client";
import { loginUser } from "../api/modules";

interface LoginPageProps {
  apiOnline: boolean;
  apiError: string | null;
  onRetryHealth: () => void;
  onAuthenticated: (user: StoredUserSession) => void;
}

const ROLE_PRESETS = [
  { label: "Admin", username: "admin", tag: "All 7 Sites", desc: "Full control across Godown, 5 Stores & Outlet" },
  { label: "Godown", username: "godown", tag: "Palda GDN", desc: "PO receiving, set expansion & dispatches" },
  { label: "Merch", username: "merch", tag: "Catalogue", desc: "Styles, POs, ageing >90d & SOR reports" },
  { label: "Mgr S1", username: "mgr_s1", tag: "MG Road", desc: "Store approvals, holds & blind counts" },
  { label: "Staff S1", username: "staff_s1", tag: "Floor POS", desc: "Daily sales, holds & rack counts" },
  { label: "Viewer", username: "viewer", tag: "Read-Only", desc: "Audit & stock position visibility" },
] as const;

const PREVIEW_STYLES = [
  {
    code: "KR-1042",
    name: "Maroon Zari Anarkali Set",
    tag: "OWNED · 1-2-2-2-1 SET",
    mrp: "₹2,499",
    sites: [
      { code: "GDN", name: "Palda", sizes: { S: 4, M: 8, L: 8, XL: 8, XXL: 4 }, status: "Hub" },
      { code: "S1", name: "MG Road", sizes: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 }, status: "2 Held" },
      { code: "S2", name: "Vijay Nagar", sizes: { S: 1, M: 2, L: 1, XL: 2, XXL: 0 }, status: "In Transit +2" },
      { code: "OUT", name: "Dewas Naka", sizes: { S: 0, M: 1, L: 1, XL: 0, XXL: 1 }, status: ">90d Markdown" },
    ],
    ledger: [
      { time: "10:14", badge: "GRN", text: "Palda GDN received 4 intact sets (+32 pcs)" },
      { time: "11:02", badge: "TRF", text: "Dispatched 1 set to S1 · Challan #CH-041" },
      { time: "14:28", badge: "HOLD", text: "S1 reserved M × 1 for customer (3-day lock)" },
    ],
  },
  {
    code: "SOR-208",
    name: "Bridal Crimson Lehenga",
    tag: "SALE-OR-RETURN · DUE 15 FEB",
    mrp: "₹18,500",
    sites: [
      { code: "GDN", name: "Palda", sizes: { S: 1, M: 2, L: 2, XL: 1, XXL: 0 }, status: "Consignment" },
      { code: "S1", name: "MG Road", sizes: { S: 0, M: 1, L: 2, XL: 1, XXL: 0 }, status: "1 Sold" },
      { code: "S4", name: "Rajwada", sizes: { S: 1, M: 1, L: 1, XL: 1, XXL: 0 }, status: "Display" },
      { code: "OUT", name: "Dewas Naka", sizes: { S: 0, M: 0, L: 0, XL: 0, XXL: 0 }, status: "Excluded" },
    ],
    ledger: [
      { time: "09:40", badge: "SOR", text: "Jaipur Bridal Loom lot logged apart from owned stock" },
      { time: "13:15", badge: "SALE", text: "S1 recorded 1 consignment sale (payable)" },
      { time: "16:05", badge: "DUE", text: "Unsold balance due back by 15 Feb" },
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
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50 });

  const activePreset = ROLE_PRESETS.find((p) => p.username === username);
  const preview = PREVIEW_STYLES[styleIdx] ?? PREVIEW_STYLES[0];

  function handleBoardMove(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = (event.clientX - rect.left) / rect.width;
    const ny = (event.clientY - rect.top) / rect.height;
    setTilt({
      rx: -(ny - 0.5) * 4,
      ry: (nx - 0.5) * 5,
      gx: nx * 100,
      gy: ny * 100,
    });
  }

  function resetBoard() {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 50 });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!username.trim() || !password) {
      setError("Please enter both your username and password.");
      return;
    }

    setSubmitting(true);
    try {
      const session = await loginUser({
        companyCode: companyCode.trim() || "KASHVI",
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
      <div className="lx-bg-mesh" aria-hidden="true" />
      <div className="lx-bg-aura lx-aura-1" aria-hidden="true" />
      <div className="lx-bg-aura lx-aura-2" aria-hidden="true" />

      <header className="lx-topbar">
        <div className="lx-brand">
          <div className="lx-emblem-ring">
            <img src="/stockroom-logo.png" alt="StockRoom" className="lx-emblem" />
          </div>
          <div>
            <strong>StockRoom</strong>
            <span>KASHVI APPAREL RETAIL · INDORE</span>
          </div>
        </div>

        <div className="lx-topbar-right">
          <span className="lx-pill-gold">7 SITES · RELEASE 1.0</span>
          <span className={`lx-api-pill ${apiOnline ? "is-online" : apiError ? "is-offline" : "is-checking"}`}>
            <span className="lx-dot" />
            {apiOnline ? "API Online" : apiError ? "API Waking" : "Connecting"}
          </span>
        </div>
      </header>

      <main className="lx-stage">
        <section className="lx-showcase-col" aria-label="Kashvi live inventory preview">
          <div className="lx-hero">
            <p className="lx-kicker">SIZE-WISE RETAIL &amp; GODOWN COMMAND</p>
            <h1>
              Precision stock across <em>every store,</em>
              <br />
              colour &amp; size.
            </h1>
            <p className="lx-lead">
              Built exclusively for Kashvi&apos;s Palda Godown, five Indore showrooms,
              and Dewas Naka Outlet — uniting immutable ledgers, 1-2-2-2-1 sets,
              3-day holds, and Sale-or-Return lehengas.
            </p>
          </div>

          <div
            className="lx-board"
            onMouseMove={handleBoardMove}
            onMouseLeave={resetBoard}
            style={{
              transform: `perspective(1100px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
              backgroundImage: `radial-gradient(320px circle at ${tilt.gx}% ${tilt.gy}%, rgba(232, 201, 142, 0.13), transparent 70%)`,
            }}
          >
            <div className="lx-board-head">
              <div className="lx-style-switch" role="tablist" aria-label="Preview style">
                {PREVIEW_STYLES.map((item, idx) => (
                  <button
                    key={item.code}
                    type="button"
                    role="tab"
                    aria-selected={styleIdx === idx}
                    className={`lx-style-btn ${styleIdx === idx ? "is-active" : ""}`}
                    onClick={() => setStyleIdx(idx)}
                  >
                    <span>{item.code}</span>
                    <small>{item.name}</small>
                  </button>
                ))}
              </div>
              <span className="lx-mrp-chip">{preview.mrp}</span>
            </div>

            <div className="lx-board-meta">
              <span className="lx-tag-gold">{preview.tag}</span>
              <div className="lx-size-filter" role="group" aria-label="Highlight size">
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

            <div className="lx-matrix">
              <div className="lx-matrix-head">
                <span>SITE</span>
                {SIZES.map((sz) => (
                  <span key={sz} className={activeSize === sz ? "is-col-hot" : ""}>
                    {sz}
                  </span>
                ))}
                <span className="lx-align-right">STATUS</span>
              </div>

              {preview.sites.map((site) => (
                <div key={site.code} className="lx-matrix-row">
                  <div className="lx-site-cell">
                    <strong>{site.code}</strong>
                    <small>{site.name}</small>
                  </div>
                  {SIZES.map((sz) => {
                    const qty = site.sizes[sz];
                    const hot = activeSize === sz;
                    return (
                      <span
                        key={sz}
                        className={`lx-qty-cell ${qty === 0 ? "is-zero" : ""} ${hot ? "is-hot" : ""}`}
                      >
                        {qty}
                      </span>
                    );
                  })}
                  <span className="lx-status-cell">{site.status}</span>
                </div>
              ))}
            </div>

            <div className="lx-ledger-strip">
              <div className="lx-ledger-title">IMMUTABLE LEDGER STREAM</div>
              <div className="lx-ledger-items">
                {preview.ledger.map((entry) => (
                  <div key={entry.time + entry.badge} className="lx-ledger-row">
                    <span className="lx-ledger-time">{entry.time}</span>
                    <span className="lx-ledger-badge">{entry.badge}</span>
                    <span className="lx-ledger-text">{entry.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="lx-auth-col" aria-label="Staff sign in">
          <div className="lx-card">
            <div className="lx-card-ribbon" aria-hidden="true" />
            <div className="lx-card-head">
              <span className="lx-card-eyebrow">EXECUTIVE &amp; FLOOR ACCESS</span>
              <h2>Open your workspace</h2>
              <p>Pick a Kashvi role or sign in with your staff account.</p>
            </div>

            <div className="lx-role-grid" role="group" aria-label="Role quick select">
              {ROLE_PRESETS.map((preset) => (
                <button
                  key={preset.username}
                  type="button"
                  className={`lx-role-card ${username === preset.username ? "is-active" : ""}`}
                  onClick={() => {
                    setCompanyCode("KASHVI");
                    setUsername(preset.username);
                    setError(null);
                  }}
                >
                  <strong>{preset.label}</strong>
                  <span>{preset.tag}</span>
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

            <form className="lx-form" onSubmit={(e) => void handleSubmit(e)}>
              <div className="lx-row-2">
                <div className="lx-field">
                  <label htmlFor="login-company">Company</label>
                  <input
                    id="login-company"
                    name="companyCode"
                    type="text"
                    autoComplete="organization"
                    value={companyCode}
                    onChange={(e) => setCompanyCode(e.target.value.toUpperCase())}
                    placeholder="KASHVI"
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
                    placeholder="admin"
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
                    placeholder="Enter staff password"
                    required
                  />
                  <button
                    type="button"
                    className="lx-pw-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              <button type="submit" className="lx-submit" disabled={submitting}>
                {submitting ? "Verifying credentials..." : (
                  <>
                    <span>Sign in to Kashvi Workspace</span>
                    <span aria-hidden="true">→</span>
                  </>
                )}
              </button>
            </form>

            <div className="lx-card-foot">
              <span>JWT · Multi-Tenant Isolated</span>
              {apiError ? (
                <button type="button" className="lx-retry" onClick={onRetryHealth}>
                  Retry API
                </button>
              ) : (
                <span>Demo: <code>KASHVI</code> (README)</span>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="lx-bottom-bar">
        <span><strong>01</strong> 7 Sites · GDN, S1–S5, OUT</span>
        <span><strong>02</strong> 1-2-2-2-1 Set Expansion</span>
        <span><strong>03</strong> 3-Day Holds &amp; Tailor Lock</span>
        <span><strong>04</strong> Sale-or-Return · Due 15 Feb</span>
      </footer>
    </div>
  );
}
