<p align="center">
  <img src="web/public/stockroom-logo.png" alt="StockRoom — Inventory Core for Kashvi Apparel Retail" width="380" />
  <img src="frontend/public/stockroom-logo.png" alt="StockRoom — Inventory Core for Kashvi Apparel Retail" width="380" />
</p>

# StockRoom — Release 1.0

**Multi-company retail & godown inventory control for Kashvi Apparel Retail (Indore)**

StockRoom tracks apparel inventory across **seven sites** — five Indore stores (`S1`–`S5`), one outlet (`OUT`, Dewas Naka), and one central godown (`GDN`, Palda) — down to the piece by **style, colour, size, and site**, backed by an **append-only stock movement ledger**, role- and site-scoped authorization, BullMQ background workers, and real-time Socket.IO updates.
StockRoom tracks apparel inventory across **seven sites** — five Indore stores (`S1`–`S5`), one outlet (`OUT`, Dewas Naka), and one central godown (`GDN`, Palda) — down to the piece by **style, colour, size, and site**, backed by an **append-only stock movement ledger**, role- and site-scoped authorization, background job processing, and real-time updates.

---

## Implemented Modules (Release 1.0)

| Area | Implemented Capabilities |
| --- | --- |
| **Auth & Multi-Tenant Isolation** | `scrypt` password hashing, HMAC-SHA256 JWT tokens, company-scoped routes (`404` across tenants), `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, user deactivation (`isActive`). |
| **Organisations & Users** | Company sites (`GODOWN`, `STORE`, `OUTLET`), rack locations (`POST /api/v1/sites/:id/locations`), site activation/deactivation, staff accounts with 6 RBAC roles and per-site access assignments. |
| **Catalogue & Sets** | Searchable styles (`GET /api/v1/products?search=`), colour/size SKUs, category/fabric/supplier/season/MRP, colour-consistent MRP validation, set ratios (e.g. `1-2-2-2-1` = 8 pcs), and set breaking (`POST /api/v1/sets/break`). |
| **Append-Only Ledger & POS/Adjustments** | PostgreSQL trigger blocking updates/deletes on `stock_movements`; stock card audit trail (`GET /api/v1/stock/:skuId/card`); daily sold entry (`POST /api/v1/stock/daily-sale`); manual adjustments (`POST /api/v1/stock/adjustments`) with fixed reason codes and administrator approval above 20 pieces or Rs. 25,000 MRP value. |
| **Purchase Orders & Receiving** | `POST/GET /api/v1/purchase-orders`, `POST/GET /api/v1/receipts`, partial receiving, automatic set expansion, over-receipt rejection (`409`), supplier challan/season tracking, and group-wide `firstReceiptAt` tracking per style+colour. |
| **Transfers, Shortfalls & Challans** | Two-step `DISPATCHED` → `RECEIVED` transfers with `in_transit` tracking, availability enforcement, shortfall closure notes, store-to-godown stock requests (`/api/v1/stock-requests`), and BullMQ Challan PDFs persisted in PostgreSQL (`ChallanArtifact`). |
| **Blind Rack Counts** | `POST/GET /api/v1/counts`, `POST /api/v1/counts/:id/approve`; expected stock hidden from `store_staff`; `store_manager` approval capped at `<= 2` pieces variance per rack (`403` above cap, routed to `godown_in_charge` or `administrator`). |
| **Customer Holds & Tailor** | 3-day inclusive holds (`/api/v1/holds`), single 2-day Store Manager extension (`/extend`), automatic expiry sweep, and tailor allocations (`/api/v1/tailor`), excluding held/tailor stock from `available`. |
| **Season Ageing (>90 Days)** | `/api/v1/ageing` tracks time since first receipt of `style+colour` anywhere in the company (excluding `OUTLET` sites), renders printable PDFs (`/api/v1/ageing/pdf`), and dispatches markdown transfers (`/api/v1/ageing/move-to-outlet`). |
| **Data Loader (BullMQ + `xlsx`)** | `/api/v1/imports` parses `.xlsx`/CSV/JSON stock dumps, normalizes style codes, colours, sizes (`Free`, `XXL`, preserves numeric `38–44`), MRPs, and `dd-mm-yy` dates, skips blank-colour or negative-stock rows, guarantees file-hash + movement idempotency, and stores row-by-row reports. |
| **Live Sync (Socket.IO)** | Authenticated JWT handshakes join company rooms (`company:<id>`) and emit post-commit `stock:changed` events so UI inventory views refresh automatically without page reload. |
| **Web App (`web/` — React 18 + Vite)** | Views for Inventory (style pills, site grid, Stock Card / Sale / Adjustment modal), Receiving, Transfers & Store Requests, Counts, Holds & Tailor, Ageing >90d, Data Import, and Admin. |

---

## Folder Structure

```text
web/                           React 18 + TypeScript app (Vite)
  public/                      StockRoom logo lockup & browser favicon
  src/
    api/                       Typed REST & Socket.IO clients
    components/                Receiving, Counts, Holds & Tailor, Ageing, Import, Admin & Stock Card UI
api/                           Node.js 22 + Express + TypeScript API
  src/
| **Web App (React 18 + Vite)** | Views for Inventory (style pills, site grid, Stock Card / Sale / Adjustment modal), Receiving, Transfers & Store Requests, Counts, Holds & Tailor, Ageing >90d, Data Import, and Admin. |

---

## Architecture & Repository Map

![StockRoom architecture diagram](docs/images/stockroom-architecture.png)

```text
backend/
  prisma/
    schema.prisma              Multi-tenant schema (users, sites, styles, ledger, POs, counts, holds, imports)
    migrations/                Checked-in PostgreSQL constraints, triggers & Release 1.0 schema
  src/
    app.ts & server.ts         Express + Socket.IO server, BullMQ queues/workers & hold expiry sweep
    modules/
      auth/                    scrypt hashing, JWT tokens, active-user context, RBAC guards
      organisations/           Sites, racks, staff users & deactivation
      catalogue/               Styles, variants, search, set definitions & breaking
      ledger/                  Immutable StockMovement ledger, stock grid, daily sales & adjustments
      receiving/               Purchase orders & partial/set goods receipts
      transfers/               Dispatch, receive, shortfall closure, stock requests & challan PDFs
      counts/                  Blind rack counts & manager/admin variance approvals
      holds/                   3-day customer holds, extensions, auto-expiry & tailor allocations
      ageing/                  >90-day ageing report, printable PDF & Move-to-Outlet transfers
      imports/                 xlsx/CSV normalizer & idempotent import processing
    workers/                   BullMQ background jobs (challan.worker, challan.processor, imports.worker)
    realtime/socket.ts         Company-isolated Socket.IO publisher
    scripts/                   CLI helpers (run-prisma, seed-kashvi, create-user)
  prisma/
    schema.prisma              Multi-tenant PostgreSQL schema
    migrations/                Constraints, triggers & Release 1.0 migrations
  test/                        Vitest unit & live PostgreSQL/Redis integration suites
docker-compose.yml             Local PostgreSQL 16 and Redis 7 services
.github/workflows/ci.yml       Prisma setup, typecheck, tests, and build
render.yaml                    Render staging/production blueprint
docs/                          Staff guide, architecture & acceptance checklist
README.md                      How to run it
      transfers/               Dispatch, receive, shortfall closure, stock requests & durable challan PDFs
      counts/                  Blind rack counts & manager/admin variance approvals
      holds/                   3-day customer holds, extensions, auto-expiry & tailor allocations
      ageing/                  >90-day ageing report, printable PDF & Move-to-Outlet transfers
      imports/                 xlsx/CSV normalizer, idempotent BullMQ worker & row reporting
    realtime/socket.ts         Company-isolated Socket.IO publisher
    scripts/                   Database CLI helpers (run-prisma, seed-kashvi, create-user)
  test/                        Vitest unit & live PostgreSQL/Redis integration suites
frontend/
  public/                      StockRoom logo lockup & browser favicon
  src/
    api/                       Typed REST & Socket.IO clients
    components/                Receiving, Counts, Holds & Tailor, Ageing, Import, Admin & Stock Card UI
    App.tsx, TransfersPage.tsx, TransferReceivePanel.tsx
docs/
  staff-guide.md               Role permissions & store/godown operating guide
  system-design.md             Architecture, invariants, and delivery notes
  acceptance-checklist.md      Acceptance verification checklist
compose.yaml                   Local PostgreSQL 16 & Redis 7 services
render.yaml                    Staging/production Render deployment blueprint
```

---

## Core Ledger & Business Invariants

1. **Stock is tracked by style, colour, and size.** Set receipts/transfers expand by size ratio into individual SKU movements.
2. **Immutable ledger.** `stock_movements` rows cannot be updated or deleted at the PostgreSQL trigger level; all adjustments post signed deltas or explicit reversals.
3. **Reserved stock protection.** `available = on_hand - on_hold - at_tailor`. On-hold and at-tailor garments cannot be transferred out or sold from available inventory.
4. **Site & tenant isolation.** Every read and mutation is scoped by `actor.companyId` from verified auth credentials (`404` for cross-tenant IDs), and write routes enforce `actor.siteIds`.

---

## Getting Started (Windows PowerShell)

### Requirements
- **Node.js 22.x** and npm (see [`.nvmrc`](.nvmrc))
- **Docker Desktop** (for local PostgreSQL 16 + Redis 7)

### 1. Install Dependencies & Configure `.env`
```powershell
git clone https://github.com/AbhijatPatel/StockRoom6.git
Set-Location StockRoom6
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```
Ensure `DATABASE_URL` in `.env` matches `docker-compose.yml` (default port `5433` or `5432` per `POSTGRES_PORT`) and set `REDIS_URL=redis://localhost:6379`.
Ensure `DATABASE_URL` in `.env` matches `compose.yaml` (default port `5433` or `5432` per `POSTGRES_PORT`) and set `REDIS_URL=redis://localhost:6379`.

### 2. Start PostgreSQL + Redis, Apply Migrations & Seed Kashvi Data
Make sure Docker Desktop is running, then run:

```powershell
docker compose up -d postgres redis
npm run prisma:generate --workspace api
npm run prisma:deploy --workspace api
npm run seed --workspace api
npm run prisma:generate --workspace backend
npm run prisma:deploy --workspace backend
npm run seed --workspace backend
```

### 3. Create Your Admin Login (Optional)
Create or update any staff login in `KASHVI` cleanly (wrap your chosen password in single quotes):

```powershell
npm run user:create --workspace api -- <username> '<your-password>' administrator "Full Name"
npm run user:create --workspace backend -- <username> '<your-password>' administrator "Full Name"
```

Seeded default `KASHVI` usernames created by `seed-kashvi.ts` (use `SEED_DEFAULT_PASSWORD` before running seed to set a custom shared password):
- `admin` (`administrator`)
- `godown` (`godown_in_charge`)
- `merch` (`merchandiser`)
- `mgr_s1` (`store_manager`, MG Road `S1`)
- `staff_s1` (`store_staff`, MG Road `S1`)
- `viewer` (`viewer`)

### 4. Start API & Web App
Run in two separate terminals from `StockRoom6`:

```powershell
# Terminal 1 — API + Socket.IO + BullMQ workers
npm run dev:api

# Terminal 2 — React 18 Vite dev server
npm run dev:web
### 4. Start API & Frontend Servers
Run in two separate terminals from `StockRoom6`:

```powershell
# Terminal 1 — API + Socket.IO + BullMQ worker
npm run dev:backend

# Terminal 2 — React 18 Vite dev server
npm run dev:frontend
```

- Web App: [http://localhost:5173](http://localhost:5173)
- Health Check: [http://localhost:3001/api/v1/health](http://localhost:3001/api/v1/health)

---

## Verification, Typecheck & Build

With PostgreSQL and Redis running locally (matching `.env`):

```powershell
npm run typecheck
npm test
npm run build
```

All 14 `api/test/` Vitest suites (`44` tests) and both workspace builds (`tsc` + `vite build`) run via CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).
All 14 backend Vitest suites (`44` tests — unit tests + concurrent ledger, transfers, auth/RBAC, receiving, blind counts, holds, ageing, idempotent imports, and Socket.IO tenant room isolation) and both workspace builds (`tsc` + `vite build`) run cleanly via CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

---

## Contributing & Data Safety

- Work on a `task/<name>` branch and open a pull request into `main`.
- Never commit `.env`, credentials, JWT secrets, passwords, or confidential client documents/dumps (`.gitignore` excludes them automatically).
- Stop local containers while keeping data:
  ```powershell
  docker compose down
  ```
- See [docs/staff-guide.md](docs/staff-guide.md) for staff procedures and [DECISIONS.md](DECISIONS.md) for architecture decisions.

---

## Team 6

| Member | Module Ownership |
| --- | --- |
| Abhijat Patel | Ledger, Transfers & Challans |
| Shashank Kashyap | Counts, Holds & Live Updates |
| Tushar Ashok Popalghat | Organisation, Auth & Data Loader |
| Kagithala Vishnu Sai | Item Master, Receiving & Ageing |
