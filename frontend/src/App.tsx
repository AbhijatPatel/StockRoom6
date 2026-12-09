import { useEffect, useState } from "react";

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
  const [health, setHealth] = useState<HealthState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function checkApi() {
      try {
        const response = await fetch("/api/v1/health", {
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
        setError(null);
      } catch (reason: unknown) {
        if (reason instanceof Error && reason.name === "AbortError") {
          return;
        }
        setError(
          reason instanceof Error ? reason.message : "The API is unavailable.",
        );
      }
    }

    void checkApi();
    return () => controller.abort();
  }, []);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview" aria-label="StockRoom overview">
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
          <a className="nav-item active" href="#overview" aria-current="page">
            <span className="nav-icon" aria-hidden="true">
              ◫
            </span>
            Overview
          </a>
          <span className="nav-item unavailable" aria-disabled="true">
            <span className="nav-icon" aria-hidden="true">
              ▦
            </span>
            Inventory
            <span className="nav-badge">NEXT</span>
          </span>
          <span className="nav-item unavailable" aria-disabled="true">
            <span className="nav-icon" aria-hidden="true">
              ↙
            </span>
            Receiving
          </span>
          <span className="nav-item unavailable" aria-disabled="true">
            <span className="nav-icon" aria-hidden="true">
              ⇄
            </span>
            Transfers
          </span>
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
            <strong>Local preview</strong>
            <small>Development workspace</small>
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
            <strong>Overview</strong>
          </div>
          <div
            className={`service-status ${health ? "is-online" : error ? "is-offline" : "is-checking"}`}
            role="status"
            aria-live="polite"
          >
            <span className="status-dot" />
            {health ? "API connected" : error ? "API unavailable" : "Checking API"}
          </div>
        </header>

        <main id="overview" className="page-content">
          <section className="page-heading">
            <div>
              <p className="eyebrow">STOCKROOM / INVENTORY CORE</p>
              <h1>Know what you have.<br />Know where it is.</h1>
              <p className="heading-copy">
                A considered view of stock by item, variant, and location —
                backed by a clear record of every movement.
              </p>
            </div>
            <div className="release-stamp">
              <span className="stamp-top">FOUNDATION</span>
              <span className="stamp-bottom">PHASE 01</span>
              <span className="stamp-line" />
              <span className="stamp-caption">IN PROGRESS</span>
            </div>
          </section>

          <section className="summary-row" aria-label="Inventory summary">
            <article className="summary-card">
              <div className="summary-label">ITEM VARIANTS</div>
              <div className="summary-value">—</div>
              <div className="summary-foot">Catalog not connected</div>
            </article>
            <article className="summary-card">
              <div className="summary-label">AVAILABLE UNITS</div>
              <div className="summary-value">—</div>
              <div className="summary-foot">Waiting for stock data</div>
            </article>
            <article className="summary-card">
              <div className="summary-label">LOCATIONS</div>
              <div className="summary-value">—</div>
              <div className="summary-foot">No sites configured yet</div>
            </article>
            <article className="summary-card summary-card-accent">
              <div className="summary-label">SERVICE CHECK</div>
              <div className="service-copy">
                <span className={`status-dot ${health ? "dot-online" : error ? "dot-offline" : ""}`} />
                <strong>{health ? "Responding" : error ? "Not reachable" : "Checking"}</strong>
              </div>
              <div className="summary-foot">
                {health ? health.service : error ?? "Waiting for API response"}
              </div>
            </article>
          </section>

          <section className="content-grid">
            <article className="panel inventory-panel">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">STOCK POSITION</p>
                  <h2>Inventory overview</h2>
                </div>
                <span className="quiet-tag">LIVE VIEW · NOT CONNECTED</span>
              </div>

              <div className="table-head" aria-hidden="true">
                <span>ITEM / VARIANT</span>
                <span>LOCATION</span>
                <span>ON HAND</span>
                <span>AVAILABLE</span>
              </div>
              <div className="empty-state">
                <div className="empty-illustration" aria-hidden="true">
                  <span className="box box-back" />
                  <span className="box box-front" />
                  <span className="box-line" />
                </div>
                <h3>No stock to show yet</h3>
                <p>
                  The project foundation is ready. Inventory will appear here
                  once the catalog and stock ledger are connected.
                </p>
                <span className="empty-state-note">
                  Nothing here is sample or client data.
                </span>
              </div>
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
                  <h3>{health ? "Connected" : error ? "Connection needed" : "Checking connection"}</h3>
                  <p>{health ? "Health endpoint responded successfully." : error ?? "The API check is in progress."}</p>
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
            <span>Local development preview · No inventory data loaded</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
