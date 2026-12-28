import { useEffect, useState, type FormEvent } from "react";
import {
  breakIntactSet,
  createLocation,
  createProductStyle,
  createSetDefinition,
  createSite,
  createUserAccount,
  listSets,
  listSites,
  listUsers,
  searchProducts,
  toggleSiteStatus,
  updateUserAccount,
  type ProductStyle,
  type SetDefinitionRecord,
  type SiteRecord,
  type UserRecord,
} from "../api/modules";

const ROLES = [
  "administrator",
  "godown_in_charge",
  "merchandiser",
  "store_manager",
  "store_staff",
  "viewer",
] as const;

export default function AdminPage() {
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [products, setProducts] = useState<ProductStyle[]>([]);
  const [sets, setSets] = useState<SetDefinitionRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Site form
  const [siteCode, setSiteCode] = useState("");
  const [siteName, setSiteName] = useState("");
  const [siteType, setSiteType] = useState<"GODOWN" | "STORE" | "OUTLET">("STORE");

  // Rack form
  const [rackSiteId, setRackSiteId] = useState("");
  const [rackName, setRackName] = useState("");

  // User form
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>("store_staff");
  const [assignedSiteId, setAssignedSiteId] = useState("");

  // Style & Set forms
  const [styleCode, setStyleCode] = useState("");
  const [styleName, setStyleName] = useState("");
  const [styleColour, setStyleColour] = useState("Maroon");
  const [styleSize, setStyleSize] = useState("M");
  const [styleMrp, setStyleMrp] = useState("1499");
  const [breakSiteId, setBreakSiteId] = useState("");
  const [breakSetId, setBreakSetId] = useState("");
  const [breakCount, setBreakCount] = useState("1");

  const [setStyleId, setSetStyleId] = useState("");
  const [setCode, setSetCode] = useState("SET-S-XXL");
  const [setName, setSetName] = useState("Kurti 1-2-2-2-1");

  async function loadAll() {
    try {
      const [s, u, p, st] = await Promise.all([
        listSites(),
        listUsers().catch(() => [] as UserRecord[]),
        searchProducts(),
        listSets(),
      ]);
      setSites(s);
      setUsers(u);
      setProducts(p);
      setSets(st);
      if (!rackSiteId && s[0]) setRackSiteId(s[0].id);
      if (!assignedSiteId && s[0]) setAssignedSiteId(s[0].id);
      if (!breakSiteId && s[0]) setBreakSiteId(s[0].id);
      if (!setStyleId && p[0]) setSetStyleId(p[0].id);
      if (!breakSetId && st[0]) setBreakSetId(st[0].id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to load admin workspace.");
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreateSite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createSite({ code: siteCode.trim() || undefined, name: siteName.trim(), type: siteType });
      setSiteCode("");
      setSiteName("");
      setStatusMessage("Site added.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create site.");
    }
  }

  async function handleCreateRack(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createLocation(rackSiteId, { name: rackName.trim(), type: "RACK" });
      setRackName("");
      setStatusMessage("Rack/location added.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add rack.");
    }
  }

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createUserAccount({
        username: username.trim(),
        name: fullName.trim(),
        password,
        role,
        siteIds: role === "administrator" || role === "merchandiser"
          ? sites.map((s) => s.id)
          : assignedSiteId
            ? [assignedSiteId]
            : [],
      });
      setUsername("");
      setFullName("");
      setPassword("");
      setStatusMessage("Staff account created.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user.");
    }
  }

  async function handleCreateProduct(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const code = styleCode.trim().toUpperCase();
      await createProductStyle({
        code,
        name: styleName.trim(),
        defaultMrp: Number(styleMrp) || undefined,
        variants: [
          {
            code: `${code}-${styleColour.trim().toUpperCase()}-${styleSize.trim().toUpperCase()}`,
            colour: styleColour.trim(),
            size: styleSize.trim(),
            mrp: Number(styleMrp) || undefined,
          },
        ],
      });
      setStyleCode("");
      setStyleName("");
      setStatusMessage(`Created style ${code}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create style.");
    }
  }

  async function handleCreateSet(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await createSetDefinition({
        styleId: setStyleId,
        code: setCode.trim(),
        name: setName.trim(),
        sizeRatio: { S: 1, M: 2, L: 2, XL: 2, XXL: 1 },
      });
      setStatusMessage("Set definition (1-2-2-2-1) created.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create set definition.");
    }
  }

  async function handleBreakSet(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await breakIntactSet({
        siteId: breakSiteId,
        setDefinitionId: breakSetId,
        setCount: Number(breakCount),
        reason: "Opened on shop floor",
      });
      setStatusMessage("Intact set broken into loose pieces.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to break set.");
    }
  }

  return (
    <main className="page-content">
      <section className="page-heading">
        <div>
          <p className="eyebrow">ORGANISATION, STAFF & ITEM MASTER</p>
          <h1>Sites, racks, roles, styles & sets.</h1>
          <p className="heading-copy">
            Manage stores, godown, outlet, rack locations, staff logins/deactivation, styles, and set breaking.
          </p>
        </div>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {statusMessage && <div className="status-banner" role="status">{statusMessage}</div>}

      <section className="workspace-split">
        <article className="panel">
          <h2 className="panel-title">Sites &amp; Racks</h2>
          <form className="stacked-form" onSubmit={handleCreateSite}>
            <div className="form-grid-3">
              <input aria-label="Site Code" placeholder="Code (e.g. S6)" value={siteCode} onChange={(e) => setSiteCode(e.target.value)} />
              <input aria-label="Site Name" placeholder="Site Name" value={siteName} onChange={(e) => setSiteName(e.target.value)} required />
              <select aria-label="Site Type" value={siteType} onChange={(e) => setSiteType(e.target.value as "GODOWN" | "STORE" | "OUTLET")}>
                <option value="STORE">STORE</option>
                <option value="GODOWN">GODOWN</option>
                <option value="OUTLET">OUTLET</option>
              </select>
            </div>
            <button className="primary-btn" type="submit">Add Site</button>
          </form>

          <form className="stacked-form" style={{ marginTop: 10 }} onSubmit={handleCreateRack}>
            <div className="form-grid-2">
              <select aria-label="Rack Site" value={rackSiteId} onChange={(e) => setRackSiteId(e.target.value)}>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.code ?? s.name} — {s.name}</option>
                ))}
              </select>
              <input aria-label="New Rack Name" placeholder="New Rack Name (e.g. R-04)" value={rackName} onChange={(e) => setRackName(e.target.value)} required />
            </div>
            <button className="secondary-btn" type="submit">Add Rack Location</button>
          </form>

          <div className="line-list" style={{ marginTop: 12 }}>
            {sites.map((s) => (
              <div key={s.id} className="line-row-card">
                <div>
                  <strong>{s.code ?? s.name} — {s.name} ({s.type})</strong>
                  <small>
                    {s.isActive ? "Active" : "Inactive"} · Racks: {s.locations.map((l) => l.name).join(", ") || "None"}
                  </small>
                </div>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={async () => {
                    await toggleSiteStatus(s.id, !s.isActive);
                    await loadAll();
                  }}
                >
                  {s.isActive ? "Deactivate" : "Reactivate"}
                </button>
              </div>
            ))}
          </div>
        </article>

        <article className="panel">
          <h2 className="panel-title">Staff Accounts</h2>
          <form className="stacked-form" onSubmit={handleCreateUser}>
            <div className="form-grid-2">
              <input aria-label="Username" placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} required />
              <input aria-label="Full Name" placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            </div>
            <div className="form-grid-3">
              <input aria-label="Password" type="password" placeholder="Password (6+ chars)" value={password} onChange={(e) => setPassword(e.target.value)} required />
              <select aria-label="Staff Role" value={role} onChange={(e) => setRole(e.target.value)}>
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <select aria-label="Assigned Site" value={assignedSiteId} onChange={(e) => setAssignedSiteId(e.target.value)}>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.code ?? s.name}</option>)}
              </select>
            </div>
            <button className="primary-btn" type="submit">Create User</button>
          </form>

          <div className="line-list" style={{ marginTop: 12 }}>
            {users.map((u) => (
              <div key={u.id} className="line-row-card">
                <div>
                  <strong>{u.name} (@{u.username})</strong>
                  <small>{u.role} · {u.isActive ? "Active" : "Deactivated"} · {u.siteIds.length} site(s)</small>
                </div>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={async () => {
                    await updateUserAccount(u.id, { isActive: !u.isActive });
                    await loadAll();
                  }}
                >
                  {u.isActive ? "Deactivate" : "Activate"}
                </button>
              </div>
            ))}
          </div>
        </article>
      </section>

      <section className="workspace-split">
        <article className="panel">
          <h2 className="panel-title">New Style &amp; SKU Variant</h2>
          <form className="stacked-form" onSubmit={handleCreateProduct}>
            <div className="form-grid-2">
              <input aria-label="Style Code" placeholder="Style Code (KR-1099)" value={styleCode} onChange={(e) => setStyleCode(e.target.value)} required />
              <input aria-label="Description" placeholder="Description" value={styleName} onChange={(e) => setStyleName(e.target.value)} required />
            </div>
            <div className="form-grid-3">
              <input aria-label="Colour" placeholder="Colour" value={styleColour} onChange={(e) => setStyleColour(e.target.value)} required />
              <input aria-label="Size" placeholder="Size" value={styleSize} onChange={(e) => setStyleSize(e.target.value)} required />
              <input aria-label="MRP" type="number" placeholder="MRP" value={styleMrp} onChange={(e) => setStyleMrp(e.target.value)} required />
            </div>
            <button className="primary-btn" type="submit">Add Style & Variant</button>
          </form>
        </article>

        <article className="panel">
          <h2 className="panel-title">Set Definitions (1-2-2-2-1) &amp; Set Breaking</h2>
          <form className="stacked-form" onSubmit={handleCreateSet}>
            <div className="form-grid-3">
              <select aria-label="Style for Set" value={setStyleId} onChange={(e) => setSetStyleId(e.target.value)} required>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.code ?? p.name}</option>
                ))}
              </select>
              <input aria-label="Set Code" value={setCode} onChange={(e) => setSetCode(e.target.value)} required />
              <input aria-label="Set Name" value={setName} onChange={(e) => setSetName(e.target.value)} required />
            </div>
            <button className="primary-btn" type="submit">Create Standard 8-Pc Set (S:1 M:2 L:2 XL:2 XXL:1)</button>
          </form>

          <form className="stacked-form" style={{ marginTop: 10 }} onSubmit={handleBreakSet}>
            <div className="form-grid-3">
              <select aria-label="Site for Set Break" value={breakSiteId} onChange={(e) => setBreakSiteId(e.target.value)} required>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.code ?? s.name}</option>)}
              </select>
              <select aria-label="Set to Break" value={breakSetId} onChange={(e) => setBreakSetId(e.target.value)} required>
                {sets.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
              </select>
              <input aria-label="Sets to Break" type="number" min={1} value={breakCount} onChange={(e) => setBreakCount(e.target.value)} required />
            </div>
            <button className="secondary-btn" type="submit">Break Intact Set into Loose Pieces</button>
          </form>
        </article>
      </section>
    </main>
  );
}
