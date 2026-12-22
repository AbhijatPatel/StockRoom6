<p align="center">
  <img src="web/public/stockroom-logo.png" alt="StockRoom — Inventory Core for Kashvi Apparel Retail" width="320" />
</p>

<h1 align="center">StockRoom — Multi-Site Apparel Inventory Core</h1>

<p align="center">
  <strong>Size-wise, colour-wise, and site-wise stock control built on an immutable movement ledger for Kashvi Apparel Retail (Indore).</strong>
</p>

<p align="center">
  <a href="https://github.com/AbhijatPatel/StockRoom6/actions/workflows/ci.yml">
    <img src="https://github.com/AbhijatPatel/StockRoom6/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Status" />
  </a>
  <img src="https://img.shields.io/badge/Node.js-22.x-339933?logo=nodedotjs&logoColor=white" alt="Node.js 22.x" />
  <img src="https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL 16" />
  <img src="https://img.shields.io/badge/Redis-7%20%2B%20BullMQ-DC382D?logo=redis&logoColor=white" alt="Redis 7 + BullMQ" />
  <a href="https://stockroom6-web-2qd8.onrender.com">
    <img src="https://img.shields.io/badge/Live%20Demo-Render-46E3B7?logo=render&logoColor=black" alt="Live Deployment on Render" />
  </a>
</p>

---

## Table of Contents

1. [Project Title and Tagline](#1-project-title-and-tagline)
2. [Project Overview](#2-project-overview)
3. [Problem Statement](#3-problem-statement)
4. [Proposed Solution](#4-proposed-solution)
5. [Project Objectives](#5-project-objectives)
6. [Key Features](#6-key-features)
7. [Technology Stack](#7-technology-stack)
8. [System Architecture Diagram](#8-system-architecture-diagram)
9. [Application Workflow Diagram](#9-application-workflow-diagram)
10. [Folder Structure](#10-folder-structure)
11. [Database Schema / ER Diagram](#11-database-schema--er-diagram)
12. [API Documentation](#12-api-documentation)
13. [Screenshots and Demo](#13-screenshots-and-demo)
14. [Prerequisites](#14-prerequisites)
15. [Installation and Setup](#15-installation-and-setup)
16. [Environment Variables](#16-environment-variables)
17. [How to Run the Project](#17-how-to-run-the-project)
18. [Testing and Validation](#18-testing-and-validation)
19. [Challenges and Solutions](#19-challenges-and-solutions)
20. [Future Enhancements](#20-future-enhancements)
21. [Team Members / Contributors](#21-team-members--contributors)
22. [License](#22-license)

---

## 1. Project Title and Tagline

**StockRoom (Release 1.0)** — *Multi-tenant, immutable-ledger apparel inventory control for Kashvi Apparel Retail across Palda Godown, five Indore retail stores, and Dewas Naka Outlet.*

---

## 2. Project Overview

StockRoom is a production-oriented, multi-company inventory control system engineered for **Kashvi Apparel Retail (Indore)**. It manages stock across **seven connected sites** — central godown (`GDN`, Palda), five retail stores (`S1` MG Road, `S2` Vijay Nagar, `S3` Sapna Sangeeta, `S4` Rajwada, `S5` Treasure Island Mall), and one markdown outlet (`OUT`, Dewas Naka) — tracking every garment down to **style, colour, size, and site**.

Unlike traditional stock tables where quantities are overwritten in place, StockRoom enforces an **append-only movement ledger** backed by PostgreSQL triggers, atomic transactions, BullMQ background workers, and Socket.IO live room broadcasts. It also implements Kashvi's domain-specific rules: fixed **1-2-2-2-1** set receiving and breaking, **3-day customer holds** and **tailor alterations** excluded from available stock, **>90-day season ageing** markdowns, **blind rack counts** with role-capped approvals, and **Sale-or-Return (SOR) consignment lehengas** tracked separately with a **15 February** return-due report.

---

## 3. Problem Statement

Before StockRoom, Kashvi Apparel Retail tracked inventory only at the style level without reliable visibility into **colour, size, or site location**:
- **Blind size stockouts:** One store ran out of `M` or `L` kurtis while another store or the Palda godown held idle stock.
- **Unprotected reservations:** Garments held for customers or sent for tailoring appeared available, causing accidental double-sales or transfers.
- **Untracked set ratios:** Goods arrive from suppliers in fixed 8-piece sets (`S:1, M:2, L:2, XL:2, XXL:1`), but manual spreadsheets broke set integrity during receiving and inter-store dispatches.
- **Silent overwrites & transfer discrepancies:** Direct balance edits left no audit trail, and inter-site dispatches lacked two-step (`DISPATCHED` → `RECEIVED`) in-transit accounting and delivery challans.
- **Dirty legacy stock dumps:** Supplier/legacy `.xlsx` exports contained inconsistent style codes, colour names, size labels, and negative balances.
- **Consignment mixing:** Sale-or-Return (SOR) wedding lehengas needed strict separation from owned inventory and supplier-wise return-due tracking before **15 February**.

---

## 4. Proposed Solution

StockRoom solves these problems through four architectural pillars:
1. **Immutable Movement Ledger (`WHAT / WHY / HOW`):**
   - **What:** Every stock change is stored as a signed `StockMovement` row with actor, timestamp, reason, and reference.
   - **Why:** Prevents silent edits and preserves full auditability for every SKU.
   - **How:** PostgreSQL triggers block `UPDATE` and `DELETE` on `stock_movements`; `StockBalance` rows are maintained transactionally alongside movements with `on_hand - on_hold - at_tailor >= 0` guards.
2. **Two-Step Transfers & BullMQ Delivery Challans:**
   - **What:** Site transfers move strictly through `DISPATCHED` → `RECEIVED` (with shortfall closure and store stock requests).
   - **Why:** Keeps `in_transit` stock visible and eliminates double-receive races.
   - **How:** Conditional atomic state updates prevent concurrent double-receipts, while BullMQ (`challan.worker`) generates and stores PDF challans (`ChallanArtifact`) in PostgreSQL.
3. **Domain Rules Built into API Guards:**
   - **What:** Set expansion (`1-2-2-2-1`), 3-day holds (`+2d` single extension), tailor locks, blind count variance caps (`<= 2` pcs for Store Managers), >90-day ageing reports, and separate SOR lots/movements.
   - **Why:** Business rules cannot be bypassed from any client or race condition.
   - **How:** All invariants run inside Prisma `$transaction` blocks on the Express API, scoped by verified JWT `companyId` and `siteIds`.
4. **Idempotent Background Data Loader & Real-Time UI:**
   - **What:** `.xlsx`/CSV/JSON stock dumps are normalized asynchronously with row-by-row outcomes (`LOADED_AS_IS`, `LOADED_CORRECTED`, `SKIPPED`), and stock views update live without page refresh.
   - **Why:** Handles large client stock files safely without blocking HTTP requests or duplicating stock on retry.
   - **How:** SHA-256 `fileHash` deduplication + BullMQ (`imports.worker`) + post-commit Socket.IO `stock:changed` emissions to `company:<id>` rooms.

---

## 5. Project Objectives

- Enforce strict **multi-tenant isolation** (`404` across companies) and **6-role RBAC** (`administrator`, `godown_in_charge`, `merchandiser`, `store_manager`, `store_staff`, `viewer`) with site-level write scoping.
- Guarantee **concurrent ledger accuracy** under parallel writes (verified with 50 concurrent entry tests).
- Support **partial PO receipts**, automatic **set ratio expansion**, and **over-receipt rejection (`409`)**.
- Provide **two-step transfers**, **shortfall notes**, **store-to-godown stock requests**, and **printable Challan PDFs**.
- Separate **Sale-or-Return (SOR)** consignment stock from owned stock in every balance, movement, and report, including a **15 February** return-due report.
- Deliver a responsive **React 18 + TypeScript** web application with real-time Socket.IO updates, deployed publicly on Render with automated GitHub Actions CI.

---

## 6. Key Features

| Module | What It Does & How It Works |
| --- | --- |
| **Auth & Multi-Tenant Isolation** | `scrypt` password hashing, HMAC-SHA256 JWT tokens, active-user & active-company enforcement (`isActive`), `POST /api/v1/auth/login`, `GET /api/v1/auth/me`. Cross-tenant resource lookups return `404`. |
| **Organisations & Staff RBAC** | Multi-site hierarchy (`GODOWN`, `STORE`, `OUTLET`), rack locations, site status toggles, and 6 staff roles with explicit `UserSiteAccess` assignments. |
| **Item Master & Set Ratios** | Style & SKU variant catalogue unique per company (`(companyId, code)`), colour-consistent MRP validation, set ratio definitions (e.g., `1-2-2-2-1` = 8 pcs), and set-breaking audit events (`SetEvent`). |
| **Immutable Ledger & POS** | Append-only `stock_movements` protected by PostgreSQL triggers, Stock Card history (`GET /api/v1/stock/:skuId/card`), daily POS sales, manual adjustments with fixed reason codes and admin approval above `20` pcs or `Rs. 25,000` MRP. |
| **Purchase Orders & Receiving** | `OWNED` and `SALE_OR_RETURN` POs, partial receipts, automatic set expansion into SKU balances, over-receipt rejection (`409`), and `firstReceiptAt` tracking per style+colour. |
| **Transfers & Challan PDFs** | `DISPATCHED` → `RECEIVED` lifecycle, `in_transit` tracking, held/tailor availability protection, shortfall closure (`>1/50` requires manager note), store stock requests, and BullMQ-generated PDFs via `pdfkit`. |
| **Blind Rack Counts** | Floor staff submit rack counts without seeing `expectedQuantity` (`null` in API response for `store_staff`). Differences require approval; `store_manager` approvals are capped at `<= 2` pieces variance (`403` above cap). |
| **Holds & Tailor Protection** | 3-day inclusive customer holds with a single 2-day `store_manager` extension, automated expiry sweep (`setInterval`), and tailor allocations. Both deduct from `available` (`on_hand - on_hold - at_tailor`). |
| **Season Ageing (`>90d`)** | Tracks days since `firstReceiptAt` across non-outlet sites, exports printable PDFs (`/api/v1/ageing/pdf`), and dispatches markdown transfers directly to `OUT` (`/api/v1/ageing/move-to-outlet`). |
| **Sale-or-Return (SOR)** | Dedicated `SorLot`, immutable `SorMovement`, `SupplierReturn`, and `SupplierReturnLine` models keeping consignment lehengas apart from owned stock, with supplier-wise return-due reports (`15 Feb`). |
| **BullMQ Data Loader** | Asynchronous `.xlsx`/CSV/JSON stock normalization (trims codes, maps sizes/colours, parses `dd-mm-yy`, skips blank-colour/negative rows), SHA-256 `fileHash` idempotency (`duplicateOfJobId`), and row-level reports. |
| **Real-Time Sync** | Authenticated Socket.IO connections join `company:<id>` rooms and broadcast post-commit `stock:changed` events so open inventory screens refresh automatically. |

---

## 7. Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend (`web/`)** | React 18.3, TypeScript 5.7, Vite 6, Socket.IO Client 4.8, Custom CSS (Responsive + 3D UI transitions) |
| **Backend (`api/`)** | Node.js 22, Express 4.21, TypeScript 5.7, Zod 4, Socket.IO 4.8, `pdfkit`, `bwip-js`, `xlsx` |
| **Database & ORM** | PostgreSQL 16 (with custom immutability triggers & partial unique indexes), Prisma 6.19 |
| **Queue & Cache** | Redis 7 (`ioredis`), BullMQ 6.7 (`imports.worker`, `challan.worker`) |
| **Testing** | Vitest 5.1, Supertest 7.0 (`17` unit & live integration test suites) |
| **DevOps & Hosting** | Docker Compose (local PostgreSQL 16 + Redis 7), GitHub Actions CI (`.github/workflows/ci.yml`), Render Blueprint (`render.yaml`) |

---

## 8. System Architecture Diagram

```mermaid
flowchart TD
    Client["Web Client (React 18 + Vite)<br/>stockroom6-web-2qd8.onrender.com"]
    API["Express API + Socket.IO Server<br/>Node.js 22 · stockroom6-api-jdoq.onrender.com"]
    Auth["Auth & RBAC Middleware<br/>scrypt + HMAC-SHA256 JWT + Site Scope"]
    Modules["Domain Modules<br/>ledger · receiving · transfers · counts<br/>holds · ageing · sor · catalogue · orgs · imports"]
    Queue["Redis 7 + BullMQ Queues<br/>imports · transfer-challans"]
    Workers["Background Workers<br/>imports.worker.ts · challan.worker.ts"]
    DB[("PostgreSQL 16 + Prisma<br/>31 Models · Append-Only Triggers")]

    Client -->|"REST (HTTPS / JSON)"| API
    Client <-->|"WebSocket (company:&lt;id&gt; room)"| API
    API --> Auth --> Modules
    Modules -->|"ACID $transaction"| DB
    Modules -->|"Enqueue async jobs"| Queue
    Queue --> Workers
    Workers -->|"Row results &amp; PDF artifacts"| DB
    Modules -.->|"Post-commit stock:changed"| API
```

---

## 9. Application Workflow Diagram

```mermaid
flowchart LR
    PO["1. Purchase Order<br/>(OWNED or SALE_OR_RETURN)"] --> GRN["2. Goods Receipt<br/>Partial OK · Over-Receipt 409<br/>1-2-2-2-1 Set Expansion"]
    GRN -->|"OWNED"| Ledger["3a. Immutable StockMovement<br/>&amp; StockBalance"]
    GRN -->|"SALE_OR_RETURN"| SOR["3b. Separate SorLot<br/>&amp; SorMovement"]

    Ledger -->|"Dispatch"| TRF["4. Two-Step Transfer<br/>DISPATCHED → RECEIVED<br/>+ BullMQ Challan PDF"]
    Ledger -->|"Lock"| Hold["5. Holds (3d) &amp; Tailor<br/>Excluded from Available"]
    Ledger -->|"Verify"| Count["6. Blind Rack Count<br/>Manager Cap &lt;= 2 pcs"]
    Ledger -->|"&gt;90 Days"| Age["7. Season Ageing<br/>PDF + Move to Outlet (OUT)"]
    SOR -->|"Sell / Return"| Due["8. Consignment Sales &amp;<br/>15 Feb Return-Due Report"]

    Ledger -.->|"Post-Commit Socket.IO"| UI["Live UI Auto-Refresh"]
```

---

## 10. Folder Structure

```text
StockRoom6/
├── web/                               # React 18 + TypeScript + Vite frontend
│   ├── public/                        # StockRoom logo (stockroom-logo.png) & favicon
│   └── src/
│       ├── api/                       # Typed REST & Socket.IO clients (client.ts, modules.ts, stock.ts, realtime.ts)
│       ├── components/                # LoginPage, ReceivingPage, CountsPage, HoldsTailorPage,
│       │                              # AgeingPage, SorPage, ImportPage, AdminPage, StockCardModal
│       ├── App.tsx                    # Workspace shell, auth gate, inventory matrix & navigation
│       ├── TransfersPage.tsx          # Dispatch, receive, shortfall close, stock requests & challans
│       ├── TransferReceivePanel.tsx   # Transfer receipt & shortfall controls
│       └── style.css                  # Theme tokens, responsive layout & login command center styles
│
├── api/                               # Node.js 22 + Express + TypeScript backend
│   ├── prisma/
│   │   ├── schema.prisma              # 31 PostgreSQL models across all domains
│   │   └── migrations/                # SQL migrations, immutability triggers & unique constraints
│   ├── src/
│   │   ├── app.ts & server.ts         # Express app factory, Socket.IO server, workers & hold expiry sweep
│   │   ├── config/env.ts              # Zod-validated environment configuration
│   │   ├── middleware/errors.ts       # Centralized error & 404 handlers
│   │   ├── realtime/socket.ts         # Tenant-isolated Socket.IO publisher
│   │   ├── scripts/                   # seed-kashvi.ts, create-user.ts, run-prisma.ts
│   │   ├── workers/                   # BullMQ processors: challan.worker.ts, challan.processor.ts, imports.worker.ts
│   │   └── modules/                   # Modular monolith domain packages:
│   │       ├── auth/                  # scrypt hashing, JWT signing, active-user context, RBAC guards
│   │       ├── organisations/         # Companies, sites, rack locations, staff users & access
│   │       ├── catalogue/             # Styles, variants, set definitions & set breaking
│   │       ├── ledger/                # Immutable movements, stock grid, stock card, POS & adjustments
│   │       ├── receiving/             # Purchase orders & partial/set goods receipts
│   │       ├── transfers/             # Two-step transfers, shortfall close, stock requests & challan PDFs
│   │       ├── counts/                # Blind rack counts & threshold-gated approvals
│   │       ├── holds/                 # 3-day customer holds, extensions, expiry & tailor allocations
│   │       ├── ageing/                # >90-day ageing report, printable PDF & Move-to-Outlet
│   │       ├── sor/                   # Sale-or-Return lots, movements, supplier returns & due reports
│   │       └── imports/               # xlsx/CSV normalizer & idempotent import jobs
│   └── test/                          # 17 Vitest unit & integration test suites
│
├── docs/                              # Architecture diagram, design docs, staff guide & acceptance checklist
│   └── images/stockroom-architecture.png
├── .github/workflows/ci.yml           # GitHub Actions CI (Postgres 16 + Redis 7 + typecheck + test + build)
├── docker-compose.yml                 # Local PostgreSQL 16 + Redis 7 containers
├── render.yaml                        # Render Blueprint (API, Web static site, Postgres, Redis)
├── .env.example                       # Environment template (no secrets)
├── DECISIONS.md                       # Architecture & engineering decision log
└── README.md                          # Project documentation
```

---

## 11. Database Schema / ER Diagram

The Prisma schema (`api/prisma/schema.prisma`) defines **31 models** partitioned by `companyId` for multi-tenant isolation:

```mermaid
erDiagram
    Company ||--o{ Site : owns
    Company ||--o{ User : employs
    Company ||--o{ Style : catalogs
    Site ||--o{ Location : contains
    User ||--o{ UserSiteAccess : assigned_to
    Site ||--o{ UserSiteAccess : grants

    Style ||--o{ ItemVariant : has_skus
    Style ||--o{ SetDefinition : defines_ratios
    ItemVariant ||--o{ StockMovement : records
    ItemVariant ||--o{ StockBalance : summarizes
    Site ||--o{ StockBalance : holds_at

    Company ||--o{ PurchaseOrder : places
    PurchaseOrder ||--o{ PurchaseOrderLine : contains
    PurchaseOrder ||--o{ GoodsReceipt : receives

    Company ||--o{ Transfer : initiates
    Transfer ||--o{ TransferLine : moves
    Transfer ||--o| ChallanArtifact : generates_pdf

    Site ||--o{ CountSession : audits
    CountSession ||--o{ CountLine : counts
    ItemVariant ||--o{ CustomerHold : reserves
    ItemVariant ||--o{ TailorAllocation : alters

    PurchaseOrder ||--o{ SorLot : consigns
    SorLot ||--o{ SorMovement : tracks
    Company ||--o{ SupplierReturn : sends_back
    SupplierReturn ||--o{ SupplierReturnLine : returns
```

---

## 12. API Documentation

All endpoints are served under `/api/v1` (except `/health`, which also responds at `/api/v1/health`). Protected routes require `Authorization: Bearer <token>`.

### Health & Authentication

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health`, `/api/v1/health` | Service health check (`status`, `service`, `timestamp`). |
| `POST` | `/api/v1/auth/login` | Authenticate staff (`companyCode`, `username`, `password`) and return JWT + user session. |
| `GET` | `/api/v1/auth/me` | Return the verified current user profile, role, and assigned `siteIds`. |

### Organisations, Users & Catalogue

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` / `POST` | `/api/v1/sites` | List or create sites (`GODOWN`, `STORE`, `OUTLET`). |
| `PATCH` | `/api/v1/sites/:id/status` | Activate or deactivate a site. |
| `POST` | `/api/v1/sites/:id/locations` | Add a rack/location inside a site. |
| `GET` / `POST` | `/api/v1/users` | List staff accounts or create a new staff user with role and site assignments. |
| `PATCH` | `/api/v1/users/:id` | Update user role, sites, name, or active status. |
| `GET` / `POST` | `/api/v1/products` | Search styles (`?search=`) or create a style with colour/size SKU variants. |
| `GET` | `/api/v1/products/:id` | Fetch a single style and its variants (tenant-scoped `404` across companies). |
| `PATCH` | `/api/v1/products/:id/discontinue` | Mark a style as discontinued. |
| `GET` / `POST` | `/api/v1/sets` | List or create set ratio definitions (e.g., `1-2-2-2-1`). |
| `POST` | `/api/v1/sets/break` | Break intact sets at a site into loose pieces with a `SetEvent` audit record. |

### Stock Ledger, Receiving & Transfers

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/stock` | Query size-wise balances (`onHand`, `inTransit`, `onHold`, `atTailor`, `available`) by `productId` or `skuId`. |
| `GET` | `/api/v1/stock/:skuId/card` | Fetch chronological stock movement card with running balance, actor, and timestamp. |
| `POST` | `/api/v1/stock/daily-sale` | Record a daily POS sale against available site stock. |
| `POST` | `/api/v1/stock/adjustments` | Post a signed manual adjustment (requires admin approval above `20` pcs or `Rs. 25,000`). |
| `GET` / `POST` | `/api/v1/purchase-orders` | List or create purchase orders (`OWNED` or `SALE_OR_RETURN`). |
| `GET` | `/api/v1/purchase-orders/:id` | Fetch PO details, lines, and recorded receipts. |
| `GET` / `POST` | `/api/v1/receipts` | List or post partial/full goods receipts (expands sets; rejects over-receipt with `409`). |
| `GET` / `POST` | `/api/v1/transfers` | List or create site-to-site transfers. |
| `GET` | `/api/v1/transfers/:id` | Fetch transfer lines, status, and shortfall details. |
| `POST` | `/api/v1/transfers/:id/dispatch` | Dispatch a transfer (`DISPATCHED`), deducting available stock and adding `in_transit`. |
| `POST` | `/api/v1/transfers/:id/receive` | Receive a dispatched transfer (`RECEIVED`), clearing `in_transit` and logging any shortfall. |
| `POST` | `/api/v1/transfers/:id/close` | Close a shortfall transfer (requires store-manager note above `1/50`). |
| `POST` | `/api/v1/transfers/:id/challan` | Queue BullMQ PDF challan generation for a transfer. |
| `GET` | `/api/v1/transfers/:id/challan/jobs/:jobId` | Poll challan PDF job status. |
| `GET` | `/api/v1/transfers/:id/challan.pdf` | Stream the generated Challan PDF. |
| `GET` / `POST` | `/api/v1/stock-requests` | List or submit store-to-godown stock replenishment requests. |
| `POST` | `/api/v1/stock-requests/:id/fulfill` | Fulfill a stock request by creating/linking a dispatch transfer. |

### Counts, Holds, Tailor, Ageing, Sale-or-Return & Imports

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` / `POST` | `/api/v1/counts` | List or submit blind rack counts (`expectedQuantity` masked for `store_staff`). |
| `GET` | `/api/v1/counts/:id` | Inspect a count session and line variances. |
| `POST` | `/api/v1/counts/:id/approve` | Approve or reject a count (`store_manager` capped at `<= 2` pcs variance). |
| `GET` / `POST` | `/api/v1/holds` | List or place a 3-day inclusive customer hold. |
| `POST` | `/api/v1/holds/:id/extend` | Extend a hold once by `+2` days (`store_manager`; second extension rejected `409`). |
| `POST` | `/api/v1/holds/:id/release` | Release an active hold early. |
| `POST` | `/api/v1/holds/expire` | Run hold expiration sweep. |
| `GET` / `POST` | `/api/v1/tailor` | List or allocate pieces to a tailor (excluded from `available`). |
| `POST` | `/api/v1/tailor/:id/return` | Return altered pieces from tailor back to available stock. |
| `GET` | `/api/v1/ageing` | List non-outlet stock older than threshold (default `90` days from `firstReceiptAt`). |
| `GET` | `/api/v1/ageing/pdf` | Download printable Season Ageing PDF report. |
| `POST` | `/api/v1/ageing/move-to-outlet` | Dispatch aged stock directly to the `OUT` outlet site. |
| `GET` | `/api/v1/sor/lots` | List Sale-or-Return consignment lehenga lots and sold/returned/remaining quantities. |
| `POST` | `/api/v1/sor/sales` | Record a Sale-or-Return consignment sale against a lot. |
| `GET` / `POST` | `/api/v1/sor/returns` | List or post supplier returns for unsold SOR lehengas. |
| `GET` | `/api/v1/sor/return-due-report` | Generate supplier-wise SOR return-due report (default `15 February` deadline). |
| `GET` / `POST` | `/api/v1/imports` | List import jobs or submit a `.xlsx`/CSV/JSON stock file to BullMQ. |
| `GET` | `/api/v1/imports/:id` | Poll import job summary and row-by-row outcomes (`LOADED_AS_IS`, `LOADED_CORRECTED`, `SKIPPED`). |

---

## 13. Screenshots and Demo

- **Live Web Application:** [https://stockroom6-web-2qd8.onrender.com](https://stockroom6-web-2qd8.onrender.com)
- **Live API Health Endpoint:** [https://stockroom6-api-jdoq.onrender.com/api/v1/health](https://stockroom6-api-jdoq.onrender.com/api/v1/health) *(Render free-tier instances may take ~20–30 seconds on cold start)*

**Architecture Overview (`docs/images/stockroom-architecture.png`):**

![StockRoom Architecture Diagram](docs/images/stockroom-architecture.png)

**Demo Credentials (`KASHVI` — created by `seed-kashvi.ts`):**

| Role | Username | Password | Scope |
| --- | --- | --- | --- |
| `administrator` | `admin` | `Kashvi@2026` | Full access across all 7 sites |
| `godown_in_charge` | `godown` | `Kashvi@2026` | Palda Godown (`GDN`) receiving & dispatches |
| `merchandiser` | `merch` | `Kashvi@2026` | Catalogue, POs, ageing & SOR reports |
| `store_manager` | `mgr_s1` | `Kashvi@2026` | MG Road (`S1`) approvals (`<=2` count cap), holds |
| `store_staff` | `staff_s1` | `Kashvi@2026` | MG Road (`S1`) daily sales, holds, blind counts |
| `viewer` | `viewer` | `Kashvi@2026` | Read-only stock & audit view |

*(Override the default seed password via `SEED_DEFAULT_PASSWORD` before running `seed-kashvi.ts`.)*

---

## 14. Prerequisites

- **Node.js 22.x** and **npm** (see [`.nvmrc`](.nvmrc))
- **Docker Desktop** (for local PostgreSQL 16 and Redis 7 via `docker-compose.yml`)
- **Git**

---

## 15. Installation and Setup

```powershell
# 1. Clone the repository
git clone https://github.com/AbhijatPatel/StockRoom6.git
Set-Location StockRoom6

# 2. Install workspace dependencies (api + web)
npm ci

# 3. Create your local .env from the template
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Edit `.env` to set your local PostgreSQL password, `DATABASE_URL`, `REDIS_URL`, and a `16+` character `JWT_SECRET`.

---

## 16. Environment Variables

Defined in [`.env.example`](.env.example):

| Variable | Description | Example / Default |
| --- | --- | --- |
| `NODE_ENV` | Runtime environment (`development`, `test`, `production`) | `development` |
| `PORT` | Express API port | `3001` |
| `CORS_ORIGIN` | Allowed frontend origin(s) for CORS | `http://localhost:5173` |
| `FRONTEND_URL` | Deployed frontend URL for CORS & links | `http://localhost:5173` |
| `STAGING_DEMO` | Enables staging demo flags when `true` | `false` |
| `VITE_API_URL` | Optional API base URL for `web` production builds | `""` (uses Vite proxy locally) |
| `POSTGRES_PORT` | Host port mapped by `docker-compose.yml` | `5432` |
| `DATABASE_URL` | PostgreSQL connection string for Prisma | `postgresql://stockroom:<password>@localhost:5432/stockroom` |
| `REDIS_URL` | Redis connection string for BullMQ | `redis://localhost:6379` |
| `JWT_SECRET` | Secret key (`16+` chars) for signing auth tokens | `replace-with-at-least-16-characters` |
| `JWT_EXPIRES_IN` | Token expiration duration | `12h` |
| `DEV_AUTH_*` | Optional local-only mock identity (`COMPANY_ID`, `USER_ID`, `ROLE`, `SITE_IDS`) | *(blank in production)* |
| `DEV_CATALOG_SKUS` | Optional JSON array of dev SKU records | *(blank)* |

---

## 17. How to Run the Project

### 1. Start PostgreSQL & Redis, Migrate, and Seed Data

```powershell
docker compose up -d postgres redis
npm run prisma:generate --workspace api
npm run prisma:deploy --workspace api
npm run seed --workspace api
```

Optional — create an additional admin user:

```powershell
npm run user:create --workspace api -- <username> '<your-password>' administrator "Full Name"
```

### 2. Start the API and Web App

Run in two terminals from `StockRoom6`:

```powershell
# Terminal 1 — Express API, Socket.IO & BullMQ workers
npm run dev:api

# Terminal 2 — React 18 Vite dev server
npm run dev:web
```

- **Web App:** `http://localhost:5173`
- **API Health Check:** `http://localhost:3001/api/v1/health`

### 3. Production Build & Start

```powershell
npm run build
npm run start --workspace api
```

---

## 18. Testing and Validation

With PostgreSQL and Redis running locally:

```powershell
npm run typecheck
npm test
npm run build
```

All **17 test suites** in `api/test/` run automatically via GitHub Actions (`.github/workflows/ci.yml`):

| Suite | Coverage |
| --- | --- |
| `auth-service.test.ts` | `scrypt` password hashing/verification & JWT claims |
| `org-catalogue.test.ts` | Multi-company schema, sites/racks, per-company SKU uniqueness, `404` isolation |
| `ledger.service.test.ts` | Append-only triggers, negative-stock rejection, 50 concurrent writes, single reversal |
| `ledger-events.test.ts` | Post-commit event publication for transfers & reversals |
| `stock.routes.test.ts` | Movement sum reads, `in_transit`, held/tailor exclusion, stock card balance |
| `set-inventory.test.ts` | Intact set tracking and `BROKEN` audit events |
| `transfers.test.ts` | Two-step dispatch/receive, 8-pc set expansion, double-receive race protection, RBAC/site scope |
| `transfer-close.test.ts` | Shortfall closure & manager-note threshold (`>1/50`) |
| `challan-pdf.test.ts`, `challan.service.test.ts`, `challan.queue.test.ts`, `challan.routes.test.ts` | BullMQ Challan PDF generation, storage, and tenant/site authorization |
| `imports-normalizer.test.ts`, `imports.worker.test.ts` | Row normalization edge cases, BullMQ `.xlsx` processing, and idempotency |
| `sor.test.ts` | Sale-or-Return PO receipts, separate consignment stock, sales, supplier returns, 15 Feb due report |
| `brd-flows.test.ts` | Full end-to-end Kashvi BRD integration workflows & Socket.IO tenant room isolation |
| `health.test.ts` | Health endpoint verification |

**Acceptance Status ([`docs/acceptance-checklist.md`](docs/acceptance-checklist.md)):**
- Automated Checks `1–9` (multi-tenant isolation, held-stock exclusion, 50 parallel writes, `1-2-2-2-1` set expansion, PO over-receipt `409`, concurrent transfer receive, idempotent file import, ageing list, blind count approval cap) are implemented and covered by the Vitest suites above.
- Check `10` (live five-situation client walkthrough) is scheduled for the final client review.

---

## 19. Challenges and Solutions

- **Concurrent Stock Deductions & Over-Transfer Races:**
  - *Solution:* Wrapped ledger writes in PostgreSQL transactions with balance checks (`on_hand - on_hold - at_tailor >= qty`) and conditional state transitions so two parallel receive or dispatch calls cannot both succeed on the same stock.
- **Preventing Silent Ledger Edits Outside the API:**
  - *Solution:* Added database-level PostgreSQL `BEFORE UPDATE OR DELETE` triggers on `stock_movements` and a partial unique index on `(company_id, reverses_id)` to block duplicate reversals.
- **Dirty Client `.xlsx` Stock Files & Re-Upload Duplicates:**
  - *Solution:* Built a deterministic normalizer (`imports.normalizer.ts`) that standardizes style codes, colours, and sizes (`Free`, `XXL`, numeric `38–44`) while recording row-level reasons, paired with SHA-256 `fileHash` deduplication so re-uploading a file never doubles stock.
- **Separating Consignment Lehengas from Owned Stock:**
  - *Solution:* Modeled `SorLot` and `SorMovement` independently from `StockBalance`, triggered automatically when a PO has `ownershipType = SALE_OR_RETURN`, guaranteeing zero mixing in owned stock and ageing reports.

---

## 20. Future Enhancements

- **Barcode / QR Label Printing:** Direct thermal label generation using `bwip-js` for garment hangtags at Palda Godown (`GDN`).
- **POS & Billing Webhook Integration:** Automated real-time `daily-sale` ingestion from store billing terminals.
- **Scheduled Notifications:** Automated alerts (email/WhatsApp) ahead of `customer_holds` expiry and the **15 February** Sale-or-Return deadline.
- **Multi-Currency & GST Invoice Export:** Full GST tax invoice and E-Way Bill export alongside Delivery Challan PDFs.

---

## 21. Team Members / Contributors

| Member | Module Ownership |
| --- | --- |
| **Abhijat Patel** | Ledger, Transfers & Challans |
| **Shashank Kashyap** | Counts, Holds & Live Updates |
| **Tushar Ashok Popalghat** | Organisation, Auth & Data Loader |
| **Kagithala Vishnu Sai** | Item Master, Receiving & Ageing |

---

## 22. License

This repository is marked `"private": true` for **Kashvi Apparel Retail** and internship evaluation by **Team 6**. No open-source license is granted for redistribution.
