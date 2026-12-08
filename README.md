# StockRoom

**Multi-company stock control for Kashvi Apparel Retail**

StockRoom is being built for a seven-site operation in Indore: five stores, one
outlet, and one godown. Its core design treats stock as pieces at a
company/SKU/site, with an auditable movement ledger behind every quantity
change.

> **Project status:** active foundation development. The ledger schema and
> transactional service are implemented; most application workflows are still
> planned. This repository does not contain client stock dumps or confidential
> business documents.

## At a glance

| Area | Current status |
| --- | --- |
| Web | React 18, TypeScript, and Vite starter with an API health view |
| API | Node.js 22 and Express foundation; `GET /api/v1/health` is available |
| Stock ledger | Prisma models, PostgreSQL migration, transactional posting, reversals, and opening movements |
| Reliability | PostgreSQL integration tests cover underflow and 50 concurrent entries |
| Local infrastructure | Docker Compose provides PostgreSQL 16 and Redis 7 |
| Next | Wire ledger services into routes, then build stock queries and transfer workflows |

## Architecture

The diagram below is the **target architecture** from the [system design](docs/system-design.md).
The UI and API foundations, database schema, ledger service, and CI database
tests exist today. Authentication, product and transfer routes, workers, and
live updates are not yet wired into the running application.

```mermaid
flowchart LR
  Staff["Store and godown staff"] --> Web["React 18 web app"]
  Web <-->|"REST + Socket.IO (planned)"| API["Node.js 22 + Express API"]
  API -->|"Prisma transactions"| PostgreSQL[("PostgreSQL 16")]
  API -->|"Import jobs (planned)"| Redis[("Redis 7")]
  Redis -->|"BullMQ (planned)"| Worker["Background workers"]
  Worker --> PostgreSQL
```

For the detailed module map, invariants, and delivery sequence, read
[docs/system-design.md](docs/system-design.md). The [interactive architecture
map](.archify/architecture-stockroom-inventory-core-20261206-1557/stockroom-inventory-core.html)
shows the same system boundary visually.

### Core design principles

- **Pieces are the stock unit.** A size set is a ratio for moving pieces, never
  a separate on-hand unit.
- **The ledger is the audit trail.** `stock_movement` rows are append-only;
  corrections use reversal movements.
- **Balances are a projection.** `stock_balance` updates use a conditional
  database statement and cannot reduce `on_hand` below zero.
- **Tenant boundaries are explicit.** Ledger reads and writes include
  `companyId`; authenticated routes will derive it from verified user context.
- **Transfers are two-step.** Dispatch moves stock into transit; receipt is a
  separate confirmation. The workflow is planned, not yet exposed by routes.
- **Availability excludes allocations.** Held and tailor quantities are not
  transferable or sellable.

The database constraint, append-only trigger, and ledger posting service
implement the stock invariants today. The remaining principles describe the
target system and are not claims that those workflows are already complete.

## Repository map

```text
frontend/
  src/                         React app and styles
backend/
  prisma/
    schema.prisma              Ledger and transfer models
    migrations/                PostgreSQL constraints and triggers
  src/
    modules/ledger/             Transactional stock movement service
  test/                        API and PostgreSQL integration tests
docs/
  system-design.md             Architecture, invariants, and delivery plan
DECISIONS.md                   Recorded choices and client questions
compose.yaml                   Local PostgreSQL and Redis
.github/workflows/ci.yml       Prisma setup, tests, typecheck, and build
```

The root `package.json` and `package-lock.json` manage `backend/` and
`frontend/` as npm workspaces.

## Get started (PowerShell)

### Requirements

- Node.js 22 and npm (`.nvmrc` records the expected Node version)
- Docker Desktop with Docker Compose
- Git

Clone the repository and install dependencies from its root:

```powershell
git clone https://github.com/AbhijatPatel/StockRoom6.git
Set-Location StockRoom6
npm ci
```

Create a local environment file only if you do not already have one. The
committed template contains variable names only; fill in local values without
committing `.env`.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Start the local services and wait until they report `healthy`:

```powershell
docker compose up -d postgres redis
docker compose ps
```

Set `DATABASE_URL` in the current PowerShell session to match your local
PostgreSQL settings, then generate the client and apply the checked-in
migrations:

```powershell
$env:DATABASE_URL = "postgresql://<user>:<password>@localhost:5432/stockroom"
npm run prisma:generate --workspace backend
npm run prisma:migrate --workspace backend
```

Replace the URL placeholders with your local credentials. The credentials in
`compose.yaml` are development-only and must never be reused in production.
If port `5432` is already occupied, set `POSTGRES_PORT` and use the same port
in `DATABASE_URL`.

Run the API and web app in separate terminals from the repository root:

```powershell
npm run dev:backend
```

```powershell
npm run dev:frontend
```

Open [http://localhost:5173](http://localhost:5173). The implemented health
endpoint is [http://localhost:3001/api/v1/health](http://localhost:3001/api/v1/health).

## Test and build

The ledger integration tests require PostgreSQL and the migrations above.
GitHub Actions starts a PostgreSQL service, applies migrations, then runs the
same checks:

```powershell
npm run typecheck
npm test
npm run build
```

## Roadmap

1. Connect the ledger service to the stock API and add the stock grid/card.
2. Implement transfer dispatch, receive-once, shortfall handling, and set
   expansion.
3. Add challan PDF generation and post-commit live stock events.
4. Integrate organisation, item master, receiving, counts, and data loading
   through their owning modules.

See [DECISIONS.md](DECISIONS.md) for recorded design choices and questions
that need client confirmation.

## Contributing and data safety

Work on a `task/<name>` branch and open a pull request for teammate review.
Never commit `.env`, credentials, tokens, client stock files, or confidential
BRD documents. `.gitignore` excludes local environment files and generated
artifacts; `.env.example` documents variable names without secret values.

Stop local containers while keeping their data:

```powershell
docker compose down
```
