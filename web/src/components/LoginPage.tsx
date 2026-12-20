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
  { label: "Admin", username: "admin", desc: "Full access · All 7 sites" },
  { label: "Godown", username: "godown", desc: "Palda Godown & dispatches" },
  { label: "Merch", username: "merch", desc: "Catalogue, POs & ageing" },
  { label: "Mgr S1", username: "mgr_s1", desc: "MG Road store manager" },
  { label: "Staff S1", username: "staff_s1", desc: "MG Road floor staff" },
  { label: "Viewer", username: "viewer", desc: "Read-only audit view" },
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

  const activePreset = ROLE_PRESETS.find((p) => p.username === username);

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
        <div className="login-brand-inner">
          <div className="login-logo-card">
            <img
              src="/stockroom-logo.png"
              alt="StockRoom — Inventory Core"
              className="login-logo-img"
            />
          </div>

          <div className="login-hero-copy">
            <p className="login-eyebrow">KASHVI APPAREL RETAIL · INDORE</p>
            <h1>Every piece, by colour, size &amp; site.</h1>
            <p className="login-lead">
              Multi-site inventory control across Palda Godown, five Indore retail
              stores, and the Dewas Naka Outlet — built on an immutable movement ledger.
            </p>
          </div>

          <ul className="login-highlights">
            <li>
              <span className="login-bullet" aria-hidden="true">01</span>
              <div>
                <strong>Immutable Stock Ledger</strong>
                <span>Every sale, receipt, and transfer leaves a signed audit trail.</span>
              </div>
            </li>
            <li>
              <span className="login-bullet" aria-hidden="true">02</span>
              <div>
                <strong>Fixed Set Ratios (1-2-2-2-1)</strong>
                <span>Receive full sets, expand SKUs automatically, and track breaks.</span>
              </div>
            </li>
            <li>
              <span className="login-bullet" aria-hidden="true">03</span>
              <div>
                <strong>Holds, Tailor &amp; Ageing &gt;90d</strong>
                <span>Reserved pieces stay protected from transfers and accidental sales.</span>
              </div>
            </li>
            <li>
              <span className="login-bullet" aria-hidden="true">04</span>
              <div>
                <strong>Sale-or-Return Lehengas</strong>
                <span>Consignment lots tracked separately with 15 Feb return-due reports.</span>
              </div>
            </li>
          </ul>

          <div className="login-brand-footer">
            <span>StockRoom Release 1.0</span>
            <span className="login-dot-sep">·</span>
            <span>7 Connected Sites</span>
          </div>
        </div>
      </section>

      <main className="login-form-panel">
        <div className="login-card">
          <div className="login-card-header">
            <p className="eyebrow">STAFF AUTHENTICATION</p>
            <h2>Sign in to StockRoom</h2>
            <p className="login-subtitle">
              Choose a role below or enter your staff credentials to open your workspace.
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
              <strong>{activePreset.label}:</strong> {activePreset.desc}
            </p>
          )}

          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}

          <form className="login-form" onSubmit={(e) => void handleSubmit(e)}>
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
                placeholder="e.g. admin"
                required
              />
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
              {submitting ? "Signing in..." : "Sign in to workspace"}
            </button>
          </form>

          <div className="login-meta-bar">
            <span className={`service-status ${apiOnline ? "is-online" : apiError ? "is-offline" : "is-checking"}`}>
              <span className="status-dot" />
              {apiOnline ? "API ready" : apiError ? "API waking up" : "Checking API"}
            </span>
            {apiError && (
              <button type="button" className="login-retry-btn" onClick={onRetryHealth}>
                Retry
              </button>
            )}
          </div>
          <p className="login-reviewer-note">
            Reviewer demo workspace: company <code>KASHVI</code> (see <code>README.md</code> for test accounts).
          </p>
        </div>
      </main>
    </div>
  );
}
