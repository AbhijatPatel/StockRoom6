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
  { label: "Admin", username: "admin", desc: "Full access · All 7 sites" },
  { label: "Godown", username: "godown", desc: "Palda Godown & dispatches" },
  { label: "Merch", username: "merch", desc: "Catalogue, POs & ageing" },
  { label: "Mgr S1", username: "mgr_s1", desc: "MG Road store manager" },
  { label: "Staff S1", username: "staff_s1", desc: "MG Road floor staff" },
  { label: "Viewer", username: "viewer", desc: "Read-only audit view" },
] as const;

const SET_RATIO = [
  { size: "S", qty: 1 },
  { size: "M", qty: 2 },
  { size: "L", qty: 2 },
  { size: "XL", qty: 2 },
  { size: "XXL", qty: 1 },
] as const;

const INDORE_SITES = [
  { code: "S1", label: "MG Road", x: 18, y: 24, role: "Flagship Store", note: "Transfers, holds & daily POS sales" },
  { code: "S2", label: "Vijay Nagar", x: 82, y: 22, role: "Retail Store", note: "High-turnover ethnic & casual wear" },
  { code: "S3", label: "Sapna Sangeeta", x: 16, y: 76, role: "Retail Store", note: "Blind rack counts & tailor alterations" },
  { code: "S4", label: "Rajwada", x: 50, y: 86, role: "Heritage Store", note: "Bridal & Sale-or-Return lehenga display" },
  { code: "S5", label: "Treasure Island", x: 84, y: 74, role: "Mall Store", note: "Real-time size visibility & replenishment" },
  { code: "OUT", label: "Dewas Naka", x: 50, y: 12, role: "Markdown Outlet", note: "Receives stock aged >90 days from stores" },
] as const;

const HUB_INFO = {
  code: "GDN",
  label: "Palda Godown",
  role: "Central Hub",
  note: "PO receiving, 1-2-2-2-1 set expansion & challan dispatches",
} as const;

const CLIENT_RULES = [
  {
    code: "L1",
    title: "Immutable Movement Ledger",
    summary: "Signed, append-only rows — stock is never overwritten.",
    proof: "PostgreSQL trigger blocks UPDATE / DELETE",
  },
  {
    code: "H3",
    title: "Holds & Tailor Protection",
    summary: "3-day customer holds & alterations stay excluded.",
    proof: "available = on_hand − on_hold − at_tailor",
  },
  {
    code: "SR",
    title: "Sale-or-Return Lehengas",
    summary: "Consignment stock kept apart in every report.",
    proof: "Supplier return-due report · 15 Feb deadline",
  },
] as const;

const PULSE_ITEMS = [
  "Palda Godown · Central Hub",
  "5 Indore Retail Stores · S1–S5",
  "Dewas Naka Outlet · >90d Markdown",
  "Standard Set Ratio · 1-2-2-2-1 (8 pcs)",
  "Customer Hold Window · 3 Days",
  "Sale-or-Return Lehengas · Due 15 Feb",
  "Immutable Ledger · Zero Overwrites",
] as const;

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
  const [activeTab, setActiveTab] = useState<"network" | "ratio" | "ledger">("network");
  const [selectedSiteCode, setSelectedSiteCode] = useState<string>("GDN");
  const [setCount, setSetCount] = useState<number>(2);
  const [selectedRule, setSelectedRule] = useState<string>("L1");
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50 });

  const selectedSiteInfo =
    selectedSiteCode === "GDN"
      ? HUB_INFO
      : INDORE_SITES.find((s) => s.code === selectedSiteCode) ?? HUB_INFO;

  const activePreset = ROLE_PRESETS.find((p) => p.username === username);

  function handleShowcaseMove(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = (event.clientX - rect.left) / rect.width;
    const ny = (event.clientY - rect.top) / rect.height;
    const px = nx - 0.5;
    const py = ny - 0.5;
    setTilt({ rx: -py * 4.5, ry: px * 5.5, gx: nx * 100, gy: ny * 100 });
  }

  function resetTilt() {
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
    <div className="login-shell">
      <section className="login-brand-panel" aria-label="Kashvi Apparel Retail overview">
        <div className="login-brand-glow" aria-hidden="true" />
        <div className="login-orb login-orb-a" aria-hidden="true" />
        <div className="login-orb login-orb-b" aria-hidden="true" />

        <div className="login-brand-inner">
          <div className="login-lockup">
            <div className="login-lockup-emblem-wrap">
              <img
                src="/stockroom-logo.png"
                alt="StockRoom emblem"
                className="login-lockup-emblem"
              />
            </div>
            <div className="login-lockup-text">
              <strong>StockRoom</strong>
              <span>KASHVI APPAREL · INDORE</span>
            </div>
          </div>

          <div className="login-hero-copy">
            <p className="login-eyebrow">
              <span className="login-eyebrow-dot" aria-hidden="true" />
              MULTI-SITE INVENTORY CORE
            </p>
            <h1>
              Every piece, by
              <br />
              <em>colour, size &amp; site.</em>
            </h1>
            <p className="login-lead">
              Built for Kashvi&apos;s Palda Godown, five Indore retail stores, and
              Dewas Naka Outlet — keeping owned and Sale-or-Return stock crystal clear.
            </p>
          </div>

          <div
            className="login-showcase"
            onMouseMove={handleShowcaseMove}
            onMouseLeave={resetTilt}
            style={{
              transform: `perspective(1000px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
              backgroundImage: `radial-gradient(280px circle at ${tilt.gx}% ${tilt.gy}%, rgba(235, 208, 157, 0.14), transparent 70%)`,
            }}
          >
            <div className="login-showcase-tabs" role="tablist" aria-label="Platform highlights">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "network"}
                className={`login-tab ${activeTab === "network" ? "is-active" : ""}`}
                onClick={() => setActiveTab("network")}
              >
                7-Site Network
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "ratio"}
                className={`login-tab ${activeTab === "ratio" ? "is-active" : ""}`}
                onClick={() => setActiveTab("ratio")}
              >
                Set Ratio
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "ledger"}
                className={`login-tab ${activeTab === "ledger" ? "is-active" : ""}`}
                onClick={() => setActiveTab("ledger")}
              >
                Client Rules
              </button>
            </div>

            {activeTab === "network" && (
              <div className="login-network-wrap">
                <div className="login-network-stage" aria-label="Kashvi 7-site Indore hub network">
                  <svg className="login-network-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                    {INDORE_SITES.map((site) => {
                      const isHot = selectedSiteCode === site.code || selectedSiteCode === "GDN";
                      return (
                        <g key={site.code}>
                          <line
                            x1="50"
                            y1="50"
                            x2={site.x}
                            y2={site.y}
                            className={`login-route ${site.code === "OUT" ? "login-route-gold" : ""} ${isHot ? "is-hot" : ""}`}
                          />
                          {isHot && (
                            <circle r="1.4" fill={site.code === "OUT" ? "#f6dfaf" : "#9ce0bf"}>
                              <animateMotion
                                dur={site.code === "OUT" ? "2.4s" : "3.1s"}
                                repeatCount="indefinite"
                                path={`M 50 50 L ${site.x} ${site.y}`}
                              />
                            </circle>
                          )}
                        </g>
                      );
                    })}
                  </svg>

                  <button
                    type="button"
                    className={`login-hub-node ${selectedSiteCode === "GDN" ? "is-selected" : ""}`}
                    onClick={() => setSelectedSiteCode("GDN")}
                    onMouseEnter={() => setSelectedSiteCode("GDN")}
                  >
                    <span className="login-hub-ping" aria-hidden="true" />
                    <strong>GDN</strong>
                    <small>Palda</small>
                  </button>

                  {INDORE_SITES.map((site) => (
                    <button
                      type="button"
                      key={site.code}
                      className={`login-site-node ${site.code === "OUT" ? "is-outlet" : ""} ${selectedSiteCode === site.code ? "is-selected" : ""}`}
                      style={{ left: `${site.x}%`, top: `${site.y}%` }}
                      onClick={() => setSelectedSiteCode(site.code)}
                      onMouseEnter={() => setSelectedSiteCode(site.code)}
                    >
                      <strong>{site.code}</strong>
                      <span>{site.label}</span>
                    </button>
                  ))}
                </div>
                <div className="login-site-detail">
                  <span className="login-detail-code">{selectedSiteInfo.code}</span>
                  <div className="login-detail-copy">
                    <strong>{selectedSiteInfo.label} · {selectedSiteInfo.role}</strong>
                    <small>{selectedSiteInfo.note}</small>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "ratio" && (
              <div className="login-ratio-stage">
                <div className="login-ratio-head">
                  <div>
                    <strong>Standard Kurti Set</strong>
                    <small className="login-ratio-sub">{setCount * 8} total pieces across 5 sizes</small>
                  </div>
                  <div className="login-stepper" aria-label="Number of sets">
                    <button
                      type="button"
                      onClick={() => setSetCount((c) => Math.max(1, c - 1))}
                      aria-label="Decrease sets"
                    >
                      −
                    </button>
                    <span>{setCount} {setCount === 1 ? "set" : "sets"}</span>
                    <button
                      type="button"
                      onClick={() => setSetCount((c) => Math.min(12, c + 1))}
                      aria-label="Increase sets"
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="login-ratio-bars">
                  {SET_RATIO.map((entry) => {
                    const totalQty = entry.qty * setCount;
                    return (
                      <div key={entry.size} className="login-ratio-col">
                        <div className="login-ratio-track">
                          <div
                            className="login-ratio-fill"
                            style={{ height: `${entry.qty === 2 ? 92 : 52}%` }}
                          >
                            <span>{totalQty}</span>
                          </div>
                        </div>
                        <small>{entry.size}</small>
                      </div>
                    );
                  })}
                </div>
                <p className="login-ratio-foot">
                  Ratio <strong>1-2-2-2-1</strong> expands automatically on PO receipt &amp; intact dispatch. Broken sets are blocked.
                </p>
              </div>
            )}

            {activeTab === "ledger" && (
              <div className="login-rules-stage">
                {CLIENT_RULES.map((rule) => {
                  const isOpen = selectedRule === rule.code;
                  return (
                    <button
                      key={rule.code}
                      type="button"
                      className={`login-rule-item ${isOpen ? "is-open" : ""}`}
                      onClick={() => setSelectedRule(rule.code)}
                    >
                      <span className="login-rule-code">{rule.code}</span>
                      <div className="login-rule-body">
                        <strong>{rule.title}</strong>
                        <small>{rule.summary}</small>
                        {isOpen && <span className="login-rule-proof">{rule.proof}</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="login-metrics-strip">
            <div>
              <strong>7</strong>
              <span>Connected Sites</span>
            </div>
            <div>
              <strong>8 pcs</strong>
              <span>Set Ratio</span>
            </div>
            <div>
              <strong>&gt;90d</strong>
              <span>Ageing Watch</span>
            </div>
            <div>
              <strong>15 Feb</strong>
              <span>SOR Due Date</span>
            </div>
          </div>

          <div className="login-ticker" aria-hidden="true">
            <div className="login-ticker-track">
              {[...PULSE_ITEMS, ...PULSE_ITEMS].map((item, idx) => (
                <span key={`${item}-${idx}`} className="login-ticker-item">
                  <span className="login-ticker-dot" />
                  {item}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      <main className="login-form-panel">
        <div className="login-card">
          <div className="login-card-top-bar" aria-hidden="true" />
          <div className="login-card-header">
            <div className="login-card-badge">
              <span className="login-badge-dot" aria-hidden="true" />
              KASHVI WORKSPACE · RELEASE 1.0
            </div>
            <h2>Sign in to StockRoom</h2>
            <p className="login-subtitle">
              Select a role profile or enter your staff credentials to continue.
            </p>
          </div>

          <div className="login-role-grid" role="group" aria-label="Quick role selection">
            {ROLE_PRESETS.map((preset) => (
              <button
                key={preset.username}
                type="button"
                className={`login-role-chip ${username === preset.username ? "is-active" : ""}`}
                onClick={() => {
                  setCompanyCode("KASHVI");
                  setUsername(preset.username);
                  setError(null);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {activePreset && (
            <p className="login-role-hint">
              <strong>{activePreset.label}</strong>
              <span>{activePreset.desc}</span>
            </p>
          )}

          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}

          <form className="login-form" onSubmit={(e) => void handleSubmit(e)}>
            <div className="login-field-row">
              <div className="login-field">
                <label htmlFor="login-company">Company code</label>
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

              <div className="login-field">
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

            <div className="login-field">
              <label htmlFor="login-password">Password</label>
              <div className="login-password-wrap">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  required
                />
                <button
                  type="button"
                  className="login-toggle-pw"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="login-submit-btn"
              disabled={submitting}
            >
              {submitting ? "Signing in..." : (
                <>
                  <span>Enter workspace</span>
                  <span aria-hidden="true">→</span>
                </>
              )}
            </button>
          </form>

          <div className="login-meta-bar">
            <span className={`service-status ${apiOnline ? "is-online" : apiError ? "is-offline" : "is-checking"}`}>
              <span className="status-dot" />
              {apiOnline ? "API ready" : apiError ? "API waking up" : "Checking API"}
            </span>
            {apiError ? (
              <button type="button" className="login-retry-btn" onClick={onRetryHealth}>
                Retry
              </button>
            ) : (
              <span className="login-secure-label">JWT · Tenant Isolated</span>
            )}
          </div>
          <p className="login-reviewer-note">
            Reviewer demo workspace: <code>KASHVI</code> (see <code>README.md</code> for test accounts).
          </p>
        </div>

        <footer className="login-panel-footer">
          <span>Kashvi Apparel Retail · Indore, MP</span>
          <span>StockRoom Inventory Core v1.0</span>
        </footer>
      </main>
    </div>
  );
}
